import type { ResolvedCoverage } from '@rokkhok/product-schemas';

/** Pure claim rules: explainable by construction (every cut carries a reason code). All amounts in paisa. */
export interface LineIn { benefit: string; description: string; amountPaisa: number }
export interface LineOut extends LineIn { eligiblePaisa: number; reasonCode: string | null }
export interface AssessInput {
  coverages: ResolvedCoverage[]; policyStatus: string; policyStartsAt: Date | null; policyEndsAt: Date | null;
  lossDate: Date; lines: LineIn[]; utilisedPaisa: number; capPaisa?: number; possibleDuplicate: boolean;
}
export interface Assessment { lines: LineOut[]; eligiblePaisa: number; findings: { code: string; severity: 'INFO' | 'WARN' | 'BLOCK'; message: string }[]; remainingAnnualPaisa: number | null }

const DAY = 86400000;
const halfUp = (n: number, d: number) => Math.floor((n * 2 + d) / (d * 2));

export function assessClaim(i: AssessInput): Assessment {
  const findings: Assessment['findings'] = [];
  const hosp = i.coverages.find((c) => c.code === 'HOSPITALISATION');
  const annual = hosp?.limit ?? null;
  const remaining = annual === null ? null : Math.max(0, annual - i.utilisedPaisa);
  const inForce = i.policyStatus === 'IN_FORCE' && !!i.policyStartsAt && i.lossDate >= i.policyStartsAt && (!i.policyEndsAt || i.lossDate <= i.policyEndsAt);
  if (!inForce) findings.push({ code: 'POLICY_NOT_IN_FORCE', severity: 'BLOCK', message: 'Policy was not in force on the date of loss.' });
  if (i.possibleDuplicate) findings.push({ code: 'POSSIBLE_DUPLICATE', severity: 'WARN', message: 'Another claim exists for this policy with the same loss date and amount.' });

  const perBenefit = new Map<string, number>();
  const out: LineOut[] = i.lines.map((l) => {
    const base = { ...l, eligiblePaisa: 0, reasonCode: null as string | null };
    if (!inForce) return { ...base, reasonCode: 'POLICY_NOT_IN_FORCE' };
    const cover = i.coverages.find((c) => c.code === l.benefit);
    if (!cover) return { ...base, reasonCode: 'NO_COVER' };
    if (i.policyStartsAt && i.lossDate.getTime() - i.policyStartsAt.getTime() < cover.waitingDays * DAY) return { ...base, reasonCode: 'WAITING_PERIOD' };
    let e = Math.max(0, l.amountPaisa - cover.deductible);
    if (cover.coPayPct > 0) e = halfUp(e * (100 - cover.coPayPct), 100);
    let reason: string | null = cover.coPayPct > 0 ? 'CO_PAY' : null;
    if (cover.limit !== null) {
      const used = perBenefit.get(cover.code) ?? 0;
      const room = Math.max(0, cover.limit - used);
      if (e > room) { e = room; reason = 'OVER_LIMIT'; }
    }
    perBenefit.set(cover.code, (perBenefit.get(cover.code) ?? 0) + e);
    return { ...base, eligiblePaisa: e, reasonCode: reason };
  });

  const cap = Math.min(remaining ?? Infinity, i.capPaisa ?? Infinity);
  let total = out.reduce((a, l) => a + l.eligiblePaisa, 0);
  if (total > cap) {
    const reason = i.capPaisa !== undefined && i.capPaisa <= (remaining ?? Infinity) ? 'OVER_PREAUTH' : 'OVER_ANNUAL_LIMIT';
    let excess = total - cap;
    for (let k = out.length - 1; k >= 0 && excess > 0; k--) { const cut = Math.min(out[k].eligiblePaisa, excess); out[k].eligiblePaisa -= cut; excess -= cut; if (cut) out[k].reasonCode = reason; }
    findings.push({ code: reason, severity: 'WARN', message: reason === 'OVER_PREAUTH' ? 'Billed amount exceeds the pre-authorised amount; the excess is not eligible without an enhancement.' : 'Annual limit remaining is lower than the bill.' });
    total = out.reduce((a, l) => a + l.eligiblePaisa, 0);
  }
  for (const l of out) if (l.reasonCode && !['CO_PAY'].includes(l.reasonCode) && l.eligiblePaisa < l.amountPaisa) findings.push({ code: l.reasonCode, severity: 'INFO', message: `${l.description}: ${l.reasonCode}` });
  return { lines: out, eligiblePaisa: total, findings: dedupe(findings), remainingAnnualPaisa: remaining };
}
const dedupe = (f: Assessment['findings']) => f.filter((x, i) => f.findIndex((y) => y.code === x.code && y.message === x.message) === i);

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
