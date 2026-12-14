import { test } from "node:test";
import assert from "node:assert/strict";
import { changePoint, mulberry32, seedOf } from "../../website/app/forensics/cusum.js";
import { typical, curveFor } from "../../website/app/forensics/baseline.js";
import { CALIBRATION } from "../../website/app/forensics/calibration.js";
import { FEATURES } from "../../website/app/forensics/movemodel.js";
import { assessPlayer, assessAcross, combine, levelOf, rhoFor, vetoesFor, cleanTitle, VETO, STRONG_RATING } from "../../website/app/forensics/score.js";
import { timing, timeGroups, longThinkLimit } from "../../website/app/forensics/timing.js";
import { occupied, median, telling } from "../../website/app/forensics/moves.js";
import { bookInfo, positionKey } from "../../website/app/forensics/book.js";
import { parseGame } from "../../website/app/forensics/pgn.js";
import { ITALIAN_GAME, FOOLS_MATE } from "../fixtures/book-games.js";

// ---- CUSUM ------------------------------------------------------------------------------

test("CUSUM finds a clear drop in losses, where it happens", () => {
  const rnd = mulberry32(7);
  const xs = [...Array(14)].map(() => 40 + rnd() * 60).concat([...Array(14)].map(() => rnd() * 10));
  const cp = changePoint(xs, { seed: 3 });
  assert.ok(cp.p < 0.01, `p = ${cp.p}`);
  assert.ok(Math.abs(cp.at - 14) <= 1, `at ${cp.at}`);
  assert.ok(cp.before > 40 && cp.after < 10);
});

test("CUSUM stays quiet on a steady series", () => {
  let quiet = 0;
  for (let s = 1; s <= 20; s++) {
    const rnd = mulberry32(s);
    const xs = [...Array(30)].map(() => (rnd() < 0.2 ? 150 + rnd() * 150 : rnd() * 40)); // human-like: mostly small, some big
    if (changePoint(xs, { seed: s, permutations: 499 }).p >= 0.05) quiet++;
  }
  assert.ok(quiet >= 17, `${quiet} of 20 steady series stayed quiet`);
});

test("CUSUM: too short, and the same answer every time", () => {
  assert.equal(changePoint([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), null);
  const xs = [...Array(20)].map((_, i) => (i * 37) % 50);
  assert.deepEqual(changePoint(xs, { seed: seedOf("g|w") }), changePoint(xs, { seed: seedOf("g|w") }));
});

// ---- baselines -----------------------------------------------------------------------------

// The scoring maths is tested against fixed numbers (FishFryer's old estimates), so these
// tests don't shift every time the calibration is rerun.
const OLD = [[600, 130, 0.28, 0.3], [1000, 100, 0.33, 0.38], [1400, 75, 0.38, 0.46], [1800, 55, 0.43, 0.54], [2200, 38, 0.48, 0.62], [2600, 27, 0.53, 0.7], [3000, 20, 0.57, 0.76]];
const TEST_MODEL = {
  curves: { blitz: OLD, rapid: OLD },
  spread: { lossMove: 1.6, lossGame: 0.15, lossPlayer: 0.2, topMove: 1, topGame: 0.036, topPlayer: 0.048, onlyMove: 1, onlyGame: 0.048, onlyPlayer: 0.064 },
  rho: 0.5,
  rhoGrowth: 0.3,
};

test("typical values interpolate between table rows and clamp at the ends", () => {
  const curves = { rapid: [[200, 200, 0.2, 0.3], [400, 100, 0.4, 0.5]], blitz: [[200, 300, 0.1, 0.2], [400, 200, 0.3, 0.4]] };
  const mid = typical("rapid", 300, curves);
  assert.ok(Math.abs(mid.loss - 150) < 1e-9 && Math.abs(mid.top - 0.3) < 1e-9 && Math.abs(mid.only - 0.4) < 1e-9, JSON.stringify(mid));
  assert.equal(typical("blitz", 250, curves).loss, 275);
  assert.deepEqual(typical("rapid", 100, curves), typical("rapid", 200, curves));
  assert.deepEqual(typical("rapid", 3000, curves), typical("rapid", 400, curves));
  assert.deepEqual(typical("rapid", undefined, curves), typical("rapid", 1200, curves));
  assert.deepEqual(typical("daily", 300, curves), typical("rapid", 300, curves), "no table of its own: rapid's");
  assert.equal(curveFor("", curves), curves.rapid);
});

test("the shipped typical values are measured and make sense", () => {
  const C = CALIBRATION;
  assert.equal(C.measured, true, "forensics/calibration.js holds measured values (tools/calibrate/fit.js --write)");
  for (const tc of ["bullet", "blitz", "rapid", "daily"]) {
    const table = C.curves[tc];
    assert.ok(Array.isArray(table) && table.length >= 5, tc);
    for (let i = 0; i < table.length; i++) {
      const [r, loss, top, only] = table[i];
      assert.ok(loss > 0 && top > 0 && top < 1 && only > 0 && only < 1, `${tc} ${table[i]}`);
      if (i) {
        const [r0, loss0, top0, only0] = table[i - 1];
        assert.ok(r > r0, `${tc}: ratings ascend`);
        assert.ok(loss <= loss0 && top >= top0 && only >= only0, `${tc}: stronger players are closer to the engine (${table[i - 1]} → ${table[i]})`);
      }
    }
    assert.ok(C.sample.byTimeClass[tc] > 0, `${tc} has games behind it`);
  }
  for (const [k, v] of Object.entries(C.spread)) assert.ok(Number.isFinite(v) && v >= 0, `${k} = ${v}`);
  assert.ok(C.rho >= 0 && C.rho < 1 && C.rho + C.rhoGrowth <= 0.95);
  // The per-move model: fitted on the features FishFryer computes, for every live time class.
  assert.equal(C.moves.features, FEATURES.length);
  for (const tc of ["bullet", "blitz", "rapid"]) {
    for (const part of ["top", "loss"]) {
      const c = C.moves[part][tc];
      assert.ok(Array.isArray(c) && c.length === FEATURES.length && c.every(Number.isFinite), `${part} ${tc}`);
    }
  }
});

test("combining signals and levels", () => {
  assert.equal(combine([]), null);
  assert.ok(Math.abs(combine([3, 3, 3], 0.5) - 9 / Math.sqrt(6)) < 1e-9);
  assert.equal(levelOf(null), "not-enough");
  assert.equal(levelOf(1.9), "typical");
  assert.equal(levelOf(2.4), "unusual");
  assert.equal(levelOf(3.1), "very-unusual");
});

// ---- assessing a player ----------------------------------------------------------------------

const GAME = { id: "g1", timeClass: "blitz", timeControl: { kind: "live", base: 300, inc: 0 }, white: { name: "W", rating: 1200 }, black: { name: "B", rating: 1200 } };
let ply = 0;
// One move's stats. Unless o says otherwise, moves are numbered from 13 (past the opening,
// which never counts) and book moves are opening moves.
const mv = (o = {}) => ({
  ply: ++ply, moveNumber: 12 + Math.ceil(ply / 2), color: "w", pending: false, book: false, forced: false, first: false,
  contested: true, loss: 0, rank: 1, onlyMove: false, obvious: false, sharp: false,
  spent: 5, clockBefore: 250, winBefore: 50, valueAfter: 0, missedMate: false, ...o, opening: o.opening ?? !!o.book,
});

test("engine-like play at 1200 is very unusual", () => {
  ply = 0;
  const stats = [
    ...[...Array(24)].map((_, i) => mv({ loss: i % 6 === 0 ? 15 : 0, rank: i % 6 === 0 ? 2 : 1, sharp: i % 3 === 0 })),
    ...[...Array(6)].map(() => mv({ onlyMove: true, sharp: true, rank: 1 })),
  ];
  const a = assessPlayer({ stats, color: "w", game: GAME, model: TEST_MODEL, key: "g1|w" });
  assert.equal(a.level, "very-unusual", JSON.stringify(a.signals));
  assert.deepEqual(a.signals.map((s) => s.id), ["loss", "top", "only"]);
  assert.ok(a.signals.every((s) => s.z > 0));
  assert.equal(a.signals[2].found, 6);
});

test("ordinary 1200 play is typical", () => {
  ply = 0;
  const rnd = mulberry32(11);
  const stats = [...Array(30)].map(() => {
    const r = rnd();
    return mv({ loss: r < 0.15 ? 250 : r < 0.5 ? 40 : 5, rank: r < 0.6 ? null : rnd() < 0.6 ? 1 : 2, onlyMove: rnd() < 0.15, sharp: true, spent: 2 + rnd() * 20 });
  });
  const a = assessPlayer({ stats, color: "w", game: GAME, model: TEST_MODEL, key: "g1|w" });
  assert.equal(a.level, "typical", JSON.stringify(a.signals));
  assert.equal(a.patterns.length, 0);
});

test("too few telling moves: no level; decided positions are explained", () => {
  ply = 0;
  const stats = [...Array(5)].map(() => mv()).concat([...Array(12)].map(() => mv({ contested: false, winBefore: 97 })));
  const a = assessPlayer({ stats, color: "w", game: GAME, model: TEST_MODEL, key: "x" });
  assert.equal(a.level, "not-enough");
  assert.match(a.notes[0], /Only 5 telling moves/);
  assert.match(a.notes[1], /already decided/);
});

test("no rating: nothing to compare with", () => {
  ply = 0;
  const stats = [...Array(20)].map(() => mv());
  const game = { ...GAME, white: { name: "W", rating: null } };
  const a = assessPlayer({ stats, color: "w", game, model: TEST_MODEL, key: "g1|w" });
  assert.equal(a.level, "no-rating");
  assert.equal(a.signals.length, 0);
});

test("a long pause in a worse position, then near-perfect play, is reported", () => {
  ply = 0;
  const rnd = mulberry32(5);
  const stats = [
    ...[...Array(14)].map(() => mv({ loss: 30 + rnd() * 120, rank: rnd() < 0.3 ? 1 : null, spent: 3 + rnd() * 6, winBefore: 30 })),
    mv({ loss: 0, rank: 1, spent: 75, winBefore: 25 }), // the pause
    ...[...Array(13)].map(() => mv({ loss: rnd() * 8, rank: 1, spent: 4, winBefore: 45 })),
  ];
  const a = assessPlayer({ stats, color: "w", game: GAME, model: TEST_MODEL, key: "g9|w" });
  const p = a.patterns.find((x) => x.id === "pause-then-shift");
  assert.ok(p, JSON.stringify(a.patterns));
  assert.equal(p.pause.spent, 75);
  assert.ok(p.after < 10 && p.before > 50 && p.p < 0.05);
});

// ---- timing ----------------------------------------------------------------------------------------

test("hard moves found at the same flat pace as easy ones", () => {
  ply = 0;
  const stats = [
    ...[...Array(12)].map(() => mv({ spent: 4 + (ply % 3) * 0.5 })),
    ...[...Array(5)].map(() => mv({ onlyMove: true, sharp: true, spent: 4.5 })),
    mv({ onlyMove: true, sharp: true, spent: 0.1 }), // a premove: left out
    mv({ onlyMove: true, sharp: true, spent: 6, clockBefore: 9 }), // time trouble: left out
  ];
  const t = timing(stats, "w", GAME);
  assert.deepEqual([t.hard, t.found, t.flat], [5, 5, true]);
  assert.ok(Math.abs(t.ratio - 4.5 / 4.5) < 0.2);
  const human = stats.map((s) => (s.onlyMove ? { ...s, spent: s.spent * 6 } : s));
  assert.equal(timing(human, "w", GAME).flat, false);
  assert.equal(timing(stats, "w", { ...GAME, timeControl: { kind: "daily" } }), null);
  assert.equal(longThinkLimit([2, 3, 4]), 30);
  assert.equal(longThinkLimit([20, 20, 20]), 80);
});

// ---- several games ---------------------------------------------------------------------------------

// A 30-move game for White at 1200 blitz: losses scaled from the typical ~87 cp, top-move share given.
function gameOf(g, { lossScale = 1, top = 0.355, onlyFound = 0.42, n = 30 } = {}) {
  ply = 0;
  const rnd = mulberry32(100 + g);
  const typical = 87.5;
  const stats = [...Array(n)].map((_, i) => {
    const isTop = rnd() < top;
    const only = i % 6 === 0;
    return mv({ rank: isTop || (only && rnd() < onlyFound) ? 1 : 2, loss: isTop ? 0 : (typical * lossScale) / (1 - top) * (0.5 + rnd()), onlyMove: only, sharp: true, spent: 3 + rnd() * 10 });
  });
  return assessPlayer({ stats, color: "w", game: { ...GAME, id: `m${g}` }, model: TEST_MODEL, key: `m${g}|w` });
}

test("one game pooled is the game itself", () => {
  const a = gameOf(1, { lossScale: 0.5, top: 0.6 });
  const across = assessAcross([a], TEST_MODEL);
  assert.equal(across.games, 1);
  assert.equal(rhoFor(1, TEST_MODEL), 0.5);
  assert.ok(Math.abs(across.z - a.z) < 1e-9, `${across.z} vs ${a.z}`);
  assert.deepEqual(across.signals.map((s) => Math.round(s.z * 1000)), a.signals.map((s) => Math.round(s.z * 1000)));
});

test("many games of a strong but honest player don't add up to very unusual", () => {
  // Plays like someone a few hundred points above their rating, in every game.
  const games = [...Array(50)].map((_, g) => gameOf(g, { lossScale: 0.7, top: 0.42, onlyFound: 0.5 }));
  const across = assessAcross(games, TEST_MODEL);
  assert.equal(across.games, 50);
  assert.notEqual(across.level, "very-unusual", `z = ${across.z}`);
  assert.ok(across.z < 3);
});

test("engine-like play across games is very unusual, and games without a level are skipped", () => {
  const games = [...Array(5)].map((_, g) => gameOf(g, { lossScale: 0.05, top: 0.9, onlyFound: 1 }));
  ply = 0;
  const short = assessPlayer({ stats: [...Array(4)].map(() => mv()), color: "w", game: GAME, model: TEST_MODEL, key: "s|w" });
  const across = assessAcross([...games, short], TEST_MODEL);
  assert.equal(across.level, "very-unusual");
  assert.equal(across.games, 5);
  assert.equal(across.skipped, 1);
  assert.equal(across.moves, 150);
  assert.deepEqual(assessAcross([short], TEST_MODEL).level, "not-enough");
});

test("time groups sort calm moves by difficulty, the same way the timing check does", () => {
  ply = 0;
  const stats = [
    mv({ sharp: false }), // easy
    mv({ sharp: true }), // sharp
    mv({ sharp: true, onlyMove: true, rank: 1 }), // hard, found
    mv({ sharp: true, onlyMove: true, rank: 2 }), // hard, missed
    mv({ sharp: true, onlyMove: true, obvious: true }), // obvious: just sharp
    mv({ clockBefore: 5 }), // time trouble: left out
    mv({ spent: 0.1 }), // premove: left out
    mv({ book: true }), // book: left out
  ];
  const g = timeGroups(stats, "w", GAME);
  assert.deepEqual([g.easy, g.sharp, g.found, g.missed].map((x) => x.map((s) => s.ply)), [[1], [2, 5], [3], [4]]);
  assert.equal(g.calm.length, 5);
  assert.equal(timing(stats, "w", GAME).hard, 2);
  assert.equal(timeGroups(stats, "w", { ...GAME, timeControl: { kind: "daily" } }), null);
});

// ---- helpers, book -----------------------------------------------------------------------------------

test("small helpers", () => {
  const fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
  assert.equal(occupied(fen, "e5"), true);
  assert.equal(occupied(fen, "e6"), false);
  assert.equal(occupied(fen, "a1"), true);
  assert.equal(occupied(fen, "h3"), false);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
  assert.equal(telling([mv({ book: true }), mv({ opening: true }), mv({ forced: true }), mv({ contested: false }), mv({ pending: true }), mv()], "w").length, 1);
});

test("the opening book knows the Italian and Fool's Mate", async () => {
  const [italian, fool] = [ITALIAN_GAME, FOOLS_MATE].map((g) => parseGame(g));
  assert.deepEqual(await bookInfo(italian), { plies: 17, opening: "C54 Italian Game: Classical Variation, Giuoco Pianissimo, Main Line" });
  assert.equal((await bookInfo(fool)).opening, "A00 Barnes Opening: Fool's Mate");
  assert.equal(positionKey("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"), positionKey("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"));
  const setUp = { ...italian, startFen: "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1" };
  assert.deepEqual(await bookInfo(setUp), { plies: 0, opening: "" });
});

// ---- precision: vetoes and players who aren't judged ------------------------------------------------

// White: 7 poor moves (13-19), then 30 near-perfect ones (20-49), every 5 s. Black's moves are
// added only where a test needs them. Moves are numbered exactly so windows can be checked.
function shiftStats(edit = () => {}) {
  const rnd = mulberry32(11);
  const out = [];
  for (let i = 0; i < 37; i++) {
    const moveNumber = 13 + i;
    const poor = i < 7;
    out.push(mv({ ply: 2 * moveNumber - 1, moveNumber, loss: poor ? 90 + rnd() * 120 : rnd() * 6, rank: poor ? 2 : 1, spent: 5, winBefore: 50 }));
  }
  edit(out);
  return out.sort((a, b) => a.ply - b.ply);
}
const judge = (stats, game = GAME, titles) => assessPlayer({ stats, color: "w", game, model: TEST_MODEL, key: "veto|w", titles });
const at = (stats, moveNumber) => stats.find((s) => s.color === "w" && s.moveNumber === moveNumber);

test("the shift used by the veto tests is found, starting at move 20", () => {
  const a = judge(shiftStats());
  const p = a.patterns.find((x) => x.id === "shift");
  assert.ok(p, JSON.stringify(a.patterns));
  assert.equal(p.fromMove, 20);
  assert.deepEqual(a.setAside, []);
});

test("veto: a >250 cp unforced mistake within ten moves of the shift's start sets it aside", () => {
  // (A mistake right at the start only moves the change point past it, so this one is the
  // window's 8th move.)
  const a = judge(shiftStats((st) => Object.assign(at(st, 27), { loss: 260, rank: null })));
  assert.equal(a.patterns.length, 0, JSON.stringify(a.patterns));
  assert.equal(a.setAside.length, 1);
  assert.equal(a.setAside[0].fromMove, 20);
  assert.deepEqual(a.setAside[0].vetoes.map((v) => [v.id, v.moveNumber]), [["blunder", 27]]);
  assert.match(a.notes.join(" "), /set aside because of a 260 cp mistake at move 27/);
  // the level (whole game) is not touched by a veto
  assert.ok(["typical", "unusual", "very-unusual"].includes(a.level));
});

test("veto is scoped to its window: mistakes before the shift or ten+ moves into it don't count", () => {
  assert.equal(VETO.span, 10);
  // move 19 (before the window) and move 30 (the 11th move of the window): not vetoed
  for (const m of [19, 30]) {
    const a = judge(shiftStats((st) => Object.assign(at(st, m), { loss: 280, rank: null })));
    assert.equal(a.setAside.length, 0, `move ${m}: ${JSON.stringify(a.setAside)}`);
  }
  // a forced move that loses a lot is no veto either
  assert.deepEqual(vetoesFor(shiftStats((st) => Object.assign(at(st, 22), { loss: 400, forced: true })), "w", 20), []);
  // 250 exactly is not "more than 250"
  assert.deepEqual(vetoesFor(shiftStats((st) => Object.assign(at(st, 22), { loss: 250 })), "w", 20), []);
});

test("veto: a missed mate in one, or a premove under 0.4 s, inside the window", () => {
  const mate = judge(shiftStats((st) => Object.assign(at(st, 21), { missedMate: true })));
  assert.deepEqual(mate.setAside[0].vetoes.map((v) => v.id), ["missed-mate"]);
  const pre = judge(shiftStats((st) => Object.assign(at(st, 26), { spent: 0.3 })));
  assert.deepEqual(pre.setAside[0].vetoes.map((v) => [v.id, v.moveNumber]), [["premove", 26]]);
  assert.equal(judge(shiftStats((st) => Object.assign(at(st, 26), { spent: 0.5 }))).setAside.length, 0);
});

test("veto: the opponent gave away material before move 15, within ten moves of the shift", () => {
  const gift = (moveNumber, extra = {}) => (st) => st.push(mv({ ply: 2 * moveNumber, moveNumber, color: "b", loss: 350, valueAfter: -500, rank: null, ...extra }));
  const a = judge(shiftStats(gift(14)));
  assert.deepEqual(a.setAside[0].vetoes.map((v) => [v.id, v.moveNumber]), [["gift", 14]]);
  assert.equal(judge(shiftStats(gift(9))).setAside.length, 0, "more than ten moves before the window");
  assert.equal(judge(shiftStats(gift(16))).setAside.length, 0, "not early (move 15 or later)");
  assert.equal(judge(shiftStats(gift(14, { valueAfter: -350 }))).setAside.length, 0, "left White less than 4 pawns up");
  assert.equal(judge(shiftStats(gift(14, { loss: 200 }))).setAside.length, 0, "not a piece");
});

test("players rated 2100+ and titled players get N/A: no level, no shift", () => {
  assert.equal(STRONG_RATING, 2100);
  const strong = judge(shiftStats(), { ...GAME, white: { name: "W", rating: 2100 } });
  assert.equal(strong.level, "strong");
  assert.equal(strong.z, null);
  assert.deepEqual([strong.signals, strong.patterns], [[], []]);
  assert.match(strong.notes[0], /2100 or more aren't judged/);
  const below = judge(shiftStats(), { ...GAME, white: { name: "W", rating: 2099 } });
  assert.notEqual(below.level, "strong");

  const titled = judge(shiftStats(), { ...GAME, white: { name: "SomeFM", rating: 1500 } }, { somefm: "fm" });
  assert.equal(titled.level, "titled");
  assert.equal(titled.title, "FM");
  assert.deepEqual(titled.patterns, []);

  assert.equal(cleanTitle("wgm"), "WGM");
  assert.equal(cleanTitle("<b>"), "");
  assert.equal(cleanTitle(null), "");

  // One N/A game makes the whole pool N/A.
  const normal = judge(shiftStats(), { ...GAME, white: { name: "W", rating: 1500 } });
  assert.equal(assessAcross([normal, strong], TEST_MODEL).level, "strong");
  assert.equal(assessAcross([normal, titled, strong], TEST_MODEL).level, "titled");
  assert.deepEqual(assessAcross([normal, strong], TEST_MODEL).signals, []);
});
