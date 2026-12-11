// Recently viewed games, for the toolbar popup: the Replay Theater remembers the games it
// showed or analysed (who was judged, against whom, and the level at that time), and the
// popup lists the newest few. Stored in chrome.storage.local as "recent".

export const RECENT_KEEP = 20;

// entry: { id, url, subject, opponent, rating, level, title, at }
// Newest first; one entry per game and judged player; at most `keep`.
export function mergeRecent(list, entries, keep = RECENT_KEEP) {
  const key = (e) => `${e.id}|${String(e.subject).toLowerCase()}`;
  const fresh = new Map();
  for (const e of entries) if (e && e.id && e.subject) fresh.set(key(e), e);
  const rest = (Array.isArray(list) ? list : []).filter((e) => e && !fresh.has(key(e)));
  return [...fresh.values(), ...rest].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, keep);
}

// Brings entries already in the list up to date (e.g. a level after the baselines were
// refined) without moving them: their time stays. Entries not in the list are ignored.
export function updateRecent(list, entries) {
  const key = (e) => `${e.id}|${String(e.subject).toLowerCase()}`;
  const fresh = new Map(entries.filter((e) => e && e.id && e.subject).map((e) => [key(e), e]));
  return (Array.isArray(list) ? list : []).map((e) => (e && fresh.has(key(e)) ? { ...fresh.get(key(e)), at: e.at } : e));
}

export async function remember(entries) {
  const { recent } = await chrome.storage.local.get("recent");
  await chrome.storage.local.set({ recent: mergeRecent(recent, entries) });
}

export async function refreshRecent(entries) {
  const { recent } = await chrome.storage.local.get("recent");
  if (Array.isArray(recent) && recent.length) await chrome.storage.local.set({ recent: updateRecent(recent, entries) });
}

export async function recentGames(count = 3) {
  const { recent } = await chrome.storage.local.get("recent");
  return (Array.isArray(recent) ? recent : []).slice(0, count);
}

// ---- chess.com game pages ---------------------------------------------------------------------

const CHESS_HOST = /^https:\/\/(?:www\.)?chess\.com\//;
const USERNAME = /^[A-Za-z0-9_-]{2,30}$/;

// A chess.com game page -> { kind: "live" | "daily" | null, number, username } or null.
// Handles /game/live/123, /game/daily/123, /game/123 and /analysis/game/live/123; the
// optional ?username= is the player whose view of the game was linked.
export function gameRefOf(url) {
  if (!CHESS_HOST.test(String(url || ""))) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const m = u.pathname.match(/^\/(?:analysis\/)?game\/(?:(live|daily)\/)?(\d{4,20})\/?$/i);
  if (!m) return null;
  const username = u.searchParams.get("username") || "";
  return { kind: m[1] ? m[1].toLowerCase() : null, number: m[2], username: USERNAME.test(username) ? username : "" };
}

// The same game? Kinds are compared only when both are known.
export function sameGame(a, b) {
  return !!a && !!b && a.number === b.number && (!a.kind || !b.kind || a.kind === b.kind);
}

// chess.com's game page title: "Chess: GM MagnusCarlsen vs GM Hikaru - Chess.com".
// -> { white: { name, title }, black: { name, title } } or null. White is named first.
export function playersOfTitle(title) {
  const m = String(title || "").match(/^\s*(?:Chess:\s*)?(?:([A-Z]{2,3})\s+)?([A-Za-z0-9_-]{2,30})\s+vs\.?\s+(?:([A-Z]{2,3})\s+)?([A-Za-z0-9_-]{2,30})(?:\s*[-|–].*)?\s*$/);
  if (!m) return null;
  return { white: { name: m[2], title: m[1] || "" }, black: { name: m[4], title: m[3] || "" } };
}
