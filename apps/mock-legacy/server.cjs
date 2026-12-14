/**
 * Mock legacy core for "Insurer B". It stands in for the policy-administration system an insurer already runs.
 * Deliberately different from Rokkhok's model: its own policy numbers, flat records, a shared-secret header, and
 * an idempotency key for safe retries. In-memory and synthetic. Failure injection supports retry demos.
 */
const http = require('node:http');
const SECRET = process.env.LEGACY_CORE_SECRET || 'legacy-demo-secret';

function createLegacyCore() {
  const state = { policies: new Map(), claims: new Map(), idem: new Map(), failNext: 0, seq: { p: 0, c: 0 }, requests: 0 };
  const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const read = (req) => new Promise((resolve) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve(null); } }); });

  const server = http.createServer(async (req, res) => {
    state.requests++;
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') return send(res, 200, { ok: true });
    if (req.headers['x-legacy-secret'] !== SECRET) return send(res, 401, { error: 'BAD_SECRET' });
    // Admin helpers (demo only)
    if (req.method === 'POST' && url.pathname === '/admin/fail-next') { const b = (await read(req)) || {}; state.failNext = Number(b.count) || 1; return send(res, 200, { failNext: state.failNext }); }
    if (req.method === 'POST' && url.pathname === '/admin/reset') { state.policies.clear(); state.claims.clear(); state.idem.clear(); state.failNext = 0; state.seq = { p: 0, c: 0 }; return send(res, 200, { reset: true }); }
    if (req.method === 'GET' && url.pathname === '/admin/stats') return send(res, 200, { policies: state.policies.size, claims: state.claims.size, requests: state.requests });
    // Simulated outage: the next N business calls fail with 503.
    if (state.failNext > 0 && url.pathname !== '/health') { state.failNext--; return send(res, 503, { error: 'LEGACY_UNAVAILABLE' }); }

    const idem = req.headers['idempotency-key'];
    if (req.method === 'POST' && idem && state.idem.has(idem)) return send(res, 200, { ...state.idem.get(idem), replayed: true });

    if (req.method === 'POST' && url.pathname === '/policies') {
      const b = await read(req); if (!b || !b.externalRef || b.premium === undefined) return send(res, 400, { error: 'BAD_REQUEST' });
      const dup = [...state.policies.values()].find((p) => p.externalRef === b.externalRef);
      if (dup) return send(res, 200, { ...dup, replayed: true });
      const no = `LEG-${String(++state.seq.p).padStart(6, '0')}`;
      const rec = { policyNo: no, externalRef: b.externalRef, productCode: b.productCode, holderName: b.holderName, premium: b.premium, sumAssured: b.sumAssured ?? null, status: 'ACTIVE', startDate: b.startDate, endDate: b.endDate };
      state.policies.set(no, rec); if (idem) state.idem.set(idem, rec);
      return send(res, 201, rec);
    }
    if (req.method === 'GET' && url.pathname.startsWith('/policies/')) {
      const p = state.policies.get(url.pathname.split('/')[2]); return p ? send(res, 200, p) : send(res, 404, { error: 'NOT_FOUND' });
    }
    if (req.method === 'POST' && url.pathname === '/claims') {
      const b = await read(req); if (!b || !b.externalRef || !b.policyNo) return send(res, 400, { error: 'BAD_REQUEST' });
      if (!state.policies.has(b.policyNo)) return send(res, 422, { error: 'UNKNOWN_POLICY' });
      const dup = [...state.claims.values()].find((c) => c.externalRef === b.externalRef);
      if (dup) return send(res, 200, { ...dup, replayed: true });
      const no = `LGC-${String(++state.seq.c).padStart(6, '0')}`;
      const rec = { claimNo: no, externalRef: b.externalRef, policyNo: b.policyNo, kind: b.kind, amount: b.amount ?? 0, status: 'REGISTERED', lossDate: b.lossDate };
      state.claims.set(no, rec); if (idem) state.idem.set(idem, rec);
      return send(res, 201, rec);
    }
    if (req.method === 'GET' && url.pathname.startsWith('/claims/')) {
      const c = state.claims.get(url.pathname.split('/')[2]); return c ? send(res, 200, c) : send(res, 404, { error: 'NOT_FOUND' });
    }
    return send(res, 404, { error: 'NOT_FOUND' });
  });
  return { server, state };
}

module.exports = { createLegacyCore };
if (require.main === module) {
  const port = Number(process.env.LEGACY_PORT || 4100);
  createLegacyCore().server.listen(port, () => console.log(`mock-legacy core listening on ${port}`));
}
