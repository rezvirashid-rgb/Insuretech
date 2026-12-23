import { normalizeBdMobile } from '@rokkhok/shared';
import { WALLET_COMPANIES } from '../../adapters/wallet/wallet.port';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Prisma, type Policy } from '@prisma/client';
import { quote, validateDefinition, wording } from '@rokkhok/product-schemas';
import { SmsPort } from '../../adapters/sms/sms.port';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import { env } from '../../platform/env';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { BillingService, type Sms } from '../billing/billing.service';
import { lockPolicy } from '../billing/helpers';
import { accrueCommission, clawbackCommission } from '../distribution/commission';
import { LedgerService } from '../ledger/ledger.service';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { RecordsService } from '../ledger/records.service';
import { cohortOf } from '@rokkhok/kernel';
import { ClimateService } from '../climate/climate.service';
import { isMinor, kycTierFor, maskNid, mockNidCheck } from './kyc';

export interface NomineeIn { name: string; relation: string; sharePct: number; dob?: string; appointeeName?: string }
export interface ProposalIn { quoteId: string; nid: string; dob: string; insured: Record<string, unknown>; nominees: NomineeIn[]; consentAccepted: boolean; paymentFrequency?: string }
const FREE_LOOK_DAYS = 15;
const json = (v: unknown) => v as Prisma.InputJsonValue;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
const addYears = (d: Date, n: number) => { const x = new Date(d); x.setFullYear(x.getFullYear() + n); return x; };
export const sign = (ref: string, status: string, amount: number) => createHmac('sha256', env().PAYMENT_WEBHOOK_SECRET).update(`${ref}|${status}|${amount}`).digest('hex');

export function validateNominees(line: string, nominees: NomineeIn[], now: Date) {
  if (line === 'LIFE' && nominees.length === 0) throw new UnprocessableEntityException('Life policies need at least one nominee');
  if (nominees.length) {
    if (nominees.reduce((a, n) => a + n.sharePct, 0) !== 100) throw new UnprocessableEntityException('Nominee shares must total 100%');
    for (const n of nominees) if (n.dob && isMinor(n.dob, now) && !n.appointeeName) throw new UnprocessableEntityException(`Nominee ${n.name} is a minor and needs an appointee`);
  }
}

@Injectable()
export class PurchaseService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly clock: ClockService, private readonly sms: SmsPort,
    private readonly ledger: LedgerService, private readonly versions: PolicyVersionService, private readonly records: RecordsService, private readonly billing: BillingService, private readonly climate: ClimateService) {}

  private view(p: any) {
    const { premiumPaisa, ...rest } = p;
    return { ...rest, premiumPaisa: Number(premiumPaisa), payments: p.payments?.map((x: any) => ({ ...x, amountPaisa: Number(x.amountPaisa), refundedPaisa: Number(x.refundedPaisa) })) };
  }
  private async party(tx: Tx, userId: string) {
    const party = await tx.party.findUnique({ where: { userId } });
    if (!party) throw new ForbiddenException('Only registered customers can do this');
    return party;
  }
  private async mine(tx: Tx, a: AuthContext, id: string) {
    const party = await this.party(tx, a.userId);
    const p = await tx.policy.findFirst({ where: { id, partyId: party.id }, include: { nominees: true, payments: { include: { receipt: true } } } });
    if (!p) throw new NotFoundException('Policy not found');
    return { p, party };
  }

  // ---- proposal ----
  async propose(a: AuthContext, cid: string, b: ProposalIn) {
    if (!b.consentAccepted) throw new UnprocessableEntityException('Consent is required to proceed');
    const now = await this.clock.now(); await this.climate.refresh(now);
    const out = await this.prisma.withSystem('proposal', async (tx) => {
      const party = await this.party(tx, a.userId);
      const q = await tx.quote.findUnique({ where: { id: b.quoteId } });
      if (!q) throw new NotFoundException('Quote not found');
      if (q.expiresAt < now) throw new ConflictException('Quote has expired; please re-quote');
      const result = q.result as any;
      if (result.status !== 'OK' || !result.premium) throw new UnprocessableEntityException('This quote cannot be purchased');
      validateNominees(q.line, b.nominees, now);
      const paymentFrequency = b.paymentFrequency ?? 'ANNUAL';
      this.billing.assertFrequency(await this.billing.definition(tx, q.productVersionId), paymentFrequency);
      if (q.line === 'MOTOR' && !((b.insured as any)?.registration && (b.insured as any)?.chassis)) throw new UnprocessableEntityException('Motor proposals need insured.registration and insured.chassis');

      // e-KYC (mock). Tier depends on product and sum insured.
      const sum = (q.input as any)?.sumAssured as number | undefined;
      const tier = kycTierFor(q.line, sum);
      const check = mockNidCheck(b.nid, b.dob);
      await tx.kycRecord.create({ data: { partyId: party.id, tier, method: 'NID_MOCK', status: check.ok ? 'VERIFIED' : 'FAILED', evidence: json({ nidMasked: maskNid(b.nid), dob: b.dob, reason: check.reason ?? null }) } });
      // Commit the failed attempt (audit evidence) and throw after the transaction, otherwise the rollback would erase it.
      if (!check.ok) return { kycFailed: check.reason ?? 'e-KYC failed' } as const;

      const decision: string = result.underwriting?.decision ?? 'ACCEPT';
      const status = decision === 'DECLINE' ? 'DECLINED' : decision === 'REFER' ? 'UW_REFERRED' : 'PAYMENT_PENDING';
      const pol = await tx.policy.create({
        data: {
          tenantId: q.tenantId, line: q.line, productVersionId: q.productVersionId, quoteId: q.id, partyId: party.id, premiumPaisa: BigInt(result.premium.total),
          input: json(q.input), insured: json(b.insured), paymentFrequency, status, uwDecision: decision, uwReason: result.underwriting?.reason?.en ?? null, createdByUserId: a.userId,
          nominees: { create: b.nominees.map((n) => ({ tenantId: q.tenantId, ...n })) },
        },
        include: { nominees: true },
      });
      if (q.line === 'CLIMATE') await this.climate.hold(tx, pol, [{ memberNo: '', partyId: party.id, name: party.fullName, mobile: party.mobile }], now);
      await this.records.decide(tx, { tenantId: q.tenantId, kind: 'UNDERWRITING', subjectType: 'policy', subjectId: pol.id, outcome: decision, by: { type: 'RULE', ruleRef: `product_version:${q.productVersionId}#${result.underwriting?.ruleId ?? 'default_accept'}` }, at: now, amountPaisa: result.premium.total, reason: result.underwriting?.reason?.en });
      await tx.consent.create({ data: { partyId: party.id, tenantId: q.tenantId, purpose: 'POLICY_ISSUANCE', recipient: 'INSURER', dataCategories: json(['identity', 'contact', 'insured_details']) } });
      await this.audit.record(tx, { tenantId: q.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'policy.proposed', entityType: 'policy', entityId: pol.id, after: { status, kycTier: tier }, correlationId: cid });
      await this.outbox.emit(tx, { tenantId: q.tenantId, type: 'ProposalSubmitted', payload: { policyId: pol.id, status }, correlationId: cid });
      return { ...this.view(pol), kycTier: tier };
    });
    if ('kycFailed' in out) throw new UnprocessableEntityException({ message: 'e-KYC failed', reason: out.kycFailed });
    return out;
  }

  // ---- payment ----
  async createPayment(a: AuthContext, cid: string, id: string, provider: string) {
    return this.prisma.withSystem('payment intent', async (tx) => {
      const { p } = await this.mine(tx, a, id);
      if (p.status !== 'PAYMENT_PENDING') throw new ConflictException(`Policy is ${p.status}; nothing to pay`);
      return this.makeIntent(tx, p, provider, a, cid);
    });
  }
  /** The first payment: the whole year, or the first instalment. */
  async makeIntent(tx: Tx, p: Policy, provider: string, a: AuthContext, cid: string) {
    const amount = await this.billing.firstAmount(tx, p, await this.clock.now());
    const ref = `${provider}-${randomBytes(6).toString('hex')}`;
    const pay = await tx.payment.create({ data: { tenantId: p.tenantId, policyId: p.id, provider, providerRef: ref, amountPaisa: BigInt(amount) } });
    await this.audit.record(tx, { tenantId: p.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'payment.created', entityType: 'payment', entityId: pay.id, after: { provider, amount }, correlationId: cid });
    return { paymentId: pay.id, providerRef: ref, amountPaisa: amount, redirectUrl: `/mock-pay/${ref}` };
  }

  /** Provider callback. Signature-checked, amount-checked and idempotent (a replay returns the stored outcome). */
  async callback(provider: string, body: { providerRef: string; status: 'SUCCESS' | 'FAILED'; amount: number }, signature: string | undefined, cid: string) {
    const want = Buffer.from(sign(body.providerRef, body.status, body.amount));
    const got = Buffer.from(signature ?? '');
    if (want.length !== got.length || !timingSafeEqual(want, got)) throw new ForbiddenException('Bad signature');
    const now = await this.clock.now();
    let smsJob: Sms | null = null;
    await this.climate.refresh(now);
    const out = await this.prisma.withSystem('payment callback', async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${body.providerRef}))`;
      const pay = await tx.payment.findUnique({ where: { providerRef: body.providerRef }, include: { receipt: true } });
      if (!pay || pay.provider !== provider) throw new NotFoundException('Unknown payment');
      if (Number(pay.amountPaisa) !== body.amount) throw new UnprocessableEntityException('Amount mismatch');
      if (pay.status !== 'CREATED') return { idempotent: true, status: pay.status, policyId: pay.policyId };
      if (body.status === 'FAILED') {
        await tx.payment.update({ where: { id: pay.id }, data: { status: 'FAILED' } });
        await this.audit.record(tx, { tenantId: pay.tenantId, action: 'payment.failed', entityType: 'payment', entityId: pay.id, correlationId: cid });
        return { idempotent: false, status: 'FAILED', policyId: pay.policyId };
      }
      const pol = await lockPolicy(tx, pay.policyId);
      if (pay.obligationId || pol.status !== 'PAYMENT_PENDING') {
        // An instalment, the price of a change, or money that should go straight back (a second first payment).
        const r = pay.obligationId ? await this.billing.settle(tx, pol, pay, now, cid) : await this.billing.giveBack(tx, pol, pay, now, cid, pol.status === 'IN_FORCE' ? 'this policy is already paid' : `the policy is ${pol.status}`);
        smsJob = r.sms ?? null;
        return { idempotent: false, status: r.status, policyId: pol.id, number: pol.number };
      }
      // Climate: is there still room, and is the river still far enough from the line? If not, the money goes straight back.
      const season = pol.line === 'CLIMATE' ? await this.climate.start(tx, pol, now) : null;
      if (season && 'refused' in season) {
        await tx.policy.update({ where: { id: pol.id }, data: { status: 'DECLINED', uwReason: season.refused } });
        const r = await this.billing.giveBack(tx, pol, pay, now, cid, season.refused); smsJob = r.sms ?? null;
        return { idempotent: false, status: r.status, policyId: pol.id, number: null };
      }
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: pay.tenantId } });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${pay.tenantId + 'policy-no'}))`;
      const seq = (await tx.policy.count({ where: { tenantId: pay.tenantId, number: { not: null } } })) + 1;
      const number = `${tenant.code}-${pol.line[0]}-${now.getFullYear()}-${String(seq).padStart(6, '0')}`;
      const term = pol.line === 'LIFE' ? Number((pol.input as any).termYears ?? 1) : 1;
      const rnd = () => randomBytes(4).toString('hex').toUpperCase();
      await tx.payment.update({ where: { id: pay.id }, data: { status: 'CAPTURED', capturedAt: now } });
      const receipt = await tx.receipt.create({ data: { tenantId: pay.tenantId, paymentId: pay.id, number: `RCT-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${rnd()}`, regulatorSync: 'SYNCED' } });
      // A renewal starts when the policy it renews ends (or now, if that has already passed).
      const prior = pol.renewalOfId ? await tx.policy.findUnique({ where: { id: pol.renewalOfId }, select: { endsAt: true } }) : null;
      const start = season ? season.from : prior?.endsAt && prior.endsAt > now ? prior.endsAt : now;
      const issued = await tx.policy.update({
        where: { id: pol.id },
        data: { status: 'IN_FORCE', number, regulatorId: `IIMS-DEMO-${rnd()}${rnd()}`, ecardToken: randomBytes(8).toString('hex'), startsAt: start, endsAt: season ? season.to : addYears(start, term), freeLookUntil: addDays(now, FREE_LOOK_DAYS) },
      });
      // Kernel: the decision to issue, the policy's first version, and the money, all in this transaction.
      const { fund } = await this.versions.terms(tx, pol);
      const { first: paid, later } = await this.billing.start(tx, pol, pay, start, now);
      if (paid.total !== Number(pay.amountPaisa)) throw new UnprocessableEntityException('Amount mismatch');
      const issue = await this.records.decide(tx, { tenantId: pay.tenantId, kind: 'POLICY_ISSUE', subjectType: 'policy', subjectId: pol.id, outcome: 'ISSUED', by: { type: 'RULE', ruleRef: 'issue_when_accepted_and_paid' }, at: now, amountPaisa: paid.total });
      await this.versions.record(tx, pol.id, { reason: 'ISSUED', effectiveFrom: start, recordedAt: now, decisionId: issue.id });
      const money = { policyId: pol.id, tenantId: pay.tenantId, businessLine: pol.line, fund, cohort: cohortOf(start), at: now, cid };
      await this.ledger.premiumReceived(tx, money, paid, pay.id, receipt.number, issue.id);
      await this.ledger.premiumBilled(tx, money, later, issue.id);
      const accrual = await accrueCommission(tx, pol, pay, paid.net, now);
      if (accrual) await this.ledger.commissionAccrued(tx, money, Number(accrual.amountPaisa), accrual.id);
      if (accrual) await this.audit.record(tx, { tenantId: pay.tenantId, action: 'commission.accrued', entityType: 'commission_accrual', entityId: accrual.id, after: { amount: Number(accrual.amountPaisa), rateBps: accrual.rateBps }, correlationId: cid });
      await this.audit.record(tx, { tenantId: pay.tenantId, action: 'payment.captured', entityType: 'payment', entityId: pay.id, after: { receipt: receipt.number }, correlationId: cid });
      await this.audit.record(tx, { tenantId: pay.tenantId, action: 'policy.issued', entityType: 'policy', entityId: pol.id, after: { number, regulatorId: issued.regulatorId }, correlationId: cid });
      await this.outbox.emit(tx, { tenantId: pay.tenantId, type: 'PolicyIssued', payload: { policyId: pol.id, number }, correlationId: cid });
      if (pol.partyId) {
        const party = await tx.party.findUnique({ where: { id: pol.partyId } });
        if (party?.mobile) smsJob = { to: party.mobile, kind: 'POLICY_ISSUED', body: `Rokkhok: policy ${number} is in force. e-receipt ${receipt.number}. (synthetic demo)` };
      }
      return { idempotent: false, status: 'CAPTURED', policyId: pol.id, number };
    });
    if (smsJob) await this.sms.send(smsJob);
    return out;
  }

  async amountOf(ref: string) {
    const p = await this.prisma.withSystem('payment lookup', (tx) => tx.payment.findUnique({ where: { providerRef: ref } }));
    if (!p) throw new NotFoundException('Unknown payment');
    return Number(p.amountPaisa);
  }

  // ---- servicing ----
  async myPolicies(a: AuthContext) {
    return this.prisma.withSystem('my policies', async (tx) => {
      const party = await this.party(tx, a.userId);
      const rows = await tx.policy.findMany({ where: { partyId: party.id }, include: { nominees: true, payments: { include: { receipt: true } } }, orderBy: { createdAt: 'desc' } });
      const versions = await tx.productVersion.findMany({ where: { id: { in: rows.map((r) => r.productVersionId) } }, include: { product: { include: { tenant: true } } } });
      const vm = new Map(versions.map((v) => [v.id, v])), covers = await this.climate.mine(tx, party.id);
      const changeable = (r: Policy) => (r.line !== 'HEALTH' ? [] : ((vm.get(r.productVersionId)?.definition as any)?.inputs ?? []).filter((f: any) => ['plan', 'spouse', 'children'].includes(f.key)));
      return rows.map((r) => ({ ...this.view(r), climate: covers.get(r.id), changeable: changeable(r), productName: (vm.get(r.productVersionId)?.definition as any)?.name, insurer: vm.get(r.productVersionId)?.product.tenant.name, insurerBn: vm.get(r.productVersionId)?.product.tenant.nameBn }));
    });
  }
  async myPolicy(a: AuthContext, id: string) { return this.prisma.withSystem('my policy', async (tx) => this.view((await this.mine(tx, a, id)).p)); }

  /** The policy document, written from the rules this policy was sold on and the cover in force now (ADR-018). */
  async myWording(a: AuthContext, id: string) {
    return this.prisma.withSystem('my policy wording', async (tx) => {
      const { p } = await this.mine(tx, a, id);
      const d = validateDefinition((await tx.productVersion.findUniqueOrThrow({ where: { id: p.productVersionId } })).definition);
      if (!d.ok) throw new UnprocessableEntityException('Product definition invalid');
      return { ...wording(d.definition, p.input as Record<string, unknown>), policyNumber: p.number, startsAt: p.startsAt, endsAt: p.endsAt };
    });
  }

  async freeLookCancel(a: AuthContext, cid: string, id: string) {
    const now = await this.clock.now();
    return this.prisma.withSystem('free-look cancel', async (tx) => {
      await lockPolicy(tx, id);
      const { p } = await this.mine(tx, a, id);
      if (p.status !== 'IN_FORCE') throw new ConflictException(`Policy is ${p.status}`);
      if (!p.freeLookUntil || now > p.freeLookUntil) throw new ConflictException('Free-look period has ended');
      if (await tx.claim.count({ where: { policyId: id, status: { notIn: ['REJECTED', 'WITHDRAWN'] } } })) throw new ConflictException('A policy with a claim cannot be cancelled for a full refund');
      // Everything paid so far comes back, instalments and paid changes included.
      const pays = p.payments.filter((x) => x.status === 'CAPTURED'), refunded = pays.reduce((s, x) => s + Number(x.amountPaisa), 0);
      for (const pay of pays) await tx.payment.update({ where: { id: pay.id }, data: { status: 'REFUNDED', refundedPaisa: pay.amountPaisa } });
      await this.billing.stop(tx, id); await this.climate.end(tx, id);
      const u = await tx.policy.update({ where: { id }, data: { status: 'CANCELLED' } });
      const d = await this.records.decide(tx, { tenantId: p.tenantId, kind: 'POLICY_CANCELLATION', subjectType: 'policy', subjectId: id, outcome: 'CANCELLED', by: { type: 'PERSON', userId: a.userId, authority: 'POLICYHOLDER' }, at: now, amountPaisa: refunded, ruleRef: 'free_look_full_refund' });
      await this.versions.record(tx, id, { reason: 'CANCELLED', effectiveFrom: now, recordedAt: now, actorUserId: a.userId, decisionId: d.id });
      const undo = { tenantId: p.tenantId, at: now, reason: 'free-look cancellation', decisionId: d.id, cid };
      await this.ledger.reverse(tx, { ...undo, kind: 'PREMIUM_BILLED', source: { type: 'policy', id } });
      for (const pay of pays) {
        for (const kind of ['PREMIUM_RECEIVED', 'INSTALMENT_RECEIVED'] as const) await this.ledger.reverse(tx, { ...undo, kind, source: { type: 'payment', id: pay.id } });
        const accrual = await tx.commissionAccrual.findFirst({ where: { policyId: id, paymentId: pay.id, kind: 'COMMISSION' } });
        if (accrual && (await clawbackCommission(tx, p, pay))) await this.ledger.reverse(tx, { ...undo, kind: 'COMMISSION_ACCRUED', source: { type: 'commission_accrual', id: accrual.id } });
      }
      await this.audit.record(tx, { tenantId: p.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'policy.cancelled_free_look', entityType: 'policy', entityId: id, after: { refunded }, correlationId: cid });
      await this.outbox.emit(tx, { tenantId: p.tenantId, type: 'PolicyCancelled', payload: { policyId: id }, correlationId: cid });
      return this.view(u);
    });
  }

  async changeNominees(a: AuthContext, cid: string, id: string, nominees: NomineeIn[]) {
    const now = await this.clock.now();
    return this.prisma.withSystem('endorsement', async (tx) => {
      const { p } = await this.mine(tx, a, id);
      if (p.status !== 'IN_FORCE') throw new ConflictException('Only an in-force policy can be endorsed');
      validateNominees(p.line, nominees, now);
      await tx.nominee.deleteMany({ where: { policyId: id } });
      await tx.nominee.createMany({ data: nominees.map((n) => ({ tenantId: p.tenantId, policyId: id, ...n })) });
      const d = await this.records.decide(tx, { tenantId: p.tenantId, kind: 'POLICY_CHANGE', subjectType: 'policy', subjectId: id, outcome: 'NOMINEES_CHANGED', by: { type: 'PERSON', userId: a.userId, authority: 'POLICYHOLDER' }, at: now });
      // A renewal can be endorsed before it starts; its change then applies from the first day of cover.
      await this.versions.record(tx, id, { reason: 'NOMINEE_CHANGE', effectiveFrom: p.startsAt && p.startsAt > now ? p.startsAt : now, recordedAt: now, actorUserId: a.userId, decisionId: d.id });
      await this.audit.record(tx, { tenantId: p.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'policy.endorsed', entityType: 'policy', entityId: id, before: { nominees: p.nominees.map((n) => ({ name: n.name, sharePct: n.sharePct })) }, after: { nominees }, correlationId: cid });
      return this.view(await tx.policy.findUniqueOrThrow({ where: { id }, include: { nominees: true } }));
    });
  }

  // ---- consent ledger ----
  async consents(a: AuthContext) { return this.prisma.withSystem('consents', async (tx) => tx.consent.findMany({ where: { partyId: (await this.party(tx, a.userId)).id }, orderBy: { grantedAt: 'desc' } })); }
  async revokeConsent(a: AuthContext, cid: string, id: string) {
    return this.prisma.withSystem('consent revoke', async (tx) => {
      const party = await this.party(tx, a.userId);
      const r = await tx.consent.updateMany({ where: { id, partyId: party.id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (!r.count) throw new NotFoundException('Active consent not found');
      await this.audit.record(tx, { tenantId: null, actorUserId: a.userId, action: 'consent.revoked', entityType: 'consent', entityId: id, correlationId: cid });
      return { revoked: true };
    });
  }

  /** Public authenticity check (QR on the e-policy). Exposes status only, never personal data. */
  async verify(number: string) {
    const p = await this.prisma.withSystem('policy verify', (tx) => tx.policy.findUnique({ where: { number }, select: { number: true, status: true, line: true, startsAt: true, endsAt: true, regulatorId: true } }));
    return p ? { valid: p.status === 'IN_FORCE', ...p } : { valid: false, number };
  }

  // ---- insurer side ----
  async tenantPolicies(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => (await tx.policy.findMany({ orderBy: { createdAt: 'desc' }, take: 200 })).map((p) => this.view(p)));
  }
  async uwQueue(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => (await tx.policy.findMany({ where: { status: 'UW_REFERRED' }, orderBy: { createdAt: 'asc' } })).map((p) => this.view(p)));
  }
  async uwDecide(a: AuthContext, cid: string, id: string, decision: 'ACCEPT' | 'DECLINE', reason: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const p = await tx.policy.findUnique({ where: { id } });
      if (!p) throw new NotFoundException('Policy not found');
      if (p.status !== 'UW_REFERRED') throw new ConflictException(`Policy is ${p.status}`);
      const u = await tx.policy.update({ where: { id }, data: { status: decision === 'ACCEPT' ? 'PAYMENT_PENDING' : 'DECLINED', uwDecision: decision, uwReason: reason, uwUserId: a.userId } });
      await this.records.decide(tx, { tenantId: p.tenantId, kind: 'UNDERWRITING', subjectType: 'policy', subjectId: id, outcome: decision, by: { type: 'PERSON', userId: a.userId, authority: a.roles.join(',') }, at: now, amountPaisa: Number(p.premiumPaisa), reason });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `underwriting.${decision.toLowerCase()}`, entityType: 'policy', entityId: id, reason, correlationId: cid });
      await this.outbox.emit(tx, { tenantId: a.tenantId, type: 'UnderwritingDecided', payload: { policyId: id, decision }, correlationId: cid });
      return this.view(u);
    });
  }

  // ---- group health ----
  async createGroup(a: AuthContext, cid: string, csv: string, plan: string, paymentFrequency = 'ANNUAL') {
    const rows = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(',').map((x) => x.trim()));
    if (rows[0]?.[0]?.toLowerCase() === 'member_no') rows.shift();
    if (rows.length === 0) throw new BadRequestException('CSV is empty');
    if (rows.length > 500) throw new BadRequestException('At most 500 rows per upload in the POC');
    const errors: string[] = []; const seen = new Set<string>();
    const members = rows.map((r, i) => {
      const [memberNo, name, ageS] = r; const age = Number(ageS);
      if (!memberNo || !name || !Number.isInteger(age) || age < 18 || age > 65) errors.push(`Row ${i + 1}: need member_no,name,age(18-65)`);
      if (seen.has(memberNo)) errors.push(`Row ${i + 1}: duplicate member_no ${memberNo}`);
      seen.add(memberNo); return { memberNo, name, age };
    });
    if (errors.length) throw new UnprocessableEntityException({ message: 'CSV has errors', errors: errors.slice(0, 20) });
    const now = await this.clock.now(a.tenantId);
    const avgAge = Math.round(members.reduce((s, m) => s + m.age, 0) / members.length);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const pv = await tx.productVersion.findFirst({ where: { status: 'LIVE', product: { code: 'GROUP_HEALTH_BASIC' } } });
      if (!pv) throw new NotFoundException('No live group health product');
      const def = validateDefinition(pv.definition);
      if (!def.ok) throw new UnprocessableEntityException('Product definition invalid');
      this.billing.assertFrequency(def.definition, paymentFrequency);
      const r = quote(def.definition, { employees: members.length, avgAge, plan });
      if (r.status !== 'OK' || !r.premium) throw new UnprocessableEntityException({ message: 'Group cannot be quoted', result: r.status, violations: r.violations, inputErrors: r.inputErrors });
      const pol = await tx.policy.create({
        data: {
          tenantId: a.tenantId!, line: 'HEALTH', productVersionId: pv.id, premiumPaisa: BigInt(r.premium.total), input: json({ employees: members.length, avgAge, plan }), insured: json({ group: true }), paymentFrequency,
          groupOrgId: a.orgId, channel: 'CORPORATE', createdByUserId: a.userId, uwDecision: r.underwriting?.decision,
          status: r.underwriting?.decision === 'ACCEPT' ? 'PAYMENT_PENDING' : 'UW_REFERRED',
          members: { create: members.map((m) => ({ tenantId: a.tenantId!, ...m, ecardToken: randomBytes(8).toString('hex') })) },
        },
      });
      await this.records.decide(tx, { tenantId: a.tenantId!, kind: 'UNDERWRITING', subjectType: 'policy', subjectId: pol.id, outcome: r.underwriting?.decision ?? 'ACCEPT', by: { type: 'RULE', ruleRef: `product_version:${pv.id}#${r.underwriting?.ruleId ?? 'default_accept'}` }, at: now, amountPaisa: r.premium.total });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'group_policy.created', entityType: 'policy', entityId: pol.id, after: { members: members.length, premium: r.premium.total }, correlationId: cid });
      return { ...this.view(pol), members: members.length, avgAge };
    });
  }
  /** An organisation covers many families in one area. Everyone gets the same amount on their own wallet (ADR-024). */
  async createFamilies(a: AuthContext, cid: string, b: { csv: string; code: string; area: string; payout: string }) {
    const rows = b.csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(',').map((x) => x.trim()));
    if (rows[0]?.[0]?.toLowerCase() === 'member_no') rows.shift();
    if (!rows.length || rows.length > 5000) throw new BadRequestException('A list has between 1 and 5,000 families');
    const errors: string[] = [], nos = new Set<string>(), accounts = new Set<string>();
    const families = rows.map(([memberNo, name, mobileIn, company, walletIn], i) => {
      const mobile = normalizeBdMobile(mobileIn ?? ''), account = walletIn ? normalizeBdMobile(walletIn) : mobile, provider = (company || 'BKASH').toUpperCase(), bad = (t: string) => errors.push(`Row ${i + 1}: ${t}`);
      if (!memberNo || !name || name.length < 2 || !mobile) bad('need member_no,name,mobile'); else if (!account) bad('the wallet number is not a mobile number');
      if (!(WALLET_COMPANIES as readonly string[]).includes(provider)) bad(`unknown wallet company ${provider}`);
      if (nos.has(memberNo)) bad(`member_no ${memberNo} is used twice`); if (account && accounts.has(account)) bad('this wallet is already on the list; one family gets one payment');
      nos.add(memberNo); if (account) accounts.add(account);
      return { memberNo, name, mobile, walletProvider: provider, walletAccount: account };
    });
    if (errors.length) throw new UnprocessableEntityException({ message: 'The list has errors', errors: errors.slice(0, 20) });
    const now = await this.clock.now(a.tenantId); await this.climate.refresh(now);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const pv = await tx.productVersion.findFirst({ where: { status: 'LIVE', product: { code: b.code, line: 'CLIMATE' } } }), d = pv && validateDefinition(pv.definition);
      if (!pv || !d || !d.ok || d.definition.line !== 'CLIMATE') throw new NotFoundException('This climate product is not on sale');
      const input = { [d.definition.climate.areaInput]: b.area, payout: b.payout, families: families.length }, r = quote(d.definition, input);
      if (r.status !== 'OK' || !r.premium) throw new UnprocessableEntityException({ message: 'This list cannot be priced', inputErrors: r.inputErrors });
      const pol = await tx.policy.create({ data: { tenantId: a.tenantId!, line: 'CLIMATE', productVersionId: pv.id, premiumPaisa: BigInt(r.premium.total), input: json(input), insured: json({ families: families.length }), groupOrgId: a.orgId, channel: 'CORPORATE', createdByUserId: a.userId, uwDecision: 'ACCEPT', status: 'PAYMENT_PENDING' } });
      await this.climate.hold(tx, pol, families, now, 3 * 24 * 60);
      await this.records.decide(tx, { tenantId: a.tenantId!, kind: 'UNDERWRITING', subjectType: 'policy', subjectId: pol.id, outcome: 'ACCEPT', by: { type: 'RULE', ruleRef: `product_version:${pv.id}#default_accept` }, at: now, amountPaisa: r.premium.total });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'family_policy.created', entityType: 'policy', entityId: pol.id, after: { families: families.length, area: b.area, premium: r.premium.total, familiesAgreed: true }, correlationId: cid });
      return { ...this.view(pol), families: families.length };
    });
  }
  async myFamilies(a: AuthContext) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => Promise.all((await tx.policy.findMany({ where: { groupOrgId: a.orgId, line: 'CLIMATE' }, orderBy: { createdAt: 'desc' }, take: 50 })).map(async (p) => ({ ...this.view(p), families: await tx.climateCover.findMany({ where: { policyId: p.id }, orderBy: { memberNo: 'asc' }, take: 200, select: { memberNo: true, name: true, mobile: true, walletProvider: true, walletAccount: true } }), count: await tx.climateCover.count({ where: { policyId: p.id } }) }))));
  }
  async payGroup(a: AuthContext, cid: string, id: string, provider: string) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const p = await tx.policy.findFirst({ where: { id, groupOrgId: a.orgId } });
      if (!p) throw new NotFoundException('Group policy not found');
      if (p.status !== 'PAYMENT_PENDING') throw new ConflictException(`Policy is ${p.status}`);
      return this.makeIntent(tx, p, provider, a, cid);
    });
  }
  async myGroups(a: AuthContext) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => (await tx.policy.findMany({ where: { groupOrgId: a.orgId, line: 'HEALTH' }, orderBy: { createdAt: 'desc' }, take: 50 })).map((p) => ({ id: p.id, number: p.number, status: p.status, premiumPaisa: Number(p.premiumPaisa), input: p.input, paymentFrequency: p.paymentFrequency, createdAt: p.createdAt })));
  }
  async groupMembers(a: AuthContext, id: string) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const p = await tx.policy.findFirst({ where: { id, groupOrgId: a.orgId } });
      if (!p) throw new NotFoundException('Group policy not found');
      const members = await tx.groupMember.findMany({ where: { policyId: id }, orderBy: { memberNo: 'asc' } });
      return { policy: this.view(p), members: p.status === 'IN_FORCE' ? members : members.map((m) => ({ ...m, ecardToken: null })) };
    });
  }
}
