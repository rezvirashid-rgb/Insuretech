/** Repeatable chance: the same keys always give the same numbers, whatever else was drawn before. */
export type Rng = () => number;
export function rng(...keys: number[]): Rng {
  let h = 0x9e3779b9;
  for (const k of keys) { h = Math.imul(h ^ (k | 0), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; }
  return () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const normal = (r: Rng) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
/** Amounts with a long tail: most bills are ordinary, a few are very large. */
export const longTail = (r: Rng, median: number, spread: number) => median * Math.exp(spread * normal(r));
export const pick = <T>(r: Rng, items: readonly T[]): T => items[Math.min(items.length - 1, Math.floor(r() * items.length))];
export const between = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
