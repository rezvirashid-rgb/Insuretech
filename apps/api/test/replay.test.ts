import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import freshBooks from './global-setup';
import { openWorld, P, type World } from './world';

let w: World; const PM = 3;
beforeAll(async () => { await freshBooks(); w = await openWorld(); }, 60000);
afterAll(async () => { await w.close(); await freshBooks(); });
const V = '/v1/tenant/product-versions', { UW, ADMIN, CEO, RAHIMA, KARIM, HOSPITAL, BETA_MANAGER } = P;
const live = async (code: string) => (await w.get(PM, '/v1/tenant/products')).find((p: any) => p.code === code).versions.find((v: any) => v.status === 'LIVE').id as string;
/** Doubles the value of every rate of a health product. */
const dearer = (d: any) => ({ tables: d.tables.map((t: any) => ({ ...t, rows: t.rows.map((r: any) => ({ ...r, value: r.value * 2 })) })) });

describe('replay before launch', () => {
  let draft: string, first: any, code: string;
  it('real sales and a claim become the history', async () => {
    const p = await w.buy(RAHIMA, { age: 35, plan: 'SILVER' }); await w.buy(KARIM, { age: 52, plan: 'GOLD' }); await w.advance(40); await w.bill(p.id, 80_000, w.day(-1), RAHIMA);
    code = 'FAMILY_HEALTH_SHIELD'; draft = (await w.post(PM, `${V}/${await live(code)}/revise`)).id;
  });
  it('an untouched revision changes nothing, and live claims are reproduced to the paisa', async () => {
    const r = (await w.post(PM, `${V}/${draft}/replay`)).report; expect(r).toMatchObject({ empty: false, policies: 2, claims: 1, reproduced: { same: 1, of: 1 } });
    expect(r.premium).toMatchObject({ compared: 2, same: 2, changeBps: 0 }); expect(r.claimCost.changeBps).toBe(0); expect(r.claimCost.beforePaisa).toBeGreaterThan(0); expect(r.shifts).toEqual({ customers: [], quotes: [] });
  });
  it('a price rise is shown in taka and per age group', async () => {
    const d = (await w.get(PM, `${V}/${draft}`)).definition; await w.put(PM, `${V}/${draft}/overrides`, { overrides: dearer(d) });
    const tests = (await w.get(PM, `${V}/${draft}`)).testCases; for (const t of tests) await w.http.delete(`${V}/${draft}/test-cases/${t.id}`).set(await w.as(PM)).expect(200);
    first = await w.post(PM, `${V}/${draft}/replay`); expect(first.report.premium.dearer).toBe(2); expect(first.report.premium.changeBps).toBeGreaterThan(0); expect(first.report.groups).toHaveLength(2);
  });
  it('publishing refuses a missing, foreign or outdated replay, and a simulation is no replacement', async () => {
    const total = (await w.post(PM, `${V}/${draft}/preview-quote`, { input: { age: 35, plan: 'SILVER' } })).premium.total;
    await w.post(PM, `${V}/${draft}/test-cases`, { name: '35 Silver', input: { age: 35, plan: 'SILVER' }, expect: { total, status: 'OK' } });
    const d = (await w.get(PM, `${V}/${draft}`)).overrides; await w.put(PM, `${V}/${draft}/overrides`, { overrides: { ...d, description: { en: 'New text' } } }); // the rules changed after the replay
    await w.post(PM, `${V}/${draft}/submit`); await w.post(UW, `${V}/${draft}/approve`, { note: 'OK' });
    const publish = (replayId?: string, s?: number) => w.post(ADMIN, `${V}/${draft}/publish`, { regulatoryApprovalRef: 'DEMO-1', replayId }, s);
    await publish(undefined, 422); await publish(first.id, 422);
    const other = await w.post(PM, `${V}/${await live('MOTOR_PRIVATE_CAR_COMP')}/replay`); await publish(other.id, 422);
    const sim = await w.post(CEO, '/v1/tenant/simulations', { scenario: 'FLOOD', households: 500, years: 2 }); await publish(sim.id, 422);
    const list = await w.get(PM, `${V}/${draft}/replays`); expect(list.every((x: any) => !x.current)).toBe(true);
    const now = await w.post(ADMIN, `${V}/${draft}/replay`); expect((await publish(now.id)).status).toBe('LIVE');
    const log = await w.prisma.withSystem('t', (tx) => tx.auditEvent.findFirst({ where: { action: 'product.publish', entityId: draft } })); expect(JSON.stringify(log!.after)).toContain(now.id);
  });
  it('a copy made into a new product is compared with the product it came from', async () => {
    const c = await w.post(PM, `${V}/${draft}/clone`, { code: 'SHIELD_COPY', name: { en: 'Shield copy' } }); expect((await w.post(PM, `${V}/${c.id}/replay`)).report).toMatchObject({ policies: 2, premium: { changeBps: 0 } });
  });
  it('a product with no history says so plainly', async () => {
    const d = (await w.get(PM, `${V}/${draft}`)).definition, n = await w.post(PM, '/v1/tenant/products', { definition: { ...d, code: 'BRAND_NEW' } }, 201);
    const r = await w.post(PM, `${V}/${n.id}/replay`); expect(r.report.empty).toBe(true); expect(r.comparedWith).toBeNull();
  });
  it('a question about religion is refused when the draft is saved', async () => {
    const d = (await w.get(PM, `${V}/${draft}`)).definition; await w.post(PM, '/v1/tenant/products', { definition: { ...d, code: 'NOT_ALLOWED', inputs: [...d.inputs, { key: 'religion', label: { en: 'Religion' }, type: 'boolean', required: false, default: false }] } }, 422);
  });
  it('outsiders see neither replays nor simulations', async () => { await w.post(BETA_MANAGER, `${V}/${draft}/replay`, {}, 403); await w.post(HOSPITAL, `${V}/${draft}/replay`, {}, 403); await w.get(RAHIMA, '/v1/tenant/simulations', undefined, 403); });
});

describe('Bangladesh in a box', () => {
  const finish = async (id: string) => { for (let i = 0; i < 200; i++) { const s = await w.get(CEO, `/v1/tenant/simulations/${id}`); if (s.status !== 'RUNNING') return s; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never finished'); };
  it('runs beside the app: the app answers while it works, a second run waits its turn', async () => {
    const s = await w.post(CEO, '/v1/tenant/simulations', { scenario: 'FLOOD', households: 20000, years: 50 }, 202); await w.post(CEO, '/v1/tenant/simulations', { scenario: 'DENGUE' }, 409);
    const t = Date.now(); await w.get(CEO, '/v1/tenant/products'); expect(Date.now() - t).toBeLessThan(1000);
    const r = await finish(s.id); expect(r.status).toBe('DONE'); expect(r.label).toBe('INVENTED_DATA_NOT_FOR_PRICING'); expect(r.result.years).toHaveLength(50); expect(r.result.stressed.beforePaisa).toBeLessThan(r.result.ordinary.beforePaisa);
    expect(JSON.stringify(r.result).length).toBeLessThan(20000); // totals only, no people
  }, 60000);
  it('the same seed gives the same result, and the label cannot be removed', async () => {
    const run = async () => finish((await w.post(CEO, '/v1/tenant/simulations', { scenario: 'DENGUE', households: 1000, years: 3, seed: 11 }, 202)).id), [a, b] = [await run(), await run()]; expect(a.result).toEqual(b.result);
    await expect(w.prisma.withSystem('t', (tx) => tx.simulation.update({ where: { id: a.id }, data: { label: 'REAL' } }))).rejects.toThrow();
    await w.post(CEO, '/v1/tenant/simulations', { scenario: 'FLOOD', households: 1_000_000 }, 400);
  });
});
