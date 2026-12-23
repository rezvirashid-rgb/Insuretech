/** Phase 4 browser check: the cashless claim, end to end, across five personas. Needs API+web (DEMO_MODE). */
const assert = require('node:assert/strict');
const { launch } = require('./lib.cjs');
const API = 'http://localhost:4000';
const call = async (path, { token, body, method } = {}) => {
  const r = await fetch(API + path, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(path + ' ' + r.status + ' ' + JSON.stringify(j)); return j;
};
(async () => {
  const { as, errors, failed, WEB, log, browser } = await launch();
  // Setup via API: Rahima buys a policy (fresh e-card), then the demo clock moves past the 30-day waiting period.
  await call('/v1/auth/otp/request', { body: { mobile: '+8801700000019' } });
  const s = await call('/v1/auth/otp/verify', { body: { mobile: '+8801700000019', code: '123456' } });
  const q = (await call('/v1/catalog/quotes', { token: s.accessToken, body: { line: 'HEALTH', input: { age: 35, plan: 'SILVER' } } })).find((r) => r.productCode === 'FAMILY_HEALTH_SHIELD');
  const p = await call('/v1/me/proposals', { token: s.accessToken, body: { quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured: { members: [{ name: 'Rahima' }] }, nominees: [], consentAccepted: true } });
  const i = await call(`/v1/me/policies/${p.id}/pay`, { token: s.accessToken, body: { provider: 'BKASH' } });
  await call(`/v1/demo/payments/${i.providerRef}/complete`, { body: {} });
  const pol = await call(`/v1/me/policies/${p.id}`, { token: s.accessToken });
  await call('/v1/demo/clock/advance', { body: { days: 40 } });
  try {
    let pg = await as('01700000012');
    await pg.goto(WEB + '/portal/hospital');
    await pg.fill('#card', pol.ecardToken); await pg.click('text=Check eligibility');
    await pg.waitForSelector('[data-testid="elig"]');
    assert.match(await pg.locator('[data-testid="elig"]').innerText(), / Eligible/);
    log('Hospital desk: QR/e-card eligibility check passed');
    await pg.click('text=Request pre-authorisation'); await pg.waitForSelector('text=Pre-authorisation requested');
    await pg.context().close();
    pg = await as('01700000006'); // claims manager (Tk 1.2 lakh is above the officer's limit)
    await pg.goto(WEB + '/portal/claims');
    await pg.click('[data-testid="pa-approve"]'); await pg.waitForSelector('text=Pre-authorisation approved');
    log('Claims manager approved the pre-authorisation');
    await pg.context().close();
    pg = await as('01700000012'); await pg.goto(WEB + '/portal/hospital');
    await pg.click('[data-testid="final-bill"]'); await pg.waitForSelector('text=Final bill submitted');
    log('Hospital submitted the final bill');
    await pg.context().close();
    pg = await as('01700000006'); await pg.goto(WEB + '/portal/claims');
    await pg.click('[data-testid="open-claim"]'); await pg.waitForSelector('[data-testid="claim-detail"]');
    await pg.click('[data-testid="approve"]'); await pg.waitForSelector('text=Approval recorded');
    await pg.waitForFunction(() => document.querySelector('[data-testid="claim-status"]')?.textContent === 'Approved', null, { timeout: 10000 });
    log('Manager approved the claim within authority');
    await pg.context().close();
    pg = await as('01700000007'); await pg.goto(WEB + '/portal/claims');
    await pg.click('[data-testid="open-claim"]'); await pg.click('[data-testid="instruct"]'); await pg.waitForSelector('text=Payment instructed');
    await pg.context().close();
    pg = await as('01700000008'); await pg.goto(WEB + '/portal/claims');
    await pg.click('[data-testid="open-claim"]'); await pg.click('[data-testid="release"]'); await pg.waitForSelector('text=Released. The claim shows Paid');
    await pg.waitForSelector('[data-testid="claim-status"]:has-text("PAID")');
    await pg.click('text=Run reconciliation'); await pg.waitForSelector('[data-testid="recon"]:has-text("no breaks")');
    log('Finance: maker instructed, a different checker released; reconciliation clean');
    await pg.screenshot({ path: process.env.SHOT ?? '/tmp/p4.png', fullPage: true });
    await pg.context().close();
    pg = await as('01700000012'); await pg.goto(WEB + '/portal/hospital');
    await pg.waitForSelector('[data-testid="claim-row"]:has-text("PAID")');
    log('Hospital sees the claim as PAID');
  } finally { await call('/v1/demo/clock/reset', { body: {} }); }
  assert.deepEqual(errors, []);
  console.log('failed requests:', failed);
  await browser.close(); console.log('PHASE 4 E2E PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
