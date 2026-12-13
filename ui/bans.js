// Ban tracker: reads a player's finished games from chess.com's public API, then looks up
// each opponent's account status. While a live game is on screen we read nothing from
// chess.com. A running check pauses, says so, and carries on by itself once the game is over.

import * as api from "../api/chesscom.js";
import { LockClient } from "../shared/lock-client.js";
import { lockTag } from "../shared/lock-core.js";
import { entryOf } from "../api/profiles.js";
import {
  gamesForUser, pickArchives, isCurrentMonth, monthLabel, monthOf,
  statusFresh, pruneStatusCache, summarize,
} from "../shared/bans-core.js";
import { el, lockReason } from "./verdict.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient();
api.useLock(lock); // chess.com requests wait out the live-game lock and are cancelled if it comes on

// The running check, or the last one: { controller, user, months, ratedOnly, phase,
// done, total, games, statuses, cache, fetched, cached, unsaved, lookupMs, timed, label }.
// phase: "archives", "months", "opponents", then "done", "stopped" or "failed".
let run = null;
const running = () => !!run && ["archives", "months", "opponents"].includes(run.phase);
const paused = () => lock.locked && !lock.lock.pending;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const record = (r) => `${r.win}–${r.loss}–${r.draw}`;
const day = (seconds) => (seconds ? new Date(seconds * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "");

// ---- the period, in months -----------------------------------------------------------------

const monthShort = (index) => new Date(Date.UTC(Math.floor(index / 12), index % 12, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
const monthYear = (index) => `${monthShort(index)} ${Math.floor(index / 12)}`;

// "This month, Dec 2026", "3 months, Oct–Dec 2026", "All time". These are the calendar
// months pickArchives (shared/bans-core.js) reads, counting this one.
function periodLabel(months, now = new Date()) {
  if (!months) return "All time";
  const end = now.getUTCFullYear() * 12 + now.getUTCMonth();
  if (months === 1) return `This month, ${monthYear(end)}`;
  const start = end - (months - 1);
  const sameYear = Math.floor(start / 12) === Math.floor(end / 12);
  return `${months} months, ${sameYear ? monthShort(start) : monthYear(start)}–${monthYear(end)}`;
}

// The period in a sentence: "this month", "the last 3 months".
const periodWords = (months) => (months === 1 ? "this month" : `the last ${months} months`);
const periodShort = (months) => (!months ? "all time" : months === 1 ? "this month" : `${months} months`);

// For all time: the months the archive covers, from its oldest to its newest.
function archiveSpan(urls) {
  const ms = urls.map(monthOf).filter(Boolean).map((m) => m.year * 12 + m.month - 1);
  if (!ms.length) return "";
  const lo = Math.min(...ms);
  const hi = Math.max(...ms);
  return lo === hi ? monthYear(hi) : `${monthYear(lo)}–${monthYear(hi)}`;
}

// ---- the live-game lock --------------------------------------------------------------------

lock.onChange((l) => {
  showLock(l);
  stateTag();
  if (running()) {
    if (l.locked) run.lockOn++; // a lookup that waited on the lock is left out of the time estimate
    paint();
    if (!l.pending) announce(l.locked ? "Paused: nothing is read from chess.com while a live game is on screen." : "Check resumed.");
  }
});

function showLock(l = lock.lock) {
  $("lock").hidden = !l.locked || !!l.pending;
  const busy = running();
  $("lockLead").textContent = busy ? "Paused" : "Locked";
  const tail = l.error
    ? (busy ? "Nothing is read from chess.com until it can; the check then carries on by itself." : "Nothing is running. A check started now waits until FishFryer can confirm it.")
    : (busy ? "Nothing is read from chess.com until the game is over; the check then carries on by itself." : "Nothing is running. A check started now waits until the game is over.");
  $("lockText").textContent = `${lockReason(l)} ${tail}`;
}

// The status tag in the top bar, like the popup's: the lock first, then what the page is doing.
function stateTag() {
  const tag = $("state");
  const l = lock.lock;
  let text = "Ready";
  let cls = "ready";
  if (l.pending) [text, cls] = ["Checking…", ""];
  else if (l.locked) [text, cls] = [lockTag(l), "locked"];
  else if (running()) {
    cls = "on";
    text = run.phase === "months" ? `Reading ${run.done}/${run.total}` : run.phase === "opponents" ? `Looking up ${run.done}/${run.total}` : "Reading…";
  }
  tag.textContent = text;
  tag.className = `stag${cls ? ` ${cls}` : ""}`;
}

// ---- the run line: one sentence, the meter, and a few announcements ------------------------

// About how long is left, once there's enough to go on: the average time per lookup so far
// (leaving out any made while the lock was on) times the opponents left.
function eta(r) {
  if (r.timed < 10) return "";
  const left = r.total - r.done;
  const min = Math.ceil(((r.lookupMs / r.timed) * left) / 60000);
  return left && min >= 1 ? `, about ${min} min left` : "";
}

function runText(r) {
  if (r.phase === "archives") return `Finding ${r.user}'s game archive…`;
  if (r.phase === "months") return r.label;
  return `Looking up opponents' accounts: ${r.done} of ${r.total} done${eta(r)}`;
}

function pausedText(r) {
  const why = lock.lock.error ? "FishFryer can't confirm that no live game is on screen" : "a live game is on screen";
  const when = lock.lock.error ? "once it can" : "once the game is over";
  const at = r.phase === "opponents" ? ` at ${r.done} of ${r.total} opponents` : r.phase === "months" ? ` at ${r.done} of ${r.total} months` : "";
  return `Paused${at}: ${why}. The check carries on by itself ${when}.`;
}

// Draws the line, the meter and the tag for the running check.
function paint() {
  const r = run;
  if (!r) return;
  const wait = paused();
  $("progress").textContent = wait ? pausedText(r) : runText(r);
  const meter = $("meter");
  meter.hidden = !["months", "opponents"].includes(r.phase);
  meter.classList.toggle("paused", wait);
  $("meterKey").textContent = r.phase === "months" ? "Months" : "Opponents";
  $("meterText").textContent = `${r.done}/${r.total}`;
  $("meterFill").style.width = `${r.total ? (100 * r.done) / r.total : 0}%`;
  showLock();
  stateTag();
}

function announce(text) {
  $("announce").textContent = text;
}

function showError(text) {
  $("error").hidden = !text;
  $("error").textContent = text || "";
}

// ---- the form ------------------------------------------------------------------------------

async function init() {
  for (const o of $("months").options) o.textContent = periodLabel(Number(o.value));
  const saved = await chrome.storage.sync.get({ username: "", months: 3, ratedOnly: true });
  const fromUrl = new URLSearchParams(location.search).get("user");
  $("user").value = fromUrl || saved.username;
  $("months").value = String(saved.months);
  if (!$("months").value) $("months").value = "3";
  $("rated").checked = saved.ratedOnly;
  if (!$("user").value) $("user").focus();
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  start();
});
$("user").addEventListener("input", () => {
  $("user").removeAttribute("aria-invalid");
  if (!running()) showError("");
});
$("stop").addEventListener("click", () => run && run.controller.abort(new DOMException("Stopped", "AbortError")));

function setRunning(on) {
  for (const id of ["user", "months", "rated"]) $(id).disabled = on;
  $("scan").hidden = on;
  $("stop").hidden = !on;
  if (on) $("stop").focus();
  else if (document.activeElement === $("stop") || document.activeElement === document.body) $("scan").focus();
}

function invalid(text) {
  showError(text);
  $("user").setAttribute("aria-invalid", "true");
  $("user").focus();
}

// We save the name and settings each time a check starts. The ban tracker is about "your
// opponents", so we take the name checked here to be yours (the popup shows it).
function start() {
  const user = $("user").value.trim();
  if (!user) return invalid("Type a chess.com username first.");
  if (!api.validUsername(user)) return invalid("That doesn't look like a chess.com username.");
  $("user").removeAttribute("aria-invalid");
  const months = Number($("months").value);
  const ratedOnly = $("rated").checked;
  if (run && running()) run.controller.abort();
  const r = {
    controller: new AbortController(), user, months, ratedOnly, phase: "archives", done: 0, total: 0, label: "",
    games: null, statuses: {}, cache: null, fetched: 0, cached: 0, unsaved: 0, lookupMs: 0, timed: 0, lockOn: 0, urls: [],
  };
  run = r;
  showError("");
  $("intro").hidden = true;
  $("results").hidden = true;
  setRunning(true);
  paint();
  announce(`Checking ${user}'s opponents.`);
  chrome.storage.sync.set({ username: user, months, ratedOnly });

  check(r).then(() => {
    r.phase = "done";
    const t = render(r, true);
    const how = !r.fetched ? "all from earlier lookups" : r.cached ? `${r.fetched} looked up now, ${r.cached} from earlier lookups` : "all looked up now";
    finish(r, `Done. ${plural(t.opponents, "opponent")} from ${plural(t.games, "game")}: ${how}.`);
  }, (err) => {
    if (run !== r) return; // a newer check took over
    const stopped = r.controller.signal.aborted;
    const during = r.phase === "opponents";
    r.phase = stopped ? "stopped" : "failed";
    if (during) render(r, true);
    else $("results").hidden = true;
    if (!stopped) showError(err && err.message ? err.message : String(err));
    finish(r, stopped
      ? (during ? `Stopped after ${r.done} of ${plural(r.total, "opponent")}. The tables show ${r.done === 1 ? "that one" : `those ${r.done}`}.` : "Stopped.")
      : (during ? `Stopped by an error after ${r.done} of ${plural(r.total, "opponent")}.` : ""));
  }).finally(() => {
    // Save the lookups made so far, however the check ended.
    if (r.cache && r.unsaved) chrome.storage.local.set({ statusCache: r.cache });
  });
}

function finish(r, text) {
  if (run !== r) return;
  $("progress").textContent = text;
  $("meter").hidden = true;
  setRunning(false);
  showLock();
  stateTag();
  if (text) announce(text);
}

// Every request waits here while a live game is on screen.
async function step(r, fn) {
  paint();
  await lock.waitUnlocked(r.controller.signal);
  paint();
  return fn();
}

// ---- the check -----------------------------------------------------------------------------

async function check(r) {
  const { user, months, ratedOnly } = r;
  const signal = r.controller.signal;
  const list = await step(r, () => api.archives(user, { signal }));
  if (list === null) throw new Error(`chess.com has no player named “${user}”.`);
  const urls = pickArchives(list, months);
  r.urls = urls;
  if (!urls.length) throw new Error(months ? `No games in ${periodWords(months)}. Try a longer period.` : `${user} has no finished games on chess.com.`);

  r.phase = "months";
  r.total = urls.length;
  const me = user.toLowerCase();
  let games = [];
  for (const [i, url] of urls.entries()) {
    const cacheKey = `month:${me}:${url.slice(-7)}`;
    let monthList = null;
    if (!isCurrentMonth(url)) monthList = (await chrome.storage.local.get(cacheKey))[cacheKey] || null;
    if (!monthList) {
      r.label = `Reading ${monthLabel(url)} (${i + 1} of ${urls.length})…`;
      const raw = await step(r, () => api.monthGames(url, { signal }));
      monthList = gamesForUser(raw, user);
      // Past months never change, so keep them. The current month is read fresh each time.
      if (!isCurrentMonth(url)) await chrome.storage.local.set({ [cacheKey]: monthList });
    }
    games.push(...monthList);
    r.done = i + 1;
    paint();
  }
  if (ratedOnly) games = games.filter((g) => g.rated);
  if (!games.length) {
    throw new Error(ratedOnly
      ? `No rated games in ${months ? periodWords(months) : "all of chess.com's archive"}. Untick “Rated games only”${months ? " or try a longer period" : ""}.`
      : months ? `No games in ${periodWords(months)}. Try a longer period.` : `${user} has no finished games on chess.com.`);
  }
  r.games = games;

  // Order: the opponents the player lost to most, then the most recent.
  const byOpp = new Map();
  for (const g of games) {
    const o = byOpp.get(g.key) || { key: g.key, name: g.opp, loss: 0, last: 0 };
    if (g.outcome === "loss") o.loss++;
    if (g.end >= o.last) [o.last, o.name] = [g.end, g.opp];
    byOpp.set(g.key, o);
  }
  const opponents = [...byOpp.values()].sort((a, b) => b.loss - a.loss || b.last - a.last);

  r.phase = "opponents";
  r.total = opponents.length;
  r.done = 0;
  r.cache = pruneStatusCache((await chrome.storage.local.get("statusCache")).statusCache);
  render(r, true);
  for (const opp of opponents) {
    const hit = r.cache[opp.key];
    if (statusFresh(hit)) {
      r.statuses[opp.key] = hit.s;
      r.cached++;
    } else {
      const flips = r.lockOn;
      const started = Date.now();
      const profile = await step(r, () => api.player(opp.name, { signal }));
      if (r.lockOn === flips && !paused()) {
        r.lookupMs += Date.now() - started;
        r.timed++;
      }
      const entry = entryOf(profile);
      r.statuses[opp.key] = entry.s;
      r.cache[opp.key] = entry;
      r.fetched++;
      if (++r.unsaved >= 20) {
        await chrome.storage.local.set({ statusCache: r.cache });
        r.unsaved = 0;
      }
    }
    r.done++;
    // Update the counts after every opponent. Redraw the tables only when someone joins one,
    // so focus inside a table isn't lost.
    render(r, r.statuses[opp.key] !== "active");
    paint();
  }
}

// ---- the results ---------------------------------------------------------------------------

// The newest standard chess game against each opponent. The analysis page only reads those.
function lastStandard(games) {
  const out = new Map();
  for (const g of games) {
    if (g.rules !== "chess" || !g.url) continue;
    const seen = out.get(g.key);
    if (!seen || g.end >= seen.end) out.set(g.key, g);
  }
  return out;
}

function fillTable(table, rows, r, { link = true } = {}) {
  const standard = lastStandard(r.games);
  table.tBodies[0].replaceChildren(...rows.map((row) => {
    const name = link
      ? el("a", { className: "ext", href: `https://www.chess.com/member/${encodeURIComponent(row.opp)}`, target: "_blank", rel: "noopener noreferrer", textContent: row.opp, title: `${row.opp}'s profile on chess.com` })
      : el("span", { textContent: row.opp, title: "chess.com has no account under this name any more" });
    const last = row.lastUrl
      ? el("a", { className: "ext", href: row.lastUrl, target: "_blank", rel: "noopener noreferrer", textContent: day(row.last), title: "Open this game on chess.com" })
      : day(row.last);
    const g = standard.get(row.key);
    const act = g
      ? el("a", {
        className: "analyse", href: `game.html?${new URLSearchParams({ user: r.user, game: g.url, end: String(g.end) })}`, target: "_blank", rel: "noopener",
        textContent: "Analyse", title: `Open ${g.end === row.last ? "this game" : `the last standard game (${day(g.end)})`} on FishFryer's analysis page, in a new tab`,
      })
      : "";
    return el("tr", {},
      el("td", { className: "opp" }, name),
      el("td", { className: "num", textContent: String(row.games) }),
      el("td", { className: "num", textContent: record(row), title: `${r.user}'s wins–losses–draws against ${row.opp}` }),
      el("td", { className: "tc", textContent: row.timeClasses.join(", "), title: row.timeClasses.join(", ") }),
      el("td", { className: "last" }, last),
      el("td", { className: "act" }, act));
  }));
}

// Draws the tiles, notes and (if `tables`) the three lists from the statuses known so far.
// Returns the totals.
function render(r, tables) {
  const summary = summarize(r.games, r.statuses);
  const t = summary.totals;
  const busy = r.phase === "opponents";
  const stopped = r.phase === "stopped" || r.phase === "failed";
  $("results").hidden = false;
  $("intro").hidden = true;
  $("subject").textContent = `${r.user}'s ${r.ratedOnly ? "rated games" : "games"}, ${r.months ? periodLabel(r.months).replace(/^\w/, (c) => c.toLowerCase()) : `all time (${archiveSpan(r.urls)})`}`;

  $("sGames").textContent = String(t.games);
  $("sGamesNote").textContent = `${r.ratedOnly ? "rated" : "rated and unrated"}, ${periodShort(r.months)}`;
  $("tGames").title = `${r.user}'s finished ${r.ratedOnly ? "rated " : ""}games in this period`;
  $("sOpps").textContent = `${t.checked} / ${t.opponents}`;
  $("sOppsNote").textContent = busy ? "looking up…" : stopped ? "check stopped" : "accounts looked up";
  $("sFair").textContent = String(t.fairPlay);
  $("sFairNote").textContent = t.checked === t.opponents ? `of ${plural(t.opponents, "opponent")}` : `of ${t.checked} checked ${busy ? "so far" : "before the stop"}`;
  $("sRecord").textContent = t.fairPlay ? record(t.vsFairPlay) : "–";
  $("sRecordNote").textContent = t.fairPlay ? `W–L–D in ${plural(t.vsFairPlay.games, "game")}${busy ? " so far" : ""}` : "no one to count";
  $("tRecord").title = `${r.user}'s wins, losses and draws against the opponents closed for fair play`;

  $("fairMeta").textContent = `${t.fairPlay} of ${t.checked === t.opponents ? t.opponents : `${t.checked} checked`}, most losses first`;
  $("closedCount").textContent = String(t.closed);
  $("missingCount").textContent = String(t.missing);
  const empty = $("fairEmpty");
  empty.hidden = summary.fairPlay.length > 0;
  empty.textContent = !t.checked ? "No accounts looked up yet."
    : t.checked === t.opponents ? `None of the ${plural(t.opponents, "opponent")} has an account closed for fair play.`
      : `None of the ${t.checked} opponents checked ${busy ? "so far" : "before the stop"}.`;
  $("closedEmpty").hidden = summary.closed.length > 0;
  $("missingEmpty").hidden = summary.missing.length > 0;
  if (tables) {
    fillTable($("fairTable"), summary.fairPlay, r);
    fillTable($("closedTable"), summary.closed, r);
    fillTable($("missingTable"), summary.missing, r, { link: false });
  }
  return t;
}

init();
