// One player in one game, or in several games, compared with what's normal for their rating.
//
// Up to five signals, each turned into a z-score (how many standard deviations more
// engine-like than normal):
//   average loss      centipawns lost per telling move
//   top-move share    how often the engine's first choice was played
//   engine's choices  how often one of the engine's first three choices was played
//   only moves found  of the positions where only one move worked (and it wasn't obvious)
//   move-time variety how even the move times were (forensics/timing.js, variety): people mix
//                     quick replies with long thinks, relayed engine moves tend to come evenly
// The engine's choices and the move times need a measured calibration; until there is one,
// only the first, second and fourth are used.
// "Normal" is worked out move by move when the calibration has a per-move model
// (forensics/movemodel.js): what a typical player of this rating does in each of these very
// positions, so an easy game doesn't flatter anyone and a hard one doesn't hide anything.
// Without it, the single typical values for the rating are used.
// The signals are combined allowing for how closely they go together (their measured
// correlations, CALIBRATION.corr, or a single CALIBRATION.rho), so several moderate signals
// don't add up to more than they're worth. The combined z also says how rare the numbers are
// among ordinary players of the same rating (rarity: "about 1 in N").
//
// Turning points (forensics/moves.js, TURNING) are counted on their own: positions where the
// player was worse or level and one move was more than 2 pawns better than the rest. Someone
// who looks up only a move or two a game would look them up there; one game says almost
// nothing, but across many games finding far more of them than is typical stands out. Across
// games that's reported as a pattern, not folded into the level.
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
import { moveExpectations } from "./movemodel.js";
import { CALIBRATION } from "./calibration.js";
import { changePoint, seedOf } from "./cusum.js";
import { timing, variety, expectedSpread } from "./timing.js";

export const MIN_MOVES = 8; // fewer telling moves than this: nothing to say
export const SHIFT_P = 0.01; // a mid-game shift must be this unlikely by chance
export const SHIFT_AFTER = 15; // and the better stretch must average at most 15 cp lost
export const SHIFT_MOVES = 8; // over at least 8 telling moves
export const STRONG_RATING = 2100; // at or above this rating, or with a title: not judged
export const TURNING_Z = 3; // across games, turning points found this far above typical: a pattern
export const TURNING_MIN = 10; // …over at least this many turning points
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

// Everything a judgement depends on; the calibration scripts pass their own. moves: the
// per-move model (forensics/movemodel.js), when there is one; clock: the typical move-time
// spread (forensics/timing.js, expectedSpread); corr: how closely the signals go together.
export const MODEL = {
  curves: CALIBRATION.curves, spread: SPREAD, rho: RHO, rhoGrowth: CALIBRATION.rhoGrowth,
  moves: CALIBRATION.moves || null, clock: CALIBRATION.clock || null, corr: CALIBRATION.corr || null,
};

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

// How closely two signals go together over this many games: measured for one game (corr.one)
// and growing as more games are pooled (corr.growth), since more and more they measure the
// same thing, how strong the player really is.
export function corrAt(corr, a, b, games = 1) {
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  const one = corr.one[key] ?? 0;
  const growth = (corr.growth && corr.growth[key]) ?? 0;
  return Math.max(-0.95, Math.min(0.95, one + growth * (1 - 1 / Math.max(1, games))));
}

// The signals' z-scores as one: their sum over its standard deviation given how closely they
// go together (with the measured correlations, else the single rho).
export function combineSignals(signals, games = 1, model = MODEL) {
  if (!signals.length) return null;
  if (!model.corr) return combine(signals.map((s) => s.z), games > 1 ? rhoFor(games, model) : model.rho);
  let num = 0;
  let den = 0;
  for (const a of signals) {
    num += a.z;
    for (const b of signals) den += a.id === b.id ? 1 : corrAt(model.corr, a.id, b.id, games);
  }
  return num / Math.sqrt(Math.max(den, 1e-9));
}

// The chance of a z-score this high or higher on a bell curve (the upper tail).
function erfc(x) {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
export const upperTail = (z) => 0.5 * erfc(z / Math.SQRT2);

// How rare a combined z is among ordinary players of the same rating: about 1 in N (N ≥ 1),
// read off the bell curve, which the calibration checks against honest players' games.
export function rarity(z) {
  if (z === null || z === undefined || !Number.isFinite(z)) return null;
  return 1 / upperTail(z);
}

// What a typical player of this rating would score on these very moves (`tell`, and the
// only-move positions among them, `faced`): with the per-move model, from each position
// (finding a hard move counts for a lot, an obvious one for little); without it, the single
// typical values `exp` for the rating. Sums, so they add up across games:
//   pTop, vTop    expected top moves, and their chance variance (the sum of p(1 − p))
//   pOnly, vOnly  the same on the only-move positions
//   pTurn, vTurn  the same on the turning points (only with the per-move model)
//   pTop3, vTop3  expected moves among the engine's first three choices (only with a model
//                 for them)
//   lossExp, lossExp2  expected centipawns lost, and the sum of the squared per-move values
export function expectationsOf(tell, faced, rating, game, exp, model = MODEL) {
  const per = moveExpectations(tell, rating, game, model);
  const n = tell.length;
  if (!per) {
    return {
      pTop: n * exp.top, vTop: n * exp.top * (1 - exp.top),
      pOnly: faced.length * exp.only, vOnly: faced.length * exp.only * (1 - exp.only),
      lossExp: n * exp.loss, lossExp2: n * exp.loss ** 2,
      perMove: null,
    };
  }
  const at = new Map(tell.map((s, i) => [s, per[i]]));
  const out = { pTop: 0, vTop: 0, pOnly: 0, vOnly: 0, pTurn: 0, vTurn: 0, lossExp: 0, lossExp2: 0 };
  const top3 = per.every((e) => e.top3 !== null);
  if (top3) Object.assign(out, { pTop3: 0, vTop3: 0 });
  per.forEach((e, i) => {
    out.pTop += e.top;
    out.vTop += e.top * (1 - e.top);
    out.lossExp += e.loss;
    out.lossExp2 += e.loss ** 2;
    if (top3) {
      out.pTop3 += e.top3;
      out.vTop3 += e.top3 * (1 - e.top3);
    }
    if (tell[i].turning) {
      out.pTurn += e.top;
      out.vTurn += e.top * (1 - e.top);
    }
  });
  for (const s of faced) {
    const p = at.get(s).top;
    out.pOnly += p;
    out.vOnly += p * (1 - p);
  }
  out.perMove = tell.map((s, i) => ({ ply: s.ply, top: per[i].top, top3: per[i].top3, loss: per[i].loss }));
  return out;
}

const EXPECTATION_KEYS = ["pTop", "vTop", "pOnly", "vOnly", "pTurn", "vTurn", "pTop3", "vTop3", "lossExp", "lossExp2"];
const COUNT_KEYS = ["n", "lossSum", "top", "top3", "faced", "found", "turns", "turnsFound", "clockGames", "clockDev", "clockSpread", "clockExpected"];

// The signals from counts: t = { n, lossSum, top, faced, found } over `games` games, with
// the expectations from expectationsOf for the same moves (or, if t has none, from the
// typical values exp = { loss, top, only }).
export function signalsOf(t, exp, games = 1, spread = SPREAD) {
  const e = t.pTop === undefined
    ? { pTop: t.n * exp.top, vTop: t.n * exp.top * (1 - exp.top), pOnly: t.faced * exp.only, vOnly: t.faced * exp.only * (1 - exp.only), lossExp: t.n * exp.loss, lossExp2: t.n * exp.loss ** 2 }
    : t;
  const out = [];
  // Per move, losses stray about lossMove times their own expected value; for the average,
  // that's lossMove² · Σμ² / (Σμ)² as a share (1/n when every move expects the same).
  const expLoss = e.lossExp / t.n;
  const lossShare = (spread.lossMove ** 2 * e.lossExp2) / e.lossExp ** 2 + spread.lossGame ** 2 / games + spread.lossPlayer ** 2;
  const avgLoss = t.lossSum / t.n;
  const sdLoss = expLoss * Math.sqrt(lossShare);
  out.push({ id: "loss", value: avgLoss, expected: expLoss, sd: sdLoss, z: (expLoss - avgLoss) / sdLoss });

  const top = t.top / t.n;
  const expTop = e.pTop / t.n;
  const sdTop = Math.sqrt((spread.topMove ** 2 * e.vTop) / t.n ** 2 + spread.topGame ** 2 / games + spread.topPlayer ** 2);
  out.push({ id: "top", value: top, expected: expTop, sd: sdTop, z: (top - expTop) / sdTop });

  if (e.pTop3 !== undefined && t.top3 !== undefined && spread.top3Game !== undefined) {
    const rate = t.top3 / t.n;
    const exp3 = e.pTop3 / t.n;
    const sd3 = Math.sqrt(((spread.top3Move ?? 1) ** 2 * e.vTop3) / t.n ** 2 + spread.top3Game ** 2 / games + spread.top3Player ** 2);
    out.push({ id: "top3", value: rate, expected: exp3, sd: sd3, z: (rate - exp3) / sd3 });
  }

  if (t.faced >= 3) {
    const rate = t.found / t.faced;
    const expOnly = e.pOnly / t.faced;
    const sdOnly = Math.sqrt((spread.onlyMove ** 2 * e.vOnly) / t.faced ** 2 + spread.onlyGame ** 2 / games + spread.onlyPlayer ** 2);
    out.push({ id: "only", value: rate, found: t.found, faced: t.faced, expected: expOnly, sd: sdOnly, z: (rate - expOnly) / sdOnly });
  }

  // Move times: how much more even than typical (the spread's shortfall), averaged over the
  // games that have enough moves with time in hand.
  if (t.clockGames && spread.clockGame !== undefined) {
    const dev = t.clockDev / t.clockGames;
    const sdClock = Math.sqrt(spread.clockGame ** 2 / t.clockGames + spread.clockPlayer ** 2);
    out.push({ id: "clock", value: t.clockSpread / t.clockGames, expected: t.clockExpected / t.clockGames, games: t.clockGames, sd: sdClock, z: dev / sdClock });
  }
  return out;
}

// Turning points found, against what's typical for the rating in those very positions
// (needs the per-move model): { faced, found, expected, sd, z }, z null below 1 position.
export function turningOf(t, games = 1, spread = SPREAD) {
  if (!t.turns || t.pTurn === undefined) return { faced: t.turns || 0, found: t.turnsFound || 0, expected: null, sd: null, z: null };
  const rate = t.turnsFound / t.turns;
  const exp = t.pTurn / t.turns;
  const sd = Math.sqrt((spread.turnMove ?? 1) ** 2 * t.vTurn / t.turns ** 2 + (spread.turnGame ?? 0) ** 2 / games + (spread.turnPlayer ?? 0) ** 2);
  return { faced: t.turns, found: t.turnsFound, expected: t.pTurn, rate, expectedRate: exp, sd, z: (rate - exp) / sd };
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
  const typ = typical(game.timeClass, side.rating, model.curves);
  const time = timing(stats, color, game);
  const mine = stats.filter((s) => s.color === color && !s.pending && !s.book && !s.forced);
  const faced = tell.filter((s) => s.onlyMove && !s.obvious);
  const { perMove, ...expectations } = side.rating && n ? expectationsOf(tell, faced, side.rating, game, typ, model) : { perMove: null };
  const turns = tell.filter((s) => s.turning);
  const v = variety(stats, color, game);
  const vExp = v ? expectedSpread(v, side.rating, game, model) : null;
  const totals = {
    n,
    lossSum: tell.reduce((a, s) => a + s.loss, 0),
    top: tell.filter((s) => s.rank === 1).length,
    top3: tell.filter((s) => s.inLines).length,
    faced: faced.length,
    found: faced.filter((s) => s.rank === 1).length,
    turns: turns.length,
    turnsFound: turns.filter((s) => s.rank === 1).length,
    clockGames: vExp === null ? 0 : 1,
    clockDev: vExp === null ? 0 : vExp - v.spread,
    clockSpread: vExp === null ? 0 : v.spread,
    clockExpected: vExp === null ? 0 : vExp,
    ...expectations,
  };
  // What a typical player of this rating would score on these moves (with the per-move
  // model, in these very positions).
  const exp = n && totals.pTop !== undefined
    ? { loss: totals.lossExp / n, top: totals.pTop / n, only: faced.length ? totals.pOnly / faced.length : typ.only, positions: !!perMove }
    : { ...typ, positions: false };
  const title = cleanTitle(titles[String(side.name).toLowerCase()]);
  const out = { color, player: side, title, moves: n, totals, expected: exp, perMove, signals: [], patterns: [], setAside: [], notes: [], timing: time, variety: v ? { ...v, expected: vExp } : null, turning: turningOf(totals, 1, model.spread), z: null, rarity: null, level: "not-enough" };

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
  out.z = combineSignals(out.signals, 1, model);
  out.rarity = rarity(out.z);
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
    turning: null,
    z: null,
    rarity: null,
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

  // Counts and expectations add up across games (a count or expectation only some games have
  // is left out for all of them).
  const t = {};
  for (const k of [...COUNT_KEYS, ...EXPECTATION_KEYS]) {
    if (used.every((a) => a.totals[k] !== undefined)) t[k] = used.reduce((acc, a) => acc + a.totals[k], 0);
  }
  const exp = { loss: t.lossExp / t.n, top: t.pTop / t.n, only: t.faced ? t.pOnly / t.faced : used[0].expected.only, positions: used.every((a) => a.expected.positions) };
  out.moves = t.n;
  out.expected = exp;
  out.signals = signalsOf(t, exp, used.length, model.spread);
  out.z = combineSignals(out.signals, used.length, model);
  out.rarity = rarity(out.z);
  out.level = levelOf(out.z);
  out.turning = turningOf(t, used.length, model.spread);
  if (out.turning.z !== null && out.turning.faced >= TURNING_MIN && out.turning.z >= TURNING_Z) {
    out.patterns["turning-points"] = 1;
  }
  return out;
}

// ---- performance rating ---------------------------------------------------------------------------

export const IPR_MIN = 200;
export const IPR_MAX = 2400; // above the ratings the calibration measured: shown as "2400+"
const IPR_STEP = 10;

// The rating at which these moves would be exactly typical, from the moves alone (not the
// results): how much was lost, how often the engine's first choice and one of its first three
// were played, and the only moves found, against what's typical in these very positions. And the
// range of ratings for which they would still be within ordinary game-to-game variation (z
// between −2 and 2, leaving out how strong the player really is: that's what is being measured).
// items: [{ stats, color, game }], the player's games. null below MIN_MOVES telling moves in all.
// low and high are clamped to IPR_MIN and IPR_MAX (lowOpen, highOpen: the range goes on).
export function performanceRating(items, model = MODEL) {
  const games = items.map(({ stats, color, game }) => {
    const tell = telling(stats, color);
    const faced = tell.filter((s) => s.onlyMove && !s.obvious);
    return {
      game, tell, faced,
      counts: {
        n: tell.length,
        lossSum: tell.reduce((a, s) => a + s.loss, 0),
        top: tell.filter((s) => s.rank === 1).length,
        top3: tell.filter((s) => s.inLines).length,
        faced: faced.length,
        found: faced.filter((s) => s.rank === 1).length,
      },
    };
  }).filter((g) => g.counts.n >= MIN_MOVES);
  if (!games.length) return null;
  const spread = { ...model.spread, lossPlayer: 0, topPlayer: 0, top3Player: 0, onlyPlayer: 0 };
  const zAt = (rating) => {
    const t = {};
    let top3 = true;
    for (const g of games) {
      const { perMove, ...e } = expectationsOf(g.tell, g.faced, rating, g.game, typical(g.game.timeClass, rating, model.curves), model);
      if (e.pTop3 === undefined) top3 = false;
      for (const [k, v] of Object.entries({ ...g.counts, ...e })) if (v !== undefined) t[k] = (t[k] || 0) + v;
    }
    if (!top3) delete t.pTop3;
    const signals = signalsOf(t, null, games.length, spread);
    return combineSignals(signals, games.length, model);
  };
  const grid = [];
  for (let r = IPR_MIN; r <= IPR_MAX; r += IPR_STEP) grid.push([r, zAt(r)]);
  // z falls as the rating rises (more is expected of a stronger player).
  const crossing = (level) => {
    if (grid[0][1] <= level) return { at: IPR_MIN, open: true };
    for (let i = 1; i < grid.length; i++) {
      const [r1, z1] = grid[i - 1];
      const [r2, z2] = grid[i];
      if (z2 <= level) return { at: Math.round(r1 + ((z1 - level) / (z1 - z2)) * (r2 - r1)), open: false };
    }
    return { at: IPR_MAX, open: true };
  };
  const mid = crossing(0);
  const low = crossing(2);
  const high = crossing(-2);
  return {
    rating: mid.at, below: mid.open && mid.at === IPR_MIN, above: mid.open && mid.at === IPR_MAX,
    low: low.at, lowOpen: low.open, high: high.at, highOpen: high.open,
    games: games.length, moves: games.reduce((a, g) => a + g.counts.n, 0),
  };
}
