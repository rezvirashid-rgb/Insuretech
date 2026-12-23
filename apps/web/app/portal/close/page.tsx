'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';
import { LINES, monthName, say, type Drafted, type Figures, type Note, type Periods } from '@/lib/finance';
import { DraftedWords, Messages, Sign, Statement } from '@/components/finance';
import { Rules } from '@/components/rules';
import { Stat, Status } from '@/components/ui';

interface Plan { figures: Figures; blockers: Note[]; warnings: Note[] }
const F = '/v1/tenant/finance';
const List = ({ items, testid }: { items: Note[]; testid: string }) => <ul data-testid={testid}>{items.map((x) => <li key={x.code}>{say(x)}</li>)}</ul>;

/** Close a month: one person prepares, another closes, and the database then refuses anything dated in it. */
export default function ClosePage() {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [p, setP] = useState<Periods | null>(null); const [plan, setPlan] = useState<Plan | null>(null);
  const load = useCallback(async () => setP(await get<Periods>(`${F}/periods`)), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const act = (f: () => Promise<unknown>, done: string) => run(async () => { await f(); await load(); }, done);
  const m = p?.next ?? null, now = p?.periods.find((x) => x.month === m && x.status === 'PREPARED'), closed = p?.periods.filter((x) => x.status === 'CLOSED') ?? [];
  const look = () => run(async () => setPlan(await get<Plan>(`${F}/periods/${m}/preview`))), finance = can('FINANCE_MAKER', 'FINANCE_CHECKER');
  const fig = now?.figures ?? plan?.figures;
  return (
    <>
      <section className="card"><h1>Month close</h1><p className="muted">One person prepares, a different person closes. After that nothing can be added to the month: a late item goes into the next one.</p><Messages d={d} />
        {p && !m && <p>The books are empty, so there is nothing to close yet.</p>}
        {m && <><h2>{monthName(m)} <Status v={now ? 'PREPARED' : p!.ready ? 'READY' : 'NOT_OVER_YET'} tone={now ? 'warn' : p!.ready ? 'info' : ''} data-testid="close-state" /></h2>
          {!p!.ready && <p>This month is still running. You can look at the figures so far.</p>}
          {now && <p>Prepared by {now.preparedBy} on {day(now.preparedAt)}.</p>}
          <div className="row">{finance && !now && <button disabled={busy} data-testid="close-look" onClick={() => void look()}>Look at the figures</button>}
            {can('FINANCE_MAKER') && p!.ready && <button className={now ? '' : 'primary'} disabled={busy} data-testid="close-prepare" onClick={() => void (async () => { if (!(await act(async () => { await post(`${F}/periods/${m}/prepare`); setPlan(null); }, `${monthName(m)} is prepared. A second person must close it.`))) setPlan(await get<Plan>(`${F}/periods/${m}/preview`).catch(() => null)); })()}>{now ? 'Prepare again' : 'Prepare the month'}</button>}</div>
          {plan && plan.blockers.length > 0 && <><h3>This stops the close</h3><List items={plan.blockers} testid="blockers" /></>}</>}
      </section>
      {fig && <section className="card" data-testid="close-figures"><h2>{monthName(fig.month)} in figures</h2>
        <div className="stats"><Stat label={fig.total.result < 0 ? 'Loss from insurance' : 'Profit from insurance'} value={formatTaka(Math.abs(fig.total.result))} tone={fig.total.result < 0 ? 'bad' : ''} /><Stat label="Premium earned" value={formatTaka(fig.total.earned)} /><Stat label="Claims we carry" value={formatTaka(fig.total.netClaims)} /></div>
        <Statement lines={fig.lines} total={fig.total} />
        <h3>Money kept for cover still to come</h3><div className="scroll"><table><thead><tr><th>Line</th><th className="num">Our way, day by day</th><th className="num">Minimum in the reported draft rule</th></tr></thead><tbody>{fig.reserves.map((r) => <tr key={r.line}><td>{LINES[r.line] ?? r.line}</td><td className="num">{formatTaka(r.oursPaisa)}</td><td className="num">{formatTaka(r.minimumPaisa)}</td></tr>)}</tbody></table></div><p className="muted">The minimum comes from press reports of a draft and is shown for comparison only.</p>
        <h3>Good to know before closing</h3><List items={now ? now.warnings : plan!.warnings} testid="warnings" />
        {now && <DraftedWords label="What happened this month" text={now.note} byAi={!!now.noteRunId} canEdit={finance} busy={busy} testid="month-note" save={(text) => act(() => post(`${F}/periods/${m}/note`, { text }), 'Note saved')} draft={() => act(async () => { const r = await post<Drafted>(`${F}/periods/${m}/draft-note`); if (r.status !== 'DRAFTED') throw new Error(r.blockReason ?? 'The AI worker could not do this'); }, 'The AI worker wrote a draft. Please check it.')} />}
        {now && can('FINANCE_CHECKER') && (now.preparedByUserId === session.user.id ? <p role="note">You prepared this month, so another person must close it.</p> : <><h3>Close the month</h3><p className="muted">This cannot be undone.</p><Sign label={`Close ${monthName(now.month)}`} busy={busy} testid="close-month" onSign={(note) => act(() => post(`${F}/periods/${now.month}/close`, { note }), `${monthName(now.month)} is closed and sealed.`)} /></>)}
        {now && !can('FINANCE_CHECKER') && <p className="muted">Waits for a finance checker to close it.</p>}</section>}
      <section className="card"><h2>Closed months</h2>{closed.length === 0 && <p className="muted">No month is closed yet.</p>}
        {closed.map((x) => <details key={x.id} data-testid="closed-month"><summary>{monthName(x.month)}: {x.figures.total.result < 0 ? 'loss' : 'profit'} {formatTaka(Math.abs(x.figures.total.result))}</summary><p className="muted">Prepared by {x.preparedBy}, closed by {x.closedBy} on {day(x.closedAt)}, seal {x.sealNo ?? '—'}.</p>{x.note && <p className="said">{x.note}</p>}<Statement lines={x.figures.lines} total={x.figures.total} /></details>)}</section>
      <Rules keys={['UNREPORTED_CLAIMS', 'MINIMUM_RESERVE', 'EXPENSE_LIMIT', 'NON_LIFE_COMMISSION', 'TREATY', 'RETURN_LAYOUT']} />
    </>
  );
}
