'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';
import { Stat, Status } from '@/components/ui';

interface Row { id: string; entityType: string; entityId: string; legacyRef: string | null; status: string; attempts: number; lastError: string | null }
interface Rec { checked: number; mismatches: number; rows: { policyNumber: string; legacyRef: string; shadowPremium?: number; legacyPremium?: number; match: boolean }[] }

/** Sync status between Rokkhok's shadow records and the insurer's own (legacy) core. */
export default function Legacy() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [st, setSt] = useState<{ coreMode: string; counts: Record<string, number>; rows: Row[] } | null>(null); const [rec, setRec] = useState<Rec | null>(null);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (!t) return; try { setSt(await api('/v1/tenant/legacy/sync', { token: t })); } catch (e) { fail(e); } }, [t]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const act = (p: string, ok: string) => { setErr(''); void api(`/v1/tenant/legacy/${p}`, { method: 'POST', body: {}, token: t }).then((r) => { setMsg(`${ok} ${p === 'reconcile' ? '' : JSON.stringify(r)}`); if (p === 'reconcile') setRec(r as Rec); return load(); }).catch(fail); };
  return (
    <>
      <h1>Core system sync</h1>
      {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      {st && <section className="card"><h2>Mode: <span className="chip" data-testid="core-mode">{st.coreMode === 'LEGACY' ? 'Insurer legacy core is the system of record' : 'Rokkhok is the system of record'}</span></h2>
        <div className="stats" data-testid="sync-counts"><Stat label="Synced" value={st.counts.SYNCED ?? 0} /><Stat label="Pending" value={st.counts.PENDING ?? 0} /><Stat label="Failed" value={st.counts.FAILED ?? 0} tone={st.counts.FAILED ? 'bad' : ''} /></div>
        <div className="row"><button onClick={() => act('drain', 'Drained:')}>Sync now</button><button data-testid="retry" onClick={() => act('retry', 'Retried:')}>Retry failed</button><button data-testid="reconcile" onClick={() => act('reconcile', 'Reconciled.')}>Reconcile</button></div>
        <table><thead><tr><th>Type</th><th>Rokkhok ID</th><th>Legacy ref</th><th>Status</th><th>Attempts</th><th>Last error</th></tr></thead>
          <tbody>{st.rows.map((r) => <tr key={r.id} data-testid="sync-row"><td>{r.entityType}</td><td className="muted">{r.entityId.slice(0, 8)}</td><td>{r.legacyRef ?? '—'}</td><td><Status v={r.status} /></td><td>{r.attempts}</td><td className="muted">{r.lastError ?? ''}</td></tr>)}</tbody></table>
      </section>}
      {rec && <section className="card" data-testid="recon"><h2>Reconciliation: {rec.checked} checked, {rec.mismatches} mismatch(es)</h2>
        <table><tbody>{rec.rows.map((r) => <tr key={r.legacyRef}><td>{r.policyNumber}</td><td>{r.legacyRef}</td><td>Tk {r.shadowPremium} vs Tk {r.legacyPremium}</td><td><Status v={r.match ? 'MATCH' : 'MISMATCH'} /></td></tr>)}</tbody></table></section>}
    </>
  );
}
