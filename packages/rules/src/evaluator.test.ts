import { describe, expect, it } from 'vitest';
import { evaluate, validateExpr, RatingTable, RuleError, roundTo } from './evaluator';

const vars = { input: { age: 35, plan: 'SILVER', smoker: false, value: 200000000 } };
const run = (e: any, extra: Partial<Parameters<typeof evaluate>[1]> = {}) => evaluate(e, { vars, ...extra });

describe('evaluator', () => {
  it('does arithmetic, comparison and logic', () => {
    expect(run({ '+': [1, 2, { '*': [3, 4] }] })).toBe(15);
    expect(run({ '-': [10, 4] })).toBe(6);
    expect(run({ '-': [5] })).toBe(-5);
    expect(run({ and: [{ '>=': [{ var: 'input.age' }, 18] }, { '<=': [{ var: 'input.age' }, 65] }] })).toBe(true);
    expect(run({ or: [false, { '==': [{ var: 'input.plan' }, 'SILVER'] }] })).toBe(true);
    expect(run({ '!': [{ var: 'input.smoker' }] })).toBe(true);
    expect(run({ between: [35, 30, 40] })).toBe(true);
    expect(run({ in: [{ var: 'input.plan' }, { lit: ['SILVER', 'GOLD'] }] })).toBe(true);
  });

  it('supports multi-branch if', () => {
    const e = { if: [{ '>': [{ var: 'input.age' }, 60] }, 'old', { '>': [{ var: 'input.age' }, 30] }, 'mid', 'young'] };
    expect(run(e)).toBe('mid');
    expect(evaluate(e, { vars: { input: { age: 70 } } })).toBe('old');
    expect(evaluate(e, { vars: { input: { age: 20 } } })).toBe('young');
  });

  it('rounds explicitly: half-up, floor, ceil, symmetric for negatives', () => {
    expect(run({ round: [{ '*': [10001, 0.15] }] })).toBe(1500);
    expect(run({ round: [2.5] })).toBe(3);
    expect(run({ round: [-2.5] })).toBe(-3);
    expect(run({ round: [2.1, 'ceil'] })).toBe(3);
    expect(run({ round: [2.9, 'floor'] })).toBe(2);
    expect(Object.is(roundTo(-0.2), 0)).toBe(true);
    expect(() => run({ round: [1, 'banker'] })).toThrow(RuleError);
  });

  it('treats missing data as never satisfying a comparison, and rejects type confusion', () => {
    expect(run({ '>': [{ var: 'input.nothing' }, 1] })).toBe(false);
    expect(() => run({ '+': [1, 'a'] })).toThrow(/must be a number/);
    expect(() => run({ '<': [1, 'a'] })).toThrow(/Cannot compare/);
  });

  it('refuses division by zero and unknown operators', () => {
    expect(() => run({ '/': [1, 0] })).toThrow(/Division by zero/);
    expect(() => run({ eval: ['1+1'] })).toThrow(/Unknown operator/);
    expect(() => run({ '+': [1], '*': [2] })).toThrow(/exactly one key/);
    expect(() => run([1, 2])).toThrow(/Invalid expression/);
  });

  it('cannot reach prototypes or inherited properties', () => {
    expect(() => run({ var: 'input.__proto__' })).toThrow(/Forbidden/);
    expect(() => run({ var: 'input.constructor.name' })).toThrow(/Forbidden/);
    expect(run({ var: 'input.toString' })).toBeUndefined();
  });

  it('bounds expression size and depth', () => {
    let deep: any = 1; for (let i = 0; i < 40; i++) deep = { '+': [deep, 1] };
    expect(() => run(deep)).toThrow(/nested too deeply/);
    const wide = { '+': Array.from({ length: 64 }, () => ({ '+': Array.from({ length: 64 }, () => 1) })) };
    expect(() => run({ '+': [wide, wide, wide, wide, wide, wide, wide, wide] })).toThrow(/too large/);
  });

  it('records variable reads for the explanation trace', () => {
    const reads: Record<string, unknown> = {};
    run({ '*': [{ var: 'input.age' }, 2] }, { onRead: (p, v) => (reads[p] = v) });
    expect(reads).toEqual({ 'input.age': 35 });
  });
});

describe('tables', () => {
  const t: RatingTable = {
    id: 'base', columns: [{ name: 'plan', type: 'exact' }, { name: 'age', type: 'range' }],
    rows: [
      { key: { plan: 'SILVER', age: [18, 30] }, value: 100 },
      { key: { plan: 'SILVER', age: [31, 40] }, value: 200 },
      { key: { plan: 'SILVER', age: [41, null] }, value: 300 },
    ],
  };
  const ctx = { vars, tables: { base: t } };
  it('matches exact + inclusive range columns, including open-ended ranges', () => {
    const q = (age: number) => evaluate({ lookup: ['base', 'SILVER', age] }, { ...ctx });
    expect(q(18)).toBe(100); expect(q(30)).toBe(100); expect(q(31)).toBe(200); expect(q(40)).toBe(200); expect(q(99)).toBe(300);
  });
  it('fails loudly when no rate exists, unless a default is set', () => {
    expect(() => evaluate({ lookup: ['base', 'GOLD', 30] }, ctx)).toThrow(/No rate found/);
    expect(() => evaluate({ lookup: ['base', 'SILVER', 10] }, ctx)).toThrow(/No rate found/);
    expect(evaluate({ lookup: ['base', 'GOLD', 30] }, { vars, tables: { base: { ...t, default: 0 } } })).toBe(0);
    expect(() => evaluate({ lookup: ['nope', 1] }, ctx)).toThrow(/Unknown table/);
    expect(() => evaluate({ lookup: ['base', 'SILVER'] }, ctx)).toThrow(/expects 2 key/);
  });
});

describe('validateExpr', () => {
  const opts = { allowedVarRoots: ['input', 'steps'], tableIds: ['base'] };
  it('accepts valid expressions', () => {
    expect(validateExpr({ '+': [{ var: 'input.age' }, { lookup: ['base', 'x', 1] }] }, opts)).toEqual([]);
  });
  it('reports unknown operators, variable roots, tables and forbidden paths', () => {
    expect(validateExpr({ exec: 1 }, opts)[0]).toMatch(/unknown operator/);
    expect(validateExpr({ var: 'process.env' }, opts)[0]).toMatch(/must start with/);
    expect(validateExpr({ lookup: ['ghost', 1] }, opts)[0]).toMatch(/unknown table/);
    expect(validateExpr({ var: 'input.__proto__' }, opts)[0]).toMatch(/forbidden/);
  });
});
