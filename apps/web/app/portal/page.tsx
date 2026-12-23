'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Session } from '@/lib/api';
import { useApp } from '@/lib/session';

const NAV: Record<string, string[]> = {
  customer: ['My policies', 'Buy insurance', 'Claims', 'Family & nominees', 'Complaints'],
  insurer: ['Products', 'Underwriting', 'Policies', 'Claims', 'Complaints & fraud', 'Finance', 'Ledger', 'Billing & refunds', 'Staff inbox', 'Approval limits', 'AI staff', 'Dashboard', 'Renewals', 'Core sync'],
  agent: ['Assisted sales', 'Commissions'],
  partner: ['Eligibility', 'Pre-authorisation', 'Claims', 'Estimates', 'Surveys'],
  corporate: ['Employees', 'Group policy', 'E-cards'],
  regulator: ['Market statistics', 'Book check'],
  admin: ['Tenants', 'Partners', 'Adapters', 'Demo Director', 'Audit'],
};
/** Same list as the API: other roles would only get a refusal. */
const SEES_CUSTOMERS = ['INSURER_ADMIN', 'UNDERWRITER', 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'COMPLIANCE', 'EXECUTIVE'];
const HREF: Record<string, string> = {
  'Finance': '/portal/claims', 'Pre-authorisation': '/portal/hospital', 'Eligibility': '/portal/hospital', 'Ledger': '/portal/ledger', 'AI staff': '/portal/agents', 'Book check': '/books/ALPHA', 'Products': '/portal/products', 'Employees': '/portal/group', 'Group policy': '/portal/group',
  'My policies': '/policies', 'Complaints': '/claims', 'Complaints & fraud': '/portal/complaints', 'Estimates': '/portal/partner', 'Surveys': '/portal/partner', 'Core sync': '/portal/legacy', 'Demo Director': '/portal/demo', 'Dashboard': '/portal/dashboard', 'Renewals': '/portal/renewals',
  'Assisted sales': '/portal/distribution', 'Commissions': '/portal/distribution', 'Market statistics': '/portal/regulator', 'Buy insurance': '/shop', 'Billing & refunds': '/portal/billing', 'Staff inbox': '/portal/inbox', 'Approval limits': '/portal/authority', 'Underwriting': '/portal/underwriting',
};
const hrefOf = (n: string, portal: string): string | undefined => (n === 'Claims' ? ({ insurer: '/portal/claims', customer: '/claims' } as Record<string, string>)[portal] : HREF[n]);
interface Policyholder { id: string; insurerCustomerNo: string; ucid: string; fullName: string }

export default function Portal() {
  const { session, setSession, ready, t, locale } = useApp();
  const router = useRouter();
  const [rows, setRows] = useState<Policyholder[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);

  const active = session?.memberships.find((m) => m.id === session.activeMembershipId);
  const load = useCallback(async () => {
    if (!session || !active?.tenantId || active.portal !== 'insurer' || !active.roles.some((r) => SEES_CUSTOMERS.includes(r))) { setRows(null); return; }
    try { setRows(await api<Policyholder[]>('/v1/tenant/policyholders', { token: session.accessToken })); setError(''); }
    catch (e) { setRows(null); setError(e instanceof ApiError ? `${e.status}: ${e.message}` : 'Network error'); }
  }, [session, active]);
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
            hrefOf(n, active.portal) ? <Link key={n} href={hrefOf(n, active.portal)!} className="navlink">{n}</Link>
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
