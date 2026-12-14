import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "../../website/app/vendor/chess.js";
import { squaresOf, pairMoves } from "../../ui/board.js";
import { soundOf, render, SOUNDS } from "../../ui/sounds.js";

const after = (fen, ...sans) => {
  const c = new Chess(fen);
  for (const san of sans) c.move(san);
  return c.fen();
};
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const sorted = (pairs) => pairs.map((p) => p.join("-")).sort().join();

test("a plain move pairs the piece with its new square", () => {
  const r = pairMoves(squaresOf(START), squaresOf(after(START, "Nf3")), { from: "g1", to: "f3" });
  assert.deepEqual([sorted(r.pairs), r.taken.join(), r.added.join()], ["g1-f3", "", ""]);
});

test("a capture: the mover is paired, the taken piece is left to fade", () => {
  const fen = after(START, "e4", "d5");
  const r = pairMoves(squaresOf(fen), squaresOf(after(fen, "exd5")), { from: "e4", to: "d5" });
  assert.deepEqual([sorted(r.pairs), r.taken.join(), r.added.join()], ["e4-d5", "d5", ""]);
});

test("en passant: the taken pawn fades on its own square", () => {
  const fen = "2r3k1/1P3ppp/8/3pP3/8/8/5PPP/R3K2R w KQ d6 0 1";
  const r = pairMoves(squaresOf(fen), squaresOf(after(fen, "exd6")), { from: "e5", to: "d6" });
  assert.deepEqual([sorted(r.pairs), r.taken.join()], ["e5-d6", "d5"]);
});

test("castling moves the king and the rook", () => {
  const fen = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
  const r = pairMoves(squaresOf(fen), squaresOf(after(fen, "O-O-O")), { from: "e1", to: "c1" });
  assert.equal(sorted(r.pairs), "a1-d1,e1-c1");
  assert.deepEqual([r.taken, r.added], [[], []]);
});

test("a promotion: the pawn slides and becomes the new piece; back again, it turns back", () => {
  const fen = "8/1P4k1/8/8/8/8/6K1/8 w - - 0 1";
  const promoted = after(fen, "b8=N");
  const fwd = pairMoves(squaresOf(fen), squaresOf(promoted), { from: "b7", to: "b8" });
  assert.deepEqual([sorted(fwd.pairs), fwd.taken.join(), fwd.added.join()], ["b7-b8", "", ""]);
  const back = pairMoves(squaresOf(promoted), squaresOf(fen), { from: "b8", to: "b7" });
  assert.equal(sorted(back.pairs), "b8-b7");
  // Without the move, a promotion can't be paired: the pawn fades and the knight appears.
  const blind = pairMoves(squaresOf(fen), squaresOf(promoted));
  assert.deepEqual([blind.pairs.length, blind.taken.join(), blind.added.join()], [0, "b7", "b8"]);
});

test("stepping back over a capture brings the taken piece back", () => {
  const fen = after(START, "e4", "d5");
  const taken = after(fen, "exd5");
  const r = pairMoves(squaresOf(taken), squaresOf(fen), { from: "d5", to: "e4" });
  assert.deepEqual([sorted(r.pairs), r.taken.join(), r.added.join()], ["d5-e4", "", "d5"]);
});

test("a jump of several moves pairs like pieces nearest first", () => {
  const far = after(START, "Nf3", "Nf6", "Nc3", "Nc6");
  const r = pairMoves(squaresOf(START), squaresOf(far));
  assert.equal(sorted(r.pairs), "b1-c3,b8-c6,g1-f3,g8-f6");
  const same = pairMoves(squaresOf(START), squaresOf(START));
  assert.deepEqual([same.pairs, same.taken, same.added], [[], [], []]);
});

test("each move gets its sound: check first, then castling, promotion, capture, a move", () => {
  assert.equal(soundOf("e4"), "move");
  assert.equal(soundOf("exd5"), "capture");
  assert.equal(soundOf("O-O"), "castle");
  assert.equal(soundOf("O-O-O"), "castle");
  assert.equal(soundOf("e8=Q"), "promote");
  assert.equal(soundOf("exd8=Q"), "promote");
  assert.equal(soundOf("Qh5+"), "check");
  assert.equal(soundOf("Qxf7#"), "check");
  assert.equal(soundOf("O-O+"), "check");
  assert.equal(soundOf(""), "move");
});

test("every sound renders: finite samples, peak 0.9, silent at the end", () => {
  for (const kind of SOUNDS) {
    const x = render(kind, 44100);
    assert.ok(x.length > 4000, kind);
    let peak = 0;
    for (const v of x) {
      assert.ok(Number.isFinite(v), kind);
      peak = Math.max(peak, Math.abs(v));
    }
    assert.ok(Math.abs(peak - 0.9) < 1e-6, `${kind} peak ${peak}`);
    assert.equal(Math.abs(x[x.length - 1]), 0, `${kind} ends in silence`);
  }
});
