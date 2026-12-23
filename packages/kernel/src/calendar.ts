/** Accounting months and quarters in Dhaka time (UTC+6, no daylight saving). A month is written '2026-01', a quarter '2026-Q1'. */
const DHAKA = 6 * 3600000;
const pad = (n: number) => String(n).padStart(2, '0');

export const dayOf = (d: Date): string => new Date(d.getTime() + DHAKA).toISOString().slice(0, 10);
export const monthOf = (d: Date): string => dayOf(d).slice(0, 7);
/** The first moment of a month, or of a day ('2026-01-31'). */
export function startOf(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || m > 12) throw new Error(`Not a month: ${key}`);
  return new Date(Date.UTC(y, m - 1, d ?? 1) - DHAKA);
}
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number), i = y * 12 + (m - 1) + by;
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
}
/** The first moment after a month: everything before it belongs to the month or earlier. */
export const endOf = (month: string): Date => startOf(shiftMonth(month, 1));
export const quarterOf = (month: string): string => `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5, 7)) / 3)}`;
export function monthsOf(quarter: string): string[] {
  const m = /^(\d{4})-Q([1-4])$/.exec(quarter);
  if (!m) throw new Error(`Not a quarter: ${quarter}`);
  return [1, 2, 3].map((i) => `${m[1]}-${pad((Number(m[2]) - 1) * 3 + i)}`);
}
