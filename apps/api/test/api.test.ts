import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { OutboxService } from '../src/platform/outbox/outbox.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { resetEnvCache } from '../src/platform/env';
import { mobileOf } from '../prisma/seed';

let app: INestApplication;
let http: ReturnType<typeof request>;
let prisma: PrismaService;

const ALPHA_ADMIN = 2, CLAIMS_OFFICER = 5, BETA_ADMIN = 11, HOSPITAL = 12, RAHIMA = 19, COMPLIANCE = 10;

beforeAll(async () => {
  app = await createApp();
  await app.init();
  http = request(app.getHttpServer());
  prisma = app.get(PrismaService);
});
afterAll(async () => { await app.close(); });

async function login(n: number) {
  const mobile = mobileOf(n);
  // Test helper only: the per-mobile OTP rate limit is exercised by its own dedicated test.
  await prisma.withSystem('test: reset otp', (tx) => tx.otpChallenge.deleteMany({ where: { mobile } }));
  await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
  const r = await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(200);
  return r.body as { accessToken: string; refreshToken: string; memberships: any[]; activeMembershipId: string; user: any };
}
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('OTP authentication', () => {
  it('sends an OTP to the mock SMS gateway and logs the user in', async () => {
    const s = await login(RAHIMA);
    expect(s.accessToken).toBeTruthy();
    expect(s.memberships[0].roles).toEqual(['CUSTOMER']);
    const sms = await http.get('/v1/demo/sms').query({ mobile: mobileOf(RAHIMA) }).expect(200);
    expect(sms.body[0].body).toContain('123456');
    // The phone panel passes whatever the user typed; local-format lookups must find the same messages.
    const local = await http.get('/v1/demo/sms').query({ mobile: '01700000019' }).expect(200);
    expect(local.body[0].body).toContain('123456');
    expect((await http.get('/v1/demo/sms').query({ mobile: 'nonsense' }).expect(200)).body).toEqual([]);
  });

  it('normalises mobile formats and rejects invalid numbers', async () => {
    await http.post('/v1/auth/otp/request').send({ mobile: '01700000019' }).expect(200);
    await http.post('/v1/auth/otp/request').send({ mobile: '12345' }).expect(400);
    await http.post('/v1/auth/otp/request').send({}).expect(400);
  });

  it('locks a challenge after 5 wrong attempts, even if the right code is then supplied', async () => {
    const mobile = '+8801755500001';
    await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
    for (let i = 0; i < 5; i++) await http.post('/v1/auth/otp/verify').send({ mobile, code: '000000' }).expect(401);
    await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(401);
  });

  it('rate-limits OTP requests per mobile', async () => {
    const mobile = '+8801755500002';
    for (let i = 0; i < 3; i++) await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
    await http.post('/v1/auth/otp/request').send({ mobile }).expect(429);
  });

  it('auto-registers a new customer with a Universal Customer ID', async () => {
    const s = await login(0 + 77); // +880170000077 does not exist in the seed
    expect(s.memberships[0].roles).toEqual(['CUSTOMER']);
    const party = await prisma.withSystem('test', (tx) => tx.party.findUnique({ where: { userId: s.user.id } }));
    expect(party?.ucid).toMatch(/^RKK-[0-9A-Z]{5}-[0-9A-Z]{5}$/);
  });

  it('rotates refresh tokens and revokes all sessions when an old token is replayed', async () => {
    const s1 = await login(RAHIMA);
    const r = await http.post('/v1/auth/refresh').send({ refreshToken: s1.refreshToken }).expect(200);
    expect(r.body.refreshToken).not.toBe(s1.refreshToken);
    await http.post('/v1/auth/refresh').send({ refreshToken: s1.refreshToken }).expect(401); // reuse
    await http.post('/v1/auth/refresh').send({ refreshToken: r.body.refreshToken }).expect(401); // family revoked
  });

  it('rejects missing, malformed and tampered tokens', async () => {
    await http.get('/v1/auth/me').expect(401);
    await http.get('/v1/auth/me').set(bearer('garbage')).expect(401);
    const s = await login(RAHIMA);
    await http.get('/v1/auth/me').set(bearer(s.accessToken + 'x')).expect(401);
    await http.get('/v1/auth/me').set(bearer(s.accessToken)).expect(200);
  });

  it('refuses to switch to someone else\'s membership', async () => {
    const rahima = await login(RAHIMA);
    const admin = await login(ALPHA_ADMIN);
    await http.post('/v1/auth/switch').set(bearer(rahima.accessToken)).send({ membershipId: admin.activeMembershipId }).expect(401);
    await http.post('/v1/auth/switch').set(bearer(rahima.accessToken)).send({ membershipId: rahima.activeMembershipId }).expect(200);
  });
});

describe('tenant isolation and role scoping through the API', () => {
  it('requires authentication', async () => {
    await http.get('/v1/tenant/policyholders').expect(401);
  });

  it('each insurer sees only its own policyholders (one UCID, two insurers)', async () => {
    const a = await login(ALPHA_ADMIN), b = await login(BETA_ADMIN);
    const alpha = await http.get('/v1/tenant/policyholders').set(bearer(a.accessToken)).expect(200);
    const beta = await http.get('/v1/tenant/policyholders').set(bearer(b.accessToken)).expect(200);
    expect(alpha.body.map((x: any) => x.insurerCustomerNo).sort()).toEqual(['ALPHA-C-0001', 'ALPHA-C-0002']);
    expect(beta.body.map((x: any) => x.insurerCustomerNo)).toEqual(['BETA-9001']);
    const rahimaAtAlpha = alpha.body.find((x: any) => x.insurerCustomerNo === 'ALPHA-C-0001');
    expect(rahimaAtAlpha.ucid).toBe(beta.body[0].ucid); // same customer, different insurer numbers
  });

  it('hospital and customer users cannot use insurer endpoints', async () => {
    await http.get('/v1/tenant/policyholders').set(bearer((await login(HOSPITAL)).accessToken)).expect(403);
    await http.get('/v1/tenant/policyholders').set(bearer((await login(RAHIMA)).accessToken)).expect(403);
  });

  it('enforces roles within an insurer (claims officer may read but not create)', async () => {
    const t = (await login(CLAIMS_OFFICER)).accessToken;
    await http.get('/v1/tenant/policyholders').set(bearer(t)).expect(200);
    await http.post('/v1/tenant/policyholders').set(bearer(t)).send({ fullName: 'Test Person', insurerCustomerNo: 'ALPHA-X-1' }).expect(403);
    await http.get('/v1/tenant/organizations').set(bearer(t)).expect(403);
  });

  it('organization list excludes other insurers', async () => {
    const orgs = await http.get('/v1/tenant/organizations').set(bearer((await login(ALPHA_ADMIN)).accessToken)).expect(200);
    const names = orgs.body.map((o: any) => o.name);
    expect(names).toContain('Alpha Demo Insurance Ltd');
    expect(names).not.toContain('Beta Demo Life Insurance Ltd');
  });
});

describe('writes: validation, idempotency, audit and outbox', () => {
  it('creates a policyholder, reuses the UCID for a known mobile, audits and emits an event exactly once', async () => {
    const t = (await login(BETA_ADMIN)).accessToken;
    const key = 'idem-' + Date.now() + '-aaaa';
    const body = { fullName: 'Karim', mobile: mobileOf(20), insurerCustomerNo: 'BETA-9002' };
    const first = await http.post('/v1/tenant/policyholders').set(bearer(t)).set('Idempotency-Key', key).send(body).expect(201);
    expect(first.body.ucid).toBe('RKK-DEMO2-KARM1'); // Karim already has a UCID from Alpha

    const replay = await http.post('/v1/tenant/policyholders').set(bearer(t)).set('Idempotency-Key', key).send(body).expect(201);
    expect(replay.body).toEqual(first.body);

    await http.post('/v1/tenant/policyholders').set(bearer(t)).set('Idempotency-Key', key).send({ ...body, insurerCustomerNo: 'OTHER' }).expect(422);

    const count = await prisma.withSystem('test', (tx) => tx.policyholderLink.count({ where: { insurerCustomerNo: 'BETA-9002' } }));
    expect(count).toBe(1);

    const outbox = app.get(OutboxService);
    const seen: string[] = [];
    outbox.bus.on('PolicyholderCreated', (e: any) => seen.push(e.payload.linkId));
    // One call sends a batch of at most 50, and earlier test files may have left more than that waiting.
    while ((await outbox.dispatchPending()) > 0) { /* next batch */ }
    expect(await outbox.dispatchPending()).toBe(0);
    expect(seen.filter((id) => id === first.body.id)).toHaveLength(1); // published, and not twice
  });

  it('rejects invalid input and duplicate customer numbers', async () => {
    const t = (await login(ALPHA_ADMIN)).accessToken;
    await http.post('/v1/tenant/policyholders').set(bearer(t)).send({ fullName: 'A' }).expect(400);
    await http.post('/v1/tenant/policyholders').set(bearer(t)).send({ fullName: 'Valid Name', mobile: '999', insurerCustomerNo: 'ALPHA-N-1' }).expect(400);
    await http.post('/v1/tenant/policyholders').set(bearer(t)).send({ fullName: 'Dup', insurerCustomerNo: 'ALPHA-C-0001' }).expect(409);
  });

  it('keeps an intact, tamper-evident audit chain per tenant', async () => {
    const admin = (await login(ALPHA_ADMIN)).accessToken;
    await http.post('/v1/tenant/policyholders').set(bearer(admin)).send({ fullName: 'Audit Subject', insurerCustomerNo: 'ALPHA-C-0003' }).expect(201);
    const t = (await login(COMPLIANCE)).accessToken;
    const v = await http.get('/v1/tenant/audit/verify').set(bearer(t)).expect(200);
    expect(v.body.ok).toBe(true);
    expect(v.body.count).toBeGreaterThan(0);
    const trail = await http.get('/v1/tenant/audit').set(bearer(t)).expect(200);
    expect(trail.body.map((e: any) => e.action)).toContain('policyholder.created');
  });

  it('redacts sensitive fields before they reach the audit trail', async () => {
    const rahima = await login(RAHIMA);
    await http.post('/v1/auth/switch').set(bearer(rahima.accessToken))
      .send({ membershipId: rahima.activeMembershipId, code: '987654', refreshToken: 'super-secret-token' }).expect(200);
    const rows = await prisma.withSystem('test', (tx) => tx.auditEvent.findMany({ where: { action: 'http.POST /v1/auth/switch' }, orderBy: { id: 'desc' }, take: 5 }));
    const dump = JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    expect(rows.length).toBeGreaterThan(0);
    expect(dump).toContain('[redacted]');
    expect(dump).not.toContain('987654');
    expect(dump).not.toContain('super-secret-token');
  });
});

describe('demo director', () => {
  it('lists seeded personas and logs in as one', async () => {
    const p = await http.get('/v1/demo/personas').expect(200);
    expect(p.body.length).toBeGreaterThanOrEqual(21);
    const hospital = p.body.find((x: any) => x.roles.includes('HOSPITAL_DESK'));
    const s = await http.post('/v1/demo/login-as').send({ userId: hospital.userId, membershipId: hospital.membershipId }).expect(200);
    expect(s.body.memberships[0].portal).toBe('partner');
  });

  it('time-travels the business clock and resets it', async () => {
    const before = new Date((await http.get('/v1/demo/clock').expect(200)).body.now).getTime();
    await http.post('/v1/demo/clock/advance').send({ days: 30 }).expect(200);
    const after = new Date((await http.get('/v1/demo/clock').expect(200)).body.now).getTime();
    expect(after - before).toBeGreaterThan(29 * 86400_000);
    await http.post('/v1/demo/clock/reset').expect(200);
    const reset = new Date((await http.get('/v1/demo/clock').expect(200)).body.now).getTime();
    expect(Math.abs(reset - Date.now())).toBeLessThan(5000);
  });

  it('is invisible (404) when DEMO_MODE is off', async () => {
    process.env.DEMO_MODE = 'false'; delete process.env.DEMO_FIXED_OTP; resetEnvCache();
    try {
      await http.get('/v1/demo/personas').expect(404);
      await http.post('/v1/demo/login-as').send({ userId: '00000000-0000-4000-8000-000000000001' }).expect(404);
    } finally {
      process.env.DEMO_MODE = 'true'; process.env.DEMO_FIXED_OTP = '123456'; resetEnvCache();
    }
  });
});

describe('platform', () => {
  it('health check and security headers', async () => {
    const r = await http.get('/health').expect(200);
    expect(r.body.status).toBe('ok');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-correlation-id']).toBeTruthy();
  });
});
