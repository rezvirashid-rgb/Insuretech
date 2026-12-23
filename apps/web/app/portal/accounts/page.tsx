'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { useDesk } from '@/lib/desk';
import { monthName, pct, type Figures, type Periods, type Result } from '@/lib/finance';
import { Columns } from '@/components/chart';
import { Entries, Messages, Statement, type Ask } from '@/components/finance';
import { Stat, Status } from '@/components/ui';

interface Res { from: string; to: string; final: boolean; openMonths: string[]; total: Result; lines: Figures['lines']; months: (Result & { month: string; closed: boolean })[]; expenseLimitBps: number | null }
interface Row { code: string; name: string; paisa: number }
interface Bal { month: string; closed: boolean; assets: Row[]; liabilities: Row[]; equity: Row[]; runningResultPaisa: number; assetsPaisa: number; liabilitiesPaisa: number; equityPaisa: number; differencePaisa: number }
const F = '/v1/tenant/finance', brief = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Did we make money, and what do we own? Everything comes from the ledger, and every figure opens its entries. */
export default function AccountsPage() {
  const d = useDesk(), { session, get, run, busy } = d; const [range, setRange] = useState<{ from: string; to: string } | null>(null); const [r, setR] = useState<Res | null>(null); const [b, setB] = useState<Bal | null>(null); const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => { if (session) void run(async () => { const p = await get<Periods>(`${F}/periods`), to = p.currentMonth, year = `${Number(to.slice(0, 4)) - 1}${to.slice(4)}`, first = p.periods.map((x) => x.month).sort()[0] ?? to; setRange({ from: first > year ? first : year, to }); }); }, [session, get, run]);
  const load = useCallback(async () => { if (range && /^\d{4}-\d{2}$/.test(range.from) && /^\d{4}-\d{2}$/.test(range.to)) { setAsk(null); setR(await get<Res>(`${F}/result?from=${range.from}&to=${range.to}`)); setB(await get<Bal>(`${F}/balance/${range.to}`)); } }, [get, range]);
  useEffect(() => { void run(load); }, [load, run]);
  if (!session) return null;
  const t = r?.total, over = !!t && r!.expenseLimitBps !== null && (t.costToWritten ?? 0) > r!.expenseLimitBps;
  const table = (title: string, rows: Row[], total: number, extra?: { name: string; paisa: number }) => <><h3>{title}</h3><table><tbody>{rows.map((x) => <tr key={x.code}><td>{x.name}</td><td className="num"><button className="figure" data-testid={`bal-${x.code}`} onClick={() => setAsk({ title: x.name, accounts: x.code, to: b!.month })}>{formatTaka(x.paisa)}</button></td></tr>)}{extra && <tr><td>{extra.name}</td><td className="num">{formatTaka(extra.paisa)}</td></tr>}<tr className="sum"><td>Total</td><td className="num">{formatTaka(total)}</td></tr></tbody></table></>;
  return (
    <div style={busy && r ? { opacity: 0.7 } : undefined}>
      <section className="card"><h1>Accounts</h1><Messages d={d} />
        {range && <div className="row"><label htmlFor="from">From</label><input id="from" type="month" style={{ width: '11rem', flex: 'none' }} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /><label htmlFor="to">to</label><input id="to" type="month" style={{ width: '11rem', flex: 'none' }} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />{r && <Status v={r.final ? 'FINAL' : 'NOT_FINAL'} tone={r.final ? 'ok' : 'warn'} data-testid="accounts-state" />}</div>}
        {r && !r.final && <p className="muted">Still open: {r.openMonths.map(monthName).join(', ')}. The result of an open month is not right yet: premium is only spread over the days of cover when the month is closed.</p>}
        {t && <div className="stats" data-testid="accounts-stats"><Stat label={t.result < 0 ? 'Loss from insurance' : 'Profit from insurance'} value={formatTaka(Math.abs(t.result))} tone={t.result < 0 ? 'bad' : ''} /><Stat label="Claims per Taka earned" value={pct(t.lossRatio)} /><Stat label="Claims and costs per Taka earned, after reinsurance" value={pct(t.combinedRatio)} tone={(t.combinedRatio ?? 0) > 10000 ? 'bad' : ''} /><Stat label={r!.expenseLimitBps === null ? 'Costs per Taka sold (no limit set)' : `Costs per Taka sold (limit ${pct(r!.expenseLimitBps)})`} value={pct(t.costToWritten)} tone={over ? 'bad' : ''} /></div>}
        <p className="muted">Without salaries and rent until someone books them, and without tax or investment income. Life has no reserve yet.</p></section>
      {r && r.months.length > 0 && <section className="card"><h2>Month by month</h2><Columns testid="chart-result" title="Result from insurance" labels={r.months.map((m) => brief(m.month))} series={[{ name: 'Result', values: r.months.map((m) => m.result) }]} /><Columns testid="chart-earned" title="Premium earned and claims we carry" labels={r.months.map((m) => brief(m.month))} series={[{ name: 'Premium earned after reinsurance', values: r.months.map((m) => m.netEarned) }, { name: 'Claims we carry', values: r.months.map((m) => m.netClaims) }]} /></section>}
      {r && <section className="card" data-testid="result-table"><h2>Result by line of business</h2><p className="muted">Press a figure to see the entries behind it.</p><Statement lines={r.lines} total={r.total} shown={ask} open={(a) => setAsk({ ...a, from: r.from, to: r.to })} /></section>}
      {ask?.from && <Entries ask={ask} onClose={() => setAsk(null)} get={get} />}
      {b && <section className="card" data-testid="balance"><h2>What we own and owe at the end of {monthName(b.month)} <Status v={b.differencePaisa === 0 ? 'BALANCED' : 'NOT_BALANCED'} tone={b.differencePaisa === 0 ? 'ok' : 'bad'} data-testid="balance-state" /></h2><div className="cards"><div>{table('We own', b.assets, b.assetsPaisa)}</div><div>{table('We owe', b.liabilities, b.liabilitiesPaisa)}{table('Owners’ money', b.equity, b.equityPaisa, { name: 'Result of the running year', paisa: b.runningResultPaisa })}</div></div></section>}
      {ask && !ask.from && <Entries ask={ask} onClose={() => setAsk(null)} get={get} />}
    </div>
  );
}
