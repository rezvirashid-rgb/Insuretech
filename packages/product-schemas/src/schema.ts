import { z } from 'zod';
import { validateExpr } from '@rokkhok/rules';
import { forbiddenTopic } from './red-lines';

/** Product definition schema (typed per line; not a free-form form builder). Money is integer paisa. */
const L10n = z.object({ en: z.string().min(1), bn: z.string().optional() });
const Key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, 'letters, digits and underscore; must start with a letter');
const Code = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'UPPER_SNAKE_CASE');
const Paisa = z.number().int().nonnegative();
const Scalar = z.union([z.number(), z.string(), z.boolean()]);
export const ExprSchema: z.ZodType<unknown> = z.unknown();

export const InputField = z.object({
  key: Key,
  label: L10n,
  type: z.enum(['integer', 'number', 'money', 'enum', 'boolean']),
  required: z.boolean().default(true),
  min: z.number().optional(),
  max: z.number().optional(),
  options: z.array(z.object({ value: z.string(), label: L10n })).optional(),
  default: Scalar.optional(),
  help: L10n.optional(),
  /** Filled in by our own code, never asked. */
  hidden: z.boolean().optional(),
});
export type InputField = z.infer<typeof InputField>;

export const Coverage = z.object({
  code: Code,
  name: L10n,
  limit: Paisa.nullable().optional(),
  /** limit varies with an enum input, e.g. plan => sum insured */
  limitBy: z.object({ input: Key, values: z.record(z.string(), Paisa) }).optional(),
  /** limit equals an input (e.g. life sum assured) */
  limitFromInput: Key.optional(),
  subLimits: z.array(z.object({ code: Code, name: L10n, limit: Paisa })).default([]),
  deductible: Paisa.default(0),
  coPayPct: z.number().min(0).max(100).default(0),
  waitingDays: z.number().int().min(0).default(0),
  optional: z.boolean().default(false),
});
export type Coverage = z.infer<typeof Coverage>;

export const Exclusion = z.object({ code: Code, text: L10n });
export const EligibilityRule = z.object({ id: Key, when: ExprSchema, message: L10n });
export const UwRule = z.object({
  id: Key, when: ExprSchema, decision: z.enum(['ACCEPT', 'REFER', 'DECLINE']), reason: L10n,
});
export const RatingTable = z.object({
  id: Key,
  columns: z.array(z.object({ name: Key, type: z.enum(['exact', 'range']) })).min(1),
  rows: z.array(z.object({
    key: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.tuple([z.number(), z.number().nullable()])])),
    value: z.number(),
  })).min(1),
  default: z.number().optional(),
});
/** Who a premium amount belongs to. Tagged steps must add up to `total`, so the ledger can split every payment. */
export const PremiumComponent = z.enum(['NET', 'VAT', 'STAMP', 'FEE']);
export const RatingStep = z.object({ id: Key, label: L10n, expr: ExprSchema, show: z.boolean().default(false), component: PremiumComponent.optional() });

const Base = z.object({
  code: Code,
  name: L10n,
  description: L10n.optional(),
  takaful: z.boolean().default(false),
  inputs: z.array(InputField).min(1),
  eligibility: z.array(EligibilityRule).default([]),
  coverages: z.array(Coverage).min(1),
  exclusions: z.array(Exclusion).default([]),
  tables: z.array(RatingTable).default([]),
  rating: z.object({ steps: z.array(RatingStep).min(1) }),
  underwriting: z.object({ rules: z.array(UwRule).default([]) }).default({ rules: [] }),
  lifecycle: z.object({
    paymentFrequencies: z.array(z.enum(['SINGLE', 'ANNUAL', 'SEMI_ANNUAL', 'QUARTERLY', 'MONTHLY'])).min(1),
    freeLookDays: z.number().int().min(0).max(60),
    graceDays: z.number().int().min(0).max(90),
    renewable: z.boolean(),
  }),
  documents: z.object({ proposal: z.array(z.string()).default([]), claim: z.array(z.string()).default([]) }).default({ proposal: [], claim: [] }),
  distribution: z.object({ channels: z.array(z.enum(['DIRECT', 'AGENT', 'BROKER', 'BANK'])).min(1) }),
});

export const HealthDefinition = Base.extend({
  line: z.literal('HEALTH'),
  health: z.object({
    segment: z.enum(['RETAIL', 'GROUP']),
    networkMode: z.enum(['CASHLESS', 'REIMBURSEMENT', 'BOTH']),
    roomRentPerDay: Paisa.nullable().default(null),
  }),
});
export const MotorDefinition = Base.extend({
  line: z.literal('MOTOR'),
  motor: z.object({ coverType: z.enum(['COMPREHENSIVE', 'LIABILITY']), vehicleClass: z.enum(['CAR', 'MOTORBIKE']) }),
});
export const LifeDefinition = Base.extend({
  line: z.literal('LIFE'),
  life: z.object({
    minAge: z.number().int(), maxAge: z.number().int(), minSumAssured: Paisa, maxSumAssured: Paisa,
    minTermYears: z.number().int(), maxTermYears: z.number().int(),
  }),
});

/**
 * Cover that pays a fixed amount when a measurement crosses an agreed line (ADR-024). Nobody assesses the damage.
 * Levels are whole numbers: centimetres for a river, tenths for shaking.
 */
const MonthDay = z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'MM-DD');
export const ClimateDefinition = Base.extend({
  line: z.literal('CLIMATE'),
  climate: z.object({
    danger: z.enum(['FLOOD', 'EARTHQUAKE']),
    areaInput: Key,
    waitingDays: z.number().int().min(1).max(60),
    season: z.object({ from: MonthDay, to: MonthDay }).nullable(),
    minDaysLeft: z.number().int().min(0).max(200).default(0),
    /** Sales stop when the newest reading or forecast is this close to the first line. */
    stopSalesWithin: z.number().int().min(0),
    minSources: z.number().int().min(1).max(5),
    maxAgeHours: z.number().int().min(1).max(96),
    stages: z.array(z.object({ code: Code, name: L10n, when: z.enum(['FORECAST', 'MEASURED']), sharePct: z.number().int().min(1).max(100), release: z.enum(['TWO_PEOPLE', 'SIGNED_PLAN']) })).min(1).max(4),
    areas: z.array(z.object({
      code: Code, station: Code, lines: z.record(z.string(), z.number().int().positive()), floodedPct: z.number().int().min(1).max(100).optional(),
      /** How often the line was crossed before. Shown to every buyer. */
      history: z.object({ years: z.number().int().positive(), crossed: z.number().int().min(0) }),
    })).min(1).max(100),
  }),
});
export type ClimateDefinition = z.infer<typeof ClimateDefinition>;

export const ProductDefinition = z.discriminatedUnion('line', [HealthDefinition, MotorDefinition, LifeDefinition, ClimateDefinition]);
export type ProductDefinition = z.infer<typeof ProductDefinition>;
export type Line = ProductDefinition['line'];
export const LINES: Line[] = ['HEALTH', 'MOTOR', 'LIFE', 'CLIMATE'];

const REQUIRED_INPUTS: Record<Line, string[]> = {
  HEALTH: [], MOTOR: ['engineCc'], LIFE: ['age', 'sumAssured', 'termYears'], CLIMATE: ['families'],
};

export interface DefinitionIssue { path: string; message: string }

/**
 * Full validation: structure (zod) + semantic checks that cannot be expressed in the schema
 * (expression validity, table references, step ordering, required inputs per line).
 */
export function validateDefinition(raw: unknown): { ok: true; definition: ProductDefinition } | { ok: false; issues: DefinitionIssue[] } {
  const parsed = ProductDefinition.safeParse(raw);
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
  const d = parsed.data;
  const issues: DefinitionIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });

  const dup = (items: string[], what: string, path: string) => {
    const seen = new Set<string>();
    for (const i of items) { if (seen.has(i)) add(path, `Duplicate ${what} "${i}"`); seen.add(i); }
  };
  dup(d.inputs.map((i) => i.key), 'input', 'inputs');
  dup(d.coverages.map((c) => c.code), 'coverage', 'coverages');
  dup(d.exclusions.map((e) => e.code), 'exclusion', 'exclusions');
  dup(d.tables.map((t) => t.id), 'table', 'tables');
  dup(d.rating.steps.map((s) => s.id), 'rating step', 'rating.steps');
  dup(d.eligibility.map((r) => r.id), 'eligibility rule', 'eligibility');
  dup(d.underwriting.rules.map((r) => r.id), 'underwriting rule', 'underwriting.rules');

  const inputKeys = new Set(d.inputs.map((i) => i.key));
  for (const k of REQUIRED_INPUTS[d.line]) if (!inputKeys.has(k)) add('inputs', `${d.line} products require an input named "${k}"`);
  if (d.line === 'MOTOR' && d.motor.coverType === 'COMPREHENSIVE' && !inputKeys.has('vehicleValue')) add('inputs', 'Comprehensive motor products require an input named "vehicleValue"');
  if (d.line === 'HEALTH' && d.health.segment === 'RETAIL' && !inputKeys.has('age')) add('inputs', 'Retail health products require an input named "age"');

  if (d.line === 'CLIMATE') {
    const c = d.climate, choices = d.inputs.find((i) => i.key === c.areaInput)?.options?.map((o) => o.value) ?? [];
    dup(c.areas.map((a) => a.code), 'area', 'climate.areas'); dup(c.stages.map((s) => s.code), 'stage', 'climate.stages');
    if (d.coverages.length !== 1) add('coverages', 'Climate cover has exactly one amount');
    if (c.stages.reduce((s, x) => s + x.sharePct, 0) > 100) add('climate.stages', 'The stages together pay more than the amount insured');
    if (choices.length !== c.areas.length || c.areas.some((a) => !choices.includes(a.code))) add('climate.areas', `Input "${c.areaInput}" must offer exactly the areas of this product`);
    c.areas.forEach((a, i) => { for (const s of c.stages) if (!a.lines[s.code]) add(`climate.areas.${i}`, `Area "${a.code}" has no line for stage "${s.code}"`); if (a.history.crossed > a.history.years) add(`climate.areas.${i}`, 'The line cannot be crossed in more years than were looked at'); });
    if ((c.danger === 'FLOOD') !== (c.season !== null)) add('climate.season', 'Flood cover needs a season, earthquake cover has none');
    if (c.season && c.season.from >= c.season.to) add('climate.season', 'The season must end after it starts, in the same year');
    if (c.danger === 'EARTHQUAKE' && (c.minSources < 2 || c.stages.some((s) => s.when === 'FORECAST'))) add('climate', 'An earthquake cannot be forecast, and one source alone never proves it');
    if (c.stages.some((s) => s.release === 'SIGNED_PLAN') && c.danger !== 'EARTHQUAKE') add('climate.stages', 'Only an earthquake pays without a signature on the day');
    if (d.lifecycle.renewable) add('lifecycle.renewable', 'Climate cover is bought again, not renewed');
  }

  d.inputs.forEach((f, i) => {
    const topic = forbiddenTopic([f.key, f.label.en, f.label.bn, f.help?.en, f.help?.bn, ...(f.options ?? []).flatMap((o) => [o.value, o.label.en, o.label.bn])]);
    if (topic) add(`inputs.${i}`, `Input "${f.key}" asks about ${topic}. We never price or select on this.`);
    if (f.type === 'enum' && !f.options?.length) add(`inputs.${i}`, `Enum input "${f.key}" needs options`);
    if (f.min !== undefined && f.max !== undefined && f.min > f.max) add(`inputs.${i}`, `Input "${f.key}" has min > max`);
  });
  d.coverages.forEach((c, i) => {
    if (c.limitBy && !inputKeys.has(c.limitBy.input)) add(`coverages.${i}`, `limitBy refers to unknown input "${c.limitBy.input}"`);
    if (c.limitFromInput && !inputKeys.has(c.limitFromInput)) add(`coverages.${i}`, `limitFromInput refers to unknown input "${c.limitFromInput}"`);
  });

  const tableIds = d.tables.map((t) => t.id);
  d.tables.forEach((t, ti) => t.rows.forEach((r, ri) => {
    for (const c of t.columns) {
      const v = r.key[c.name];
      if (v === undefined) add(`tables.${ti}.rows.${ri}`, `Row is missing key "${c.name}"`);
      else if (c.type === 'range' && !Array.isArray(v)) add(`tables.${ti}.rows.${ri}`, `Column "${c.name}" is a range; expected [min, max]`);
      else if (c.type === 'exact' && Array.isArray(v)) add(`tables.${ti}.rows.${ri}`, `Column "${c.name}" is exact; expected a single value`);
      else if (Array.isArray(v) && v[1] !== null && v[0] > v[1]) add(`tables.${ti}.rows.${ri}`, `Range for "${c.name}" has min > max`);
    }
  }));

  const checkExpr = (e: unknown, path: string, roots: string[], stepsBefore?: string[]) => {
    for (const p of validateExpr(e, { allowedVarRoots: roots, tableIds })) add(path, p);
    if (stepsBefore) for (const ref of collectVars(e).filter((v) => v.startsWith('steps.'))) {
      const id = ref.split('.')[1];
      if (!stepsBefore.includes(id)) add(path, `Refers to step "${id}" which is not defined earlier`);
    }
    for (const ref of collectVars(e).filter((v) => v.startsWith('input.'))) {
      if (!inputKeys.has(ref.split('.')[1])) add(path, `Refers to unknown input "${ref.split('.')[1]}"`);
    }
  };
  d.eligibility.forEach((r, i) => checkExpr(r.when, `eligibility.${i}.when`, ['input']));
  const seenSteps: string[] = [];
  d.rating.steps.forEach((s, i) => { checkExpr(s.expr, `rating.steps.${i}.expr`, ['input', 'steps'], seenSteps); seenSteps.push(s.id); });
  d.underwriting.rules.forEach((r, i) => checkExpr(r.when, `underwriting.rules.${i}.when`, ['input', 'steps'], seenSteps));
  if (!seenSteps.includes('total')) add('rating.steps', 'A step with id "total" (the payable premium) is required');

  return issues.length ? { ok: false, issues } : { ok: true, definition: d };
}

export function collectVars(expr: unknown, out: string[] = []): string[] {
  if (expr && typeof expr === 'object' && !Array.isArray(expr)) {
    for (const [k, v] of Object.entries(expr as Record<string, unknown>)) {
      if (k === 'var' && typeof v === 'string') out.push(v);
      else if (k !== 'lit') (Array.isArray(v) ? v : [v]).forEach((x) => collectVars(x, out));
    }
  }
  return out;
}
