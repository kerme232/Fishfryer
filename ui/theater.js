// Replay Theater: plays a player's analysed games one after another on a mini board. At a
// key moment (an only move found or missed, a long think, the start of a sudden change) it
// slows down: the clock runs down in real time for the think, then the move appears with a
// note on what happened. The HUD shows the engine's view of each move as text.
//
// Finished, analysed games only, from this computer's cache. While a live game is on screen
// the page hides and playback stops; it doesn't restart on its own.

import * as api from "../api/chesscom.js";
import { LockClient } from "../shared/lock-client.js";
import { describeLock } from "../shared/lock-core.js";
import { analysedPlayers } from "../api/cache.js";
import { telling, valueOf } from "../forensics/moves.js";
import { winPercent, formatEval } from "../forensics/evals.js";
import { keyMoments } from "../forensics/moments.js";
import { loadPlayerGames, outcome, OUTCOME_TEXT } from "./player-data.js";
import { Board } from "./board.js";
import { el, describeTc, dayOf, fmtPct, fmtSecs, levelBadge, patternText } from "./verdict.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient();

const PACE_MS = { normal: 900, fast: 350 }; // per ordinary move
const REAL_TIME_CAP = 15; // seconds: a key moment's think is replayed for at most this long
const BRIEF_HOLD = 2; // seconds, when "Pause briefly" is chosen
const AFTER_MOMENT_MS = 2200; // time to read the note after a key moment
const END_OF_GAME_MS = 2500;

const state = {
  user: "",
  rows: [],
  gi: 0, // game index in the playlist
  ply: 0, // moves played on the board
  moments: new Map(),
  clocks: [],
  board: null,
  playing: false,
  timer: 0,
  raf: 0,
  settings: { pace: "normal", momentMode: "real" },
};

// ---- the killswitch: hide and stop -------------------------------------------------------------

lock.onChange((l) => {
  if (l.locked) pause();
  $("content").hidden = l.locked;
  $("lock").hidden = !l.locked || !!l.pending;
  $("lockText").textContent = describeLock(l);
});
addEventListener("pagehide", () => pause());

// ---- playback ------------------------------------------------------------------------------------

const row = () => state.rows[state.gi];

function pause(message = "") {
  state.playing = false;
  clearTimeout(state.timer);
  cancelAnimationFrame(state.raf);
  state.timer = 0;
  state.raf = 0;
  if (state.rows.length) {
    $("play").textContent = "Play";
    setPly(state.ply); // drop any half-run think
    if (message) showBanner([{ calm: true, title: message, text: "" }]);
  }
}

function play() {
  if (lock.locked || !state.rows.length) return;
  const r = row();
  if (state.ply >= r.game.plies.length && state.gi >= state.rows.length - 1) setPly(0); // start over
  state.playing = true;
  $("play").textContent = "Pause";
  tick();
}

function later(ms, fn) {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    if (state.playing && !lock.locked) fn();
  }, ms);
}

function tick() {
  if (!state.playing) return;
  const r = row();
  const plies = r.game.plies;
  if (state.ply >= plies.length) {
    if (state.gi < state.rows.length - 1) later(END_OF_GAME_MS, () => { loadGame(state.gi + 1); tick(); });
    else pause("End of the playlist.");
    return;
  }
  const next = plies[state.ply];
  const moments = state.moments.get(next.ply);
  const mode = state.settings.momentMode;
  if (moments && mode !== "none") {
    const spent = next.spent;
    const hold = mode === "brief" || spent === null ? BRIEF_HOLD : Math.max(BRIEF_HOLD, Math.min(spent, REAL_TIME_CAP));
    think(next, moments, hold, () => {
      setPly(state.ply + 1);
      later(AFTER_MOMENT_MS, tick);
    });
  } else {
    setPly(state.ply + 1);
    later(PACE_MS[state.settings.pace] || PACE_MS.normal, tick);
  }
}

// The think before a key move: the mover's clock runs down for `hold` seconds (in real time
// when the whole think fits, otherwise sped up to fit), then `done`.
function think(ply, moments, hold, done) {
  const strip = ply.color === bottomColor() ? "stripBottom" : "stripTop";
  const clockEl = $(strip).querySelector(".clock");
  const spentEl = $(strip).querySelector(".spent");
  const start = performance.now();
  const spent = ply.spent || 0;
  showBanner(moments.map((m) => ({ title: "Key moment", text: PRE_TEXT[m.kind] })), true);
  $("boardwrap").classList.add("moment");
  if (clockEl) clockEl.classList.add("thinking");
  const frame = (now) => {
    if (!state.playing) return;
    const f = Math.min(1, (now - start) / (hold * 1000));
    const thought = spent * f;
    if (clockEl && ply.clockBefore !== null && ply.clockBefore !== undefined) clockEl.textContent = clockText(Math.max(0, ply.clockBefore - thought));
    spentEl.textContent = `thinking ${thought.toFixed(1)} s`;
    if (f < 1) state.raf = requestAnimationFrame(frame);
    else {
      if (clockEl) clockEl.classList.remove("thinking");
      done();
    }
  };
  state.raf = requestAnimationFrame(frame);
}

const PRE_TEXT = {
  "only-found": "Only one move keeps the balance here.",
  "only-missed": "Only one move keeps the balance here.",
  "long-think": "A long think.",
  shift: "Watch the next stretch of moves.",
};

// ---- loading -------------------------------------------------------------------------------------

function loadGame(gi, ply = 0) {
  state.gi = gi;
  const r = row();
  state.moments = keyMoments(r.stats, r.color, r.a);
  state.clocks = clocksOf(r.game);
  state.board.flip(r.color);
  $("evalbar").classList.toggle("flipped", r.color === "b");
  for (const [i, li] of [...$("playlist").children].entries()) li.firstChild.setAttribute("aria-current", i === gi ? "true" : "false");
  const url = new URL(location.href);
  url.searchParams.set("game", r.game.id);
  history.replaceState(null, "", url);

  $("scrub").max = String(r.game.plies.length);
  renderTicks();
  renderVerdict();
  setPly(ply);
}

// Seconds left for each side after each number of moves (live games only).
function clocksOf(game) {
  const tc = game.timeControl;
  if (!tc || tc.kind !== "live") return [];
  const out = [{ w: tc.base, b: tc.base }];
  for (const p of game.plies) {
    const last = out[out.length - 1];
    out.push({ ...last, [p.color]: p.clock !== null && p.clock !== undefined ? p.clock : last[p.color] });
  }
  return out;
}

function setPly(ply) {
  const r = row();
  state.ply = Math.max(0, Math.min(ply, r.game.plies.length));
  const played = state.ply ? r.game.plies[state.ply - 1] : null;
  state.board.show(played ? played.fenAfter : r.game.startFen, played ? { from: played.uci.slice(0, 2), to: played.uci.slice(2, 4) } : null);
  $("board").setAttribute("aria-label", played ? `Position after ${played.moveNumber}${played.color === "w" ? "." : "…"} ${played.san}` : "Starting position");
  $("scrub").value = String(state.ply);
  $("scrubText").textContent = played ? `Move ${played.moveNumber}${played.color === "w" ? "" : "…"} of ${Math.ceil(r.game.plies.length / 2)}` : "Start";
  renderClocks();
  renderEval();
  renderMove();
  renderSoFar();
  const moments = played ? state.moments.get(played.ply) : null;
  $("boardwrap").classList.toggle("moment", !!moments);
  if (moments) showBanner(moments.map((m) => ({ title: m.title, text: momentText(m.kind, r.stats[state.ply - 1], r) })));
  else if (state.ply === r.game.plies.length) showBanner([{ calm: true, title: `Game over: ${r.game.result.replace("1/2-1/2", "½-½")}`, text: r.game.termination || "" }]);
  else showBanner([]);
}

// ---- drawing -------------------------------------------------------------------------------------

const bottomColor = () => row().color;

function clockText(sec) {
  if (sec === null || sec === undefined) return "";
  const s = Math.max(0, sec);
  if (s < 20) return `0:${s.toFixed(1).padStart(4, "0")}`;
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = String(Math.floor(s % 60)).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function renderClocks() {
  const r = row();
  if (!r) return;
  const clocks = state.clocks[state.ply];
  const played = state.ply ? r.game.plies[state.ply - 1] : null;
  for (const [id, color] of [["stripBottom", r.color], ["stripTop", r.color === "w" ? "b" : "w"]]) {
    const side = color === "w" ? r.game.white : r.game.black;
    const spent = played && played.color === color && played.spent !== null ? `${fmtSecs(played.spent)} on this move` : "";
    $(id).replaceChildren(
      el("span", { className: `dot ${color}` }),
      el("span", { className: "name", textContent: `${side.name}${side.rating ? ` (${side.rating})` : ""}` }),
      el("span", { className: "spent", textContent: spent }),
      ...(clocks ? [el("span", { className: "clock", textContent: clockText(clocks[color]) })] : [el("span", { className: "spent" })]));
  }
}

function renderEval() {
  const r = row();
  const pos = r.positions[state.ply];
  let white = 50;
  let text = "";
  if (pos && pos.terminal === "checkmate") {
    white = pos.sideToMove === "w" ? 0 : 100;
    text = "#";
  } else if (pos && pos.terminal === "draw") {
    text = "½";
  } else if (pos && pos.lines.length) {
    white = winPercent(valueOf(pos));
    text = formatEval(pos.lines[0].score).replace(/^[+−-]/, "");
  }
  $("evalFill").style.height = `${white}%`;
  const t = $("evalText");
  t.textContent = text;
  // The number sits at the end of the side that's ahead.
  const whiteAhead = white >= 50;
  t.className = `evaltext ${whiteAhead === (r.color === "w") ? "low" : "high"} ${whiteAhead ? "on-white" : "on-black"}`;
  $("evalbar").setAttribute("aria-label", pos && pos.lines.length && !pos.terminal ? `Evaluation ${formatEval(pos.lines[0].score)} for White` : "Evaluation");
}

function rowsOf(pairs) {
  return pairs.flatMap(([label, value, typ]) => [
    el("dt", { textContent: label }),
    el("dd", {}, value, ...(typ ? [" ", el("span", { className: "typ", textContent: typ })] : [])),
  ]);
}

function renderMove() {
  const r = row();
  if (!state.ply) {
    $("moveInfo").replaceChildren(...rowsOf([["Position", "Start"], ["Opening", r.book.opening || "no known opening"]]));
    return;
  }
  const s = r.stats[state.ply - 1];
  const mover = s.color === "w" ? r.game.white : r.game.black;
  const pairs = [
    ["Move", `${s.moveNumber}${s.color === "w" ? "." : "…"} ${s.san}`],
    ["Played by", mover.name],
    ["Time", s.spent === null ? "–" : fmtSecs(s.spent)],
  ];
  if (s.pending) pairs.push(["Engine", "not analysed"]);
  else {
    pairs.push(
      ["Engine's best", s.bestSan || "–"],
      ["Rank", s.rank ? `${s.rank} of the engine's top 3` : "not in the engine's top 3"],
      ["Lost", s.loss === null ? "–" : `${Math.round(s.loss)} cp`],
      ["Gap 1→2", s.forced ? "only legal move" : s.gap === null ? "–" : `${Math.round(s.gap)} cp`],
      ["Win chance before", s.winBefore === null ? "–" : `${Math.round(s.winBefore)}%`],
    );
  }
  const why = s.book ? "no: book move" : s.forced ? "no: only legal move" : s.pending ? "no" : !s.contested ? "no: already decided" : "yes";
  pairs.push(["Counted", why]);
  $("moveInfo").replaceChildren(...rowsOf(pairs));
}

function renderSoFar() {
  const r = row();
  const me = r.color === "w" ? r.game.white : r.game.black;
  $("soFarTitle").textContent = `${me.name}, so far`;
  const tell = telling(r.stats.slice(0, state.ply), r.color);
  const n = tell.length;
  const exp = r.a.expected;
  const faced = tell.filter((s) => s.onlyMove && !s.obvious);
  $("soFar").replaceChildren(...rowsOf([
    ["Telling moves", String(n)],
    ["Average loss", n ? `${Math.round(tell.reduce((a, s) => a + s.loss, 0) / n)} cp` : "–", exp && n ? `(typical ${Math.round(exp.loss)})` : ""],
    ["Engine's top move", n ? fmtPct(tell.filter((s) => s.rank === 1).length / n) : "–", exp && n ? `(typical ${fmtPct(exp.top)})` : ""],
    ["Only moves found", faced.length ? `${faced.filter((s) => s.rank === 1).length} of ${faced.length}` : "–"],
  ]));
  renderSpark(r);
}

// Centipawns lost on each of the player's moves so far, as thin bars (counted moves in green).
// Drawn in real pixels so the bars stay thin however wide the panel is.
function renderSpark(r) {
  const NS = "http://www.w3.org/2000/svg";
  const mine = r.stats.filter((s) => s.color === r.color);
  const width = $("spark").clientWidth || 280;
  const height = 48;
  const slot = width / Math.max(1, mine.length);
  const barW = Math.max(1, Math.min(6, slot - 2));
  const counted = new Set(telling(r.stats, r.color));
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  const attrs = (node, a) => Object.entries(a).forEach(([k, v]) => node.setAttribute(k, String(v)));
  const base = document.createElementNS(NS, "line");
  attrs(base, { x1: 0, x2: width, y1: height - 0.5, y2: height - 0.5, stroke: "#3a5544", "stroke-width": 1 });
  svg.append(base);
  mine.forEach((s, i) => {
    if (s.ply > state.ply || s.loss === null) return;
    const h = Math.max(2, (Math.min(s.loss, 300) / 300) * (height - 2));
    const rect = document.createElementNS(NS, "rect");
    attrs(rect, { x: i * slot + (slot - barW) / 2, y: height - 1 - h, width: barW, height: h, rx: Math.min(2, barW / 2), fill: counted.has(s) ? "#26b083" : "#5d7266" });
    svg.append(rect);
  });
  $("spark").replaceChildren(svg);
}

function momentText(kind, s, r) {
  const mover = (s.color === "w" ? r.game.white : r.game.black).name;
  const t = r.a.timing;
  if (kind === "only-found") {
    const usual = t && t.medianEasy ? ` (their middle time on easy moves: ${fmtSecs(t.medianEasy)})` : "";
    return `The next best move was ${Math.round(s.gap)} cp worse. ${mover} found ${s.san}${s.spent !== null ? ` in ${fmtSecs(s.spent)}${usual}` : ""}.`;
  }
  if (kind === "only-missed") {
    return `The move that held was ${s.bestSan}. ${mover} played ${s.san} and lost ${Math.round(s.loss)} cp.`;
  }
  if (kind === "long-think") {
    return `${fmtSecs(s.spent)} on this move, a long think for ${mover}${s.winBefore !== null ? `, with a ${Math.round(s.winBefore)}% win chance` : ""}.`;
  }
  if (kind === "shift") {
    const p = r.a.patterns.find((x) => x.id === "shift" || x.id === "pause-then-shift");
    return p ? patternText(p) : "";
  }
  return "";
}

function showBanner(items, thinking = false) {
  $("banner").replaceChildren(...items.map((m) => el("div", { className: `moment${m.calm ? " calm" : ""}${thinking ? " pre" : ""}` },
    el("strong", { textContent: m.title }),
    ...(m.text ? [el("p", { textContent: m.text })] : []))));
}

function renderTicks() {
  const r = row();
  const total = r.game.plies.length || 1;
  const ticks = [];
  for (const [plyNo, list] of state.moments) {
    const s = r.stats[plyNo - 1];
    const label = `${s.moveNumber}${s.color === "w" ? "." : "…"} ${s.san}: ${list.map((m) => m.title).join(", ")}`;
    const b = el("button", { type: "button", className: list.every((m) => m.kind === "only-missed") ? "missed" : "", title: label, "aria-label": label });
    b.style.left = `${(plyNo / total) * 100}%`;
    b.addEventListener("click", () => {
      pause();
      setPly(plyNo);
    });
    ticks.push(b);
  }
  $("ticks").replaceChildren(...ticks);
  const n = state.moments.size;
  $("momentCount").textContent = n ? `${n} key moment${n === 1 ? "" : "s"}` : "No key moments in this game";
}

function renderVerdict() {
  const r = row();
  const me = r.color === "w" ? r.game.white : r.game.black;
  const loss = r.a.signals.find((s) => s.id === "loss");
  const top = r.a.signals.find((s) => s.id === "top");
  $("gameVerdict").replaceChildren(
    levelBadge(r.a.level, r.a.z),
    el("p", {
      textContent: loss
        ? `${me.name}: ${Math.round(loss.value)} cp lost per telling move (typical ${Math.round(loss.expected)}), engine's top move ${fmtPct(top.value)} (typical ${fmtPct(top.expected)}), over ${r.a.moves} telling moves.`
        : r.a.notes[0] || "",
    }),
    el("p", {},
      el("a", { href: `player.html?${new URLSearchParams({ user: me.name, game: r.game.id })}`, textContent: "Player overview" }), " · ",
      el("a", { href: `game.html?${new URLSearchParams({ user: me.name, game: r.game.url || "", end: String(r.game.end || "") })}`, textContent: "move-by-move analysis" })));
}

function renderPlaylist() {
  $("playlist").replaceChildren(...state.rows.map((r, i) => {
    const opp = r.color === "w" ? r.game.black : r.game.white;
    const res = outcome(r.game, r.color);
    const n = keyMoments(r.stats, r.color, r.a).size;
    const b = el("button", { type: "button" },
      el("span", { className: "opp", textContent: `vs ${opp.name}${opp.rating ? ` (${opp.rating})` : ""}` }),
      el("span", { className: "info", textContent: `${OUTCOME_TEXT[res]} · ${r.game.timeClass} ${describeTc(r.json)} · ${dayOf(r.game.end)}` }),
      el("span", { className: "info", textContent: `${n} key moment${n === 1 ? "" : "s"}` }),
      levelBadge(r.a.level, r.a.z));
    b.addEventListener("click", () => {
      pause();
      loadGame(i);
    });
    return el("li", {}, b);
  }));
}

// ---- controls ------------------------------------------------------------------------------------

function step(delta) {
  pause();
  setPly(state.ply + delta);
}
function gameStep(delta) {
  pause();
  const gi = state.gi + delta;
  if (gi >= 0 && gi < state.rows.length) loadGame(gi);
}

$("play").addEventListener("click", () => (state.playing ? pause() : play()));
$("prevMove").addEventListener("click", () => step(-1));
$("nextMove").addEventListener("click", () => step(1));
$("prevGame").addEventListener("click", () => gameStep(-1));
$("nextGame").addEventListener("click", () => gameStep(1));
$("scrub").addEventListener("input", () => {
  pause();
  setPly(Number($("scrub").value));
});
for (const id of ["pace", "momentMode"]) {
  $(id).addEventListener("change", () => {
    state.settings[id] = $(id).value;
    chrome.storage.sync.set({ theater: state.settings });
  });
}
addEventListener("keydown", (e) => {
  if ($("theater").hidden || e.altKey || e.ctrlKey || e.metaKey) return;
  const tag = e.target && e.target.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
  if (tag === "BUTTON" && (e.key === " " || e.key === "Enter")) return;
  const actions = {
    " ": () => (state.playing ? pause() : play()),
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    Home: () => step(-Infinity),
    End: () => step(Infinity),
    "[": () => gameStep(-1),
    "]": () => gameStep(1),
  };
  const fn = actions[e.key];
  if (fn) {
    e.preventDefault();
    fn();
  }
});

// ---- start ----------------------------------------------------------------------------------------

async function showPlayers() {
  const players = await analysedPlayers().catch(() => []);
  $("players").hidden = false;
  if (!players.length) {
    $("status").replaceChildren("No games have been analysed on this computer yet. ",
      el("a", { href: "game.html", textContent: "Analyse a finished game" }), " first.");
    return;
  }
  $("status").textContent = "Pick a player to replay their analysed games.";
  $("playerList").replaceChildren(...players.map((p) => el("li", {},
    el("a", { href: `?${new URLSearchParams({ user: p.name })}` },
      el("span", { textContent: p.name }),
      el("span", { className: "count", textContent: `${p.games} game${p.games === 1 ? "" : "s"}` })))));
}

async function showTheater(user, focusId) {
  $("status").textContent = "Loading…";
  const rows = await loadPlayerGames(user).catch(() => []);
  if (!rows.length) {
    $("status").replaceChildren(`No fully analysed games for “${user}” on this computer yet. `,
      el("a", { href: `game.html?${new URLSearchParams({ user })}`, textContent: "Analyse one of their games" }), ".");
    return;
  }
  state.rows = rows;
  const me = rows[0].color === "w" ? rows[0].game.white : rows[0].game.black;
  document.title = `FishFryer · Replay · ${me.name}`;
  $("status").textContent = "";
  $("who").textContent = me.name;
  $("whoNote").textContent = `${rows.length} analysed game${rows.length === 1 ? "" : "s"}, newest first. Play runs through them in order.`;
  $("theater").hidden = false;
  state.board = new Board($("board"), { orientation: rows[0].color });
  renderPlaylist();
  const gi = Math.max(0, rows.findIndex((r) => r.game.id === focusId));
  loadGame(gi);
}

$("pick").addEventListener("submit", (e) => {
  e.preventDefault();
  const user = $("user").value.trim();
  if (user && api.validUsername(user)) location.search = `?${new URLSearchParams({ user })}`;
  else $("status").textContent = "That doesn't look like a chess.com username.";
});

(async () => {
  const saved = (await chrome.storage.sync.get({ theater: null })).theater;
  if (saved) {
    if (PACE_MS[saved.pace]) state.settings.pace = saved.pace;
    if (["real", "brief", "none"].includes(saved.momentMode)) state.settings.momentMode = saved.momentMode;
  }
  $("pace").value = state.settings.pace;
  $("momentMode").value = state.settings.momentMode;
  const params = new URLSearchParams(location.search);
  const user = (params.get("user") || "").trim();
  $("user").value = user;
  if (user && api.validUsername(user)) showTheater(user, params.get("game"));
  else showPlayers();
})();
