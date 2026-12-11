import { test } from "node:test";
import assert from "node:assert/strict";
import {
  outcomeFor, gamesForUser, pickArchives, monthLabel, isCurrentMonth,
  classifyStatus, statusFresh, pruneStatusCache, summarize,
} from "../../shared/bans-core.js";

test("result codes map to win, loss, draw", () => {
  assert.equal(outcomeFor("win"), "win");
  for (const c of ["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"]) assert.equal(outcomeFor(c), "draw", c);
  for (const c of ["checkmated", "resigned", "timeout", "abandoned", "lose", "kingofthehill", "threecheck", "bughousepartnerlose"]) assert.equal(outcomeFor(c), "loss", c);
});

const game = (white, wr, black, br, extra = {}) => ({
  url: "https://www.chess.com/game/live/1",
  end_time: 1700000000,
  rated: true,
  time_class: "blitz",
  rules: "chess",
  white: { username: white, result: wr, rating: 1200 },
  black: { username: black, result: br, rating: 1210 },
  ...extra,
});

test("gamesForUser finds the player on either side, case-insensitively", () => {
  const out = gamesForUser([
    game("Me", "win", "Alpha", "resigned"),
    game("Beta", "win", "me", "checkmated", { rated: false, time_class: "rapid" }),
    game("Gamma", "agreed", "Delta", "agreed"), // not ours
    game("Me", "repetition", "Eps", "repetition", { url: "javascript:alert(1)" }),
  ], "ME");
  assert.equal(out.length, 3);
  assert.deepEqual(out.map((g) => [g.opp, g.key, g.color, g.outcome, g.rated]), [
    ["Alpha", "alpha", "white", "win", true],
    ["Beta", "beta", "black", "loss", false],
    ["Eps", "eps", "white", "draw", true],
  ]);
  assert.equal(out[2].url, "", "only chess.com game links are kept");
  assert.deepEqual(gamesForUser(null, "me"), []);
  assert.deepEqual(gamesForUser([{ white: null }], "me"), []);
});

test("pickArchives keeps the last N months, newest first", () => {
  const base = "https://api.chess.com/pub/player/me/games/";
  const urls = ["2025/11", "2025/12", "2026/01", "2026/02", "2026/03"].map((m) => base + m);
  const now = new Date(Date.UTC(2026, 2, 15)); // March 2026
  assert.deepEqual(pickArchives(urls, 1, now), [base + "2026/03"]);
  assert.deepEqual(pickArchives(urls, 3, now), [base + "2026/03", base + "2026/02", base + "2026/01"]);
  assert.equal(pickArchives(urls, 0, now).length, 5);
  assert.equal(pickArchives(urls, 0, now)[0], base + "2026/03");
  assert.deepEqual(pickArchives(["nonsense"], 0, now), []);
});

test("month helpers", () => {
  const url = "https://api.chess.com/pub/player/me/games/2026/03";
  assert.equal(monthLabel(url), "March 2026");
  assert.equal(isCurrentMonth(url, new Date(Date.UTC(2026, 2, 31, 23))), true);
  assert.equal(isCurrentMonth(url, new Date(Date.UTC(2026, 3, 1))), false);
});

test("classifyStatus", () => {
  assert.equal(classifyStatus(null), "missing");
  assert.equal(classifyStatus({ status: "closed:fair_play_violations" }), "fair_play");
  assert.equal(classifyStatus({ status: "closed" }), "closed");
  assert.equal(classifyStatus({ status: "closed:abuse" }), "closed");
  assert.equal(classifyStatus({ status: "premium" }), "active");
  assert.equal(classifyStatus({}), "active");
});

test("status cache freshness", () => {
  const now = 10 * 86400_000;
  const h = 3600_000;
  assert.equal(statusFresh({ s: "active", t: now - 11 * h }, now), true);
  assert.equal(statusFresh({ s: "active", t: now - 13 * h }, now), false);
  assert.equal(statusFresh({ s: "fair_play", t: now - 6 * 24 * h }, now), true);
  assert.equal(statusFresh({ s: "fair_play", t: now - 8 * 24 * h }, now), false);
  assert.equal(statusFresh(undefined, now), false);
  assert.deepEqual(Object.keys(pruneStatusCache({ a: { s: "active", t: now }, b: { s: "active", t: now - 31 * 24 * h } }, now)), ["a"]);
});

test("summarize groups by opponent and totals the fair-play closures", () => {
  const g = (key, outcome, end, timeClass = "blitz") => ({ opp: key.toUpperCase(), key, outcome, end, timeClass, url: `https://www.chess.com/game/live/${end}` });
  const games = [
    g("cheat", "loss", 1), g("cheat", "loss", 3, "rapid"), g("cheat", "win", 2),
    g("other", "loss", 5), g("gone", "draw", 4), g("fine", "win", 6), g("unknown", "loss", 7),
  ];
  const s = summarize(games, { cheat: "fair_play", other: "fair_play", gone: "missing", fine: "active" });
  assert.deepEqual(s.fairPlay.map((r) => r.key), ["cheat", "other"]);
  const cheat = s.fairPlay[0];
  assert.deepEqual([cheat.games, cheat.win, cheat.loss, cheat.draw, cheat.last], [3, 1, 2, 0, 3]);
  assert.deepEqual(cheat.timeClasses, ["blitz", "rapid"]);
  assert.equal(cheat.lastUrl, "https://www.chess.com/game/live/3");
  assert.deepEqual(s.totals, {
    games: 7, opponents: 5, checked: 4, fairPlay: 2, closed: 0, missing: 1,
    vsFairPlay: { games: 4, win: 1, loss: 3, draw: 0 },
  });
});
