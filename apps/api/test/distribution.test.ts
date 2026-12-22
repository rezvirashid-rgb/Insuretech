import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { ClockService } from '../src/platform/clock/clock.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { commissionAmount } from '../src/modules/distribution/commission';
import { lapseRisk, reminderStage } from '../src/modules/distribution/renewal-rules';
import { mobileOf } from '../prisma/seed';

let app: INestApplication; let http: ReturnType<typeof request>; let prisma: PrismaService; let clock: ClockService;
const ALPHA_ADMIN = 2, HEAD_UW = 4, CEO = 9, COMPLIANCE = 10, AGENT_ALPHA = 15, BANK_RM = 16, BROKER = 17, RAHIMA = 19, KARIM = 20, REGULATOR = 21, AGENT_BETA = 26, CLAIMS_OFFICER = 5;
beforeAll(async () => { app = await createApp(); await app.init(); http = request(app.getHttpServer()); prisma = app.get(PrismaService); clock = app.get(ClockService); });
afterAll(async () => { await clock.reset(null); await app.close(); });
async function login(n: number) {
  const mobile = mobileOf(n);
  await prisma.withSystem('t', (tx) => tx.otpChallenge.deleteMany({ where: { mobile } }));
  await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
  const r = await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(200);
  return { Authorization: `Bearer ${r.body.accessToken}` };
}
const NID = '1990123456789', DOB = '1990-05-01';
async function quoteFor(h: any, line: string, input: any, code: string) {
  return (await http.post('/v1/catalog/quotes').set(h).send({ line, input }).expect(200)).body.find((r: any) => r.productCode === code);
}
const saleBody = (quoteId: string, extra: any = {}) => ({ customerMobile: mobileOf(RAHIMA), quoteId, nid: NID, dob: DOB, insured: {}, nominees: [], consentAccepted: true, customerConfirmed: true, ...extra });
const complete = (ref: string) => http.post(`/v1/demo/payments/${ref}/complete`).send({}).expect(200);

describe('commission maths and renewal rules (pure)', () => {
  it('commission rounds down to the paisa and the risk score is explainable', () => {
    expect(commissionAmount(1_000_001, 1500)).toBe(150_000);
    expect(commissionAmount(954_500, 1500)).toBe(143_175);
    const hi = lapseRisk({ daysToExpiry: 5, claimsPaid: 0, claimsRejected: 1, openComplaints: 1, premiumChangePct: 15, channel: 'DIRECT', paidOnTime: false });
    expect(hi.band).toBe('HIGH'); expect(hi.score).toBe(100); expect(hi.factors.map((f) => f.code)).toContain('OPEN_COMPLAINT');
    const lo = lapseRisk({ daysToExpiry: 40, claimsPaid: 1, claimsRejected: 0, openComplaints: 0, premiumChangePct: 0, channel: 'BROKER', paidOnTime: true });
    expect(lo.band).toBe('LOW'); expect(lo.score).toBe(0);
    expect(reminderStage(31)).toBeNull(); expect(reminderStage(30)).toBe(30); expect(reminderStage(12)).toBe(15); expect(reminderStage(3)).toBe(7); expect(reminderStage(-1)).toBeNull();
  });
});

let healthPolicy: any; let healthQuote: any;
describe('regulation-aware commissions', () => {
  it('an individual agent cannot sell or earn on non-life: blocked by a configured rule, with evidence', async () => {
    const h = await login(RAHIMA); healthQuote = await quoteFor(h, 'HEALTH', { age: 35, plan: 'SILVER' }, 'FAMILY_HEALTH_SHIELD');
    const r = await http.post('/v1/intermediary/sales').set(await login(AGENT_ALPHA)).send(saleBody(healthQuote.quoteId)).expect(422);
    expect(JSON.stringify(r.body)).toMatch(/non-life/i);
    const ev = await prisma.withSystem('t', (tx) => tx.auditEvent.findFirst({ where: { action: 'distribution.sale_blocked' } }));
    expect(ev).toBeTruthy();
    const rules = (await http.get('/v1/tenant/commission-rules').set(await login(COMPLIANCE)).expect(200)).body;
    expect(rules.find((x: any) => x.line === 'HEALTH' && x.intermediaryType === 'AGENT').allowed).toBe(false);
  });
  it('a seller may only sell for insurers that authorised them', async () => {
    const h = await login(RAHIMA); const life = await quoteFor(h, 'LIFE', { age: 30, sumAssured: 250000000, termYears: 20 }, 'TERM_LIFE_SECURE');
    await http.post('/v1/intermediary/sales').set(await login(AGENT_ALPHA)).send(saleBody(life.quoteId, { nominees: [{ name: 'Karim', relation: 'SPOUSE', sharePct: 100 }] })).expect(403);
    await http.post('/v1/intermediary/sales').set(await login(BROKER)).send(saleBody(healthQuote.quoteId, { customerConfirmed: false })).expect(422);
  });
  it('a broker sells non-life: policy is tagged, commission accrues at 15% on capture and shows on the statement', async () => {
    const b = await login(BROKER);
    const pol = (await http.post('/v1/intermediary/sales').set(b).send(saleBody(healthQuote.quoteId, { insured: { members: [{ name: 'Rahima' }] } })).expect(201)).body;
    expect(pol.channel).toBe('BROKER'); expect(pol.status).toBe('PAYMENT_PENDING');
    expect((await http.get('/v1/intermediary/statement').set(b).expect(200)).body.lines.length).toBe(0);
    const i = (await http.post(`/v1/intermediary/sales/${pol.id}/pay`).set(b).send({ provider: 'BKASH' }).expect(201)).body;
    await complete(i.providerRef);
    const st = (await http.get('/v1/intermediary/statement').set(b).expect(200)).body;
    expect(st.lines).toHaveLength(1); expect(st.lines[0].kind).toBe('COMMISSION'); expect(st.lines[0].rateBps).toBe(1500);
    expect(st.lines[0].amountPaisa).toBe(commissionAmount(830000, 1500)); expect(pol.premiumPaisa).toBe(954500); // paid on the net premium, not on the VAT expect(st.totalPaisa).toBe(st.lines[0].amountPaisa);
    healthPolicy = (await http.get(`/v1/me/policies/${pol.id}`).set(await login(RAHIMA)).expect(200)).body;
    expect(healthPolicy.status).toBe('IN_FORCE');
    const sales = (await http.get('/v1/intermediary/sales').set(b).expect(200)).body; expect(sales.some((s: any) => s.id === pol.id)).toBe(true);
  });
  it('life agent earns 30%; a free-look cancellation claws it back to zero', async () => {
    const r = await login(KARIM); const life = await quoteFor(r, 'LIFE', { age: 30, sumAssured: 250000000, termYears: 20 }, 'TERM_LIFE_SECURE');
    const a = await login(AGENT_BETA);
    const pol = (await http.post('/v1/intermediary/sales').set(a).send(saleBody(life.quoteId, { customerMobile: mobileOf(KARIM), nominees: [{ name: 'Rahima', relation: 'SPOUSE', sharePct: 100 }] })).expect(201)).body;
    const i = (await http.post(`/v1/intermediary/sales/${pol.id}/pay`).set(a).send({ provider: 'NAGAD' }).expect(201)).body; await complete(i.providerRef);
    let st = (await http.get('/v1/intermediary/statement').set(a).expect(200)).body;
    expect(st.lines[0].rateBps).toBe(3000); expect(st.totalPaisa).toBeGreaterThan(0);
    await http.post(`/v1/me/policies/${pol.id}/cancel`).set(r).expect(200);
    st = (await http.get('/v1/intermediary/statement').set(a).expect(200)).body;
    expect(st.lines.map((l: any) => l.kind).sort()).toEqual(['CLAWBACK', 'COMMISSION']); expect(st.totalPaisa).toBe(0);
  });
  it('bank RM has no claims authority and no insurer back-office access; customers cannot use seller endpoints', async () => {
    const bank = await login(BANK_RM);
    await http.get('/v1/tenant/claims').set(bank).expect(403);
    await http.get('/v1/tenant/dashboard').set(bank).expect(403);
    await http.get('/v1/intermediary/profile').set(await login(RAHIMA)).expect(403);
    const prof = (await http.get('/v1/intermediary/profile').set(bank).expect(200)).body;
    expect(prof.length).toBe(2); expect(prof[0].type).toBe('BANK_CA');
  });
  it('an insurer can suspend an intermediary, which stops further sales', async () => {
    const admin = await login(ALPHA_ADMIN);
    const list = (await http.get('/v1/tenant/intermediaries').set(admin).expect(200)).body;
    const broker = list.find((x: any) => x.type === 'BROKER'); expect(broker.policies).toBeGreaterThanOrEqual(1); expect(broker.commissionPayablePaisa).toBeGreaterThan(0);
    await http.post(`/v1/tenant/intermediaries/${broker.id}/status`).set(admin).send({ status: 'SUSPENDED' }).expect(200);
    await http.post('/v1/intermediary/sales').set(await login(BROKER)).send(saleBody(healthQuote.quoteId)).expect(403);
    await http.post(`/v1/tenant/intermediaries/${broker.id}/status`).set(admin).send({ status: 'ACTIVE' }).expect(200);
    await http.get('/v1/tenant/intermediaries').set(await login(CLAIMS_OFFICER)).expect(403);
  });
});

describe('renewals and lapse risk (time travel)', () => {
  let renewalId = '';
  it('25 days before expiry the policy is due, scored, and reminded exactly once', async () => {
    await clock.advance(null, 340 * 86400);
    const uw = await login(HEAD_UW);
    const due = (await http.get('/v1/tenant/renewals?days=45').set(uw).expect(200)).body;
    const d = due.find((x: any) => x.policyId === healthPolicy.id);
    expect(d).toBeTruthy(); expect(d.daysToExpiry).toBeGreaterThan(20); expect(d.daysToExpiry).toBeLessThanOrEqual(26);
    expect(d.risk.band).toMatch(/LOW|MEDIUM|HIGH/); expect(Array.isArray(d.risk.factors)).toBe(true); expect(d.renewalPremiumPaisa).toBeGreaterThan(0);
    const first = (await http.post('/v1/tenant/renewals/run-reminders').set(uw).send({}).expect(200)).body;
    expect(first.sent).toBeGreaterThanOrEqual(1);
    expect((await http.post('/v1/tenant/renewals/run-reminders').set(uw).send({}).expect(200)).body.sent).toBe(0);
    const sms = await prisma.withSystem('t', (tx) => tx.smsMessage.findMany({ where: { kind: 'RENEWAL_REMINDER' } }));
    expect(sms.length).toBeGreaterThanOrEqual(1);
  });
  it('offer creates a re-rated renewal; paying it starts the new term at expiry and accrues 10% renewal commission', async () => {
    const uw = await login(HEAD_UW);
    const o = (await http.post(`/v1/tenant/renewals/${healthPolicy.id}/offer`).set(uw).expect(201)).body; renewalId = o.id;
    expect(o.status).toBe('PAYMENT_PENDING'); expect(o.premiumPaisa).toBeGreaterThan(0);
    await http.post(`/v1/tenant/renewals/${healthPolicy.id}/offer`).set(uw).expect(409);
    const r = await login(RAHIMA);
    expect((await http.get('/v1/me/renewals').set(r).expect(200)).body.some((x: any) => x.id === renewalId)).toBe(true);
    const i = (await http.post(`/v1/me/policies/${renewalId}/pay`).set(r).send({ provider: 'BKASH' }).expect(201)).body; await complete(i.providerRef);
    const np = (await http.get(`/v1/me/policies/${renewalId}`).set(r).expect(200)).body;
    expect(np.status).toBe('IN_FORCE'); expect(new Date(np.startsAt).getTime()).toBe(new Date(healthPolicy.endsAt).getTime());
    const st = (await http.get('/v1/intermediary/statement').set(await login(BROKER)).expect(200)).body;
    expect(st.lines.find((l: any) => l.rateBps === 1000 && l.note === 'Renewal commission')).toBeTruthy();
    const still = (await http.get('/v1/tenant/renewals?days=45').set(uw).expect(200)).body;
    expect(still.some((x: any) => x.policyId === healthPolicy.id)).toBe(false);
  });
  it('after the end date the old policy is swept to EXPIRED while the renewal stays in force', async () => {
    await clock.advance(null, 30 * 86400);
    const uw = await login(HEAD_UW);
    const s = (await http.post('/v1/tenant/renewals/sweep-expired').set(uw).send({}).expect(200)).body; expect(s.expired).toBeGreaterThanOrEqual(1);
    const r = await login(RAHIMA);
    expect((await http.get(`/v1/me/policies/${healthPolicy.id}`).set(r).expect(200)).body.status).toBe('EXPIRED');
    expect((await http.get(`/v1/me/policies/${renewalId}`).set(r).expect(200)).body.status).toBe('IN_FORCE');
    await clock.reset(null);
  });
});

describe('dashboard, regulatory export and regulator portal', () => {
  it('the CEO dashboard answers "what needs my attention" and the loss ratio is flagged illustrative', async () => {
    const d = (await http.get('/v1/tenant/dashboard').set(await login(CEO)).expect(200)).body;
    expect(d.policiesInForce).toBeGreaterThan(0); expect(d.grossWrittenPremiumPaisa).toBeGreaterThan(0);
    expect(d.gwpByChannel).toBeTruthy(); expect(Array.isArray(d.attention)).toBe(true); expect(d.note).toMatch(/illustrative/i);
    expect(d.claims).toHaveProperty('settlementRatio');
    await http.get('/v1/tenant/dashboard').set(await login(CLAIMS_OFFICER)).expect(403);
  });
  it('the regulatory export is audited, contains no personal identifiers, and downloads as CSV', async () => {
    const c = await login(COMPLIANCE);
    const j = (await http.get('/v1/tenant/regulatory/export?section=policies').set(c).expect(200)).body;
    expect(j.rows.length).toBeGreaterThan(0); expect(Object.keys(j.rows[0])).toEqual(expect.arrayContaining(['policy_number', 'regulator_id', 'premium_bdt']));
    expect(JSON.stringify(j)).not.toMatch(/\+8801|nid|1990123456789/i);
    const csv = await http.get('/v1/tenant/regulatory/export?section=claims&format=csv').set(c).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/); expect(csv.text.split('\n')[0]).toContain('claim_no');
    await http.get('/v1/tenant/regulatory/export?section=bogus').set(c).expect(404);
    expect(await prisma.withSystem('t', (tx) => tx.auditEvent.count({ where: { action: 'regulatory.export' } }))).toBeGreaterThanOrEqual(2);
  });
  it('the regulator sees aggregated statistics across insurers, and nobody else can', async () => {
    const s = (await http.get('/v1/regulator/stats').set(await login(REGULATOR)).expect(200)).body;
    expect(s.insurers.map((i: any) => i.code).sort()).toEqual(['ALPHA', 'BETA']);
    expect(JSON.stringify(s)).not.toMatch(/mobile|nid|fullName/i);
    await http.get('/v1/regulator/stats').set(await login(CEO)).expect(403);
    await http.get('/v1/regulator/stats').set(await login(RAHIMA)).expect(403);
  });
});
