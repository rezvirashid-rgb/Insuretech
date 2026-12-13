'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError, API_URL } from '@/lib/api';
import { useApp } from '@/lib/session';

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
          <ul>{d.attention.map((x, i) => <li key={i}><span className="chip">{x.severity}</span> <Link href={x.link}>{x.text}</Link></li>)}</ul></section>
        <section className="card"><h2>Headlines</h2>
          <div className="row" data-testid="kpis">
            <span className="chip">In force {d.policiesInForce}</span><span className="chip">Written premium {formatTaka(d.grossWrittenPremiumPaisa)}</span>
            <span className="chip">Settlement ratio {pct(d.claims.settlementRatio)}</span><span className="chip">Avg claim TAT {d.claims.avgTatHours === null ? '—' : `${d.claims.avgTatHours.toFixed(1)} h`}</span>
            <span className="chip">SLA breaches {d.claims.slaBreaches}</span><span className="chip">Open complaints {d.complaints.open} ({d.complaints.overdue} overdue)</span>
            <span className="chip">Fraud HIGH {d.fraudOpen.HIGH}</span><span className="chip">Commission payable {formatTaka(d.commissionPayablePaisa)}</span>
            <span className="chip">Renewals due 30d {d.renewals.due30} ({d.renewals.highRisk} high risk)</span><span className="chip">Loss ratio {pct(d.lossRatio)}*</span>
          </div><p className="muted">* {d.note}</p></section>
        <section className="card"><h2>Premium by line and channel</h2>
          <div className="row">{Object.entries(d.gwpByLine).map(([k, v]) => <span key={k} className="chip">{k} {formatTaka(v)}</span>)}</div>
          <div className="row">{Object.entries(d.gwpByChannel).map(([k, v]) => <span key={k} className="chip">{k} {formatTaka(v)}</span>)}</div>
          <p className="muted">Funnel: {d.funnel.quotes} quotes → {d.funnel.proposals} proposals → {d.funnel.issued} issued</p></section>
        <section className="card"><h2>Regulatory export (CSV, no personal identifiers)</h2>
          <div className="row">{['policies', 'claims', 'complaints'].map((s) => <button key={s} data-testid={`export-${s}`} onClick={() => void download(s)}>Download {s}</button>)}</div></section>
      </>}
    </>
  );
}
