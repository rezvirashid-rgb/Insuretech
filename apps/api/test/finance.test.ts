import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { dayOf, endOf, monthOf, monthsOf, quarterOf, shiftMonth, startOf } from '@rokkhok/kernel';
import { FingerprintService } from '../src/modules/ledger/fingerprint.service';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import { IDS } from '../src/seed/seed';
import freshBooks from './global-setup';
import { openWorld, P, type World } from './world';

let w: World;
// This test moves the shared clock and closes months, so it starts from fresh books and leaves fresh books behind.
beforeAll(async () => { await freshBooks(); w = await openWorld(); }, 60000);
afterAll(async () => { await w.close(); await freshBooks(); });
const { RAHIMA, KARIM, MAKER, CHECKER, MANAGER, OFFICER, CEO, BETA_MANAGER } = P, COMPLIANCE = 10, BROKER = 17, REGULATOR = 21;
const F = '/v1/tenant/finance';
const today = () => new Date(w.day()), month = () => monthOf(today());
/** Moves the clock to 10:00 on the 2nd of the month after the current one. */
const nextMonth = async () => { const to = new Date(endOf(month()).getTime() + 34 * 3600000); await w.advance(Math.ceil((to.getTime() - today().getTime()) / 86400000)); };
const prepare = (m: string, s?: number) => w.post(MAKER, `${F}/periods/${m}/prepare`, {}, s);
const close = (m: string, n: number = CHECKER, s?: number) => w.post(n, `${F}/periods/${m}/close`, { note: 'Checked and agreed' }, s);
const balances = async () => new Map<string, number>((await w.get(MAKER, '/v1/tenant/ledger/trial-balance')).rows.map((r: any) => [r.code, r.balancePaisa]));
const tenant = <T>(fn: (tx: any) => Promise<T>, id: string = IDS.tenantAlpha) => w.prisma.withTenant(id, fn);

let first: string; // the first month of the books
describe('a company year', () => {
  let monthly: any, yearly: any, motor: any;
  it('starts with empty books: there is nothing to close', async () => { expect((await w.get(MAKER, `${F}/periods`)).next).toBeNull(); await prepare(month(), 409); });
  it('sells health by the month and by the year, and a motor policy', async () => {
    first = month();
    monthly = await w.buy(RAHIMA, { age: 35, plan: 'SILVER' }, { paymentFrequency: 'MONTHLY' });
    yearly = await w.buy(KARIM, { age: 40, plan: 'GOLD' });
    motor = await w.buy(KARIM, { vehicleValue: 150_000_000, vehicleAgeYears: 3, engineCc: 1500 }, { line: 'MOTOR', code: 'MOTOR_PRIVATE_CAR_COMP' });
    expect(monthly.status).toBe('IN_FORCE'); await w.booksAgree();
  });
  it('a month cannot be closed before it is over, and nothing was earned yet in the open month', async () => {
    const p = await w.get(MAKER, `${F}/periods/${first}/preview`);
    expect(p.blockers.map((b: any) => b.code)).toEqual(['MONTH_NOT_OVER']); await prepare(first, 409);
  });
  it('the reinsurers’ share is booked once, however often it runs, and adds up', async () => {
    const [a, b] = await Promise.all([w.post(MAKER, '/v1/tenant/reinsurance/run'), w.post(MAKER, '/v1/tenant/reinsurance/run')]);
    expect(a.entries + b.entries).toBe(0); // the preview above already booked them
    const t = await balances(), written = -t.get('4000')!;
    const net = async (id: string) => (await tenant<any[]>((tx) => tx.ledgerLine.findMany({ where: { accountCode: '4000', entry: { policyId: id } } }))).reduce((s: number, l: any) => s + Number(l.creditPaisa - l.debitPaisa), 0);
    const [m, y, c] = [await net(monthly.id), await net(yearly.id), await net(motor.id)]; expect(m + y + c).toBe(written);
    expect(t.get('4100')).toBe(Math.floor(m * 0.3) + Math.floor(y * 0.3) + Math.floor(c * 0.5)); await w.booksAgree();
  });
  it('one person prepares, another closes; two at once give one close; the database then refuses the month', async () => {
    await nextMonth();
    const p = await prepare(first); expect(p.blockers).toEqual([]);
    expect(p.warnings.map((x: any) => x.code)).toEqual(expect.arrayContaining(['NO_BANK_STATEMENT', 'UNREPORTED_IS_PLACEHOLDER']));
    await close(first, MAKER, 403); // has no closing role
    const r = await Promise.allSettled([close(first), close(first)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    // A closed December also moves the year's result to equity, so the figures are read from the accounts, not the balances.
    const t = await balances(), unearned = -t.get('2400')!, r1 = await w.get(MAKER, `${F}/result?from=${first}&to=${first}`), { written, earned, unearnedChange } = r1.total;
    expect(r1.final).toBe(true); expect(unearned).toBeGreaterThan(0); expect(unearned).toBeLessThan(written); expect(unearnedChange).toBe(-unearned); expect(earned).toBe(written - unearned);
    expect(t.get('1300')).toBeGreaterThan(0); await w.booksAgree();
    await expect(tenant((tx) => tx.ledgerEntry.create({ data: { tenantId: IDS.tenantAlpha, seq: 999999, entryDate: startOf(first), kind: 'JOURNAL', description: 'late', sourceType: 'x', sourceId: IDS.tenantAlpha, decisionId: IDS.tenantAlpha } }))).rejects.toThrow(/closed up to/);
    await expect(tenant((tx) => tx.accountingPeriod.updateMany({ where: { month: first }, data: { status: 'PREPARED' } }))).rejects.toThrow(/can no longer change/);
    await prepare(first, 409);
  });
  it('unearned premium is exactly the days left, policy by policy', async () => {
    const T = endOf(first).getTime(); let expected = 0;
    for (const p of [monthly, yearly, motor]) {
      const rows = await tenant((tx) => tx.ledgerEntry.findMany({ where: { policyId: p.id, entryDate: { lt: new Date(T) } }, include: { lines: { where: { accountCode: '4000' } } } })), [s, e] = [new Date(p.startsAt).getTime(), new Date(p.endsAt).getTime()];
      for (const x of rows as any[]) for (const l of x.lines) { const from = Math.max(s, x.entryDate.getTime()), v = Number(l.creditPaisa); const exact = (BigInt(v) * BigInt(e - T) * 2n + BigInt(e - from)) / (2n * BigInt(e - from)); expected += Number(exact); }
    }
    expect(Math.abs(-(await balances()).get('2400')! - expected)).toBeLessThanOrEqual(1);
  });
  it('a late item goes into the next open month and says where it belongs', async () => {
    const ledger = w.app.get(LedgerService), at = new Date(startOf(first).getTime() + 5 * 86400000);
    const j = await w.post(MAKER, `${F}/journals`, { forDate: at.toISOString(), reason: 'Office rent, bill came late', lines: [{ account: '5320', debitPaisa: 4_000_000 }, { account: '2600', creditPaisa: 4_000_000 }] });
    await w.post(MAKER, `${F}/journals/${j.id}/decide`, { accept: true, note: 'my own' }, 403);
    await w.post(CHECKER, `${F}/journals/${j.id}/decide`, { accept: true, note: 'Bill seen' }); await w.post(CHECKER, `${F}/journals/${j.id}/decide`, { accept: true, note: 'again' }, 409);
    const e = await tenant((tx) => tx.ledgerEntry.findFirst({ where: { kind: 'JOURNAL' } })) as any;
    expect(monthOf(e.entryDate)).toBe(shiftMonth(first, 1)); expect(e.description).toContain(`belongs to ${dayOf(at)}`); expect(ledger).toBeTruthy();
    await w.post(MAKER, `${F}/journals`, { forDate: w.day(), reason: 'Try to change premium', lines: [{ account: '4000', debitPaisa: 100 }, { account: '1000', creditPaisa: 100 }] }, 400);
    await w.post(MAKER, `${F}/journals`, { forDate: w.day(), reason: 'Does not balance', lines: [{ account: '5310', debitPaisa: 100 }, { account: '1000', creditPaisa: 99 }] }, 400);
    await w.booksAgree();
  });
  it('a claim: the reinsurers carry their part of the reserve, of the approval and of the payment', async () => {
    await w.advance(25);
    const c = await w.bill(yearly.id, 90_000, w.day(-1), KARIM); await w.post(MAKER, '/v1/tenant/reinsurance/run');
    let t = await balances(); expect(t.get('1310')).toBe(Math.floor(-t.get('2320')! * 0.3)); await w.booksAgree();
    await w.post(OFFICER, `/v1/tenant/claims/${c.id}/recommend`, { decision: 'APPROVE', payablePaisa: c.eligiblePaisa, note: 'Agreed' }).catch(() => undefined);
    for (const n of [OFFICER, MANAGER, CEO]) await w.post(n, `/v1/tenant/claims/${c.id}/approve`, {}).catch(() => undefined);
    const claim = await w.get(MANAGER, `/v1/tenant/claims/${c.id}`); expect(claim.status).toBe('APPROVED');
    for (const d of (await w.get(MAKER, '/v1/tenant/disbursements')).filter((x: any) => x.claimId === c.id)) { await w.post(MAKER, `/v1/tenant/disbursements/${d.id}/instruct`); await w.post(CHECKER, `/v1/tenant/disbursements/${d.id}/release`); }
    await w.post(MAKER, '/v1/tenant/reinsurance/run');
    t = await balances(); expect(t.get('1310')).toBe(0); expect(t.get('1320')).toBe(Math.floor(Number(claim.approvedPaisa ?? claim.eligiblePaisa) * 0.3)); await w.booksAgree();
  });
  it('a rejected claim leaves nothing with the reinsurers', async () => {
    const before = (await balances()).get('1310'), c = await w.bill(yearly.id, 33_333, w.day(-1), KARIM);
    await w.post(MAKER, '/v1/tenant/reinsurance/run'); expect((await balances()).get('1310')).toBeGreaterThan(before!);
    await w.post(MANAGER, `/v1/tenant/claims/${c.id}/reject`, { reason: 'Test claim' }); await w.post(MAKER, '/v1/tenant/reinsurance/run');
    expect((await balances()).get('1310')).toBe(before); await w.booksAgree();
  });
  it('figures that changed after the preparation must be prepared again', async () => {
    const m = (await w.get(MAKER, `${F}/periods`)).next; while (month() <= m) await nextMonth();
    await prepare(m);
    const j = await w.post(MAKER, `${F}/journals`, { forDate: startOf(m).toISOString(), reason: 'Salaries of the month', lines: [{ account: '5310', debitPaisa: 1_000_000 }, { account: '2600', creditPaisa: 1_000_000 }] }); await w.post(CHECKER, `${F}/journals/${j.id}/decide`, { accept: true, note: 'Agreed' });
    await close(m, CHECKER, 409); await prepare(m); await close(m); await w.booksAgree();
  });
  it('closes month after month to the end of a full calendar year; the lapsed policy earns nothing more', async () => {
    const until = `${Number(first.slice(0, 4)) + 1}-12`;
    for (;;) {
      const m = (await w.get(MAKER, `${F}/periods`)).next; if (m > until) break;
      while (month() <= m) await nextMonth();
      await w.post(MAKER, '/v1/tenant/billing/run'); await prepare(m); await close(m); await w.booksAgree();
    }
    const t = await balances();
    for (const code of ['4000', '4010', '4100', '4110', '4200', '4210', '5000', '5010', '5100', '5110', '5200', '5210', '5310', '5320']) expect([code, t.get(code)]).toEqual([code, 0]);
    expect(t.get('2400')).toBe(0); expect(t.get('1300')).toBe(0); expect(t.get('3900')).not.toBe(0);
    const y = until.slice(0, 4), r = await w.get(MAKER, `${F}/result?from=${y}-01&to=${until}`), b = await w.get(MAKER, `${F}/balance/${until}`);
    expect(r.final).toBe(true); expect(r.months.reduce((s: number, m: any) => s + m.result, 0)).toBe(r.total.result); expect(r.lines.reduce((s: number, l: any) => s + l.result, 0)).toBe(r.total.result);
    const [all] = [await w.get(MAKER, `${F}/result?from=${first}&to=${until}`)];
    expect(all.total.unearnedChange).toBe(0); expect(all.total.earned).toBe(all.total.written); // everything sold has been earned
    expect(b.differencePaisa).toBe(0); expect(b.equity.find((e: any) => e.code === '3900').paisa).toBe(all.total.result);
  }, 120000);
  it('every figure on the accounts screen equals the entries it opens, per line and in total', async () => {
    const { STATEMENT } = await import(/* @vite-ignore */ '../../web/lib/finance' as string) as { STATEMENT: { key: string; accounts: string }[] };
    const to = (await w.get(MAKER, `${F}/periods`)).currentMonth, r = await w.get(MAKER, `${F}/result?from=${first}&to=${to}`), isCost = ['ceded', 'claims', 'netClaims', 'commission', 'costs'];
    const all: any[] = []; for (let before = ''; ;) { const page = await w.get(MAKER, `/v1/tenant/ledger/entries?from=${first}&to=${to}&limit=200${before}`); all.push(...page); if (page.length < 200) break; before = `&beforeSeq=${page.at(-1).seq}`; }
    const sum = (entries: any[], set: string[], line?: string) => entries.filter((e) => e.kind !== 'YEAR_END').flatMap((e) => e.lines).filter((l: any) => set.includes(l.account) && (!line || l.businessLine === line)).reduce((t: number, l: any) => t + l.creditPaisa - l.debitPaisa, 0);
    for (const s of STATEMENT) for (const x of [r.total, ...r.lines]) expect([s.key, x.line, sum(all, s.accounts.split(','), x.line) * (isCost.includes(s.key) ? -1 : 1) || 0]).toEqual([s.key, x.line, x[s.key]]);
    // The filter itself: only these accounts, this line and this month.
    const some = await w.get(MAKER, `/v1/tenant/ledger/entries?account=4000,4010&line=MOTOR&from=${first}&to=${first}&limit=200`);
    expect(some.length).toBeGreaterThan(0); expect(some.every((e: any) => monthOf(new Date(e.entryDate)) === first && e.lines.some((l: any) => ['4000', '4010'].includes(l.account) && l.businessLine === 'MOTOR'))).toBe(true);
    await w.get(MAKER, '/v1/tenant/ledger/entries?account=4000;drop').then(() => { throw new Error('accepted'); }, (e) => expect(e.message).toMatch(/400/));
  });
});

describe('returns and reinsurers', () => {
  let q: string;
  it('a return is built from closed months, signed by compliance and filed by an executive; the figures add up from the ledger', async () => {
    const l = await w.get(COMPLIANCE, '/v1/tenant/returns'); q = l.ready.at(-1)!; expect(monthsOf(q)[2] <= l.closedTo).toBe(true);
    await w.post(COMPLIANCE, '/v1/tenant/returns', { quarter: quarterOf(shiftMonth(l.closedTo, 1)) }, 409); await w.post(MAKER, '/v1/tenant/returns', { quarter: q }, 403);
    const r = await w.post(COMPLIANCE, '/v1/tenant/returns', { quarter: l.ready[0] });
    for (const line of r.lines) { const t = await w.get(CEO, `/v1/tenant/returns/${r.id}/lines/${line.code}`); expect([line.code, t.sumPaisa]).toEqual([line.code, line.paisa]); }
    await w.post(CEO, `/v1/tenant/returns/${r.id}/file`, { note: 'File it' }, 409);
    await w.post(COMPLIANCE, `/v1/tenant/returns/${r.id}/sign`, { note: 'Checked' }); await w.post(COMPLIANCE, `/v1/tenant/returns/${r.id}/file`, { note: 'Me too' }, 403);
    expect((await w.post(CEO, `/v1/tenant/returns/${r.id}/file`, { note: 'File it' })).sealNo).toBeGreaterThan(0);
    await expect(tenant((tx) => tx.regulatorReturn.update({ where: { id: r.id }, data: { notes: 'changed' } }))).rejects.toThrow(/can no longer change/);
    const seen = await w.get(REGULATOR, '/v1/regulator/returns'); expect(seen).toHaveLength(1); expect(seen[0].matchesLedger).toBe(true);
    await w.get(COMPLIANCE, `/v1/tenant/returns/${r.id}/csv`);
  });
  it('a reinsurer’s statement is settled by a second person, once, and clears the balance', async () => {
    const o = await w.get(MAKER, '/v1/tenant/reinsurance'); expect(o.quarters.length).toBeGreaterThan(1);
    for (const x of o.quarters) {
      const s = await w.post(MAKER, '/v1/tenant/reinsurance/statements', { reinsurer: x.reinsurer, quarter: x.quarter }); expect(s.balancePaisa).toBe(x.balancePaisa);
      const r = await Promise.allSettled([w.post(CHECKER, `/v1/tenant/reinsurance/statements/${s.id}/settle`, { note: 'Agreed' }), w.post(CHECKER, `/v1/tenant/reinsurance/statements/${s.id}/settle`, { note: 'Agreed' })]);
      expect(r.filter((y) => y.status === 'fulfilled')).toHaveLength(1); await w.booksAgree();
    }
    const t = await balances(); expect(t.get('2500')).toBe(0); expect(t.get('1320')).toBe(0);
  });
  it('a treaty change needs two signatures, starts later, and moves no policy already sold', async () => {
    const old = (await w.get(MAKER, '/v1/tenant/reinsurance')).treaty, value = { ...old.value, name: 'More of the risk stays with us', lines: { HEALTH: 1000, MOTOR: 1000 } }, body = { key: 'TREATY', value, reason: 'Second year' };
    await w.post(MAKER, `${F}/settings`, { ...body, effectiveFrom: w.day(-1) }, 409);
    await w.post(MAKER, `${F}/settings`, { ...body, value: { ...value, reinsurers: value.reinsurers.slice(1) }, effectiveFrom: w.day(5) }, 400);
    const p = await w.buy(KARIM, { age: 44, plan: 'SILVER' }), s = await w.post(MAKER, `${F}/settings`, { ...body, effectiveFrom: w.day(5) });
    await w.post(MAKER, `${F}/settings/${s.id}/decide`, { accept: true, note: 'mine' }, 403); await w.post(CEO, `${F}/settings/${s.id}/decide`, { accept: true, note: 'Agreed' });
    await w.advance(20);
    const n = await w.buy(RAHIMA, { age: 30, plan: 'SILVER' }); const c = await w.bill(p.id, 10_000, w.day(0), KARIM);
    await w.post(MAKER, '/v1/tenant/reinsurance/run');
    const rows = await tenant((tx) => tx.riCession.findMany({ where: { policyId: { in: [p.id, n.id] } } })) as any[];
    expect(new Set(rows.filter((r) => r.policyId === p.id).map((r) => r.treatyId))).toEqual(new Set([old.id])); expect(new Set(rows.filter((r) => r.policyId === n.id).map((r) => r.treatyId))).toEqual(new Set([s.id]));
    await w.post(MANAGER, `/v1/tenant/claims/${c.id}/reject`, { reason: 'Test claim' }); await w.booksAgree();
  });
});

describe('sellers, cancellations and failures', () => {
  const step = async () => { const m = (await w.get(MAKER, `${F}/periods`)).next; while (month() <= m) await nextMonth(); await prepare(m); return m as string; };
  it('commission on a policy sold through a broker is spread with the premium; the switch stops new non-life commission', async () => {
    while ((await w.get(MAKER, `${F}/periods`)).next < month()) await close(await step());
    const sell = async (mobile: string) => {
      const q = (await w.post(BROKER, '/v1/catalog/quotes', { line: 'HEALTH', input: { age: 33, plan: 'SILVER' } }, 200)).find((x: any) => x.productCode === 'FAMILY_HEALTH_SHIELD');
      const s = await w.post(BROKER, '/v1/intermediary/sales', { customerMobile: mobile, quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured: {}, nominees: [], consentAccepted: true, customerConfirmed: true });
      await w.complete((await w.post(BROKER, `/v1/intermediary/sales/${s.id}/pay`, { provider: 'BKASH' })).providerRef); return s.id as string;
    };
    const id = await sell('+8801700000019'), of = async (pid: string, code: string) => (await tenant<any[]>((tx) => tx.ledgerLine.findMany({ where: { accountCode: code, entry: { policyId: pid } } }))).reduce((x: number, l: any) => x + Number(l.debitPaisa - l.creditPaisa), 0);
    const com = await of(id, '5100'), net = -(await of(id, '4000')); expect(com).toBeGreaterThan(0);
    const before = (await balances()).get('2400')!; await close(await step());
    const t = await balances(), p = await tenant((tx) => tx.policy.findUniqueOrThrow({ where: { id } })) as any, cut = endOf(monthOf(p.startsAt)).getTime(), left = (p.endsAt.getTime() - cut) / (p.endsAt.getTime() - p.startsAt.getTime());
    expect(Math.abs(t.get('1200')! - com * left)).toBeLessThanOrEqual(2); expect(t.get('2400')).not.toBe(before); expect(net).toBeGreaterThan(com);
    const s = await w.post(COMPLIANCE, `${F}/settings`, { key: 'NON_LIFE_COMMISSION', value: { allowed: false }, effectiveFrom: w.day(), reason: 'Counsel says no commission' }); await w.post(CEO, `${F}/settings/${s.id}/decide`, { accept: true, note: 'Agreed' });
    expect(await of(await sell('+8801700000020'), '5100')).toBe(0); await w.booksAgree();
  });
  it('a policy cancelled after its month was closed is undone in the next month, reinsurers included', async () => {
    const p = await w.buy(KARIM, { age: 50, plan: 'GOLD' }), day = Number(dayOf(today()).slice(8)), m = month();
    if (day < 20) await w.advance(26 - day); // sell late in the month, so the free-look period reaches into the next one
    const late = day < 20 ? await w.buy(KARIM, { age: 51, plan: 'GOLD' }) : p;
    await close(await step()); expect((await w.get(MAKER, `${F}/periods`)).next).toBe(shiftMonth(m, 1));
    await w.post(KARIM, `/v1/me/policies/${late.id}/cancel`); await w.post(MAKER, '/v1/tenant/reinsurance/run'); await close(await step());
    const own = await tenant((tx) => tx.riCession.aggregate({ where: { policyId: late.id }, _sum: { premiumPaisa: true, commissionPaisa: true } })) as any; expect(Number(own._sum.premiumPaisa)).toBe(0); expect(Number(own._sum.commissionPaisa)).toBe(0);
    const net = (await tenant((tx) => tx.ledgerLine.findMany({ where: { accountCode: '4000', entry: { policyId: late.id } } })) as any[]).reduce((x, l) => x + Number(l.creditPaisa - l.debitPaisa), 0); expect(net).toBe(0); await w.booksAgree();
  });
  it('a close that fails half-way leaves nothing behind', async () => {
    const m = await step(), n = await tenant((tx) => tx.ledgerEntry.count()), spy = vi.spyOn(w.app.get(FingerprintService), 'sealIn').mockRejectedValueOnce(new Error('disk full'));
    await close(m, CHECKER, 500); spy.mockRestore();
    expect(await tenant((tx) => tx.ledgerEntry.count())).toBe(n); expect((await w.get(MAKER, `${F}/periods`)).next).toBe(m); await close(m); await w.booksAgree();
  });
});

describe('bank and night', () => {
  const T = (p: number) => (p / 100).toFixed(2), up = (rows: (string | number)[][], name = 'jan.csv', status?: number) => w.post(MAKER, `${F}/bank/statements`, { account: 'BANK', fileName: name, csv: ['date,reference,description,amount', ...rows.map((r) => r.join(','))].join('\n') }, status);
  let free: any[];
  it('matches by reference and exact amount, names every kind of break, and guesses nothing', async () => {
    free = (await w.get(MAKER, `${F}/bank/free-entries`)).filter((e: any) => e.reference); const [a, b, c, d, e] = free, day = dayOf(today());
    expect(free.length).toBeGreaterThan(6);
    const r = await up([[day, a.reference, 'plain', T(a.amountPaisa)], [day, a.reference, 'sent twice', T(a.amountPaisa)], [day, b.reference, 'less a fee', T(b.amountPaisa - 1500)], [day, 'BATCH', `payout of ${c.reference} ${d.reference}`, T(c.amountPaisa + d.amountPaisa)], [day, '', 'someone paid', T(e.amountPaisa)], [day, 'FEE-1', 'Account fee', '-115.00']]);
    expect(r).toMatchObject({ added: 6, matched: 2, open: 4 });
    const o = await w.get(CHECKER, `${F}/bank`); expect(Object.fromEntries(o.open.map((l: any) => [l.description, l.breakCode]))).toEqual({ 'sent twice': 'DOUBLE', 'less a fee': 'AMOUNT_DIFFERS', 'someone paid': 'NOT_IN_BOOKS', 'Account fee': 'NOT_IN_BOOKS' });
    expect(o.missingCount).toBeGreaterThan(0);
  });
  it('an overlapping file adds only new lines, the same file is refused, and so is a broken one', async () => {
    const day = dayOf(today()), a = free[0];
    await up([[day, 'BAD', 'x', '12.345']], 'bad.csv', 400); await up([[day, 'BAD', 'x', '0']], 'bad.csv', 400);
    expect(await up([[day, a.reference, 'plain', T(a.amountPaisa)], [day, 'FEE-1', 'Account fee', '-115.00']], 'again.csv')).toMatchObject({ added: 0, alreadyKnown: 2 });
    await up([[day, a.reference, 'plain', T(a.amountPaisa)], [day, 'FEE-1', 'Account fee', '-115.00']], 'again.csv', 409);
  });
  it('a person matches an unclear line only when it adds up; a fee is explained by a journal with two signatures', async () => {
    const o = await w.get(MAKER, `${F}/bank`), line = (d: string) => o.open.find((l: any) => l.description === d), [, b, , , e] = free;
    await w.post(MAKER, `${F}/bank/lines/${line('someone paid').id}/match`, { entryIds: [b.id], reason: 'guess' }, 409);
    await w.post(MAKER, `${F}/bank/lines/${line('someone paid').id}/match`, { entryIds: [e.id], reason: 'Customer called' });
    const fee = async (id: string, amt: number, entryIds?: string[]) => { const j = await w.post(MAKER, `${F}/journals`, { forDate: w.day(), reason: 'Bank fee', bankLineId: id, entryIds, lines: [{ account: '5300', debitPaisa: amt }, { account: '1000', creditPaisa: amt }] }); return w.post(CHECKER, `${F}/journals/${j.id}/decide`, { accept: true, note: 'Seen on the statement' }); };
    await fee(line('Account fee').id, 11500); await fee(line('less a fee').id, 1500, [b.id]);
    const n = await w.get(MAKER, `${F}/bank`); expect(n.open.map((l: any) => l.description)).toEqual(['sent twice']); await w.booksAgree();
  });
  it('money given straight back cancels itself out at the bank', async () => {
    const p = await w.buy(RAHIMA, { age: 31, plan: 'SILVER' }, { paymentFrequency: 'MONTHLY' }), next = (await w.billing(RAHIMA, p.id)).next.id;
    const [a, b] = [await w.post(RAHIMA, `/v1/me/obligations/${next}/pay`, { provider: 'BKASH' }), await w.post(RAHIMA, `/v1/me/obligations/${next}/pay`, { provider: 'BKASH' })]; await w.complete(a.providerRef); await w.complete(b.providerRef);
    const day = dayOf(today()), amt = T(b.amountPaisa); await up([[day, b.providerRef, 'second payment', amt]], 'r1.csv');
    expect((await w.get(MAKER, `${F}/bank`)).open.find((l: any) => l.reference === b.providerRef).breakCode).toBe('TO_RETURN');
    await up([[day, b.providerRef, 'sent back', `-${amt}`]], 'r2.csv'); expect((await w.get(MAKER, `${F}/bank`)).counts.RETURNED).toBe(2);
  });
  it('a statement of 5,000 lines is read in one go; one more line is refused', async () => {
    const rows = Array.from({ length: 5000 }, (_, i) => [dayOf(today()), `UNKNOWN-${i}`, 'Deposit of an unknown sender', T(10_000 + i)]);
    expect(await up(rows, 'large.csv')).toMatchObject({ added: 5000, matched: 0 });
    await up([...rows, [dayOf(today()), 'ONE-MORE', 'x', '1.00']], 'too-large.csv', 400);
  }, 30000);
  it('the night run does the routine, lists the exceptions, repeats safely and seals the books', async () => {
    await nextMonth(); const r = await w.post(CEO, '/v1/tenant/night/run'); expect(r.steps.map((s: any) => [s.step, s.ok])).toEqual([['MEASUREMENTS', true], ['BILLING', true], ['BANK', true], ['REINSURANCE', true], ['CHECKS', true], ['COMPLIANCE', true], ['CHALLENGE', true], ['SEAL', true]]);
    expect(r.status).toBe('DONE'); expect(r.exceptions.map((e: any) => e.code)).toEqual(expect.arrayContaining(['BANK_LINES_OPEN', 'MONTH_READY']));
    const again = await w.post(CEO, '/v1/tenant/night/run'); expect(again.attempt).toBe(2); expect(again.steps.find((s: any) => s.step === 'SEAL').result.sealed).toBe(false);
    expect((await w.get(MAKER, '/v1/tenant/ledger/seals')).ok).toBe(true); await w.booksAgree();
    const f = (await w.get(COMPLIANCE, '/v1/tenant/compliance/findings')).open.map((x: any) => x.code); expect(f).toContain('RETURN_NOT_FILED');
  });
  it('another insurer sees none of it', async () => {
    for (const t of ['accountingPeriod', 'bankLine', 'riCession', 'journalRequest', 'nightRun', 'regulatorReturn', 'reinsurerStatement']) expect([t, await tenant((tx) => tx[t].count(), IDS.tenantBeta)]).toEqual([t, 0]);
    const id = (await w.get(MAKER, `${F}/bank`)).open[0].id; await w.post(BETA_MANAGER, `${F}/bank/lines/${id}/match`, { entryIds: [free[5].id], reason: 'not mine' }, 403);
  });
});
