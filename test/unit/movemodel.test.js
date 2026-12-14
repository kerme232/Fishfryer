import { test } from "node:test";
import assert from "node:assert/strict";
import { FEATURES, featuresOf, baseSeconds, chanceOf, moveExpectations } from "../../website/app/forensics/movemodel.js";
import { assessPlayer, assessAcross, expectationsOf, signalsOf } from "../../website/app/forensics/score.js";
import { fitLogistic, fitLogLinear } from "../../tools/calibrate/logit.js";
import { mulberry32 } from "../../website/app/forensics/cusum.js";

const CURVE = [[600, 130, 0.28, 0.3], [1000, 100, 0.33, 0.38], [1400, 75, 0.38, 0.46], [1800, 55, 0.43, 0.54], [2200, 38, 0.48, 0.62]];
// A hand-made per-move model. The top move is easier to find the further it leads the second
// best, and when it's obvious. Losses are bigger where only one move is good.
const k = FEATURES.length;
const coef = (o) => FEATURES.map((f) => o[f] ?? 0);
const MOVES = {
  features: k,
  top: { blitz: coef({ intercept: -1.6, rating: 0.2, gap2: 0.6, obvious: 2 }) },
  loss: { blitz: coef({ intercept: 2.5, gap2: 0.5 }) },
};
const SPREAD = { lossMove: 1.4, lossGame: 0.2, lossPlayer: 0.2, topMove: 1, topGame: 0.03, topPlayer: 0.04, onlyMove: 1, onlyGame: 0.05, onlyPlayer: 0.06 };
const MODEL = { curves: { blitz: CURVE }, spread: SPREAD, rho: 0.5, rhoGrowth: 0.2, moves: MOVES };
const FLAT = { ...MODEL, moves: null };
const GAME = { id: "m", timeClass: "blitz", timeControl: { kind: "live", base: 180, inc: 2 }, white: { name: "W", rating: 1200 }, black: { name: "B", rating: 1200 } };

let ply = 0;
const mv = (o = {}) => ({
  ply: ++ply, moveNumber: 12 + Math.ceil(ply / 2), color: "w", pending: false, book: false, opening: false, forced: false, first: false,
  contested: true, loss: 0, rank: 1, onlyMove: false, obvious: false, sharp: false, legal: 30, winGap: 3, winGap3: 6, bestCapture: false,
  spent: 5, clockBefore: 150, winBefore: 50, valueAfter: 0, missedMate: false, ...o,
});
// Easy: obvious recaptures with a big lead. Hard: two or three moves about equally good.
const easy = () => mv({ obvious: true, winGap: 40, winGap3: 60, bestCapture: true, sharp: true });
const hard = () => mv({ winGap: 1, winGap3: 2 });

test("the features: one per name, the clock as a share of the starting time, none in daily games", () => {
  const s = mv({ clockBefore: 18 });
  const x = featuresOf(s, 1600, 180);
  assert.equal(x.length, FEATURES.length);
  assert.equal(x[FEATURES.indexOf("intercept")], 1);
  assert.equal(x[FEATURES.indexOf("rating")], 1);
  assert.ok(Math.abs(x[FEATURES.indexOf("clock")] - 0.1) < 1e-9);
  assert.equal(x[FEATURES.indexOf("no clock")], 0);
  assert.equal(baseSeconds(GAME), 180);
  assert.equal(baseSeconds({ timeClass: "daily", timeControl: { kind: "daily", days: 3 } }), null);
  const daily = featuresOf(s, 1600, null);
  assert.equal(daily[FEATURES.indexOf("clock")], 0);
  assert.equal(daily[FEATURES.indexOf("no clock")], 1);
});

test("without a per-move model (or one fitted on other features), the typical values for the rating are used", () => {
  ply = 0;
  const tell = [...Array(10)].map(() => mv());
  assert.equal(moveExpectations(tell, 1200, GAME, FLAT), null);
  assert.equal(moveExpectations(tell, 1200, GAME, { ...MODEL, moves: { ...MOVES, features: k - 1 } }), null);
  assert.equal(moveExpectations(tell, 1200, { ...GAME, timeClass: "rapid" }, MODEL), null);
  const e = expectationsOf(tell, [], 1200, GAME, { loss: 85, top: 0.355, only: 0.42 }, FLAT);
  assert.ok(Math.abs(e.pTop - 3.55) < 1e-9 && Math.abs(e.lossExp - 850) < 1e-9 && e.perMove === null);
});

test("in easy positions more top moves are expected than in hard ones, and finding hard ones counts for more", () => {
  ply = 0;
  const easyGame = [...Array(20)].map(easy);
  ply = 0;
  const hardGame = [...Array(20)].map(hard);
  const a = assessPlayer({ stats: easyGame, color: "w", game: GAME, model: MODEL, key: "e|w" });
  const b = assessPlayer({ stats: hardGame, color: "w", game: GAME, model: MODEL, key: "h|w" });
  assert.ok(a.expected.top > 0.85 && b.expected.top < 0.3, `${a.expected.top} ${b.expected.top}`);
  assert.equal(a.expected.positions, true);
  assert.equal(a.perMove.length, 20);
  // Both played the top move every time, which says much more in the hard game.
  const top = (x) => x.signals.find((s) => s.id === "top").z;
  assert.ok(top(b) > 2 * top(a), `${top(b)} vs ${top(a)}`);
  // Judged by the rating's single typical value, the two games look the same.
  const fa = assessPlayer({ stats: easyGame, color: "w", game: GAME, model: FLAT, key: "e|w" });
  const fb = assessPlayer({ stats: hardGame, color: "w", game: GAME, model: FLAT, key: "h|w" });
  assert.ok(Math.abs(top(fa) - top(fb)) < 1e-9);
});

test("expectations add up across games", () => {
  ply = 0;
  const g1 = assessPlayer({ stats: [...Array(12)].map(easy), color: "w", game: { ...GAME, id: "1" }, model: MODEL, key: "1|w" });
  ply = 0;
  const g2 = assessPlayer({ stats: [...Array(18)].map(hard), color: "w", game: { ...GAME, id: "2" }, model: MODEL, key: "2|w" });
  const across = assessAcross([g1, g2], MODEL);
  const want = (g1.totals.pTop + g2.totals.pTop) / 30;
  assert.ok(Math.abs(across.expected.top - want) < 1e-12);
  const sig = signalsOf({ ...g1.totals }, null, 1, SPREAD);
  assert.deepEqual(sig.map((s) => Math.round(s.z * 1e6)), g1.signals.map((s) => Math.round(s.z * 1e6)));
});

test("the fitters find known coefficients again", () => {
  const rnd = mulberry32(5);
  const X = [];
  const y = [];
  const yl = [];
  for (let i = 0; i < 20000; i++) {
    const x = [1, rnd() * 2 - 1, rnd() * 3];
    X.push(x);
    y.push(rnd() < chanceOf(x, [-0.5, 1.2, 0.8]) ? 1 : 0);
    // Poisson-ish counts with mean exp(1 + 0.5 x1 + 0.3 x2).
    const mean = Math.exp(1 + 0.5 * x[1] + 0.3 * x[2]);
    let n = 0;
    for (let L = Math.exp(-mean), p = rnd(); p > L; p *= rnd()) n++;
    yl.push(n);
  }
  const b = fitLogistic(X, y, { lambda: 0.1 });
  assert.ok(Math.abs(b[0] + 0.5) < 0.1 && Math.abs(b[1] - 1.2) < 0.1 && Math.abs(b[2] - 0.8) < 0.1, b.join());
  const c = fitLogLinear(X, yl, { lambda: 0.1 });
  assert.ok(Math.abs(c[0] - 1) < 0.05 && Math.abs(c[1] - 0.5) < 0.05 && Math.abs(c[2] - 0.3) < 0.05, c.join());
});
