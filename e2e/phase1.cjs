/**
 * Phase 1 browser check (Playwright). Not part of CI yet: it needs the API and web app running.
 *
 *   pnpm --filter @rokkhok/shared build && pnpm --filter @rokkhok/api build
 *   DEMO_MODE=true DEMO_FIXED_OTP=123456 RATE_LIMIT=off node apps/api/dist/main.js   # terminal 1 (load .env first)
 *   pnpm --filter @rokkhok/web build && pnpm --filter @rokkhok/web start             # terminal 2
 *   node e2e/phase1.cjs                                                               # terminal 3
 *
 * It clears OTP challenges in the DEV database first so the per-mobile OTP limit (3 per 10 min) does not trip reruns.
 */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
execSync(`PGPASSWORD=rokkhok psql -h localhost -U rokkhok rokkhok -c "delete from otp_challenge"`, { stdio: 'ignore' });
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const failed = [];
  page.on('response', (r) => { if (r.status() >= 400) failed.push(r.status() + ' ' + new URL(r.url()).pathname); });
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  const log = (m) => console.log('✓', m);

  // 1. Customer OTP login
  await page.goto('http://localhost:3000/');
  await page.waitForURL('**/login');
  assert.match(await page.locator('.sandbox').innerText(), /SANDBOX/);
  await page.fill('#mobile', '01700000019');
  await page.click('button.primary');
  await page.waitForSelector('#otp');
  await page.locator('.phone', { hasText: '123456' }).waitFor({ timeout: 10000 }); // the message arrives a moment after the form changes
  log('OTP arrived on the demo phone panel');
  await page.fill('#otp', '123456');
  await page.click('button.primary');
  await page.waitForURL('**/portal');
  const h = await page.locator('h1').innerText();
  assert.match(h, /Welcome, Rahima/);
  assert.equal(await page.locator('text=customer').first().isVisible(), true);
  log('Customer logged in by OTP -> customer portal: ' + h);
  assert.equal(await page.locator('table').count(), 0);
  log('Customer sees no insurer data');
  await page.screenshot({ path: 'e2e/out-customer.png' });
  await page.click('text=Sign out'); await page.waitForURL('**/login');

  // 2. Wrong OTP shows an error
  await page.fill('#mobile', '01700000019'); await page.click('button.primary'); await page.waitForSelector('#otp');
  await page.fill('#otp', '000000'); await page.click('button.primary');
  await page.waitForSelector('.err');
  log('Wrong OTP rejected: ' + await page.locator('.err').innerText());
  await page.reload();

  // 3. Insurer isolation via persona switcher
  async function persona(re) { await page.locator('button.persona', { hasText: re }).first().click(); await page.waitForURL('**/portal'); }
  await persona(/Alpha Insurer Admin/);
  await page.waitForSelector('table tbody tr');
  const alpha = await page.locator('table tbody').innerText();
  assert.match(alpha, /ALPHA-C-0001/); assert.match(alpha, /ALPHA-C-0002/); assert.doesNotMatch(alpha, /BETA-/);
  log('Alpha admin sees only Alpha customers');
  await page.screenshot({ path: 'e2e/out-alpha.png' });
  await page.click('text=Sign out'); await page.waitForURL('**/login');

  await persona(/Beta Insurer Admin/);
  await page.waitForSelector('table tbody tr');
  const beta = await page.locator('table tbody').innerText();
  assert.match(beta, /BETA-9001/); assert.doesNotMatch(beta, /ALPHA-/);
  log('Beta admin sees only Beta customers');
  const ucids = (t) => [...t.matchAll(/RKK-[A-Z0-9]{5}-[A-Z0-9]{5}/g)].map((m) => m[0]);
  assert.ok(ucids(beta).includes('RKK-DEMO1-RAHMA') && ucids(alpha).includes('RKK-DEMO1-RAHMA'));
  log('Same UCID (RKK-DEMO1-RAHMA) appears at both insurers under different customer numbers');
  await page.click('text=Sign out'); await page.waitForURL('**/login');

  // 4. Partner portal has no insurer data
  await persona(/Hospital Desk/);
  await page.waitForSelector('nav.side');
  assert.equal(await page.locator('table').count(), 0);
  assert.match(await page.locator('nav.side').innerText(), /Pre-authorisation/);
  log('Hospital desk lands in the partner portal with no insurer data');

  // 5. Bangla toggle
  await page.click('button:has-text("বাংলা")');
  assert.match(await page.locator('h1').innerText(), /স্বাগতম/);
  log('BN toggle: ' + await page.locator('h1').innerText());
  await page.screenshot({ path: 'e2e/out-partner-bn.png' });

  // 6. Session survives reload; unauthenticated redirect after logout
  await page.reload(); await page.waitForSelector('h1');
  assert.match(page.url(), /portal/);
  await page.click('text=সাইন আউট'); await page.waitForURL('**/login');
  await page.goto('http://localhost:3000/portal'); await page.waitForURL('**/login');
  log('Reload keeps session; after logout /portal redirects to /login');

  assert.deepEqual(failed, ['401 /v1/auth/otp/verify'], 'unexpected failed requests: ' + failed.join(', '));
  log('Only failed request was the deliberate wrong-OTP 401');
  assert.deepEqual(errors, [], 'browser errors: ' + errors.join('\n'));
  log('No console or page errors');
  await browser.close();
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
