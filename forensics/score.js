// One player in one game, compared with what's normal for their rating.
//
// Three signals, each turned into a z-score (how many standard deviations more
// engine-like than normal):
//   average loss      centipawns lost per telling move
//   top-move share    how often the engine's first choice was played
//   only moves found  of the positions where only one move worked (and it wasn't obvious)
// They are combined assuming they are fairly strongly related (correlation 0.5), so
// three moderate signals don't add up to more than they're worth.
//
// Two patterns are reported on their own, not folded into the level:
//   a sudden lasting improvement mid-game (CUSUM change point), especially right after a
//   long pause in a worse position; and finding hard moves at a flat, steady pace.
//
// The level says how unusual the numbers are, never why. A single game is weak evidence.

import { telling } from "./moves.js";
import { expected } from "./baseline.js";
import { changePoint, seedOf } from "./cusum.js";
import { timing } from "./timing.js";

export const MIN_MOVES = 8; // fewer telling moves than this: nothing to say
export const SHIFT_P = 0.01; // a mid-game shift must be this unlikely by chance
export const SHIFT_AFTER = 15; // and the better stretch must average at most 15 cp lost
export const SHIFT_MOVES = 8; // over at least 8 telling moves
const SPREAD_PER_MOVE = 1.6; // per-move losses vary about 1.6× their mean
const SPREAD_GAME = 0.25; // and players have good and bad days (25% of the mean)
const TOP_GAME_SD = 0.06;
const ONLY_GAME_SD = 0.08;
const RHO = 0.5;

export const LEVELS = {
  "no-rating": "No rating to compare with",
  "not-enough": "Too few telling moves",
  typical: "Typical for this rating",
  unusual: "Unusual for this rating",
  "very-unusual": "Very unusual for this rating",
};

export function combine(zs) {
  const k = zs.length;
  if (!k) return null;
  return zs.reduce((a, b) => a + b, 0) / Math.sqrt(k + k * (k - 1) * RHO);
}

export function levelOf(z) {
  if (z === null) return "not-enough";
  if (z >= 3) return "very-unusual";
  if (z >= 2) return "unusual";
  return "typical";
}

// key: "<game id>|<color>", seeds the change-point test so results don't vary between runs.
// The game's own players are always left out of the baseline it is judged against.
export function assessPlayer({ stats, color, game, samples, key }) {
  const side = color === "w" ? game.white : game.black;
  const tell = telling(stats, color);
  const n = tell.length;
  const exp = expected(samples, game.timeClass, side.rating, game.id);
  const time = timing(stats, color, game);
  const mine = stats.filter((s) => s.color === color && !s.pending && !s.book && !s.forced);
  const out = { color, player: side, moves: n, expected: exp, signals: [], patterns: [], notes: [], timing: time, z: null, level: "not-enough" };

  if (!side.rating) {
    out.level = "no-rating";
    out.notes.push("The game has no rating for this player, so there is nothing to compare with.");
    return out;
  }
  const decided = mine.filter((s) => !s.contested).length;
  if (decided && decided >= n) out.notes.push(`${decided} of this player's ${mine.length} moves came in positions that were already decided. Those are left out: in a won or lost position almost any move looks accurate.`);
  if (n < MIN_MOVES) {
    out.notes.unshift(`Only ${n} telling move${n === 1 ? "" : "s"} (after the opening, with a real choice, before the game was decided). FishFryer needs at least ${MIN_MOVES}.`);
    return out;
  }

  // Average loss.
  const avgLoss = tell.reduce((a, s) => a + s.loss, 0) / n;
  const sdLoss = exp.loss * Math.sqrt(SPREAD_PER_MOVE ** 2 / n + SPREAD_GAME ** 2);
  out.signals.push({ id: "loss", value: avgLoss, expected: exp.loss, sd: sdLoss, z: (exp.loss - avgLoss) / sdLoss });

  // Top-move share.
  const top = tell.filter((s) => s.rank === 1).length / n;
  const sdTop = Math.sqrt((exp.top * (1 - exp.top)) / n + TOP_GAME_SD ** 2);
  out.signals.push({ id: "top", value: top, expected: exp.top, sd: sdTop, z: (top - exp.top) / sdTop });

  // Only moves found.
  const faced = tell.filter((s) => s.onlyMove && !s.obvious);
  if (faced.length >= 3) {
    const found = faced.filter((s) => s.rank === 1).length;
    const rate = found / faced.length;
    const sdOnly = Math.sqrt((exp.only * (1 - exp.only)) / faced.length + ONLY_GAME_SD ** 2);
    out.signals.push({ id: "only", value: rate, found, faced: faced.length, expected: exp.only, sd: sdOnly, z: (rate - exp.only) / sdOnly });
  }

  out.z = combine(out.signals.map((s) => s.z));
  out.level = levelOf(out.z);

  // Sudden lasting improvement.
  const series = tell.map((s) => Math.min(s.loss, 300));
  const cp = changePoint(series, { seed: seedOf(key || "") });
  if (cp && cp.p < SHIFT_P && cp.after < cp.before && cp.after <= SHIFT_AFTER && n - cp.at >= SHIFT_MOVES) {
    const from = tell[cp.at];
    const prevTelling = tell[Math.max(0, cp.at - 3)];
    const pause = time && time.longThinks.find((t) => t.ply >= prevTelling.ply && t.ply <= from.ply && t.winBefore !== null && t.winBefore <= 40);
    out.patterns.push({
      id: pause ? "pause-then-shift" : "shift",
      fromMove: from.moveNumber,
      before: cp.before,
      after: cp.after,
      movesAfter: n - cp.at,
      p: cp.p,
      pause: pause || null,
    });
  }

  if (time && time.flat) out.patterns.push({ id: "flat-time", found: time.found, hard: time.hard, medianFound: time.medianFound, medianEasy: time.medianEasy });

  const sharp = tell.filter((s) => s.sharp).length;
  if (sharp / n < 0.1) {
    const lead = sharp ? `Only ${sharp} of ${n} telling moves` : `None of the ${n} telling moves`;
    out.notes.push(`${lead} had one clearly best option. When several moves are about equally good, accurate play is common.`);
  }
  return out;
}
