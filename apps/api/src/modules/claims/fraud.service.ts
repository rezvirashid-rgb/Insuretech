import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Tx } from '../../platform/prisma/prisma.service';

export interface FraudInput {
  claimId: string; tenantId: string; policyId: string; partyId: string | null; lossDate: Date; policyStartsAt: Date | null;
  documentHash?: string; photoHashes?: string[]; photoPhashes?: string[]; payoutAccount?: string;
  extra?: { code: string; severity: 'LOW' | 'MEDIUM' | 'HIGH'; explanation: string; detail?: unknown }[];
}
export const hamming = (a: string, b: string) => {
  if (a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } }
  return d;
};

/**
 * Rule and statistics based signals. Each carries a plain-language explanation. They route a claim for
 * scrutiny (a high signal needs an explicit override note to approve) but never reject it automatically.
 */
@Injectable()
export class FraudService {
  async evaluate(tx: Tx, f: FraudInput) {
    const found: { code: string; severity: string; explanation: string; detail: unknown }[] = [...(f.extra ?? []).map((e) => ({ ...e, detail: e.detail ?? {} }))];
    const others = await tx.claim.findMany({ where: { id: { not: f.claimId }, status: { notIn: ['REJECTED', 'WITHDRAWN'] } }, select: { id: true, claimNo: true, policyId: true, details: true }, orderBy: { createdAt: 'desc' }, take: 500 });
    const pols = await tx.policy.findMany({ where: { id: { in: [...new Set(others.map((o) => o.policyId))] } }, select: { id: true, partyId: true } });
    const partyOf = new Map(pols.map((p) => [p.id, p.partyId]));
    const d = (o: { details: Prisma.JsonValue }) => (o.details ?? {}) as Record<string, any>;

    if (f.documentHash) {
      const dup = others.filter((o) => d(o).documentHash === f.documentHash);
      if (dup.length) found.push({ code: 'DUPLICATE_DOCUMENT', severity: 'HIGH', explanation: `The same bill/document (identical file hash) was already submitted on ${dup.map((x) => x.claimNo).join(', ')}.`, detail: { claims: dup.map((x) => x.claimNo) } });
    }
    const photos = new Set(f.photoHashes ?? []);
    if (photos.size) {
      const dup = others.filter((o) => (d(o).photoHashes as string[] | undefined)?.some((h) => photos.has(h)));
      if (dup.length) found.push({ code: 'PHOTO_REUSE', severity: 'HIGH', explanation: `Photo(s) identical to those on ${dup.map((x) => x.claimNo).join(', ')}.`, detail: { claims: dup.map((x) => x.claimNo) } });
    }
    if (f.photoPhashes?.length) {
      const near = others.filter((o) => (d(o).photoPhashes as string[] | undefined)?.some((h) => f.photoPhashes!.some((p) => hamming(p, h) <= 4)));
      if (near.length && !found.some((x) => x.code === 'PHOTO_REUSE')) found.push({ code: 'PHOTO_SIMILAR', severity: 'MEDIUM', explanation: `Photo(s) are visually near-identical (perceptual hash) to those on ${near.map((x) => x.claimNo).join(', ')}.`, detail: { claims: near.map((x) => x.claimNo) } });
    }
    if (f.payoutAccount) {
      const shared = others.filter((o) => d(o).payoutAccount === f.payoutAccount && partyOf.get(o.policyId) !== f.partyId);
      if (shared.length) found.push({ code: 'SHARED_PAYOUT_ACCOUNT', severity: 'HIGH', explanation: `The payout account is also used by unrelated policyholders on ${shared.map((x) => x.claimNo).join(', ')}.`, detail: { claims: shared.map((x) => x.claimNo) } });
    }
    if (f.policyStartsAt && f.lossDate.getTime() - f.policyStartsAt.getTime() < 30 * 86400000) {
      found.push({ code: 'EARLY_CLAIM', severity: 'MEDIUM', explanation: 'The loss happened within 30 days of the policy start.', detail: {} });
    }
    if (f.partyId) {
      const mine = await tx.policy.findMany({ where: { partyId: f.partyId }, select: { id: true } });
      const n = await tx.claim.count({ where: { policyId: { in: mine.map((m) => m.id) }, createdAt: { gte: new Date(Date.now() - 365 * 86400000 * 5) } } });
      if (n >= 3) found.push({ code: 'FREQUENT_CLAIMANT', severity: 'MEDIUM', explanation: `This policyholder has ${n} claims on record.`, detail: { count: n } });
    }
    const existing = new Set((await tx.fraudSignal.findMany({ where: { claimId: f.claimId }, select: { code: true } })).map((s) => s.code));
    const fresh = found.filter((x) => !existing.has(x.code));
    if (fresh.length) await tx.fraudSignal.createMany({ data: fresh.map((x) => ({ tenantId: f.tenantId, claimId: f.claimId, code: x.code, severity: x.severity, explanation: x.explanation, detail: x.detail as Prisma.InputJsonValue })) });
    return fresh;
  }
}
