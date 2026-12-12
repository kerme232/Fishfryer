// Talks to chess.com's public API: one request at a time, GAP_MS apart, with retries.
// The User-Agent names only the tool, with no username or contact details.

const API = "https://api.chess.com/pub";
const UA = "fishfryer-calibration/1.0";
const GAP_MS = Number(process.env.GAP_MS || 350);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let last = 0;
export const counter = { requests: 0 };

// Returns the parsed JSON, or null on 404/410 (no such player or month).
export async function get(p) {
  for (let attempt = 0; ; attempt++) {
    const wait = last + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    counter.requests++;
    let res;
    try {
      res = await fetch(`${API}/${p}`, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
    } catch (err) {
      if (attempt >= 4) throw err;
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    if (res.status === 404 || res.status === 410) return null;
    if (res.status === 429 || res.status >= 500) {
      if (attempt >= 6) throw new Error(`${res.status} for ${p}`);
      const after = Number(res.headers.get("retry-after")) || 0;
      await sleep(Math.max(after * 1000, 1000 * 2 ** attempt));
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} for ${p}`);
    return res.json();
  }
}

export const enc = (u) => encodeURIComponent(String(u).toLowerCase());

// True for a rated game of standard chess with its moves (and clock times, for live games).
export const usable = (g, tc = null) => g && g.rated && (g.rules || "chess") === "chess" &&
  (tc ? g.time_class === tc : ["bullet", "blitz", "rapid", "daily"].includes(g.time_class)) &&
  typeof g.pgn === "string" && (g.time_class === "daily" || /\[%clk /.test(g.pgn));

// A player's games from their latest `months` months that have games, newest first.
export async function recentGames(user, months) {
  const arch = await get(`player/${enc(user)}/games/archives`);
  if (!arch || !Array.isArray(arch.archives) || !arch.archives.length) return [];
  const out = [];
  for (const url of arch.archives.slice(-months).reverse()) {
    const m = url.match(/\/games\/(\d{4}\/\d{2})$/);
    if (!m) continue;
    const month = await get(`player/${enc(user)}/games/${m[1]}`);
    if (month && Array.isArray(month.games)) out.push(...month.games);
  }
  return out.sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
}
