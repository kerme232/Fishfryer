import { test } from "node:test";
import assert from "node:assert/strict";
import { keyMoments, KINDS } from "../../forensics/moments.js";
import { squaresOf } from "../../ui/board.js";

let ply = 0;
const mv = (o = {}) => ({
  ply: ++ply, moveNumber: Math.ceil(ply / 2), color: ply % 2 ? "w" : "b", san: "x", pending: false, book: false, forced: false, first: false,
  contested: true, loss: 0, rank: 1, onlyMove: false, obvious: false, spent: 5, ...o,
});
const assessment = (o = {}) => ({ timing: { limit: 30 }, patterns: [], ...o });

test("key moments: only moves found and missed, long thinks, the start of a change", () => {
  ply = 0;
  const stats = [
    mv({ book: true, onlyMove: true }), // 1. book: never a moment
    mv({ onlyMove: true }), // 1… the other player's: not this player's moment
    mv({ onlyMove: true, rank: 1 }), // 2. only move found
    mv(),
    mv({ onlyMove: true, rank: 2, loss: 180 }), // 3. only move missed
    mv(),
    mv({ onlyMove: true, obvious: true }), // 4. obvious (a recapture): not a moment
    mv(),
    mv({ spent: 45 }), // 5. long think
    mv(),
    mv({ onlyMove: true, contested: false }), // 6. already decided: not a moment
    mv(),
    mv({ forced: true, spent: 50 }), // 7. forced: not a moment, however long
    mv(),
    mv({ pending: true, onlyMove: true }), // 8. not analysed yet
  ];
  const shift = { id: "pause-then-shift", fromMove: 5 };
  const m = keyMoments(stats, "w", assessment({ patterns: [shift] }));
  const kinds = [...m].map(([p, list]) => [p, list.map((x) => x.kind)]);
  assert.deepEqual(kinds, [[3, ["only-found"]], [5, ["only-missed"]], [9, ["shift", "long-think"]]]);
  assert.equal(m.get(3)[0].title, KINDS["only-found"]);
});

test("key moments: no clocks, no long thinks", () => {
  ply = 0;
  const stats = [mv({ spent: null }), mv(), mv({ spent: null, onlyMove: true })];
  const m = keyMoments(stats, "w", assessment({ timing: null }));
  assert.deepEqual([...m.keys()], [3]);
});

test("squaresOf reads a FEN's pieces", () => {
  const start = squaresOf("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1");
  assert.equal(Object.keys(start).length, 32);
  assert.equal(start.e4, "wP");
  assert.equal(start.e2, undefined);
  assert.equal(start.e8, "bK");
  assert.equal(start.a1, "wR");
  assert.equal(start.h8, "bR");
  assert.deepEqual(squaresOf("8/8/8/3k4/8/8/8/4K3 w - - 0 1"), { d5: "bK", e1: "wK" });
});
