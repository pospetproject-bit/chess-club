import { Chess } from '../vendor/chess.js';

const sameMove = (a, b) => a?.from === b?.from && a?.to === b?.to && a?.promotion === b?.promotion;
const FILES = 'abcdefgh';
const square = (file, rank) => file >= 0 && file <= 7 && rank >= 1 && rank <= 8 ? FILES[file] + rank : null;

// Never match a pattern from a centipawn or mate score. Replay both moves legally,
// require one unambiguous checkmate immediately, then inspect the final board.
export function matchMateLesson({ move, best } = {}) {
  if (!move?.before || !best || sameMove(move, best)) return null;
  try {
    const position = new Chess(move.before);
    const playedPosition = new Chess(move.before);
    playedPosition.move(move);
    if (playedPosition.isCheckmate()) return null;

    const mates = position.moves({ verbose: true }).filter(m => m.san.endsWith('#'));
    if (mates.length !== 1 || !sameMove(best, mates[0])) return null;
    const matingMove = position.move(mates[0]);
    if (!position.isCheckmate()) return null;
    const defender = position.turn();
    const king = position.board().flat().find(p => p?.color === defender && p.type === 'k');
    if (!king) return null;
    const [kingFile, kingRank] = [FILES.indexOf(king.square[0]), Number(king.square[1])];
    const checkingPieces = position.attackers(king.square, matingMove.color);
    if (checkingPieces.length !== 1 || checkingPieces[0] !== matingMove.to) return null;

    if (matingMove.piece === 'n') {
      const neighbors = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const sq = (dx || dy) && square(kingFile + dx, kingRank + dy);
        if (sq) neighbors.push(sq);
      }
      if (neighbors.every(sq => position.get(sq)?.color === defender)) return 'm2';
    }

    const home = defender === 'w' ? 1 : 8;
    if (['r', 'q'].includes(matingMove.piece) && kingRank === home && Number(matingMove.to[1]) === home) {
      const pawnRank = home === 1 ? 2 : 7;
      const wall = [-1, 0, 1].map(offset => square(kingFile + offset, pawnRank)).filter(Boolean);
      if (wall.every(sq => {
        const p = position.get(sq);
        return p?.color === defender && p.type === 'p';
      })) return 'm1';
    }
  } catch { /* Invalid, incomplete, or not a legal position. */ }
  return null;
}
