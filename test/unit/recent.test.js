import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeRecent, updateRecent, RECENT_KEEP, gameRefOf, sameGame, playersOfTitle } from "../../shared/recent.js";
import { findGame, INSPECT_MONTHS } from "../../ui/scan.js";

const entry = (id, subject, at, o = {}) => ({ id, url: `https://www.chess.com/game/live/${id}`, subject, opponent: "X", rating: 1200, level: "typical", title: "", at, ...o });

test("recent: newest first, one entry per game and judged player, capped", () => {
  const list = [entry("1", "A", 10), entry("2", "B", 5)];
  const merged = mergeRecent(list, [entry("1", "a", 20, { level: "unusual" }), entry("3", "C", 15)]);
  assert.deepEqual(merged.map((e) => `${e.id}${e.subject}`), ["1a", "3C", "2B"], "the same game and player (any case) is replaced, not repeated");
  assert.equal(merged[0].level, "unusual");
  assert.equal(mergeRecent(merged, [entry("1", "X", 1)]).length, 4, "the other player of the same game is a separate entry");
  const many = Array.from({ length: RECENT_KEEP + 5 }, (_, i) => entry(String(i), "P", i));
  assert.equal(mergeRecent([], many).length, RECENT_KEEP);
  assert.equal(mergeRecent([], many)[0].id, String(RECENT_KEEP + 4));
  assert.deepEqual(mergeRecent(null, [null, { id: "" }, entry("9", "Z", 1)]).map((e) => e.id), ["9"], "junk is ignored");
});

test("recent: updating keeps each entry's place and time", () => {
  const list = [entry("1", "A", 20), entry("2", "B", 10)];
  const out = updateRecent(list, [entry("2", "b", 99, { level: "very-unusual" }), entry("7", "Q", 50)]);
  assert.deepEqual(out.map((e) => [e.id, e.level, e.at]), [["1", "typical", 20], ["2", "very-unusual", 10]], "nothing added, nothing moved");
});

test("gameRefOf: chess.com game pages only", () => {
  assert.deepEqual(gameRefOf("https://www.chess.com/game/live/123456789"), { kind: "live", number: "123456789", username: "" });
  assert.deepEqual(gameRefOf("https://www.chess.com/game/daily/9876543?username=Some_One"), { kind: "daily", number: "9876543", username: "Some_One" });
  assert.deepEqual(gameRefOf("https://chess.com/game/123456/"), { kind: null, number: "123456", username: "" });
  assert.equal(gameRefOf("https://www.chess.com/analysis/game/live/123456?tab=review").number, "123456");
  assert.equal(gameRefOf("https://www.chess.com/game/live/123456?username=<script>").username, "", "a bad username is dropped");
  for (const bad of [
    "https://www.chess.com/play/online",
    "https://www.chess.com/game/live/12", // too short to be a game number
    "https://www.chess.com/game/live/123456/extra",
    "https://evil.example/game/live/123456",
    "https://www.chess.com.evil.example/game/live/123456",
    "http://www.chess.com/game/live/123456",
    "chrome://extensions",
    "",
    undefined,
  ]) assert.equal(gameRefOf(bad), null, String(bad));
});

test("sameGame: numbers must match; kinds only when both are known", () => {
  assert.ok(sameGame({ kind: "live", number: "123456" }, { kind: null, number: "123456" }));
  assert.ok(!sameGame({ kind: "live", number: "123456" }, { kind: "daily", number: "123456" }));
  assert.ok(!sameGame({ kind: "live", number: "123456" }, { kind: "live", number: "123457" }));
  assert.ok(!sameGame(null, { kind: "live", number: "123456" }));
});

test("playersOfTitle: chess.com's game page title, White first", () => {
  assert.deepEqual(playersOfTitle("Chess: GM MagnusCarlsen vs GM Hikaru - Chess.com"), { white: { name: "MagnusCarlsen", title: "GM" }, black: { name: "Hikaru", title: "GM" } });
  assert.deepEqual(playersOfTitle("Chess: some_one vs Other-2 - Chess.com"), { white: { name: "some_one", title: "" }, black: { name: "Other-2", title: "" } });
  assert.deepEqual(playersOfTitle("FM Abc vs. xyz"), { white: { name: "Abc", title: "FM" }, black: { name: "xyz", title: "" } });
  for (const bad of ["Play Chess Online - Chess.com", "Chess.com", "", null, "Chess: a vs b c d - Chess.com"]) assert.equal(playersOfTitle(bad), null, String(bad));
});

const PGN = '[Event "Live Chess"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n[TimeControl "180"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0\n';
const g = (url, o = {}) => ({ url, end_time: 100, time_class: "blitz", time_control: "180", rules: "chess", pgn: PGN, white: { username: "A" }, black: { username: "B" }, ...o });

test("findGame: one game by its number, newest months first, a few months back at most", async () => {
  const months = {
    m1: [g("https://www.chess.com/game/live/111111")],
    m2: [g("https://www.chess.com/game/daily/222222"), g("https://www.chess.com/game/live/333333", { rules: "chess960" })],
    m3: [g("https://www.chess.com/game/live/444444"), g("https://www.chess.com/game/live/555555", { pgn: '[Result "*"]\n\n1. e4 *' })],
    m4: [g("https://www.chess.com/game/live/666666")],
  };
  const asked = [];
  const month = async (u) => (asked.push(u), months[u]);
  const archives = ["m1", "m2", "m3", "m4"];

  const found = await findGame(archives, month, { kind: "live", number: "444444" });
  assert.equal(found.game.id, "live-444444");
  assert.deepEqual(asked, ["m4", "m3"], "stops at the month that has it");

  assert.equal((await findGame(archives, month, { kind: null, number: "222222" })).game.id, "daily-222222", "an unknown kind matches either");
  assert.equal(await findGame(archives, month, { kind: "live", number: "222222" }), null, "a known kind must match");
  assert.equal(await findGame(archives, month, { kind: "live", number: "333333" }), null, "variants aren't judged");
  assert.equal(await findGame(archives, month, { kind: "live", number: "555555" }), null, "an unfinished game is never returned");

  asked.length = 0;
  assert.equal(await findGame(archives, month, { kind: "live", number: "111111" }), null, "older than the month limit");
  assert.equal(INSPECT_MONTHS, 3);
  assert.deepEqual(asked, ["m4", "m3", "m2"]);
});
