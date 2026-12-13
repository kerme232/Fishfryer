// End-to-end tests: load the unpacked extension in Chromium, serve fake chess.com pages and
// a fake chess.com API, and run the suites in ./suites.
//
// FishFryer ships switched off (shared/available.js). The suites check a switched-on copy in a
// temporary folder; last, the comingSoon suite loads this folder as shipped.
//
//   xvfb-run -a npm run e2e      (extensions need a browser with a window; xvfb gives it a screen)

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
import comingSoon from "./suites/coming-soon.js";
import { releaseStatus, EXPIRES } from "../../shared/release.js";

const suites = [killswitchAndBans, analysis, player, theater, board, popup, expiry, existingTabs]; // existingTabs reloads the extension, so it goes last

if (releaseStatus().state === "expired") {
  console.error(`This copy expired on ${EXPIRES} (shared/release.js), so every page would only show the out-of-date notice.`);
  console.error("Set a later date there (tools/release.mjs does it on every release) and run again.");
  process.exit(1);
}

const { chromium } = createRequire(import.meta.url)("playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// A copy of the extension with the switch on and chess.com access in its manifest.
function switchedOnCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fishfryer-on-"));
  const skip = new Set([".git", "node_modules", "dist"]);
  fs.cpSync(root, dir, { recursive: true, filter: (src) => !skip.has(path.relative(root, src).split(path.sep)[0]) });
  const switchFile = path.join(dir, "shared/available.js");
  const off = fs.readFileSync(switchFile, "utf8");
  const on = off.replace("export const AVAILABLE = false;", "export const AVAILABLE = true;");
  if (on === off) throw new Error("No `export const AVAILABLE = false;` line in shared/available.js");
  fs.writeFileSync(switchFile, on);
  const manifestFile = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const chess = ["https://www.chess.com/*", "https://chess.com/*"];
  manifest.permissions = [...manifest.permissions, "scripting"];
  manifest.host_permissions = ["https://api.chess.com/*", ...chess];
  manifest.content_scripts = [{ matches: chess, js: ["content/live-guard.js"], run_at: "document_start" }];
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  return dir;
}
const extDir = switchedOnCopy();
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
const shots = process.env.E2E_SHOTS; // a folder to save page screenshots in
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  ...(shots ? { deviceScaleFactor: 2, viewport: { width: 980, height: 900 } } : {}),
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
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
  fs.rmSync(extDir, { recursive: true, force: true });
}

if (!process.env.E2E_ONLY || process.env.E2E_ONLY.split(",").includes(comingSoon.name)) {
  try {
    await comingSoon({ chromium, root, check, until, shots, path, fs, os });
  } catch (err) {
    console.error(err);
    check("no crash (comingSoon)", false, err.message);
  }
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
