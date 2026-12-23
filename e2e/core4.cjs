/** Release 4 browser check: an organisation covers a village, a family asks by phone and buys, the river rises and sales close, two people sign, money arrives (one wallet fails and is fixed), a missed family gets help, a quake pays its first part, and the books still agree. */
const assert = require('node:assert/strict');
const { launch } = require('./lib.cjs');
const API = 'http://localhost:4000', DAY = 86400000;
const OFFICER = '01700000005', MANAGER = '01700000006', MAKER = '01700000007', CHECKER = '01700000008', CEO = '01700000009', HR = '01700000018', RAHIMA = '01700000019';
const send = async (path, { token, body, method } = {}) => { const r = await fetch(API + path, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); const text = await r.text(); return { status: r.status, j: text ? JSON.parse(text) : null }; };
const call = async (path, o) => { const r = await send(path, o); if (r.status >= 300) throw new Error(path + ' ' + r.status + ' ' + JSON.stringify(r.j)); return r.j; };
const until = async (what, f) => { for (let i = 0; i < 60; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 1000)); } throw new Error('never happened: ' + what); };

(async () => {
  const { as: login, errors, failed, WEB, log, browser, psql } = await launch();
  const token = async (m) => { psql('delete from otp_challenge'); await call('/v1/auth/otp/request', { body: { mobile: m } }); return (await call('/v1/auth/otp/verify', { body: { mobile: m, code: '123456' } })).accessToken; };
  const id = (x) => `[data-testid="${x}"]`, shot = async (p, n) => { await p.evaluate(() => window.scrollTo(0, 0)); return p.screenshot({ path: `e2e/out-r4-${n}.png`, fullPage: true }); };
  const visit = async (who, path, f) => { psql('delete from otp_challenge'); const p = await login(who); await p.goto(WEB + path); const r = await f(p); await p.context().close(); return r; };
  const advance = (days) => call('/v1/demo/clock/advance', { body: { days } });
  const hazard = (station, metric, value, kind) => call('/v1/demo/hazard', { body: { station, metric, value, ...(kind ? { kind } : {}) } });
  await call('/v1/demo/clock/reset', { body: {} });
  try {
    const t = {}; for (const [k, m] of Object.entries({ HR, RAHIMA, OFFICER, MANAGER, MAKER, CHECKER, CEO })) t[k] = await token(m);
    const complete = (ref) => call(`/v1/demo/payments/${ref}/complete`, { body: {} });
    for (const s of ['RIVER_NODIPUR', 'RIVER_SONALI']) await hazard(s, 'LEVEL', 400);

    // 1. An organisation covers a village, and a second one covers families in Dhaka against an earthquake.
    const families = (n, from) => Array.from({ length: n }, (_, i) => `V${from + i},Village Family ${from + i},+88018${String(from + i).padStart(8, '0')}`).join('\n');
    const group = async (code, area, n, from) => {
      const g = await call('/v1/tenant/family-policies', { token: t.HR, body: { csv: families(n, from), code, area, payout: 'T10', familiesAgreed: true } });
      await complete((await call(`/v1/tenant/group-policies/${g.id}/pay`, { token: t.HR, body: { provider: 'SSLCOMMERZ' } })).providerRef); return g.id;
    };
    await group('FLOOD_CASH', 'CHAR_SONALI', 25, 51000000); await group('DHAKA_QUAKE_CASH', 'DHAKA_NORTH', 8, 52000000);
    log('An organisation covered 25 village families against a flood and 8 families against an earthquake');

    // 2. A family asks the price by phone, in Bangla, gets a link, and buys.
    const c = await call('/v1/demo/phone/calls', { body: { from: '+88' + RAHIMA } });
    const turn = (body) => call(`/v1/demo/phone/calls/${c.id}`, { body });
    await turn({ keys: '1' }); await turn({ say: 'বন্যা কভারের দাম কত?' });
    assert.match((await turn({ say: 'চর সোনালী' })).say, /৳/);
    await turn({ say: 'কিনব' }); assert.match((await turn({ keys: '123456' })).say, /SMS|লিংক/);
    const q = (await call('/v1/catalog/quotes', { token: t.RAHIMA, body: { line: 'CLIMATE', input: { riverArea: 'CHAR_SONALI', payout: 'T10' } } })).find((x) => x.productCode === 'FLOOD_CASH');
    const own = await call('/v1/me/proposals', { token: t.RAHIMA, body: { quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured: {}, consentAccepted: true } });
    await complete((await call(`/v1/me/policies/${own.id}/pay`, { token: t.RAHIMA, body: { provider: 'BKASH' } })).providerRef);
    // Her wallet is one the stand-in company has blocked, set up well before any flood.
    const wallet = async (mobile) => { const w = await call('/v1/me/wallet', { token: t.RAHIMA, body: { provider: 'NAGAD', mobile } }); await call(`/v1/me/wallet/${w.id}/confirm`, { token: t.RAHIMA, body: { code: '123456' } }); };
    await wallet('01811000903');
    // Cover is for a season and has a waiting period: go to the first day it protects her.
    const starts = (await call('/v1/me/policies', { token: t.RAHIMA })).find((x) => x.id === own.id).startsAt;
    const today = (await call('/v1/demo/clock')).now;
    await advance(Math.ceil((Date.parse(starts) - Date.parse(today)) / DAY) + 1);
    log('A family asked the price on the phone line, got a link and bought the cover');

    // 3. The forecast rises twice: an event opens and sales close.
    await hazard('RIVER_SONALI', 'LEVEL', 800, 'FORECAST'); await advance(1); await hazard('RIVER_SONALI', 'LEVEL', 800, 'FORECAST');
    const closed = (await call('/v1/catalog/quotes', { token: t.RAHIMA, body: { line: 'CLIMATE', input: { riverArea: 'CHAR_SONALI', payout: 'T10' } } })).find((x) => x.productCode === 'FLOOD_CASH');
    assert.equal(closed.climate.open, false);
    await visit(OFFICER, '/portal/climate', async (p) => { await p.locator(id('event-confirm')).first().waitFor(); await shot(p, 'event'); });
    const eventOf = async (area) => (await call('/v1/tenant/climate/events', { token: t.MANAGER })).events.find((e) => e.area === area);
    let e = await eventOf('CHAR_SONALI'); assert.equal(e.paid.payments, 0);
    log('Two forecasts over the line opened an event, sales closed, and nothing was paid yet');

    // 4. Two different people sign, the money arrives, one wallet fails.
    await call(`/v1/tenant/climate/events/${e.id}/confirm`, { token: t.OFFICER, body: {} });
    assert.ok((await send(`/v1/tenant/climate/events/${e.id}/sign`, { token: t.OFFICER, body: {} })).status >= 400);
    await call(`/v1/tenant/climate/events/${e.id}/sign`, { token: t.MANAGER, body: {} });
    const stuck = await until('one payment fails', async () => (await call('/v1/tenant/payouts', { token: t.MAKER })).open.find((x) => x.status === 'FAILED'));
    await until('the others arrive', async () => { e = await eventOf('CHAR_SONALI'); return e.paid.payments >= 26 && e.paid.arrived === e.paid.payments - 1; });
    await visit(MAKER, '/portal/payouts', async (p) => { await p.waitForSelector('text=Failed'); await shot(p, 'payouts'); });
    await wallet('01811000111');
    await call(`/v1/tenant/payouts/${stuck.id}/retry`, { token: t.MAKER, body: {} });
    await until('the fixed wallet is paid', async () => { const p = (await call('/v1/tenant/payouts', { token: t.MAKER })); const x = [...p.open, ...p.paid].find((y) => y.id === stuck.id); if (x && x.status === 'READY' && x.hold) await send(`/v1/tenant/payouts/${stuck.id}/allow`, { token: t.CHECKER, body: { reason: 'Customer confirmed the new wallet' } }); return x && x.status === 'PAID'; });
    log('Two people signed; every family was paid, and the one blocked wallet was fixed by the customer and sent again');

    // 5. A family with its own cover says it was flooded but the line was not crossed for it.
    await hazard('RIVER_NODIPUR', 'LEVEL', 500);
    const nodipur = await group('FLOOD_CASH', 'NODIPUR', 3, 53000000);
    await advance(20);
    const asked = await call('/v1/tenant/family-help', { token: t.HR, body: { policyId: nodipur, memberNo: 'V53000000', story: 'A side stream flooded the house although the gauge stayed low.' } });
    await call(`/v1/tenant/climate/help/${asked.id}/decide`, { token: t.MANAGER, body: { give: true, amountPaisa: 200000, note: 'Photos of the house were checked' } });
    await call(`/v1/tenant/climate/help/${asked.id}/release`, { token: t.CHECKER, body: {} });
    log('A family the line missed asked for help; one person decided and another released');

    // 6. An earthquake pays its first part under the plan signed in advance.
    await hazard('SHAKE_DHAKA_NORTH', 'SHAKING', 1); await advance(1); await hazard('SHAKE_DHAKA_NORTH', 'SHAKING', 74);
    await until('the first part of the quake payout', async () => { const q1 = await eventOf('DHAKA_NORTH'); return q1 && q1.paid.payments >= 8; });
    log('The earthquake paid its first part at once; the rest waits for two people');

    // 7. The public page, the reinsurer and the books.
    await visit(CEO, '/portal/reinsurance', async (p) => { await p.waitForSelector('text=Stress'); await shot(p, 'reinsurance'); });
    const phone = await (await browser.newContext({ viewport: { width: 375, height: 800 } })).newPage(); phone.on('pageerror', (x) => errors.push(x.message));
    await phone.goto(WEB + '/events'); await phone.click('text=বাংলা'); await phone.waitForSelector('text=চর'); assert.ok(!(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth))); await shot(phone, 'public'); await phone.context().close();
    const books = await call('/v1/tenant/ledger/trial-balance', { token: t.MAKER });
    assert.equal(books.differencePaisa, 0);
    assert.deepEqual(books.checks.filter((x) => !x.ok), []);
    log('The public page shows what was measured and paid with no names, and the books agree');

    const unexpected = failed.filter((f) => !/^401 /.test(f));
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
    console.log('CORE4 OK');
  } finally { await browser.close(); await call('/v1/demo/clock/reset', { body: {} }).catch(() => {}); }
})().catch((e) => { console.error(e); process.exit(1); });
