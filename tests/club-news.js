import assert from 'node:assert/strict';
import {
  eligibleIds, productionNewsAllowed, deliverNews, NEWS_CUTOFF, NEWS_EXPIRES, NEWS_TEXT,
} from '../server/club-news.js';

const at = NEWS_CUTOFF + 1;
const env = { RENDER: 'true', RENDER_SERVICE_ID: 'srv-dburo288v5cc73a04e30',
  RENDER_EXTERNAL_HOSTNAME: 'chess-club-1sph.onrender.com', IS_PULL_REQUEST: 'false' };
assert.equal(productionNewsAllowed(env, 'pos_chess_club_bot', false, at), true);
for (const args of [
  [{ ...env, IS_PULL_REQUEST: 'true' }, 'pos_chess_club_bot', false, at],
  [{ ...env, RENDER_SERVICE_ID: 'something-else' }, 'pos_chess_club_bot', false, at],
  [env, 'different_bot', false, at], [env, 'pos_chess_club_bot', true, at],
  [env, 'pos_chess_club_bot', false, NEWS_EXPIRES],
]) assert.equal(productionNewsAllowed(...args), false);
const users = Object.fromEntries(['1','2','3','4','demo-1','-10','9999999999999999'].map(id => [id, {}]));
const games = Object.fromEntries([
  ['1','w',NEWS_CUTOFF],['1','b',NEWS_CUTOFF],['2','draw',NEWS_CUTOFF],
  ['3','w',at],['4',null,NEWS_CUTOFF],['demo-1','b',NEWS_CUTOFF],
  ['-10','b',NEWS_CUTOFF],['99','b',NEWS_CUTOFF],['9999999999999999','w',NEWS_CUTOFF],
].map(([user,result,ts],i) => [i,{user,result,ts}]));
assert.deepEqual(eligibleIds(users,games),['1','2']);

function mockQueue(ids) {
  const state = new Map(ids.map(id => [id, 'pending']));
  return {
    state, pending: async () => [...state].filter(([,v]) => v === 'pending').map(([id]) => id),
    claim: async id => { if (state.get(id) !== 'pending') return false; state.set(id,'claimed'); return true; },
    finish: async (id,s) => state.set(id,s),
    summary: async () => Object.fromEntries(state),
  };
}
const queue = mockQueue(['12','13','14','15','16']);
queue.state.set('16','claimed'); // simulate a restart after an ambiguous interruption
const calls = [];
const cfg = { queue, buttonUrl:'https://example.test', now: () => at, pause:async()=>{},
  send: async payload => {
    const id = payload.chat_id; calls.push(id);
    assert.equal(payload.text, NEWS_TEXT);
    assert.equal(payload.allow_paid_broadcast, false);
    assert.equal(payload.reply_markup.inline_keyboard[0][0].text, 'Открыть клуб');
    if (id === '13') throw { statusCode:403 };
    if (id === '14') throw new TypeError('network timeout');
    if (id === '15' && calls.filter(v => v === '15').length === 1) throw { statusCode:429,retryAfterSeconds:1 };
    return { message_id:1 };
  },
};
await Promise.all([deliverNews(cfg),deliverNews(cfg)]);
assert.deepEqual(await deliverNews(cfg),{'12':'sent','13':'unreachable','14':'unknown','15':'sent','16':'claimed'});
assert.deepEqual(calls.sort(),['12','13','14','15','15']);
const rateQueue = mockQueue(['18','19']);
assert.deepEqual(await deliverNews({...cfg,queue:rateQueue,send:async()=>{throw {statusCode:429,retryAfterSeconds:60};}}),
  {'18':'not_sent','19':'pending'});
assert.deepEqual(await deliverNews({...cfg,queue:rateQueue,now:()=>NEWS_EXPIRES}),{'18':'not_sent','19':'pending'});
console.log('PASS club-news: eligible prior players, production guard, free send, concurrent claims, definite retries only, expiration.');
