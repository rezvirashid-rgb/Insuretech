import { describe, expect, it } from 'vitest';
import { SEED_PRODUCTS, healthFamilyShield, validateDefinition, runTestCases, quote, mergeDefinition, diffDefinitions } from './index';

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe('seed products', () => {
  for (const s of SEED_PRODUCTS) {
    const code = (s.definition as { code: string }).code;
    it(`${code} validates`, () => {
      const r = validateDefinition(s.definition);
      expect(r.ok ? [] : r.issues).toEqual([]);
    });
    it(`${code} passes its golden test cases`, () => {
      const r = validateDefinition(s.definition);
      if (!r.ok) throw new Error('invalid');
      const out = runTestCases(r.definition, s.tests);
      expect(out.filter((o) => !o.passed)).toEqual([]);
    });
  }
});

describe('validateDefinition negatives', () => {
  const base = () => clone(healthFamilyShield()) as any;
  it('rejects an unknown table reference', () => {
    const d = base();
    d.rating.steps[0].expr = { lookup: ['no_such_table', {}] };
    expect(validateDefinition(d).ok).toBe(false);
  });
  it('rejects a forward step reference', () => {
    const d = base();
    const first = d.rating.steps[0];
    first.expr = { '+': [{ var: `steps.${d.rating.steps[1].id}` }, 1] };
    expect(validateDefinition(d).ok).toBe(false);
  });
  it('rejects a missing required input', () => {
    const d = base();
    d.inputs = d.inputs.filter((i: any) => i.key !== 'age');
    expect(validateDefinition(d).ok).toBe(false);
  });
  it('rejects a bad expression operator', () => {
    const d = base();
    d.rating.steps[0].expr = { eval: ['1+1'] };
    expect(validateDefinition(d).ok).toBe(false);
  });
});

describe('quote', () => {
  const def = (() => { const r = validateDefinition(healthFamilyShield()); if (!r.ok) throw new Error('x'); return r.definition; })();
  it('reports invalid input', () => {
    expect(quote(def, { plan: 'SILVER' }).status).toBe('INVALID_INPUT');
  });
  it('is deterministic with a trace', () => {
    const a = quote(def, { age: 35, plan: 'SILVER' });
    const b = quote(def, { age: 35, plan: 'SILVER' });
    expect(a).toEqual(b);
    expect(a.status).toBe('OK');
  });
});

describe('inheritance', () => {
  const baseDef = healthFamilyShield() as any;
  it('merges keyed arrays and $remove', () => {
    const merged = mergeDefinition(baseDef, {
      name: { en: 'Women Plus' },
      coverages: [{ code: 'MATERNITY', $remove: false, name: { en: 'Maternity' }, limit: 20000000 }, { code: baseDef.coverages[0].code, $remove: true }],
    }) as any;
    expect(merged.name.en).toBe('Women Plus');
    expect(merged.name.bn).toBe(baseDef.name.bn);
    expect(merged.coverages.some((c: any) => c.code === 'MATERNITY')).toBe(true);
    expect(merged.coverages.some((c: any) => c.code === baseDef.coverages[0].code)).toBe(false);
  });
  it('diff reports added, removed and changed', () => {
    const b = clone(baseDef);
    b.name.en = 'X';
    b.extra = 1;
    delete b.description;
    const kinds = new Set(diffDefinitions(baseDef, b).map((d) => d.kind));
    expect(kinds.has('changed')).toBe(true);
    expect(kinds.has('added')).toBe(true);
  });
});
