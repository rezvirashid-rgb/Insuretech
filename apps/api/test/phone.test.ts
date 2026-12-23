import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PayoutService } from '../src/modules/payouts/payout.service';
import { resetWorld } from '../src/seed/reset';
import { IDS } from '../src/seed/seed';
import { openWorld, P, type World } from './world';

/** The Bangla phone line (R4, slice 5, ADR-027). */
let w: World;
const { MANAGER, OFFICER, KARIM, RAHIMA } = P, T = IDS.tenantAlpha;
const db = (f: (tx: any) => Promise<any>): Promise<any> => w.prisma.withSystem('t', f);
const mobile = (n: number) => `+88017000000${String(n).padStart(2, '0')}`;
const ring = async (from: string) => {
  const c = (await w.http.post('/v1/demo/phone/calls').send({ from }).expect(200)).body;
  const send = async (b: object) => (await w.http.post(`/v1/demo/phone/calls/${c.id}`).send(b).expect(200)).body as { say: string; status: string };
  return { id: c.id as string, greeting: c.say as string, say: (say: string, noise?: number) => send({ say, noise }), key: (keys: string) => send({ keys }) };
};
const claims = () => db((tx) => tx.claim.count());

beforeAll(async () => {
  // Earlier files leave Rahima with several policies; the line would rightly ask a person which one.
  await resetWorld(process.env.DATABASE_URL_OWNER!);
  w = await openWorld();
  const q = (await w.post(RAHIMA, '/v1/catalog/quotes', { line: 'HEALTH', input: { age: 34, plan: 'SILVER' } }, 200)).find((x: any) => x.productCode === 'FAMILY_HEALTH_SHIELD');
  const p = await w.post(RAHIMA, '/v1/me/proposals', { quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured: { members: [{ name: 'Rahima' }] }, nominees: [], consentAccepted: true });
  await w.complete((await w.post(RAHIMA, `/v1/me/policies/${p.id}/pay`, { provider: 'BKASH' })).providerRef);
}, 90_000);
afterAll(async () => { await w.close(); await resetWorld(process.env.DATABASE_URL_OWNER!); }, 60_000);

describe('a call', () => {
  it('says it is an AI, asks consent, and ends without it', async () => {
    const c = await ring(mobile(19));
    expect(c.greeting).toContain('AI');
    expect((await c.key('2')).status).toBe('ENDED');
    await w.http.post(`/v1/demo/phone/calls/${c.id}`).send({ say: 'my money' }).expect(409);
  });

  it('gives a price to anyone, but nothing personal before the code is typed', async () => {
    const c = await ring(mobile(19)); await c.key('1');
    expect((await c.say('বন্যা কভারের দাম কত?')).say).toContain('চর সোনালী');
    expect((await c.say('চর সোনালী')).say).toContain('টাকা পাবেন না');
    expect((await c.say('আমার কি কভার আছে?')).say).toContain('কোড');
    // Saying the code aloud is not enough.
    expect((await c.say('123456')).say).toContain('বোতামে');
    expect((await c.key('123456')).say).toContain('স্বাস্থ্য কভার');
    const row = await db((tx) => tx.phoneCall.findUnique({ where: { id: c.id } }));
    expect(JSON.stringify(row.turns)).not.toContain('keys: 123456');
  });

  it('reads a claim back and opens it only from the keypad', async () => {
    const before = await claims();
    const c = await ring(mobile(19)); await c.key('1');
    await c.say('I was admitted to Demo City Hospital with dengue yesterday'); await c.key('123456');
    const back = await c.say('the bill is Tk 25,000');
    expect(back.say).toContain('Press 1'); expect(back.say).toContain('25,000');
    await c.say('yes open it');
    expect(await claims()).toBe(before);
    expect((await c.key('1')).say).toMatch(/CLM-ALPHA-\d+/);
    expect(await claims()).toBe(before + 1);
  });

  it('never gives one caller another person’s cover, and a number we do not know gets only a link', async () => {
    const c = await ring('+8801999999999'); await c.key('1');
    expect((await c.say('where is my money')).say).toMatch(/do not know this number/);
    expect(await db((tx) => tx.phoneCall.findUnique({ where: { id: c.id } }).then((r: any) => r.userId))).toBeNull();
  });

  it('passes to a person after two unclear answers, three wrong codes, or the key 0', async () => {
    const a = await ring(mobile(20)); await a.key('1'); await a.say('will it rain'); expect((await a.say('the weather is hot')).status).toBe('CALL_BACK');
    const b = await ring(mobile(19)); await b.key('1'); await b.say('my money'); await b.key('000000'); await b.key('111111'); expect((await b.key('222222')).status).toBe('CALL_BACK');
    const c = await ring(mobile(20)); expect((await c.key('0')).status).toBe('CALL_BACK');
    const list = await w.get(OFFICER, '/v1/tenant/phone');
    expect(list.filter((x: any) => x.status === 'CALL_BACK').length).toBeGreaterThanOrEqual(3);
    await w.post(OFFICER, `/v1/tenant/phone/${c.id}/called-back`, { note: 'Spoke to the caller' }, 200);
    await expect(w.get(KARIM, '/v1/tenant/phone')).rejects.toThrow(/403/);
  });

  it('a noisy line is not acted on, and a stopped helper hands over', async () => {
    const c = await ring(mobile(20)); await c.key('1');
    expect((await c.say('how much is flood cover in Nodipur', 1)).say).toContain('did not catch');
    await db((tx) => tx.agent.update({ where: { tenantId_code: { tenantId: T, code: 'voice_guide' } }, data: { status: 'SUSPENDED' } }));
    const d = await ring(mobile(19)); await d.key('1');
    expect((await d.say('price of flood cover in Nodipur')).status).toBe('CALL_BACK');
    await db((tx) => tx.agent.update({ where: { tenantId_code: { tenantId: T, code: 'voice_guide' } }, data: { status: 'ACTIVE' } }));
  });
});

describe('rewards', () => {
  const day = new Date(Date.UTC(2026, 1, 2));
  it('are off until two people switch them on, then pay once a year for one thing', async () => {
    expect((await w.get(RAHIMA, '/v1/me/rewards')).on).toBe(false);
    await w.post(RAHIMA, '/v1/me/rewards', { action: 'GOODS_RAISED', proof: 'Photo of the rice stored on the loft' }, 409);
    await db(async (tx) => tx.datedSetting.create({ data: { tenantId: T, key: 'REWARDS', versionNo: 50, value: { on: true, perRewardPaisa: 100_00, perYearPaisa: 150_00 }, effectiveFrom: day, status: 'APPROVED', reason: 'test', proposedByUserId: (await tx.user.findFirst()).id, decidedByUserId: (await tx.user.findFirst({ skip: 1 })).id, decidedAt: day } }));
    const a = await w.post(RAHIMA, '/v1/me/rewards', { action: 'GOODS_RAISED', proof: 'Photo of the rice stored on the loft' });
    await w.post(RAHIMA, '/v1/me/rewards', { action: 'GOODS_RAISED', proof: 'Photo of the rice stored on the loft' }, 409);
    await w.post(MANAGER, `/v1/tenant/rewards/${a.id}/decide`, { approve: true, note: 'Saw the photo of the loft' }, 200);
    await w.post(P.CHECKER, `/v1/tenant/rewards/${a.id}/release`, {}, 200);
    await new Promise((r) => setTimeout(r, 30)); await w.app.get(PayoutService).sweep(1000);
    expect((await db((tx) => tx.rewardClaim.findUnique({ where: { id: a.id } }))).status).toBe('PAID');
    // The budget holds: a second reward does not fit.
    const b = await w.post(RAHIMA, '/v1/me/rewards', { action: 'HEALTH_CHECK', proof: 'Report of the yearly health check' });
    await w.post(MANAGER, `/v1/tenant/rewards/${b.id}/decide`, { approve: true, note: 'Saw the report of the check' }, 409);
    await w.booksAgree();
  }, 60_000);
});
