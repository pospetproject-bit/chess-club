import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { buildStormQueue, stormQueueFromIds, STORM_RULES } from '../public/js/storm-challenge.js';
import { verifyStormChallengeRun } from '../server/storm-challenge.js';

const queue = buildStormQueue(() => 0.4);
const ids = queue.map(p => p.id);
assert.deepEqual(stormQueueFromIds(ids), queue);
assert.equal(stormQueueFromIds(ids.slice(1)), null);
assert.equal(stormQueueFromIds([ids[1], ...ids.slice(1)]), null);
const reversed = [...ids].reverse();
assert.equal(stormQueueFromIds(reversed), null);
const five = queue.slice(0, 5).map((p, i) => [400 + i * 1200, p.solution[0]]);
const proof = { moves: five, elapsed: (STORM_RULES.seconds + STORM_RULES.comboBonus) * 1000 };
assert.deepEqual(verifyStormChallengeRun(ids, proof), { score: 5, mistakes: 0, bestCombo: 5 });
assert.equal(verifyStormChallengeRun(ids, { ...proof, elapsed: proof.elapsed - 1 }), null);
assert.equal(verifyStormChallengeRun(ids, { ...proof, moves: [[0, 'a1a1']] }), null);
assert.equal(verifyStormChallengeRun(ids, { ...proof, moves: [...five, [five[4][0] + 1, queue[5].solution[0]]] }), null);
assert.equal(verifyStormChallengeRun(ids, { ...proof, moves: [...five, [proof.elapsed + 1, queue[5].solution[0]]] }), null);

const root = new URL('../', import.meta.url);
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'storm-challenge-tests-'));
let child;
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}
try {
  for (const dir of ['server', 'public']) await fs.cp(new URL(dir + '/', root), path.join(fixture, dir), { recursive: true });
  await fs.cp(new URL('package.json', root), path.join(fixture, 'package.json'));
  await fs.symlink(new URL('node_modules/', root).pathname, path.join(fixture, 'node_modules'));
  let base;
  async function start() {
    // Listen on an ephemeral port. The app print uses process.env, so pass an explicit test port.
    const portServer = (await import('node:net')).createServer();
    await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve));
    const port = portServer.address().port;
    await new Promise(resolve => portServer.close(resolve));
    base = 'http://127.0.0.1:' + port;
    child = spawn('node', ['server/index.js'], {
      cwd: fixture, env: { ...process.env, DEMO_MODE:'1', BOT_TOKEN:'', DATABASE_URL:'', PORT:String(port) },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    for (let i=0; i<80; i++) {
      if (await fetch(base + '/healthz').then(r=>r.ok).catch(()=>false)) return;
      await new Promise(r=>setTimeout(r, 50));
    }
    throw new Error('test server not ready');
  }
  async function req(id, url, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (id) headers['x-demo-id'] = id;
    const r = await fetch(base + '/api/storm' + url, {
      method: body === undefined ? 'GET' : 'POST',
      headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, data: await r.json() };
  }
  await start();
  const before = await req('friend', '/leaderboard');
  const denied = await req(null, '/challenges', {ids, proof});
  assert.equal(denied.status, 401);
  const a = await req('owner', '/challenges', { ids, proof, score: 9999 });
  assert.equal(a.status, 201);
  assert.equal(a.data.challenge.target, 5);
  assert.deepEqual(Object.keys(a.data.challenge).sort(), ['expires','id','ids','target','version']);
  const id = a.data.challenge.id;
  assert.equal((await req('friend','/challenges/abcdefghijklmnopqrstuvwx')).status, 404);
  assert.equal((await req('friend','/challenges/' + id + '/finish', { score:9999 })).status, 400);
  const attempts = await Promise.all([req('friend','/challenges/' + id + '/finish', { ...proof, score:9999 }),
    req('friend','/challenges/' + id + '/finish', proof)]);
  for (const t of attempts) assert.deepEqual(t.data, {score:5, mistakes:0, bestCombo:5, target:5});
  assert.deepEqual((await req('friend','/leaderboard')).data, before.data);
  for (let i=0; i<8; i++) assert.equal((await req('quota', '/challenges', {ids, proof:{elapsed:0}})).status, 400);
  assert.equal((await req('quota', '/challenges', {ids, proof})).status, 429);

  await stop();
  await start();
  assert.deepEqual((await req('friend','/challenges/' + id)).data, a.data);
  await stop();
  const dbPath = path.join(fixture, 'data/db.json');
  const persisted = JSON.parse(await fs.readFile(dbPath, 'utf8'));
  persisted.storm_challenges[id].expires = 10;
  await fs.writeFile(dbPath, JSON.stringify(persisted));
  await start();
  assert.equal((await req('friend','/challenges/' + id)).status, 404);
  console.log('PASS storm challenge: queue, proof, two demo players, privacy, restart, expiry and unchanged leaderboard');
} finally {
  await stop();
  await fs.rm(fixture, { recursive:true, force:true });
}
