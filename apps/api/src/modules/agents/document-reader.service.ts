import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ClockService } from '../../platform/clock/clock.service';
import { ClaimsService } from '../claims/claims.service';
import type { LineIn } from '../claims/rules';
import { RecordsService } from '../ledger/records.service';
import { AgentRuntime } from './runtime.service';
import { billRequest, SERIOUS, verifyReading, type BillReading } from './skills/bill';

const AGENT = 'document_reader';
interface Draft { reading: BillReading; documentHash: string }

/** Agent 6. Reads a bill into claim lines. The hospital desk confirms or corrects them; only then is there a claim. */
@Injectable()
export class DocumentReaderService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly claims: ClaimsService, private readonly records: RecordsService, private readonly clock: ClockService) {}

  async read(a: AuthContext, cid: string, preAuthId: string, billText: string) {
    const now = await this.clock.now();
    const ctx = await this.prisma.withSystem('bill reading', async (tx) => {
      const pa = await tx.preAuth.findFirst({ where: { id: preAuthId, hospitalOrgId: a.orgId } });
      if (!pa) throw new NotFoundException('Pre-authorisation not found');
      if (!['APPROVED', 'PARTIALLY_APPROVED'].includes(pa.status)) throw new ConflictException(`Pre-authorisation is ${pa.status}`);
      const { coverages } = await this.claims.policyContext(tx, pa.policyId);
      return { tenantId: pa.tenantId, benefits: coverages.map((c) => ({ code: c.code, name: c.name.en })) };
    });
    const subject = { type: 'pre_auth', id: preAuthId };
    const { runId, value: reading } = await this.runtime.think({ agentCode: AGENT, tenantId: ctx.tenantId, userId: a.userId, subject, cid }, billRequest(billText, ctx.benefits), (f) => { const r = verifyReading(billText, ctx.benefits, f); return { value: r, confidence: r.confidence }; });
    const draft: Draft = { reading, documentHash: createHash('sha256').update(billText).digest('hex') };
    const act = await this.prisma.withTenant(ctx.tenantId, (tx) => this.runtime.act(tx, { tenantId: ctx.tenantId, agentCode: AGENT, runId, tool: 'draft_claim_lines', input: draft, amountPaisa: reading.totalPaisa, subject, cid, now }));
    const notice = 'Read by an AI assistant. Check every line against the paper bill before you submit.';
    if (act.status === 'BLOCKED') return { status: 'BLOCKED' as const, reason: act.blockReason, actionId: act.actionId, notice: 'This bill is above what the AI reader may handle. Please type the lines by hand.', reading: null };
    return { status: 'DRAFTED' as const, actionId: act.actionId, notice, reading, benefits: ctx.benefits };
  }

  /** The person's version is what counts. What they changed is kept, as the honest score of the reader. */
  async confirm(a: AuthContext, cid: string, preAuthId: string, b: { actionId: string; lines: LineIn[] }) {
    const now = await this.clock.now();
    const act = await this.prisma.withSystem('bill confirmation', (tx) => tx.agentAction.findFirst({ where: { id: b.actionId, agentCode: AGENT, tool: 'draft_claim_lines', subjectId: preAuthId } }));
    if (!act) throw new NotFoundException('Reading not found');
    if (act.status !== 'DRAFTED') throw new ConflictException(`This reading is ${act.status}`);
    const draft = act.input as unknown as Draft;
    const key = (l: { benefit: string; amountPaisa: number }) => `${l.benefit}|${l.amountPaisa}`;
    const before = draft.reading.lines.map(key), after = b.lines.map(key);
    const changed = before.length !== after.length || before.some((k, i) => k !== after[i]);
    return this.claims.finalBill(a, cid, preAuthId, { lines: b.lines, statedTotalPaisa: draft.reading.statedTotalPaisa ?? undefined, documentHash: draft.documentHash }, async (tx, claim) => {
      const n = await tx.agentAction.updateMany({ where: { id: act.id, status: 'DRAFTED' }, data: { status: 'CONFIRMED', decidedByUserId: a.userId, decidedAt: now, result: { claimId: claim.id, changed } } });
      if (!n.count) throw new ConflictException('This reading was already used');
      await tx.agentRun.update({ where: { id: act.runId }, data: { humanOverride: { changed, readLines: before.length, submittedLines: after.length } } });
      await this.records.addEvidence(tx, [{ tenantId: claim.tenantId, subjectType: 'claim', subjectId: claim.id, kind: 'AI_READING', source: AGENT, sha256: draft.documentHash, capturedAt: now, detail: { runId: act.runId, confidence: draft.reading.confidence, changedByPerson: changed, warnings: draft.reading.warnings.map((w) => w.code) }, userId: a.userId }]);
      const serious = draft.reading.warnings.filter((w) => SERIOUS.has(w.code));
      if (serious.length) await this.runtime.act(tx, { tenantId: claim.tenantId, agentCode: AGENT, runId: act.runId, tool: 'flag_claim_for_review', input: { code: serious[0].code, message: serious.map((w) => w.message).join(' ') }, subject: { type: 'claim', id: claim.id }, cid, now });
    });
  }
}
