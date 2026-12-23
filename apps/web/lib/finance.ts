import { formatTaka } from '@rokkhok/shared';

/** What the finance and control screens share: shapes from the API, and codes in words. */
export interface Result { written: number; unearnedChange: number; earned: number; fees: number; ceded: number; netEarned: number; claims: number; reinsurerClaims: number; netClaims: number; commission: number; reinsurerCommission: number; costs: number; result: number; lossRatio: number | null; expenseRatio: number | null; combinedRatio: number | null; costToWritten: number | null }
export interface Note { code: string; count?: number; paisa?: number; items?: string[] }
export interface Figures { month: string; lines: (Result & { line: string })[]; total: Result; reserves: { line: string; oursPaisa: number; minimumPaisa: number }[] }
export interface Period { id: string; month: string; status: string; figures: Figures; warnings: Note[]; note: string | null; noteRunId: string | null; preparedByUserId: string; preparedBy: string; preparedAt: string; closedBy: string | null; closedAt: string | null; sealNo: number | null }
export interface Periods { currentMonth: string; next: string | null; ready: boolean; periods: Period[] }
export interface Drafted { status: string; blockReason?: string | null }

/** A figure on the statement, the accounts behind it, and whether it is a sum of the ones above. */
export const STATEMENT: { key: keyof Result; label: string; accounts: string; sum?: boolean }[] = [
  { key: 'written', label: 'Premium sold', accounts: '4000' }, { key: 'unearnedChange', label: 'Less: for cover still to come', accounts: '4010' }, { key: 'earned', label: 'Premium earned', accounts: '4000,4010', sum: true },
  { key: 'ceded', label: 'Passed to reinsurers', accounts: '4100,4110' }, { key: 'fees', label: 'Policy fees', accounts: '4050' },
  { key: 'claims', label: 'Claims', accounts: '5000,5010' }, { key: 'reinsurerClaims', label: 'Reinsurers’ part of claims', accounts: '5200,5210' }, { key: 'netClaims', label: 'Claims we carry', accounts: '5000,5010,5200,5210', sum: true },
  { key: 'commission', label: 'Commission to sellers', accounts: '5100,5110' }, { key: 'reinsurerCommission', label: 'Commission from reinsurers', accounts: '4200,4210' }, { key: 'costs', label: 'Office and bank costs', accounts: '5300,5310,5320,5390' },
  { key: 'result', label: 'Result from insurance', accounts: '4000,4010,4050,4100,4110,4200,4210,5000,5010,5100,5110,5200,5210,5300,5310,5320,5390', sum: true },
];
export const LINES: Record<string, string> = { HEALTH: 'Health', MOTOR: 'Motor', LIFE: 'Life', CLIMATE: 'Climate', COMPANY: 'Whole company' };
export const pct = (bps: number | null | undefined) => (bps === null || bps === undefined ? '—' : `${(bps / 100).toFixed(1)}%`);
export const change = (bps: number | null) => (bps === null ? '—' : `${bps > 0 ? '+' : ''}${(bps / 100).toFixed(1)}%`);
/** Short amounts for axes: lakh and crore, the way people here read them. */
export const short = (paisa: number) => { const t = Math.abs(paisa) / 100, s = paisa < 0 ? '-' : '', n = (v: number) => String(Math.round(v * 100) / 100); return t >= 1e7 ? `${s}৳${n(t / 1e7)} crore` : t >= 1e5 ? `${s}৳${n(t / 1e5)} lakh` : `${s}৳${Math.round(t).toLocaleString('en-US')}`; };

const many = (n: number | undefined, one: string, more: string) => `${n ?? 0} ${n === 1 ? one : more}`;
const NOTE: Record<string, (n: Note) => string> = {
  EARLIER_MONTH_OPEN: (n) => `Close ${n.items?.join(', ')} first`, MONTH_NOT_OVER: () => 'The month is not over yet', REINSURANCE_MISSING: (n) => `${many(n.count, 'entry has', 'entries have')} no reinsurer’s part yet`, CHECKS_FAIL: (n) => `The books and the daily work differ: ${n.items?.join(', ') ?? n.count}`,
  BANK_LINES_OPEN: (n) => `${many(n.count, 'bank line that nobody has', 'bank lines that nobody has')} explained`, NO_BANK_STATEMENT: () => 'No bank statement covers the last day of the month', SUSPENSE_NOT_EMPTY: (n) => `${formatTaka(n.paisa ?? 0)} still sits on “bank items still being checked”`, JOURNALS_WAITING: (n) => `${many(n.count, 'journal waits', 'journals wait')} for a second signature`,
  BELOW_DRAFT_MINIMUM: (n) => `The reserve is ${formatTaka(n.paisa ?? 0)} below the minimum in a reported draft rule (${n.items?.map((x) => LINES[x] ?? x).join(', ')}). To be confirmed with IDRA`, NO_LIFE_RESERVE: () => 'Life has no reserve in these figures. It needs an actuary', UNREPORTED_IS_PLACEHOLDER: () => 'Claims not yet reported are a placeholder percentage until an actuary sets it',
  EVENTS_WAITING: (n) => `${many(n.count, 'climate event waits', 'climate events wait')} for two signatures`,
  HELP_WAITING: (n) => `${many(n.count, 'family waits', 'families wait')} for help after a flood`,
  RIVERS_SILENT: (n) => `${many(n.count, 'measuring point sends', 'measuring points send')} nothing, and families are covered there`,
  PAYOUTS_STUCK: (n) => `${many(n.count, 'payout is', 'payouts are')} stuck on the way to a customer`,
  NOT_AT_BANK: (n) => `${many(n.count, 'payment in our books is', 'payments in our books are')} missing from the bank statement`, COMPLIANCE_OPEN: (n) => many(n.count, 'compliance finding', 'compliance findings'), RULES_WAITING: (n) => `${many(n.count, 'finance rule waits', 'finance rules wait')} for a decision`, CHALLENGER_DISAGREES: (n) => `${many(n.count, 'time', 'times')} the second AI checker disagreed with an AI worker`,
};
export const say = (n: Note & { text?: string }) => (n.code === 'STEP_FAILED' ? `A step of the night run failed. ${n.text}` : n.code === 'MONTH_READY' ? `${monthName(n.text ?? '')} is over and can be closed` : NOTE[n.code]?.(n) ?? n.code);
export const monthName = (m: string) => (/^\d{4}-\d{2}$/.test(m) ? new Date(`${m}-15T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : m);
export const FINDING: Record<string, string> = { SELLER_LICENCE_EXPIRED: 'A seller’s licence has ended', SELLER_LICENCE_ENDING: 'A seller’s licence ends soon', AGENT_LICENCE_ENDING: 'An AI worker’s licence ends soon', CLAIM_LATE: 'A claim is late', COMPLAINT_LATE: 'A complaint is late', MONTH_NOT_CLOSED: 'A month is not closed', RETURN_NOT_FILED: 'A return is not filed', REINSURER_NOT_SETTLED: 'A reinsurer is not settled', SEAL_BROKEN: 'A nightly seal is broken', BOOKS_DISAGREE: 'The books and the daily work differ', EXPENSES_OVER_LIMIT: 'Costs are over the limit' };
