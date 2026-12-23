import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthContext } from '../../platform/http/auth-context';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { taka } from '../billing/helpers';
import { ClaimsService } from '../claims/claims.service';
import { ReserveService } from '../claims/reserve.service';
import { StatementService } from '../reinsurance/statement.service';
import { NoteWriter } from './note-writer.service';
import { AgentRuntime } from './runtime.service';
import type { Fact } from './skills/note';
import { reserveRequest, verifyReserve, type ReserveAdvice, type ReserveFacts, type ReserveForm } from './skills/reserve';

const AGENT = 'reserving_analyst', OPEN = ['INTIMATED', 'UNDER_REVIEW', 'APPROVAL_PENDING'];
export interface ReserveRun { advice: ReserveAdvice; facts: ReserveFacts }

/** Everything people wrote about a claim, for reading. Names, phones and accounts are not in it. */
export async function claimText(tx: Tx, claimId: string): Promise<string> {
  const c = await tx.claim.findUniqueOrThrow({ where: { id: claimId }, include: { lines: { orderBy: { id: 'asc' } }, events: { orderBy: [{ at: 'asc' }, { id: 'asc' }] } } });
  const survey = await tx.surveyAssignment.findUnique({ where: { claimId } }), estimate = await tx.garageEstimate.findUnique({ where: { claimId } });
  const d = (c.details ?? {}) as { description?: string }, items = (Array.isArray(estimate?.items) ? estimate.items : []) as { description?: string }[];
  return [d.description, c.diagnosis, ...c.lines.map((l) => l.description), (survey?.report as { notes?: string } | null)?.notes, ...items.map((i) => i.description), ...c.events.map((e) => e.note)].filter((s): s is string => !!s?.trim()).join('\n').slice(0, 8000);
}

/** Agent 12. Suggests what an open claim may cost and drafts the reinsurer's letter. A claims manager sets the reserve. */
@Injectable()
export class ReservingService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly clock: ClockService, private readonly notes: NoteWriter, private readonly claims: ClaimsService, private readonly reserves: ReserveService, private readonly statements: StatementService) {}

  async suggest(a: AuthContext, cid: string, claimId: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId), subject = { type: 'claim', id: claimId };
    const { text, facts } = await this.prisma.withTenant(tenantId, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id: claimId } });
      if (!c) throw new NotFoundException('Claim not found');
      if (!OPEN.includes(c.status)) throw new ConflictException(`Claim is ${c.status}; its reserve is closed`);
      if (c.kind === 'DEATH') throw new ConflictException('A life claim pays the full amount of the policy; there is nothing to estimate');
      return { text: await claimText(tx, claimId), facts: await this.facts(tx, c) };
    });
    const { runId, value } = await this.runtime.think<ReserveForm, ReserveRun>({ agentCode: AGENT, tenantId, userId: a.userId, subject, cid }, reserveRequest(text, facts.kind), (f) => { const advice = verifyReserve(f, text, facts); return { value: { advice, facts }, confidence: advice.confidence }; });
    return this.prisma.withTenant(tenantId, async (tx) => {
      const act = await this.runtime.act(tx, { tenantId, agentCode: AGENT, runId, tool: 'suggest_reserve', input: value, amountPaisa: value.advice.suggestedPaisa, subject, cid, now });
      return act.status === 'DRAFTED' ? { status: 'DRAFTED', ...value } : { status: 'BLOCKED', blockReason: act.blockReason, advice: null, facts: null };
    });
  }
  private async facts(tx: Tx, c: { id: string; kind: string; policyId: string; eligiblePaisa: bigint }): Promise<ReserveFacts> {
    const survey = await tx.surveyAssignment.findUnique({ where: { claimId: c.id } }), est = await tx.garageEstimate.findUnique({ where: { claimId: c.id } });
    const past = (await tx.claim.findMany({ where: { kind: c.kind as never, status: { in: ['APPROVED', 'PAYMENT_INSTRUCTED', 'PAID'] }, approvedPaisa: { gt: 0 }, id: { not: c.id } }, orderBy: { createdAt: 'desc' }, take: 200, select: { approvedPaisa: true } })).map((x) => Number(x.approvedPaisa)).sort((x, y) => x - y);
    const { coverages } = await this.claims.policyContext(tx, c.policyId), limits = coverages.map((x) => x.limit).filter((x): x is number => typeof x === 'number');
    return { kind: c.kind, currentPaisa: await this.reserves.current(tx, c.id), eligiblePaisa: Number(c.eligiblePaisa), surveyPaisa: survey?.assessedPaisa ? Number(survey.assessedPaisa) : null, estimatePaisa: est ? Number(est.partsPaisa + est.labourPaisa) : null, coverPaisa: limits.length ? Math.max(...limits) : null, similar: past.length ? { count: past.length, medianPaisa: past[Math.floor((past.length - 1) / 2)] } : null };
  }
  async latest(tenantId: string, claimId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const d = await tx.agentAction.findFirst({ where: { tool: 'suggest_reserve', subjectId: claimId, status: 'DRAFTED' }, orderBy: { createdAt: 'desc' } });
      return { reservePaisa: await this.reserves.current(tx, claimId), at: d?.createdAt ?? null, ...((d?.input as unknown as ReserveRun | undefined) ?? { advice: null, facts: null }) };
    });
  }

  async letter(a: AuthContext, cid: string, statementId: string) {
    const r = (await this.statements.overview(a.tenantId!)).statements.find((s) => s.id === statementId);
    if (!r) throw new NotFoundException('Statement not found');
    if (r.status !== 'DRAFT') throw new ConflictException(`This statement is ${r.status}`);
    const b = r.balancePaisa, facts: Fact[] = [
      { key: 'quarter', label: 'Quarter', value: r.quarter }, { key: 'premium', label: 'Premium passed to you', value: taka(r.premiumPaisa) }, { key: 'commission', label: 'Your commission to us', value: taka(r.commissionPaisa) }, { key: 'claims', label: 'Your share of the claims we paid', value: taka(r.claimsPaisa) },
      { key: 'balance', label: b > 0 ? 'Balance we will pay to you' : b < 0 ? 'Balance due from you' : 'Balance', value: taka(Math.abs(b)), hint: b ? undefined : 'nothing is due' },
    ];
    return this.notes.write(a, cid, { agentCode: AGENT, subject: { type: 'reinsurer_statement', id: r.id }, purpose: 'REINSURER_LETTER', about: `the quarterly statement for ${r.name}`, must: facts.map((f) => f.key), facts }, (tx, text, runId) => this.statements.setLetter(tx, a, cid, statementId, text, runId, b));
  }
}
