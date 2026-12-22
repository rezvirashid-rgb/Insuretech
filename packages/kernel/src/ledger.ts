import { assertPaisa, type Paisa } from '@rokkhok/shared';

export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
export interface LedgerLineInput { account: string; debit: Paisa; credit: Paisa; fund: string }

export const debit = (account: string, amount: Paisa, fund: string): LedgerLineInput => ({ account, debit: amount, credit: 0, fund });
export const credit = (account: string, amount: Paisa, fund: string): LedgerLineInput => ({ account, debit: 0, credit: amount, fund });

/**
 * Throws unless the entry balances inside every fund. Balancing per fund (not only in total) is what
 * stops policyholder money from silently paying for shareholder costs.
 */
export function assertBalanced(lines: LedgerLineInput[]): void {
  if (lines.length < 2) throw new Error('An entry needs at least two lines');
  const byFund = new Map<string, number>();
  for (const l of lines) {
    assertPaisa(l.debit); assertPaisa(l.credit);
    if (l.debit < 0 || l.credit < 0) throw new Error('Debit and credit cannot be negative');
    if ((l.debit === 0) === (l.credit === 0)) throw new Error(`Line on ${l.account} must have either a debit or a credit`);
    if (!l.fund) throw new Error(`Line on ${l.account} has no fund`);
    byFund.set(l.fund, (byFund.get(l.fund) ?? 0) + l.debit - l.credit);
  }
  for (const [fund, diff] of byFund) if (diff !== 0) throw new Error(`Entry does not balance in fund ${fund}: off by ${diff} paisa`);
}

/** Builds an entry, dropping zero lines (a life premium has no VAT line), and checks that it balances. */
export function entry(...lines: LedgerLineInput[]): LedgerLineInput[] {
  const out = lines.filter((l) => l.debit !== 0 || l.credit !== 0);
  assertBalanced(out);
  return out;
}

/** The only way to undo a posted entry: the same lines with debit and credit swapped. */
export const reversal = <T extends LedgerLineInput>(lines: T[]): T[] => lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));

export interface AccountBalance { account: string; debit: Paisa; credit: Paisa; balance: Paisa }
/** Totals per account. `balance` is debit minus credit; over all accounts it must come to zero. */
export function trialBalance(lines: Pick<LedgerLineInput, 'account' | 'debit' | 'credit'>[]): { accounts: AccountBalance[]; debit: Paisa; credit: Paisa; balanced: boolean } {
  const m = new Map<string, AccountBalance>();
  for (const l of lines) {
    const a = m.get(l.account) ?? { account: l.account, debit: 0, credit: 0, balance: 0 };
    a.debit += l.debit; a.credit += l.credit; a.balance = a.debit - a.credit; m.set(l.account, a);
  }
  const accounts = [...m.values()].sort((a, b) => a.account.localeCompare(b.account));
  const d = accounts.reduce((s, a) => s + a.debit, 0), c = accounts.reduce((s, a) => s + a.credit, 0);
  assertPaisa(d); assertPaisa(c);
  return { accounts, debit: d, credit: c, balanced: d === c };
}
