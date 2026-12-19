import { Chess } from '../vendor/chess.js';
import { BoardView } from './board.js';
import { el, esc, store } from './util.js';
import { backButton } from './tg.js';
import { OPENINGS } from './opening-lines.js?v=1';

const sideName = side => side === 'w' ? 'За белых' : 'За чёрных';
const uci = m => m.from + m.to + (m.promotion || '');
const moveToken = m => `${m.before.split(' ')[5]}${m.color === 'b' ? '…' : '.'} ${m.san}`;

export function mountOpeningTrainer(root, { exit, playerId }) {
  const key = 'opening_paths_v1_' + playerId;
  const stored = store.get(key, []);
  const completed = new Set(Array.isArray(stored) ? stored : []);
  const last = new Map();
  let activeBack = exit;
  let replyTimer;
  let run = 0;
  let disposed = false;

  function goBack() { activeBack(); }
  backButton(true, goBack);
  function reset() { clearTimeout(replyTimer); return ++run; }
  function focusTitle() { root.querySelector('h2')?.focus({ preventScroll: true }); }
  function frame(title, button, contents) {
    root.innerHTML = `<div class="back-row"><button type="button" class="btn sm" data-opening-back>${button}</button>
      <h2 tabindex="-1">${esc(title)}</h2></div>${contents}`;
    root.querySelector('[data-opening-back]').onclick = goBack;
    window.scrollTo(0, 0);
    focusTitle();
  }

  function catalogue() {
    reset();
    activeBack = exit;
    frame('Тренажёр дебютов', '← Уроки', '<p class="muted opening-intro">Соперник делает первый ход в варианте. Продолжи за свою сторону. Без таймера и рейтинга.</p><div class="opening-list"></div>');
    const list = root.querySelector('.opening-list');
    for (const opening of OPENINGS) {
      const solved = opening.lines.filter(line => completed.has(line.id)).length;
      const button = el('button', 'card opening-option');
      button.type = 'button';
      button.dataset.opening = opening.id;
      button.innerHTML = `<span><strong>${opening.title}</strong><small>${opening.summary}</small></span><span class="opening-option-meta">
        <span>${sideName(opening.side)}</span><b>${solved}/${opening.lines.length}</b></span>`;
      button.onclick = () => {
        const previous = last.get(opening.id);
        const firstNew = opening.lines.findIndex(line => !completed.has(line.id));
        start(opening, previous == null ? Math.max(0, firstNew) : (previous + 1) % opening.lines.length);
      };
      list.append(button);
    }
  }

  function start(opening, index) {
    const currentRun = reset();
    activeBack = catalogue;
    last.set(opening.id, index);
    const line = opening.lines[index];
    const game = new Chess();
    opening.setup.forEach(san => game.move(san));
    let theirMove = game.move(line.reply);
    let at = 0, locked = false, hintUsed = false, mistakes = 0;
    let lastMove = theirMove;
    const valid = () => !disposed && currentRun === run;
    frame(opening.title, '← Дебюты', `
      <div class="opening-meta"><span>${sideName(opening.side)}</span><span id="op-progress"></span></div>
      <div class="opening-feedback card" id="op-feedback" role="status" aria-live="polite"></div>
      <div id="op-board"></div>
      <div class="opening-actions">
        <button type="button" class="btn" id="op-hint">Подсказка</button>
        <button type="button" class="btn" id="op-other">Другой вариант</button>
      </div>
      <div id="op-result" hidden></div>`);
    const status = root.querySelector('#op-feedback');
    const hint = root.querySelector('#op-hint');
    const other = root.querySelector('#op-other');
    const actions = other.parentElement;
    const pr = root.querySelector('#op-progress');
    const result = root.querySelector('#op-result');
    const board = new BoardView(root.querySelector('#op-board'), {
      orientation: opening.side,
      turnFn: () => opening.side,
      legalFn: square => !locked && at < line.steps.length ? game.moves({ square, verbose: true }) : [],
      onMove(from, to, promotion) {
        if (!valid() || locked || at >= line.steps.length) return false;
        const [expected, reply, why] = line.steps[at];
        const move = game.moves({ square: from, verbose: true }).find(m => uci(m) === from + to + (promotion || ''));
        if (!move || move.san !== expected) {
          mistakes++;
          say('Этот ход не входит в учебный вариант. Попробуй другой или возьми подсказку.', 'try');
          return false;
        }
        lastMove = game.move(move);
        at++;
        locked = true;
        hint.disabled = true;
        board.setArrows();
        paint(lastMove, true);
        progress();
        say(why, 'good');
        if (at === line.steps.length) {
          finish();
        } else {
          replyTimer = setTimeout(() => {
            if (!valid()) return;
            theirMove = game.move(reply);
            lastMove = theirMove;
            paint(theirMove, true);
            locked = false;
            hint.disabled = false;
            say(`${why} Ответ соперника: ${moveToken(theirMove)}. Твой ход.`, 'good');
          }, 480);
        }
        return true;
      },
    });

    function say(text, tone = '') { status.textContent = text; status.dataset.tone = tone; }
    function progress() { pr.textContent = `${at}/${line.steps.length} твоих ходов`; }
    function paint(move, animate = false) {
      board.setPosition(game.fen(), { lastMove: move, animate });
      board.rememberHL({ last: [move.from, move.to] });
    }
    function finish() {
      completed.add(line.id);
      store.set(key, [...completed]);
      board.interactive = false;
      const focusResult = actions.contains(document.activeElement);
      actions.hidden = true;
      result.hidden = false;
      result.innerHTML = `<div class="card opening-result"><strong>Вариант пройден</strong>
        <div>${esc(line.title)} · ${hintUsed ? 'с подсказкой' : mistakes ? 'без подсказки, с повторными попытками' : 'с первой попытки'}</div></div>
        <div class="opening-actions"><button type="button" class="btn" data-op-replay>Повторить</button>
        <button type="button" class="btn primary" data-op-next>Следующий вариант</button></div>`;
      result.querySelector('[data-op-replay]').onclick = () => start(opening, index);
      result.querySelector('[data-op-next]').onclick = next;
      if (focusResult) result.querySelector('[data-op-next]').focus({ preventScroll: true });
    }
    function next() { start(opening, (index + 1) % opening.lines.length); }
    hint.onclick = () => {
      if (!valid() || locked || at >= line.steps.length) return;
      const answer = game.moves({ verbose: true }).find(m => m.san === line.steps[at][0]);
      hintUsed = true;
      board.setArrows([{ from: answer.from, to: answer.to }]);
      say(`Подсказка: ${answer.from} → ${answer.to}.`);
    };
    other.onclick = next;
    paint(lastMove);
    progress();
    say(`Ответ соперника: ${moveToken(theirMove)}. Твой ход.`);
  }

  catalogue();
  return () => { disposed = true; reset(); backButton(false, goBack); };
}
