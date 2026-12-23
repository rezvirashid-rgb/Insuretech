import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { quote, validateDefinition } from '@rokkhok/product-schemas';
import { SmsPort } from '../../adapters/sms/sms.port';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { lockPolicy } from '../billing/helpers';
import { RecordsService } from '../ledger/records.service';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { lapseRisk, reminderStage } from './renewal-rules';

const DAY = 86400000;
const num = (v: bigint | number | null | undefined) => Number(v ?? 0);
const json = (v: unknown) => v as Prisma.InputJsonValue;

@Injectable()
export class RenewalsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly clock: ClockService, private readonly sms: SmsPort, private readonly versions: PolicyVersionService, private readonly billing: BillingService, private readonly records: RecordsService) {}

  /** Re-rates a policy on the LIVE version of its product (the renewal is never priced on an old version). */
  private async rerate(tx: Tx, pol: { id: string; productVersionId: string; input: unknown; groupOrgId: string | null }) {
    const old = await tx.productVersion.findUniqueOrThrow({ where: { id: pol.productVersionId } });
    const live = await tx.productVersion.findFirst({ where: { productId: old.productId, status: 'LIVE' }, orderBy: { versionNo: 'desc' } });
    if (!live) return null;
    const parsed = validateDefinition(live.definition);
    if (!parsed.ok) return null;
    const def = parsed.definition;
    // A group renews on the people it has now; leavers who were charged to the end of the year drop out here.
    const staff = pol.groupOrgId ? await tx.groupMember.findMany({ where: { policyId: pol.id, leftAt: null }, select: { age: true } }) : [];
    const facts = { ...(pol.input as Record<string, unknown>), ...(staff.length ? { employees: staff.length, avgAge: Math.round(staff.reduce((t, m) => t + m.age, 0) / staff.length) } : {}) } as Record<string, unknown>;
    const input = Object.fromEntries(def.inputs.map((f) => [f.key, facts[f.key]]).filter(([, v]) => v !== undefined));
    const r = quote(def, input);
    if (r.status !== 'OK' || !r.premium) return { versionId: live.id, premium: null as number | null, status: r.status, input };
    return { versionId: live.id, premium: r.premium.total, status: r.status, input };
  }

  /** Policies that end within `withinDays`, with their lapse-risk score. */
  async due(tenantId: string, withinDays = 45) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const pols = await tx.policy.findMany({ where: { status: 'IN_FORCE', endsAt: { lte: new Date(now.getTime() + withinDays * DAY) } }, orderBy: { endsAt: 'asc' }, take: 200 });
      const renewed = new Set((await tx.policy.findMany({ where: { renewalOfId: { in: pols.map((p) => p.id) } }, select: { renewalOfId: true } })).map((p) => p.renewalOfId));
      const out = [];
      for (const p of pols) {
        if (renewed.has(p.id)) continue;
        const [claims, complaints, pay, rr] = await Promise.all([
          tx.claim.findMany({ where: { policyId: p.id }, select: { status: true } }),
          tx.complaint.count({ where: { policyId: p.id, status: { notIn: ['RESOLVED', 'CLOSED'] } } }),
          tx.payment.findFirst({ where: { policyId: p.id, status: 'CAPTURED' } }),
          this.rerate(tx, p),
        ]);
        const days = Math.ceil((p.endsAt!.getTime() - now.getTime()) / DAY);
        const change = rr?.premium ? ((rr.premium - num(p.premiumPaisa)) / num(p.premiumPaisa)) * 100 : null;
        const risk = lapseRisk({ daysToExpiry: days, claimsPaid: claims.filter((c) => c.status === 'PAID').length, claimsRejected: claims.filter((c) => c.status === 'REJECTED').length, openComplaints: complaints, premiumChangePct: change, channel: p.channel, paidOnTime: !pay || !p.createdAt || pay.createdAt.getTime() - p.createdAt.getTime() < 3 * DAY });
        out.push({ policyId: p.id, number: p.number, line: p.line, endsAt: p.endsAt, daysToExpiry: days, premiumPaisa: num(p.premiumPaisa), renewalPremiumPaisa: rr?.premium ?? null, channel: p.channel, risk });
      }
      return out;
    });
  }

  /** Creates the renewal policy (payment pending) re-rated on the current live product version. */
  async offer(a: AuthContext, cid: string, policyId: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const p = await tx.policy.findUnique({ where: { id: policyId }, include: { nominees: true, members: { where: { leftAt: null } } } });
      if (!p) throw new NotFoundException('Policy not found');
      if (p.status !== 'IN_FORCE' || !p.endsAt) throw new ConflictException(`Policy is ${p.status}`);
      if (p.endsAt.getTime() - now.getTime() > 60 * DAY) throw new ConflictException('Too early: renewals open 60 days before expiry');
      if (await tx.policy.findFirst({ where: { renewalOfId: p.id } })) throw new ConflictException('A renewal already exists');
      const rr = await this.rerate(tx, p);
      if (!rr || rr.premium === null) throw new UnprocessableEntityException('The product can no longer be renewed on current terms');
      const renewal = await tx.policy.create({
        data: {
          tenantId: p.tenantId, line: p.line, productVersionId: rr.versionId, partyId: p.partyId, premiumPaisa: BigInt(rr.premium), input: json(rr.input), insured: json(p.insured), status: 'PAYMENT_PENDING', uwDecision: 'ACCEPT', uwReason: 'Renewal',
          channel: p.channel, intermediaryId: p.intermediaryId, renewalOfId: p.id, groupOrgId: p.groupOrgId, createdByUserId: a.userId, paymentFrequency: p.paymentFrequency,
          members: { create: p.members.map((m) => ({ tenantId: p.tenantId, memberNo: m.memberNo, name: m.name, age: m.age, relation: m.relation, ecardToken: randomBytes(8).toString('hex') })) },
          nominees: { create: p.nominees.map((n) => ({ tenantId: p.tenantId, name: n.name, relation: n.relation, sharePct: n.sharePct, dob: n.dob, appointeeName: n.appointeeName })) },
        },
      });
      await this.audit.record(tx, { tenantId: p.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'policy.renewal_offered', entityType: 'policy', entityId: renewal.id, after: { renewalOf: p.id, premium: rr.premium, previous: num(p.premiumPaisa) }, correlationId: cid });
      await this.outbox.emit(tx, { tenantId: p.tenantId, type: 'RenewalOffered', payload: { policyId: renewal.id, renewalOf: p.id }, correlationId: cid });
      if (p.partyId) {
        const party = await tx.party.findUnique({ where: { id: p.partyId } });
        if (party?.mobile) await this.sms.send({ to: party.mobile, body: `Rokkhok: your renewal offer for ${p.number} is ready: Tk ${(rr.premium / 100).toFixed(0)}. Pay in the app. (synthetic demo)`, kind: 'RENEWAL_OFFER' });
      }
      return { id: renewal.id, renewalOf: p.id, premiumPaisa: rr.premium, previousPremiumPaisa: num(p.premiumPaisa), status: renewal.status };
    });
  }

  /** Reminder cadence: one SMS per policy per stage (30, 15, 7 days before expiry). Idempotent. */
  async runReminders(a: AuthContext, cid: string) {
    const now = await this.clock.now(a.tenantId);
    const due = await this.due(a.tenantId!, 30);
    let sent = 0;
    for (const d of due) {
      const stage = reminderStage(d.daysToExpiry);
      if (stage === null) continue;
      const mobile = await this.prisma.withTenant(a.tenantId!, async (tx) => {
        if (await tx.renewalNotice.findUnique({ where: { policyId_daysBefore: { policyId: d.policyId, daysBefore: stage } } })) return null;
        const pol = await tx.policy.findUniqueOrThrow({ where: { id: d.policyId } });
        const party = pol.partyId ? await tx.party.findUnique({ where: { id: pol.partyId } }) : null;
        await tx.renewalNotice.create({ data: { tenantId: a.tenantId!, policyId: d.policyId, daysBefore: stage, sentAt: now } });
        await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, action: 'renewal.reminder_sent', entityType: 'policy', entityId: d.policyId, after: { stage }, correlationId: cid });
        return party?.mobile ?? null;
      });
      if (mobile) { await this.sms.send({ to: mobile, body: `Rokkhok: your policy ${d.number} expires in ${d.daysToExpiry} day(s). Renew now to stay covered. (synthetic demo)`, kind: 'RENEWAL_REMINDER' }); sent++; }
    }
    return { checked: due.length, sent };
  }

  /** Marks policies past their end date as EXPIRED (a scheduled job in production). */
  async sweepExpired(a: AuthContext, cid: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const rows = await tx.policy.findMany({ where: { status: 'IN_FORCE', endsAt: { lt: now } }, select: { id: true, endsAt: true } });
      for (const r of rows) {
        const p = await lockPolicy(tx, r.id);
        await tx.policy.update({ where: { id: r.id }, data: { status: 'EXPIRED' } });
        const d = await this.records.decide(tx, { tenantId: p.tenantId, kind: 'POLICY_LAPSE', subjectType: 'policy', subjectId: r.id, outcome: 'EXPIRED', by: { type: 'RULE', ruleRef: 'end_of_policy_period' }, at: now });
        await this.versions.record(tx, r.id, { reason: 'EXPIRED', effectiveFrom: r.endsAt!, recordedAt: now, decisionId: d.id });
        await this.billing.writeOff(tx, p, now, cid, d.id);
        await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, action: 'policy.expired', entityType: 'policy', entityId: r.id, correlationId: cid });
      }
      return { expired: rows.length };
    });
  }

  /** Customer's own renewal offers (renewal policies still waiting for payment). */
  async mine(a: AuthContext) {
    return this.prisma.withSystem('my renewals', async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      if (!party) throw new ForbiddenException('Only customers');
      const rows = await tx.policy.findMany({ where: { partyId: party.id, renewalOfId: { not: null }, status: 'PAYMENT_PENDING' } });
      return rows.map((p) => ({ id: p.id, renewalOf: p.renewalOfId, premiumPaisa: num(p.premiumPaisa), line: p.line }));
    });
  }
}
