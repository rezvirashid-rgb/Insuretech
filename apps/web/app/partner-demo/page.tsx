'use client';
import { useState } from 'react';
import { API_URL } from '@/lib/api';
import { words } from '@/components/ui';

/** A tiny "wallet app" that sells health cover only through the public partner API (x-api-key). Sandbox, synthetic. */
export default function PartnerDemo() {
  const [key, setKey] = useState(''); const [log, setLog] = useState<string[]>([]); const [err, setErr] = useState('');
  const [policy, setPolicy] = useState<{ number?: string; status?: string } | null>(null); const [busy, setBusy] = useState(false);
  const add = (s: string) => setLog((l) => [...l, s]);
  const call = async (path: string, method: string, body?: unknown, k = key) => {
    const r = await fetch(`${API_URL}${path}`, { method, headers: { 'content-type': 'application/json', 'x-api-key': k }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.message ?? `HTTP ${r.status}`); return j;
  };
  async function buy() {
    setBusy(true); setErr(''); setLog([]); setPolicy(null);
    try {
      const sb = await fetch(`${API_URL}/v1/demo/partner-key`, { method: 'POST' }).then((r) => r.json());
      setKey(sb.apiKey); add('1. Sandbox API key obtained');
      const quotes = await call('/partner/v1/quotes', 'POST', { line: 'HEALTH', input: { age: 30, plan: 'BRONZE' } }, sb.apiKey);
      const q = quotes.find((x: any) => x.productCode === 'FAMILY_HEALTH_SHIELD'); add(`2. Quote: Tk ${(Number(q.premium?.total ?? 0) / 100).toLocaleString()}`);
      const b = await call('/partner/v1/policies', 'POST', { quoteId: q.quoteId, customer: { fullName: 'Wallet Customer', mobile: '+8801799900044', nid: '1990123456789', dob: '1996-02-02' }, insured: { members: [{ name: 'Wallet Customer' }] }, consentAccepted: true }, sb.apiKey);
      add(`3. Policy proposed (${b.status}); payment ref ${b.payment.providerRef}`);
      await fetch(`${API_URL}/v1/demo/payments/${b.payment.providerRef}/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); add('4. Paid from wallet (sandbox)');
      const p = await call(`/partner/v1/policies/${b.policyId}`, 'GET', undefined, sb.apiKey); setPolicy(p); add(`5. Policy ${p.number} is ${p.status}`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <section className="card" style={{ maxWidth: 600, margin: '1rem auto' }}>
      <h1>Demo Wallet <span className="chip warn">Sandbox</span></h1>
      <p className="muted">Embedded insurance: this page only talks to the public partner API. Synthetic data.</p>
      <button className="primary" disabled={busy} data-testid="buy" onClick={() => void buy()}>Buy family health cover</button>
      {err && <p className="err" role="alert">{err}</p>}
      <ol data-testid="partner-log">{log.map((l) => <li key={l}>{l}</li>)}</ol>
      {policy && <p data-testid="partner-policy" role="status">Policy {policy.number}: {words(policy.status ?? '')}</p>}
    </section>
  );
}
