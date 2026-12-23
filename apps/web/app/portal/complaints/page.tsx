'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';
import { Status, Words } from '@/components/ui';

interface Cp { id: string; category: string; description: string; status: string; level: number; slaDueAt: string }
interface Sig { id: string; code: string; severity: string; status: string; explanation: string; claim?: { claimNo: string } }

export default function ComplaintsAndFraud() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [cps, setCps] = useState<Cp[]>([]); const [sigs, setSigs] = useState<Sig[]>([]); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (!t) return; try { setCps(await api<Cp[]>('/v1/tenant/complaints', { token: t })); setSigs(await api<Sig[]>('/v1/tenant/fraud/queue', { token: t })); } catch (e) { fail(e); } }, [t]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const act = (id: string, a: string) => { setErr(''); void api(`/v1/tenant/complaints/${id}/${a}`, { method: 'POST', body: { note: a === 'resolve' ? 'Reviewed with the claims committee; customer informed.' : 'Actioned' }, token: t }).then(() => { setMsg(`Complaint ${a}d`); return load(); }).catch(fail); };
  return (
    <>
      <h1>Complaints and fraud signals</h1>
      {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      <section className="card"><h2>Complaints</h2>
        <button data-testid="escalate-overdue" onClick={() => void api('/v1/tenant/complaints/escalate-overdue', { method: 'POST', body: {}, token: t }).then(() => { setMsg('Overdue complaints escalated'); return load(); }).catch(fail)}>Escalate overdue</button>
        <table><thead><tr><th>Category</th><th>Complaint</th><th>Status</th><th>SLA due</th><th /></tr></thead><tbody>{cps.map((c) => <tr key={c.id} data-testid="complaint-row"><td><Words v={c.category} /></td><td>{c.description}</td><td><Status v={c.status}> · L{c.level}</Status></td><td>{c.slaDueAt.slice(0, 16).replace('T', ' ')}</td>
          <td className="row">{c.status === 'OPEN' && <button onClick={() => act(c.id, 'acknowledge')}>Acknowledge</button>}{!['RESOLVED', 'CLOSED'].includes(c.status) && <><button onClick={() => act(c.id, 'escalate')}>Escalate</button><button className="primary" data-testid="resolve" onClick={() => act(c.id, 'resolve')}>Resolve</button></>}</td></tr>)}</tbody></table>
      </section>
      <section className="card"><h2>Fraud signals (open)</h2><p className="muted">Signals never auto-reject. A HIGH signal needs a written override to approve.</p>
        <table><tbody>{sigs.map((s) => <tr key={s.id} data-testid="signal-row"><td>{s.claim?.claimNo}</td><td><Status v={s.severity} /></td><td>{s.code}</td><td>{s.explanation}</td></tr>)}</tbody></table>
      </section>
    </>
  );
}
