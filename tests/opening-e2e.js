import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { Chess } from '../public/vendor/chess.js';
import { OPENINGS } from '../public/js/opening-lines.js';

const base = new URL(process.env.E2E_BASE || 'http://127.0.0.1:3000');
assert.equal(base.hostname, '127.0.0.1');
assert.equal(OPENINGS.length, 3);
const keys = new Set();
for (const o of OPENINGS) {
  assert.equal(o.lines.length, 3);
  assert.equal(new Set(o.lines.map(l => l.reply)).size, 3);
  for (const l of o.lines) {
    assert(!keys.has(l.id)); keys.add(l.id);
    const c = new Chess();
    o.setup.forEach(move => c.move(move));
    assert.notEqual(c.turn(), o.side);
    c.move(l.reply);
    l.steps.forEach(([move, reply, explanation], i) => {
      assert.equal(c.turn(), o.side);
      c.move(move);
      assert(explanation.length > 10);
      if (i < l.steps.length - 1) c.move(reply);
      else assert.equal(reply, null);
    });
  }
}

const browser = await puppeteer.launch({ headless: 'shell', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 320, height: 700, isMobile: true, hasTouch: true });
  await page.goto(base.href, { waitUntil: 'networkidle2' });
  assert(await page.evaluate(async () => (await import('/js/api.js')).state.config.demoMode));
  const requests = [];
  page.on('request', r => { if (r.url().includes('/api/')) requests.push([r.method(), new URL(r.url()).pathname]); });
  const click = sel => page.tap(sel);
  const piece = (square, kind) => `#op-board .piece[data-sq="${square}"][data-t="${kind}"]`;
  const move = async (from, to) => {
    await click(`#op-board .sq[data-sq="${from}"]`);
    await click(`#op-board .sq[data-sq="${to}"]`);
  };
  const waitText = (selector, text) => page.waitForFunction((s,t)=>document.querySelector(s)?.textContent.includes(t), {}, selector, text);
  const enter = async () => { await click('[data-tab="learn"]'); await click('#btn-openings'); };
  await enter();
  assert.equal((await page.$$('[data-opening]')).length, 3);
  await click('[data-opening="italian"]');
  await waitText('#op-feedback', '3… Bc5');
  await move('a2', 'a3');
  await waitText('#op-feedback', 'не входит');
  assert(await page.$(piece('a2', 'p')));
  await click('#op-hint');
  assert(await page.$('#op-board .arrows-layer line'));
  assert(await page.evaluate(() => [...document.querySelectorAll('#opening-root button')].every(b => b.getBoundingClientRect().right <= innerWidth)));
  await move('c2', 'c3');
  await waitText('#op-feedback', '4… Nf6');
  await move('d2','d4');
  await waitText('#op-feedback', '5… exd4');
  await move('c3', 'd4');
  await waitText('#op-result', 'Вариант пройден');
  assert(await page.$(piece('d4', 'p')));
  await click('[data-op-next]');
  await waitText('#op-feedback', '3… Nf6');
  await move('d2','d3');
  await waitText('#op-feedback', '4… Bc5');
  await move('e1','g1');
  await waitText('#op-feedback', '5… d6');
  assert(await page.$(piece('g1', 'k')));
  assert(await page.$(piece('f1', 'r')));
  await click('[data-opening-back]');
  await waitText('[data-opening="italian"]', '1/3');
  await click('[data-opening="caro-kann"]');
  await waitText('#op-feedback', '3. e5');
  assert.equal(await page.$eval('#op-board .sq', node => node.dataset.sq), 'h1');
  await move('c8','f5');
  await click('[data-opening-back]');
  await waitText('[data-opening="italian"]', '1/3');
  await click('[data-opening-back]');
  assert(await page.$('#screen-learn.active #resume-lesson'));
  assert(!requests.some(([method]) => method === 'POST'));
  await page.reload({ waitUntil:'networkidle2' });
  await enter();
  await waitText('[data-opening="italian"]', '1/3');
  assert.deepEqual(errors, []);
  console.log('Opening trainer: all 9 lines legal; on 320px exercised a wrong move, hint, replies, castling, rotation, Black orientation, navigation, saved progress, and no server writes');
} finally { await browser.close(); }
