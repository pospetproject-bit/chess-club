// Telegram-бот: long polling, /start (в т.ч. приглашения в партию),
// платежи Stars (pre_checkout + successful_payment), /paysupport, /terms.
import { tgApi, BOT_TOKEN, DEMO_MODE, webappButtonUrl } from './telegram.js';
import { byId, telegramPaidProduct } from './catalog.js';
import { grant, getUser, openClubNewsQueue } from './db.js';
import { NEWS_ID, eligibleIds, productionNewsAllowed, deliverNews } from './club-news.js';
import { profileReset } from './profile-reset.js';

const SUPPORT = process.env.SUPPORT_USERNAME || 'your_support';
const TERMS_URL = process.env.TERMS_URL || '';

function playKeyboard(startParam = '') {
  const url = webappButtonUrl(startParam);
  const rows = [];
  if (url) rows.push([{ text: '♟ Открыть Шахматный Клуб', web_app: { url } }]);
  rows.push([{ text: 'ℹ️ Помощь', callback_data: 'help' }]);
  return { inline_keyboard: rows };
}

// Богатое меню бота: каждый раздел открывает нужную вкладку мини-аппа.
function menuKeyboard() {
  const b = (text, tab) => ({ text, web_app: { url: webappButtonUrl(tab) } });
  return {
    inline_keyboard: [
      [b('♟ Играть', 'home')],
      [{ text: '🏆 Турнир с друзьями', web_app: { url: webappButtonUrl('tourney') } }],
      [b('📊 Рейтинг', 'rating'), b('🎓 Уроки', 'learn')],
      [b('🧩 Задачи', 'puzzles'), { text: '⚡ Шторм задач', web_app: { url: webappButtonUrl('storm') } }],
      [b('👤 Профиль', 'profile'), b('⭐ Магазин', 'store')],
      [{ text: 'ℹ️ Помощь', callback_data: 'help' }],
    ],
  };
}

const WELCOME = `♛ <b>Шахматный Клуб</b>
<i>Элегантные шахматы внутри Telegram</i>

♟ Партии с ботом и с друзьями по ссылке
🏆 Турниры на 4 / 8 / 16 игроков с живой сеткой
📊 Рейтинг Elo и таблица лидеров клуба
🔍 Разбор партий с ботом — бесплатно и словами: где ошибка и почему
🎓 17 курсов и 103 интерактивных урока
⚡ «Шторм задач» — 3 минуты на скорость и рекорд клуба
📅 Задания дня с наградами и серия 🔥
👤 Профили игроков: аватар, «о себе», статистика и партии
🎨 10 досок и 7 наборов фигур — бесплатно для всех
🎖 22 достижения

Выберите раздел ниже — или откройте клуб и сыграйте первую партию. Ваш рейтинг уже ждёт.`;

const TAB_CMD = { '/play': 'home', '/rating': 'rating', '/learn': 'learn', '/puzzles': 'puzzles', '/storm': 'storm', '/store': 'store', '/profile': 'profile' };
const TAB_MSG = {
  home: '♟ <b>Играть</b> — партии с ботом трёх уровней и с друзьями.',
  rating: '🏆 <b>Рейтинг</b> — таблица лидеров клуба и твоё место в ней.',
  learn: '🎓 <b>Обучение</b> — интерактивные курсы: делай ходы прямо на доске.',
  puzzles: '🧩 <b>Задачи</b> — набор дня из 5 задач бесплатно и библиотека из 219 задач.',
  storm: '⚡ <b>Шторм задач</b> — 3 минуты, задачи подряд. Ошибка стоит 10 секунд, серия из 5 даёт +5. Побей рекорд клуба!',
  store: '⭐ <b>Магазин</b> — курсы, разборы и подписка. Доски и фигуры бесплатны для всех.',
  profile: '👤 <b>Профиль</b> — аватар, «о себе», статистика, достижения и партии. Профили других игроков открыты из таблицы рейтинга.',
};

export const BOT_DESCRIPTION = `♛ Шахматный Клуб — элегантные шахматы внутри Telegram.

♟ Партии с ботом трёх уровней и с друзьями по ссылке
🏆 Рейтинговые партии Elo и таблица лидеров клуба
⏱ Шахматные часы и разбор партий с оценкой каждого хода
🎓 Интерактивные курсы, задача дня и тактические задачи
⚡ «Шторм задач» — 3 минуты на скорость и рекорд клуба
📅 Задания дня с наградами и серия 🔥
👤 Профили игроков: аватар, «о себе», статистика и партии
🎨 10 досок и 7 наборов фигур — бесплатно для всех
🎖 22 достижения

Откройте приложение и сыграйте первую партию — рейтинг ждёт.`;
export const BOT_SHORT_DESCRIPTION = 'Элегантные шахматы в Telegram: бот, друзья, рейтинг Elo, часы, разбор партий, курсы и задачи.';

async function handleMessage(msg) {
  const chatId = msg.chat.id;
  const text = msg.text || '';
  if (await profileReset.start(msg, tgApi)) return;
  const name = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || 'Игрок';
  getUser(msg.from?.id, name);

  if (text.startsWith('/start')) {
    const param = text.split(' ')[1] || '';
    if (param.startsWith('join_')) {
      const code = param.slice(5);
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: `⚔️ <b>Вас пригласили в партию!</b>\nКомната: <code>${code}</code>\n\nОткройте приложение и присоединяйтесь — соперник уже ждёт.`,
        parse_mode: 'HTML',
        reply_markup: playKeyboard('join_' + code),
      });
    } else if (/^sc_[A-Za-z0-9_-]{24}$/.test(param) && msg.chat.type === 'private') {
      await tgApi('sendMessage', {
        chat_id: chatId, text: '⚡ Вас пригласили побить результат в «Шторме задач»!',
        reply_markup: playKeyboard(param),
      });
    } else if (param.startsWith('tour_')) {
      const id = param.slice(5);
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: `🏆 <b>Вас пригласили на турнир!</b>\nКод: <code>${id}</code>\n\nОткройте приложение — сетка и ваша пара уже ждут.`,
        parse_mode: 'HTML',
        reply_markup: playKeyboard('tour_' + id),
      });
    } else {
      await tgApi('sendMessage', { chat_id: chatId, text: WELCOME, parse_mode: 'HTML', reply_markup: menuKeyboard() });
    }
  } else if (text.startsWith('/tourney') || text.startsWith('/tournament')) {
    await tgApi('sendMessage', {
      chat_id: chatId, parse_mode: 'HTML',
      text: '🏆 <b>Турниры</b> — создайте кубок на 4, 8 или 16 игроков, отправьте друзьям ссылку и следите за сеткой: кто прошёл дальше, кто вылетел и кто чемпион.',
      reply_markup: { inline_keyboard: [[{ text: 'Открыть турниры', web_app: { url: webappButtonUrl('tourney') } }]] },
    });
  } else if (TAB_CMD[text.split(' ')[0]]) {
    const tab = TAB_CMD[text.split(' ')[0]];
    await tgApi('sendMessage', {
      chat_id: chatId, text: TAB_MSG[tab], parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: 'Открыть', web_app: { url: webappButtonUrl(tab) } }]] },
    });
  } else if (text.startsWith('/help')) {
    await tgApi('sendMessage', {
      chat_id: chatId, parse_mode: 'HTML',
      text: `Как играть:\n1. Откройте мини-апп кнопкой в /start\n2. «С ботом» — выберите уровень; разбор такой партии бесплатный\n3. «С другом» — создайте комнату и отправьте ссылку другу\n4. «Турнир» — кубок на 4/8/16 игроков с сеткой на выбывание\n5. «Уроки» — 17 курсов: «Основы» и «Матовые конструкции» бесплатно, остальные по 19 ⭐\n6. «Шторм задач» — 3 минуты на скорость, рекорд клуба\n7. «Задания дня» на главной — три задания и награды за них\n\nДоски и фигуры бесплатны: 10 досок и 7 наборов в профиле: «Настройки» → «Оформление».\n\nПокупки оплачиваются Telegram Stars ⭐. Вопросы по оплате: /paysupport`,
    });
  } else if (text.startsWith('/paysupport')) {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `Вопросы по покупкам и возвраты: @${SUPPORT}. Укажите дату и название товара — поможем в течение 24 часов.`,
    });
  } else if (text.startsWith('/terms')) {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: TERMS_URL ? `Условия использования: ${TERMS_URL}` : 'Условия использования уточняйте у оператора бота.',
    });
  }
}

async function handlePreCheckout(q) {
  // payload: "productId:userId"
  const [productId, userId] = String(q.invoice_payload || '').split(':');
  const p = byId[productId];
  const ok = p && q.currency === 'XTR' && q.total_amount === p.stars && String(q.from.id) === String(userId);
  await tgApi('answerPreCheckoutQuery', {
    pre_checkout_query_id: q.id, ok: !!ok,
    error_message: ok ? undefined : 'Ошибка проверки заказа. Попробуйте ещё раз.',
  });
}

async function handlePayment(msg) {
  const pay = msg.successful_payment;
  const [productId, userId] = String(pay.invoice_payload || '').split(':');
  const p = telegramPaidProduct(productId);
  if (!p || pay.currency !== 'XTR' || pay.total_amount !== p.stars || String(msg.from?.id) !== userId) return;
  const res = grant(userId, productId, pay.telegram_payment_charge_id, { settledTelegramPayment: true });
  if (res.ok) {
    await tgApi('sendMessage', {
      chat_id: msg.chat.id, parse_mode: 'HTML',
      text: `✅ <b>${p.title}</b> — оплачено (${pay.total_amount} ⭐).\nПокупка уже активна в приложении. Спасибо, что поддерживаете проект! ♟`,
      reply_markup: menuKeyboard(),
    });
  }
}

export async function startBot() {
  if (!BOT_TOKEN) { console.log('[bot] BOT_TOKEN не задан — бот не запущен (демо-режим приложения).'); return; }
  try {
    const me = await tgApi('getMe');
    console.log(`[bot] запущен как @${me.username}`);
    if (!process.env.BOT_USERNAME) process.env.BOT_USERNAME = me.username;
    if (productionNewsAllowed(process.env, me.username, DEMO_MODE)) {
      const buttonUrl = webappButtonUrl() || 'https://chess-club-1sph.onrender.com';
      void (async () => {
        const queue = await openClubNewsQueue(NEWS_ID, eligibleIds);
        const summary = await deliverNews({
          queue, buttonUrl, send: payload => tgApi('sendMessage', payload, { signal: AbortSignal.timeout(10000) }),
        });
        console.info('[club-news] ' + NEWS_ID + ' summary ' + JSON.stringify(summary));
      })().catch(() => console.error('[club-news] ' + NEWS_ID + ' queue error; no unsafe retry'));
    }
    await tgApi('setChatMenuButton', { menu_button: { type: 'web_app', text: '♟ Играть', web_app: { url: webappButtonUrl() } } }).catch(() => {});
    await tgApi('setMyCommands', {
      commands: [
        { command: 'start', description: 'Главное меню клуба' },
        { command: 'play', description: 'Играть с ботом или другом' },
        { command: 'tourney', description: 'Турнир с друзьями: сетка на 4/8/16' },
        { command: 'rating', description: 'Рейтинг и таблица лидеров' },
        { command: 'learn', description: 'Интерактивные уроки' },
        { command: 'puzzles', description: 'Набор дня и 219 задач' },
        { command: 'storm', description: 'Шторм задач: 3 минуты на скорость' },
        { command: 'store', description: 'Магазин: курсы, разборы, премиум' },
        { command: 'profile', description: 'Профиль и достижения' },
        { command: 'help', description: 'Как играть' },
        { command: 'paysupport', description: 'Поддержка по оплатам' },
        { command: 'terms', description: 'Условия использования' },
      ],
    }).catch(() => {});
    await tgApi('setMyDescription', { description: BOT_DESCRIPTION }).catch(() => {});
    await tgApi('setMyShortDescription', { short_description: BOT_SHORT_DESCRIPTION }).catch(() => {});
  } catch (e) { console.error('[bot] не удалось стартовать:', e.message); return; }

  let offset = 0;
  let retryDelayMs = 3000;
  for (;;) {
    try {
      const updates = await tgApi('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query', 'pre_checkout_query'] });
      retryDelayMs = 3000;
      for (const u of updates) {
        offset = u.update_id + 1;
        try {
          if (u.pre_checkout_query) await handlePreCheckout(u.pre_checkout_query);
          else if (u.message?.successful_payment) await handlePayment(u.message);
          else if (u.message) await handleMessage(u.message);
          else if (u.callback_query && await profileReset.confirm(u.callback_query, tgApi)) continue;
          else if (u.callback_query?.data === 'help') {
            await tgApi('answerCallbackQuery', { callback_query_id: u.callback_query.id });
            await handleMessage({ chat: { id: u.callback_query.message.chat.id }, from: u.callback_query.from, text: '/help' });
          }
        } catch (e) { console.error('[bot] update error:', e.message); }
      }
    } catch (e) {
      console.error('[bot] polling error:', e.message);
      const requestedDelayMs = (e.retryAfterSeconds ?? 0) * 1000;
      const delayMs = Math.min(2147483647, Math.max(retryDelayMs, requestedDelayMs));
      await new Promise(r => setTimeout(r, delayMs));
      retryDelayMs = Math.min(retryDelayMs * 2, 30000);
    }
  }
}
