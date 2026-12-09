// Генератор библиотеки задач: мат в 1, мат в 2, выигрыш фигуры.
// Каждая задача проверяется перебором: решение существует и единственно.
// Запуск: node tools/gen-puzzles.mjs  → public/js/data-puzzles-gen.js
import fs from 'node:fs';
import { Chess } from '../public/vendor/chess.js';

const FILES = 'abcdefgh';
const sq = (f, r) => FILES[f] + (r + 1);
let seed = 20261118;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pick = a => a[Math.floor(rnd() * a.length)];
const ri = n => Math.floor(rnd() * n);

function fenOf(map, turn = 'w') {
  let out = [];
  for (let r = 7; r >= 0; r--) {
    let row = '', empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = map[sq(f, r)];
      if (!p) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += p.c === 'w' ? p.t.toUpperCase() : p.t;
    }
    if (empty) row += empty;
    out.push(row);
  }
  return out.join('/') + ` ${turn} - - 0 1`;
}

const kingDist = (a, b) => Math.max(Math.abs(FILES.indexOf(a[0]) - FILES.indexOf(b[0])), Math.abs(+a[1] - +b[1]));
const edge = s => FILES.indexOf(s[0]) === 0 || FILES.indexOf(s[0]) === 7 || +s[1] === 1 || +s[1] === 8;

// случайная расстановка: белый король, чёрный король (чаще у края), фигуры
function randomPos(whitePieces, blackPieces, blackEdge = true) {
  const map = {};
  const free = [];
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) free.push(sq(f, r));
  const take = pred => {
    const cands = free.filter(s => !map[s] && (!pred || pred(s)));
    if (!cands.length) return null;
    return pick(cands);
  };
  const bk = take(s => !blackEdge || edge(s) || rnd() < 0.25);
  if (!bk) return null;
  map[bk] = { t: 'k', c: 'b' };
  const wk = take(s => kingDist(s, bk) > 1);
  if (!wk) return null;
  map[wk] = { t: 'k', c: 'w' };
  for (const t of whitePieces) {
    const s = take(x => t !== 'p' ? (+x[1] !== 1 && +x[1] !== 8) : (+x[1] !== 1 && +x[1] !== 8));
    if (!s) return null;
    map[s] = { t, c: 'w' };
  }
  for (const t of blackPieces) {
    const s = take(x => t !== 'p' ? (+x[1] !== 1 && +x[1] !== 8) : (+x[1] >= 2 && +x[1] <= 7));
    if (!s) return null;
    map[s] = { t, c: 'b' };
  }
  const fen = fenOf(map);
  let chess;
  try { chess = new Chess(fen); } catch { return null; }
  // позиция должна быть корректной: чёрный король не под шахом (ход белых)
  const bkSq = Object.keys(map).find(s => map[s].t === 'k' && map[s].c === 'b');
  if (chess.isAttacked(bkSq, 'w')) return null;
  if (chess.isCheck()) return null; // и белый король спокойен — задача чище
  return { chess, fen, map };
}

const uci = m => m.from + m.to + (m.promotion || '');

// ── Мат в 1: ровно один матующий ход ─────────────────────────
function mateIn1(pos) {
  const { chess } = pos;
  const moves = chess.moves({ verbose: true });
  const mates = [];
  for (const m of moves) {
    chess.move(m);
    const ok = chess.isCheckmate();
    chess.undo();
    if (ok) mates.push(m);
    if (mates.length > 1) return null;
  }
  if (mates.length !== 1) return null;
  const m = mates[0];
  const theme = m.piece === 'n' ? 'мат конём' : m.piece === 'p' ? 'мат пешкой'
    : m.piece === 'b' ? 'мат слоном' : m.piece === 'r' ? 'мат ладьёй' : 'мат ферзём';
  const rating = { q: 620, r: 700, b: 820, n: 950, p: 1000, k: 900 }[m.piece] + (m.captured ? 60 : 0);
  return { solution: [uci(m)], theme: 'мат в 1 · ' + theme, rating, kind: 'mate1' };
}

// ── Мат в 2: единственный ключевой ход, форсированный мат ────
function mateIn2(pos, budget = { n: 0 }) {
  const { chess } = pos;
  const first = chess.moves({ verbose: true });
  // нет мата в 1
  for (const m of first) {
    chess.move(m); const mate = chess.isCheckmate(); chess.undo();
    if (mate) return null;
  }
  const keys = [];
  for (const m of first) {
    chess.move(m);
    if (chess.isStalemate() || chess.isDraw()) { chess.undo(); continue; }
    const replies = chess.moves({ verbose: true });
    let forced = replies.length > 0;
    for (const r of replies) {
      chess.move(r);
      let hasMate = false;
      for (const m2 of chess.moves({ verbose: true })) {
        chess.move(m2);
        const mate = chess.isCheckmate();
        chess.undo();
        budget.n++;
        if (mate) { hasMate = true; break; }
      }
      chess.undo();
      if (!hasMate) { forced = false; break; }
    }
    chess.undo();
    if (forced) { keys.push(m); if (keys.length > 1) return null; }
    if (budget.n > 40000) return null;
  }
  if (keys.length !== 1) return null;
  const key = keys[0];
  // продолжение: первый ответ соперника + матующий ход
  chess.move(key);
  const reply = chess.moves({ verbose: true })[0];
  chess.move(reply);
  let finish = null;
  for (const m2 of chess.moves({ verbose: true })) {
    chess.move(m2);
    const mate = chess.isCheckmate();
    chess.undo();
    if (mate) { finish = m2; break; }
  }
  chess.undo(); chess.undo();
  if (!finish) return null;
  return {
    solution: [uci(key), uci(reply), uci(finish)],
    theme: 'мат в 2 · ' + (key.piece === 'q' ? 'ферзь и король' : key.piece === 'r' ? 'ладья и король' : 'тихий ход'),
    rating: 1150 + (key.captured ? 50 : 0) + (key.piece === 'q' ? 0 : 120),
    kind: 'mate2',
  };
}

// ── Выигрыш фигуры: единственное безопасное взятие дорогой фигуры ──
function winPiece(pos) {
  const { chess, map } = pos;
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const caps = chess.moves({ verbose: true }).filter(m => m.captured && VAL[m.captured] >= 3);
  if (!caps.length) return null;
  const scored = [];
  for (const m of caps) {
    chess.move(m);
    // соперник не может отыграть фигуру на этом поле
    const back = chess.moves({ verbose: true }).some(r => r.to === m.to && r.captured);
    const mate = chess.isCheckmate();
    chess.undo();
    if (!back || mate) scored.push({ m, v: VAL[m.captured] + (mate ? 100 : 0) });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.v - a.v);
  if (scored.length > 1 && scored[0].v === scored[1].v) return null;
  const best = scored[0];
  if (best.v < 3) return null;
  const name = { n: 'коня', b: 'слона', r: 'ладьи', q: 'ферзя' }[best.m.captured];
  return {
    solution: [uci(best.m)],
    theme: 'выигрыш ' + name + ' · ' + (best.m.piece === 'n' ? 'вилка конём' : best.m.piece === 'p' ? 'пешка нападает' : 'свободная фигура'),
    rating: 780 + (best.m.piece === 'n' ? 120 : 0) + (best.v >= 9 ? 90 : 0),
    kind: 'win',
  };
}

const seen = new Set();
const out = [];
function add(pos, res, title) {
  if (!res || seen.has(pos.fen)) return false;
  seen.add(pos.fen);
  out.push({ id: 'g' + (out.length + 1), title, fen: pos.fen, ...res });
  return true;
}

const M1_SETS = [
  [['q'], []], [['r'], []], [['r', 'r'], []], [['q', 'r'], []], [['n', 'b'], []],
  [['n', 'n'], []], [['b', 'b'], []], [['r', 'n'], []], [['q'], ['p', 'p']],
  [['r'], ['p', 'p']], [['r', 'r'], ['p']], [['q'], ['r']], [['n', 'r'], ['p']],
  [['p'], ['p']], [['b', 'r'], ['p', 'p']], [['q', 'n'], ['p']], [['n'], ['p', 'p', 'p']],
  [['r', 'p'], ['p', 'p']], [['q'], ['n', 'p']], [['b', 'n'], ['p', 'p']],
];
const M2_SETS = [
  [['q'], []], [['r'], []], [['r', 'r'], []], [['q'], ['p']], [['r', 'r'], ['p']],
  [['q', 'p'], []], [['r', 'n'], []], [['b', 'b'], []],
];
const WIN_SETS = [
  [['n'], ['r', 'p']], [['n'], ['q', 'p']], [['b'], ['r', 'p']], [['r'], ['q', 'p']],
  [['q'], ['r', 'r']], [['n'], ['b', 'p', 'p']], [['b'], ['n', 'p']], [['p'], ['n', 'p']],
  [['r'], ['r', 'p', 'p']], [['n'], ['r', 'n']],
];

const TARGET = { mate1: 130, mate2: 45, win: 45 };
const count = { mate1: 0, mate2: 0, win: 0 };
const budget = { n: 0 };
const t0 = Date.now();

const NAMES1 = ['Матовая сеть', 'Точный удар', 'Последняя линия', 'Угол доски', 'Короткий путь', 'Финальный ход', 'Без права на ошибку', 'Тихая угроза', 'Внезапный мат', 'Клинок'];
const NAMES2 = ['Путь к мату', 'Два хода до цели', 'Загоняем короля', 'Отрезаем поле', 'Точная подготовка', 'Коварный план', 'Король в ловушке', 'Форсированный мат'];
const NAMESW = ['Даровая фигура', 'Наказание за зевок', 'Вилка', 'Свободная фигура', 'Тактический удар', 'Забираем материал'];

while ((count.mate1 < TARGET.mate1 || count.win < TARGET.win) && Date.now() - t0 < 120000) {
  if (count.mate1 < TARGET.mate1) {
    const [w, b] = pick(M1_SETS);
    const pos = randomPos(w, b);
    if (pos && add(pos, mateIn1(pos), pick(NAMES1))) count.mate1++;
  }
  if (count.win < TARGET.win) {
    const [w, b] = pick(WIN_SETS);
    const pos = randomPos(w, b, false);
    if (pos && add(pos, winPiece(pos), pick(NAMESW))) count.win++;
  }
}
while (count.mate2 < TARGET.mate2 && Date.now() - t0 < 260000) {
  const [w, b] = pick(M2_SETS);
  const pos = randomPos(w, b);
  if (!pos) continue;
  budget.n = 0;
  const res = mateIn2(pos, budget);
  if (res && add(pos, res, pick(NAMES2))) count.mate2++;
}

// сортировка по сложности — удобно для «Шторма» и ежедневных наборов
out.sort((a, b) => a.rating - b.rating);
out.forEach((p, i) => { p.id = 'g' + String(i + 1).padStart(3, '0'); });

const header = `// Сгенерировано tools/gen-puzzles.mjs — ${out.length} задач, проверенных перебором.\n// Решение единственно: мат в 1 (${count.mate1}), мат в 2 (${count.mate2}), выигрыш фигуры (${count.win}).\n`;
const body = 'export const GEN_PUZZLES = [\n' + out.map(p =>
  `  { id: '${p.id}', title: '${p.title}', theme: '${p.theme}', rating: ${p.rating}, kind: '${p.kind}', fen: '${p.fen}', solution: ${JSON.stringify(p.solution)} },`
).join('\n') + '\n];\n';
fs.writeFileSync(new URL('../public/js/data-puzzles-gen.js', import.meta.url), header + body);
console.log(`готово за ${((Date.now() - t0) / 1000).toFixed(1)}с:`, count, 'всего', out.length);
