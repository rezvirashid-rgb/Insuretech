/** Release 2 browser check: monthly policy, changes, missed payment, claim from a hospital admission, signed photo, price check, limits, group, refund. */
const assert = require('node:assert/strict');
const { launch } = require('./lib.cjs');
const API = 'http://localhost:4000', DAY = 86400000;
const HOSPITAL = '01700000012', KARIM = '01700000020', OFFICER = '01700000005', MANAGER = '01700000006', CEO = '01700000009', PM = '01700000003', MAKER = '01700000007', CHECKER = '01700000008', HR = '01700000018';
const call = async (path, { token, body } = {}) => {
  const r = await fetch(API + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(path + ' ' + r.status + ' ' + JSON.stringify(j)); return j;
};
(async () => {
  const { as: login, errors, failed, WEB, log, browser, psql } = await launch();
  const as = (m) => { psql('delete from otp_challenge'); return login(m); };
  const token = async (m) => { psql('delete from otp_challenge'); await call('/v1/auth/otp/request', { body: { mobile: m } }); return (await call('/v1/auth/otp/verify', { body: { mobile: m, code: '123456' } })).accessToken; };
  const id = (x) => `[data-testid="${x}"]`;
  /** Opens a page as somebody, does something, and closes it again. */
  const visit = async (who, path, f) => { const p = await as(who); await p.goto(WEB + path); const r = await f(p); await p.context().close(); return r; };
  const payNow = async (p, back) => { await p.waitForURL('**/mock-pay/**'); await p.click('text=Pay (success)'); await p.waitForURL('**' + back); };
  const say = async (p, agent, text) => { const box = p.locator(id('talk-' + agent)), n = await box.locator(id('msg-AGENT')).count(); await box.locator('input').fill(text); await box.locator(id('talk-send')).click(); await box.locator(id('msg-AGENT')).nth(n).waitFor(); return box.locator(id('msg-AGENT')).nth(n).innerText(); };
  await call('/v1/demo/clock/reset', { body: {} });
  try {
    // 1. Adviser chat over several turns, then a person takes over from the staff inbox.
    await visit(KARIM, '/shop', async (p) => {
      assert.match(await say(p, 'adviser', 'I want health insurance'), /still need|how old|age/i);
      assert.match(await say(p, 'adviser', '35'), /Tk 9,545[\s\S]*Buy \d: Family Health Shield/);
      await p.screenshot({ path: 'e2e/out-r2-adviser.png', fullPage: true });
      await p.click(id('talk-person')); await p.waitForSelector(id('talk-notice'));
    });
    await visit(PM, '/portal/inbox', async (p) => { await p.locator(id('inbox-row')).first().locator(id('open-conversation')).click(); await p.fill('[aria-label="Your reply"]', 'Hello, this is a person. I can help you choose.'); await p.click(id('staff-reply')); await p.waitForSelector('text=Reply sent'); await p.click(id('give-back')); await p.waitForSelector('text=has this conversation again'); });
    log('Adviser asked for the age, quoted the catalogue price, and a person answered from the staff inbox');

    // 2. Ask before buying, read the generated wording, buy with monthly payment.
    const number = await visit(KARIM, '/shop', async (p) => {
      assert.match(await p.locator(id('msg-PERSON')).first().innerText(), /this is a person/);
      await p.fill('#f-age', '35'); await p.selectOption('#f-plan', 'SILVER'); await p.click('text=Get quotes');
      const card = p.locator('.card, li, article', { has: p.locator(id('buy-FAMILY_HEALTH_SHIELD')) }).last(); await card.waitFor();
      const q = card.locator(id('cover-question')); await q.locator('summary').click(); await q.locator('input').first().fill('Will you pay for surgery?'); await q.locator('input[type="number"]').fill('5'); await q.locator(id('ask')).click(); await q.locator(id('answer')).waitFor();
      assert.match(await q.locator(id('answer')).innerText(), /waiting|30 days/i);
      await card.locator(id('wording-FAMILY_HEALTH_SHIELD')).click(); await p.waitForSelector(id('wording') + ' h2'); assert.match(await p.locator(id('wording')).innerText(), /30 days/); await p.screenshot({ path: 'e2e/out-r2-wording.png', fullPage: true });
      await p.goto(WEB + '/shop'); await p.fill('#f-age', '35'); await p.selectOption('#f-plan', 'SILVER'); await p.click('text=Get quotes'); await card.waitFor();
      await card.locator(id('buy-FAMILY_HEALTH_SHIELD')).click(); await p.waitForSelector('#often'); await p.selectOption('#often', 'MONTHLY'); assert.match(await p.locator(id('pay-note')).innerText(), /No extra charge/);
      await p.fill('#nid', '1990123456789'); await p.check('#consent'); await p.screenshot({ path: 'e2e/out-r2-buy.png', fullPage: true }); await p.click('text=Continue to payment'); await payNow(p, '/policies');
      const pol = p.locator(id('policy')).filter({ has: p.locator(id('next-payment')) }).first(); await pol.locator(id('next-payment')).waitFor(); assert.match(await pol.locator(id('next-payment')).innerText(), /Next payment/);
      return pol.locator(id('number')).innerText();
    });
    log(`"Would I be paid?" answered before buying with the waiting period; wording read; ${number} bought with monthly payment`);
    const mine = (p) => p.locator(id('policy'), { hasText: number });

    // 3. Upgrade: price first, starts on payment. The higher limit has its own waiting period.
    await visit(KARIM, '/policies', async (p) => {
      const pol = mine(p); await pol.locator(id('change-cover') + ' summary').click(); await pol.locator(id('want-plan')).selectOption('GOLD'); await pol.locator(id('preview-change')).click(); await pol.locator(id('change-price')).waitFor();
      assert.match(await pol.locator(id('change-price')).innerText(), /To pay now[\s\S]*higher limit/); await p.screenshot({ path: 'e2e/out-r2-change.png', fullPage: true });
      await pol.locator(id('confirm-change')).click(); await pol.locator(id('pay-change')).click(); await payNow(p, '/policies'); await mine(p).locator(id('next-payment')).waitFor(); assert.equal(await mine(p).locator(id('pending-change')).count(), 0);
    });
    log('Upgrade priced for the days left, started on payment, waiting period on the higher limit shown');

    // 4. A missed instalment: finance sees it, the customer is told and pays inside the grace days.
    await call('/v1/demo/clock/advance', { body: { days: 35 } });
    await visit(MAKER, '/portal/billing', async (p) => { await p.locator(id('overdue-row'), { hasText: number }).waitFor(); await p.click(id('run-billing')); await p.waitForSelector(id('billing-ran')); assert.match(await p.locator(id('billing-ran')).innerText(), /0 lapsed/); });
    await visit(KARIM, '/policies', async (p) => { const n = mine(p).locator(id('next-payment')); await n.waitFor(); assert.match(await n.innerText(), /Your cover ends on/); await mine(p).locator(id('pay-instalment')).click(); await payNow(p, '/policies'); await mine(p).locator(id('next-payment')).waitFor(); assert.match(await mine(p).locator(id('next-payment')).innerText(), /Next payment/); });
    log('Missed instalment shown with the date cover would end; paid inside the grace days');

    // 5. The hospital reports an admission; the claim opens by itself; the customer only says "that is me" and adds a signed photo.
    const kt = await token(KARIM), pol = (await call('/v1/me/policies', { token: kt })).find((x) => x.number === number);
    const claimNo = await visit(HOSPITAL, '/portal/hospital', async (p) => {
      await p.locator('input').first().fill(pol.ecardToken); await p.click('text=Check eligibility'); await p.waitForSelector(id('admit')); await p.click(id('admit')); await p.waitForSelector('text=/Claim CLM-\\S+ is open/');
      assert.match(await say(p, 'partner_desk', 'What is the agreed price for ICU?'), /Tk/); await p.screenshot({ path: 'e2e/out-r2-hospital.png', fullPage: true });
      return (await p.locator('text=/Claim CLM-\\S+ is open/').innerText()).match(/CLM-[A-Z0-9-]+/)[0];
    });
    await visit(KARIM, '/claims', async (p) => {
      await p.waitForSelector(id('confirm-stay')); assert.match(await p.locator(id('confirm-stay')).innerText(), new RegExp(claimNo)); assert.match(await p.locator(id('talk-claim_concierge')).innerText(), /told us that Karim/); await p.click(id('stay-yes')); await p.waitForSelector('text=We go on with your claim');
      const row = p.locator(id('my-claim'), { hasText: claimNo }), png = await p.screenshot();
      const chooser = p.waitForEvent('filechooser'); await row.locator(id('photo-ask')).click(); await (await chooser).setFiles({ name: 'bill.png', mimeType: 'image/png', buffer: png }); await row.locator(id('photo-ok')).waitFor();
      assert.match(await say(p, 'claim_concierge', `What is the status of ${claimNo}?`), new RegExp(claimNo)); await p.screenshot({ path: 'e2e/out-r2-claims.png', fullPage: true });
    });
    log(`Admission opened ${claimNo} without a form; the customer confirmed it and added a signed photo`);

    // 6. The bill is above the agreed prices: the AI proposes, a person cuts and sends the letter.
    const ht = await token(HOSPITAL), today = new Date(Date.now() + 35 * DAY).toISOString().slice(0, 10);
    const pa = await call('/v1/hospital/preauths', { token: ht, body: { ecardToken: pol.ecardToken, diagnosis: 'Dengue fever', estimatePaisa: 6000000, admissionDate: today, services: [{ benefit: 'HOSPITALISATION', description: 'Cabin and ICU', amountPaisa: 6000000 }] } });
    await call(`/v1/tenant/preauths/${pa.id}/decide`, { token: await token(MANAGER), body: { decision: 'APPROVE', note: 'Within cover' } });
    await call(`/v1/hospital/preauths/${pa.id}/final-bill`, { token: ht, body: { lines: [{ benefit: 'HOSPITALISATION', description: 'Cabin rent 3 days', amountPaisa: 2100000 }, { benefit: 'HOSPITALISATION', description: 'ICU 2 days', amountPaisa: 3000000 }, { benefit: 'HOSPITALISATION', description: 'Medicine', amountPaisa: 900000 }] } });
    await visit(OFFICER, '/portal/claims', async (p) => {
      await p.locator(id('open-claim'), { hasText: claimNo }).click(); await p.waitForSelector(id('examine')); assert.match(await p.locator(id('stay-state')).innerText(), /confirmed/);
      await p.click(id('view-photo')); await p.waitForSelector(id('photo')); assert.match(await p.locator(id('photo-check')).innerText(), /unchanged/);
      await p.click(id('examine')); await p.waitForSelector(id('cut-approve')); assert.equal(await p.locator(id('exam-line')).count(), 3); await p.screenshot({ path: 'e2e/out-r2-examiner.png', fullPage: true });
      await p.click(id('cut-approve')); await p.waitForSelector('text=approved by a person'); await p.click(id('letter-send')); await p.waitForSelector('text=Letter sent');
    });
    await visit(HOSPITAL, '/portal/hospital', async (p) => { await p.locator(id('letter'), { hasText: claimNo }).locator('summary').click(); assert.match(await p.locator(id('letter'), { hasText: claimNo }).innerText(), /above the agreed price/); });
    log('AI compared the bill with agreed prices; a person applied the cut and sent the letter; the hospital can read it');

    // 7. Approval limits: the manager proposes, the CEO approves.
    await visit(MANAGER, '/portal/authority', async (p) => { await p.click(id('propose-CLAIM')); await p.fill('[aria-label="Limit 1 in Taka"]', '40000'); await p.fill('#reason', 'Closer control of small claims'); await p.click(id('authority-send')); await p.waitForSelector(id('proposal')); assert.equal(await p.locator(id('authority-approve')).count(), 0); });
    await visit(CEO, '/portal/authority', async (p) => { await p.waitForSelector(id('proposal')); await p.fill('[aria-label="Note"]', 'Agreed'); await p.click(id('authority-approve')); await p.waitForSelector('text=The new limits are in force'); assert.match(await p.locator(id('scope-CLAIM')).innerText(), /Up to \S*40,000/); await p.screenshot({ path: 'e2e/out-r2-authority.png', fullPage: true }); });
    log('New approval limit proposed by the claims manager and put in force by the CEO');

    // 8. Group: one person joins and two leave; the money that comes back needs two finance signatures.
    await visit(HR, '/portal/group', async (p) => {
      await p.waitForLoadState('networkidle'); if (!(await p.locator('#csv').isVisible())) await p.click('text=Start a new group policy');
      await p.fill('#csv', Array.from({ length: 12 }, (_, i) => `E${i + 1},Employee ${i + 1},${26 + i}`).join('\n')); await p.click('text=Create group policy'); await p.click('text=Pay invoice'); await payNow(p, '/portal/group'); await p.waitForSelector(id('group-status'));
      await p.fill('#join', 'E100,Nadia Test,29'); await p.check('[aria-label="Employee 11 leaves"]'); await p.check('[aria-label="Employee 12 leaves"]'); await p.click(id('preview-change')); await p.waitForSelector(id('change-price')); assert.match(await p.locator(id('change-price')).innerText(), /You get back/);
      await p.click(id('confirm-change')); await p.waitForSelector('text=The change is saved'); assert.match(await p.locator(id('group-status')).innerText(), /11 members/); await p.screenshot({ path: 'e2e/out-r2-group.png', fullPage: true });
    });
    await visit(MAKER, '/portal/billing', async (p) => { await p.locator(id('refund-instruct')).first().click(); await p.waitForSelector('text=A second person must release it'); assert.equal(await p.locator(id('refund-release')).count(), 0); });
    await visit(CHECKER, '/portal/billing', async (p) => { await p.locator(id('refund-release')).first().click(); await p.waitForSelector('text=Refund released. It shows Paid'); await p.screenshot({ path: 'e2e/out-r2-billing.png', fullPage: true }); await p.goto(WEB + '/portal/ledger'); await p.waitForSelector(id('balanced')); assert.equal(await p.locator(id('balanced')).innerText(), 'Balanced'); assert.equal(await p.locator(id('control') + '.err').count(), 0); });
    log('One employee joined, two left; the refund took two finance signatures; the books balance and every control agrees');
  } finally { await call('/v1/demo/clock/reset', { body: {} }).catch(() => {}); await browser.close(); }
  console.log('page errors:', errors.length, errors.slice(0, 3), '| failed requests:', failed.length, failed.slice(0, 5));
  assert.equal(errors.length, 0); assert.equal(failed.length, 0);
  console.log('CORE R2 E2E PASSED');
})().catch((e) => { console.error('E2E FAILED:', e.message); process.exit(1); });
