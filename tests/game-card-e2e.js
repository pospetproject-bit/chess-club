import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import puppeteer from 'puppeteer';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:3000';
const browser = await puppeteer.launch({ headless: 'shell', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const gameAction = '[data-action="game-card"]';
const errors = [];

async function newPlayer(width, share) {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width, height: 660, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  p.on('pageerror', e => errors.push(e.message));
  await p.evaluateOnNewDocument(share => {
    window.__shareCalls = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: share ? async args => {
      window.__shareCalls.push(args.files.map(file => [file.name, file.type, file.size]));
    } : undefined });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: share ? args => args.files?.length === 1 : undefined });
  }, share);
  return p;
}

const click = (p, sel) => p.$eval(sel, n => n.click());
const result = p => p.waitForSelector(gameAction);
async function preview(p, share, output, winner) {
  const traffic = [];
  const listener = req => { if (/^https?:/.test(req.url())) traffic.push([req.method(), req.url()]); };
  p.on('request', listener);
  assert(await p.$eval(gameAction, n => n.previousElementSibling !== null && n.nextElementSibling !== null));
  await click(p, gameAction);
  await p.waitForSelector('[data-card-download]:not([hidden])');
  assert.equal(await p.$eval('[data-card-share]', n => n.hidden), !share);
  assert.deepEqual(await p.evaluate(() => window.__shareCalls), []);
  const img = await p.$eval('[data-card-image]', n => ({ alt: n.alt, w: n.naturalWidth, h: n.naturalHeight, x: n.getBoundingClientRect().right }));
  assert.match(img.alt, winner);
  assert.equal(img.w, 1000);
  assert.equal(img.h, 1220);
  assert(img.x <= p.viewport().width + 1);
  const bytes = Buffer.from(await p.$eval('[data-card-download]', async n => {
    if (n.download !== 'chess-club-result.png' || !n.href.startsWith('blob:')) throw new Error('PNG not downloadable locally');
    return [...new Uint8Array(await (await fetch(n.href)).arrayBuffer())];
  }));
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(bytes.readUInt32BE(16), 1000);
  assert.equal(bytes.readUInt32BE(20), 1220);
  if (output) await fs.writeFile(output, bytes);
  if (share) {
    await click(p, '[data-card-share]');
    assert.deepEqual(await p.evaluate(() => window.__shareCalls), [[['chess-club-result.png', 'image/png', bytes.length]]]);
  }
  assert.deepEqual(traffic, []);
  p.off('request', listener);
  await click(p, '[data-card-close]');
  assert(await p.$(gameAction));
  assert(await p.$eval(gameAction, n => document.activeElement === n));
  assert.equal(await p.$('[data-card-image]'), null);
}

try {
  const bot = await newPlayer(320, false);
  await bot.goto(BASE, { waitUntil: 'domcontentloaded' });
  await bot.waitForFunction(() => !!window.__cc_config);
  await click(bot, '#btn-quick-play');
  await bot.waitForSelector('.screen.active [data-id=resign]');
  await click(bot, '.screen.active [data-id=resign]');
  await bot.waitForSelector('.modal [data-a=yes]');
  await click(bot, '.modal [data-a=yes]');
  await result(bot);
  await preview(bot, false, undefined, /Победили чёрные/);

  const local = await newPlayer(390, true);
  await local.goto(BASE, { waitUntil: 'domcontentloaded' });
  await local.waitForFunction(() => !!window.__cc_config);
  await click(local, '#btn-local');
  for (const [from,to] of [['e2','e4'],['e7','e5'],['g1','f3'],['b8','c6'],['f1','b5']]) {
    const active = s => `.screen.active .sq[data-sq="${s}"]`;
    await local.tap(active(from));
    await local.tap(active(to));
    await new Promise(resolve => setTimeout(resolve, 180));
  }
  await click(local, '.screen.active [data-id=finish]');
  await local.waitForSelector('.modal [data-r=draw]');
  await click(local, '.modal [data-r=draw]');
  await result(local);
  await preview(local, true, process.env.GAME_CARD_SAMPLE, /Ничья/);

  const friend = await newPlayer(390, false);
  await friend.goto(BASE, { waitUntil: 'domcontentloaded' });
  await friend.waitForFunction(() => !!window.__cc_config);
  await click(friend, '#btn-friend');
  await click(friend, '#create-btn');
  await friend.waitForSelector('.room-code');
  const code = await friend.$eval('.room-code', n => n.textContent.trim());
  const other = await newPlayer(390, false);
  await other.goto(BASE + '/#join=' + code, { waitUntil: 'domcontentloaded' });
  await other.waitForFunction(() => {
    const b = document.querySelector('.screen.active [data-id=resign]');
    return b && !b.disabled;
  });
  const mover = await friend.$eval('.screen.active .status-line', n => n.textContent.includes('Ваш ход')) ? friend : other;
  await mover.tap('.screen.active .sq[data-sq=e2]');
  await mover.tap('.screen.active .sq[data-sq=e4]');
  await click(other, '.screen.active [data-id=resign]');
  await other.waitForSelector('.modal [data-a=yes]');
  await click(other, '.modal [data-a=yes]');
  await result(friend);
  await preview(friend, false, undefined, /Победили (белые|чёрные)/);
  assert.deepEqual(errors, []);
  console.log('PASS game card: bot, local and friend, valid PNG, 320/390 px, no auto-share or upload, normal result actions restored.');
} finally { await browser.close(); }
