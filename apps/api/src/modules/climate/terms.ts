import { type Reading, type TriggerRule } from '@rokkhok/kernel';
import { resolveCoverages, type ProductDefinition } from '@rokkhok/product-schemas';

export type ClimateProduct = Extract<ProductDefinition, { line: 'CLIMATE' }>;
export const metricOf = (danger: string) => (danger === 'FLOOD' ? 'LEVEL' : 'SHAKING');
/** What one buyer gets, read from the product. */
export function termsOf(d: ClimateProduct, input: Record<string, unknown>) {
  const c = d.climate, code = String(input[c.areaInput] ?? ''), area = c.areas.find((a) => a.code === code);
  if (!area) throw new Error(`Unknown area ${code}`);
  const label = d.inputs.find((i) => i.key === c.areaInput)?.options?.find((o) => o.value === code)?.label ?? { en: code };
  return { danger: c.danger, area: code, areaName: label, station: area.station, sumPaisa: resolveCoverages(d.coverages, input)[0].limit ?? 0, families: Number(input.families ?? 1), history: area.history, floodedPct: area.floodedPct ?? null,
    line: area.lines[c.stages[0].code], stages: c.stages.map((s) => ({ ...s, line: area.lines[s.code] })), season: c.season, waitingDays: c.waitingDays, minDaysLeft: c.minDaysLeft, stopSalesWithin: c.stopSalesWithin };
}
export function ruleOf(d: ClimateProduct, areaCode: string, stage: string): TriggerRule {
  const c = d.climate, a = c.areas.find((x) => x.code === areaCode)!, s = c.stages.find((x) => x.code === stage)!;
  // Flooded land is seen from above, not forecast; it only counts for what was really measured.
  return { station: a.station, when: s.when, minSources: c.minSources, maxAgeHours: c.maxAgeHours, conditions: [{ metric: metricOf(c.danger), line: a.lines[stage] }, ...(a.floodedPct && s.when === 'MEASURED' ? [{ metric: 'FLOODED', line: a.floodedPct }] : [])] };
}
export const asReading = (r: { id: string; station: string; metric: string; kind: string; source: string; value: number; at: Date; revision: number; doubtful: boolean }) => r as Reading;
