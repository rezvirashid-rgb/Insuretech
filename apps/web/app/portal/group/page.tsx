'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';

interface Members { policy: { status: string; premiumPaisa: number }; members: { memberNo: string; name: string; age: number; ecardToken: string | null }[] }
const SAMPLE = 'member_no,name,age\n' + Array.from({ length: 10 }, (_, i) => `E${String(i + 1).padStart(3, '0')},Employee ${i + 1},${26 + i}`).join('\n');

export default function Group() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [csv, setCsv] = useState(SAMPLE); const [plan, setPlan] = useState('BASIC');
  const [gid, setGid] = useState(''); const [data, setData] = useState<Members | null>(null); const [err, setErr] = useState('');
  const token = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  if (!session) return null;
  const fail = (e: unknown) => setErr(e instanceof ApiError ? e.message : 'Network error');
  const refresh = (id: string) => api<Members>(`/v1/tenant/group-policies/${id}/members`, { token }).then(setData).catch(fail);
  return (
    <section className="card">
      <h1>Group health enrolment</h1>
      <label htmlFor="csv">Employees (CSV: member_no,name,age)</label>
      <textarea id="csv" rows={8} style={{ width: '100%', fontFamily: 'monospace' }} value={csv} onChange={(e) => setCsv(e.target.value)} />
      <div className="row" style={{ marginTop: '.5rem' }}>
        <select aria-label="Plan" value={plan} onChange={(e) => setPlan(e.target.value)}><option>BASIC</option><option>STANDARD</option><option>PREMIUM</option></select>
        <button className="primary" onClick={() => { setErr(''); void api<{ id: string }>('/v1/tenant/group-policies', { body: { csv, plan }, token }).then((g) => { setGid(g.id); return refresh(g.id); }).catch(fail); }}>Create group policy</button>
        {gid && data?.policy.status === 'PAYMENT_PENDING' && <button onClick={() => void api<{ redirectUrl: string }>(`/v1/tenant/group-policies/${gid}/pay`, { body: { provider: 'SSLCOMMERZ' }, token }).then((i) => router.push(i.redirectUrl)).catch(fail)}>Pay invoice</button>}
        {gid && <button onClick={() => void refresh(gid)}>Refresh</button>}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {data && <><p data-testid="group-status">Status: <strong>{data.policy.status}</strong> · {data.members.length} members</p>
        <table><thead><tr><th>No.</th><th>Name</th><th>Age</th><th>e-card</th></tr></thead><tbody>{data.members.map((m) => <tr key={m.memberNo}><td>{m.memberNo}</td><td>{m.name}</td><td>{m.age}</td><td>{m.ecardToken ?? '— after payment'}</td></tr>)}</tbody></table></>}
    </section>
  );
}
