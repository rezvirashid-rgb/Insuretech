// Phase 7 UI check: Beta core sync page, partner mini-app, Demo Director, and unlabeled-input accessibility scan.
const { launch } = require('./lib.cjs');
(async () => {
  const L = await launch();
  const API = 'http://localhost:4000';
  await fetch(API + '/v1/demo/reset', { method: 'POST' }); L.psql('delete from otp_challenge');
  try {
    // Core sync page for the system-of-engagement insurer (Beta admin = persona 11)
    const beta = await L.as('01700000011'); await beta.goto(L.WEB + '/portal/legacy');
    await beta.waitForSelector('[data-testid=core-mode]');
    if (!/legacy core/i.test(await beta.textContent('[data-testid=core-mode]'))) throw new Error('Beta should be LEGACY mode');
    L.log('Beta shows the legacy core as system of record');
    // Alpha admin sees native mode
    const alpha = await L.as('01700000002'); await alpha.goto(L.WEB + '/portal/legacy'); await alpha.waitForSelector('[data-testid=core-mode]');
    if (!/Rokkhok is the system of record/.test(await alpha.textContent('[data-testid=core-mode]'))) throw new Error('Alpha should be native');
    L.log('Alpha shows Rokkhok as system of record');
    // Partner mini app (no login: uses only the public partner API)
    const ctx = await L.browser.newContext(); const p = await ctx.newPage(); p.on('pageerror', (e) => L.errors.push(e.message));
    await p.goto(L.WEB + '/partner-demo'); await p.click('[data-testid=buy]');
    await p.waitForSelector('[data-testid=partner-policy]', { timeout: 20000 });
    const t = await p.textContent('[data-testid=partner-policy]'); if (!/In force/.test(t)) throw new Error('partner policy not in force: ' + t);
    L.log('Partner mini-app sold a policy end to end: ' + t);
    // Demo Director (platform admin = persona 1): clock advance works
    const admin = await L.as('01700000001'); await admin.goto(L.WEB + '/portal/demo'); await admin.waitForSelector('[data-testid=clock]');
    const before = await admin.textContent('[data-testid=clock]');
    await admin.fill('#days', '10'); await admin.click('button:text-is("Advance")'); await admin.waitForFunction((b) => document.querySelector('[data-testid=clock]').textContent !== b, before);
    await admin.click('button:text-is("Back to today")'); L.log('Demo Director moves and resets the business clock');
    // Accessibility: every visible input/select/textarea has a label or aria-label
    for (const [pg, path] of [[admin, '/portal/demo'], [beta, '/portal/legacy'], [p, '/partner-demo']]) {
      await pg.goto(L.WEB + path); await pg.waitForTimeout(500);
      const bad = await pg.evaluate(() => [...document.querySelectorAll('input,select,textarea')].filter((e) => e.type !== 'hidden' && !(e.id && document.querySelector(`label[for="${e.id}"]`)) && !e.getAttribute('aria-label') && !e.closest('label')).map((e) => e.outerHTML.slice(0, 80)));
      if (bad.length) throw new Error(`unlabeled inputs on ${path}: ${bad.join(' | ')}`);
      if (!(await pg.getAttribute('html', 'lang'))) throw new Error('missing html lang');
    }
    L.log('No unlabeled inputs; html lang present');
    const unexpected = L.failed.filter((f) => !/^40[14] /.test(f));
    console.log(`page errors: ${L.errors.length} | unexpected failed requests: ${unexpected.length}`, unexpected);
    if (L.errors.length || unexpected.length) process.exitCode = 1; else console.log('PHASE 7 E2E PASSED');
  } catch (e) { console.error('FAILED', e.message); process.exitCode = 1; } finally { await L.browser.close(); }
})();
