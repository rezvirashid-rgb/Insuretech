import type { LedgerLine } from '../ledger/ledger.service';
import { ACCOUNTS as A } from '../ledger/chart';

/** Where money belongs: line of business, fund and yearly group. */
export interface Key { line: string; fund: string; cohort: number | null }
export const keyOf = (k: Key) => `${k.line}|${k.fund}|${k.cohort ?? ''}`;

/** Moves `amount` from credit of `cr` to debit of `dr`; a negative amount goes the other way. Zero gives no lines. */
export const move = (dr: string, cr: string, amount: number, k: Key): LedgerLine[] => {
  if (amount === 0) return [];
  const [d, c, v] = amount > 0 ? [dr, cr, amount] : [cr, dr, -amount], at = { fund: k.fund, businessLine: k.line, cohort: k.cohort };
  return [{ account: d, debit: v, credit: 0, ...at }, { account: c, debit: 0, credit: v, ...at }];
};

export const COSTS = [A.BANK_CHARGES, A.SALARIES, A.RENT_OFFICE, A.OTHER_COSTS] as const;
/** Every income and expense account: these start each year at zero. */
export const RESULT_ACCOUNTS: string[] = [A.PREMIUM, A.POLICY_FEES, A.UNEARNED_CHANGE, A.CEDED_PREMIUM, A.CEDED_UNEARNED_CHANGE, A.RI_COMMISSION, A.RI_COMMISSION_CHANGE, A.CLAIMS_INCURRED, A.UNREPORTED_CHANGE, A.COMMISSION_EXPENSE, A.DEFERRED_COMMISSION_CHANGE, A.RI_CLAIMS_SHARE, A.RI_UNREPORTED_CHANGE, ...COSTS];

export interface Result {
  written: number; unearnedChange: number; earned: number; fees: number; ceded: number; netEarned: number; claims: number; reinsurerClaims: number; netClaims: number;
  commission: number; reinsurerCommission: number; costs: number; result: number;
  /** In hundredths of a percent; null when there is no premium to compare with. */
  grossLossRatio: number | null; lossRatio: number | null; expenseRatio: number | null; combinedRatio: number | null; costToWritten: number | null;
}
const ratio = (a: number, b: number) => (b > 0 ? Math.round((a * 10000) / b) : null);

/** The profit statement from account movements, credit minus debit. Costs come out positive. */
export function resultOf(mov: Map<string, number>): Result {
  const m = (...codes: string[]) => codes.reduce((s, c) => s + (mov.get(c) ?? 0), 0);
  const pos = (v: number) => (v === 0 ? 0 : v);
  const written = m(A.PREMIUM), unearnedChange = m(A.UNEARNED_CHANGE), earned = written + unearnedChange, ceded = pos(-m(A.CEDED_PREMIUM, A.CEDED_UNEARNED_CHANGE)), netEarned = earned - ceded;
  const claims = pos(-m(A.CLAIMS_INCURRED, A.UNREPORTED_CHANGE)), reinsurerClaims = m(A.RI_CLAIMS_SHARE, A.RI_UNREPORTED_CHANGE), netClaims = claims - reinsurerClaims;
  const commission = pos(-m(A.COMMISSION_EXPENSE, A.DEFERRED_COMMISSION_CHANGE)), reinsurerCommission = m(A.RI_COMMISSION, A.RI_COMMISSION_CHANGE), costs = pos(-m(...COSTS));
  const expenses = commission - reinsurerCommission + costs;
  return {
    written, unearnedChange, earned, fees: m(A.POLICY_FEES), ceded, netEarned, claims, reinsurerClaims, netClaims, commission, reinsurerCommission, costs, result: m(...RESULT_ACCOUNTS),
    grossLossRatio: ratio(claims, earned), lossRatio: ratio(netClaims, netEarned), expenseRatio: ratio(expenses, netEarned), combinedRatio: ratio(netClaims + expenses, netEarned), costToWritten: ratio(commission + costs, written),
  };
}
