// «Шторм задач»: 3 минуты, задачи подряд, ошибка — минус 10 секунд.
// Серия из 5 верных подряд даёт +5 секунд. Рекорд клуба — в таблице.
import { Chess } from '../vendor/chess.js';
import { BoardView } from './board.js';
import { el, esc, toast, modal } from './util.js';
import { api, state } from './api.js';
import { sound } from './sound.js';
import { announceAchievements } from './achievements.js';
import { STORM_POOL } from './data-puzzles.js';
import { kingSquare } from './game-ui.js';
import { goal } from './metrics.js';

const START_SECONDS = 180;
const PENALTY = 10;
const COMBO_BONUS = 5;
const POOL = STORM_POOL.filter(p => p.solution.length === 1);

let run = null;

function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// порядок задач: сначала лёгкие, дальше всё сложнее (как в Puzzle Storm)
function buildQueue() {
  const bands = 4;
  const out = [];
  for (let b = 0; b < bands; b++) {
    const from = Math.floor(POOL.length * b / bands), to = Math.floor(POOL.length * (b + 1) / bands);
    out.push(...shuffled(POOL.slice(from, to)));
  }
  return out;
}

export function stormBest() { return state.me?.storm_best || 0; }

export function startStorm() {
  window.__cc_show('storm');
  goal('storm_start');
  const root = document.getElementById('storm-root');
  root.innerHTML = `
    <div class="back-row"><button class="btn sm" id="st-exit">← Выйти</button><h2>⚡ Шторм задач</h2></div>
    <div class="storm-hud">
      <div class="st-cell"><div class="st-v" id="st-score">0</div><div class="st-k">решено</div></div>
      <div class="st-cell st-time"><div class="st-v" id="st-time">3:00</div><div class="st-k">осталось</div></div>
      <div class="st-cell"><div class="st-v" id="st-combo">×0</div><div class="st-k">серия</div></div>
    </div>
    <div class="st-bar"><i id="st-fill" style="width:100%"></i></div>
    <div id="st-board"></div>
    <p class="status-line" id="st-status">Мат в 1 или выигрыш фигуры — решай быстро!</p>
    <div class="storm-foot muted">Ошибка: −${PENALTY} сек · серия из 5: +${COMBO_BONUS} сек · рекорд: ${stormBest()}</div>`;

  const queue = buildQueue();
  run = {
    idx: 0, score: 0, mistakes: 0, combo: 0, bestCombo: 0,
    left: START_SECONDS, started: Date.now(), over: false, chess: null, board: null, timer: null,
  };
  const $score = root.querySelector('#st-score'), $time = root.querySelector('#st-time'),
    $combo = root.querySelector('#st-combo'), $fill = root.querySelector('#st-fill'),
    $status = root.querySelector('#st-status');

  const paint = () => {
    const m = Math.floor(Math.max(0, run.left) / 60), s = Math.floor(Math.max(0, run.left) % 60);
    $time.textContent = `${m}:${String(s).padStart(2, '0')}`;
    $fill.style.width = Math.max(0, Math.min(100, 100 * run.left / START_SECONDS)) + '%';
    $score.textContent = run.score;
    $combo.textContent = '×' + run.combo;
    root.querySelector('.st-time').classList.toggle('low', run.left <= 30);
  };

  const nextPuzzle = () => {
    if (run.over) return;
    if (run.idx >= queue.length) run.idx = 0;
    const p = queue[run.idx++];
    run.puzzle = p;
    run.chess = new Chess(p.fen);
    const orientation = p.fen.split(' ')[1];
    run.board = new BoardView(root.querySelector('#st-board'), {
      orientation,
      turnFn: () => run.over ? 'none' : orientation,
      legalFn: sq => run.chess.moves({ square: sq, verbose: true }),
      onMove: (from, to, promo) => {
        if (run.over) return false;
        const expect = p.solution[0];
        const ok = (from + to + (promo || '')) === expect || (expect.length === 4 && from + to === expect);
        if (!ok) {
          run.mistakes++; run.combo = 0; run.left -= PENALTY;
          sound.error(); run.board.shake();
          $status.innerHTML = `<span class="st-bad">Мимо: −${PENALTY} сек</span> · верный ход был ${esc(expect.slice(0, 2) + '→' + expect.slice(2, 4))}`;
          paint();
          if (run.left <= 0) finish(); else setTimeout(nextPuzzle, 700);
          return false;
        }
        const mv = run.chess.move({ from, to, promotion: promo || 'q' });
        mv.captured ? sound.capture() : sound.move();
        run.board.setPosition(run.chess.fen(), { lastMove: { from, to }, animate: true });
        run.board.rememberHL({ last: [from, to], check: run.chess.inCheck() ? kingSquare(run.chess, run.chess.turn()) : null });
        run.score++; run.combo++;
        run.bestCombo = Math.max(run.bestCombo, run.combo);
        let msg = '<span class="st-good">Верно!</span>';
        if (run.combo % 5 === 0) { run.left += COMBO_BONUS; msg += ` <span class="st-bonus">серия ×${run.combo}: +${COMBO_BONUS} сек</span>`; sound.coin(); }
        $status.innerHTML = msg;
        paint();
        setTimeout(nextPuzzle, 380);
        return true;
      },
    });
    run.board.setPosition(p.fen);
    $status.textContent = p.theme.includes('мат') ? 'Мат в 1 ход' : 'Забери фигуру';
  };

  const finish = () => {
    if (run.over) return;
    run.over = true;
    clearInterval(run.timer);
    sound.end(true);
    const seconds = Math.round((Date.now() - run.started) / 1000);
    const score = run.score, mistakes = run.mistakes, bestCombo = run.bestCombo;
    root.querySelector('#st-status').textContent = 'Время вышло!';
    api.storm({ score, mistakes, seconds }).then(r => {
      if (r.user) state.me = r.user;
      announceAchievements(r.new_achievements);
      showResult({ score, mistakes, bestCombo, record: r.record, best: r.best });
    }).catch(() => showResult({ score, mistakes, bestCombo, record: false, best: stormBest() }));
  };

  const showResult = ({ score, mistakes, bestCombo, record, best }) => {
    const m = modal(`<div class="result-emoji">${record ? '🏆' : '⚡'}</div>
      <div class="result-title">${record ? 'Новый рекорд!' : 'Шторм завершён'}</div>
      <div class="result-sub">Решено ${score} · ошибок ${mistakes} · лучшая серия ×${bestCombo}</div>
      <div class="storm-result">
        <div><b>${score}</b><span>задач</span></div>
        <div><b>${best}</b><span>твой рекорд</span></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
        <button class="btn primary block" data-a="again">⚡ Ещё раз</button>
        <button class="btn block" data-a="board">🏅 Таблица клуба</button>
        <button class="btn ghost block" data-a="exit">К задачам</button>
      </div>`, { dismissable: false });
    m.root.querySelector('[data-a=again]').onclick = () => { m.close(); startStorm(); };
    m.root.querySelector('[data-a=board]').onclick = () => { m.close(); showStormBoard(); };
    m.root.querySelector('[data-a=exit]').onclick = () => { m.close(); window.__cc_nav('puzzles'); };
  };

  root.querySelector('#st-exit').onclick = () => {
    if (run.over) { window.__cc_nav('puzzles'); return; }
    run.over = true; clearInterval(run.timer);
    window.__cc_nav('puzzles');
  };

  run.timer = setInterval(() => {
    if (run.over) return;
    run.left -= 0.1;
    if (run.left <= 0) { run.left = 0; paint(); finish(); return; }
    paint();
  }, 100);

  paint();
  nextPuzzle();
}

// Таблица рекордов «Шторма»
export async function showStormBoard() {
  const m = modal(`<h3>⚡ Рекорды «Шторма задач»</h3><div class="spinner"></div>`);
  let data;
  try { data = await api.stormBoard(); }
  catch (e) { m.root.innerHTML = `<h3>⚡ Рекорды</h3><p class="muted">Не удалось загрузить: ${esc(e.message)}</p>`; return; }
  const rows = data.rows || [];
  m.root.innerHTML = `<h3>⚡ Рекорды «Шторма задач»</h3>
    <p class="muted">3 минуты, задачи подряд. Ошибка — минус 10 секунд.</p>
    <div class="storm-lb">${rows.length ? rows.map(r => `
      <div class="slb-row${r.you ? ' me' : ''}">
        <span class="slb-rank">${r.rank}</span>
        <span class="slb-name">${esc(r.name)}${r.you ? ' <i class="lb-you">вы</i>' : ''}</span>
        <span class="slb-score">${r.best}</span>
      </div>`).join('') : '<p class="muted">Пока никто не прошёл «Шторм». Будь первым!</p>'}</div>
    <button class="btn primary block" id="slb-play" style="margin-top:12px">⚡ Играть</button>`;
  m.root.querySelector('#slb-play').onclick = () => { m.close(); startStorm(); };
}
