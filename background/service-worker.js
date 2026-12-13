// FishFryer's background worker. It alone decides whether the killswitch is on.
//
// content/live-guard.js reports from every chess.com tab. We keep those reports in
// chrome.storage.session so they survive Chrome putting the worker to sleep, work out
// whether FishFryer is locked, and tell every open FishFryer page. Pages ask with
// "get-lock" before doing anything and stop as soon as a "lock" message arrives.
// The toolbar icon shows the lock too: grey with a padlock while locked.

import { computeLock, prune, nextExpiry, markNavigating, sameLock, CHECK_MS } from "../shared/lock-core.js";
import { iconFor, toolbarSwitcher } from "./toolbar-icon.js";
import { AVAILABLE } from "../shared/available.js";

const CHESS_URL = /^https:\/\/(?:www\.)?chess\.com\//;
const CHESS_TABS = ["https://www.chess.com/*", "https://chess.com/*"];

// Reports can arrive at the same moment, so we read, change and save them one at a time.
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

async function loadTabs() {
  const { liveTabs } = await chrome.storage.session.get("liveTabs");
  return liveTabs || {};
}

let expiryTimer = null;

async function saveTabs(tabs) {
  try {
    const now = Date.now();
    const kept = prune(tabs, now);
    await chrome.storage.session.set({ liveTabs: kept });

    const next = computeLock(kept, now);
    const { lock: prev } = await chrome.storage.session.get("lock");
    let lock = prev;
    if (!sameLock(prev, next)) {
      lock = { ...next, changedAt: now };
      await chrome.storage.session.set({ lock });
      chrome.runtime.sendMessage({ type: "lock", lock }).catch(() => {}); // no page open: nothing to tell
    }

    clearTimeout(expiryTimer);
    const expiry = nextExpiry(kept, now);
    if (expiry !== null) expiryTimer = setTimeout(() => serial(async () => saveTabs(await loadTabs())), expiry - now + 50);
    showOnToolbar(iconFor(lock));
    return lock;
  } catch (err) {
    // We couldn't work out the lock. Pages treat that as locked, and so does the icon.
    showOnToolbar("locked");
    throw err;
  }
}

// Full-colour icon, or grey with a padlock (background/toolbar-icon.js). We note the one
// Chrome took last in storage.session, where the tests read it.
const showOnToolbar = toolbarSwitcher(chrome.action, {
  onShown: (state) => chrome.storage.session.set({ toolbarIcon: state }),
  onError: (err, state) => console.warn(`FishFryer: the toolbar could not show "${state}":`, err),
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || sender.id !== chrome.runtime.id) return;

  if (msg.type === "guard" || msg.type === "guard-leaving") {
    const tabId = sender.tab && sender.tab.id;
    if (tabId == null || !CHESS_URL.test(sender.url || "")) return;
    serial(async () => {
      let tabs = await loadTabs();
      if (msg.type === "guard-leaving") {
        tabs = markNavigating(tabs, tabId);
      } else if (msg.live) {
        tabs[tabId] = {
          live: true,
          reason: String(msg.reason || "live").slice(0, 40),
          path: String(msg.path || "").slice(0, 120),
          at: Date.now(),
        };
      } else {
        delete tabs[tabId];
      }
      return saveTabs(tabs);
    }).then((lock) => sendResponse({ ok: true, locked: !!(lock && lock.locked) }), () => {
      sendResponse({ ok: false });
      showOnToolbar("locked");
    });
    return true;
  }

  if (msg.type === "get-lock") {
    serial(async () => saveTabs(await loadTabs())).then(sendResponse, () => {
      sendResponse({ locked: true, tabs: [], error: true }); // on error, say locked
      showOnToolbar("locked");
    });
    return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  serial(async () => {
    const tabs = await loadTabs();
    if (!(tabId in tabs)) return;
    delete tabs[tabId];
    return saveTabs(tabs);
  });
});

// A tab with a live game is loading a new page. If it's still on chess.com, the new page
// reports within a second. If not, the lock runs out shortly.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== "loading") return;
  serial(async () => {
    const tabs = await loadTabs();
    if (!(tabId in tabs)) return;
    return saveTabs(markNavigating(tabs, tabId));
  });
});

// chess.com tabs that were open before FishFryer started (installed, updated, reloaded or
// switched back on) have no guard, because Chrome only adds content scripts to pages that
// load later. So once per start (storage.session is empty after each of those) we lock on
// every such tab for CHECK_MS and inject the guard. It reports within a second and
// replaces the "checking" entry with its own answer.
async function sweepOpenTabs() {
  if (!AVAILABLE) return; // switched off: no access to chess.com tabs, and nothing to guard
  const found = await serial(async () => {
    const { swept } = await chrome.storage.session.get("swept");
    if (swept) return [];
    await chrome.storage.session.set({ swept: true });
    let open = [];
    try {
      open = (await chrome.tabs.query({ url: CHESS_TABS })).filter((t) => !t.discarded && CHESS_URL.test(t.url || ""));
    } catch {
      return [];
    }
    if (!open.length) return [];
    const tabs = await loadTabs();
    const now = Date.now();
    for (const t of open) {
      if (tabs[t.id] && tabs[t.id].live) continue;
      let path = "";
      try {
        path = new URL(t.url).pathname.slice(0, 120);
      } catch {}
      tabs[t.id] = { live: true, reason: "checking", path, at: now, ttl: CHECK_MS };
    }
    await saveTabs(tabs);
    return open;
  });
  await Promise.all(found.map((t) => chrome.scripting
    .executeScript({ target: { tabId: t.id }, files: ["content/live-guard.js"] })
    .catch(() => {}))); // a tab that can't take the guard stays locked until CHECK_MS runs out
}

chrome.runtime.onInstalled.addListener(() => {
  sweepOpenTabs();
  // Before 0.10 we kept per-game summaries to tune the typical values. Those values are
  // measured now (forensics/calibration.js), so the old summaries can go.
  chrome.storage.local.remove("baseline").catch(() => {});
});
chrome.runtime.onStartup.addListener(() => sweepOpenTabs());
sweepOpenTabs();

// Each time the worker starts, forget tabs that have since closed.
serial(async () => {
  const tabs = await loadTabs();
  for (const id of Object.keys(tabs)) {
    try {
      await chrome.tabs.get(Number(id));
    } catch {
      delete tabs[id];
    }
  }
  return saveTabs(tabs);
});
