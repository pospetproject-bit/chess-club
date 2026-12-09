// Ежедневные задания клуба: 3 задания в день, одинаковые для всех игроков.
// Прогресс считается по дневным счётчикам пользователя (db.bumpDaily).
import { dailySet, dayIndex } from '../public/js/data-puzzles.js';

export const QUEST_POOL = [
  { id: 'puzzles3', metric: 'puzzles', target: 3, ico: '🧩', title: 'Тактик дня', desc: 'Реши 3 задачи', reward: { hints: 1 } },
  { id: 'puzzles7', metric: 'puzzles', target: 7, ico: '🧠', title: 'Разминка мозга', desc: 'Реши 7 задач', reward: { hints: 2 } },
  { id: 'games2', metric: 'games', target: 2, ico: '♟', title: 'Игровой день', desc: 'Сыграй 2 партии', reward: { hints: 1 } },
  { id: 'win1', metric: 'wins', target: 1, ico: '🏆', title: 'Вкус победы', desc: 'Выиграй партию', reward: { hints: 1 } },
  { id: 'win3', metric: 'wins', target: 3, ico: '🔥', title: 'Победный настрой', desc: 'Выиграй 3 партии', reward: { analysis: 1 } },
  { id: 'lesson1', metric: 'lessons', target: 1, ico: '📖', title: 'Ученик клуба', desc: 'Пройди 1 урок', reward: { hints: 1 } },
  { id: 'lesson3', metric: 'lessons', target: 3, ico: '🎓', title: 'День обучения', desc: 'Пройди 3 урока', reward: { analysis: 1 } },
  { id: 'storm1', metric: 'storm_runs', target: 1, ico: '⚡', title: 'Штормовой заплыв', desc: 'Пройди «Шторм задач»', reward: { hints: 1 } },
  { id: 'storm10', metric: 'storm_solved', target: 10, ico: '🌩', title: 'Молния', desc: 'Реши 10 задач в «Шторме»', reward: { hints: 2 } },
  { id: 'daily5', metric: 'daily_set', target: 5, ico: '📅', title: 'Набор дня', desc: 'Реши все 5 задач набора дня', reward: { analysis: 1 } },
  { id: 'botwin2', metric: 'bot_wins', target: 2, ico: '🤖', title: 'Укротитель бота', desc: 'Обыграй бота дважды', reward: { hints: 1 } },
  { id: 'friend1', metric: 'friend_games', target: 1, ico: '⚔️', title: 'Клубная партия', desc: 'Сыграй партию с другом', reward: { analysis: 1 } },
];

export const BONUS = { id: 'bonus', ico: '🎁', title: 'Все задания дня', desc: 'Забери все три награды', reward: { hints: 2 } };

export const today = () => new Date().toISOString().slice(0, 10);

// детерминированный выбор трёх заданий на день (без повторов одной метрики)
export function dayQuests(day = dayIndex()) {
  const out = [];
  const used = new Set();
  let x = (day * 2654435761) >>> 0;
  const next = () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; };
  let guard = 0;
  while (out.length < 3 && guard++ < 200) {
    const q = QUEST_POOL[Math.floor(next() * QUEST_POOL.length)];
    if (used.has(q.metric)) continue;
    used.add(q.metric); out.push(q);
  }
  return out;
}

export const rewardText = r => r.hints ? `+${r.hints} 💡` : r.analysis ? `+${r.analysis} 📊` : '';

export function emptyDaily(day = today()) {
  return {
    day, puzzles: 0, games: 0, wins: 0, bot_wins: 0, friend_games: 0,
    lessons: 0, storm_runs: 0, storm_solved: 0, daily_set: 0, claimed: [],
  };
}

// привести дневные счётчики к сегодняшнему дню
export function rollDaily(u, day = today()) {
  if (!u.daily || u.daily.day !== day) u.daily = emptyDaily(day);
  u.daily.claimed ||= [];
  return u.daily;
}

export function isDailySetPuzzle(pid, day = dayIndex()) {
  return dailySet(5, day).some(p => p.id === pid);
}

// представление заданий для клиента
export function questView(u, day = today()) {
  const d = rollDaily(u, day);
  const list = dayQuests().map(q => {
    const progress = Math.min(q.target, d[q.metric] || 0);
    const done = progress >= q.target;
    return {
      id: q.id, ico: q.ico, title: q.title, desc: q.desc, target: q.target,
      progress, done, claimed: d.claimed.includes(q.id), reward: q.reward, reward_text: rewardText(q.reward),
    };
  });
  const allDone = list.every(q => q.done);
  return {
    day, quests: list,
    bonus: {
      id: BONUS.id, ico: BONUS.ico, title: BONUS.title, desc: BONUS.desc,
      ready: allDone, claimed: d.claimed.includes(BONUS.id),
      reward: BONUS.reward, reward_text: rewardText(BONUS.reward),
    },
    streak: u.quest_streak?.count || 0,
    daily_puzzles: dailySet(5).map(p => p.id),
  };
}

// забрать награду; возвращает {ok, reward} либо {ok:false,error}
export function claimQuest(u, id, day = today()) {
  const d = rollDaily(u, day);
  const list = dayQuests();
  let reward = null;
  if (id === BONUS.id) {
    if (!list.every(q => (d[q.metric] || 0) >= q.target)) return { ok: false, error: 'not ready' };
    reward = BONUS.reward;
  } else {
    const q = list.find(x => x.id === id);
    if (!q) return { ok: false, error: 'unknown quest' };
    if ((d[q.metric] || 0) < q.target) return { ok: false, error: 'not done' };
    reward = q.reward;
  }
  if (d.claimed.includes(id)) return { ok: false, error: 'already claimed' };
  d.claimed.push(id);
  if (reward.hints) u.hints += reward.hints;
  if (reward.analysis) u.analysis_credits += reward.analysis;
  // стрик заданий: все три + бонус забраны сегодня
  if (id === BONUS.id) {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const st = u.quest_streak || { day: '', count: 0 };
    u.quest_streak = { day, count: st.day === yesterday ? st.count + 1 : 1 };
    u.quest_best = Math.max(u.quest_best || 0, u.quest_streak.count);
  }
  return { ok: true, reward, reward_text: rewardText(reward) };
}
