// Pick a next available lesson without changing purchase access or course order.
export function nextLesson({ packs, lessons, completed, last, canOpen }) {
  const valid = new Map(lessons.map(lesson => [lesson.id, lesson]));
  const done = new Set(completed.filter(id => valid.has(id)));
  const byPack = new Map(packs.map(pack => [pack.id, pack]));
  const accessible = packId => byPack.has(packId) && canOpen(byPack.get(packId));
  const latest = valid.get(last);
  const completedPacks = [...done].reverse().map(id => valid.get(id).pack);
  const priorities = [
    ...(latest ? [latest.pack] : []),
    ...completedPacks,
    ...packs.filter(p => p.free).map(p => p.id),
    ...packs.map(p => p.id),
  ];
  for (const id of new Set(priorities)) {
    if (!accessible(id)) continue;
    const available = lessons.filter(l => l.pack === id);
    const lesson = latest?.pack === id && !done.has(latest.id) ? latest : available.find(l => !done.has(l.id));
    if (!lesson) continue;
    const started = Boolean(latest && accessible(latest.pack)) || completedPacks.some(accessible);
    return {
      pack: byPack.get(id), lesson, started, position: available.indexOf(lesson) + 1,
      total: available.length, completed: available.filter(l => done.has(l.id)).length,
    };
  }
  return null;
}
