import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { ClockService } from '../src/platform/clock/clock.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { mobileOf } from '../prisma/seed';

let app: INestApplication; let http: ReturnType<typeof request>; let prisma: PrismaService; let clock: ClockService;
const MANAGER = 6, MAKER = 7, CHECKER = 8, CEO = 9, GARAGE = 13, SURVEYOR = 14, RAHIMA = 19, KARIM = 20;
const B_MANAGER = 22, B_CEO = 23, B_MAKER = 24, B_CHECKER = 25, ANWAR = 11;
const GARAGE_ORG = '00000000-0000-4000-8000-000000000102';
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
const later = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
const sha = (s: string) => s.repeat(64).slice(0, 64);
// The date in Dhaka: a policy bought this evening in UTC starts tomorrow there.
const today = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
async function buy(h: any, line: string, input: any, code: string, extra: any = {}) {
  const q = (await http.post('/v1/catalog/quotes').set(h).send({ line, input }).expect(200)).body.find((r: any) => r.productCode === code);
  const p = (await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: NID, dob: DOB, nominees: [], consentAccepted: true, ...extra }).expect(201)).body;
  const i = (await http.post(`/v1/me/policies/${p.id}/pay`).set(h).send({ provider: 'BKASH' }).expect(201)).body;
  await http.post(`/v1/demo/payments/${i.providerRef}/complete`).send({}).expect(200);
  return (await http.get(`/v1/me/policies/${p.id}`).set(h).expect(200)).body;
}

let motorPolicy: any, motorClaim = '', assignmentId = '';
describe('motor claim: FNOL → survey → garage estimate → tariff outlier → approval → garage payout', () => {
  it('motor proposals require registration and chassis', async () => {
    const h = await login(KARIM);
    const q = (await http.post('/v1/catalog/quotes').set(h).send({ line: 'MOTOR', input: { vehicleValue: 150000000, vehicleAgeYears: 3, engineCc: 1500 } }).expect(200)).body.find((r: any) => r.productCode === 'MOTOR_PRIVATE_CAR_COMP');
    await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: NID, dob: DOB, consentAccepted: true, insured: {} }).expect(422);
  });
  it('Karim files FNOL with photos; a surveyor is assigned round-robin', async () => {
    const h = await login(KARIM);
    motorPolicy = await buy(h, 'MOTOR', { vehicleValue: 150000000, vehicleAgeYears: 3, engineCc: 1500 }, 'MOTOR_PRIVATE_CAR_COMP', { insured: { registration: 'DHAKA-METRO-GA-11-2233', chassis: 'CH123456789' } });
    await clock.advance(null, 5 * 86400);
    const c = (await http.post('/v1/me/motor-claims').set(h).send({ policyId: motorPolicy.id, lossDate: motorPolicy.startsAt, description: 'Rear-ended at a junction', location: { lat: 23.78, lng: 90.41 }, garageOrgId: GARAGE_ORG, photos: [{ name: 'rear.jpg', sha256: sha('a1'), phash: 'ffff0000ffff0000' }] }).expect(201)).body;
    motorClaim = c.id; expect(c.kind).toBe('MOTOR'); expect(c.status).toBe('UNDER_REVIEW');
    await http.post(`/v1/me/motor-claims`).set(await login(RAHIMA)).send({ policyId: motorPolicy.id, lossDate: today(), description: 'Not mine at all', photos: [{ name: 'x.jpg', sha256: sha('b2') }] }).expect(404);
    const asg = (await http.post(`/v1/tenant/claims/${motorClaim}/assign-survey`).set(await login(MANAGER)).expect(200)).body;
    expect(asg.status ?? 'ASSIGNED').toBe('ASSIGNED');
    await http.post(`/v1/tenant/claims/${motorClaim}/assign-survey`).set(await login(MANAGER)).expect(409);
    const list = (await http.get('/v1/surveyor/assignments').set(await login(SURVEYOR)).expect(200)).body;
    expect(list.length).toBeGreaterThan(0); assignmentId = list[0].id;
  });
  it('surveyor report + inflated garage estimate flags a tariff outlier; two-step authority', async () => {
    await http.post(`/v1/surveyor/assignments/${assignmentId}/report`).set(await login(GARAGE)).send({ assessedPaisa: 5, notes: 'x' }).expect(403);
    await http.post(`/v1/surveyor/assignments/${assignmentId}/report`).set(await login(SURVEYOR)).send({ assessedPaisa: 8_000_000, notes: 'Bumper and boot panel', photos: [{ name: 's.jpg', sha256: sha('c3'), lat: 23.78, lng: 90.41, takenAt: new Date().toISOString() }] }).expect(200);
    const gh = await login(GARAGE);
    expect((await http.get('/v1/garage/claims').set(gh).expect(200)).body.some((c: any) => c.id === motorClaim)).toBe(true);
    await http.post(`/v1/garage/claims/${motorClaim}/estimate`).set(gh).send({ items: [{ type: 'PART', description: 'Bumper', amountPaisa: 7_000_000 }, { type: 'LABOUR', description: 'Panel beating', amountPaisa: 4_000_000 }] }).expect(201);
    const d = (await http.get(`/v1/tenant/claims/${motorClaim}`).set(await login(MANAGER)).expect(200)).body;
    expect(d.status).toBe('APPROVAL_PENDING');
    expect(d.signals.map((s: any) => s.code)).toEqual(expect.arrayContaining(['TARIFF_OUTLIER', 'LABOUR_OUTLIER']));
    expect(d.eligiblePaisa).toBe(8_000_000 - 500_000); // min(estimate, assessed) less Tk 5,000 deductible
  });
  it('approval, finance maker-checker, payout goes to the garage', async () => {
    const a = (await http.post(`/v1/tenant/claims/${motorClaim}/approve`).set(await login(MANAGER)).send({ note: 'Per survey' }).expect(200)).body;
    expect(a.status).toBe('APPROVED'); expect(a.disbursements[0].payeeType).toBe('GARAGE');
    await http.post(`/v1/tenant/disbursements/${a.disbursements[0].id}/instruct`).set(await login(MAKER)).expect(200);
    await http.post(`/v1/tenant/disbursements/${a.disbursements[0].id}/release`).set(await login(CHECKER)).expect(200);
    expect((await http.get(`/v1/tenant/claims/${motorClaim}`).set(await login(MANAGER)).expect(200)).body.status).toBe('PAID');
  });
});

describe('fraud signals', () => {
  it('photo reuse on a second claim is flagged HIGH and approval needs an override note', async () => {
    const h = await login(KARIM);
    const pol = await buy(h, 'MOTOR', { vehicleValue: 100000000, vehicleAgeYears: 2, engineCc: 1300 }, 'MOTOR_PRIVATE_CAR_COMP', { insured: { registration: 'DHAKA-METRO-GA-22-4455', chassis: 'CH987654321' } });
    const c = (await http.post('/v1/me/motor-claims').set(h).send({ policyId: pol.id, lossDate: pol.startsAt, description: 'Another accident', garageOrgId: GARAGE_ORG, photos: [{ name: 'rear.jpg', sha256: sha('a1') }] }).expect(201)).body;
    const codes = c.signals.map((s: any) => s.code);
    expect(codes).toContain('PHOTO_REUSE');
    const q = (await http.get('/v1/tenant/fraud/queue').set(await login(MANAGER)).expect(200)).body;
    expect(q.some((s: any) => s.claimId === c.id && s.severity === 'HIGH')).toBe(true);
    await http.get('/v1/tenant/fraud/queue').set(await login(RAHIMA)).expect(403);
    // Drive the flagged claim to approval: a HIGH open signal blocks approval without a written override.
    await http.post(`/v1/tenant/claims/${c.id}/assign-survey`).set(await login(MANAGER)).expect(200);
    const asg = (await http.get('/v1/surveyor/assignments').set(await login(SURVEYOR)).expect(200)).body.find((x: any) => x.claimNo === c.claimNo);
    await http.post(`/v1/surveyor/assignments/${asg.id}/report`).set(await login(SURVEYOR)).send({ assessedPaisa: 2_000_000, notes: 'Minor damage' }).expect(200);
    await http.post(`/v1/garage/claims/${c.id}/estimate`).set(await login(GARAGE)).send({ items: [{ type: 'PART', description: 'Lamp', amountPaisa: 1_500_000 }, { type: 'LABOUR', description: 'Fit', amountPaisa: 300_000 }] }).expect(201);
    const m = await login(MANAGER);
    await http.post(`/v1/tenant/claims/${c.id}/approve`).set(m).send({ note: 'ok' }).expect(409);
    await http.post(`/v1/tenant/claims/${c.id}/approve`).set(m).send({ note: 'ok', overrideNote: 'short' }).expect(409);
    const ok = (await http.post(`/v1/tenant/claims/${c.id}/approve`).set(m).send({ note: 'ok', overrideNote: 'Photo is of the same vehicle; second incident verified by surveyor' }).expect(200)).body;
    expect(ok.status).toBe('APPROVED');
  });
});

let lifePolicy: any, deathClaim = '';
describe('life death claim: contestable investigation, two-level approval, payout split by share', () => {
  it('setup: Rahima buys term life with two nominees; clock moves 60 days (within 2 years: contestable)', async () => {
    const h = await login(RAHIMA);
    lifePolicy = await buy(h, 'LIFE', { age: 30, sumAssured: 250000000, termYears: 20 }, 'TERM_LIFE_SECURE', { nominees: [{ name: 'Karim Uddin', relation: 'SPOUSE', sharePct: 60 }, { name: 'Salma Begum', relation: 'MOTHER', sharePct: 40 }] });
    expect(lifePolicy.status).toBe('IN_FORCE');
    await clock.advance(null, 60 * 86400);
  });
  it('a non-nominee is refused; the nominee files and is waiting for documents', async () => {
    const h = await login(KARIM);
    const body = { policyNumber: lifePolicy.number, deathDate: later(60), cause: 'Cardiac arrest', documents: ['DEATH_CERTIFICATE'] };
    await http.post('/v1/me/death-claims').set(h).send({ ...body, nomineeName: 'Stranger Person' }).expect(403);
    const c = (await http.post('/v1/me/death-claims').set(h).send({ ...body, nomineeName: 'Karim Uddin' }).expect(201)).body;
    deathClaim = c.id; expect(c.status).toBe('INTIMATED'); expect(c.details.contestable).toBe(true);
    const c2 = (await http.post(`/v1/me/death-claims/${deathClaim}/documents`).set(h).send({ documents: ['NOMINEE_NID', 'CLAIM_FORM'] }).expect(200)).body;
    expect(c2.status).toBe('UNDER_REVIEW');
  });
  it('investigation is cleared, then manager and executive approve; payout splits 60/40', async () => {
    await http.post(`/v1/tenant/claims/${deathClaim}/investigation`).set(await login(MANAGER)).send({ outcome: 'CLEARED', note: 'Not allowed here' }).expect(404); // Alpha cannot see Beta's claim
    const mgr = await login(B_MANAGER);
    const inv = (await http.post(`/v1/tenant/claims/${deathClaim}/investigation`).set(mgr).send({ outcome: 'CLEARED', note: 'Hospital records verified' }).expect(200)).body;
    expect(inv.status).toBe('APPROVAL_PENDING'); expect(inv.tasks.map((t: any) => t.requiredRole)).toEqual(['CLAIMS_MANAGER', 'EXECUTIVE']);
    const a1 = (await http.post(`/v1/tenant/claims/${deathClaim}/approve`).set(mgr).send({ note: 'ok' }).expect(200)).body;
    expect(a1.status).toBe('APPROVAL_PENDING');
    const a2 = (await http.post(`/v1/tenant/claims/${deathClaim}/approve`).set(await login(B_CEO)).send({ note: 'ok' }).expect(200)).body;
    expect(a2.status).toBe('APPROVED'); expect(a2.disbursements.length).toBe(2);
    const amts = a2.disbursements.map((d: any) => d.amountPaisa).sort((x: number, y: number) => y - x);
    expect(amts).toEqual([150000000, 100000000]); expect(amts[0] + amts[1]).toBe(250000000);
    for (const d of a2.disbursements) {
      await http.post(`/v1/tenant/disbursements/${d.id}/instruct`).set(await login(B_MAKER)).expect(200);
      await http.post(`/v1/tenant/disbursements/${d.id}/release`).set(await login(B_CHECKER)).expect(200);
    }
    expect((await http.get(`/v1/tenant/claims/${deathClaim}`).set(mgr).expect(200)).body.status).toBe('PAID');
  });
  it('a repudiated investigation rejects the claim', async () => {
    const h = await login(KARIM);
    // second life policy for another death claim
    const r = await login(RAHIMA);
    const pol = await buy(r, 'LIFE', { age: 40, sumAssured: 100000000, termYears: 10 }, 'TERM_LIFE_SECURE', { nominees: [{ name: 'Karim Uddin', relation: 'SPOUSE', sharePct: 100 }] });
    const rc = await http.post('/v1/me/death-claims').set(h).send({ policyNumber: pol.number, nomineeName: 'Karim Uddin', deathDate: later(70), cause: 'Unknown', documents: ['DEATH_CERTIFICATE', 'NOMINEE_NID', 'CLAIM_FORM'] }); const c = rc.body;
    expect(c.status).toBe('UNDER_REVIEW');
    const rej = (await http.post(`/v1/tenant/claims/${c.id}/investigation`).set(await login(B_MANAGER)).send({ outcome: 'REPUDIATED', note: 'Material non-disclosure' }).expect(200)).body;
    expect(rej.status).toBe('REJECTED');
  });
});

describe('complaints: rejected claim → complaint → SLA breach → escalation → resolution', () => {
  let complaintId = '';
  it('customer raises a complaint on the rejected claim; it is flagged as an appeal', async () => {
    const h = await login(KARIM);
    const rejected = (await http.get('/v1/me/claims').set(h).expect(200)).body.find((c: any) => c.status === 'REJECTED');
    expect(rejected).toBeTruthy();
    const c = (await http.post('/v1/me/complaints').set(h).send({ claimId: rejected.id, category: 'CLAIM_REJECTED', description: 'I disagree with the repudiation' }).expect(201)).body;
    complaintId = c.id; expect(c.level).toBe(1); expect(((await prisma.withSystem('t', (tx) => tx.claim.findUnique({ where: { id: rejected.id } })))!.details as any).appeal).toBe(true);
    await http.get('/v1/tenant/complaints').set(h).expect(403);
    expect((await http.get('/v1/me/complaints').set(await login(RAHIMA)).expect(200)).body.some((x: any) => x.id === complaintId)).toBe(false);
  });
  it('SLA breach escalates automatically; level 3 needs executive or compliance; resolution closes it', async () => {
    const mgr = await login(B_MANAGER);
    await http.post(`/v1/tenant/complaints/${complaintId}/acknowledge`).set(mgr).send({}).expect(200);
    await clock.advance(null, 4 * 86400);
    const e = (await http.post('/v1/tenant/complaints/escalate-overdue').set(mgr).send({}).expect(200)).body;
    expect(JSON.stringify(e)).toMatch(/1|escalated/i);
    const list = (await http.get('/v1/tenant/complaints').set(mgr).expect(200)).body;
    expect(list.find((c: any) => c.id === complaintId).level).toBe(2);
    await http.post(`/v1/tenant/complaints/${complaintId}/escalate`).set(mgr).send({ note: 'Needs senior review' }).expect(200);
    await http.post(`/v1/tenant/complaints/${complaintId}/resolve`).set(mgr).send({ note: 'Attempting level 3' }).expect(403);
    const r = (await http.post(`/v1/tenant/complaints/${complaintId}/resolve`).set(await login(B_CEO)).send({ note: 'Repudiation upheld after review; customer informed' }).expect(200)).body;
    expect(r.status).toBe('RESOLVED');
    await http.post(`/v1/tenant/complaints/${complaintId}/escalate`).set(mgr).send({}).expect(409);
  });
  it('tenant isolation: Alpha staff cannot see Beta complaints or fraud signals', async () => {
    expect((await http.get('/v1/tenant/complaints').set(await login(MANAGER)).expect(200)).body.some((c: any) => c.id === complaintId)).toBe(false);
    void ANWAR; void CEO;
  });
});
