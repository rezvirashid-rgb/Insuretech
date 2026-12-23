import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signedText } from '../src/modules/claims/capture.service';
import { openWorld, P, type World } from './world';

let w: World, policy: any;
const { RAHIMA, KARIM, OFFICER, MANAGER, CEO, BETA_MANAGER, HOSPITAL } = P;
beforeAll(async () => { w = await openWorld(); policy = await w.buy(RAHIMA, { age: 35, plan: 'SILVER' }); await w.advance(40); });
afterAll(async () => { await w.close(); });

const phone = () => { const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }); const { x, y } = publicKey.export({ format: 'jwk' }); return { privateKey, publicKey: { kty: 'EC', crv: 'P-256', x, y } }; };
const picture = (kb = 2) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(kb * 1024)]);
const mine = phone();
const ask = (o: { n?: number; policyId?: string; key?: object } = {}) => w.post(o.n ?? RAHIMA, '/v1/me/captures', { policyId: o.policyId ?? policy.id, publicKey: o.key ?? mine.publicKey });
/** Exactly what the phone does. `swap` lets a test change something after signing. */
const sealed = (r: any, image: Buffer, o: { key?: KeyObject; swap?: object; at?: string; lat?: number; lng?: number } = {}) => {
  const p = { capturedAt: o.at ?? new Date(Date.parse(r.issuedAt) + 5000).toISOString(), lat: o.lat, lng: o.lng };
  const text = signedText({ id: r.id, nonce: r.nonce, sha256: createHash('sha256').update(image).digest('hex'), capturedAt: new Date(p.capturedAt), lat: o.lat, lng: o.lng });
  return { ...p, image: image.toString('base64'), signature: sign('sha256', Buffer.from(text), { key: o.key ?? mine.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64'), ...o.swap };
};
const send = (id: string, body: object, status?: number, n: number = RAHIMA) => w.post(n, `/v1/me/captures/${id}/seal`, body, status);
const take = async (image = picture()) => { const r = await ask(); await send(r.id, sealed(r, image, { lat: 23.8, lng: 90.4 })); return r.id as string; };

describe('signed photos', () => {
  it('a photo that answers our request is sealed, also a large one', async () => {
    const r = await ask(), image = picture(1200); const s = await send(r.id, sealed(r, image, { lat: 23.8103, lng: 90.4125 }));
    expect(s).toMatchObject({ sha256: createHash('sha256').update(image).digest('hex'), located: true });
  });
  it('a changed picture, place or time is refused', async () => {
    const r = await ask(), image = picture(), other = Buffer.from(image); other[900] ^= 1; const here = { lat: 23.8, lng: 90.4 };
    await send(r.id, sealed(r, image, { swap: { image: other.toString('base64') } }), 422);
    await send(r.id, sealed(r, image, { ...here, swap: { lat: 23.9 } }), 422);
    await send(r.id, sealed(r, image, { swap: { capturedAt: new Date(Date.parse(r.issuedAt) + 6000).toISOString() } }), 422);
    await send(r.id, sealed(r, image, { swap: { lat: 23.8 } }), 400);
    await send(r.id, sealed(r, image, here)); // the honest one still works after failed tries
  });
  it('a used request, an expired one, a wrong key, an old picture and a non-picture are refused', async () => {
    const r = await ask(), a = sealed(r, picture()), b = sealed(r, picture());
    const codes = await Promise.all([a, b].map(async (x) => (await w.http.post(`/v1/me/captures/${r.id}/seal`).set(await w.as(RAHIMA)).send(x)).status)); expect(codes.sort()).toEqual([200, 409]);
    const r2 = await ask(), good = sealed(r2, picture()); await send(r2.id, { ...good, signature: a.signature }, 422); // a signature from another request
    await send(r2.id, sealed(r2, picture(), { key: phone().privateKey }), 422); await send(r2.id, sealed(r2, picture(), { at: new Date(Date.parse(r2.issuedAt) - 3600_000).toISOString() }), 422);
    await send(r2.id, sealed(r2, Buffer.from('%PDF-1.7 not a picture at all')), 422); await send(r2.id, sealed(r2, picture(1480)), 400); await send(r2.id, sealed(r2, picture(1700)), 413);
    await send(r2.id, good, 404, KARIM); await w.advance(1); await send(r2.id, good, 409);
    await w.post(RAHIMA, '/v1/me/captures', { policyId: policy.id, publicKey: { ...mine.publicKey, x: 'A'.repeat(43) } }, 422); await w.post(KARIM, '/v1/me/captures', { policyId: policy.id, publicKey: mine.publicKey }, 404); await w.post(HOSPITAL, '/v1/me/captures', { policyId: policy.id, publicKey: mine.publicKey }, 403);
  });
  it('photos join one claim as evidence, staff see them checked, and nobody else does', async () => {
    const c = await w.bill(policy.id, 9000, w.day(-1)), id = await take(), unsealed = (await ask()).id;
    await w.post(RAHIMA, `/v1/me/claims/${c.id}/photos`, { captureIds: [id, unsealed] }, 409); await w.post(KARIM, `/v1/me/claims/${c.id}/photos`, { captureIds: [id] }, 404);
    expect((await w.post(RAHIMA, `/v1/me/claims/${c.id}/photos`, { captureIds: [id] })).attached).toBe(1);
    const c2 = await w.bill(policy.id, 7000, w.day(-2)); await w.post(RAHIMA, `/v1/me/claims/${c2.id}/photos`, { captureIds: [id] }, 409);
    const d = await w.get(OFFICER, `/v1/tenant/claims/${c.id}`); expect(d.captures).toMatchObject([{ id, lat: 23.8, lng: 90.4 }]); expect(d.captures[0].image).toBeUndefined();
    expect(await w.get(OFFICER, `/v1/tenant/claims/${c.id}/photos/${id}`)).toMatchObject({ mime: 'image/jpeg', unchanged: true });
    await w.get(OFFICER, `/v1/tenant/claims/${c2.id}/photos/${id}`, undefined, 404); await w.get(BETA_MANAGER, `/v1/tenant/claims/${c.id}/photos/${id}`, undefined, 404);
    const [e] = await w.prisma.withSystem('t', (tx) => tx.evidence.findMany({ where: { subjectId: c.id, source: 'signed_capture' } })); expect(e).toMatchObject({ kind: 'PHOTO', sha256: d.captures[0].sha256 });
    await expect(w.prisma.withSystem('t', (tx) => tx.capture.update({ where: { id }, data: { image: picture() } }))).rejects.toThrow(/cannot be changed/); await expect(w.prisma.withSystem('t', (tx) => tx.capture.update({ where: { id }, data: { claimId: c2.id } }))).rejects.toThrow(/already belongs/);
  });
  it('the same picture signed again for a second claim raises a signal, and a finished claim takes no more photos', async () => {
    const image = picture(), a = await w.bill(policy.id, 5000, w.day(-3)), b = await w.bill(policy.id, 4000, w.day(-4));
    for (const c of [a, b]) { const r = await ask(); await send(r.id, sealed(r, image)); await w.post(RAHIMA, `/v1/me/claims/${c.id}/photos`, { captureIds: [r.id] }); }
    expect((await w.get(OFFICER, `/v1/tenant/claims/${b.id}`)).signals.map((s: any) => s.code)).toContain('PHOTO_REUSE');
    await w.post(MANAGER, `/v1/tenant/claims/${a.id}/reject`, { reason: 'Test of a closed claim' }); await w.post(RAHIMA, `/v1/me/claims/${a.id}/photos`, { captureIds: [await take()] }, 409);
  });
  it('a car claim can be opened with signed photos only, and never without any photo', async () => {
    const input = { vehicleValue: 200000000, vehicleAgeYears: 3, engineCc: 1500 }, q = (await w.post(RAHIMA, '/v1/catalog/quotes', { line: 'MOTOR', input }, 200)).find((x: any) => x.status === 'OK' && x.insurer.code === 'ALPHA');
    const car = await w.buy(RAHIMA, input, { line: 'MOTOR', code: q.productCode }), r = await ask({ policyId: car.id }); await send(r.id, sealed(r, picture()));
    const f = { policyId: car.id, lossDate: w.day(0).slice(0, 10), description: 'Bumper broken' }; await w.post(RAHIMA, '/v1/me/motor-claims', f, 400); await w.post(RAHIMA, '/v1/me/motor-claims', { ...f, captureIds: [await take()] }, 409); // a photo for another policy
    const c = await w.post(RAHIMA, '/v1/me/motor-claims', { ...f, captureIds: [r.id] }); expect((await w.get(OFFICER, `/v1/tenant/claims/${c.id}`)).captures).toHaveLength(1);
  });
});

describe('would I be paid, before buying', () => {
  const quote = async (input: object = { age: 35, plan: 'SILVER' }) => (await w.post(KARIM, '/v1/catalog/quotes', { line: 'HEALTH', input }, 200)).find((q: any) => q.productCode === 'FAMILY_HEALTH_SHIELD');
  const on = async (question: string, afterDays?: number) => w.post(KARIM, `/v1/me/quotes/${(await quote()).quoteId}/ask`, { question, afterDays });
  it('gives the answer the claim would get, and always says the waiting period', async () => {
    const yes = await on('Would I be paid for a hospital stay costing Tk 80,000?'); expect(yes.verdict).toBe('LIKELY_COVERED'); expect(yes.calculation.payablePaisa).toBe(80_000_00); expect(yes.answer).toMatch(/starts 30 days after you buy/); expect(yes.disclosure).toMatch(/not a promise/);
    expect(await on('Hospital stay Tk 80,000?', 5)).toMatchObject({ verdict: 'NOT_COVERED_NOW', calculation: { reasonCode: 'WAITING_PERIOD', payablePaisa: 0 } });
    expect((await on('Hospital stay costing Tk 9,00,000?')).verdict).toBe('PARTLY_COVERED'); expect((await on('Is cosmetic surgery covered?')).verdict).toBe('MAY_BE_EXCLUDED');
    expect((await on('হাসপাতালে ভর্তি হলে ৮০,০০০ টাকা পাব?')).answer).toMatch(/দিন পর/); expect((await on('Who gets the money, my nominee?')).answer).toMatch(/when you buy/);
  });
  it('agrees with the same question after buying', async () => {
    const before = await on('hospital stay costing Tk 6,00,000?'); const p = await w.buy(KARIM, { age: 35, plan: 'SILVER' }); await w.advance(31);
    const after = await w.post(KARIM, `/v1/me/policies/${p.id}/ask`, { question: 'hospital stay costing Tk 6,00,000?' }); expect(after.calculation).toEqual(before.calculation);
  });
  it('is refused on an expired, unusable or unknown quote, and stops with the agent', async () => {
    const q = await quote(); await w.advance(31); await w.post(KARIM, `/v1/me/quotes/${q.quoteId}/ask`, { question: 'hospital?' }, 409); await w.post(KARIM, `/v1/me/quotes/${policy.id}/ask`, { question: 'hospital?' }, 404);
    const bad = await quote({ age: 80, plan: 'SILVER' }); if (bad.quoteId) await w.post(KARIM, `/v1/me/quotes/${bad.quoteId}/ask`, { question: 'hospital?' }, 409);
    await w.post(CEO, '/v1/tenant/agents/policy_explainer/suspend', { reason: 'Test of the off switch' }); const f = await quote(); await w.post(KARIM, `/v1/me/quotes/${f.quoteId}/ask`, { question: 'hospital?' }, 409); await w.post(CEO, '/v1/tenant/agents/policy_explainer/resume', { reason: 'Test finished' });
  });
});

describe('wording', () => {
  const text = (x: any) => JSON.stringify(x.sections);
  it('is the same document on the quote and on the policy, and follows an upgrade', async () => {
    const q = (await w.post(KARIM, '/v1/catalog/quotes', { line: 'HEALTH', input: { age: 35, plan: 'SILVER' } }, 200)).find((x: any) => x.productCode === 'FAMILY_HEALTH_SHIELD'), before = await w.get(KARIM, `/v1/catalog/quotes/${q.quoteId}/wording`);
    const p = await w.buy(KARIM, { age: 35, plan: 'SILVER' }), doc = await w.get(KARIM, `/v1/me/policies/${p.id}/wording`); expect(text(doc)).toBe(text(before)); expect(doc.policyNumber).toBe(p.number); expect(text(doc)).toMatch(/Tk 5,00,000/);
    const e = await w.post(KARIM, `/v1/me/policies/${p.id}/changes`, { plan: 'GOLD' }); await w.pay(KARIM, e.obligationId); expect(text(await w.get(KARIM, `/v1/me/policies/${p.id}/wording`))).not.toBe(text(doc));
    await w.get(RAHIMA, `/v1/me/policies/${p.id}/wording`, undefined, 404); const v = (await w.get(KARIM, '/v1/catalog/products?line=HEALTH'))[0]; expect((await w.get(KARIM, `/v1/catalog/products/${v.versionId}/wording`)).sections.length).toBeGreaterThan(4); await w.get(CEO, `/v1/tenant/product-versions/${policy.productVersionId ?? v.versionId}/wording`);
  });
});
