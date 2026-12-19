import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

const base = new URL(process.env.E2E_BASE || 'http://127.0.0.1:3000');
assert(['localhost', '127.0.0.1'].includes(base.hostname), 'Use a local demo server only');
const browser = await puppeteer.launch({
  headless: 'shell', args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
try {
  const page = await browser.newPage();
  await page.setExtraHTTPHeaders({ 'x-demo-id': 'quick-minute-' + Date.now() });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 360, height: 640, isMobile: true, hasTouch: true });
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    return url.origin === base.origin || ['data:', 'blob:'].includes(url.protocol)
      ? request.continue() : request.abort();
  });
  await page.goto(base.href, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#screen-home.active #btn-quick-play');
  assert(await page.$eval('#btn-quick-play', b => b.getBoundingClientRect().bottom < innerHeight));
  if (process.env.QUICK_SCREENSHOT_DIR) await page.screenshot({path: process.env.QUICK_SCREENSHOT_DIR + '/Быстрая партия — главная.png'});
  await page.evaluate(() => localStorage.setItem('cc_last_level', '"hard"'));
  await page.click('#btn-quick-play');
  await page.waitForSelector('#screen-game.active .clock');
  assert.equal(await page.$('.modal'), null);
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem('cc_bot_game')));
  let game = await snapshot();
  assert.deepEqual([game.tc, game.level, game.color, game.rated], ['1+0', 'easy', 'w', false]);
  assert.deepEqual(game.clocks, { w: 60000, b: 60000 });
  assert.equal(await page.evaluate(() => localStorage.getItem('cc_last_level')), '"hard"');
  assert.deepEqual(await page.$$eval('#screen-game .clock', els => els.map(e=>e.textContent)), ['1:00', '1:00']);
  if (process.env.QUICK_SCREENSHOT_DIR) await page.screenshot({path: process.env.QUICK_SCREENSHOT_DIR + '/Быстрая партия — доска.png'});
  await page.click('#screen-game .sq[data-sq="e2"]');
  await page.click('#screen-game .sq[data-sq="e4"]');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('cc_bot_game'))?.moves?.length === 2);
  game = await snapshot();
  assert(game.clocks.w <= 60000 && game.clocks.b < 60000, 'timed moves do not add seconds');
  await page.click('#screen-game .back-row button');
  await page.waitForSelector('#screen-home.active #resume-card .daily-card');
  await page.click('#btn-quick-play');
  await page.waitForFunction(() => document.querySelector('.modal')?.textContent.includes('Сохранённая партия'));
  await page.click('.modal [data-a="no"]');
  assert.deepEqual((await snapshot()).moves, game.moves);
  assert.equal(await page.$eval('#btn-quick-play', b => b.disabled), false);
  await page.click('#resume-card .daily-card');
  await page.waitForSelector('#screen-game.active .clock');
  const save = page.waitForResponse(r => r.url().endsWith('/api/games') && r.request().method() === 'POST');
  await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 61000; });
  const result = await save;
  assert.equal(JSON.parse(await result.request().fetchPostData()).rated, false);
  assert.equal((await result.json()).game.rated, false);
  await page.waitForFunction(() => document.querySelector('.modal')?.textContent.includes('время'));
  assert.doesNotMatch(await page.$eval('.modal', e => e.innerText), /[+-]\d+ рейтинга/);
  await page.evaluate(() => [...document.querySelectorAll('.modal button')].find(e => e.innerText.includes('На главную')).click());
  await page.waitForSelector('#screen-home.active');
  await page.click('#btn-bot');
  assert(await page.$('.modal #start-bot'));
  assert(await page.$('.modal #lvl-choice [data-v="hard"].sel'));
  assert.deepEqual(errors, []);
  console.log('Quick Minute E2E: one tap, both clocks, no rating, timeout, save protection and ordinary bot setup passed.');
} finally {
  await browser.close();
}
