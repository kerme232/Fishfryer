import { test } from "node:test";
import assert from "node:assert/strict";
import { parseInfo, pickLines } from "../../website/app/engine/uci.js";
import { terminalOf } from "../../website/app/engine/analyse.js";
import { cpOf, clamp, winPercent, formatEval, MATE } from "../../website/app/forensics/evals.js";
import { moveStats, sideTotals, sanOf, valueOf, OPENING_MOVES } from "../../website/app/forensics/moves.js";
import { parseGame } from "../../website/app/forensics/pgn.js";

test("parseInfo reads UCI info lines", () => {
  const i = parseInfo("info depth 14 seldepth 21 multipv 2 score cp -35 nodes 222558 nps 619938 hashfull 43 time 359 pv c3b5 a6b5 a1a7");
  assert.deepEqual([i.depth, i.multipv, i.score, i.bound, i.pv], [14, 2, { cp: -35 }, undefined, ["c3b5", "a6b5", "a1a7"]]);
  assert.deepEqual(parseInfo("info depth 9 multipv 1 score mate -3 upperbound nodes 5 pv e1e2").score, { mate: -3 });
  assert.equal(parseInfo("info depth 9 multipv 1 score mate -3 upperbound nodes 5 pv e1e2").bound, "upperbound");
  assert.equal(parseInfo("info depth 9 currmove e2e4 currmovenumber 1"), null);
  assert.equal(parseInfo("info string NNUE evaluation using nn.bin"), null);
  assert.equal(parseInfo("bestmove e2e4"), null);
  assert.equal(parseInfo("info depth 5 score cp 10 nodes 3 pv e2e4").multipv, 1);
});

test("pickLines takes the deepest complete iteration", () => {
  const line = (d, k) => ({ depth: d, multipv: k, score: { cp: d * 10 + k }, pv: ["a"] });
  const byDepth = new Map([
    [12, new Map([[1, line(12, 1)], [2, line(12, 2)], [3, line(12, 3)]])],
    [13, new Map([[1, line(13, 1)]])], // cut short
  ]);
  const p = pickLines(byDepth, 3);
  assert.equal(p.depth, 12);
  assert.deepEqual(p.lines.map((l) => l.multipv), [1, 2, 3]);
  assert.equal(pickLines(byDepth, 1).depth, 13);
  const partial = pickLines(new Map([[5, new Map([[1, line(5, 1)]])], [6, new Map([[2, line(6, 2)]])]]), 3);
  assert.deepEqual(partial.lines.map((l) => [l.depth, l.multipv]), [[5, 1], [6, 2]]);
});

test("terminal positions need no engine", () => {
  assert.deepEqual(terminalOf("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"), { terminal: "checkmate", legal: 0 });
  assert.equal(terminalOf("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1").terminal, "draw"); // stalemate
  assert.equal(terminalOf("8/8/8/4k3/8/8/4K3/8 w - - 0 1").terminal, "draw"); // bare kings
  assert.equal(terminalOf("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1").legal, 20);
});

test("evaluation helpers", () => {
  assert.equal(cpOf({ cp: 35 }), 35);
  assert.equal(cpOf({ mate: 3 }), MATE - 3);
  assert.equal(cpOf({ mate: -2 }), -MATE + 2);
  assert.equal(clamp(5000), 1000);
  assert.equal(Math.round(winPercent(0)), 50);
  assert.ok(winPercent(300) > 70 && winPercent(300) < 80);
  assert.equal(winPercent(MATE), winPercent(1000));
  assert.equal(formatEval({ cp: 35 }), "+0.35");
  assert.equal(formatEval({ cp: -120 }), "−1.20");
  assert.equal(formatEval({ mate: -2 }), "−#2");
  assert.equal(sanOf("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "g1f3"), "Nf3");
});

const FOOL = `[Result "0-1"]\n\n1. f3 {[%clk 0:03:02]} 1... e5 {[%clk 0:03:02]} 2. g4 {[%clk 0:02:55]} 2... Qh4# {[%clk 0:02:58.5]} 0-1`;

test("moveStats: losses, ranks, gaps, forced moves and mates", () => {
  const game = parseGame({ pgn: FOOL, time_control: "180+2", rules: "chess" });
  const pos = (cps, ucis, side) => ({ depth: 12, legal: 20, terminal: null, sideToMove: side, lines: ucis.map((u, k) => ({ uci: u, score: { cp: cps[k] } })) });
  const positions = [
    pos([30, 20, 15], ["e2e4", "d2d4", "g1f3"], "w"), // start: f3 isn't listed
    pos([-10, 0, 20], ["e7e5", "d7d5", "c7c5"], "b"), // after f3 (White's view; Black prefers lower)
    pos([-40, -50, -60], ["d2d4", "e2e4", "b1c3"], "w"), // after e5
    { depth: 12, legal: 30, terminal: null, sideToMove: "b", lines: [{ uci: "d8h4", score: { mate: -1 } }, { uci: "a7a6", score: { cp: 300 } }] },
    { depth: 12, legal: 0, terminal: "checkmate", sideToMove: "w", lines: [] },
  ];
  const s = moveStats(game, positions, { openingMoves: 0 }); // a 2-move game, so count the opening here

  // 1. f3: not in the top 3, so judged by the position after it: best +30, played -10.
  assert.equal(s[0].rank, null);
  assert.equal(s[0].loss, 40);
  // 1... e5 is Black's top move: no loss. Gap between Black's #1 and #2 = 10.
  assert.equal(s[1].rank, 1);
  assert.equal(s[1].loss, 0);
  assert.equal(s[1].gap, 10);
  // 2. g4?? walks into mate: loss is the clamped drop, from -40 to -1000.
  assert.equal(s[2].rank, null);
  assert.equal(s[2].loss, 960);
  assert.equal(s[2].bestSan, "d4");
  // 2... Qh4# is Black's top move, mate.
  assert.equal(s[3].rank, 1);
  assert.equal(s[3].loss, 0);
  assert.equal(s[3].bestSan, "Qh4#");
  assert.equal(s[3].evalAfter.terminal, "checkmate");
  assert.equal(valueOf(positions[4]), -MATE);
  // Time spent comes through.
  assert.deepEqual(s.map((x) => x.spent), [0, 0, 9, 5.5]);

  // Qh4# is the only mating move, but the game was already decided: not a telling move.
  assert.equal(s[3].onlyMove, true);
  assert.equal(s[3].contested, false);
  assert.equal(s[1].contested, true);
  assert.equal(s[1].sharp, false);

  const white = sideTotals(s, "w");
  assert.deepEqual([white.moves, white.topMove, white.avgLoss, white.medianTime], [2, 0, 500, 9]);
  const black = sideTotals(s, "b");
  assert.deepEqual([black.moves, black.topMove, black.top3, black.avgLoss], [1, 1, 1, 0]);

  // Book moves are left out of everything, times included.
  const booked = moveStats(game, positions, { bookPlies: 2, openingMoves: 0 });
  assert.deepEqual(booked.map((x) => x.book), [true, true, false, false]);
  assert.deepEqual(booked.map((x) => x.opening), [true, true, false, false]);

  // Moves 1-12 never count, book or not.
  assert.equal(OPENING_MOVES, 12);
  const early = moveStats(game, positions);
  assert.ok(early.every((x) => x.opening && !x.book));
  assert.equal(sideTotals(early, "w").moves, 0);

  // A missed mate in one is noted (2. g4?? had none; here Black's 2... a6 would miss Qh4#).
  assert.equal(s[3].missedMate, false);
  const missed = moveStats(game, [...positions.slice(0, 4), { depth: 12, legal: 20, terminal: null, sideToMove: "w", lines: [{ uci: "a2a3", score: { cp: 0 } }] }], { openingMoves: 0 });
  assert.equal(missed[3].missedMate, true);
  assert.equal(s[2].valueAfter, -1000); // White's view after g4??: mated, clamped
  assert.deepEqual([sideTotals(booked, "w").moves, sideTotals(booked, "w").medianTime], [1, 9]);
  assert.equal(sideTotals(booked, "b").moves, 0);
});

test("moveStats marks positions still waiting for the engine", () => {
  const game = parseGame({ pgn: FOOL, time_control: "180+2", rules: "chess" });
  const s = moveStats(game, []);
  assert.ok(s.every((x) => x.pending));
  assert.equal(sideTotals(s, "w").moves, 0);
});
