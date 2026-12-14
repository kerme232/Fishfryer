// chess.com's Published-Data API (https://www.chess.com/news/view/published-data-api), read
// by the server part. chess.com asks every program that uses it to say who it is and how to
// reach its developer, so every request carries USER_AGENT. Answers are kept in Cloudflare's
// cache for a while (cacheTtl), so many visitors don't mean many requests to chess.com.
//
// Only finished games are ever read: the monthly archives hold a game only once it is over.

export const API = "https://api.chess.com/pub";
export const USER_AGENT = "FishFryer/1.0 (+https://fishfryer.org; contact: https://github.com/kerme232/Fishfryer/issues)";
export const TITLES = ["GM", "WGM", "IM", "WIM", "FM", "WFM", "NM", "WNM", "CM", "WCM"];

const USERNAME = /^[A-Za-z0-9_-]{2,30}$/;
export const validUsername = (name) => USERNAME.test(String(name || ""));

export class ChessComError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// The JSON at API + path, or null if chess.com has no such thing (404 or 410).
export async function getJSON(path, { cacheTtl = 0 } = {}) {
  const init = { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } };
  if (cacheTtl > 0) init.cf = { cacheTtl, cacheEverything: true };
  let res;
  try {
    res = await fetch(API + path, init);
  } catch {
    throw new ChessComError("FishFryer couldn't reach chess.com. Try again in a minute.", 502);
  }
  if (res.status === 404 || res.status === 410) return null;
  if (res.status === 429 || res.status >= 500) throw new ChessComError("chess.com is busy right now. Try again in a minute.", 503);
  if (!res.ok) throw new ChessComError(`chess.com answered ${res.status}. Try again later.`, 502);
  try {
    return await res.json();
  } catch {
    throw new ChessComError("chess.com sent something FishFryer can't read.", 502);
  }
}

const enc = (name) => encodeURIComponent(String(name).toLowerCase());

// A player's profile (with "username", "location", "title", "status"), or null. Kept for 30
// seconds only, so pressing "check" again and again doesn't mean a request each time.
export const profile = (username) => getJSON(`/player/${enc(username)}`, { cacheTtl: 30 });

// The months with games, newest first, as "YYYY-MM".
export async function months(username) {
  const json = await getJSON(`/player/${enc(username)}/games/archives`, { cacheTtl: 300 });
  const prefix = `${API}/player/${String(username).toLowerCase()}/games/`;
  const out = [];
  for (const url of (json && Array.isArray(json.archives) ? json.archives : [])) {
    const m = typeof url === "string" && url.toLowerCase().startsWith(prefix) && /\/(\d{4})\/(\d{2})$/.exec(url);
    if (m) out.push(`${m[1]}-${m[2]}`);
  }
  return [...new Set(out)].sort().reverse();
}

// "YYYY-MM" from 2007 (chess.com's first archives) up to this month, or null.
export function checkMonth(text, now = new Date()) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(text || ""));
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || year < 2007) return null;
  const thisMonth = now.getUTCFullYear() * 12 + now.getUTCMonth();
  if (year * 12 + month - 1 > thisMonth) return null;
  return { year, month, current: year * 12 + month - 1 === thisMonth };
}

const RESULT = /^[a-z0-9]{1,24}$/;
const side = (p) => ({
  username: validUsername(p && p.username) ? p.username : "",
  rating: Number.isFinite(p && p.rating) ? p.rating : null,
  result: RESULT.test(p && p.result) ? p.result : "",
});

// One finished game, cut down to what a check needs. The field names stay chess.com's, the
// shape the statistics code reads (website/app/forensics/pgn.js, parseGame).
export function trimGame(g) {
  return {
    url: /^https:\/\/www\.chess\.com\//.test(g.url) ? g.url : "",
    uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(g.uuid) ? g.uuid : "",
    end_time: Number(g.end_time) || 0,
    time_class: String(g.time_class || ""),
    time_control: String(g.time_control || ""),
    rated: g.rated !== false,
    white: side(g.white),
    black: side(g.black),
    pgn: String(g.pgn || ""),
  };
}

// The player's standard-chess games of one month, newest first. A month that is over is
// kept in Cloudflare's cache for a day; this month's for two minutes.
export async function monthGames(username, { year, month, current }) {
  const mm = String(month).padStart(2, "0");
  const json = await getJSON(`/player/${enc(username)}/games/${year}/${mm}`, { cacheTtl: current ? 120 : 86400 });
  const me = String(username).toLowerCase();
  const games = json && Array.isArray(json.games) ? json.games : [];
  return games
    .filter((g) => g && g.rules === "chess" && typeof g.pgn === "string" && g.pgn
      && [g.white && g.white.username, g.black && g.black.username].some((n) => String(n || "").toLowerCase() === me))
    .map(trimGame)
    .sort((a, b) => b.end_time - a.end_time);
}

// { "<lowercase username>": "GM", ... } for the names asked about that hold a title.
// chess.com publishes one list per title; each is kept in Cloudflare's cache for a day.
export async function titlesOf(names) {
  const wanted = new Set(names.map((n) => String(n).toLowerCase()));
  const out = {};
  for (const title of TITLES) {
    const json = await getJSON(`/titled/${title}`, { cacheTtl: 86400 });
    for (const name of (json && Array.isArray(json.players) ? json.players : [])) {
      const key = String(name).toLowerCase();
      if (wanted.has(key) && !out[key]) out[key] = title;
    }
  }
  return out;
}
