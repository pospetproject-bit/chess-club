// Challenge scoring is intentionally isolated from /api/storm (records, quests, rank).
import { Chess } from '../public/vendor/chess.js';
import { STORM_RULES, isStormAnswer, stormQueueFromIds } from '../public/js/storm-challenge.js';

export function verifyStormChallengeRun(ids, proof) {
  const queue = stormQueueFromIds(ids);
  if (!queue?.length || !Array.isArray(proof?.moves) || proof.moves.length > 300
      || !Number.isInteger(proof.elapsed) || proof.elapsed <= 0 || proof.elapsed > 3_600_000) return null;
  let deadline = STORM_RULES.seconds * 1000, next = 0;
  let score = 0, mistakes = 0, combo = 0, bestCombo = 0;
  for (const [i, step] of proof.moves.entries()) {
    if (!Array.isArray(step) || step.length !== 2) return null;
    const [elapsed, uci] = step;
    if (!Number.isInteger(elapsed) || elapsed < next || elapsed >= deadline || elapsed > proof.elapsed
        || typeof uci !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
    const puzzle = queue[i % queue.length];
    const game = new Chess(puzzle.fen);
    try {
      if (!game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' })) return null;
    } catch { return null; }
    if (isStormAnswer(uci, puzzle.solution[0])) {
      score++; combo++; bestCombo = Math.max(bestCombo, combo);
      if (combo % 5 === 0) deadline += STORM_RULES.comboBonus * 1000;
      next = elapsed + STORM_RULES.correctDelay - 2;
    } else {
      mistakes++; combo = 0; deadline -= STORM_RULES.penalty * 1000;
      next = elapsed + STORM_RULES.wrongDelay - 2;
    }
  }
  if (proof.elapsed < deadline) return null;
  return { score, mistakes, bestCombo };
}
