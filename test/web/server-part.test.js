// The server part (functions/ and server/): linking an account with a profile code, the signed
// cookie, and reading only the linked account's finished games. chess.com is faked
// (./chesscom-mock.js).
//   npm run web

import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startSite } from "./server.js";
import { mockChessCom, sampleData } from "./chesscom-mock.js";
import { seal, SESSION_COOKIE } from "../../server/session.js";
import { checkMonth, USER_AGENT } from "../../server/chesscom.js";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
let site, mock;

before(async () => {
  mock = mockChessCom();
  site = await startSite({ env: { SESSION_SECRET: SECRET } });
});
after(async () => {
  await site?.close();
  mock?.restore();
});
beforeEach(() => {
  Object.assign(mock.data, sampleData());
  mock.requests.length = 0;
});

// A visitor with their own cookies, like one browser.
function visitor(base = site.url) {
  const jar = new Map();
  return {
    jar,
    async call(path, { method = "GET", body, origin = base } = {}) {
      const headers = { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
      if (origin) headers.Origin = origin;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const c of res.headers.getSetCookie()) {
        const [pair, ...attrs] = c.split(";");
        const [k, v] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
        assert.match(c, /; Path=\/; HttpOnly; Secure; SameSite=Lax$/, "every cookie is HttpOnly, Secure and SameSite=Lax");
        if (attrs.some((a) => a.trim() === "Max-Age=0")) jar.delete(k);
        else jar.set(k, v);
      }
      return { status: res.status, json: await res.json(), cacheControl: res.headers.get("cache-control"), sniff: res.headers.get("x-content-type-options") };
    },
  };
}

async function linked() {
  const v = visitor();
  const start = await v.call("/api/link/start", { method: "POST", body: { username: "subject_a" } });
  mock.data.profiles.subject_a.location = `Somewhere ${start.json.code}`;
  const check = await v.call("/api/link/check", { method: "POST" });
  assert.equal(check.status, 200);
  return v;
}

test("without a link: /api/me says so, and no games are given out", async () => {
  const v = visitor();
  assert.deepEqual(await v.call("/api/me").then((r) => [r.status, r.json]), [200, { username: null }]);
  assert.equal((await v.call("/api/months")).status, 401);
  assert.equal((await v.call("/api/games/2026-11")).status, 401);
  assert.equal((await v.call("/api/titles?names=Opponent_B")).status, 401);
  assert.equal(mock.requests.length, 0, "nothing was asked of chess.com");
});

test("linking: a code, then the profile must show it", async () => {
  const v = visitor();
  const start = await v.call("/api/link/start", { method: "POST", body: { username: "subject_a" } });
  assert.equal(start.status, 200);
  assert.equal(start.json.username, "Subject_A", "the name as chess.com writes it");
  assert.match(start.json.code, /^FF-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(start.cacheControl, "no-store");
  assert.equal(start.sniff, "nosniff");

  const early = await v.call("/api/link/check", { method: "POST" });
  assert.equal(early.status, 200, "not there yet is an ordinary answer");
  assert.equal(early.json.username, null, "not on the profile yet");
  assert.equal(early.json.code, start.json.code);
  assert.match(early.json.message, /isn't on Subject_A's profile yet/);
  assert.equal((await v.call("/api/me")).json.username, null);

  mock.data.profiles.subject_a.location = `Somewhere ${start.json.code.toLowerCase()}`;
  const done = await v.call("/api/link/check", { method: "POST" });
  assert.deepEqual([done.status, done.json], [200, { username: "Subject_A" }]);
  assert.deepEqual((await v.call("/api/me")).json, { username: "Subject_A" });
  assert.ok(!v.jar.has("__Host-ff_link"), "the linking cookie is gone");
  assert.ok(mock.requests.every((r) => r.userAgent === USER_AGENT), "chess.com is told who is asking");
  const profileReads = mock.requests.filter((r) => r.path === "/pub/player/subject_a");
  assert.ok(profileReads.length >= 3 && profileReads.every((r) => r.cf && r.cf.cacheTtl <= 60), "profiles are kept only briefly");
});

test("linking refuses bad names, unknown accounts and other sites", async () => {
  const v = visitor();
  assert.equal((await v.call("/api/link/start", { method: "POST", body: { username: "no spaces" } })).status, 400);
  assert.equal((await v.call("/api/link/start", { method: "POST", body: { username: "nobody_here" } })).status, 404);
  assert.equal((await v.call("/api/link/start", { method: "POST", body: { username: "subject_a" }, origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await v.call("/api/link/start", { method: "POST", body: { username: "subject_a" }, origin: null })).status, 403);
  assert.equal((await v.call("/api/link/check", { method: "POST" })).status, 400, "no code was handed out");
});

test("a cookie that was changed, made up or ran out counts for nothing", async () => {
  const v = await linked();
  const real = v.jar.get(SESSION_COOKIE);
  v.jar.set(SESSION_COOKIE, real.slice(0, -2) + (real.endsWith("A") ? "BB" : "AA"));
  assert.equal((await v.call("/api/me")).json.username, null, "changed signature");
  assert.equal((await v.call("/api/months")).status, 401, "changed signature");
  v.jar.set(SESSION_COOKIE, await seal({ k: "session", u: "Someone_Else", exp: Date.now() + 1e6 }, "a-different-secret-of-at-least-32-chars!!"));
  assert.equal((await v.call("/api/me")).json.username, null, "signed with another secret");
  v.jar.set(SESSION_COOKIE, await seal({ k: "session", u: "Subject_A", exp: Date.now() - 1 }, SECRET));
  assert.equal((await v.call("/api/me")).json.username, null, "out of date");
  v.jar.set(SESSION_COOKIE, await seal({ k: "link", u: "Subject_A", code: "FF-AAAAAA", exp: Date.now() + 1e6 }, SECRET));
  assert.equal((await v.call("/api/me")).json.username, null, "a linking cookie isn't a session");
  assert.equal((await v.call("/api/games/2026-11")).status, 401, "a linking cookie isn't a session");
});

test("months and games: only the linked account's finished standard games", async () => {
  const v = await linked();
  mock.requests.length = 0;
  assert.deepEqual((await v.call("/api/months")).json, { username: "Subject_A", months: ["2026-12", "2026-11"] });
  const nov = await v.call("/api/games/2026-11");
  assert.equal(nov.status, 200);
  assert.deepEqual(nov.json.games.map((g) => g.url.split("/").pop()), ["2", "1"], "newest first, no chess960");
  const g = nov.json.games[1];
  assert.deepEqual(Object.keys(g).sort(), ["black", "end_time", "pgn", "rated", "time_class", "time_control", "url", "uuid", "white"]);
  assert.equal(g.uuid, "00000001-aaaa-4bbb-8ccc-000000000001");
  assert.deepEqual(g.white, { username: "Subject_A", rating: 1450, result: "win" });
  assert.match(g.pgn, /\[%clk 0:09:58\]/, "the clock times come along");
  assert.ok(mock.requests.every((r) => r.path.startsWith("/pub/player/subject_a/")), "never anyone else's games");
  const archive = mock.requests.find((r) => r.path.endsWith("/2026/11"));
  assert.ok(archive.cf && archive.cf.cacheTtl > 0, "kept in Cloudflare's cache");
});

test("months that can't be asked for", async () => {
  const v = await linked();
  for (const m of ["2026-13", "2006-12", "26-11", "2026-1", "next-month"]) assert.equal((await v.call(`/api/games/${m}`)).status, 400, m);
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const ahead = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
  assert.equal((await v.call(`/api/games/${ahead}`)).status, 400, "the future");
  assert.deepEqual(checkMonth("2026-12", new Date(Date.UTC(2026, 11, 14))), { year: 2026, month: 12, current: true });
  assert.deepEqual(checkMonth("2026-11", new Date(Date.UTC(2026, 11, 14))), { year: 2026, month: 11, current: false });
});

test("titles: only for the names asked about", async () => {
  const v = await linked();
  assert.deepEqual((await v.call("/api/titles?names=Titled_C,Opponent_B")).json, { titles: { titled_c: "IM" } });
  assert.equal((await v.call("/api/titles?names=")).status, 400);
  assert.equal((await v.call(`/api/titles?names=${Array(21).fill("a_b").join(",")}`)).status, 400);
});

test("when chess.com is busy the visitor is told to try again", async () => {
  const v = await linked();
  mock.data.busy = true;
  const r = await v.call("/api/months");
  assert.equal(r.status, 503);
  assert.match(r.json.error, /busy/);
});

test("signing out, and a copy of the site without a secret", async () => {
  const v = await linked();
  assert.equal((await v.call("/api/logout", { method: "POST" })).status, 200);
  assert.equal((await v.call("/api/me")).json.username, null);
  assert.equal((await v.call("/api/months")).status, 401);

  const bare = await startSite({ env: {} });
  try {
    const w = visitor(bare.url);
    const me = await w.call("/api/me");
    assert.equal(me.status, 503);
    assert.match(me.json.error, /isn't set up/);
    assert.equal(me.json.reason, "missing");
    assert.equal((await w.call("/api/link/start", { method: "POST", body: { username: "subject_a" } })).status, 503);
  } finally {
    await bare.close();
  }
});

test("a secret that's too short, or a name that's almost right, is named as the reason", async () => {
  for (const [env, reason] of [
    [{ SESSION_SECRET: "x".repeat(31) }, "short"],
    [{ "SESSION_SECRET ": "x".repeat(48) }, "name"],
    [{ session_secret: "x".repeat(48) }, "name"],
  ]) {
    const site = await startSite({ env });
    try {
      const me = await visitor(site.url).call("/api/me");
      assert.equal(me.status, 503);
      assert.equal(me.json.reason, reason);
      assert.doesNotMatch(JSON.stringify(me.json), /xxxx/);
    } finally {
      await site.close();
    }
  }
  const ok = await startSite({ env: { SESSION_SECRET: "x".repeat(32) } });
  try {
    assert.equal((await visitor(ok.url).call("/api/me")).json.username, null);
  } finally {
    await ok.close();
  }
});

// A request as it arrives at another address of the same deployment (the Host header).
function at(host, path) {
  const { hostname, port } = new URL(site.url);
  return new Promise((ok, fail) => {
    http.get({ hostname, port, path, headers: { Host: host } }, (res) => {
      res.resume();
      res.on("end", () => ok({ status: res.statusCode, location: res.headers.location, csp: res.headers["content-security-policy"] }));
    }).on("error", fail);
  });
}

test("every pages.dev address sends visitors to the same place on fishfryer.org", async () => {
  for (const [host, path] of [
    ["fishfryer.pages.dev", "/check?x=1"],
    ["5b531857.fishfryer.pages.dev", "/"],
    ["web-app.fishfryer.pages.dev", "/docs/analysis"],
    ["fishfryer.pages.dev", "/privacy-policy"],
    ["fishfryer.pages.dev", "/api/me"],
  ]) {
    const r = await at(host, path);
    assert.equal(r.status, 301, host + path);
    assert.equal(r.location, `https://fishfryer.org${path}`);
  }
  const own = await at("fishfryer.org", "/check");
  assert.equal(own.status, 200, "fishfryer.org itself is answered as before");
  assert.match(own.csp, /^default-src 'self'/);
  // The files a page loads don't run functions (website/_routes.json), so they're served directly.
  assert.equal((await at("fishfryer.pages.dev", "/site.css")).status, 200);
});
