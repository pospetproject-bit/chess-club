// Каталог товаров. Цена — в Telegram Stars (XTR).
// Схема совпадает с server/db.js grant(): premium→days, остальные→grants[]/credit{}.

import { PACKS, LESSONS } from '../public/js/data-lessons.js';

// Курсы— генерируются из единого источника данных уроков.
const LESSON_PACKS = PACKS.filter(p => !p.free && p.product);
const LESSON_PRICE = 19;
const lessonProducts = LESSON_PACKS.map(p => ({
  id: p.product, type: 'content', stars: LESSON_PRICE, grants: ['lessons:' + p.id],
  title: 'Курс «' + p.title + '»',
  desc: p.desc + ' · ' + LESSONS.filter(l => l.pack === p.id).length + ' интерактивных уроков.',
}));
const paidLessonCount = LESSONS.filter(l => LESSON_PACKS.some(p => p.id === l.pack)).length;
export const FREE_LESSON_GRANTS = PACKS.filter(p => p.free).map(p => 'lessons:' + p.id);
const ALL_LESSON_GRANTS = LESSON_PACKS.map(p => 'lessons:' + p.id);

export const CATALOG = [
  // ── Подписка ─────────────────────────────────────────────
  { id: 'premium_30d', type: 'premium', stars: 199, days: 30,
    title: 'Премиум на 30 дней', badge: 'hot',
    desc: 'Все доски и фигуры, безлимитные разборы и подсказки, все уроки и задачи, без рекламы.',
    features: ['Все премиум-доски и фигуры', 'Разборы партий без ограничений', 'Подсказки без ограничений', 'Все уроки и задачи', 'Без рекламы'] },

  // ── Разовые покупки ──────────────────────────────────────
  { id: 'no_ads', type: 'feature', stars: 69, grants: ['no_ads'],
    title: 'Без рекламы навсегда', desc: 'Убирает межстраничную рекламу между партиями. Навсегда.' },

  { id: 'analysis_1', type: 'consumable', stars: 19, credit: { analysis: 1 },
    title: 'Разбор партии с другом', desc: 'Подробный разбор одной партии с другом: где ошибка и почему, что было лучше, объяснение мата и пата. Партии с ботом разбираются бесплатно.' },
  { id: 'analysis_10', type: 'consumable', stars: 99, credit: { analysis: 10 },
    title: 'Разбор 10 партий с другом', desc: 'Пакет разборов партий с друзьями со скидкой 48%. Разборы с ботом всегда бесплатны.', badge: 'sale' },

  { id: 'hints_20', type: 'consumable', stars: 35, credit: { hints: 20 },
    title: '20 подсказок', desc: 'Подсказка показывает лучший ход движка в партии с ботом.' },

  // ── Доски и фигуры: БЕСПЛАТНО для всех ───────────────────
  // Косметика больше не продаётся: 10 досок и 7 наборов фигур открыты каждому.
  // Ключи доступа выдаются автоматически в db.hasAccess (FREE_GRANTS).

  // ── Уроки и комплект платных курсов ───
  ...lessonProducts,
  { id: 'lessons_all', type: 'bundle', stars: 149, grants: ALL_LESSON_GRANTS,
    title: 'Все курсы навсегда', badge: 'sale',
    desc: LESSON_PACKS.length + ' платных курсов и ' + paidLessonCount + ' уроков: дебюты, тактика, эндшпиль, атака, защита, классика. Выгода ' + (LESSON_PACKS.length * LESSON_PRICE - 149) + '⭐.' },

  // ── Задачи ───────────────────────────────────────────────
  { id: 'puzzles_pack', type: 'content', stars: 69, grants: ['puzzles:all'],
    title: 'Вся библиотека задач', desc: '219 задач с проверкой решения и подсказками: мат в 1–2, вилки, связки, выигрыш фигуры. Набор дня и «Шторм задач» бесплатны всегда.' },
];

export const byId = Object.fromEntries(CATALOG.map(p => [p.id, p]));

// Previously authorized Stars payments may settle after a course leaves the catalog.
const retiredCourseProducts = new Map(PACKS.filter(p => p.free && p.product).map(p => [p.product, {
  id: p.product, type: 'content', stars: LESSON_PRICE, grants: ['lessons:' + p.id],
  title: 'Курс «' + p.title + '»',
}]));
export const telegramPaidProduct = id => Object.hasOwn(byId, id) ? byId[id] : retiredCourseProducts.get(id);

// Косметика бесплатна для всех игроков (и старых, и новых).
export const FREE_GRANTS = [
  'board:emerald', 'board:marble', 'board:midnight', 'board:sakura',
  'board:ice', 'board:carbon', 'board:royal',
  'pieces:ivory', 'pieces:neon', 'pieces:crystal',
  'pieces:minimal', 'pieces:wood', 'pieces:outline',
];

// Что входит в премиум-подписку (виртуальные grants)
export const PREMIUM_GRANTS = [
  'no_ads',
  ...ALL_LESSON_GRANTS,
  'puzzles:all',
];
