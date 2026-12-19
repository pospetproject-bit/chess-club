// Экран «Рейтинг»: таблица лидеров (все игроки / друзья) + твоя карточка.
import { el, esc, store } from './util.js';
import { state, myId } from './api.js';
import { initData, inTelegram } from './tg.js';
import { sound } from './sound.js';
import { openProfile } from './profile.js?v=history-1';
import { showStormBoard } from './storm.js?v=club-5';

let scope = 'all';
let generation = 0;

async function leaderboardPage(scope, offset) {
  const params = new URLSearchParams({ scope, offset });
  const headers = inTelegram ? { 'x-tg-init-data': initData } : {
    'x-demo-id': myId().slice('demo-'.length),
    'x-demo-name': encodeURIComponent(store.get('demo_name') || 'Гость'),
  };
  const response = await fetch('/api/leaderboard?' + params, { headers, cache: 'no-store' });
  if (!response.ok) throw new Error('Не удалось загрузить список игроков');
  return response.json();
}

export async function renderRating() {
  const root = document.getElementById('rating-content');
  root.innerHTML = `<div class="spinner"></div>`;
  const current = ++generation, currentScope = scope;
  let data;
  try { data = await leaderboardPage(currentScope, 0); }
  catch {
    if (generation === current) {
      const retry = el('button', 'btn block', 'Не удалось загрузить рейтинг · Повторить');
      retry.onclick = renderRating; root.replaceChildren(retry);
    }
    return;
  }
  if (generation !== current) return;
  const me = state.me;
  root.innerHTML = '';

  // твоя карточка
  const you = data.you;
  const card = el('div', 'card rating-me');
  card.innerHTML = `
    <div class="rm-rating"><div class="rm-num">${me?.rating ?? 1200}</div><div class="rm-lbl">твой рейтинг</div></div>
    <div class="rm-stats">
      <div><b>${you ? '#' + you.rank : '—'}</b><span>место</span></div>
      <div><b>${me?.rating_games ?? 0}</b><span>рейт. партий</span></div>
      <div><b>${me?.best_streak ?? 0}</b><span>лучшая серия</span></div>
    </div>`;
  root.appendChild(card);

  const stormBtn = el('button', 'btn sm block storm-lb-btn', '⚡ Рекорды «Шторма задач»');
  stormBtn.onclick = () => { sound.click(); showStormBoard(); };
  root.appendChild(stormBtn);

  // вкладки
  const tabs = el('div', 'seg-tabs');
  for (const [id, label] of [['all', 'Все игроки'], ['friends', 'Друзья']]) {
    const b = el('button', 'seg' + (scope === id ? ' on' : ''), label);
    b.onclick = () => { scope = id; sound.click(); renderRating(); };
    tabs.appendChild(b);
  }
  root.appendChild(tabs);

  const rows = data.rows || [];
  if (!rows.length) {
    root.appendChild(el('p', 'muted', scope === 'friends'
      ? 'Пока пусто. Сыграй с другом — и он появится здесь.'
      : 'Пока никто не сыграл рейтинговую партию. Будь первым!'));
    return;
  }
  const table = el('div', 'lb-table');
  table.innerHTML = `<div class="lb-row lb-head"><span class="lb-rank">#</span><span class="lb-name">Игрок</span><span class="lb-rating">Рейтинг</span><span class="lb-games">Партии</span><span class="lb-wl">П/Н/П</span></div>`;
  const seen = new Set();
  function appendRows(pageRows) {
    for (const r of pageRows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const row = el('div', 'lb-row' + (r.you ? ' me' : '') + (r.rank <= 3 ? ' top' + r.rank : ''));
      row.innerHTML = `
        <span class="lb-rank">${r.rank}</span>
        <span class="lb-name"><span class="lb-ava">${esc((r.name || '?')[0].toUpperCase())}${r.avatar ? `<img class="ava-img" src="${esc(r.avatar)}" alt="" onerror="this.remove()">` : ''}</span><span class="lb-nm">${esc(r.name)}</span>${r.you ? '<i class="lb-you">вы</i>' : ''}</span>
        <span class="lb-rating">${r.rating}</span>
        <span class="lb-games">${r.games}</span>
        <span class="lb-wl"><i class="w">${r.w}</i>/<i class="d">${r.d}</i>/<i class="l">${r.l}</i></span>`;
      row.classList.add('clickable');
      row.title = r.you ? 'Мой профиль' : 'Открыть профиль игрока';
      row.onclick = () => { sound.click(); openProfile(r.id); };
      table.appendChild(row);
    }
  }
  appendRows(rows);
  root.appendChild(table);
  let nextOffset = data.nextOffset;
  const more = el('button', 'btn block lb-more');
  more.type = 'button';
  const progress = el('p', 'muted lb-progress');
  progress.setAttribute('aria-live', 'polite');
  const paintMore = total => {
    more.hidden = nextOffset == null;
    more.textContent = 'Показать ещё 50';
    let remaining = total - seen.size;
    if (remaining > 0 && remaining < 50) more.textContent = 'Показать ещё ' + remaining;
    progress.textContent = `Показано ${seen.size} из ${total ?? seen.size}`;
  };
  paintMore(data.total);
  more.onclick = async () => {
    more.disabled = true;
    more.textContent = 'Загрузка…';
    try {
      const page = await leaderboardPage(currentScope, nextOffset);
      if (generation !== current) return;
      appendRows(page.rows || []);
      nextOffset = page.nextOffset;
      paintMore(page.total);
    } catch {
      if (generation === current) more.textContent = 'Не удалось загрузить · Повторить';
    } finally { more.disabled = false; }
  };
  root.append(more, progress);
  root.appendChild(el('p', 'muted lb-note', 'Рейтинг Elo: победа приносит очки, поражение — отнимает, ничья — небольшой сдвиг к центру. Нажми на игрока, чтобы открыть его профиль: статистика, достижения и партии.'));
}
