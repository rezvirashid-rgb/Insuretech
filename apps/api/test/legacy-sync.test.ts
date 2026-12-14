import { INestApplication } from '@nestjs/common';
import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { OutboxService } from '../src/platform/outbox/outbox.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { mobileOf } from '../prisma/seed';

const require_ = createRequire(__filename);
const { createLegacyCore } = require_('../../mock-legacy/server.cjs');
const PORT = 4199;
let app: INestApplication; let http: ReturnType<typeof request>; let prisma: PrismaService; let outbox: OutboxService;
const legacy = createLegacyCore();
beforeAll(async () => {
  await new Promise<void>((r) => legacy.server.listen(PORT, r));
  process.env.LEGACY_CORE_URL = `http://localhost:${PORT}`;
  app = await createApp(); await app.init(); http = request(app.getHttpServer()); prisma = app.get(PrismaService); outbox = app.get(OutboxService);
  // Isolate from other files: forget their queued events and sync rows.
  await prisma.withSystem('t', async (tx) => { await tx.outboxEvent.updateMany({ where: { publishedAt: null }, data: { publishedAt: new Date() } }); await tx.legacySync.deleteMany({}); });
});
afterAll(async () => { delete process.env.LEGACY_CORE_URL; await app.close(); await new Promise((r) => legacy.server.close(r)); });
async function login(n: number) {
  const mobile = mobileOf(n);
  await prisma.withSystem('t', (tx) => tx.otpChallenge.deleteMany({ where: { mobile } }));
  await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
  const r = await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(200);
  return { Authorization: `Bearer ${r.body.accessToken}` };
}
const H = { 'x-legacy-secret': 'legacy-demo-secret', 'content-type': 'application/json' };
const ANWAR = 11, ALPHA_ADMIN = 2, RAHIMA = 19, KARIM = 20;

let lifePolicy: any;
describe('system of engagement: Insurer B keeps its own core', () => {
  it('a policy issued on the legacy-core insurer is queued, survives an outage with backoff, and is mapped on retry', async () => {
    legacy.state.policies.clear(); legacy.state.claims.clear(); legacy.state.idem.clear(); legacy.state.seq = { p: 0, c: 0 };
    const h = await login(RAHIMA);
    const q = (await http.post('/v1/catalog/quotes').set(h).send({ line: 'LIFE', input: { age: 30, sumAssured: 250000000, termYears: 20 } }).expect(200)).body.find((r: any) => r.productCode === 'TERM_LIFE_SECURE');
    const p = (await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', nominees: [{ name: 'Karim Uddin', relation: 'SPOUSE', sharePct: 100 }], consentAccepted: true }).expect(201)).body;
    const i = (await http.post(`/v1/me/policies/${p.id}/pay`).set(h).send({ provider: 'BKASH' }).expect(201)).body;
    legacy.state.failNext = 2; // the legacy core is down for the next two calls
    await http.post(`/v1/demo/payments/${i.providerRef}/complete`).send({}).expect(200);
    lifePolicy = (await http.get(`/v1/me/policies/${p.id}`).set(h).expect(200)).body;
    await outbox.dispatchPending();
    const admin = await login(ANWAR);
    let st = (await http.get('/v1/tenant/legacy/sync').set(admin).expect(200)).body;
    expect(st.coreMode).toBe('LEGACY'); expect(st.counts.PENDING).toBeGreaterThanOrEqual(1);
    const d1 = (await http.post('/v1/tenant/legacy/drain').set(admin).send({}).expect(200)).body;
    expect(d1.failed).toBeGreaterThanOrEqual(1);
    st = (await http.get('/v1/tenant/legacy/sync').set(admin).expect(200)).body;
    const row = st.rows.find((r: any) => r.entityId === p.id); expect(row.status).toBe('PENDING'); expect(row.lastError).toMatch(/503/); expect(row.attempts).toBe(1);
    // Backoff: an ordinary drain skips it, an operator retry does not.
    expect((await http.post('/v1/tenant/legacy/drain').set(admin).send({}).expect(200)).body.synced).toBe(0);
    legacy.state.failNext = 0;
    const r = (await http.post('/v1/tenant/legacy/retry').set(admin).send({}).expect(200)).body; expect(r.synced).toBeGreaterThanOrEqual(1);
    st = (await http.get('/v1/tenant/legacy/sync').set(admin).expect(200)).body;
    const done = st.rows.find((x: any) => x.entityId === p.id); expect(done.status).toBe('SYNCED'); expect(done.legacyRef).toMatch(/^LEG-\d{6}$/);
    expect(legacy.state.policies.size).toBe(1); // idempotent: retries did not create duplicates
  });
  it('a claim intimated on the shadow policy is pushed with the mapped legacy policy number', async () => {
    const h = await login(KARIM);
    const c = (await http.post('/v1/me/death-claims').set(h).send({ policyNumber: lifePolicy.number, nomineeName: 'Karim Uddin', deathDate: new Date(Date.now() + 3600_000).toISOString(), cause: 'Test', documents: ['DEATH_CERTIFICATE', 'NOMINEE_NID', 'CLAIM_FORM'] }).expect(201)).body;
    await outbox.dispatchPending();
    const admin = await login(ANWAR);
    await http.post('/v1/tenant/legacy/drain').set(admin).send({}).expect(200);
    const st = (await http.get('/v1/tenant/legacy/sync').set(admin).expect(200)).body;
    const row = st.rows.find((r: any) => r.entityId === c.id); expect(row.status).toBe('SYNCED'); expect(row.legacyRef).toMatch(/^LGC-/);
    const legacyClaim = [...legacy.state.claims.values()][0]; expect(legacyClaim.policyNo).toMatch(/^LEG-/); expect(legacyClaim.externalRef).toBe(c.id);
  });
  it('reconciliation detects drift between the shadow and the legacy record', async () => {
    const admin = await login(ANWAR);
    const ok = (await http.post('/v1/tenant/legacy/reconcile').set(admin).send({}).expect(200)).body; expect(ok.mismatches).toBe(0); expect(ok.checked).toBe(1);
    [...legacy.state.policies.values()][0].premium = 1; // someone edits the legacy record directly
    const bad = (await http.post('/v1/tenant/legacy/reconcile').set(admin).send({}).expect(200)).body; expect(bad.mismatches).toBe(1);
  });
  it('the native-core insurer is unaffected, and legacy sync is tenant-scoped', async () => {
    await http.get('/v1/tenant/legacy/sync').set(await login(ANWAR)).expect(200);
    const a = (await http.get('/v1/tenant/legacy/sync').set(await login(ALPHA_ADMIN)).expect(200)).body;
    expect(a.coreMode).toBe('NATIVE'); expect(a.rows).toEqual([]);
    expect(await fetch(`http://localhost:${PORT}/policies/LEG-000001`).then((r) => r.status)).toBe(401); // the core rejects callers without its secret
    expect((await fetch(`http://localhost:${PORT}/policies/LEG-000001`, { headers: H })).status).toBe(200);
  });
});
