'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError, API_URL } from '@/lib/api';
import { useApp } from '@/lib/session';
import { NightPanel } from '@/components/night';
import { Stat, Status, Words } from '@/components/ui';

interface D { policiesInForce: number; grossWrittenPremiumPaisa: number; gwpByLine: Record<string, number>; gwpByChannel: Record<string, number>; lossRatio: number | null; note: string;
  funnel: { quotes: number; proposals: number; issued: number }; complaints: { open: number; overdue: number; escalated: number }; fraudOpen: Record<string, number>; commissionPayablePaisa: number;
  claims: { total: number; settlementRatio: number | null; avgTatHours: number | null; slaBreaches: number; openClaims: number }; renewals: { due30: number; highRisk: number };
  attention: { severity: string; text: string; link: string }[] }
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);

export default function Dashboard() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState('');
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const load = useCallback(async () => { if (!t) return; try { setD(await api<D>('/v1/tenant/dashboard', { token: t })); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Network error'); } }, [t]);
  useEffect(() => { void load(); }, [load]);
  const download = async (section: string) => {
    const r = await fetch(`${API_URL}/v1/tenant/regulatory/export?section=${section}&format=csv`, { headers: { authorization: `Bearer ${t}` } });
    if (!r.ok) { setErr('Export not permitted for your role'); return; }
    const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = `${section}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  if (!session) return null;
  return (
    <>
      <h1>Insurer dashboard</h1>
      {err && <p className="err" role="alert">{err}</p>}
      {d && <>
        <section className="card" data-testid="attention"><h2>What needs my attention</h2>
          {d.attention.length === 0 && <p className="muted">Nothing urgent.</p>}
          <ul>{d.attention.map((x, i) => <li key={i}><Status v={x.severity} /> <Link href={x.link}>{x.text}</Link></li>)}</ul></section>
        <NightPanel />
        <section className="card"><h2>Key figures</h2>
          <div className="stats" data-testid="kpis">
            <Stat label="Policies in force" value={d.policiesInForce} /><Stat label="Written premium" value={formatTaka(d.grossWrittenPremiumPaisa)} />
            <Stat label="Settlement ratio" value={pct(d.claims.settlementRatio)} /><Stat label="Average claim time" value={d.claims.avgTatHours === null ? '—' : `${d.claims.avgTatHours.toFixed(1)} h`} />
            <Stat label="Claims past deadline" value={d.claims.slaBreaches} tone={d.claims.slaBreaches ? 'bad' : ''} /><Stat label={`Open complaints, ${d.complaints.overdue} overdue`} value={d.complaints.open} tone={d.complaints.overdue ? 'bad' : ''} />
            <Stat label="High fraud alerts" value={d.fraudOpen.HIGH ?? 0} tone={d.fraudOpen.HIGH ? 'warn' : ''} /><Stat label="Commission payable" value={formatTaka(d.commissionPayablePaisa)} />
            <Stat label={`Renewals in 30 days, ${d.renewals.highRisk} at high risk`} value={d.renewals.due30} /><Stat label="Loss ratio*" value={pct(d.lossRatio)} />
          </div><p className="muted">* {d.note}</p></section>
        <section className="card"><h2>Premium by line and channel</h2>
          {d.grossWrittenPremiumPaisa === 0 && <p className="muted">No premium written yet.</p>}
          {Object.keys(d.gwpByLine).length > 0 && <div className="stats">{Object.entries(d.gwpByLine).map(([k, v]) => <Stat key={k} label={<Words v={k} />} value={formatTaka(v)} />)}</div>}
          {Object.keys(d.gwpByChannel).length > 0 && <div className="stats">{Object.entries(d.gwpByChannel).map(([k, v]) => <Stat key={k} label={<>Sold by: <Words v={k} /></>} value={formatTaka(v)} />)}</div>}
          <p className="muted">Funnel: {d.funnel.quotes} quotes → {d.funnel.proposals} proposals → {d.funnel.issued} issued</p></section>
        <section className="card"><h2>Regulatory export (CSV, no personal identifiers)</h2>
          <div className="row">{['policies', 'claims', 'complaints'].map((s) => <button key={s} data-testid={`export-${s}`} onClick={() => void download(s)}>Download {s}</button>)}</div></section>
      </>}
    </>
  );
}
