/**
 * Phase 2 browser check: the exit scenario. Needs API + web running (see e2e/phase1.cjs header).
 * Farhana (PM) clones Family Health Shield into Women Plus, adds maternity, tests, submits;
 * Hasan (Head of UW) approves; Imran (admin) publishes; Rahima compares and sees it live. No deployment.
 */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const PSQL = `PGPASSWORD=rokkhok psql -h localhost -U rokkhok rokkhok -c`;
execSync(`${PSQL} "delete from otp_challenge"`, { stdio: 'ignore' });
// Idempotent rerun: remove a previous Women Plus product (dev DB only).
execSync(`${PSQL} "delete from product_test_case where product_version_id in (select id from product_version where product_id in (select id from product where code='WOMEN_PLUS')); delete from product_version where product_id in (select id from product where code='WOMEN_PLUS'); delete from product where code='WOMEN_PLUS'"`, { stdio: 'ignore' });
const WEB = 'http://localhost:3000';
(async () => {
  const browser = await chromium.launch();
  const log = (m) => console.log('✓', m);
  const errors = [], failed = [];
  async function as(mobile) {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => { if (r.status() >= 400) failed.push(r.status() + ' ' + new URL(r.url()).pathname); });
    await page.goto(WEB + '/login');
    await page.fill('#mobile', mobile); await page.click('button.primary');
    await page.waitForSelector('#otp'); await page.fill('#otp', '123456'); await page.click('button.primary');
    await page.waitForURL('**/portal');
    return page;
  }
  // Farhana: product manager
  let p = await as('01700000003');
  await p.goto(WEB + '/portal/products');
  await p.click('[data-testid="ver-FAMILY_HEALTH_SHIELD-1"]');
  await p.waitForSelector('[data-testid="detail"]');
  await p.fill('input[aria-label="New product code"]', 'WOMEN_PLUS');
  await p.click('text=Clone as new product');
  await p.waitForSelector('text=Cloned into a new draft');
  await p.waitForSelector('#ov');
  await p.click('text=+ Maternity cover');
  await p.click('[data-testid="save-overrides"]');
  await p.waitForSelector('text=Overrides saved');
  await p.click('text=Diff vs base');
  await p.waitForSelector('[data-testid="diff"] li');
  log('Farhana cloned Family Health Shield and added maternity: ' + (await p.locator('[data-testid="diff"]').innerText()).replace(/\n/g, ' | '));
  await p.click('text=Run tests');
  await p.waitForSelector('[data-testid="test-result"]');
  assert.match(await p.locator('[data-testid="test-result"]').innerText(), /4\/4 passed/);
  log('Inherited golden tests pass: 4/4');
  await p.click('[data-testid="act-submit"]');
  await p.waitForSelector('text=Action submit done');
  await p.click('[data-testid="act-submit"]', { timeout: 500 }).catch(() => {});
  assert.equal(await p.locator('[data-testid="act-approve"]').count(), 1); // IN_REVIEW shows approve/reject buttons (to anyone), server enforces the role
  await p.click('[data-testid="act-approve"]');
  await p.waitForSelector('.err');
  assert.match(await p.locator('.err').innerText(), /different person|Requires one of/);
  log('Maker cannot approve own work: ' + (await p.locator('.err').innerText()));
  await p.context().close();
  // Hasan approves
  p = await as('01700000004');
  await p.goto(WEB + '/portal/products');
  await p.click('[data-testid="ver-WOMEN_PLUS-1"]');
  await p.click('[data-testid="act-approve"]');
  await p.waitForSelector('text=Action approve done');
  log('Hasan (Head of Underwriting) approved');
  await p.context().close();
  // Imran publishes
  p = await as('01700000002');
  await p.goto(WEB + '/portal/products');
  await p.click('[data-testid="ver-WOMEN_PLUS-1"]');
  await p.waitForSelector('[data-testid="before-publish"]');
  if (!(await p.isDisabled('[data-testid="act-publish"]'))) throw new Error('Publishing must wait for a test on past customers');
  await p.click('[data-testid="replay-run"]'); await p.waitForSelector('[data-testid="replay-empty"], [data-testid="replay-report"]');
  log('Publishing was blocked until the product was tested on past customers');
  await p.click('[data-testid="act-publish"]');
  await p.waitForSelector('text=Action publish done');
  await p.waitForSelector('.chip:has-text("LIVE")');
  log('Imran published it LIVE');
  await p.context().close();
  // Rahima compares
  p = await as('01700000019');
  await p.goto(WEB + '/shop');
  await p.fill('#f-age', '35');
  await p.selectOption('#f-plan', 'SILVER');
  await p.click('text=Get quotes');
  await p.waitForSelector('[data-testid="quote-WOMEN_PLUS"]');
  const card = await p.locator('[data-testid="quote-WOMEN_PLUS"]').innerText();
  assert.match(card, /Maternity/);
  assert.equal(await p.locator('[data-testid^="quote-"]').count(), 3);
  log('Rahima sees Women Plus (with Maternity) among 3 comparable quotes, no deployment');
  await p.screenshot({ path: process.env.SHOT ?? '/tmp/phase2-shop.png', fullPage: true });
  await p.click('text=বাংলা');
  await p.waitForSelector('text=বীমা তুলনা করুন');
  log('Shop page renders in Bangla');
  const unexpected = failed.filter((f) => !/^403 \/v1\/tenant\/product-versions\/.*\/approve$/.test(f));
  console.log('failed requests:', failed); assert.deepEqual(errors, []);
  assert.deepEqual(unexpected.filter((f) => !/\/approve$/.test(f)), []);
  await browser.close();
  console.log('PHASE 2 E2E PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
