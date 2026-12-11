// Out-of-date copies (shared/release.js): the date logic, every page loading the notice first,
// and the engine and the chess.com requests refusing to start once the date has passed.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { releaseStatus, EXPIRES, WARN_DAYS, RELEASES_URL } from "../../shared/release.js";
import { Engine } from "../../engine/uci.js";
import { archives } from "../../api/chesscom.js";

const on = (y, m, d, h = 12) => new Date(y, m - 1, d, h);

test("an expiry date counts down in whole local days and locks from that day on", () => {
  const exp = "2027-02-09";
  assert.equal(releaseStatus(on(2026, 12, 11), exp).state, "ok");
  assert.equal(releaseStatus(on(2027, 1, 25), exp).daysLeft, 15);
  assert.equal(releaseStatus(on(2027, 1, 25), exp).state, "ok");
  assert.equal(releaseStatus(on(2027, 1, 26), exp).state, "warn");
  assert.equal(releaseStatus(on(2027, 2, 8, 23), exp).daysLeft, 1);
  assert.equal(releaseStatus(on(2027, 2, 8, 23), exp).state, "warn");
  assert.equal(releaseStatus(on(2027, 2, 9, 0), exp).state, "expired");
  assert.equal(releaseStatus(on(2027, 6, 1), exp).state, "expired");
  // Across a daylight-saving change the count is still whole days.
  assert.equal(releaseStatus(on(2027, 3, 1, 1), "2027-04-01").daysLeft, 31);
  assert.equal(releaseStatus(on(2027, 10, 20, 23), "2027-11-10").daysLeft, 21);
});

test("a missing or malformed date never locks anyone out", () => {
  for (const bad of [null, "", "2027-2-9", "2027-02-30", "soon"]) {
    assert.equal(releaseStatus(on(2030, 1, 1), bad).state, "ok", String(bad));
  }
});

test("the shipped expiry date is a real date and the release page is FishFryer's", () => {
  assert.match(EXPIRES, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(releaseStatus(on(2000, 1, 1)).end, null);
  assert.ok(WARN_DAYS >= 7 && WARN_DAYS <= 30);
  assert.equal(RELEASES_URL, "https://github.com/kerme232/Fishfryer/releases");
});

test("every page loads the out-of-date notice before its own script", () => {
  const pages = { "popup/popup.html": "popup.js", "ui/game.html": "game.js", "ui/player.html": "player.js", "ui/bans.html": "bans.js", "ui/theater.html": "theater.js" };
  const all = [...fs.readdirSync("ui").filter((f) => f.endsWith(".html")).map((f) => `ui/${f}`), "popup/popup.html"];
  assert.deepEqual(all.sort(), Object.keys(pages).sort(), "a page was added: list it here and load the notice in it");
  for (const [file, main] of Object.entries(pages)) {
    const html = fs.readFileSync(file, "utf8");
    const gate = html.indexOf('<script type="module" src="../shared/expiry-gate.js"></script>');
    const own = html.indexOf(`<script type="module" src="${main}"></script>`);
    assert.ok(gate > 0 && own > gate, `${file} loads ../shared/expiry-gate.js before ${main}`);
  }
});

test("once out of date, the engine and the chess.com requests refuse to start", async (t) => {
  const [y, m, d] = EXPIRES.split("-").map(Number);
  t.mock.timers.enable({ apis: ["Date"], now: on(y, m, d, 9).getTime() });
  await assert.rejects(new Engine().start(), /out of date/);
  await assert.rejects(archives("someone"), /out of date/);
});
