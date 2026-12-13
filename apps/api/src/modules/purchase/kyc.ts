/** Mock e-KYC (BFIU-style tiers). Real NID/Porichoy access goes through an adapter held by the insurer or a licensed KYC provider. */
export type KycTier = 'SIMPLIFIED' | 'REGULAR';
const SIMPLIFIED_LIFE_LIMIT = 2_000_000_00; // Tk 20 lakh in paisa

export function kycTierFor(line: string, sumAssuredPaisa?: number): KycTier {
  return line === 'LIFE' && (sumAssuredPaisa ?? 0) > SIMPLIFIED_LIFE_LIMIT ? 'REGULAR' : 'SIMPLIFIED';
}
export function validNidFormat(nid: string) { return /^(\d{10}|\d{13}|\d{17})$/.test(nid); }
export function maskNid(nid: string) { return nid.slice(0, 2) + '*'.repeat(Math.max(0, nid.length - 4)) + nid.slice(-2); }
/** Deterministic mock: a well-formed NID passes unless it ends in 0000 (simulated mismatch). */
export function mockNidCheck(nid: string, dob: string): { ok: boolean; reason?: string } {
  if (!validNidFormat(nid)) return { ok: false, reason: 'NID must be 10, 13 or 17 digits' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(Date.parse(dob))) return { ok: false, reason: 'Invalid date of birth' };
  if (nid.endsWith('0000')) return { ok: false, reason: 'NID and date of birth do not match (mock gateway)' };
  return { ok: true };
}
export function isMinor(dob: string, now: Date) {
  const d = new Date(dob); const t = new Date(now); t.setFullYear(t.getFullYear() - 18);
  return d > t;
}
