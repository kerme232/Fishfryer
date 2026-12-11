// FishFryer background: the killswitch's single source of truth.
//
// content/live-guard.js reports from every chess.com tab. This worker keeps those
// reports in chrome.storage.session (so they survive the worker being put to sleep),
// works out whether FishFryer is locked, and tells every open FishFryer page. Pages
// check with "get-lock" before any work and stop the moment a "lock" message arrives.

import { computeLock, prune, nextExpiry, markNavigating, sameLock } from "../shared/lock-core.js";

const CHESS_URL = /^https:\/\/(?:www\.)?chess\.com\//;

// Reports can arrive together; read-modify-write one at a time.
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
  showBadge(lock);

  clearTimeout(expiryTimer);
  const expiry = nextExpiry(kept, now);
  if (expiry !== null) expiryTimer = setTimeout(() => serial(async () => saveTabs(await loadTabs())), expiry - now + 50);
  return lock;
}

function showBadge(lock) {
  const locked = !!(lock && lock.locked);
  chrome.action.setBadgeText({ text: locked ? "LIVE" : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#c62828" });
  chrome.action.setTitle({ title: locked ? "FishFryer is locked while a live game is on screen" : "FishFryer" });
}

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
    }).then((lock) => sendResponse({ ok: true, locked: !!(lock && lock.locked) }), () => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === "get-lock") {
    serial(async () => saveTabs(await loadTabs())).then(sendResponse, () => sendResponse({ locked: true, tabs: [], error: true }));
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

// A tab that reported a live game is loading something else. Its new page reports
// within a second if it is still a chess.com page; otherwise the lock lapses shortly.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== "loading") return;
  serial(async () => {
    const tabs = await loadTabs();
    if (!(tabId in tabs)) return;
    return saveTabs(markNavigating(tabs, tabId));
  });
});

// Each time the worker starts: forget tabs that no longer exist.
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
