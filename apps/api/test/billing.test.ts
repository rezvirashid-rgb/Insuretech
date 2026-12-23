import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openWorld, P, type World } from './world';

let w: World;
beforeAll(async () => { w = await openWorld(); });
afterAll(async () => { await w.close(); });
const { RAHIMA, KARIM, MAKER, CHECKER, MANAGER, OFFICER, UW, HR, CEO, ADMIN, HOSPITAL } = P;
const kinds = async (id: string) => (await w.get(MAKER, `/v1/tenant/ledger/entries?policyId=${id}`)).map((e: any) => e.kind).sort();
const versions = async (id: string) => (await w.get(MAKER, `/v1/tenant/policies/${id}/versions`)).map((v: any) => v.reason);
const change = (id: string, body: object, status?: number) => w.post(RAHIMA, `/v1/me/policies/${id}/changes`, body, status);
const run = () => w.post(MAKER, '/v1/tenant/billing/run');

describe('a year in the life of a monthly health policy', () => {
  let p: any;
  it('starts on the first of twelve instalments that add up to the yearly price; the books know what is still owed', async () => {
    p = await w.buy(RAHIMA, { age: 35, plan: 'SILVER' }, { paymentFrequency: 'MONTHLY' });
    const b = await w.billing(RAHIMA, p.id);
    expect(b.instalments).toHaveLength(12); expect(b.instalments.filter((i: any) => i.status === 'PAID')).toHaveLength(1);
    expect(b.instalments.reduce((s: number, i: any) => s + i.amountPaisa, 0)).toBe(p.premiumPaisa);
    expect(await kinds(p.id)).toEqual(['PREMIUM_BILLED', 'PREMIUM_RECEIVED']); await w.booksAgree();
  });
  it('the second instalment is paid; a later one cannot jump the queue; paying twice gives the money back', async () => {
    const b = await w.billing(RAHIMA, p.id); const [, two, three] = b.instalments;
    await w.post(RAHIMA, `/v1/me/obligations/${three.id}/pay`, { provider: 'BKASH' }, 409);
    await w.post(KARIM, `/v1/me/obligations/${two.id}/pay`, { provider: 'BKASH' }, 404);
    const [a, c] = [await w.post(RAHIMA, `/v1/me/obligations/${two.id}/pay`, { provider: 'BKASH' }), await w.post(RAHIMA, `/v1/me/obligations/${two.id}/pay`, { provider: 'BKASH' })];
    const r = await Promise.all([w.complete(a.providerRef), w.complete(c.providerRef)]);
    expect(r.map((x) => x.status).sort()).toEqual(['CAPTURED', 'RETURNED']);
    expect((await w.billing(RAHIMA, p.id)).instalments.filter((i: any) => i.status === 'PAID')).toHaveLength(2); await w.booksAgree();
  });
  it('an upgrade starts only when its price for the days left is paid', async () => {
    await w.advance(40);
    await w.pay(RAHIMA, (await w.billing(RAHIMA, p.id)).next?.id ?? ''); // third instalment, due around day 61, paid early
    const pre = await w.post(RAHIMA, `/v1/me/policies/${p.id}/changes/preview`, { plan: 'GOLD' });
    expect(pre.direction).toBe('CHARGE'); expect(pre.amountPaisa).toBeLessThan(pre.annualPaisa - pre.previousPaisa); expect(pre.raisedLimits[0]).toMatchObject({ code: 'HOSPITALISATION', waitingDays: 30 });
    expect(await versions(p.id)).toEqual(['ISSUED']); // a preview changes nothing
    const e = await change(p.id, { plan: 'GOLD' });
    expect(e.status).toBe('PENDING_PAYMENT'); expect(e.deltaPaisa).toBe(pre.amountPaisa); expect((await w.get(RAHIMA, `/v1/me/policies/${p.id}`)).input.plan).toBe('SILVER');
    await w.pay(RAHIMA, e.obligationId);
    const now = await w.get(RAHIMA, `/v1/me/policies/${p.id}`); expect(now.input.plan).toBe('GOLD'); expect(now.premiumPaisa).toBe(e.annualPaisa);
    expect(await versions(p.id)).toEqual(['ISSUED', 'COVER_CHANGE']); await w.booksAgree();
  });
  it('a loss before the upgrade, and one in the new limit’s waiting period, get the old limit; later ones the new limit', async () => {
    const before = await w.bill(p.id, 700_000, w.day(-5)); expect(before.eligiblePaisa).toBe(50_000_000);
    await w.advance(20);
    const waiting = await w.bill(p.id, 700_001, w.day(0)); expect(waiting.eligiblePaisa).toBe(50_000_000); expect(waiting.findings.map((f: any) => f.code)).toContain('RAISED_LIMIT_WAITING');
    await w.advance(15);
    const after = await w.bill(p.id, 700_002, w.day(0)); expect(after.eligiblePaisa).toBe(70_000_200);
    for (const c of [before, waiting, after]) await w.post(MANAGER, `/v1/tenant/claims/${c.id}/reject`, { reason: 'Test claim' });
    await w.booksAgree();
  });
  it('a missed instalment: reminder, overdue notice, grace, then lapse. A loss in grace is covered, one after it is not', async () => {
    const paid = (await w.billing(RAHIMA, p.id)).next; expect(paid.seq).toBe(4);
    const toDue = Math.ceil((new Date(paid.dueAt).getTime() - new Date(w.day()).getTime()) / 86400000);
    await w.advance(toDue - 3); expect(await run()).toMatchObject({ reminded: 1, overdue: 0, lapsed: 0 }); expect(await run()).toMatchObject({ reminded: 0 });
    await w.advance(4); expect(await run()).toMatchObject({ overdue: 1, lapsed: 0 }); expect((await w.billing(RAHIMA, p.id)).next).toMatchObject({ overdue: true });
    await change(p.id, { plan: 'SILVER' }, 409); // pay first, then change
    const late = await w.post(RAHIMA, `/v1/me/obligations/${paid.id}/pay`, { provider: 'BKASH' });
    await w.advance(40); expect(await run()).toMatchObject({ lapsed: 1 }); expect(await run()).toMatchObject({ lapsed: 0 });
    expect((await w.get(RAHIMA, `/v1/me/policies/${p.id}`)).status).toBe('LAPSED'); expect(await versions(p.id)).toEqual(['ISSUED', 'COVER_CHANGE', 'LAPSED']);
    expect((await w.complete(late.providerRef)).status).toBe('RETURNED'); // money after the lapse goes back
    expect((await w.bill(p.id, 1_000, w.day(-30))).eligiblePaisa).toBe(100_000);
    expect((await w.bill(p.id, 1_001, w.day(-1))).eligiblePaisa).toBe(0);
    expect(await kinds(p.id)).toContain('PREMIUM_WRITTEN_OFF'); await w.booksAgree();
  });
});

describe('payments that settle nothing go back', () => {
  it('two first payments issue one policy, not two', async () => {
    const p = await w.propose(KARIM, { age: 30, plan: 'BRONZE' });
    const [a, b] = [await w.post(KARIM, `/v1/me/policies/${p.id}/pay`, { provider: 'BKASH' }), await w.post(KARIM, `/v1/me/policies/${p.id}/pay`, { provider: 'NAGAD' })];
    const r = await Promise.all([w.complete(a.providerRef), w.complete(b.providerRef)]);
    expect(r.filter((x) => x.status === 'RETURNED')).toHaveLength(1); expect(await versions(p.id)).toEqual(['ISSUED']); expect(await kinds(p.id)).toEqual(['PREMIUM_RECEIVED']); await w.booksAgree();
  });
  it('monthly payment only where the product allows it', async () => {
    const q = (await w.post(KARIM, '/v1/catalog/quotes', { line: 'MOTOR', input: { vehicleValue: 200000000, vehicleAgeYears: 3, engineCc: 1500 } }, 200)).find((x: any) => x.quoteId);
    await w.post(KARIM, '/v1/me/proposals', { quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', nominees: [], consentAccepted: true, paymentFrequency: 'MONTHLY' }, 422);
  });
});

describe('a smaller cover, refunds and cancellation', () => {
  it('paid in full: the rest is refunded, and only with two finance signatures', async () => {
    const p = await w.buy(RAHIMA, { age: 40, plan: 'GOLD' });
    await change(p.id, { plan: 'BRONZE' }, 409); // free look: cancel instead
    await w.advance(20);
    const e = await change(p.id, { plan: 'BRONZE' }); expect(e.status).toBe('APPLIED'); expect(e.deltaPaisa).toBeLessThan(0);
    const refund = (await w.get(MAKER, '/v1/tenant/refunds')).find((r: any) => r.policyId === p.id); expect(refund).toMatchObject({ status: 'DUE', amountPaisa: -e.deltaPaisa }); await w.booksAgree();
    await w.post(CHECKER, `/v1/tenant/refunds/${refund.id}/release`, {}, 409);
    await w.post(MAKER, `/v1/tenant/refunds/${refund.id}/instruct`); await w.post(MAKER, `/v1/tenant/refunds/${refund.id}/release`, {}, 403); await w.post(CHECKER, `/v1/tenant/refunds/${refund.id}/release`);
    await w.booksAgree(); expect(await kinds(p.id)).toEqual(['ENDORSEMENT_CREDIT', 'PREMIUM_RECEIVED', 'REFUND_PAID']);
  });
  it('paid monthly: later instalments go down and nothing is refunded', async () => {
    const p = await w.buy(RAHIMA, { age: 40, plan: 'GOLD' }, { paymentFrequency: 'MONTHLY' }); await w.advance(20);
    const before = (await w.billing(RAHIMA, p.id)).instalments.filter((i: any) => i.status === 'DUE').reduce((s: number, i: any) => s + i.amountPaisa, 0);
    const e = await change(p.id, { plan: 'SILVER' }); const b = await w.billing(RAHIMA, p.id);
    expect(b.instalments.filter((i: any) => i.status === 'DUE').reduce((s: number, i: any) => s + i.amountPaisa, 0)).toBe(before + e.deltaPaisa); expect(b.refunds).toEqual([]); await w.booksAgree();
    await w.advance(15); await w.bill(p.id, 5_000, w.day(-1)); await change(p.id, { plan: 'BRONZE' }, 409); // not after a claim
  });
  it('a free-look cancellation returns every payment and leaves the books at zero', async () => {
    const p = await w.buy(RAHIMA, { age: 33, plan: 'BRONZE' }, { paymentFrequency: 'MONTHLY' });
    await w.pay(RAHIMA, (await w.billing(RAHIMA, p.id)).next.id); await w.pay(RAHIMA, (await change(p.id, { spouse: true })).obligationId);
    await w.post(RAHIMA, `/v1/me/policies/${p.id}/cancel`);
    const net: Record<string, number> = {}; for (const e of await w.get(MAKER, `/v1/tenant/ledger/entries?policyId=${p.id}`)) for (const l of e.lines) net[l.account] = (net[l.account] ?? 0) + l.debitPaisa - l.creditPaisa;
    expect(Object.values(net).every((v) => v === 0)).toBe(true); expect((await w.billing(RAHIMA, p.id)).next).toBeNull(); await w.booksAgree();
  });
  it('an unpaid offer expires after seven days; a referred change waits for an underwriter', async () => {
    const p = await w.buy(RAHIMA, { age: 45, plan: 'SILVER', smoker: true });
    const e = await change(p.id, { children: 2 }); const pay = await w.post(RAHIMA, `/v1/me/obligations/${e.obligationId}/pay`, { provider: 'BKASH' });
    await w.advance(8); expect((await w.complete(pay.providerRef)).status).toBe('RETURNED'); expect(await run()).toMatchObject({ offersExpired: 1 });
    const g = await change(p.id, { plan: 'GOLD' }); expect(g).toMatchObject({ status: 'REFERRED', obligationId: null });
    expect((await w.get(UW, '/v1/tenant/policy-changes')).map((x: any) => x.id)).toContain(g.id);
    const ok = await w.post(UW, `/v1/tenant/policy-changes/${g.id}/decide`, { decision: 'ACCEPT', reason: 'Medical report fine' }); expect(ok.status).toBe('PENDING_PAYMENT');
    await change(p.id, { smoker: false } as never, 400); await w.booksAgree();
  });
});

describe('group health: each employee has their own limit', () => {
  let g: any, m: any[];
  const members = async () => (await w.get(HR, `/v1/tenant/group-policies/${g.id}/members`)).members;
  it('one employee cannot use another’s limit', async () => {
    const csv = Array.from({ length: 12 }, (_, i) => `G${i + 1},Worker ${i + 1},${25 + i}`).join('\n');
    g = await w.post(HR, '/v1/tenant/group-policies', { csv, plan: 'BASIC', paymentFrequency: 'QUARTERLY' }); await w.complete((await w.post(HR, `/v1/tenant/group-policies/${g.id}/pay`, { provider: 'SSLCOMMERZ' })).providerRef);
    m = await members(); await w.advance(2); const [a, b] = m;
    const stay = async (card: string, taka: number) => {
      const pa = await w.post(HOSPITAL, '/v1/hospital/preauths', { ecardToken: card, diagnosis: 'Dengue', estimatePaisa: taka * 100, admissionDate: w.day(0).slice(0, 10), services: [{ benefit: 'HOSPITALISATION', description: 'Stay', amountPaisa: taka * 100 }] });
      await w.post(MANAGER, `/v1/tenant/preauths/${pa.id}/decide`, { decision: 'APPROVE', note: 'Within cover' }); return pa;
    };
    const pa = await stay(a.ecardToken, 90_000); const left = async (card: string) => (await w.post(HOSPITAL, '/v1/hospital/eligibility', { ecardToken: card }, 200)).insurance[0].benefitBalance[0].financial[0].remaining;
    expect(await left(a.ecardToken)).toBe(1_000_000); expect(await left(b.ecardToken)).toBe(10_000_000);
    const c = await w.post(HOSPITAL, `/v1/hospital/preauths/${pa.id}/final-bill`, { lines: [{ benefit: 'HOSPITALISATION', description: 'Stay', amountPaisa: 9_000_000 }] }); expect(c.memberId).toBe(a.id);
    await w.post(MANAGER, `/v1/tenant/claims/${c.id}/approve`, { note: 'ok' }); expect(await left(b.ecardToken)).toBe(10_000_000); await w.booksAgree();
  });
  it('a joiner is covered after payment; a leaver who claimed stays in the price; another leaver lowers it', async () => {
    const add = { add: [{ memberNo: 'G20', name: 'New Worker', age: 40 }], remove: [] };
    await w.post(HR, `/v1/tenant/group-policies/${g.id}/changes`, { add: [{ memberNo: 'G1', name: 'Copy', age: 30 }], remove: ['NOPE'] }, 422);
    const j = await w.post(HR, `/v1/tenant/group-policies/${g.id}/changes`, add); expect(j.status).toBe('PENDING_PAYMENT'); expect(await members()).toHaveLength(12);
    await w.pay(HR, j.obligationId); expect(await members()).toHaveLength(13);
    const leave = (no: string) => w.post(HR, `/v1/tenant/group-policies/${g.id}/changes`, { add: [], remove: [no] });
    const claimant = await leave('G1'); expect(claimant.status).toBe('APPLIED'); expect(claimant.deltaPaisa).toBe(0);
    const other = await leave('G2'); expect(other.deltaPaisa).toBeLessThan(0);
    const rows = await members(); expect(rows.find((x: any) => x.memberNo === 'G1').chargedToEnd).toBe(true); expect(rows.find((x: any) => x.memberNo === 'G2').chargedToEnd).toBe(false);
    await w.advance(1); expect((await w.post(HOSPITAL, '/v1/hospital/eligibility', { ecardToken: m.find((x) => x.memberNo === 'G2').ecardToken }, 200)).eligible).toBe(false); await w.booksAgree();
  });
});

describe('claims: yearly limit and reserves', () => {
  it('two claims approved at the same moment cannot pass the yearly limit together; running the rules again repairs the second', async () => {
    const p = await w.buy(RAHIMA, { age: 35, plan: 'SILVER' }); await w.advance(35);
    const a = await w.bill(p.id, 300_000, w.day(0)), b = await w.bill(p.id, 300_001, w.day(0)); expect(b.eligiblePaisa).toBe(30_000_100);
    const h = await w.as(MANAGER); const r = await Promise.all([a, b].map((c) => w.http.post(`/v1/tenant/claims/${c.id}/approve`).set(h).send({ note: 'ok' })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]); const lost = r[0].status === 409 ? a : b; expect(r.find((x) => x.status === 409)!.body.leftPaisa).toBeGreaterThan(0);
    const again = await w.post(OFFICER, `/v1/tenant/claims/${lost.id}/reassess`); expect(again.eligiblePaisa).toBe(50_000_000 - (lost === a ? 30_000_100 : 30_000_000));
    expect((await w.post(MANAGER, `/v1/tenant/claims/${lost.id}/approve`, { note: 'ok' })).status).toBe('APPROVED'); await w.booksAgree();
  });
  it('a reserve opens with the claim, a manager may change it, and it closes with the decision', async () => {
    const p = await w.buy(RAHIMA, { age: 36, plan: 'SILVER' }); await w.advance(35); const c = await w.bill(p.id, 10_000, w.day(0));
    const at = async () => (await w.get(MANAGER, `/v1/tenant/claims/${c.id}`)).reservePaisa; expect(await at()).toBe(1_000_000);
    await w.post(OFFICER, `/v1/tenant/claims/${c.id}/reserve`, { amountPaisa: 5, reason: 'not my job' }, 403); await w.post(MANAGER, `/v1/tenant/claims/${c.id}/reserve`, { amountPaisa: 2_500_000, reason: 'A second operation is likely' });
    expect(await at()).toBe(2_500_000); await w.booksAgree(); await w.post(OFFICER, `/v1/tenant/claims/${c.id}/approve`, { note: 'ok' }); expect(await at()).toBe(0); await w.booksAgree();
  });
});

describe('approval limits are a setting with two signatures', () => {
  const list = async () => w.get(CEO, '/v1/tenant/authority');
  const bands = (first: number) => [{ uptoPaisa: first, roles: ['CLAIMS_OFFICER'] }, { uptoPaisa: 50_000_000, roles: ['CLAIMS_MANAGER'] }, { uptoPaisa: null, roles: ['CLAIMS_MANAGER', 'EXECUTIVE'] }];
  it('a weak top band, wrong order or an unknown role is refused before anyone sees it', async () => {
    const bad = (b: unknown) => w.post(MANAGER, '/v1/tenant/authority', { scope: 'CLAIM', bands: b, reason: 'Try something' }, 400);
    await bad([{ uptoPaisa: null, roles: ['CLAIMS_MANAGER'] }]); await bad([{ uptoPaisa: 9, roles: ['CLAIMS_OFFICER'] }, { uptoPaisa: 5, roles: ['CLAIMS_MANAGER'] }, { uptoPaisa: null, roles: ['CLAIMS_MANAGER', 'EXECUTIVE'] }]); await bad([{ uptoPaisa: null, roles: ['FINANCE_MAKER', 'EXECUTIVE'] }]);
  });
  it('the manager proposes, the CEO approves, and only new claims follow the new limit', async () => {
    const p = await w.buy(RAHIMA, { age: 37, plan: 'SILVER' }); await w.advance(35); const old = await w.bill(p.id, 20_000, w.day(0)); expect(old.tasks[0].requiredRole).toBe('CLAIMS_OFFICER');
    const m = await w.post(MANAGER, '/v1/tenant/authority', { scope: 'CLAIM', bands: bands(1_000_000), reason: 'Tighter control this quarter' }); await w.post(ADMIN, '/v1/tenant/authority', { scope: 'CLAIM', bands: bands(2), reason: 'Another one' }, 409);
    await w.post(MANAGER, `/v1/tenant/authority/${m.id}/decide`, { decision: 'APPROVE', note: 'Me too' }, 403); expect((await w.bill(p.id, 20_001, w.day(0))).tasks[0].requiredRole).toBe('CLAIMS_OFFICER');
    await w.post(CEO, `/v1/tenant/authority/${m.id}/decide`, { decision: 'APPROVE', note: 'Agreed' }); expect((await w.bill(p.id, 20_002, w.day(0))).tasks[0].requiredRole).toBe('CLAIMS_MANAGER');
    expect((await w.get(MANAGER, `/v1/tenant/claims/${old.id}`)).tasks[0].requiredRole).toBe('CLAIMS_OFFICER'); expect((await list()).filter((x: any) => x.scope === 'CLAIM' && x.status === 'ACTIVE')).toHaveLength(1);
  });
  it('the database refuses a self-approved limit, an edited proposal and a one-person refund', async () => {
    const t = async <T>(fn: (tx: any) => Promise<T>) => w.prisma.withSystem('t', fn);
    const [active] = await t((tx) => tx.authorityMatrix.findMany({ where: { scope: 'CLAIM', status: 'ACTIVE' }, take: 1 })) as any[];
    await expect(t((tx) => tx.authorityMatrix.create({ data: { tenantId: active.tenantId, scope: 'CLAIM', versionNo: 99, bands: [], status: 'REJECTED', reason: 'x', proposedByUserId: active.proposedByUserId, decidedByUserId: active.proposedByUserId, decidedAt: new Date() } }))).rejects.toThrow();
    await expect(t((tx) => tx.authorityMatrix.update({ where: { id: active.id }, data: { bands: [] } }))).rejects.toThrow();
    const o = await t((tx) => tx.obligation.findFirst({ where: { kind: 'REFUND', status: 'PAID' } })) as any; await expect(t((tx) => tx.obligation.update({ where: { id: o.id }, data: { checkerUserId: o.makerUserId } }))).rejects.toThrow();
    const res = await t((tx) => tx.claimReserve.findFirst()) as any; await expect(t((tx) => tx.claimReserve.update({ where: { id: res.id }, data: { afterPaisa: 1n } }))).rejects.toThrow();
  });
});
