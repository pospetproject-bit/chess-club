// «Шторм задач»: 3 минуты, задачи подряд, ошибка — минус 10 секунд.
// Серия из 5 верных подряд даёт +5 секунд. Рекорд клуба — в таблице.
import { Chess } from '../vendor/chess.js';
import { BoardView } from './board.js';
import { esc, toast, modal, copyText, fmtClock } from './util.js';
import { api, state } from './api.js';
import { createStormChallenge, fetchStormChallenge, finishStormChallenge, shareStormChallenge, stormChallengeLink } from './storm-challenge-client.js';
import { sound } from './sound.js';
import { announceAchievements } from './achievements.js';
import { STORM_RULES, STORM_RULES_VERSION, STORM_CHALLENGE_CODE, buildStormQueue,
  stormQueueFromIds, isStormAnswer } from './storm-challenge.js';
import { kingSquare } from './game-ui.js';
import { goal } from './metrics.js';

const { seconds: START_SECONDS, penalty: PENALTY, comboBonus: COMBO_BONUS,
  correctDelay: CORRECT_DELAY, wrongDelay: WRONG_DELAY } = STORM_RULES;
let activeRun = null;

export function stormBest() { return state.me?.storm_best || 0; }

export async function openStormChallenge(id) {
  window.__cc_nav('puzzles');
  if (!STORM_CHALLENGE_CODE.test(id)) { toast('Ссылка на вызов недействительна', 'err'); return; }
  const m = modal('<h3>⚡ Вызов в «Шторме»</h3><div class="spinner"></div>');
  let challenge;
  try { ({ challenge } = await fetchStormChallenge(id)); } catch {}
  if (!m.root.isConnected) return;
  if (!challenge || challenge.version !== STORM_RULES_VERSION || !stormQueueFromIds(challenge.ids)) {
    m.root.innerHTML = `<h3>Вызов недоступен</h3><p class="muted">Ссылка могла устареть. Попросите друга отправить новую или запустите обычный «Шторм».</p>
      <button class="btn primary block" data-a="regular">Обычный «Шторм»</button>
      <button class="btn ghost block" data-a="close">Закрыть</button>`;
    m.root.querySelector('[data-a=regular]').onclick = () => { m.close(); startStorm(); };
    m.root.querySelector('[data-a=close]').onclick = m.close;
    return;
  }
  goal('storm_challenge_opened');
  m.root.innerHTML = `<h3>⚡ Вызов в «Шторме»</h3><p class="muted">Результат друга: <b>${esc(challenge.target)}</b>. Решай те же задачи в том же порядке за три минуты. Этот забег не влияет на рекорды клуба.</p>
    <button class="btn primary block" data-a="take">Принять вызов</button>
    <button class="btn ghost block" data-a="close">К задачам</button>`;
  m.root.querySelector('[data-a=take]').onclick = () => { m.close(); startStorm(challenge); };
  m.root.querySelector('[data-a=close]').onclick = m.close;
}

export function startStorm(challenge = null) {
  if (activeRun) { activeRun.over = true; clearInterval(activeRun.timer); }
  const queue = challenge ? stormQueueFromIds(challenge.ids) : buildStormQueue();
  if (!queue?.length) { window.__cc_nav('puzzles'); toast('Вызов недоступен', 'err'); return; }
  window.__cc_show('storm');
  goal(challenge ? 'storm_challenge_start' : 'storm_start');
  const root = document.getElementById('storm-root');
  root.innerHTML = `
    <div class="back-row"><button class="btn sm" id="st-exit">← Выйти</button><h2>⚡ ${challenge ? 'Вызов в «Шторме»' : 'Шторм задач'}</h2></div>
    <div class="storm-hud">
      <div class="st-cell"><div class="st-v" id="st-score">0</div><div class="st-k">решено</div></div>
      <div class="st-cell st-time"><div class="st-v" id="st-time">3:00</div><div class="st-k">осталось</div></div>
      <div class="st-cell"><div class="st-v" id="st-combo">×0</div><div class="st-k">серия</div></div>
    </div>
    <div class="st-bar"><i id="st-fill" style="width:100%"></i></div>
    <div id="st-board"></div>
    <p class="status-line" id="st-status">Мат в 1 или выигрыш фигуры — решай быстро!</p>
    <div class="storm-foot muted">Ошибка: −${PENALTY} сек · серия из 5: +${COMBO_BONUS} сек · ${challenge ? 'результат друга: ' + esc(challenge.target) : 'рекорд: ' + stormBest()}</div>`;

  const run = activeRun = {
    idx: 0, score: 0, mistakes: 0, combo: 0, bestCombo: 0, moves: [],
    deadline: START_SECONDS * 1000, started: performance.now(), over: false,
    accepting: false, chess: null, board: null, timer: null,
  };
  const elapsed = () => Math.floor(performance.now() - run.started);
  const $score = root.querySelector('#st-score'), $time = root.querySelector('#st-time'),
    $combo = root.querySelector('#st-combo'), $fill = root.querySelector('#st-fill'),
    $status = root.querySelector('#st-status');

  const paint = () => {
    const left = Math.max(0, run.deadline - elapsed());
    $time.textContent = fmtClock(left);
    $fill.style.width = Math.min(100, 100 * left / (START_SECONDS * 1000)) + '%';
    $score.textContent = run.score;
    $combo.textContent = '×' + run.combo;
    root.querySelector('.st-time').classList.toggle('low', left <= 30000);
  };

  const nextPuzzle = () => {
    if (run.over) return;
    if (elapsed() >= run.deadline) { finish(); return; }
    const p = queue[run.idx++ % queue.length];
    run.chess = new Chess(p.fen);
    const orientation = p.fen.split(' ')[1];
    run.accepting = true;
    run.board = new BoardView(root.querySelector('#st-board'), {
      orientation,
      turnFn: () => run.over || !run.accepting ? 'none' : orientation,
      legalFn: sq => run.chess.moves({ square: sq, verbose: true }),
      onMove: (from, to, promo) => {
        if (run.over || !run.accepting) return false;
        const ms = elapsed();
        if (ms >= run.deadline) { finish(); return false; }
        run.accepting = false;
        const expect = p.solution[0];
        const uci = from + to + (promo || '');
        run.moves.push([ms, uci]);
        if (!isStormAnswer(uci, expect)) {
          run.mistakes++; run.combo = 0; run.deadline -= PENALTY * 1000;
          sound.error(); run.board.shake();
          $status.innerHTML = `<span class="st-bad">Мимо: −${PENALTY} сек</span> · верный ход был ${esc(expect.slice(0, 2) + '→' + expect.slice(2, 4))}`;
          paint();
          if (elapsed() >= run.deadline) finish(); else setTimeout(nextPuzzle, WRONG_DELAY);
          return false;
        }
        const mv = run.chess.move({ from, to, promotion: promo || 'q' });
        mv.captured ? sound.capture() : sound.move();
        run.board.setPosition(run.chess.fen(), { lastMove: { from, to }, animate: true });
        run.board.rememberHL({ last: [from, to], check: run.chess.inCheck() ? kingSquare(run.chess, run.chess.turn()) : null });
        run.score++; run.combo++;
        run.bestCombo = Math.max(run.bestCombo, run.combo);
        let msg = '<span class="st-good">Верно!</span>';
        if (run.combo % 5 === 0) { run.deadline += COMBO_BONUS * 1000; msg += ` <span class="st-bonus">серия ×${run.combo}: +${COMBO_BONUS} сек</span>`; sound.coin(); }
        $status.innerHTML = msg;
        paint();
        setTimeout(nextPuzzle, CORRECT_DELAY);
        return true;
      },
    });
    run.board.setPosition(p.fen);
    $status.textContent = p.theme.includes('мат') ? 'Мат в 1 ход' : 'Забери фигуру';
  };

  const finish = async () => {
    if (run.over) return;
    run.over = true;
    clearInterval(run.timer);
    sound.end(true);
    paint();
    const proof = { elapsed: Math.max(1, elapsed()), moves: run.moves };
    const seconds = Math.round(proof.elapsed / 1000);
    const { score, mistakes, bestCombo } = run;
    $status.textContent = 'Время вышло!';
    if (challenge) {
      let result;
      try { result = await finishStormChallenge(challenge.id, proof); } catch {}
      if (result) goal('storm_challenge_finished');
      if (run === activeRun && root.closest('.screen')?.classList.contains('active'))
        showResult({ score, mistakes, bestCombo, target: challenge.target, verified: !!result });
      return;
    }
    let result;
    try {
      result = await api.storm({ score, mistakes, seconds });
      if (result.user) state.me = result.user;
      announceAchievements(result.new_achievements);
    } catch {}
    if (run === activeRun && root.closest('.screen')?.classList.contains('active'))
      showResult({ score, mistakes, bestCombo, record: result?.record, best: result?.best ?? stormBest(),
        proof: result?.ok && score > 0 ? proof : null });
  };

  const showResult = ({ score, mistakes, bestCombo, record, best, proof, target, verified }) => {
    const title = challenge ? (!verified ? 'Вызов завершён' : score > target ? 'Ты побил результат!' :
      score === target ? 'Ничья!' : 'Результат друга устоял') : record ? 'Новый рекорд!' : 'Шторм завершён';
    const m = modal(`<div class="result-emoji">${record || (challenge && verified && score > target) ? '🏆' : '⚡'}</div>
      <div class="result-title">${title}</div>
      <div class="result-sub">Решено ${score} · ошибок ${mistakes} · лучшая серия ×${bestCombo}</div>
      <div class="storm-result">
        <div><b>${score}</b><span>задач</span></div>
        <div><b>${esc(challenge ? target : best)}</b><span>${challenge ? 'результат друга' : 'твой рекорд'}</span></div>
      </div>
      ${challenge ? `<p class="muted">${verified ? 'Вызов не влияет на таблицу клуба.' : 'Сервер не подтвердил результат. Рекорды клуба не изменились.'}</p>` : ''}
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
        ${proof ? '<button class="btn primary block" data-a="share">Побей мой результат</button>' : ''}
        <button class="btn ${proof ? '' : 'primary '}block" data-a="again">${challenge ? 'Обычный «Шторм»' : '⚡ Ещё раз'}</button>
        ${challenge ? '' : '<button class="btn block" data-a="board">🏅 Таблица клуба</button>'}
        <button class="btn ghost block" data-a="exit">К задачам</button>
      </div>`, { dismissable: false });
    m.root.querySelector('[data-a=again]').onclick = () => { m.close(); startStorm(); };
    const boardButton = m.root.querySelector('[data-a=board]');
    if (boardButton) boardButton.onclick = () => { m.close(); showStormBoard(); };
    m.root.querySelector('[data-a=exit]').onclick = () => { m.close(); window.__cc_nav('puzzles'); };
    const share = m.root.querySelector('[data-a=share]');
    if (share) {
      let link;
      share.onclick = async () => {
        share.disabled = true;
        try {
          if (!link) {
            const { challenge: created } = await createStormChallenge(queue.map(p => p.id), proof);
            if (!created || !STORM_CHALLENGE_CODE.test(created.id) || created.target !== score) throw Error();
            link = stormChallengeLink(created.id, state.config);
          }
          if (!m.root.isConnected) return;
          const sm = modal(`<h3>Побей мой результат</h3><p class="muted">Друг получит тот же набор задач. Ссылка действует 7 дней.</p>
            <button class="btn primary block" data-a="send-challenge">Поделиться в Telegram</button>
            <button class="btn block" data-a="copy-challenge" style="margin-top:8px">Скопировать ссылку</button>
            <textarea class="ym-hide-content" data-storm-link aria-label="Ссылка на вызов" rows="2" readonly hidden></textarea>`);
          const field = sm.root.querySelector('[data-storm-link]');
          field.value = link;
          sm.root.querySelector('[data-a=send-challenge]').onclick = () => shareStormChallenge(link, score);
          sm.root.querySelector('[data-a=copy-challenge]').onclick = async () => {
            if (await copyText(link)) toast('Ссылка скопирована', 'ok');
            else { field.hidden = false; field.focus(); field.select(); }
          };
        } catch { toast('Не удалось создать вызов. Попробуй ещё раз.', 'err'); }
        finally { share.disabled = false; }
      };
    }
  };

  root.querySelector('#st-exit').onclick = () => {
    run.over = true; clearInterval(run.timer);
    if (run === activeRun) activeRun = null;
    window.__cc_nav('puzzles');
  };

  run.timer = setInterval(() => {
    if (run.over) return;
    if (elapsed() >= run.deadline) { finish(); return; }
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
