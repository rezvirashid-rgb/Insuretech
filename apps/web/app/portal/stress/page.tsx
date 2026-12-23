'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { useDesk } from '@/lib/desk';
import { LINES } from '@/lib/finance';
import { Columns } from '@/components/chart';
import { Messages } from '@/components/finance';
import { Stat, Status, words } from '@/components/ui';

interface Money { premiumPaisa: number; claimsPaisa: number; claims: number; beforePaisa: number; afterPaisa: number }
interface Year extends Money { byLine: Record<string, Money>; byArea: { area: string; claims: number; claimsPaisa: number }[]; causes: { cause: string; claims: number; claimsPaisa: number }[]; largestPaisa: number }
interface Result { scenario: string; households: number; sales: { product: string; bought: number; asked: number }[]; ordinary: Year; stressed: Year; years: { year: number; premiumPaisa: number; claimsPaisa: number; beforePaisa: number; afterPaisa: number }[]; worst: { year: number; beforePaisa: number; afterPaisa: number }; badYears: { before: number; after: number } }
interface Sim { id: string; scenario: string; seed: number; status: string; error: string | null; result?: Result | null; params: { households: number; years: number }; createdAt: string }
const NAME: Record<string, string> = { ORDINARY: 'An ordinary year', FLOOD: 'A very bad flood year', DENGUE: 'A dengue wave', HOSPITAL_PRICES: 'Hospital prices up 20%' }, S = '/v1/tenant/simulations';

/** Stress test: an invented country buys our real products and claims under our real rules. */
export default function StressPage() {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [list, setList] = useState<Sim[]>([]); const [sim, setSim] = useState<Sim | null>(null); const [f, setF] = useState({ scenario: 'FLOOD', households: '5000', years: '20', seed: '7' }); const alive = useRef(true);
  const may = can('EXECUTIVE', 'HEAD_OF_UNDERWRITING', 'PRODUCT_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'INSURER_ADMIN');
  const load = useCallback(async () => { const l = await get<Sim[]>(S); setList(l); return l; }, [get]);
  useEffect(() => { alive.current = true; if (session) void run(async () => { const done = (await load()).find((x) => x.status === 'DONE'); if (done) setSim(await get<Sim>(`${S}/${done.id}`)); }); return () => { alive.current = false; }; }, [session, load, run, get]);
  if (!session) return null;
  const start = () => run(async () => {
    let x = await post<Sim>(S, { scenario: f.scenario, households: Number(f.households), years: Number(f.years), seed: Number(f.seed) }); setSim(x);
    while (x.status === 'RUNNING' && alive.current) { await new Promise((ok) => setTimeout(ok, 700)); x = await get<Sim>(`${S}/${x.id}`); }
    if (!alive.current) return; setSim(x); await load(); if (x.status !== 'DONE') throw new Error(x.error ?? 'The simulation failed');
  });
  const r = sim?.result, field = (k: 'households' | 'years' | 'seed', label: string, max: number) => <div><label htmlFor={k}>{label}</label><input id={k} type="number" min={1} max={max} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>;
  return (
    <>
      <section className="card"><h1>Stress test</h1><p role="note" data-testid="invented"><strong>Invented data, not for pricing.</strong> The people, illnesses and floods are made up. Only our products, rules and treaty are real. It shows how the company reacts, not what will happen.</p><Messages d={d} />
        {may && <><div className="seg" role="group" aria-label="What happens" style={{ flexWrap: 'wrap' }}>{Object.entries(NAME).map(([k, v]) => <button key={k} className={f.scenario === k ? 'on' : ''} aria-pressed={f.scenario === k} data-testid={`scenario-${k}`} onClick={() => setF({ ...f, scenario: k })}>{v}</button>)}</div>
          <div className="grid">{field('households', 'Families', 20000)}{field('years', 'Years to try', 50)}{field('seed', 'Start number (same number, same result)', 1000000)}</div>
          <p><button className="primary" disabled={busy} data-testid="stress-go" onClick={() => void start()}>{sim?.status === 'RUNNING' ? 'Working…' : 'Start'}</button></p></>}</section>
      {r && <div data-testid="stress-result">
        <section className="card"><h2>{NAME[r.scenario]}</h2><p className="muted">{r.households.toLocaleString('en-US')} invented families, {r.sales.reduce((s, x) => s + x.bought, 0).toLocaleString('en-US')} of them customers.</p>
          <div className="stats"><Stat label="Result without reinsurance" value={formatTaka(r.stressed.beforePaisa)} tone={r.stressed.beforePaisa < 0 ? 'bad' : ''} /><Stat label="Result with reinsurance" value={formatTaka(r.stressed.afterPaisa)} tone={r.stressed.afterPaisa < 0 ? 'bad' : ''} /><Stat label="Largest single claim" value={formatTaka(r.stressed.largestPaisa)} /></div>
          <div className="scroll"><table><thead><tr><th /><th className="num">Ordinary year</th><th className="num">{NAME[r.scenario]}</th></tr></thead><tbody>
            {([['Premium', 'premiumPaisa'], ['Claims', 'claimsPaisa'], ['Result without reinsurance', 'beforePaisa'], ['Result with reinsurance', 'afterPaisa']] as const).map(([l, k]) => <tr key={k}><td>{l}</td><td className="num">{formatTaka(r.ordinary[k])}</td><td className="num">{formatTaka(r.stressed[k])}</td></tr>)}<tr><td>Number of claims</td><td className="num">{r.ordinary.claims}</td><td className="num">{r.stressed.claims}</td></tr>
            {Object.keys(r.stressed.byLine).map((l) => <tr key={l}><td>Claims, {(LINES[l] ?? l).toLowerCase()}</td><td className="num">{formatTaka(r.ordinary.byLine[l].claimsPaisa)}</td><td className="num">{formatTaka(r.stressed.byLine[l].claimsPaisa)}</td></tr>)}</tbody></table></div><p className="muted">Before office costs and sellers’ commission.</p></section>
        <section className="card"><h2>{r.years.length} possible years</h2><p>We would lose money in <strong>{r.badYears.before}</strong> of {r.years.length} years without reinsurance and in <strong>{r.badYears.after}</strong> with it. In the worst one the result is {formatTaka(r.worst.beforePaisa)} without and {formatTaka(r.worst.afterPaisa)} with reinsurance.</p>
          <Columns testid="chart-years" first="Year" title="Result of each invented year" labels={r.years.map((y) => String(y.year))} series={[{ name: 'Without reinsurance', values: r.years.map((y) => y.beforePaisa) }, { name: 'With reinsurance', values: r.years.map((y) => y.afterPaisa) }]} />
          <p className="muted">Our treaty shares every claim by a fixed percentage. It softens a bad year but does not cap it; cover above a limit comes in a later release.</p></section>
        <section className="card"><h2>Where the claims come from</h2><div className="cards"><div><h3>By cause</h3><table><tbody>{r.stressed.causes.map((c) => <tr key={c.cause}><td>{words(c.cause)}</td><td className="num">{c.claims}</td><td className="num">{formatTaka(c.claimsPaisa)}</td></tr>)}</tbody></table></div><div><h3>By area</h3><table><tbody>{[...r.stressed.byArea].sort((a, b) => b.claimsPaisa - a.claimsPaisa).map((c) => <tr key={c.area}><td>{words(c.area)}</td><td className="num">{c.claims}</td><td className="num">{formatTaka(c.claimsPaisa)}</td></tr>)}</tbody></table></div></div></section></div>}
      {list.length > 0 && <section className="card"><h2>Earlier tests</h2><ul>{list.map((x) => <li key={x.id}><button className="link" onClick={() => void run(async () => setSim(await get<Sim>(`${S}/${x.id}`)))}>{NAME[x.scenario]}</button> <Status v={x.status} /> <span className="muted">{x.params.households} families, start number {x.seed}</span></li>)}</ul></section>}
    </>
  );
}
