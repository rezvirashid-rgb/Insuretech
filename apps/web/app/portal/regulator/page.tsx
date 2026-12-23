'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { day } from '@/lib/desk';
import { useApp } from '@/lib/session';
import { Status } from '@/components/ui';

interface I { insurer: string; code: string; policiesInForce: number; grossWrittenPremiumPaisa: number; claimsIntimated: number; claimsOutstanding: number; settlementRatio: number | null; avgSettlementHours: number | null; complaints: number; complaintsResolved: number }

interface Filed { id: string; insurer: string; code: string; quarter: string; versionNo: number; lines: { code: string; label: string; paisa: number }[]; notes: string | null; hash: string; sealNo: number | null; filedAt: string; matchesLedger: boolean }

/** Read-only market statistics for the regulator: aggregates and filed returns, no individual records. */
export default function Regulator() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [rows, setRows] = useState<I[]>([]); const [filed, setFiled] = useState<Filed[]>([]); const [note, setNote] = useState(''); const [err, setErr] = useState('');
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  useEffect(() => { if (t) void api<{ insurers: I[]; note: string }>('/v1/regulator/stats', { token: t }).then((r) => { setRows(r.insurers); setNote(r.note); return api<Filed[]>('/v1/regulator/returns', { token: t }).then(setFiled); }).catch((e) => setErr(e instanceof ApiError ? e.message : 'Network error')); }, [t]);
  if (!session) return null;
  return (
    <>
      <h1>Market statistics (read-only)</h1>{err && <p className="err" role="alert">{err}</p>}
      <section className="card"><table><thead><tr><th>Insurer</th><th>In force</th><th>Premium</th><th>Claims</th><th>Outstanding</th><th>Settlement ratio</th><th>Avg TAT (h)</th><th>Complaints (resolved)</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.code} data-testid="insurer-row"><td>{r.insurer}</td><td>{r.policiesInForce}</td><td>{formatTaka(r.grossWrittenPremiumPaisa)}</td><td>{r.claimsIntimated}</td><td>{r.claimsOutstanding}</td>
          <td>{r.settlementRatio === null ? '—' : `${Math.round(r.settlementRatio * 100)}%`}</td><td>{r.avgSettlementHours === null ? '—' : r.avgSettlementHours.toFixed(1)}</td><td>{r.complaints} ({r.complaintsResolved})</td></tr>)}</tbody></table>
        <p className="muted">{note}</p></section>
      <section className="card"><h2>Filed returns</h2>{filed.length === 0 && <p className="muted">No insurer has filed a return yet.</p>}
        {filed.map((r) => <details key={r.id} data-testid="filed-return"><summary>{r.insurer}, {r.quarter}{r.versionNo > 1 && `, version ${r.versionNo}`} <Status v={r.matchesLedger ? 'MATCH' : 'MISMATCH'}> with the insurer’s books</Status></summary>
          <table><tbody>{r.lines.map((l) => <tr key={l.code}><td>{l.code}</td><td>{l.label}</td><td className="num">{formatTaka(l.paisa)}</td></tr>)}</tbody></table>{r.notes && <p className="said">{r.notes}</p>}<p className="muted" style={{ overflowWrap: 'anywhere' }}>Filed {day(r.filedAt)}, <a href={`/books/${r.code}`}>seal {r.sealNo ?? '—'}</a>. Fingerprint: <code>{r.hash}</code></p></details>)}</section>
    </>
  );
}
