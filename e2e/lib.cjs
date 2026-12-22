const { chromium } = require('playwright');
const { execSync } = require('node:child_process');
const WEB = 'http://localhost:3000';
const psql = (sql) => execSync(`PGPASSWORD=rokkhok psql -h localhost -U rokkhok rokkhok -c "${sql}"`, { stdio: 'ignore' });
async function launch() {
  psql('delete from otp_challenge');
  const browser = await chromium.launch();
  const errors = [], failed = [];
  async function as(mobile, landing = '**/portal') {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => { if (r.status() >= 400) failed.push(r.status() + ' ' + new URL(r.url()).pathname); });
    await page.goto(WEB + '/login');
    await page.fill('#mobile', mobile); await page.click('button.primary');
    await page.waitForSelector('#otp'); await page.fill('#otp', '123456'); await page.click('button.primary');
    await page.waitForURL(landing).catch((e) => { throw new Error(`login ${mobile}: ${e.message.split('\n')[0]} | failed requests: ${failed.slice(-3).join(', ')}`); });
    return page;
  }
  return { browser, as, errors, failed, WEB, psql, log: (m) => console.log('✓', m) };
}
module.exports = { launch };
