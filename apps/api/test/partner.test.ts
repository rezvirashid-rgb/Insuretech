import { INestApplication } from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { OutboxService } from '../src/platform/outbox/outbox.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { signWebhook } from '../src/modules/partner/partner.service';
import { mobileOf } from '../prisma/seed';

let app: INestApplication; let http: ReturnType<typeof request>; let prisma: PrismaService; let outbox: OutboxService;
const received: { headers: Record<string, any>; body: string }[] = []; let respond = 200; let sink: Server;
beforeAll(async () => {
  sink = createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { received.push({ headers: req.headers, body: b }); res.writeHead(respond); res.end('ok'); }); });
  await new Promise<void>((r) => sink.listen(4198, r));
  app = await createApp(); await app.init(); http = request(app.getHttpServer()); prisma = app.get(PrismaService); outbox = app.get(OutboxService);
  await prisma.withSystem('t', (tx) => tx.outboxEvent.updateMany({ where: { publishedAt: null }, data: { publishedAt: new Date() } }));
});
afterAll(async () => { await app.close(); await new Promise((r) => sink.close(r)); });
async function login(n: number) {
  const mobile = mobileOf(n);
  await prisma.withSystem('t', (tx) => tx.otpChallenge.deleteMany({ where: { mobile } }));
  await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
  const r = await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(200);
  return { Authorization: `Bearer ${r.body.accessToken}` };
}
let key = '', secret = '', otherKey = '';
const k = () => ({ 'x-api-key': key });

describe('partner (embedded) API', () => {
  it('only the platform admin can create API clients; the key is shown once and stored hashed', async () => {
    await http.post('/v1/admin/api-clients').set(await login(20)).send({ name: 'x partner' }).expect(403);
    const admin = await login(1);
    const c = (await http.post('/v1/admin/api-clients').set(admin).send({ name: 'Demo MFS Wallet', webhookUrl: 'http://localhost:4198/hook' }).expect(201)).body;
    key = c.apiKey; secret = c.webhookSecret; expect(key).toMatch(/^rk_test_[0-9a-f]{8}_[0-9a-f]{32}$/);
    const o = (await http.post('/v1/admin/api-clients').set(admin).send({ name: 'Other Partner' }).expect(201)).body; otherKey = o.apiKey;
    const row = await prisma.withSystem('t', (tx) => tx.apiClient.findFirst({ where: { name: 'Demo MFS Wallet' } }));
    expect(JSON.stringify(row)).not.toContain(key.split('_')[3]); // no plaintext secret at rest
    expect((await http.get('/v1/admin/api-clients').set(admin).expect(200)).body[0]).not.toHaveProperty('keyHash');
  });
  it('rejects missing, malformed and wrong keys', async () => {
    await http.post('/partner/v1/quotes').send({ line: 'HEALTH', input: {} }).expect(401);
    await http.post('/partner/v1/quotes').set({ 'x-api-key': 'rk_test_zzzz' }).send({ line: 'HEALTH', input: {} }).expect(401);
    await http.post('/partner/v1/quotes').set({ 'x-api-key': key.slice(0, -1) + (key.endsWith('0') ? '1' : '0') }).send({ line: 'HEALTH', input: {} }).expect(401);
  });
  let policyId = '', ref = '';
  it('full loop: quote, bind with a new customer, pay, signed webhook, status', async () => {
    const q = (await http.post('/partner/v1/quotes').set(k()).send({ line: 'HEALTH', input: { age: 28, plan: 'BRONZE' } }).expect(200)).body.find((r: any) => r.productCode === 'FAMILY_HEALTH_SHIELD');
    const mobile = '+8801799900011';
    const b = (await http.post('/partner/v1/policies').set(k()).send({ quoteId: q.quoteId, customer: { fullName: 'Wallet User', mobile, nid: '1990123456789', dob: '1996-02-02' }, insured: { members: [{ name: 'Wallet User' }] }, consentAccepted: true }).expect(201)).body;
    policyId = b.policyId; ref = b.payment.providerRef; expect(b.status).toBe('PAYMENT_PENDING');
    await http.post('/partner/v1/policies').set(k()).send({ quoteId: q.quoteId, customer: { fullName: 'W', mobile: '+8801799900011', nid: '1990123456789', dob: '1996-02-02' }, consentAccepted: false }).expect(400);
    await http.post(`/v1/demo/payments/${ref}/complete`).send({}).expect(200);
    await outbox.dispatchPending();
    received.length = 0; respond = 200;
    const d = (await http.post('/v1/admin/webhooks/deliver').set(await login(1)).send({}).expect(200)).body;
    expect(d.delivered).toBeGreaterThanOrEqual(1);
    const hit = received.find((r) => JSON.parse(r.body).type === 'policy.issued')!; expect(hit).toBeTruthy();
    const ts = Number(/t=(\d+)/.exec(hit.headers['x-rokkhok-signature'])![1]);
    expect(hit.headers['x-rokkhok-signature']).toBe(signWebhook(secret, ts, hit.body)); // receiver can verify the HMAC
    expect(JSON.parse(hit.body).data.status).toBe('IN_FORCE');
    const p = (await http.get(`/partner/v1/policies/${policyId}`).set(k()).expect(200)).body; expect(p.status).toBe('IN_FORCE'); expect(p.number).toBeTruthy();
  });
  it('a partner sees only its own policies, and a failing receiver causes retries then success', async () => {
    await http.get(`/partner/v1/policies/${policyId}`).set({ 'x-api-key': otherKey }).expect(404);
    // Second sale; the receiver is down at first.
    const q = (await http.post('/partner/v1/quotes').set(k()).send({ line: 'HEALTH', input: { age: 28, plan: 'BRONZE' } }).expect(200)).body.find((r: any) => r.productCode === 'FAMILY_HEALTH_SHIELD');
    const b = (await http.post('/partner/v1/policies').set(k()).send({ quoteId: q.quoteId, customer: { fullName: 'Wallet User', mobile: '+8801799900011', nid: '1990123456789', dob: '1996-02-02' }, insured: { members: [{ name: 'Wallet User' }] }, consentAccepted: true }).expect(201)).body;
    await http.post(`/v1/demo/payments/${b.payment.providerRef}/complete`).send({}).expect(200); await outbox.dispatchPending();
    respond = 500; const admin = await login(1);
    expect((await http.post('/v1/admin/webhooks/deliver').set(admin).send({}).expect(200)).body.failed).toBeGreaterThanOrEqual(1);
    respond = 200;
    expect((await http.post('/v1/admin/webhooks/deliver').set(admin).send({}).expect(200)).body.delivered).toBeGreaterThanOrEqual(1);
    const list = (await http.get('/partner/v1/webhooks/deliveries').set(k()).expect(200)).body;
    expect(list.some((x: any) => x.status === 'DELIVERED' && x.attempts === 2)).toBe(true);
    expect((await http.get('/partner/v1/webhooks/deliveries').set({ 'x-api-key': otherKey }).expect(200)).body).toEqual([]);
  });
  it('motor claim through the partner API is visible only to that partner and reported by webhook', async () => {
    const q = (await http.post('/partner/v1/quotes').set(k()).send({ line: 'MOTOR', input: { vehicleValue: 100000000, vehicleAgeYears: 2, engineCc: 1300 } }).expect(200)).body.find((r: any) => r.productCode === 'MOTOR_PRIVATE_CAR_COMP');
    const b = (await http.post('/partner/v1/policies').set(k()).send({ quoteId: q.quoteId, customer: { fullName: 'Wallet User', mobile: '+8801799900011', nid: '1990123456789', dob: '1996-02-02' }, insured: { registration: 'DHAKA-METRO-GA-77-1234', chassis: 'CHP12345678' }, consentAccepted: true }).expect(201)).body;
    await http.post(`/v1/demo/payments/${b.payment.providerRef}/complete`).send({}).expect(200);
    const c = (await http.post('/partner/v1/claims').set(k()).send({ policyId: b.policyId, customerMobile: '+8801799900011', lossDate: new Date(Date.now() + 3600_000).toISOString(), description: 'Scratch in a car park', photos: [{ name: 'a.jpg', sha256: 'ab'.repeat(32) }] }).expect(201)).body;
    expect(c.status).toBe('UNDER_REVIEW');
    await http.get(`/partner/v1/claims/${c.id}`).set({ 'x-api-key': otherKey }).expect(404);
    await http.post('/partner/v1/claims').set(k()).send({ policyId: b.policyId, customerMobile: '+8801700000019', lossDate: new Date().toISOString(), description: 'Wrong customer here', photos: [{ name: 'a.jpg', sha256: 'ab'.repeat(32) }] }).expect(409);
    received.length = 0; await outbox.dispatchPending();
    await http.post('/v1/admin/webhooks/deliver').set(await login(1)).send({}).expect(200);
    expect(received.some((r) => JSON.parse(r.body).type === 'claim.updated')).toBe(true);
  });
});
