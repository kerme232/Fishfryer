// Account status and title from chess.com profiles, cached in chrome.storage.local as
// statusCache: { "<lowercase username>": { s: status, t: when looked up, title } }.
// The status feeds the ban tracker and keeps closed accounts out of the baselines; the
// title (GM, IM, FM…) means a player is never judged.

import * as api from "./chesscom.js";
import { classifyStatus, statusFresh, pruneStatusCache } from "../shared/bans-core.js";
import { cleanTitle } from "../forensics/score.js";

export function entryOf(profile, now = Date.now()) {
  return { s: classifyStatus(profile), t: now, title: cleanTitle(profile && profile.title) };
}

// { "<lowercase username>": "GM", … } for every titled player looked up so far.
export function titlesIn(cache) {
  const out = {};
  for (const [key, e] of Object.entries(cache || {})) if (e && e.title) out[key] = e.title;
  return out;
}

export async function knownTitles() {
  const { statusCache } = await chrome.storage.local.get("statusCache");
  return titlesIn(statusCache);
}

// Looks up the profiles that aren't cached (or are stale, or were cached before titles
// were kept), one request at a time. Returns the titles of everyone known.
export async function lookUp(names, { signal, onProgress } = {}) {
  let cache = pruneStatusCache((await chrome.storage.local.get("statusCache")).statusCache);
  const keys = [...new Set(names.map((n) => String(n || "").toLowerCase()).filter((n) => api.validUsername(n)))];
  const todo = keys.filter((k) => !statusFresh(cache[k]) || !("title" in cache[k]));
  for (const [i, key] of todo.entries()) {
    onProgress?.(i, todo.length);
    const entry = entryOf(await api.player(key, { signal }));
    cache = { ...pruneStatusCache((await chrome.storage.local.get("statusCache")).statusCache), [key]: entry };
    await chrome.storage.local.set({ statusCache: cache });
  }
  return titlesIn(cache);
}
