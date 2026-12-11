// End-to-end test: loads the unpacked extension in Chromium, serves mock chess.com
// pages and a mock chess.com API, and runs the suites in ./suites.
//
//   xvfb-run -a npm run e2e      (extensions need a headed browser; xvfb provides a screen)

import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { pages } from "./mock-pages.js";
import { MockApi } from "./mock-api.js";
import killswitchAndBans from "./suites/killswitch-bans.js";
import analysis from "./suites/analysis.js";
import player from "./suites/player.js";
import theater from "./suites/theater.js";
import board from "./suites/board.js";
import popup from "./suites/popup.js";
import existingTabs from "./suites/existing-tabs.js";
import expiry from "./suites/expiry.js";
import { releaseStatus, EXPIRES } from "../../shared/release.js";

const suites = [killswitchAndBans, analysis, player, theater, board, popup, expiry, existingTabs]; // existingTabs reloads the extension: keep it last

if (releaseStatus().state === "expired") {
  console.error(`This copy expired on ${EXPIRES} (shared/release.js), so every page would only show the out-of-date notice.`);
  console.error("Set a later date there (tools/release.mjs does it on every release) and run again.");
  process.exit(1);
}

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

  const t = { context, api, ext, check, until, sleep, shots, path };
  const only = process.env.E2E_ONLY; // e.g. E2E_ONLY=existingTabs runs one suite
  for (const suite of suites) if (!only || only.split(",").includes(suite.name)) await suite(t);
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
