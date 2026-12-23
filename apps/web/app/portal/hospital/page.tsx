'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { Talk } from '@/components/Talk';
import { useApp } from '@/lib/session';
import { BillReader } from './bill-reader';
import { Status } from '@/components/ui';

interface Adm { id: string; externalRef: string; memberName: string; reason: string; admittedAt: string; status: string; claimNo: string | null }
interface Letter { id: string; claimNo: string; body: string; bodyBn: string; sentAt: string }
interface Elig { memberName: string; policyNumber: string; insurer: string; eligible: boolean; insurance: { benefitBalance: { financial: { remaining: number }[] }[] }[]; checks: { waitingDays: number; waitingPeriodOver: boolean } }
interface PA { id: string; status: string; diagnosis: string; estimatePaisa: number; approvedPaisa: number; memberName: string }
interface Cl { id: string; claimNo: string; status: string; claimedPaisa: number; approvedPaisa: number; paymentStatus: string | null }

export default function Hospital() {
  const { session, ready, locale } = useApp(); const bn = locale === 'bn'; const [adms, setAdms] = useState<Adm[]>([]); const [letters, setLetters] = useState<Letter[]>([]);
  const router = useRouter();
  const [token, setToken] = useState(''); const [elig, setElig] = useState<Elig | null>(null);
  const [dx, setDx] = useState('Appendicitis'); const [estimate, setEstimate] = useState('120000');
  const [pas, setPas] = useState<PA[]>([]); const [claims, setClaims] = useState<Cl[]>([]); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [reading, setReading] = useState<string | null>(null);
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (!t) return; try { setPas(await api<PA[]>('/v1/hospital/preauths', { token: t })); setClaims(await api<Cl[]>('/v1/hospital/claims', { token: t })); setAdms(await api<Adm[]>('/v1/hospital/admissions', { token: t })); setLetters(await api<Letter[]>('/v1/hospital/letters', { token: t })); } catch (e) { fail(e); } }, [t]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const admission = new Date().toISOString().slice(0, 10);
  const req = () => { setErr(''); void api('/v1/hospital/preauths', { body: { ecardToken: token, diagnosis: dx, estimatePaisa: Math.round(Number(estimate) * 100), admissionDate: admission, services: [{ benefit: 'HOSPITALISATION', description: 'Surgery and stay', amountPaisa: Math.round(Number(estimate) * 100) }] }, token: t }).then(() => { setMsg('Pre-authorisation requested'); return load(); }).catch(fail); };
  const bill = (id: string, approved: number) => { setErr(''); void api(`/v1/hospital/preauths/${id}/final-bill`, { body: { lines: [{ benefit: 'HOSPITALISATION', description: 'Surgery and stay', amountPaisa: approved }] }, token: t }).then(() => { setMsg('Final bill submitted'); return load(); }).catch(fail); };
  const admit = () => { setErr(''); void api<{ status: string; claimNo: string | null }>('/v1/hospital/admissions', { body: { ecardToken: token, externalRef: `ADM-${Date.now()}`, reason: dx }, token: t }).then((r) => { setMsg(r.claimNo ? `Admission sent. Claim ${r.claimNo} is open; the patient only has to confirm.` : 'Admission sent. The insurer will open the claim by hand.'); return load(); }).catch(fail); };
  return (
    <>
      <section className="card">
        <h1>Hospital desk</h1>
        <label htmlFor="card">Member e-card token (QR scan)</label>
        <div className="row"><input id="card" style={{ flex: 1 }} value={token} onChange={(e) => setToken(e.target.value.trim())} />
          <button className="primary" onClick={() => { setErr(''); setElig(null); void api<Elig>('/v1/hospital/eligibility', { body: { ecardToken: token }, token: t }).then(setElig).catch(fail); }}>Check eligibility</button></div>
        {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
        {elig && <div data-testid="elig"><p><strong>{elig.memberName}</strong> · {elig.insurer} · {elig.policyNumber} · <Status v={elig.eligible ? 'ELIGIBLE' : 'NOT ELIGIBLE'} /></p>
          <p className="muted">Remaining hospitalisation limit: {formatTaka(elig.insurance[0].benefitBalance[0].financial[0].remaining)}</p>
          {elig.eligible && <div className="row"><input aria-label="Diagnosis" value={dx} onChange={(e) => setDx(e.target.value)} /><input aria-label="Estimate (Tk)" value={estimate} onChange={(e) => setEstimate(e.target.value)} style={{ width: '9rem' }} /><button onClick={req}>Request pre-authorisation</button><button data-testid="admit" onClick={admit}>Tell the insurer: patient admitted</button></div>}</div>}
      </section>
      <section className="card"><h2>Pre-authorisations</h2>
        <table><thead><tr><th>Member</th><th>Diagnosis</th><th>Estimate</th><th>Approved</th><th>Status</th><th /></tr></thead>
          <tbody>{pas.map((p) => <tr key={p.id} data-testid="pa-row"><td>{p.memberName}</td><td>{p.diagnosis}</td><td>{formatTaka(p.estimatePaisa)}</td><td>{formatTaka(p.approvedPaisa)}</td><td><Status v={p.status} /></td>
            <td>{['APPROVED', 'PARTIALLY_APPROVED'].includes(p.status) && <div className="row"><button data-testid="final-bill" onClick={() => bill(p.id, p.approvedPaisa)}>Submit final bill</button><button data-testid="open-reader" onClick={() => setReading(p.id)}>Read bill with AI</button></div>}</td></tr>)}</tbody></table>
        <button onClick={() => void load()}>Refresh</button>
      </section>
      {reading && <BillReader key={reading} preAuthId={reading} token={t} onClose={() => setReading(null)} onDone={() => { setReading(null); setMsg('Final bill submitted'); void load(); }} />}
      {adms.length > 0 && <section className="card"><h2>Admissions</h2><div className="scroll"><table><thead><tr><th>Reference</th><th>Patient</th><th>Reason</th><th>Admitted</th><th>Claim</th></tr></thead><tbody>{adms.map((a) => <tr key={a.id} data-testid="admission-row"><td>{a.externalRef}</td><td>{a.memberName}</td><td>{a.reason}</td><td>{a.admittedAt.slice(0, 10)}</td><td>{a.claimNo ?? 'Waiting for the insurer'}</td></tr>)}</tbody></table></div></section>}
      {letters.length > 0 && <section className="card"><h2>Letters from insurers</h2>{letters.map((l) => <details key={l.id} data-testid="letter"><summary>{l.claimNo} · {l.sentAt.slice(0, 10)}</summary><p style={{ whiteSpace: 'pre-wrap' }}>{bn ? l.bodyBn : l.body}</p></details>)}</section>}
      <Talk agent="partner_desk" token={t} bn={bn} title={bn ? 'পার্টনার ডেস্ক' : 'Partner desk'} label="Ask the partner desk" hint={bn ? 'যেমন: আইসিইউ এর চুক্তির দাম কত?' : 'e.g. What is the agreed price for ICU?'} />
      <section className="card"><h2>Claims and payment status</h2>
        <table><thead><tr><th>Claim</th><th>Claimed</th><th>Approved</th><th>Status</th><th>Payment</th></tr></thead>
          <tbody>{claims.map((c) => <tr key={c.id} data-testid="claim-row"><td>{c.claimNo}</td><td>{formatTaka(c.claimedPaisa)}</td><td>{formatTaka(c.approvedPaisa)}</td><td><Status v={c.status} /></td><td>{c.paymentStatus ?? '—'}</td></tr>)}</tbody></table>
      </section>
    </>
  );
}
