// Шахматный Клуб — сервер: статика мини-аппа, REST API, WebSocket-комнаты, бот.
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { CATALOG, byId } from './catalog.js';
import { LESSONS } from '../public/js/data-lessons.js';
import { ACHIEVEMENTS } from './achievements.js';
import { delta, scoreOf, K_FRIEND } from './rating.js';
import * as db from './db.js';
import { verifyInitData, createStarsInvoice, BOT_TOKEN, DEMO_MODE } from './telegram.js';
import { getAvatar, checkAvatarSig, fallbackAvatar, isSafePhotoUrl, invalidateAvatar } from './avatars.js';
import { startBot } from './bot.js';
import { RoomManager } from './rooms.js';
import { TournamentManager } from './tournaments.js';

await db.initDb();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const app = express();
app.use(express.json({ limit: '600kb' })); // аватарка приходит как data URL
app.disable('x-powered-by');

// --- аватары: публичный, но подписанный HMAC URL (картинки не могут слать заголовки авторизации) ---
app.get('/avatar/:id', async (req, res) => {
  const id = String(req.params.id).slice(0, 64);
  if (!checkAvatarSig(id, req.query.s)) return res.status(403).end();
  try {
    const u = db.peekUser(id);
    const custom = await db.getCustomAvatar(id); // своя аватарка важнее телеграмной
    const { buf, mime } = custom || await getAvatar(id, u?.name || '?', u?.photo_url || null);
    res.set('Content-Type', mime);
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch {
    const { buf, mime } = fallbackAvatar('?');
    res.set('Content-Type', mime).send(buf);
  }
});

// --- авторизация: initData из Telegram или демо-идентификатор ---
app.use('/api', (req, res, next) => {
  const initData = req.get('x-tg-init-data');
  const tgUser = verifyInitData(initData);
  if (tgUser) {
    req.user = db.getUser(tgUser.id, [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' '));
    req.tgUser = tgUser;
  } else if (DEMO_MODE) {
    const demoId = String(req.get('x-demo-id') || '').slice(0, 64);
    if (!demoId) return res.status(401).json({ error: 'no identity' });
    req.user = db.getUser('demo-' + demoId, req.get('x-demo-name') ? decodeURIComponent(req.get('x-demo-name')).slice(0, 40) : 'Гость');
  } else {
    return res.status(401).json({ error: 'invalid initData' });
  }
  next();
});

app.get('/api/config', (req, res) => {
  res.json({
    demoMode: DEMO_MODE,
    botUsername: process.env.BOT_USERNAME || null,
    appShortName: process.env.APP_SHORT_NAME || null,
    adsgram: {
      interstitial: process.env.ADSGRAM_INTERSTITIAL_ID || null,
      rewarded: process.env.ADSGRAM_REWARDED_ID || null,
    },
    catalog: CATALOG,
    achievements: ACHIEVEMENTS,
    experience: db.EXPERIENCE_LEVELS,
    freeCosmetics: true,
    support: process.env.SUPPORT_USERNAME || null,
  });
});

// Detailed lesson history belongs to the current authenticated player's private view.
const lessonIds = new Set(LESSONS.map(lesson => lesson.id));
const ownLessonProgress = u => ({ ...db.publicUser(u),
  lesson_ids: [...new Set((u.lessons_ids || []).filter(id => lessonIds.has(id)))],
});
app.get('/api/me', (req, res) => res.json({ user: ownLessonProgress(req.user) }));

// Клиент присылает photo_url из initData — так аватар виден даже у тех,
// чьи фото скрыты настройками приватности от ботов.
app.post('/api/me/photo', (req, res) => {
  const url = String(req.body?.url || '').slice(0, 500);
  if (!url) { // фото в Telegram убрали — чистим кэш и ссылку
    if (db.setPhotoUrl(req.user, null)) invalidateAvatar(req.user.id);
    return res.json({ ok: true, cleared: true });
  }
  if (!isSafePhotoUrl(url)) return res.status(400).json({ error: 'bad photo url' });
  if (db.setPhotoUrl(req.user, url)) invalidateAvatar(req.user.id);
  res.json({ ok: true });
});

// Создать инвойс Stars. Покупка активируется ботом по successful_payment.
app.post('/api/invoice', async (req, res) => {
  const p = byId[req.body?.product];
  if (!p) return res.status(400).json({ error: 'unknown product' });
  if (!BOT_TOKEN) return res.status(400).json({ error: 'payments unavailable in demo', demo: true });
  try {
    const url = await createStarsInvoice({
      title: p.title, description: p.desc, stars: p.stars,
      payload: `${p.id}:${req.user.id}`,
    });
    res.json({ url });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// Демо-покупка (только когда нет BOT_TOKEN / DEMO_MODE=1) — чтобы всё
// можно было протестировать без Telegram. В продакшене недоступна.
app.post('/api/demo-purchase', (req, res) => {
  if (!DEMO_MODE) return res.status(403).json({ error: 'disabled' });
  const r = db.grant(req.user.id, req.body?.product, 'demo');
  if (!r.ok) return res.status(400).json(r);
  res.json({ user: db.publicUser(r.user) });
});

app.post('/api/hints/use', (req, res) => {
  res.json({ ok: db.useHint(req.user), user: db.publicUser(req.user) });
});

// Награда за просмотр rewarded-рекламы (до 5 в день).
app.post('/api/hints/reward', (req, res) => {
  res.json({ ok: db.addRewardedHint(req.user), user: db.publicUser(req.user) });
});

app.post('/api/games', (req, res) => {
  const g = db.saveGame(req.user, req.body || {});
  res.json({ game: g });
});
app.get('/api/games', (req, res) => res.json({ games: db.listGames(req.user) }));

// Таблица лидеров: ?scope=all (по умолчанию) или friends
app.get('/api/leaderboard', (req, res) => {
  const scope = req.query.scope === 'friends' ? 'friends' : 'all';
  res.json(db.leaderboard(scope, req.user, Number(req.query.offset ?? 0)));
});

// Прогресс обучения/задач — для достижений
app.post('/api/puzzles/solved', (req, res) => {
  const fresh = db.recordPuzzle(req.user, String(req.body?.id || '').slice(0, 20));
  res.json({ ok: true, new_achievements: fresh, user: db.publicUser(req.user) });
});
app.post('/api/lessons/done', (req, res) => {
  const fresh = db.recordLesson(req.user, String(req.body?.id || '').slice(0, 20));
  res.json({ ok: true, new_achievements: fresh, user: ownLessonProgress(req.user) });
});

app.post('/api/analysis/unlock', (req, res) => {
  const r = db.unlockAnalysis(req.user, req.body?.gameId);
  res.json({ ...r, user: db.publicUser(req.user) });
});

// Турниры: список моих (создать/играть — по WebSocket)
app.get('/api/tournaments', (req, res) => res.json({ items: tours.summaries(req.user.id) }));

// --- Ежедневные задания ---
app.get('/api/quests', (req, res) => res.json(db.quests(req.user)));
app.post('/api/quests/claim', (req, res) => {
  const r = db.claimQuestReward(req.user, String(req.body?.id || '').slice(0, 20));
  if (!r.ok) return res.status(400).json({ error: r.error });
  res.json(r);
});

// --- «Шторм задач» ---
app.post('/api/storm', (req, res) => {
  const r = db.recordStorm(req.user, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.error });
  res.json(r);
});
// Bound the replay-validation work across both challenge write routes.
let challengeWindow = 0, challengeWrites = 0;
const challengeWritesByProfile = new Map();
function limitChallengeWrites(req, res, next) {
  const now = Date.now();
  if (now - challengeWindow >= 60000) {
    challengeWindow = now; challengeWrites = 0; challengeWritesByProfile.clear();
  }
  const id = req.user.id;
  const count = challengeWritesByProfile.get(id) || 0;
  if (count >= 8 || challengeWrites >= 120) {
    return res.set('Retry-After', String(Math.max(1, Math.ceil((challengeWindow + 60000 - now) / 1000))))
      .status(429).json({ error: 'too_many_challenge_requests' });
  }
  challengeWrites++;
  challengeWritesByProfile.set(id, count + 1);
  next();
}
app.post('/api/storm/challenges', limitChallengeWrites, (req, res) => {
  const result = db.createStormChallenge(req.user, req.body?.ids, req.body?.proof);
  return result.error ? res.status(result.error === 'too_many_challenges' ? 429 : 400).json(result) : res.status(201).json(result);
});
app.get('/api/storm/challenges/:id', (req, res) => {
  const challenge = db.getStormChallenge(req.params.id);
  res.set('Cache-Control', 'no-store');
  return challenge ? res.json({ challenge }) : res.status(404).json({ error: 'challenge_unavailable' });
});
app.post('/api/storm/challenges/:id/finish', limitChallengeWrites, (req, res) => {
  const result = db.finishStormChallenge(req.params.id, req.body);
  return !result ? res.status(404).json({ error: 'challenge_unavailable' }) :
    result.error ? res.status(400).json(result) : res.json(result);
});
app.get('/api/storm/leaderboard', (req, res) => res.json(db.stormLeaderboard(req.user)));

// --- Профили ---
app.get('/api/profile/:id', (req, res) => {
  const r = db.publicProfile(String(req.params.id).slice(0, 64), req.user);
  if (!r.ok) return res.status(404).json({ error: r.error });
  res.json(r);
});
app.post('/api/profile', async (req, res) => {
  const body = req.body || {};
  const r = db.updateProfile(req.user, body);
  if (typeof body.avatar === 'string' && body.avatar) {
    const a = await db.putCustomAvatar(req.user, body.avatar);
    if (!a.ok) return res.status(400).json({ error: a.error });
  } else if (body.avatar === null) {
    await db.dropCustomAvatar(req.user);
    invalidateAvatar(req.user.id);
  }
  res.json({ ok: true, user: db.publicUser(req.user) });
});

app.get('/healthz', (req, res) => res.send('ok'));

// --- статика мини-аппа ---
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir, {
  maxAge: '1h',
  index: 'index.html',
  setHeaders(res, filename) {
    // Telegram WebView: HTML, CSS and JS must revalidate together after deploy.
    if (/\.(?:html|css|m?js)$/i.test(filename)) res.set('Cache-Control', 'no-cache');
  },
}));
app.get('*', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(publicDir, 'index.html'), { cacheControl: false }));

const server = http.createServer(app);

// --- WebSocket комнаты ---
const wss = new WebSocketServer({ server, path: '/ws' });
let tours = null;
const rooms = new RoomManager(({ code, meta, pgn, result, reason, rated, players }) => {
  try { tours?.onRoomEnd({ code, meta, result, reason }); } catch (e) { console.error('[tours]', e); }
  // сохраняем завершённую партию обоим реальным пользователям + Elo (zero-sum)
  const uw = players.w?.id ? db.getUser(players.w.id, players.w.name) : null;
  const ub = players.b?.id ? db.getUser(players.b.id, players.b.name) : null;
  const dW = rated && uw && ub ? delta(uw.rating, ub.rating, scoreOf(result, 'w'), K_FRIEND) : 0;
  for (const c of ['w', 'b']) {
    const p = players[c]; const u = c === 'w' ? uw : ub;
    if (p?.id && u) {
      const opp = c === 'w' ? players.b : players.w;
      db.saveGame(u, {
        mode: 'friend', result, player_color: c, pgn, rated,
        rating_delta: rated ? (c === 'w' ? dW : -dW) : 0,
        opponent: opp?.id ? { id: opp.id, name: opp.name } : null,
      });
    }
  }
});
tours = new TournamentManager(rooms);
rooms.tournaments = tours;
wss.on('connection', ws => rooms.attach(ws));
// RoomManager owns the heartbeat for all attached sockets. A second timer can
// see isAlive=false before a pong arrives and close a healthy connection.

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[server] Шахматный Клуб на http://0.0.0.0:${PORT} (demo=${DEMO_MODE})`);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    console.log(`[server] ${sig} — сохраняю данные и выключаюсь`);
    await db.flushDb();
    process.exit(0);
  });
}

startBot();
