import { ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { RecordsService } from '../ledger/records.service';
import type { SmsMessageInput } from '../../adapters/sms/sms.port';
import { AiPort, type AiReply, type AiRequest } from './ai/ai.port';
import { mayRun, mayUse, type AgentCard, type BlockReason } from './gate';
import { ToolRegistry } from './tools';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** Phone, NID and account numbers are not needed to read a bill or a question, so they never leave the building. */
export const maskIdentifiers = (s: string) => s.replace(/(?:\+?88)?0?1[3-9]\d{8}\b|\b\d{10,17}\b/g, '[number removed]');

/** `userId` is empty for work the nightly run starts by itself. */
export interface RunInput { agentCode: string; tenantId: string; userId?: string; subject: { type: string; id: string }; cid: string }
export interface ActInput { tenantId: string; agentCode: string; runId: string; tool: string; input: unknown; amountPaisa?: number; subject: { type: string; id: string }; cid: string; now: Date }
export interface ActResult { status: 'EXECUTED' | 'DRAFTED' | 'PENDING_APPROVAL' | 'BLOCKED'; actionId: string; blockReason?: BlockReason; result?: any; sms?: SmsMessageInput[] }

/**
 * Runs every AI worker (ADR-014). Two doors, and no way around them:
 *   think(): may this agent work now (status, licence, budget)? Then one model call, always recorded.
 *   act():   may it use this tool, for this amount, at its level? Refusals are recorded too.
 * The agent's card is read again at each door, so a suspension takes effect at the very next step.
 */
@Injectable()
export class AgentRuntime {
  private readonly log = new Logger('Agents');
  constructor(private readonly prisma: PrismaService, private readonly ai: AiPort, private readonly tools: ToolRegistry, private readonly clock: ClockService, private readonly audit: AuditService, private readonly records: RecordsService) {}

  get provider() { return this.ai.provider; }

  private card(a: { status: string; level: number; limitPaisa: bigint; tools: string[]; licenceExpiresAt: Date | null; dailyBudgetMicroUsd: bigint }): AgentCard {
    return { status: a.status, level: a.level, limitPaisa: Number(a.limitPaisa), tools: a.tools, licenceExpiresAt: a.licenceExpiresAt, dailyBudgetMicroUsd: Number(a.dailyBudgetMicroUsd) };
  }
  async spentToday(tx: Tx, tenantId: string, code: string) {
    const start = new Date(Math.floor((Date.now() + 6 * 3600000) / 86400000) * 86400000 - 6 * 3600000); // midnight in Dhaka, real time
    return Number((await tx.agentRun.aggregate({ where: { tenantId, agentCode: code, createdAt: { gte: start } }, _sum: { costMicroUsd: true } }))._sum.costMicroUsd ?? 0);
  }

  async think<F, T>(o: RunInput, req: AiRequest<F>, check: (form: F) => { value: T; confidence: number }): Promise<{ runId: string; value: T }> {
    const now = await this.clock.now(o.tenantId);
    const safe = { ...req, untrusted: maskIdentifiers(req.untrusted) };
    const base = { tenantId: o.tenantId, agentCode: o.agentCode, userId: o.userId, subjectType: o.subject.type, subjectId: o.subject.id, provider: this.ai.provider, inputHash: sha(req.untrusted), correlationId: o.cid };

    const gate = await this.prisma.withTenant(o.tenantId, async (tx) => {
      const a = await tx.agent.findUnique({ where: { tenantId_code: { tenantId: o.tenantId, code: o.agentCode } } });
      const promptVersion = a?.promptVersion ?? 'none';
      const reason: BlockReason | null = a ? mayRun(this.card(a), await this.spentToday(tx, o.tenantId, o.agentCode), now) : 'NOT_ACTIVE';
      if (reason) {
        await tx.agentRun.create({ data: { ...base, status: 'BLOCKED', blockReason: reason, promptVersion, output: {} } });
        await this.audit.record(tx, { tenantId: o.tenantId, actorUserId: o.userId, action: 'agent.run_blocked', entityType: 'agent', entityId: o.agentCode, reason, correlationId: o.cid });
      }
      return { reason, promptVersion };
    });
    if (gate.reason) throw new ConflictException({ message: 'The AI helper is not available right now. A person can help you.', reason: gate.reason });

    const t0 = Date.now();
    let reply: AiReply<F>, checked: { value: T; confidence: number };
    try { reply = await this.ai.complete(safe); checked = check(reply.output); } catch (e) {
      this.log.warn(`${o.agentCode} failed: ${e instanceof Error ? e.message : String(e)}`);
      await this.prisma.withTenant(o.tenantId, (tx) => tx.agentRun.create({ data: { ...base, status: 'FAILED', blockReason: (e instanceof Error ? e.message : 'unknown').slice(0, 200), promptVersion: gate.promptVersion, output: {}, latencyMs: Date.now() - t0 } }));
      throw new ServiceUnavailableException({ message: 'The AI helper could not answer. A person can help you.', reason: 'AI_FAILED' });
    }
    const run = await this.prisma.withTenant(o.tenantId, (tx) => tx.agentRun.create({
      data: { ...base, status: 'OK', promptVersion: gate.promptVersion, model: reply.model, output: json(checked.value), confidence: checked.confidence, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens, costMicroUsd: BigInt(reply.costMicroUsd), latencyMs: Date.now() - t0 },
    }));
    return { runId: run.id, value: checked.value };
  }

  /** Asks to use a tool. Never throws on a refusal: the refusal is saved with the caller's transaction and returned. */
  async act(tx: Tx, o: ActInput): Promise<ActResult> {
    const now = o.now;
    const a = await tx.agent.findUnique({ where: { tenantId_code: { tenantId: o.tenantId, code: o.agentCode } } });
    const tool = this.tools.get(o.tool);
    const v = a ? mayUse(this.card(a), tool, o.amountPaisa ?? 0, now) : ({ allow: false, reason: 'NOT_ACTIVE' } as const);
    const status = !v.allow ? 'BLOCKED' : v.mode === 'EXECUTE' ? 'EXECUTED' : v.mode === 'DRAFT' ? 'DRAFTED' : 'PENDING_APPROVAL';
    const act = await tx.agentAction.create({
      data: { tenantId: o.tenantId, runId: o.runId, agentCode: o.agentCode, tool: o.tool, input: json(o.input), amountPaisa: o.amountPaisa === undefined ? null : BigInt(o.amountPaisa), status, blockReason: v.allow ? null : v.reason, subjectType: o.subject.type, subjectId: o.subject.id },
    });
    if (!v.allow || v.mode === 'APPROVAL') await this.audit.record(tx, { tenantId: o.tenantId, action: v.allow ? 'agent.approval_requested' : 'agent.action_blocked', entityType: 'agent_action', entityId: act.id, reason: v.allow ? undefined : v.reason, after: { agent: o.agentCode, tool: o.tool, amountPaisa: o.amountPaisa ?? null }, correlationId: o.cid });
    if (!v.allow) return { status: 'BLOCKED', actionId: act.id, blockReason: v.reason };
    if (v.mode === 'EXECUTE' && tool!.effect === 'ACT') {
      const d = await this.records.decide(tx, { tenantId: o.tenantId, kind: 'AGENT_ACTION', subjectType: o.subject.type, subjectId: o.subject.id, outcome: o.tool.toUpperCase(), by: { type: 'AGENT', agentCode: o.agentCode, runId: o.runId }, at: now, amountPaisa: o.amountPaisa, limitPaisa: Number(a!.limitPaisa) });
      const out = await tool!.run?.(tx, o.input, { tenantId: o.tenantId, subjectId: o.subject.id, now, actionId: act.id, runId: o.runId, cid: o.cid });
      await tx.agentAction.update({ where: { id: act.id }, data: { decisionId: d.id, result: json(out?.result ?? {}) } });
      return { status: 'EXECUTED', actionId: act.id, result: out?.result, sms: out?.sms };
    }
    return { status, actionId: act.id };
  }
}
