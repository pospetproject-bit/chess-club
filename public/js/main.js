// Главный модуль: роутер, главная, профиль, настройка партии с ботом.
import { $, $$, el, esc, store, toast, modal, confirmModal, fmtDate, copyText, sleep } from './util.js?v=quick-2';
import * as api from './api.js';
import { inTelegram, startParam, initAds, backButton, haptic } from './tg.js';
import { sound } from './sound.js';
import { startBotGame, hasSavedBotGame, BOT_LEVELS, TC_OPTIONS } from './game-bot.js?v=club-7';
import { openFriendLobby, startLocalGame, leaveActiveRoom, pendingFriendSession, resumeFriendSession } from './game-friend.js?v=club-7';
import { renderLearn } from './lessons.js?v=club-7';
import { mountOpeningTrainer } from './opening-trainer.js?v=1';
import { renderPuzzles, dailyPuzzle, startPuzzle } from './puzzles.js?v=club-5';
import { renderStore } from './store.js?v=course-1';
import { renderAppearance } from './appearance.js?v=rank-4';
import { openAnalysisFlow } from './analysis.js';
import { renderRating } from './rating.js?v=history-1';
import { renderAchievementsGrid } from './achievements.js';
import { openTourneyLobby, openTournament, renderTourneyBanner, closeTourneyConn } from './tourney.js?v=club-7';
import { hit, goal } from './metrics.js';
import { renderQuestsCard } from './quests.js';
import { openProfile, editProfile, replayGame } from './profile.js?v=history-1';
import { startStorm, showStormBoard, openStormChallenge } from './storm.js?v=club-5';

const MAIN_SCREENS = ['home', 'learn', 'puzzles', 'rating', 'store', 'profile'];
let currentScreen = 'home';
let firstShow = true;
let historyBack = null;
let closeOpenings = null;
function setHistoryBack(handler = null) {
  if (historyBack) backButton(false, historyBack);
  historyBack = handler;
  if (handler) backButton(true, handler);
}

export function show(name) {
  if (currentScreen === 'history' && name !== 'history') setHistoryBack();
  if (currentScreen === 'openings' && name !== 'openings') { closeOpenings?.(); closeOpenings = null; }
  $$('.screen').forEach(s => s.classList.remove('active'));
  $('#screen-' + name)?.classList.add('active');
  $('#tabbar').classList.toggle('hidden', !MAIN_SCREENS.includes(name));
  currentScreen = name;
  window.scrollTo(0, 0);
  // Метрика: первый экран уже посчитан счётчиком, дальше шлём просмотры сами
  if (firstShow) firstShow = false; else hit(name);
}

export function nav(tab) {
  backButton(false, () => {});
  closeTourneyConn();
  if (tab === 'home') renderHome();
  if (tab === 'learn') renderLearn();
  if (tab === 'openings') {
    closeOpenings?.();
    closeOpenings = mountOpeningTrainer($('#opening-root'), { exit: () => nav('learn'), playerId: api.myId() });
  }
  if (tab === 'puzzles') renderPuzzles();
  if (tab === 'store') renderStore(() => nav('appearance'));
  if (tab === 'appearance') {
    renderAppearance($('#appearance-content'));
    $('#appearance-back').onclick = () => nav('profile');
    backButton(true, () => nav('profile'));
  }
  if (tab === 'rating') renderRating();
  if (tab === 'profile') renderProfile();
  if (tab === 'history') renderHistory();
  show(tab);
  if (tab === 'openings') $('#opening-root h2')?.focus({ preventScroll: true });
  $$('#tabbar .tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
}

window.__cc_nav = nav;
window.__cc_show = show;

// ---------- главная ----------
const TIPS = [
  '<b>Совет дня:</b> в дебюте развивайте коней и слонов, рокируйтесь и не выводите ферзя слишком рано.',
  '<b>Совет дня:</b> перед каждым ходом спрашивайте себя: «Что угрожает соперник?»',
  '<b>Совет дня:</b> ладьи любят открытые линии, кони — форпосты в центре.',
  '<b>Совет дня:</b> связаны фигуры? Атакуйте их пешками!',
  '<b>Совет дня:</b> решайте задачу дня каждый день — тактическое зрение растёт быстрее всего.',
  '<b>Совет дня:</b> в эндшпиле король — активная фигура. Ведите его в центр!',
  '<b>Совет дня:</b> проиграв партию — разберите её. Ошибки — лучшие учителя!',
];

function renderHome() {
  const me = api.state.me;
  renderQuestsCard($('#quests-card')).catch(() => {});
  const chip = $('#premium-chip');
  chip.innerHTML = '';
  if (api.isPremium()) chip.appendChild(el('span', 'premium-chip', '♛ Премиум'));
  else {
    const c = el('span', 'premium-chip', '♛ Премиум');
    c.onclick = () => nav('store');
    chip.appendChild(c);
  }
  // продолжить партию
  const rc = $('#resume-card');
  rc.innerHTML = '';
  if (hasSavedBotGame()) {
    const s = store.get('bot_game');
    const card = el('div', 'card daily-card');
    card.innerHTML = `<div class="big"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="var(--accent)" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg></div><div class="grow"><h3 style="margin:0">Незаконченная партия</h3><p class="muted">С ботом · ${BOT_LEVELS[s.level]?.name || ''} · ${s.moves.length} полуходов</p></div><button class="btn sm danger" id="rc-drop">✕</button>`;
    card.onclick = e => {
      if (e.target.id === 'rc-drop') { store.del('bot_game'); renderHome(); return; }
      startBotGame({ resume: true }); show('game');
    };
    rc.appendChild(card);
  }
  // турнирный баннер (моя пара готова / идёт набор)
  renderTourneyBanner($('#tour-banner'));
  // задача дня
  const dc = $('#daily-card');
  const p = dailyPuzzle();
  const solvedToday = store.get('puzzles_solved', []).includes(p.id + ':' + new Date().toISOString().slice(0, 10));
  const st = store.get('puzzle_streak', { count: 0 });
  const card = el('div', 'card daily-card');
  card.innerHTML = `<div class="big">${solvedToday
    ? '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="var(--green)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.4 2.4 4.6-5"/></svg>'
    : '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-linejoin="round"><path d="M5 4h6v3a2 2 0 1 0 2 0V4h6v6h-3a2 2 0 1 0 0 2h3v6h-6v-3a2 2 0 1 0-2 0v3H5v-6h3a2 2 0 1 0 0-2H5z"/></svg>'}</div><div class="grow"><h3 style="margin:0">Задача дня</h3><p class="muted">${p.theme} · бесплатно${st.count ? ` · стрик 🔥 ${st.count}` : ''}</p></div>`;
  card.onclick = () => { nav('puzzles'); startPuzzle(p, true); };
  dc.innerHTML = ''; dc.appendChild(card);
  $('#tip-card').innerHTML = TIPS[Math.floor(Date.now() / 86400000) % TIPS.length];
}

async function quickPlay() {
  const button = $('#btn-quick-play');
  button.disabled = true;
  try {
    if (hasSavedBotGame() && !await confirmModal('Начать новую партию?', 'Сохранённая партия с ботом будет заменена.', 'Начать новую', { dismissable: false })) return;
    if (currentScreen !== 'home') return;
    const g = startBotGame({ level: 'easy', color: 'w', tc: '1+0', rated: false });
    goal('game_bot', { level: 'easy', tc: '1+0', rated: false, quick: true });
    show('game');
    backButton(true, () => { g.pause(); nav('home'); });
  } finally { button.disabled = false; }
}

// ---------- настройка партии с ботом ----------
function botSetup() {
  let level = store.get('last_level', 'medium');
  let color = store.get('last_color', 'w');
  let tc = store.get('last_tc', 'none');
  let rated = store.get('last_rated', true);
  const m = modal(`
    <h3>Партия с ботом</h3>
    <p class="muted">Выберите соперника:</p>
    <div class="choice-row" id="lvl-choice" style="flex-direction:column">
      ${Object.entries(BOT_LEVELS).map(([id, b]) => `
        <button class="choice${id === level ? ' sel' : ''}" data-v="${id}" style="display:flex;align-items:center;gap:10px;text-align:left">
          <span style="font-size:24px">${b.avatar}</span>
          <span><b>${b.name}</b><br><span class="muted">${b.sub}</span></span>
        </button>`).join('')}
    </div>
    <p class="muted">Ваш цвет:</p>
    <div class="choice-row" id="clr-choice">
      <button class="choice${color === 'w' ? ' sel' : ''}" data-v="w"><span class="c-ico">♙</span>Белые</button>
      <button class="choice${color === 'b' ? ' sel' : ''}" data-v="b"><span class="c-ico">♟</span>Чёрные</button>
      <button class="choice${color === 'random' ? ' sel' : ''}" data-v="random"><span class="c-ico">🎲</span>Случайно</button>
    </div>
    <p class="muted">Шахматные часы:</p>
    <div class="choice-row" id="tc-choice" style="flex-wrap:wrap">
      ${TC_OPTIONS.map(([v, l]) => `<button class="choice${v === tc ? ' sel' : ''}" data-v="${v}" style="min-width:45%">${l}</button>`).join('')}
    </div>
    <div class="setting-row" style="border:0;padding:8px 2px"><span>Рейтинговая партия (Elo)</span><button class="switch${rated ? ' on' : ''}" id="bot-rated" aria-label="рейтинговая"></button></div>
    <button class="btn primary block" id="start-bot" style="margin-top:10px">Начать партию</button>`);
  const bind = (id, cb) => m.root.querySelectorAll(`#${id} .choice`).forEach(b => b.onclick = () => {
    m.root.querySelectorAll(`#${id} .choice`).forEach(x => x.classList.remove('sel'));
    b.classList.add('sel'); cb(b.dataset.v); sound.click();
  });
  bind('lvl-choice', v => level = v);
  bind('clr-choice', v => color = v);
  bind('tc-choice', v => tc = v);
  const rsw = m.root.querySelector('#bot-rated');
  rsw.onclick = () => { rated = !rated; rsw.classList.toggle('on', rated); sound.click(); };
  m.root.querySelector('#start-bot').onclick = () => {
    store.set('last_level', level); store.set('last_color', color); store.set('last_tc', tc); store.set('last_rated', rated);
    m.close();
    const g = startBotGame({ level, color, tc, rated });
    goal('game_bot', { level, tc, rated });
    show('game');
    backButton(true, () => { g.pause(); nav('home'); });
  };
}

// ---------- профиль ----------
async function renderProfile() {
  const root = $('#profile-content');
  const me = api.state.me;
  const name = api.myName();
  const stats = me?.stats || { bot: { w: 0, l: 0, d: 0 }, friend: { w: 0, l: 0, d: 0 } };
  root.innerHTML = `
    <div class="profile-head">
      <div class="avatar-big">${esc(name[0]?.toUpperCase() || '♟')}${me?.avatar ? `<img class="ava-img" src="${esc(me.avatar)}" alt="" onerror="this.remove()">` : ''}</div>
      <div>
        <h3 style="margin:0">${esc(name)} ${api.isPremium() ? '<span class="badge gold">♛ Премиум</span>' : ''}</h3>
        <p class="muted">${inTelegram ? 'Telegram-аккаунт' : 'Демо-профиль (вне Telegram)'} · 💡 ${me?.hints ?? 0} · 📊 ${me?.analysis_credits ?? 0}</p>
        <button class="btn sm primary" id="edit-profile">✏️ Редактировать профиль</button>
        ${!inTelegram ? '<button class="btn sm ghost" id="edit-name">✏️ Изменить имя</button>' : ''}
      </div>
    </div>
    <h3>Статистика</h3>
    <div class="stats-grid">
      <div class="stat-cell"><div class="v" style="color:var(--green)">${stats.bot.w}</div><div class="k">побед с ботом</div></div>
      <div class="stat-cell"><div class="v">${stats.bot.d}</div><div class="k">ничьих</div></div>
      <div class="stat-cell"><div class="v" style="color:var(--red)">${stats.bot.l}</div><div class="k">поражений</div></div>
    </div>
    <p class="muted">С друзьями: ${stats.friend.w} побед · ${stats.friend.d} ничьих · ${stats.friend.l} поражений</p>
    <div class="card rating-me" style="margin-top:12px">
      <div class="rm-rating"><div class="rm-num">${me?.rating ?? 1200}</div><div class="rm-lbl">рейтинг Elo</div></div>
      <div class="rm-stats">
        <div><b>${me?.rating_games ?? 0}</b><span>рейт. партий</span></div>
        <div><b>${me?.win_streak ?? 0}</b><span>серия</span></div>
        <div><b>${me?.best_streak ?? 0}</b><span>рекорд</span></div>
      </div>
    </div>
    <div class="user-figures" style="margin-top:12px">
      <div><b>${me?.storm_best ?? 0}</b><span>⚡ рекорд</span></div>
      <div><b>${me?.puzzles_solved ?? 0}</b><span>задач</span></div>
      <div><b>${me?.lessons_done ?? 0}</b><span>уроков</span></div>
      <div><b>${me?.quest_streak ?? 0}</b><span>🔥 заданий</span></div>
    </div>
    ${me?.bio ? `<div class="card user-bio-card"><div class="bio-label">О себе</div>${esc(me.bio)}</div>` : '<p class="muted user-bio-hint">Расскажи о себе — это увидят другие игроки в твоём профиле.</p>'}
    <div id="achievements" style="margin-top:14px"></div>
    <button class="btn block" id="open-history" style="margin-top:12px">История партий →</button>
    <h3 style="margin-top:14px">Настройки</h3>
    <div id="settings"></div>
    <button type="button" class="btn block" id="open-appearance" style="margin-top:12px">♞ Оформление: доски и фигуры →</button>
    <button class="btn sm block" id="see-public" style="margin-top:12px">👁 Как мой профиль видят другие</button>`;
  root.querySelector('#edit-profile')?.addEventListener('click', () => editProfile(() => renderProfile()));
  root.querySelector('#edit-name')?.addEventListener('click', () => {
    const m = modal(`<h3>Ваше имя</h3><input type="text" id="nm" maxlength="24" style="text-transform:none;letter-spacing:normal" value="${esc(store.get('demo_name', 'Гость'))}"><button class="btn primary block" id="nm-save" style="margin-top:10px">Сохранить</button>`);
    m.root.querySelector('#nm-save').onclick = async () => {
      store.set('demo_name', m.root.querySelector('#nm').value.trim() || 'Гость');
      m.close(); await api.refreshMe().catch(() => {}); renderProfile();
    };
  });
  const settings = [
    ['sound', '🔊 Звуки', true],
    ['coords', '🔤 Координаты на доске', true],
    ['autoflip', '🔁 Автоповорот (вдвоём рядом)', true],
  ];
  const sBox = root.querySelector('#settings');
  for (const [key, label, def] of settings) {
    const row = el('div', 'setting-row', `<span>${label}</span>`);
    const sw = el('button', 'switch' + (store.get(key, def) ? ' on' : ''));
    sw.onclick = () => { store.set(key, !store.get(key, def)); sw.classList.toggle('on'); sound.click(); };
    row.appendChild(sw);
    sBox.appendChild(row);
  }
  root.querySelector('#open-history').onclick = () => nav('history');
  root.querySelector('#open-appearance').onclick = () => nav('appearance');
  root.querySelector('#see-public').onclick = () => openProfile(api.myId(), { self: true });
  // достижения
  renderAchievementsGrid(root.querySelector('#achievements'), me);
}

// Личная история: только партии, доступные текущему игроку.
async function renderHistory() {
  const root = $('#history-root');
  const toProfile = () => nav('profile');
  root.innerHTML = `<div class="back-row"><button type="button" class="btn sm" id="history-back">← Профиль</button><h2>История партий</h2></div>
    <p class="muted">Выберите партию, чтобы пересмотреть ходы.</p>
    <div id="history"><div class="spinner"></div></div>`;
  root.querySelector('#history-back').onclick = toProfile;
  setHistoryBack(toProfile);
  const h = root.querySelector('#history');
  try {
    const { games } = await api.api.games();
    if (!h.isConnected) return;
    h.replaceChildren();
    if (!games.length) {
      h.innerHTML = '<p class="muted">Здесь появятся сыгранные партии.</p><button class="btn" type="button" data-play>К игре</button>';
      h.querySelector('[data-play]').onclick = () => nav('home');
      return;
    }
    const list = el('div', 'history-list');
    const more = el('button', 'btn block', 'Показать ещё');
    more.type = 'button';
    h.append(list, more);
    let shown = 0;
    function appendGames() {
      const next = games.slice(shown, shown + 15);
      for (const g of next) {
        const mode = g.mode === 'bot' ? ['🤖', 'С ботом'] : g.mode === 'friend' ? ['⚔️', 'С другом'] : ['♟', 'Вдвоём рядом'];
        const result = g.result === 'draw' ? ['blue', 'ничья'] : g.mode === 'local' ? ['blue', g.result === 'w' ? 'белые выиграли' : 'чёрные выиграли'] :
          g.result === g.player_color ? ['green', 'победа'] : ['red', 'поражение'];
        const item = el('div', 'history-item history-entry');
        const elo = g.rated && Number.isFinite(g.rating_delta) ? ` · ${g.rating_delta >= 0 ? '+' : ''}${g.rating_delta} Elo` : '';
        item.innerHTML = `<div class="history-entry-info"><span aria-hidden="true">${mode[0]}</span><div><b>${mode[1]}</b><div class="h-sub">${fmtDate(g.ts)}${elo}</div></div><span class="badge ${result[0]}">${result[1]}</span></div>
          <div class="history-entry-actions"><button type="button" class="btn sm primary" data-watch>Смотреть ходы</button>
          <button type="button" class="btn sm" data-an>Разбор</button><button type="button" class="btn sm ghost" data-pgn aria-label="Скопировать PGN">PGN</button></div>`;
        const controls = item.querySelectorAll('button');
        const hasRecord = !!g.pgn?.trim();
        if (!hasRecord) controls.forEach(button => { button.disabled = true; });
        item.querySelector('[data-watch]').onclick = () => {
          const y = window.scrollY;
          replayGame({ pgn: g.pgn, title: 'Просмотр партии', playerColor: g.player_color, fromStart: true, onBack: () => {
            show('history');
            setHistoryBack(toProfile);
            window.scrollTo(0, y);
            item.querySelector('[data-watch]').focus({ preventScroll: true });
          } });
        };
        item.querySelector('[data-an]').onclick = () => openAnalysisFlow({ pgn: g.pgn, gameId: g.id, playerColor: g.player_color, title: 'Разбор партии', free: g.mode === 'bot' || g.mode === 'local' });
        item.querySelector('[data-pgn]').onclick = async () => {
          if (await copyText(g.pgn)) toast('PGN скопирован', 'ok');
          else {
            const m = modal('<h3>Запись партии (PGN)</h3><textarea rows="7" readonly aria-label="Запись партии"></textarea>');
            const f = m.root.querySelector('textarea'); f.value = g.pgn; f.focus(); f.select();
          }
        };
        list.append(item);
      }
      shown += next.length;
      more.hidden = shown >= games.length;
    }
    more.onclick = appendGames;
    appendGames();
  } catch {
    h.innerHTML = '<p class="muted">Не удалось загрузить историю.</p><button class="btn" type="button" data-retry>Повторить</button>';
    h.querySelector('[data-retry]').onclick = renderHistory;
  }
}

// ---------- экран пробуждения сервера ----------
// Бесплатный хостинг засыпает без игроков: первый вход может занять до минуты.
// Показываем спокойный экран клуба вместо пугающей ошибки.
function wakeScreen(html, withRetry = false) {
  let o = document.getElementById('wake-overlay');
  if (!o) {
    o = document.createElement('div');
    o.id = 'wake-overlay';
    document.body.appendChild(o);
  }
  o.innerHTML = `<div class="wake-box">
    <svg class="wake-knight" viewBox="0 0 100 100"><use href="#knight-logo"/></svg>
    <h2>Шахматный Клуб</h2>
    <p class="muted wake-msg">${html}</p>
    ${withRetry ? '<button class="btn primary block" id="wake-retry">♻️ Повторить</button>' : '<div class="spinner"></div>'}
  </div>`;
  if (withRetry) o.querySelector('#wake-retry').onclick = () => { o.remove(); boot(); };
  return o;
}

// ---------- старт ----------
async function boot() {
  $$('#tabbar .tab').forEach(b => b.onclick = () => { sound.click(); nav(b.dataset.tab); });
  $('#btn-quick-play').onclick = quickPlay;
  $('#btn-openings').onclick = () => nav('openings');
  $('#btn-bot').onclick = botSetup;
  $('#btn-friend').onclick = () => { openFriendLobby(); show('room'); };
  $('#btn-local').onclick = () => { startLocalGame(); goal('game_local'); show('game'); };
  $('#btn-learn-home').onclick = () => nav('learn');
  $('#btn-tourney').onclick = () => { goal('tourney_open'); openTourneyLobby(); };
  // широкая карточка — div (кнопка с flex ломает высоту в iOS/Telegram WebView),
  // поэтому клавиатурную активацию добавляем вручную
  $('#btn-tourney').onkeydown = e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goal('tourney_open'); openTourneyLobby(); }
  };
  let connected = false;
  for (let attempt = 1; attempt <= 5 && !connected; attempt++) {
    try {
      await api.init();
      window.__cc_config = api.state.config;
      initAds(api.state.config.adsgram);
      connected = true;
    } catch (e) {
      if (attempt < 5) {
        wakeScreen(`Пробуждаем сервер…<br>Бесплатный хостинг засыпает без игроков, первый вход занимает до минуты. Попытка ${attempt} из 5.`);
        await sleep(6000);
      } else {
        wakeScreen('Клуб не отвечает.<br>Прокси в Telegram не помогает мини-аппам — попробуйте VPN, Wi-Fi или мобильный интернет и нажмите «Повторить».', true);
      }
    }
  }
  document.getElementById('wake-overlay')?.remove();
  if (!connected) return;
  renderHome();
  show('home');
  const challengeHash = new URLSearchParams(location.hash.slice(1)).get('stormChallenge');
  if (startParam.startsWith('sc_') || challengeHash !== null) {
    void openStormChallenge(startParam.startsWith('sc_') ? startParam.slice(3) : challengeHash);
    return;
  }
  // deep link приглашения
  const hashJoin = location.hash.match(/join=([A-Z0-9]{4,6})/i)?.[1];
  const joinCode = (startParam || '').startsWith('join_') ? startParam.slice(5) : hashJoin;
  const hashTour = location.hash.match(/tour=([A-Z0-9]{4,6})/i)?.[1];
  const tourCode = (startParam || '').startsWith('tour_') ? startParam.slice(5) : hashTour;
  // deep link вкладки из меню бота (#tab=rating или startapp=rating)
  const hashTab = location.hash.match(/tab=([a-z]+)/)?.[1];
  const tabParam = ['home', 'learn', 'puzzles', 'rating', 'store', 'profile'].includes(startParam) ? startParam : hashTab;
  if (startParam === 'tourney' || hashTab === 'tourney') { openTourneyLobby(); return; }
  if (startParam === 'storm' || hashTab === 'storm') { startStorm(); return; }
  if (tourCode) {
    openTournament(tourCode.toUpperCase(), true);
  } else if (joinCode) {
    openFriendLobby(joinCode.toUpperCase());
    show('room');
  } else if (api.state.config && pendingFriendSession()) {
    // вылет/сворачивание Telegram — возвращаем игрока в незавершённую партию
    resumeFriendSession();
    show('room');
  } else if (tabParam && tabParam !== 'home') {
    nav(tabParam);
  }
}

boot();
