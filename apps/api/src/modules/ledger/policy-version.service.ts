import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { cohortOf, premiumSplit, scaleSplit, versionAt, type PremiumSplit } from '@rokkhok/kernel';
import { quote, validateDefinition } from '@rokkhok/product-schemas';
import type { Tx } from '../../platform/prisma/prisma.service';
import { fundFor } from './chart';

export interface VersionNominee { id: string; name: string; relation: string; sharePct: number; dob: string | null; appointeeName: string | null }
interface Snapshot { number: string | null; line: string; productVersionId: string; input: Record<string, unknown>; insured: Record<string, unknown>; nominees: VersionNominee[]; takaful: boolean }
type PolicyRow = Prisma.PolicyGetPayload<{ include: { nominees: true } }>;

/**
 * Policy versions (ADR-011). `policy` stays the current view that existing screens read; every change to an
 * issued policy also writes a complete snapshot here, so any policy can be rebuilt as of one date, as known on another.
 */
@Injectable()
export class PolicyVersionService {
  /** Premium by component and the fund it belongs to. Rates the stored input again on the version it was sold on. */
  async terms(tx: Tx, p: { productVersionId: string; input: unknown; premiumPaisa: bigint; line: string }): Promise<{ split: PremiumSplit; fund: string; takaful: boolean }> {
    const pv = await tx.productVersion.findUniqueOrThrow({ where: { id: p.productVersionId } });
    const def = validateDefinition(pv.definition);
    if (!def.ok) throw new UnprocessableEntityException('Product definition invalid');
    const total = Number(p.premiumPaisa);
    const r = quote(def.definition, p.input as Record<string, unknown>);
    // The premium the customer agreed to always wins. If rating ever gave another total, keep its proportions.
    const split = r.premium ? scaleSplit(premiumSplit({ ...r.premium.parts, total: r.premium.total }), total) : premiumSplit({ net: total, total });
    return { split, fund: fundFor(p.line, def.definition.takaful), takaful: def.definition.takaful };
  }

  /** Writes the next version from the current policy row. Call it in the same transaction, after the change. */
  async record(tx: Tx, policyId: string, o: { reason: 'ISSUED' | 'NOMINEE_CHANGE' | 'COVER_CHANGE' | 'CANCELLED' | 'EXPIRED' | 'LAPSED'; effectiveFrom: Date; recordedAt: Date; actorUserId?: string; decisionId?: string }) {
    const p: PolicyRow = await tx.policy.findUniqueOrThrow({ where: { id: policyId }, include: { nominees: { orderBy: { name: 'asc' } } } });
    const { split, fund, takaful } = await this.terms(tx, p);
    const last = await tx.policyVersion.findFirst({ where: { policyId }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } });
    const insured = (p.insured ?? {}) as Record<string, unknown>;
    const loc = (insured.location ?? {}) as { lat?: unknown; lng?: unknown; district?: unknown };
    const snapshot: Snapshot = {
      number: p.number, line: p.line, productVersionId: p.productVersionId, input: p.input as Record<string, unknown>, insured, takaful,
      nominees: p.nominees.map((n) => ({ id: n.id, name: n.name, relation: n.relation, sharePct: n.sharePct, dob: n.dob, appointeeName: n.appointeeName })),
    };
    return tx.policyVersion.create({
      data: {
        tenantId: p.tenantId, policyId, versionNo: (last?.versionNo ?? 0) + 1, effectiveFrom: o.effectiveFrom, recordedAt: o.recordedAt, reason: o.reason, status: p.status, startsAt: p.startsAt, endsAt: p.endsAt,
        netPaisa: BigInt(split.net), vatPaisa: BigInt(split.vat), stampPaisa: BigInt(split.stamp), feePaisa: BigInt(split.fee), totalPaisa: BigInt(split.total),
        cohort: cohortOf(p.startsAt ?? o.effectiveFrom), fund, riskDistrict: typeof loc.district === 'string' ? loc.district : null, riskLat: coord(loc.lat, 90), riskLng: coord(loc.lng, 180),
        snapshot: snapshot as unknown as Prisma.InputJsonValue, decisionId: o.decisionId, actorUserId: o.actorUserId,
      },
    });
  }

  /** The policy as it applied on `effectiveAt`, as we knew it on `knownAt`. Null if cover had not started. */
  async asOf(tx: Tx, policyId: string, effectiveAt: Date, knownAt: Date) {
    const v = versionAt(await tx.policyVersion.findMany({ where: { policyId } }), effectiveAt, knownAt);
    return v ? this.view(v) : null;
  }
  async list(tx: Tx, policyId: string) { return (await tx.policyVersion.findMany({ where: { policyId }, orderBy: { versionNo: 'asc' } })).map((v) => this.view(v)); }

  /**
   * Every version that applied at some moment between two dates, as known on `knownAt`. Used for the waiting period
   * of a raised limit: the lowest limit inside the window is the one that counts.
   */
  async during(tx: Tx, policyId: string, from: Date, to: Date, knownAt: Date) {
    const all = await tx.policyVersion.findMany({ where: { policyId }, orderBy: { versionNo: 'asc' } });
    const moments = [from, ...all.map((v) => v.effectiveFrom).filter((d) => d > from && d <= to), to];
    const found = new Map<number, ReturnType<PolicyVersionService['view']>>();
    for (const m of moments) { const v = versionAt(all, m, knownAt); if (v) found.set(v.versionNo, this.view(v)); }
    return [...found.values()];
  }

  /** Fund, cohort and line for money that moves later in the policy's life (claims). */
  async classify(tx: Tx, p: { id: string; line: string; productVersionId: string; input: unknown; premiumPaisa: bigint; startsAt: Date | null; createdAt: Date }) {
    const v = await tx.policyVersion.findFirst({ where: { policyId: p.id }, orderBy: { versionNo: 'desc' }, select: { fund: true, cohort: true } });
    return { businessLine: p.line, fund: v?.fund ?? (await this.terms(tx, p)).fund, cohort: v?.cohort ?? cohortOf(p.startsAt ?? p.createdAt) };
  }

  /** Who should receive a death benefit: the nominees on the date of death, not whoever is on the policy today. */
  async nomineesAsOf(tx: Tx, policyId: string, date: Date, knownAt: Date): Promise<VersionNominee[]> {
    const v = await this.asOf(tx, policyId, date, knownAt);
    return v ? v.nominees : tx.nominee.findMany({ where: { policyId }, orderBy: { name: 'asc' }, select: { id: true, name: true, relation: true, sharePct: true, dob: true, appointeeName: true } });
  }

  private view(v: Prisma.PolicyVersionGetPayload<object>) {
    const { snapshot, netPaisa, vatPaisa, stampPaisa, feePaisa, totalPaisa, ...r } = v;
    return { ...r, premium: { net: Number(netPaisa), vat: Number(vatPaisa), stamp: Number(stampPaisa), fee: Number(feePaisa), total: Number(totalPaisa) }, ...(snapshot as unknown as Snapshot) };
  }
}
const coord = (v: unknown, max: number) => (typeof v === 'number' && Math.abs(v) <= max ? v : null);
