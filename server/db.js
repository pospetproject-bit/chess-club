import { randomBytes } from 'node:crypto';
import { STORM_CHALLENGE_CODE, STORM_RULES_VERSION } from '../public/js/storm-challenge.js';
import { verifyStormChallengeRun } from './storm-challenge.js';
// Хранилище: JSON-файл локально или Postgres (Neon) в продакшене.
// В продакшене задайте DATABASE_URL — покупки и история переживут рестарты.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { byId, PREMIUM_GRANTS, FREE_GRANTS, FREE_LESSON_GRANTS, telegramPaidProduct } from './catalog.js';
import { BOT_RATING, K_FRIEND, K_BOT, delta, scoreOf } from './rating.js';
import { avatarUrl, setAvatarVersion } from './avatars.js';
import { rollDaily, questView, claimQuest, isDailySetPuzzle, today } from './quests.js';
import { checkAchievements } from './achievements.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const FILE = path.join(ROOT, 'db.json');
const DATABASE_URL = process.env.DATABASE_URL || '';

let db = { users: {}, games: {}, purchases: [], tournaments: {} };
let pool = null;
// Загруженные игроками аватарки храним отдельно от основного документа:
// в Postgres — таблица cc_media, локально — data/media.json.
let media = {};
const mediaCache = new Map();
const MEDIA_FILE = path.join(ROOT, 'media.json');

export async function initDb() {
  if (DATABASE_URL) {
    pool = new pg.Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 3 });
    await pool.query('CREATE TABLE IF NOT EXISTS cc_state (id INTEGER PRIMARY KEY, data JSONB NOT NULL)');
    const r = await pool.query('SELECT data FROM cc_state WHERE id = 1');
    if (r.rows.length) db = r.rows[0].data;
    await pool.query('CREATE TABLE IF NOT EXISTS cc_media (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL, ts BIGINT NOT NULL)');
    console.log('[db] Postgres подключён (DATABASE_URL)');
  } else {
    try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
    try { media = JSON.parse(fs.readFileSync(MEDIA_FILE, 'utf8')); } catch {}
    console.log('[db] JSON-файл (локальный режим)');
  }
  // миграция переименованных наборов фигур: gold→ivory, space→crystal
  for (const u of Object.values(db.users || {})) {
    if (Array.isArray(u.owned)) {
      u.owned = u.owned.map(g => g === 'pieces:gold' ? 'pieces:ivory' : g === 'pieces:space' ? 'pieces:crystal' : g);
      // косметика стала бесплатной — убираем её из купленного, чтобы не путать
      u.owned = u.owned.filter(g => !FREE_GRANTS.includes(g));
    }
    if (u.avatar_ts) setAvatarVersion(u.id, u.avatar_ts);
  }
}

let saveTimer = null;
let lastWrite = 0;

const UPSERT_STATE = 'INSERT INTO cc_state (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = $1';
let writes = Promise.resolve();

function writeState() {
  lastWrite = Date.now();
  if (pool) {
    // PostgreSQL pool may run requests concurrently. Commit snapshots in their creation order.
    const snapshot = JSON.stringify(db);
    const next = writes.then(() => pool.query(UPSERT_STATE, [snapshot]));
    writes = next.catch(() => {});
    return next;
  }
  fs.mkdirSync(ROOT, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, FILE);
  return Promise.resolve();
}

function doWrite() {
  return writeState().catch(e => console.error('[db] save error:', e.message));
}

// Деbounce 150 мс, но не реже раза в 500 мс даже под непрерывной нагрузкой.
function save() {
  if (Date.now() - lastWrite > 500) { doWrite(); return; }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doWrite, 150);
}

// Гарантированный сброс на диск/в БД при остановке (Render шлёт SIGTERM).
export async function flushDb() {
  clearTimeout(saveTimer);
  if (pool) {
    try {
      await writeState();
    } catch (e) { console.error('[db] flush error:', e.message); }
    await pool.end().catch(() => {});
  } else {
    doWrite();
  }
}

export function getUser(id, name = 'Игрок') {
  const key = String(id);
  if (!db.users[key]) {
    db.users[key] = {
      id: key, name, created: Date.now(),
      premium_until: 0,
      hints: 3,            // стартовый подарок: 3 подсказки
      analysis_credits: 1, // и 1 бесплатный разбор — попробовать продукт
      owned: [],           // купленные ключи доступа
      rewarded_today: { day: '', count: 0 },
      stats: { bot: { w: 0, l: 0, d: 0 }, friend: { w: 0, l: 0, d: 0 } },
      rating: 1200, rating_games: 0,
      win_streak: 0, best_streak: 0,
      achievements: [], opponents: {},
      puzzles_solved: 0, puzzles_ids: [],
      lessons_done: 0, lessons_ids: [],
      bio: '', exp: '', avatar_ts: 0,
      privacy: { public: true, games: true },
      storm_best: 0, storm_runs: 0, storm_solved_total: 0,
      quest_streak: { day: '', count: 0 }, quest_best: 0,
    };
    save();
  }
  // миграция старых профилей: недостающие поля
  const u0 = db.users[key];
  if (u0.rating === undefined) { u0.rating = 1200; u0.rating_games = 0; u0.win_streak = 0; u0.best_streak = 0; u0.achievements = []; u0.opponents = {}; u0.puzzles_solved = 0; u0.puzzles_ids = []; u0.lessons_done = 0; u0.lessons_ids = []; }
  const u = db.users[key];
  if (u.bio === undefined) { u.bio = ''; u.exp = ''; u.avatar_ts = 0; u.privacy = { public: true, games: true }; }
  if (u.storm_best === undefined) { u.storm_best = 0; u.storm_runs = 0; u.storm_solved_total = 0; }
  if (!u.quest_streak) { u.quest_streak = { day: '', count: 0 }; u.quest_best = 0; }
  if (!u.privacy) u.privacy = { public: true, games: true };
  if (u.avatar_ts) setAvatarVersion(u.id, u.avatar_ts);
  if (name && name !== 'Игрок' && u.name !== name) { u.name = name; save(); }
  return u;
}

// Restricted to the one-off Telegram challenge. Only change the requested aggregates.
export function profileResetClaimed() {
  return !!db.profile_reset_receipt;
}

export async function resetProfileOnce(userId, confirmationId) {
  const key = String(userId);
  const receipt = db.profile_reset_receipt;
  if (receipt && (receipt.user !== key || receipt.confirmation !== confirmationId)) return false;
  const u = db.users[key];
  if (!u) return false;
  if (!receipt) {
    u.rating = 1200;
    u.rating_games = 0;
    u.stats = { ...u.stats, bot: { w: 0, l: 0, d: 0 }, friend: { w: 0, l: 0, d: 0 } };
    db.profile_reset_receipt = { user: key, confirmation: confirmationId };
  }
  // Await persistence before acknowledging. Retrying the same confirmation never resets again.
  await writeState();
  return true;
}

// Durable queue for an approved one-time notice, separate from gameplay snapshots.
export async function openClubNewsQueue(campaign, selectIds) {
  if (!pool) throw new Error('Persistent database unavailable');
  const ids = selectIds(db.users, db.games);
  const c = await pool.connect();
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS cc_club_news (
      campaign TEXT NOT NULL, chat_id TEXT NOT NULL, status TEXT NOT NULL,
      PRIMARY KEY (campaign, chat_id)
    )`);
    await c.query('BEGIN');
    const marker = await c.query(
      "INSERT INTO cc_club_news VALUES ($1,'!cohort','ready') ON CONFLICT DO NOTHING", [campaign]);
    if (marker.rowCount) await c.query(
      "INSERT INTO cc_club_news SELECT $1,id,'pending' FROM unnest($2::text[]) AS id ON CONFLICT DO NOTHING",
      [campaign, ids]);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }

  return {
    pending: async () => (await pool.query(
      "SELECT chat_id FROM cc_club_news WHERE campaign=$1 AND status='pending' ORDER BY chat_id", [campaign]
    )).rows.map(r => r.chat_id),
    claim: async id => (await pool.query(
      "UPDATE cc_club_news SET status='claimed' WHERE campaign=$1 AND chat_id=$2 AND status='pending'",
      [campaign, id]
    )).rowCount === 1,
    finish: (id, status) => pool.query(
      "UPDATE cc_club_news SET status=$3 WHERE campaign=$1 AND chat_id=$2 AND status='claimed'",
      [campaign, id, status]),
    summary: async () => Object.fromEntries((await pool.query(
      "SELECT status, count(*)::int AS n FROM cc_club_news WHERE campaign=$1 AND chat_id <> '!cohort' GROUP BY status",
      [campaign]
    )).rows.map(r => [r.status, r.n])),
  };
}

export const isPremium = u => u.premium_until > Date.now();

export function hasAccess(u, key) {
  if (FREE_GRANTS.includes(key)) return true; // доски и фигуры бесплатны для всех
  if (FREE_LESSON_GRANTS.includes(key)) return true;
  if (isPremium(u)) {
    if (key === 'analysis' || key === 'hints') return true;
    if (PREMIUM_GRANTS.includes(key)) return true;
  }
  if (key === 'analysis') return u.analysis_credits > 0;
  if (key === 'hints') return u.hints > 0;
  return u.owned.includes(key);
}

export function grant(userId, productId, chargeId = null, { settledTelegramPayment = false } = {}) {
  const p = settledTelegramPayment ? telegramPaidProduct(productId) : Object.hasOwn(byId, productId) ? byId[productId] : undefined;
  if (!p) return { ok: false, error: 'unknown product' };
  const u = getUser(userId);
  if (p.type === 'premium') {
    const base = Math.max(Date.now(), u.premium_until);
    u.premium_until = base + p.days * 86400_000;
  } else {
    for (const g of p.grants || []) if (!u.owned.includes(g)) u.owned.push(g);
    if (p.credit) {
      if (p.credit.analysis) u.analysis_credits += p.credit.analysis;
      if (p.credit.hints) u.hints += p.credit.hints;
    }
  }
  db.purchases.push({ user: u.id, product: productId, stars: p.stars, ts: Date.now(), charge: chargeId });
  checkAchievements(u, {});
  save();
  return { ok: true, user: u };
}

export function useHint(u) {
  if (isPremium(u)) return true;
  if (u.hints <= 0) return false;
  u.hints--; save(); return true;
}

export function addRewardedHint(u) {
  const day = new Date().toISOString().slice(0, 10);
  if (u.rewarded_today.day !== day) u.rewarded_today = { day, count: 0 };
  if (u.rewarded_today.count >= 5) return false; // не более 5 рекламных подсказок в день
  u.rewarded_today.count++; u.hints++; save(); return true;
}

export function saveGame(u, g) {
  const id = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const mode = g.mode || 'bot';
  const pc = g.player_color || 'w';
  const result = g.result;
  const win = result === pc, draw = result === 'draw';
  const rated = !!g.rated && mode !== 'local';
  let ratingDelta = 0;
  if (rated) {
    const score = scoreOf(result, pc);
    if (typeof g.rating_delta === 'number') ratingDelta = g.rating_delta;
    else {
      const opp = g.opponent?.rating ?? BOT_RATING[g.difficulty] ?? 1200;
      ratingDelta = delta(u.rating, opp, score, mode === 'friend' ? K_FRIEND : K_BOT);
    }
    u.rating = Math.max(100, u.rating + ratingDelta);
    u.rating_games = (u.rating_games || 0) + 1;
  }
  if (mode !== 'local') {
    if (win) { u.win_streak = (u.win_streak || 0) + 1; u.best_streak = Math.max(u.best_streak || 0, u.win_streak); }
    else if (!draw) u.win_streak = 0;
  }
  if (mode === 'friend' && g.opponent?.id) {
    u.opponents = u.opponents || {};
    u.opponents[g.opponent.id] = { name: g.opponent.name || 'Игрок', ts: Date.now() };
  }
  const game = {
    id, user: u.id, mode, difficulty: g.difficulty || null,
    result, player_color: pc, pgn: String(g.pgn || '').slice(0, 20000), ts: Date.now(), analyzed: false,
    rated, rating_delta: ratingDelta,
  };
  db.games[id] = game;
  const s = mode === 'friend' ? u.stats.friend : u.stats.bot;
  if (draw) s.d++; else if (win) s.w++; else s.l++;
  // ограничим историю 60 партиями на пользователя
  const mine = Object.values(db.games).filter(x => x.user === u.id).sort((a, b) => b.ts - a.ts);
  for (const old of mine.slice(60)) delete db.games[old.id];
  const fresh = checkAchievements(u, { win, mode, difficulty: g.difficulty, hintsUsed: g.hints_used || 0 });
  bumpDaily(u, 'games');
  if (win) bumpDaily(u, 'wins');
  if (win && mode === 'bot') bumpDaily(u, 'bot_wins');
  if (mode === 'friend') bumpDaily(u, 'friend_games');
  save();
  return { ...game, new_achievements: fresh };
}

// Таблица лидеров: все игроки или «друзья» (те, с кем играл) + ты.
export function leaderboard(scope, u, offset = 0) {
  const pageSize = 50;
  offset = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
  let pool = Object.values(db.users);
  if (scope === 'friends') {
    const ids = new Set([u.id, ...Object.keys(u.opponents || {})]);
    pool = pool.filter(x => ids.has(x.id));
  }
  const ranked = pool
    .filter(x => (x.rating_games || 0) > 0 || x.id === u.id)
    .sort((a, b) => b.rating - a.rating || (b.rating_games || 0) - (a.rating_games || 0)
      || String(a.id).localeCompare(String(b.id)));
  const formatRow = (x, i) => ({
    rank: i + 1, id: x.id, name: x.name, avatar: avatarUrl(x.id), rating: x.rating,
    games: (x.stats.bot.w + x.stats.bot.l + x.stats.bot.d) + (x.stats.friend.w + x.stats.friend.l + x.stats.friend.d),
    rated_games: x.rating_games || 0,
    w: x.stats.bot.w + x.stats.friend.w, l: x.stats.bot.l + x.stats.friend.l, d: x.stats.bot.d + x.stats.friend.d,
    you: x.id === u.id,
  });
  const rows = ranked.slice(offset, offset + pageSize).map((x, i) => formatRow(x, offset + i));
  const self = ranked.findIndex(x => x.id === u.id);
  return { rows, you: self < 0 ? null : formatRow(ranked[self], self),
    total: ranked.length, nextOffset: offset + pageSize < ranked.length ? offset + pageSize : null };
}

// ── Дневные счётчики (для ежедневных заданий) ────────────────
export function bumpDaily(u, metric, n = 1) {
  const d = rollDaily(u, today());
  d[metric] = (d[metric] || 0) + n;
  save();
  return d;
}

export function recordPuzzle(u, pid) {
  u.puzzles_ids = u.puzzles_ids || [];
  if (!u.puzzles_ids.includes(pid)) { u.puzzles_ids.push(pid); u.puzzles_solved = u.puzzles_ids.length; }
  const fresh = checkAchievements(u, {});
  bumpDaily(u, 'puzzles');
  // «набор дня» засчитываем один раз за задачу в рамках сегодняшнего дня
  if (isDailySetPuzzle(pid)) {
    u.daily_seen ||= { day: '', ids: [] };
    if (u.daily_seen.day !== today()) u.daily_seen = { day: today(), ids: [] };
    if (!u.daily_seen.ids.includes(pid)) { u.daily_seen.ids.push(pid); bumpDaily(u, 'daily_set'); }
  }
  save();
  return fresh;
}
export function recordLesson(u, lid) {
  u.lessons_ids = u.lessons_ids || [];
  if (!u.lessons_ids.includes(lid)) { u.lessons_ids.push(lid); u.lessons_done = u.lessons_ids.length; }
  const fresh = checkAchievements(u, {});
  bumpDaily(u, 'lessons');
  save();
  return fresh;
}

// ── Ежедневные задания ───────────────────────────────────────
export function quests(u) { const v = questView(u); save(); return v; }
export function claimQuestReward(u, id) {
  const r = claimQuest(u, id);
  if (r.ok) { checkAchievements(u, {}); save(); }
  return { ...r, user: publicUser(u), quests: questView(u) };
}

// ── «Шторм задач» ────────────────────────────────────────────
export function recordStorm(u, run) {
  const score = Math.max(0, Math.min(200, Math.round(Number(run?.score) || 0)));
  const mistakes = Math.max(0, Math.min(200, Math.round(Number(run?.mistakes) || 0)));
  const seconds = Math.max(1, Math.min(400, Math.round(Number(run?.seconds) || 0)));
  // защита от накрутки: не больше ~1 задачи в 1.5 секунды;
  // пустой раунд (0 задач) принимаем всегда — рекорд он не меняет
  if (score > Math.ceil(seconds / 1.5) + 2) return { ok: false, error: 'too fast' };
  if (score > 0 && u.storm_last && Date.now() - u.storm_last < 25000) return { ok: false, error: 'too often' };
  u.storm_last = Date.now();
  const record = score > (u.storm_best || 0);
  u.storm_best = Math.max(u.storm_best || 0, score);
  u.storm_runs = (u.storm_runs || 0) + 1;
  u.storm_solved_total = (u.storm_solved_total || 0) + score;
  bumpDaily(u, 'storm_runs');
  bumpDaily(u, 'storm_solved', score);
  const fresh = checkAchievements(u, {});
  save();
  return { ok: true, score, mistakes, record, best: u.storm_best, runs: u.storm_runs, new_achievements: fresh, user: publicUser(u) };
}

const STORM_CHALLENGE_TTL = 7 * 86400_000;
const STORM_CHALLENGE_LIMIT = 1500;
const stormChallengeView = (id, x) => ({ id, ids: x.ids, target: x.target, expires: x.expires, version: x.version });

export function createStormChallenge(user, ids, proof, now = Date.now()) {
  const entries = db.storm_challenges ||= {};
  const owner = user.id;
  const active = [];
  let activeCount = 0;
  for (const [key, x] of Object.entries(entries)) {
    if (x.expires <= now) { delete entries[key]; continue; }
    activeCount++;
    if (x.owner === owner) active.push([key, x]);
  }
  if (active.length >= 8 || activeCount >= STORM_CHALLENGE_LIMIT) return { error: 'too_many_challenges' };
  const result = verifyStormChallengeRun(ids, proof);
  if (!result || result.score < 1) return { error: 'invalid_run' };
  const id = randomBytes(18).toString('base64url');
  const x = { owner, ids, target: result.score, expires: now + STORM_CHALLENGE_TTL, version: STORM_RULES_VERSION };
  entries[id] = x;
  save();
  return { challenge: stormChallengeView(id, x) };
}

export function getStormChallenge(id, now = Date.now()) {
  if (typeof id !== 'string' || !STORM_CHALLENGE_CODE.test(id)) return null;
  const entries = db.storm_challenges;
  const x = entries && Object.hasOwn(entries, id) ? entries[id] : null;
  return x && x.expires > now && x.version === STORM_RULES_VERSION ? stormChallengeView(id, x) : null;
}

export function finishStormChallenge(id, proof) {
  const challenge = getStormChallenge(id);
  if (!challenge) return null;
  const result = verifyStormChallengeRun(challenge.ids, proof);
  if (!result) return { error: 'invalid_run' };
  return { ...result, target: challenge.target };
}

export function stormLeaderboard(u) {
  const rows = Object.values(db.users)
    .filter(x => (x.storm_best || 0) > 0 && x.privacy?.public !== false)
    .sort((a, b) => (b.storm_best || 0) - (a.storm_best || 0) || (b.storm_runs || 0) - (a.storm_runs || 0))
    .slice(0, 50)
    .map((x, i) => ({
      rank: i + 1, id: x.id, name: x.name, avatar: avatarUrl(x.id),
      best: x.storm_best || 0, runs: x.storm_runs || 0, you: u && x.id === u.id,
    }));
  const you = u ? (rows.find(r => r.you) || { rank: null, best: u.storm_best || 0, runs: u.storm_runs || 0, you: true }) : null;
  return { rows, you };
}

// Пользователь без создания записи (для аватаров и публичных данных).
export const peekUser = id => db.users[String(id)] || null;

// Ссылка на фото из initData клиента (валидируется вызывающей стороной).
export function setPhotoUrl(u, url) {
  if (u.photo_url === url) return false;
  u.photo_url = url; save(); return true;
}

export const listGames = u => Object.values(db.games).filter(g => g.user === u.id).sort((a, b) => b.ts - a.ts);
export const getGame = id => db.games[id];

export function unlockAnalysis(u, gameId) {
  const g = db.games[gameId];
  if (!g || g.user !== u.id) return { ok: false, error: 'game not found' };
  // Обучение бесплатное: партии с ботом и «вдвоём рядом» разбираются без кредитов.
  if (g.mode === 'bot' || g.mode === 'local') { g.analyzed = true; save(); return { ok: true, game: g, free: true }; }
  if (g.analyzed || isPremium(u)) { g.analyzed = true; save(); return { ok: true, game: g }; }
  if (u.analysis_credits <= 0) return { ok: false, error: 'no credits' };
  u.analysis_credits--; g.analyzed = true; save();
  return { ok: true, game: g };
}

export function publicUser(u) {
  return {
    id: u.id, name: u.name, avatar: avatarUrl(u.id),
    premium_until: u.premium_until, premium: isPremium(u),
    hints: isPremium(u) ? '∞' : u.hints,
    analysis_credits: isPremium(u) ? '∞' : u.analysis_credits,
    owned: [...new Set([...u.owned, ...FREE_GRANTS, ...(isPremium(u) ? PREMIUM_GRANTS : [])])],
    stats: u.stats,
    rating: u.rating ?? 1200, rating_games: u.rating_games || 0,
    win_streak: u.win_streak || 0, best_streak: u.best_streak || 0,
    achievements: u.achievements || [],
    puzzles_solved: u.puzzles_solved || 0, lessons_done: u.lessons_done || 0,
    bio: u.bio || '', exp: u.exp || '',
    privacy: { public: u.privacy?.public !== false, games: u.privacy?.games !== false },
    storm_best: u.storm_best || 0, storm_runs: u.storm_runs || 0,
    quest_streak: u.quest_streak?.count || 0, quest_best: u.quest_best || 0,
    created: u.created || 0,
  };
}

// ── Профиль: редактирование и публичная страница ─────────────
const EXP_LEVELS = ['новичок', 'любитель', 'клубный игрок', 'разрядник', 'кандидат в мастера', 'мастер', 'тренер'];
export const EXPERIENCE_LEVELS = EXP_LEVELS;

export function updateProfile(u, body = {}) {
  const patch = {};
  if (typeof body.bio === 'string') { u.bio = body.bio.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300); patch.bio = u.bio; }
  if (typeof body.exp === 'string') {
    const e = body.exp.trim().slice(0, 40);
    u.exp = EXP_LEVELS.includes(e) ? e : e.replace(/[<>]/g, '').slice(0, 40);
    patch.exp = u.exp;
  }
  if (body.privacy && typeof body.privacy === 'object') {
    u.privacy = {
      public: body.privacy.public !== false,
      games: body.privacy.games !== false,
    };
    patch.privacy = u.privacy;
  }
  save();
  return { ok: true, user: publicUser(u), patch };
}

// публичная карточка игрока (с учётом приватности)
export function publicProfile(id, viewer) {
  const u = peekUser(id);
  if (!u) return { ok: false, error: 'not found' };
  const mine = viewer && String(viewer.id) === String(u.id);
  if (u.privacy?.public === false && !mine) {
    return { ok: true, hidden: true, profile: { id: u.id, name: u.name, avatar: avatarUrl(u.id) } };
  }
  const base = publicUser(u);
  delete base.hints; delete base.analysis_credits; delete base.owned; delete base.privacy;
  const games = (u.privacy?.games !== false || mine)
    ? listGames(u).slice(0, 12).map(g => ({
        id: g.id, mode: g.mode, difficulty: g.difficulty, result: g.result,
        player_color: g.player_color, ts: g.ts, rated: g.rated, rating_delta: g.rating_delta,
        pgn: g.pgn, analyzed: g.analyzed,
      }))
    : null;
  return { ok: true, mine, profile: { ...base, you: mine }, games, games_hidden: games === null };
}

// ── Загруженные аватарки ─────────────────────────────────────
export async function putCustomAvatar(u, dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return { ok: false, error: 'bad image' };
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > 300000) return { ok: false, error: 'image too large' };
  const id = String(u.id), ts = Date.now();
  if (pool) {
    await pool.query(
      'INSERT INTO cc_media (id, mime, data, ts) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET mime=$2, data=$3, ts=$4',
      [id, m[1], m[2], ts]
    );
  } else {
    media[id] = { mime: m[1], data: m[2], ts };
    fs.mkdirSync(ROOT, { recursive: true });
    fs.writeFileSync(MEDIA_FILE, JSON.stringify(media));
  }
  mediaCache.set(id, { buf, mime: m[1], ts });
  u.avatar_ts = ts;
  setAvatarVersion(id, ts);
  save();
  return { ok: true, avatar: avatarUrl(id) };
}

export async function dropCustomAvatar(u) {
  const id = String(u.id);
  if (pool) await pool.query('DELETE FROM cc_media WHERE id = $1', [id]);
  else { delete media[id]; fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(MEDIA_FILE, JSON.stringify(media)); }
  mediaCache.delete(id);
  u.avatar_ts = 0;
  setAvatarVersion(id, null);
  save();
  return { ok: true };
}

export async function getCustomAvatar(id) {
  const key = String(id);
  const u = peekUser(key);
  if (!u?.avatar_ts) return null;
  const hit = mediaCache.get(key);
  if (hit && hit.ts === u.avatar_ts) return hit;
  let row = null;
  if (pool) {
    const r = await pool.query('SELECT mime, data, ts FROM cc_media WHERE id = $1', [key]);
    row = r.rows[0] || null;
  } else row = media[key] || null;
  if (!row) return null;
  const out = { buf: Buffer.from(row.data, 'base64'), mime: row.mime, ts: Number(row.ts) };
  mediaCache.set(key, out);
  if (mediaCache.size > 300) {
    const oldest = [...mediaCache.keys()].slice(0, 100);
    for (const k of oldest) mediaCache.delete(k);
  }
  return out;
}

// ── Турниры ──────────────────────────────────────────────────────────
export function putTournament(t) {
  db.tournaments ||= {};
  db.tournaments[t.id] = t;
  // история ограничена: 60 последних турниров
  const keys = Object.keys(db.tournaments);
  if (keys.length > 60) {
    const old = keys.map(k => db.tournaments[k]).sort((a, b) => a.created - b.created).slice(0, keys.length - 60);
    for (const o of old) delete db.tournaments[o.id];
  }
  save();
  return t;
}
export function getTournament(id) { return db.tournaments?.[String(id || '').toUpperCase()] || null; }
export function allTournaments() { return Object.values(db.tournaments || {}); }
