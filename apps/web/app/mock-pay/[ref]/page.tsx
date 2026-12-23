'use client';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';

/** Stands in for bKash/Nagad/SSLCOMMERZ hosted pages. Demo mode only: the API refuses this outside DEMO_MODE. */
export default function MockPay() {
  const { ref } = useParams<{ ref: string }>();
  const router = useRouter(); const { session } = useApp();
  const back = session?.memberships.find((m) => m.id === session.activeMembershipId)?.portal === 'corporate' ? '/portal/group' : '/policies';
  const [err, setErr] = useState('');
  const finish = async (status: 'SUCCESS' | 'FAILED') => {
    try { await api(`/v1/demo/payments/${ref}/complete`, { body: { status } }); router.push(back); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Network error'); }
  };
  return (
    <section className="card">
      <h1>Mock payment page · {ref.split('-')[0]}</h1>
      <p className="muted">Sandbox provider. Choose an outcome.</p>
      <div className="row"><button className="primary" onClick={() => void finish('SUCCESS')}>Pay (success)</button><button onClick={() => void finish('FAILED')}>Fail payment</button></div>
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}
