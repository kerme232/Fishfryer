// End-to-end test: loads the unpacked extension in Chromium, serves mock chess.com
// pages and a mock chess.com API, and checks the killswitch and the ban tracker.
//
//   xvfb-run -a npm run e2e      (extensions need a headed browser; xvfb provides a screen)

import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { pages } from "./mock-pages.js";
import { MockApi } from "./mock-api.js";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000, every = 100) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(every);
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "fishfryer-e2e-"));
const shots = process.env.E2E_SHOTS; // a folder: save screenshots of the pages there
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  ...(shots ? { deviceScaleFactor: 2, viewport: { width: 980, height: 900 } } : {}),
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
});

const api = new MockApi();
await context.route("https://api.chess.com/**", (route) => api.handle(route));
await context.route(/^https:\/\/(www\.)?chess\.com\//, (route) => {
  const url = new URL(route.request().url());
  const body = pages[url.pathname] || pages["/member/someone"];
  return route.fulfill({ status: 200, contentType: "text/html", body });
});
await context.route("https://example.org/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>elsewhere</p>" }));

try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const extId = new URL(worker.url()).host;
  const ext = (p) => `chrome-extension://${extId}/${p}`;

  // ---- the ban tracker page, unlocked -------------------------------------------
  const bans = await context.newPage();
  await bans.goto(ext("ui/bans.html"));
  const lockShown = () => bans.evaluate(() => !document.getElementById("lock").hidden);
  const badge = () => bans.evaluate(() => chrome.action.getBadgeText({}));
  const lockState = () => bans.evaluate(() => chrome.runtime.sendMessage({ type: "get-lock" }));

  check("starts unlocked with no chess.com tabs", await until(async () => (await lockState()).locked === false));
  check("lock bar hidden when unlocked", !(await lockShown()));

  // ---- a profile page does not lock ----------------------------------------------
  const member = await context.newPage();
  await member.goto("https://www.chess.com/member/someone");
  await sleep(1500);
  check("a profile page does not lock", (await lockState()).locked === false);
  await member.close();

  // ---- a live game locks -----------------------------------------------------------
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/111");
  check("a live game locks within 2 s", await until(async () => (await lockState()).locked, 2000));
  const lock1 = await lockState();
  check("the lock names the live tab and why", lock1.tabs.length === 1 && /^\/game\/live\/111$/.test(lock1.tabs[0].path), JSON.stringify(lock1));
  check("toolbar badge reads LIVE", (await badge()) === "LIVE");
  check("the ban tracker shows the pause bar", await until(lockShown, 3000));

  // ---- a scan started while locked waits -------------------------------------------
  await bans.bringToFront();
  await bans.fill("#user", "tester");
  await bans.click("#scan");
  await sleep(2500);
  check("no API request while locked", api.count === 0, `requests: ${api.count}`);
  check("progress says paused", /paused/i.test(await bans.textContent("#progress")));

  // ---- a stalled clock alone does not unlock (fail-safe) -----------------------------
  await live.evaluate(() => window.stallClock());
  await sleep(5500);
  check("a frozen clock with no result stays locked", (await lockState()).locked === true);

  // ---- the game ends: unlock, scan runs -----------------------------------------------
  await live.evaluate(() => window.endGame());
  check("game over unlocks within 6 s", await until(async () => !(await lockState()).locked, 6000));
  check("badge cleared", (await badge()) === "");
  check("scan finishes", await until(async () => /^Done\./.test(await bans.textContent("#progress")), 15000), await bans.textContent("#progress"));

  const table = (id) => bans.$$eval(`#${id} tbody tr`, (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent.trim())));
  const fair = await table("fairTable");
  check("fair-play table lists CheatA then NewE", fair.map((r) => r[0]).join(",") === "CheatA,NewE", JSON.stringify(fair));
  check("CheatA: 3 rated games, record 1–2–0", fair[0] && fair[0][1] === "3" && fair[0][2] === "1–2–0", JSON.stringify(fair[0]));
  check("CheatA time controls", fair[0] && fair[0][3] === "blitz, rapid", JSON.stringify(fair[0]));
  check("unrated game left out", !fair.some((r) => r[1] === "4"));
  check("closed (other) lists ClosedB", (await table("closedTable")).map((r) => r[0]).join(",") === "ClosedB");
  check("not-found lists GhostD", (await table("missingTable")).map((r) => r[0]).join(",") === "GhostD");
  check("stats: 8 games, 5/5 checked, 2 closed, record 1–3–0",
    (await bans.textContent("#sGames")) === "8" && (await bans.textContent("#sOpps")) === "5 / 5" &&
    (await bans.textContent("#sFair")) === "2" && (await bans.textContent("#sRecord")) === "1–3–0",
    [await bans.textContent("#sGames"), await bans.textContent("#sOpps"), await bans.textContent("#sFair"), await bans.textContent("#sRecord")].join(" "));
  check("a 429 was waited out and retried", api.retried === 1 && api.statusOf("closedb") === 200);
  check("requests went one at a time", api.maxInFlight === 1, `max in flight: ${api.maxInFlight}`);
  const links = await bans.$$eval("#fairTable a", (as) => as.map((a) => a.href));
  check("links go to chess.com only", links.length === 4 && links.every((h) => h.startsWith("https://www.chess.com/")), JSON.stringify(links));

  if (shots) await bans.screenshot({ path: path.join(shots, "bans.png"), fullPage: true });

  // ---- a second scan uses the cache ------------------------------------------------------
  const before = api.count;
  await bans.click("#scan");
  await until(async () => /^Done\./.test(await bans.textContent("#progress")) && !(await bans.isDisabled("#user")), 10000);
  check("second scan reads only the archive list and this month", api.count - before === 2, `requests: ${api.count - before}`);

  // ---- a live game mid-scan pauses it ------------------------------------------------------
  await bans.evaluate(() => chrome.storage.local.clear());
  api.delayMs = 400;
  await bans.uncheck("#rated");
  await bans.click("#scan");
  await until(() => api.count - before - 2 >= 3, 5000);
  const live2 = await context.newPage();
  await live2.goto("https://www.chess.com/game/live/333");
  await until(async () => (await lockState()).locked, 3000);
  await sleep(600); // let the request already in flight finish
  const frozen = api.count;
  await sleep(2500);
  check("scan stops making requests while locked", api.count === frozen, `${frozen} -> ${api.count}`);
  await live2.close();
  check("closing the live tab unlocks", await until(async () => !(await lockState()).locked, 3000));
  check("scan resumes and finishes", await until(async () => /^Done\./.test(await bans.textContent("#progress")), 15000), await bans.textContent("#progress"));
  const fair2 = await table("fairTable");
  check("with unrated games CheatA has 4 games", fair2[0] && fair2[0][1] === "4", JSON.stringify(fair2[0]));
  api.delayMs = 0;

  // ---- other page kinds ---------------------------------------------------------------------
  const finished = await context.newPage();
  await finished.goto("https://www.chess.com/game/live/222");
  await sleep(2000);
  check("a finished game page does not lock", (await lockState()).locked === false, JSON.stringify(await lockState()));
  await finished.close();

  const lobby = await context.newPage();
  await lobby.goto("https://www.chess.com/play/online");
  check("the play lobby with clocks locks", await until(async () => (await lockState()).locked, 2000));
  check("…for the play-page reason", (await lockState()).tabs.some((t) => t.reason === "play-page"));
  await lobby.goto("https://example.org/");
  check("leaving chess.com unlocks", await until(async () => !(await lockState()).locked, 12000));
  await lobby.close();

  const watch = await context.newPage();
  await watch.goto("https://www.chess.com/watch");
  check("ticking clocks lock on any page", await until(async () => (await lockState()).tabs.some((t) => t.reason === "clock-ticking"), 3000));
  await watch.evaluate(() => window.stallClock());
  check("…and unlock once they stop", await until(async () => !(await lockState()).locked, 7000));

  // live page reload keeps the lock
  await live.goto("https://www.chess.com/game/live/444");
  await until(async () => (await lockState()).locked, 2000);
  let flapped = false;
  const watchFlap = (async () => {
    const end = Date.now() + 2500;
    while (Date.now() < end) {
      if (!(await lockState()).locked) flapped = true;
      await sleep(50);
    }
  })();
  await live.reload();
  await watchFlap;
  check("reloading a live game keeps the lock", !flapped);

  // ---- popup ------------------------------------------------------------------------------------
  const popup = await context.newPage();
  await popup.goto(ext("popup/popup.html"));
  check("popup says locked during a live game", await until(async () => /^Locked: a game clock is running/.test(await popup.textContent("#statusText")), 3000), await popup.textContent("#statusText"));
  if (shots) {
    await popup.setViewportSize({ width: 300, height: 300 });
    await popup.screenshot({ path: path.join(shots, "popup-locked.png"), clip: { x: 0, y: 0, width: 300, height: (await popup.evaluate(() => document.body.scrollHeight)) } });
  }
  check("popup remembers the username", (await popup.inputValue("#user")) === "tester");
  await live.close();
  check("popup turns ready when the game tab closes", await until(async () => /^Ready/.test(await popup.textContent("#statusText")), 4000), await popup.textContent("#statusText"));
  await popup.close();

  // ---- unknown player ------------------------------------------------------------------------
  await bans.fill("#user", "nobody-here");
  await bans.click("#scan");
  check("unknown player gets a clear message", await until(async () => /no player named/.test(await bans.textContent("#error")), 5000), await bans.textContent("#error"));
} catch (err) {
  console.error(err);
  check("no crash", false, err.message);
} finally {
  await context.close();
  fs.rmSync(profile, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
