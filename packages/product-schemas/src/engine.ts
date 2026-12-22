import { evaluate, RatingTable, RuleError } from '@rokkhok/rules';
import type { Coverage, InputField, ProductDefinition } from './schema';

export interface PremiumParts { net: number; vat: number; stamp: number; fee: number }

export interface InputError { key: string; message: string }
export interface StepTrace { id: string; label: { en: string; bn?: string }; value: number; reads: Record<string, unknown>; show: boolean }
export interface QuoteResult {
  status: 'OK' | 'INVALID_INPUT' | 'INELIGIBLE' | 'RATING_ERROR';
  inputErrors: InputError[];
  violations: { id: string; message: { en: string; bn?: string } }[];
  premium: { total: number; parts: PremiumParts; breakdown: { id: string; label: { en: string; bn?: string }; amount: number }[] } | null;
  underwriting: { decision: 'ACCEPT' | 'REFER' | 'DECLINE'; ruleId: string | null; reason: { en: string; bn?: string } | null } | null;
  coverages: ResolvedCoverage[];
  trace: StepTrace[];
  error?: string;
  input: Record<string, unknown>;
}
export interface ResolvedCoverage {
  code: string; name: { en: string; bn?: string }; limit: number | null; deductible: number; coPayPct: number;
  waitingDays: number; optional: boolean; subLimits: { code: string; name: { en: string; bn?: string }; limit: number }[];
}

/** Validates and normalises raw input against the product's declared inputs (applies defaults). */
export function normalizeInput(fields: InputField[], raw: Record<string, unknown>): { input: Record<string, unknown>; errors: InputError[] } {
  const input: Record<string, unknown> = {}; const errors: InputError[] = [];
  for (const f of fields) {
    let v = raw[f.key];
    if (v === undefined || v === null || v === '') v = f.default;
    if (v === undefined) { if (f.required) errors.push({ key: f.key, message: 'Required' }); continue; }
    switch (f.type) {
      case 'boolean':
        if (typeof v !== 'boolean') { errors.push({ key: f.key, message: 'Must be true or false' }); continue; } break;
      case 'integer': case 'money':
        if (typeof v !== 'number' || !Number.isSafeInteger(v)) { errors.push({ key: f.key, message: 'Must be a whole number' }); continue; } break;
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v)) { errors.push({ key: f.key, message: 'Must be a number' }); continue; } break;
      case 'enum':
        if (typeof v !== 'string' || !f.options?.some((o) => o.value === v)) { errors.push({ key: f.key, message: `Must be one of ${f.options?.map((o) => o.value).join(', ')}` }); continue; } break;
    }
    if (typeof v === 'number') {
      if (f.min !== undefined && v < f.min) { errors.push({ key: f.key, message: `Must be at least ${f.min}` }); continue; }
      if (f.max !== undefined && v > f.max) { errors.push({ key: f.key, message: `Must be at most ${f.max}` }); continue; }
    }
    input[f.key] = v;
  }
  return { input, errors };
}

export function resolveCoverages(coverages: Coverage[], input: Record<string, unknown>): ResolvedCoverage[] {
  return coverages.map((c) => {
    let limit: number | null = c.limit ?? null;
    if (c.limitBy) { const k = input[c.limitBy.input]; if (typeof k === 'string' && k in c.limitBy.values) limit = c.limitBy.values[k]; }
    if (c.limitFromInput) { const v = input[c.limitFromInput]; if (typeof v === 'number') limit = v; }
    return { code: c.code, name: c.name, limit, deductible: c.deductible, coPayPct: c.coPayPct, waitingDays: c.waitingDays, optional: c.optional, subLimits: c.subLimits };
  });
}

/**
 * Splits the total into net premium, VAT, stamp duty and fee from the tagged steps.
 * Products authored before tags existed fall back to the step names `vat` and `stamp`; the rest is net.
 */
function premiumParts(def: ProductDefinition, steps: Record<string, number>): PremiumParts {
  const tagged = def.rating.steps.filter((s) => s.component);
  if (!tagged.length) { const vat = steps.vat ?? 0, stamp = steps.stamp ?? 0; return { net: steps.total - vat - stamp, vat, stamp, fee: 0 }; }
  const of = (c: string) => tagged.filter((s) => s.component === c).reduce((a, s) => a + steps[s.id], 0);
  const parts = { net: of('NET'), vat: of('VAT'), stamp: of('STAMP'), fee: of('FEE') };
  const sum = parts.net + parts.vat + parts.stamp + parts.fee;
  if (sum !== steps.total) throw new RuleError(`Premium components add up to ${sum}, but the total is ${steps.total}`);
  if (Object.values(parts).some((v) => v < 0)) throw new RuleError('A premium component is negative');
  return parts;
}

/**
 * Runs a quote: input validation -> eligibility -> rating steps (with an explainable trace) -> underwriting.
 * Never throws for bad product data; returns RATING_ERROR with the reason instead.
 */
export function quote(def: ProductDefinition, rawInput: Record<string, unknown>): QuoteResult {
  const empty: QuoteResult = { status: 'OK', inputErrors: [], violations: [], premium: null, underwriting: null, coverages: [], trace: [], input: {} };
  const { input, errors } = normalizeInput(def.inputs, rawInput);
  if (errors.length) return { ...empty, status: 'INVALID_INPUT', inputErrors: errors, input };

  const tables: Record<string, RatingTable> = Object.fromEntries(def.tables.map((t) => [t.id, t as RatingTable]));
  try {
    const violations = def.eligibility
      .filter((r) => evaluate(r.when as never, { vars: { input }, tables }) === true)
      .map((r) => ({ id: r.id, message: r.message }));
    const coverages = resolveCoverages(def.coverages, input);
    if (violations.length) return { ...empty, status: 'INELIGIBLE', violations, coverages, input };

    const steps: Record<string, number> = {}; const trace: StepTrace[] = [];
    for (const s of def.rating.steps) {
      const reads: Record<string, unknown> = {};
      const v = evaluate(s.expr as never, { vars: { input, steps }, tables, onRead: (p, val) => { reads[p] = val; } });
      if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new RuleError(`Step "${s.id}" must produce an integer paisa amount (use round), got ${JSON.stringify(v)}`);
      steps[s.id] = v; trace.push({ id: s.id, label: s.label, value: v, reads, show: s.show });
    }
    if (steps.total < 0) throw new RuleError('Total premium is negative');

    let uw: QuoteResult['underwriting'] = { decision: 'ACCEPT', ruleId: null, reason: null };
    for (const r of def.underwriting.rules) {
      if (evaluate(r.when as never, { vars: { input, steps }, tables }) === true) { uw = { decision: r.decision, ruleId: r.id, reason: r.reason }; break; }
    }
    return {
      ...empty, status: 'OK', input, coverages, trace, underwriting: uw,
      premium: { total: steps.total, parts: premiumParts(def, steps), breakdown: trace.filter((t) => t.show).map((t) => ({ id: t.id, label: t.label, amount: t.value })) },
    };
  } catch (e) {
    return { ...empty, status: 'RATING_ERROR', input, error: e instanceof Error ? e.message : String(e) };
  }
}

export interface TestCase { name: string; input: Record<string, unknown>; expect: { status?: QuoteResult['status']; total?: number; steps?: Record<string, number>; decision?: 'ACCEPT' | 'REFER' | 'DECLINE'; violations?: string[] } }
export interface TestOutcome { name: string; passed: boolean; failures: string[] }

export function runTestCases(def: ProductDefinition, cases: TestCase[]): TestOutcome[] {
  return cases.map((c) => {
    const r = quote(def, c.input); const failures: string[] = [];
    const ex = c.expect;
    if (ex.status !== undefined && r.status !== ex.status) failures.push(`status: expected ${ex.status}, got ${r.status}${r.error ? ` (${r.error})` : ''}`);
    if (ex.total !== undefined && r.premium?.total !== ex.total) failures.push(`total: expected ${ex.total}, got ${r.premium?.total ?? 'none'}`);
    for (const [id, want] of Object.entries(ex.steps ?? {})) {
      const got = r.trace.find((t) => t.id === id)?.value;
      if (got !== want) failures.push(`step ${id}: expected ${want}, got ${got ?? 'none'}`);
    }
    if (ex.decision !== undefined && r.underwriting?.decision !== ex.decision) failures.push(`decision: expected ${ex.decision}, got ${r.underwriting?.decision ?? 'none'}`);
    if (ex.violations) {
      const got = r.violations.map((v) => v.id).sort().join(',');
      if (got !== [...ex.violations].sort().join(',')) failures.push(`violations: expected [${ex.violations}], got [${got}]`);
    }
    return { name: c.name, passed: failures.length === 0, failures };
  });
}
