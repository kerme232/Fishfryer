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
// Precision over recall:
//   - players rated STRONG_RATING or more, and titled players, get no level and no
//     patterns ("N/A"): strong players legitimately play engine-like chess, and the
//     baselines up there rest on very few games;
//   - a shift is set aside when the ten moves from its start show a human at the board
//     (a big unforced mistake, a missed mate in one, a premove) or when the opponent gave
//     away material in the ten moves before it, early in the game (VETO below). Only that
//     window is affected: a mistake elsewhere in the game never clears or taints it.
//
// How much a player's numbers can stray from the typical value for their rating has
// three parts: chance from move to move; good and bad days (game to game); and how strong
// the player really is compared with their rating (a new account, a fast improver, a
// player who does better at slow games). The last part doesn't shrink with more games,
// so no number of games can make a strong but honest player look like an engine.

import { telling } from "./moves.js";
import { typical } from "./baseline.js";
import { CALIBRATION } from "./calibration.js";
import { changePoint, seedOf } from "./cusum.js";
import { timing } from "./timing.js";

export const MIN_MOVES = 8; // fewer telling moves than this: nothing to say
export const SHIFT_P = 0.01; // a mid-game shift must be this unlikely by chance
export const SHIFT_AFTER = 15; // and the better stretch must average at most 15 cp lost
export const SHIFT_MOVES = 8; // over at least 8 telling moves
export const STRONG_RATING = 2100; // at or above this rating, or with a title: not judged
export const VETO = {
  span: 10, // moves: the stretch a veto is looked for in (from the shift's first move on)
  blunder: 250, // an unforced move that lost more than this many centipawns
  premove: 0.4, // a move made in less than this many seconds
  gift: 300, // the opponent's move lost at least this much…
  giftEval: 400, // …and left the player more than this far ahead
  giftBefore: 15, // …before this move number
};
// How far an honest player's numbers stray from the typical value, as standard deviations,
// and how closely the three signals are related: measured, like the typical values
// (forensics/calibration.js). lossMove: per-move losses vary about that many times their
// mean. lossGame, lossPlayer: good and bad days, and true strength vs rating, as shares of
// the mean. topMove, onlyMove: the move-to-move chance part, relative to a coin with the
// typical odds. topGame/topPlayer, onlyGame/onlyPlayer: shares (0.05 = 5 percentage points).
export const SPREAD = CALIBRATION.spread;
const RHO = CALIBRATION.rho;

// Everything a judgement depends on; the calibration scripts pass their own.
export const MODEL = { curves: CALIBRATION.curves, spread: SPREAD, rho: RHO, rhoGrowth: CALIBRATION.rhoGrowth };

// Across games, the three signals increasingly measure the same thing (how strong the
// player really is), so they are treated as more closely related the more games there are.
export const rhoFor = (games, model = MODEL) => Math.min(0.95, model.rho + model.rhoGrowth * (1 - 1 / Math.max(1, games)));

export const LEVELS = {
  "no-rating": "No rating to compare with",
  "not-enough": "Too few telling moves",
  typical: "Typical for this rating",
  unusual: "Unusual for this rating",
  "very-unusual": "Very unusual for this rating",
  strong: `Not judged: rated ${STRONG_RATING} or more`,
  titled: "Not judged: titled player",
};

// chess.com shows FIDE and national titles (GM, IM, FM, CM, NM and the women's titles).
export function cleanTitle(title) {
  const t = String(title || "").trim().toUpperCase();
  return /^W?[A-Z]{2}$/.test(t) ? t : "";
}

// Signs of a human at the board that set a shift aside. Looked for only in the VETO.span
// moves from the shift's first move (the opponent's gift: in the span before it too).
export function vetoesFor(stats, color, fromMove) {
  const to = fromMove + VETO.span - 1;
  const out = [];
  for (const s of stats) {
    if (s.pending) continue;
    if (s.color === color && s.moveNumber >= fromMove && s.moveNumber <= to) {
      if (!s.forced && s.loss !== null && s.loss > VETO.blunder) out.push({ id: "blunder", ply: s.ply, moveNumber: s.moveNumber, loss: s.loss });
      if (s.missedMate) out.push({ id: "missed-mate", ply: s.ply, moveNumber: s.moveNumber });
      if (!s.first && s.spent !== null && s.spent < VETO.premove) out.push({ id: "premove", ply: s.ply, moveNumber: s.moveNumber, spent: s.spent });
    }
    if (s.color !== color && s.moveNumber < VETO.giftBefore && s.moveNumber >= fromMove - VETO.span && s.moveNumber <= to &&
        s.loss !== null && s.loss >= VETO.gift && s.valueAfter !== null && -s.valueAfter > VETO.giftEval) {
      out.push({ id: "gift", ply: s.ply, moveNumber: s.moveNumber, loss: s.loss });
    }
  }
  return out.sort((a, b) => a.ply - b.ply);
}

const VETO_TEXT = {
  blunder: (v) => `a ${Math.round(v.loss)} cp mistake at move ${v.moveNumber}`,
  "missed-mate": (v) => `a missed mate in one at move ${v.moveNumber}`,
  premove: (v) => `a ${v.spent.toFixed(1)} s premove at move ${v.moveNumber}`,
  gift: (v) => `the opponent giving away material at move ${v.moveNumber}`,
};
export const vetoText = (v) => VETO_TEXT[v.id](v);

export function combine(zs, rho = RHO) {
  const k = zs.length;
  if (!k) return null;
  return zs.reduce((a, b) => a + b, 0) / Math.sqrt(k + k * (k - 1) * rho);
}

// The signals from counts: t = { n, lossSum, top, faced, found } over `games` games, and
// the typical values exp = { loss, top, only } for the same moves.
export function signalsOf(t, exp, games = 1, spread = SPREAD) {
  const out = [];
  const lossShare = spread.lossMove ** 2 / t.n + spread.lossGame ** 2 / games + spread.lossPlayer ** 2;
  const avgLoss = t.lossSum / t.n;
  const sdLoss = exp.loss * Math.sqrt(lossShare);
  out.push({ id: "loss", value: avgLoss, expected: exp.loss, sd: sdLoss, z: (exp.loss - avgLoss) / sdLoss });

  const top = t.top / t.n;
  const sdTop = Math.sqrt((spread.topMove ** 2 * exp.top * (1 - exp.top)) / t.n + spread.topGame ** 2 / games + spread.topPlayer ** 2);
  out.push({ id: "top", value: top, expected: exp.top, sd: sdTop, z: (top - exp.top) / sdTop });

  if (t.faced >= 3) {
    const rate = t.found / t.faced;
    const sdOnly = Math.sqrt((spread.onlyMove ** 2 * exp.only * (1 - exp.only)) / t.faced + spread.onlyGame ** 2 / games + spread.onlyPlayer ** 2);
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
// titles: { "<lowercase username>": "GM", … } as far as known.
export function assessPlayer({ stats, color, game, key, titles = {}, model = MODEL }) {
  const side = color === "w" ? game.white : game.black;
  const tell = telling(stats, color);
  const n = tell.length;
  const exp = typical(game.timeClass, side.rating, model.curves);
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
  const title = cleanTitle(titles[String(side.name).toLowerCase()]);
  const out = { color, player: side, title, moves: n, totals, expected: exp, signals: [], patterns: [], setAside: [], notes: [], timing: time, z: null, level: "not-enough" };

  if (!side.rating) {
    out.level = "no-rating";
    out.notes.push("The game has no rating for this player, so there is nothing to compare with.");
    return out;
  }
  if (title || side.rating >= STRONG_RATING) {
    out.level = title ? "titled" : "strong";
    out.notes.push(title
      ? `${title}: titled players aren't judged. Strong players legitimately play engine-like chess.`
      : `Rated ${side.rating}: players rated ${STRONG_RATING} or more aren't judged. Strong players legitimately play engine-like chess, and the typical values up there rest on very few games.`);
    return out;
  }
  const decided = mine.filter((s) => !s.contested).length;
  if (decided && decided >= n) out.notes.push(`${decided} of this player's ${mine.length} moves came in positions that were already decided. Those are left out: in a won or lost position almost any move looks accurate.`);
  if (n < MIN_MOVES) {
    out.notes.unshift(`Only ${n} telling move${n === 1 ? "" : "s"} (after the opening, with a real choice, before the game was decided). FishFryer needs at least ${MIN_MOVES}.`);
    return out;
  }

  out.signals = signalsOf(totals, exp, 1, model.spread);
  out.z = combine(out.signals.map((s) => s.z), model.rho);
  out.level = levelOf(out.z);

  // Sudden lasting improvement.
  const series = tell.map((s) => Math.min(s.loss, 300));
  const cp = changePoint(series, { seed: seedOf(key || "") });
  if (cp && cp.p < SHIFT_P && cp.after < cp.before && cp.after <= SHIFT_AFTER && n - cp.at >= SHIFT_MOVES) {
    const from = tell[cp.at];
    const prevTelling = tell[Math.max(0, cp.at - 3)];
    const pause = time && time.longThinks.find((t) => t.ply >= prevTelling.ply && t.ply <= from.ply && t.winBefore !== null && t.winBefore <= 40);
    const pattern = {
      id: pause ? "pause-then-shift" : "shift",
      fromMove: from.moveNumber,
      before: cp.before,
      after: cp.after,
      movesAfter: n - cp.at,
      p: cp.p,
      pause: pause || null,
    };
    const vetoes = vetoesFor(stats, color, from.moveNumber);
    if (vetoes.length) {
      out.setAside.push({ ...pattern, vetoes });
      out.notes.push(`An improvement from move ${from.moveNumber} on was set aside because of ${vetoes.map(vetoText).join(", ")}.`);
    } else {
      out.patterns.push(pattern);
    }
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
// If any game is "titled" or "strong", so is the whole: those players aren't judged.
export function assessAcross(assessments, model = MODEL) {
  const na = assessments.find((a) => a.level === "titled") || assessments.find((a) => a.level === "strong");
  const used = na ? [] : assessments.filter((a) => a.signals.length);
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
  if (na) {
    out.level = na.level;
    out.title = na.title || "";
    out.skipped = 0;
    out.notJudged = assessments.length;
    return out;
  }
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
  out.signals = signalsOf(t, exp, used.length, model.spread);
  out.z = combine(out.signals.map((s) => s.z), rhoFor(used.length, model));
  out.level = levelOf(out.z);
  return out;
}
