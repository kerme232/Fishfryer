// One player in one game, or in several games, compared with what's normal for their rating.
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
//
// How much a player's numbers can stray from the typical value for their rating has
// three parts: chance from move to move; good and bad days (game to game); and how strong
// the player really is compared with their rating (a new account, a fast improver, a
// player who does better at slow games). The last part doesn't shrink with more games,
// so no number of games can make a strong but honest player look like an engine.

import { telling } from "./moves.js";
import { expected } from "./baseline.js";
import { changePoint, seedOf } from "./cusum.js";
import { timing } from "./timing.js";

export const MIN_MOVES = 8; // fewer telling moves than this: nothing to say
export const SHIFT_P = 0.01; // a mid-game shift must be this unlikely by chance
export const SHIFT_AFTER = 15; // and the better stretch must average at most 15 cp lost
export const SHIFT_MOVES = 8; // over at least 8 telling moves
// Spreads, as standard deviations. Per game and per player they split 0.6 : 0.8 of the
// one-game totals used before (25% of the mean loss, 6 and 8 percentage points), so a
// single game is judged exactly as before.
export const SPREAD = {
  lossMove: 1.6, // per-move losses vary about 1.6× their mean
  lossGame: 0.15, // good and bad days, as a share of the mean
  lossPlayer: 0.2, // true strength vs rating, as a share of the mean
  topGame: 0.036,
  topPlayer: 0.048,
  onlyGame: 0.048,
  onlyPlayer: 0.064,
};
const RHO = 0.5;

// Across games, the three signals increasingly measure the same thing (how strong the
// player really is), so they are treated as more closely related the more games there are.
export const rhoFor = (games) => RHO + 0.3 * (1 - 1 / Math.max(1, games));

export const LEVELS = {
  "no-rating": "No rating to compare with",
  "not-enough": "Too few telling moves",
  typical: "Typical for this rating",
  unusual: "Unusual for this rating",
  "very-unusual": "Very unusual for this rating",
};

export function combine(zs, rho = RHO) {
  const k = zs.length;
  if (!k) return null;
  return zs.reduce((a, b) => a + b, 0) / Math.sqrt(k + k * (k - 1) * rho);
}

// The signals from counts: t = { n, lossSum, top, faced, found } over `games` games, and
// the typical values exp = { loss, top, only } for the same moves.
export function signalsOf(t, exp, games = 1) {
  const out = [];
  const lossShare = SPREAD.lossMove ** 2 / t.n + SPREAD.lossGame ** 2 / games + SPREAD.lossPlayer ** 2;
  const avgLoss = t.lossSum / t.n;
  const sdLoss = exp.loss * Math.sqrt(lossShare);
  out.push({ id: "loss", value: avgLoss, expected: exp.loss, sd: sdLoss, z: (exp.loss - avgLoss) / sdLoss });

  const top = t.top / t.n;
  const sdTop = Math.sqrt((exp.top * (1 - exp.top)) / t.n + SPREAD.topGame ** 2 / games + SPREAD.topPlayer ** 2);
  out.push({ id: "top", value: top, expected: exp.top, sd: sdTop, z: (top - exp.top) / sdTop });

  if (t.faced >= 3) {
    const rate = t.found / t.faced;
    const sdOnly = Math.sqrt((exp.only * (1 - exp.only)) / t.faced + SPREAD.onlyGame ** 2 / games + SPREAD.onlyPlayer ** 2);
    out.push({ id: "only", value: rate, found: t.found, faced: t.faced, expected: exp.only, sd: sdOnly, z: (rate - exp.only) / sdOnly });
  }
  return out;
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
  const faced = tell.filter((s) => s.onlyMove && !s.obvious);
  const totals = {
    n,
    lossSum: tell.reduce((a, s) => a + s.loss, 0),
    top: tell.filter((s) => s.rank === 1).length,
    faced: faced.length,
    found: faced.filter((s) => s.rank === 1).length,
  };
  const out = { color, player: side, moves: n, totals, expected: exp, signals: [], patterns: [], notes: [], timing: time, z: null, level: "not-enough" };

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

  out.signals = signalsOf(totals, exp, 1);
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

// One player across several games: the per-game results of assessPlayer, pooled.
// Games without a level (too few telling moves, no rating) are counted but not used.
export function assessAcross(assessments) {
  const used = assessments.filter((a) => a.signals.length);
  const out = {
    games: used.length,
    skipped: assessments.length - used.length,
    moves: 0,
    signals: [],
    expected: null,
    patterns: {},
    z: null,
    level: "not-enough",
  };
  for (const a of assessments) for (const p of a.patterns) out.patterns[p.id] = (out.patterns[p.id] || 0) + 1;
  if (!used.length) return out;

  const t = { n: 0, lossSum: 0, top: 0, faced: 0, found: 0 };
  const w = { loss: 0, top: 0, only: 0 };
  for (const a of used) {
    for (const k of Object.keys(t)) t[k] += a.totals[k];
    w.loss += a.expected.loss * a.totals.n;
    w.top += a.expected.top * a.totals.n;
    w.only += a.expected.only * a.totals.faced;
  }
  // Typical values for the same moves: each game's own typical value, weighted by its moves.
  const exp = { loss: w.loss / t.n, top: w.top / t.n, only: t.faced ? w.only / t.faced : used[0].expected.only };
  out.moves = t.n;
  out.expected = exp;
  out.signals = signalsOf(t, exp, used.length);
  out.z = combine(out.signals.map((s) => s.z), rhoFor(used.length));
  out.level = levelOf(out.z);
  return out;
}
