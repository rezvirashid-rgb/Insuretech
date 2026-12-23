import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MockWalletAdapter } from '../src/adapters/wallet/mock-wallet.adapter';
import { WalletPort } from '../src/adapters/wallet/wallet.port';
import { PayoutService } from '../src/modules/payouts/payout.service';
import { IDS } from '../src/seed/seed';
import { openWorld, P, type World } from './world';

/** Money on its way to people (R4, slice 1). The number a wallet ends with chooses how the pretend company behaves. */
let w: World, pay: PayoutService;
const { RAHIMA, KARIM, OFFICER, MAKER, CHECKER, CEO, MANAGER } = P;
const num = (end: string) => `+8801811000${end}`;
beforeAll(async () => { w = await openWorld(); pay = w.app.get(PayoutService); });
afterAll(async () => { await w.close(); });

let policy: any;
/** A small approved bill, released by two people. Returns the payout as the Payouts page shows it. */
let nth = 0;
async function owe(taka = 3000 + 7 * ++nth) {
  policy ??= await w.buy(RAHIMA, { age: 35, plan: 'SILVER' }); if (w.day() < new Date(Date.now() + 30 * 86400000).toISOString()) await w.advance(40);
  const c = await w.bill(policy.id, taka, w.day(-1));
  let d = await w.get(MANAGER, `/v1/tenant/claims/${c.id}`);
  while (!d.disbursements.length) { const t = d.tasks.find((x: any) => x.status === 'PENDING'); if (!t) throw new Error(JSON.stringify(d).slice(0, 500)); d = await w.post(t.requiredRole === 'CLAIMS_OFFICER' ? OFFICER : t.requiredRole === 'CLAIMS_MANAGER' ? MANAGER : CEO, `/v1/tenant/claims/${c.id}/approve`, { overrideNote: 'Seen and checked for this test' }); }
  const id = d.disbursements[0].id; await w.post(MAKER, `/v1/tenant/disbursements/${id}/instruct`);
  return { claimId: c.id, disbursementId: id, released: await w.post(CHECKER, `/v1/tenant/disbursements/${id}/release`) };
}
const row = async (claimId: string) => { const claim = await w.get(MANAGER, `/v1/tenant/claims/${claimId}`), l = await w.get(MAKER, '/v1/tenant/payouts'); return { claim, p: [...l.open, ...l.paid].find((x: any) => x.title === `Claim ${claim.claimNo}`) }; };
const wallet = async (n: number, mobile: string, provider = 'NAGAD') => { const r = await w.post(n, '/v1/me/wallet', { provider, mobile }); return w.post(n, `/v1/me/wallet/${r.id}/confirm`, { code: '123456' }); };
/** How often the pretend company was told to move this money. */
const sentCount = (reference: string) => w.prisma.withSystem('t', async (tx) => (await tx.mockTransfer.findUnique({ where: { reference } }))?.sentCount ?? 0);
const later = () => w.prisma.withSystem('t', (tx) => tx.payout.updateMany({ where: { status: { not: 'PAID' } }, data: { nextTryAt: new Date(0) } }));

describe('money to a wallet', () => {
  it('goes to the number the customer signs in with, and the claim is paid only when it has arrived', async () => {
    const o = await owe(); expect(o.released).toMatchObject({ status: 'RELEASED', payout: 'PAID' });
    const { claim, p } = await row(o.claimId); expect(claim.status).toBe('PAID'); expect(p).toMatchObject({ rail: 'WALLET', status: 'PAID' }); expect(p.tries).toHaveLength(1);
    expect(p.tries[0].account).toMatch(/^•••\d{4}$/); await w.booksAgree();
  });
  it('a wallet needs the code sent to that number, and the old number is told', async () => {
    const r = await w.post(RAHIMA, '/v1/me/wallet', { provider: 'NAGAD', mobile: num('123') });
    await w.post(RAHIMA, `/v1/me/wallet/${r.id}/confirm`, { code: '000000' }, 400);
    await w.post(KARIM, `/v1/me/wallet/${r.id}/confirm`, { code: '123456' }, 404); // not theirs
    expect((await w.get(RAHIMA, '/v1/me/wallet')).wallet).toBeNull();
    expect((await w.post(RAHIMA, `/v1/me/wallet/${r.id}/confirm`, { code: '123456' })).wallet).toMatchObject({ mobile: num('123'), nameCheck: 'MATCH' });
    const sms = await w.prisma.withSystem('t', (tx) => tx.smsMessage.findFirst({ where: { kind: 'WALLET_CHANGED' }, orderBy: { createdAt: 'desc' } })); expect(sms!.toMobile).toBe('+8801700000019');
  });
  it('a wallet changed just before the payout waits for a person; the reason is kept; after three days it needs nobody', async () => {
    const o = await owe(); expect(o.released).toMatchObject({ status: 'SENDING', payout: 'READY' });
    const { claim, p } = await row(o.claimId); expect(claim.status).toBe('PAYMENT_INSTRUCTED'); expect(p.hold).toBe('WALLET_CHANGED');
    await w.booksAgree(); // still owed, not gone
    await w.post(MAKER, `/v1/tenant/payouts/${p.id}/allow`, { reason: 'I called the customer' }, 403); await w.post(CHECKER, `/v1/tenant/payouts/${p.id}/allow`, { reason: '' }, 400);
    expect(await w.post(CHECKER, `/v1/tenant/payouts/${p.id}/allow`, { reason: 'I called the customer' })).toMatchObject({ status: 'PAID' });
    await w.advance(4); expect((await owe()).released.payout).toBe('PAID');
  });
  it('another name on the wallet waits for a person', async () => {
    await wallet(RAHIMA, num('901')); await w.advance(4);
    const o = await owe(), { p } = await row(o.claimId); expect(p.hold).toBe('NAME_DIFFERS');
    await wallet(RAHIMA, num('555')); await w.advance(4); await w.post(MAKER, `/v1/tenant/payouts/${p.id}/retry`);
    expect((await row(o.claimId)).p.status).toBe('PAID');
  });
});

describe('when something goes wrong', () => {
  it('no answer: we ask, never send again, and the money that did arrive is booked once', async () => {
    await wallet(RAHIMA, num('904')); await w.advance(4);
    const o = await owe(), a = await row(o.claimId); expect(a.p).toMatchObject({ status: 'UNCLEAR', reason: 'NO_ANSWER' });
    await w.post(MAKER, `/v1/tenant/payouts/${a.p.id}/retry`, {}, 409);
    await expect(w.prisma.withTenant(IDS.tenantAlpha, (tx) => tx.payoutTry.create({ data: { tenantId: IDS.tenantAlpha, payoutId: a.p.id, no: 2, reference: 'SECOND', provider: 'NAGAD', account: num('904'), amountPaisa: BigInt(a.p.amountPaisa), sentAt: new Date() } }))).rejects.toMatchObject({ code: 'P2002' });
    await w.booksAgree();
    await later(); await Promise.all([pay.sweep(), w.post(MAKER, `/v1/tenant/payouts/${a.p.id}/ask`).catch(() => null)]);
    const b = await row(o.claimId); expect(b.claim.status).toBe('PAID'); expect(b.p.tries).toHaveLength(1); expect(await sentCount(b.p.tries[0].reference)).toBe(1); await w.booksAgree();
  });
  it('no answer and it never arrived: only then is a new attempt possible', async () => {
    await wallet(RAHIMA, num('905')); await w.advance(4);
    const o = await owe(), { p } = await row(o.claimId); expect(p.status).toBe('UNCLEAR');
    expect(await w.post(MAKER, `/v1/tenant/payouts/${p.id}/ask`)).toMatchObject({ status: 'FAILED' }); expect((await row(o.claimId)).p.reason).toBe('NOT_FOUND');
    await wallet(RAHIMA, '01700000019'); expect(await w.post(MAKER, `/v1/tenant/payouts/${p.id}/retry`)).toMatchObject({ status: 'PAID' });
    expect((await row(o.claimId)).p.tries.map((t: any) => t.status)).toEqual(['FAILED', 'PAID']); await w.booksAgree();
  });
  it('a blocked wallet: the customer is asked for another one, and picking it lets the money go', async () => {
    await wallet(RAHIMA, num('903')); await w.advance(4);
    const o = await owe(), { p } = await row(o.claimId); expect(p).toMatchObject({ status: 'FAILED', reason: 'WALLET_BLOCKED' });
    expect((await w.get(RAHIMA, '/v1/me/wallet')).waiting[0]).toMatchObject({ needsWallet: true, status: 'FAILED' });
    expect(await w.prisma.withSystem('t', (tx) => tx.smsMessage.count({ where: { kind: 'WALLET_NEEDED' } }))).toBeGreaterThan(0);
    await wallet(RAHIMA, '01700000019'); expect(await w.post(CHECKER, `/v1/tenant/payouts/${p.id}/retry`)).toMatchObject({ status: 'PAID' });
  });
  it('a crash after the order was written: the next round asks and does not send', async () => {
    const port = w.app.get(WalletPort) as MockWalletAdapter, real = port.send.bind(port); let told = 0, wake = () => undefined as void;
    port.send = async (t) => { told++; await real(t); return new Promise((r) => { wake = () => r({ status: 'FAILED', reason: 'LATE' }); }); }; // the money left, then we died
    const o = owe(); while (!told) await new Promise((r) => setTimeout(r, 20)); port.send = async (t) => { told++; return real(t); };
    const stuck = await w.prisma.withSystem('t', (tx) => tx.payout.findFirstOrThrow({ where: { status: 'SENT' } }));
    await later(); expect(await pay.sweep()).toMatchObject({ asked: 1 });
    wake(); await o; // the lost answer turns up late and says something else: too late, nothing changes
    const done = await w.prisma.withSystem('t', (tx) => tx.payout.findUniqueOrThrow({ where: { id: stuck.id }, include: { tries: true } }));
    expect(done.status).toBe('PAID'); expect(done.tries).toHaveLength(1); expect(told).toBe(1); await w.booksAgree();
  });
});

describe('limits', () => {
  it('large amounts go by bank; a full day waits for the next one; ten at once never pass the limit', async () => {
    const big = await owe(60_000); expect((await row(big.claimId)).p).toMatchObject({ rail: 'BANK', status: 'PAID' });
    const v = { perPaymentPaisa: 3000_00, perWalletDayPaisa: 7000_00, perDayPaisa: 1_000_000_00 };
    await w.advance(1);
    const s = await w.post(MAKER, '/v1/tenant/finance/settings', { key: 'WALLET_LIMITS', value: v, effectiveFrom: w.day().slice(0, 10), reason: 'Smaller limits for this test' }); await w.post(CEO, `/v1/tenant/finance/settings/${s.id}/decide`, { accept: true, note: 'Agreed for this test' });
    await w.post(MAKER, '/v1/tenant/finance/settings', { key: 'WALLET_LIMITS', value: { ...v, perDayPaisa: 1 }, effectiveFrom: w.day().slice(0, 10), reason: 'Cannot be right' }, 400);
    const owed = []; for (let i = 0; i < 4; i++) owed.push(await w.prisma.withTenant(IDS.tenantAlpha, async (tx) => {
      const d = await tx.decision.findFirstOrThrow({}); return (await pay.create(tx, { tenantId: IDS.tenantAlpha, source: { type: 'test', id: crypto.randomUUID() }, amountPaisa: 2500_00, title: 'T', decisionId: d.id, at: new Date(w.day()), payeeName: 'Test', to: { provider: 'BKASH', account: num('777') } })).id; }));
    pay.whenPaid('test', async () => null);
    const r = await Promise.all(owed.map((id) => pay.send(IDS.tenantAlpha, id))); expect(r.filter((x) => x === 'PAID')).toHaveLength(2);
    await later(); await pay.sweep(); const open = (await w.get(MAKER, '/v1/tenant/payouts')).open.filter((x: any) => x.title === 'T'); expect(open.map((x: any) => x.hold)).toEqual(['WALLET_DAY_LIMIT', 'WALLET_DAY_LIMIT']);
    await w.advance(1); await later(); await pay.sweep(); expect((await w.get(MAKER, '/v1/tenant/payouts')).open.filter((x: any) => x.title === 'T')).toEqual([]);
  });
  it('a paid payout is final, its amount can never be edited, and other insurers and roles do not see it', async () => {
    const p = (await w.get(MAKER, '/v1/tenant/payouts')).paid[0], raw = (q: string) => w.prisma.withTenant(IDS.tenantAlpha, (tx) => tx.$executeRawUnsafe(q));
    await expect(raw(`UPDATE payout SET status = 'READY', paid_at = NULL WHERE id = '${p.id}'`)).rejects.toThrow(/can no longer change/);
    await expect(raw(`DELETE FROM payout WHERE id = '${p.id}'`)).rejects.toThrow(/never deleted/);
    await w.get(OFFICER, '/v1/tenant/payouts', undefined, 403); await w.get(RAHIMA, '/v1/tenant/payouts', undefined, 403);
    expect((await w.get(P.BETA_CEO, '/v1/tenant/payouts')).paid.map((x: any) => x.id)).not.toContain(p.id);
  });
});
