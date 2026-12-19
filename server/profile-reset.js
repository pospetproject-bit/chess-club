import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { profileResetClaimed, resetProfileOnce } from './db.js';

const DIGEST = 'aa9d8389a09c55d0ce3fda9d662d54d1d7cfeb3e5d010798f5d4594f3a1cfa3a';
const EXPIRES = Date.parse('2026-12-22T07:15:00Z');
const PREFIX = 'prconfirm_';
const isPrivateOwner = (chat, sender) => chat?.type === 'private'
  && sender && !sender.is_bot && String(chat.id) === String(sender.id);

export function createProfileReset({ digest, expires, claimed, reset, now = Date.now }) {
  const hash = Buffer.from(digest, 'hex');
  let pending = null;

  return {
    async start(msg, api) {
      const match = /^\/start(?:@\w+)?\s+pr_([A-Za-z0-9_-]{32})$/.exec(msg.text || '');
      if (!match) return false;
      if (!isPrivateOwner(msg.chat, msg.from)) return true;
      const valid = hash.length === 32 && timingSafeEqual(hash, createHash('sha256').update(match[1]).digest());
      const chat_id = msg.chat.id;
      if (!valid || now() >= expires || claimed()) {
        await api('sendMessage', { chat_id, text: 'Ссылка для сброса недействительна или уже использована.' });
        return true;
      }
      const user = String(msg.from.id);
      if (pending && pending.user !== user) {
        await api('sendMessage', { chat_id, text: 'Этот запрос уже открыт в другом аккаунте.' });
        return true;
      }
      const id = pending?.id || randomBytes(18).toString('base64url');
      pending = { id, user };
      await api('sendMessage', {
        chat_id, text: 'Сбросить рейтинг до 1200 и обнулить счётчики партий в этом профиле? История партий и покупки сохранятся.',
        reply_markup: { inline_keyboard: [[{ text: 'Подтвердить сброс', callback_data: PREFIX + id }]] },
      });
      return true;
    },
    async confirm(q, api) {
      if (!q.data?.startsWith(PREFIX)) return false;
      const chat = q.message?.chat;
      const finish = text => api('answerCallbackQuery', { callback_query_id: q.id, text, show_alert: true });
      if (!pending || now() >= expires || !isPrivateOwner(chat, q.from)
          || pending.user !== String(q.from.id) || q.data !== PREFIX + pending.id) {
        await finish('Эта кнопка больше не действует.');
        return true;
      }
      let ok;
      try {
        ok = await reset(q.from.id, pending.id);
      } catch {
        await finish('Не удалось подтвердить сохранение. Попробуйте нажать ещё раз.');
        return true;
      }
      pending = null;
      if (ok) console.info('[profile-reset] one-time reset persisted');
      await finish(ok ? 'Готово: рейтинг 1200, счётчики партий обнулены.' : 'Ссылка уже использована.');
      if (ok) await api('sendMessage', { chat_id: chat.id, text: 'Готово: рейтинг 1200, счётчики партий обнулены. История партий и покупки сохранены.' });
      return true;
    },
  };
}

export const profileReset = createProfileReset({ digest: DIGEST, expires: EXPIRES, claimed: profileResetClaimed, reset: resetProfileOnce });
