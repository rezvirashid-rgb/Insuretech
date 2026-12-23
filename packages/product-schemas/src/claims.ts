import type { ResolvedCoverage } from './engine';

/** Pure claim rules, shared by live claims, the replay and the simulation: explainable by construction (every cut carries a reason code). All amounts in paisa. */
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
