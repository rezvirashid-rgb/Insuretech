import { BadRequestException, Injectable } from '@nestjs/common';
import { endOf, monthOf, shiftMonth, startOf } from '@rokkhok/kernel';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { settingAt } from '../ledger/settings';
import { resultOf, RESULT_ACCOUNTS } from './figures';

export interface Movement { code: string; line: string; fund: string; cohort: number | null; amount: number }

/** Credit minus debit per account, line, fund and yearly group between two moments. The year-end transfer is left out. */
export async function movements(tx: Tx, from: Date | null, to: Date, withYearEnd = false): Promise<Movement[]> {
  const rows = await tx.$queryRaw<{ code: string; line: string; fund: string; cohort: number | null; v: bigint }[]>`
    SELECT l.account_code AS code, l.business_line AS line, l.fund, l.cohort, sum(l.credit_paisa - l.debit_paisa)::bigint AS v
    FROM ledger_line l JOIN ledger_entry e ON e.id = l.entry_id
    WHERE e.entry_date >= ${from ?? new Date(0)} AND e.entry_date < ${to} AND (${withYearEnd} OR e.kind <> 'YEAR_END') GROUP BY 1, 2, 3, 4`;
  return rows.map(({ v, ...r }) => ({ ...r, amount: Number(v) }));
}
const total = (m: Movement[]) => { const t = new Map<string, number>(); for (const x of m) t.set(x.code, (t.get(x.code) ?? 0) + x.amount); return t; };

/** Management accounts: what we earned and what we own, straight from the ledger. */
@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService) {}

  async result(tenantId: string, fromMonth: string, toMonth: string) {
    if (toMonth < fromMonth) throw new BadRequestException('The last month is before the first');
    if (shiftMonth(fromMonth, 36) < toMonth) throw new BadRequestException('At most three years at a time');
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const closed = (await tx.accountingPeriod.findMany({ where: { status: 'CLOSED', month: { gte: fromMonth, lte: toMonth } }, select: { month: true } })).map((p) => p.month);
      const months: string[] = []; for (let m = fromMonth; m <= toMonth; m = shiftMonth(m, 1)) months.push(m);
      const all = await movements(tx, startOf(fromMonth), endOf(toMonth)), lines = [...new Set(all.map((m) => m.line))].filter((l) => all.some((m) => m.line === l && RESULT_ACCOUNTS.includes(m.code))).sort();
      const byMonth = [];
      for (const m of months.slice(-24)) byMonth.push({ month: m, closed: closed.includes(m), ...resultOf(total(await movements(tx, startOf(m), endOf(m)))) });
      const first = await tx.ledgerEntry.findFirst({ orderBy: { entryDate: 'asc' }, select: { entryDate: true } });
      const limit = (await settingAt(tx, tenantId, 'EXPENSE_LIMIT', now))?.value.bps ?? null;
      const active = months.filter((m) => first && m >= monthOf(first.entryDate) && m <= monthOf(now));
      return { from: fromMonth, to: toMonth, final: active.every((m) => closed.includes(m)), openMonths: active.filter((m) => !closed.includes(m)), total: resultOf(total(all)), lines: lines.map((line) => ({ line, ...resultOf(total(all.filter((m) => m.line === line))) })), months: byMonth, expenseLimitBps: limit };
    });
  }

  /** What we own and owe at the end of a month. The result of the running year is worked out, not posted. */
  async balance(tenantId: string, month: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const mov = total(await movements(tx, null, endOf(month), true)), accounts = await tx.ledgerAccount.findMany({ orderBy: { code: 'asc' } });
      const of = (type: string, sign: 1 | -1) => accounts.filter((a) => a.type === type && (mov.get(a.code) ?? 0) !== 0).map((a) => ({ code: a.code, name: a.name, nameBn: a.nameBn, paisa: sign * mov.get(a.code)! }));
      const assets = of('ASSET', -1), liabilities = of('LIABILITY', 1), equity = of('EQUITY', 1), running = accounts.filter((a) => ['INCOME', 'EXPENSE'].includes(a.type)).reduce((s, a) => s + (mov.get(a.code) ?? 0), 0);
      const sum = (r: { paisa: number }[]) => r.reduce((s, x) => s + x.paisa, 0);
      return { month, closed: (await tx.accountingPeriod.count({ where: { month, status: 'CLOSED' } })) > 0, assets, liabilities, equity, runningResultPaisa: running, assetsPaisa: sum(assets), liabilitiesPaisa: sum(liabilities), equityPaisa: sum(equity) + running, differencePaisa: sum(assets) - sum(liabilities) - sum(equity) - running };
    });
  }
}
