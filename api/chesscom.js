// chess.com Published-Data API (https://www.chess.com/news/view/published-data-api).
// Read-only, no login. chess.com asks for requests one at a time: parallel requests may
// be refused with 429. Every request here goes through one queue and waits out a 429.

export const API_BASE = "https://api.chess.com/pub";
const USERNAME = /^[A-Za-z0-9_-]{2,30}$/;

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
    const t = setTimeout(resolve, ms);
    if (signal) signal.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
  });
}

let chain = Promise.resolve();
export const stats = { requests: 0, retries: 0 };

async function fetchJSON(url, { signal } = {}) {
  if (!url.startsWith(API_BASE + "/")) throw new ApiError("Refusing a URL outside the chess.com API", 0);
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    let res;
    try {
      stats.requests++;
      res = await fetch(url, { signal, headers: { Accept: "application/json" } });
    } catch (err) {
      if (signal?.aborted || attempt >= 2) throw err.name === "AbortError" ? err : new ApiError("Could not reach chess.com", 0);
      stats.retries++;
      await wait(1500 * (attempt + 1), signal);
      continue;
    }
    if (res.status === 429 && attempt < 4) {
      stats.retries++;
      const after = Number(res.headers.get("Retry-After"));
      await wait((after > 0 ? after * 1000 : 3000) * (attempt + 1), signal);
      continue;
    }
    if (res.status === 404 || res.status === 410) return null;
    if (!res.ok) throw new ApiError(`chess.com answered ${res.status}`, res.status);
    return res.json();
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
  return json ? (Array.isArray(json.archives) ? json.archives : []) : null;
}

// All finished games of one month. Monthly archives only ever hold finished games.
export async function monthGames(url, options) {
  const json = await get(url, options);
  return json && Array.isArray(json.games) ? json.games : [];
}

// Profile, including "status" (e.g. "premium", "closed", "closed:fair_play_violations"), or null.
export function player(username, options) {
  return get(`${API_BASE}/player/${enc(username)}`, options);
}
