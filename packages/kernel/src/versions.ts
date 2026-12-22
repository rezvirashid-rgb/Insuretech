/** A complete snapshot of a contract. `effectiveFrom` = when it applies; `recordedAt` = when we knew it. */
export interface Version { versionNo: number; effectiveFrom: Date; recordedAt: Date }

/**
 * Which version applied on `effectiveAt`, as known on `knownAt`?
 * Rule: of the versions already recorded and already effective, the one recorded last wins. A backdated
 * change therefore replaces everything from its effective date on, and must carry later changes with it.
 * Returns null before the contract started (or before we knew about it).
 */
export function versionAt<T extends Version>(versions: T[], effectiveAt: Date, knownAt: Date): T | null {
  let best: T | null = null;
  for (const v of versions) {
    if (v.effectiveFrom > effectiveAt || v.recordedAt > knownAt) continue;
    if (!best || v.versionNo > best.versionNo) best = v;
  }
  return best;
}

/** Yearly group a contract belongs to. Kept from day one because IFRS 17 reports by annual cohort. */
export const cohortOf = (startsAt: Date): number => new Date(startsAt.getTime() + 6 * 3600000).getUTCFullYear(); // Dhaka is UTC+6
