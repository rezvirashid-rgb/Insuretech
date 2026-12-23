import { dayOf } from './calendar';

/** One measurement or forecast, exactly as it was received. A corrected value is a new revision, never an edit (ADR-024). */
export interface Reading { id: string; station: string; metric: string; kind: 'MEASURED' | 'FORECAST'; source: string; value: number; at: Date; revision: number; doubtful: boolean }
export interface Condition { metric: string; line: number }
export interface TriggerRule { station: string; when: 'FORECAST' | 'MEASURED'; conditions: Condition[]; /** How many independent sources must agree. */ minSources: number; /** A reading older than this says nothing about now. */ maxAgeHours: number }
export type TriggerWhy = 'OLD_OR_MISSING' | 'DOUBTFUL' | 'ONE_FORECAST_ONLY' | 'SOURCES_DISAGREE' | 'BELOW_LINE' | 'REACHED';
/** UNCLEAR is its own answer: it never pays, and it is never reported as "no flood". */
export interface TriggerResult { state: 'CROSSED' | 'NOT_CROSSED' | 'UNCLEAR'; why: TriggerWhy; used: string[]; value: number | null }

const HOUR = 3600000;
/** Two forecasts count as two only when they were issued at least this far apart. */
export const FORECAST_GAP_HOURS = 5;

/** The newest revision of each reading. What was believed earlier stays in the records but no longer counts. */
export function newest<T extends Reading>(rs: T[]): T[] {
  const m = new Map<string, T>();
  for (const r of rs) { const k = [r.source, r.station, r.metric, r.kind, r.at.getTime()].join('|'), o = m.get(k); if (!o || r.revision > o.revision) m.set(k, r); }
  return [...m.values()].sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** Was the agreed line crossed? Pure arithmetic on stored readings: no person and no AI has a say in this. */
export function checkTrigger(rule: TriggerRule, readings: Reading[], now: Date): TriggerResult {
  const used: string[] = [], out = (state: TriggerResult['state'], why: TriggerWhy, value: number | null): TriggerResult => ({ state, why, used, value });
  const all = newest(readings.filter((r) => r.station === rule.station && r.kind === rule.when && r.at <= now && now.getTime() - r.at.getTime() <= rule.maxAgeHours * HOUR));
  let first: number | null = null, below = false;
  for (const c of rule.conditions) {
    const mine = all.filter((r) => r.metric === c.metric), sources = [...new Set(mine.map((r) => r.source))];
    if (!sources.length) return out('UNCLEAR', 'OLD_OR_MISSING', first);
    let over = 0, doubtful = 0;
    for (const s of sources) {
      const list = mine.filter((r) => r.source === s), last = list[0];
      used.push(last.id); first ??= last.value;
      if (last.doubtful) { doubtful++; continue; }
      if (last.value < c.line) continue;
      if (rule.when === 'FORECAST') {
        const before = list.find((r) => last.at.getTime() - r.at.getTime() >= FORECAST_GAP_HOURS * HOUR);
        if (before) used.push(before.id);
        if (!before || before.doubtful || before.value < c.line) return out(before && !before.doubtful ? 'NOT_CROSSED' : 'UNCLEAR', 'ONE_FORECAST_ONLY', first);
      }
      over++;
    }
    if (over >= rule.minSources) { first = c === rule.conditions[0] ? Math.max(...mine.filter((r) => used.includes(r.id) && !r.doubtful).map((r) => r.value)) : first; continue; }
    if (over + doubtful >= rule.minSources) return out('UNCLEAR', 'DOUBTFUL', first);
    if (over > 0) return out('UNCLEAR', 'SOURCES_DISAGREE', first);
    below = true;
  }
  return below ? out('NOT_CROSSED', 'BELOW_LINE', first) : out('CROSSED', 'REACHED', first);
}

export interface Season { from: string; to: string }
const at = (year: number, md: string) => new Date(`${year}-${md}T00:00:00+06:00`), DAY = 86400000;
/**
 * The days a new climate cover runs. A season is covered from its first day, or from the end of the waiting days if it
 * has already begun. When too little of it is left, the next season is sold. Without a season it is one year.
 */
export function coverPeriod(o: { season: Season | null; waitingDays: number; minDaysLeft: number }, now: Date): { from: Date; to: Date } {
  const earliest = new Date(new Date(`${dayOf(now)}T00:00:00+06:00`).getTime() + (o.waitingDays + 1) * DAY);
  if (!o.season) { const to = new Date(earliest); to.setUTCFullYear(to.getUTCFullYear() + 1); return { from: earliest, to }; }
  for (let y = Number(dayOf(now).slice(0, 4)); ; y++) {
    const [start, end] = [at(y, o.season.from), at(y, o.season.to)], from = start > earliest ? start : earliest;
    if (end.getTime() - from.getTime() >= o.minDaysLeft * DAY) return { from, to: end };
  }
}
/** The part of the sum insured one stage pays. The last stage pays the rest, so all stages together are exact to the paisa. */
export function stagePays(sumPaisa: number, shares: number[], stage: number): number {
  const part = (i: number) => Math.floor((sumPaisa * shares[i]) / 100), total = shares.reduce((a, b) => a + b, 0);
  if (stage < shares.length - 1 || total < 100) return part(stage);
  return sumPaisa - shares.slice(0, -1).reduce((s, _x, i) => s + part(i), 0);
}
