// Профили клуба: публичная страница игрока, редактирование своего профиля
// (аватарка, «о себе», опыт, приватность) и просмотр чужих партий.
import { Chess } from '../vendor/chess.js';
import { BoardView } from './board.js';
import { el, esc, toast, modal, store, fmtDate } from './util.js';
import { api, state, myId } from './api.js';
import { renderAchievementsGrid } from './achievements.js';
import { sound } from './sound.js';
import { goal } from './metrics.js';
import { backButton } from './tg.js';

const avaHTML = (name, url, cls = 'avatar-big') =>
  `<div class="${cls}">${esc((name || '?')[0].toUpperCase())}${url ? `<img class="ava-img" src="${esc(url)}" alt="" onerror="this.remove()">` : ''}</div>`;

// ── Публичный профиль ────────────────────────────────────────
export async function openProfile(id, { self = false } = {}) {
  if (!id) return;
  if (!self && String(id) === String(myId())) { window.__cc_nav('profile'); return; }
  window.__cc_show('user');
  goal('profile_view');
  const root = document.getElementById('user-root');
  root.innerHTML = `<div class="back-row"><button class="btn sm" id="up-back">← Назад</button><h2>Профиль игрока</h2></div><div class="spinner"></div>`;
  root.querySelector('#up-back').onclick = () => window.history.length > 1 ? window.__cc_nav('rating') : window.__cc_nav('home');
  let data;
  try { data = await api.profile(id); }
  catch (e) { root.innerHTML += `<p class="muted">Не удалось открыть профиль: ${esc(e.message)}</p>`; return; }
  const p = data.profile;
  root.innerHTML = `<div class="back-row"><button class="btn sm" id="up-back">← Назад</button><h2>Профиль игрока</h2></div>`;
  root.querySelector('#up-back').onclick = () => window.__cc_nav('rating');

  if (data.hidden) {
    root.appendChild(el('div', 'card user-head', `${avaHTML(p.name, p.avatar)}
      <h3 style="margin:8px 0 2px">${esc(p.name)}</h3>
      <p class="muted">🔒 Игрок закрыл свой профиль</p>`));
    return;
  }

  const stats = p.stats || { bot: { w: 0, l: 0, d: 0 }, friend: { w: 0, l: 0, d: 0 } };
  const wins = stats.bot.w + stats.friend.w, losses = stats.bot.l + stats.friend.l, draws = stats.bot.d + stats.friend.d;
  const head = el('div', 'card user-head');
  head.innerHTML = `
    ${avaHTML(p.name, p.avatar)}
    <h3 class="user-name">${esc(p.name)} ${p.premium ? '<span class="badge gold">♛ Премиум</span>' : ''}</h3>
    ${p.exp ? `<div class="badge blue user-exp">${esc(p.exp)}</div>` : ''}
    ${p.bio ? `<p class="user-bio">${esc(p.bio)}</p>` : '<p class="muted">Игрок пока не рассказал о себе</p>'}
    <div class="user-figures">
      <div><b>${p.rating}</b><span>рейтинг</span></div>
      <div><b>${p.storm_best || 0}</b><span>⚡ рекорд</span></div>
      <div><b>${p.puzzles_solved || 0}</b><span>задач</span></div>
      <div><b>${p.lessons_done || 0}</b><span>уроков</span></div>
    </div>`;
  root.appendChild(head);

  const st = el('div', 'stats-grid');
  st.innerHTML = `
    <div class="stat-cell"><div class="v" style="color:var(--green)">${wins}</div><div class="k">побед</div></div>
    <div class="stat-cell"><div class="v">${draws}</div><div class="k">ничьих</div></div>
    <div class="stat-cell"><div class="v" style="color:var(--red)">${losses}</div><div class="k">поражений</div></div>`;
  root.appendChild(st);
  const extra = el('p', 'muted', `Лучшая серия: ${p.best_streak || 0} · рейтинговых партий: ${p.rating_games || 0} · серия заданий: 🔥 ${p.quest_streak || 0}`);
  root.appendChild(extra);

  const achBox = el('div', '', '');
  achBox.style.marginTop = '12px';
  root.appendChild(achBox);
  renderAchievementsGrid(achBox, p);

  root.appendChild(el('h3', '', 'Партии'));
  const gBox = el('div', '');
  root.appendChild(gBox);
  if (data.games_hidden) gBox.innerHTML = '<p class="muted">🔒 Игрок скрыл свои партии</p>';
  else if (!data.games?.length) gBox.innerHTML = '<p class="muted">Пока нет сыгранных партий</p>';
  else {
    for (const g of data.games) {
      const win = g.result === g.player_color, draw = g.result === 'draw';
      const badge = draw ? '<span class="badge blue">ничья</span>' : win ? '<span class="badge green">победа</span>' : '<span class="badge red">поражение</span>';
      const modeName = g.mode === 'bot' ? '🤖 С ботом' : g.mode === 'friend' ? '⚔️ С другом' : '📱 Вдвоём рядом';
      const item = el('div', 'history-item');
      item.innerHTML = `<div class="grow"><b>${modeName}</b> ${badge}<div class="h-sub">${fmtDate(g.ts)}${g.rated ? ` · ${g.rating_delta >= 0 ? '+' : ''}${g.rating_delta} Elo` : ''}</div></div>
        <button class="btn sm" data-watch>Смотреть</button>`;
      item.querySelector('[data-watch]').onclick = () => replayGame({ pgn: g.pgn, title: `Партия ${p.name}`, playerColor: g.player_color });
      gBox.appendChild(item);
    }
  }
}

// ── Просмотр партии (без разбора движком) ────────────────────
export function replayGame({ pgn, title = 'Партия', playerColor = 'w', fromStart = false, onBack = () => window.__cc_nav('rating') }) {
  const chess = new Chess();
  let moves;
  try {
    chess.loadPgn(pgn);
    moves = chess.history({ verbose: true });
  } catch {
    toast('Не удалось прочитать запись партии', 'err');
    return false;
  }
  if (!moves.length) {
    toast('В этой партии нет записанных ходов');
    return false;
  }

  window.__cc_show('user');
  const root = document.getElementById('user-root');
  let idx = fromStart ? 0 : moves.length;
  root.innerHTML = `
    <div class="back-row"><button type="button" class="btn sm" id="rp-back">← Назад</button><h2>${esc(title)}</h2></div>
    <div id="rp-board" aria-label="Шахматная доска"></div>
    <div class="replay-controls">
      <button type="button" class="btn sm" id="rp-first" aria-label="Начальная позиция">⏮</button>
      <button type="button" class="btn sm" id="rp-prev" aria-label="Предыдущий ход">◀</button>
      <button type="button" class="btn sm" id="rp-next" aria-label="Следующий ход">▶</button>
      <button type="button" class="btn sm" id="rp-last" aria-label="Последний ход">⏭</button>
    </div>
    <p class="muted" id="rp-status" role="status"></p>
    <div class="card" id="rp-moves" aria-label="Ходы партии"></div>`;
  const goBack = () => { backButton(false, goBack); onBack(); };
  root.querySelector('#rp-back').onclick = goBack;
  backButton(true, goBack);
  const board = new BoardView(root.querySelector('#rp-board'), { orientation: playerColor === 'b' ? 'b' : 'w', interactive: false });
  const movesBox = root.querySelector('#rp-moves');
  const status = root.querySelector('#rp-status');
  const controls = ['first', 'prev', 'next', 'last'].map(id => root.querySelector('#rp-' + id));
  const buttons = moves.map((m, i) => {
    const turn = m.before.split(' ')[5];
    const label = m.color === 'w' ? `${turn}. ${m.san}` : `${turn}… ${m.san}`;
    const button = el('button', 'rp-mv');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => show(i + 1);
    movesBox.append(button);
    return button;
  });
  const show = next => {
    idx = Math.max(0, Math.min(moves.length, next));
    const last = moves[idx - 1];
    board.setPosition(last?.after || moves[0].before);
    board.rememberHL({ last: last ? [last.from, last.to] : [] });
    buttons.forEach((b, i) => {
      b.classList.toggle('current', i + 1 === idx);
      if (i + 1 === idx) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
    });
    const current = buttons[idx - 1];
    if (current) {
      const area = movesBox.getBoundingClientRect();
      const bounds = current.getBoundingClientRect();
      if (bounds.bottom > area.bottom || bounds.top < area.top) movesBox.scrollTop += bounds.top - area.top - 10;
    } else movesBox.scrollTop = 0;
    controls[0].disabled = controls[1].disabled = idx === 0;
    controls[2].disabled = controls[3].disabled = idx === moves.length;
    status.textContent = last ? `Ход ${idx} из ${moves.length} · ${last.san}` : `Начальная позиция · ходов: ${moves.length}`;
  };
  controls[0].onclick = () => show(0);
  controls[1].onclick = () => show(idx - 1);
  controls[2].onclick = () => show(idx + 1);
  controls[3].onclick = () => show(moves.length);
  root.onkeydown = e => {
    if (!document.getElementById('rp-board') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    show(idx + (e.key === 'ArrowLeft' ? -1 : 1));
  };
  show(idx);
  root.querySelector('#rp-back').focus({ preventScroll: true });
  return true;
}

// ── Редактирование своего профиля ────────────────────────────
const MAX_AVATAR = 256;

// файл → квадратная миниатюра 256×256 (JPEG), чтобы хранить бесплатно в БД
function fileToAvatar(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return reject(new Error('Нужна картинка JPG, PNG или WebP'));
    if (file.size > 8 * 1024 * 1024) return reject(new Error('Файл больше 8 МБ'));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = MAX_AVATAR; canvas.height = MAX_AVATAR;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, MAX_AVATAR, MAX_AVATAR);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Не удалось прочитать картинку')); };
    img.src = url;
  });
}

export function editProfile(onSaved) {
  const me = state.me || {};
  const levels = state.config?.experience || ['новичок', 'любитель', 'клубный игрок', 'разрядник', 'мастер', 'тренер'];
  let avatarPatch; // undefined — не менять, null — удалить, строка — новая
  const m = modal(`
    <h3>Мой профиль</h3>
    <div class="edit-ava-row">
      <div id="ed-ava">${avaHTML(me.name, me.avatar, 'avatar-big')}</div>
      <div class="edit-ava-btns">
        <button class="btn sm" id="ed-pick">📷 Загрузить фото</button>
        <button class="btn sm ghost" id="ed-drop">Убрать</button>
        <input type="file" id="ed-file" accept="image/jpeg,image/png,image/webp" style="display:none">
      </div>
    </div>
    <label class="ed-label">О себе</label>
    <textarea id="ed-bio" maxlength="300" rows="3" placeholder="Например: играю с 12 лет, люблю сицилианку, ищу соперников на 5+0">${esc(me.bio || '')}</textarea>
    <div class="ed-count muted"><span id="ed-left">${300 - (me.bio || '').length}</span> символов осталось</div>
    <label class="ed-label">Опыт в шахматах</label>
    <select id="ed-exp">
      <option value="">— не указывать —</option>
      ${levels.map(l => `<option value="${esc(l)}"${me.exp === l ? ' selected' : ''}>${esc(l)}</option>`).join('')}
    </select>
    <label class="ed-label">Приватность</label>
    <div class="setting-row"><span>Профиль виден всем</span><button class="switch${me.privacy?.public !== false ? ' on' : ''}" id="ed-pub"></button></div>
    <div class="setting-row"><span>Показывать мои партии</span><button class="switch${me.privacy?.games !== false ? ' on' : ''}" id="ed-games"></button></div>
    <button class="btn primary block" id="ed-save" style="margin-top:14px">Сохранить</button>`);

  const fileInput = m.root.querySelector('#ed-file');
  m.root.querySelector('#ed-pick').onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    try {
      const dataUrl = await fileToAvatar(f);
      avatarPatch = dataUrl;
      m.root.querySelector('#ed-ava').innerHTML = avaHTML(me.name, dataUrl, 'avatar-big');
      toast('Фото готово — не забудь сохранить', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  };
  m.root.querySelector('#ed-drop').onclick = () => {
    avatarPatch = null;
    m.root.querySelector('#ed-ava').innerHTML = avaHTML(me.name, null, 'avatar-big');
  };
  const bio = m.root.querySelector('#ed-bio');
  bio.oninput = () => { m.root.querySelector('#ed-left').textContent = 300 - bio.value.length; };
  const toggle = id => { const b = m.root.querySelector(id); b.onclick = () => { b.classList.toggle('on'); sound.click(); }; return b; };
  const pub = toggle('#ed-pub'), games = toggle('#ed-games');

  m.root.querySelector('#ed-save').onclick = async () => {
    const btn = m.root.querySelector('#ed-save');
    btn.disabled = true; btn.textContent = 'Сохраняю…';
    try {
      const patch = {
        bio: bio.value, exp: m.root.querySelector('#ed-exp').value,
        privacy: { public: pub.classList.contains('on'), games: games.classList.contains('on') },
      };
      if (avatarPatch !== undefined) patch.avatar = avatarPatch;
      const r = await api.saveProfile(patch);
      if (r.user) state.me = r.user;
      goal('profile_edit');
      sound.coin(); toast('Профиль сохранён', 'ok');
      m.close();
      onSaved?.();
    } catch (e) {
      toast('Не удалось сохранить: ' + e.message, 'err');
      btn.disabled = false; btn.textContent = 'Сохранить';
    }
  };
  return m;
}
