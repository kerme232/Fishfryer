// Account status and title from chess.com profiles, cached in chrome.storage.local as
// statusCache: { "<lowercase username>": { s: status, t: when looked up, title } }.
// The ban tracker uses the status, and it keeps closed accounts out of the baselines. We
// never judge a player with a title (GM, IM, FM...).

import * as api from "./chesscom.js";
import { classifyStatus, statusFresh, pruneStatusCache } from "../shared/bans-core.js";
import { cleanTitle } from "../website/app/forensics/score.js";

export function entryOf(profile, now = Date.now()) {
  return { s: classifyStatus(profile), t: now, title: cleanTitle(profile && profile.title) };
}

// { "<lowercase username>": "GM", ... } for every titled player looked up so far.
export function titlesIn(cache) {
  const out = {};
  for (const [key, e] of Object.entries(cache || {})) if (e && e.title) out[key] = e.title;
  return out;
}

export async function knownTitles() {
  const { statusCache } = await chrome.storage.local.get("statusCache");
  return titlesIn(statusCache);
}

// Looks up, one request at a time, every profile we don't have, have only an old copy of,
// or saved before we kept titles. Returns the titles of everyone we know.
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
