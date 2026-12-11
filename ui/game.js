// Game analysis page: pick one of a player's finished games, run Stockfish over every
// position, and show what each move cost, for both players.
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
import { Engine, ENGINE_ID } from "../engine/uci.js";
import { analyseGame, DEPTHS } from "../engine/analyse.js";
import { analysisKey, getAnalysis, putAnalysis } from "../api/cache.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient();
const engine = new Engine();
const state = { user: "", list: [], game: null, positions: [], key: "", run: null };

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
  await loadSaved();
}

async function loadSaved() {
  const game = state.game;
  const depth = DEPTHS[$("depth").value];
  state.key = analysisKey(game.id, ENGINE_ID, depth);
  const saved = await getAnalysis(state.key).catch(() => null);
  if (state.game !== game) return;
  state.positions = saved ? saved.positions : [];
  state.savedComplete = !!(saved && saved.complete);
  render();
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
    if (state.game === game) state.savedComplete = true;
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

function totalsCard(target, color, player, totals) {
  target.replaceChildren(
    el("h3", {}, el("span", { className: `dot ${color}` }), player.name),
    el("dl", {},
      el("dt", { textContent: "Moves with a choice" }), el("dd", { textContent: String(totals.moves) }),
      el("dt", { textContent: "Engine's top move" }), el("dd", { textContent: fmtPct(totals.topMove) }),
      el("dt", { textContent: "In engine's top 3" }), el("dd", { textContent: fmtPct(totals.top3) }),
      el("dt", { textContent: "Average loss (centipawns)" }), el("dd", { textContent: fmtCp(totals.avgLoss) }),
      el("dt", { textContent: "Median time per move" }), el("dd", { textContent: fmtTime(totals.medianTime) })));
}

function evalText(s) {
  if (!s.evalAfter) return "";
  if (s.evalAfter.terminal === "checkmate") return "Checkmate";
  if (s.evalAfter.terminal === "draw") return "Draw";
  return formatEval(s.evalAfter);
}

function render() {
  const game = state.game;
  if (!game) return;
  const stats = moveStats(game, state.positions);
  totalsCard($("totalsW"), "w", game.white, sideTotals(stats, "w"));
  totalsCard($("totalsB"), "b", game.black, sideTotals(stats, "b"));

  $("moves").tBodies[0].replaceChildren(...stats.map((s) => {
    const lossClass = s.loss == null ? "" : s.loss >= 300 ? "bad" : s.loss >= 100 ? "meh" : "";
    const gapText = s.pending ? "" : s.forced ? "forced" : s.gap == null ? "" : String(Math.round(s.gap));
    return el("tr", { className: `${s.color}${s.pending ? " pending" : ""}`, dataset: { ply: String(s.ply) } },
      el("td", { className: "n", textContent: s.color === "w" ? `${s.moveNumber}.` : `${s.moveNumber}…` }),
      el("td", { className: "mv", textContent: s.san }),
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

(async () => {
  const saved = await chrome.storage.sync.get({ username: "", depth: "standard" });
  if (DEPTHS[saved.depth]) $("depth").value = saved.depth;
  const params = new URLSearchParams(location.search);
  const user = params.get("user") || saved.username;
  $("user").value = user;
  if (user) listGames(user, { gameUrl: params.get("game") || "", end: Number(params.get("end")) || 0 });
  else $("user").focus();
})();
