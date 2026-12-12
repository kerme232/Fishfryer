// The killswitch rule, shared by the background service worker and the unit tests.
//
// Every chess.com tab runs content/live-guard.js, which reports whether a live game is on
// screen. FishFryer stays locked while any tab reports one. A report lasts LIVE_TTL_MS and
// the guard repeats it well before then, so a lock only lapses by itself when the tab has
// stopped talking to us (closed, crashed, or navigated away from chess.com).

export const LIVE_TTL_MS = 180_000; // a live report is trusted for 3 minutes
export const NAV_GRACE_MS = 10_000; // a tab loading a new page has 10 s to report again
export const CHECK_MS = 15_000; // a chess.com tab open before FishFryer started: locked until its guard reports

// tabs: { [tabId]: { live: true, reason, path, at, ttl? } }
export function isCurrent(entry, now) {
  return !!entry && entry.live === true && now - entry.at < (entry.ttl ?? LIVE_TTL_MS);
}

export function computeLock(tabs, now = Date.now()) {
  const live = [];
  for (const [id, entry] of Object.entries(tabs || {})) {
    if (isCurrent(entry, now)) live.push({ tabId: Number(id), reason: entry.reason || "live", path: entry.path || "" });
  }
  live.sort((a, b) => a.tabId - b.tabId);
  return { locked: live.length > 0, tabs: live };
}

// Drops reports that have lapsed. Returns a new object.
export function prune(tabs, now = Date.now()) {
  const out = {};
  for (const [id, entry] of Object.entries(tabs || {})) if (isCurrent(entry, now)) out[id] = entry;
  return out;
}

// When the next report lapses, or null if none will.
export function nextExpiry(tabs, now = Date.now()) {
  let next = null;
  for (const entry of Object.values(tabs || {})) {
    if (!isCurrent(entry, now)) continue;
    const t = entry.at + (entry.ttl ?? LIVE_TTL_MS);
    if (next === null || t < next) next = t;
  }
  return next;
}

// A tab started loading a page: keep its lock only briefly unless the new page reports again.
export function markNavigating(tabs, tabId, now = Date.now()) {
  const entry = tabs[tabId];
  if (!entry) return tabs;
  return { ...tabs, [tabId]: { ...entry, at: now, ttl: NAV_GRACE_MS } };
}

export function sameLock(a, b) {
  return !!a && !!b && a.locked === b.locked && JSON.stringify(a.tabs) === JSON.stringify(b.tabs);
}

// Words for the popup and the pages.
export const REASON_TEXT = {
  "clock-ticking": "a game clock is running",
  "clock-running": "a game clock is running",
  "play-page": "a chess.com play page with clocks is open",
  "page-loading": "a chess.com play page is loading",
  checking: "checking a chess.com tab that was open before FishFryer started",
};

// The short words for a lock, the same on every page: the status tag, the heading of the lock
// box, and when things carry on. If the background isn't answering there may be no game at all.
export const lockTag = (lock) => (lock && lock.error ? "Locked · can't check" : "Locked · live game");
export const lockHeading = (lock) => (lock && lock.error ? "Locked: FishFryer can't check for a live game" : "Locked: a live game is on screen");
export const lockUntil = (lock) => (lock && lock.error ? "once FishFryer can confirm that no live game is on screen" : "once the game is over");

export function describeLock(lock) {
  if (!lock) return "Checking…";
  if (!lock.locked) return "No live game on screen.";
  if (lock.error) return "Locked: FishFryer's background isn't answering, so it can't confirm that no live game is on screen.";
  if (!lock.tabs || !lock.tabs.length) return "Locked: checking for a live game…";
  const reasons = [...new Set(lock.tabs.map((t) => REASON_TEXT[t.reason] || "a live game is on screen"))];
  const tabs = lock.tabs.length === 1 ? "a chess.com tab" : `${lock.tabs.length} chess.com tabs`;
  return `Locked: ${reasons.join("; ")} in ${tabs}.`;
}
