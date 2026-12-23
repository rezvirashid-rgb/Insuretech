import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { ClockService } from '../src/platform/clock/clock.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { sign } from '../src/modules/purchase/purchase.service';
import { mobileOf } from '../prisma/seed';

let app: INestApplication; let http: ReturnType<typeof request>; let prisma: PrismaService;
const HASAN = 4, HR = 18, RAHIMA = 19, KARIM = 20, ANWAR = 11, HOSPITAL = 12;
beforeAll(async () => { app = await createApp(); await app.init(); http = request(app.getHttpServer()); prisma = app.get(PrismaService); });
afterAll(async () => { await app.close(); });
async function login(n: number) {
  const mobile = mobileOf(n);
  await prisma.withSystem('t', (tx) => tx.otpChallenge.deleteMany({ where: { mobile } }));
  await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
  const r = await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(200);
  return { Authorization: `Bearer ${r.body.accessToken}` };
}
const NID = '1990123456789', DOB = '1990-05-01';
async function quoteFor(h: any, line: string, input: any, code: string) {
  const q = (await http.post('/v1/catalog/quotes').set(h).send({ line, input }).expect(200)).body;
  return q.find((r: any) => r.productCode === code);
}
const complete = (ref: string, status = 'SUCCESS') => http.post(`/v1/demo/payments/${ref}/complete`).send({ status });

describe('purchase → payment → issuance', () => {
  let policyId = '', number = '', ref = '';
  it('Rahima buys Family Health Shield: e-KYC, consent, payment, issuance with receipt, regulator id and SMS', async () => {
    const h = await login(RAHIMA);
    const q = await quoteFor(h, 'HEALTH', { age: 35, plan: 'SILVER' }, 'FAMILY_HEALTH_SHIELD');
    const p = (await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: NID, dob: DOB, insured: { members: [{ name: 'Rahima', relation: 'SELF' }] }, nominees: [], consentAccepted: true }).expect(201)).body;
    policyId = p.id;
    expect(p.status).toBe('PAYMENT_PENDING'); expect(p.premiumPaisa).toBe(954500); expect(p.kycTier).toBe('SIMPLIFIED');
    const intent = (await http.post(`/v1/me/policies/${policyId}/pay`).set(h).send({ provider: 'BKASH' }).expect(201)).body;
    ref = intent.providerRef;
    expect(intent.amountPaisa).toBe(954500);
    const done = (await complete(ref).expect(200)).body;
    expect(done.status).toBe('CAPTURED');
    const pol = (await http.get(`/v1/me/policies/${policyId}`).set(h).expect(200)).body;
    number = pol.number;
    expect(pol.status).toBe('IN_FORCE'); expect(number).toMatch(/^ALPHA-H-\d{4}-\d{6}$/); expect(pol.regulatorId).toMatch(/^IIMS-DEMO-/);
    expect(pol.payments[0].receipt.number).toMatch(/^RCT-/); expect(pol.payments[0].receipt.regulatorSync).toBe('SYNCED');
    const sms = (await http.get('/v1/demo/sms').query({ mobile: mobileOf(RAHIMA) }).expect(200)).body;
    expect(sms.some((m: any) => m.body.includes(number))).toBe(true);
  });
  it('payment callbacks are idempotent, signature-checked and amount-checked', async () => {
    const again = (await complete(ref).expect(200)).body;
    expect(again.idempotent).toBe(true);
    const count = await prisma.withSystem('t', (tx) => tx.policy.count({ where: { number: { not: null } } }));
    const nums = await prisma.withSystem('t', (tx) => tx.receipt.count({ where: { paymentId: { not: undefined } } }));
    expect(nums).toBeLessThanOrEqual(count);
    await http.post('/v1/payments/callbacks/BKASH').send({ providerRef: ref, status: 'SUCCESS', amount: 954500 }).set('x-signature', 'bad').expect(403);
    await http.post('/v1/payments/callbacks/BKASH').send({ providerRef: ref, status: 'SUCCESS', amount: 1 }).set('x-signature', sign(ref, 'SUCCESS', 1)).expect(422);
  });
  it('public verify shows status only, and another customer cannot read the policy', async () => {
    const v = (await http.get(`/v1/public/policies/verify/${number}`).expect(200)).body;
    expect(v.valid).toBe(true); expect(JSON.stringify(v)).not.toMatch(/Rahima|party|mobile/i);
    expect((await http.get(`/v1/public/policies/verify/NOPE-1`).expect(200)).body.valid).toBe(false);
    await http.get(`/v1/me/policies/${policyId}`).set(await login(KARIM)).expect(404);
  });
  it('nominee endorsement is audited; free-look cancel refunds in full and is refused after the window', async () => {
    const h = await login(RAHIMA);
    await http.put(`/v1/me/policies/${policyId}/nominees`).set(h).send({ nominees: [{ name: 'Karim', relation: 'SPOUSE', sharePct: 100 }] }).expect(200);
    await http.put(`/v1/me/policies/${policyId}/nominees`).set(h).send({ nominees: [{ name: 'Aa', relation: 'XX', sharePct: 60 }] }).expect(422);
    const c = (await http.post(`/v1/me/policies/${policyId}/cancel`).set(h).expect(200)).body;
    expect(c.status).toBe('CANCELLED');
    const pol = (await http.get(`/v1/me/policies/${policyId}`).set(h).expect(200)).body;
    expect(pol.payments[0].status).toBe('REFUNDED'); expect(pol.payments[0].refundedPaisa).toBe(954500);
    // second policy: time travel past the free-look window
    const q = await quoteFor(h, 'HEALTH', { age: 30, plan: 'SILVER' }, 'FAMILY_HEALTH_CARE');
    const p = (await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: NID, dob: DOB, nominees: [], consentAccepted: true }).expect(201)).body;
    const i = (await http.post(`/v1/me/policies/${p.id}/pay`).set(h).send({ provider: 'NAGAD' }).expect(201)).body;
    await complete(i.providerRef).expect(200);
    const clock = app.get(ClockService);
    await clock.advance(null, 20 * 86400);
    try { await http.post(`/v1/me/policies/${p.id}/cancel`).set(h).expect(409); } finally { await clock.reset(null); }
  });
});

describe('e-KYC, consent and validation', () => {
  it('rejects a failed e-KYC, a missing consent and bad life nominees (minor needs an appointee)', async () => {
    const h = await login(KARIM);
    const q = await quoteFor(h, 'HEALTH', { age: 40, plan: 'SILVER' }, 'FAMILY_HEALTH_SHIELD');
    await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: '1234500000', dob: DOB, consentAccepted: true }).expect(422);
    await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: NID, dob: DOB, consentAccepted: false }).expect(422);
    await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: '12', dob: DOB, consentAccepted: true }).expect(422);
    const life = await quoteFor(h, 'LIFE', { age: 30, sumAssured: 250000000, termYears: 20 }, 'TERM_LIFE_SECURE');
    await http.post('/v1/me/proposals').set(h).send({ quoteId: life.quoteId, nid: NID, dob: DOB, nominees: [], consentAccepted: true }).expect(422);
    const minor = { name: 'Child', relation: 'SON', sharePct: 100, dob: '2020-01-01' };
    await http.post('/v1/me/proposals').set(h).send({ quoteId: life.quoteId, nid: NID, dob: DOB, nominees: [minor], consentAccepted: true }).expect(422);
    const ok = await http.post('/v1/me/proposals').set(h).send({ quoteId: life.quoteId, nid: NID, dob: DOB, nominees: [{ ...minor, appointeeName: 'Spouse' }], consentAccepted: true }).expect(201);
    expect(ok.body.kycTier).toBe('REGULAR'); // Tk 25 lakh > Tk 20 lakh simplified limit
    const kyc = await prisma.withSystem('t', (tx) => tx.kycRecord.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }));
    expect(kyc.some((k) => k.status === 'FAILED')).toBe(true);
    expect(JSON.stringify(kyc)).not.toContain(NID); // only a masked NID is stored
  });
  it('consent ledger lists and revokes', async () => {
    const h = await login(KARIM);
    const list = (await http.get('/v1/me/consents').set(h).expect(200)).body;
    expect(list.length).toBeGreaterThan(0);
    await http.delete(`/v1/me/consents/${list[0].id}`).set(h).expect(200);
    await http.delete(`/v1/me/consents/${list[0].id}`).set(h).expect(404);
  });
});

describe('underwriting referral', () => {
  it('a referred proposal waits in the queue, cannot be paid, and is released by the underwriter', async () => {
    const h = await login(RAHIMA);
    const q = await quoteFor(h, 'HEALTH', { age: 58, plan: 'SILVER' }, 'FAMILY_HEALTH_SHIELD');
    const p = (await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: NID, dob: '1968-01-01', nominees: [], consentAccepted: true }).expect(201)).body;
    expect(p.status).toBe('UW_REFERRED');
    await http.post(`/v1/me/policies/${p.id}/pay`).set(h).send({ provider: 'BKASH' }).expect(409);
    const hasan = await login(HASAN);
    const queue = (await http.get('/v1/tenant/underwriting/queue').set(hasan).expect(200)).body;
    expect(queue.some((x: any) => x.id === p.id)).toBe(true);
    await http.get('/v1/tenant/underwriting/queue').set(await login(ANWAR)).expect(403);
    await http.post(`/v1/tenant/underwriting/${p.id}/decide`).set(hasan).send({ decision: 'ACCEPT', reason: 'Medical reviewed' }).expect(200);
    await http.post(`/v1/me/policies/${p.id}/pay`).set(h).send({ provider: 'BKASH' }).expect(201);
  });
});

describe('group health (corporate HR)', () => {
  it('HR uploads 25 employees, pays, and gets e-cards only once in force', async () => {
    const hr = await login(HR);
    const csv = 'member_no,name,age\n' + Array.from({ length: 25 }, (_, i) => `E${String(i + 1).padStart(3, '0')},Employee ${i + 1},${25 + (i % 20)}`).join('\n');
    const bad = await http.post('/v1/tenant/group-policies').set(hr).send({ csv: 'E1,Bob,17\nE1,Bob,30', plan: 'BASIC' }).expect(422);
    expect(bad.body.errors.length).toBeGreaterThan(0);
    const g = (await http.post('/v1/tenant/group-policies').set(hr).send({ csv, plan: 'BASIC' }).expect(201)).body;
    expect(g.members).toBe(25); expect(g.status).toBe('PAYMENT_PENDING');
    let m = (await http.get(`/v1/tenant/group-policies/${g.id}/members`).set(hr).expect(200)).body;
    expect(m.members.every((x: any) => x.ecardToken === null)).toBe(true);
    const i = (await http.post(`/v1/tenant/group-policies/${g.id}/pay`).set(hr).send({ provider: 'SSLCOMMERZ' }).expect(201)).body;
    await complete(i.providerRef).expect(200);
    m = (await http.get(`/v1/tenant/group-policies/${g.id}/members`).set(hr).expect(200)).body;
    expect(m.policy.status).toBe('IN_FORCE'); expect(m.members.length).toBe(25); expect(m.members[0].ecardToken).toBeTruthy();
    await http.post('/v1/tenant/group-policies').set(await login(HOSPITAL)).send({ csv, plan: 'BASIC' }).expect(403);
  });
});

describe('adviser in the shop', () => {
  it('asks for missing details, then answers only from live catalogue quotes, in Bangla too', async () => {
    const h = await login(RAHIMA);
    const ask = (await http.post('/v1/assistant/chat').set(h).send({ message: 'I want health insurance' }).expect(200)).body;
    expect(ask.missing).toContain('age'); expect(ask.quotes).toEqual([]);
    const r = (await http.post('/v1/assistant/chat').set(h).send({ message: 'health insurance for me, 35 years old' }).expect(200)).body;
    expect(r.quotes.length).toBeGreaterThan(0);
    const totals = r.quotes.map((x: any) => x.total);
    expect(totals).toContain(954500); // exactly the catalogue price, never invented
    const bn = (await http.post('/v1/assistant/chat').set(h).send({ message: 'স্বাস্থ্য বীমা ৩৫ বছর' }).expect(200)).body;
    expect(bn.quotes.length).toBeGreaterThan(0); expect(bn.reply).toMatch(/[ঀ-৿]/);
    const log = await prisma.withSystem('t', (tx) => tx.agentRun.count({ where: { agentCode: 'adviser', status: 'OK' } }));
    expect(log).toBeGreaterThanOrEqual(3);
    await http.post('/v1/assistant/chat').send({ message: 'hi' }).expect(401);
  });
});
