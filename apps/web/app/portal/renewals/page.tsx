'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';
import { Status, Words } from '@/components/ui';

interface Due { policyId: string; number: string; line: string; daysToExpiry: number; premiumPaisa: number; renewalPremiumPaisa: number | null; channel: string; risk: { score: number; band: string; factors: { code: string; text: string; points: number }[] } }

export default function Renewals() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [rows, setRows] = useState<Due[]>([]); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [days, setDays] = useState('45');
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (!t) return; try { setRows(await api<Due[]>(`/v1/tenant/renewals?days=${days}`, { token: t })); } catch (e) { fail(e); } }, [t, days]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const post = (path: string, ok: string) => { setErr(''); void api(`/v1/tenant/renewals/${path}`, { method: 'POST', body: {}, token: t }).then((r) => { setMsg(`${ok} ${JSON.stringify(r)}`); return load(); }).catch(fail); };
  return (
    <>
      <h1>Renewals and lapse risk</h1>
      {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      <section className="card"><div className="row"><label htmlFor="d">Due within (days)</label><input id="d" value={days} onChange={(e) => setDays(e.target.value)} style={{ width: '5rem' }} />
        <button onClick={() => void load()}>Refresh</button><button data-testid="reminders" onClick={() => post('run-reminders', 'Reminders:')}>Send reminders</button><button onClick={() => post('sweep-expired', 'Expired:')}>Mark expired</button></div>
        <table><thead><tr><th>Policy</th><th>Line</th><th>Days left</th><th>Premium</th><th>Renewal</th><th>Lapse risk</th><th /></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.policyId} data-testid="renewal-row"><td>{r.number}</td><td><Words v={r.line} /></td><td>{r.daysToExpiry}</td><td>{formatTaka(r.premiumPaisa)}</td><td>{r.renewalPremiumPaisa ? formatTaka(r.renewalPremiumPaisa) : '—'}</td>
            <td title={r.risk.factors.map((f) => `${f.text} (${f.points >= 0 ? '+' : ''}${f.points})`).join('\n')}><Status v={r.risk.band}> {r.risk.score}</Status> <span className="muted">{r.risk.factors.map((f) => f.code).join(', ')}</span></td>
            <td><button className="primary" data-testid="offer" onClick={() => post(`${r.policyId}/offer`, 'Offer created:')}>Send renewal offer</button></td></tr>)}</tbody></table>{rows.length === 0 && <p className="muted">Nothing is due in this period.</p>}
      </section>
    </>
  );
}
