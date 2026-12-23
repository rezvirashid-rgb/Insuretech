import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClimateService } from '../src/modules/climate/climate.service';
import { CessionService } from '../src/modules/reinsurance/cession.service';
import { IDS } from '../src/seed/seed';
import { openWorld, P, type World } from './world';

/** Climate cover on sale (R4, slice 2, ADR-024). */
let w: World, climate: ClimateService;
const { RAHIMA, KARIM, HR, MAKER, UW, OFFICER } = P, T = IDS.tenantAlpha;
beforeAll(async () => { w = await openWorld(); climate = w.app.get(ClimateService);
  // Other test files share this database and may have been later in time. Start after their last measurement.
  const last = await db(async (tx) => (await tx.hazardReading.aggregate({ _max: { at: true } }))._max.at); if (last && last.getTime() > Date.now()) await w.advance(Math.ceil((last.getTime() - Date.now()) / 86400000) + 1); });
afterAll(async () => { await w.close(); });
const flood = (area = 'NODIPUR', payout = 'T10') => ({ riverArea: area, payout }), quake = (area = 'DHAKA_NORTH', payout = 'T10') => ({ cityArea: area, payout });
const offer = async (input: object, code = 'FLOOD_CASH') => (await w.post(KARIM, '/v1/catalog/quotes', { line: 'CLIMATE', input }, 200)).find((x: any) => x.productCode === code);
const say = (b: object) => w.http.post('/v1/demo/hazard').send(b).expect(200);
const db = (f: (tx: any) => Promise<any>): Promise<any> => w.prisma.withSystem('t', f);
const list = (n: number, from: number) => Array.from({ length: n }, (_, i) => `F${from + i},Family ${from + i},+88018${String(from + i).padStart(8, '0')}`).join('\n');
const cover = (o: { n: number; from: number; code?: string; area?: string; payout?: string }, status?: number) => w.post(HR, '/v1/tenant/family-policies', { csv: list(o.n, o.from), code: o.code ?? 'FLOOD_CASH', area: o.area ?? 'CHAR_SONALI', payout: o.payout ?? 'T10', familiesAgreed: true }, status);
const pay = async (id: string) => w.complete((await w.post(HR, `/v1/tenant/group-policies/${id}/pay`, { provider: 'SSLCOMMERZ' })).providerRef);
let nth = 1;
const ceiling = (value: object) => db(async (tx) => tx.datedSetting.create({ data: { tenantId: T, key: 'CLIMATE_CEILINGS', versionNo: ((await tx.datedSetting.aggregate({ where: { tenantId: T, key: 'CLIMATE_CEILINGS' }, _max: { versionNo: true } }))._max.versionNo ?? 0) + 1, value, effectiveFrom: new Date(Date.UTC(2026, 0, ++nth)), status: 'APPROVED', reason: 'test', proposedByUserId: (await tx.user.findFirst()).id, decidedByUserId: (await tx.user.findFirst({ skip: 1 })).id, decidedAt: new Date() } }));

describe('buying', () => {
  it('shows the line, its history and the days of cover, and never lets a buyer price other families', async () => {
    const o = await offer({ ...flood(), families: 50 });
    expect(o.premium.total).toBe(92000); expect(o.climate).toMatchObject({ line: 850, history: { years: 20, crossed: 3 }, open: true, closed: null });
    expect(o.climate.startsAt < o.climate.endsAt).toBe(true); expect(JSON.stringify(o.climate.closed)).toBe('null');
    const page = await w.get(KARIM, `/v1/catalog/quotes/${o.quoteId}/wording`); expect(JSON.stringify(page)).toContain('You can have damage and get nothing'); expect(JSON.stringify(page)).toContain('ক্ষতি হলেও টাকা না পেতে পারেন');
  });
  it('covers one family for the season, once', async () => {
    const p = await w.buy(KARIM, flood(), { line: 'CLIMATE', code: 'FLOOD_CASH' });
    expect(p.status).toBe('IN_FORCE'); expect(p.number).toMatch(/-C-/);
    const [row] = await db((tx) => tx.climateCover.findMany({ where: { policyId: p.id } }));
    expect(row).toMatchObject({ status: 'ACTIVE', area: 'NODIPUR', sumPaisa: 1000000n }); expect(row.startsAt.toISOString()).toBe(p.startsAt); expect(row.endsAt.toISOString().slice(5, 10)).toBe('10-14');
    await expect(w.buy(KARIM, flood('CHAR_SONALI'), { line: 'CLIMATE', code: 'FLOOD_CASH' })).rejects.toThrow(/already have this cover/);
    const mine = (await w.get(KARIM, '/v1/me/policies')).find((x: any) => x.id === p.id); expect(mine.climate).toMatchObject({ danger: 'FLOOD', sumPaisa: 1000000, line: 850 }); expect(mine.changeable).toEqual([]);
    await w.booksAgree();
  });
  it('gives the reinsurers their part, and the books still agree', async () => {
    await w.app.get(CessionService).run(T, 't');
    const rows = await db((tx) => tx.$queryRaw`SELECT sum(c.premium_paisa)::int AS v FROM ri_cession c JOIN policy p ON p.id = c.policy_id WHERE p.line = 'CLIMATE'`) as any[];
    expect(rows[0].v).toBe(16000); await w.booksAgree();
  });
  it('money comes straight back when the river rose between the offer and the payment', async () => {
    const p = await w.propose(RAHIMA, flood(), { line: 'CLIMATE', code: 'FLOOD_CASH' }), i = await w.post(RAHIMA, `/v1/me/policies/${p.id}/pay`, { provider: 'BKASH' });
    await say({ station: 'RIVER_NODIPUR', metric: 'LEVEL', kind: 'FORECAST', value: 760 });
    expect((await offer(flood())).climate).toMatchObject({ open: false }); expect((await offer(flood('CHAR_SONALI'))).climate.open).toBe(true);
    expect((await w.complete(i.providerRef)).status).toBe('RETURNED');
    const [x, c] = await db(async (tx) => [await tx.policy.findUnique({ where: { id: p.id } }), await tx.climateCover.findFirst({ where: { policyId: p.id } })]); expect(x.status).toBe('DECLINED'); expect(c.status).toBe('ENDED'); await w.booksAgree();
    await say({ station: 'RIVER_NODIPUR', metric: 'LEVEL', value: 400 });
  });
});

describe('what does not apply to this cover', () => {
  it('takes no hospital bill or claim against it, and says how it really pays', async () => {
    const p = (await w.get(KARIM, '/v1/me/policies')).find((x: any) => x.line === 'CLIMATE' && x.status === 'IN_FORCE');
    await expect(w.post(P.HOSPITAL, '/v1/hospital/preauths', { ecardToken: p.ecardToken, diagnosis: 'Fever', estimatePaisa: 100000, admissionDate: w.day().slice(0, 10), services: [{ benefit: 'HOSPITALISATION', description: 'Stay', amountPaisa: 100000 }] })).rejects.toThrow(/Not a health policy/);
    await expect(w.bill(p.id, 1000, w.day(-1), KARIM)).rejects.toThrow(/422/);
    const a = await w.post(KARIM, `/v1/me/policies/${p.id}/ask`, { question: 'Flood water damaged my house. Will you pay?' }); expect(a.answer).toMatch(/does not pay for damage/); expect(a.verdict).toBe('INFORMATION');
  });
});

describe('measurements', () => {
  it('silence closes sales and raises an alarm where families are covered', async () => {
    await say({ station: 'RIVER_NODIPUR', metric: 'LEVEL', value: null }); await w.advance(2);
    expect((await offer(flood())).climate.closed.en).toMatch(/no fresh measurement/); const v = await w.get(UW, '/v1/tenant/climate'); expect(v.silent).toBe(1);
    const a = v.products[0].areas[0]; expect(a.closed).toBe('NO_MEASUREMENT'); expect(a.stages.every((s: any) => s.state === 'UNCLEAR')).toBe(true);
    await say({ station: 'RIVER_NODIPUR', metric: 'LEVEL', value: 400 }); expect((await w.get(UW, '/v1/tenant/climate')).silent).toBe(0);
  });
  it('a stored reading is never edited; a correction is added next to it', async () => {
    const [r] = await db((tx) => tx.hazardReading.findMany({ take: 1, orderBy: { at: 'desc' }, where: { station: 'RIVER_SONALI', metric: 'LEVEL', kind: 'MEASURED' } }));
    await expect(db((tx) => tx.hazardReading.update({ where: { id: r.id }, data: { value: 1 } }))).rejects.toThrow(); await expect(db((tx) => tx.hazardReading.delete({ where: { id: r.id } }))).rejects.toThrow();
    const again = { station: r.station, metric: r.metric, kind: r.kind, source: r.source, at: r.at };
    expect((await climate.receive([{ ...again, value: r.value }])).received).toBe(0); expect((await climate.receive([{ ...again, value: 333 }])).received).toBe(1); expect((await climate.receive([{ ...again, value: 333 }])).received).toBe(0);
    expect((await db((tx) => tx.hazardReading.findMany({ where: again, orderBy: { revision: 'asc' } }))).map((x: any) => [x.revision, x.value])).toEqual([[1, r.value], [2, 333]]);
  });
});

describe('organisations', () => {
  it('refuses a list with mistakes and says which rows', async () => {
    const bad = (csv: string) => w.post(HR, '/v1/tenant/family-policies', { csv, code: 'FLOOD_CASH', area: 'CHAR_SONALI', payout: 'T10', familiesAgreed: true });
    await expect(bad('1,Asha,+8801811111111\n1,Bina,+8801811111112')).rejects.toThrow(/used twice/); await expect(bad('1,Asha,+8801811111111\n2,Bina,+8801811111111')).rejects.toThrow(/one family gets one payment/); await expect(bad('1,Asha,123')).rejects.toThrow(/Row 1/);
    await expect(w.post(HR, '/v1/tenant/family-policies', { csv: list(1, 1), code: 'FLOOD_CASH', area: 'CHAR_SONALI', payout: 'T10', familiesAgreed: false })).rejects.toThrow(/400/);
    await expect(w.get(OFFICER, '/v1/tenant/family-policies')).rejects.toThrow(/403/); await expect(w.get(HR, '/v1/tenant/climate')).rejects.toThrow(/403/);
  });
  it('covers 5,000 families on one list and tells each of them once', async () => {
    const t = Date.now(), p = await cover({ n: 5000, from: 10000 }); expect(p.families).toBe(5000); expect((await pay(p.id)).status).toBe('CAPTURED'); expect(Date.now() - t).toBeLessThan(20000);
    const [g] = await w.get(HR, '/v1/tenant/family-policies'); expect(g).toMatchObject({ status: 'IN_FORCE', count: 5000 }); expect(g.families).toHaveLength(200); expect((await w.get(HR, '/v1/tenant/group-policies')).some((x: any) => x.id === p.id)).toBe(false);
    await Promise.all([climate.tellFamilies(20), climate.tellFamilies(20)]);
    const sms = await db((tx) => tx.smsMessage.groupBy({ by: ['toMobile'], where: { kind: 'FAMILY_COVERED' }, _count: true })); expect(sms.length).toBeGreaterThanOrEqual(20); expect(sms.every((x: any) => x._count === 1)).toBe(true);
    await expect(db((tx) => tx.climateCover.updateMany({ where: { policyId: p.id }, data: { sumPaisa: 1n } }))).rejects.toThrow(/cannot be edited/); await w.booksAgree();
  });
  it('never promises more than the ceiling, even when ten lists arrive at the same moment', async () => {
    await ceiling({ perAreaPaisa: 6000000, perFloodPaisa: 100000000000, perQuakePaisa: 8000000 });
    const r = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => cover({ n: 1, from: 90000 + i, code: 'DHAKA_QUAKE_CASH', area: 'DHAKA_NORTH', payout: 'T20' }))), ok = r.filter((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    expect(ok).toHaveLength(3); expect(String((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/only promise what we can pay/);
    // One earthquake hits both areas: the second one only gets what is left of the company's own ceiling.
    await cover({ n: 1, from: 91000, code: 'DHAKA_QUAKE_CASH', area: 'DHAKA_SOUTH', payout: 'T20' }); await expect(cover({ n: 1, from: 91001, code: 'DHAKA_QUAKE_CASH', area: 'DHAKA_SOUTH', payout: 'T5' })).rejects.toThrow(/409/);
    // Whoever does not pay in three days loses the place, and gets the money back if someone else has taken it.
    await w.advance(4); const late = ok[0].value.id; await cover({ n: 3, from: 92000, code: 'DHAKA_QUAKE_CASH', area: 'DHAKA_NORTH', payout: 'T20' });
    expect((await pay(late)).status).toBe('RETURNED'); await ceiling({ perAreaPaisa: 6000000000, perFloodPaisa: 100000000000, perQuakePaisa: 100000000000 });
    const p = await cover({ n: 1, from: 93000, code: 'DHAKA_QUAKE_CASH', area: 'DHAKA_NORTH', payout: 'T5' }); expect((await pay(p.id)).status).toBe('CAPTURED'); await w.booksAgree();
  });
  it('waits before cover starts, and lets nobody cancel into a loss for others: a free-look refund frees the place', async () => {
    const p = await w.buy(KARIM, quake(), { line: 'CLIMATE', code: 'DHAKA_QUAKE_CASH' }); expect(new Date(p.startsAt).getTime()).toBeGreaterThan(Date.parse(w.day()) + 2 * 86400000);
    await w.post(KARIM, `/v1/me/policies/${p.id}/cancel`, {}); expect((await db((tx) => tx.climateCover.findFirst({ where: { policyId: p.id } }))).status).toBe('ENDED'); await w.booksAgree(); expect(await w.get(MAKER, '/v1/tenant/climate')).toBeTruthy();
  });
});
