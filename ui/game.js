// Game analysis page: pick one of a player's finished games, run Stockfish over every
// position, show what each move cost, and once every position is done, compare each
// player's numbers with what's typical for their rating.
//
// The engine lives in this tab only. A live game anywhere on chess.com kills it at
// once (lock.onChange below); the analysis resumes from the same position afterwards.

import * as api from "../api/chesscom.js";
import { LockClient } from "../shared/lock-client.js";
import { describeLock } from "../shared/lock-core.js";
import { pickArchives, monthOf } from "../shared/bans-core.js";
import { parseGame, positionsOf } from "../forensics/pgn.js";
import { moveStats, sideTotals } from "../forensics/moves.js";
import { formatEval } from "../forensics/evals.js";
import { bookInfo, load as loadBook } from "../forensics/book.js";
import { assessPlayer, LEVELS, MIN_MOVES } from "../forensics/score.js";
import { longThinkLimit } from "../forensics/timing.js";
import { loadSamples, learnFrom } from "../api/baseline-store.js";
import { Engine, ENGINE_ID } from "../engine/uci.js";
import { analyseGame, DEPTHS } from "../engine/analyse.js";
import { analysisKey, getAnalysis, putAnalysis } from "../api/cache.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient();
const engine = new Engine();
const NO_BOOK = { plies: 0, opening: "" };
const state = { user: "", list: [], game: null, book: NO_BOOK, positions: [], key: "", run: null, samples: {} };

// ---- the killswitch -------------------------------------------------------------

lock.onChange((l) => {
  if (l.locked) engine.kill();
  $("lock").hidden = !l.locked || !!l.pending;
  $("lockText").textContent = describeLock(l);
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

// ---- picking a game -------------------------------------------------------------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "dataset") Object.assign(node.dataset, v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  for (const child of children) node.append(child);
  return node;
}

const RESULT_MARK = { win: "W", loss: "L", draw: "½" };
function resultFor(json, user) {
  const me = [json.white, json.black].find((s) => s && String(s.username).toLowerCase() === user.toLowerCase());
  if (!me) return null;
  if (me.result === "win") return "win";
  return ["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"].includes(me.result) ? "draw" : "loss";
}

function describeTc(json) {
  const tc = String(json.time_control || "");
  const m = tc.match(/^(\d+)(?:\+(\d+))?$/);
  if (m) {
    const base = Number(m[1]);
    const mins = base >= 60 ? `${base / 60}` : `${base}s`;
    return m[2] ? `${mins}+${m[2]}` : base >= 60 ? `${mins} min` : mins;
  }
  return json.time_class === "daily" ? "daily" : tc;
}

const dayOf = (sec) => (sec ? new Date(sec * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");

function showList(user, games, selectedUrl) {
  $("games").replaceChildren(...games.map((g) => {
    const opp = [g.white, g.black].find((s) => s && String(s.username).toLowerCase() !== user.toLowerCase()) || g.black;
    const res = resultFor(g, user);
    const button = el("button", { type: "button", "aria-current": g.url === selectedUrl ? "true" : "false" },
      el("span", { className: `res ${res || ""}`, textContent: RESULT_MARK[res] || "·" }),
      el("span", { className: "opp", textContent: `vs ${opp.username}${opp.rating ? ` (${opp.rating})` : ""}` }),
      el("span", { className: "info", textContent: `${g.time_class || ""} ${describeTc(g)} · ${dayOf(g.end_time)}${g.rated === false ? " · unrated" : ""}` }));
    button.addEventListener("click", () => selectGame(g));
    return el("li", {}, button);
  }));
}

async function listGames(user, { gameUrl = "", end = 0 } = {}) {
  if (!api.validUsername(user)) {
    $("pickStatus").textContent = "That doesn't look like a chess.com username.";
    return;
  }
  state.user = user;
  await chrome.storage.sync.set({ username: user });
  $("pickStatus").textContent = lock.locked ? "Waiting for the live game to end…" : "Loading games…";
  try {
    await lock.waitUnlocked();
    $("pickStatus").textContent = "Loading games…";
    const archives = await api.archives(user);
    if (archives === null) {
      $("pickStatus").textContent = `chess.com has no player named “${user}”.`;
      return;
    }
    // The two latest months, plus the month of a game we were sent to (and the one after,
    // in case it ended right at a month boundary).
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
    for (const url of urls) all.push(...(await api.monthGames(url)));
    const games = all
      .filter((g) => g && g.pgn && (g.rules || "chess") === "chess")
      .sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
    const shown = games.slice(0, 60);
    const target = gameUrl ? games.find((g) => g.url === gameUrl) : null;
    if (target && !shown.includes(target)) shown.unshift(target);
    state.list = shown;
    $("pickStatus").textContent = shown.length ? `${shown.length} finished games, newest first.` : "No finished standard games in the last two months.";
    showList(user, shown, target && target.url);
    if (target) selectGame(target);
    else if (gameUrl) showError("That game wasn't found in the player's archives.");
  } catch (err) {
    $("pickStatus").textContent = err.message || String(err);
  }
}

$("pick").addEventListener("submit", (e) => {
  e.preventDefault();
  listGames($("user").value.trim());
});

// ---- one game -------------------------------------------------------------------

function showError(text) {
  $("error").hidden = !text;
  $("error").textContent = text || "";
}

function stopRun() {
  if (state.run) state.run.controller.abort(new DOMException("Stopped", "AbortError"));
  engine.kill();
}

async function selectGame(json) {
  stopRun();
  showError(null);
  let game;
  try {
    game = parseGame(json);
  } catch (err) {
    $("game").hidden = true;
    $("empty").hidden = true;
    showError(err.message);
    return;
  }
  state.game = game;
  state.book = NO_BOOK;
  state.positions = [];
  for (const b of $("games").querySelectorAll("button")) b.setAttribute("aria-current", "false");
  const index = state.list.indexOf(json);
  if (index >= 0) $("games").children[index].firstChild.setAttribute("aria-current", "true");

  $("empty").hidden = true;
  $("game").hidden = false;
  $("whiteName").textContent = `${game.white.name}${game.white.rating ? ` (${game.white.rating})` : ""}`;
  $("blackName").textContent = `${game.black.name}${game.black.rating ? ` (${game.black.rating})` : ""}`;
  const meta = [game.result.replace("1/2-1/2", "½-½"), game.termination, `${game.timeClass} ${describeTc(json)}`.trim(), dayOf(game.end), game.rated ? "rated" : "unrated"].filter(Boolean);
  $("meta").replaceChildren(meta.join(" · "));
  if (game.url) $("meta").append(" · ", el("a", { href: game.url, target: "_blank", rel: "noopener noreferrer", textContent: "Open on chess.com" }));
  const book = await bookInfo(game).catch(() => NO_BOOK);
  if (state.game !== game) return;
  state.book = book;
  $("opening").textContent = book.opening
    ? `${book.opening}. The first ${book.plies} ${book.plies === 1 ? "move is" : "half-moves are"} known theory and left out of every number.`
    : "No known opening line: every move counts.";
  await loadSaved();
}

async function loadSaved() {
  const game = state.game;
  const depth = DEPTHS[$("depth").value];
  state.key = analysisKey(game.id, ENGINE_ID, depth);
  const saved = await getAnalysis(state.key).catch(() => null);
  if (state.game !== game) return;
  state.positions = saved ? saved.positions : [];
  state.samples = await loadSamples().catch(() => ({}));
  if (state.game !== game) return;
  if (isComplete() && !state.samples[`${game.id}|w`] && !state.samples[`${game.id}|b`]) await learn(game);
  render();
}

function isComplete() {
  return !!state.game && state.positions.filter(Boolean).length >= state.game.plies.length + 1;
}

// A fully analysed game becomes part of this computer's picture of each rating.
async function learn(game) {
  try {
    const samples = await learnFrom(game, moveStats(game, state.positions, { bookPlies: state.book.plies }));
    if (state.game === game) state.samples = samples;
  } catch {
    // Storage full or unavailable: the comparison still works with what's there.
  }
}

$("depth").addEventListener("change", async () => {
  await chrome.storage.sync.set({ depth: $("depth").value });
  if (!state.game) return;
  stopRun();
  await loadSaved();
});

$("go").addEventListener("click", () => analyse());
$("stop").addEventListener("click", () => stopRun());

async function analyse() {
  const game = state.game;
  if (!game || state.run) return;
  const depth = DEPTHS[$("depth").value];
  const key = state.key;
  const positions = state.positions;
  const fens = positionsOf(game);
  const run = { controller: new AbortController() };
  state.run = run;
  setRunning(true);
  let unsaved = 0;
  try {
    await analyseGame(fens, {
      engine,
      lock,
      depth,
      signal: run.controller.signal,
      results: positions,
      onPosition: () => {
        if (++unsaved >= 8) {
          unsaved = 0;
          putAnalysis({ key, positions, complete: false }).catch(() => {});
        }
        if (state.game === game) render();
      },
    });
    await putAnalysis({ key, positions, complete: true });
    if (state.game === game) await learn(game);
  } catch (err) {
    putAnalysis({ key, positions, complete: false }).catch(() => {});
    if (!run.controller.signal.aborted) showError(err.message || String(err));
  } finally {
    engine.kill(); // nothing left to search: free the worker
    if (state.run === run) state.run = null;
    setRunning(false);
    if (state.game === game) render();
  }
}

function setRunning(running) {
  $("go").hidden = running;
  $("stop").hidden = !running;
  $("depth").disabled = running;
}

// ---- drawing ----------------------------------------------------------------------

function showProgress() {
  const game = state.game;
  if (!game) return;
  const total = game.plies.length + 1;
  const done = state.positions.filter(Boolean).length;
  $("bar").style.width = `${Math.round((done / total) * 100)}%`;
  let text;
  if (done >= total) text = state.run ? "Finishing…" : `Analysed all ${total} positions.`;
  else if (state.run && lock.locked) text = `Paused at position ${done + 1} of ${total}: a live game is on screen.`;
  else if (state.run) text = `Position ${done + 1} of ${total}…`;
  else text = done ? `${done} of ${total} positions analysed. Press Analyse to finish.` : `${total} positions to analyse.`;
  $("progressText").textContent = text;
  $("go").textContent = done && done < total ? "Continue" : done >= total ? "Analysed" : "Analyse";
  $("go").disabled = done >= total;
  $("engineState").textContent = engine.running ? "Engine running" : "";
}

const fmtPct = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
const fmtCp = (x) => (x == null ? "–" : `${Math.round(x)}`);
const fmtTime = (x) => (x == null ? "–" : `${x.toFixed(1)} s`);
const fmtSecs = (x) => (x == null ? "–" : x >= 10 ? `${Math.round(x)} s` : `${x.toFixed(1)} s`);

function chance(p) {
  return p <= 0.001 ? "under 1 in 1,000" : `about 1 in ${Math.round(1 / p)}`;
}

function cardHead(color, player, level, z) {
  const badge = el("span", { className: `level ${level || ""}`, textContent: level ? LEVELS[level] : "Not finished" });
  if (z !== null && z !== undefined) badge.title = `Combined score: ${z.toFixed(1)} standard deviations from typical`;
  return el("h3", {},
    el("span", { className: `dot ${color}` }),
    `${player.name}${player.rating ? ` (${player.rating})` : ""}`,
    el("a", { href: `https://www.chess.com/member/${encodeURIComponent(player.name)}`, target: "_blank", rel: "noopener noreferrer", textContent: "profile" }),
    badge);
}

function rawList(rows) {
  const dl = el("dl", { className: "raw" });
  for (const [label, value, title] of rows) dl.append(el("dt", { textContent: label, title: title || "" }), el("dd", { textContent: value }));
  return dl;
}

// While the engine is still going: the numbers so far, nothing compared.
function partialCard(target, color, player, totals) {
  target.replaceChildren(
    cardHead(color, player, null),
    rawList([
      ["Telling moves so far", String(totals.moves), "After the opening, with a real choice, before the game was decided"],
      ["Engine's top move", fmtPct(totals.topMove)],
      ["Average loss (centipawns)", fmtCp(totals.avgLoss)],
    ]),
    el("p", { className: "foot", textContent: "Finish the analysis to compare these with the player's rating." }));
}

const SIGNALS = {
  loss: {
    label: "Average loss",
    title: "Centipawns lost per telling move, compared with the engine's best move. Lower is more engine-like.",
    value: (s) => `${Math.round(s.value)} cp`,
    typical: (s) => `${Math.round(s.expected)} ± ${Math.round(s.sd)}`,
  },
  top: {
    label: "Engine's top move",
    title: "Share of telling moves where the player chose the engine's first choice.",
    value: (s) => fmtPct(s.value),
    typical: (s) => `${fmtPct(s.expected)} ± ${Math.round(s.sd * 100)}`,
  },
  only: {
    label: "Only moves found",
    title: "Positions where only one move kept the balance, and it wasn't an obvious one (out of check, or a recapture).",
    value: (s) => `${s.found} of ${s.faced}`,
    typical: (s) => `${fmtPct(s.expected)} ± ${Math.round(s.sd * 100)}`,
  },
};

function patternText(p) {
  if (p.id === "pause-then-shift" || p.id === "shift") {
    const lead = p.id === "pause-then-shift"
      ? `After a ${fmtSecs(p.pause.spent)} think on move ${p.pause.moveNumber}, in a worse position (${Math.round(p.pause.winBefore)}% win chance), the play changed. `
      : "The play changed partway through. ";
    return `${lead}From move ${p.fromMove} on: ${Math.round(p.after)} cp lost per move over ${p.movesAfter} telling moves, against ${Math.round(p.before)} before. A change this clear turns up by chance ${chance(p.p)}.`;
  }
  if (p.id === "flat-time") {
    return `Found ${p.found} of ${p.hard} hard only-moves at a steady ${fmtSecs(p.medianFound)} each, no slower than easy moves (${fmtSecs(p.medianEasy)}). Most players slow down for these and miss more of them.`;
  }
  return "";
}

function verdictCard(target, color, a, game) {
  const parts = [cardHead(color, a.player, a.level, a.z)];
  if (a.signals.length) {
    const typicalHead = `Typical at ${a.player.rating}`;
    parts.push(el("table", { className: "signals" },
      el("thead", {}, el("tr", {},
        el("th", {}), el("th", { textContent: "This game" }), el("th", { textContent: typicalHead, title: `For ${game.timeClass || "this time control"} games at this rating, ± one standard deviation` }),
        el("th", { textContent: "vs typical", title: "Standard deviations more engine-like than typical (positive) or less (negative)" }))),
      el("tbody", {}, ...a.signals.map((s) => {
        const def = SIGNALS[s.id];
        return el("tr", {},
          el("td", { textContent: def.label, title: def.title }),
          el("td", { className: s.z >= 2 ? "hi" : "", textContent: def.value(s) }),
          el("td", { textContent: def.typical(s) }),
          el("td", { className: s.z >= 2 ? "hi" : "", textContent: `${s.z >= 0 ? "+" : "−"}${Math.abs(s.z).toFixed(1)} SD` }));
      }))));
    const rows = [["Telling moves", String(a.moves), "After the opening, with a real choice, before the game was decided"]];
    const t = a.timing;
    if (t && t.calmMoves) {
      rows.push(["Median time, easy moves", fmtSecs(t.medianEasy)]);
      if (t.hard) rows.push(["Hard only-moves found", `${t.found} of ${t.hard}${t.found ? `, median ${fmtSecs(t.medianFound)}` : ""}`]);
      rows.push([`Long thinks (${fmtSecs(t.limit)}+)`, String(t.longThinks.length)]);
    }
    parts.push(rawList(rows));
  }
  const items = [
    ...a.patterns.map((p) => el("li", { className: "pattern", textContent: patternText(p) })),
    ...a.notes.map((n) => el("li", { className: "note", textContent: n })),
  ];
  if (items.length) parts.push(el("ul", {}, ...items));
  if (a.signals.length) {
    const g = a.expected.games;
    parts.push(el("p", {
      className: "foot",
      textContent: g
        ? `Typical values blend FishFryer's starting estimates with ${g} game${g === 1 ? "" : "s"} at this rating analysed on this computer.`
        : "Typical values are FishFryer's rough starting estimates: no games at this rating have been analysed on this computer yet.",
    }));
  }
  target.replaceChildren(...parts);
}

function evalText(s) {
  if (!s.evalAfter) return "";
  if (s.evalAfter.terminal === "checkmate") return "Checkmate";
  if (s.evalAfter.terminal === "draw") return "Draw";
  return formatEval(s.evalAfter);
}

// Moves that took far longer than the player's usual (live games only).
function longThinkPlies(game, stats) {
  const out = new Set();
  if (!game.timeControl || game.timeControl.kind !== "live") return out;
  for (const color of ["w", "b"]) {
    const mine = stats.filter((s) => s.color === color && !s.book && !s.first && s.spent !== null);
    const limit = longThinkLimit(mine.map((s) => s.spent));
    for (const s of mine) if (s.spent >= limit) out.add(s.ply);
  }
  return out;
}

function moveCell(s, long) {
  const td = el("td", { className: "mv" }, s.san);
  if (s.book) td.append(el("span", { className: "tag book", textContent: "book", title: "Known opening theory: left out of every number" }));
  else if (!s.pending && s.onlyMove && !s.obvious && !s.forced) {
    td.append(el("span", {
      className: `tag only${s.rank === 1 ? " found" : ""}`,
      textContent: s.rank === 1 ? "only move" : "missed only move",
      title: "Only one move kept the position, and it wasn't an obvious one",
    }));
  }
  if (long) td.append(el("span", { className: "tag think", textContent: "long think", title: "Far longer than this player's usual time per move" }));
  return td;
}

function render() {
  const game = state.game;
  if (!game) return;
  const stats = moveStats(game, state.positions, { bookPlies: state.book.plies });
  const complete = isComplete();
  for (const [color, id] of [["w", "verdictW"], ["b", "verdictB"]]) {
    const player = color === "w" ? game.white : game.black;
    if (complete) verdictCard($(id), color, assessPlayer({ stats, color, game, samples: state.samples, key: `${game.id}|${color}` }), game);
    else partialCard($(id), color, player, sideTotals(stats, color));
  }

  const long = longThinkPlies(game, stats);
  $("moves").tBodies[0].replaceChildren(...stats.map((s) => {
    const lossClass = s.loss == null ? "" : s.loss >= 300 ? "bad" : s.loss >= 100 ? "meh" : "";
    const gapText = s.pending ? "" : s.forced ? "forced" : s.gap == null ? "" : String(Math.round(s.gap));
    return el("tr", { className: `${s.color}${s.pending ? " pending" : ""}${s.book ? " book" : ""}`, dataset: { ply: String(s.ply) } },
      el("td", { className: "n", textContent: s.color === "w" ? `${s.moveNumber}.` : `${s.moveNumber}…` }),
      moveCell(s, long.has(s.ply)),
      el("td", { className: "num t", textContent: s.spent == null ? "" : fmtTime(s.spent) }),
      el("td", { className: "num", textContent: s.pending ? "" : evalText(s) }),
      el("td", { className: s.rank === 1 ? "match" : "", textContent: s.pending ? "" : s.bestSan }),
      el("td", { className: "num", textContent: s.pending ? "" : s.rank ? String(s.rank) : "–" }),
      el("td", { className: `num ${lossClass}`, textContent: s.pending || s.loss == null ? "" : String(Math.round(s.loss)) }),
      el("td", { className: `num${s.forced ? " dim" : ""}`, textContent: gapText }));
  }));
  showProgress();
}

// ---- start --------------------------------------------------------------------------

$("howto").textContent = "How to read this: each player is compared with what's typical at their rating, using only telling moves "
  + `(after the opening, with a real choice, before the game was decided; at least ${MIN_MOVES} are needed). `
  + "In FishFryer's simulations of honest players, “unusual” came up in about 1 game in 40 and “very unusual” in about 1 in 1,000, "
  + "but real players vary more than simulations, and the typical values are rough estimates that improve as you analyse more games. "
  + "One game is never proof. If an account worries you, use the Report button on their chess.com profile: chess.com's Fair Play team can see far more than this page.";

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
