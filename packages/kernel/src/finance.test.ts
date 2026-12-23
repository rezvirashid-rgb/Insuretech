import { describe, expect, it } from 'vitest';
import { cede, checkQuotaShare, dayOf, deferredCommission, endOf, monthOf, monthsOf, quarterOf, shiftMonth, startOf, unearned, type GrossEntry, type PremiumLayer, type QuotaShare } from './index';

/** Small repeatable random numbers, so a failure can be run again. */
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const DAY = 86400000;

describe('months in Dhaka', () => {
  it('a month ends at midnight in Dhaka, not in London', () => {
    expect(monthOf(new Date('2026-01-31T17:59:59Z'))).toBe('2026-01'); expect(monthOf(new Date('2026-01-31T18:00:00Z'))).toBe('2026-02');
    expect(endOf('2026-12').toISOString()).toBe('2026-12-31T18:00:00.000Z'); expect(dayOf(startOf('2026-03-05'))).toBe('2026-03-05');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12'); expect(quarterOf('2026-12')).toBe('2026-Q4'); expect(monthsOf('2026-Q2')).toEqual(['2026-04', '2026-05', '2026-06']);
  });
});

describe('earned premium', () => {
  const start = startOf('2026-01-01'), end = startOf('2027-01-01');
  it('a year of 365,000 paisa earns 1,000 a day', () => {
    const l = [{ amount: 365_000, from: start }];
    expect(unearned(l, { startsAt: start, endsAt: end, ended: false }, endOf('2026-01'))).toBe(334_000);
    expect(unearned(l, { startsAt: start, endsAt: end, ended: false }, new Date(start.getTime() - DAY))).toBe(365_000);
    expect(unearned(l, { startsAt: start, endsAt: end, ended: false }, end)).toBe(0);
    expect(unearned(l, { startsAt: start, endsAt: end, ended: true }, endOf('2026-01'))).toBe(0);
  });
  it('5,000 random policies: earned never leaves 0…written, never goes back without a credit, and everything is earned at the end', () => {
    const r = rng(7);
    for (let i = 0; i < 5000; i++) {
      const cover = { startsAt: new Date(start.getTime() + Math.floor(r() * 300) * DAY), endsAt: end, ended: false }, len = (end.getTime() - cover.startsAt.getTime());
      const layers: PremiumLayer[] = [{ amount: 1 + Math.floor(r() * 5_000_000), from: cover.startsAt }];
      const changes = Math.floor(r() * 4);
      for (let k = 0; k < changes; k++) { const at = new Date(cover.startsAt.getTime() + Math.floor(r() * len)); layers.push({ amount: Math.floor(r() * 400_000), from: at }); }
      let last = -1;
      for (let m = 0; m <= 12; m++) {
        const at = startOf(shiftMonth('2026-01', m)), known = layers.filter((l) => l.from < at || l.from.getTime() === cover.startsAt.getTime()), written = known.reduce((s, l) => s + l.amount, 0);
        const left = unearned(known, cover, at), earned = written - left;
        expect(earned).toBeGreaterThanOrEqual(0); expect(left).toBeGreaterThanOrEqual(0); expect(earned).toBeGreaterThanOrEqual(last); last = earned;
        if (m === 12) expect(earned).toBe(written);
      }
      const neg = layers.map((l) => ({ ...l, amount: -l.amount })), at = endOf('2026-06');
      expect(unearned(neg, cover, at) + unearned(layers, cover, at)).toBe(0);
    }
  });
  it('commission follows the premium it was paid on', () => {
    expect(deferredCommission({ commission: 1000, base: 10_000, earned: 2_500 })).toBe(750);
    expect(deferredCommission({ commission: 100, base: 1_000, earned: 2_500 })).toBe(0); // only one instalment paid and already used up
    expect(deferredCommission({ commission: 0, base: 0, earned: 0 })).toBe(0);
  });
});

describe('quota share', () => {
  const t: QuotaShare = { cedeBps: 3000, commissionBps: 2500, reinsurers: [{ code: 'A', shareBps: 5000 }, { code: 'B', shareBps: 3333 }, { code: 'C', shareBps: 1667 }] };
  const sum = (c: ReturnType<typeof cede>, k: 'premium' | 'commission' | 'incurred' | 'paid') => c.reduce((s, x) => s + x[k], 0);
  it('refuses shares that do not add up', () => { expect(checkQuotaShare(t)).toBeNull(); expect(checkQuotaShare({ ...t, reinsurers: t.reinsurers.slice(1) })).toMatch(/100%/); });
  it('2,000 random policies: shares add up to the paisa, and undoing everything leaves nothing', () => {
    const r = rng(11);
    for (let i = 0; i < 2000; i++) {
      const g: GrossEntry[] = Array.from({ length: 1 + Math.floor(r() * 6) }, (_, k) => ({ id: `e${k}`, claimId: k % 2 ? `c${Math.floor(r() * 2)}` : null, premium: k % 2 ? 0 : Math.floor(r() * 900_001) - 200_000, incurred: k % 2 ? Math.floor(r() * 700_001) - 100_000 : 0, paid: k % 2 ? Math.floor(r() * 300_001) : 0 }));
      const p = g.reduce((s, e) => s + e.premium, 0), c = cede(g, t), share = Math.trunc((p * 3000) / 10000);
      expect(sum(c, 'premium')).toBe(share || 0); expect(sum(c, 'commission')).toBe(Math.trunc((share * 2500) / 10000) || 0);
      const undone = cede([...g, ...g.map((e) => ({ ...e, id: `${e.id}r`, premium: -e.premium, incurred: -e.incurred, paid: -e.paid }))], t);
      for (const code of ['A', 'B', 'C']) for (const k of ['premium', 'commission', 'incurred', 'paid'] as const) expect(sum(undone.filter((x) => x.reinsurer === code), k)).toBe(0);
      expect(undone.slice(0, c.length)).toEqual(c); // what was ceded before never changes when new entries arrive
    }
  });
});
