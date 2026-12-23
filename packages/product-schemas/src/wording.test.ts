import { describe, expect, it } from 'vitest';
import { resolveCoverages, SEED_PRODUCTS, validateDefinition, wording, type ProductDefinition } from './index';

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const all = SEED_PRODUCTS.map((s) => { const r = validateDefinition(s.definition); if (!r.ok) throw new Error('invalid'); return { d: r.definition, input: s.tests[0].input }; });
const flat = (d: ProductDefinition, input?: Record<string, unknown>) => wording(d, input).sections.flatMap((s) => s.clauses);
const digits = (s: string) => s.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/,/g, '');

describe('wording from rules', () => {
  it.each(all.map((x) => [x.d.code, x] as const))('%s: every cover, limit, waiting period, share and exclusion appears, in both languages', (_c, { d, input }) => {
    for (const w of [flat(d), flat(d, input)]) {
      const by = new Map(w.map((c) => [c.ref, c.text])); const has = (ref: string, n: number) => { expect(digits(by.get(ref)!.en), ref).toContain(String(n)); expect(digits(by.get(ref)!.bn), ref).toContain(String(n)); };
      expect(by.size).toBe(w.length); // no clause hides another
      for (const c of d.coverages) {
        expect(by.get(c.code)!.en).toContain(c.name.en);
        if (c.waitingDays) has(`${c.code}.WAITING`, c.waitingDays); if (c.deductible) has(`${c.code}.DEDUCTIBLE`, c.deductible / 100); if (c.coPayPct) has(`${c.code}.COPAY`, c.coPayPct); for (const s of c.subLimits) has(`${c.code}.${s.code}`, s.limit / 100);
      }
      for (const x of d.exclusions) expect(by.get(x.code)!.en).toBe(x.text.en);
      for (const c of w) { expect(c.text.en).not.toMatch(/undefined|null|NaN/); expect(c.text.bn).not.toMatch(/undefined|null|NaN/); }
    }
    for (const c of resolveCoverages(d.coverages, input)) if (c.limit !== null) expect(digits(flat(d, input).find((x) => x.ref === c.code)!.text.en)).toContain(String(c.limit / 100));
    for (const c of d.coverages) for (const l of Object.values(c.limitBy?.values ?? {})) expect(digits(flat(d).find((x) => x.ref === c.code)!.text.en)).toContain(String(l / 100));
  });
  it('changing any rule changes the wording', () => {
    const base = all[0].d, text = JSON.stringify(wording(base, all[0].input)), changed = (f: (d: any) => void) => { const d = clone(base) as any; f(d); expect(JSON.stringify(wording(d, all[0].input))).not.toBe(text); };
    changed((d) => { d.coverages[0].waitingDays = 31; }); changed((d) => { d.coverages[0].limitBy.values.SILVER += 100; }); changed((d) => { d.coverages[0].coPayPct = 5; }); changed((d) => { d.coverages[0].deductible = 100_00; }); changed((d) => { d.coverages[0].subLimits[0].limit += 100; });
    changed((d) => { d.exclusions.pop(); }); changed((d) => { d.lifecycle.graceDays = 15; }); changed((d) => { d.lifecycle.freeLookDays = 0; }); changed((d) => { d.lifecycle.paymentFrequencies = ['ANNUAL']; }); changed((d) => { d.eligibility[0].message.en = 'x'; });
  });
});
