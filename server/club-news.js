import { setTimeout as sleep } from 'node:timers/promises';

export const NEWS_ID = '2026-12-19-club-update';
export const NEWS_CUTOFF = Date.parse('2026-12-19T07:25:39Z');
export const NEWS_EXPIRES = Date.parse('2026-12-19T10:00:00Z');
export const NEWS_TEXT = "♟️ В «Шахматном клубе» обновление!\n\n🎯 Курс «Матовые конструкции» теперь бесплатный. Все 8 интерактивных уроков уже в разделе «Уроки → Основы».\n\n⚡ Появилась «Быстрая партия»: по минуте на игрока, лёгкий бот и никакого риска для рейтинга.\n\n🏆 В рейтинге теперь можно раскрывать список по 50 игроков, а бесплатные доски и фигуры переехали в «Профиль → Настройки → Оформление».\n\nЗаглядывайте сыграть!";
const TELEGRAM_ID = /^[1-9]\d{0,15}$/;

export function eligibleIds(users, games, cutoff = NEWS_CUTOFF) {
  const ids = new Set();
  for (const g of Object.values(games || {})) {
    const id = String(g?.user ?? '');
    if (TELEGRAM_ID.test(id) && Number.isSafeInteger(Number(id)) && Object.hasOwn(users || {}, id)
        && ['w','b','draw'].includes(g.result) && Number.isFinite(g.ts) && g.ts <= cutoff) ids.add(id);
  }
  return [...ids].sort();
}

export function productionNewsAllowed(env, username, demo, now = Date.now()) {
  return !demo && env.RENDER === 'true' && env.IS_PULL_REQUEST !== 'true'
    && env.RENDER_SERVICE_ID === 'srv-dburo288v5cc73a04e30'
    && env.RENDER_EXTERNAL_HOSTNAME === 'chess-club-1sph.onrender.com'
    && username === 'pos_chess_club_bot'
    && now >= NEWS_CUTOFF && now < NEWS_EXPIRES;
}

export async function deliverNews({ queue, send, buttonUrl, now = Date.now, pause = sleep }) {
  for (const id of await queue.pending()) {
    if (now() >= NEWS_EXPIRES) break;
    if (!TELEGRAM_ID.test(id) || !(await queue.claim(id))) continue;
    const payload = {
      chat_id: id, text: NEWS_TEXT, allow_paid_broadcast: false,
      reply_markup: { inline_keyboard: [[{ text: 'Открыть клуб', web_app: { url: buttonUrl } }]] },
    };
    let status = 'unknown';
    let halt = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (now() >= NEWS_EXPIRES) { status = 'not_sent'; break; }
      try {
        const res = await send(payload);
        status = res?.message_id ? 'sent' : 'unknown';
        break;
      } catch (e) {
        const rollback = e?.statusCode === 429;
        const wait = Number(e?.retryAfterSeconds);
        if (rollback && attempt === 0 && wait > 0 && wait <= 30 && now() + (wait + 1) * 1000 < NEWS_EXPIRES) {
          await pause((wait + 1) * 1000);
          continue;
        }
        // Never retry ambiguous timeouts or server errors: message could already exist.
        if (e?.statusCode === 403 || e?.statusCode === 400) status = 'unreachable';
        else if (rollback) { status = 'not_sent'; halt = true; }
        break;
      }
    }
    await queue.finish(id, status);
    if (halt) break;
    await pause(250);
  }
  return queue.summary();
}
