// The advanced numbers: the engine's top three moves, turning points, move-time variety,
// combining signals using measured correlations, rarity, and the performance rating.
import { test } from "node:test";
import assert from "node:assert/strict";
import { moveStats, TURNING, TOP_LINES } from "../../website/app/forensics/moves.js";
import { FEATURES, featuresOf, chanceOf, expectedOf } from "../../website/app/forensics/movemodel.js";
import { variety, expectedSpread, VARIETY_MOVES } from "../../website/app/forensics/timing.js";
import {
  assessPlayer, assessAcross, combine, combineSignals, corrAt, rarity, upperTail, turningOf, performanceRating,
  TURNING_Z, TURNING_MIN, IPR_MIN, IPR_MAX,
} from "../../website/app/forensics/score.js";
import { mulberry32 } from "../../website/app/forensics/cusum.js";
import { zText, rarityText, rarityShort, iprText, bits } from "../../ui/forensic-text.js";

const coef = (o) => FEATURES.map((f) => o[f] ?? 0);
const CURVE = [[600, 130, 0.28, 0.3], [1000, 100, 0.33, 0.38], [1400, 75, 0.38, 0.46], [1800, 55, 0.43, 0.54], [2200, 38, 0.48, 0.62]];
const MOVES = {
  features: FEATURES.length,
  top: { blitz: coef({ intercept: -0.6, rating: 0.25, gap2: 0.3, obvious: 2 }) },
  top3: { blitz: coef({ intercept: 0.4, rating: 0.25, gap2: 0.2, obvious: 2 }) },
  loss: { blitz: coef({ intercept: 4.4, rating: -0.35, gap2: 0.1 }) },
};
const SPREAD = {
  lossMove: 1.3, lossGame: 0.2, lossPlayer: 0.25, topMove: 1, topGame: 0.01, topPlayer: 0.05, onlyMove: 1, onlyGame: 0.02, onlyPlayer: 0.08,
  top3Move: 1, top3Game: 0.015, top3Player: 0.05, turnMove: 1, turnGame: 0, turnPlayer: 0, clockGame: 0.15, clockPlayer: 0.15,
};
const CORR = {
  one: { "loss|top": 0.55, "loss|top3": 0.55, "loss|only": 0.5, "clock|loss": 0.08, "top|top3": 0.6, "only|top": 0.55, "clock|top": 0.07, "only|top3": 0.25, "clock|top3": 0.07, "clock|only": 0.08 },
  growth: { "loss|top": 0.1, "top|top3": 0.1 },
};
const CLOCK = { blitz: [0.6, 0.02, 0, 0.05] };
const MODEL = { curves: { blitz: CURVE }, spread: SPREAD, rho: 0.55, rhoGrowth: 0.1, moves: MOVES, clock: CLOCK, corr: CORR };
const GAME = { id: "a", timeClass: "blitz", timeControl: { kind: "live", base: 180, inc: 2 }, white: { name: "W", rating: 1200 }, black: { name: "B", rating: 1200 } };

let ply = 0;
const mv = (o = {}) => ({
  ply: ++ply, moveNumber: 12 + Math.ceil(ply / 2), color: "w", pending: false, book: false, opening: false, forced: false, first: false,
  contested: true, loss: 0, rank: 1, inLines: true, onlyMove: false, obvious: false, sharp: false, legal: 30, winGap: 3, winGap3: 6,
  bestCapture: false, spent: 5, clockBefore: 150, winBefore: 50, evalBefore: 0, turning: false, valueAfter: 0, missedMate: false, ...o,
});

// A made-up game by a typical player of `rating`, with each move's odds taken from the test
// model. Options mix in a share of engine moves, or turning points found at a set rate.
function played(seed, rating, { engine = 0, turnings = 0, turningFound = null, spent = null } = {}) {
  const rnd = mulberry32(seed);
  ply = 0;
  return [...Array(24)].map((_, i) => {
    const turning = i < turnings;
    const s = mv({ turning, evalBefore: turning ? -50 : 0 });
    const x = featuresOf(s, rating, 180);
    const p = chanceOf(x, MOVES.top.blitz);
    const p3 = chanceOf(x, MOVES.top3.blitz);
    const mu = expectedOf(x, MOVES.loss.blitz);
    const best = rnd() < engine || rnd() < (turning && turningFound !== null ? turningFound : p);
    const in3 = best || rnd() < Math.max(0, p3 - p) / (1 - p);
    return { ...s, rank: best ? 1 : in3 ? 2 : null, inLines: in3, loss: best ? 0 : (mu / (1 - p)) * (0.5 + rnd()), spent: spent ? spent(rnd) : 1 + rnd() * rnd() * 40 };
  });
}

test("moveStats marks the engine's first three choices and the turning points", () => {
  const game = { startFen: "", plies: [
    { ply: 1, moveNumber: 20, color: "w", san: "x", uci: "a2a3", spent: 3, clock: 100, clockBefore: 103, legal: 20, fenBefore: "8/8/8/8/8/8/P7/K6k w - - 0 1" },
    { ply: 2, moveNumber: 20, color: "b", san: "y", uci: "h1g1", spent: 3, clock: 100, clockBefore: 103, legal: 20, fenBefore: "8/8/8/8/8/P7/8/K6k b - - 0 1" },
  ] };
  const pos = (lines, side) => ({ depth: 16, legal: 20, terminal: null, sideToMove: side, lines });
  // White to move, 0.5 pawn down, the best move 2.5 pawns better than the next: a turning point.
  const positions = [
    pos([{ uci: "a2a4", score: { cp: -50 } }, { uci: "a2a3", score: { cp: -300 } }, { uci: "a1b1", score: { cp: -320 } }], "w"),
    // Black to move, 3 pawns up (-300 from White's side): not a turning point. h1g1 isn't listed.
    pos([{ uci: "h1h2", score: { cp: -300 } }, { uci: "h1g2", score: { cp: -290 } }, { uci: "h1g1x", score: { cp: -280 } }], "b"),
    pos([{ uci: "a1b1", score: { cp: -290 } }], "w"),
  ];
  const [w, b] = moveStats(game, positions, {});
  assert.equal(TOP_LINES, 3);
  assert.equal(w.evalBefore, -50);
  assert.equal(w.gap, 250);
  assert.equal(w.turning, true);
  assert.equal(w.rank, 2);
  assert.equal(w.inLines, true);
  assert.equal(b.evalBefore, 300);
  assert.equal(b.turning, false, "more than a pawn ahead");
  assert.equal(b.rank, null);
  assert.equal(b.inLines, false);
  assert.ok(TURNING.gap === 200 && TURNING.low === -400 && TURNING.high === 100);
});

test("move-time variety: the spread of log times on calm moves after the opening, as bits", () => {
  ply = 0;
  const even = [...Array(20)].map(() => mv({ spent: 5 }));
  const v = variety(even, "w", GAME);
  assert.equal(v.moves, 20);
  assert.ok(v.spread < 1e-9);
  ply = 0;
  const mixed = [...Array(20)].map((_, i) => mv({ spent: i % 2 ? 1 : 20 }));
  const m = variety(mixed, "w", GAME);
  assert.ok(Math.abs(m.spread - Math.sqrt((20 / 19) * 0.25) * Math.log(20.1 / 1.1)) < 1e-9, String(m.spread));
  assert.ok(Math.abs(m.entropy - bits(m.spread)) < 1e-9);
  assert.equal(m.quick, 10);
  ply = 0;
  const scramble = [...Array(20)].map((_, i) => mv({ clockBefore: i < 12 ? 10 : 150 }));
  assert.equal(variety(scramble, "w", GAME), null, `fewer than ${VARIETY_MOVES} moves with time in hand`);
  assert.equal(variety(mixed, "w", { ...GAME, timeControl: { kind: "daily", days: 3 } }), null);
  const exp = expectedSpread(m, 1600, GAME, MODEL);
  assert.ok(Math.abs(exp - (0.6 + 0.02 + 0.05 * Math.log(180 + 80))) < 1e-9);
  assert.equal(expectedSpread(m, 1600, GAME, { ...MODEL, clock: null }), null);
});

test("signals are combined with their measured correlations, which grow with games", () => {
  assert.equal(corrAt(CORR, "top", "loss"), 0.55);
  assert.ok(Math.abs(corrAt(CORR, "loss", "top", 5) - (0.55 + 0.1 * 0.8)) < 1e-12);
  assert.equal(corrAt(CORR, "clock", "nothing"), 0);
  const sig = [{ id: "loss", z: 2 }, { id: "top", z: 2 }];
  assert.ok(Math.abs(combineSignals(sig, 1, MODEL) - 4 / Math.sqrt(2 + 2 * 0.55)) < 1e-12);
  assert.ok(Math.abs(combineSignals(sig, 1, { ...MODEL, corr: null }) - combine([2, 2], 0.55)) < 1e-12, "without them: the single rho");
  assert.equal(combineSignals([], 1, MODEL), null);
});

test("rarity: the bell curve's upper tail, as 1 in N", () => {
  assert.ok(Math.abs(upperTail(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(upperTail(2) - 0.0227501) < 1e-6);
  assert.ok(Math.abs(upperTail(3) - 0.0013499) < 1e-6);
  assert.ok(Math.abs(upperTail(-1) - 0.8413447) < 1e-6);
  assert.ok(Math.abs(rarity(3) - 740.8) < 1);
  assert.equal(rarity(null), null);
  assert.equal(rarityText(rarity(0)), "common");
  assert.equal(rarityText(rarity(2)), "1 in 44");
  assert.equal(rarityText(rarity(3)), "1 in 740");
  assert.equal(rarityText(rarity(6)), "under 1 in a million");
  assert.equal(rarityShort(rarity(3)), "1 in 740");
  assert.equal(rarityShort(rarity(4)), "1 in 32k");
  assert.equal(rarityShort(rarity(6)), "1 in 1M+");
  assert.equal(rarityShort(Infinity), "1 in 1M+");
  assert.equal(zText(-0.31), "−0.3");
  assert.equal(zText(0.01), "0.0");
});

test("a game gets the engine's-choices and move-time signals when the calibration has them", () => {
  const stats = played(1, 1200);
  const a = assessPlayer({ stats, color: "w", game: GAME, model: MODEL, key: "a|w" });
  assert.deepEqual(a.signals.map((s) => s.id), ["loss", "top", "top3", "clock"]);
  assert.ok(a.variety && a.variety.expected > 0);
  assert.ok(Number.isFinite(a.rarity) && a.rarity >= 1);
  const plain = assessPlayer({ stats, color: "w", game: GAME, model: { ...MODEL, moves: { ...MOVES, top3: undefined }, clock: null }, key: "a|w" });
  assert.deepEqual(plain.signals.map((s) => s.id), ["loss", "top"]);
  // Evenly spaced moves: the move-time signal says so.
  const even = assessPlayer({ stats: played(1, 1200, { spent: (r) => 4 + r() }), color: "w", game: GAME, model: MODEL, key: "a|w" });
  const clockZ = (x) => x.signals.find((s) => s.id === "clock").z;
  assert.ok(clockZ(even) > 2 && clockZ(even) > clockZ(a) + 2, `${clockZ(even)} vs ${clockZ(a)}`);
});

test("turning points: counted per game, a pattern only across many games", () => {
  const one = assessPlayer({ stats: played(2, 1200, { turnings: 3, turningFound: 1 }), color: "w", game: GAME, model: MODEL, key: "t|w" });
  assert.equal(one.turning.faced, 3);
  assert.equal(one.turning.found, 3);
  assert.ok(one.turning.expected > 0 && one.turning.expected < 3);
  assert.equal(one.patterns.length, 0);
  // Two turning points a game, always found, over 30 games: rare for a 1200.
  const sharp = [...Array(30)].map((_, g) => assessPlayer({ stats: played(100 + g, 1200, { turnings: 2, turningFound: 1 }), color: "w", game: { ...GAME, id: `s${g}` }, model: MODEL, key: `s${g}|w` }));
  const p = assessAcross(sharp, MODEL);
  assert.equal(p.turning.faced, 60);
  assert.ok(p.turning.z >= TURNING_Z, String(p.turning.z));
  assert.equal(p.patterns["turning-points"], 1);
  // Found as often as a typical 1200 finds them: no pattern.
  const usual = [...Array(30)].map((_, g) => assessPlayer({ stats: played(300 + g, 1200, { turnings: 2 }), color: "w", game: { ...GAME, id: `u${g}` }, model: MODEL, key: `u${g}|w` }));
  const q = assessAcross(usual, MODEL);
  assert.ok(Math.abs(q.turning.z) < 2.5, String(q.turning.z));
  assert.equal(q.patterns["turning-points"], undefined);
  // Too few turning points: never a pattern, however many were found.
  const few = assessAcross(sharp.slice(0, 4), MODEL);
  assert.ok(few.turning.faced < TURNING_MIN);
  assert.equal(few.patterns["turning-points"], undefined);
  assert.deepEqual(turningOf({ turns: 0 }), { faced: 0, found: 0, expected: null, sd: null, z: null });
});

test("performance rating: near the rating for typical play, higher for engine play, narrower with more games", () => {
  const games = (n, rating, o) => [...Array(n)].map((_, g) => ({ stats: played(500 + g, rating, o), color: "w", game: { ...GAME, id: `p${g}`, white: { name: "W", rating } } }));
  const one = performanceRating(games(1, 1200), MODEL);
  assert.ok(one.low <= one.rating && one.rating <= one.high);
  const many = performanceRating(games(30, 1200), MODEL);
  assert.equal(many.games, 30);
  assert.ok(Math.abs(many.rating - 1200) < 300, String(many.rating));
  assert.ok(many.high - many.low < one.high - one.low, `${many.high - many.low} vs ${one.high - one.low}`);
  assert.ok(many.low <= 1200 && 1200 <= many.high, JSON.stringify(many));
  const engine = performanceRating(games(30, 1200, { engine: 0.6 }), MODEL);
  assert.ok(engine.rating > many.rating + 400, `${engine.rating} vs ${many.rating}`);
  assert.equal(performanceRating([{ stats: [], color: "w", game: GAME }], MODEL), null);
  const t = iprText(many);
  assert.equal(t.value, String(many.rating));
  assert.equal(iprText({ rating: IPR_MAX, above: true, low: 2000, high: IPR_MAX, lowOpen: false, highOpen: true }).value, `${IPR_MAX}+`);
  assert.equal(iprText({ rating: IPR_MIN, below: true, low: IPR_MIN, high: 900, lowOpen: true, highOpen: false }).range, `<${IPR_MIN}–900`);
  assert.equal(iprText({ rating: 1500, low: 600, high: 2300, lowOpen: false, highOpen: false }).narrow, false);
});
