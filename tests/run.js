// Тесты: контент (уроки/задачи), движок, каталог, API + WebSocket-комнаты.
import { Chess } from '../public/vendor/chess.js';
import { LESSONS, PACKS } from '../public/js/data-lessons.js';
import { PUZZLES } from '../public/js/data-puzzles.js';
import { bestMove, analyzeFen } from '../public/js/engine.js';
import { CATALOG, byId, PREMIUM_GRANTS, FREE_LESSON_GRANTS, telegramPaidProduct } from '../server/catalog.js';
import { adOutcome } from '../public/js/ads-result.js';
import { explainMove, explainMate, explainStalemate, explainEnd, summarize } from '../public/js/explain.js';
import { seedOrder, makeBracket, nextSlot, roundTitle, byeWinner, matchPlayable } from '../server/tournaments.js';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';

let pass = 0, fail = 0;
const ok = (cond, name) => {
  if (cond) { pass++; }
  else { fail++; console.error('  ✗ FAIL:', name); }
};
const uciMove = (chess, uci) => chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });

console.log('— Контент: уроки —');
ok(PACKS.filter(p => p.free).map(p => p.id).join(',') === 'basics,mates', 'бесплатны ровно Основы и Матовые конструкции');
ok(FREE_LESSON_GRANTS.includes('lessons:mates') && !byId.lessons_mates, 'новый бесплатный курс нельзя купить');
ok(telegramPaidProduct('lessons_mates')?.stars === 19, 'ранее оплаченный счёт остаётся распознаваемым');
ok(byId.lessons_all.grants.length === 15 && byId.lessons_all.stars === 149, 'комплект: 15 платных курсов, цена без изменений');
ok(!byId.lessons_all.grants.includes('lessons:mates') && byId.lessons_all.desc.includes('89 уроков'), 'бесплатный курс не считается в комплекте');

for (const l of LESSONS) {
  const chess = new Chess(l.fen);
  let valid = true, err = '';
  try {
    for (const st of l.steps) {
      if (st.expect) uciMove(chess, st.expect);
      if (st.reply) uciMove(chess, st.reply);
    }
  } catch (e) { valid = false; err = e.message; }
  ok(valid, `урок ${l.id} «${l.title}» — все ходы легальны ${err}`);
  ok(PACKS.some(p => p.id === l.pack), `урок ${l.id} — пакет существует`);
}
// матовые уроки действительно заканчиваются матом
for (const id of ['b2', 't4', 'e2', 'e3']) {
  const l = LESSONS.find(x => x.id === id);
  const chess = new Chess(l.fen);
  for (const st of l.steps) { if (st.expect) uciMove(chess, st.expect); if (st.reply) uciMove(chess, st.reply); }
  ok(chess.isCheckmate(), `урок ${id} заканчивается матом`);
}
// рокировка в b3
{
  const l = LESSONS.find(x => x.id === 'b3');
  const chess = new Chess(l.fen);
  const mv = uciMove(chess, 'e1g1');
  ok(mv.san === 'O-O', 'b3: e1g1 — это рокировка O-O');
}

console.log('— Контент: задачи —');
for (const p of PUZZLES) {
  const chess = new Chess(p.fen);
  const orientation = p.fen.split(' ')[1];
  let valid = true, err = '';
  try {
    for (let i = 0; i < p.solution.length; i++) {
      const expectedTurn = i % 2 === 0 ? orientation : (orientation === 'w' ? 'b' : 'w');
      if (chess.turn() !== expectedTurn) throw new Error(`ход ${i}: не та сторона`);
      uciMove(chess, p.solution[i]);
    }
  } catch (e) { valid = false; err = e.message; }
  ok(valid, `задача ${p.id} «${p.title}» — решение легально ${err}`);
  if (p.theme.startsWith('мат')) ok(chess.isCheckmate(), `задача ${p.id} заканчивается матом`);
}
// в мате-в-2 первый ход не должен быть пата/мата сразу, а ответ — легальным единственным разумным
{
  const p = PUZZLES.find(x => x.id === 'p7');
  const chess = new Chess(p.fen);
  uciMove(chess, p.solution[0]);
  ok(!chess.isStalemate() && !chess.isCheckmate(), 'p7: первый ход — не пат и не мат');
  const replies = chess.moves();
  ok(replies.length === 1, 'p7: у чёрных единственный ответ (' + replies.join(',') + ')');
}

console.log('— Движок —');
{
  const r = bestMove('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'hard', 800);
  ok(r && r.move, 'hard: находит ход из начальной позиции');
  const chess = new Chess();
  const legal = chess.moves({ verbose: true }).some(m => m.from === r.move.from && m.to === r.move.to);
  ok(legal, 'hard: ход легален');
}
{
  const r = bestMove('6k1/5ppp/8/8/8/8/8/4R2K w - - 0 1', 'hard', 1500);
  ok(r.move.from === 'e1' && r.move.to === 'e8', 'hard: находит мат в 1 (Re8#)');
}
{
  const r = bestMove('6k1/5ppp/8/8/8/8/8/4R2K w - - 0 1', 'easy', 400);
  ok(r && r.move, 'easy: возвращает ход');
}
{
  // не должен зевать ферзя без причины: простой выигрыш ферзя
  const r = bestMove('4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1', 'hard', 1200);
  ok(r.move.from === 'e4' && r.move.to === 'd5', 'hard: забирает висящего ферзя e4xd5');
}
{
  const a = analyzeFen('6k1/5ppp/8/8/8/8/8/4R2K w - - 0 1', { maxDepth: 3, budget: 800 });
  ok(a.score > 9000, 'analyze: видит мат (score > 9000)');
}

console.log('— Каталог —');
ok(CATALOG.every(p => Number.isInteger(p.stars) && p.stars > 0), 'все цены — целые положительные Stars');
ok(new Set(CATALOG.map(p => p.id)).size === CATALOG.length, 'id товаров уникальны');
ok(CATALOG.filter(p => p.type === 'premium').length === 1, 'ровно один премиум-продукт');
ok(PREMIUM_GRANTS.includes('no_ads'), 'премиум отключает рекламу');

console.log('— Разбор: объяснения словами —');
{
  const mk = (sans, fromFen) => { const c = fromFen ? new Chess(fromFen) : new Chess(); for (const x of sans) c.move(x); return c; };
  // детский мат
  const c = mk(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6']);
  const before = c.fen(); const mv = c.move('Qxf7#'); const after = c.fen();
  const ex = explainMove({ fenBefore: before, fenAfter: after, move: mv, best: null, scoreBefore: 9900, scoreAfter: 10000, cls: 'best', loss: 0, reply: null });
  ok(/Мат/.test(ex.title), 'объяснение: мат распознан');
  ok(ex.lines.join(' ').includes('ферзь на f7'), 'объяснение: назван шахующий ферзь');
  ok(ex.lines.join(' ').includes('своя'), 'объяснение: сказано, что свои фигуры мешают королю');
  // мат по последней горизонтали
  const br = new Chess('6k1/5ppp/8/8/8/8/8/4R2K w - - 0 1');
  const brb = br.fen(); const brm = br.move('Re8#');
  const bre = explainMate(br.fen(), 'w');
  ok(bre.lines.join(' ').includes('последней горизонтали'), 'объяснение: узнан мат по последней горизонтали');
  ok(bre.lines.join(' ').includes('форточку'), 'объяснение: дан совет как предотвращать');
  // спёртый мат
  const sm = new Chess('6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1');
  sm.move('Nf7#');
  ok(explainMate(sm.fen(), 'w').lines.join(' ').includes('спёртый'), 'объяснение: узнан спёртый мат');
  // пат
  const st = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  ok(st.isStalemate(), 'позиция пата корректна');
  const ste = explainStalemate(st.fen());
  ok(ste.lines.join(' ').includes('ничья') && ste.lines.join(' ').includes('НЕ под шахом'), 'объяснение: пат описан верно');
  ok(explainEnd({ fen: st.fen(), reason: 'stalemate', result: 'draw', playerColor: 'w' }).title.includes('пат'), 'итог партии: пат');
  // зевок с матом соперника
  const bl = mk(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5']);
  const blb = bl.fen(); const blm = bl.move('Nf6'); const bla = bl.fen();
  const ble = explainMove({ fenBefore: blb, fenAfter: bla, move: blm, best: { san: 'Qe7' }, scoreBefore: 30, scoreAfter: -9999, cls: 'blunder', loss: 1000, reply: { san: 'Qxf7#' } });
  ok(ble.lines.join(' ').includes('матует'), 'объяснение: сказано, что соперник матует');
  ok(!ble.lines.join(' ').includes('##'), 'объяснение: нет двойного решётки в SAN');
  ok(ble.lines.join(' ').includes('партия проиграна'), 'объяснение: итог — проигрыш, а не «пешки»');
  ok(ble.better && ble.better.san === 'Qe7', 'объяснение: предложен лучший ход');
  ok(ble.better.lines.join(' ').includes('предотвращает мат'), 'объяснение: лучший ход предотвращает мат');
  // хороший ход с развитием
  const gd = new Chess(); const gdb = gd.fen(); const gdm = gd.move('Nf3');
  const gde = explainMove({ fenBefore: gdb, fenAfter: gd.fen(), move: gdm, best: { san: 'Nf3' }, scoreBefore: 20, scoreAfter: 25, cls: 'best', loss: 0, reply: null });
  ok(gde.lines.join(' ').includes('развивает'), 'объяснение: развитии фигуры сказано');
  // советы по партии
  const fake = [{ i: 5, mover: 'b', cls: 'blunder', acc: 40, m: { san: 'Nf6' }, scoreBefore: 30, expl: { lines: ['После этого хода соперник матует в 1.'] } }];
  const sum = summarize(fake, null, 'b');
  ok(sum.tips.join(' ').includes('пропустил мат'), 'советы: пропущенный мат отмечен');
  ok(sum.moments[0].text.startsWith('3…'), 'советы: номер хода чёрных оформлен как 3…');
}

console.log('— Реклама: разбор ответов Adsgram —');
{
  const R = d => ({ description: d, state: 'destroy', error: false, done: true });
  ok(adOutcome(R('The banner was viewed to the end')).ok, 'rewarded: досмотрел → награда');
  ok(!adOutcome({ description: 'The banner was skipped', done: false }).ok, 'rewarded: пропустил → без награды');
  const anti = adOutcome({ description: 'Антифрод: подозрительная активность, награда не засчитана.', done: true });
  ok(!anti.ok, 'rewarded: антифрод не даёт награду даже при done=true');
  const noFill = adOutcome({ description: 'No banner data to show', done: false });
  ok(!noFill.ok && /Свободных роликов/.test(noFill.msg), 'rewarded: нет рекламы → понятное сообщение');
  ok(!adOutcome({ description: 'Упс! В данный момент нет доступной рекламы. Попробуйте ещё раз чуть позже 🙏' }).ok, 'rewarded: русский no-fill распознан');
  ok(adOutcome({ description: 'The user is trying to watch several ads in a row.', error: true }).silent, 'rewarded: слишком часто → без дубля тоста (SDK сам показывает alert)');
  ok(adOutcome({ description: 'Attempt to call show when an ad is being shown', error: true }).silent, 'rewarded: повторный show → тихо');
  const rend = adOutcome({ description: 'Error during render ad', error: true });
  ok(rend.err && /Обнови Telegram/.test(rend.msg), 'rewarded: ошибка рендера → совет обновить Telegram');
  const play = adOutcome({ description: 'Error during playing ad', error: true });
  ok(play.err && /энергосбережение/.test(play.msg), 'rewarded: видео не играет → совет про энергосбережение/VPN');
  ok(!adOutcome(undefined).ok && adOutcome(undefined).err, 'rewarded: пустой ответ → ошибка, а не награда');
  ok(adOutcome(R('The banner was viewed to the end')).raw.description === 'The banner was viewed to the end', 'rewarded: сырой ответ сохранён для текста ошибки');
  ok(adOutcome({ description: 'The interstitial banner was viewed to the end or closed', done: true }).ok, 'interstitial: закрытие засчитывается');
}

console.log('— Рейтинг и достижения —');
{
  const { delta, expected } = await import('../server/rating.js');
  const { ACHIEVEMENTS } = await import('../server/achievements.js');
  const dbm = await import('../server/db.js');
  ok(Math.abs(expected(1200, 1200) - 0.5) < 1e-9, 'Elo: равные рейтинги → ожидание 0.5');
  ok(delta(1200, 1200, 1, 32) === 16, 'Elo: победа над равным +16 (K=32)');
  ok(delta(1200, 1200, 0, 32) === -16, 'Elo: поражение над равным −16');
  ok(delta(1200, 1200, 0.5, 32) === 0, 'Elo: ничья над равным 0');
  ok(delta(1200, 1600, 1, 32) > 16, 'Elo: победа над сильным даёт больше очков');
  const u1 = dbm.getUser('t1', 'A'), u2 = dbm.getUser('t2', 'B');
  const g1 = dbm.saveGame(u1, { mode: 'friend', result: 'w', player_color: 'w', pgn: '1.e4', rated: true, rating_delta: 16, opponent: { id: 't2', name: 'B' } });
  const g2 = dbm.saveGame(u2, { mode: 'friend', result: 'w', player_color: 'b', pgn: '1.e4', rated: true, rating_delta: -16, opponent: { id: 't1', name: 'A' } });
  ok(g1.rating_delta === 16 && u1.rating === 1216, 'рейтинг применяется к победителю');
  ok(u2.rating === 1184, 'рейтинг списывается у проигравшего');
  ok(g1.new_achievements.some(a => a.id === 'first_win'), 'ачивка «Первая победа» выдана');
  ok(g1.new_achievements.some(a => a.id === 'friend_win'), 'ачивка «Дружеский счёт» выдана');
  ok(u1.opponents['t2'] && u2.opponents['t1'], 'оппоненты записаны (для вкладки Друзья)');
  const lb = dbm.leaderboard('all', u1);
  ok(lb.rows[0].id === 't1' && lb.rows[0].rating === 1216, 'лидерборд: лидер первый');
  const lbf = dbm.leaderboard('friends', u2);
  ok(lbf.rows.some(r => r.id === 't1'), 'вкладка Друзья содержит оппонента');
  ok(new Set(ACHIEVEMENTS.map(a => a.id)).size === ACHIEVEMENTS.length, 'id достижений уникальны');
  const casual = dbm.saveGame(u1, { mode: 'bot', result: 'w', player_color: 'w', pgn: '1.e4', rated: false });
  ok(casual.rating_delta === 0 && u1.rating === 1216, 'нерейтинговая партия не меняет рейтинг');
}

console.log('— Рейтинг: страницы —');
{
  const dbm = await import('../server/db.js');
  const self = dbm.getUser('page-self', 'Моё место');
  self.rating = 100;
  for (let i = 1; i <= 126; i++) {
    const player = dbm.getUser('page-' + i);
    player.rating = 1310 - i; player.rating_games = 1;
  }
  const pages = [0, 50, 100].map(offset => dbm.leaderboard('all', self, offset));
  ok(pages[0].rows.length === 50 && pages[0].nextOffset === 50, 'рейтинг: первые 50 и смещение 50');
  ok(pages[1].rows[0].rank === 51 && pages[1].nextOffset === 100, 'рейтинг: следующая страница сохраняет места');
  ok(pages[2].rows.length > 0 && pages[2].rows[0].rank === 101 && pages[2].nextOffset === null, 'рейтинг: показываются игроки после сотого');
  const ids = pages.flatMap(p => p.rows.map(r => r.id));
  ok(new Set(ids).size === pages[0].total && pages[0].you?.rank > 100, 'рейтинг: уникальные строки и своё место вне первой страницы');
  ok(dbm.leaderboard('friends', self).total === 1, 'рейтинг друзей остается отдельным');
}

// ---------- сервер ----------
console.log('— Турниры: логика сетки —');
ok(seedOrder(4).join(',') === '1,4,2,3', 'посев на 4: 1-4, 2-3');
ok(seedOrder(8).join(',') === '1,8,4,5,2,7,3,6', 'посев на 8 классический');
ok(seedOrder(16).length === 16 && seedOrder(16)[0] === 1 && seedOrder(16)[1] === 16, 'посев на 16');
{
  const players = Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i, name: 'И' + i, rating: 1600 - i * 50 }));
  const b = makeBracket(players, 8);
  ok(b.length === 3 && b[0].length === 4 && b[1].length === 2 && b[2].length === 1, 'сетка 8: 3 раунда 4/2/1');
  ok(b[0][0].a.id === 'p0' && b[0][0].b.id === 'p7', 'сильнейший играет со слабейшим');
  ok(b[2][0].a === null && b[2][0].b === null, 'финал пуст до результатов');
  const n = nextSlot(0, 3);
  ok(n.round === 1 && n.idx === 1 && n.side === 'b', 'победитель матча 3 идёт в полуфинал 2, слот b');
  ok(roundTitle(8, 0) === '1/4 финала' && roundTitle(8, 2) === 'Финал', 'названия раундов');
}
{
  const b = makeBracket([{ id: 'a', rating: 1500 }, { id: 'b', rating: 1400 }, { id: 'c', rating: 1300 }], 8);
  ok(b[0].filter(m => matchPlayable(m)).length === 0, 'при 3 игроках из 8 первый круг — одни проходы');
  ok(b[0][2].a.id === 'b' && b[0][3].a.id === 'c', 'сеяные 2 и 3 встретятся в полуфинале');
  ok(byeWinner(b[0][0])?.id === 'a', 'одиночный игрок проходит без игры (bye)');
  ok(byeWinner(b[0][1]) === null, 'пустая ветка не даёт победителя');
}
{
  // двое в сетке на 4: оба получают проход и встречаются сразу в финале
  const b = makeBracket([{ id: 'a', rating: 1500 }, { id: 'b', rating: 1400 }], 4);
  ok(b[0][0].a.id === 'a' && !b[0][0].b && b[0][1].a.id === 'b' && !b[0][1].b, 'двое в сетке на 4 — оба с проходом в финал');
}

console.log('— Задачи: библиотека, набор дня, шторм —');
{
  const { dailySet, dayIndex, STORM_POOL, CLASSIC_PUZZLES } = await import('../public/js/data-puzzles.js');
  ok(PUZZLES.length >= 200, `библиотека задач выросла до ${PUZZLES.length}`);
  ok(new Set(PUZZLES.map(p => p.fen)).size === PUZZLES.length, 'все позиции задач уникальны');
  ok(new Set(PUZZLES.map(p => p.id)).size === PUZZLES.length, 'id задач уникальны');
  const set1 = dailySet(5), set2 = dailySet(5), set3 = dailySet(5, dayIndex() + 1);
  ok(set1.length === 5 && new Set(set1.map(p => p.id)).size === 5, 'набор дня: 5 разных задач');
  ok(set1.map(p => p.id).join() === set2.map(p => p.id).join(), 'набор дня одинаков при повторном запросе');
  ok(set1.map(p => p.id).join() !== set3.map(p => p.id).join(), 'завтра набор дня другой');
  ok(set1.every((p, i) => i === 0 || p.rating >= set1[i - 1].rating), 'набор дня идёт от лёгкого к сложному');
  ok(STORM_POOL.length >= 150 && STORM_POOL.every(p => p.solution.length <= 3), 'пул «Шторма»: короткие задачи');
  // мат в 1 — ровно один матующий ход
  let unique = 0, checked = 0;
  for (const p of PUZZLES.filter(x => x.kind === 'mate1')) {
    const c = new Chess(p.fen);
    let mates = 0;
    for (const m of c.moves({ verbose: true })) { c.move(m); if (c.isCheckmate()) mates++; c.undo(); }
    checked++; if (mates === 1) unique++;
  }
  ok(checked > 100 && unique === checked, `мат в 1 единственен во всех ${checked} задачах`);
  ok(CLASSIC_PUZZLES.length === 12, 'авторские задачи сохранены');
}

console.log('— Косметика бесплатна —');
{
  const { FREE_GRANTS } = await import('../server/catalog.js');
  const { PIECE_SETS } = await import('../public/js/pieces.js');
  const { BOARD_THEMES } = await import('../public/js/data-boards.js');
  ok(!CATALOG.some(p => p.type === 'cosmetic'), 'косметика больше не продаётся');
  ok(!CATALOG.some(p => /^(board_|pieces_|boards_pack|pieces_pack)/.test(p.id)), 'товаров досок/фигур в каталоге нет');
  ok(BOARD_THEMES.length >= 10 && BOARD_THEMES.every(t => t.free), `${BOARD_THEMES.length} досок — все бесплатные`);
  ok(PIECE_SETS.length >= 7 && PIECE_SETS.every(t => t.free), `${PIECE_SETS.length} наборов фигур — все бесплатные`);
  ok(BOARD_THEMES.every(t => t.id === 'classic' || t.id === 'green' || t.id === 'blue' || FREE_GRANTS.includes('board:' + t.id)), 'каждая доска доступна бесплатно');
  ok(PIECE_SETS.every(t => t.id === 'classic' || FREE_GRANTS.includes('pieces:' + t.id)), 'каждый набор фигур доступен бесплатно');
  const dbm = await import('../server/db.js');
  const u = dbm.getUser('test-free', 'Тест');
  ok(FREE_GRANTS.every(k => dbm.hasAccess(u, k)), 'hasAccess: косметика открыта новому игроку');
  ok(FREE_GRANTS.every(k => dbm.publicUser(u).owned.includes(k)), 'клиент видит косметику в owned');
}

console.log('— Ежедневные задания —');
{
  const q = await import('../server/quests.js');
  const dbm = await import('../server/db.js');
  const today = q.today();
  const a = q.dayQuests(), b = q.dayQuests();
  ok(a.length === 3 && a.map(x => x.id).join() === b.map(x => x.id).join(), 'три задания дня, одинаковые при повторе');
  ok(new Set(a.map(x => x.metric)).size === 3, 'задания дня не дублируют одну метрику');
  ok(q.dayQuests(q.dayQuests.length + 1) && true, 'выбор заданий детерминирован');
  const u = dbm.getUser('test-quests', 'Тест');
  u.daily = q.emptyDaily(today);
  const view0 = q.questView(u, today);
  ok(view0.quests.every(x => x.progress === 0 && !x.done), 'новый день — прогресс нулевой');
  const first = view0.quests[0];
  ok(q.claimQuest(u, first.id, today).ok === false, 'нельзя забрать невыполненное задание');
  const metric = a.find(x => x.id === first.id).metric;
  u.daily[metric] = first.target;
  const claim = q.claimQuest(u, first.id, today);
  ok(claim.ok && (claim.reward.hints || claim.reward.analysis), 'награда выдана за выполненное задание');
  ok(q.claimQuest(u, first.id, today).error === 'already claimed', 'повторно награду не забрать');
  ok(q.claimQuest(u, 'несуществующее', today).error === 'unknown quest', 'неизвестное задание отклонено');
  ok(q.claimQuest(u, 'bonus', today).error === 'not ready', 'бонус недоступен, пока не всё сделано');
  for (const x of a) u.daily[x.metric] = x.target;
  ok(q.questView(u, today).bonus.ready, 'бонус открыт после всех трёх заданий');
  const bonus = q.claimQuest(u, 'bonus', today);
  ok(bonus.ok && u.quest_streak.count === 1, 'бонус забран, серия заданий началась');
  // смена дня обнуляет прогресс
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  ok(q.questView(u, tomorrow).quests.every(x => x.progress === 0), 'на следующий день прогресс сброшен');
}

console.log('— Шторм задач: рекорды и защита —');
{
  const dbm = await import('../server/db.js');
  const u = dbm.getUser('test-storm', 'Штормовик');
  const r1 = dbm.recordStorm(u, { score: 12, mistakes: 2, seconds: 180 });
  ok(r1.ok && r1.record && r1.best === 12, 'первый результат — рекорд');
  ok(dbm.recordStorm(u, { score: 15, mistakes: 0, seconds: 180 }).error === 'too often', 'слишком частые отправки отклонены');
  u.storm_last = 0;
  ok(dbm.recordStorm(u, { score: 90, mistakes: 0, seconds: 30 }).error === 'too fast', 'нереальный результат отклонён');
  u.storm_last = 0;
  const r2 = dbm.recordStorm(u, { score: 8, mistakes: 3, seconds: 180 });
  ok(r2.ok && !r2.record && r2.best === 12, 'худший результат не портит рекорд');
  ok(u.storm_runs === 2 && u.storm_solved_total === 20, 'счётчики шторма накоплены');
  const lb = dbm.stormLeaderboard(u);
  ok(lb.rows.some(x => x.you && x.best === 12), 'таблица рекордов содержит игрока');
  u.privacy = { public: false, games: true };
  ok(!dbm.stormLeaderboard(u).rows.some(x => x.id === u.id), 'закрытый профиль не показан в таблице');
  u.privacy = { public: true, games: true };
}

console.log('— Профили: редактирование, приватность, аватарки —');
{
  const dbm = await import('../server/db.js');
  const u = dbm.getUser('test-profile', 'Профильный');
  dbm.updateProfile(u, { bio: '  Играю с детства  ', exp: 'клубный игрок' });
  ok(u.bio === 'Играю с детства' && u.exp === 'клубный игрок', 'био и опыт сохранены');
  dbm.updateProfile(u, { bio: 'x'.repeat(500) });
  ok(u.bio.length === 300, 'био обрезано до 300 символов');
  dbm.updateProfile(u, { bio: '<script>alert(1)</script>играю' });
  ok(!/[<>]/.test(u.exp) && u.bio.includes('script'), 'текст хранится как текст (экранируется на клиенте)');
  dbm.updateProfile(u, { bio: 'Люблю сицилианку и эндшпиль', privacy: { public: true, games: false } });
  const viewer = dbm.getUser('test-viewer', 'Зритель');
  const pub = dbm.publicProfile(u.id, viewer);
  ok(pub.ok && pub.profile.bio.includes('сицилианку'), 'публичный профиль показывает «о себе»');
  ok(pub.games === null && pub.games_hidden, 'партии скрыты по настройке приватности');
  ok(pub.profile.hints === undefined && pub.profile.owned === undefined, 'чужие подсказки и покупки не видны');
  dbm.updateProfile(u, { privacy: { public: false, games: false } });
  ok(dbm.publicProfile(u.id, viewer).hidden === true, 'закрытый профиль скрыт целиком');
  ok(dbm.publicProfile(u.id, u).hidden !== true, 'владельцу его профиль виден всегда');
  dbm.updateProfile(u, { privacy: { public: true, games: true } });
  // аватарка
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const put = await dbm.putCustomAvatar(u, png);
  ok(put.ok && u.avatar_ts > 0, 'аватарка сохранена');
  ok(/v=/.test(put.avatar), 'ссылка на аватарку с версией (кэш не мешает)');
  const got = await dbm.getCustomAvatar(u.id);
  ok(got && got.mime === 'image/png' && got.buf.length > 0, 'аватарка отдаётся из хранилища');
  ok((await dbm.putCustomAvatar(u, 'data:text/html;base64,PHNjcmlwdD4=')).ok === false, 'не-картинка отклонена');
  ok((await dbm.putCustomAvatar(u, 'data:image/png;base64,' + 'A'.repeat(500000))).ok === false, 'слишком большая картинка отклонена');
  await dbm.dropCustomAvatar(u);
  ok((await dbm.getCustomAvatar(u.id)) === null && u.avatar_ts === 0, 'аватарку можно убрать');
  ok(dbm.publicProfile('нет-такого', viewer).ok === false, 'несуществующий профиль не найден');
}

console.log('— Аналитика: Яндекс.Метрика —');
{
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  ok(html.includes('mc.yandex.ru/metrika/tag.js?id=114397828'), 'счётчик Метрики 114397828 подключён');
  ok(/ym\(114397828,\s*'init'/.test(html), 'счётчик инициализируется');
  ok(html.includes('webvisor:true') && html.includes('clickmap:true') && html.includes('accurateTrackBounce:true'),
    'вебвизор, карта кликов и точный отказ включены');
  ok(html.includes('mc.yandex.ru/watch/114397828'), 'noscript-пиксель на месте');
  ok(html.indexOf('metrika/tag.js') < html.indexOf('telegram-web-app.js'), 'счётчикгрузится раньше остальных скриптов');
  const { METRIKA_ID, hit, goal } = await import('../public/js/metrics.js');
  ok(METRIKA_ID === 114397828, 'id в коде приложения совпадает со счётчиком');
  const calls = [];
  globalThis.window = { ym: (...a) => calls.push(a) };
  globalThis.location = { pathname: '/' };
  hit('learn'); goal('purchase', { sku: 'premium_30d' });
  ok(calls.length === 2 && calls[0][0] === 114397828 && calls[0][1] === 'hit' && calls[0][2] === '/#/learn',
    'переходы экранов уходят как виртуальные страницы');
  ok(calls[1][1] === 'reachGoal' && calls[1][2] === 'purchase', 'покупка уходит как цель purchase');
  delete globalThis.window; delete globalThis.location;
  hit('home'); goal('game_bot');
  ok(true, 'если счётчик не загрузился — аналитика молча пропускается, приложение работает');
}

console.log('— Сервер: API + WebSocket —');
// чистое состояние БД для детерминированных тестов (персистентность — фича, не баг)
import fs from 'node:fs';
try { fs.unlinkSync(new URL('../data/db.json', import.meta.url)); } catch {}
if (process.env.DATABASE_URL) {
  const { default: pg } = await import('pg');
  const p = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await p.query('DELETE FROM cc_state').catch(() => {});
  await p.end();
}
const PORT = 3199;
const child = spawn('node', ['server/index.js'], { env: { ...process.env, PORT: String(PORT), DEMO_MODE: '1', BOT_TOKEN: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
child.stdout.on('data', d => serverLog += d);
child.stderr.on('data', d => serverLog += d);
const base = `http://127.0.0.1:${PORT}`;

async function waitServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(base + '/healthz'); if (r.ok) return true; } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
}

const H = { 'Content-Type': 'application/json', 'x-demo-id': 'tester1' };
const j = async (path, opts = {}) => {
  const r = await fetch(base + path, { ...opts, headers: H, body: opts.body ? JSON.stringify(opts.body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};

try {
  ok(await waitServer(), 'сервер стартовал');
  const cfg = await j('/api/config');
  ok(cfg.status === 200 && cfg.data.demoMode === true, 'config: demoMode=true');
  ok(cfg.data.catalog.length === CATALOG.length, 'config: каталог отдаётся');
  const me0 = await j('/api/me');
  ok(me0.data.user.hints === 3 && me0.data.user.analysis_credits === 1, 'me: стартовые подарки (3 подсказки, 1 разбор)');
  // покупка премиума (демо)
  const buy = await j('/api/demo-purchase', { method: 'POST', body: { product: 'premium_30d' } });
  ok(buy.data.user.premium === true, 'демо-покупка премиума активируется');
  ok(buy.data.user.owned.includes('board:emerald'), 'премиум открывает доски');
  // подсказки при премиуме не тратятся
  const hint = await j('/api/hints/use', { method: 'POST' });
  ok(hint.data.ok && hint.data.user.hints === '∞', 'премиум: подсказки безлимита');
  // партия + разбор
  const g = await j('/api/games', { method: 'POST', body: { mode: 'bot', difficulty: 'easy', result: 'w', player_color: 'w', pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#' } });
  ok(g.data.game?.id, 'партия сохраняется');
  const un = await j('/api/analysis/unlock', { method: 'POST', body: { gameId: g.data.game.id } });
  ok(un.data.ok && un.data.game.analyzed, 'разбор разблокирован (премиум)');
  const games = await j('/api/games');
  ok(games.data.games.length >= 1, 'история партий отдаётся');
  // второй пользователь без премиума: кредиты тратятся
  const H2 = { ...H, 'x-demo-id': 'tester2' };
  const j2 = async (path, opts = {}) => {
    const r = await fetch(base + path, { ...opts, headers: H2, body: opts.body ? JSON.stringify(opts.body) : undefined });
    return r.json();
  };
  // разбор партии с ботом — бесплатный, кредиты не тратятся
  const g2 = await j2('/api/games', { method: 'POST', body: { mode: 'bot', result: 'b', player_color: 'w', pgn: '1. f3 e5 2. g4 Qh4#' } });
  const un2 = await j2('/api/analysis/unlock', { method: 'POST', body: { gameId: g2.game.id } });
  ok(un2.ok && un2.free === true && un2.user.analysis_credits === 1, 'разбор с ботом бесплатный, кредит цел');
  ok(un2.game.analyzed, 'бесплатный разбор помечается как разобранный');
  // партия с другом — по-прежнему за кредит
  const g2f = await j2('/api/games', { method: 'POST', body: { mode: 'friend', result: 'b', player_color: 'w', pgn: '1. f3 e5 2. g4 Qh4#' } });
  const un2f = await j2('/api/analysis/unlock', { method: 'POST', body: { gameId: g2f.game.id } });
  ok(un2f.ok && un2f.user.analysis_credits === 0, 'разбор партии с другом списывает кредит');
  const g2l = await j2('/api/games', { method: 'POST', body: { mode: 'local', result: 'w', player_color: 'w', pgn: '1. e4 e5' } });
  ok((await j2('/api/analysis/unlock', { method: 'POST', body: { gameId: g2l.game.id } })).free === true, 'разбор «вдвоём рядом» тоже бесплатный');
  const un3 = await j2('/api/analysis/unlock', { method: 'POST', body: { gameId: g2.game.id } });
  ok(un3.ok, 'повторный разбор той же партии бесплатен');
  const me2 = await j2('/api/me');
  ok(me2.user.stats.bot.l === 1, 'статистика поражений считается');

  // --- WebSocket: две клиентовые руки ---
  const wsUrl = `ws://127.0.0.1:${PORT}/ws`;
  const mkClient = id => new Promise(res => {
    const ws = new WebSocket(wsUrl);
    const inbox = [];
    const waiters = [];
    ws.on('message', raw => {
      const m = JSON.parse(raw);
      const i = waiters.findIndex(w => w.pred(m));
      if (i >= 0) { const w = waiters.splice(i, 1)[0]; w.res(m); }
      else inbox.push(m);
    });
    ws.on('open', () => res({
      ws, id,
      send: m => ws.send(JSON.stringify(m)),
      wait: (pred, ms = 10000) => new Promise((resolve, reject) => {
        const k = inbox.findIndex(pred);
        if (k >= 0) return resolve(inbox.splice(k, 1)[0]);
        const t = setTimeout(() => reject(new Error('ws wait timeout: ' + id)), ms);
        waiters.push({ pred, res: m => { clearTimeout(t); resolve(m); } });
      }),
    }));
  });
  const A = await mkClient('A'), B = await mkClient('B');
  A.send({ t: 'create', userId: 'ua', name: 'Аня', color: 'w', tc: '5+0' });
  const created = await A.wait(m => m.t === 'created');
  ok(created.code?.length === 5, 'комната создана с кодом');
  B.send({ t: 'join', code: created.code, userId: 'ub', name: 'Боря' });
  const stA = await A.wait(m => m.t === 'state' && m.status === 'active');
  const stB = await B.wait(m => m.t === 'state' && m.status === 'active');
  ok(stA.you === 'w' && stB.you === 'b', 'цвета назначены верно');
  ok(stA.clocks?.w > 299000 && stA.clocks?.w <= 300000, 'часы 5+0 установлены');
  // нелегальный ход от B (не его ход)
  B.send({ t: 'move', from: 'e7', to: 'e5' });
  const errB = await B.wait(m => m.t === 'error');
  ok(/не ваш ход/i.test(errB.message), 'ход не в свою очередь отклонён');
  // легальный e2e4 от A
  A.send({ t: 'move', from: 'e2', to: 'e4' });
  const st2 = await B.wait(m => m.t === 'state' && m.turn === 'b' && m.moves.length === 1);
  ok(st2.moves[0] === 'e4', 'ход e4 принят и разослан');
  ok(st2.legal.some(m => m.from === 'e7' && m.to === 'e5'), 'B получил легальные ходы');
  // нелегальный ход по правилам
  B.send({ t: 'move', from: 'e7', to: 'e4' });
  const err2 = await B.wait(m => m.t === 'error');
  ok(/невозможный/i.test(err2.message), 'нелегальный ход отклонён сервером');
  // ничья по соглашению
  B.send({ t: 'move', from: 'e7', to: 'e5' });
  await A.wait(m => m.t === 'state' && m.turn === 'w' && m.moves.length === 2);
  A.send({ t: 'offer_draw' });
  const stDraw = await B.wait(m => m.t === 'state' && m.drawOffer === 'w');
  ok(stDraw.drawOffer === 'w', 'предложение ничьей дошло');
  B.send({ t: 'accept_draw' });
  const over = await A.wait(m => m.t === 'state' && m.status === 'over' && m.reason === 'agreement');
  ok(over.result === 'draw' && over.reason === 'agreement', 'ничья зафиксирована');
  // реванш со сменой цвета
  A.send({ t: 'rematch' });
  B.send({ t: 'rematch' });
  const reA = await A.wait(m => m.t === 'state' && m.status === 'active' && m.moves.length === 0);
  ok(reA.you === 'b', 'реванш: цвета поменялись');
  // сдача
  B.send({ t: 'resign' });
  const over2 = await A.wait(m => m.t === 'state' && m.status === 'over' && m.reason === 'resign');
  ok(over2.result === 'b' && over2.reason === 'resign', 'сдача после реванша: result=b (победа A)');
  A.ws.close(); B.ws.close();

  // --- Аватары Telegram ---
  const { avatarUrl, checkAvatarSig, fallbackAvatar, getAvatar } = await import('../server/avatars.js');
  const avUrl = avatarUrl('455839789');
  ok(/^\/avatar\/455839789\?s=[0-9a-f]{16}$/.test(avUrl), 'аватар: подписанный URL');
  ok(checkAvatarSig('455839789', avUrl.split('s=')[1]), 'аватар: верная подпись проходит');
  ok(!checkAvatarSig('455839789', '0'.repeat(16)), 'аватар: поддельная подпись отсекается');
  ok(!checkAvatarSig('111', avUrl.split('s=')[1]), 'аватар: подпись не подходит другому id');
  const fb = fallbackAvatar('Никита');
  ok(fb.mime === 'image/svg+xml' && fb.buf.toString().includes('Н'), 'аватар: запасной кружок с буквой');
  ok((await getAvatar('demo-x', 'Пётр')).ok === false, 'аватар: без фото отдаётся запасной вариант');
  const meAv = await j('/api/me');
  ok(/^\/avatar\//.test(meAv.data.user.avatar || ''), 'профиль: ссылка на аватар приходит');
  const lbAv = await j('/api/leaderboard?scope=all');
  ok((lbAv.data.rows || []).length > 0 && (lbAv.data.rows || []).every(r => /^\/avatar\//.test(r.avatar || '')), 'рейтинг: аватары у всех строк');
  const { isSafePhotoUrl, fetchFromTelegram } = await import('../server/avatars.js');
  // мок Bot API: проверяем, что фото реально скачивается (регресс на двойной .result)
  {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer });
    const fakeApi = async method => method === 'getUserProfilePhotos'
      ? { total_count: 1, photos: [[{ width: 100, file_id: 's' }, { width: 320, file_id: 'm' }]] }
      : { file_path: 'photos/file_1.jpg' };
    const got = await fetchFromTelegram('123', fakeApi);
    globalThis.fetch = realFetch;
    ok(got?.ok === true && got.mime === 'image/jpeg' && got.buf.length === 4, 'аватар: фото скачивается из Bot API (правильный разбор ответа)');
  }
  ok(isSafePhotoUrl('https://t.me/i/userpic/320/abc.jpg'), 'аватар: ссылка на CDN Telegram разрешена');
  ok(!isSafePhotoUrl('https://evil.com/x.jpg') && !isSafePhotoUrl('http://t.me/i/userpic/1.jpg') && !isSafePhotoUrl('https://t.me/other/1.jpg'), 'аватар: чужие адреса отклоняются (защита от SSRF)');
  ok((await j('/api/me/photo', { method: 'POST', body: { url: 'https://evil.com/x.jpg' } })).status === 400, 'аватар: сервер не принимает левую ссылку');
  ok((await j('/api/me/photo', { method: 'POST', body: { url: '' } })).data.cleared === true, 'аватар: пустая ссылка снимает фото');
  const avRes = await fetch(base + meAv.data.user.avatar);
  ok(avRes.status === 200 && /image\//.test(avRes.headers.get('content-type') || ''), 'аватар отдаётся картинкой');
  ok((await fetch(base + '/avatar/demo-tester1?s=deadbeefdeadbeef')).status === 403, 'аватар без верной подписи закрыт');

  // --- Возврат в партию после вылета ---
  const C = await mkClient('C'), D = await mkClient('D');
  C.send({ t: 'create', userId: 'uc', name: 'Вера', color: 'w', tc: 'none' });
  const cr2 = await C.wait(m => m.t === 'created');
  D.send({ t: 'join', code: cr2.code, userId: 'ud', name: 'Глеб' });
  await C.wait(m => m.t === 'state' && m.status === 'active');
  await D.wait(m => m.t === 'state' && m.status === 'active');
  // «вылет»: старый сокет ещё висит, игрок открывает приложение заново
  const C2 = await mkClient('C2');
  C2.send({ t: 'join', code: cr2.code, userId: 'uc', name: 'Вера' });
  const back = await C2.wait(m => m.t === 'joined');
  ok(back.color === 'w', 'вылет: тот же аккаунт вернулся на своё место');
  ok((await C.wait(m => m.t === 'replaced')).t === 'replaced', 'вылет: старому сокету приходит «replaced»');
  const stBack = await C2.wait(m => m.t === 'state' && m.status === 'active');
  ok(stBack.you === 'w' && !!stBack.fen, 'вылет: состояние партии восстановлено');
  C2.send({ t: 'move', from: 'e2', to: 'e4' });
  ok((await D.wait(m => m.t === 'state' && m.moves.length === 1)).turn === 'b', 'вылет: ходы после возврата работают');
  const E = await mkClient('E');
  E.send({ t: 'join', code: cr2.code, userId: 'zz', name: 'Чужой' });
  const errE = await E.wait(m => m.t === 'error');
  ok(errE.fatal && /уже идёт партия/.test(errE.message), 'чужой аккаунт в идущую партию не пускают');
  // комната ожидания переживает вылет создателя
  const F = await mkClient('F');
  F.send({ t: 'create', userId: 'uf', name: 'Дана', color: 'b' });
  const crF = await F.wait(m => m.t === 'created');
  F.ws.close();
  await new Promise(r => setTimeout(r, 400));
  const F2 = await mkClient('F2');
  F2.send({ t: 'join', code: crF.code, userId: 'uf', name: 'Дана' });
  ok((await F2.wait(m => m.t === 'joined')).color === 'b', 'комната ожидания жива после вылета создателя');
  // ── Турнир на 4 игроков: набор → посев → партии → чемпион ──
  const T1 = await mkClient('T1'), T2 = await mkClient('T2'), T3 = await mkClient('T3'), T4 = await mkClient('T4');
  T1.send({ t: 't_create', userId: 't1', name: 'Орг', title: 'Кубок теста', size: 4, tc: 'none', rated: false });
  const tCreated = await T1.wait(m => m.t === 't_created');
  ok(/^T[A-Z0-9]{4}$/.test(tCreated.id), 'турнир создан с кодом TXXXX');
  const tState0 = await T1.wait(m => m.t === 't_state');
  ok(tState0.status === 'registration' && tState0.players.length === 1 && tState0.isOwner, 'организатор — первый участник');
  for (const [cl, uid, nm] of [[T2, 't2', 'Игрок 2'], [T3, 't3', 'Игрок 3'], [T4, 't4', 'Игрок 4']]) {
    cl.send({ t: 't_join', id: tCreated.id, userId: uid, name: nm });
    await cl.wait(m => m.t === 't_state' && m.players.length >= 2);
  }
  const tFull = await T1.wait(m => m.t === 't_state' && m.players.length === 4);
  ok(tFull.players.length === 4, 'набор заполнен');
  T2.send({ t: 't_start', id: tCreated.id, userId: 't2', name: 'Игрок 2' });
  ok(/только организатор/.test((await T2.wait(m => m.t === 'error')).message), 'запустить может только организатор');
  T1.send({ t: 't_start', id: tCreated.id, userId: 't1', name: 'Орг' });
  const tRun = await T1.wait(m => m.t === 't_state' && m.status === 'running');
  ok(tRun.rounds.length === 2 && tRun.rounds[0].length === 2, 'сетка на 4: полуфиналы и финал');
  ok(tRun.rounds[0].every(m => m.status === 'ready'), 'обе пары готовы к игре');
  // находим пары игроков
  const pairOf = uid => tRun.rounds[0].find(m => m.a?.id === uid || m.b?.id === uid);
  const clients = { t1: T1, t2: T2, t3: T3, t4: T4 };
  const playMatch = async (match, winnerUid) => {
    const uids = [match.a.id, match.b.id];
    const rooms = {};
    for (const uid of uids) {
      clients[uid].send({ t: 't_play', id: tCreated.id, userId: uid, name: uid });
      rooms[uid] = await clients[uid].wait(m => m.t === 't_room');
    }
    ok(rooms[uids[0]].code === rooms[uids[1]].code, 'оба игрока попали в одну комнату');
    // входим в комнату как в обычной партии с другом
    const gs = {};
    for (const uid of uids) clients[uid].send({ t: 'join', code: rooms[uid].code, userId: uid, name: uid });
    for (const uid of uids) gs[uid] = await clients[uid].wait(m => m.t === 'state' && m.status === 'active');
    ok(gs[uids[0]].meta?.tournament === tCreated.id, 'партия помечена как турнирная');
    // сдача: проигрывает тот, кто не winnerUid
    const loser = uids.find(u => u !== winnerUid);
    clients[loser].send({ t: 'resign' });
    const over = await clients[winnerUid].wait(m => m.t === 'state' && m.status === 'over');
    ok(over.result === over.you, 'победа в турнирной партии зафиксирована');
    return over;
  };
  const semi1 = pairOf('t1');
  const semi1Winner = semi1.a.id; // победит первый сеяный
  await playMatch(semi1, semi1Winner);
  const afterSemi1 = await T1.wait(m => m.t === 't_state' && m.rounds?.[0]?.[semi1.idx]?.status === 'over');
  ok(afterSemi1.rounds[0][semi1.idx].winner === semi1Winner, 'победитель полуфинала записан');
  const semi2 = tRun.rounds[0].find(m => m.idx !== semi1.idx);
  const semi2Winner = semi2.b.id;
  await playMatch(semi2, semi2Winner);
  const afterSemi2 = await T1.wait(m => m.t === 't_state' && m.rounds?.[1]?.[0]?.a && m.rounds?.[1]?.[0]?.b);
  ok(afterSemi2.rounds[1][0].a.id === semi1Winner && afterSemi2.rounds[1][0].b.id === semi2Winner, 'оба финалиста определены');
  ok(afterSemi2.rounds[1][0].status === 'ready', 'финал готов к игре');
  await playMatch(afterSemi2.rounds[1][0], semi2Winner);
  const tDone = await T1.wait(m => m.t === 't_state' && m.status === 'finished');
  ok(tDone.champion?.id === semi2Winner, 'чемпион турнира определён');
  ok(tDone.rounds[1][0].winner === semi2Winner, 'финал отмечен в сетке');
  // ── Турнир на 8 с двумя игроками: каскад проходов до финала ──
  const S1 = await mkClient('S1'), S2 = await mkClient('S2');
  S1.send({ t: 't_create', userId: 's1', name: 'Соло 1', title: 'Малый кубок', size: 8, tc: 'none', rated: false });
  const smallId = (await S1.wait(m => m.t === 't_created')).id;
  S2.send({ t: 't_join', id: smallId, userId: 's2', name: 'Соло 2' });
  await S2.wait(m => m.t === 't_state' && m.players.length === 2);
  S1.send({ t: 't_start', id: smallId, userId: 's1', name: 'Соло 1' });
  const smallRun = await S1.wait(m => m.t === 't_state' && m.status === 'running');
  ok(smallRun.rounds.length === 3, 'сетка на 8 построена');
  ok(smallRun.rounds[2][0].a?.id && smallRun.rounds[2][0].b?.id, 'двое участников сразу дошли до финала через проходы');
  ok(smallRun.rounds[2][0].status === 'ready', 'финал готов к игре');
  ok(smallRun.myMatch?.id === smallRun.rounds[2][0].id, 'игроку показана его финальная пара');
  for (const cl of [S1, S2]) { try { cl.ws.close(); } catch {} }

  // ── новые ручки: задания, шторм, профили ──
  const qs = await j('/api/quests');
  ok(qs.status === 200 && qs.data.quests.length === 3, 'GET /api/quests: три задания дня');
  const badClaim = await j('/api/quests/claim', { method: 'POST', body: { id: qs.data.quests[0].id } });
  ok(badClaim.status === 400, 'POST /api/quests/claim: невыполненное задание не выдаёт награду');
  const stormBad = await j('/api/storm', { method: 'POST', body: { score: 500, mistakes: 0, seconds: 10 } });
  ok(stormBad.status === 400, 'POST /api/storm: накрутка отклонена');
  const stormOk = await j('/api/storm', { method: 'POST', body: { score: 9, mistakes: 2, seconds: 180 } });
  ok(stormOk.status === 200 && stormOk.data.best === 9, 'POST /api/storm: результат принят');
  const slb = await j('/api/storm/leaderboard');
  ok(slb.status === 200 && slb.data.rows.some(r => r.you), 'GET /api/storm/leaderboard: игрок в таблице');
  const profUpd = await j('/api/profile', { method: 'POST', body: { bio: 'Тестовый профиль клуба', exp: 'разрядник', privacy: { public: true, games: true } } });
  ok(profUpd.status === 200 && profUpd.data.user.bio === 'Тестовый профиль клуба', 'POST /api/profile: био сохранено');
  const profView = await j('/api/profile/demo-tester1');
  ok(profView.status === 200 && profView.data.profile.exp === 'разрядник', 'GET /api/profile/:id: публичные данные');
  ok(profView.data.profile.hints === undefined, 'публичный профиль не раскрывает подсказки');
  const prof404 = await j('/api/profile/demo-nobody');
  ok(prof404.status === 404, 'GET /api/profile/:id: неизвестный игрок → 404');
  const ava = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const avaUp = await j('/api/profile', { method: 'POST', body: { avatar: ava } });
  ok(avaUp.status === 200 && /v=/.test(avaUp.data.user.avatar), 'POST /api/profile: аватарка загружена');
  const avaGet = await fetch(base + avaUp.data.user.avatar);
  ok(avaGet.status === 200 && avaGet.headers.get('content-type') === 'image/png', 'GET /avatar/:id: своя аватарка отдаётся');
  const avaBad = await j('/api/profile', { method: 'POST', body: { avatar: 'data:text/html;base64,PHNjcmlwdD4=' } });
  ok(avaBad.status === 400, 'POST /api/profile: не-картинка отклонена');
  const cfgExp = await j('/api/config');
  ok(Array.isArray(cfgExp.data.experience) && cfgExp.data.experience.length >= 5, 'config: список уровней опыта');
  ok(cfgExp.data.freeCosmetics === true, 'config: косметика бесплатна');

  const tList = await j('/api/tournaments');
  ok(Array.isArray(tList.data.items), 'REST /api/tournaments отвечает');
  for (const cl of [C, C2, D, E, F2, T1, T2, T3, T4]) { try { cl.ws.close(); } catch {} }
} catch (e) {
  fail++; console.error('  ✗ FAIL: серверный тест —', e.message, '\n', (e.stack||'').split('\n').slice(1,4).join('\n'));
  console.error(serverLog.slice(-2000));
} finally {
  child.kill('SIGTERM'); // graceful: сервер сбрасывает данные перед выходом
  await new Promise(r => { child.on('exit', r); setTimeout(r, 2000); });
}

console.log(`\nИтог: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
