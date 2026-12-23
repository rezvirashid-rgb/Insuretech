import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { taka } from '../billing/helpers';
import { formatTaka } from '@rokkhok/shared';
import { AgentRuntime } from './runtime.service';
import { pricesRequest, verifyPrices, type CheckedLine, type PriceItem } from './skills/prices';

const AGENT = 'claims_examiner';
const UNIT = { DAY: ['day(s)', 'দিন'], EACH: ['time(s)', 'বার'], PACKAGE: ['package', 'প্যাকেজ'] } as const;

/** Agent 8. Compares a hospital's bill with the prices agreed with it. It proposes; a person cuts, and a person sends. */
@Injectable()
export class ExaminerService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly clock: ClockService, private readonly audit: AuditService) {}

  async examine(a: AuthContext, cid: string, claimId: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId), subject = { type: 'claim', id: claimId };
    const x = await this.prisma.withTenant(tenantId, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id: claimId }, include: { lines: true, tasks: true } });
      if (!c) throw new NotFoundException('Claim not found');
      if (c.kind !== 'CASHLESS' || c.status !== 'APPROVAL_PENDING' || !c.lines.length) throw new ConflictException('Only a hospital bill that waits for approval can be checked');
      if (c.tasks.some((t) => t.status !== 'PENDING')) throw new ConflictException('This claim is already being approved');
      if (await tx.agentAction.count({ where: { tool: 'apply_price_cuts', subjectId: claimId, status: 'PENDING_APPROVAL' } })) throw new ConflictException('A price cut for this claim already waits for your decision');
      const items = (await tx.tariffItem.findMany({ where: { providerOrgId: c.hospitalOrgId! }, orderBy: { code: 'asc' } })).map((i) => ({ code: i.code, name: i.name, nameBn: i.nameBn, unit: i.unit as PriceItem['unit'], maxPaisa: Number(i.maxPaisa) }));
      if (!items.length) throw new UnprocessableEntityException('No prices are agreed with this hospital');
      return { c, items, lines: c.lines.map((l) => ({ id: l.id, description: l.description, claimedPaisa: Number(l.claimedPaisa), eligiblePaisa: Number(l.eligiblePaisa) })) };
    });
    const { runId, value: checked } = await this.runtime.think({ agentCode: AGENT, tenantId, userId: a.userId, subject, cid }, pricesRequest(x.lines, x.items), (f) => { const v = verifyPrices(f, x.lines, x.items); return { value: v, confidence: v.filter((l) => l.verdict !== 'UNSURE').length / v.length }; });
    const cuts = checked.filter((l) => l.verdict === 'ABOVE'), cutPaisa = cuts.reduce((s, l) => s + l.eligiblePaisa - l.proposedPaisa, 0);
    const assessment = { lines: checked, cutPaisa, payablePaisa: checked.reduce((s, l) => s + l.proposedPaisa, 0), checkByHand: checked.filter((l) => l.verdict === 'UNSURE' || l.verdict === 'NO_PRICE').length, coverFindings: x.c.findings };
    const text = this.letter(x.c.claimNo, checked, x.items);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const act = (tool: string, input: unknown, amountPaisa?: number) => this.runtime.act(tx, { tenantId, agentCode: AGENT, runId, tool, input, amountPaisa, subject, cid, now });
      const draft = await act('draft_assessment', assessment);
      if (draft.status !== 'DRAFTED') return { status: 'BLOCKED', blockReason: draft.blockReason, assessment: null, cut: null, letterId: null };
      const cut = cutPaisa > 0 ? await act('apply_price_cuts', { cuts: cuts.map((l) => ({ lineId: l.lineId, eligiblePaisa: l.proposedPaisa })) }, cutPaisa) : null;
      let letterId: string | null = null;
      if (cut && cut.status === 'PENDING_APPROVAL' && (await act('draft_letter', { claimNo: x.c.claimNo })).status === 'DRAFTED') {
        await tx.letter.updateMany({ where: { claimId, status: 'DRAFT' }, data: { status: 'DISCARDED' } });
        letterId = (await tx.letter.create({ data: { tenantId, claimId, audience: 'HOSPITAL', kind: 'PRICE_ADJUSTMENT', body: text.en, bodyBn: text.bn, agentActionId: cut.actionId } })).id;
      }
      return { status: 'DONE', assessment, cut: cut ? { actionId: cut.actionId, status: cut.status, blockReason: cut.blockReason ?? null, amountPaisa: cutPaisa } : null, letterId };
    });
  }

  private letter(claimNo: string, lines: CheckedLine[], items: { code: string; name: string; nameBn: string; unit: PriceItem['unit'] }[]) {
    const cut = lines.filter((l) => l.verdict === 'ABOVE').map((l) => ({ ...l, of: items.find((i) => i.code === l.item)! })), pay = lines.reduce((s, l) => s + l.proposedPaisa, 0);
    return {
      en: `Claim ${claimNo}\n\nWe checked your bill against the prices agreed between us. These lines are above the agreed price:\n${cut.map((l) => `- ${l.description}: billed ${taka(l.claimedPaisa)}, agreed ${taka(l.agreedPaisa!)} (${l.of.name}, ${l.quantity} ${UNIT[l.of.unit][0]})`).join('\n')}\n\nThe amount we can consider for this bill is ${taka(pay)}. Please do not charge the patient for the difference. If you do not agree, reply within 7 days and one of our people will look at it again.`,
      bn: `দাবি ${claimNo}\n\nআমরা আপনাদের বিল চুক্তির দামের সাথে মিলিয়ে দেখেছি। এই লাইনগুলো চুক্তির দামের বেশি:\n${cut.map((l) => `- ${l.description}: বিল ${formatTaka(l.claimedPaisa, 'bn')}, চুক্তি ${formatTaka(l.agreedPaisa!, 'bn')} (${l.of.nameBn}, ${l.quantity} ${UNIT[l.of.unit][1]})`).join('\n')}\n\nএই বিলের জন্য বিবেচ্য টাকা ${formatTaka(pay, 'bn')}। পার্থক্যের টাকা রোগীর কাছ থেকে নেবেন না। একমত না হলে ৭ দিনের মধ্যে জানান; আমাদের একজন কর্মী আবার দেখবেন।`,
    };
  }

  async latest(tenantId: string, claimId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const d = await tx.agentAction.findFirst({ where: { tool: 'draft_assessment', subjectId: claimId, status: 'DRAFTED' }, orderBy: { createdAt: 'desc' } });
      const cut = d && (await tx.agentAction.findFirst({ where: { runId: d.runId, tool: 'apply_price_cuts' } }));
      return d ? { assessment: d.input, at: d.createdAt, cut: cut ? { actionId: cut.id, status: cut.status, blockReason: cut.blockReason, amountPaisa: Number(cut.amountPaisa) } : null } : { assessment: null, at: null, cut: null };
    });
  }

  /** Only a person sends a letter, and only if what it says has really been decided. */
  async finishLetter(a: AuthContext, cid: string, id: string, send: boolean) {
    const now = await this.clock.now(a.tenantId);
    const out = await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const l = await tx.letter.findUnique({ where: { id } });
      if (!l) throw new NotFoundException('Letter not found');
      if (l.status !== 'DRAFT') throw new ConflictException(`This letter is ${l.status}`);
      const act = l.agentActionId ? await tx.agentAction.findUnique({ where: { id: l.agentActionId } }) : null;
      if (send && act && act.status !== 'EXECUTED') throw new ConflictException('Approve the price cut before you send the letter about it');
      const u = await tx.letter.update({ where: { id }, data: send ? { status: 'SENT', sentByUserId: a.userId, sentAt: now } : { status: 'DISCARDED' } });
      if (send) await tx.claimEvent.create({ data: { tenantId: l.tenantId, claimId: l.claimId, status: 'LETTER_SENT', at: now, actorUserId: a.userId, note: l.kind } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: send ? 'letter.sent' : 'letter.discarded', entityType: 'letter', entityId: id, correlationId: cid });
      return u;
    });
    return out;
  }
  /** What a hospital can read: only letters a person has sent about its own claims. */
  async hospitalLetters(a: AuthContext) {
    return this.prisma.withSystem('hospital letters', async (tx) => {
      const claims = await tx.claim.findMany({ where: { hospitalOrgId: a.orgId }, select: { id: true, claimNo: true } }), no = new Map(claims.map((c) => [c.id, c.claimNo]));
      return (await tx.letter.findMany({ where: { claimId: { in: claims.map((c) => c.id) }, audience: 'HOSPITAL', status: 'SENT' }, orderBy: { sentAt: 'desc' }, take: 50 })).map((l) => ({ id: l.id, claimNo: no.get(l.claimId), body: l.body, bodyBn: l.bodyBn, sentAt: l.sentAt }));
    });
  }
}
