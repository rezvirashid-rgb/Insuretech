/** Phase 6 browser check: regulation-aware sales and commission, renewals with time travel, CEO dashboard, regulator portal. */
const assert = require('node:assert/strict');
const { launch } = require('./lib.cjs');
const API = 'http://localhost:4000';
const call = async (path, { token, body, method } = {}) => {
  const r = await fetch(API + path, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(path + ' ' + r.status + ' ' + JSON.stringify(j)); return j;
};
(async () => {
  const { as: login, errors, failed, WEB, log, browser, psql } = await launch();
  const as = (m) => { psql('delete from otp_challenge'); return login(m); };
  await call('/v1/demo/clock/reset', { body: {} });
  try {
    // 1. An individual agent is blocked from non-life, by configuration.
    let pg = await as('01700000015'); await pg.goto(WEB + '/portal/distribution');
    await pg.waitForSelector('[data-testid="auth-row"]');
    await pg.click('[data-testid="get-quotes"]'); await pg.waitForSelector('[data-testid="sell-ALPHA"]');
    await pg.click('[data-testid="sell-ALPHA"]'); await pg.waitForSelector('[data-testid="sale-error"]');
    assert.match(await pg.locator('[data-testid="sale-error"]').innerText(), /non-life/i);
    log('Individual agent blocked from selling non-life: "' + (await pg.locator('[data-testid="sale-error"]').innerText()).slice(0, 80) + '…"');
    await pg.context().close();

    // 2. A broker sells non-life; the customer pays; commission accrues at 15%.
    pg = await as('01700000017'); await pg.goto(WEB + '/portal/distribution');
    await pg.click('[data-testid="get-quotes"]'); await pg.waitForSelector('[data-testid="sell-ALPHA"]');
    await pg.click('[data-testid="sell-ALPHA"]'); await pg.waitForSelector('[data-testid="pay-link"]');
    const link = await pg.locator('[data-testid="pay-link"] a').getAttribute('href'); const ref = link.split('/').pop();
    await call(`/v1/demo/payments/${ref}/complete`, { body: {} });
    log('Broker created an assisted sale; customer paid on their own phone (' + ref.slice(0, 10) + '…)');
    await pg.reload(); await pg.waitForSelector('[data-testid="commission-row"]');
    assert.match(await pg.locator('[data-testid="commission-row"]').first().innerText(), /COMMISSION[\s\S]*15%/);
    log('Commission accrued at 15% and is on the broker statement');
    await pg.context().close();

    // 3. The bank RM sees both insurers' rules.
    pg = await as('01700000016'); await pg.goto(WEB + '/portal/distribution');
    await pg.waitForSelector('[data-testid="auth-row"]'); assert.equal(await pg.locator('[data-testid="auth-row"]').count(), 2);
    await pg.context().close();

    // 4. CEO dashboard and regulatory export.
    pg = await as('01700000009'); await pg.goto(WEB + '/portal/dashboard');
    await pg.waitForSelector('[data-testid="attention"]'); await pg.waitForSelector('[data-testid="kpis"]');
    const k = await pg.locator('[data-testid="kpis"]').innerText(); assert.match(k, /Settlement ratio/); assert.match(k, /Loss ratio/);
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('[data-testid="export-policies"]')]);
    assert.equal(dl.suggestedFilename(), 'policies.csv');
    log('CEO dashboard shows attention list and KPIs; regulatory CSV downloaded');
    await pg.context().close();

    // 5. Renewals with time travel.
    await call('/v1/demo/clock/advance', { body: { days: 345 } });
    pg = await as('01700000004'); await pg.goto(WEB + '/portal/renewals');
    await pg.waitForSelector('[data-testid="renewal-row"]');
    assert.match(await pg.locator('[data-testid="renewal-row"]').first().innerText(), /(LOW|MEDIUM|HIGH) \d+/);
    await pg.click('[data-testid="reminders"]'); await pg.waitForSelector('text=Reminders:');
    await pg.locator('[data-testid="offer"]').first().click(); await pg.waitForSelector('text=Offer created');
    log('Renewals due after time travel, lapse-risk scored, reminders sent, renewal offer created');
    await pg.context().close();
    await call('/v1/demo/clock/reset', { body: {} });

    // 6. Regulator portal.
    pg = await as('01700000021'); await pg.goto(WEB + '/portal/regulator');
    await pg.waitForSelector('[data-testid="insurer-row"]'); assert.equal(await pg.locator('[data-testid="insurer-row"]').count(), 2);
    log('Regulator sees aggregated statistics for both insurers');
    await pg.context().close();
  } finally { await call('/v1/demo/clock/reset', { body: {} }).catch(() => {}); await browser.close(); }
  const real = failed.filter((f) => !/\/v1\/auth\/otp\/verify$|intermediary\/sales$/.test(f));
  console.log('page errors:', errors.length, '| unexpected failed requests:', real.length, real.slice(0, 5));
  assert.equal(errors.length, 0);
  console.log('PHASE 6 E2E PASSED');
})().catch((e) => { console.error('E2E FAILED:', e.message); process.exit(1); });
