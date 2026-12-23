import type { Assessment, LineIn } from '@rokkhok/product-schemas';

export { assessClaim, type Assessment, type AssessInput, type LineIn, type LineOut } from '@rokkhok/product-schemas';

/** Who may approve how much (ADR-016). Lowest band first, the last without a ceiling. Several roles in a band mean several signatures. */
export interface Band { uptoPaisa: number | null; roles: string[] }
export type AuthorityScope = 'CLAIM' | 'PREAUTH';
export const DEFAULT_BANDS: Record<AuthorityScope, Band[]> = {
  CLAIM: [{ uptoPaisa: 50_000_00, roles: ['CLAIMS_OFFICER'] }, { uptoPaisa: 500_000_00, roles: ['CLAIMS_MANAGER'] }, { uptoPaisa: null, roles: ['CLAIMS_MANAGER', 'EXECUTIVE'] }],
  PREAUTH: [{ uptoPaisa: 50_000_00, roles: ['CLAIMS_OFFICER'] }, { uptoPaisa: null, roles: ['CLAIMS_MANAGER'] }],
};
export const bandFor = (bands: Band[], paisa: number): Band => bands.find((b) => b.uptoPaisa === null || paisa <= b.uptoPaisa) ?? bands[bands.length - 1];
export const approvalRoles = (paisa: number, bands: Band[] = DEFAULT_BANDS.CLAIM): string[] => bandFor(bands, paisa).roles;

const SIGNERS: Record<AuthorityScope, string[]> = { CLAIM: ['CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE'], PREAUTH: ['CLAIMS_OFFICER', 'CLAIMS_MANAGER'] };
/** Everything wrong with a proposed setting, in words a manager understands. Empty means it may be proposed. */
export function checkBands(scope: AuthorityScope, bands: Band[]): string[] {
  const bad: string[] = [];
  bands.forEach((b, i) => {
    const last = i === bands.length - 1, prev = i ? bands[i - 1].uptoPaisa : 0;
    if (last !== (b.uptoPaisa === null)) bad.push(last ? 'The last band must have no ceiling' : `Band ${i + 1} needs a ceiling`);
    if (b.uptoPaisa !== null && prev !== null && b.uptoPaisa <= prev) bad.push(`Band ${i + 1} must be higher than the one before it`);
    if (!b.roles.length || b.roles.some((r) => !SIGNERS[scope].includes(r))) bad.push(`Band ${i + 1} has a role that cannot approve here`);
    if (new Set(b.roles).size !== b.roles.length) bad.push(`Band ${i + 1} names the same role twice`);
    if (scope === 'PREAUTH' && b.roles.length > 1) bad.push(`Band ${i + 1}: a pre-authorisation has one signature`);
  });
  if (!bands.length) bad.push('At least one band is needed');
  else if (scope === 'CLAIM' && new Set(bands[bands.length - 1].roles).size < 2) bad.push('The highest claims band always needs two people');
  return bad;
}
export const roleSatisfies = (have: string[], need: string) => have.includes(need) || (need === 'CLAIMS_OFFICER' && have.includes('CLAIMS_MANAGER'));

/** Document AI (mock): extraction from the submitted bill with per-field confidence. A human confirms; nothing is auto-decided. */
export function extractBill(b: { statedTotalPaisa?: number; lines: LineIn[]; diagnosis?: string; provider?: string }) {
  const sum = b.lines.reduce((a, l) => a + l.amountPaisa, 0);
  const mismatch = b.statedTotalPaisa !== undefined && b.statedTotalPaisa !== sum;
  return {
    engine: 'mock-document-ai', needsHumanReview: true,
    fields: [
      { name: 'bill_total', value: b.statedTotalPaisa ?? sum, confidence: mismatch ? 0.55 : 0.98 },
      { name: 'line_items_sum', value: sum, confidence: 0.99 },
      { name: 'diagnosis', value: b.diagnosis ?? null, confidence: b.diagnosis ? 0.9 : 0.2 },
      { name: 'provider', value: b.provider ?? null, confidence: b.provider ? 0.95 : 0.3 },
    ],
    mismatch,
  };
}

/** Triage summary: the LLM-style text is composed only from rule findings, so it can never contradict them. */
export function summarise(a: Assessment, claimedPaisa: number, extraction: ReturnType<typeof extractBill>) {
  const tk = (p: number) => `Tk ${(p / 100).toLocaleString('en-US')}`;
  const parts = [`Claimed ${tk(claimedPaisa)}; rules found ${tk(a.eligiblePaisa)} eligible.`];
  if (extraction.mismatch) parts.push('Stated bill total does not match the sum of line items: verify against the document.');
  for (const f of a.findings) parts.push(`${f.severity}: ${f.message}`);
  if (!a.findings.length) parts.push('No rule exceptions.');
  return parts.join(' ');
}
