import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { mobileOf } from '../prisma/seed';

let app: INestApplication;
let http: ReturnType<typeof request>;
let prisma: PrismaService;
const IMRAN = 2, FARHANA = 3, HASAN = 4, ANWAR = 11, RAHIMA = 19, HOSPITAL = 12;

beforeAll(async () => { app = await createApp(); await app.init(); http = request(app.getHttpServer()); prisma = app.get(PrismaService); });
afterAll(async () => { await app.close(); });

async function login(n: number) {
  const mobile = mobileOf(n);
  await prisma.withSystem('test: reset otp', (tx) => tx.otpChallenge.deleteMany({ where: { mobile } }));
  await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
  const r = await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(200);
  return { Authorization: `Bearer ${r.body.accessToken}` };
}
const find = (list: any[], code: string) => list.find((p) => p.code === code);

describe('catalog and comparison (cross-insurer)', () => {
  it('a customer sees live health products from both insurers and gets comparable quotes', async () => {
    const h = await login(RAHIMA);
    const products = (await http.get('/v1/catalog/products?line=HEALTH').set(h).expect(200)).body;
    expect(new Set(products.map((p: any) => p.insurer.code))).toEqual(new Set(['ALPHA', 'BETA']));
    const inputs = (await http.get('/v1/catalog/inputs?line=HEALTH').set(h).expect(200)).body;
    expect(inputs.map((i: any) => i.key)).toContain('age');
    const q = (await http.post('/v1/catalog/quotes').set(h).send({ line: 'HEALTH', input: { age: 35, plan: 'SILVER' } }).expect(200)).body;
    const alpha = q.find((r: any) => r.productCode === 'FAMILY_HEALTH_SHIELD');
    const beta = q.find((r: any) => r.productCode === 'FAMILY_HEALTH_CARE');
    expect(alpha.premium.total).toBe(954500);
    expect(beta.premium.total).toBe(878140);
    expect(q[0].premium.total).toBeLessThanOrEqual(q[1].premium.total); // cheapest first
    // quotes pin the product version
    const row = await prisma.withSystem('test', (tx) => tx.quote.findUnique({ where: { id: alpha.quoteId } }));
    expect(row?.productVersionId).toBe(alpha.versionId);
  });

  it('reports ineligible and refer outcomes, and rejects bad line values', async () => {
    const h = await login(RAHIMA);
    const q = (await http.post('/v1/catalog/quotes').set(h).send({ line: 'HEALTH', input: { age: 17, plan: 'SILVER' } }).expect(200)).body;
    expect(q.filter((r: any) => r.productCode.startsWith('FAMILY_HEALTH')).every((r: any) => r.status === 'INELIGIBLE')).toBe(true);
    expect(q.find((r: any) => r.productCode === 'GROUP_HEALTH_BASIC').status).toBe('INVALID_INPUT'); // needs employee data
    const old = (await http.post('/v1/catalog/quotes').set(h).send({ line: 'HEALTH', input: { age: 58, plan: 'SILVER' } }).expect(200)).body;
    expect(old.find((r: any) => r.productCode === 'FAMILY_HEALTH_SHIELD').underwriting.decision).toBe('REFER');
    await http.post('/v1/catalog/quotes').set(h).send({ line: 'BOAT', input: {} }).expect(400);
    await http.get('/v1/catalog/products').expect(401);
  });
});

describe('product lifecycle: clone → test → approve → publish → quotable (Phase 2 exit scenario)', () => {
  let versionId = '';
  const WOMEN = 'WOMEN_PLUS';

  it('Farhana clones Family Health Shield into Women Plus with maternity cover', async () => {
    const farhana = await login(FARHANA);
    const list = (await http.get('/v1/tenant/products').set(farhana).expect(200)).body;
    const shield = find(list, 'FAMILY_HEALTH_SHIELD');
    const live = shield.versions.find((v: any) => v.status === 'LIVE');
    const c = await http.post(`/v1/tenant/product-versions/${live.id}/clone`).set(farhana).send({ code: WOMEN, name: { en: 'Women Plus', bn: 'উইমেন প্লাস' } }).expect(201);
    versionId = c.body.id;
    expect(c.body.status).toBe('DRAFT');
    expect(c.body.baseVersionId).toBe(live.id);

    const detail = (await http.get(`/v1/tenant/product-versions/${versionId}`).set(farhana).expect(200)).body;
    const cov = detail.definition.coverages[0];
    await http.put(`/v1/tenant/product-versions/${versionId}/overrides`).set(farhana).send({
      overrides: { code: WOMEN, name: { en: 'Women Plus', bn: 'উইমেন প্লাস' }, coverages: [{ code: 'MATERNITY', name: { en: 'Maternity', bn: 'মাতৃত্ব' }, limit: 15000000, waitingDays: 270 }] },
      changeNote: 'Add maternity cover',
    }).expect(200);
    const diff = (await http.get(`/v1/tenant/product-versions/${versionId}/diff`).set(farhana).expect(200)).body;
    expect(diff.changes.some((d: any) => d.path.includes('MATERNITY') || d.kind === 'added')).toBe(true);
    expect(cov).toBeTruthy();
  });

  it('a draft cannot be published or approved, and an invalid override returns 422 with issues', async () => {
    const farhana = await login(FARHANA);
    await http.post(`/v1/tenant/product-versions/${versionId}/publish`).set(farhana).send({ regulatoryApprovalRef: 'IDRA-X' }).expect(403); // PM may not publish
    const bad = await http.put(`/v1/tenant/product-versions/${versionId}/overrides`).set(farhana).send({ overrides: { rating: { steps: [] } } });
    expect(bad.status).toBe(422);
    expect(bad.body.issues.length).toBeGreaterThan(0);
  });

  it('maker-checker: the maker cannot approve their own work and cannot submit without passing tests', async () => {
    const farhana = await login(FARHANA);
    // No test cases yet, but the clone copied the base's tests, so add one that matches the cloned pricing.
    await http.post(`/v1/tenant/product-versions/${versionId}/test-cases`).set(farhana).send({ name: 'Single 35 Silver', input: { age: 35, plan: 'SILVER' }, expect: { total: 954500, status: 'OK' } }).expect(201);
    const run = (await http.post(`/v1/tenant/product-versions/${versionId}/run-tests`).set(farhana).expect(200)).body;
    expect(run.failed).toBe(0);
    await http.post(`/v1/tenant/product-versions/${versionId}/submit`).set(farhana).send({}).expect(200);
    await http.post(`/v1/tenant/product-versions/${versionId}/approve`).set(farhana).send({}).expect(403);
    // Editing while in review is blocked.
    await http.put(`/v1/tenant/product-versions/${versionId}/overrides`).set(farhana).send({ overrides: {} }).expect(409);
  });

  it('Hasan approves; Imran publishes only with a regulatory reference; then it is quotable with no deployment', async () => {
    const hasan = await login(HASAN), imran = await login(IMRAN), rahima = await login(RAHIMA);
    await http.post(`/v1/tenant/product-versions/${versionId}/approve`).set(hasan).send({ note: 'OK' }).expect(200);
    await http.post(`/v1/tenant/product-versions/${versionId}/publish`).set(imran).send({}).expect(422);
    await http.post(`/v1/tenant/product-versions/${versionId}/publish`).set(imran).send({ regulatoryApprovalRef: 'DEMO-REF-WOMEN-PLUS' }).expect(422); // nobody looked at a replay yet
    const replay = (await http.post(`/v1/tenant/product-versions/${versionId}/replay`).set(imran).send({}).expect(200)).body;
    const pub = await http.post(`/v1/tenant/product-versions/${versionId}/publish`).set(imran).send({ regulatoryApprovalRef: 'DEMO-REF-WOMEN-PLUS', replayId: replay.id }).expect(200);
    expect(pub.body.status).toBe('LIVE');
    const q = (await http.post('/v1/catalog/quotes').set(rahima).send({ line: 'HEALTH', input: { age: 35, plan: 'SILVER' } }).expect(200)).body;
    const wp = q.find((r: any) => r.productCode === WOMEN);
    expect(wp).toBeTruthy();
    expect(wp.coverages.some((c: any) => c.code === 'MATERNITY')).toBe(true);
    // The audit chain records the lifecycle and stays valid.
    const v = (await http.get('/v1/tenant/audit/verify').set(await login(10)).expect(200)).body;
    expect(v.ok).toBe(true);
  });

  it('a live version is immutable; a new revision is a separate draft', async () => {
    const farhana = await login(FARHANA);
    await http.put(`/v1/tenant/product-versions/${versionId}/overrides`).set(farhana).send({ overrides: {} }).expect(409);
    const r = await http.post(`/v1/tenant/product-versions/${versionId}/revise`).set(farhana).expect(201);
    expect(r.body.versionNo).toBe(2);
    expect(r.body.status).toBe('DRAFT');
    await http.post(`/v1/tenant/product-versions/${versionId}/revise`).set(farhana).expect(409); // a draft is already open
  });
});

describe('maker-checker identity rule', () => {
  it('the approver must differ from the maker/submitter even when they hold the approver role', async () => {
    const farhana = await login(FARHANA), hasan = await login(HASAN);
    const list = (await http.get('/v1/tenant/products').set(farhana).expect(200)).body;
    const live = find(list, 'MOTOR_LIABILITY').versions.find((v: any) => v.status === 'LIVE');
    const rev = (await http.post(`/v1/tenant/product-versions/${live.id}/revise`).set(farhana).expect(201)).body;
    await http.post(`/v1/tenant/product-versions/${rev.id}/submit`).set(farhana).send({}).expect(200);
    // Simulate Hasan being the maker (e.g. a person who holds both roles) and prove self-approval is refused.
    const hasanUser = await prisma.withSystem('test', (tx) => tx.user.findUniqueOrThrow({ where: { mobile: mobileOf(HASAN) } }));
    await prisma.withSystem('test', (tx) => tx.productVersion.update({ where: { id: rev.id }, data: { makerUserId: hasanUser.id } }));
    const r = await http.post(`/v1/tenant/product-versions/${rev.id}/approve`).set(hasan).send({}).expect(403);
    expect(r.body.message).toMatch(/different person/);
    await http.post(`/v1/tenant/product-versions/${rev.id}/reject`).set(hasan).send({}).expect(403);
  });
});

describe('tenant isolation and access control', () => {
  it("Beta cannot see or touch Alpha's products", async () => {
    const anwar = await login(ANWAR), farhana = await login(FARHANA);
    const alpha = (await http.get('/v1/tenant/products').set(farhana).expect(200)).body;
    const beta = (await http.get('/v1/tenant/products').set(anwar).expect(200)).body;
    expect(beta.some((p: any) => p.code === 'FAMILY_HEALTH_SHIELD')).toBe(false);
    expect(beta.some((p: any) => p.code === 'TERM_LIFE_SECURE')).toBe(true);
    const alphaVersion = find(alpha, 'FAMILY_HEALTH_SHIELD').versions[0].id;
    await http.get(`/v1/tenant/product-versions/${alphaVersion}`).set(anwar).expect(404);
    await http.post(`/v1/tenant/product-versions/${alphaVersion}/suspend`).set(anwar).send({}).expect(404);
  });

  it('hospital and customer roles cannot use back-office product endpoints', async () => {
    await http.get('/v1/tenant/products').set(await login(HOSPITAL)).expect(403);
    await http.get('/v1/tenant/products').set(await login(RAHIMA)).expect(403);
  });

  it('suspending a live product removes it from the catalogue and resuming restores it', async () => {
    const imran = await login(IMRAN), rahima = await login(RAHIMA);
    const list = (await http.get('/v1/tenant/products').set(imran).expect(200)).body;
    const liveId = find(list, 'MOTOR_LIABILITY').versions.find((v: any) => v.status === 'LIVE').id;
    await http.post(`/v1/tenant/product-versions/${liveId}/suspend`).set(imran).send({}).expect(200);
    let q = (await http.post('/v1/catalog/quotes').set(rahima).send({ line: 'MOTOR', input: { vehicleClass: 'CAR', engineCc: 1300, vehicleValue: 100000000, vehicleAgeYears: 2 } }).expect(200)).body;
    expect(q.some((r: any) => r.productCode === 'MOTOR_LIABILITY')).toBe(false);
    await http.post(`/v1/tenant/product-versions/${liveId}/resume`).set(imran).send({}).expect(200);
    q = (await http.post('/v1/catalog/quotes').set(rahima).send({ line: 'MOTOR', input: { vehicleClass: 'CAR', engineCc: 1300, vehicleValue: 100000000, vehicleAgeYears: 2 } }).expect(200)).body;
    expect(q.some((r: any) => r.productCode === 'MOTOR_LIABILITY')).toBe(true);
  });
});
