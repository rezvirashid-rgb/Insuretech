/** Phase 5 browser check: motor claim (FNOL → survey → estimate → approval → payout), fraud flag, rejected claim → complaint → escalation. */
const assert = require('node:assert/strict');
const { launch } = require('./lib.cjs');
const API = 'http://localhost:4000';
const call = async (path, { token, body, method } = {}) => {
  const r = await fetch(API + path, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(path + ' ' + r.status + ' ' + JSON.stringify(j)); return j;
};
const token = async (mobile) => { await call('/v1/auth/otp/request', { body: { mobile } }); return (await call('/v1/auth/otp/verify', { body: { mobile, code: '123456' } })).accessToken; };
(async () => {
  const { as: login, errors, failed, WEB, log, browser, psql } = await launch();
  const as = (m) => { psql('delete from otp_challenge'); return login(m); };
  await call('/v1/demo/clock/reset', { body: {} });
  await call('/v1/auth/otp/request', { body: { mobile: '+8801700000020' } });
  const s = await call('/v1/auth/otp/verify', { body: { mobile: '+8801700000020', code: '123456' } });
  const q = (await call('/v1/catalog/quotes', { token: s.accessToken, body: { line: 'MOTOR', input: { vehicleValue: 150000000, vehicleAgeYears: 3, engineCc: 1500 } } })).find((r) => r.productCode === 'MOTOR_PRIVATE_CAR_COMP');
  const p = await call('/v1/me/proposals', { token: s.accessToken, body: { quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured: { registration: 'DHAKA-METRO-GA-' + Date.now().toString().slice(-6), chassis: 'CH' + Date.now() }, nominees: [], consentAccepted: true } });
  const i = await call(`/v1/me/policies/${p.id}/pay`, { token: s.accessToken, body: { provider: 'NAGAD' } });
  await call(`/v1/demo/payments/${i.providerRef}/complete`, { body: {} });
  const photo = 'e2e-rear-' + Date.now() + '.jpg';
  try {
    let pg = await as('01700000020'); await pg.goto(WEB + '/claims');
    await pg.fill('#mph', photo); await pg.click('[data-testid="fnol"]'); await pg.waitForSelector('text=Accident reported');
    log('Karim reported the accident (FNOL with photo) in the customer app');
    await pg.context().close();

    const mgr = await token('+8801700000006');
    const latest = async () => (await call('/v1/tenant/claims', { token: mgr })).filter((c) => c.kind === 'MOTOR').sort((a, b) => (a.claimNo < b.claimNo ? 1 : -1))[0];
    const c1 = await latest();
    const openClaim = async (pg, c) => { await pg.goto(WEB + '/portal/claims'); await pg.click(`[data-testid="open-claim"]:has-text("${c.claimNo}")`); };
    pg = await as('01700000006'); await openClaim(pg, c1); await pg.waitForSelector('[data-testid="assign-survey"]');
    await pg.click('[data-testid="assign-survey"]'); await pg.waitForSelector('text=Surveyor assigned');
    log('Claims manager assigned a surveyor');
    await pg.context().close();

    pg = await as('01700000014'); await pg.goto(WEB + '/portal/partner');
    await pg.locator('[data-testid="report"]').first().click(); await pg.waitForSelector('text=Survey report submitted');
    log('Surveyor submitted a geotagged survey report');
    await pg.context().close();

    pg = await as('01700000013'); await pg.goto(WEB + '/portal/partner');
    await pg.locator('[data-testid="estimate"]').first().click(); await pg.waitForSelector('text=Estimate submitted');
    log('Garage submitted its (inflated) estimate');
    await pg.context().close();

    pg = await as('01700000006'); await openClaim(pg, c1); await pg.waitForSelector('[data-testid="signals"]');
    assert.match(await pg.locator('[data-testid="signals"]').innerText(), /TARIFF_OUTLIER/);
    log('Tariff-outlier signal shown with its explanation');
    await pg.click('[data-testid="approve"]'); await pg.waitForSelector('text=Approval recorded');
    await pg.context().close();
    pg = await as('01700000007'); await openClaim(pg, c1);
    await pg.click('[data-testid="instruct"]'); await pg.waitForSelector('text=Payment instructed'); await pg.context().close();
    pg = await as('01700000008'); await openClaim(pg, c1);
    await pg.click('[data-testid="release"]'); await pg.waitForSelector('text=Released. The claim shows Paid');
    log('Approved, instructed (maker) and released (checker): payout to the garage');
    await pg.context().close();

    // Fraud: the same photo on a second claim; then the manager rejects it and the customer complains.
    pg = await as('01700000020'); await pg.goto(WEB + '/claims');
    await pg.fill('#mph', photo); await pg.click('[data-testid="fnol"]'); await pg.waitForSelector('text=Accident reported');
    await pg.context().close();
    pg = await as('01700000006'); await pg.goto(WEB + '/portal/complaints');
    await pg.waitForSelector('[data-testid="signal-row"]');
    assert.match(await pg.locator('[data-testid="signal-row"]').allInnerTexts().then((t) => t.join('\n')), /PHOTO_REUSE/);
    log('Fraud queue flagged the re-used photo (HIGH)');
    const c2 = await latest(); assert.notEqual(c2.id, c1.id);
    await openClaim(pg, c2); await pg.waitForSelector('[data-testid="signals"]');
    assert.ok(await pg.locator('[data-testid="override"]').count() === 1, 'HIGH signal asks for an override note');
    await pg.context().close();

    // Reject that claim via API (staff), then the customer complains in the UI.
    await call(`/v1/tenant/claims/${c2.id}/reject`, { token: mgr, body: { reason: 'Photo evidence re-used from an earlier claim' } });
    pg = await as('01700000020'); await pg.goto(WEB + '/claims');
    await pg.click('[data-testid="complain"]'); await pg.waitForSelector('text=Complaint raised');
    await pg.waitForSelector('[data-testid="my-complaint"]');
    log('Karim raised a complaint against the rejected claim');
    await pg.context().close();

    await call('/v1/demo/clock/advance', { body: { days: 4 } });
    pg = await as('01700000006'); await pg.goto(WEB + '/portal/complaints');
    await pg.click('[data-testid="escalate-overdue"]'); await pg.waitForSelector('text=Overdue complaints escalated');
    await pg.waitForSelector('text=ESCALATED');
    log('SLA breach escalated the complaint automatically (clock advanced 4 days)');
    await pg.locator('[data-testid="resolve"]').first().click(); await pg.waitForSelector('text=Complaint resolved');
    log('Complaint resolved');
    await pg.context().close();
  } finally { await call('/v1/demo/clock/reset', { body: {} }).catch(() => {}); await browser.close(); }
  const real = failed.filter((f) => !/\/v1\/auth\/otp\/verify$/.test(f));
  console.log('page errors:', errors.length, '| failed requests:', real.length, real.slice(0, 5));
  assert.equal(errors.length, 0);
  console.log('PHASE 5 E2E PASSED');
})().catch((e) => { console.error('E2E FAILED:', e.message); process.exit(1); });
