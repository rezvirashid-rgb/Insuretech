import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { expect } from 'vitest';
import { createApp } from '../src/bootstrap';
import { ClockService } from '../src/platform/clock/clock.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { mobileOf } from '../src/seed/seed';

export const P = { ADMIN: 2, UW: 4, OFFICER: 5, MANAGER: 6, MAKER: 7, CHECKER: 8, CEO: 9, HOSPITAL: 12, GARAGE: 13, SURVEYOR: 14, HR: 18, RAHIMA: 19, KARIM: 20, BETA_MANAGER: 22, BETA_CEO: 23 } as const;
export const DAY = 86400;

/** The whole API with a clock the test can move, and short helpers for the journeys every core test needs. */
export async function openWorld() {
  const app: INestApplication = await createApp(); await app.init();
  const http = request(app.getHttpServer()), prisma = app.get(PrismaService), clock = app.get(ClockService);
  const tokens = new Map<number, { Authorization: string }>();
  let gone = 0;
  const as = async (n: number) => {
    if (!tokens.has(n)) {
      const mobile = mobileOf(n);
      await prisma.withSystem('t', (tx) => tx.otpChallenge.deleteMany({ where: { mobile } }));
      await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
      tokens.set(n, { Authorization: `Bearer ${(await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(200)).body.accessToken}` });
    }
    return tokens.get(n)!;
  };
  const call = (method: 'get' | 'post' | 'put') => async (n: number, path: string, body?: object, status = method === 'get' ? 200 : undefined) => {
    const r = http[method](path).set(await as(n)); const res = method === 'get' ? await r : await r.send(body ?? {});
    if (status ? res.status !== status : res.status >= 300) throw new Error(`${method} ${path} as ${n}: ${res.status} ${JSON.stringify(res.body).slice(0, 400)}`);
    return res.body;
  };
  const get = call('get'), post = call('post');
  const complete = async (ref: string) => (await http.post(`/v1/demo/payments/${ref}/complete`).send({}).expect(200)).body;
  /** Real time plus the days this test has moved. */
  const day = (d = 0) => new Date(Date.now() + (gone + d) * DAY * 1000).toISOString();
  return {
    app, http, prisma, clock, as, get, post, put: call('put'), complete, day,
    advance: async (days: number) => { await clock.advance(null, days * DAY); gone += days; },
    async propose(n: number, input: object, o: { code?: string; line?: string; paymentFrequency?: string } = {}) {
      const q = (await post(n, '/v1/catalog/quotes', { line: o.line ?? 'HEALTH', input }, 200)).find((x: any) => x.productCode === (o.code ?? 'FAMILY_HEALTH_SHIELD'));
      return post(n, '/v1/me/proposals', { quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured: { members: [{ name: 'Rahima' }], registration: 'DHA-11-2233', chassis: 'CH-0001' }, nominees: [], consentAccepted: true, paymentFrequency: o.paymentFrequency });
    },
    async buy(n: number, input: object, o: { code?: string; line?: string; paymentFrequency?: string } = {}) {
      const p = await this.propose(n, input, o);
      await complete((await post(n, `/v1/me/policies/${p.id}/pay`, { provider: 'BKASH' })).providerRef);
      return get(n, `/v1/me/policies/${p.id}`);
    },
    async pay(n: number, obligationId: string) { return complete((await post(n, `/v1/me/obligations/${obligationId}/pay`, { provider: 'NAGAD' })).providerRef); },
    billing: (n: number, id: string) => get(n, `/v1/me/policies/${id}/billing`),
    bill: (id: string, taka: number, on: string, n: number = P.RAHIMA) => post(n, '/v1/me/claims', { policyId: id, hospitalName: 'Clinic', diagnosis: 'Fever', admissionDate: on.slice(0, 10), lines: [{ benefit: 'HOSPITALISATION', description: `Stay ${taka}`, amountPaisa: taka * 100 }] }),
    async booksAgree() {
      const t = await get(P.MAKER, '/v1/tenant/ledger/trial-balance');
      expect(t.differencePaisa).toBe(0); expect(t.checks.filter((c: any) => !c.ok)).toEqual([]);
      return t;
    },
    close: async () => { await clock.reset(null); await app.close(); },
  };
}
export type World = Awaited<ReturnType<typeof openWorld>>;
