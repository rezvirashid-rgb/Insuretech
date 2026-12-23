import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Role } from '@rokkhok/shared';
import { SmsPort } from '../../adapters/sms/sms.port';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { RecordsService } from '../ledger/records.service';
import { runEvals } from './evals/run';
import { MockAiAdapter } from './ai/mock.adapter';
import { mayRun } from './gate';
import { AgentRuntime } from './runtime.service';
import { ToolRegistry } from './tools';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const num = (v: bigint | null) => (v === null ? null : Number(v));
const MAX_LICENCE_DAYS = 400;
type AgentRow = Prisma.AgentGetPayload<object>;

/** Idea 10: AI staff with a licence card. Everything a supervisor needs to see, approve, limit or stop. */
@Injectable()
export class AgentsService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly tools: ToolRegistry, private readonly records: RecordsService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly sms: SmsPort) {}

  async cards(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const agents = await tx.agent.findMany({ orderBy: [{ release: 'asc' }, { code: 'asc' }] });
      const runs = await tx.agentRun.groupBy({ by: ['agentCode', 'status'], _count: true, _sum: { costMicroUsd: true } });
      const acts = await tx.agentAction.groupBy({ by: ['agentCode', 'status'], _count: true });
      const second = await tx.challenge.groupBy({ by: ['agentCode', 'verdict'], _count: true });
      const confirmed = await tx.agentRun.findMany({ where: { humanOverride: { not: Prisma.DbNull } }, select: { agentCode: true, humanOverride: true } });
      const names = new Map((await tx.user.findMany({ where: { id: { in: agents.flatMap((a) => [a.signedByUserId, a.suspendedByUserId]).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const provider = this.runtime.provider;
      return { provider, agents: await Promise.all(agents.map(async (a) => {
        const count = (st: string) => runs.find((r) => r.agentCode === a.code && r.status === st)?._count ?? 0, ac = (st: string) => acts.find((r) => r.agentCode === a.code && r.status === st)?._count ?? 0;
        const mine = confirmed.filter((c) => c.agentCode === a.code), same = mine.filter((c) => !(c.humanOverride as { changed?: boolean }).changed).length;
        const spent = await this.runtime.spentToday(tx, tenantId, a.code);
        return {
          ...this.view(a), signedBy: a.signedByUserId ? names.get(a.signedByUserId) ?? null : null, suspendedBy: a.suspendedByUserId ? names.get(a.suspendedByUserId) ?? null : null, licenceExpired: !!a.licenceExpiresAt && a.licenceExpiresAt <= now,
          toolList: a.tools.map((t) => ({ name: t, description: this.tools.get(t)?.description ?? '' })), spentTodayMicroUsd: spent,
          record: { runs: count('OK'), failed: count('FAILED'), blocked: count('BLOCKED') + ac('BLOCKED'), waitingApproval: ac('PENDING_APPROVAL'), challenged: second.filter((c) => c.agentCode === a.code).reduce((s, c) => s + c._count, 0), disagreed: second.find((c) => c.agentCode === a.code && c.verdict === 'DISAGREE')?._count ?? 0, checkedByPeople: mine.length, unchangedByPeople: same, totalCostMicroUsd: runs.filter((r) => r.agentCode === a.code).reduce((s, r) => s + Number(r._sum.costMicroUsd ?? 0), 0) },
        };
      })) };
    });
  }
  private view(a: AgentRow) { return { ...a, limitPaisa: Number(a.limitPaisa), dailyBudgetMicroUsd: Number(a.dailyBudgetMicroUsd) }; }

  async runs(tenantId: string, code?: string) {
    return this.prisma.withTenant(tenantId, async (tx) => (await tx.agentRun.findMany({ where: { agentCode: code }, orderBy: { createdAt: 'desc' }, take: 100 })).map(({ output: _o, ...r }) => ({ ...r, costMicroUsd: Number(r.costMicroUsd) })));
  }
  async actions(tenantId: string, status?: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.agentAction.findMany({ where: { status, tool: { notIn: this.tools.names().filter((n) => this.tools.get(n)!.effect === 'READ') } }, orderBy: { createdAt: 'desc' }, take: 100 });
      const claims = new Map((await tx.claim.findMany({ where: { id: { in: rows.filter((r) => r.subjectType === 'claim').map((r) => r.subjectId!) } }, select: { id: true, claimNo: true } })).map((c) => [c.id, c.claimNo]));
      return rows.map((r) => ({ ...r, amountPaisa: num(r.amountPaisa), subjectLabel: claims.get(r.subjectId ?? '') ?? (r.input as { line?: string } | null)?.line ?? r.subjectType, approverRoles: this.tools.get(r.tool)?.approverRoles ?? [] }));
    });
  }

  private async load(tx: Tx, tenantId: string, code: string) {
    const a = await tx.agent.findUnique({ where: { tenantId_code: { tenantId, code } } });
    if (!a) throw new NotFoundException('Agent not found');
    return a;
  }
  private async licence(tx: Tx, a: AuthContext, cid: string, agent: AgentRow, outcome: string, reason: string, after: unknown, at: Date) {
    await this.records.decide(tx, { tenantId: a.tenantId!, kind: 'AGENT_LICENCE', subjectType: 'agent', subjectId: agent.id, outcome, by: { type: 'PERSON', userId: a.userId, authority: a.roles.join(',') }, at, reason, agentCode: agent.code });
    await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `agent.${outcome.toLowerCase()}`, entityType: 'agent', entityId: agent.code, reason, after, correlationId: cid });
  }

  /** The off switch. The supervisor, compliance, an administrator or an executive may use it at any time. */
  async suspend(a: AuthContext, cid: string, code: string, reason: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const g = await this.load(tx, a.tenantId!, code);
      if (!a.roles.some((r) => ['EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN', g.supervisorRole].includes(r))) throw new ForbiddenException('Only the supervisor, compliance, an administrator or an executive can suspend this agent');
      if (g.status !== 'ACTIVE') throw new ConflictException(`Agent is ${g.status}`);
      const u = await tx.agent.update({ where: { id: g.id }, data: { status: 'SUSPENDED', suspendedByUserId: a.userId, suspendedReason: reason } });
      await this.licence(tx, a, cid, g, 'SUSPENDED', reason, {}, now);
      return this.view(u);
    });
  }
  /** Starting an agent again is a bigger decision than stopping it, so only an executive may do it. */
  async resume(a: AuthContext, cid: string, code: string, reason: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const g = await this.load(tx, a.tenantId!, code);
      if (g.status !== 'SUSPENDED') throw new ConflictException(`Agent is ${g.status}`);
      const u = await tx.agent.update({ where: { id: g.id }, data: { status: 'ACTIVE', suspendedByUserId: null, suspendedReason: null } });
      await this.licence(tx, a, cid, g, 'RESUMED', reason, {}, now);
      return this.view(u);
    });
  }
  async change(a: AuthContext, cid: string, code: string, b: { level?: number; limitPaisa?: number; dailyBudgetMicroUsd?: number; licenceExpiresAt?: Date; reason: string }) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const g = await this.load(tx, a.tenantId!, code);
      if (g.status === 'PLANNED') throw new ConflictException(`This agent arrives in ${g.release}`);
      const level = b.level ?? g.level, expires = b.licenceExpiresAt ?? g.licenceExpiresAt;
      if (level > g.maxLevel) throw new UnprocessableEntityException(`This agent may never go above level ${g.maxLevel}`);
      if (b.licenceExpiresAt && (b.licenceExpiresAt <= now || b.licenceExpiresAt.getTime() - now.getTime() > MAX_LICENCE_DAYS * 86400000)) throw new UnprocessableEntityException(`A licence must end in the future and within ${MAX_LICENCE_DAYS} days`);
      if (level === 3 && !expires) throw new UnprocessableEntityException('Level 3 needs an expiry date');
      const ev = g.lastEval as { passed: number; total: number; provider: string } | null;
      // A score only counts for the model that earned it.
      if (level > g.level && !(ev && ev.provider === this.runtime.provider && ev.passed / ev.total >= 0.9)) throw new UnprocessableEntityException(`Run the test set on ${this.runtime.provider} first: an agent needs 90% to earn a higher level`);
      const data = { level, limitPaisa: BigInt(b.limitPaisa ?? Number(g.limitPaisa)), dailyBudgetMicroUsd: BigInt(b.dailyBudgetMicroUsd ?? Number(g.dailyBudgetMicroUsd)), licenceExpiresAt: expires, signedByUserId: a.userId };
      const u = await tx.agent.update({ where: { id: g.id }, data });
      await this.licence(tx, a, cid, g, 'LICENCE_CHANGED', b.reason, { before: { level: g.level, limitPaisa: Number(g.limitPaisa) }, after: { level, limitPaisa: Number(data.limitPaisa) } }, now);
      return this.view(u);
    });
  }

  /** Approval inbox for level 2 actions. The person who approves is the decision-maker on record, not the agent. */
  async decide(a: AuthContext, cid: string, id: string, approve: boolean, note: string) {
    const now = await this.clock.now(a.tenantId);
    const { sms, ...done } = await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const act = await tx.agentAction.findUnique({ where: { id } });
      if (!act) throw new NotFoundException('Request not found');
      const tool = this.tools.get(act.tool);
      if (act.status !== 'PENDING_APPROVAL' || !tool) throw new ConflictException(`Request is ${act.status}`);
      if (!a.roles.some((r) => tool.approverRoles.includes(r as Role))) throw new ForbiddenException(`This needs one of: ${tool.approverRoles.join(', ')}`);
      const g = await this.load(tx, a.tenantId!, act.agentCode);
      const stop = mayRun({ ...g, limitPaisa: Number(g.limitPaisa), dailyBudgetMicroUsd: Number(g.dailyBudgetMicroUsd) }, -1, now);
      if (approve && stop) throw new ConflictException({ message: 'This agent is stopped, so its request cannot be carried out.', reason: stop });
      const claimed = await tx.agentAction.updateMany({ where: { id, status: 'PENDING_APPROVAL' }, data: { status: approve ? 'EXECUTED' : 'REJECTED', decidedByUserId: a.userId, decidedAt: now } });
      if (!claimed.count) throw new ConflictException('Someone else has just decided this request');
      const d = await this.records.decide(tx, { tenantId: a.tenantId!, kind: 'AGENT_ACTION', subjectType: act.subjectType ?? 'agent_action', subjectId: act.subjectId ?? act.id, outcome: `${act.tool.toUpperCase()}_${approve ? 'APPROVED' : 'REJECTED'}`, by: { type: 'PERSON', userId: a.userId, authority: a.roles.join(',') }, at: now, reason: note, agentCode: act.agentCode, agentRunId: act.runId, amountPaisa: num(act.amountPaisa) ?? undefined });
      const out = approve ? await tool.run?.(tx, act.input, { tenantId: a.tenantId!, subjectId: act.subjectId!, now, actionId: act.id, runId: act.runId, cid, approvedBy: a.userId }) : { result: { note } };
      const u = await tx.agentAction.update({ where: { id }, data: { decisionId: d.id, result: json(out?.result ?? {}) } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: approve ? 'agent.action_approved' : 'agent.action_rejected', entityType: 'agent_action', entityId: id, reason: note, after: { agent: act.agentCode, tool: act.tool }, correlationId: cid });
      return { ...u, amountPaisa: num(u.amountPaisa), sms: out?.sms };
    });
    for (const m of sms ?? []) await this.sms.send(m); // only after the change is really saved
    return done;
  }

  /** Scores an agent on its synthetic test set. This button always uses the free mock; paid runs are a manual script. */
  async evaluate(a: AuthContext, cid: string, code: string) {
    const now = await this.clock.now(a.tenantId);
    const r = await runEvals(new MockAiAdapter(), code);
    if (!r.total) throw new ConflictException('This agent has no test set yet');
    const lastEval = { provider: r.provider, passed: r.passed, total: r.total, at: now.toISOString() };
    await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const g = await this.load(tx, a.tenantId!, code);
      await tx.agent.update({ where: { id: g.id }, data: { lastEval } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'agent.evaluated', entityType: 'agent', entityId: code, after: lastEval, correlationId: cid });
    });
    return { ...lastEval, failures: r.failures };
  }
}
