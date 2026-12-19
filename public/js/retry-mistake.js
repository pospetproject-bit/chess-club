import { Chess } from '../vendor/chess.js';
import { BoardView } from './board.js';
import { ask } from './ai.js';
import { explainMove } from './explain.js';
import { modal } from './util.js';
import { goal } from './metrics.js';
import { matchMateLesson } from './mate-lesson.js';

const isMate = score => Math.abs(score) >= 9000;
const equals = (a, b) => a?.from === b?.from && a?.to === b?.to && a?.promotion === b?.promotion;
const valid = r => r && Number.isFinite(r.score) && (r.depth >= 2 || isMate(r.score));
const assess = (fens, budget = 190) => ask({ type: 'analyze', fens, maxDepth: 3, budget }, {timeout: 20000}).then(r => r.rows);

// Limit the wait on mobile; evaluate the latest eight moves of the player, never the bot's.
export async function findRetryPosition(moves, color, analyze = assess) {
  const candidates = moves.filter(m => m.color === color && m.before && m.after).slice(-8).reverse();
  if (!candidates.length) return null;
  const rows = await analyze(candidates.flatMap(m => [m.before, m.after]));
  const options = [];
  for (const [i, move] of candidates.entries()) {
    const [before, after] = rows.slice(i * 2, i * 2 + 2);
    // A terminal position has depth 0, but its mate/draw score is exact.
    if (!before?.best || !Number.isFinite(before.score) || !(valid(after) || (after?.depth === 0 && after.best === null && after.score === 0)) ||
        before.turn !== color || after.turn === color || equals(move, before.best)) continue;
    const playedScore = -after.score;
    const mateMissed = before.score >= 9000 && playedScore < 9000;
    const mateAllowed = before.score > -9000 && playedScore <= -9000;
    let reply = null;
    if (mateAllowed && after.best) { try { reply = new Chess(move.after).move(after.best); } catch {} }
    const exactImmediateMate = mateAllowed && reply?.san.endsWith('#');
    // Under CPU pressure one ply can still prove an immediate mating reply, but not a positional advantage.
    if (!valid(before) && !exactImmediateMate) continue;
    const loss = mateMissed || mateAllowed ? 1000 : !isMate(before.score) && !isMate(playedScore) ? before.score - playedScore : 0;
    if (loss < 160) continue;
    try {
      const probe = new Chess(move.before);
      const best = probe.move(before.best);
      options.push({ move, best, bestFen: probe.fen(), before, after, loss, exactImmediateMate });
    } catch { /* Invalid engine move, skip the position. */ }
  }
  options.sort((a, b) => b.loss - a.loss);
  for (const opt of options.slice(0, 3)) {
    const [line] = await analyze([opt.bestFen], 240);
    if (!valid(line) && !(line?.depth === 0 && line.best === null && line.score === 0)) {
      if (!opt.exactImmediateMate || !line || line.depth < 1 || !Number.isFinite(line.score)) continue;
      const probe = new Chess(opt.bestFen);
      if (probe.moves().some(san => san.endsWith('#'))) continue;
    }
    const betterScore = -line.score, playedScore = -opt.after.score;
    const genuinelyBetter = (betterScore >= 9000 && playedScore < 9000)
      || (betterScore > -9000 && playedScore <= -9000)
      || (!isMate(betterScore) && !isMate(playedScore) && betterScore - playedScore >= 160);
    if (genuinelyBetter) return { ...opt, betterScore };
  }
  return null;
}

function acceptsAlternative(betterScore, playedScore, score) {
  if (betterScore >= 9000) return score >= 9000;
  if (playedScore <= -9000) return score > -9000 && score >= betterScore - 65;
  return !isMate(score) && score >= betterScore - 65 && score > playedScore + 80;
}

function showPosition(m, target, color) {
  const box = m.root.querySelector('#retry-content');
  box.innerHTML = `<p class="muted" id="retry-prompt"></p>
    <div id="retry-board"></div><p id="retry-feedback" role="status" aria-live="polite"></p>
    <div class="btn-row"><button type="button" class="btn sm" id="retry-show">Показать ход</button></div>`;
  const chess = new Chess(target.move.before);
  const prompt = box.querySelector('#retry-prompt');
  const feedback = box.querySelector('#retry-feedback');
  const show = box.querySelector('#retry-show');
  prompt.textContent = `Твой ход за ${color === 'w' ? 'белых' : 'чёрных'}. В партии ты сыграл ${target.move.san}. Найди более сильный ход.`;
  let busy = false, done = false;
  const board = new BoardView(box.querySelector('#retry-board'), {
    orientation: color, turnFn: () => color,
    legalFn: square => busy || done ? [] : chess.moves({ square, verbose: true }),
    onMove: async (from, to, promotion) => {
      if (busy || done) return false;
      const attempt = new Chess(target.move.before).move({ from, to, promotion });
      if (equals(attempt, target.best)) { finish(attempt, 'Верно!'); goal('retry_mistake_solved'); return true; }
      if (equals(attempt, target.move)) { feedback.textContent = 'Так ты сыграл в партии. Попробуй другой ход.'; return false; }
      busy = true;
      show.disabled = true;
      feedback.textContent = 'Проверяем ход…';
      try {
        const [row] = await assess([attempt.after], 250);
        if (!m.root.isConnected) return false;
        if (row && (valid(row) || (row.depth === 0 && row.best === null && row.score === 0))
            && acceptsAlternative(target.betterScore, -target.after.score, -row.score)) {
          finish(attempt, 'Хороший вариант!');
          goal('retry_mistake_solved');
          return true;
        }
        feedback.textContent = 'Этот вариант не подтвердился. Попробуй другой ход или посмотри решение.';
      } catch {
        if (m.root.isConnected) feedback.textContent = 'Не удалось проверить этот ход. Можно посмотреть вариант движка.';
      } finally { busy = false; if (!done) show.disabled = false; }
      return false;
    },
  });
  board.setPosition(chess.fen());

  function finish(move, lead) {
    done = true;
    board.clearSelection();
    board.setPosition(move.after, { lastMove: move, animate: true });
    board.rememberHL({ last: [move.from, move.to] });
    show.hidden = true;
    let detail = '';
    try {
      const e = explainMove({ fenBefore: target.move.before, fenAfter: target.move.after,
        move: target.move, best: target.best, scoreBefore: target.before.score, scoreAfter: -target.after.score,
        cls: 'blunder', loss: target.loss, reply: target.after.best });
      detail = equals(move, target.best) ? (e.better?.lines?.[0] || e.lines?.[0] || '') : e.lines?.[0] || '';
    } catch { /* Giving the verified move is still useful if no explanation is available. */ }
    feedback.textContent = [lead, `Ход: ${move.san}.`, detail].filter(Boolean).join(' ');
    feedback.dataset.result = 'done';
    const lesson = matchMateLesson(target);
    if (lesson) {
      const learn = document.createElement('button');
      learn.type = 'button';
      learn.className = 'btn block';
      learn.id = 'retry-mate-lesson';
      learn.textContent = lesson === 'm1' ? 'Урок: мат по последней горизонтали' : 'Урок: спёртый мат конём';
      learn.onclick = async () => {
        learn.disabled = true;
        try {
          const { openFreeMateLesson } = await import('./lessons.js?v=club-7');
          if (!m.root.isConnected) return;
          if (openFreeMateLesson(lesson)) m.close();
        } catch { /* Keep practice open if loading the lesson failed. */ }
        finally { learn.disabled = false; }
      };
      box.appendChild(learn);
    }
  }
  show.onclick = () => { if (!done && !busy) finish(target.best, 'Вариант движка:'); };
}

export async function openRetryMistake(moves, color, openAnalysis) {
  const m = modal(`<h3>Исправить ошибку</h3><div id="retry-content">
    <p class="muted" role="status">Ищем момент в твоей партии…</p></div>
    <button class="btn block" type="button" id="retry-analysis">Открыть полный разбор</button>`);
  m.root.querySelector('#retry-analysis').onclick = () => { m.close(); openAnalysis?.(); };
  const box = m.root.querySelector('#retry-content');
  try {
    const target = await findRetryPosition(moves, color);
    if (!m.root.isConnected) return;
    if (target) { showPosition(m, target, color); goal('retry_mistake_started'); }
    else box.textContent = 'Короткая проверка не нашла явной ошибки для повтора.';
  } catch {
    if (m.root.isConnected) box.textContent = 'Не удалось подобрать позицию. Можно открыть полный разбор.';
  }
}
