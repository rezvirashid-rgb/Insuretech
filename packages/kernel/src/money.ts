import { assertPaisa, type Paisa } from '@rokkhok/shared';

/**
 * Splits a non-negative amount by integer weights without losing or creating a paisa.
 * Largest-remainder method; ties go to the earlier part, so the result is deterministic.
 * BigInt inside, because amount × weight can pass the safe-integer range.
 */
export function allocate(total: Paisa, weights: number[]): Paisa[] {
  assertPaisa(total);
  if (total < 0) throw new Error('allocate needs a non-negative amount');
  if (!weights.length) throw new Error('allocate needs at least one weight');
  for (const w of weights) if (!Number.isSafeInteger(w) || w < 0) throw new Error(`Weight must be a non-negative integer: ${w}`);
  const sum = weights.reduce((a, w) => a + BigInt(w), 0n);
  if (sum === 0n) throw new Error('At least one weight must be above zero');
  const t = BigInt(total);
  const parts = weights.map((w, i) => ({ i, floor: (t * BigInt(w)) / sum, rem: (t * BigInt(w)) % sum }));
  let left = t - parts.reduce((a, p) => a + p.floor, 0n);
  for (const p of [...parts].sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1))) {
    if (left === 0n) break;
    p.floor += 1n; left -= 1n;
  }
  return parts.map((p) => Number(p.floor));
}

/** Divides an amount over a period at a moment inside it: `used` + `unused` always equals the total. */
export function proRata(total: Paisa, from: Date, to: Date, at: Date): { used: Paisa; unused: Paisa } {
  const span = to.getTime() - from.getTime();
  if (!(span > 0)) throw new Error('The period must have a positive length');
  const gone = Math.min(span, Math.max(0, at.getTime() - from.getTime()));
  const [used, unused] = allocate(total, [gone, span - gone]);
  return { used, unused };
}

/** What the customer pays, by who it belongs to. The parts always add up to the total. */
export interface PremiumSplit { net: Paisa; vat: Paisa; stamp: Paisa; fee: Paisa; total: Paisa }

export function premiumSplit(p: Partial<Omit<PremiumSplit, 'total'>> & { total: Paisa }): PremiumSplit {
  const s = { net: p.net ?? 0, vat: p.vat ?? 0, stamp: p.stamp ?? 0, fee: p.fee ?? 0, total: p.total };
  for (const v of Object.values(s)) { assertPaisa(v); if (v < 0) throw new Error('Premium parts cannot be negative'); }
  if (s.net + s.vat + s.stamp + s.fee !== s.total) throw new Error(`Premium parts (${s.net}+${s.vat}+${s.stamp}+${s.fee}) do not add up to ${s.total}`);
  return s;
}

/** The same proportions applied to another amount (an instalment, or a part payment). */
export function scaleSplit(s: PremiumSplit, total: Paisa): PremiumSplit {
  if (total === s.total) return s;
  const [net, vat, stamp, fee] = allocate(total, [s.net, s.vat, s.stamp, s.fee]);
  return { net, vat, stamp, fee, total };
}
