import { STORM_POOL } from './data-puzzles.js';

export const STORM_RULES = Object.freeze({ seconds: 180, penalty: 10, comboBonus: 5, correctDelay: 380, wrongDelay: 700 });
export const STORM_CHALLENGE_CODE = /^[A-Za-z0-9_-]{24}$/;
export const STORM_RULES_VERSION = 1;
const POOL = STORM_POOL.filter(p => p.solution.length === 1);
const BY_ID = new Map(POOL.map(p => [p.id, p]));
const BANDS = Array.from({ length: 4 }, (_, i) =>
  POOL.slice(Math.floor(POOL.length * i / 4), Math.floor(POOL.length * (i + 1) / 4)));

export function buildStormQueue(random = Math.random) {
  return BANDS.flatMap(band => {
    const a = [...band];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  });
}

export function stormQueueFromIds(ids) {
  if (!Array.isArray(ids) || ids.length !== POOL.length || new Set(ids).size !== POOL.length) return null;
  let start = 0;
  for (const band of BANDS) {
    const allowed = new Set(band.map(p => p.id));
    if (ids.slice(start, start + band.length).some(id => !allowed.has(id))) return null;
    start += band.length;
  }
  return ids.map(id => BY_ID.get(id));
}

export function isStormAnswer(uci, expected) {
  // Non-promotion solution strings omit the promotion character; only proper moves reach the UI.
  return uci === expected || (expected.length === 4 && uci.slice(0, 4) === expected);
}
