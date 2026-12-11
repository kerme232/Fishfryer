// Player overview: every game analysed on this computer for one player, each compared
// with their rating, the same pooled across games, and charts for one game at a time.
//
// It reads saved analyses only; the one thing it asks chess.com for is the account's
// status. While a live game is on screen it shows nothing at all.

import * as api from "../api/chesscom.js";
import { LockClient } from "../shared/lock-client.js";
import { describeLock } from "../shared/lock-core.js";
import { classifyStatus, statusFresh, pruneStatusCache } from "../shared/bans-core.js";
import { analysesFor, analysedPlayers } from "../api/cache.js";
import { loadSamples } from "../api/baseline-store.js";
import { parseGame } from "../forensics/pgn.js";
import { moveStats, telling } from "../forensics/moves.js";
import { bookInfo } from "../forensics/book.js";
import { assessPlayer, assessAcross, MIN_MOVES } from "../forensics/score.js";
import { timeGroups } from "../forensics/timing.js";
import { lossChart, timeChart } from "./charts.js";
import { el, describeTc, dayOf, fmtPct, rawList, levelBadge, patternText, signalsTable } from "./verdict.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient();
const state = { user: "", self: "", rows: [], selected: null };

// ---- the killswitch: nothing is shown while a live game is on screen -------------------------

lock.onChange((l) => {
  $("content").hidden = l.locked;
  $("lock").hidden = !l.locked || !!l.pending;
  $("lockText").textContent = describeLock(l);
});

// ---- the list of players ----------------------------------------------------------------------

async function showPlayers() {
  const players = await analysedPlayers().catch(() => []);
  $("players").hidden = false;
  if (!players.length) {
    $("status").replaceChildren("No games have been analysed on this computer yet. ",
      el("a", { href: "game.html", textContent: "Analyse a finished game" }), " first.");
    return;
  }
  $("status").textContent = "Pick a player, or type any username above.";
  $("playerList").replaceChildren(...players.map((p) => el("li", {},
    el("a", { href: `?${new URLSearchParams({ user: p.name })}` },
      el("span", { textContent: p.name }),
      el("span", { className: "count", textContent: `${p.games} game${p.games === 1 ? "" : "s"}` })))));
}

// ---- one player ---------------------------------------------------------------------------------

const outcome = (game, color) => (game.result === "1/2-1/2" ? "draw" : (game.result === "1-0") === (color === "w") ? "win" : "loss");
const OUTCOME_TEXT = { win: "Won", loss: "Lost", draw: "Draw" };

async function showPlayer(user, focusId) {
  $("status").textContent = "Loading…";
  const entries = await analysesFor(user).catch(() => []);
  if (!entries.length) {
    $("status").replaceChildren(`No fully analysed games for “${user}” on this computer yet. `,
      el("a", { href: `game.html?${new URLSearchParams({ user })}`, textContent: "Analyse one of their games" }), ".");
    return;
  }
  const samples = await loadSamples().catch(() => ({}));
  const rows = [];
  for (const entry of entries) {
    let game;
    try {
      game = parseGame(entry.analysis.game);
    } catch {
      continue;
    }
    const color = String(game.white.name).toLowerCase() === user.toLowerCase() ? "w" : "b";
    const book = await bookInfo(game).catch(() => ({ plies: 0, opening: "" }));
    const stats = moveStats(game, entry.analysis.positions, { bookPlies: book.plies });
    const a = assessPlayer({ stats, color, game, samples, key: `${game.id}|${color}` });
    rows.push({ json: entry.analysis.game, game, color, book, stats, a, depth: entry.depth });
  }
  if (!rows.length) {
    $("status").textContent = "The saved games couldn't be read.";
    return;
  }
  state.rows = rows;
  const me = (r) => (r.color === "w" ? r.game.white : r.game.black);
  const name = me(rows[0]).name;
  $("status").textContent = "";
  $("overview").hidden = false;
  $("name").textContent = name;
  $("profile").href = `https://www.chess.com/member/${encodeURIComponent(name)}`;
  document.title = `FishFryer · ${name}`;

  summaryCard(assessAcross(rows.map((r) => r.a)), rows);
  gamesTable(rows);
  showDetail(rows.find((r) => r.game.id === focusId) || rows[0]);
  showNext(name, null);
  accountStatus(name).then((s) => {
    $("account").textContent = STATUS_TEXT[s] || "";
    $("account").className = s === "fair_play" || s === "closed" ? "closed" : "muted";
    showNext(name, s);
  }, () => {
    $("account").textContent = "Couldn't check the account's status on chess.com.";
  });
}

function summaryCard(across, rows) {
  const k = rows.length;
  const parts = [el("h3", {}, `Across ${k} analysed game${k === 1 ? "" : "s"}`, levelBadge(across.level, across.z))];
  if (across.signals.length) {
    parts.push(signalsTable(across.signals, [
      across.games === 1 ? "This game" : "These games",
      "Typical",
      "Each game's typical value for the player's rating and time control at the time, weighted by its moves, ± one standard deviation",
    ]));
  }
  const flagged = rows.filter((r) => r.a.level === "unusual" || r.a.level === "very-unusual").length;
  parts.push(rawList([
    ["Games compared", `${across.games} of ${k}`, `Games with at least ${MIN_MOVES} telling moves`],
    ["Telling moves", String(across.moves), "After the opening, with a real choice, before the game was decided"],
    ["Games unusual or very unusual on their own", `${flagged} of ${across.games}`, "For an honest player, about 1 game in 40 comes out unusual or very unusual"],
  ]));

  const items = [];
  const shifts = (across.patterns.shift || 0) + (across.patterns["pause-then-shift"] || 0);
  if (shifts) {
    const paused = across.patterns["pause-then-shift"] || 0;
    items.push(el("li", { className: "pattern", textContent: `A sudden lasting improvement in ${shifts} of ${k} games${paused ? `, ${paused} of them right after a long think in a worse position` : ""}.` }));
  }
  if (across.patterns["flat-time"]) {
    items.push(el("li", { className: "pattern", textContent: `Hard only-moves found at a flat, steady pace in ${across.patterns["flat-time"]} of ${k} games.` }));
  }
  if (across.skipped) {
    items.push(el("li", { className: "note", textContent: `${across.skipped} game${across.skipped === 1 ? " has" : "s have"} fewer than ${MIN_MOVES} telling moves for this player and ${across.skipped === 1 ? "isn't" : "aren't"} counted.` }));
  }
  if (items.length) parts.push(el("ul", {}, ...items));
  parts.push(el("p", {
    className: "foot",
    textContent: "More games make chance matter less, but not how strong the player really is compared with their rating: "
      + "a fast improver or a new account plays above their rating in every game. FishFryer allows for that, "
      + "so many games of a strong but honest player don't add up to “very unusual” on their own.",
  }));
  $("summary").replaceChildren(...parts);
}

function gamesTable(rows) {
  $("games").tBodies[0].replaceChildren(...rows.map((r) => {
    const opp = r.color === "w" ? r.game.black : r.game.white;
    const res = outcome(r.game, r.color);
    const loss = r.a.signals.find((s) => s.id === "loss");
    const top = r.a.signals.find((s) => s.id === "top");
    const pick = el("button", { type: "button", className: "pickgame", textContent: dayOf(r.game.end) || "—" });
    const tr = el("tr", { dataset: { id: r.game.id } },
      el("td", {}, pick),
      el("td", {}, el("span", { className: `dot ${r.color}`, title: r.color === "w" ? "Played White" : "Played Black" }), " ", `${opp.name}${opp.rating ? ` (${opp.rating})` : ""}`),
      el("td", { textContent: `${r.game.timeClass} ${describeTc(r.json)}`.trim() }),
      el("td", { className: `res ${res}`, textContent: OUTCOME_TEXT[res] }),
      el("td", { className: "num", textContent: String(r.a.moves) }),
      el("td", { className: "num" }, loss ? `${Math.round(loss.value)} ` : "–", ...(loss ? [el("span", { className: "typ", textContent: `(${Math.round(loss.expected)})` })] : [])),
      el("td", { className: "num" }, top ? `${fmtPct(top.value)} ` : "–", ...(top ? [el("span", { className: "typ", textContent: `(${fmtPct(top.expected)})` })] : [])),
      el("td", {}, levelBadge(r.a.level, r.a.z)));
    tr.addEventListener("click", () => showDetail(r));
    return tr;
  }));
}

// ---- one game, with charts ------------------------------------------------------------------------

function showDetail(row) {
  state.selected = row;
  for (const tr of $("games").tBodies[0].rows) tr.setAttribute("aria-current", tr.dataset.id === row.game.id ? "true" : "false");
  const url = new URL(location.href);
  url.searchParams.set("game", row.game.id);
  history.replaceState(null, "", url);

  const { game, json, color, stats, a, book } = row;
  const me = color === "w" ? game.white : game.black;
  const opp = color === "w" ? game.black : game.white;
  $("detail").hidden = false;
  $("detailTitle").textContent = `vs ${opp.name}${opp.rating ? ` (${opp.rating})` : ""} · ${dayOf(game.end)}`;
  const res = outcome(game, color);
  $("detailMeta").replaceChildren([
    `${me.name} played ${color === "w" ? "White" : "Black"}${me.rating ? ` (${me.rating})` : ""}`,
    OUTCOME_TEXT[res],
    `${game.timeClass} ${describeTc(json)}`.trim(),
    book.opening || "no known opening",
    `analysed at depth ${row.depth}`,
  ].join(" · "), " · ",
  el("a", { href: `game.html?${new URLSearchParams({ user: me.name, game: game.url || "", end: String(game.end || "") })}`, textContent: "move-by-move analysis" }),
  ...(game.url ? [" · ", el("a", { href: game.url, target: "_blank", rel: "noopener noreferrer", textContent: "the game on chess.com" })] : []));

  // Centipawns lost.
  const counted = new Set(telling(stats, color));
  const mine = stats.filter((s) => s.color === color);
  const moves = mine.map((s) => ({
    moveNumber: s.moveNumber,
    label: color === "w" ? `${s.moveNumber}.` : `${s.moveNumber}…`,
    san: s.san,
    loss: s.pending ? null : s.loss,
    counted: counted.has(s),
    why: s.book ? "book move" : s.forced ? "only legal move" : !s.contested ? "position already decided" : "no score",
    best: s.bestSan,
    spent: s.spent,
  }));
  const lossSignal = a.signals.find((s) => s.id === "loss");
  const refs = lossSignal ? [{ name: `Typical at ${me.rating}`, value: lossSignal.expected }, { name: "This game", value: lossSignal.value }] : [];
  const shift = a.patterns.find((p) => p.id === "shift" || p.id === "pause-then-shift");
  const change = shift ? moves.findIndex((m) => m.moveNumber === shift.fromMove) : null;
  const lossHost = el("div");
  $("lossChart").replaceChildren(lossHost);
  lossChart(lossHost, {
    moves,
    refs,
    change,
    title: `Centipawns ${me.name} lost on each move.${lossSignal ? ` Average over telling moves ${Math.round(lossSignal.value)}, typical ${Math.round(lossSignal.expected)}.` : ""}`
      + (shift ? ` ${patternText(shift)}` : ""),
  });
  $("lossTable").replaceChildren(
    el("thead", {}, el("tr", {}, ...["Move", "Played", "Engine's best", "Lost (cp)", "Counted", "Time"].map((h) => el("th", { textContent: h })))),
    el("tbody", {}, ...moves.map((m) => el("tr", {},
      el("td", { textContent: m.label }), el("td", { textContent: m.san }), el("td", { textContent: m.best || "" }),
      el("td", { className: "num", textContent: m.loss === null ? "" : String(Math.round(m.loss)) }),
      el("td", { textContent: m.counted ? "yes" : `no: ${m.why}` }),
      el("td", { className: "num", textContent: m.spent === null || m.spent === undefined ? "" : `${m.spent.toFixed(1)} s` })))));

  // Time vs difficulty.
  const groups = timeGroups(stats, color, game);
  $("timeBlock").hidden = !groups;
  $("noTime").hidden = !!groups;
  if (groups) {
    const toMoves = (list) => list.map((s) => ({ label: color === "w" ? `${s.moveNumber}.` : `${s.moveNumber}…`, san: s.san, spent: s.spent }));
    const rowsData = [
      { label: "Easy moves", moves: toMoves(groups.easy) },
      { label: "Sharp moves", moves: toMoves(groups.sharp) },
      { label: "Hard only-moves, found", moves: toMoves(groups.found) },
      { label: "Hard only-moves, missed", moves: toMoves(groups.missed) },
    ];
    const timeHost = el("div");
    $("timeChart").replaceChildren(timeHost);
    timeChart(timeHost, { rows: rowsData, title: `Seconds ${me.name} spent per move, grouped by how hard the move was.` });
    $("timeTable").replaceChildren(
      el("thead", {}, el("tr", {}, ...["Kind of move", "Move", "Time"].map((h) => el("th", { textContent: h })))),
      el("tbody", {}, ...rowsData.flatMap((r) => r.moves.map((m) => el("tr", {},
        el("td", { textContent: r.label }), el("td", { textContent: `${m.label} ${m.san}` }), el("td", { className: "num", textContent: `${m.spent.toFixed(1)} s` }))))));
  }
}

// ---- what next ------------------------------------------------------------------------------------

const STATUS_TEXT = {
  active: "chess.com lists this account as open.",
  fair_play: "chess.com has closed this account for fair-play violations.",
  closed: "chess.com has closed this account, for a reason other than fair play (which isn't necessarily cheating).",
  missing: "chess.com no longer lists this account.",
};

async function accountStatus(name) {
  const key = name.toLowerCase();
  const cached = ((await chrome.storage.local.get("statusCache")).statusCache || {})[key];
  if (statusFresh(cached)) return cached.s;
  await lock.waitUnlocked();
  const s = classifyStatus(await api.player(name));
  const cache = pruneStatusCache((await chrome.storage.local.get("statusCache")).statusCache);
  cache[key] = { s, t: Date.now() };
  await chrome.storage.local.set({ statusCache: cache });
  return s;
}

function showNext(name, status) {
  const profile = `https://www.chess.com/member/${encodeURIComponent(name)}`;
  if (state.self && name.toLowerCase() === state.self.toLowerCase()) {
    $("next").replaceChildren(
      el("h2", { textContent: "These are your own games" }),
      el("p", { textContent: "FishFryer measures your games exactly like anyone else's. It never suggests how to change the numbers." }));
    return;
  }
  if (status === "fair_play") {
    $("next").replaceChildren(
      el("h2", { textContent: "Already dealt with" }),
      el("p", { textContent: "chess.com has already closed this account for fair-play violations. There's nothing left to report." }));
    return;
  }
  $("next").replaceChildren(
    el("h2", { textContent: "If you think this account is cheating" }),
    el("p", { textContent: "FishFryer never reports anyone, and has nothing to export or share. Numbers like these are a reason to look closer, not proof." }),
    el("p", { textContent: "Use the Report option on the player's chess.com profile. chess.com's Fair Play team can see far more than any extension and decides in private. Please don't accuse anyone publicly: chess.com's rules don't allow it." }),
    el("a", { className: "button", href: profile, target: "_blank", rel: "noopener noreferrer", textContent: `Open ${name}'s chess.com profile` }));
}

// ---- start ------------------------------------------------------------------------------------------

$("howto").textContent = "How to read this: each game counts only the player's telling moves "
  + `(after the opening, with a real choice, before the game was decided; at least ${MIN_MOVES} per game). `
  + "In FishFryer's simulations of honest players, about 1 in 40 came out “unusual” and about 1 in 1,000 “very unusual”, "
  + "whether over 1, 5 or 15 games; honest players who were really 400 points stronger than their rating came out “unusual” 3 to 5% of the time. "
  + "Real players vary more than simulations, and the typical values for each rating are rough estimates that improve as you analyse more games. "
  + "Occasional engine use barely shows: using an engine on 20% of moves came out unusual in about a third of 15-game samples.";

$("pick").addEventListener("submit", (e) => {
  e.preventDefault();
  const user = $("user").value.trim();
  if (user && api.validUsername(user)) location.search = `?${new URLSearchParams({ user })}`;
  else $("status").textContent = "That doesn't look like a chess.com username.";
});

(async () => {
  state.self = (await chrome.storage.sync.get({ username: "" })).username || "";
  const params = new URLSearchParams(location.search);
  const user = (params.get("user") || "").trim();
  $("user").value = user;
  if (user && api.validUsername(user)) showPlayer(user, params.get("game"));
  else showPlayers();
})();
