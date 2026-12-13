import { describe, expect, it } from 'vitest';
import { approvalRoles, assessClaim, extractBill } from '../src/modules/claims/rules';

const cov = (o: any = {}) => ({ code: 'HOSPITALISATION', name: { en: 'H' }, limit: 50_000_000, deductible: 0, coPayPct: 0, waitingDays: 30, optional: false, subLimits: [], ...o });
const base = { coverages: [cov(), cov({ code: 'AMBULANCE', limit: 500_000, waitingDays: 0 }), cov({ code: 'DAYCARE', limit: 5_000_000, coPayPct: 10, waitingDays: 0 })],
  policyStatus: 'IN_FORCE', policyStartsAt: new Date('2026-01-01'), policyEndsAt: new Date('2027-01-01'), lossDate: new Date('2026-03-01'), utilisedPaisa: 0, possibleDuplicate: false };
const L = (benefit: string, amountPaisa: number) => ({ benefit, description: benefit, amountPaisa });

describe('claim rules', () => {
  it('pays eligible lines in full and explains every cut', () => {
    const r = assessClaim({ ...base, lines: [L('HOSPITALISATION', 10_000_000), L('AMBULANCE', 800_000), L('CAFETERIA', 100_000)] });
    expect(r.lines.map((l) => [l.eligiblePaisa, l.reasonCode])).toEqual([[10_000_000, null], [500_000, 'OVER_LIMIT'], [0, 'NO_COVER']]);
    expect(r.eligiblePaisa).toBe(10_500_000);
  });
  it('applies the waiting period, co-pay (half-up) and policy-in-force check', () => {
    expect(assessClaim({ ...base, lossDate: new Date('2026-01-10'), lines: [L('HOSPITALISATION', 1_000_000)] }).lines[0].reasonCode).toBe('WAITING_PERIOD');
    expect(assessClaim({ ...base, lines: [L('DAYCARE', 1_005)] }).lines[0].eligiblePaisa).toBe(905); // 90% of 1005 = 904.5 -> 905
    const out = assessClaim({ ...base, policyStatus: 'CANCELLED', lines: [L('HOSPITALISATION', 100)] });
    expect(out.eligiblePaisa).toBe(0); expect(out.findings[0].code).toBe('POLICY_NOT_IN_FORCE');
  });
  it('caps at the remaining annual limit and at the pre-authorised amount', () => {
    const r = assessClaim({ ...base, utilisedPaisa: 45_000_000, lines: [L('HOSPITALISATION', 10_000_000)] });
    expect(r.eligiblePaisa).toBe(5_000_000); expect(r.lines[0].reasonCode).toBe('OVER_ANNUAL_LIMIT');
    const p = assessClaim({ ...base, capPaisa: 6_000_000, lines: [L('HOSPITALISATION', 10_000_000)] });
    expect(p.eligiblePaisa).toBe(6_000_000); expect(p.findings.some((f) => f.code === 'OVER_PREAUTH')).toBe(true);
  });
  it('flags duplicates without rejecting, and builds the authority matrix', () => {
    expect(assessClaim({ ...base, possibleDuplicate: true, lines: [L('HOSPITALISATION', 100)] }).findings.some((f) => f.code === 'POSSIBLE_DUPLICATE')).toBe(true);
    expect(approvalRoles(5_000_000)).toEqual(['CLAIMS_OFFICER']);
    expect(approvalRoles(5_000_001)).toEqual(['CLAIMS_MANAGER']);
    expect(approvalRoles(60_000_000)).toEqual(['CLAIMS_MANAGER', 'EXECUTIVE']);
  });
  it('document AI mock reports a total mismatch with low confidence for human review', () => {
    const e = extractBill({ statedTotalPaisa: 999, lines: [L('X', 1_000)] });
    expect(e.mismatch).toBe(true); expect(e.fields[0].confidence).toBeLessThan(0.7); expect(e.needsHumanReview).toBe(true);
  });
});
