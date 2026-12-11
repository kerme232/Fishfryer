// Ban tracker: reads your finished games from chess.com's public API, then looks up
// each opponent's account status. Pauses whenever the killswitch is on.

import * as api from "../api/chesscom.js";
import { LockClient } from "../shared/lock-client.js";
import { entryOf } from "../api/profiles.js";
import { describeLock } from "../shared/lock-core.js";
import {
  gamesForUser, pickArchives, isCurrentMonth, monthLabel,
  statusFresh, pruneStatusCache, summarize,
} from "../shared/bans-core.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient();
api.useLock(lock); // every chess.com request waits for, and is cancelled by, the live-game lock
let current = null; // the scan in progress: { controller }
let shownUser = ""; // whose games the tables show

lock.onChange((l) => {
  $("lock").hidden = !l.locked || !!l.pending;
  $("lockText").textContent = describeLock(l);
});

// ---- form --------------------------------------------------------------------

async function init() {
  const saved = await chrome.storage.sync.get({ username: "", months: 3, ratedOnly: true });
  const fromUrl = new URLSearchParams(location.search).get("user");
  $("user").value = fromUrl || saved.username;
  $("months").value = String(saved.months);
  $("rated").checked = saved.ratedOnly;
  if (!$("user").value) $("user").focus();
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  start();
});
$("stop").addEventListener("click", () => current && current.controller.abort(new DOMException("Stopped", "AbortError")));

function setRunning(running) {
  for (const id of ["user", "months", "rated", "scan"]) $(id).disabled = running;
  $("stop").hidden = !running;
}

const setProgress = (text) => ($("progress").textContent = text || "");
function showError(text) {
  $("error").hidden = !text;
  $("error").textContent = text || "";
}

async function start() {
  const user = $("user").value.trim();
  if (!api.validUsername(user)) return showError("That doesn't look like a chess.com username.");
  const months = Number($("months").value);
  const ratedOnly = $("rated").checked;
  await chrome.storage.sync.set({ username: user, months, ratedOnly });

  if (current) current.controller.abort();
  const run = { controller: new AbortController() };
  current = run;
  setRunning(true);
  showError(null);
  $("results").hidden = true;
  try {
    await scan(user, months, ratedOnly, run.controller.signal);
  } catch (err) {
    if (run.controller.signal.aborted) setProgress(current === run ? "Stopped." : "");
    else {
      setProgress("");
      showError(err && err.message ? err.message : String(err));
    }
  } finally {
    if (current === run) {
      current = null;
      setRunning(false);
    }
  }
}

// Every request waits here while a live game is on screen.
async function step(signal, label, fn) {
  if (lock.locked) setProgress("Paused while a live game is on screen…");
  await lock.waitUnlocked(signal);
  if (label) setProgress(label);
  return fn();
}

// ---- the scan ----------------------------------------------------------------

async function scan(user, months, ratedOnly, signal) {
  const list = await step(signal, "Finding your game archives…", () => api.archives(user, { signal }));
  if (list === null) throw new Error(`chess.com has no player named “${user}”.`);
  const urls = pickArchives(list, months);
  if (!urls.length) throw new Error("No games in that period.");

  const me = user.toLowerCase();
  shownUser = user;
  let games = [];
  for (const [i, url] of urls.entries()) {
    const cacheKey = `month:${me}:${url.slice(-7)}`;
    let monthList = null;
    if (!isCurrentMonth(url)) monthList = (await chrome.storage.local.get(cacheKey))[cacheKey] || null;
    if (!monthList) {
      const raw = await step(signal, `Reading ${monthLabel(url)} (${i + 1} of ${urls.length})…`, () => api.monthGames(url, { signal }));
      monthList = gamesForUser(raw, user);
      // Past months never change, so keep them. The current month is read fresh each time.
      if (!isCurrentMonth(url)) await chrome.storage.local.set({ [cacheKey]: monthList });
    }
    games.push(...monthList);
  }
  if (ratedOnly) games = games.filter((g) => g.rated);
  if (!games.length) throw new Error(ratedOnly ? "No rated games in that period." : "No games in that period.");

  // Opponents you lost to most are checked first, then the most recent.
  const byOpp = new Map();
  for (const g of games) {
    const o = byOpp.get(g.key) || { key: g.key, name: g.opp, loss: 0, last: 0 };
    if (g.outcome === "loss") o.loss++;
    if (g.end >= o.last) [o.last, o.name] = [g.end, g.opp];
    byOpp.set(g.key, o);
  }
  const opponents = [...byOpp.values()].sort((a, b) => b.loss - a.loss || b.last - a.last);

  const statuses = {};
  const cache = pruneStatusCache((await chrome.storage.local.get("statusCache")).statusCache);
  let unsaved = 0;
  render(summarize(games, statuses));
  for (const [i, opp] of opponents.entries()) {
    const hit = cache[opp.key];
    if (statusFresh(hit)) {
      statuses[opp.key] = hit.s;
    } else {
      const profile = await step(signal, `Checking opponents: ${i + 1} of ${opponents.length}…`, () => api.player(opp.name, { signal }));
      const entry = entryOf(profile);
      statuses[opp.key] = entry.s;
      cache[opp.key] = entry;
      if (++unsaved >= 20) {
        await chrome.storage.local.set({ statusCache: cache });
        unsaved = 0;
      }
    }
    if ((i + 1) % 10 === 0) render(summarize(games, statuses));
  }
  await chrome.storage.local.set({ statusCache: cache });
  const summary = summarize(games, statuses);
  render(summary);
  setProgress(`Done. ${summary.totals.opponents} opponents from ${summary.totals.games} games.`);
}

// ---- results -------------------------------------------------------------------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of children) node.append(child);
  return node;
}

const record = (r) => `${r.win}–${r.loss}–${r.draw}`;
const day = (seconds) => (seconds ? new Date(seconds * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");

function fillTable(table, rows) {
  const body = table.tBodies[0];
  body.replaceChildren(...rows.map((r) => {
    const profile = el("a", { href: `https://www.chess.com/member/${encodeURIComponent(r.opp)}`, target: "_blank", rel: "noopener noreferrer", textContent: r.opp });
    const last = el("span", {}, r.lastUrl
      ? el("a", { href: r.lastUrl, target: "_blank", rel: "noopener noreferrer", textContent: day(r.last) })
      : day(r.last));
    if (r.lastUrl) {
      const q = new URLSearchParams({ user: shownUser, game: r.lastUrl, end: String(r.last) });
      last.append(" · ", el("a", { href: `game.html?${q}`, className: "analyse", textContent: "Analyse" }));
    }
    return el("tr", {},
      el("td", {}, profile),
      el("td", { textContent: String(r.games) }),
      el("td", { textContent: record(r), className: r.loss > r.win ? "loss" : "" }),
      el("td", { textContent: r.timeClasses.join(", ") }),
      el("td", {}, last));
  }));
}

function render(summary) {
  const t = summary.totals;
  $("results").hidden = false;
  $("sGames").textContent = String(t.games);
  $("sOpps").textContent = `${t.checked} / ${t.opponents}`;
  $("sFair").textContent = String(t.fairPlay);
  $("sRecord").textContent = t.fairPlay ? record(t.vsFairPlay) : "–";
  fillTable($("fairTable"), summary.fairPlay);
  $("fairEmpty").hidden = summary.fairPlay.length > 0;
  fillTable($("closedTable"), summary.closed);
  $("closedCount").textContent = String(t.closed);
  fillTable($("missingTable"), summary.missing);
  $("missingCount").textContent = String(t.missing);
}

init();
