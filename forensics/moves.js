// Per-move numbers from the engine's view of every position in a game.
//
// positions[i] is the analysis of the position before ply i+1 (positions[N] is the
// final position): { depth, legal, terminal: null | "checkmate" | "draw",
// lines: [{ uci, score: { cp } | { mate } }] } with scores from White's point of view.

import { Chess } from "../vendor/chess.js";
import { MATE, cpOf, clamp, winPercent } from "./evals.js";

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

// White's-view score of a position as a number (terminal positions included).
export function valueOf(position) {
  if (!position) return null;
  if (position.terminal === "checkmate") return position.sideToMove === "w" ? -MATE : MATE;
  if (position.terminal === "draw") return 0;
  return position.lines.length ? cpOf(position.lines[0].score) : null;
}

export function moveStats(game, positions) {
  return game.plies.map((ply, i) => {
    const before = positions[i];
    const after = positions[i + 1];
    const base = { ply: ply.ply, moveNumber: ply.moveNumber, color: ply.color, san: ply.san, uci: ply.uci, spent: ply.spent, clock: ply.clock, first: ply.first, forced: ply.legal === 1 };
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

    return {
      ...base,
      depth: before.depth,
      rank: rankIndex >= 0 ? rankIndex + 1 : null,
      best: best ? best.uci : null,
      bestSan: best ? sanOf(ply.fenBefore, best.uci) : "",
      loss,
      winLoss,
      gap,
      winGap,
      evalAfter: after.terminal ? { terminal: after.terminal, value: valueOf(after) } : after.lines[0] ? after.lines[0].score : null,
    };
  });
}

// Plain per-side totals for one game. Forced moves don't count: there was no choice.
export function sideTotals(stats, color) {
  const mine = stats.filter((s) => s.color === color && !s.pending && !s.forced && s.loss !== null);
  const n = mine.length;
  const times = stats.filter((s) => s.color === color && s.spent !== null && !s.first).map((s) => s.spent).sort((a, b) => a - b);
  return {
    moves: n,
    topMove: n ? mine.filter((s) => s.rank === 1).length / n : null,
    top3: n ? mine.filter((s) => s.rank !== null).length / n : null,
    avgLoss: n ? mine.reduce((a, s) => a + s.loss, 0) / n : null,
    medianTime: times.length ? times[Math.floor((times.length - 1) / 2)] : null,
  };
}
