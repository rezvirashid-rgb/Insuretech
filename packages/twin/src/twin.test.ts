import { Worker } from 'node:worker_threads';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as products from '@rokkhok/product-schemas';
import { LABEL, rng, SCENARIOS, simulate, type TwinInput } from './index';

const defs = [products.healthFamilyShield(), products.healthFamilyCare()].concat(Object.values(products).flatMap((f) => { try { const d = typeof f === 'function' && f.length === 0 ? (f as () => any)() : null; return d?.line === 'MOTOR' ? [d] : []; } catch { return []; } }) as never)
  .map((d) => { const r = products.validateDefinition(d); if (!r.ok) throw new Error('bad'); return r.definition; });
const base: TwinInput = { seed: 7, households: 3000, years: 20, scenario: 'ORDINARY', products: defs, treaty: { cedeBps: { HEALTH: 3000, MOTOR: 5000 }, commissionBps: 2500 } };
const ratio = (m: { claimsPaisa: number; premiumPaisa: number }) => m.claimsPaisa / m.premiumPaisa;

describe('Bangladesh in a box', () => {
  it('the same seed gives exactly the same result, another seed another one', () => {
    expect(defs.length).toBeGreaterThan(3); expect(simulate(base)).toEqual(simulate(base)); expect(simulate({ ...base, seed: 8 }).ordinary.claimsPaisa).not.toBe(simulate(base).ordinary.claimsPaisa);
  });
  it('is always labelled as invented', () => { expect(simulate({ ...base, years: 1 }).label).toBe(LABEL); expect(LABEL).toMatch(/NOT_FOR_PRICING/); });
  it('an ordinary year is ordinary, for several seeds', () => { for (const seed of [1, 2, 3, 4, 5]) { const r = ratio(simulate({ ...base, seed, years: 1, households: 6000 }).ordinary); expect(r).toBeGreaterThan(0.45); expect(r).toBeLessThan(0.85); } });
  it('no scenario is the ordinary year; each scenario only adds its own cause', () => {
    const o = simulate(base); expect(o.stressed).toEqual(o.ordinary);
    const n = (y: typeof o.ordinary, c: string) => y.causes.find((x) => x.cause === c)?.claims ?? 0;
    const f = simulate({ ...base, scenario: 'FLOOD' }), d = simulate({ ...base, scenario: 'DENGUE' }), h = simulate({ ...base, scenario: 'HOSPITAL_PRICES' });
    expect(f.ordinary).toEqual(o.ordinary); expect(n(f.stressed, 'FLOOD_ILLNESS')).toBeGreaterThan(3 * n(o.ordinary, 'FLOOD_ILLNESS')); expect(n(f.stressed, 'ACCIDENT')).toBe(n(o.ordinary, 'ACCIDENT'));
    expect(n(d.stressed, 'DENGUE')).toBeGreaterThan(3 * n(o.ordinary, 'DENGUE')); expect(h.stressed.claims).toBe(o.ordinary.claims); expect(h.stressed.claimsPaisa).toBeGreaterThan(o.ordinary.claimsPaisa);
    for (const x of [f, d, h]) { expect(x.stressed.beforePaisa).toBeLessThan(o.ordinary.beforePaisa); expect(x.sales).toEqual(o.sales); }
  });
  it('the money adds up every way it is cut', () => {
    const r = simulate({ ...base, scenario: 'FLOOD' }), y = r.stressed, sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
    expect(sum(y.byMonth)).toBe(y.claimsPaisa); expect(sum(y.byArea.map((a) => a.claimsPaisa))).toBe(y.claimsPaisa); expect(sum(y.causes.map((a) => a.claimsPaisa))).toBe(y.claimsPaisa); expect(sum(r.sales.map((s) => s.premiumPaisa))).toBe(y.premiumPaisa);
    expect(y.beforePaisa).toBe(y.premiumPaisa - y.claimsPaisa); expect(y.afterPaisa).toBe(y.beforePaisa - y.reinsurerPremiumPaisa + y.reinsurerCommissionPaisa + y.reinsurerClaimsPaisa);
    expect(r.worst.beforePaisa).toBe(Math.min(...r.years.map((x) => x.beforePaisa)));
  });
  it('without reinsurance before and after are the same; with everything passed on only the commission is left', () => {
    const none = simulate({ ...base, treaty: { cedeBps: {}, commissionBps: 0 } }).ordinary; expect(none.afterPaisa).toBe(none.beforePaisa);
    const all = simulate({ ...base, treaty: { cedeBps: { HEALTH: 10000, MOTOR: 10000 }, commissionBps: 2500 } }).ordinary; expect(all.afterPaisa).toBe(all.reinsurerCommissionPaisa);
  });
  it('refuses sizes that would block the machine', () => { for (const bad of [{ households: 50 }, { households: 1e6 }, { years: 0 }, { years: 1000 }, { scenario: 'WAR' as never }]) expect(() => simulate({ ...base, ...bad })).toThrow(); expect(SCENARIOS).toHaveLength(4); });
  it('chance is spread evenly', () => { let s = 0; for (let i = 0; i < 20000; i++) s += rng(1, 2, i)(); expect(Math.abs(s / 20000 - 0.5)).toBeLessThan(0.01); });
  it('a product with a question it never saw still gets valid answers', () => {
    const d = products.validateDefinition({ ...defs[0], inputs: [...defs[0].inputs, { key: 'steps', label: { en: 'Steps per day' }, type: 'integer', required: true, min: 5, max: 9 }] }); if (!d.ok) throw new Error('bad');
    expect(simulate({ ...base, products: [d.definition], years: 1 }).sales[0].bought).toBeGreaterThan(0);
  });
  it.runIf(existsSync(join(__dirname, '../dist/worker.js')))('gives the same answer from a worker thread', async () => {
    const run = (workerData: unknown) => new Promise<any>((ok, no) => { const w = new Worker(join(__dirname, '../dist/worker.js'), { workerData }); w.once('message', ok); w.once('error', no); });
    expect((await run(base)).result).toEqual(simulate(base)); expect(await run({ ...base, years: 0 })).toMatchObject({ ok: false });
  });
});
