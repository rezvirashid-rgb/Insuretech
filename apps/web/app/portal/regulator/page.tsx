'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';

interface I { insurer: string; code: string; policiesInForce: number; grossWrittenPremiumPaisa: number; claimsIntimated: number; claimsOutstanding: number; settlementRatio: number | null; avgSettlementHours: number | null; complaints: number; complaintsResolved: number }

/** Read-only market statistics for the regulator: aggregates only, no individual records. */
export default function Regulator() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [rows, setRows] = useState<I[]>([]); const [note, setNote] = useState(''); const [err, setErr] = useState('');
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  useEffect(() => { if (t) void api<{ insurers: I[]; note: string }>('/v1/regulator/stats', { token: t }).then((r) => { setRows(r.insurers); setNote(r.note); }).catch((e) => setErr(e instanceof ApiError ? e.message : 'Network error')); }, [t]);
  if (!session) return null;
  return (
    <>
      <h1>Market statistics (read-only)</h1>{err && <p className="err" role="alert">{err}</p>}
      <section className="card"><table><thead><tr><th>Insurer</th><th>In force</th><th>Premium</th><th>Claims</th><th>Outstanding</th><th>Settlement ratio</th><th>Avg TAT (h)</th><th>Complaints (resolved)</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.code} data-testid="insurer-row"><td>{r.insurer}</td><td>{r.policiesInForce}</td><td>{formatTaka(r.grossWrittenPremiumPaisa)}</td><td>{r.claimsIntimated}</td><td>{r.claimsOutstanding}</td>
          <td>{r.settlementRatio === null ? '—' : `${Math.round(r.settlementRatio * 100)}%`}</td><td>{r.avgSettlementHours === null ? '—' : r.avgSettlementHours.toFixed(1)}</td><td>{r.complaints} ({r.complaintsResolved})</td></tr>)}</tbody></table>
        <p className="muted">{note}</p></section>
    </>
  );
}
