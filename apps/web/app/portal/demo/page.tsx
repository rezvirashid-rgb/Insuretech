'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';

/** Demo Director: reset the synthetic world, move the business clock, get a sandbox partner key. */
export default function DemoDirector() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [clock, setClock] = useState('');
  const [days, setDays] = useState(30); const [busy, setBusy] = useState(false);
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const loadClock = () => api<{ now: string }>('/v1/demo/clock').then((c) => setClock(c.now)).catch(() => undefined);
  useEffect(() => { void loadClock(); }, []);
  if (!session) return null;
  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true); setErr(''); setMsg('');
    try { const r = await fn(); setMsg(`${label}: ${JSON.stringify(r)}`); await loadClock(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Network error'); } finally { setBusy(false); }
  };
  return (
    <>
      <h1>Demo Director</h1>
      <p className="muted">Sandbox only. All data is synthetic. Resetting wipes the demo world (the append-only audit log is kept) and seeds it again.</p>
      {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status" data-testid="demo-msg">{msg}</p>}
      <section className="card"><h2>World</h2>
        <button disabled={busy} data-testid="reset" onClick={() => { if (window.confirm('Wipe and re-seed the demo world? You will be signed out.')) void run('Reset', () => api('/v1/demo/reset', { method: 'POST', body: {} })).then(() => router.replace('/login')); }}>Reset world</button>
      </section>
      <section className="card"><h2>Business clock</h2>
        <p data-testid="clock">Business time: {clock || '…'}</p>
        <div className="row"><label htmlFor="days">Advance by days</label><input id="days" type="number" value={days} onChange={(e) => setDays(Number(e.target.value))} />
          <button disabled={busy} onClick={() => void run('Clock advanced', () => api('/v1/demo/clock/advance', { method: 'POST', body: { tenantId: null, days } }))}>Advance</button>
          <button disabled={busy} onClick={() => void run('Clock reset', () => api('/v1/demo/clock/reset', { method: 'POST', body: {} }))}>Back to today</button></div>
      </section>
      <section className="card"><h2>Embedded partner demo</h2>
        <p className="muted">The mini wallet app sells insurance through the partner API with its own sandbox key.</p>
        <a href="/partner-demo" className="navlink">Open the mini wallet app</a>
      </section>
    </>
  );
}
