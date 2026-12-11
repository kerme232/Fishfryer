// Per-move numbers from the engine's view of every position in a game.
//
// positions[i] is the analysis of the position before ply i+1 (positions[N] is the
// final position): { depth, legal, terminal: null | "checkmate" | "draw", sideToMove,
// lines: [{ uci, score: { cp } | { mate } }] } with scores from White's point of view.

import { Chess } from "../vendor/chess.js";
import { MATE, cpOf, clamp, winPercent } from "./evals.js";

// Thresholds, in win-chance points (0–100) for the side to move.
export const SHARP_GAP = 8; // best move is clearly better than the second best
export const ONLY_GAP = 15; // only one move keeps the position: an "only move"
export const DECIDED = 90; // at or above 90% (or at or below 10%) the game is already decided

// The engine's first few choices: a move among them is "one of the engine's choices".
export const TOP_LINES = 3;

// A turning point: the player to move is worse or about level (between 4 pawns down and 1 pawn
// up, by the engine's best line) and one move is more than 2 pawns better than every other.
// Finding that move is what turns a game; someone who looks up only a move or two a game
// would look them up here.
export const TURNING = { low: -400, high: 100, gap: 200 };

// Moves 1–12 never count, even past the named lines of the opening book: prepared
// players often know 10–15 moves of theory and the standard traps, and memorised moves
// look exactly like engine moves. Only games from the normal starting position.
export const OPENING_MOVES = 12;
const START_BOARD = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";

// Engine moves -> SAN, for showing.
export function sanOf(fen, uci) {
  if (!uci) return "";
  try {
    const c = new Chess(fen);
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined }).san;
  } catch {
    return uci;
  }
}

// Is there a piece on this square (e.g. "e4") in this FEN?
export function occupied(fen, square) {
  const rows = fen.split(" ")[0].split("/");
  const file = square.charCodeAt(0) - 97;
  const row = rows[8 - Number(square[1])] || "";
  let col = 0;
  for (const ch of row) {
    if (/\d/.test(ch)) col += Number(ch);
    else {
      if (col === file) return true;
      col++;
    }
    if (col > file) return false;
  }
  return false;
}

// White's-view score of a position as a number (terminal positions included).
export function valueOf(position) {
  if (!position) return null;
  if (position.terminal === "checkmate") return position.sideToMove === "w" ? -MATE : MATE;
  if (position.terminal === "draw") return 0;
  return position.lines.length ? cpOf(position.lines[0].score) : null;
}

// options.bookPlies: how many plies from the start were opening theory (shown as "book").
// options.openingMoves: moves that never count (OPENING_MOVES); `opening` is true for those
// and for book moves.
export function moveStats(game, positions, { bookPlies = 0, openingMoves = OPENING_MOVES } = {}) {
  const standard = String(game.startFen || "").startsWith(START_BOARD);
  return game.plies.map((ply, i) => {
    const before = positions[i];
    const after = positions[i + 1];
    const book = i < bookPlies;
    const base = {
      ply: ply.ply, moveNumber: ply.moveNumber, color: ply.color, san: ply.san, uci: ply.uci,
      spent: ply.spent, clock: ply.clock, clockBefore: ply.clockBefore, first: ply.first,
      forced: ply.legal === 1, legal: ply.legal, inCheck: !!ply.inCheck, book, opening: book || (standard && ply.moveNumber <= openingMoves),
    };
    if (!before || !after) return { ...base, pending: true };

    const sign = ply.color === "w" ? 1 : -1; // turn White's view into the mover's view
    const lines = before.lines.map((l) => ({ uci: l.uci, v: sign * cpOf(l.score) }));
    const best = lines[0];
    const rankIndex = lines.findIndex((l) => l.uci === ply.uci);

    // How good the move played was, for the mover. If the engine listed it, use that
    // line's score so a top move costs exactly nothing; otherwise the position after it.
    let played;
    if (rankIndex >= 0) played = lines[rankIndex].v;
    else {
      const v = valueOf(after);
      played = v === null ? null : sign * v;
    }

    const loss = best && played !== null ? Math.max(0, clamp(best.v) - clamp(played)) : null;
    const winLoss = best && played !== null ? Math.max(0, winPercent(best.v) - winPercent(played)) : null;
    const gap = lines.length >= 2 ? clamp(lines[0].v) - clamp(lines[1].v) : null;
    const winGap = lines.length >= 2 ? winPercent(lines[0].v) - winPercent(lines[1].v) : null;
    const winGap3 = lines.length >= 3 ? winPercent(lines[0].v) - winPercent(lines[2].v) : null;
    const winBefore = best ? winPercent(best.v) : null;
    const evalBefore = best ? clamp(best.v) : null;

    // An only move that any player finds without calculating: getting out of check with
    // few choices, or taking back a piece that was just taken.
    const prev = game.plies[i - 1];
    const recapture = !!(best && prev && prev.capture && best.uci.slice(2, 4) === prev.uci.slice(2, 4) && occupied(ply.fenBefore, best.uci.slice(2, 4)));
    const obvious = (ply.inCheck && ply.legal <= 3) || ply.legal === 2 || recapture;

    // Mate in one was on the board (in any of the engine's lines) and wasn't played.
    const mateInOne = before.lines.some((l) => l.score && l.score.mate === sign);
    const missedMate = mateInOne && after.terminal !== "checkmate";

    return {
      ...base,
      depth: before.depth,
      rank: rankIndex >= 0 ? rankIndex + 1 : null,
      inLines: rankIndex >= 0 && rankIndex < TOP_LINES,
      best: best ? best.uci : null,
      bestSan: best ? sanOf(ply.fenBefore, best.uci) : "",
      loss,
      winLoss,
      gap,
      winGap,
      winGap3,
      winBefore,
      evalBefore,
      turning: evalBefore !== null && gap !== null && evalBefore >= TURNING.low && evalBefore <= TURNING.high && gap > TURNING.gap,
      bestCapture: !!(best && occupied(ply.fenBefore, best.uci.slice(2, 4))),
      sharp: winGap !== null && winGap >= SHARP_GAP,
      onlyMove: winGap !== null && winGap >= ONLY_GAP,
      obvious,
      contested: winBefore !== null && winBefore > 100 - DECIDED && winBefore < DECIDED,
      evalAfter: after.terminal ? { terminal: after.terminal, value: valueOf(after) } : after.lines[0] ? after.lines[0].score : null,
      valueAfter: played === null ? null : clamp(played), // the mover's view, cp, after the move
      missedMate,
    };
  });
}

// The moves that say something about a player: after the opening (book and moves 1–12),
// with a real choice, in a position that isn't already decided.
export function telling(stats, color) {
  return stats.filter((s) => s.color === color && !s.pending && !s.opening && !s.forced && s.contested && s.loss !== null);
}

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Plain per-side totals for one game.
export function sideTotals(stats, color) {
  const mine = telling(stats, color);
  const n = mine.length;
  const times = stats.filter((s) => s.color === color && s.spent !== null && !s.first && !s.book).map((s) => s.spent);
  return {
    moves: n,
    topMove: n ? mine.filter((s) => s.rank === 1).length / n : null,
    top3: n ? mine.filter((s) => s.rank !== null).length / n : null,
    avgLoss: n ? mine.reduce((a, s) => a + s.loss, 0) / n : null,
    medianTime: median(times),
  };
}
