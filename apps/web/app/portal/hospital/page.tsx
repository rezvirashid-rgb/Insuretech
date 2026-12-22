'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';
import { BillReader } from './bill-reader';

interface Elig { memberName: string; policyNumber: string; insurer: string; eligible: boolean; insurance: { benefitBalance: { financial: { remaining: number }[] }[] }[]; checks: { waitingDays: number; waitingPeriodOver: boolean } }
interface PA { id: string; status: string; diagnosis: string; estimatePaisa: number; approvedPaisa: number; memberName: string }
interface Cl { id: string; claimNo: string; status: string; claimedPaisa: number; approvedPaisa: number; paymentStatus: string | null }

export default function Hospital() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [token, setToken] = useState(''); const [elig, setElig] = useState<Elig | null>(null);
  const [dx, setDx] = useState('Appendicitis'); const [estimate, setEstimate] = useState('120000');
  const [pas, setPas] = useState<PA[]>([]); const [claims, setClaims] = useState<Cl[]>([]); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [reading, setReading] = useState<string | null>(null);
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (!t) return; try { setPas(await api<PA[]>('/v1/hospital/preauths', { token: t })); setClaims(await api<Cl[]>('/v1/hospital/claims', { token: t })); } catch (e) { fail(e); } }, [t]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const admission = new Date().toISOString().slice(0, 10);
  const req = () => { setErr(''); void api('/v1/hospital/preauths', { body: { ecardToken: token, diagnosis: dx, estimatePaisa: Math.round(Number(estimate) * 100), admissionDate: admission, services: [{ benefit: 'HOSPITALISATION', description: 'Surgery and stay', amountPaisa: Math.round(Number(estimate) * 100) }] }, token: t }).then(() => { setMsg('Pre-authorisation requested'); return load(); }).catch(fail); };
  const bill = (id: string, approved: number) => { setErr(''); void api(`/v1/hospital/preauths/${id}/final-bill`, { body: { lines: [{ benefit: 'HOSPITALISATION', description: 'Surgery and stay', amountPaisa: approved }] }, token: t }).then(() => { setMsg('Final bill submitted'); return load(); }).catch(fail); };
  return (
    <>
      <section className="card">
        <h1>Hospital desk</h1>
        <label htmlFor="card">Member e-card token (QR scan)</label>
        <div className="row"><input id="card" style={{ flex: 1 }} value={token} onChange={(e) => setToken(e.target.value.trim())} />
          <button className="primary" onClick={() => { setErr(''); setElig(null); void api<Elig>('/v1/hospital/eligibility', { body: { ecardToken: token }, token: t }).then(setElig).catch(fail); }}>Check eligibility</button></div>
        {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
        {elig && <div data-testid="elig"><p><strong>{elig.memberName}</strong> · {elig.insurer} · {elig.policyNumber} · <span className="chip">{elig.eligible ? 'ELIGIBLE' : 'NOT ELIGIBLE'}</span></p>
          <p className="muted">Remaining hospitalisation limit: {formatTaka(elig.insurance[0].benefitBalance[0].financial[0].remaining)}</p>
          {elig.eligible && <div className="row"><input aria-label="Diagnosis" value={dx} onChange={(e) => setDx(e.target.value)} /><input aria-label="Estimate (Tk)" value={estimate} onChange={(e) => setEstimate(e.target.value)} style={{ width: '9rem' }} /><button onClick={req}>Request pre-authorisation</button></div>}</div>}
      </section>
      <section className="card"><h2>Pre-authorisations</h2>
        <table><thead><tr><th>Member</th><th>Diagnosis</th><th>Estimate</th><th>Approved</th><th>Status</th><th /></tr></thead>
          <tbody>{pas.map((p) => <tr key={p.id} data-testid="pa-row"><td>{p.memberName}</td><td>{p.diagnosis}</td><td>{formatTaka(p.estimatePaisa)}</td><td>{formatTaka(p.approvedPaisa)}</td><td>{p.status}</td>
            <td>{['APPROVED', 'PARTIALLY_APPROVED'].includes(p.status) && <div className="row"><button data-testid="final-bill" onClick={() => bill(p.id, p.approvedPaisa)}>Submit final bill</button><button data-testid="open-reader" onClick={() => setReading(p.id)}>Read bill with AI</button></div>}</td></tr>)}</tbody></table>
        <button onClick={() => void load()}>Refresh</button>
      </section>
      {reading && <BillReader key={reading} preAuthId={reading} token={t} onClose={() => setReading(null)} onDone={() => { setReading(null); setMsg('Final bill submitted'); void load(); }} />}
      <section className="card"><h2>Claims and payment status</h2>
        <table><thead><tr><th>Claim</th><th>Claimed</th><th>Approved</th><th>Status</th><th>Payment</th></tr></thead>
          <tbody>{claims.map((c) => <tr key={c.id} data-testid="claim-row"><td>{c.claimNo}</td><td>{formatTaka(c.claimedPaisa)}</td><td>{formatTaka(c.approvedPaisa)}</td><td>{c.status}</td><td>{c.paymentStatus ?? '—'}</td></tr>)}</tbody></table>
      </section>
    </>
  );
}
