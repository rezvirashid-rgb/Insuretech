import type { Paisa } from '@rokkhok/shared';
import { allocate, premiumSplit, type PremiumSplit } from './money';

/** How many payments make one year of premium. */
export const FREQUENCIES = { SINGLE: 1, ANNUAL: 1, SEMI_ANNUAL: 2, QUARTERLY: 4, MONTHLY: 12 } as const;
export type Frequency = keyof typeof FREQUENCIES;

const DHAKA = 6 * 3600000; // UTC+6, no daylight saving

/** The same day of the month `n` months later in Dhaka, or the last day when that month is shorter. */
export function addMonths(d: Date, n: number): Date {
  const x = new Date(d.getTime() + DHAKA), day = x.getUTCDate();
  x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n);
  x.setUTCDate(Math.min(day, new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate()));
  return new Date(x.getTime() - DHAKA);
}

export interface Instalment { seq: number; dueAt: Date; split: PremiumSplit }

/**
 * Equal parts of a yearly premium. Each component is divided on its own, so net premium, VAT, stamp duty and fees
 * each add up exactly over the year. Odd paisa go to the first instalments.
 */
export function instalments(year: PremiumSplit, frequency: Frequency, startsAt: Date): Instalment[] {
  const n = FREQUENCIES[frequency], ones = Array.from({ length: n }, () => 1);
  const [net, vat, stamp, fee] = [year.net, year.vat, year.stamp, year.fee].map((v) => allocate(v, ones));
  return ones.map((_, i) => ({ seq: i + 1, dueAt: addMonths(startsAt, (12 / n) * i), split: premiumSplit({ net: net[i], vat: vat[i], stamp: stamp[i], fee: fee[i], total: net[i] + vat[i] + stamp[i] + fee[i] }) }));
}

export interface ChangePrice { direction: 'CHARGE' | 'CREDIT' | 'NONE'; split: PremiumSplit; daysLeft: number }

/**
 * Price of changing a policy part-way through its period: the difference between the two yearly premiums for the time left.
 * Charges round up and credits round down to the paisa, so no sequence of changes can ever pay out more than it took in.
 */
export function changePrice(before: PremiumSplit, after: PremiumSplit, from: Date, to: Date, at: Date): ChangePrice {
  const span = BigInt(to.getTime() - from.getTime());
  if (span <= 0n) throw new Error('The period must have a positive length');
  const left = BigInt(Math.min(to.getTime() - from.getTime(), Math.max(0, to.getTime() - at.getTime())));
  const diff = (['net', 'vat', 'stamp', 'fee'] as const).map((k) => after[k] - before[k]);
  const up = diff.some((d) => d > 0), down = diff.some((d) => d < 0);
  // One change cannot be part charge and part credit: that would hide a tax movement inside a net amount.
  if (up && down) throw new Error('Premium components move in different directions');
  const [net, vat, stamp, fee] = diff.map((d) => { const x = BigInt(Math.abs(d)) * left; return Number(up ? (x + span - 1n) / span : x / span); });
  const split = premiumSplit({ net, vat, stamp, fee, total: net + vat + stamp + fee });
  return { direction: split.total === 0 ? 'NONE' : up ? 'CHARGE' : 'CREDIT', split, daysLeft: Math.ceil(Number(left) / 86400000) };
}

export const addSplits = (a: PremiumSplit, b: PremiumSplit): PremiumSplit => ({ net: a.net + b.net, vat: a.vat + b.vat, stamp: a.stamp + b.stamp, fee: a.fee + b.fee, total: a.total + b.total });
export const ZERO_SPLIT: PremiumSplit = { net: 0, vat: 0, stamp: 0, fee: 0, total: 0 };

/** Takes as much of each part of `credit` as `owed` has room for. The rest stays to be credited elsewhere. */
export function takeFrom(owed: PremiumSplit, credit: PremiumSplit): { taken: PremiumSplit; owedLeft: PremiumSplit; creditLeft: PremiumSplit } {
  const part = (f: (o: Paisa, c: Paisa) => Paisa) => { const [net, vat, stamp, fee] = (['net', 'vat', 'stamp', 'fee'] as const).map((k) => f(owed[k], credit[k])); return premiumSplit({ net, vat, stamp, fee, total: net + vat + stamp + fee }); };
  return { taken: part(Math.min), owedLeft: part((o, c) => o - Math.min(o, c)), creditLeft: part((o, c) => c - Math.min(o, c)) };
}
