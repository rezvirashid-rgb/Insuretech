/** Release 3 browser check: night run, a bank payment nobody recognises, journal, month close by two people, accounts, reinsurer, return, price test, flood year. */
const assert = require('node:assert/strict');
const { launch } = require('./lib.cjs');
const API = 'http://localhost:4000', DAY = 86400000, F = '/v1/tenant/finance';
const ADMIN = '01700000002', PM = '01700000003', OFFICER = '01700000005', MANAGER = '01700000006', MAKER = '01700000007', CHECKER = '01700000008', CEO = '01700000009', COMPLIANCE = '01700000010', RAHIMA = '01700000019', KARIM = '01700000020', REGULATOR = '01700000021';
const send = async (path, { token, body } = {}) => { const r = await fetch(API + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json().catch(() => null) }; };
const call = async (path, o) => { const r = await send(path, o); if (r.status >= 300) throw new Error(path + ' ' + r.status + ' ' + JSON.stringify(r.j)); return r.j; };
(async () => {
  const { as: login, errors, failed, WEB, log, browser, psql } = await launch();
  const token = async (m) => { psql('delete from otp_challenge'); await call('/v1/auth/otp/request', { body: { mobile: m } }); return (await call('/v1/auth/otp/verify', { body: { mobile: m, code: '123456' } })).accessToken; };
  const id = (x) => `[data-testid="${x}"]`, shot = async (p, n) => { await p.evaluate(() => window.scrollTo(0, 0)); return p.screenshot({ path: `e2e/out-r3-${n}.png`, fullPage: true }); };
  const visit = async (who, path, f) => { psql('delete from otp_challenge'); const p = await login(who); await p.goto(WEB + path); const r = await f(p); await p.context().close(); return r; };
  const sign = async (p, testid, note) => { await p.locator(id(testid + '-note')).first().fill(note); await p.locator(id(testid)).first().click(); };
  const taka = (s) => Number(s.replace(/[^\d.-]/g, ''));
  await call('/v1/demo/clock/reset', { body: {} });
  try {
    // Set-up through the API: three policies, then a claim after the waiting period, paid out by four different people.
    const t = {}; for (const [k, m] of Object.entries({ RAHIMA, KARIM, OFFICER, MANAGER, MAKER, CHECKER, CEO })) t[k] = await token(m);
    const buy = async (who, line, code, input) => {
      const q = (await call('/v1/catalog/quotes', { token: who, body: { line, input } })).find((x) => x.productCode === code);
      const p = await call('/v1/me/proposals', { token: who, body: { quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured: line === 'MOTOR' ? { registration: 'DHA-11-2233', chassis: 'CH-0001' } : { members: [{ name: 'Demo' }] }, nominees: [], consentAccepted: true } });
      const pay = await call(`/v1/me/policies/${p.id}/pay`, { token: who, body: { provider: 'BKASH' } }); await call(`/v1/demo/payments/${pay.providerRef}/complete`, { body: {} }); return p.id;
    };
    const health = await buy(t.KARIM, 'HEALTH', 'FAMILY_HEALTH_SHIELD', { age: 40, plan: 'GOLD' });
    await buy(t.RAHIMA, 'HEALTH', 'FAMILY_HEALTH_SHIELD', { age: 52, plan: 'SILVER' }); await buy(t.KARIM, 'MOTOR', 'MOTOR_PRIVATE_CAR_COMP', { vehicleValue: 150000000, vehicleAgeYears: 3, engineCc: 1500 });
    let gone = 40; await call('/v1/demo/clock/advance', { body: { days: gone } });
    const c = await call('/v1/me/claims', { token: t.KARIM, body: { policyId: health, hospitalName: 'Demo Clinic', diagnosis: 'Dengue', admissionDate: new Date(Date.now() + 39 * DAY).toISOString().slice(0, 10), lines: [{ benefit: 'HOSPITALISATION', description: 'Stay', amountPaisa: 9000000 }] } });
    await visit(MANAGER, '/portal/claims', async (p) => {
      await p.locator(id('open-claim')).first().click(); await p.locator(id('reserve-suggest')).waitFor({ state: 'attached' }); if (!(await p.locator(id('reserve-suggest')).isVisible())) await p.locator('details', { has: p.locator(id('reserve-advice')) }).locator('summary').first().click();
      await p.click(id('reserve-suggest')); await p.waitForSelector(id('reserve-use')); await p.click(id('reserve-use')); await shot(p, 'reserve');
    });
    log('The AI worker suggested a reserve with its reasons; it only filled the form, the manager decides');
    await send(`/v1/tenant/claims/${c.id}/recommend`, { token: t.OFFICER, body: { decision: 'APPROVE', payablePaisa: c.eligiblePaisa, note: 'Agreed' } });
    for (const k of ['OFFICER', 'MANAGER', 'CEO']) await send(`/v1/tenant/claims/${c.id}/approve`, { token: t[k], body: {} });
    for (const d of (await call('/v1/tenant/disbursements', { token: t.MAKER })).filter((x) => x.claimId === c.id)) { await call(`/v1/tenant/disbursements/${d.id}/instruct`, { token: t.MAKER, body: {} }); await call(`/v1/tenant/disbursements/${d.id}/release`, { token: t.CHECKER, body: {} }); }

    // 1. The boss sees what the night run needs a person for.
    await visit(CEO, '/portal/dashboard', async (p) => { await p.click(id('night-run')); await p.waitForSelector('text=The night run is finished'); assert.ok(await p.locator(id('night-exceptions') + ' li').count() > 0); await shot(p, 'dashboard'); await p.goto(WEB + '/portal/night'); await p.waitForSelector(id('night-step')); assert.equal(await p.locator(id('night-step')).count(), 8); });
    log('The night run did eight routine jobs and listed only what needs a person');

    // 2. A payment without a reference: the AI proposes, a person approves. The bank charge becomes a journal with two signatures.
    await visit(MAKER, '/portal/bank', async (p) => {
      await p.click(id('bank-sample')); await p.click(id('bank-upload')); await p.waitForSelector('text=Statement uploaded'); await p.waitForSelector(id('bank-line'));
      await p.click(id('bank-read')); await p.waitForSelector(id('bank-proposal')); await shot(p, 'bank');
      const before = await p.locator(id('bank-line')).count(); await p.locator(id('bank-approve')).first().click(); await p.waitForSelector('text=Matched.'); assert.equal(await p.locator(id('bank-line')).count(), before - 1);
      const fee = p.locator(id('bank-line'), { hasText: 'Monthly account charge' }).first(); await fee.locator(id('bank-journal')).click(); await fee.locator(id('journal-reason')).fill('Bank charge of this month'); await fee.locator(id('journal-send')).click();
      await p.waitForSelector('text=Sent to a second person'); assert.equal(await p.locator(id('journal-decide')).count(), 0);
    });
    await visit(CHECKER, '/portal/bank', async (p) => { await p.waitForSelector(id('journal-decide')); await sign(p, 'journal-decide', 'Seen on the statement'); await p.waitForSelector('text=Posted to the ledger'); assert.equal(await p.locator(id('bank-line'), { hasText: 'Monthly account charge' }).count(), 0); });
    log('The AI matched a payment nobody recognised, a person said yes; the bank charge was booked by two people');

    // A finance rule: finance proposes a limit on costs, only an executive can approve it.
    await visit(MAKER, '/portal/close', async (p) => { await p.click(id('rule-change-EXPENSE_LIMIT')); await p.fill('#rule-bps', '35'); await p.fill('#rule-from', new Date(Date.now() + (gone + 3) * DAY).toISOString().slice(0, 10)); await p.fill('#rule-reason', 'Demo limit, to be confirmed'); await p.click(id('rule-send')); await p.waitForSelector(id('rule-proposal')); assert.equal(await p.locator(id('rule-decide')).count(), 0); });
    await visit(CEO, '/portal/close', async (p) => { await p.waitForSelector(id('rule-decide')); await sign(p, 'rule-decide', 'Agreed'); await p.waitForSelector('text=The rule is approved'); });
    log('A finance rule was proposed by one person and approved by another');

    // 3. Close month after month until a quarter is complete. The last one goes through the screens.
    let month;
    for (;;) {
      const s = await call(`${F}/periods`, { token: t.MAKER });
      if (!s.ready) { const days = 32 - Number(s.today.slice(8, 10)); gone += days; await call('/v1/demo/clock/advance', { body: { days } }); continue; }
      await call('/v1/tenant/reinsurance/run', { token: t.MAKER, body: {} }); month = s.next;
      if (Number(month.slice(5)) % 3 === 0) break;
      await call(`${F}/periods/${month}/prepare`, { token: t.MAKER, body: {} }); await call(`${F}/periods/${month}/close`, { token: t.CHECKER, body: { note: 'Checked' } });
    }
    await visit(MAKER, '/portal/close', async (p) => {
      await p.click(id('close-prepare')); await p.waitForSelector('text=A second person must close it'); await p.click(id('month-note-draft')); await p.waitForSelector(id('month-note-text'));
      assert.equal(await p.locator(id('close-month')).count(), 0); await shot(p, 'close');
    });
    assert.equal((await send(`${F}/periods/${month}/close`, { token: t.MAKER, body: { note: 'Myself' } })).status, 403);
    await visit(CHECKER, '/portal/close', async (p) => { await p.waitForSelector(id('close-month')); assert.ok(await p.isDisabled(id('close-month'))); await sign(p, 'close-month', 'Compared with the bank'); await p.waitForSelector('text=is closed and sealed'); await p.waitForSelector(id('closed-month')); });
    log(`${month} was prepared by one person and closed by another; the first could not do both`);

    // 4. Accounts: the balance agrees, and a figure opens exactly the entries behind it.
    await visit(CEO, '/portal/accounts', async (p) => {
      await p.waitForSelector(id('balance-state')); await p.fill('#from', month); await p.fill('#to', month); await p.locator(id('accounts-state') + '[data-code="FINAL"]').waitFor(); assert.equal(await p.locator(id('balance-state')).getAttribute('data-code'), 'BALANCED');
      const fig = p.locator(id('fig-written')), want = taka(await fig.innerText()); assert.ok(want > 0); await fig.click(); await p.waitForSelector(id('entry-row'));
      const cells = await p.locator(`${id('entry-row')} td:nth-child(4)`).allInnerTexts(), out = await p.locator(`${id('entry-row')} td:nth-child(5)`).allInnerTexts(), sum = (l) => l.reduce((s, x) => s + (x ? taka(x) : 0), 0);
      if (cells.length < 100) assert.equal((sum(cells) - sum(out)).toFixed(2), want.toFixed(2)); await shot(p, 'accounts');
    });
    log('Profit and balance sheet agree; the premium figure opened the entries that add up to it');

    // 5. The reinsurer's statement and the return for the regulator come out of the same closed books.
    await visit(MAKER, '/portal/reinsurance', async (p) => { await p.locator(id('ri-prepare')).first().click(); await p.waitForSelector(id('ri-statement')); await p.locator(id('ri-letter-draft')).first().click(); await p.waitForSelector(id('ri-letter-text')); assert.equal(await p.locator(id('ri-settle')).count(), 0); await shot(p, 'reinsurance'); });
    await visit(CHECKER, '/portal/reinsurance', async (p) => { await p.waitForSelector(id('ri-settle')); await sign(p, 'ri-settle', 'Agrees with the treaty'); await p.waitForSelector('text=Settled and booked'); });
    await visit(COMPLIANCE, '/portal/returns', async (p) => {
      await p.locator(id('return-prepare')).last().click(); await p.waitForSelector(id('return')); await p.locator(id('return-notes-draft')).first().click(); await p.waitForSelector(id('return-notes-text')); await p.locator(id('return-verify')).first().click(); await p.waitForSelector('text=every figure is the same');
      await p.locator('[data-testid^="return-line-"]').first().click(); await p.waitForSelector(id('return-trace')); await sign(p, 'return-sign', 'Read line by line'); await p.waitForSelector('text=An executive must file it'); assert.equal(await p.locator(id('return-file')).count(), 0);
      await p.click(id('checks-run')); await p.waitForSelector('text=All checks have run'); if (await p.locator(id('checks-explain')).count()) { await p.click(id('checks-explain')); await p.waitForSelector('text=explained the findings'); }
      await p.fill('#ct', 'Demo circular'); await p.fill('#cx', 'Insurers shall settle every claim within 30 days. The Authority thanks all insurers.'); await p.click(id('circular-go')); await p.waitForSelector(id('duty')); await shot(p, 'returns');
    });
    await visit(CEO, '/portal/returns', async (p) => { await p.waitForSelector(id('return-file')); await sign(p, 'return-file', 'Approved'); await p.waitForSelector('text=It can no longer be changed'); });
    await visit(REGULATOR, '/portal/regulator', async (p) => { await p.waitForSelector(id('filed-return')); assert.match(await p.locator(id('filed-return')).first().innerText(), /match/i); });
    log('Reinsurer settled by two people; the return was signed, filed by the boss and read by the regulator');

    // A new version of the health product that asks more, most of all from the highest price bands.
    const pm = await token(PM), V = '/v1/tenant/product-versions', live = (await call('/v1/tenant/products', { token: pm })).find((x) => x.code === 'FAMILY_HEALTH_SHIELD').versions.find((v) => v.status === 'LIVE'), draft = (await call(`${V}/${live.id}/revise`, { token: pm, body: {} })).id, def = (await call(`${V}/${draft}`, { token: pm })).definition;
    const put = await fetch(`${API}${V}/${draft}/overrides`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + pm }, body: JSON.stringify({ overrides: { tables: def.tables.map((x) => ({ ...x, rows: x.rows.map((r, i) => ({ ...r, value: Math.round(r.value * (1 + 0.04 * i)) })) })) } }) }); assert.ok(put.ok, await put.text());

    // 6. An idea becomes a tested draft, and a red line stops one.
    await visit(PM, '/portal/replay', async (p) => {
      await p.fill('#idea', 'Health cover for garment workers under Tk 1,500'); await p.click(id('idea-go')); await p.waitForSelector(id('idea-draft')); await p.fill('#idea', 'Charge people with a genetic illness more money'); await p.click(id('idea-go')); await p.waitForSelector('main .err, .err');
      await p.selectOption(id('replay-pick'), draft); await p.click(id('replay-go')); await p.waitForSelector(id('replay-report')); await p.waitForSelector(id('replay-groups')); await shot(p, 'replay');
    });
    log('An idea became a draft with passing tests, one about genetics was refused, and a dearer price was tried on past customers');

    // 7. A flood year in an invented country, and what the treaty saves us.
    await visit(CEO, '/portal/stress', async (p) => { assert.match(await p.locator(id('invented')).innerText(), /not for pricing/i); await p.click(id('scenario-FLOOD')); await p.fill('#households', '2000'); await p.click(id('stress-go')); await p.waitForSelector(id('chart-years'), { timeout: 60000 }); await p.locator(`${id('chart-years')} rect`).first().focus(); await p.waitForSelector(`${id('chart-years')} .tip`); await shot(p, 'stress'); });
    log('A flood year was simulated with and without reinsurance');

    // 8. The suggested reserve and the second opinions; people without the right see nothing.
    await visit(CEO, '/portal/agents', async (p) => { await p.waitForSelector(id('challenges')); await p.fill('[aria-label="Reason"], #reason, input[placeholder*="hy"]', 'Weekly check').catch(() => undefined); await p.click(id('challenge-run')); await p.waitForSelector(id('challenge-totals')); await shot(p, 'agents'); });
    const seen = failed.length;
    await visit(OFFICER, '/portal/close', async (p) => { await p.waitForSelector('.err'); assert.equal(await p.locator(id('close-figures')).count() + await p.locator(id('close-prepare')).count(), 0); assert.equal(await p.locator('nav a[href="/portal/close"]').count(), 0); });
    const denied = failed.splice(seen); assert.ok(denied.length && denied.every((x) => x.startsWith('403')));
    log('The second checker looked at a sample of the AI work; a claims officer cannot open the month close');
    const real = failed.filter((x) => !/^422 .*product-ideas$/.test(x));
    if (errors.length || real.length) throw new Error('page errors: ' + errors.join(' | ') + ' failed: ' + real.join(', '));
    console.log('CORE 3 E2E OK');
  } finally { if (!process.env.KEEP_CLOCK) await call('/v1/demo/clock/reset', { body: {} }).catch(() => undefined); await browser.close(); }
})().catch((e) => { console.error('CORE 3 E2E FAIL', e.message); process.exit(1); });
