import assert from 'node:assert/strict';
import { Chess } from '../public/vendor/chess.js';
import { LESSONS, PACKS } from '../public/js/data-lessons.js';
import { matchMateLesson } from '../public/js/mate-lesson.js';

const lesson = id => LESSONS.find(l => l.id === id);
assert(PACKS.find(p => p.id === 'mates').free);
assert.equal(lesson('m1').pack,'mates'); assert.equal(lesson('m2').pack,'mates');

function reflect(fen, { files = false, colors = false } = {}) {
  const [board, turn] = fen.split(' ');
  let ranks = board.split('/');
  if (files) ranks = ranks.map(r => [...r].reverse().join(''));
  if (colors) ranks = ranks.reverse().map(r => r.replace(/[a-z]/gi,c => c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()));
  return `${ranks.join('/')} ${colors ? (turn === 'w' ? 'b' : 'w') : turn} - - 0 1`;
}
function target(fen) {
  const moves = new Chess(fen).moves({ verbose: true });
  const mating = moves.filter(m => m.san.endsWith('#'));
  const move = moves.find(m => !m.san.endsWith('#'));
  return { move, best: mating[0], mating };
}
for (const expected of ['m1','m2']) {
  for (const files of [false,true]) for (const colors of [false,true]) {
    const t = target(reflect(lesson(expected).fen,{files,colors}));
    assert.equal(t.mating.length,1);
    assert.equal(matchMateLesson(t),expected,`${expected}: colors ${colors}, files ${files}`);
    assert.equal(matchMateLesson({...t, move:t.best}),null,'no link for a mate already played');
    assert.equal(matchMateLesson({...t, best:{from:'h1',to:'a8'}}),null,'reject a wrong/illegal recommendation');
  }
}
assert.equal(matchMateLesson(target(lesson('m6').fen)),null,'skip multiple mating moves');
assert.equal(matchMateLesson(target(lesson('m5').fen)),null,'ladder is not back-rank with a pawn wall');
assert.equal(matchMateLesson(target(lesson('m7').fen)),null,'king support is not a pawn wall');
assert.equal(matchMateLesson(target(lesson('m3').fen)),null,'Arabic mate is outside this version');
const c = new Chess(); for (const san of ['f3','e5','g4']) c.move(san);
const played = c.history({verbose:true}).at(-1);
const defense = new Chess(played.before).move('Nc3');
assert.equal(matchMateLesson({move:played,best:defense}),null,'defensive move should not get a mating lesson');
assert.equal(matchMateLesson({}),null);
console.log('PASS mate-lesson: only unique legal mates, rank/file/color mirrors, no defensive/ambiguous/already correct hints.');
