import assert from 'node:assert/strict';
import { Chess } from '../public/vendor/chess.js';
import { findRetryPosition } from '../public/js/retry-mistake.js';
import { analyzeFen } from '../public/js/engine.js';

const c = new Chess();
for (const move of ['f3', 'e5', 'g4', 'Qh4#']) c.move(move);
const moves = c.history({ verbose: true });
assert.equal(await findRetryPosition([], 'w'), null);
const row = (fen, score, san = null, depth = 1) => {
  const pos = new Chess(fen);
  return { score, turn: pos.turn(), best: san ? pos.move(san) : null, depth };
};
const before = moves[2].before, after = moves[2].after;
const recommended = row(before, -52, 'Nc3');
const answer = async fens => fens.map(fen => {
  if (fen === before) return recommended;
  if (fen === after) return row(after, 9999, 'Qh4#');
  if (fen === recommended.best.after) return row(fen, 32, 'Nc6');
  return row(fen, 0, null, 2);
});
const target = await findRetryPosition(moves, 'w', answer);
assert.equal(target?.move.san, 'g4', 'chooses own tactical mistake with a verifiable one-move mate');
const test = new Chess(target.bestFen);
assert.equal(test.turn(), 'b');
assert(!test.moves().includes('Qh4#'), 'engine line genuinely avoids the immediate mate');
assert.equal(await findRetryPosition(moves, 'b', answer), null, 'does not use opponent mistake or penalize a found mating move');
const fakeRows = async fens => fens.map(fen => ({
  score: 0, depth: 3, best: new Chess(fen).moves({ verbose: true })[0] || null, turn: new Chess(fen).turn(),
}));
assert.equal(await findRetryPosition(moves, 'w', fakeRows), null, 'does not invent a mistake when no meaningful loss');
if (process.env.RETRY_ENGINE_SMOKE === '1') {
  const analyzed = async fens => fens.map(fen => ({ ...analyzeFen(fen, {maxDepth: 3, budget: 1200}), turn: new Chess(fen).turn() }));
  assert.equal((await findRetryPosition(moves, 'w', analyzed))?.move.san, 'g4');
}
console.log('PASS retry-mistake: real missed defense, legal alternative, bot excluded, no false error.');
