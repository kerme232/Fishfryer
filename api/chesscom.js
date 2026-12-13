// chess.com Published-Data API (https://www.chess.com/news/view/published-data-api).
// It's read-only and needs no login. chess.com asks for one request at a time and may answer
// 429 to requests sent in parallel. So every request here:
//   - waits its turn in a single queue, never two at once;
//   - starts at least limits.gapMs after the last one finished;
//   - waits until no live game is on screen; if one shows up mid-request, we cancel it and
//     send it again once the game is over;
//   - on a 429 or a temporary 5xx, waits twice as long each time, and never retries sooner
//     than chess.com's Retry-After header says.
// A page must pass its LockClient to useLock() before its first request, or every request
// is refused. An out-of-date copy (shared/release.js) refuses every request too, and so does
// a switched-off one (shared/available.js).

import { isExpired, EXPIRED_MESSAGE } from "../shared/release.js";
import { AVAILABLE, COMING_SOON_MESSAGE } from "../shared/available.js";

export const API_BASE = "https://api.chess.com/pub";
const USERNAME = /^[A-Za-z0-9_-]{2,30}$/;

export const limits = {
  gapMs: 300, // pause between one request ending and the next starting
  backoffMs: 1000, // first wait after a 429, a 5xx or a network error; doubles each time
  maxBackoffMs: 60_000, // our own waits stop growing at a minute,
  maxRetryAfterMs: 300_000, // but we follow chess.com's Retry-After for up to 5 minutes
  busyRetries: 5, // retries on 429 and 5xx before we give up (about a minute in all)
  netRetries: 3, // retries when there's no answer at all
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

// How long to wait before retry number `attempt` (0, 1, 2, ...): 1 s, 2 s, 4 s, 8 s and so
// on, up to a minute. Never less than chess.com's Retry-After (seconds or an HTTP date).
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

// Sends one HTTP request while watching the lock. Returns { status, retryAfter, body }.
async function attempt(url, signal) {
  if (!AVAILABLE) throw new ApiError(COMING_SOON_MESSAGE, 0);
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
      if (gate.locked) continue; // a game started during the pause: wait again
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
        continue; // send it again once the game is over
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
      // chess.com blocks many VPN and proxy addresses.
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

// All games of one month ([] if the month is empty or missing). Monthly archives only hold
// finished games.
export async function monthGames(url, options) {
  const json = await get(url, options);
  return json && Array.isArray(json.games) ? json.games.filter((g) => g && typeof g === "object") : [];
}

// A player's profile, or null if there's no such player. It has a "status" (e.g. "premium",
// "closed", "closed:fair_play_violations") and a "title" (GM, IM, FM...) if they have one.
export function player(username, options) {
  return get(`${API_BASE}/player/${enc(username)}`, options);
}
