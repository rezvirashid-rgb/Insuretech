import { afterAll, beforeAll, expect, it } from 'vitest';
import { openWorld, P, type World } from './world';

/** Small read endpoints the R2 screens depend on. */
let w: World;
const { RAHIMA, KARIM, HR, HOSPITAL, OFFICER } = P;
beforeAll(async () => { w = await openWorld(); });
afterAll(async () => { await w.close(); });

it('the buying page shows each way to pay, and the first instalment it names is the one charged', async () => {
  const quotes = await w.post(RAHIMA, '/v1/catalog/quotes', { line: 'HEALTH', input: { age: 35, plan: 'SILVER' } }), q = quotes.find((x: any) => x.productCode === 'FAMILY_HEALTH_SHIELD');
  const s = await w.get(RAHIMA, `/v1/catalog/quotes/${q.quoteId}`);
  expect(s).toMatchObject({ line: 'HEALTH', expired: false, graceDays: 30, totalPaisa: q.premium.total });
  const monthly = s.payments.find((x: any) => x.frequency === 'MONTHLY'); expect(monthly.count).toBe(12); expect(s.payments.find((x: any) => x.frequency === 'ANNUAL')).toMatchObject({ count: 1, firstPaisa: q.premium.total });
  const p = await w.buy(RAHIMA, { age: 35, plan: 'SILVER' }, { paymentFrequency: 'MONTHLY' }); expect((await w.billing(RAHIMA, p.id)).instalments[0].amountPaisa).toBe(monthly.firstPaisa);
  await w.get(RAHIMA, '/v1/catalog/quotes/00000000-0000-4000-8000-000000000000', undefined, 404);
});
it('a policy says which details its owner can change; nothing about price or health is among them', async () => {
  const p = (await w.get(RAHIMA, '/v1/me/policies'))[0]; expect(p.changeable.map((f: any) => f.key).sort()).toEqual(['children', 'plan', 'spouse']);
});
it('HR lists its own groups without any health or claim data; other roles cannot', async () => {
  const csv = Array.from({ length: 10 }, (_, i) => `S${i + 1},Worker ${i + 1},${25 + i}`).join('\n'), g = await w.post(HR, '/v1/tenant/group-policies', { csv, plan: 'BASIC' });
  const list = await w.get(HR, '/v1/tenant/group-policies'); expect(list.map((x: any) => x.id)).toContain(g.id); expect(Object.keys(list[0]).sort()).toEqual(['createdAt', 'id', 'input', 'number', 'paymentFrequency', 'premiumPaisa', 'status']);
  await w.get(OFFICER, '/v1/tenant/group-policies', undefined, 403);
});
it('an admission without a date counts from now, and names the policyholder', async () => {
  const q = (await w.post(KARIM, '/v1/catalog/quotes', { line: 'HEALTH', input: { age: 35, plan: 'SILVER' } })).find((x: any) => x.productCode === 'FAMILY_HEALTH_SHIELD');
  const made = await w.post(KARIM, '/v1/me/proposals', { quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured: {}, nominees: [], consentAccepted: true });
  await w.complete((await w.post(KARIM, `/v1/me/policies/${made.id}/pay`, { provider: 'BKASH' })).providerRef); const p = await w.get(KARIM, `/v1/me/policies/${made.id}`); await w.advance(35);
  const a = await w.post(HOSPITAL, '/v1/hospital/admissions', { ecardToken: p.ecardToken, externalRef: 'SCR-1', reason: 'Dengue fever' });
  expect(a.claimNo).toMatch(/^CLM-ALPHA/); expect(a.memberName).toMatch(/Karim/);
  const row = (await w.get(HOSPITAL, '/v1/hospital/admissions')).find((x: any) => x.externalRef === 'SCR-1'); expect(row.admittedAt.slice(0, 10)).toBe(w.day(0).slice(0, 10));
});
