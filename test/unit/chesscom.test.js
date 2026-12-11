import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as api from "../../api/chesscom.js";

// A stand-in for LockClient.
class FakeLock {
  constructor(locked = false) {
    this.locked = locked;
    this.fns = new Set();
    this.waiters = [];
  }
  onChange(fn) {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }
  async waitUnlocked(signal) {
    if (!this.locked) return;
    await new Promise((resolve, reject) => {
      this.waiters.push(resolve);
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  }
  set(locked) {
    this.locked = locked;
    for (const fn of [...this.fns]) fn({ locked, tabs: [] });
    if (!locked) for (const w of this.waiters.splice(0)) w();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

let calls;
function serve(handler) {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const call = { url, at: Date.now(), init };
    calls.push(call);
    return handler(url, init, calls.length, call);
  };
}

beforeEach(() => {
  Object.assign(api.limits, { gapMs: 40, backoffMs: 20, maxBackoffMs: 200, maxRetryAfterMs: 2000, busyRetries: 5, netRetries: 3 });
  api.useLock(new FakeLock(false));
});

test("backoff doubles from the base, is capped, and honours Retry-After", () => {
  Object.assign(api.limits, { backoffMs: 1000, maxBackoffMs: 60_000, maxRetryAfterMs: 300_000 });
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((a) => api.backoff(a)), [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  assert.equal(api.backoff(0, "5"), 5000); // Retry-After in seconds wins when longer
  assert.equal(api.backoff(3, "1"), 8000); // …but never shortens our own wait
  const now = Date.parse("2026-12-11T12:00:00Z");
  assert.equal(api.backoff(0, "Fri, 11 Dec 2026 12:00:30 GMT", now), 30_000); // HTTP date
  assert.equal(api.backoff(0, "9999"), 300_000); // a silly Retry-After is capped at 5 min
  assert.equal(api.backoff(1, "garbage"), 2000);
});

test("no lock connected: every request is refused before anything is sent", async () => {
  serve(() => json(200, { archives: [] }));
  api.useLock(null);
  await assert.rejects(api.archives("someone"), /live-game lock/);
  assert.equal(calls.length, 0);
});

test("requests run one at a time with a quiet gap between them", async () => {
  let inFlight = 0;
  let most = 0;
  serve(async () => {
    inFlight++;
    most = Math.max(most, inFlight);
    await sleep(15);
    inFlight--;
    return json(200, { games: [] });
  });
  const urls = [1, 2, 3, 4].map((m) => `${api.API_BASE}/player/x/games/2026/0${m}`);
  await Promise.all(urls.map((u) => api.monthGames(u)));
  assert.equal(most, 1);
  assert.deepEqual(calls.map((c) => c.url), urls); // in order
  for (let i = 1; i < calls.length; i++) {
    // each starts at least gapMs after the previous one ended (15 ms of work + 40 ms gap)
    assert.ok(calls[i].at - calls[i - 1].at >= 15 + 40 - 5, `gap ${calls[i].at - calls[i - 1].at} ms`);
  }
  assert.equal(calls[0].init.credentials, "omit"); // never sends chess.com cookies
  assert.equal(calls[0].init.method, undefined); // GET
});

test("429: exponential backoff, at least Retry-After, then success", async () => {
  serve((url, init, n) => (n <= 3 ? json(429, { message: "slow down" }, n === 1 ? { "Retry-After": "0.1" } : {}) : json(200, { archives: [`${api.API_BASE}/player/x/games/2026/01`] })));
  const t0 = Date.now();
  const list = await api.archives("x");
  assert.deepEqual(list, [`${api.API_BASE}/player/x/games/2026/01`]);
  assert.equal(calls.length, 4);
  const waits = calls.slice(1).map((c, i) => c.at - calls[i].at);
  assert.ok(waits[0] >= 100 - 5, `first wait ${waits[0]} honours Retry-After 0.1 s`);
  assert.ok(waits[1] >= 40 - 5 && waits[2] >= 80 - 5, `waits ${waits} double`);
  assert.ok(Date.now() - t0 < 2000);
});

test("429 that never ends: gives up with a clear message instead of hammering", async () => {
  serve(() => json(429, {}));
  await assert.rejects(api.player("x"), (e) => e instanceof api.ApiError && e.status === 429 && /fewer requests/.test(e.message));
  assert.equal(calls.length, 1 + api.limits.busyRetries);
});

test("temporary 5xx is retried; other errors are not", async () => {
  serve((url, init, n) => (n === 1 ? json(503, {}) : json(200, { username: "x" })));
  assert.deepEqual(await api.player("x"), { username: "x" });
  serve(() => json(403, {}));
  await assert.rejects(api.player("x"), (e) => e.status === 403 && /VPN/.test(e.message));
  assert.equal(calls.length, 1);
});

test("404/410 mean no such player; empty or odd months are []", async () => {
  serve(() => json(404, { message: "not found" }));
  assert.equal(await api.archives("ghost"), null);
  serve(() => json(410, {}));
  assert.equal(await api.player("gone"), null);
  serve(() => json(200, { games: [] }));
  assert.deepEqual(await api.monthGames(`${api.API_BASE}/player/x/games/2026/01`), []);
  serve(() => json(200, {}));
  assert.deepEqual(await api.monthGames(`${api.API_BASE}/player/x/games/2026/02`), []);
  serve(() => json(404, {}));
  assert.deepEqual(await api.monthGames(`${api.API_BASE}/player/x/games/2026/03`), []);
  serve(() => json(200, { archives: "nope" }));
  assert.deepEqual(await api.archives("x"), []);
  serve(() => json(200, { archives: [`${api.API_BASE}/player/x/games/2026/01`, "https://evil.example/x", 7] }));
  assert.deepEqual(await api.archives("x"), [`${api.API_BASE}/player/x/games/2026/01`]);
});

test("a body that isn't JSON is an ApiError, not a crash", async () => {
  serve(() => new Response("<html>maintenance</html>", { status: 200 }));
  await assert.rejects(api.player("x"), (e) => e instanceof api.ApiError);
});

test("network errors are retried a few times, then reported", async () => {
  serve(() => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(api.player("x"), /Could not reach chess.com/);
  assert.equal(calls.length, 1 + api.limits.netRetries);
});

test("refuses URLs outside the API", async () => {
  serve(() => json(200, {}));
  await assert.rejects(api.get("https://www.chess.com/member/x"), /outside the chess.com API/);
  assert.equal(calls.length, 0);
});

test("while locked nothing is sent; once unlocked the request goes out", async () => {
  const lock = new FakeLock(true);
  api.useLock(lock);
  serve(() => json(200, { username: "x" }));
  const p = api.player("x");
  await sleep(120);
  assert.equal(calls.length, 0);
  lock.set(false);
  assert.deepEqual(await p, { username: "x" });
  assert.equal(calls.length, 1);
});

test("lock comes on mid-request: the request is cancelled, then repeated after the game", async () => {
  const lock = new FakeLock(false);
  api.useLock(lock);
  serve((url, init, n) => new Promise((resolve, reject) => {
    if (n > 1) return resolve(json(200, { username: "x" }));
    init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }); // first one hangs
  }));
  const before = api.stats.cancelledByLock;
  const p = api.player("x");
  await sleep(60);
  assert.equal(calls.length, 1);
  lock.set(true);
  await sleep(10);
  assert.ok(calls[0].init.signal.aborted, "the in-flight request was aborted");
  await sleep(100);
  assert.equal(calls.length, 1, "nothing new goes out while locked");
  lock.set(false);
  assert.deepEqual(await p, { username: "x" });
  assert.equal(calls.length, 2);
  assert.equal(api.stats.cancelledByLock, before + 1);
});

test("Stop (the caller's signal) ends a request, including one waiting for the lock", async () => {
  const lock = new FakeLock(true);
  api.useLock(lock);
  serve(() => json(200, {}));
  const ctl = new AbortController();
  const p = api.player("x", { signal: ctl.signal });
  await sleep(20);
  ctl.abort(new DOMException("Stopped", "AbortError"));
  await assert.rejects(p, (e) => e.name === "AbortError");
  assert.equal(calls.length, 0);
  lock.set(false);
  // the queue isn't stuck behind the stopped request
  serve(() => json(200, { username: "y" }));
  assert.deepEqual(await api.player("y"), { username: "y" });
});
