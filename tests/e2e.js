// E2E: реальный headless Chrome кликает по приложению.
// Запуск: node tests/e2e.js  (сервер должен работать на :3000)
import puppeteer from 'puppeteer';
import { PUZZLES, dailyPuzzle, dailySet, STORM_POOL } from '../public/js/data-puzzles.js';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:3000';
let pass = 0, fail = 0;
const ok = (c, name) => { if (c) { pass++; console.log('  ✓', name); } else { fail++; console.error('  ✗ FAIL:', name); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({ headless: 'shell', args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });

async function newPage(errors) {
  const p = await browser.newPage();
  await p.setViewport({ width: 420, height: 860 });
  const external = /mc\.yandex\.ru|metrika|telegram\.org/i; // внешние скрипты могут быть недоступны в песочнице
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  p.on('console', m => {
    const url = m.location()?.url || '';
    // /api/storm отвечает 400 при защите от накрутки — это ожидаемое поведение, не ошибка
    if (m.type() === 'error' && !external.test(m.text()) && !/\/api\/storm/.test(url)) errors.push('console: ' + m.text());
  });
  return p;
}
const errors = [];
const page = await newPage(errors);
await page.goto(BASE, { waitUntil: 'networkidle0', timeout: 30000 });

const clickSq = async (p, sq) => { await p.click(`.screen.active .sq[data-sq="${sq}"]`); await sleep(120); };
const visible = (p, sel) => p.$eval(sel, n => !!n && n.offsetParent !== null).catch(() => false);
const text = (p, sel) => p.$eval(sel, n => n.textContent).catch(() => '');

console.log('— Главная —');
ok(await visible(page, '#btn-bot'), 'главная отрендерилась, кнопка «С ботом» видна');
ok((await page.$$('#screen-home .mode-card')).length === 5, '5 режимов на главной (включая турнир)');
const homeOrder = await page.$$eval('#screen-home .mode-grid .mode-card', ns => ns.map(n => n.id));
ok(homeOrder.join(',') === 'btn-bot,btn-friend,btn-local,btn-learn-home', 'порядок сетки: бот, друг, вдвоём рядом, обучение');
ok(await page.evaluate(() => {
  const grid = document.querySelector('#screen-home .mode-grid');
  const t = document.getElementById('btn-tourney');
  const tip = document.getElementById('tip-card');
  return !grid.contains(t) && (grid.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) &&
    (t.compareDocumentPosition(tip) & Node.DOCUMENT_POSITION_FOLLOWING);
}), '«Турнир» — под сеткой режимов и над советом дня');
const gapHome = await page.evaluate(() => {
  const t = document.getElementById('btn-tourney').getBoundingClientRect();
  const tip = document.getElementById('tip-card').getBoundingClientRect();
  return Math.round(tip.top - t.bottom);
});
ok(gapHome >= 12, `«Совет дня» не наползает на «Турнир» (зазор ${gapHome}px)`);
ok(await visible(page, '#daily-card .daily-card'), 'карточка задачи дня');

console.log('— Аналитика —');
const homeHtml = await (await fetch(BASE)).text();
ok(homeHtml.includes('metrika/tag.js?id=114397828'), 'счётчик Метрики 114397828 отдаётся в HTML');
ok(await page.evaluate(() => typeof window.ym === 'function'), 'ym доступен (на localhost — заглушка, тесты не портят статистику)');
await page.evaluate(() => {
  window.__ymCalls = [];
  const orig = window.ym;
  window.ym = (...a) => { window.__ymCalls.push(a); return orig.apply(null, a); };
});
await page.evaluate(() => document.querySelector('#tabbar [data-tab="learn"]').click());
await sleep(500);
const ymCalls = await page.evaluate(() => window.__ymCalls);
ok(ymCalls.some(c => c[1] === 'hit' && String(c[2]).endsWith('#/learn')), 'переход на «Уроки» отправлен как просмотр экрана');
await page.evaluate(() => document.querySelector('#tabbar [data-tab="home"]').click());
await sleep(400);

console.log('— Партия с ботом —');
await page.click('#btn-bot');
await sleep(300);
ok(await visible(page, '.modal #start-bot'), 'модалка настройки партии');
await page.click('#lvl-choice .choice[data-v="easy"]');
await page.click('#start-bot');
await sleep(500);
ok((await page.$$('#screen-game .piece')).length === 32, '32 фигуры на доске');
await clickSq(page, 'e2');
ok((await page.$$('#screen-game .dot')).length === 2, 'подсветка легальных ходов e3/e4');
await clickSq(page, 'e4');
await page.waitForFunction(() => document.querySelectorAll('#screen-game .movelist .mv').length >= 2, { timeout: 15000 });
ok(true, 'бот ответил на 1.e4');
const sanList = await text(page, '#screen-game .movelist');
ok(sanList.includes('e4'), 'список ходов содержит e4');
// отмена хода
await page.click('[data-id="undo"]');
await sleep(300);
ok((await page.$$('#screen-game .movelist .mv')).length === 0, 'отмена хода откатила оба полухода');
// ещё ход и сдача
await clickSq(page, 'd2'); await clickSq(page, 'd4');
await page.waitForFunction(() => document.querySelectorAll('#screen-game .movelist .mv').length >= 2, { timeout: 15000 });
await page.click('[data-id="resign"]');
await sleep(250);
await page.click('.modal [data-a="yes"]');
await sleep(600);
ok(await visible(page, '.result-title'), 'модалка результата после сдачи');
ok((await text(page, '.result-title')).includes('Поражение'), 'результат — поражение');
await page.click('#result-buttons .btn:last-child'); // на главную
await sleep(500);

console.log('— Магазин и покупка (демо) —');
await page.click('#tabbar [data-tab="store"]');
await sleep(400);
ok(await visible(page, '#buy-premium'), 'премиум-баннер в магазине');
ok(await visible(page, '#screen-store .store-appearance-link'), 'в магазине осталась ссылка на оформление');
ok(await page.evaluate(() => ![...document.querySelectorAll('#screen-store .store-card')].some(c => /Применить|Используется|Используются/.test(c.textContent))), 'темы не дублируются в магазине');
await page.click('#buy-premium');
await sleep(300);
await page.click('.modal [data-a="yes"]');
await sleep(700);
ok((await text(page, '#screen-store')).includes('Премиум активен'), 'премиум куплен и активен');
await page.click('#tabbar [data-tab="profile"]');
await page.waitForSelector('#screen-profile.active #open-appearance');
await page.$eval('#open-appearance', b => b.scrollIntoView({ block: 'center', behavior: 'instant' }));
await page.click('#open-appearance');
await page.waitForSelector('#screen-appearance.active .appearance-grid');
ok((await page.$$('#appearance-content .store-card')).length === 10, '10 досок в настройках оформления');
const applyBoard = await page.$('#appearance-content button[aria-pressed="false"][data-index]');
await applyBoard.click();
ok(await page.evaluate(() => localStorage.getItem('cc_board') !== '"classic"'), 'другая доска применена из настроек');
await page.click('#appearance-content .seg:nth-child(2)');
ok((await page.$$('#appearance-content .store-card')).length === 7, '7 наборов фигур в настройках оформления');
ok(await page.evaluate(() => [...document.querySelectorAll('#appearance-content .store-card')].every(c => !c.textContent.includes('⭐'))), 'доски и фигуры остаются бесплатными');
await page.click('#appearance-back');
await page.waitForSelector('#screen-profile.active');

console.log('— Уроки —');
await page.click('#tabbar [data-tab="learn"]');
await sleep(300);
await page.click('#learn-list .pack-card'); // Основы
await sleep(300);
await page.click('#learn-list .lesson-item'); // первый урок
await sleep(400);
ok(await visible(page, '#ls-text'), 'плеер урока открыт');
await page.click('#ls-next'); // первый шаг — текст, читаем и дальше
await sleep(250);
await clickSq(page, 'd4'); await clickSq(page, 'e4'); // ожидаемый ход урока b1
await sleep(1200);
const lessonText = await text(page, '#ls-text');
ok(lessonText.includes('Шах') || lessonText.includes('Отлично'), 'урок продвинулся после верного хода');

console.log('— Задача дня —');
await page.click('#ls-back'); // из урока обратно к курсам (таббар скрыт на экране урока)
await sleep(300);
await page.click('#tabbar [data-tab="puzzles"]');
await sleep(300);
const daily = dailyPuzzle();
await page.click('#puzzle-daily .daily-card');
await sleep(400);
ok(await visible(page, '#pz-board .board'), 'доска задачи открыта');
for (let i = 0; i < daily.solution.length; i += 2) {
  const u = daily.solution[i];
  await clickSq(page, u.slice(0, 2)); await clickSq(page, u.slice(2, 4));
  await sleep(800);
}
await sleep(900);
ok((await text(page, '.result-title')).includes('решена'), 'задача дня решена, модалка успеха');
await page.click('.modal [data-a="list"]').catch(() => {});
await sleep(300);

console.log('— Задания дня —');
await page.evaluate(() => window.__cc_nav('home'));
await sleep(900);
ok((await page.$$('#quests-card .quest-row')).length === 3, 'на главной три задания дня');
const questApi = await page.evaluate(async () => {
  const { api } = await import('/js/api.js');
  return api.quests();
});
ok(questApi.quests.length === 3 && questApi.quests.every(q => q.target > 0), 'API заданий отдаёт прогресс и цели');
ok(await page.evaluate(() => {
  const rows = [...document.querySelectorAll('#quests-card .quest-row')];
  return rows.every(r => r.querySelector('.q-bar i'));
}), 'у заданий есть полосы прогресса');
// выполняем одно задание через API и забираем награду кнопкой в интерфейсе
const claimSetup = await page.evaluate(async () => {
  const { api, state } = await import('/js/api.js');
  const { dailySet } = await import('/js/data-puzzles.js');
  const q = (await api.quests()).quests.find(x => !['storm_runs', 'storm_solved'].includes(x.id === 'storm1' ? 'storm_runs' : x.id === 'storm10' ? 'storm_solved' : ''));
  const metricOf = { puzzles3: 'puzzles', puzzles7: 'puzzles', games2: 'games', win1: 'wins', win3: 'wins', lesson1: 'lessons', lesson3: 'lessons', daily5: 'daily_set', botwin2: 'bot_wins', friend1: 'friend_games' };
  const metric = metricOf[q.id];
  for (let i = 0; i < q.target; i++) {
    if (metric === 'puzzles') await api.puzzleSolved('e2e-q' + i);
    else if (metric === 'lessons') await api.lessonDone('e2e-l' + i);
    else if (metric === 'daily_set') await api.puzzleSolved(dailySet(5)[i].id);
    else await api.saveGame({ mode: metric === 'friend_games' ? 'friend' : 'bot', result: 'w', player_color: 'w', pgn: '1. e4 e5 2. Qh5 Nc6 3. Qxf7#' });
  }
  await api.refreshMe?.();
  return { id: q.id, title: q.title, hints: state.me?.hints, credits: state.me?.analysis_credits };
});
await page.evaluate(() => window.__cc_nav('home'));
await sleep(1000);
const claimBtn = await page.$$('#quests-card .quest-row .btn');
ok(claimBtn.length >= 1, 'кнопка «Забрать» появилась у выполненного задания');
if (claimBtn.length) {
  // После добавления карточки над заданиями кнопка может оказаться за нижней навигацией.
  // Прокручиваем до видимой части экрана, как при обычном тапе с телефона.
  await claimBtn[0].evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await claimBtn[0].click();
  await sleep(1200);
  ok(await page.evaluate(() => !!document.querySelector('#quests-card .quest-row.claimed')), 'награда забрана: задание отмечено галочкой');
  const after = await page.evaluate(async () => (await import('/js/api.js')).state.me);
  const toastTxt = await text(page, '#toast-root');
  ok(after.hints > claimSetup.hints || after.analysis_credits > claimSetup.credits || /Награда получена/.test(toastTxt),
    'награда начислена (подсказки или разбор)');
}

console.log('— Шторм задач —');
await page.evaluate(() => window.__cc_nav('puzzles'));
await sleep(700);
ok(await visible(page, '#puzzle-storm .storm-card'), 'карточка «Шторм задач» на экране задач');
ok((await page.$$('#puzzle-set .ds-item')).length === 5, 'набор дня из 5 задач');
await page.evaluate(() => document.querySelector('#puzzle-storm .btn.primary').click());
await sleep(900);
ok(await visible(page, '#st-board .board'), '«Шторм» запустился с доской');
const stormTime = await text(page, '#st-time');
const stormSecs = (() => { const [m, sec] = stormTime.split(':').map(Number); return m * 60 + sec; })();
ok(stormSecs > 170 && stormSecs <= 180, `таймер «Шторма» отсчитывает 3 минуты (${stormTime})`);
// решаем первую задачу шторма: находим её по позиции на доске
const stormSolved = await page.evaluate(async () => {
  const { STORM_POOL } = await import('/js/data-puzzles.js');
  const pieces = [...document.querySelectorAll('#st-board .piece')].map(n => n.dataset.sq + ':' + n.dataset.c + n.dataset.t).sort().join(',');
  const { parseFenPieces } = await import('/js/board.js');
  const p = STORM_POOL.find(x => {
    const m = parseFenPieces(x.fen);
    return Object.keys(m).sort().map(sq => sq + ':' + m[sq].c + m[sq].t).sort().join(',') === pieces;
  });
  return p ? p.solution[0] : null;
});
ok(!!stormSolved, 'задача «Шторма» опознана по позиции');
if (stormSolved) {
  await clickSq(page, stormSolved.slice(0, 2));
  await clickSq(page, stormSolved.slice(2, 4));
  await sleep(700);
  ok((await text(page, '#st-score')) === '1', 'верный ход в «Шторме» засчитан');
}
await page.evaluate(() => document.querySelector('#st-exit').click());
await sleep(500);
const stormApi = await page.evaluate(async () => {
  const { api } = await import('/js/api.js');
  return api.storm({ score: 7, mistakes: 1, seconds: 180 });
});
ok(stormApi.ok && stormApi.best >= 7, 'результат «Шторма» принят сервером, рекорд обновлён');
const stormLb = await page.evaluate(async () => (await import('/js/api.js')).api.stormBoard());
ok(stormLb.rows.some(r => r.you), 'таблица рекордов «Шторма» содержит игрока');
// проигрываем время ошибками: проверяем штраф, конец раунда и модалку результата
await page.evaluate(() => document.querySelector('#puzzle-storm .btn.primary').click());
await sleep(900);
let penaltySeen = false, resultShown = false;
for (let i = 0; i < 24 && !resultShown; i++) {
  const wrong = await page.evaluate(async () => {
    const { STORM_POOL } = await import('/js/data-puzzles.js');
    const { parseFenPieces } = await import('/js/board.js');
    const { Chess } = await import('/vendor/chess.js');
    const key = [...document.querySelectorAll('#st-board .piece')].map(n => n.dataset.sq + ':' + n.dataset.c + n.dataset.t).sort().join(',');
    const p = STORM_POOL.find(x => {
      const m = parseFenPieces(x.fen);
      return Object.keys(m).sort().map(sq => sq + ':' + m[sq].c + m[sq].t).sort().join(',') === key;
    });
    if (!p) return null;
    const c = new Chess(p.fen);
    const m = c.moves({ verbose: true }).find(x => (x.from + x.to + (x.promotion || '')) !== p.solution[0] && (x.from + x.to) !== p.solution[0]);
    return m ? { from: m.from, to: m.to } : null;
  });
  if (!wrong) break;
  await clickSq(page, wrong.from);
  await clickSq(page, wrong.to);
  await sleep(280);
  if (!penaltySeen) penaltySeen = (await text(page, '#st-status')).includes('−10');
  await sleep(420);
  resultShown = await visible(page, '.modal .result-title');
}
ok(penaltySeen, 'ошибка в «Шторме» отнимает 10 секунд');
ok(resultShown, 'по окончании времени показан результат «Шторма»');
if (resultShown) {
  ok((await text(page, '.modal')).includes('Шторм завершён') || (await text(page, '.modal')).includes('рекорд'), 'в результате видны счёт и рекорд');
  await page.evaluate(() => document.querySelector('.modal [data-a=exit]')?.click());
  await sleep(600);
}

console.log('— Профиль: редактирование и публичная страница —');
await page.evaluate(() => window.__cc_nav('profile'));
await sleep(900);
ok(await visible(page, '#edit-profile'), 'кнопка редактирования профиля');
await page.click('#edit-profile');
await sleep(500);
ok(await visible(page, '#ed-bio'), 'модалка профиля: «о себе», опыт, приватность');
await page.evaluate(() => {
  const t = document.querySelector('#ed-bio');
  t.value = 'E2E: играю с детства, люблю сицилианку';
  t.dispatchEvent(new Event('input'));
  document.querySelector('#ed-exp').value = 'клубный игрок';
});
// аватарка: маленький PNG через canvas → data URL
await page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); g.fillStyle = '#d9b36a'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#101420'; g.fillRect(16, 16, 32, 32);
  window.__e2eAvatar = c.toDataURL('image/png');
});
await page.evaluate(async () => {
  const { api } = await import('/js/api.js');
  const r = await api.saveProfile({ avatar: window.__e2eAvatar });
  window.__e2eAvatarUrl = r.user.avatar;
});
await page.click('#ed-save');
await sleep(1200);
const savedProfile = await page.evaluate(async () => (await import('/js/api.js')).api.profile((await import('/js/api.js')).myId()));
ok(savedProfile.profile.bio.includes('сицилианку'), '«о себе» сохранено');
ok(savedProfile.profile.exp === 'клубный игрок', 'опыт сохранён');
const profileGaps = await page.evaluate(() => {
  const g = s => document.querySelector(s)?.getBoundingClientRect();
  const f = g('#profile-content .user-figures'), b = g('#profile-content .user-bio-card'), a = g('#profile-content #achievements');
  return { figBio: f && b ? Math.round(b.top - f.bottom) : null, bioAch: b && a ? Math.round(a.top - b.bottom) : null };
});
ok(profileGaps.figBio >= 12, `«О себе» не наползает на блоки статистики (зазор ${profileGaps.figBio}px)`);
ok(profileGaps.bioAch >= 12, `под «О себе» есть воздух до достижений (${profileGaps.bioAch}px)`);
const avatarOk = await page.evaluate(async () => {
  const url = window.__e2eAvatarUrl;
  const r = await fetch(url);
  return r.status === 200 && /image\/(png|jpeg)/.test(r.headers.get('content-type'));
});
ok(avatarOk, 'загруженная аватарка отдаётся сервером');
await page.evaluate(() => document.querySelector('#see-public').click());
await sleep(1200);
ok(await visible(page, '#user-root .user-head'), 'публичный профиль открывается');
ok((await text(page, '#user-root')).includes('сицилианку'), 'в публичном профиле видно «о себе»');
const pubGap = await page.evaluate(() => {
  const b = document.querySelector('#user-root .user-bio')?.getBoundingClientRect();
  const f = document.querySelector('#user-root .user-figures')?.getBoundingClientRect();
  return b && f ? Math.round(f.top - b.bottom) : null;
});
ok(pubGap === null || pubGap >= 12, `в чужом профиле «о себе» не липнет к показателям (${pubGap}px)`);
// приватность: закрываем профиль и проверяем чужой взгляд
await page.evaluate(async () => {
  const { api } = await import('/js/api.js');
  await api.saveProfile({ privacy: { public: false, games: false } });
});
const hiddenView = await page.evaluate(async () => {
  const { myId } = await import('/js/api.js');
  const r = await fetch('/api/profile/' + myId(), { headers: { 'x-demo-id': 'e2e-stranger' } });
  return r.json();
});
ok(hiddenView.hidden === true, 'закрытый профиль скрыт от других');
await page.evaluate(async () => {
  const { api } = await import('/js/api.js');
  await api.saveProfile({ privacy: { public: true, games: true } });
});
await page.evaluate(() => window.__cc_nav('home'));
await sleep(500);

console.log('— Игра с другом (две вкладки) —');
await page.click('#tabbar [data-tab="home"]');
await sleep(300);
await page.click('#btn-friend');
await sleep(300);
await page.click('#create-btn');
await page.waitForSelector('.room-code', { timeout: 8000 });
const code = (await text(page, '.room-code')).trim();
ok(code.length === 5, 'комната создана, код ' + code);
await page.evaluate(() => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async link => { window.__copiedInvite = link; }
  } });
});
await page.click('#w-copy');
await page.waitForFunction(() => window.__copiedInvite && document.querySelector('.toast.ok')?.textContent === 'Ссылка скопирована');
ok((await page.evaluate(() => window.__copiedInvite)).endsWith('#join=' + code), 'копируется ссылка именно на созданную комнату');
await page.evaluate(() => {
  document.querySelectorAll('.toast.ok').forEach(n => { n.dataset.beforeCopyFailure = ''; });
  navigator.clipboard.writeText = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  document.execCommand = () => false;
});
await page.click('#w-copy');
await page.waitForSelector('[data-invite-link]', { visible: true });
ok(await page.$eval('[data-invite-link]', (n, c) =>
  n.readOnly && n.value.endsWith('#join=' + c) && n.selectionStart === 0 && n.selectionEnd === n.value.length, code),
  'при отказе ссылка на комнату доступна для ручного копирования и выделена');
ok(!await page.$('.toast.ok:not([data-before-copy-failure])'), 'при отказе нет нового сообщения об успешном копировании');
await page.click('[data-invite-done]');

const ctx2 = await browser.createBrowserContext(); // отдельный профиль = другой игрок
const page2 = await ctx2.newPage();
await page2.setViewport({ width: 420, height: 860 });
page2.on('pageerror', e => errors.push('pageerror2: ' + e.message));
page2.on('console', m => { if (m.type() === 'error') errors.push('console2: ' + m.text()); });
await page2.goto(BASE + '/#join=' + code, { waitUntil: 'networkidle0' });
await sleep(1200);
ok(await visible(page2, '#screen-room .board'), 'второй игрок автоматически вошёл по deep-link');
await page.waitForFunction(() => document.querySelectorAll('#screen-room .piece').length === 32, { timeout: 8000 });
// ход белых (создатель — случайный цвет; найдём, у кого ход)
const mover = await page.$eval('#screen-room .status-line', n => n.textContent.includes('Ваш ход')) ? page : page2;
const other = mover === page ? page2 : page;
await clickSq(mover, 'e2'); await clickSq(mover, 'e4');
await sleep(800);
const otherMoves = await text(other, '#screen-room .movelist');
ok(otherMoves.includes('e4'), 'ход синхронизирован второму игроку');
const myStatus = await text(other, '#screen-room .status-line');
ok(myStatus.includes('Ваш ход'), 'у второго игрока теперь его ход');
// профиль соперника прямо из партии
ok(await page.evaluate(() => !!document.querySelector('.screen.active .player-bar [data-user].clickable')), 'имя соперника в партии кликабельно');
await page.evaluate(() => document.querySelector('.screen.active .player-bar .pname.clickable').click());
await sleep(1200);
ok(await visible(page, '#user-root .user-head'), 'из партии открывается профиль соперника');
await page.evaluate(() => window.__cc_show('room'));
await sleep(600);
// ничья по соглашению
await mover.click('[data-id="draw"]');
await sleep(250);
await mover.click('.modal [data-a="yes"]');
await sleep(500);
await other.click('#draw-yes');
await sleep(800);
ok((await text(mover, '.result-title')).includes('Ничья'), 'ничья по соглашению зафиксирована');
await page2.close();

console.log('— Разбор партии (премиум) —');
await page.click('#result-buttons .btn:last-child'); // домой
// может появиться демо-реклама после 2-й завершённой партии
await sleep(600);
const adBtn = await page.$('#ad-close');
if (adBtn) {
  await page.waitForFunction(() => !document.querySelector('#ad-close')?.disabled, { timeout: 8000 });
  await page.click('#ad-close');
  ok(true, 'демо-реклама показана и закрыта');
}
await sleep(500);
await page.click('#tabbar [data-tab="profile"]');
await page.click('#open-history');
await page.waitForSelector('#screen-history.active #history [data-watch]');
ok((await page.$$('#history .history-item')).length >= 2, 'история партий открывается из профиля');
await page.click('#history [data-watch]:enabled');
ok((await text(page, '#rp-status')).includes('Начальная позиция'), 'своя запись открывается с первого хода');
ok(await page.$eval('#rp-prev', b => b.disabled), 'нельзя уйти до начальной позиции');
await page.click('#rp-next');
ok(await page.$eval('#rp-moves [aria-current="step"]', b => b === b.parentElement.firstElementChild), 'следующий ход выделен в записи');
ok((await page.$$('#rp-board .sq.last')).length === 2, 'начало и конец хода выделены на доске');
await page.click('#rp-last');
ok(await page.$eval('#rp-next', b => b.disabled), 'нельзя уйти за последний ход');
await page.click('#rp-first');
ok((await page.$$('#rp-board .sq.last')).length === 0, 'при возврате в начало подсветка снимается');
await page.click('#rp-back');
ok(await visible(page, '#screen-history.active #history [data-watch]'), 'из просмотра возвращаемся к истории, а не в рейтинг');
await page.click('#history .history-item [data-an]');
await page.waitForFunction(() => document.querySelector('.acc-cards') !== null, { timeout: 120000 });
ok(true, 'разбор посчитан: карточки точности появились');
const accText = await text(page, '.acc-cards');
ok(/%/.test(accText), 'точность сторон показана');
ok((await page.$$('#an-moves .mv-row')).length >= 1, 'размеченный список ходов');
await page.click('#nav-first');
await sleep(300);
ok(await visible(page, '#an-board .board'), 'доска разбора с навигацией');
const gapAn = await page.evaluate(() => {
  const nav = document.querySelector('.an-nav').getBoundingClientRect();
  const ex = document.getElementById('an-explain').getBoundingClientRect();
  return Math.round(ex.top - nav.bottom);
});
ok(gapAn >= 12, `карточка разбора хода не наползает на плеер (зазор ${gapAn}px)`);
ok(await page.$eval('#an-moves', n => getComputedStyle(n).overflowY === 'auto'), 'список ходов прокручивается внутри себя, а не растягивает страницу');
const scrollBefore = await page.evaluate(() => {
  const nav = document.querySelector('.an-nav');
  window.scrollTo(0, Math.max(0, Math.round(nav.getBoundingClientRect().top + window.scrollY - 480)));
  return window.scrollY;
});
await sleep(200);
for (const sel of ['#nav-last', '#nav-first', '#nav-next', '#nav-prev']) {
  await page.evaluate(s => document.querySelector(s).click(), sel);
  await sleep(250);
}
const scrollAfter = await page.evaluate(() => window.scrollY);
ok(Math.abs(scrollAfter - scrollBefore) <= 1, `плеер не сдвигает страницу (${scrollBefore} → ${scrollAfter})`);

console.log('— Обучение: каталог курсов —');
await page.evaluate(() => document.querySelector('#tabbar [data-tab="learn"]').click());
await sleep(700);
ok((await page.$$('#learn-list .pack-card')).length === 17, '17 курсов в каталоге');
ok((await page.$$('#learn-list .chip')).length === 6, 'фильтры разделов на месте');
const bundleTxt = await text(page, '#learn-list .bundle-card');
ok(bundleTxt ? (/149/.test(bundleTxt) && /15 платных/.test(bundleTxt) && /89 уроков/.test(bundleTxt)) : true,
  bundleTxt ? 'пакет платных курсов: 149⭐ за 89 уроков' : 'премиум — пакет курсов не предлагается');
await page.evaluate(() => [...document.querySelectorAll('#learn-list .chip')].find(c => c.textContent === 'Эндшпиль').click());
await sleep(400);
ok((await page.$$('#learn-list .pack-card')).length === 3, 'фильтр «Эндшпиль» показывает 3 курса');
await page.evaluate(() => [...document.querySelectorAll('#learn-list .chip')].find(c => c.textContent === 'Все').click());
await sleep(400);
await page.evaluate(() => [...document.querySelectorAll('#learn-list .pack-card')].find(n => n.textContent.includes('Матовые')).click());
await sleep(500);
ok(!(await visible(page, '.modal [data-a=yes]')), 'матовые конструкции без окна покупки');
ok((await page.$$('#learn-list .lesson-item')).length === 8, 'бесплатные Матовые конструкции открывают все 8 уроков');
await page.evaluate(() => document.querySelector('#learn-list .lesson-item').click());
await sleep(900);
ok(await visible(page, '#ls-board .board'), 'урок открылся с доской');
ok((await text(page, '#ls-text')).length > 20, 'текст урока показан');

console.log('— Турниры —');
await page.evaluate(() => window.__cc_nav('home'));
await sleep(500);
ok(await visible(page, '#btn-tourney'), 'кнопка «Турнир» на главной');
await page.evaluate(() => document.querySelector('#btn-tourney').click());
await sleep(700);
ok(await visible(page, '#tr-create'), 'лобби турниров открылось');
await page.evaluate(() => {
  document.querySelector('#tr-name').value = 'E2E Кубок';
  document.querySelector('#tr-size .choice[data-v="8"]').click();
  document.querySelector('#tr-tc .choice[data-v="none"]').click();
});
await page.evaluate(() => document.querySelector('#tr-create').click());
await sleep(1500);
const tcode = await text(page, '.tour-code.big');
ok(/^T[A-Z0-9]{4}$/.test(tcode), 'турнир создан, код показан: ' + tcode);
ok((await page.$$('.tp-row')).length === 8, 'список участников на 8 мест');
ok(await visible(page, '#t-share'), 'кнопка приглашения друзей');
await page.click('#t-copy');
await page.waitForSelector('[data-invite-link]', { visible: true });
ok(await page.$eval('[data-invite-link]', (n, c) => n.value.endsWith('#tour=' + c), tcode),
  'при отказе ссылка на нужный турнир доступна для ручного копирования');
await page.click('[data-invite-done]');
await page.evaluate(() => { delete navigator.clipboard; delete document.execCommand; });

// второй игрок заходит по коду в отдельном контексте
const tctx = await browser.createBrowserContext();
const tp2 = await tctx.newPage();
await tp2.setViewport({ width: 420, height: 900 });
tp2.on('pageerror', e => errors.push('tp2: ' + e.message));
await tp2.goto(BASE, { waitUntil: 'networkidle2' });
await tp2.evaluate(() => { localStorage.setItem('cc_demo_id', JSON.stringify('e2e-tour-2')); localStorage.setItem('cc_demo_name', JSON.stringify('Соперник')); });
await tp2.reload({ waitUntil: 'networkidle2' });
await sleep(900);
await tp2.evaluate(async c => { const { openTournament } = await import('/js/tourney.js?v=club-7'); openTournament(c, true); }, tcode);
await sleep(1500);
ok(/2\/8/.test(await text(tp2, '.tour-head .th-row')), 'второй игрок видит турнир и счёт 2/8');
await page.waitForSelector('#t-start', { visible: true, timeout: 15000 });
await page.$eval('#t-start', button => button.click());
await page.waitForFunction(() => document.querySelectorAll('.br-col').length === 3, { timeout: 15000 }).catch(() => {});
await sleep(600);
ok((await page.$$('.br-col')).length === 3, 'сетка на 8: три раунда');
ok((await page.$$('.br-match')).length === 7, 'в сетке 7 матчей (4+2+1)');
ok((await page.$$('.br-slot.win')).length >= 1, 'проходы (bye) отмечены как победы');
await sleep(300);
ok(await visible(page, '#t-play') || await visible(tp2, '#t-play'), 'кнопка «Играть» у готовой пары');
await tctx.close();

console.log('— Ошибки консоли —');
const realErrors = errors.filter(e => !e.includes('favicon') && !e.includes('telegram.org') && !e.includes('net::ERR'));
ok(realErrors.length === 0, 'нет JS-ошибок на страницах' + (realErrors.length ? ': ' + realErrors.slice(0, 5).join(' | ') : ''));

await browser.close();
console.log(`\nE2E итог: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
