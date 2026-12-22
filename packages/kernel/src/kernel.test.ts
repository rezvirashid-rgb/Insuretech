import { describe, expect, it } from 'vitest';
import { allocate, assertBalanced, cohortOf, credit, debit, entry, premiumSplit, proRata, reversal, scaleSplit, trialBalance, versionAt, type Version } from './index';

/** Small seeded generator: random cases, but the same ones on every run, so a failure can be repeated. */
function rng(seed: number) { let s = seed >>> 0; return (max: number) => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max); }; }
const N = 5000;

describe('allocate', () => {
  it(`never loses or creates a paisa (${N} random cases)`, () => {
    const r = rng(1);
    for (let i = 0; i < N; i++) {
      const total = r(2) ? r(1000) : r(2 ** 31) * 1000 + r(1000);
      const weights = Array.from({ length: 1 + r(12) }, () => r(1_000_000)); weights[0] += 1;
      const parts = allocate(total, weights);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      const sum = weights.reduce((a, b) => a + b, 0);
      parts.forEach((p, k) => {
        expect(p).toBeGreaterThanOrEqual(0);
        const exact = Number((BigInt(total) * BigInt(weights[k])) / BigInt(sum)); // each part is within one paisa of its exact share
        expect(p - exact === 0 || p - exact === 1).toBe(true);
      });
    }
  });
  it('is deterministic on ties and refuses bad input', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(0, [1, 2])).toEqual([0, 0]);
    expect(() => allocate(100, [0, 0])).toThrow(); expect(() => allocate(-1, [1])).toThrow(); expect(() => allocate(10, [])).toThrow(); expect(() => allocate(1.5, [1])).toThrow(); expect(() => allocate(1, [0.5])).toThrow();
  });
});

describe('proRata', () => {
  it(`used plus unused is the whole premium, and used never falls as time passes (${N} random cases)`, () => {
    const r = rng(2); const from = new Date('2026-01-01T00:00:00Z');
    for (let i = 0; i < N; i++) {
      const total = r(100_000_000); const to = new Date(from.getTime() + (1 + r(10 * 365 * 24 * 60)) * 60000);
      const a = new Date(from.getTime() + r(to.getTime() - from.getTime())), b = new Date(a.getTime() + r(86400000 * 30));
      const pa = proRata(total, from, to, a), pb = proRata(total, from, to, b);
      expect(pa.used + pa.unused).toBe(total); expect(pb.used).toBeGreaterThanOrEqual(pa.used);
    }
    const to = new Date('2027-01-01T00:00:00Z');
    expect(proRata(999, from, to, new Date('2025-01-01'))).toEqual({ used: 0, unused: 999 });
    expect(proRata(999, from, to, new Date('2030-01-01'))).toEqual({ used: 999, unused: 0 });
    expect(() => proRata(1, to, from, from)).toThrow();
  });
});

describe('premium split', () => {
  it('refuses parts that do not add up and scales without losing a paisa', () => {
    const s = premiumSplit({ net: 830000, vat: 124500, total: 954500 });
    expect(s).toEqual({ net: 830000, vat: 124500, stamp: 0, fee: 0, total: 954500 });
    expect(() => premiumSplit({ net: 830000, vat: 124499, total: 954500 })).toThrow(/do not add up/);
    expect(() => premiumSplit({ net: 100, vat: -10, total: 90 })).toThrow();
    const r = rng(3);
    for (let i = 0; i < 1000; i++) { const t = r(1_000_000); const x = scaleSplit(s, t); expect(x.net + x.vat + x.stamp + x.fee).toBe(t); }
  });
});

describe('ledger', () => {
  it(`balanced entries pass; moving a single paisa is refused; an entry plus its reversal is zero (${N} random cases)`, () => {
    const r = rng(4); const funds = ['NON_LIFE', 'LIFE_POLICYHOLDER', 'TAKAFUL_PARTICIPANT'];
    const all: ReturnType<typeof entry> = [];
    for (let i = 0; i < N; i++) {
      const lines = funds.slice(0, 1 + r(3)).flatMap((f) => {
        const total = 10 + r(10_000_000); const parts = allocate(total, Array.from({ length: 1 + r(4) }, () => 1 + r(100)));
        return [debit('1000', total, f), ...parts.map((p, k) => credit(String(4000 + k), p, f))];
      });
      const e = entry(...lines); all.push(...e);
      const bad = e.map((l, k) => (k === 0 ? { ...l, debit: l.debit + 1 } : l));
      expect(() => assertBalanced(bad)).toThrow(/does not balance/);
      const tb = trialBalance([...e, ...reversal(e)]);
      expect(tb.balanced).toBe(true); expect(tb.accounts.every((a) => a.balance === 0)).toBe(true);
    }
    expect(trialBalance(all).balanced).toBe(true);
  });
  it('refuses an entry that balances in total but moves money between funds', () => {
    expect(() => assertBalanced([debit('1000', 500, 'LIFE_POLICYHOLDER'), credit('4000', 500, 'NON_LIFE')])).toThrow(/fund/);
  });
  it('refuses empty, one-sided, negative and two-sided lines', () => {
    expect(() => assertBalanced([])).toThrow(); expect(() => entry(debit('1', 0, 'F'), credit('2', 0, 'F'))).toThrow();
    expect(() => assertBalanced([{ account: '1', debit: 5, credit: 5, fund: 'F' }, debit('1', 1, 'F')])).toThrow();
    expect(() => assertBalanced([debit('1', -5, 'F'), credit('2', -5, 'F')])).toThrow();
  });
});

describe('versions', () => {
  const at = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86400000);
  it(`exactly one version answers any pair of dates after the start (${N} random cases)`, () => {
    const r = rng(5);
    for (let i = 0; i < N; i++) {
      const vs: Version[] = [{ versionNo: 1, effectiveFrom: at(0), recordedAt: at(0) }]; let rec = 0;
      for (let k = 2; k <= 1 + r(8); k++) { rec += r(30); vs.push({ versionNo: k, effectiveFrom: at(r(400)), recordedAt: at(rec) }); }
      const e = at(r(500)), known = at(r(300));
      const ok = vs.filter((v) => v.effectiveFrom <= e && v.recordedAt <= known);
      const got = versionAt([...vs].sort(() => r(3) - 1), e, known);
      expect(got).toBe(ok.sort((a, b) => b.versionNo - a.versionNo)[0]);
      expect(versionAt(vs, new Date(at(0).getTime() - 1), known)).toBeNull();
    }
  });
  it('a backdated change is invisible until it is recorded', () => {
    const vs = [{ versionNo: 1, effectiveFrom: at(0), recordedAt: at(0) }, { versionNo: 2, effectiveFrom: at(10), recordedAt: at(50) }];
    expect(versionAt(vs, at(20), at(40))!.versionNo).toBe(1);
    expect(versionAt(vs, at(20), at(60))!.versionNo).toBe(2);
    expect(versionAt(vs, at(5), at(60))!.versionNo).toBe(1);
  });
  it('cohort follows the Dhaka calendar', () => { expect(cohortOf(new Date('2026-12-31T18:30:00Z'))).toBe(2027); expect(cohortOf(new Date('2026-12-31T17:30:00Z'))).toBe(2026); });
});
