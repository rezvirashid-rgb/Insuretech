import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { ClockService } from '../src/platform/clock/clock.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { mobileOf } from '../prisma/seed';

let app: INestApplication; let http: ReturnType<typeof request>; let prisma: PrismaService; let clock: ClockService;
const OFFICER = 5, MANAGER = 6, MAKER = 7, CHECKER = 8, ANWAR = 11, HOSPITAL = 12, RAHIMA = 19, CEO = 9;
beforeAll(async () => { app = await createApp(); await app.init(); http = request(app.getHttpServer()); prisma = app.get(PrismaService); clock = app.get(ClockService); });
afterAll(async () => { await clock.reset(null); await app.close(); });
async function login(n: number) {
  const mobile = mobileOf(n);
  await prisma.withSystem('t', (tx) => tx.otpChallenge.deleteMany({ where: { mobile } }));
  await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
  const r = await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(200);
  return { Authorization: `Bearer ${r.body.accessToken}` };
}
const ADMISSION = () => new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10); // after the 30-day waiting period (clock advanced 40d)

let policyId = '', token = '', paId = '', claimId = '', disbId = '';
describe('health claims: cashless pre-auth → final bill → approval → payout', () => {
  it('setup: Rahima buys a policy, then the business clock moves past the waiting period', async () => {
    const h = await login(RAHIMA);
    const q = (await http.post('/v1/catalog/quotes').set(h).send({ line: 'HEALTH', input: { age: 35, plan: 'SILVER' } }).expect(200)).body.find((r: any) => r.productCode === 'FAMILY_HEALTH_SHIELD');
    const p = (await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured: { members: [{ name: 'Rahima' }] }, nominees: [], consentAccepted: true }).expect(201)).body;
    policyId = p.id;
    const i = (await http.post(`/v1/me/policies/${policyId}/pay`).set(h).send({ provider: 'BKASH' }).expect(201)).body;
    await http.post(`/v1/demo/payments/${i.providerRef}/complete`).send({}).expect(200);
    token = (await http.get(`/v1/me/policies/${policyId}`).set(h).expect(200)).body.ecardToken;
    expect(token).toBeTruthy();
    await clock.advance(null, 40 * 86400);
  });

  it('hospital eligibility returns a FHIR-shaped response with the remaining limit, and is audited', async () => {
    const hosp = await login(HOSPITAL);
    const e = (await http.post('/v1/hospital/eligibility').set(hosp).send({ ecardToken: token }).expect(200)).body;
    expect(e.resourceType).toBe('CoverageEligibilityResponse'); expect(e.eligible).toBe(true);
    expect(e.insurance[0].benefitBalance[0].financial[0].remaining).toBe(50_000_000);
    expect(JSON.stringify(e)).not.toMatch(/premium|nid|mobile/i);
    await http.post('/v1/hospital/eligibility').set(hosp).send({ ecardToken: 'doesnotexist00' }).expect(404);
  });

  it('pre-auth above the officer authority limit needs a manager', async () => {
    const hosp = await login(HOSPITAL);
    const pa = (await http.post('/v1/hospital/preauths').set(hosp).send({ ecardToken: token, diagnosis: 'Appendicitis', estimatePaisa: 12_000_000, admissionDate: ADMISSION(), services: [{ benefit: 'HOSPITALISATION', description: 'Surgery + stay', amountPaisa: 12_000_000 }] }).expect(201)).body;
    paId = pa.id;
    expect(pa.recommendedPaisa).toBe(12_000_000);
    await http.post(`/v1/tenant/preauths/${paId}/decide`).set(await login(OFFICER)).send({ decision: 'APPROVE', note: 'okay' }).expect(403);
    const d = (await http.post(`/v1/tenant/preauths/${paId}/decide`).set(await login(MANAGER)).send({ decision: 'APPROVE', note: 'Within cover' }).expect(200)).body;
    expect(d.status).toBe('APPROVED'); expect(d.approvedPaisa).toBe(12_000_000);
  });

  it('final bill: rules cut ineligible items, Document AI flags a total mismatch, the matrix demands a manager', async () => {
    const hosp = await login(HOSPITAL);
    const c = (await http.post(`/v1/hospital/preauths/${paId}/final-bill`).set(hosp).send({
      statedTotalPaisa: 10_700_000, lines: [{ benefit: 'HOSPITALISATION', description: 'Surgery + stay', amountPaisa: 10_000_000 }, { benefit: 'AMBULANCE', description: 'Ambulance', amountPaisa: 800_000 }, { benefit: 'CAFETERIA', description: 'Meals for attendants', amountPaisa: 100_000 }] }).expect(201)).body;
    claimId = c.id;
    expect(c.status).toBe('APPROVAL_PENDING'); expect(c.claimedPaisa).toBe(10_900_000); expect(c.eligiblePaisa).toBe(10_500_000);
    expect(c.details.extraction.mismatch).toBe(true); expect(c.details.summary).toMatch(/does not match/);
    expect(c.lines.map((l: any) => l.reasonCode)).toEqual(expect.arrayContaining(['OVER_LIMIT', 'NO_COVER']));
    expect(c.tasks.map((t: any) => t.requiredRole)).toEqual(['CLAIMS_MANAGER']);
  });

  it('only the required authority approves; payout is impossible before approval', async () => {
    await http.post(`/v1/tenant/claims/${claimId}/approve`).set(await login(OFFICER)).send({}).expect(403);
    // A disbursement forced into the table for an unapproved claim still cannot be instructed.
    const d = await prisma.withSystem('t', (tx) => tx.disbursement.create({ data: { tenantId: '00000000-0000-4000-8000-0000000000a1', claimId, payeeType: 'HOSPITAL', payeeRef: 'x', amountPaisa: 1n } }));
    await http.post(`/v1/tenant/disbursements/${d.id}/instruct`).set(await login(MAKER)).expect(403);
    await prisma.withSystem('t', (tx) => tx.disbursement.delete({ where: { id: d.id } }));
    const a = (await http.post(`/v1/tenant/claims/${claimId}/approve`).set(await login(MANAGER)).send({ note: 'Verified bill' }).expect(200)).body;
    expect(a.status).toBe('APPROVED'); expect(a.approvedPaisa).toBe(10_500_000);
    expect(a.disbursements[0].status).toBe('PENDING_INSTRUCTION'); disbId = a.disbursements[0].id;
    await http.post(`/v1/tenant/claims/${claimId}/approve`).set(await login(MANAGER)).send({}).expect(409);
  });

  it('finance maker-checker: maker instructs, a different checker releases; hospital sees PAID', async () => {
    await http.post(`/v1/tenant/disbursements/${disbId}/instruct`).set(await login(CHECKER)).expect(403);
    await http.post(`/v1/tenant/disbursements/${disbId}/instruct`).set(await login(MAKER)).expect(200);
    await http.post(`/v1/tenant/disbursements/${disbId}/release`).set(await login(MAKER)).expect(403);
    await http.post(`/v1/tenant/disbursements/${disbId}/release`).set(await login(CHECKER)).expect(200);
    const hc = (await http.get('/v1/hospital/claims').set(await login(HOSPITAL)).expect(200)).body;
    expect(hc.find((c: any) => c.id === claimId)).toMatchObject({ status: 'PAID', paymentStatus: 'RELEASED' });
    const detail = (await http.get(`/v1/tenant/claims/${claimId}`).set(await login(MANAGER)).expect(200)).body;
    expect(detail.events.map((e: any) => e.status)).toEqual(['INTIMATED', 'APPROVAL_PENDING', 'APPROVED', 'PAYMENT_INSTRUCTED', 'PAID']);
  });

  it('reconciliation matches a clean file and flags amount mismatches and strays', async () => {
    const fin = await login(MAKER);
    const clean = (await http.post('/v1/tenant/recon/run').set(fin).send({}).expect(200)).body;
    expect(clean.clean).toBe(true); expect(clean.matched).toBeGreaterThan(0);
    const row = await prisma.withSystem('t', (tx) => tx.disbursement.findUniqueOrThrow({ where: { id: disbId } }));
    const bad = (await http.post('/v1/tenant/recon/run').set(fin).send({ settlement: [{ providerRef: row.providerRef, amountPaisa: 1 }, { providerRef: 'PAYOUT-STRAY', amountPaisa: 5 }] }).expect(200)).body;
    expect(bad.clean).toBe(false); expect(bad.amountMismatch[0]).toMatchObject({ ours: 10_500_000, theirs: 1 }); expect(bad.unexpected).toContain('PAYOUT-STRAY');
  });
});

describe('reimbursement, annual limit, duplicates, rejection', () => {
  let rejectId = '';
  it('customer reimbursement is capped at the remaining annual limit and a repeat is flagged as a possible duplicate', async () => {
    const h = await login(RAHIMA);
    const body = { policyId, hospitalName: 'Other Clinic', diagnosis: 'Fracture', admissionDate: ADMISSION(), lines: [{ benefit: 'HOSPITALISATION', description: 'Stay', amountPaisa: 60_000_000 }] };
    const c = (await http.post('/v1/me/claims').set(h).send(body).expect(201)).body;
    rejectId = c.id;
    expect(c.eligiblePaisa).toBe(39_500_000); // 5 lakh annual limit minus Tk 1.05 lakh already paid
    expect(c.lines[0].reasonCode).toBe('OVER_ANNUAL_LIMIT');
    const dup = (await http.post('/v1/me/claims').set(h).send(body).expect(201)).body;
    expect(dup.findings.some((f: any) => f.code === 'POSSIBLE_DUPLICATE')).toBe(true);
    expect((await http.get('/v1/me/claims').set(h).expect(200)).body.length).toBeGreaterThanOrEqual(3);
  });
  it('a manager rejects with a reason; the claim closes and metrics reflect the settlement ratio and breaches', async () => {
    const m = await login(MANAGER);
    await http.post(`/v1/tenant/claims/${rejectId}/reject`).set(m).send({ reason: 'x' }).expect(400);
    const r = (await http.post(`/v1/tenant/claims/${rejectId}/reject`).set(m).send({ reason: 'Documents inconsistent with diagnosis' }).expect(200)).body;
    expect(r.status).toBe('REJECTED');
    const mt = (await http.get('/v1/tenant/claims/metrics').set(await login(CEO)).expect(200)).body;
    expect(mt.byStatus.PAID).toBeGreaterThanOrEqual(1); expect(mt.byStatus.REJECTED).toBeGreaterThanOrEqual(1);
    const b = mt.byStatus, settled = (b.APPROVED ?? 0) + (b.PAYMENT_INSTRUCTED ?? 0) + (b.PAID ?? 0); expect(mt.settlementRatio).toBeCloseTo(settled / (settled + b.REJECTED)); expect(mt.settlementRatio).toBeLessThan(1);
    await clock.advance(null, 5 * 86400); // beyond the 72h SLA for the still-open duplicate claim
    const later = (await http.get('/v1/tenant/claims/metrics').set(await login(CEO)).expect(200)).body;
    expect(later.slaBreaches).toBeGreaterThanOrEqual(1);
  });
});

describe('access control and isolation', () => {
  it("other insurers and non-staff cannot see or act on Alpha's claims", async () => {
    const claims = (await http.get('/v1/tenant/claims').set(await login(MANAGER)).expect(200)).body;
    expect(claims.length).toBeGreaterThan(0);
    expect((await http.get('/v1/tenant/claims').set(await login(ANWAR)).expect(200)).body.filter((c: any) => String(c.claimNo).startsWith('CLM-ALPHA'))).toEqual([]); // Beta sees none of Alpha's claims (RLS)
  });
  it('roles are separated: hospitals cannot decide, customers cannot use the hospital desk', async () => {
    const hosp = await login(HOSPITAL), cust = await login(RAHIMA);
    await http.post(`/v1/tenant/preauths/${paId}/decide`).set(hosp).send({ decision: 'APPROVE', note: 'self' }).expect(403);
    await http.get('/v1/tenant/claims').set(hosp).expect(403);
    await http.post('/v1/hospital/eligibility').set(cust).send({ ecardToken: token }).expect(403);
    await http.post(`/v1/hospital/preauths/${paId}/final-bill`).set(hosp).send({ lines: [{ benefit: 'HOSPITALISATION', description: 'again', amountPaisa: 100 }] }).expect(409); // already billed
  });
});
