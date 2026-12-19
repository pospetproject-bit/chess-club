// Общие флоу: реклама между партиями, модалка результата (рейтинг + ачивки).
import { store, modal, el, esc, toast } from './util.js';
import { noAds } from './api.js';
import { inTelegram, showInterstitial } from './tg.js';
import { goal } from './metrics.js';
import { badgeSVG } from './achievements.js';
import { gameCardData, openGameCard } from './game-card.js';

const AD_INTERVAL = 1;
const AD_GAME_COUNT = 'games_since_ad';

export function recordCompletedGame(mode) {
  if (!inTelegram || noAds()) return;
  const n = Math.min(AD_INTERVAL, (Number(store.get(AD_GAME_COUNT, 0)) || 0) + 1);
  store.set(AD_GAME_COUNT, n);
  goal('ad_eligible_game_complete', { mode });
}

async function maybeShowAd() {
  if (!inTelegram || noAds() || store.get(AD_GAME_COUNT, 0) < AD_INTERVAL) return;
  // Погашаем попытку до ожидания SDK, чтобы не показать дважды.
  store.set(AD_GAME_COUNT, 0);
  try { await showInterstitial(); } catch { /* Игрок продолжает и при ошибке рекламы. */ }
}

export function gameResultModal({ emoji, title, sub, buttons = [], ratingDelta = null, achievements = [], shareCard = null }) {
  let extra = '';
  if (ratingDelta !== null && ratingDelta !== undefined) {
    const cls = ratingDelta > 0 ? 'pos' : ratingDelta < 0 ? 'neg' : 'zero';
    const sign = ratingDelta > 0 ? '+' : '';
    extra += `<div class="rating-delta ${cls}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>${sign}${ratingDelta} рейтинга</div>`;
  }
  if (achievements?.length) {
    extra += `<div class="result-ach">${achievements.map(a => `<div class="ra-item">${badgeSVG(a, { size: 54 })}<span>${esc(a.title)}</span></div>`).join('')}</div>`;
  }
  const m = modal(`
    <div class="result-emoji">${emoji}</div>
    <div class="result-title">${title}</div>
    <div class="result-sub">${sub}</div>
    ${extra}
    <div id="result-buttons" style="display:flex;flex-direction:column;gap:8px"></div>
  `);
  const box = m.root.querySelector('#result-buttons');
  let leaving = false;
  for (const b of buttons) {
    const btn = el('button', 'btn block ' + (b.cls || ''), b.label);
    btn.onclick = async () => {
      if (leaving) return;
      leaving = true;
      m.close();
      await maybeShowAd();
      await b.onClick?.();
    };
    box.appendChild(btn);
  }
  // Opening a preview doesn't leave the result view. Existing result actions still handle ads.
  if (shareCard && gameCardData(shareCard.fen, shareCard.result, shareCard.mode)) {
    const btn = el('button', 'btn block', 'Поделиться карточкой');
    btn.type = 'button';
    btn.dataset.action = 'game-card';
    let previewOpen = false;
    btn.onclick = () => {
      if (leaving || previewOpen || !m.root.isConnected) return;
      previewOpen = true;
      openGameCard(shareCard, () => { previewOpen = false; btn.focus(); }).catch(() => {
        previewOpen = false; toast('Не удалось открыть карточку. Попробуй ещё раз.', 'err');
      });
    };
    box.insertBefore(btn, box.lastElementChild);
  }
  return m;
}
