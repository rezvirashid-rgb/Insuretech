'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { useDesk } from '@/lib/desk';
import { LINES, pct, type Drafted } from '@/lib/finance';
import { DraftedWords, Messages, Sign } from '@/components/finance';
import { Rules } from '@/components/rules';
import { Stress } from '@/components/stress';
import { Status } from '@/components/ui';

interface Treaty { value: { name: string; lines: Record<string, number>; commissionBps: number; reinsurers: { code: string; name: string; shareBps: number }[] } }
interface Quarter { reinsurer: string; name: string; quarter: string; premiumPaisa: number; commissionPaisa: number; incurredPaisa: number; claimsPaisa: number; balancePaisa: number; ready: boolean }
interface St { id: string; reinsurer: string; name: string; quarter: string; status: string; premiumPaisa: number; commissionPaisa: number; claimsPaisa: number; balancePaisa: number; letter: string | null; letterRunId: string | null; makerUserId: string }
const R = '/v1/tenant/reinsurance', due = (b: number) => (b > 0 ? `We pay ${formatTaka(b)}` : b < 0 ? `They pay ${formatTaka(-b)}` : 'Nothing is due');

/** Who carries which part of our risk, and what we owe each other each quarter. */
export default function ReinsurancePage() {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [o, setO] = useState<{ treaty: Treaty | null; quarters: Quarter[]; statements: St[] } | null>(null); const finance = can('FINANCE_MAKER', 'FINANCE_CHECKER');
  const load = useCallback(async () => setO(await get(R)), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const act = (f: () => Promise<unknown>, done: string) => run(async () => { await f(); await load(); }, done), t = o?.treaty?.value;
  return (
    <>
      <section className="card"><h1>Reinsurance</h1><p className="muted">Reinsurers take a fixed part of premium and claims. A policy keeps the treaty of its first day. For floods and earthquakes a second reinsurance pays what lies above a limit.</p><Messages d={d} />
        {o && !t && <p>No treaty is in force. We carry everything ourselves.</p>}
        {t && <div data-testid="treaty"><h2>{t.name}</h2><table><thead><tr><th>Line</th><th className="num">Passed on</th><th className="num">We keep</th></tr></thead><tbody>{Object.entries(t.lines).map(([l, b]) => <tr key={l}><td>{LINES[l] ?? l}</td><td className="num">{pct(b)}</td><td className="num">{pct(10000 - b)}</td></tr>)}</tbody></table><p>The reinsurers pay us {pct(t.commissionBps)} commission. They share the risk like this: {t.reinsurers.map((r) => `${r.name} ${pct(r.shareBps)}`).join(', ')}.</p></div>}</section>
      <section className="card"><h2>Per quarter</h2><p className="muted">These amounts are booked by themselves with every sale and claim.</p>{o?.quarters.length === 0 && <p className="muted">Nothing has been passed on yet.</p>}
        {!!o?.quarters.length && <div className="scroll"><table><thead><tr><th>Quarter</th><th>Reinsurer</th><th className="num">Premium</th><th className="num">Commission to us</th><th className="num">Their part of claims paid</th><th>Balance</th><th /></tr></thead><tbody>{o.quarters.map((q) => { const s = o.statements.find((x) => x.reinsurer === q.reinsurer && x.quarter === q.quarter); return <tr key={q.reinsurer + q.quarter} data-testid="ri-quarter"><td className="nw">{q.quarter}</td><td>{q.name}</td><td className="num">{formatTaka(q.premiumPaisa)}</td><td className="num">{formatTaka(q.commissionPaisa)}</td><td className="num">{formatTaka(q.claimsPaisa)}</td><td className="nw">{due(q.balancePaisa)}</td><td>{s ? <Status v={s.status} /> : !q.ready ? <span className="muted">Close the quarter first</span> : can('FINANCE_MAKER') ? <button disabled={busy} data-testid="ri-prepare" onClick={() => void act(() => post(`${R}/statements`, { reinsurer: q.reinsurer, quarter: q.quarter }), 'Statement prepared.')}>Prepare statement</button> : <span className="muted">Not prepared yet</span>}</td></tr>; })}</tbody></table></div>}</section>
      {o?.statements.map((s) => <section className="card" key={s.id} data-testid="ri-statement"><h2>{s.name}, {s.quarter} <Status v={s.status} /></h2>
        <table><tbody><tr><td>Premium passed on</td><td className="num">{formatTaka(s.premiumPaisa)}</td></tr><tr><td>Less commission to us</td><td className="num">{formatTaka(-s.commissionPaisa)}</td></tr><tr><td>Less their part of the claims we paid</td><td className="num">{formatTaka(-s.claimsPaisa)}</td></tr><tr className="sum"><td>{due(s.balancePaisa).replace(/ ৳.*/, '')}</td><td className="num">{formatTaka(Math.abs(s.balancePaisa))}</td></tr></tbody></table>
        <DraftedWords label="Letter" text={s.letter} byAi={!!s.letterRunId} canEdit={finance && s.status === 'DRAFT'} busy={busy} testid="ri-letter" save={(text) => act(() => post(`${R}/statements/${s.id}/letter`, { text }), 'Letter saved')} draft={() => act(async () => { const r = await post<Drafted>(`${R}/statements/${s.id}/draft-letter`); if (r.status !== 'DRAFTED') throw new Error(r.blockReason ?? 'The AI worker could not do this'); }, 'The AI worker wrote a draft. Please check it.')} />
        {s.status === 'DRAFT' && (can('FINANCE_CHECKER') && s.makerUserId !== session.user.id ? <><h3>Settle</h3><p className="muted">Books the payment. In this version no real money moves.</p><Sign label="Settle" busy={busy} testid="ri-settle" onSign={(note) => act(() => post(`${R}/statements/${s.id}/settle`, { note }), 'Settled and booked.')} /></> : <p className="muted">A second person from finance must settle it.</p>)}</section>)}
      <Stress />
      <Rules keys={['TREATY', 'EVENT_COVER']} onChange={() => void load()} />
    </>
  );
}
