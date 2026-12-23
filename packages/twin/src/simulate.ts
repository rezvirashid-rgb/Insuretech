import { bpsOf } from '@rokkhok/kernel';
import { assessClaim, quote, type InputField, type LineIn, type ProductDefinition, type ResolvedCoverage } from '@rokkhok/product-schemas';
import { longTail, pick, rng } from './random';
import { AREAS, DENGUE_SEASON, FLOOD_SEASON, household, SCENARIOS, TAKA, weatherOf, weatherOfYear, type Household, type Scenario, type Weather } from './world';

/** Bangladesh in a box (idea 15, ADR-021). Invented people buy our real products and claim under our real rules. */
export const LABEL = 'INVENTED_DATA_NOT_FOR_PRICING';
type SimLine = 'HEALTH' | 'MOTOR';
export interface TwinInput { seed: number; households: number; years: number; scenario: Scenario; products: ProductDefinition[]; treaty: { cedeBps: Partial<Record<string, number>>; commissionBps: number } }
export interface Money { premiumPaisa: number; claimsPaisa: number; claims: number; beforePaisa: number; reinsurerPremiumPaisa: number; reinsurerCommissionPaisa: number; reinsurerClaimsPaisa: number; afterPaisa: number }
export interface YearResult extends Money { byLine: Record<SimLine, Money>; byMonth: number[]; byArea: { area: string; claims: number; claimsPaisa: number }[]; causes: { cause: string; claims: number; claimsPaisa: number }[]; largestPaisa: number }
export interface TwinResult {
  label: typeof LABEL; scenario: Scenario; seed: number; households: number;
  sales: { product: string; line: SimLine; asked: number; bought: number; refused: number; referred: number; tooExpensive: number; premiumPaisa: number }[];
  ordinary: YearResult; stressed: YearResult;
  years: { year: number; flood: number; dengue: number; premiumPaisa: number; claimsPaisa: number; beforePaisa: number; afterPaisa: number }[];
  worst: { year: number; beforePaisa: number; afterPaisa: number }; badYears: { before: number; after: number };
}
interface Sold { h: Household; def: ProductDefinition; line: SimLine; cover: ResolvedCoverage[]; netPaisa: number }

/** Answers the product's own questions for an invented household. Unknown questions get a repeatable, valid answer. */
function answers(fields: InputField[], h: Household, r: () => number): Record<string, unknown> {
  const v = h.vehicle, known: Record<string, unknown> = { age: h.adultAge, spouse: h.spouse, children: h.children, smoker: h.smoker, ...(v ? { vehicleValue: v.valuePaisa, vehicleAgeYears: v.ageYears, engineCc: v.cc, vehicleClass: v.kind, ncbYears: Math.min(5, v.ageYears), usage: 'PRIVATE' } : {}) };
  return Object.fromEntries(fields.map((f) => {
    const own = known[f.key];
    if (own !== undefined && (f.type !== 'enum' || f.options?.some((o) => o.value === own))) return [f.key, own];
    if (f.type === 'enum') return [f.key, pick(r, f.options!).value];
    if (f.default !== undefined) return [f.key, f.default];
    if (f.type === 'boolean') return [f.key, r() < 0.5];
    const lo = f.min ?? 0, hi = f.max ?? lo + 100;
    return [f.key, Math.round(lo + r() * (hi - lo))];
  }));
}
/** Retail health and motor. Life has no reserve in the books yet, so its yearly result would mislead (R6). */
const sellable = (d: ProductDefinition): d is ProductDefinition & { line: SimLine } => (d.line === 'HEALTH' && d.health.segment === 'RETAIL') || d.line === 'MOTOR';
const fits = (d: ProductDefinition, h: Household) => d.line !== 'MOTOR' || (!!h.vehicle && (d.motor.coverType === 'LIABILITY' || d.motor.vehicleClass === h.vehicle.kind));

function sell(i: TwinInput) {
  const products = i.products.filter(sellable).sort((a, b) => a.code.localeCompare(b.code)), sold: Sold[] = [];
  const sales = new Map(products.map((d) => [d.code, { product: d.code, line: d.line as SimLine, asked: 0, bought: 0, refused: 0, referred: 0, tooExpensive: 0, premiumPaisa: 0 }]));
  for (let id = 0; id < i.households; id++) {
    const h = household(i.seed, id);
    for (const [n, line] of (['HEALTH', 'MOTOR'] as const).entries()) {
      const r = rng(i.seed, 3, id, n), offer = products.filter((d) => d.line === line && fits(d, h));
      if (!offer.length || r() >= (line === 'HEALTH' ? 0.45 : 0.6)) continue;
      const def = pick(r, offer), s = sales.get(def.code)!, q = quote(def, answers(def.inputs, h, r)); s.asked++;
      if (!q.premium || q.underwriting?.decision === 'DECLINE') { s.refused++; continue; }
      if (q.premium.total > h.incomePaisa * 0.08) { s.tooExpensive++; continue; }
      if (q.underwriting?.decision === 'REFER') s.referred++;
      s.bought++; s.premiumPaisa += q.premium.parts.net;
      sold.push({ h, def, line, cover: q.coverages, netPaisa: q.premium.parts.net });
    }
  }
  return { sold, sales: [...sales.values()] };
}

const START = new Date('2025-01-01T00:00:00Z'), END = new Date('2027-01-01T00:00:00Z');
const has = (c: ResolvedCoverage[], code: string) => c.some((x) => x.code === code);
const roundTaka = (v: number) => Math.max(1, Math.round(v)) * TAKA;

/** One stay in hospital, as a bill with the parts this product knows. */
function hospitalBill(s: Sold, r: () => number, median: number, prices: number): LineIn[] {
  const total = longTail(r, median, 0.75) * prices, l: LineIn[] = [{ benefit: 'HOSPITALISATION', description: 'Hospital stay', amountPaisa: roundTaka(total * 0.9) }];
  if (has(s.cover, 'PRE_POST_HOSPITALISATION')) l.push({ benefit: 'PRE_POST_HOSPITALISATION', description: 'Before and after', amountPaisa: roundTaka(total * 0.1) });
  return l;
}

const empty = (): Money => ({ premiumPaisa: 0, claimsPaisa: 0, claims: 0, beforePaisa: 0, reinsurerPremiumPaisa: 0, reinsurerCommissionPaisa: 0, reinsurerClaimsPaisa: 0, afterPaisa: 0 });

/**
 * One year for everybody. The chances below are set so that an ordinary year pays out roughly 60 to 65% of the premium
 * under the demo products. That is a choice, not a finding: with kinder numbers no disaster would ever look dangerous. Luck depends on seed, year and household only, so an ordinary and a stressed run of the same
 * year have the same accidents, and the difference is the scenario and nothing else.
 */
export function year(sold: Sold[], seed: number, no: number, w: Weather, treaty: TwinInput['treaty']): YearResult {
  const byLine = { HEALTH: empty(), MOTOR: empty() }, byMonth = Array<number>(12).fill(0), areas = AREAS.map((a) => ({ area: a.code as string, claims: 0, claimsPaisa: 0 })), causes = new Map<string, { cause: string; claims: number; claimsPaisa: number }>();
  let largestPaisa = 0;
  for (const s of sold) {
    const m = byLine[s.line], a = AREAS[s.h.area]; let used = 0; m.premiumPaisa += s.netPaisa;
    const file = (month: number, cause: string, lines: LineIn[]) => {
      const e = assessClaim({ coverages: s.cover, policyStatus: 'IN_FORCE', policyStartsAt: START, policyEndsAt: END, lossDate: new Date(Date.UTC(2026, month, 15)), lines, utilisedPaisa: used, possibleDuplicate: false }).eligiblePaisa;
      if (!e) return;
      used += e; m.claims++; m.claimsPaisa += e; byMonth[month] += e; areas[s.h.area].claims++; areas[s.h.area].claimsPaisa += e; largestPaisa = Math.max(largestPaisa, e);
      const c = causes.get(cause) ?? { cause, claims: 0, claimsPaisa: 0 }; c.claims++; c.claimsPaisa += e; causes.set(cause, c);
    };
    if (s.line === 'HEALTH') {
      const i = s.h, people = [i.adultAge, ...(i.spouse ? [i.adultAge - 3] : []), ...Array.from({ length: i.children }, () => 8)];
      people.forEach((age, p) => {
        const r = rng(seed, 4, no, i.id, p), illness = (0.03 + 0.0015 * Math.max(0, age - 30) + (p === 0 && i.smoker ? 0.015 : 0)) / 12;
        for (let k = 0; k < 12; k++) {
          // Three separate draws every month, always in the same order, so a scenario never shifts anybody's other luck.
          const [x, y, z] = [r(), r(), r()], own = rng(seed, 5, no, i.id, p, k);
          if (x < illness) file(k, 'ILLNESS', hospitalBill(s, own, 58_000, w.hospitalPrices));
          else if (y < 0.024 * w.dengue * a.urban * DENGUE_SEASON[k]) file(k, 'DENGUE', hospitalBill(s, own, 38_000, w.hospitalPrices));
          else if (z < 0.012 * w.flood * a.flood * FLOOD_SEASON[k]) file(k, 'FLOOD_ILLNESS', hospitalBill(s, own, 30_000, w.hospitalPrices));
        }
      });
    } else {
      const v = s.h.vehicle!, r = rng(seed, 6, no, s.h.id), taka = v.valuePaisa / TAKA;
      for (let k = 0; k < 12; k++) {
        const [x, y, z, t] = [r(), r(), r(), r()], own = rng(seed, 7, no, s.h.id, k), loss = (share: number) => [{ benefit: 'OWN_DAMAGE', description: 'Repair', amountPaisa: roundTaka(Math.min(taka, taka * share)) }];
        if (has(s.cover, 'OWN_DAMAGE')) {
          if (x < 0.12 / 12) file(k, 'ACCIDENT', loss(longTail(own, 0.06, 0.8)));
          else if (y < 0.0015 / 12) file(k, 'THEFT', loss(1));
          else if (z < 0.015 * w.flood * a.flood * FLOOD_SEASON[k]) file(k, 'FLOOD_DAMAGE', loss(longTail(own, 0.18, 0.6)));
        }
        if (has(s.cover, 'THIRD_PARTY_LIABILITY') && t < 0.004 / 12) file(k, 'LIABILITY', [{ benefit: 'THIRD_PARTY_LIABILITY', description: 'Third party', amountPaisa: roundTaka(longTail(own, 90_000, 0.9)) }]);
      }
    }
  }
  const all = empty();
  for (const line of ['HEALTH', 'MOTOR'] as const) {
    const m = byLine[line], cede = treaty.cedeBps[line] ?? 0;
    m.beforePaisa = m.premiumPaisa - m.claimsPaisa; m.reinsurerPremiumPaisa = bpsOf(m.premiumPaisa, cede); m.reinsurerCommissionPaisa = bpsOf(m.reinsurerPremiumPaisa, treaty.commissionBps); m.reinsurerClaimsPaisa = bpsOf(m.claimsPaisa, cede);
    m.afterPaisa = m.beforePaisa - m.reinsurerPremiumPaisa + m.reinsurerCommissionPaisa + m.reinsurerClaimsPaisa;
    for (const k of Object.keys(all) as (keyof Money)[]) all[k] += m[k];
  }
  return { ...all, byLine, byMonth, byArea: areas, causes: [...causes.values()].sort((x, y) => y.claimsPaisa - x.claimsPaisa), largestPaisa };
}

export const LIMITS = { households: 20_000, years: 50 };
export function simulate(i: TwinInput): TwinResult {
  if (!Number.isInteger(i.households) || i.households < 100 || i.households > LIMITS.households) throw new Error(`Between 100 and ${LIMITS.households} households`);
  if (!Number.isInteger(i.years) || i.years < 1 || i.years > LIMITS.years) throw new Error(`Between 1 and ${LIMITS.years} years`);
  if (!SCENARIOS.includes(i.scenario)) throw new Error('Unknown scenario');
  const { sold, sales } = sell(i);
  const years = Array.from({ length: i.years }, (_, k) => { const no = k + 1, w = weatherOfYear(i.seed, no), y = year(sold, i.seed, no, w, i.treaty); return { year: no, flood: Math.round(w.flood * 100) / 100, dengue: Math.round(w.dengue * 100) / 100, premiumPaisa: y.premiumPaisa, claimsPaisa: y.claimsPaisa, beforePaisa: y.beforePaisa, afterPaisa: y.afterPaisa }; });
  const worst = years.reduce((a, b) => (b.beforePaisa < a.beforePaisa ? b : a));
  return {
    label: LABEL, scenario: i.scenario, seed: i.seed, households: i.households, sales,
    ordinary: year(sold, i.seed, 0, weatherOf('ORDINARY'), i.treaty), stressed: year(sold, i.seed, 0, weatherOf(i.scenario), i.treaty), years,
    worst: { year: worst.year, beforePaisa: worst.beforePaisa, afterPaisa: worst.afterPaisa }, badYears: { before: years.filter((y) => y.beforePaisa < 0).length, after: years.filter((y) => y.afterPaisa < 0).length },
  };
}
