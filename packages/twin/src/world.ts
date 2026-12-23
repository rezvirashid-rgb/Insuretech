import { between, longTail, pick, rng } from './random';

/**
 * INVENTED. None of these numbers comes from a survey, a hospital or an insurer: they are round guesses that make the
 * machine run. They say nothing about real places or people and must never be used to set a price (ADR-021).
 */
export const AREAS = [
  { code: 'CITY', weight: 34, urban: 1, flood: 0.3, income: 1.5 },
  { code: 'TOWN', weight: 26, urban: 0.6, flood: 0.5, income: 1.0 },
  { code: 'RIVER_LAND', weight: 22, urban: 0.2, flood: 1.6, income: 0.7 },
  { code: 'COAST', weight: 18, urban: 0.3, flood: 1.2, income: 0.75 },
] as const;
export type AreaCode = (typeof AREAS)[number]['code'];
/** Month 0 is January. Rain months carry the floods, the months after them the dengue. */
export const FLOOD_SEASON = [0, 0, 0, 0, 0.05, 0.2, 0.35, 0.3, 0.1, 0, 0, 0];
export const DENGUE_SEASON = [0, 0, 0, 0, 0, 0.05, 0.15, 0.25, 0.25, 0.2, 0.1, 0];

export interface Household {
  id: number; area: number; incomePaisa: number; adultAge: number; spouse: boolean; children: number; smoker: boolean;
  vehicle: null | { kind: 'CAR' | 'MOTORBIKE'; valuePaisa: number; ageYears: number; cc: number };
}
export const TAKA = 100;

export function household(seed: number, id: number): Household {
  const r = rng(seed, 1, id);
  let w = r() * 100, area = 0; while (area < AREAS.length - 1 && w >= AREAS[area].weight) { w -= AREAS[area].weight; area++; }
  const incomePaisa = Math.round(longTail(r, 420_000 * AREAS[area].income, 0.6)) * TAKA, rich = incomePaisa / TAKA;
  const adultAge = between(r, 21, 68), spouse = r() < 0.75, children = spouse ? between(r, 0, 3) : 0, smoker = r() < 0.25, v = r();
  const vehicle = rich > 900_000 && v < 0.5 ? { kind: 'CAR' as const, valuePaisa: between(r, 8, 35) * 100_000 * TAKA, ageYears: between(r, 0, 12), cc: pick(r, [1000, 1300, 1500, 1800, 2000]) }
    : v < 0.3 ? { kind: 'MOTORBIKE' as const, valuePaisa: between(r, 8, 30) * 10_000 * TAKA, ageYears: between(r, 0, 9), cc: pick(r, [100, 125, 150, 160]) } : null;
  return { id, area, incomePaisa, adultAge, spouse, children, smoker, vehicle };
}

export const SCENARIOS = ['ORDINARY', 'FLOOD', 'DENGUE', 'HOSPITAL_PRICES'] as const;
export type Scenario = (typeof SCENARIOS)[number];
/** 1 is an ordinary year. */
export interface Weather { flood: number; dengue: number; hospitalPrices: number }
export const weatherOf = (s: Scenario): Weather => ({ flood: s === 'FLOOD' ? 6 : 1, dengue: s === 'DENGUE' ? 5 : 1, hospitalPrices: s === 'HOSPITAL_PRICES' ? 1.2 : 1 });
/** Weather of one invented year out of many: mostly ordinary, sometimes very bad. */
export function weatherOfYear(seed: number, year: number): Weather {
  const r = rng(seed, 2, year), cap = (v: number) => Math.min(8, v);
  return { flood: cap(longTail(r, 0.8, 0.8)), dengue: cap(longTail(r, 0.9, 0.6)), hospitalPrices: 1 };
}
