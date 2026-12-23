import { ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Payment, Policy } from '@prisma/client';
import { addSplits, FREQUENCIES, instalments, ZERO_SPLIT, type Frequency, type PremiumSplit } from '@rokkhok/kernel';
import { validateDefinition, type ProductDefinition } from '@rokkhok/product-schemas';
import { SmsPort } from '../../adapters/sms/sms.port';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { accrueCommission } from '../distribution/commission';
import { LedgerService } from '../ledger/ledger.service';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { RecordsService } from '../ledger/records.service';
import { PayoutService, type Paid } from '../payouts/payout.service';
import { EndorsementService } from './endorsement.service';
import { dhakaDate, lockPolicy, splitData, splitOf, taka } from './helpers';

const DAY = 86400000;
const REMIND_DAYS = 7;
const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
export type Sms = { to: string; body: string; kind: string };
const rnd = () => randomBytes(4).toString('hex').toUpperCase();

/**
 * What a policyholder owes us and what we owe them (ADR-015): instalments, reminders, grace, lapse and refunds.
 * Every payment settles exactly one obligation. Money that settles nothing goes straight back.
 */
@Injectable()
export class BillingService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly clock: ClockService, private readonly sms: SmsPort,
    private readonly ledger: LedgerService, private readonly versions: PolicyVersionService, private readonly records: RecordsService, private readonly changes: EndorsementService, private readonly payouts: PayoutService) {}
  onModuleInit() { this.payouts.whenPaid('obligation', (tx, r) => this.refunded(tx, r)); }

  // ---- instalments ----
  /** Life premiums are paid yearly for now: level life instalments come with the life company (R6). */
  assertFrequency(def: ProductDefinition, f: string): asserts f is Frequency {
    if (!(f in FREQUENCIES)) throw new UnprocessableEntityException('Unknown payment frequency');
    if (FREQUENCIES[f as Frequency] > 1 && (def.line !== 'HEALTH' || !def.lifecycle.paymentFrequencies.includes(f as Frequency))) throw new UnprocessableEntityException(`${def.name.en} cannot be paid ${f.toLowerCase().replace('_', '-')}`);
  }
  async plan(tx: Tx, p: Policy, startsAt: Date) {
    const { split } = await this.versions.terms(tx, p);
    return instalments(split, p.paymentFrequency as Frequency, startsAt);
  }
  /** What must be paid now to start the policy. */
  async firstAmount(tx: Tx, p: Policy, now: Date) { return (await this.plan(tx, p, now))[0].split.total; }

  /** At issue: the first instalment is settled by this payment, the rest is billed as receivable. */
  async start(tx: Tx, p: Policy, pay: Payment, startsAt: Date, now: Date): Promise<{ first: PremiumSplit; later: PremiumSplit }> {
    const list = await this.plan(tx, p, startsAt);
    for (const i of list) {
      const paid = i.seq === 1;
      const o = await tx.obligation.create({ data: { tenantId: p.tenantId, policyId: p.id, kind: 'PREMIUM', seq: i.seq, dueAt: i.dueAt, ...splitData(i.split), status: paid ? 'PAID' : 'DUE', paidAt: paid ? now : null } });
      if (paid) await tx.payment.update({ where: { id: pay.id }, data: { obligationId: o.id } });
    }
    return { first: list[0].split, later: list.slice(1).reduce((a, i) => addSplits(a, i.split), ZERO_SPLIT) };
  }

  async money(tx: Tx, p: Policy, at: Date, cid: string) { return { policyId: p.id, tenantId: p.tenantId, at, cid, ...(await this.versions.classify(tx, p)) }; }
  receipt(tx: Tx, pay: Payment, now: Date) { return tx.receipt.create({ data: { tenantId: pay.tenantId, paymentId: pay.id, number: `RCT-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${rnd()}`, regulatorSync: 'SYNCED' } }); }

  /** Creates the payment for one obligation. The oldest instalment is always paid first. */
  async payObligation(a: AuthContext, cid: string, id: string, provider: string) {
    const now = await this.clock.now();
    return this.prisma.withSystem('obligation payment', async (tx) => {
      const o = await tx.obligation.findUnique({ where: { id } });
      const p = o && (await this.owned(tx, a, o.policyId));
      if (!o || !p || o.kind === 'REFUND') throw new NotFoundException('Nothing to pay here');
      if (o.status !== 'DUE') throw new ConflictException(`This payment is ${o.status}`);
      if (p.status !== 'IN_FORCE') throw new ConflictException(`Policy is ${p.status}`);
      if (o.kind === 'PREMIUM' && (await tx.obligation.count({ where: { policyId: p.id, kind: 'PREMIUM', status: 'DUE', seq: { lt: o.seq } } }))) throw new ConflictException('An earlier instalment is still due; please pay that first');
      if (o.endorsementId) { const e = await tx.endorsement.findUniqueOrThrow({ where: { id: o.endorsementId } }); if (e.validUntil < now) throw new ConflictException('This offer has expired; please ask for a new price'); }
      const ref = `${provider}-${randomBytes(6).toString('hex')}`;
      const pay = await tx.payment.create({ data: { tenantId: p.tenantId, policyId: p.id, obligationId: o.id, provider, providerRef: ref, amountPaisa: o.totalPaisa } });
      await this.audit.record(tx, { tenantId: p.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'payment.created', entityType: 'payment', entityId: pay.id, after: { provider, amount: n(o.totalPaisa), obligation: o.kind, seq: o.seq }, correlationId: cid });
      return { paymentId: pay.id, providerRef: ref, amountPaisa: n(o.totalPaisa), redirectUrl: `/mock-pay/${ref}` };
    });
  }

  /** A captured payment for an existing obligation. The caller holds the policy lock. */
  async settle(tx: Tx, p: Policy, pay: Payment, now: Date, cid: string): Promise<{ status: string; sms?: Sms }> {
    const o = await tx.obligation.findUniqueOrThrow({ where: { id: pay.obligationId! } });
    const e = o.endorsementId ? await tx.endorsement.findUniqueOrThrow({ where: { id: o.endorsementId } }) : null;
    const why = o.status !== 'DUE' ? 'already settled or no longer due' : p.status !== 'IN_FORCE' ? `the policy is ${p.status}` : o.totalPaisa !== pay.amountPaisa ? 'the amount has changed' : e && (e.status !== 'PENDING_PAYMENT' || e.validUntil < now) ? 'the offer has expired' : null;
    if (why) return this.giveBack(tx, p, pay, now, cid, why);

    await tx.payment.update({ where: { id: pay.id }, data: { status: 'CAPTURED', capturedAt: now } });
    await tx.obligation.update({ where: { id: o.id }, data: { status: 'PAID', paidAt: now } });
    const receipt = await this.receipt(tx, pay, now), m = await this.money(tx, p, now, cid), s = splitOf(o);
    if (e) {
      const d = await this.records.decide(tx, { tenantId: p.tenantId, kind: 'POLICY_CHANGE', subjectType: 'policy', subjectId: p.id, outcome: 'COVER_CHANGED', by: { type: 'RULE', ruleRef: 'change_when_accepted_and_paid' }, at: now, amountPaisa: s.total });
      await this.ledger.premiumReceived(tx, m, s, pay.id, receipt.number, d.id);
      await this.changes.apply(tx, p, e, now, d.id, cid);
    } else await this.ledger.instalmentReceived(tx, m, s.total, pay.id, receipt.number);
    const accrual = await accrueCommission(tx, p, pay, s.net, now);
    if (accrual) {
      await this.ledger.commissionAccrued(tx, m, n(accrual.amountPaisa), accrual.id);
      await this.audit.record(tx, { tenantId: p.tenantId, action: 'commission.accrued', entityType: 'commission_accrual', entityId: accrual.id, after: { amount: n(accrual.amountPaisa), rateBps: accrual.rateBps }, correlationId: cid });
    }
    await this.audit.record(tx, { tenantId: p.tenantId, action: 'payment.captured', entityType: 'payment', entityId: pay.id, after: { receipt: receipt.number, obligation: o.kind, seq: o.seq }, correlationId: cid });
    await this.outbox.emit(tx, { tenantId: p.tenantId, type: 'PremiumPaid', payload: { policyId: p.id, obligationId: o.id }, correlationId: cid });
    return { status: 'CAPTURED', sms: await this.message(tx, p, 'PAYMENT_RECEIVED', e ? `your change to ${p.number} is active. Receipt ${receipt.number}.` : `${taka(s.total)} received for ${p.number}. Receipt ${receipt.number}.`) };
  }

  /** Money we should not keep: a second payment, or one that came too late. It never enters the books, only the payment record. */
  async giveBack(tx: Tx, p: Policy, pay: Payment, now: Date, cid: string, why: string): Promise<{ status: string; sms?: Sms }> {
    await tx.payment.update({ where: { id: pay.id }, data: { status: 'REFUNDED', capturedAt: now, refundedPaisa: pay.amountPaisa } });
    await this.audit.record(tx, { tenantId: p.tenantId, action: 'payment.returned', entityType: 'payment', entityId: pay.id, after: { amount: n(pay.amountPaisa) }, reason: why, correlationId: cid });
    return { status: 'RETURNED', sms: await this.message(tx, p, 'PAYMENT_RETURNED', `${taka(n(pay.amountPaisa))} for ${p.number ?? 'your policy'} is being returned to you: ${why}.`) };
  }

  // ---- the daily job: reminders, grace, lapse ----
  /** Runs once a day per insurer. Safe to run twice: each notice goes out once and a lapse happens once. */
  async run(tenantId: string, cid: string, actorUserId?: string) {
    const now = await this.clock.now(tenantId);
    const ids = await this.prisma.withTenant(tenantId, async (tx) => (await tx.obligation.findMany({ where: { status: 'DUE', kind: { in: ['PREMIUM', 'ENDORSEMENT'] }, dueAt: { lte: new Date(now.getTime() + REMIND_DAYS * DAY) } }, select: { policyId: true }, distinct: ['policyId'] })).map((o) => o.policyId));
    const out = { checked: ids.length, reminded: 0, overdue: 0, lapsed: 0, offersExpired: 0 };
    for (const id of ids) {
      // One short transaction per policy: a problem with one never stops the others.
      const sms = await this.prisma.withTenant(tenantId, async (tx) => {
        const p = await lockPolicy(tx, id);
        if (p.status !== 'IN_FORCE') return null;
        if (await this.changes.expireOffer(tx, p, now, cid)) out.offersExpired++;
        const o = await tx.obligation.findFirst({ where: { policyId: id, kind: 'PREMIUM', status: 'DUE' }, orderBy: { seq: 'asc' } });
        if (!o || o.dueAt.getTime() > now.getTime() + REMIND_DAYS * DAY) return null;
        const graceEnds = await this.graceEnds(tx, p, o.dueAt);
        if (graceEnds <= now) { out.lapsed++; return this.lapse(tx, p, graceEnds, now, cid, actorUserId); }
        const notice = o.dueAt <= now ? 'OVERDUE' : 'UPCOMING';
        if (o.lastNotice === notice) return null;
        await tx.obligation.update({ where: { id: o.id }, data: { lastNotice: notice } });
        if (notice === 'OVERDUE') { out.overdue++; return this.message(tx, p, 'PREMIUM_OVERDUE', `${taka(n(o.totalPaisa))} for ${p.number} was due on ${dhakaDate(o.dueAt)}. You are still covered until ${dhakaDate(graceEnds)}; please pay before then.`); }
        out.reminded++;
        return this.message(tx, p, 'PREMIUM_REMINDER', `${taka(n(o.totalPaisa))} for ${p.number} is due on ${dhakaDate(o.dueAt)}.`);
      });
      if (sms) await this.sms.send(sms);
    }
    return out;
  }

  async definition(tx: Tx, productVersionId: string): Promise<ProductDefinition> {
    const d = validateDefinition((await tx.productVersion.findUniqueOrThrow({ where: { id: productVersionId } })).definition);
    if (!d.ok) throw new UnprocessableEntityException('Product definition invalid');
    return d.definition;
  }
  private async graceEnds(tx: Tx, p: Policy, dueAt: Date) {
    const end = new Date(dueAt.getTime() + (await this.definition(tx, p.productVersionId)).lifecycle.graceDays * DAY);
    return p.endsAt && p.endsAt < end ? p.endsAt : end;
  }

  /** Cover ends when grace ends, not when we notice. A loss before that moment is still covered. */
  private async lapse(tx: Tx, p: Policy, at: Date, now: Date, cid: string, actorUserId?: string): Promise<Sms | undefined> {
    await tx.policy.update({ where: { id: p.id }, data: { status: 'LAPSED' } });
    const d = await this.records.decide(tx, { tenantId: p.tenantId, kind: 'POLICY_LAPSE', subjectType: 'policy', subjectId: p.id, outcome: 'LAPSED', by: { type: 'RULE', ruleRef: 'grace_period_ended' }, at: now, reason: `Instalment unpaid at the end of grace on ${dhakaDate(at)}` });
    await this.versions.record(tx, p.id, { reason: 'LAPSED', effectiveFrom: at, recordedAt: now, decisionId: d.id });
    await this.writeOff(tx, p, now, cid, d.id);
    await this.audit.record(tx, { tenantId: p.tenantId, actorUserId, action: 'policy.lapsed', entityType: 'policy', entityId: p.id, after: { coverEnded: at.toISOString() }, correlationId: cid });
    await this.outbox.emit(tx, { tenantId: p.tenantId, type: 'PolicyLapsed', payload: { policyId: p.id }, correlationId: cid });
    return this.message(tx, p, 'POLICY_LAPSED', `${p.number} ended on ${dhakaDate(at)} because an instalment was not paid. Anything that happened before that date is still covered. You can buy a new policy at any time.`);
  }

  /** Full cancellation: nothing is due any more. The caller reverses the entries. */
  async stop(tx: Tx, policyId: string) {
    await this.changes.withdrawOffer(tx, policyId);
    await tx.obligation.updateMany({ where: { policyId, status: 'DUE' }, data: { status: 'CANCELLED' } });
  }

  /** Cancels everything still due and takes it out of the books. Used by lapse and by expiry. */
  async writeOff(tx: Tx, p: Policy, now: Date, cid: string, decisionId: string) {
    await this.changes.withdrawOffer(tx, p.id);
    const due = await tx.obligation.findMany({ where: { policyId: p.id, kind: 'PREMIUM', status: 'DUE' } });
    if (!due.length) return;
    await tx.obligation.updateMany({ where: { id: { in: due.map((o) => o.id) } }, data: { status: 'CANCELLED' } });
    await this.ledger.premiumWrittenOff(tx, await this.money(tx, p, now, cid), due.reduce((s, o) => addSplits(s, splitOf(o)), ZERO_SPLIT), decisionId);
  }

  // ---- refunds: finance maker instructs, a different checker releases ----
  async refunds(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.obligation.findMany({ where: { kind: 'REFUND' }, orderBy: { createdAt: 'desc' }, take: 200 });
      const pols = new Map((await tx.policy.findMany({ where: { id: { in: rows.map((r) => r.policyId) } }, select: { id: true, number: true } })).map((p) => [p.id, p.number]));
      return rows.map((r) => ({ id: r.id, policyId: r.policyId, number: pols.get(r.policyId), amountPaisa: n(r.totalPaisa), status: r.status, makerUserId: r.makerUserId, createdAt: r.createdAt, paidAt: r.paidAt }));
    });
  }
  async refundStep(a: AuthContext, cid: string, id: string, step: 'instruct' | 'release') {
    const now = await this.clock.now(a.tenantId);
    const payoutId = await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const o = await tx.obligation.findFirst({ where: { id, kind: 'REFUND' } });
      if (!o) throw new NotFoundException('Refund not found');
      const p = await lockPolicy(tx, o.policyId);
      const [from, to] = step === 'instruct' ? ['DUE', 'PENDING_RELEASE'] : ['PENDING_RELEASE', 'SENDING'];
      if (step === 'release' && o.makerUserId === a.userId) throw new ForbiddenException('Maker-checker: the releaser must differ from the person who instructed the refund');
      const u = await tx.obligation.updateMany({ where: { id, status: from }, data: step === 'instruct' ? { status: to, makerUserId: a.userId } : { status: to, checkerUserId: a.userId } });
      if (!u.count) throw new ConflictException(`Refund is ${o.status}`);
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: step === 'instruct' ? 'refund.instructed' : 'refund.released', entityType: 'obligation', entityId: id, after: { amount: n(o.totalPaisa) }, correlationId: cid });
      if (step === 'instruct') return null;
      const party = p.partyId ? await tx.party.findUnique({ where: { id: p.partyId } }) : null;
      const d = await this.records.decide(tx, { tenantId: o.tenantId, kind: 'PAYMENT_RELEASE', subjectType: 'policy', subjectId: o.policyId, outcome: 'REFUND_RELEASED', by: { type: 'PERSON', userId: a.userId, authority: 'FINANCE_CHECKER' }, at: now, amountPaisa: n(o.totalPaisa) });
      return (await this.payouts.create(tx, { tenantId: o.tenantId, source: { type: 'obligation', id }, amountPaisa: n(o.totalPaisa), title: `Refund ${p.number}`, decisionId: d.id, at: now, partyId: party?.id, payeeName: party?.fullName ?? 'Company' })).id;
    });
    if (!payoutId) return { id, status: 'PENDING_RELEASE' };
    const payout = await this.payouts.send(a.tenantId!, payoutId, cid);
    return { id, status: payout === 'PAID' ? 'PAID' : 'SENDING', payout };
  }
  /** The refund has arrived: now it leaves our books. */
  private async refunded(tx: Tx, r: Paid): Promise<Sms | undefined> {
    const o = await tx.obligation.update({ where: { id: r.sourceId }, data: { status: 'PAID', paidAt: r.at, providerRef: r.reference } }), p = await lockPolicy(tx, o.policyId);
    await this.ledger.refundPaid(tx, await this.money(tx, p, r.at, r.cid), r.amountPaisa, o.id, r.decisionId);
    return this.message(tx, p, 'REFUND_PAID', `${taka(r.amountPaisa)} was refunded for ${p.number}.`);
  }

  // ---- views ----
  /** A policy the caller may manage: their own, or their company's group policy. */
  async owned(tx: Tx, a: AuthContext, policyId: string) {
    const p = await tx.policy.findUnique({ where: { id: policyId } });
    const party = p?.partyId ? await tx.party.findUnique({ where: { id: p.partyId }, select: { userId: true } }) : null;
    return p && (party?.userId === a.userId || (p.groupOrgId && p.groupOrgId === a.orgId && a.roles.includes('CORPORATE_HR'))) ? p : null;
  }
  async statement(a: AuthContext, policyId: string) {
    const now = await this.clock.now();
    return this.prisma.withSystem('billing statement', async (tx) => {
      const p = await this.owned(tx, a, policyId);
      if (!p) throw new NotFoundException('Policy not found');
      const rows = await tx.obligation.findMany({ where: { policyId }, orderBy: [{ dueAt: 'asc' }, { seq: 'asc' }] });
      const next = p.status === 'IN_FORCE' ? rows.find((o) => o.kind === 'PREMIUM' && o.status === 'DUE') : undefined;
      const graceEndsAt = next ? await this.graceEnds(tx, p, next.dueAt) : null;
      const e = await tx.endorsement.findFirst({ where: { policyId, status: { in: ['REFERRED', 'PENDING_PAYMENT'] } } });
      return {
        policyId, status: p.status, paymentFrequency: p.paymentFrequency,
        instalments: rows.filter((o) => o.kind === 'PREMIUM').map((o) => ({ id: o.id, seq: o.seq, dueAt: o.dueAt, amountPaisa: n(o.totalPaisa), status: o.status, paidAt: o.paidAt })),
        next: next ? { id: next.id, seq: next.seq, dueAt: next.dueAt, amountPaisa: n(next.totalPaisa), overdue: next.dueAt <= now, graceEndsAt } : null,
        refunds: rows.filter((o) => o.kind === 'REFUND').map((o) => ({ amountPaisa: n(o.totalPaisa), status: o.status })),
        change: e ? { ...this.changes.view(e), obligationId: rows.find((o) => o.endorsementId === e.id && o.status === 'DUE')?.id ?? null } : null,
      };
    });
  }
  async overview(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const due = await tx.obligation.findMany({ where: { kind: 'PREMIUM', status: 'DUE' }, orderBy: { dueAt: 'asc' } });
      const overdue = due.filter((o) => o.dueAt <= now).slice(0, 100);
      const pols = new Map((await tx.policy.findMany({ where: { id: { in: overdue.map((o) => o.policyId) } } })).map((p) => [p.id, p]));
      return {
        receivablePaisa: due.reduce((s, o) => s + n(o.totalPaisa), 0), overduePaisa: due.filter((o) => o.dueAt <= now).reduce((s, o) => s + n(o.totalPaisa), 0), lapsedPolicies: await tx.policy.count({ where: { status: 'LAPSED' } }),
        overdue: await Promise.all(overdue.map(async (o) => ({ policyId: o.policyId, number: pols.get(o.policyId)?.number, seq: o.seq, dueAt: o.dueAt, amountPaisa: n(o.totalPaisa), graceEndsAt: await this.graceEnds(tx, pols.get(o.policyId)!, o.dueAt) }))),
      };
    });
  }

  /** To the policyholder, or for a group policy to the person who set it up. */
  private async message(tx: Tx, p: Policy, kind: string, text: string): Promise<Sms | undefined> {
    const to = p.partyId ? (await tx.party.findUnique({ where: { id: p.partyId } }))?.mobile : (await tx.user.findUnique({ where: { id: p.createdByUserId } }))?.mobile;
    return to ? { to, kind, body: `Rokkhok: ${text} (synthetic demo)` } : undefined;
  }
}
