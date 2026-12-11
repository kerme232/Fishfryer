// chess.com Published-Data API (https://www.chess.com/news/view/published-data-api).
// Read-only, no login. chess.com asks for requests one at a time: parallel requests may
// be refused with 429. So every request here:
//   - goes through one queue, in order, never two at once;
//   - starts at least limits.gapMs after the previous one finished;
//   - waits for the live-game lock to be off, and is cancelled (then asked again once
//     the game is over) if the lock comes on while it is in flight;
//   - backs off exponentially on 429 and on chess.com's temporary 5xx answers,
//     never sooner than its Retry-After header says.
// A page must hand its LockClient to useLock() before the first request; without one,
// every request is refused. An out-of-date copy (shared/release.js) refuses every request too.

import { isExpired, EXPIRED_MESSAGE } from "../shared/release.js";

export const API_BASE = "https://api.chess.com/pub";
const USERNAME = /^[A-Za-z0-9_-]{2,30}$/;

export const limits = {
  gapMs: 300, // quiet time between one request ending and the next starting
  backoffMs: 1000, // first wait after a 429 / 5xx / network error; doubles each time
  maxBackoffMs: 60_000, // our own waits never exceed a minute…
  maxRetryAfterMs: 300_000, // …but a Retry-After from chess.com is honoured up to 5 minutes
  busyRetries: 5, // 429 and 5xx: give up after this many retries (about a minute in all)
  netRetries: 3, // no answer at all
};

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function validUsername(name) {
  return USERNAME.test(String(name || "").trim());
}

const enc = (name) => encodeURIComponent(String(name).trim().toLowerCase());

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const done = () => {
      signal?.removeEventListener("abort", stop);
      resolve();
    };
    const stop = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    const t = setTimeout(done, Math.max(0, ms));
    signal?.addEventListener("abort", stop, { once: true });
  });
}

// How long to wait before retry number `attempt` (0, 1, 2…): 1 s, 2 s, 4 s, 8 s… capped
// at a minute, and never less than chess.com's Retry-After (seconds or an HTTP date).
export function backoff(attempt, retryAfter = null, now = Date.now()) {
  let ms = Math.min(limits.maxBackoffMs, limits.backoffMs * 2 ** attempt);
  if (retryAfter !== null && retryAfter !== undefined && String(retryAfter).trim() !== "") {
    const text = String(retryAfter).trim();
    const hinted = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) * 1000 : Date.parse(text) - now;
    if (Number.isFinite(hinted) && hinted > ms) ms = Math.min(hinted, limits.maxRetryAfterMs);
  }
  return ms;
}

const TEMPORARY = new Set([429, 500, 502, 503, 504]);

// ---- the live-game gate ----------------------------------------------------------------------

let gate = null; // a LockClient: { locked, waitUnlocked(signal), onChange(fn) → off }

export function useLock(lockClient) {
  gate = lockClient;
}

// ---- requests ------------------------------------------------------------------------------------

let chain = Promise.resolve();
let lastEnd = 0;
export const stats = { requests: 0, retries: 0, cancelledByLock: 0 };

// One HTTP request with the lock watching it. Returns { status, retryAfter, body }.
async function attempt(url, signal) {
  if (isExpired()) throw new ApiError(EXPIRED_MESSAGE, 0);
  if (!gate) throw new ApiError("FishFryer refuses to call chess.com before the live-game lock is connected.", 0);
  for (;;) {
    await gate.waitUnlocked(signal);
    await wait(lastEnd + limits.gapMs - Date.now(), signal);

    const ctl = new AbortController();
    let lockedMidway = false;
    const off = gate.onChange((l) => {
      if (l.locked) {
        lockedMidway = true;
        ctl.abort(new DOMException("A live game is on screen", "AbortError"));
      }
    });
    const forward = () => ctl.abort(signal.reason);
    signal?.addEventListener("abort", forward, { once: true });
    try {
      if (gate.locked) continue; // came on while we waited out the gap: wait again
      stats.requests++;
      const res = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" }, credentials: "omit" });
      if (!res.ok) return { status: res.status, retryAfter: res.headers.get("Retry-After"), body: null };
      let body;
      try {
        body = await res.json();
      } catch (err) {
        if (ctl.signal.aborted) throw err;
        throw new ApiError("chess.com sent something FishFryer can't read.", res.status);
      }
      return { status: res.status, retryAfter: null, body };
    } catch (err) {
      if (lockedMidway && !signal?.aborted) {
        stats.cancelledByLock++;
        continue; // the game ends, then the same request goes out again
      }
      throw err;
    } finally {
      off();
      signal?.removeEventListener("abort", forward);
      lastEnd = Date.now();
    }
  }
}

async function fetchJSON(url, { signal } = {}) {
  if (!url.startsWith(API_BASE + "/")) throw new ApiError("Refusing a URL outside the chess.com API", 0);
  let busy = 0;
  let net = 0;
  for (;;) {
    signal?.throwIfAborted();
    let r;
    try {
      r = await attempt(url, signal);
    } catch (err) {
      if (signal?.aborted || err instanceof ApiError) throw err;
      if (net >= limits.netRetries) throw new ApiError("Could not reach chess.com", 0);
      stats.retries++;
      await wait(backoff(net++), signal);
      continue;
    }
    if (TEMPORARY.has(r.status)) {
      if (busy >= limits.busyRetries) {
        throw new ApiError(r.status === 429
          ? "chess.com is asking for fewer requests. Try again in a few minutes."
          : `chess.com answered ${r.status}. Try again later.`, r.status);
      }
      stats.retries++;
      await wait(backoff(busy++, r.retryAfter), signal);
      continue;
    }
    if (r.status === 404 || r.status === 410) return null;
    if (r.status === 403) {
      // chess.com refuses many VPN and proxy addresses outright.
      throw new ApiError("chess.com refused the request (403). This often happens with a VPN or proxy on: turn it off and try again.", 403);
    }
    if (r.status < 200 || r.status >= 300) throw new ApiError(`chess.com answered ${r.status}`, r.status);
    return r.body;
  }
}

// One request at a time, in order.
export function get(url, options) {
  const run = chain.then(() => fetchJSON(url, options));
  chain = run.catch(() => {});
  return run;
}

// Monthly archive URLs, oldest first, or null if there is no such player.
export async function archives(username, options) {
  const json = await get(`${API_BASE}/player/${enc(username)}/games/archives`, options);
  if (!json) return null;
  return Array.isArray(json.archives) ? json.archives.filter((u) => typeof u === "string" && u.startsWith(API_BASE + "/")) : [];
}

// All finished games of one month ([] for an empty or missing month). Monthly archives
// only ever hold finished games.
export async function monthGames(url, options) {
  const json = await get(url, options);
  return json && Array.isArray(json.games) ? json.games.filter((g) => g && typeof g === "object") : [];
}

// Profile, including "status" (e.g. "premium", "closed", "closed:fair_play_violations")
// and "title" (GM, IM, FM…) when the player has one; null if there is no such player.
export function player(username, options) {
  return get(`${API_BASE}/player/${enc(username)}`, options);
}
