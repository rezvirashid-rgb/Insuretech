'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';
import { Levels } from '@/components/chart';
import { level } from '@/components/climate';
import { Rules } from '@/components/rules';
import { Events, HelpDesk } from '@/components/events';
import { RewardDesk } from '@/components/rewards';

interface L { en: string; bn?: string }
interface Pt { at: string; value: number }
export interface Area { code: string; name: L; station: string; line: number; floodedPct: number | null; startsAt: string; endsAt: string; closed: string | null; paisa: number; families: number; roomPaisa: number; stages: { code: string; name: L; sharePct: number; release: string; state: string; why: string }[]; latest: { metric: string; kind: string; source: string; value: number; at: string; doubtful: boolean }[]; measured: Pt[]; forecast: Pt[] }
interface View { now: string; ceiling: { perAreaPaisa: number } | null; silent: number; products: { code: string; name: L; danger: string; paisa: number; families: number; ceilingPaisa: number; areas: Area[] }[] }
const CLOSED: Record<string, string> = { RIVER_NEAR_LINE: 'Closed: close to the line', NO_MEASUREMENT: 'Closed: no fresh measurement', AREA_FULL: 'Closed: the ceiling is reached' };
const WHY: Record<string, string> = { OLD_OR_MISSING: 'No fresh data, so we cannot tell', DOUBTFUL: 'The source marked its data as doubtful', ONE_FORECAST_ONLY: 'Only one forecast so far; it needs two in a row', SOURCES_DISAGREE: 'The sources do not agree', BELOW_LINE: 'Below the line', REACHED: 'The line is crossed' };
const METRIC: Record<string, string> = { LEVEL: 'River level', FLOODED: 'Land under water', SHAKING: 'Shaking' };

function Meter({ label, used, of }: { label: string; used: number; of: number }) {
  const pct = of ? Math.min(100, (used / of) * 100) : 0;
  return <div><p style={{ margin: '.4rem 0 .2rem' }}>{label}: <strong>{formatTaka(used)}</strong> of {formatTaka(of)}</p><div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} style={{ height: 8, borderRadius: 4, background: 'var(--line)', overflow: 'hidden' }}><div style={{ width: `${Math.max(pct, used ? 1 : 0)}%`, height: '100%', background: 'var(--chart-1)' }} /></div></div>;
}

export default function ClimatePage() {
  const d = useDesk(), { session, get, run, can, err } = d; const [v, setV] = useState<View | null>(null); const [pick, setPick] = useState('');
  const load = useCallback(async () => setV(await get<View>('/v1/tenant/climate')), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const areas = v?.products.flatMap((p) => p.areas.map((a) => ({ p, a }))) ?? [], sel = areas.find((x) => x.a.station === pick) ?? areas[0];
  const say = (x: number) => level(sel?.p.danger ?? 'FLOOD', x), val = (r: Area['latest'][number]) => (r.metric === 'FLOODED' ? `${r.value}%` : say(r.value));
  return (
    <>
      <section className="card"><h1>Climate</h1><p className="muted">Invented places, rivers and measurements. Cover pays a fixed amount when a measurement crosses its line. Our code decides that, never a person and never AI. <a href="/events">The public page of past events</a></p>
        {err && <p className="err" role="alert">{err}</p>}
        {!!v?.silent && <p className="err" role="alert" data-testid="silent">{v.silent} measuring {v.silent === 1 ? 'point sends' : 'points send'} nothing. That is not the same as “no flood”. Call the source.</p>}
        <div className="cards">{v?.products.map((p) => <div className="card" key={p.code} data-testid={`climate-${p.code}`}><h2>{p.name.en}</h2><p>{p.families.toLocaleString('en-GB')} families covered</p><Meter label="We could owe in one event" used={p.paisa} of={p.ceilingPaisa} /></div>)}</div>
      </section>
      <Events onChange={() => void run(load)} />
      {can('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE') && <HelpDesk />}
      <RewardDesk />
      {v && areas.length === 0 && <section className="card"><p>No climate product is on sale.</p></section>}
      {sel && <section className="card">
        <div className="seg" role="group" aria-label="Area">{areas.map(({ a }) => <button key={a.station} className={a.station === sel.a.station ? 'on' : ''} aria-pressed={a.station === sel.a.station} data-testid={`area-${a.code}`} onClick={() => setPick(a.station)}>{a.name.en}</button>)}</div>
        <h2>{sel.a.name.en}</h2>
        <p data-testid="sales">{sel.a.closed ? <strong className="err">{CLOSED[sel.a.closed]}</strong> : <strong>Open for sale</strong>}{` · ${sel.a.families.toLocaleString('en-GB')} families · new cover runs ${day(sel.a.startsAt)} to ${day(new Date(Date.parse(sel.a.endsAt) - 1).toISOString())}`}</p>
        {v?.ceiling && <Meter label="Promised in this area" used={sel.a.paisa} of={v.ceiling.perAreaPaisa} />}
        <div className="scroll"><table><thead><tr><th>Part</th><th className="num">Share</th><th>Now</th><th>Who releases it</th></tr></thead><tbody>{sel.a.stages.map((s) => <tr key={s.code} data-testid={`stage-${s.code}`}><td>{s.name.en}</td><td className="num">{s.sharePct}%</td><td>{WHY[s.why]}</td><td>{s.release === 'SIGNED_PLAN' ? 'By itself, under a plan two people signed' : 'Two people'}</td></tr>)}</tbody></table></div>
        <Levels testid="levels" title={sel.p.danger === 'FLOOD' ? 'River level, last 30 days' : 'Shaking, last 30 days'} line={sel.a.line} lineName="Line" say={say} curves={[{ name: 'Measured', points: sel.a.measured }, ...(sel.a.forecast.length ? [{ name: 'Forecast, highest in the next 5 days', points: sel.a.forecast }] : [])]} />
        <details><summary>Latest value from each source</summary><div className="scroll"><table><thead><tr><th>What</th><th>Source</th><th className="num">Value</th><th>When</th></tr></thead><tbody>{sel.a.latest.map((r) => <tr key={`${r.metric}${r.kind}${r.source}`}><td>{METRIC[r.metric]}{r.kind === 'FORECAST' ? ', forecast' : ''}</td><td>{r.source}</td><td className="num">{val(r)}{r.doubtful ? ' (doubtful)' : ''}</td><td>{new Date(r.at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td></tr>)}</tbody></table></div></details>
      </section>}
      {can('FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE') && <Rules keys={['CLIMATE_CEILINGS', 'QUAKE_PLAN', 'HELP_FUND', 'REWARDS']} onChange={() => void run(load)} />}
    </>
  );
}
