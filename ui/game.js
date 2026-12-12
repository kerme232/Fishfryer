// Game analysis page: pick a finished game, and we run Stockfish over every position and show
// what each move cost. Once every position is done, we compare each player's numbers with
// what's typical for their rating.
//
// The engine runs in this tab only. A live game anywhere on chess.com kills it at once and
// hides the page (lock.onChange below). Afterwards the analysis resumes from the same position.

import * as api from "../api/chesscom.js";
import { LockClient } from "../shared/lock-client.js";
import { lockTag, lockHeading, lockUntil } from "../shared/lock-core.js";
import { pickArchives, monthOf } from "../shared/bans-core.js";
import { parseGame, positionsOf } from "../forensics/pgn.js";
import { moveStats, sideTotals } from "../forensics/moves.js";
import { formatEval } from "../forensics/evals.js";
import { bookInfo, load as loadBook } from "../forensics/book.js";
import { assessPlayer, MIN_MOVES } from "../forensics/score.js";
import { timing } from "../forensics/timing.js";
import { anomalies, FREEZE_SECONDS } from "../forensics/moments.js";
import { gradeOf, gradeWhy, gradeCounts, countText, GRADE, GRADES } from "../forensics/quality.js";
import { knownTitles, lookUp } from "../api/profiles.js";
import { baselineNote, levelRatesText, basisText } from "./calibration-notes.js";
import { el, resultFor, tcLabel, tcShort, dayOf, fmtPct, fmtCp, fmtTime, fmtSecs, fryer, levelPhrase, pendingPhrase, notCountedWhy, patternText, statRows, statsTable, noteText, lockReason, zSentence } from "./verdict.js";
import { Engine, ENGINE_ID } from "../engine/uci.js";
import { analyseGame, DEPTHS } from "../engine/analyse.js";
import { analysisKey, getAnalysis, putAnalysis, analysedGame } from "../api/cache.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient();
api.useLock(lock); // every chess.com request waits for the live-game lock and is cancelled by it
const engine = new Engine();
const NO_BOOK = { plies: 0, opening: "" };
const DEPTH_NAME = Object.fromEntries(Object.entries(DEPTHS).map(([k, d]) => [d, k[0].toUpperCase() + k.slice(1)]));
const state = {
  user: "", list: [], listing: 0,
  game: null, json: null, book: NO_BOOK,
  key: "", depth: 0, positions: [], // the chosen depth: what Analyse / Continue fills in
  alt: null, // { depth, positions }: a complete analysis at another depth, shown until the chosen one is done
  run: null, titles: {}, lookup: null, said: "", loading: false,
};

// ---- the killswitch -------------------------------------------------------------

lock.onChange((l) => {
  if (l.locked) engine.kill();
  $("app").hidden = l.locked;
  $("lock").hidden = !l.locked || !!l.pending;
  $("lockHead").textContent = lockHeading(l);
  $("lockText").textContent = lockReason(l);
  // Say what really happens after the game: only a running analysis carries on.
  $("lockMore").textContent = runText(`carries on by itself ${lockUntil(l)}`)
    || `Nothing is running: the engine is off. This page comes back as you left it ${lockUntil(l)}.`;
  showProgress();
});
addEventListener("pagehide", () => engine.kill());

// Tell the page (and the tests) whether a worker exists right now.
setInterval(() => {
  const on = engine.running ? "on" : "off";
  if (document.body.dataset.engine !== on) {
    document.body.dataset.engine = on;
    showProgress();
  }
}, 200);

// While a run is going: "The analysis of White vs Black stopped at position n of N and <then>."
function runText(then) {
  const run = state.run;
  if (!run) return "";
  const total = run.game.plies.length + 1;
  const done = Math.min(total, count(run.positions) + 1);
  return `The engine is off. The analysis of ${run.game.white.name} vs ${run.game.black.name} stopped at position ${done} of ${total} and ${then}.`;
}

// ---- picking a game -------------------------------------------------------------

const lower = (s) => String(s || "").toLowerCase();
const RES = { win: ["W", "Won"], loss: ["L", "Lost"], draw: ["D", "Drawn"] };

function gameItem(g, user, current) {
  const me = [g.white, g.black].find((s) => s && lower(s.username) === lower(user));
  const opp = [g.white, g.black].find((s) => s && lower(s.username) !== lower(user)) || g.black;
  const res = resultFor(g, user);
  const date = [dayOf(g.end_time), me ? `as ${me === g.white ? "white" : "black"}` : "", g.rated === false ? "unrated" : ""].filter(Boolean).join(", ");
  const button = el("button", { type: "button", className: "g", "aria-current": current ? "true" : "false", title: tcLabel(g) },
    el("span", { className: `res ${res || ""}`, textContent: res ? RES[res][0] : "–", title: res ? RES[res][1] : "" }),
    el("span", { className: "opp" }, opp.username, " ", el("span", { className: "rt", textContent: opp.rating ? String(opp.rating) : "" })),
    el("span", { className: "tc", textContent: tcShort(g) }),
    el("span", { className: "date", textContent: date }));
  button.addEventListener("click", () => selectGame(g));
  return el("li", {}, button);
}

function markList() {
  state.list.forEach((g, i) => {
    const b = $("games").children[i] && $("games").children[i].firstChild;
    if (b) b.setAttribute("aria-current", g === state.json ? "true" : "false");
  });
}

function pickStatus(text, invalid = false) {
  $("pickStatus").textContent = text;
  if (invalid) $("user").setAttribute("aria-invalid", "true");
  else $("user").removeAttribute("aria-invalid");
}

// "Oct–Nov 2023", "Nov 2023", "Dec 2023–Jan 2024".
function monthsText(games) {
  const ends = games.map((g) => g.end_time).filter(Boolean);
  if (!ends.length) return "";
  const f = (sec, opts) => new Date(sec * 1000).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
  const lo = Math.min(...ends);
  const hi = Math.max(...ends);
  const [ly, hy] = [f(lo, { year: "numeric" }), f(hi, { year: "numeric" })];
  const [lm, hm] = [f(lo, { month: "short" }), f(hi, { month: "short" })];
  if (ly === hy) return lm === hm ? `${hm} ${hy}` : `${lm}–${hm} ${hy}`;
  return `${lm} ${ly}–${hm} ${hy}`;
}

// save: the user typed this name, so it becomes "you" in the popup and the overview. Names
// that came with a link are never saved.
async function listGames(user, { gameUrl = "", end = 0, save = false } = {}) {
  const token = ++state.listing;
  const still = () => token === state.listing;
  if (!user) {
    pickStatus("Type a chess.com username first.", true);
    $("user").focus();
    return;
  }
  if (!api.validUsername(user)) {
    pickStatus("That doesn't look like a chess.com username.", true);
    return;
  }
  pickStatus(lock.locked && !lock.lock.pending ? "Waiting for the live game to end…" : "Loading games…");
  if (save) await chrome.storage.sync.set({ username: user });
  try {
    await lock.waitUnlocked();
    if (!still()) return;
    pickStatus("Loading games…");
    const archives = await api.archives(user);
    if (!still()) return;
    if (archives === null) {
      pickStatus(`chess.com has no player named “${user}”.`, true);
      return;
    }
    // The two latest months, plus the month of a game we were linked to (and the month after,
    // in case it ended right at the boundary).
    let urls = pickArchives(archives, 2);
    if (end) {
      const d = new Date(end * 1000);
      const wanted = [d.getUTCFullYear() * 12 + d.getUTCMonth(), d.getUTCFullYear() * 12 + d.getUTCMonth() + 1];
      const extra = archives.filter((u) => {
        const m = monthOf(u);
        return m && wanted.includes(m.year * 12 + m.month - 1);
      });
      urls = [...new Set([...extra, ...urls])];
    }
    const all = [];
    for (const url of urls) {
      all.push(...(await api.monthGames(url)));
      if (!still()) return;
    }
    const games = all
      .filter((g) => g && g.pgn && (g.rules || "chess") === "chess")
      .sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
    const shown = games.slice(0, 60);
    const target = gameUrl ? games.find((g) => g.url === gameUrl) : null;
    if (target && !shown.includes(target)) shown.unshift(target);
    state.user = user;
    state.list = shown;
    const months = monthsText(shown);
    pickStatus(!shown.length ? `No finished standard games in ${user}'s two latest months on chess.com.`
      : games.length > shown.length ? `The newest ${shown.length} of ${games.length} finished games from ${months}.`
        : `${shown.length} finished game${shown.length === 1 ? "" : "s"} from ${months}, newest first.`);
    $("games").replaceChildren(...shown.map((g) => gameItem(g, user, g === state.json)));
    if (!state.game) $("emptyText").textContent = shown.length ? "Pick a finished game on the left." : "Type another chess.com username and press Show games.";
    if (target) selectGame(target);
    else if (gameUrl) showError(`That game isn't among ${user}'s finished games from ${months || "their latest months"}.`);
  } catch (err) {
    if (still()) pickStatus(err.message || String(err));
  }
}

$("pick").addEventListener("submit", (e) => {
  e.preventDefault();
  listGames($("user").value.trim(), { save: true });
});

// ---- one game -------------------------------------------------------------------

function showError(text) {
  $("error").hidden = !text;
  $("error").textContent = text || "";
}

const count = (positions) => positions.filter(Boolean).length;
const isDone = (positions) => !!state.game && count(positions) >= state.game.plies.length + 1;

// Stops a running analysis (what's done is saved). Returns the run it stopped, if any.
function stopRun() {
  const run = state.run;
  if (run) {
    run.controller.abort(new DOMException("Stopped", "AbortError"));
    state.run = null;
    setRunning(false);
  }
  engine.kill();
  return run;
}

async function selectGame(json) {
  if (json === state.json && state.run) return; // already analysing this one
  const stopped = stopRun();
  if (stopped) {
    const total = stopped.game.plies.length + 1;
    pickStatus(`Stopped analysing ${stopped.game.white.name} vs ${stopped.game.black.name} at position ${Math.min(total, count(stopped.positions) + 1)} of ${total}: pick it again and press Continue to finish it.`);
  }
  showError(null);
  let game;
  try {
    game = parseGame(json);
  } catch (err) {
    state.game = null;
    state.json = null;
    $("game").hidden = true;
    $("empty").hidden = false;
    showError(err.message);
    return;
  }
  state.game = game;
  state.json = json;
  state.book = NO_BOOK;
  state.positions = [];
  state.alt = null;
  state.titles = {};
  state.loading = true; // until its saved analysis is read: no progress line or button yet
  markList();

  $("empty").hidden = true;
  $("game").hidden = false;
  // Clear the previous game off the screen while this one loads.
  for (const id of ["verdictW", "verdictB", "howto", "rates", "basis", "opening", "progressText", "progressCount"]) $(id).replaceChildren();
  $("moves").tBodies[0].replaceChildren();
  $("bar").style.width = "0";
  $("go").hidden = true;
  nameInto($("whiteName"), game.white);
  nameInto($("blackName"), game.black);
  // "0-1: BotF won by checkmate. Rapid 10 min, rated, Nov 14, 2023."
  const how = [tcLabel(json), game.rated ? "rated" : "unrated", dayOf(game.end)].filter(Boolean).join(", ");
  const result = [game.result.replace("1/2-1/2", "½-½"), game.termination].filter(Boolean).join(": ");
  $("meta").textContent = [result, how.charAt(0).toUpperCase() + how.slice(1)].filter(Boolean).map((s) => `${s}.`).join(" ");
  $("gameLink").hidden = !game.url;
  if (game.url) $("gameLink").href = game.url;
  const book = await bookInfo(game).catch(() => NO_BOOK);
  if (state.game !== game) return;
  state.book = book;
  $("opening").textContent = openingText(game, book);
  await loadSaved();
}

function nameInto(node, player) {
  node.replaceChildren(player.name, " ", el("span", { className: "rt", textContent: player.rating ? String(player.rating) : "unrated" }));
}

function openingText(game, book) {
  const first = moveStats(game, [], { bookPlies: book.plies })[0];
  if (first && !first.opening) return "Set-up position: no opening book, and moves 1–12 can count.";
  if (book.opening) {
    return `${book.opening}. The first ${book.plies} ${book.plies === 1 ? "half-move is" : "half-moves are"} known opening theory (book moves). Book moves and moves 1–12 never count.`;
  }
  return "No named opening. Moves 1–12 never count.";
}

async function loadSaved() {
  const game = state.game;
  const depth = DEPTHS[$("depth").value];
  const key = analysisKey(game.id, ENGINE_ID, depth);
  state.key = key;
  state.depth = depth;
  state.loading = true;
  const still = () => state.game === game && state.key === key;
  const saved = await getAnalysis(key).catch(() => null);
  if (!still()) return;
  state.positions = saved ? saved.positions : [];
  state.alt = null;
  // Saves from before the player overview have no game attached, so add it once.
  if (saved && saved.complete && !saved.game) putAnalysis({ key, positions: saved.positions, complete: true, game: state.json }).catch(() => {});
  if (!isDone(state.positions)) {
    // A complete analysis at another depth (from a Replay Theater scan, say) shows right away.
    const other = await analysedGame(game.id).catch(() => null);
    if (!still()) return;
    if (other && other.depth !== depth && isDone(other.analysis.positions)) state.alt = { depth: other.depth, positions: other.analysis.positions };
  }
  state.titles = await knownTitles().catch(() => ({}));
  if (!still()) return;
  state.loading = false;
  render();
  lookUpTitles(game);
}

// Titled players are never judged. Like the Replay Theater, we look both players up on
// chess.com (cached) and redraw if that changes anything.
function lookUpTitles(game) {
  if (state.lookup) state.lookup.abort();
  const controller = new AbortController();
  state.lookup = controller;
  const names = [game.white.name, game.black.name];
  const mine = (titles) => names.map((n) => titles[lower(n)] || "").join("|");
  lookUp(names, { signal: controller.signal }).then((titles) => {
    if (state.game !== game || mine(titles) === mine(state.titles)) return;
    state.titles = titles;
    render();
  }).catch(() => {});
}

$("depth").addEventListener("change", async () => {
  await chrome.storage.sync.set({ depth: $("depth").value });
  if (!state.game) return;
  stopRun();
  await loadSaved();
});

$("go").addEventListener("click", () => analyse());
$("stop").addEventListener("click", () => {
  stopRun();
  render();
  $("go").focus();
});

async function analyse() {
  const game = state.game;
  if (!game || state.run) return;
  const depth = state.depth;
  const key = state.key;
  const json = state.json;
  const positions = state.positions;
  const fens = positionsOf(game);
  const run = { controller: new AbortController(), game, positions };
  state.run = run;
  setRunning(true);
  render();
  $("stop").focus();
  const save = (complete) => putAnalysis({ key, positions, complete, game: json });
  try {
    await analyseGame(fens, {
      engine,
      lock,
      depth,
      signal: run.controller.signal,
      results: positions,
      onPosition: () => {
        save(false).catch(() => {}); // after every position: a reload loses at most one
        if (state.game === game) render();
      },
    });
    await save(true);
  } catch (err) {
    save(false).catch(() => {});
    if (!run.controller.signal.aborted) showError(err.message || String(err));
  } finally {
    if (state.run === run) {
      engine.kill(); // nothing left to search: free the worker
      state.run = null;
      setRunning(false);
    }
    if (state.game === game) render();
  }
}

function setRunning(running) {
  $("stop").hidden = !running;
  $("depth").disabled = running;
}

// ---- drawing ----------------------------------------------------------------------

// What the page shows: the chosen depth, or a complete analysis at another depth while the
// chosen one is unfinished and not running.
function shown() {
  if (!state.run && state.alt && !isDone(state.positions)) return state.alt;
  return { depth: state.depth, positions: state.positions };
}

function say(text) {
  if (text === state.said) return;
  state.said = text;
  $("announce").textContent = text;
}

function showProgress() {
  const engineTag = $("engineState");
  const game = state.game;
  const total = game ? game.plies.length + 1 : 0;
  const done = game ? count(state.positions) : 0;
  if (state.run && engine.running) {
    engineTag.textContent = `Analysing ${done}/${total}`;
    engineTag.className = "stag on";
  } else if (lock.lock.pending) {
    engineTag.textContent = "Checking…";
    engineTag.className = "stag";
  } else if (lock.locked) {
    engineTag.textContent = lockTag(lock.lock);
    engineTag.className = "stag locked";
  } else {
    engineTag.textContent = "Ready";
    engineTag.className = "stag ready";
  }
  if (!game || state.loading) return;

  const depth = state.depth;
  const view = shown();
  const name = `${DEPTH_NAME[depth] || "Depth"} (${depth})`;
  let text;
  if (state.run) {
    if (done >= total) text = "Saving…";
    else if (lock.locked) text = `Paused at position ${done + 1} of ${total}: a live game is on screen. It carries on by itself once the game is over.`;
    else text = `Analysing position ${done + 1} of ${total} at depth ${depth}…`;
  } else if (done >= total) text = `Analysed all ${total} positions at depth ${depth}.`;
  else if (view !== state.alt || !state.alt) {
    text = done ? `${done} of ${total} positions analysed at depth ${depth}. Press Continue to finish.` : `${total} positions to analyse at depth ${depth}. Press Analyse to start.`;
  } else {
    text = `Analysed all ${total} positions at depth ${view.depth}. ${name}: `
      + (done ? `${done} of ${total} positions analysed; press Continue to finish.` : "not analysed yet; press Analyse to run it.");
  }
  $("progressText").textContent = text;
  $("progressCount").textContent = view === state.alt ? "" : `${done}/${total}`;
  $("bar").style.width = `${Math.round((done / total) * 100)}%`;
  $("meter").setAttribute("aria-valuemax", String(total));
  $("meter").setAttribute("aria-valuenow", String(done));
  $("meter").classList.toggle("done", done >= total);
  $("go").hidden = !!state.run || done >= total;
  $("go").textContent = done ? "Continue" : "Analyse";
  say(state.run ? (lock.locked ? "Paused: a live game is on screen." : "Analysing.") : done >= total ? `Analysis finished: ${total} positions.` : "");
}

// ---- the two player cards ------------------------------------------------------------

function cardHead(color, player, title) {
  const tc = state.game.timeClass;
  return el("div", { className: "phead" },
    el("span", { className: `sw ${color}` }),
    el("span", { className: "pname", textContent: player.name }),
    el("span", { className: "rt", textContent: player.rating ? String(player.rating) : "unrated" }),
    title ? el("span", { className: "tag", textContent: title, title: "chess.com title" }) : "",
    el("span", { className: "grow" }),
    el("span", { className: "subject", textContent: `${color === "w" ? "White" : "Black"}${tc ? `, ${tc}` : ""}` }));
}

function headline(phrase, text, { shift = false, title = "" } = {}) {
  return el("div", { className: "headline" }, phrase, el("span", { className: `vtext${shift ? " shift" : ""}`, textContent: text, title }));
}

function links(player, complete) {
  const q = new URLSearchParams({ user: player.name, game: state.game.id });
  return el("nav", { className: "links", "aria-label": `${player.name}: more` },
    el("a", { className: "overview", href: `player.html?${q}`, textContent: "Player overview", title: "This player's analysed games together; this game is included once it is fully analysed" }),
    complete ? el("a", { className: "replay", href: `theater.html?${q}`, textContent: "Replay Theater", title: "Replay this game move by move from this player's side" }) : "",
    el("a", { className: "ext", href: `https://www.chess.com/member/${encodeURIComponent(player.name)}`, target: "_blank", rel: "noopener noreferrer", textContent: "chess.com profile" }));
}

// Rows of [label in plain words, value, hover text]. The Replay Theater's codes (CPL, TOP-1)
// stay in the Theater; here the words are enough.
function kv(rows) {
  const dl = el("dl", { className: "kv" });
  for (const [label, value, title] of rows) {
    dl.append(el("dt", { title: title || "", textContent: label }), el("dd", { textContent: value, title: title || "" }));
  }
  return dl;
}

// "About 1 in 120 ordinary rapid players rated 1180 play this close to the engine, or closer, in a game. Combined score +2.4 SD; …"
const zLine = (a) => zSentence(a.z, a.rarity, `ordinary ${state.game.timeClass ? `${state.game.timeClass} ` : ""}players rated ${a.player.rating}`);

// Clock numbers: usual time on easy moves, hard only-moves found, and freezes (FREEZE in the
// Replay Theater: 45 s or more and at least 4 times the player's usual time).
function clockPart(a, anom, color) {
  const tc = state.game.timeControl;
  if (!tc || tc.kind !== "live") return el("p", { className: "foot", textContent: "Daily game: no clock times." });
  const t = a.timing;
  if (!t || !t.calmMoves) return "";
  let freezes = 0;
  for (const s of a.stats) if (s.color === color && (anom.byPly.get(s.ply) || []).includes("freeze")) freezes++;
  return kv([
    ["Usual time on easy moves", fmtSecs(t.medianEasy), "Median time on moves where several options were about equally good (after move 12, with time in hand)"],
    ["Hard only-moves found, with time to think", t.hard ? `${t.found} of ${t.hard}${t.found ? `, median ${fmtSecs(t.medianFound)}` : ""}` : "none faced",
      "Only moves (one move kept the balance, and not an obvious one) played with time in hand: how many were found, and how long they took. Most players slow down for these and miss some."],
    [`Freezes: ${FREEZE_SECONDS} s or more, 4× the usual`, String(freezes), `Thinks of ${FREEZE_SECONDS} seconds or more that were also at least 4 times this player's usual time, marked FREEZE in the moves below`],
  ]);
}

function notesPart(a) {
  const items = [
    ...a.patterns.map((p) => el("li", { className: "pattern" },
      el("span", { className: `tag${p.id === "flat-time" ? "" : " k-shift"}`, textContent: p.id === "flat-time" ? "Flat timing" : "Shift" }), " ", patternText(p))),
    ...a.notes.map((n) => el("li", { className: "note", textContent: noteText(n) })),
  ];
  return items.length ? el("ul", { className: "notes" }, ...items) : "";
}

// Fully analysed: compared with the rating, or if not judged, the player's own numbers and why.
function verdictCard(target, color, a, anom) {
  const game = state.game;
  const player = a.player;
  const parts = [cardHead(color, player, a.title)];
  const grades = gradeLine(a.stats, color);
  if (a.z !== null && a.z !== undefined) {
    const win = anom.windows.find((w) => w.color === color);
    if (win) {
      const typTop = win.expTop ?? (a.expected ? a.expected.top : null);
      parts.push(headline(levelPhrase(a.level, a.z), `Moves ${win.fromMove}–${win.toMove}: TOP-1 ${fmtPct(win.top / win.n)}${typTop !== null ? ` (typ ${fmtPct(typTop)})` : ""}`, {
        shift: true,
        title: `A sudden lasting improvement from move ${win.fromMove}: ${fmtCp(win.before)} → ${fmtCp(win.after)} cp lost per telling move over ${win.n} moves. TOP-1: how often the engine's first choice was played in that stretch.`,
      }));
    } else {
      parts.push(headline(levelPhrase(a.level, a.z), `Whole game, ${a.moves} telling moves${a.setAside.length ? ", shift set aside" : ""}`));
    }
    parts.push(grades, fryer(a.z), zLine(a));
    const rows = statRows(a);
    parts.push(statsTable(rows, ["This game", `Typical at ${player.rating}`, a.expected.positions
      ? `What a typical ${game.timeClass || ""} player rated ${player.rating} would score on these same moves, in these positions, ± one standard deviation`
      : `For ${game.timeClass || "this time control"} games at this rating, ± one standard deviation`]));
    parts.push(el("p", { className: "key", textContent: `+ means more engine-like than typical: less loss, more of the engine's moves.${rows.some((r) => !r.typical) ? " A blank typical value: nothing to compare with (none measured yet, or nothing faced)." : ""}` }));
  } else {
    parts.push(headline(levelPhrase(a.level), a.level === "not-enough" ? `${a.moves} of ${MIN_MOVES} needed` : `${a.moves} telling moves`), grades);
    const rows = statRows(a);
    if (a.totals.n && rows.length) parts.push(statsTable(rows, ["This game"], { compare: false }));
  }
  parts.push(clockPart(a, anom, color), notesPart(a), links(player, true));
  target.setAttribute("aria-label", `${color === "w" ? "White" : "Black"}: ${player.name}`);
  target.replaceChildren(...parts);
}

// Not finished yet: show the numbers so far without comparing them.
function pendingCard(target, color, player, stats, done, total) {
  const totals = sideTotals(stats, color);
  const parts = [
    cardHead(color, player, ""),
    headline(pendingPhrase(done ? `${done} of ${total} positions analysed` : "not analysed yet"), `${totals.moves} telling moves so far`),
    gradeLine(stats, color),
  ];
  if (!totals.moves && stats[0] && stats[0].opening) parts.push(el("p", { className: "vsum", textContent: "Book moves and moves 1–12 never count: counting starts at move 13 at the earliest." }));
  parts.push(kv([
    ["Telling moves so far", String(totals.moves), "After the opening, with a real choice, before the game was decided"],
    ["Average loss", totals.avgLoss == null ? "–" : `${fmtCp(totals.avgLoss)} cp`, "Centipawns lost per telling move so far (100 is about a pawn)"],
    ["Engine's top move", fmtPct(totals.topMove), "Share of telling moves so far where the engine's first choice was played"],
  ]));
  parts.push(el("p", { className: "foot", textContent: `Compared with the rating once all ${total} positions are analysed.` }), links(player, false));
  target.setAttribute("aria-label", `${color === "w" ? "White" : "Black"}: ${player.name}`);
  target.replaceChildren(...parts);
}

// ---- the moves ------------------------------------------------------------------------

function evalText(s) {
  if (!s.evalAfter) return "";
  if (s.evalAfter.terminal === "checkmate") return "Checkmate";
  if (s.evalAfter.terminal === "draw") return "Draw";
  return formatEval(s.evalAfter);
}

const WHY_SHORT = { "book move": "book", "opening (moves 1–12)": "moves 1–12", "only legal move": "one legal move", "position already decided": "decided", "no score": "no score" };

function countedCell(s, why) {
  if (why) return el("td", { className: "why", textContent: `no: ${WHY_SHORT[why] || why}`, title: `Not counted: ${why}` });
  if (s.pending) return el("td", { className: "why" });
  return el("td", { className: "why yes", textContent: "yes", title: "A telling move: it counts" });
}

function gradeTag(s, g) {
  const { word, mark } = GRADE[g];
  return el("span", { className: `tag gr gr-${g}`, textContent: mark ? `${mark} ${word}` : word, title: gradeWhy(s, g) });
}

// The player's grades so far, worst first. A grade nobody earned stays grey.
function gradeLine(stats, color) {
  const counts = gradeCounts(stats, color);
  return el("p", {
    className: "grades",
    title: "Each move graded by how much winning chance it gave away: 5 points out of 100 or more is an inaccuracy, 10 a mistake, 15 a blunder. "
      + "Forced moves aren't graded. The grades don't change the level.",
  }, ...GRADES.map((g) => el("span", { className: `tag gr${counts[g] ? ` gr-${g}` : ""}`, textContent: countText(g, counts[g]) })));
}

function moveCell(s, kinds, win) {
  const td = el("td", { className: "mv" }, s.san);
  const g = gradeOf(s);
  if (g) td.append(gradeTag(s, g));
  for (const k of kinds) {
    if (k === "only") {
      td.append(el("span", {
        className: `tag k-only${s.rank === 1 ? "" : " missed"}`,
        textContent: s.rank === 1 ? "Only found" : "Only missed",
        title: `Only one move kept the balance, and it wasn't an obvious one: ${s.rank === 1 ? "found" : "missed"}`,
      }));
    } else if (k === "freeze") {
      td.append(el("span", { className: "tag k-freeze", textContent: "Freeze", title: `${fmtSecs(s.spent)} on this move: ${FREEZE_SECONDS} s or more, and at least 4 times this player's usual time` }));
    } else if (k === "shift" && win && win.fromPly === s.ply) {
      td.append(el("span", { className: "tag k-shift", textContent: "Shift", title: `A sudden lasting improvement starts here (moves ${win.fromMove}–${win.toMove})` }));
    }
  }
  return td;
}

function moveRow(s, anom) {
  const kinds = anom.byPly.get(s.ply) || [];
  const win = kinds.includes("shift") ? anom.windows.find((w) => w.color === s.color && w.plies.includes(s.ply)) : null;
  const why = notCountedWhy(s);
  const cls = [s.color, s.pending && "pending", s.book && "book", why && "off", kinds[0] && `k-${kinds[0]}`].filter(Boolean).join(" ");
  const g = gradeOf(s);
  const rank = s.pending ? "" : s.rank ? String(s.rank) : s.bestSan ? ">3" : "–";
  return el("tr", { className: cls, dataset: { ply: String(s.ply) }, title: win && win.fromPly !== s.ply ? `In the shift window, moves ${win.fromMove}–${win.toMove}` : "" },
    el("td", { className: "n num", textContent: s.color === "w" ? `${s.moveNumber}.` : `${s.moveNumber}…` }),
    moveCell(s, kinds, win),
    el("td", {
      className: `num t${s.first ? " first" : ""}${kinds.includes("freeze") ? " long" : ""}`,
      textContent: s.spent == null ? "" : fmtTime(s.spent),
      title: s.first && s.spent != null ? "Each side's first move: the clock hardly runs for it, so this time means little" : "",
    }),
    el("td", { className: "num", textContent: s.pending ? "" : evalText(s) }),
    el("td", { className: `best${s.rank === 1 ? " match" : ""}`, textContent: s.pending ? "" : s.bestSan || "" }),
    el("td", { className: `num${s.rank === 1 ? " r1" : ""}`, textContent: rank }),
    el("td", { className: `num lost${g && g !== "best" ? ` gr-${g}` : ""}`, textContent: s.pending || s.loss == null ? "" : String(Math.round(s.loss)) }),
    el("td", { className: "num gap", textContent: s.pending || s.forced || s.gap == null ? "" : String(Math.round(s.gap)) }),
    countedCell(s, why));
}

function render() {
  const game = state.game;
  if (!game) return;
  const view = shown();
  const stats = moveStats(game, view.positions, { bookPlies: state.book.plies });
  const total = game.plies.length + 1;
  const complete = isDone(view.positions);
  const assess = {};
  for (const color of ["w", "b"]) {
    assess[color] = complete
      ? { ...assessPlayer({ stats, color, game, key: `${game.id}|${color}`, titles: state.titles || {} }), stats }
      : { patterns: [], timing: timing(stats, color, game) }; // ONLY and FREEZE show as positions come in
  }
  const anom = anomalies(stats, assess);
  for (const [color, id] of [["w", "verdictW"], ["b", "verdictB"]]) {
    if (complete) verdictCard($(id), color, assess[color], anom);
    else pendingCard($(id), color, color === "w" ? game.white : game.black, stats, count(view.positions), total);
  }
  $("moves").tBodies[0].replaceChildren(...stats.map((s) => moveRow(s, anom)));
  if (!$("howto").firstChild) $("howto").replaceChildren(...howto());
  $("rates").textContent = levelRatesText();
  $("basis").textContent = baselineNote(game.timeClass);
  showProgress();
}

// ---- reading this ---------------------------------------------------------------------

function howto() {
  return [
    el("b", { textContent: "Statistics, not proof." }),
    ` Each player is compared with ${basisText()}, on telling moves only: moves after the opening book and after move 12, with more than one legal move, `
    + `played before the game was decided (neither side 90% sure to win). At least ${MIN_MOVES} are needed. `
    + "One game proves nothing: strong players have great games, and a player who is better than their rating will often look unusual. "
    + "If an account worries you, use the Report option on their chess.com profile: chess.com's Fair Play team can see far more than this page.",
  ];
}

$("movesKey").textContent = "One row per move. Counted: whether the move is a telling move, and if not, why not (those rows are dimmed). "
  + "Eval is from White's side. Loss and gap are in centipawns, 100 being about a pawn: loss is how much worse the move was than the engine's best, "
  + "gap how far the best was ahead of the second best. Rank 1 is the engine's first choice; >3 means not one of its top 3. "
  + "The grades go by winning chance instead of centipawns, so a pawn lost in an even game weighs more than one lost in a won game. "
  + "Grades don't change the level.";

// ---- start --------------------------------------------------------------------------

loadBook().catch(() => {});

(async () => {
  const saved = await chrome.storage.sync.get({ username: "", depth: "standard" });
  if (DEPTHS[saved.depth]) $("depth").value = saved.depth;
  const params = new URLSearchParams(location.search);
  const user = params.get("user") || saved.username;
  $("user").value = user;
  if (user) listGames(user, { gameUrl: params.get("game") || "", end: Number(params.get("end")) || 0 });
  else $("user").focus();
})();
