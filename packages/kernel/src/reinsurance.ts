import type { Paisa } from '@rokkhok/shared';
import { allocate } from './money';

/** Quota share (ADR-020): the reinsurers take a fixed part of premium and claims, and pay a commission on the premium. */
export interface QuotaShare { cedeBps: number; commissionBps: number; reinsurers: { code: string; shareBps: number }[] }
/** What one ledger entry did to one policy: premium written, claim cost, claim money paid. Any of them may be negative. */
export interface GrossEntry { id: string; claimId: string | null; premium: Paisa; incurred: Paisa; paid: Paisa }
export interface Cession { entryId: string; reinsurer: string; premium: Paisa; commission: Paisa; incurred: Paisa; paid: Paisa }

export const bpsOf = (v: Paisa, bps: number): Paisa => { const a = Number((BigInt(Math.abs(v)) * BigInt(bps)) / 10000n); return v < 0 ? -a || 0 : a; };
const split = (v: Paisa, w: number[]): Paisa[] => allocate(Math.abs(v), w).map((p) => (v < 0 ? -p || 0 : p));

export function checkQuotaShare(t: QuotaShare): string | null {
  if (!Number.isInteger(t.cedeBps) || t.cedeBps <= 0 || t.cedeBps > 10000) return 'The share passed on must be above 0% and at most 100%';
  if (!Number.isInteger(t.commissionBps) || t.commissionBps < 0 || t.commissionBps > 10000) return 'Commission must be between 0% and 100%';
  if (!t.reinsurers.length || t.reinsurers.some((r) => !Number.isInteger(r.shareBps) || r.shareBps <= 0)) return 'Every reinsurer needs a share above 0%';
  if (new Set(t.reinsurers.map((r) => r.code)).size !== t.reinsurers.length) return 'A reinsurer is listed twice';
  return t.reinsurers.reduce((s, r) => s + r.shareBps, 0) === 10000 ? null : 'The reinsurers’ shares must add up to 100%';
}

/**
 * The reinsurers' share of every entry of one policy, in ledger order. Each share is worked out on the running total and
 * the difference is ceded, so rounding never piles up: when a claim is withdrawn or a policy cancelled, the shares are
 * exactly zero again.
 */
export function cede(entries: GrossEntry[], t: QuotaShare): Cession[] {
  const w = t.reinsurers.map((r) => r.shareBps), out: Cession[] = [];
  const total = (premium: Paisa, incurred: Paisa, paid: Paisa) => { const p = bpsOf(premium, t.cedeBps); return [split(p, w), split(bpsOf(p, t.commissionBps), w), split(bpsOf(incurred, t.cedeBps), w), split(bpsOf(paid, t.cedeBps), w)]; };
  let premium = 0;
  const claims = new Map<string, { incurred: Paisa; paid: Paisa }>();
  for (const e of entries) {
    const c = claims.get(e.claimId ?? '') ?? { incurred: 0, paid: 0 };
    const before = total(premium, c.incurred, c.paid);
    premium += e.premium;
    const next = { incurred: c.incurred + e.incurred, paid: c.paid + e.paid };
    claims.set(e.claimId ?? '', next);
    const after = total(premium, next.incurred, next.paid);
    t.reinsurers.forEach((r, i) => {
      const [p, m, inc, pd] = after.map((a, k) => a[i] - before[k][i]);
      if (p || m || inc || pd) out.push({ entryId: e.id, reinsurer: r.code, premium: p, commission: m, incurred: inc, paid: pd });
    });
  }
  return out;
}

/** Cover above a limit (ADR-026): of one event's loss, the reinsurer pays what lies above `retention`, up to `limit`. */
export interface EventCover { retentionPaisa: Paisa; limitPaisa: Paisa }
export const aboveLimit = (kept: Paisa, c: EventCover): Paisa => Math.min(Math.max(kept - c.retentionPaisa, 0), c.limitPaisa);

/** What we keep of an event's gross loss: first the fixed share goes, then the cover above a limit takes its part. */
export function keptOf(gross: Paisa, cedeBps: number, cover: EventCover | null) {
  const share = bpsOf(gross, cedeBps), above = cover ? aboveLimit(gross - share, cover) : 0;
  return { sharePaisa: share, abovePaisa: above, keptPaisa: gross - share - above };
}

/** The largest gross loss of one event that leaves us with no more than `accept`. */
export function capacity(accept: Paisa, cedeBps: number, cover: EventCover | null): Paisa {
  if (cedeBps >= 10000) return Number.MAX_SAFE_INTEGER;
  const before = cover && accept >= cover.retentionPaisa ? accept + cover.limitPaisa : accept;
  return Number((BigInt(before) * 10000n) / BigInt(10000 - cedeBps));
}
