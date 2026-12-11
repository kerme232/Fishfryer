// Time versus difficulty, from the clock times in a live game.
//
// People think longer when only one move works and it isn't obvious; they also miss
// many of those moves. Finding nearly all of them at the same steady pace as easy moves
// is unusual. Moves in time trouble, premoves, the opening (book and moves 1–12) and forced
// moves are left out.

import { median } from "./moves.js";

export const SCRAMBLE_SECONDS = 15; // below this (or 10% of the base time) a player is in time trouble
export const PREMOVE_SECONDS = 0.3;

const cv = (xs) => {
  if (xs.length < 2) return null;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  if (!m) return null;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
  return sd / m;
};

// A "long think": at least 30 s, and at least 4 times the player's usual time.
export function longThinkLimit(times) {
  return Math.max(30, 4 * (median(times) || 0));
}

// The calm moves of one player, sorted by how hard they were. null if the game has no
// live clock. Each group holds the per-move stats (with .spent).
export function timeGroups(stats, color, game) {
  const tc = game.timeControl;
  if (!tc || tc.kind !== "live") return null;
  const mine = stats.filter((s) => s.color === color && !s.pending && !s.opening && !s.first && s.spent !== null);
  const calm = mine.filter((s) => !s.forced && s.clockBefore !== null && s.clockBefore >= Math.max(SCRAMBLE_SECONDS, 0.1 * tc.base) && s.spent >= PREMOVE_SECONDS);
  const hard = calm.filter((s) => s.contested && s.onlyMove && !s.obvious);
  return {
    mine,
    calm,
    easy: calm.filter((s) => s.contested && !s.sharp),
    sharp: calm.filter((s) => s.contested && s.sharp && !(s.onlyMove && !s.obvious)),
    hard,
    found: hard.filter((s) => s.rank === 1),
    missed: hard.filter((s) => s.rank !== 1),
  };
}

export function timing(stats, color, game) {
  const g = timeGroups(stats, color, game);
  if (!g) return null;
  const { mine, calm, easy, hard, found } = g;
  const limit = longThinkLimit(mine.map((s) => s.spent));
  const medianEasy = median(easy.map((s) => s.spent));
  const medianFound = median(found.map((s) => s.spent));
  const ratio = medianEasy && medianFound !== null ? medianFound / medianEasy : null;
  const spread = cv(found.map((s) => s.spent));
  const flat = found.length >= 5 && found.length / hard.length >= 0.8 && ratio !== null && ratio <= 1.2 && spread !== null && spread <= 0.5;

  return {
    calmMoves: calm.length,
    medianEasy,
    medianFound,
    hard: hard.length,
    found: found.length,
    ratio,
    spread,
    flat,
    limit,
    longThinks: mine.filter((s) => s.spent >= limit).map((s) => ({ ply: s.ply, moveNumber: s.moveNumber, spent: s.spent, winBefore: s.winBefore })),
  };
}
