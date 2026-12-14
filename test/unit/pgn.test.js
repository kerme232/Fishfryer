import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePgn, parseGame, parseClock, parseTimeControl, parseTimestamp, positionsOf, timeSpent, GameError } from "../../website/app/forensics/pgn.js";

const PGN = `[Event "Live Chess"]
[Site "Chess.com"]
[White "Tester"]
[Black "Rival"]
[Result "0-1"]
[WhiteElo "1200"]
[BlackElo "1250"]
[TimeControl "180+2"]
[Termination "Rival won by checkmate"]
[Link "https://www.chess.com/game/live/1001"]

1. f3 {[%clk 0:03:02]} 1... e5 {[%clk 0:03:02]} 2. g4?? {[%clk 0:02:55]} 2... Qh4# {[%clk 0:02:58.5]} 0-1
`;

const json = (pgn, extra = {}) => ({ pgn, url: "https://www.chess.com/game/live/1001", time_control: "180+2", rules: "chess", time_class: "blitz", rated: true, end_time: 1700000000, white: { username: "Tester", rating: 1200 }, black: { username: "Rival", rating: 1250 }, ...extra });

test("clock and time control parsing", () => {
  assert.equal(parseClock("[%clk 0:02:59.9]"), 179.9);
  assert.equal(parseClock("[%clk 2:59.9]"), 179.9);
  assert.equal(parseClock("[%clk 1:02:03]"), 3723);
  assert.equal(parseClock("no clock"), null);
  assert.equal(parseTimestamp("[%clk 0:01:00][%timestamp 37]"), 3.7);
  assert.deepEqual(parseTimeControl("600"), { kind: "live", base: 600, inc: 0 });
  assert.deepEqual(parseTimeControl("180+2"), { kind: "live", base: 180, inc: 2 });
  assert.deepEqual(parseTimeControl("1/259200"), { kind: "daily", perMove: 259200 });
  assert.deepEqual(parseTimeControl("-"), { kind: "none" });
});

test("parsePgn reads headers, moves, comments; skips variations and NAGs", () => {
  const p = parsePgn(`[White "A"]\n[Black "B \\"Q\\""]\n\n1. e4 {hi} $1 (1. d4 d5 (1... Nf6)) 1... e5!? 2. Nf3 1-0`);
  assert.equal(p.headers.White, "A");
  assert.equal(p.headers.Black, 'B "Q"');
  assert.deepEqual(p.moves.map((m) => m.san), ["e4", "e5", "Nf3"]);
  assert.equal(p.moves[0].comment, "hi");
  assert.equal(p.result, "1-0");
});

test("parseGame: moves, positions, legal-move counts and time spent", () => {
  const g = parseGame(json(PGN));
  assert.equal(g.id, "live-1001");
  assert.equal(g.result, "0-1");
  assert.deepEqual(g.white, { name: "Tester", rating: 1200 });
  assert.deepEqual(g.plies.map((p) => p.san), ["f3", "e5", "g4", "Qh4#"]);
  assert.deepEqual(g.plies.map((p) => p.uci), ["f2f3", "e7e5", "g2g4", "d8h4"]);
  assert.deepEqual(g.plies.map((p) => p.legal), [20, 20, 19, 30]);
  // 180 + 2 - 182 = 0 on the first move; then 182 + 2 - 175 = 9
  assert.deepEqual(g.plies.map((p) => p.spent), [0, 0, 9, 5.5]);
  assert.deepEqual(g.plies.map((p) => p.first), [true, true, false, false]);
  assert.equal(positionsOf(g).length, 5);
  assert.equal(positionsOf(g)[0], "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
});

test("parseGame refuses unfinished games, variants and illegal moves", () => {
  const unfinished = PGN.replace('[Result "0-1"]', '[Result "*"]').replace(" 0-1\n", " *\n");
  assert.throws(() => parseGame(json(unfinished)), (e) => e instanceof GameError && e.code === "unfinished");
  assert.throws(() => parseGame(json(PGN, { rules: "chess960" })), (e) => e.code === "variant");
  assert.throws(() => parseGame(json(PGN.replace("2. g4??", "2. Ke3"))), (e) => e.code === "illegal");
  assert.throws(() => parseGame({}), (e) => e.code === "no-pgn");
});

test("parseGame starts from a set-up position", () => {
  const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
  const g = parseGame(json(`[SetUp "1"]\n[FEN "${fen}"]\n[Result "1/2-1/2"]\n\n1. e4 Kd7 1/2-1/2`, { time_control: "-" }));
  assert.equal(g.startFen, fen);
  assert.deepEqual(g.plies.map((p) => p.spent), [null, null]);
});

test("daily games carry no time spent", () => {
  const g = parseGame(json(PGN, { time_control: "1/86400" }));
  assert.ok(g.plies.every((p) => p.spent === null));
});

test("non-chess.com links are dropped", () => {
  assert.equal(parseGame(json(PGN, { url: "https://evil.example/game/live/1" })).url, "");
});

// Builds a game from clock readings: seconds left after each move, increment included, or
// null for a move with no [%clk]. The moves are a knight shuffle, which is always legal.
const SHUFFLE = ["Nf3", "Nf6", "Ng1", "Ng8"];
function clocked(tc, clocks) {
  const fmt = (t) => `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}:${(t % 60).toFixed(1).padStart(4, "0")}`;
  const body = clocks.map((c, i) => {
    const num = i % 2 === 0 ? `${i / 2 + 1}. ` : "";
    return `${num}${SHUFFLE[i % 4]}${c === null ? "" : ` {[%clk ${fmt(c)}]}`}`;
  }).join(" ");
  return parseGame(json(`[Result "1/2-1/2"]\n[TimeControl "${tc}"]\n\n${body} 1/2-1/2`, { time_control: tc }));
}

test("time spent: before − after + increment, never negative", () => {
  assert.equal(timeSpent(182, 175, 2), 9);
  assert.equal(timeSpent(600, 600, 0), 0);
  assert.equal(timeSpent(910, 910, 10), 10); // 15+10: 10 s used, 10 s added back
  assert.equal(timeSpent(100, 100.1, 0), 0); // rounding noise counts as 0
  assert.equal(timeSpent(100, 130, 0), null); // clocks that don't add up: unknown, not a premove
  assert.equal(timeSpent(NaN, 1, 0), null);
});

test("3+2: the increment is added back, so quick moves stay quick", () => {
  // White: 180 → 182 (first move) → 179 (1 s used) → 172 (9 s). Black: 182 → 183.5 (0.5 s) → 150 (35.5 s)
  const g = clocked("180+2", [182, 182, 183, 183.5, 176, 150]);
  assert.deepEqual(g.plies.map((p) => p.spent), [0, 0, 1, 0.5, 9, 35.5]);
  assert.ok(g.plies.every((p) => p.spent >= 0));
});

test("10+0: plain subtraction", () => {
  const g = clocked("600", [600, 600, 594.2, 597, 580, 590.9]);
  assert.deepEqual(g.plies.map((p) => p.spent), [0, 0, 5.8, 3, 14.2, 6.1]);
});

test("15+10: a big increment never makes a move look negative or paused", () => {
  // Each side gains 10 s a move, so a player who moves in 2 s goes UP by 8 s.
  const g = clocked("900+10", [910, 910, 918, 915, 926, 900]);
  assert.deepEqual(g.plies.map((p) => p.spent), [0, 0, 2, 5, 2, 25]);
  assert.ok(g.plies.every((p) => p.spent >= 0));
});

test("a missing [%clk] makes the next move's time unknown, not a false pause", () => {
  // White's 2nd move has no clock. Without the reset, White's 3rd move would read
  // 180 - 170 + 2 = 12 s (two moves' worth). The right answer is "unknown".
  const g = clocked("180+2", [180, 182, null, 181, 170, 180]); // White starts at 180 here, so its first move reads 2 s
  const white = g.plies.filter((p) => p.color === "w").map((p) => p.spent);
  const black = g.plies.filter((p) => p.color === "b").map((p) => p.spent);
  assert.deepEqual(white, [2, null, null]);
  assert.deepEqual(black, [0, 3, 3]);
  assert.equal(g.plies[4].clockBefore, null);
});

test("a game with no clocks at all parses with every time unknown", () => {
  const g = clocked("180+2", [null, null, null, null]);
  assert.ok(g.plies.every((p) => p.spent === null));
});
