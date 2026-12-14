// Light latency smoke test: p50/p95 for the quote and claim-queue endpoints. Needs the API running with DEMO_MODE.
const API = process.env.API || 'http://localhost:4000';
const N = Number(process.env.N || 60);
async function login(mobile) {
  const o = await fetch(API + '/v1/auth/otp/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mobile }) });
  if (!o.ok) throw new Error('otp ' + o.status);
  const v = await fetch(API + '/v1/auth/otp/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mobile, code: '123456' }) });
  return { Authorization: 'Bearer ' + (await v.json()).accessToken, 'content-type': 'application/json' };
}
const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
async function measure(name, fn, budget) {
  const t = []; for (let i = 0; i < N; i++) { const s = performance.now(); const r = await fn(); if (!r.ok) throw new Error(name + ' ' + r.status); await r.arrayBuffer(); t.push(performance.now() - s); }
  const p95 = pct(t, 0.95); const ok = p95 <= budget;
  console.log(`${ok ? '✓' : '✗'} ${name}: p50 ${pct(t, 0.5).toFixed(0)} ms, p95 ${p95.toFixed(0)} ms (budget ${budget} ms)`); return ok;
}
(async () => {
  const cust = await login('+8801700000019'), officer = await login('+8801700000005');
  const r = [
    await measure('POST /v1/catalog/quotes (health)', () => fetch(API + '/v1/catalog/quotes', { method: 'POST', headers: cust, body: JSON.stringify({ line: 'HEALTH', input: { age: 35, plan: 'SILVER' } }) }), 1000),
    await measure('GET /v1/tenant/claims (officer queue)', () => fetch(API + '/v1/tenant/claims', { headers: officer }), 500),
    await measure('GET /v1/me/policies (customer)', () => fetch(API + '/v1/me/policies', { headers: cust }), 500),
  ];
  process.exitCode = r.every(Boolean) ? 0 : 1;
})();
