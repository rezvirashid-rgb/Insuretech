import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClimateEventService } from '../src/modules/climate/event.service';
import { PayoutService } from '../src/modules/payouts/payout.service';
import { CessionService } from '../src/modules/reinsurance/cession.service';
import { resetWorld } from '../src/seed/reset';
import { IDS } from '../src/seed/seed';
import { openWorld, P, type World } from './world';

/** From a crossed line to money in a wallet (R4, slice 3, ADR-025). */
let w: World, events: ClimateEventService, payouts: PayoutService;
const { HR, OFFICER, MANAGER, CEO, MAKER, KARIM, UW } = P, T = IDS.tenantAlpha;
const db = (f: (tx: any) => Promise<any>): Promise<any> => w.prisma.withSystem('t', f);
const say = (b: object) => w.http.post('/v1/demo/hazard').send(b).expect(200);
const level = (station: string, value: number, kind?: string) => say({ station, metric: 'LEVEL', value, ...(kind ? { kind } : {}) });
const shake = (station: string, value: number) => say({ station, metric: 'SHAKING', value });

const setting = (key: string, value: object, day: number) => db(async (tx) => tx.datedSetting.create({ data: { tenantId: T, key, versionNo: ((await tx.datedSetting.aggregate({ where: { tenantId: T, key }, _max: { versionNo: true } }))._max.versionNo ?? 0) + 1, value, effectiveFrom: new Date(Date.UTC(2026, 1, day)), status: 'APPROVED', reason: 'test', proposedByUserId: (await tx.user.findFirst()).id, decidedByUserId: (await tx.user.findFirst({ skip: 1 })).id, decidedAt: new Date(Date.now() - 1000) } }));
const families = (n: number, from: number) => Array.from({ length: n }, (_, i) => `E${from + i},Event Family ${from + i},+88018${String(from + i).padStart(8, '0')}`).join('\n');
/** An organisation covers a village and pays; then time moves to the first day of cover. */
const coverList = async (o: { n: number; from: number; code: string; area: string; payout?: string }) => {
  const g = await w.post(HR, '/v1/tenant/family-policies', { csv: families(o.n, o.from), code: o.code, area: o.area, payout: o.payout ?? 'T10', familiesAgreed: true });
  await w.complete((await w.post(HR, `/v1/tenant/group-policies/${g.id}/pay`, { provider: 'SSLCOMMERZ' })).providerRef);
  const c = await db((tx) => tx.climateCover.findFirst({ where: { policyId: g.id } }));
  const days = (c.startsAt.getTime() - new Date(w.day()).getTime()) / 86400000;
  if (days > 0) await w.advance(Math.ceil(days) + 1);
  return g.id as string;
};
const eventOf = async (area: string) => (await w.get(MANAGER, '/v1/tenant/climate/events')).events.find((e: any) => e.area === area);
const paymentsOf = (policyId: string) => db(async (tx) => tx.climatePayment.findMany({ where: { coverId: { in: (await tx.climateCover.findMany({ where: { policyId } })).map((c: any) => c.id) } } }));
const sum = (rows: any[]) => rows.reduce((a, r) => a + Number(r.amountPaisa), 0);
const send = async () => { await new Promise((r) => setTimeout(r, 30)); await payouts.sweep(1000); };

beforeAll(async () => {
  w = await openWorld(); events = w.app.get(ClimateEventService); payouts = w.app.get(PayoutService);
  const last = await db(async (tx) => (await tx.hazardReading.aggregate({ _max: { at: true } }))._max.at); if (last && last.getTime() > Date.now()) await w.advance(Math.ceil((last.getTime() - Date.now()) / 86400000) + 1);
  await setting('CLIMATE_CEILINGS', { perAreaPaisa: 500_000_000_00, perFloodPaisa: 900_000_000_00, perQuakePaisa: 900_000_000_00 }, 1);
  for (const s of ['RIVER_NODIPUR', 'RIVER_SONALI']) await level(s, 400);
  for (const s of ['SENSOR_DHAKA_NORTH', 'SENSOR_DHAKA_SOUTH']) await shake(s, 1).catch(() => null);
}, 60_000);
// A year passes and rivers stay high in this file: give the next one the world it expects.
afterAll(async () => { await w.close(); await resetWorld(process.env.DATABASE_URL_OWNER!); }, 60_000);

describe('a flood', () => {
  let policy: string;
  it('one forecast is not enough; two in a row open an event, and nothing is paid yet', async () => {
    policy = await coverList({ n: 60, from: 41000000, code: 'FLOOD_CASH', area: 'CHAR_SONALI' });
    await level('RIVER_SONALI', 400);
    await level('RIVER_SONALI', 800, 'FORECAST');
    expect(await eventOf('CHAR_SONALI')).toBeUndefined();
    await w.advance(0.25); await level('RIVER_SONALI', 800, 'FORECAST');
    const e = await eventOf('CHAR_SONALI');
    expect(e).toMatchObject({ status: 'PROPOSED', mayConfirm: true }); expect(e.atStake.families).toBeGreaterThanOrEqual(60); expect(e.paid.payments).toBe(0);
    expect(await paymentsOf(policy)).toEqual([]);
  }, 60_000);
  it('two different people sign once, and the second needs authority for the whole amount', async () => {
    const e = await eventOf('CHAR_SONALI');
    await expect(w.post(CEO, `/v1/tenant/climate/events/${e.id}/sign`)).rejects.toThrow(/confirm/);
    await w.post(OFFICER, `/v1/tenant/climate/events/${e.id}/confirm`, {}, 200);
    await expect(w.post(OFFICER, `/v1/tenant/climate/events/${e.id}/sign`)).rejects.toThrow(/another person|Authority/);
    await expect(w.post(MAKER, `/v1/tenant/climate/events/${e.id}/sign`)).rejects.toThrow(/403/);
    await w.post(CEO, `/v1/tenant/climate/events/${e.id}/sign`, {}, 200);
  }, 60_000);
  it('pays the first part to every family, exactly once', async () => {
    const paid = await paymentsOf(policy);
    expect(paid).toHaveLength(60); expect(sum(paid)).toBe(60 * 400000);
    await events.run(); await events.run();
    expect(await paymentsOf(policy)).toHaveLength(60);
    await send(); await send();
    const e = await eventOf('CHAR_SONALI'); expect(e.paid.arrived).toBe(e.paid.payments);
    const claim = await db((tx) => tx.claim.findUnique({ where: { id: paid[0].claimId } })); expect(claim).toMatchObject({ kind: 'PARAMETRIC', status: 'PAID' });
    await w.booksAgree();
  }, 60_000);
  it('the rest follows by itself when the river really crosses, and a late correction takes nothing back', async () => {
    await say({ station: 'RIVER_SONALI', metric: 'FLOODED', value: 35 });
    await level('RIVER_SONALI', 810, 'MEASURED');
    const paid = await paymentsOf(policy);
    expect(paid).toHaveLength(120); expect(sum(paid)).toBe(60 * 1000000);
    await level('RIVER_SONALI', 400); await send(); await send(); await events.run();
    expect(await paymentsOf(policy)).toHaveLength(120); await w.booksAgree();
  }, 60_000);
  it('the database refuses money for an event nobody signed', async () => {
    const p = (await paymentsOf(policy))[0];
    const e = await db(async (tx) => tx.climateEvent.create({ data: { tenantId: T, productVersionId: (await tx.climateEvent.findUnique({ where: { id: p.eventId } })).productVersionId, danger: 'FLOOD', area: 'X', station: 'X', no: 9000, openedAt: new Date() } }));
    await expect(db((tx) => tx.climatePayment.create({ data: { ...p, id: undefined, eventId: e.id, stage: 'OTHER', createdAt: new Date() } }))).rejects.toThrow(/signed/);
    await expect(db((tx) => tx.climateEvent.update({ where: { id: e.id }, data: { status: 'SIGNED' } }))).rejects.toThrow();
  });
  it('anyone can see what was measured and paid, with no names', async () => {
    const list = (await w.http.get('/v1/public/climate/events').expect(200)).body, one = list.find((x: any) => x.areaName.en && x.stages.length === 2);
    expect(one.stages[0]).toMatchObject({ value: 800, line: 780 }); expect(one.families).toBeGreaterThanOrEqual(60); expect(JSON.stringify(list)).not.toContain('Event Family'); expect(JSON.stringify(list)).not.toContain('+88018');
  });
});

describe('an earthquake', () => {
  let north: string;
  it('pays the first part at once under the plan signed in advance, and waits for two people for the rest', async () => {
    north = await coverList({ n: 10, from: 42000000, code: 'DHAKA_QUAKE_CASH', area: 'DHAKA_NORTH' });
    await setting('QUAKE_PLAN', { capPaisa: 1_00_00_000_00, until: '2031-12-31' }, 2);
    const station = (await db((tx) => tx.climateCover.findFirst({ where: { policyId: north } }))).station;
    await shake(station, 1); await w.advance(0.25); await shake(station, 74);
    const first = await paymentsOf(north);
    expect(first).toHaveLength(10); expect(sum(first)).toBe(10 * 300000); expect(first.every((x: any) => x.automatic)).toBe(true);
    const e = await eventOf('DHAKA_NORTH'); expect(e.status).toBe('PROPOSED');
    // Nobody has checked yet, so the public page must not say anybody has.
    expect((await w.http.get('/v1/public/climate/events').expect(200)).body.find((x: any) => x.danger === 'EARTHQUAKE').stages).toHaveLength(1);
    await w.post(OFFICER, `/v1/tenant/climate/events/${e.id}/confirm`, {}, 200); await w.post(MANAGER, `/v1/tenant/climate/events/${e.id}/sign`, {}, 200);
    const all = await paymentsOf(north); expect(all).toHaveLength(20); expect(sum(all)).toBe(10 * 1000000);
    await send(); await send(); await w.booksAgree();
  }, 60_000);
  it('stays under the cap, and one press stops it until two people sign again', async () => {
    const south = await coverList({ n: 5, from: 43000000, code: 'DHAKA_QUAKE_CASH', area: 'DHAKA_SOUTH' });
    const station = (await db((tx) => tx.climateCover.findFirst({ where: { policyId: south } }))).station;
    await shake(station, 1);
    await w.advance(4);
    await setting('QUAKE_PLAN', { capPaisa: 100_00, until: '2031-12-31' }, 3);
    // Too big for the cap: nobody is paid by the plan, so people decide.
    await shake(station, 75);
    expect(await paymentsOf(south)).toEqual([]);
    const e = await eventOf('DHAKA_SOUTH'); expect(e).toMatchObject({ status: 'PROPOSED' });
    await w.post(MANAGER, '/v1/tenant/climate/stop', { reason: 'Sensors are being checked' }, 200);
    await events.run();
    expect((await w.get(UW, '/v1/tenant/climate/events')).plan.live).toBe(false); expect(await paymentsOf(south)).toEqual([]);
  }, 60_000);
});

describe('people the event touched', () => {
  const { RAHIMA, CHECKER, HOSPITAL } = P;
  it('asks a health customer in the flooded area once; yes opens a claim that their bill then fills', async () => {
    const health = await w.buy(RAHIMA, { age: 34, plan: 'SILVER' });
    await w.http.put('/v1/me/area').set(await w.as(RAHIMA)).send({ area: 'CHAR_SONALI' }).expect(200);
    await level('RIVER_SONALI', 800, 'FORECAST'); await w.advance(0.25); await level('RIVER_SONALI', 800, 'FORECAST');
    await events.run(); await events.run();
    const mine = await w.get(RAHIMA, '/v1/me/climate'), ask = mine.asks.filter((a: any) => a.policyNumber === health.number);
    expect(ask).toHaveLength(1);
    const yes = await w.post(RAHIMA, `/v1/me/climate/asks/${ask[0].id}`, { damaged: true }, 200);
    await expect(w.post(RAHIMA, `/v1/me/climate/asks/${ask[0].id}`, { damaged: false })).rejects.toThrow(/already/);
    expect((await db((tx) => tx.claim.findUnique({ where: { id: yes.claimId } }))).status).toBe('INTIMATED');
    const billed = await w.bill(health.id, 2000, w.day(-1));
    expect(billed.id).toBe(yes.claimId);
    expect(HOSPITAL).toBeDefined();
  }, 60_000);
  it('a covered family that got nothing can ask for help; one person decides, another releases, and the books agree', async () => {
    const g = await coverList({ n: 3, from: 44000000, code: 'FLOOD_CASH', area: 'NODIPUR' });
    const ask = (memberNo: string) => w.post(HR, '/v1/tenant/family-help', { policyId: g, memberNo, story: 'Our house was under water for four days' });
    const h = await ask('E44000000'); await ask('E44000001');
    await expect(ask('E44000000')).rejects.toThrow(/already asked/);
    await expect(w.post(MANAGER, `/v1/tenant/climate/help/${h.id}/decide`, { give: true, amountPaisa: 900_000_00, note: 'Visited and confirmed the damage' })).rejects.toThrow(/at most/);
    await expect(w.post(OFFICER, `/v1/tenant/climate/help/${h.id}/decide`, { give: true, amountPaisa: 100_00, note: 'Visited and confirmed the damage' })).rejects.toThrow(/403/);
    await w.post(MANAGER, `/v1/tenant/climate/help/${h.id}/decide`, { give: true, amountPaisa: 2_000_00, note: 'Visited and confirmed the damage' }, 200);
    await w.post(CHECKER, `/v1/tenant/climate/help/${h.id}/release`, {}, 200);
    await send();
    expect((await db((tx) => tx.climateHelp.findUnique({ where: { id: h.id } }))).status).toBe('PAID');
    const list = await w.get(CHECKER, '/v1/tenant/climate/help'); expect(list.usedPaisa).toBeGreaterThanOrEqual(2_000_00);
    await w.booksAgree();
  }, 60_000);
  it('a family that was paid cannot also ask for help', async () => {
    const c = await db((tx) => tx.climatePayment.findFirst()), cover = await db((tx) => tx.climateCover.findUnique({ where: { id: c.coverId } }));
    await expect(w.post(HR, '/v1/tenant/family-help', { policyId: cover.policyId, memberNo: cover.memberNo, story: 'Our house was under water for four days' })).rejects.toThrow(/been paid|not started/);
  });
});

describe('cover above a limit', () => {
  const run = () => w.app.get(CessionService).run(T);
  const rows = (where: object) => db((tx) => tx.riCession.findMany({ where: { tenantId: T, ...where } }));
  const RETAIN = 10_000_00, LIMIT = 30_000_00;
  beforeAll(async () => {
    await setting('EVENT_COVER', { name: 'Test cover', retentionPaisa: RETAIN, limitPaisa: LIMIT, monthlyPremiumPaisa: 1_000_01, acceptPaisa: 10_000_00, reinsurers: [{ code: 'CAT_A', name: 'Cat A', shareBps: 6000 }, { code: 'CAT_B', name: 'Cat B', shareBps: 4000 }] }, 2);
    await run();
  }, 60_000);

  it('the reinsurer takes what lies above the limit on what the fixed share left with us', async () => {
    const events_ = await db((tx) => tx.climateEvent.findMany({ where: { tenantId: T } }));
    let reached = 0;
    for (const e of events_) {
      const claims = (await db((tx) => tx.climatePayment.findMany({ where: { eventId: e.id } }))).map((p: any) => p.claimId);
      if (!claims.length) continue;
      const gross = (await db((tx) => tx.claim.findMany({ where: { id: { in: claims } } }))).reduce((s: number, c: any) => s + Number(c.approvedPaisa), 0);
      const fixed = (await rows({ claimId: { in: claims }, eventId: null })).reduce((s: number, r: any) => s + Number(r.incurredPaisa), 0);
      const above = (await rows({ eventId: e.id })).reduce((s: number, r: any) => s + Number(r.incurredPaisa), 0);
      expect(above).toBe(Math.min(Math.max(gross - fixed - RETAIN, 0), LIMIT));
      if (above) reached++;
    }
    expect(reached).toBeGreaterThan(0);
    await w.booksAgree();
  });

  it('charges its price once a month, and a second run adds nothing', async () => {
    const premiums = await rows({ premiumMonth: { not: null } });
    const months = new Set(premiums.map((r: any) => r.premiumMonth));
    expect(months.size).toBeGreaterThan(1);
    expect(premiums.reduce((s: number, r: any) => s + Number(r.premiumPaisa), 0)).toBe(months.size * 1_000_01);
    const before = (await rows({})).length;
    await run();
    expect((await rows({})).length).toBe(before);
  });

  it('stops sales before an event could leave us with more than we accept, and shows a bad year', async () => {
    const o = await w.get(MAKER, '/v1/tenant/climate/stress');
    const full = o.rows.find((r: any) => r.name === 'One flood with sales full to the ceiling');
    // 20% goes by the fixed share: 10,000 kept plus 30,000 above the limit is a gross of 50,000.
    expect(full.grossPaisa).toBe(50_000_00);
    expect(full.keptPaisa).toBeLessThanOrEqual(10_000_00);
    for (const r of o.rows) expect(r.sharePaisa + r.abovePaisa + r.keptPaisa).toBe(r.grossPaisa);
    expect(o.rows.find((r: any) => r.name.includes('just below')).missed).toBeGreaterThan(0);
    await expect(w.get(KARIM, '/v1/tenant/climate/stress')).rejects.toThrow(/403/);
  });
});
