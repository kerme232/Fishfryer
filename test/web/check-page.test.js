// The check page in a real page: linking an account with a profile code, the linked account's
// games, and checks run by the engine on this computer. chess.com is faked
// (./chesscom-mock.js); the sample game is the home page's (./sample-game.js), so its check
// must come out exactly as the home page shows it. The full check takes a few minutes; set
// FF_QUICK=1 to leave it out.
//   npm run web

import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { startSite } from "./server.js";
import { mockChessCom, sampleData } from "./chesscom-mock.js";
import { sampleGame, sampleDemo } from "./sample-game.js";

const { chromium } = createRequire(import.meta.url)("playwright");
const SECRET = "test-secret-that-is-at-least-32-characters-long";
const SAMPLE_URL = "https://www.chess.com/game/live/100000000001";
let site, mock, browser;

function data() {
  const d = sampleData();
  d.games["subject_a/2026/11"].push(sampleGame());
  return d;
}

before(async () => {
  mock = mockChessCom(data());
  site = await startSite({ env: { SESSION_SECRET: SECRET } });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await site?.close();
  mock?.restore();
});
beforeEach(() => {
  for (const k of Object.keys(mock.data)) delete mock.data[k];
  Object.assign(mock.data, data());
  mock.requests.length = 0;
});

// A new visitor: own cookies, own storage. Collects anything the page reports as an error.
async function visit(base = site.url) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`${base}/check`);
  return { page, errors, close: () => context.close() };
}

const visible = (page, selector) => page.waitForSelector(`${selector}:not([hidden])`);
const text = (page, selector) => page.textContent(selector).then((t) => t.replace(/\s+/g, " ").trim());

async function link(page) {
  await visible(page, "#link");
  await page.fill("#username", "subject_a");
  await page.click("#startBtn");
  await visible(page, "#codeStep");
  const code = await page.textContent("#code");
  mock.data.profiles.subject_a.location = `Somewhere ${code}`;
  await page.click("#checkLink");
  await visible(page, "#linked");
  await page.waitForFunction(() => document.querySelectorAll("#list .ck-g").length > 0);
}

async function openGame(page, month, url) {
  if (await page.inputValue("#month") !== month) {
    await page.selectOption("#month", month);
    await page.waitForFunction((u) => !!document.querySelector(`#list .ck-g[data-url="${u}"]`), url);
  }
  await page.click(`#list .ck-g[data-url="${url}"]`);
  await visible(page, "#game");
  await page.waitForFunction(() => document.getElementById("opening").textContent.length > 0);
}

async function checked(page, timeout) {
  await page.waitForFunction(() => /^All \d+ positions checked/.test(document.getElementById("progress").textContent), null, { timeout, polling: 500 });
}

test("a copy of the site without a usable secret says checking isn't switched on, and why", async () => {
  const bare = await startSite({ env: {} });
  const v = await visit(bare.url);
  try {
    await visible(v.page, "#off");
    assert.match(await v.page.textContent("#offWhy"), /has no SESSION_SECRET/);
    assert.equal(await v.page.isHidden("#link"), true);
    assert.equal(await v.page.isHidden("#linked"), true);
    assert.deepEqual(v.errors.filter((e) => !/503/.test(e)), []);
  } finally {
    await v.close();
    await bare.close();
  }
  const short = await startSite({ env: { SESSION_SECRET: "too-short" } });
  const w = await visit(short.url);
  try {
    await visible(w.page, "#off");
    assert.match(await w.page.textContent("#offWhy"), /shorter than 32 characters\. Replace it/);
  } finally {
    await w.close();
    await short.close();
  }
});

test("linking: the page looks for the code by itself, quietly, until it's there", async () => {
  const v = await visit();
  try {
    const { page } = v;
    await visible(page, "#link");
    await page.fill("#username", "subject_a");
    await page.click("#startBtn");
    await visible(page, "#codeStep");
    const code = await page.textContent("#code");
    const looks = () => mock.requests.filter((r) => r.path === "/pub/player/subject_a").length;
    const first = looks();
    await page.waitForTimeout(11000);
    assert.ok(looks() > first, "it looked at the profile by itself");
    assert.equal(await text(page, "#linkMsg"), "", "and said nothing while the code isn't there");
    assert.equal(await page.isHidden("#linked"), true);

    mock.data.profiles.subject_a.location = `Somewhere ${code}`;
    await page.waitForSelector("#linked:not([hidden])", { timeout: 15000 });
    assert.equal(await text(page, "#who"), "Subject_A");
    const after = looks();
    await page.waitForTimeout(11000);
    assert.equal(looks(), after, "and stopped looking once linked");
    assert.deepEqual(v.errors, []);
  } finally {
    await v.close();
  }
});

test("linking: a code to put on the profile, kept over a reload, then the account's games", async () => {
  const v = await visit();
  try {
    const { page } = v;
    await visible(page, "#link");
    await page.fill("#username", "no spaces");
    await page.click("#startBtn");
    assert.match(await text(page, "#linkMsg"), /isn't a chess\.com username/);
    assert.equal(mock.requests.length, 0, "a bad name never reaches chess.com");

    await page.fill("#username", "subject_a");
    await page.click("#startBtn");
    await visible(page, "#codeStep");
    const code = await page.textContent("#code");
    assert.match(code, /^FF-[A-HJ-NP-Z2-9]{6}$/);

    await page.reload();
    await visible(page, "#codeStep");
    assert.equal(await page.textContent("#code"), code, "a reload keeps the code");

    await page.click("#checkLink");
    await page.waitForFunction(() => /isn't on/.test(document.getElementById("linkMsg").textContent));
    assert.equal(await page.isHidden("#linked"), true, "not linked until the code is on the profile");

    mock.data.profiles.subject_a.location = `Somewhere ${code}`;
    await page.click("#checkLink");
    await visible(page, "#linked");
    assert.equal(await text(page, "#who"), "Subject_A");
    assert.match(await text(page, "#status"), /take the code off/);
    assert.deepEqual(await page.$$eval("#month option", (o) => o.map((x) => [x.value, x.textContent])), [["2026-12", "December 2026"], ["2026-11", "November 2026"]]);
    await page.waitForFunction(() => document.querySelectorAll("#list .ck-g").length === 1);

    await page.selectOption("#month", "2026-11");
    await page.waitForFunction(() => document.querySelectorAll("#list .ck-g").length === 3);
    // Read out as "Won vs opponent_b 1462 10+0 · white · Nov 15": the W/L mark is for the eye only.
    const D = sampleDemo();
    const names = await page.locator("#list .ck-g").evaluateAll((bs) => bs.map((b) => [...b.childNodes].filter((n) => !(n.getAttribute && n.getAttribute("aria-hidden"))).map((n) => n.textContent).join("")));
    assert.equal(names.length, 3, "the chess960 game isn't offered");
    assert.match(names[0], new RegExp(`^Won vs ${D.black.name} ${D.black.rating} 10\\+0 · white · Nov 1[45]$`));
    assert.match(names[1], /^Lost vs Titled_C 2390 10\+0 · black · /);
    assert.equal(await page.getByRole("button", { name: /^Won vs .+ · white · Nov 1[45]$/ }).count(), 1);

    // Signed in across a reload, and out again with Unlink.
    await page.reload();
    await visible(page, "#linked");
    await page.click("#unlink");
    await visible(page, "#link");
    assert.equal(await page.isVisible("#startForm"), true);
    await page.reload();
    await visible(page, "#link");
    assert.deepEqual(v.errors, []);
  } finally {
    await v.close();
  }
});

test("a short game: checked on this computer, with too few telling moves to judge", async () => {
  const v = await visit();
  try {
    const { page } = v;
    await link(page);
    await openGame(page, "2026-12", "https://www.chess.com/game/live/4");
    assert.match(await text(page, "#game-h"), /^Subject_A 1452 vs Opponent_B 1461$/);
    assert.match(await text(page, "#meta"), /^1–0 · Rapid 10 min · rated · /);
    assert.match(await text(page, "#progress"), /^8 positions to check at depth 16/);
    assert.equal(await page.isHidden("#stop"), true);
    await page.click("#go");
    await checked(page, 120000);
    assert.equal(await page.isHidden("#go"), true, "nothing left to check");
    assert.equal(await page.isHidden("#stop"), true);
    assert.equal(await page.getAttribute("body", "data-engine"), "off", "the engine is let go once done");
    for (const color of ["w", "b"]) {
      assert.equal(await page.getAttribute(`#res-${color}`, "data-level"), "not-enough");
      assert.match(await text(page, `#res-${color} .whole-say`), /^Too few telling moves: 0 of the 8 needed\.$/);
      assert.doesNotMatch(await text(page, `#res-${color}`), /Performance range/, "no range without enough telling moves");
    }
    assert.equal(await page.$$eval("#moves tbody tr", (r) => r.length), 7);
    assert.match(await text(page, "#moves tbody tr:last-child"), /^4\. Qxf7#/);
    assert.deepEqual(v.errors, []);
  } finally {
    await v.close();
  }
});

test("titled players aren't judged", async () => {
  const v = await visit();
  try {
    const { page } = v;
    await link(page);
    await openGame(page, "2026-11", "https://www.chess.com/game/live/2");
    await page.click("#go");
    await checked(page, 120000);
    assert.equal(await page.getAttribute("#res-w", "data-level"), "titled");
    assert.match(await text(page, "#res-w .whole-say"), /^Not judged: IM, a titled player\.$/);
    assert.deepEqual(v.errors, []);
  } finally {
    await v.close();
  }
});

test("the sample game: a stopped check starts again, then the home page's result", { skip: process.env.FF_QUICK ? "FF_QUICK is set" : false, timeout: 900000 }, async () => {
  const D = sampleDemo();
  const v = await visit();
  try {
    const { page } = v;
    await link(page);
    await openGame(page, "2026-11", SAMPLE_URL);
    assert.match(await text(page, "#opening"), /^C54 Italian Game/);
    await page.click("#go");
    await page.waitForFunction(() => /^Checking position ([4-9]|\d\d) of 88/.test(document.getElementById("progress").textContent), null, { timeout: 120000, polling: 200 });
    await page.click("#stop");
    assert.equal(await page.getAttribute("body", "data-engine"), "off");
    // What was done is dropped: a check always runs from the first position to the last.
    assert.match(await text(page, "#gameMsg"), /^Stopped\. The next check starts again from the first position/);
    assert.match(await text(page, "#progress"), /^88 positions to check at depth 16\./);
    assert.equal(await page.getAttribute("#meter", "aria-valuenow"), "0");
    assert.equal(await text(page, "#go"), "Check this game");
    assert.match(await text(page, '#result .waiting[data-color="w"]'), /Waiting Not checked yet\.$/);

    await page.click("#go");
    assert.equal(await text(page, "#gameMsg"), "");
    await checked(page, 840000);
    const w = await text(page, "#res-w");
    assert.equal(await page.getAttribute("#res-w", "data-level"), D.w.level);
    assert.ok(w.includes(`Combined score ${D.w.zText}:`), "the combined score");
    assert.match(w, /About 1 in 28 ordinary rapid players rated 1450/);
    assert.match(await text(page, "#res-w .sband"), new RegExp(`Shift from move ${D.w.window.from} · p = ${D.w.window.p}`));
    assert.deepEqual(await page.$$eval("#res-w .halves > div", (ds) => ds.map((d) => [...d.children].map((c) => c.textContent))), [
      ["Moves 13–26", "42.9 centipawns lost per move", "28.6% engine's first choice"],
      ["Moves 27–43", "0.8 centipawns lost per move", "82.4% engine's first choice"],
    ], "the two halves, as on the home page");
    assert.equal(await page.$$eval("#res-w .plot i.c", (b) => b.length), D.w.moves, "one bar per telling move");
    assert.deepEqual(await page.$$eval("#res-w .ck-kv dt", (d) => d.map((x) => x.textContent)),
      ["Usual time on easy moves", "Hard only-moves found, with time to think", "Freezes", "Performance range"]);
    assert.equal(await text(page, "#res-w .ck-kv div:last-child dd"), D.w.ipr.range, "the performance range, as on the home page");
    assert.match(await text(page, "#res-w .ck-notes"), /^Shift The play changed partway through\. From move 27 on: 0\.8 centipawns lost per move over 17 telling moves, against 42\.9 before\./);
    assert.equal(await page.$$eval("#moves tbody tr", (r) => r.length), D.plies.length);
    // Never the engine's preferred move or its view of a position.
    const all = await text(page, "#game");
    assert.doesNotMatch(all, /best move|evaluation|\beval\b/i);
    assert.deepEqual(v.errors, []);
  } finally {
    await v.close();
  }
});
