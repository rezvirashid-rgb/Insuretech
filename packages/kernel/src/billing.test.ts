import { describe, expect, it } from 'vitest';
import { addMonths, addSplits, changePrice, FREQUENCIES, instalments, premiumSplit, takeFrom, ZERO_SPLIT, type Frequency, type PremiumSplit } from './index';

/** Seeded, so a failing case can be repeated. */
function rng(seed: number) { let s = seed >>> 0; return (max: number) => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max); }; }
const N = 5000;
const from = new Date('2026-12-23T04:00:00Z'), to = new Date('2027-12-23T04:00:00Z');
const split = (net: number, stamp = 0, fee = 0): PremiumSplit => { const vat = Math.round(net * 0.15); return premiumSplit({ net, vat, stamp, fee, total: net + vat + stamp + fee }); };

describe('instalments', () => {
  it(`add up to the year, part by part (${N} random premiums)`, () => {
    const r = rng(11), kinds = Object.keys(FREQUENCIES) as Frequency[];
    for (let i = 0; i < N; i++) {
      const year = split(r(100_000_00), r(500), r(500)), f = kinds[r(kinds.length)], list = instalments(year, f, from);
      expect(list).toHaveLength(FREQUENCIES[f]);
      expect(list.reduce((a, x) => addSplits(a, x.split), ZERO_SPLIT)).toEqual(year);
      const totals = list.map((x) => x.split.total); expect(Math.max(...totals) - Math.min(...totals)).toBeLessThanOrEqual(4);
      expect(list.every((x, k) => k === 0 || x.dueAt > list[k - 1].dueAt)).toBe(true); expect(list[0].dueAt).toEqual(from); expect(list.at(-1)!.dueAt < to).toBe(true);
    }
  });
  it('fall on the same Dhaka day, or on the last day of a shorter month', () => {
    expect(addMonths(new Date('2027-01-31T04:00:00Z'), 1).toISOString()).toBe('2027-02-28T04:00:00.000Z');
    expect(addMonths(new Date('2028-01-31T04:00:00Z'), 1).toISOString()).toBe('2028-02-29T04:00:00.000Z');
    // 20:00 UTC on the 30th is already the 31st in Dhaka, so February is due on the 28th there.
    expect(addMonths(new Date('2027-01-30T20:00:00Z'), 1).toISOString()).toBe('2027-02-27T20:00:00.000Z');
    expect(instalments(split(1200_00), 'QUARTERLY', from).map((x) => x.dueAt.toISOString().slice(0, 10))).toEqual(['2026-12-23', '2027-03-23', '2027-06-23', '2027-09-23']);
  });
});

describe('changePrice', () => {
  const at = (r: (n: number) => number, after = from) => new Date(after.getTime() + r(to.getTime() - after.getTime()));
  it(`any chain of changes never pays out more than it took in (${N} random chains)`, () => {
    const r = rng(12);
    for (let i = 0; i < N; i++) {
      const start = split(r(50_000_00), r(300)); let now = from, cur = start, taken = 0;
      const steps = Array.from({ length: 1 + r(4) }, () => split(r(50_000_00), 0));
      for (const next of [...steps, start]) { // and back to where it began
        now = at(r, now);
        const target = { ...next, stamp: start.stamp, total: next.net + next.vat + start.stamp };
        const p = changePrice(cur, target, from, to, now);
        taken += p.direction === 'CHARGE' ? p.split.total : -p.split.total;
        cur = target;
      }
      // Whoever goes up and later comes back has had cover for it; whoever goes down first is credited at most the premium for the time left.
      expect(cur).toEqual(start); expect(taken).toBeGreaterThanOrEqual(-start.total);
    }
  });
  it('up and down again on any later day never creates money', () => {
    const r = rng(13);
    for (let i = 0; i < N; i++) {
      const low = split(r(20_000_00)), high = split(low.net + r(30_000_00)), t1 = at(r), t2 = at(r, t1);
      const mid = split(low.net + r(high.net - low.net + 1));
      const up = changePrice(low, high, from, to, t1), d1 = changePrice(high, mid, from, to, t2), d2 = changePrice(mid, low, from, to, t2);
      expect(up.split.total).toBeGreaterThanOrEqual(d1.split.total + d2.split.total);
    }
  });
  it('prices the full year on day one, nothing on the last day, and refuses mixed directions', () => {
    const a = split(1000_00), b = split(1500_00);
    expect(changePrice(a, b, from, to, from)).toMatchObject({ direction: 'CHARGE', daysLeft: 365, split: { net: 500_00, vat: 75_00, total: 575_00 } });
    expect(changePrice(b, a, from, to, from)).toMatchObject({ direction: 'CREDIT', split: { total: 575_00 } });
    expect(changePrice(a, b, from, to, to)).toMatchObject({ direction: 'NONE', daysLeft: 0 }); expect(changePrice(a, a, from, to, from).direction).toBe('NONE');
    expect(() => changePrice(premiumSplit({ net: 10, vat: 0, total: 10 }), premiumSplit({ net: 5, vat: 9, total: 14 }), from, to, from)).toThrow();
    expect(() => changePrice(a, b, to, from, from)).toThrow();
  });
});

describe('takeFrom', () => {
  it('loses nothing between what is owed and what is credited', () => {
    const r = rng(14);
    for (let i = 0; i < N; i++) {
      const owed = split(r(1000_00)), credit = split(r(2000_00)), t = takeFrom(owed, credit);
      expect(addSplits(t.taken, t.owedLeft)).toEqual(owed); expect(addSplits(t.taken, t.creditLeft)).toEqual(credit);
    }
  });
});
