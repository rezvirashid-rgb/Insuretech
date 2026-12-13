'use client';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';

export default function Buy() {
  const { quoteId } = useParams<{ quoteId: string }>();
  const { session, ready, locale } = useApp();
  const router = useRouter();
  const [nid, setNid] = useState(''); const [dob, setDob] = useState('1990-05-01');
  const [nom, setNom] = useState({ name: '', relation: 'SPOUSE', dob: '', appointeeName: '' });
  const [consent, setConsent] = useState(false); const [provider, setProvider] = useState('BKASH');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  if (!session) return null;
  const bn = locale === 'bn';
  const go = async () => {
    setErr(''); setBusy(true);
    try {
      const nominees = nom.name ? [{ name: nom.name, relation: nom.relation, sharePct: 100, ...(nom.dob ? { dob: nom.dob } : {}), ...(nom.appointeeName ? { appointeeName: nom.appointeeName } : {}) }] : [];
      const p = await api<{ id: string; status: string }>('/v1/me/proposals', { body: { quoteId, nid, dob, insured: {}, nominees, consentAccepted: consent }, token: session.accessToken });
      if (p.status !== 'PAYMENT_PENDING') { router.push('/policies'); return; }
      const i = await api<{ redirectUrl: string }>(`/v1/me/policies/${p.id}/pay`, { body: { provider }, token: session.accessToken });
      router.push(i.redirectUrl);
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Network error'); } finally { setBusy(false); }
  };
  return (
    <section className="card">
      <h1>{bn ? 'আবেদন ও পেমেন্ট' : 'Proposal and payment'}</h1>
      <label htmlFor="nid">NID (10/13/17 digits)</label><input id="nid" value={nid} onChange={(e) => setNid(e.target.value)} inputMode="numeric" />
      <label htmlFor="dob">Date of birth</label><input id="dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} />
      <h2 style={{ marginTop: '1rem' }}>Nominee (optional for health/motor, required for life)</h2>
      <div className="grid">
        <div><label htmlFor="nn">Name</label><input id="nn" value={nom.name} onChange={(e) => setNom({ ...nom, name: e.target.value })} /></div>
        <div><label htmlFor="nd">Date of birth</label><input id="nd" type="date" value={nom.dob} onChange={(e) => setNom({ ...nom, dob: e.target.value })} /></div>
        <div><label htmlFor="na">Appointee (if minor)</label><input id="na" value={nom.appointeeName} onChange={(e) => setNom({ ...nom, appointeeName: e.target.value })} /></div>
      </div>
      <label htmlFor="prov">Pay with</label>
      <select id="prov" value={provider} onChange={(e) => setProvider(e.target.value)}><option>BKASH</option><option>NAGAD</option><option>SSLCOMMERZ</option></select>
      <label style={{ display: 'flex', gap: '.5rem', alignItems: 'center', marginTop: '.8rem' }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={consent} onChange={(e) => setConsent(e.target.checked)} id="consent" />
        {bn ? 'আমি পলিসি ইস্যুর জন্য আমার তথ্য বীমা কোম্পানিকে দেওয়ায় সম্মত।' : 'I consent to sharing my details with the insurer to issue this policy.'}
      </label>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row" style={{ marginTop: '.8rem' }}><button className="primary" disabled={busy} onClick={() => void go()}>{bn ? 'এগিয়ে যান' : 'Continue to payment'}</button></div>
      <p className="muted">Sandbox: NID ending 0000 simulates an e-KYC mismatch. No real money moves.</p>
    </section>
  );
}
