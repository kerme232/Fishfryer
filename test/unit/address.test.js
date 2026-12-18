// The site's one address: functions/_middleware.js sends every pages.dev address to the same
// place on fishfryer.org, and website/_routes.json keeps to Cloudflare's limits, names only
// files that exist, and never leaves a page or the server part out of the middleware.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { onRequest, SITE } from "../../functions/_middleware.js";

const WEBSITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../website");
const passed = new Response("the page");
const run = (url) => onRequest({ request: new Request(url), next: () => passed });

test("pages.dev addresses go to the same path and query on fishfryer.org", () => {
  assert.equal(SITE, "fishfryer.org");
  for (const [from, to] of [
    ["https://fishfryer.pages.dev/", "https://fishfryer.org/"],
    ["https://fishfryer.pages.dev/check?x=1&y=2", "https://fishfryer.org/check?x=1&y=2"],
    ["https://5b531857.fishfryer.pages.dev/docs/analysis", "https://fishfryer.org/docs/analysis"],
    ["https://web-app.fishfryer.pages.dev/api/me", "https://fishfryer.org/api/me"],
    ["http://fishfryer.pages.dev:8080/terms", "https://fishfryer.org/terms"],
  ]) {
    const r = run(from);
    assert.equal(r.status, 301, from);
    assert.equal(r.headers.get("location"), to);
  }
});

test("fishfryer.org, and names that only look like pages.dev, pass through unchanged", () => {
  for (const url of [
    "https://fishfryer.org/check", "http://127.0.0.1:8788/", "https://pages.dev.example.com/",
    "https://notpages.dev/", "https://fishfryer.pages.devx/",
  ]) assert.equal(run(url), passed, url);
});

const routes = JSON.parse(fs.readFileSync(path.join(WEBSITE, "_routes.json"), "utf8"));
const matches = (rule, p) => new RegExp("^" + rule.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$").test(p);
const runsFunctions = (p) => routes.include.some((r) => matches(r, p)) && !routes.exclude.some((r) => matches(r, p));

test("_routes.json keeps to Cloudflare's limits", () => {
  assert.equal(routes.version, 1);
  const rules = [...routes.include, ...routes.exclude];
  assert.ok(rules.length >= 1 && rules.length <= 100, "between 1 and 100 rules");
  for (const r of rules) assert.match(r, /^\/.{0,98}$/, `"${r}" starts with / and has at most 100 characters`);
});

test("_routes.json leaves out only files that exist, never a page or the server part", () => {
  for (const r of routes.exclude) {
    const rel = r.endsWith("/*") ? r.slice(1, -2) : r.slice(1);
    assert.ok(!rel.includes("*"), `"${r}" is a file or a whole folder`);
    const stat = fs.statSync(path.join(WEBSITE, rel), { throwIfNoEntry: false });
    assert.ok(stat && (r.endsWith("/*") ? stat.isDirectory() : stat.isFile()), `"${r}" names something in website/`);
    assert.ok(!rel.endsWith(".html"), `"${r}" isn't a page`);
  }
  const pages = ["/", "/check", "/terms", "/privacy-policy", "/docs/", "/api/me", "/api/link/start", "/api/games/2026-12", "/nope"];
  for (const f of fs.readdirSync(path.join(WEBSITE, "docs")).filter((f) => f.endsWith(".html"))) pages.push("/docs/" + f.replace(/(index)?\.html$/, ""));
  for (const p of pages) assert.ok(runsFunctions(p), `${p} goes through the middleware`);
  for (const p of ["/site.css", "/app/engine/stockfish-19.1", "/fonts/Geist.woff2", "/pieces/wK.svg"]) assert.ok(!runsFunctions(p), `${p} is served directly`);
});
