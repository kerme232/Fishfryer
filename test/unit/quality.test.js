import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeOf, gradeCounts, gradeSummary, gradeWhy, countText, STEPS } from "../../forensics/quality.js";
import { winPercent } from "../../forensics/evals.js";
import { moveStats } from "../../forensics/moves.js";
import { parseGame } from "../../forensics/pgn.js";

const FOOL = `[Result "0-1"]\n\n1. f3 {[%clk 0:03:02]} 1... e5 {[%clk 0:03:02]} 2. g4 {[%clk 0:02:55]} 2... Qh4# {[%clk 0:02:58.5]} 0-1`;

function foolStats(options = { openingMoves: 0 }) {
  const game = parseGame({ pgn: FOOL, time_control: "180+2", rules: "chess" });
  const pos = (cps, ucis, side) => ({ depth: 12, legal: 20, terminal: null, sideToMove: side, lines: ucis.map((u, k) => ({ uci: u, score: { cp: cps[k] } })) });
  const positions = [
    pos([30, 20, 15], ["e2e4", "d2d4", "g1f3"], "w"),
    pos([-10, 0, 20], ["e7e5", "d7d5", "c7c5"], "b"),
    pos([-40, -50, -60], ["d2d4", "e2e4", "b1c3"], "w"),
    { depth: 12, legal: 30, terminal: null, sideToMove: "b", lines: [{ uci: "d8h4", score: { mate: -1 } }, { uci: "a7a6", score: { cp: 300 } }] },
    { depth: 12, legal: 0, terminal: "checkmate", sideToMove: "w", lines: [] },
  ];
  return moveStats(game, positions, options);
}

test("grades follow the chance of winning given away: 5, 10 and 15 points", () => {
  assert.deepEqual(STEPS, { inaccuracy: 5, mistake: 10, blunder: 15 });
  const move = (winLoss, rank = null) => ({ color: "w", winLoss, rank });
  assert.equal(gradeOf(move(0, 1)), "best");
  assert.equal(gradeOf(move(1.2, 2)), null); // a fine move that isn't the engine's first choice
  assert.equal(gradeOf(move(4.99)), null);
  assert.equal(gradeOf(move(5)), "inaccuracy");
  assert.equal(gradeOf(move(9.99)), "inaccuracy");
  assert.equal(gradeOf(move(10)), "mistake");
  assert.equal(gradeOf(move(15)), "blunder");
  assert.equal(gradeOf(move(60)), "blunder");
});

test("the same centipawns weigh less once a game is already won", () => {
  // 200 cp thrown away from equal is a blunder; from +900 it isn't graded at all, and
  // 300 from +900 is only an inaccuracy.
  const from = (before, after) => gradeOf({ winLoss: winPercent(before) - winPercent(after), rank: null });
  assert.equal(from(0, -200), "blunder");
  assert.equal(from(900, 700), null);
  assert.equal(from(900, 600), "inaccuracy");
});

test("no grade for forced moves or moves not analysed yet", () => {
  assert.equal(gradeOf({ winLoss: 40, forced: true }), null);
  assert.equal(gradeOf({ pending: true }), null);
  assert.equal(gradeOf({ winLoss: null, rank: 1 }), null);
  assert.equal(gradeOf(null), null);
});

test("fool's mate: g4 is a blunder, e5 and Qh4# are best moves", () => {
  const s = foolStats();
  assert.deepEqual(s.map(gradeOf), [null, "best", "blunder", "best"]); // 1. f3 loses under 5 points
  assert.deepEqual(gradeCounts(s, "w"), { blunder: 1, mistake: 0, inaccuracy: 0, best: 0 });
  assert.deepEqual(gradeCounts(s, "b"), { blunder: 0, mistake: 0, inaccuracy: 0, best: 2 });
  // Book moves are graded like any other: Fool's Mate is in the book, and g4 is still a blunder.
  const booked = foolStats({ bookPlies: 4, openingMoves: 0 });
  assert.deepEqual(booked.map(gradeOf), [null, "best", "blunder", "best"]);
  // Still waiting for the engine: no grades at all.
  const game = parseGame({ pgn: FOOL, time_control: "180+2", rules: "chess" });
  assert.ok(moveStats(game, []).every((x) => gradeOf(x) === null));
});

test("counts read worst first, in plain words", () => {
  assert.equal(gradeSummary({ blunder: 1, mistake: 2, inaccuracy: 3, best: 9 }), "1 blunder, 2 mistakes, 3 inaccuracies");
  assert.equal(gradeSummary({ blunder: 0, mistake: 1, inaccuracy: 0, best: 9 }), "1 mistake");
  assert.equal(gradeSummary({ blunder: 0, mistake: 0, inaccuracy: 0, best: 9 }), "No inaccuracies, mistakes or blunders");
  assert.equal(countText("best", 1), "1 best move");
  assert.equal(countText("inaccuracy", 2), "2 inaccuracies");
});

test("the hover text says how much winning chance went", () => {
  assert.equal(gradeWhy({ winLoss: 17.4 }), "Blunder: gave away 17 points of winning chance out of 100 (15 or more)");
  assert.equal(gradeWhy({ winLoss: 6, rank: 2 }), "Inaccuracy: gave away 6 points of winning chance out of 100 (5 or more)");
  assert.equal(gradeWhy({ winLoss: 0, rank: 1 }), "Best: the engine's first choice");
  assert.equal(gradeWhy({ winLoss: 1, rank: 2 }), "");
});
