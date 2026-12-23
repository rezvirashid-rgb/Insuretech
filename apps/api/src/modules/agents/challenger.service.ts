import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { AgentRun, Prisma } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import type { BankRun } from './accountant.service';
import type { AiRequest } from './ai/ai.port';
import { claimText, type ReserveRun } from './reserving.service';
import { AgentRuntime } from './runtime.service';
import { bankRequest, verifyBankLine } from './skills/bank-line';
import { compareBank, comparePrices, compareReserve, SECOND_LOOK, type Challenged } from './skills/challenge';
import { pricesRequest, verifyPrices, type CheckedLine, type PriceItem } from './skills/prices';
import { reserveRequest, verifyReserve } from './skills/reserve';

const AGENT = 'challenger', PER_AGENT = 3, DAYS = 3;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
interface Again { req: AiRequest<any>; judge: (form: any) => Challenged }

/**
 * Agent 15. Repeats a daily sample of other agents' work without seeing their answers. Fixed rules compare the two; a
 * person reads every disagreement. It can only check work whose question we still have: hospital bills are not kept, so
 * the document reader is checked by the people who confirm its lines instead.
 */
@Injectable()
export class ChallengerService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly clock: ClockService, private readonly audit: AuditService) {}

  private readonly again: Record<string, (tx: Tx, r: AgentRun) => Promise<Again | null>> = {
    claims_examiner: async (tx, r) => {
      const first = r.output as unknown as CheckedLine[], c = await tx.claim.findUnique({ where: { id: r.subjectId! } });
      if (!c?.hospitalOrgId) return null;
      const items = (await tx.tariffItem.findMany({ where: { providerOrgId: c.hospitalOrgId }, orderBy: { code: 'asc' } })).map((i) => ({ code: i.code, name: i.name, unit: i.unit as PriceItem['unit'], maxPaisa: Number(i.maxPaisa) }));
      const lines = first.map((l) => ({ id: l.lineId, description: l.description, claimedPaisa: l.claimedPaisa, eligiblePaisa: l.eligiblePaisa }));
      return { req: pricesRequest(lines, items, SECOND_LOOK), judge: (f) => comparePrices(first, verifyPrices(f, lines, items)) };
    },
    close_accountant: async (tx, r) => {
      const first = r.output as unknown as Partial<BankRun>, l = r.subjectType === 'bank_line' ? await tx.bankLine.findUnique({ where: { id: r.subjectId! } }) : null;
      if (!l || !first.reading || !first.candidates) return null;
      const text = { reference: l.reference, description: l.description, amountPaisa: Number(l.amountPaisa) }, { reading, candidates } = first;
      return { req: bankRequest(text, candidates, SECOND_LOOK), judge: (f) => compareBank(reading, verifyBankLine(f, text, candidates)) };
    },
    reserving_analyst: async (tx, r) => {
      const first = r.output as unknown as Partial<ReserveRun>;
      if (r.subjectType !== 'claim' || !first.advice || !first.facts) return null;
      const text = await claimText(tx, r.subjectId!), { advice, facts } = first;
      return { req: reserveRequest(text, facts.kind, SECOND_LOOK), judge: (f) => compareReserve(advice, verifyReserve(f, text, facts)) };
    },
  };

  /** Checks up to three pieces of work of each agent. A stopped challenger checks nothing and says so. */
  async run(tenantId: string, cid: string, userId?: string) {
    const picked = await this.prisma.withTenant(tenantId, async (tx) => {
      const me = await tx.agent.findUnique({ where: { tenantId_code: { tenantId, code: AGENT } } });
      if (me?.status !== 'ACTIVE') return null;
      const out: { run: AgentRun; again: Again }[] = [];
      for (const code of Object.keys(this.again)) {
        const runs = await tx.agentRun.findMany({ where: { agentCode: code, status: 'OK', createdAt: { gte: new Date(Date.now() - DAYS * 86400000) } }, orderBy: { createdAt: 'desc' }, take: 200 });
        const known = new Set((await tx.challenge.findMany({ where: { originalRunId: { in: runs.map((r) => r.id) } }, select: { originalRunId: true } })).map((c) => c.originalRunId));
        // The choice depends only on the run's own number, so nobody can steer which work is looked at.
        let n = 0; for (const run of runs.filter((r) => !known.has(r.id)).sort((x, y) => sha(x.id).localeCompare(sha(y.id)))) {
          if (n >= PER_AGENT) break;
          const again = await this.again[code](tx, run);
          if (again && sha(again.req.untrusted) === run.inputHash) { out.push({ run, again }); n++; } // the question changed since: a second answer would prove nothing
        }
      }
      return out;
    });
    if (!picked) return { status: 'STOPPED', checked: 0, disagreements: 0, unsure: 0 };
    const count = { AGREE: 0, DISAGREE: 0, UNSURE: 0 };
    for (const { run, again } of picked) {
      const { runId, value } = await this.runtime.think<unknown, Challenged>({ agentCode: AGENT, tenantId, userId, subject: { type: 'agent_run', id: run.id }, cid }, again.req, (f) => { const v = again.judge(f); return { value: v, confidence: v.verdict === 'UNSURE' ? 0.5 : 0.9 }; });
      await this.prisma.withTenant(tenantId, (tx) => tx.challenge.createMany({ skipDuplicates: true, data: [{ tenantId, originalRunId: run.id, agentCode: run.agentCode, challengerRunId: runId, verdict: value.verdict, detail: { subjectType: run.subjectType, subjectId: run.subjectId, differences: value.differences } as Prisma.InputJsonValue }] }));
      count[value.verdict]++;
    }
    return { status: 'DONE', checked: picked.length, disagreements: count.DISAGREE, unsure: count.UNSURE };
  }

  async list(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const totals = await tx.challenge.groupBy({ by: ['agentCode', 'verdict'], _count: true });
      return { totals: totals.map((t) => ({ agentCode: t.agentCode, verdict: t.verdict, count: t._count })), open: await tx.challenge.findMany({ where: { verdict: 'DISAGREE', reviewedAt: null }, orderBy: { createdAt: 'desc' }, take: 50 }), reviewed: await tx.challenge.findMany({ where: { reviewedAt: { not: null } }, orderBy: { reviewedAt: 'desc' }, take: 20 }) };
    });
  }
  /** The supervisor of the agent that was checked, or compliance, reads a disagreement and writes down who was right. */
  async review(a: AuthContext, cid: string, id: string, b: { note: string }) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const c = await tx.challenge.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Second opinion not found');
      const g = await tx.agent.findUniqueOrThrow({ where: { tenantId_code: { tenantId: a.tenantId!, code: c.agentCode } } });
      if (!a.roles.some((r) => ['EXECUTIVE', 'COMPLIANCE', g.supervisorRole].includes(r))) throw new ForbiddenException('Only the supervisor of this agent, compliance or an executive can review this');
      const n = await tx.challenge.updateMany({ where: { id, reviewedAt: null }, data: { reviewedByUserId: a.userId, reviewedAt: now, reviewNote: b.note } });
      if (!n.count) throw new ConflictException('This was already reviewed');
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'agent.challenge_reviewed', entityType: 'challenge', entityId: id, reason: b.note, after: { agent: c.agentCode, verdict: c.verdict }, correlationId: cid });
      return tx.challenge.findUniqueOrThrow({ where: { id } });
    });
  }
}
