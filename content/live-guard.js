// FishFryer live-game guard. Runs on every chess.com page and does one thing: tell the
// background whether a live game might be on screen. It never reads moves, never
// touches the board and never changes the page.
//
// The rule is "if in doubt, lock":
//   locked   a clock's time changed in the last few seconds, a clock is marked as running,
//            or this is a play page with clocks and no sign that the game has ended
//            (also while such a page is still loading);
//   unlocked otherwise.

(() => {
  "use strict";
  if (window.top !== window) return;
  // The background also injects this file into chess.com tabs that were open before
  // FishFryer started. If a working copy is already here, ask it to report again now;
  // if the copy is left over from before a reload (cut off from the extension), replace it.
  const prev = window.__fishfryerGuard;
  if (prev && typeof prev.alive === "function" && prev.alive()) {
    prev.poke();
    return;
  }
  if (prev && typeof prev.stop === "function") prev.stop();

  const TICK_WINDOW_MS = 4000; // a clock that changed this recently counts as running
  const BOOT_MS = 8000; // play pages render their clocks after load; stay locked meanwhile
  const HEARTBEAT_MS = 20000; // repeat a live report this often (the background trusts one for 3 min)
  const EVERY_MS = 500;

  const CLOCK_SEL = "[class*='clock' i], [data-cy*='clock' i]";
  const CLOCK_TEXT = /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,2})?\s*$/; // 10:00 · 0:59.8 · 1:02:03
  const RUNNING_CLASS = /clock-player-turn|clock-running|is-running|\brunning\b|\bticking\b/i;
  const OVER_SEL = "[class*='game-over' i], [class*='gameover' i], [class*='game-result' i]";
  const OVER_TEXT = /\b(?:white|black|you)\s+won\b|\byou\s+lost\b|\bgame\s+drawn\b|\bdraw\s+by\b|\bstalemate\b|\baborted\b|\bgame\s+abort/i;
  const RESULT_TOKEN = /^\s*(?:1-0|0-1|½-½|1\/2-1\/2)\s*$/;
  const AFTER_BUTTON = /^\s*(?:game\s+review|rematch)\s*$/i;

  // Live play happens on /play/…, /live…, /game/live/… and /game/<id>. Daily games
  // (/game/daily/…) have no running clock; FishFryer never analyses an unfinished game anyway.
  function isPlayPath(path) {
    return /^\/(?:play|live)(?:\/|$)/i.test(path) || /^\/game\/(?:live(?:\/|$)|\d)/i.test(path);
  }

  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) !== 0;
  }

  function clocks() {
    const out = [];
    for (const el of document.querySelectorAll(CLOCK_SEL)) {
      const text = el.innerText || el.textContent || "";
      if (text.length > 16 || !CLOCK_TEXT.test(text) || !visible(el)) continue;
      out.push({ el, text: text.trim() });
    }
    return out;
  }

  function looksRunning(el) {
    for (let node = el, depth = 0; node && depth < 4; node = node.parentElement, depth++) {
      const cls = typeof node.className === "string" ? node.className : node.getAttribute("class") || "";
      if (RUNNING_CLASS.test(cls)) return true;
    }
    return false;
  }

  function gameOverShown() {
    for (const el of document.querySelectorAll(OVER_SEL)) {
      const text = el.innerText || "";
      if (text.length < 400 && OVER_TEXT.test(text) && visible(el)) return true;
    }
    for (const el of document.querySelectorAll("button, a, [role='button']")) {
      const text = el.innerText || el.textContent || "";
      if (text.length < 20 && AFTER_BUTTON.test(text) && visible(el)) return true;
    }
    for (const el of document.querySelectorAll("[class*='result' i], [class*='move-list' i] *, [class*='moves' i] *")) {
      if (el.childElementCount) continue;
      const text = el.textContent || "";
      if (text.length < 8 && RESULT_TOKEN.test(text) && visible(el)) return true;
    }
    return false;
  }

  let lastSignature = null;
  let lastCount = -1;
  let lastTick = 0;
  let bootUntil = Date.now() + BOOT_MS;
  let lastPath = location.pathname;

  // Returns why a live game might be on screen, or null.
  function evaluate(now) {
    const path = location.pathname;
    if (path !== lastPath) {
      lastPath = path;
      lastSignature = null;
      lastCount = -1;
      bootUntil = now + BOOT_MS;
    }
    const play = isPlayPath(path);
    if (play && document.readyState === "loading") return "page-loading";

    const found = clocks();
    const signature = found.map((c) => c.text).join("|");
    if (found.length && found.length === lastCount && lastSignature !== null && signature !== lastSignature) lastTick = now;
    lastSignature = signature;
    lastCount = found.length;
    if (now - lastTick < TICK_WINDOW_MS) return "clock-ticking";
    if (!found.length) return play && now < bootUntil ? "page-loading" : null;

    if (gameOverShown()) return null;
    if (found.some((c) => looksRunning(c.el))) return "clock-running";
    if (play) return "play-page";
    return null;
  }

  let sentKey = null;
  let sentAt = 0;
  let alive = true;

  function send(message) {
    try {
      if (!chrome.runtime || !chrome.runtime.id) throw new Error("gone");
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch {
      // The extension was reloaded or removed: this copy of the guard is orphaned.
      alive = false;
      clearInterval(timer);
    }
  }

  function report(reason, now) {
    const key = reason ? `${reason}|${location.pathname}` : "";
    if (key === sentKey && (!reason || now - sentAt < HEARTBEAT_MS)) return;
    sentKey = key;
    sentAt = now;
    send({ type: "guard", live: !!reason, reason, path: location.pathname });
  }

  function tick() {
    if (!alive) return;
    const now = Date.now();
    let reason;
    try {
      reason = evaluate(now);
    } catch {
      reason = isPlayPath(location.pathname) ? "play-page" : null;
    }
    report(reason, now);
  }

  const connected = () => {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  };
  window.__fishfryerGuard = {
    alive: () => alive && connected(),
    poke: () => {
      sentKey = null; // forget what was sent: the next tick reports afresh
      tick();
    },
    stop: () => {
      alive = false;
      clearInterval(timer);
    },
  };

  const timer = setInterval(tick, EVERY_MS);
  tick();
  document.addEventListener("DOMContentLoaded", tick, { once: true });
  // Leaving the page (reload, link, closing): the background keeps a live lock for a
  // few seconds, so a reloaded game locks again before anything can start.
  addEventListener("pagehide", () => {
    sentKey = null;
    send({ type: "guard-leaving" });
  });
  addEventListener("pageshow", (e) => {
    if (e.persisted) tick(); // back/forward cache brought the page back
  });
})();
