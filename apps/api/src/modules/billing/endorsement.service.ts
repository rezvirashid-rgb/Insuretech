import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma, type Endorsement, type Policy } from '@prisma/client';
import { addSplits, changePrice, premiumSplit, takeFrom, ZERO_SPLIT, type PremiumSplit } from '@rokkhok/kernel';
import { quote, resolveCoverages, validateDefinition } from '@rokkhok/product-schemas';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { commissionAmount } from '../distribution/commission';
import { LedgerService } from '../ledger/ledger.service';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { RecordsService } from '../ledger/records.service';
import { lockPolicy, splitData, splitOf } from './helpers';

const DAY = 86400000;
const OFFER_DAYS = 7;
const n = (v: bigint | number) => Number(v);
const json = (v: unknown) => v as Prisma.InputJsonValue;
/** What a family may change during the year. Age and smoking are facts about the person, not choices. */
export const FAMILY_KEYS = ['plan', 'spouse', 'children'] as const;
export interface Joiner { memberNo: string; name: string; age: number }
export type ChangeIn = { type: 'COVER'; input: Partial<Record<(typeof FAMILY_KEYS)[number], unknown>> } | { type: 'MEMBERS'; add: Joiner[]; remove: string[] };
interface Stored { type: 'COVER' | 'MEMBERS'; before: Record<string, unknown>; after: Record<string, unknown>; add?: Joiner[]; remove?: string[] }

/**
 * Priced changes to a policy in force (ADR-015). More cover starts when its price is paid. Less cover starts at once,
 * and the money comes off later instalments first. Every applied change is a new policy version, so a claim is always
 * judged on the cover of the day it happened.
 */
@Injectable()
export class EndorsementService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly clock: ClockService,
    private readonly ledger: LedgerService, private readonly versions: PolicyVersionService, private readonly records: RecordsService) {}

  view(e: Endorsement) {
    const c = e.changes as unknown as Stored;
    return { id: e.id, policyId: e.policyId, kind: e.kind, status: e.status, before: c.before, after: c.after, add: c.add ?? [], remove: c.remove ?? [], previousPaisa: n(e.previousPaisa), annualPaisa: n(e.annualPaisa), deltaPaisa: n(e.deltaPaisa), validUntil: e.validUntil, appliedAt: e.appliedAt, uwReason: e.uwReason };
  }

  /** Works out the new terms and the price for the days left. Writes nothing. */
  private async price(tx: Tx, p: Policy, ch: ChangeIn, now: Date) {
    if (p.line !== 'HEALTH') throw new UnprocessableEntityException('Only health policies can be changed during the year for now');
    if (p.status !== 'IN_FORCE' || !p.startsAt || !p.endsAt || p.endsAt <= now) throw new ConflictException(`Policy is ${p.status}; it cannot be changed`);
    if (await tx.obligation.count({ where: { policyId: p.id, kind: 'PREMIUM', status: 'DUE', dueAt: { lte: now } } })) throw new ConflictException('Please pay the overdue instalment first');
    const pv = await tx.productVersion.findUniqueOrThrow({ where: { id: p.productVersionId } });
    const def = validateDefinition(pv.definition);
    if (!def.ok) throw new UnprocessableEntityException('Product definition invalid');
    const before = p.input as Record<string, unknown>;
    const stored: Stored = ch.type === 'COVER' ? this.cover(p, before, ch.input) : await this.members(tx, p, before, ch);
    if (JSON.stringify(Object.entries(stored.after).sort()) === JSON.stringify(Object.entries(before).sort()) && !stored.add?.length && !stored.remove?.length) throw new UnprocessableEntityException('Nothing would change');
    const r = quote(def.definition, stored.after);
    if (r.status !== 'OK' || !r.premium) throw new UnprocessableEntityException({ message: 'This change is not possible', violations: r.violations, inputErrors: r.inputErrors });
    const old = (await this.versions.terms(tx, p)).split, next = premiumSplit({ ...r.premium.parts, total: r.premium.total });
    const price = changePrice(old, next, p.startsAt, p.endsAt, now);
    const limits = (input: Record<string, unknown>) => resolveCoverages(def.definition.coverages, input);
    const lowers = limits(before).some((c) => { const l = limits(stored.after).find((x) => x.code === c.code)?.limit; return c.limit !== null && l !== null && l !== undefined && l < c.limit; });
    // A smaller cover after a claim would hand back premium for protection that has already been used.
    if (ch.type === 'COVER' && (lowers || price.direction === 'CREDIT')) {
      if (p.freeLookUntil && now <= p.freeLookUntil) throw new ConflictException('You are still in the free-look period: cancel for a full refund and buy the smaller plan instead');
      if ((await tx.claim.count({ where: { policyId: p.id, status: { notIn: ['REJECTED', 'WITHDRAWN'] } } })) || (await tx.preAuth.count({ where: { policyId: p.id, status: { in: ['REQUESTED', 'QUERY_RAISED', 'APPROVED', 'PARTIALLY_APPROVED'] } } }))) throw new ConflictException('Cover cannot be reduced in a year with a claim');
    }
    return { stored, old, next, price, underwriting: r.underwriting!, raised: limits(stored.after).filter((c) => { const l = limits(before).find((x) => x.code === c.code)?.limit; return c.limit !== null && l !== null && l !== undefined && c.limit > l; }).map((c) => ({ code: c.code, name: c.name, limitPaisa: c.limit!, waitingDays: raiseWaiting(c.waitingDays) })) };
  }
  private cover(p: Policy, before: Record<string, unknown>, input: Record<string, unknown>): Stored {
    if (p.groupOrgId) throw new UnprocessableEntityException('A group policy changes through its member list');
    const bad = Object.keys(input).filter((k) => !(FAMILY_KEYS as readonly string[]).includes(k));
    if (bad.length) throw new BadRequestException(`These details cannot be changed: ${bad.join(', ')}`);
    return { type: 'COVER', before, after: { ...before, ...input } };
  }
  private async members(tx: Tx, p: Policy, before: Record<string, unknown>, ch: { add: Joiner[]; remove: string[] }): Promise<Stored> {
    if (!p.groupOrgId) throw new UnprocessableEntityException('This is not a group policy');
    const all = await tx.groupMember.findMany({ where: { policyId: p.id } }), errors: string[] = [];
    const active = all.filter((m) => !m.leftAt), known = new Set(all.map((m) => m.memberNo)), seen = new Set<string>();
    for (const j of ch.add) { if (known.has(j.memberNo) || seen.has(j.memberNo)) errors.push(`Member number ${j.memberNo} is already used`); seen.add(j.memberNo); }
    for (const no of new Set(ch.remove)) if (!active.some((m) => m.memberNo === no)) errors.push(`Member ${no} is not on the active list`);
    if (errors.length) throw new UnprocessableEntityException({ message: 'The list has errors', errors: errors.slice(0, 20) });
    const claimed = await this.claimants(tx, p.id);
    // Someone who claimed and leaves stays in the price until the year ends.
    const charged = [...all.filter((m) => (m.leftAt ? m.chargedToEnd : !ch.remove.includes(m.memberNo) || claimed.has(m.id))), ...ch.add];
    const avgAge = Math.round(charged.reduce((s, m) => s + m.age, 0) / Math.max(1, charged.length));
    return { type: 'MEMBERS', before, after: { ...before, employees: charged.length, avgAge }, add: ch.add, remove: [...new Set(ch.remove)] };
  }
  private async claimants(tx: Tx, policyId: string) {
    const c = await tx.claim.findMany({ where: { policyId, memberId: { not: null }, status: { notIn: ['REJECTED', 'WITHDRAWN'] } }, select: { memberId: true } });
    const h = await tx.preAuth.findMany({ where: { policyId, memberId: { not: null }, status: { in: ['REQUESTED', 'QUERY_RAISED', 'APPROVED', 'PARTIALLY_APPROVED'] } }, select: { memberId: true } });
    return new Set([...c, ...h].map((x) => x.memberId!));
  }

  private async mine(tx: Tx, a: AuthContext, id: string) {
    const p = await lockPolicy(tx, id);
    const party = p.partyId ? await tx.party.findUnique({ where: { id: p.partyId } }) : null;
    if (!(party?.userId === a.userId) && !(p.groupOrgId && p.groupOrgId === a.orgId && a.roles.includes('CORPORATE_HR'))) throw new NotFoundException('Policy not found');
    return p;
  }

  async preview(a: AuthContext, id: string, ch: ChangeIn) {
    const now = await this.clock.now();
    return this.prisma.withSystem('change preview', async (tx) => {
      const x = await this.price(tx, await this.mine(tx, a, id), ch, now);
      return { before: x.stored.before, after: x.stored.after, previousPaisa: x.old.total, annualPaisa: x.next.total, direction: x.price.direction, amountPaisa: x.price.split.total, daysLeft: x.price.daysLeft, decision: x.underwriting.decision, reason: x.underwriting.reason, raisedLimits: x.raised };
    });
  }

  async request(a: AuthContext, cid: string, id: string, ch: ChangeIn) {
    const now = await this.clock.now();
    return this.prisma.withSystem('policy change', async (tx) => {
      const p = await this.mine(tx, a, id);
      const x = await this.price(tx, p, ch, now);
      if (x.underwriting.decision === 'DECLINE') throw new UnprocessableEntityException({ message: 'This change cannot be offered', reason: x.underwriting.reason?.en });
      await this.withdrawOffer(tx, p.id); // a new request replaces an unpaid one
      const refer = x.underwriting.decision === 'REFER';
      const e = await tx.endorsement.create({ data: { tenantId: p.tenantId, policyId: p.id, kind: ch.type, status: 'REFERRED', changes: json(x.stored), ...this.amounts(x), uwReason: x.underwriting.reason?.en, validUntil: new Date(now.getTime() + OFFER_DAYS * DAY), createdByUserId: a.userId, createdAt: now } });
      await this.records.decide(tx, { tenantId: p.tenantId, kind: 'UNDERWRITING', subjectType: 'policy', subjectId: p.id, outcome: refer ? 'CHANGE_REFER' : 'CHANGE_ACCEPT', by: { type: 'RULE', ruleRef: `product_version:${p.productVersionId}#${x.underwriting.ruleId ?? 'default_accept'}` }, at: now, amountPaisa: x.price.split.total, reason: x.underwriting.reason?.en });
      await this.audit.record(tx, { tenantId: p.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'policy.change_requested', entityType: 'policy', entityId: p.id, after: { endorsementId: e.id, kind: ch.type, direction: x.price.direction, amount: x.price.split.total, referred: refer }, correlationId: cid });
      return refer ? { ...this.view(e), obligationId: null } : this.proceed(tx, p, e, x.price.direction, x.price.split, now, cid, { type: 'PERSON', userId: a.userId, authority: 'POLICYHOLDER' });
    });
  }
  private amounts(x: { old: PremiumSplit; next: PremiumSplit; price: { direction: string; split: PremiumSplit } }) {
    const { totalPaisa: _t, ...parts } = splitData(x.price.split);
    return { previousPaisa: BigInt(x.old.total), annualPaisa: BigInt(x.next.total), ...parts, deltaPaisa: BigInt(x.price.direction === 'CREDIT' ? -x.price.split.total : x.price.split.total) };
  }

  /** An accepted change: waits for payment if it costs more, otherwise applies now. */
  private async proceed(tx: Tx, p: Policy, e: Endorsement, direction: string, split: PremiumSplit, now: Date, cid: string, by: { type: 'PERSON'; userId: string; authority: string }) {
    if (direction === 'CHARGE') {
      const u = await tx.endorsement.update({ where: { id: e.id }, data: { status: 'PENDING_PAYMENT' } });
      const o = await tx.obligation.create({ data: { tenantId: p.tenantId, policyId: p.id, endorsementId: e.id, kind: 'ENDORSEMENT', dueAt: e.validUntil, ...splitData(split) } });
      return { ...this.view(u), obligationId: o.id };
    }
    const d = await this.records.decide(tx, { tenantId: p.tenantId, kind: 'POLICY_CHANGE', subjectType: 'policy', subjectId: p.id, outcome: 'COVER_CHANGED', by, at: now, amountPaisa: split.total });
    if (split.total > 0) await this.credit(tx, p, e, split, now, cid, d.id);
    return { ...this.view(await this.apply(tx, p, e, now, d.id, cid)), obligationId: null };
  }

  private async credit(tx: Tx, p: Policy, e: Endorsement, split: PremiumSplit, now: Date, cid: string, decisionId: string) {
    const m = { policyId: p.id, tenantId: p.tenantId, at: now, cid, ...(await this.versions.classify(tx, p)) };
    let left = split, off = ZERO_SPLIT;
    for (const o of await tx.obligation.findMany({ where: { policyId: p.id, kind: 'PREMIUM', status: 'DUE' }, orderBy: { seq: 'desc' } })) {
      if (left.total === 0) break;
      const t = takeFrom(splitOf(o), left);
      left = t.creditLeft; off = addSplits(off, t.taken);
      await tx.obligation.update({ where: { id: o.id }, data: t.owedLeft.total === 0 ? { status: 'CANCELLED' } : splitData(t.owedLeft) });
    }
    await this.ledger.endorsementCredit(tx, m, split, off.total, e.id, decisionId);
    if (left.total === 0) return;
    await tx.obligation.create({ data: { tenantId: p.tenantId, policyId: p.id, endorsementId: e.id, kind: 'REFUND', dueAt: now, ...splitData(left) } });
    // Commission was paid on premium we now give back, so the same share of it comes back too.
    const paid = await tx.commissionAccrual.findFirst({ where: { policyId: p.id, kind: 'COMMISSION' }, orderBy: { createdAt: 'desc' } });
    const back = paid ? commissionAmount(left.net, paid.rateBps) : 0;
    if (paid && back > 0) {
      const c = await tx.commissionAccrual.create({ data: { tenantId: p.tenantId, intermediaryId: paid.intermediaryId, policyId: p.id, paymentId: paid.paymentId, kind: 'CLAWBACK', basePaisa: BigInt(left.net), rateBps: paid.rateBps, amountPaisa: BigInt(-back), note: 'Clawback: premium refunded after a reduced cover' } });
      await this.ledger.commissionClawedBack(tx, m, back, c.id);
    }
  }

  /** Puts the change into the policy and writes its new version. The caller holds the policy lock. */
  async apply(tx: Tx, p: Policy, e: Endorsement, now: Date, decisionId: string, cid: string) {
    const c = e.changes as unknown as Stored;
    if (c.type === 'MEMBERS') {
      const claimed = await this.claimants(tx, p.id);
      for (const m of await tx.groupMember.findMany({ where: { policyId: p.id, memberNo: { in: c.remove ?? [] }, leftAt: null } })) await tx.groupMember.update({ where: { id: m.id }, data: { leftAt: now, chargedToEnd: claimed.has(m.id) } });
      if (c.add?.length) await tx.groupMember.createMany({ data: c.add.map((m) => ({ tenantId: p.tenantId, policyId: p.id, ...m, joinedAt: now, ecardToken: randomBytes(8).toString('hex') })) });
    }
    await tx.policy.update({ where: { id: p.id }, data: { input: json(c.after), premiumPaisa: e.annualPaisa } });
    // A renewal can be changed before it starts; the change then applies from its first day.
    await this.versions.record(tx, p.id, { reason: 'COVER_CHANGE', effectiveFrom: p.startsAt && p.startsAt > now ? p.startsAt : now, recordedAt: now, actorUserId: e.createdByUserId, decisionId });
    await this.audit.record(tx, { tenantId: p.tenantId, actorUserId: e.createdByUserId, action: 'policy.changed', entityType: 'policy', entityId: p.id, before: c.before, after: { ...c.after, joined: c.add?.length ?? 0, left: c.remove?.length ?? 0 }, correlationId: cid });
    await this.outbox.emit(tx, { tenantId: p.tenantId, type: 'PolicyChanged', payload: { policyId: p.id, endorsementId: e.id }, correlationId: cid });
    return tx.endorsement.update({ where: { id: e.id }, data: { status: 'APPLIED', appliedAt: now, decisionId } });
  }

  async withdrawOffer(tx: Tx, policyId: string) {
    const e = await tx.endorsement.findFirst({ where: { policyId, status: { in: ['REFERRED', 'PENDING_PAYMENT'] } } });
    if (!e) return false;
    await tx.obligation.updateMany({ where: { endorsementId: e.id, status: 'DUE' }, data: { status: 'CANCELLED' } });
    await tx.endorsement.update({ where: { id: e.id }, data: { status: 'EXPIRED' } });
    return true;
  }
  async expireOffer(tx: Tx, p: Policy, now: Date, cid: string) {
    if (!(await tx.endorsement.count({ where: { policyId: p.id, status: 'PENDING_PAYMENT', validUntil: { lt: now } } }))) return false;
    await this.audit.record(tx, { tenantId: p.tenantId, action: 'policy.change_expired', entityType: 'policy', entityId: p.id, correlationId: cid });
    return this.withdrawOffer(tx, p.id);
  }

  // ---- underwriter ----
  async referred(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.endorsement.findMany({ where: { status: 'REFERRED' }, orderBy: { createdAt: 'asc' } });
      const pols = new Map((await tx.policy.findMany({ where: { id: { in: rows.map((r) => r.policyId) } }, select: { id: true, number: true } })).map((p) => [p.id, p.number]));
      return rows.map((r) => ({ ...this.view(r), number: pols.get(r.policyId) }));
    });
  }
  async decide(a: AuthContext, cid: string, id: string, decision: 'ACCEPT' | 'DECLINE', reason: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const found = await tx.endorsement.findUnique({ where: { id } });
      if (!found) throw new NotFoundException('Change request not found');
      const p = await lockPolicy(tx, found.policyId), e = await tx.endorsement.findUniqueOrThrow({ where: { id } });
      if (e.status !== 'REFERRED') throw new ConflictException(`This request is ${e.status}`);
      await this.records.decide(tx, { tenantId: p.tenantId, kind: 'UNDERWRITING', subjectType: 'policy', subjectId: p.id, outcome: `CHANGE_${decision}`, by: { type: 'PERSON', userId: a.userId, authority: a.roles.join(',') }, at: now, reason });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `underwriting.change_${decision.toLowerCase()}`, entityType: 'policy', entityId: p.id, reason, after: { endorsementId: id }, correlationId: cid });
      if (decision === 'DECLINE') return { ...this.view(await tx.endorsement.update({ where: { id }, data: { status: 'DECLINED', uwReason: reason } })), obligationId: null };
      // Priced again: days have passed since the request, and the customer pays only for those left.
      const c = e.changes as unknown as Stored;
      const pick = Object.fromEntries(FAMILY_KEYS.filter((k) => k in c.after).map((k) => [k, c.after[k]]));
      const x = await this.price(tx, p, c.type === 'COVER' ? { type: 'COVER', input: pick } : { type: 'MEMBERS', add: c.add ?? [], remove: c.remove ?? [] }, now);
      const u = await tx.endorsement.update({ where: { id }, data: { changes: json(x.stored), ...this.amounts(x), uwReason: reason, validUntil: new Date(now.getTime() + OFFER_DAYS * DAY) } });
      return this.proceed(tx, p, u, x.price.direction, x.price.split, now, cid, { type: 'PERSON', userId: a.userId, authority: a.roles.join(',') });
    });
  }
}

/** A raised limit waits as long as the product's own waiting period, and never less than 30 days. */
export const raiseWaiting = (waitingDays: number) => Math.max(30, waitingDays);
