export interface RiskInput {
  daysToExpiry: number; claimsPaid: number; claimsRejected: number; openComplaints: number;
  premiumChangePct: number | null; channel: string; paidOnTime: boolean;
}
export interface RiskFactor { code: string; points: number; text: string }
export interface Risk { score: number; band: 'LOW' | 'MEDIUM' | 'HIGH'; factors: RiskFactor[] }

/**
 * Rules-based lapse-risk score (0-100). Transparent on purpose: every point comes from a named factor, so an
 * agent or insurer can see why a customer is at risk. Not a statistical model; a design partner's data would replace it.
 */
export function lapseRisk(i: RiskInput): Risk {
  const f: RiskFactor[] = [];
  const add = (code: string, points: number, text: string) => f.push({ code, points, text });
  if (i.openComplaints > 0) add('OPEN_COMPLAINT', 30, 'An open complaint is unresolved.');
  if (i.claimsRejected > 0) add('REJECTED_CLAIM', 25, 'A claim was rejected during the term.');
  if (i.premiumChangePct !== null && i.premiumChangePct > 10) add('PRICE_INCREASE', 20, `The renewal premium is ${Math.round(i.premiumChangePct)}% higher.`);
  if (!i.paidOnTime) add('LATE_PAYMENT', 15, 'The original premium was paid late.');
  if (i.channel === 'DIRECT') add('NO_ADVISER', 10, 'No agent or adviser is following up (direct sale).');
  if (i.daysToExpiry <= 7) add('IMMINENT', 10, 'The policy expires within a week.');
  if (i.claimsPaid > 0 && i.claimsRejected === 0 && i.openComplaints === 0) add('HAPPY_CLAIM', -15, 'A claim was paid smoothly; satisfied customers renew more.');
  const score = Math.max(0, Math.min(100, f.reduce((s, x) => s + x.points, 0)));
  return { score, band: score >= 50 ? 'HIGH' : score >= 25 ? 'MEDIUM' : 'LOW', factors: f };
}

export const REMINDER_DAYS = [30, 15, 7];
/** The most relevant reminder stage for the days left (the smallest stage still ahead), or null if it is too early. */
export const reminderStage = (daysToExpiry: number): number | null => {
  if (daysToExpiry < 0) return null;
  const stage = [...REMINDER_DAYS].sort((a, b) => a - b).find((d) => daysToExpiry <= d);
  return stage ?? null;
};
