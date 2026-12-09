// Ежедневные задания клуба: карточка на главной, прогресс и награды.
import { el, esc, toast } from './util.js';
import { api, state } from './api.js';
import { sound } from './sound.js';
import { announceAchievements } from './achievements.js';

let cache = null;

export async function loadQuests(force = false) {
  if (cache && !force) return cache;
  try { cache = await api.quests(); } catch { cache = null; }
  return cache;
}
export const questsCache = () => cache;

function hoursLeft() {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.round((next - now.getTime()) / 3600000));
}

function row(q, onClaim) {
  const pct = Math.round(100 * q.progress / q.target);
  const r = el('div', 'quest-row' + (q.done ? ' done' : '') + (q.claimed ? ' claimed' : ''));
  r.innerHTML = `
    <div class="q-ico">${q.ico}</div>
    <div class="q-body">
      <div class="q-title">${esc(q.title)} <span class="q-reward">${esc(q.reward_text || '')}</span></div>
      <div class="q-desc muted">${esc(q.desc)}</div>
      <div class="q-bar"><i style="width:${pct}%"></i></div>
    </div>
    <div class="q-side"></div>`;
  const side = r.querySelector('.q-side');
  if (q.claimed) side.innerHTML = '<span class="q-check">✓</span>';
  else if (q.done) {
    const b = el('button', 'btn sm primary', 'Забрать');
    b.onclick = () => onClaim(q.id);
    side.appendChild(b);
  } else side.innerHTML = `<span class="q-count">${q.progress}/${q.target}</span>`;
  return r;
}

// Карточка на главной
export async function renderQuestsCard(container, { compact = false } = {}) {
  if (!container) return;
  const data = await loadQuests(true);
  container.innerHTML = '';
  if (!data) return;
  const card = el('div', 'card quests-card');
  const doneCount = data.quests.filter(q => q.done).length;
  card.innerHTML = `
    <div class="quests-head">
      <h3 style="margin:0">📅 Задания дня</h3>
      <span class="badge ${doneCount === 3 ? 'green' : 'gold'}">${doneCount}/3</span>
    </div>
    <p class="muted quests-sub">Общие для всего клуба · обновятся через ${hoursLeft()} ч${data.streak ? ` · серия 🔥 ${data.streak}` : ''}</p>
    <div class="quests-list"></div>`;
  const list = card.querySelector('.quests-list');
  const claim = async id => {
    try {
      const r = await api.claimQuest(id);
      sound.coin();
      toast(`Награда получена: ${r.reward_text}`, 'ok');
      if (r.user) state.me = r.user;
      announceAchievements(r.new_achievements);
      cache = r.quests;
      await renderQuestsCard(container, { compact });
    } catch (e) { toast('Не удалось забрать: ' + e.message, 'err'); }
  };
  for (const q of data.quests) list.appendChild(row(q, claim));
  if (data.bonus.ready || data.bonus.claimed) {
    const b = data.bonus;
    list.appendChild(row({
      id: 'bonus', ico: b.ico, title: b.title, desc: b.desc, target: 1,
      progress: b.ready ? 1 : 0, done: b.ready, claimed: b.claimed, reward_text: b.reward_text,
    }, claim));
  }
  container.appendChild(card);
  return data;
}
