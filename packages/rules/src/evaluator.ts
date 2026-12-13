/**
 * Safe, JSON-based expression evaluator (ADR-004). No eval, no function calls from data, no prototype access.
 * Expressions are JSON: literals, or a single-key object `{ "<op>": <args> }`.
 */
export type Expr = number | string | boolean | null | { [op: string]: unknown };

export interface RatingTable {
  id: string;
  /** Columns are matched positionally by `lookup`. */
  columns: { name: string; type: 'exact' | 'range' }[];
  rows: { key: Record<string, string | number | boolean | [number, number | null]>; value: number }[];
  default?: number;
}

export interface EvalContext {
  vars: Record<string, unknown>;
  tables?: Record<string, RatingTable>;
  /** Called for every variable read (used to build an explainable trace). */
  onRead?: (path: string, value: unknown) => void;
}

export class RuleError extends Error {
  constructor(message: string, public readonly path = '') { super(path ? `${message} (at ${path})` : message); this.name = 'RuleError'; }
}

export const MAX_NODES = 2000;
export const MAX_DEPTH = 32;
export type RoundMode = 'half-up' | 'floor' | 'ceil';
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export const OPS = [
  'var', 'lit', '+', '-', '*', '/', 'min', 'max', 'abs', 'round', '==', '!=', '<', '<=', '>', '>=',
  'and', 'or', '!', 'if', 'in', 'between', 'lookup',
] as const;
const OP_SET = new Set<string>(OPS);

/** Resolves a dotted path (e.g. "input.age") using own properties only. */
export function getPath(vars: Record<string, unknown>, path: string): unknown {
  let cur: unknown = vars;
  for (const seg of path.split('.')) {
    if (FORBIDDEN_KEYS.has(seg)) throw new RuleError(`Forbidden path segment "${seg}"`, path);
    if (cur === null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

export function roundTo(x: number, mode: RoundMode = 'half-up'): number {
  if (!Number.isFinite(x)) throw new RuleError('Cannot round a non-finite number');
  const r = mode === 'floor' ? Math.floor(x) : mode === 'ceil' ? Math.ceil(x) : Math.sign(x) * Math.round(Math.abs(x));
  if (!Number.isSafeInteger(r)) throw new RuleError('Rounded value is out of the safe integer range');
  return r === 0 ? 0 : r; // normalise -0
}

export function lookupTable(table: RatingTable, keys: unknown[]): number {
  if (keys.length !== table.columns.length) throw new RuleError(`Table "${table.id}" expects ${table.columns.length} key(s), got ${keys.length}`);
  for (const row of table.rows) {
    const ok = table.columns.every((c, i) => {
      const want = row.key[c.name]; const got = keys[i];
      if (c.type === 'range') {
        if (!Array.isArray(want) || typeof got !== 'number') return false;
        const [lo, hi] = want; return got >= lo && (hi === null || got <= hi);
      }
      return want === got;
    });
    if (ok) return row.value;
  }
  if (table.default !== undefined) return table.default;
  throw new RuleError(`No rate found in table "${table.id}" for key(${keys.map((k) => JSON.stringify(k)).join(', ')})`);
}

class Evaluator {
  nodes = 0;
  constructor(private ctx: EvalContext) {}

  eval(e: unknown, depth: number, path: string): unknown {
    if (++this.nodes > MAX_NODES) throw new RuleError('Expression is too large', path);
    if (depth > MAX_DEPTH) throw new RuleError('Expression is nested too deeply', path);
    if (e === null || typeof e === 'number' || typeof e === 'string' || typeof e === 'boolean') return e;
    if (typeof e !== 'object' || Array.isArray(e)) throw new RuleError('Invalid expression node', path);
    const keys = Object.keys(e as object);
    if (keys.length !== 1) throw new RuleError('An operator node must have exactly one key', path);
    const op = keys[0];
    if (!OP_SET.has(op)) throw new RuleError(`Unknown operator "${op}"`, path);
    const raw = (e as Record<string, unknown>)[op];
    const here = `${path}/${op}`;

    if (op === 'var') {
      if (typeof raw !== 'string') throw new RuleError('var expects a string path', here);
      const v = getPath(this.ctx.vars, raw);
      this.ctx.onRead?.(raw, v);
      return v;
    }
    if (op === 'lit') return raw;
    const args = Array.isArray(raw) ? raw : [raw];
    const ev = (i: number) => this.eval(args[i], depth + 1, `${here}[${i}]`);
    const num = (i: number) => {
      const v = ev(i);
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new RuleError(`Operand ${i} of "${op}" must be a number, got ${JSON.stringify(v)}`, here);
      return v;
    };
    const arity = (min: number, max = min) => { if (args.length < min || args.length > max) throw new RuleError(`"${op}" expects ${min === max ? min : `${min}-${max}`} argument(s)`, here); };

    switch (op) {
      case '+': { arity(1, 64); return args.reduce((a: number, _x, i) => a + num(i), 0); }
      case '*': { arity(1, 64); return args.reduce((a: number, _x, i) => a * num(i), 1); }
      case '-': { arity(1, 2); return args.length === 1 ? -num(0) : num(0) - num(1); }
      case '/': { arity(2); const d = num(1); if (d === 0) throw new RuleError('Division by zero', here); return num(0) / d; }
      case 'min': { arity(1, 64); return Math.min(...args.map((_a, i) => num(i))); }
      case 'max': { arity(1, 64); return Math.max(...args.map((_a, i) => num(i))); }
      case 'abs': { arity(1); return Math.abs(num(0)); }
      case 'round': {
        arity(1, 2);
        const mode = args.length === 2 ? ev(1) : 'half-up';
        if (mode !== 'half-up' && mode !== 'floor' && mode !== 'ceil') throw new RuleError('round mode must be half-up, floor or ceil', here);
        return roundTo(num(0), mode);
      }
      case '==': { arity(2); return ev(0) === ev(1); }
      case '!=': { arity(2); return ev(0) !== ev(1); }
      case '<': case '<=': case '>': case '>=': {
        arity(2); const a = ev(0), b = ev(1);
        if (a === undefined || b === undefined || a === null || b === null) return false; // missing data never satisfies a comparison
        if (typeof a !== typeof b || (typeof a !== 'number' && typeof a !== 'string')) throw new RuleError(`Cannot compare ${typeof a} with ${typeof b}`, here);
        return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b;
      }
      case 'and': { arity(1, 64); for (let i = 0; i < args.length; i++) if (!ev(i)) return false; return true; }
      case 'or': { arity(1, 64); for (let i = 0; i < args.length; i++) if (ev(i)) return true; return false; }
      case '!': { arity(1); return !ev(0); }
      case 'if': {
        if (args.length < 3 || args.length % 2 === 0) throw new RuleError('"if" expects condition/value pairs followed by an else value', here);
        for (let i = 0; i + 1 < args.length; i += 2) if (ev(i)) return ev(i + 1);
        return ev(args.length - 1);
      }
      case 'in': {
        arity(2); const needle = ev(0); const hay = ev(1);
        if (!Array.isArray(hay)) throw new RuleError('"in" expects a list (use {"lit": [...]})', here);
        return hay.includes(needle);
      }
      case 'between': { arity(3); const x = num(0); return x >= num(1) && x <= num(2); }
      case 'lookup': {
        if (args.length < 2) throw new RuleError('"lookup" expects a table id and at least one key', here);
        const id = args[0];
        if (typeof id !== 'string') throw new RuleError('lookup table id must be a string literal', here);
        const table = this.ctx.tables?.[id];
        if (!table) throw new RuleError(`Unknown table "${id}"`, here);
        const keys = args.slice(1).map((_a, i) => ev(i + 1));
        return lookupTable(table, keys);
      }
      default: throw new RuleError(`Unhandled operator "${op}"`, here);
    }
  }
}

export function evaluate(expr: Expr, ctx: EvalContext): unknown {
  return new Evaluator(ctx).eval(expr, 0, '$');
}

/** Static check: operators, shapes, variable roots, table ids. Returns a list of problems (empty = valid). */
export function validateExpr(
  expr: unknown, opts: { allowedVarRoots: string[]; tableIds: string[] }, path = '$', depth = 0, counter = { n: 0 },
): string[] {
  const problems: string[] = [];
  if (++counter.n > MAX_NODES) return [`${path}: expression is too large`];
  if (depth > MAX_DEPTH) return [`${path}: expression is nested too deeply`];
  if (expr === null || ['number', 'string', 'boolean'].includes(typeof expr)) return problems;
  if (typeof expr !== 'object' || Array.isArray(expr)) return [`${path}: invalid expression node`];
  const keys = Object.keys(expr as object);
  if (keys.length !== 1) return [`${path}: an operator node must have exactly one key`];
  const op = keys[0];
  if (!OP_SET.has(op)) return [`${path}: unknown operator "${op}"`];
  const raw = (expr as Record<string, unknown>)[op];
  if (op === 'var') {
    if (typeof raw !== 'string') return [`${path}: var expects a string path`];
    const segs = raw.split('.');
    if (segs.some((s) => FORBIDDEN_KEYS.has(s))) problems.push(`${path}: forbidden path "${raw}"`);
    if (!opts.allowedVarRoots.includes(segs[0])) problems.push(`${path}: variable "${raw}" must start with one of ${opts.allowedVarRoots.join(', ')}`);
    return problems;
  }
  if (op === 'lit') return problems;
  const args = Array.isArray(raw) ? raw : [raw];
  if (op === 'lookup') {
    if (typeof args[0] !== 'string') problems.push(`${path}: lookup table id must be a string`);
    else if (!opts.tableIds.includes(args[0])) problems.push(`${path}: unknown table "${args[0]}"`);
    args.slice(1).forEach((a, i) => problems.push(...validateExpr(a, opts, `${path}/lookup[${i + 1}]`, depth + 1, counter)));
    return problems;
  }
  args.forEach((a, i) => problems.push(...validateExpr(a, opts, `${path}/${op}[${i}]`, depth + 1, counter)));
  return problems;
}
