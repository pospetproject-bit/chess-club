// Run against the local demo: DEMO_MODE=1 ADSGRAM_INTERSTITIAL_ID=int-1 npm start
// node tests/ads-e2e.js (optional CHROME_PATH for a system Chromium).
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

const base = new URL(process.env.E2E_BASE || 'http://127.0.0.1:3000');
assert(['localhost', '127.0.0.1'].includes(base.hostname), 'Use a local demo server only');
const browser = await puppeteer.launch({
  headless: process.env.CHROME_PATH ? true : 'shell',
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.setViewport({ width: 420, height: 860 });
  await page.setExtraHTTPHeaders({ 'x-demo-id': 'ads-e2e-' + Date.now() });
  await page.setRequestInterception(true);
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.origin === base.origin || url.protocol === 'data:') return req.continue();
    if (url.hostname === 'telegram.org' || url.hostname === 'sad.adsgram.ai') {
      const body = url.hostname === 'telegram.org'
        ? "window.Telegram = { WebApp: { initData: 'test', initDataUnsafe: { user: { id: 1 } }, ready() {}, expand() {} } };"
        : "window.Adsgram = { init: () => ({ show: async () => { window.adRequests++; throw { description: 'no banner' }; } }) };";
      return req.respond({ contentType: 'application/javascript', body });
    }
    return req.abort();
  });
  await page.evaluateOnNewDocument(() => { window.adRequests = 0; });
  await page.goto(base.href, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#btn-bot', { visible: true });
  assert.equal(await page.evaluate(() => typeof window.Adsgram?.init), 'function', 'AdsGram test double ready');
  await page.evaluate(() => { window.adGoals = []; window.ym = (...a) => window.adGoals.push(a); });
  await page.click('#btn-bot');
  await page.waitForSelector('#start-bot', { visible: true });
  await page.click('#start-bot');
  const resign = async () => {
    await page.waitForSelector('#screen-game.active [data-id="resign"]', { visible: true });
    await page.click('#screen-game.active [data-id="resign"]');
    await page.waitForSelector('.modal [data-a="yes"]', { visible: true });
    await page.click('.modal [data-a="yes"]');
    await page.waitForSelector('#result-buttons .green', { visible: true });
  };
  const rematch = async () => {
    const oldBoard = await page.$('#screen-game .sq');
    await page.click('#result-buttons .green');
    await page.waitForFunction(old => !old.isConnected, { timeout: 5000 }, oldBoard);
    await oldBoard.dispose();
  };
  const requests = () => page.evaluate(() => window.adRequests);

  await resign();
  assert.equal(await requests(), 0, 'No ad covers game 1 result');
  await rematch();
  assert.equal(await requests(), 0, 'No ad after game 1');
  await resign();
  assert.equal(await requests(), 0, 'No ad covers game 2 result');
  await rematch();
  assert.equal(await requests(), 1, 'Exactly one request between games 2 and 3, despite no fill');
  await resign();
  await rematch();
  assert.equal(await requests(), 1, 'No immediate retry after game 3');
  const goals = await page.evaluate(() => window.adGoals.filter(a => a[1] === 'reachGoal'));
  assert.equal(goals.filter(a => a[2] === 'ad_eligible_game_complete').length, 3);
  assert.equal(goals.filter(a => a[2] === 'ad_interstitial_request').length, 1);
  assert.equal(goals.find(a => a[2] === 'ad_interstitial_result')?.[3]?.outcome, 'no_fill');

  await resign();
  await page.evaluate(async () => { (await import('/js/api.js')).state.me.premium = true; });
  await rematch();
  assert.equal(await requests(), 1, 'Premium bypasses an already due ad');
  assert.deepEqual(errors, []);
  console.log('Ads E2E: real rematch clicks, one request after two games, no-fill continuation, premium bypass, and goals verified.');
} finally {
  await browser.close();
}
