import { test } from "node:test";
import assert from "node:assert/strict";
import { anomalies, plateausOf, stopBefore, stopAfter, FREEZE_SECONDS } from "../../website/app/forensics/moments.js";
import { latestGames, mostPlayed, SCAN_GAMES, MAX_MONTHS } from "../../ui/scan.js";
import { squaresOf } from "../../ui/board.js";

let ply = 0;
const mv = (o = {}) => ({
  ply: ++ply, moveNumber: Math.ceil(ply / 2), color: ply % 2 ? "w" : "b", san: "x", pending: false, book: false, forced: false, first: false,
  contested: true, loss: 0, rank: 1, onlyMove: false, obvious: false, gap: 0, spent: 20, ...o,
});
const assessment = (o = {}) => ({ timing: { limit: 30 }, patterns: [], ...o });

test("anomalies: only moves, freezes, for both players alike", () => {
  ply = 0;
  const stats = [
    mv({ book: true, onlyMove: true }), // 1. book: never
    mv({ onlyMove: true, gap: 200 }), // 1... Black's only move found: Black is judged the same way
    mv({ onlyMove: true, rank: 1, gap: 320 }), // 2. only move found
    mv(),
    mv({ onlyMove: true, rank: 2, loss: 180 }), // 3. only move missed
    mv(),
    mv({ onlyMove: true, obvious: true }), // 4. obvious (a recapture): not an anomaly
    mv(),
    mv({ spent: 50 }), // 5. a 50 s think: freeze
    mv({ spent: 44 }), // 5... 44 s: under the 45 s floor
    mv({ onlyMove: true, contested: false }), // 6. already decided: no
    mv(),
    mv({ forced: true, spent: 60 }), // 7. forced: never, however long
    mv(),
    mv({ pending: true, onlyMove: true }), // 8. not analysed yet
  ];
  const a = anomalies(stats, { w: assessment(), b: assessment() });
  assert.deepEqual([...a.byPly].sort((x, y) => x[0] - y[0]), [[2, ["only"]], [3, ["only"]], [5, ["only"]], [9, ["freeze"]]]);
  assert.deepEqual(a.stops, [2, 3, 5, 9]);
});

test("anomalies: a freeze must also be long for this player", () => {
  ply = 0;
  const stats = [mv(), mv(), mv({ spent: 50 }), mv(), mv({ spent: 70 })];
  const slow = anomalies(stats, { w: assessment({ timing: { limit: 60 } }) }); // a slow player: 4× usual is 60 s
  assert.deepEqual([...slow.byPly.keys()], [5]);
  assert.equal(FREEZE_SECONDS, 45);
  const noClock = anomalies(stats, { w: assessment({ timing: null }) });
  assert.equal(noClock.byPly.size, 0);
});

test("anomalies: a shift window covers the telling moves from the change point on", () => {
  ply = 0;
  const stats = [];
  for (let i = 0; i < 24; i++) stats.push(mv({ rank: i >= 12 ? 1 : 2, loss: i >= 12 ? 0 : 60 }));
  const shift = { id: "pause-then-shift", fromMove: 7, before: 60, after: 0, p: 0.002 };
  const a = anomalies(stats, { w: assessment({ patterns: [shift] }), b: assessment() });
  assert.equal(a.windows.length, 1);
  const w = a.windows[0];
  assert.equal(w.color, "w");
  assert.equal(w.fromMove, 7);
  assert.equal(w.toMove, 12);
  assert.deepEqual(w.plies, [13, 15, 17, 19, 21, 23]);
  assert.equal(w.top, 6);
  assert.equal(w.pause, true);
  assert.deepEqual(a.byPly.get(15), ["shift"]);
  assert.equal(a.byPly.get(14), undefined, "the other player's moves aren't in the window");
  assert.deepEqual(a.stops, [13], "only the window's first move is a stop");
});

test("plateaus: six or more own moves in a row at 3–8 s", () => {
  ply = 0;
  const stats = [];
  const times = [0, 5, 5, 4, 6, 7, 3, 8, 12, 5, 5, 5];
  for (const t of times) {
    stats.push(mv({ color: "w", spent: t, first: stats.length === 0 }));
    stats.push(mv({ color: "b", spent: 30 }));
  }
  const runs = plateausOf(stats, "w");
  assert.equal(runs.length, 1, "the first move and the 12 s move break runs; 3 moves at the end are too few");
  assert.equal(runs[0].plies.length, 7);
  assert.equal(plateausOf(stats, "b").length, 0);
});

test("stops: previous and next", () => {
  assert.equal(stopAfter([3, 9, 17], 0), 3);
  assert.equal(stopAfter([3, 9, 17], 9), 17);
  assert.equal(stopAfter([3, 9, 17], 17), null);
  assert.equal(stopBefore([3, 9, 17], 17), 9);
  assert.equal(stopBefore([3, 9, 17], 3), null);
});

const PGN = '[Event "Live Chess"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n[TimeControl "180"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0\n';
const g = (id, end, o = {}) => ({ url: `https://www.chess.com/game/live/${id}`, end_time: end, time_class: "blitz", time_control: "180", rules: "chess", pgn: PGN, white: { username: "A" }, black: { username: "B" }, ...o });

test("scan: the latest standard games, newest first, walking back month by month", async () => {
  const months = {
    m1: [g(1, 100), g(2, 300)],
    m2: [g(3, 400), g(4, 500, { rules: "chess960" }), g(5, 450, { pgn: undefined })],
    m3: [g(6, 900), g(7, 800), g(8, 850, { pgn: "[Result \"*\"]\n\n1. e4 *" })],
  };
  const asked = [];
  const month = async (url) => {
    asked.push(url);
    return months[url];
  };
  const got = await latestGames(["m1", "m2", "m3"], month, 4);
  assert.deepEqual(got.map((x) => x.json.end_time), [900, 800, 400, 300], "variants, games without moves and unfinished games are skipped");
  assert.deepEqual(asked, ["m3", "m2", "m1"]);
  assert.equal(got[0].game.id, "live-6");

  asked.length = 0;
  await latestGames(["m1", "m2", "m3"], month, 2);
  assert.deepEqual(asked, ["m3"], "stops reading once it has enough");
  assert.equal(SCAN_GAMES, 30);
  const many = Array.from({ length: MAX_MONTHS + 5 }, (_, i) => `x${i}`);
  asked.length = 0;
  await latestGames(many, async (u) => (asked.push(u), []));
  assert.equal(asked.length, MAX_MONTHS, "never walks back further than the month limit");
});

test("scan: one time class only, and the one played most", async () => {
  const bullet = (id, end) => g(id, end, { time_class: "bullet", time_control: "60" });
  const months = { m1: [bullet(1, 100), g(2, 200)], m2: [bullet(3, 300), bullet(4, 400), g(5, 500)] };
  const month = async (url) => months[url];
  const got = await latestGames(["m1", "m2"], month, 10, "bullet");
  assert.deepEqual(got.map((x) => x.json.end_time), [400, 300, 100]);
  assert.ok(got.every((x) => x.game.timeClass === "bullet"));
  assert.deepEqual((await latestGames(["m1", "m2"], month, 10, "blitz")).map((x) => x.json.end_time), [500, 200]);
  assert.equal(await mostPlayed(["m1", "m2"], month), "bullet");
  assert.equal(await mostPlayed(["m2"], month, 1), "blitz", "only the latest games count");
  assert.equal(await mostPlayed([], month), "");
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
