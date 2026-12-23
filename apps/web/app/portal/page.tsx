'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Session } from '@/lib/api';
import { homeOf } from '@/lib/nav';
import { useApp } from '@/lib/session';
import { River, Status, words } from '@/components/ui';

/** Same list as the API: other roles would only get a refusal. */
const SEES_CUSTOMERS = ['INSURER_ADMIN', 'UNDERWRITER', 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'COMPLIANCE', 'EXECUTIVE'];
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
  const bn = locale === 'bn';
  const switchTo = async (id: string) => setSession(await api<Session>('/v1/auth/switch', { body: { membershipId: id }, token: session.accessToken }));

  return (
    <>
      <section className="hero"><River />
        <h1>{t('welcome')}, {session.user.name}</h1>
        {active.portal !== 'customer' && <p>{active.organizationName}</p>}
        <p>{active.roles.map((r) => <Status key={r} v={r} tone="" />)}</p>
        {session.memberships.length > 1 && (
          <div className="row" style={{ marginTop: '.9rem' }}>
            <label htmlFor="ctx">{t('organization')}</label>
            <select id="ctx" value={active.id} onChange={(e) => void switchTo(e.target.value)}>
              {session.memberships.map((m) => <option key={m.id} value={m.id}>{m.organizationName}: {m.roles.map((r) => words(r, bn)).join(', ')}</option>)}
            </select>
          </div>
        )}
      </section>

      <section className="card">
        <nav className="side" aria-label={bn ? 'পোর্টাল' : 'Portal navigation'}>
          {homeOf(active.portal, active.roles).flatMap((g) => g.items).sort((a, b) => Number(!a.href) - Number(!b.href)).map(({ icon: Icon, ...n }) => (
            n.href ? <Link key={n.en} href={n.href}><Icon className="icon" aria-hidden="true" />{bn ? n.bn : n.en}</Link>
              : <span key={n.en} className="soon" title={t('comingSoon')}><Icon className="icon" aria-hidden="true" /><span>{bn ? n.bn : n.en}<small style={{ display: 'block', fontWeight: 400 }}>{t('comingSoon')}</small></span></span>
          ))}
        </nav>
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
