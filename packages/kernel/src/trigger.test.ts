import { describe, expect, it } from 'vitest';
import { checkTrigger, coverPeriod, stagePays, type Reading, type TriggerRule } from './trigger';

const now = new Date('2027-07-20T06:00:00Z'), H = 3600000; let n = 0;
const r = (value: number, hoursAgo: number, o: Partial<Reading> = {}): Reading => ({ id: String(++n), station: 'S', metric: 'LEVEL', kind: 'MEASURED', source: 'A', value, at: new Date(now.getTime() - hoursAgo * H), revision: 1, doubtful: false, ...o });
const f = (value: number, hoursAgo: number, o: Partial<Reading> = {}) => r(value, hoursAgo, { kind: 'FORECAST', ...o });
const rule = (o: Partial<TriggerRule> = {}): TriggerRule => ({ station: 'S', when: 'MEASURED', conditions: [{ metric: 'LEVEL', line: 850 }], minSources: 1, maxAgeHours: 48, ...o });
const is = (t: TriggerRule, rs: Reading[]) => { const x = checkTrigger(t, rs, now); return [x.state, x.why]; };

describe('was the line crossed?', () => {
  it('exactly on the line counts, one below does not', () => { expect(is(rule(), [r(850, 1)])).toEqual(['CROSSED', 'REACHED']); expect(is(rule(), [r(849, 1)])).toEqual(['NOT_CROSSED', 'BELOW_LINE']); });
  it('old, missing or doubtful data is unclear: it neither pays nor counts as "no flood"', () => {
    expect(is(rule(), [])).toEqual(['UNCLEAR', 'OLD_OR_MISSING']); expect(is(rule(), [r(900, 49)])).toEqual(['UNCLEAR', 'OLD_OR_MISSING']); expect(is(rule(), [r(900, 1, { doubtful: true })])).toEqual(['UNCLEAR', 'DOUBTFUL']);
    expect(is(rule(), [r(900, 1, { station: 'OTHER' })])).toEqual(['UNCLEAR', 'OLD_OR_MISSING']); expect(is(rule(), [r(900, -5)])).toEqual(['UNCLEAR', 'OLD_OR_MISSING']);
  });
  it('a forecast needs two in a row, issued hours apart', () => {
    const t = rule({ when: 'FORECAST' }); expect(is(t, [f(900, 1)])).toEqual(['UNCLEAR', 'ONE_FORECAST_ONLY']); expect(is(t, [f(900, 1), f(900, 2)])).toEqual(['UNCLEAR', 'ONE_FORECAST_ONLY']);
    expect(is(t, [f(900, 1), f(800, 7)])).toEqual(['NOT_CROSSED', 'ONE_FORECAST_ONLY']); expect(is(t, [f(900, 1), f(880, 7)])).toEqual(['CROSSED', 'REACHED']); expect(is(t, [f(800, 1), f(900, 7), f(900, 13)])).toEqual(['NOT_CROSSED', 'BELOW_LINE']);
  });
  it('a corrected value replaces the first one', () => { expect(is(rule(), [r(900, 1), r(700, 1, { revision: 2 })])).toEqual(['NOT_CROSSED', 'BELOW_LINE']); });
  it('both conditions must hold; a missing second one is unclear, not a no', () => {
    const t = rule({ conditions: [{ metric: 'LEVEL', line: 850 }, { metric: 'FLOODED', line: 30 }] }), wet = (v: number) => r(v, 2, { metric: 'FLOODED', source: 'SAT' });
    expect(is(t, [r(900, 1), wet(30)])).toEqual(['CROSSED', 'REACHED']); expect(is(t, [r(900, 1), wet(29)])).toEqual(['NOT_CROSSED', 'BELOW_LINE']); expect(is(t, [r(900, 1)])).toEqual(['UNCLEAR', 'OLD_OR_MISSING']);
  });
  it('one sensor alone never proves an earthquake', () => {
    const t = rule({ minSources: 2, conditions: [{ metric: 'LEVEL', line: 70 }] }); expect(is(t, [r(80, 1)])).toEqual(['UNCLEAR', 'SOURCES_DISAGREE']); expect(is(t, [r(80, 1), r(20, 1, { source: 'B' })])).toEqual(['UNCLEAR', 'SOURCES_DISAGREE']);
    expect(is(t, [r(80, 1), r(71, 1, { source: 'B' }), r(10, 1, { source: 'C' })])).toEqual(['CROSSED', 'REACHED']); expect(is(t, [r(80, 1), r(90, 1, { source: 'B', doubtful: true })])).toEqual(['UNCLEAR', 'DOUBTFUL']);
  });
  it('20,000 random cases: it says CROSSED only when enough fresh, undoubted sources are over every line', () => {
    let s = 7; const rnd = (k: number) => (s = (s * 1103515245 + 12345) % 2147483648) % k;
    for (let i = 0; i < 20000; i++) {
      const min = 1 + rnd(3), rs = Array.from({ length: rnd(7) }, () => r(60 + rnd(20), rnd(60), { source: 'ABC'[rnd(3)], doubtful: rnd(5) === 0, revision: 1 + rnd(2) })), x = checkTrigger(rule({ minSources: min, conditions: [{ metric: 'LEVEL', line: 70 }] }), rs, now);
      const good = new Set(rs.filter((y) => y.value >= 70 && !y.doubtful && now.getTime() - y.at.getTime() <= 48 * H).map((y) => y.source)).size;
      if (x.state === 'CROSSED') expect(good).toBeGreaterThanOrEqual(min); if (!rs.length) expect(x.state).toBe('UNCLEAR');
    }
  });
});

describe('days and shares', () => {
  const season = { from: '06-15', to: '10-15' }, p = (d: string) => { const c = coverPeriod({ season, waitingDays: 10, minDaysLeft: 45 }, new Date(d)); return [c.from.toISOString(), c.to.toISOString()].map((x) => x.slice(0, 10)); };
  it('sells the season ahead, the rest of this one, or the next', () => { expect(p('2026-12-23T00:00:00Z')).toEqual(['2027-06-14', '2027-10-14']); expect(p('2027-07-01T06:00:00Z')).toEqual(['2027-07-11', '2027-10-14']); expect(p('2027-09-10T06:00:00Z')).toEqual(['2028-06-14', '2028-10-14']); });
  it('without a season it is one year after the waiting days', () => { const c = coverPeriod({ season: null, waitingDays: 3, minDaysLeft: 0 }, new Date('2027-01-10T06:00:00Z')); expect(c.to.getTime() - c.from.getTime()).toBe(365 * 86400000); expect(c.from.toISOString()).toBe('2027-01-13T18:00:00.000Z'); });
  it('5,000 random sums: the stages together never pay more than the sum insured, and exactly it when they cover 100%', () => {
    for (let i = 1; i <= 5000; i++) { const sum = i * 977 + 1, a = 1 + (i % 98), all = [0, 1].reduce((s, k) => s + stagePays(sum, [a, 100 - a], k), 0); expect(all).toBe(sum); expect([0, 1].reduce((s, k) => s + stagePays(sum, [a, 99 - a || 1], k), 0)).toBeLessThanOrEqual(sum); }
  });
});
