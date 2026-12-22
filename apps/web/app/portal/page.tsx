'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Session } from '@/lib/api';
import { useApp } from '@/lib/session';

const NAV: Record<string, string[]> = {
  customer: ['My policies', 'Buy insurance', 'Claims', 'Family & nominees', 'Complaints'],
  insurer: ['Products', 'Underwriting', 'Policies', 'Claims', 'Complaints & fraud', 'Finance', 'Ledger', 'AI staff', 'Dashboard', 'Renewals', 'Core sync'],
  agent: ['Assisted sales', 'Commissions'],
  partner: ['Eligibility', 'Pre-authorisation', 'Claims', 'Estimates', 'Surveys'],
  corporate: ['Employees', 'Group policy', 'E-cards'],
  regulator: ['Market statistics', 'Book check'],
  admin: ['Tenants', 'Partners', 'Adapters', 'Demo Director', 'Audit'],
};
interface Policyholder { id: string; insurerCustomerNo: string; ucid: string; fullName: string }

export default function Portal() {
  const { session, setSession, ready, t, locale } = useApp();
  const router = useRouter();
  const [rows, setRows] = useState<Policyholder[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);

  const active = session?.memberships.find((m) => m.id === session.activeMembershipId);
  const load = useCallback(async () => {
    if (!session || !active?.tenantId || active.portal !== 'insurer') { setRows(null); return; }
    try { setRows(await api<Policyholder[]>('/v1/tenant/policyholders', { token: session.accessToken })); setError(''); }
    catch (e) { setRows(null); setError(e instanceof ApiError ? `${e.status}: ${e.message}` : 'Network error'); }
  }, [session, active?.tenantId, active?.portal]);
  useEffect(() => { void load(); }, [load]);

  if (!session || !active) return null;
  const switchTo = async (id: string) => setSession(await api<Session>('/v1/auth/switch', { body: { membershipId: id }, token: session.accessToken }));
  const logout = async () => { try { await api('/v1/auth/logout', { method: 'POST', body: {}, token: session.accessToken }); } finally { setSession(null); router.replace('/login'); } };

  return (
    <>
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h1>{t('welcome')}, {session.user.name}</h1>
            <div className="muted">{t('organization')}: {active.organizationName} ({active.organizationType})</div>
            <div>{t('roles')}: {active.roles.map((r) => <span className="chip" key={r}>{r}</span>)}</div>
            <div className="muted">{t('portal')}: <strong>{active.portal}</strong></div>
          </div>
          <button onClick={() => void logout()}>{t('logout')}</button>
        </div>
        {session.memberships.length > 1 && (
          <div className="row" style={{ marginTop: '.75rem' }}>
            <label htmlFor="ctx" style={{ margin: 0 }}>{t('organization')}</label>
            <select id="ctx" value={active.id} onChange={(e) => void switchTo(e.target.value)}>
              {session.memberships.map((m) => <option key={m.id} value={m.id}>{m.organizationName} — {m.roles.join(', ')}</option>)}
            </select>
          </div>
        )}
      </section>

      <section className="card">
        <nav className="side" aria-label="Portal navigation">
          {(NAV[active.portal] ?? []).map((n) => (
            n === 'Claims' && active.portal === 'insurer' ? <Link key={n} href="/portal/claims" className="navlink">{n}</Link>
              : n === 'Finance' ? <Link key={n} href="/portal/claims" className="navlink">{n}</Link>
              : n === 'Pre-authorisation' ? <Link key={n} href="/portal/hospital" className="navlink">{n}</Link>
              : n === 'Ledger' ? <Link key={n} href="/portal/ledger" className="navlink">{n}</Link>
              : n === 'AI staff' ? <Link key={n} href="/portal/agents" className="navlink">{n}</Link>
              : n === 'Book check' ? <Link key={n} href="/books/ALPHA" className="navlink">{n}</Link>
              : n === 'Products' ? <Link key={n} href="/portal/products" className="navlink">{n}</Link>
              : n === 'Employees' ? <Link key={n} href="/portal/group" className="navlink">{n}</Link>
              : n === 'My policies' ? <Link key={n} href="/policies" className="navlink">{n}</Link>
              : n === 'Claims' && active.portal === 'customer' ? <Link key={n} href="/claims" className="navlink">{n}</Link>
              : n === 'Complaints' && active.portal === 'customer' ? <Link key={n} href="/claims" className="navlink">{n}</Link>
              : n === 'Complaints & fraud' ? <Link key={n} href="/portal/complaints" className="navlink">{n}</Link>
              : (n === 'Estimates' || n === 'Surveys') ? <Link key={n} href="/portal/partner" className="navlink">{n}</Link>
              : n === 'Core sync' ? <Link key={n} href="/portal/legacy" className="navlink">{n}</Link>
              : n === 'Demo Director' ? <Link key={n} href="/portal/demo" className="navlink">{n}</Link>
              : n === 'Dashboard' ? <Link key={n} href="/portal/dashboard" className="navlink">{n}</Link>
              : n === 'Renewals' ? <Link key={n} href="/portal/renewals" className="navlink">{n}</Link>
              : (n === 'Assisted sales' || n === 'Commissions') ? <Link key={n} href="/portal/distribution" className="navlink">{n}</Link>
              : n === 'Market statistics' ? <Link key={n} href="/portal/regulator" className="navlink">{n}</Link>
              : n === 'Buy insurance' ? <Link key={n} href="/shop" className="navlink">{n}</Link>
              : <span key={n} title={t('comingSoon')}>{n}</span>
          ))}
        </nav>
        <p className="muted">{t('comingSoon')}</p>
      </section>

      {active.portal === 'insurer' && (
        <section className="card">
          <h2>{locale === 'bn' ? 'পলিসিধারী (শুধু আপনার প্রতিষ্ঠান)' : 'Policyholders (your insurer only)'}</h2>
          {error && <p className="err" role="alert">{error}</p>}
          {rows && (
            <table>
              <thead><tr><th>Customer no.</th><th>UCID</th><th>Name</th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.id}><td>{r.insurerCustomerNo}</td><td>{r.ucid}</td><td>{r.fullName}</td></tr>)}</tbody>
            </table>
          )}
          <p className="muted">Row-level security guarantees other insurers’ customers never appear here.</p>
        </section>
      )}
    </>
  );
}
