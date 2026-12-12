// Replay Theater: a fixed-height workstation for checking one player's finished games.
//
//   left    archive scanner: the player's latest finished games, each analysed once
//   center  board with player bars, playback controls, and three telemetry tracks on one ply axis
//   right   this game's numbers against the player's rating, and the move table
//
// Finished games only. While a live game is on screen, the page hides, playback stops and
// stays stopped, and the engine is switched off. A scan carries on once the game is over.
// The board only ever shows moves that were played; the engine's choice is shown as text.

import * as api from "../api/chesscom.js";
import { lookUp, knownTitles } from "../api/profiles.js";
import { LockClient } from "../shared/lock-client.js";
import { describeLock, lockHeading, lockUntil } from "../shared/lock-core.js";
import { analysedPlayers } from "../api/cache.js";
import { telling, valueOf } from "../forensics/moves.js";
import { winPercent, formatEval } from "../forensics/evals.js";
import { assessAcross, performanceRating, MIN_MOVES, STRONG_RATING, TURNING_MIN } from "../forensics/score.js";
import { anomalies, stopBefore, stopAfter, KINDS, FREEZE_SECONDS } from "../forensics/moments.js";
import { gradeOf, gradeWhy, gradeCounts, countText, GRADE, GRADES } from "../forensics/quality.js";
import { Engine } from "../engine/uci.js";
import { buildRow, loadPlayerGames, outcome } from "./player-data.js";
import { latestGames, mostPlayed, findGame, analyseOne, SCAN_GAMES, INSPECT_MONTHS, INSPECT_DEPTH } from "./scan.js";
import { levelTag } from "./levels.js";
import { remember, refreshRecent, gameRefOf, sameGame } from "../shared/recent.js";
import { Board, SLIDE_MS, JUMP_MS } from "./board.js";
import { Sounds, soundOf } from "./sounds.js";
import { Telemetry } from "./telemetry.js";
import { basisText, honestRatesText, byPosition } from "./calibration-notes.js";
import { zText, rarityText, rarityShort, iprText, bits, bitsText, bitsWords, BITS_TITLE } from "./forensic-text.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient();
api.useLock(lock); // every chess.com request waits for the live-game lock and is cancelled by it
const engine = new Engine();
const sounds = new Sounds();

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const PACE_MS = 700; // per ordinary move
const REAL_TIME_CAP = 15; // seconds: the longest we replay an anomaly's think
const MIN_HOLD = 1.5; // seconds: and the shortest
const AFTER_STOP_MS = 1600;
const END_OF_GAME_MS = 2000;

const state = {
  user: "",
  own: "", // the username saved in the popup: your own games get no report advice
  items: [], // [{ id, end, json, game, color, status: queued|analysing|done|error, done, total, row, error }]
  gi: -1,
  ply: 0,
  anom: null,
  clocks: [],
  spentTo: [],
  orientation: "w",
  playing: false,
  timer: 0,
  raf: 0,
  note: "",
  slow: true,
  sound: true,
  scan: null,
  tc: "", // the time class the last scan read (pooled numbers are for one time class)
  ipr: new Map(), // performance ratings, keyed by the games' ids
  board: null,
  telemetry: null,
};

// ---- small helpers ----------------------------------------------------------------------------

function el(tag, props = {}, ...children) {
  const n = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c !== null && c !== undefined && c !== false) n.append(c);
  return n;
}
const other = (c) => (c === "w" ? "b" : "w");
const pct = (x) => (x === null || x === undefined || Number.isNaN(x) ? "–" : `${Math.round(x * 100)}%`);
const cp = (x) => (x === null || x === undefined || Number.isNaN(x) ? "–" : String(Math.round(x)));
const moveLabel = (s) => `${s.moveNumber}${s.color === "w" ? "." : "…"} ${s.san}`;

function spentText(x) {
  if (x === null || x === undefined) return "";
  if (x < 10) return `${x.toFixed(1)}s`;
  if (x < 60) return `${Math.round(x)}s`;
  return `${Math.floor(x / 60)}:${String(Math.round(x % 60)).padStart(2, "0")}`;
}

function clockText(sec) {
  if (sec === null || sec === undefined) return "–";
  const s = Math.max(0, sec);
  if (s < 20) return `0:${s.toFixed(1).padStart(4, "0")}`;
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = String(Math.floor(s % 60)).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function tcText(game) {
  const tc = game.timeControl || {};
  if (tc.kind === "live") {
    const base = tc.base >= 60 ? `${+(tc.base / 60).toFixed(1)}` : `${tc.base}s`;
    return `${base}+${tc.inc || 0}`;
  }
  if (tc.kind === "daily") return `${Math.round((tc.perMove || 86400) / 86400)}d`;
  return "–";
}

const shortDay = (sec) => (sec ? new Date(sec * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" }) : "");

const item = () => state.items[state.gi] || null;
const row = () => (item() ? item().row : null);

// ---- the killswitch -----------------------------------------------------------------------------

lock.onChange((l) => {
  if (l.locked) {
    pause();
    sounds.silence();
    engine.kill(); // a running scan waits for the game to end, then searches the same position again
  }
  $("app").hidden = l.locked;
  $("lock").hidden = !l.locked || !!l.pending;
  $("lockHead").textContent = lockHeading(l);
  $("lockText").textContent = describeLock(l);
  // Say what really happens after the game: only a running scan carries on.
  const until = lockUntil(l);
  $("lockMore").textContent = state.scan
    ? `The engine is off and playback is stopped. The scan carries on by itself ${until}; playback stays paused.`
    : `Nothing is running: the engine is off and playback is stopped. ${until.charAt(0).toUpperCase()}${until.slice(1)}, everything is as you left it.`;
});
addEventListener("pagehide", () => {
  pause();
  engine.kill();
});

// ---- playback -------------------------------------------------------------------------------------

function later(ms, fn) {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    if (state.playing && !lock.locked) fn();
  }, ms);
}

function pause(note = "") {
  const was = state.playing || state.raf;
  state.playing = false;
  clearTimeout(state.timer);
  cancelAnimationFrame(state.raf);
  state.timer = 0;
  state.raf = 0;
  $("playText").textContent = "Play";
  $("playIcon").setAttribute("d", "M5 3v10l8-5z");
  if (row() && (was || note)) {
    setPly(state.ply); // drop any think still running
    if (note) showNote(note);
  }
}

function play() {
  if (lock.locked || !row()) return;
  const n = row().game.plies.length;
  if (state.ply >= n && nextDone(state.gi) < 0) setPly(0, { animate: true }); // start over
  state.playing = true;
  $("playText").textContent = "Pause";
  $("playIcon").setAttribute("d", "M4 3h3v10H4zM9 3h3v10H9z");
  tick();
}

const toggle = () => (state.playing ? pause() : play());

function nextDone(from, dir = 1) {
  for (let i = from + dir; i >= 0 && i < state.items.length; i += dir) if (state.items[i].status === "done") return i;
  return -1;
}

function tick() {
  if (!state.playing) return;
  const r = row();
  const plies = r.game.plies;
  if (state.ply >= plies.length) {
    const next = nextDone(state.gi);
    if (next >= 0) later(END_OF_GAME_MS, () => { select(next); tick(); });
    else pause("End of the list");
    return;
  }
  const upcoming = plies[state.ply];
  if (state.slow && state.anom.stops.includes(upcoming.ply)) {
    const spent = upcoming.first ? null : upcoming.spent;
    const hold = spent === null ? MIN_HOLD : Math.max(MIN_HOLD, Math.min(spent, REAL_TIME_CAP));
    think(upcoming, hold, () => {
      setPly(state.ply + 1, MOVE);
      later(AFTER_STOP_MS, tick);
    });
  } else {
    setPly(state.ply + 1, MOVE);
    later(PACE_MS, tick);
  }
}

// Before an anomaly, the mover's clock runs down for `hold` seconds. It runs in real time if
// the whole think fits, and faster if it doesn't.
function think(ply, hold, done) {
  const bar = document.querySelector(`.pbar[data-color="${ply.color}"]`);
  const clockEl = bar && bar.querySelector(".pclock");
  const lastEl = bar && bar.querySelector(".plast");
  const spent = ply.first ? 0 : ply.spent || 0;
  const kinds = (state.anom.byPly.get(ply.ply) || []).map((k) => KINDS[k]).join(", ");
  const start = performance.now();
  if (clockEl) clockEl.classList.add("thinking");
  const frame = (now) => {
    if (!state.playing) return;
    const f = Math.min(1, (now - start) / (hold * 1000));
    const thought = spent * f;
    if (clockEl && ply.clockBefore !== null && ply.clockBefore !== undefined) clockEl.textContent = clockText(ply.clockBefore - thought);
    if (lastEl) lastEl.textContent = `${thought.toFixed(1)}s`;
    $("readout").replaceChildren(el("b", { textContent: `${ply.moveNumber}${ply.color === "w" ? "." : "…"} THINKING` }),
      el("span", { className: "k", textContent: `${thought.toFixed(1)}s of ${spent.toFixed(1)}s` }),
      el("span", { className: "k", textContent: `${kinds} AHEAD` }));
    if (f < 1) state.raf = requestAnimationFrame(frame);
    else {
      state.raf = 0;
      if (clockEl) clockEl.classList.remove("thinking");
      done();
    }
  };
  state.raf = requestAnimationFrame(frame);
}

function step(d) {
  if (!row()) return;
  pause();
  setPly(state.ply + d, MOVE);
}

function jump(dir) {
  if (!row()) return;
  pause();
  const target = dir > 0 ? stopAfter(state.anom.stops, state.ply) : stopBefore(state.anom.stops, state.ply);
  if (target !== null) setPly(target, MOVE);
}

function gameStep(dir) {
  const next = nextDone(state.gi, dir);
  if (next < 0) return;
  pause();
  select(next);
}

function flip() {
  if (!state.board) return;
  state.orientation = other(state.orientation);
  state.board.flip(state.orientation);
  renderBars();
}

// ---- one game -------------------------------------------------------------------------------------

// Seconds left on each side's clock after each ply (live games only).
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

// Time each side spent on their latest move, after each ply.
function spentToOf(game) {
  const out = [{ w: null, b: null }];
  for (const p of game.plies) out.push({ ...out[out.length - 1], [p.color]: p.first ? null : p.spent });
  return out;
}

// record: add the game to the popup's recent games (skipped for automatic first picks).
function select(i, ply = 0, record = true) {
  const it = state.items[i];
  if (!it || it.status !== "done") return;
  state.gi = i;
  const r = it.row;
  if (!r.anom) r.anom = anomalies(r.stats, r.assess);
  state.anom = r.anom;
  state.clocks = clocksOf(r.game);
  state.spentTo = spentToOf(r.game);
  state.orientation = r.color;
  state.board.flip(state.orientation);
  state.counted = new Set(["w", "b"].flatMap((c) => telling(r.stats, c).map((s) => s.ply)));

  const url = new URL(location.href);
  url.searchParams.set("user", state.user);
  url.searchParams.set("game", r.game.id);
  history.replaceState(null, "", url);
  if (record) remember([recentOf(r)]).catch(() => {});

  markList();
  renderVerdict();
  renderPgn();
  state.telemetry.set({
    n: r.game.plies.length,
    evals: r.positions.map(evalOf),
    moves: r.stats.map((s) => ({
      ply: s.ply,
      loss: s.pending ? null : s.loss,
      spent: s.first ? null : s.spent,
      counted: state.counted.has(s.ply),
      kinds: r.anom.byPly.get(s.ply) || [],
      grade: gradeOf(s),
    })),
    windows: r.anom.windows,
    plateaus: r.anom.plateaus,
    freezeAt: r.game.timeControl && r.game.timeControl.kind === "live" ? FREEZE_SECONDS : null,
  });
  setPly(ply);
}

// White's winning chance after a position, 0–100.
function evalOf(pos) {
  if (!pos) return null;
  if (pos.terminal === "checkmate") return pos.sideToMove === "w" ? 0 : 100;
  if (pos.terminal === "draw") return 50;
  return pos.lines.length ? winPercent(valueOf(pos)) : null;
}

// How a game ended, as marks on the kings at the final position.
function resultMarks(game) {
  const marks = { "1-0": { w: "1", b: "0" }, "0-1": { w: "0", b: "1" }, "1/2-1/2": { w: "½", b: "½" } }[game.result];
  return marks ? { ...marks, title: game.termination || game.result } : null;
}

// Stepping, playing and jumping slide the pieces and play the move's sound. Picking a game
// or scrubbing the timeline just shows the position.
const MOVE = { animate: true, sound: true };

function setPly(ply, { animate = false, sound = false } = {}) {
  const r = row();
  if (!r) return;
  const n = r.game.plies.length;
  const was = state.ply;
  state.ply = Math.max(0, Math.min(ply, n));
  state.note = "";
  const d = state.ply - was;
  const plies = r.game.plies;
  const played = state.ply ? plies[state.ply - 1] : null;
  const span = (p) => ({ from: p.uci.slice(0, 2), to: p.uci.slice(2, 4) });
  // The move from the current board to the new position: the one played, or when stepping
  // back, the one undone, in reverse.
  const undone = d === -1 ? plies[was - 1] : null;
  const move = d === 1 ? span(played) : undone ? { from: span(undone).to, to: span(undone).from } : null;
  const check = played && /#$/.test(played.san) ? "mate" : played && /\+$/.test(played.san) ? "check" : null;
  state.board.show(played ? played.fenAfter : r.game.startFen, played ? span(played) : null, {
    animate: animate && d !== 0,
    move,
    duration: Math.abs(d) === 1 ? SLIDE_MS : JUMP_MS,
    check,
    result: state.ply === n ? resultMarks(r.game) : null,
  });
  if (sound && d !== 0) {
    if (d > 0 && played) sounds.play(soundOf(played.san));
    else sounds.play("move", { volume: 0.7 });
    if (d > 0 && state.ply === n) setTimeout(() => row() === r && state.ply === n && sounds.play("end"), 280);
  }
  $("board").setAttribute("aria-label", played ? `Position after ${moveLabel(played)}` : "Starting position");
  $("plyText").textContent = `Ply ${state.ply}/${n}`;
  $("first").disabled = $("prev").disabled = state.ply === 0;
  $("next").disabled = $("last").disabled = state.ply === n;
  renderBars();
  renderReadout(state.ply, false);
  state.telemetry.cursor(state.ply);
  markPgn();
}

function showNote(text) {
  state.note = text;
  $("readout").replaceChildren(el("b", { textContent: text }));
}

// ---- drawing: center --------------------------------------------------------------------------------

function renderBars() {
  const r = row();
  for (const [id, color] of [["barBottom", state.orientation], ["barTop", other(state.orientation)]]) {
    const bar = $(id);
    bar.dataset.color = color;
    if (!r) {
      bar.replaceChildren();
      continue;
    }
    const side = color === "w" ? r.game.white : r.game.black;
    const clocks = state.clocks[state.ply];
    const last = state.spentTo[state.ply] ? state.spentTo[state.ply][color] : null;
    const nextPly = r.game.plies[state.ply];
    const toMove = nextPly ? nextPly.color : null;
    bar.replaceChildren(
      el("span", { className: `chip ${color}` }),
      el("span", { className: "pname", textContent: side.name }),
      el("span", { className: "prating", textContent: side.rating ? String(side.rating) : "unrated" }),
      el("span", { className: "grow" }),
      el("span", { className: "plast", textContent: last === null || last === undefined ? "" : spentText(last), title: "Time spent on their latest move" }),
      el("span", { className: `pclock${toMove === color ? " active" : ""}`, textContent: clocks ? clockText(clocks[color]) : "–", title: clocks ? "Time left on the clock" : "No clock in this game" }));
  }
}

// The line above the tracks: the current move, or the one under the pointer.
function renderReadout(ply, hovering) {
  const r = row();
  const out = $("readout");
  out.classList.toggle("hovering", hovering);
  if (!r) {
    out.replaceChildren(el("b", { textContent: "No game loaded" }));
    return;
  }
  if (!hovering && state.note) return showNote(state.note);
  const k = (label, value) => el("span", { className: "k" }, `${label} `, el("b", { textContent: value }));
  if (ply === 0) {
    out.replaceChildren(el("b", { textContent: "Start" }), k("Plies", String(r.game.plies.length)),
      ...(r.book.plies ? [k("Book", `${r.book.plies}, ${r.book.opening}`)] : []));
    return;
  }
  const s = r.stats[ply - 1];
  const pos = r.positions[ply];
  const evalText = !pos ? "–" : pos.terminal === "checkmate" ? "#" : pos.terminal === "draw" ? "½" : pos.lines.length ? formatEval(pos.lines[0].score) : "–";
  const parts = [el("b", { textContent: moveLabel(s) }), k("Eval", evalText)];
  if (!s.pending) {
    parts.push(k("Best", s.bestSan || "–"));
    parts.push(k("Rank", s.rank ? `#${s.rank}` : ">3"));
    parts.push(k("CPL", cp(s.loss)));
    const g = gradeOf(s);
    if (g) parts.push(el("span", { className: `k grade gr-${g}`, textContent: GRADE[g].mark ? `${GRADE[g].mark} ${GRADE[g].word}` : GRADE[g].word, title: gradeWhy(s, g) }));
    if (s.gap !== null) parts.push(k("Δ1→2", cp(s.gap)));
    const chance = chanceAt(r, s);
    if (chance !== null) {
      const finds = k("Finds", pct(chance));
      finds.title = `A typical player rated ${(s.color === "w" ? r.game.white : r.game.black).rating} plays the engine's first choice in a position like this about ${pct(chance)} of the time`;
      parts.push(finds);
    }
  }
  if (!s.first && s.spent !== null) parts.push(k("Time", spentText(s.spent)));
  const kinds = state.anom.byPly.get(s.ply) || [];
  for (const kind of kinds) parts.push(el("span", { className: `k flag ${kind}`, textContent: kind === "only" ? `Only move ${s.rank === 1 ? "found" : "missed"}` : KINDS[kind] }));
  const why = s.book ? "Book" : s.opening ? "Moves 1–12" : s.forced ? "Forced" : s.pending ? "Pending" : !s.contested ? "Decided" : "";
  if (why) parts.push(el("span", { className: "k", textContent: why }));
  out.replaceChildren(...parts);
}

// For telling moves: how often a typical player of the mover's rating finds the engine's
// first choice in this position (from the per-move model). null otherwise.
function chanceAt(r, s) {
  const a = r.assess && r.assess[s.color];
  const m = a && a.perMove && a.perMove.find((x) => x.ply === s.ply);
  return m ? m.top : null;
}

// ---- drawing: right ---------------------------------------------------------------------------------

function renderVerdict() {
  const r = row();
  const metrics = $("metrics");
  if (!r) {
    $("vSubject").textContent = "No game loaded";
    $("vTag").replaceWith(Object.assign(el("span", { id: "vTag", className: "tag lvl-none", textContent: "–" })));
    $("vText").textContent = "Scan a player to begin";
    $("vText").className = "vtext num";
    metrics.replaceChildren(...METRIC_LABELS.map((l) => metric(l, "–", "")));
    $("vGrades").replaceChildren();
    $("reportGuide").disabled = true;
    return;
  }
  const a = r.a;
  const side = a.player;
  const opp = r.color === "w" ? r.game.black : r.game.white;
  $("vSubject").textContent = `${side.name}, ${r.color === "w" ? "White" : "Black"}, ${r.game.timeClass || "game"} ${side.rating || "unrated"}`;
  $("vSubject").title = `${side.name} (${r.color === "w" ? "White" : "Black"}) against ${opp.name}`;
  const tag = levelTag(a.level, a.z);
  tag.id = "vTag";
  $("vTag").replaceWith(tag);

  const exp = side.rating ? a.expected : null;
  const win = state.anom.windows.find((w) => w.color === r.color);
  const text = $("vText");
  text.className = "vtext num";
  text.title = "";
  if (win) {
    const typTop = win.expTop ?? (exp ? exp.top : null);
    text.textContent = `Moves ${win.fromMove}–${win.toMove}: TOP-1 ${pct(win.top / win.n)}${typTop !== null ? ` (typ ${pct(typTop)})` : ""}`;
    text.classList.add("shift");
    text.title = `A sudden lasting improvement from move ${win.fromMove}: ${cp(win.before)} → ${cp(win.after)} cp lost per telling move over ${win.n} moves (permutation test p = ${win.p.toFixed(3)})${win.pause ? ", right after a long think in a worse position" : ""}.`;
  } else if (a.level === "not-enough") text.textContent = `${a.moves} of ${MIN_MOVES} telling moves needed`;
  else if (a.level === "no-rating") text.textContent = "No rating to compare with";
  else if (a.level === "strong") text.textContent = `Rated ${STRONG_RATING}+, not judged`;
  else if (a.level === "titled") text.textContent = `Titled (${a.title}), not judged`;
  else if (a.setAside && a.setAside.length) {
    text.textContent = `Whole game, ${a.moves} telling moves, shift set aside`;
    text.title = a.notes.filter((n) => /set aside/.test(n)).join(" ");
  }
  else text.textContent = `Whole game, ${a.moves} telling moves`;
  const counts = gradeCounts(r.stats, r.color);
  $("vGrades").replaceChildren(...GRADES.map((g) => el("span", { className: `tag gr${counts[g] ? ` gr-${g}` : ""}`, textContent: countText(g, counts[g]) })));

  const t = a.totals;
  const judged = a.z !== null && a.z !== undefined;
  const turn = a.turning || { faced: 0, found: 0, expected: null };
  const v = a.variety;
  const vBits = v ? bits(v.spread) : null;
  const vTyp = v && v.expected ? bits(v.expected) : null;
  const classIpr = iprFor(classRows(r.game.timeClass, side.name));
  const ipr = iprText(classIpr);
  metrics.replaceChildren(
    metric("CPL", t.n ? cp(t.lossSum / t.n) : "–", exp ? `typ ${cp(exp.loss)}` : `${t.n} moves`, "Average centipawns lost per telling move"),
    metric("TOP-1", t.n ? pct(t.top / t.n) : "–", exp ? `typ ${pct(exp.top)}` : "", "How often the engine's first choice was played, on telling moves"),
    metric("TOP-3", t.n ? pct(t.top3 / t.n) : "–", exp && t.pTop3 !== undefined ? `typ ${pct(t.pTop3 / t.n)}` : "", "How often one of the engine's first three choices was played, on telling moves"),
    metric("Only moves", t.faced ? `${t.found}/${t.faced}` : "0/0", exp && t.faced ? `typ ${pct(exp.only)}` : "", "Only moves found, of those faced (not obvious ones)"),
    metric("Z-score", judged ? zText(a.z) : "–", judged ? rarityShort(a.rarity) : "",
      judged ? `All the signals together: ${zText(a.z)} standard deviations from what's typical for this rating. About ${rarityText(a.rarity)} ordinary players of this rating score this high or higher in a game.` : "Not judged"),
    metric("Turning", `${turn.found}/${turn.faced}`, turn.faced && turn.expected !== null ? `typ ${turn.expected.toFixed(1)}` : turn.faced ? "" : "none",
      "Turning points: the player was worse or level and one move was more than 2 pawns better than the rest. Found of faced, and how many a typical player of this rating finds in those positions. One game says almost nothing; across many games it does."),
    metric("Clock entropy", vBits === null ? "–" : bitsText(vBits),
      [bitsWords(vBits), vTyp !== null ? `typ ${bitsText(vTyp)}` : v ? (bitsWords(vBits) ? "" : "bits") : r.game.timeControl && r.game.timeControl.kind === "live" ? "few moves" : "no clock"].filter(Boolean).join(", "),
      `How varied the move times were, in bits: quick replies mixed with long thinks score high, evenly spaced moves low. Moves after the opening with time in hand.${bitsWords(vBits) ? ` ${BITS_TITLE}` : ""}`),
    metric("IPR", ipr.narrow ? ipr.value : "–", classIpr ? (ipr.narrow ? ipr.range : "few games") : "",
      classIpr ? `Performance rating from the moves of ${side.name}'s ${classIpr.games} analysed ${r.game.timeClass} game${classIpr.games === 1 ? "" : "s"} here: the rating at which they'd be exactly typical (range ${ipr.range}). Shown once the range is narrow enough to mean something.` : "Performance rating from the moves"),
  );
  $("reportGuide").disabled = false;
}

const METRIC_LABELS = ["CPL", "TOP-1", "TOP-3", "Only moves", "Z-score", "Turning", "Clock entropy", "IPR"];

function metric(label, value, typ, title = "") {
  return el("div", { title }, el("dt", { textContent: label }), el("dd", { textContent: value }), el("span", { className: "typ", textContent: typ || " " }));
}

// One player's analysed games of one time class, newest first, at most SCAN_GAMES.
function classRows(timeClass, name = state.user) {
  const who = String(name).toLowerCase();
  return state.items
    .filter((it) => it.status === "done" && it.row && it.game.timeClass === timeClass)
    .map((it) => it.row)
    .filter((r) => String((r.color === "w" ? r.game.white : r.game.black).name).toLowerCase() === who)
    .slice(0, SCAN_GAMES);
}

// Performance rating over these games (null if none), cached per set of games.
function iprFor(rows) {
  if (!rows.length) return null;
  const key = rows.map((r) => r.game.id).join(",");
  if (!state.ipr.has(key)) state.ipr.set(key, performanceRating(rows.map((r) => ({ stats: r.stats, color: r.color, game: r.game }))));
  return state.ipr.get(key);
}

// The time class the pooled numbers are for: the last scan's, else the one with most games.
function pooledClass() {
  const done = state.items.filter((it) => it.status === "done" && it.row);
  if (state.tc && done.some((it) => it.game.timeClass === state.tc)) return state.tc;
  const counts = new Map();
  for (const it of done) counts.set(it.game.timeClass, (counts.get(it.game.timeClass) || 0) + 1);
  return [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || "";
}

function renderPgn() {
  const r = row();
  const body = $("pgn");
  if (!r) {
    body.replaceChildren(el("tr", { className: "empty" }, el("td", { colSpan: 3, textContent: "Moves appear here once a game is loaded." })));
    return;
  }
  const rows = [];
  let tr = null;
  for (const s of r.stats) {
    if (s.color === "w" || !tr) {
      tr = el("tr", {}, el("td", { className: "no", textContent: String(s.moveNumber) }));
      if (s.color === "b") tr.append(el("td", {}, el("span", { className: "mv", textContent: "…" })));
      rows.push(tr);
    }
    tr.append(el("td", {}, moveButton(s)));
  }
  if (tr && tr.children.length === 2) tr.append(el("td"));
  rows.push(el("tr", { className: "result" }, el("td", { colSpan: 3, textContent: `${r.game.result.replace("1/2-1/2", "½-½")}${r.game.termination ? `: ${r.game.termination}` : ""}` })));
  body.replaceChildren(...rows);
  $("pgnWrap").scrollTop = 0;
}

function moveButton(s) {
  const kinds = state.anom.byPly.get(s.ply) || [];
  const counted = state.counted.has(s.ply);
  const b = el("button", { type: "button", className: `mv${kinds.length ? ` k-${kinds[0]}` : ""}`, tabIndex: -1 });
  b.dataset.ply = String(s.ply);
  const cpl = s.pending || s.loss === null ? "" : cp(s.loss);
  const g = gradeOf(s);
  const bad = g && g !== "best";
  const san = el("span", { className: `san${g === "best" ? " gr-best" : ""}`, textContent: s.san });
  if (bad) san.append(el("span", { className: `gm gr-${g}`, textContent: GRADE[g].mark }));
  b.append(
    san,
    el("span", { className: `cpl${counted ? "" : " off"}${bad ? ` gr-${g}` : ""}`, textContent: cpl }),
    el("span", { className: "t", textContent: s.first ? "" : spentText(s.spent) }));
  const notes = g ? [gradeWhy(s, g)] : [];
  notes.push(...kinds.map((k) => (k === "only" ? `ONLY move ${s.rank === 1 ? "found" : "missed"} (Δ1→2 ${cp(s.gap)} cp)` : k === "freeze" ? `FREEZE: ${spentText(s.spent)}` : "SHIFT window")));
  if (!counted && !s.pending) notes.push(s.book ? "book move: not counted" : s.opening ? "moves 1–12: not counted" : s.forced ? "forced: not counted" : "decided position: not counted");
  b.title = notes.join("\n");
  return b;
}

function markPgn() {
  const body = $("pgn");
  const old = body.querySelector(".mv.cur");
  if (old) old.classList.remove("cur");
  if (!state.ply) {
    $("pgnWrap").scrollTop = 0;
    return;
  }
  const cur = body.querySelector(`.mv[data-ply="${state.ply}"]`);
  if (!cur) return;
  cur.classList.add("cur");
  reveal($("pgnWrap"), cur, 26);
}

// Scrolls `scroller` (and nothing else) so that `target` is visible below a sticky header.
function reveal(scroller, target, head = 0) {
  const s = scroller.getBoundingClientRect();
  const t = target.getBoundingClientRect();
  if (t.top < s.top + head) scroller.scrollTop -= s.top + head - t.top;
  else if (t.bottom > s.bottom) scroller.scrollTop += t.bottom - s.bottom;
}

// ---- drawing: left ------------------------------------------------------------------------------------

function itemTag(it) {
  if (it.status === "done") return levelTag(it.row.a.level, it.row.a.z);
  if (it.status === "analysing") return el("span", { className: "tag pending", textContent: it.total ? `${it.done}/${it.total}` : "…", title: "Analysing" });
  if (it.status === "error") return el("span", { className: "tag error", textContent: "Error", title: it.error || "" });
  return el("span", { className: "tag pending", textContent: "Queued" });
}

function itemNode(it, i) {
  const g = it.game;
  const opp = it.color === "w" ? g.black : g.white;
  const res = outcome(g, it.color);
  const btn = el("button", { type: "button", className: "g", disabled: it.status !== "done", title: g.termination || "" },
    el("span", { className: `res ${res}`, textContent: res === "win" ? "W" : res === "loss" ? "L" : "D" }),
    el("span", { className: "opp" }, opp.name, el("span", { className: "rt", textContent: opp.rating ? String(opp.rating) : "" })),
    el("span", { className: "tc", textContent: tcText(g) }),
    el("span", { className: "date", textContent: `${it.color === "w" ? "White" : "Black"}, ${shortDay(g.end)}` }),
    itemTag(it));
  btn.dataset.i = String(i);
  btn.setAttribute("aria-current", i === state.gi ? "true" : "false");
  return el("li", {}, btn);
}

function renderList() {
  $("players").hidden = true;
  $("games").hidden = false;
  $("games").replaceChildren(...state.items.map(itemNode));
  renderPooled();
}

function renderItem(it) {
  const i = state.items.indexOf(it);
  const li = $("games").children[i];
  if (li) li.replaceWith(itemNode(it, i));
}

function markList() {
  for (const b of $("games").querySelectorAll(".g")) b.setAttribute("aria-current", Number(b.dataset.i) === state.gi ? "true" : "false");
  const cur = $("games").querySelector('.g[aria-current="true"]');
  if (cur) reveal($("games"), cur);
}

// All scanned games of one time class together: the level, how rare it is among ordinary
// players, the performance rating and the turning points.
function renderPooled() {
  const tc = pooledClass();
  const rows = tc ? classRows(tc) : [];
  const box = $("pooled");
  box.hidden = !rows.length;
  if (!rows.length) return;
  const p = assessAcross(rows.map((r) => r.a));
  const judged = p.z !== null && p.z !== undefined;
  const head = el("div", { className: "prow" },
    el("span", { textContent: `Across ${p.games} ${tc} game${p.games === 1 ? "" : "s"}` }),
    levelTag(p.level, p.z));
  const summary = el("div", { className: "prow" }, ...(p.notJudged ? ["not judged"] : [
    judged ? `z ${zText(p.z)}, ${rarityText(p.rarity)}` : "",
    p.skipped ? `+${p.skipped} too short` : "",
  ].filter(Boolean).concat(judged || p.skipped ? [] : [`${p.moves} moves`])).map((t) => el("span", { textContent: t })));
  if (judged) summary.firstChild.title = `All the signals over these games together: ${zText(p.z)} standard deviations from typical for the rating. About ${rarityText(p.rarity)} ordinary players of this rating score this high or higher over this many games.`;
  const parts = [];
  const ipr = iprFor(rows);
  if (ipr && !p.notJudged) {
    const t = iprText(ipr);
    const span = el("span", { textContent: t.narrow ? `IPR ${t.value} (${t.range})` : "IPR needs more games" });
    span.title = `Performance rating from the moves: the rating at which these ${ipr.games} games would be exactly typical (range ${t.range}).`;
    parts.push(span);
  }
  const turn = p.turning;
  if (turn && turn.faced && turn.expected !== null) {
    const span = el("span", { textContent: `Turning ${turn.found}/${turn.faced} (typ ${turn.expected.toFixed(1)})` });
    span.title = `Turning points found, of those faced, and how many a typical player of this rating finds in those positions${turn.faced < TURNING_MIN ? ` (fewer than ${TURNING_MIN}: too few to say much)` : `: z ${zText(turn.z)}`}.`;
    parts.push(span);
  }
  if (p.patterns["turning-points"]) {
    parts.push(el("span", { className: "tag lvl-unusual", textContent: "Turning points", title: "Far more turning points found than is typical for this rating, across these games" }));
  }
  box.replaceChildren(head, summary, ...(parts.length ? [el("div", { className: "prow dim" }, ...parts)] : []));
}

function status(text) {
  $("scanStatus").textContent = text;
}

// ---- players and scanning ------------------------------------------------------------------------------

const colorIn = (game, user) => (String(game.white.name).toLowerCase() === String(user).toLowerCase() ? "w" : "b");

function sortItems() {
  const cur = item();
  state.items.sort((x, y) => y.end - x.end);
  state.gi = cur ? state.items.indexOf(cur) : -1;
}

async function openPlayer(user, focusId = null) {
  stopScan();
  pause();
  state.user = user;
  state.items = [];
  state.gi = -1;
  $("user").value = user;
  document.title = `FishFryer · Replay Theater · ${user}`;
  const url = new URL(location.href);
  url.search = new URLSearchParams({ user }).toString();
  history.replaceState(null, "", url);
  status("Loading…");
  const rows = await loadPlayerGames(user).catch(() => []);
  if (state.user !== user) return;
  state.items = rows.map((r) => ({ id: r.game.id, end: r.game.end, json: r.json, game: r.game, color: r.color, status: "done", row: r }));
  sortItems();
  renderList();
  status(rows.length ? `${rows.length} analysed game${rows.length === 1 ? "" : "s"} on this computer. Scan reads the latest ${SCAN_GAMES} of one time control from chess.com.` : `Nothing analysed for ${user} yet. Scan reads their latest ${SCAN_GAMES} games of one time control from chess.com.`);
  const focus = state.items.findIndex((it) => it.id === focusId);
  if (state.items.length) select(Math.max(0, focus), 0, focus >= 0);
  else clearGame();
}

function clearGame() {
  state.gi = -1;
  state.anom = { byPly: new Map(), windows: [], plateaus: [], stops: [] };
  state.board.flip("w");
  state.board.show(START_FEN);
  state.telemetry.set(null);
  renderBars();
  renderReadout(0, false);
  renderVerdict();
  renderPgn();
  $("plyText").textContent = "–";
  for (const id of ["first", "prev", "next", "last"]) $(id).disabled = true;
}

// What the popup lists for a game shown here: who was judged, against whom, and how it came out.
function recentOf(r) {
  const side = r.color === "w" ? r.game.white : r.game.black;
  const opp = r.color === "w" ? r.game.black : r.game.white;
  return { id: r.game.id, url: r.game.url || "", subject: side.name, opponent: opp.name, rating: side.rating || null, level: r.a.level, title: r.a.title || "", at: Date.now() };
}

function stopScan() {
  if (state.scan) state.scan.controller.abort(new DOMException("Stopped", "AbortError"));
  state.scan = null;
  engine.kill();
}

function setScanning(on) {
  $("scan").hidden = on;
  $("stopScan").hidden = !on;
  $("user").disabled = on;
  $("tc").disabled = on;
}

// Analyses one game from the list (or reads its saved analysis) and judges it from `user`'s
// side. Returns true if it was analysed before, false if just now, and null if it failed
// (the game is then marked as an error). Throws only when stopped.
async function analyseItem(it, user, titles, signal, label, depth = undefined) {
  it.status = "analysing";
  renderItem(it);
  const progress = (done, total) => {
    it.done = done;
    it.total = total;
    renderItem(it);
    status(`${label}: position ${Math.min(done + 1, total)}/${total}`);
  };
  let cached = null;
  try {
    const res = await analyseOne({ json: it.json, game: it.game }, { engine, lock, signal, onProgress: progress, depth });
    it.row = await buildRow(res, user, res.game, titles);
    it.status = "done";
    cached = res.cached;
  } catch (err) {
    if (signal.aborted) throw err;
    it.status = "error";
    it.error = err.message || String(err);
  }
  renderItem(it);
  renderPooled();
  return cached;
}

// After a run stops, the games it was analysing go back in the queue.
function requeue() {
  for (const it of state.items) if (it.status === "analysing") {
    it.status = "queued";
    renderItem(it);
  }
}

// Looks up titles (GM, IM, FM…), since titled players are never judged. A failed look-up
// doesn't stop anything: players rated 2100+ aren't judged either way.
function titlesOf(names, signal) {
  return lookUp(names, { signal }).catch((err) => {
    if (signal.aborted) throw err;
    return knownTitles().catch(() => ({}));
  });
}

async function scan(user) {
  if (!api.validUsername(user)) {
    status("That doesn't look like a chess.com username.");
    return;
  }
  if (user.toLowerCase() !== state.user.toLowerCase() || !state.items.length) await openPlayer(user);
  stopScan();
  const run = { controller: new AbortController() };
  const signal = run.controller.signal;
  state.scan = run;
  setScanning(true);
  let fresh = 0;
  let reused = 0;
  try {
    status(lock.locked ? "Waiting for the live game to end…" : "Reading the archive…");
    await lock.waitUnlocked(signal);
    status("Reading the archive…");
    const archives = await api.archives(user, { signal });
    if (archives === null) {
      status(`chess.com has no player named “${user}”.`);
      return;
    }
    const months = new Map(); // read each month only once
    const month = (u) => {
      if (!months.has(u)) months.set(u, api.monthGames(u, { signal }));
      return months.get(u);
    };
    const tc = $("tc").value || (await mostPlayed(archives, month));
    state.tc = tc;
    const latest = tc ? await latestGames(archives, month, SCAN_GAMES, tc) : [];
    if (!latest.length) {
      status(tc ? `No finished ${tc} games in their archive.` : "No finished standard games in their archive.");
      return;
    }
    status("Checking the players' profiles for titles…");
    const titles = await titlesOf([user, ...latest.flatMap(({ game }) => [game.white.name, game.black.name])], signal);
    const queue = [];
    for (const { json, game } of latest) {
      let it = state.items.find((x) => x.id === game.id);
      if (!it) {
        it = { id: game.id, end: game.end, json, game, color: colorIn(game, user), status: "queued", done: 0, total: 0, row: null };
        state.items.push(it);
      }
      if (it.status !== "done") queue.push(it);
      else reused++;
    }
    sortItems();
    renderList();
    for (const [k, it] of queue.entries()) {
      signal.throwIfAborted();
      const cached = await analyseItem(it, user, titles, signal, `Analysing game ${k + 1} of ${queue.length}`);
      if (cached === true) reused++;
      else if (cached === false) fresh++;
      if (state.gi < 0 && it.status === "done") select(state.items.indexOf(it), 0, false);
    }
    renderList();
    if (row()) {
      renderVerdict();
      remember([recentOf(row())]).catch(() => {});
    }
    refreshRecent(state.items.filter((it) => it.row).map((it) => recentOf(it.row))).catch(() => {});
    status(`Latest ${latest.length} ${tc} games: ${fresh} analysed now, ${reused} already analysed.`);
  } catch (err) {
    if (signal.aborted) status("Scan stopped. Analysed positions are kept.");
    else status(err.message || String(err));
    requeue();
  } finally {
    engine.kill(); // nothing left to search: free the worker
    if (state.scan === run) state.scan = null;
    setScanning(false);
  }
}

// One game from a chess.com game page (the popup's "Inspect"). Shown at once if analysed
// before; otherwise we find it in the player's latest archives (finished games only), analyse
// it and show it. ref: { kind, number } (shared/recent.js gameRefOf).
async function inspect(user, ref) {
  await openPlayer(user);
  if (state.user !== user) return;
  const known = state.items.findIndex((it) => it.status === "done" && it.row.depth >= INSPECT_DEPTH && sameGame(gameRefOf(it.game.url), ref));
  if (known >= 0) {
    select(known);
    status(`Game #${ref.number}, analysed before. Scan reads ${user}'s latest ${SCAN_GAMES} from chess.com.`);
    return;
  }
  stopScan();
  const run = { controller: new AbortController() };
  const signal = run.controller.signal;
  state.scan = run;
  setScanning(true);
  try {
    status(lock.locked ? "Waiting for the live game to end…" : `Looking for game #${ref.number}…`);
    await lock.waitUnlocked(signal);
    status(`Looking for game #${ref.number} in ${user}'s archive…`);
    const archives = await api.archives(user, { signal });
    if (archives === null) {
      status(`chess.com has no player named “${user}”.`);
      return;
    }
    const found = await findGame(archives, (u) => api.monthGames(u, { signal }), ref);
    if (!found) {
      status(`Game #${ref.number} isn't among ${user}'s finished standard games of the last ${INSPECT_MONTHS} months.`);
      return;
    }
    const { json, game } = found;
    status("Checking the players' profiles for titles…");
    const titles = await titlesOf([game.white.name, game.black.name], signal);
    let it = state.items.find((x) => x.id === game.id);
    if (!it) {
      it = { id: game.id, end: game.end, json, game, color: colorIn(game, user), status: "queued", done: 0, total: 0, row: null };
      state.items.push(it);
    }
    sortItems();
    renderList();
    if (it.status !== "done" || it.row.depth < INSPECT_DEPTH) await analyseItem(it, user, titles, signal, `Analysing game #${ref.number} at depth ${INSPECT_DEPTH}`, INSPECT_DEPTH);
    if (it.status === "done") {
      select(state.items.indexOf(it));
      const opp = it.color === "w" ? game.black : game.white;
      status(`Game #${ref.number} against ${opp.name}. Scan reads ${user}'s latest ${SCAN_GAMES} from chess.com.`);
    } else status(it.error || "That game couldn't be analysed.");
  } catch (err) {
    if (signal.aborted) status("Stopped. Analysed positions are kept.");
    else status(err.message || String(err));
    requeue();
  } finally {
    engine.kill();
    if (state.scan === run) state.scan = null;
    setScanning(false);
  }
}

async function showPlayers() {
  const players = await analysedPlayers().catch(() => []);
  $("games").hidden = true;
  $("players").hidden = !players.length;
  status(players.length ? "Enter a username and press Scan, or pick a player below." : `Enter a chess.com username and press Scan to analyse their latest ${SCAN_GAMES} games.`);
  $("playerList").replaceChildren(...players.map((p) => {
    const b = el("button", { type: "button" }, el("span", { textContent: p.name }), el("span", { className: "count", textContent: String(p.games) }));
    b.addEventListener("click", () => openPlayer(p.name));
    return el("li", {}, b);
  }));
}

// ---- dialogs ---------------------------------------------------------------------------------------------

function openGuide() {
  const r = row();
  if (!r) return;
  const name = r.a.player.name;
  const body = $("guideBody");
  if (state.own && name.toLowerCase() === state.own) {
    body.replaceChildren(el("p", { textContent: "These are your own games. FishFryer measures them exactly like anyone else's; there's nothing to report." }));
  } else {
    const profile = `https://www.chess.com/member/${encodeURIComponent(name)}`;
    body.replaceChildren(
      el("p", { textContent: "FishFryer never reports anyone, and nothing it shows is proof. chess.com runs its own fair-play checks on far more data than one browser has, and only chess.com can decide." }),
      el("ol", {},
        el("li", {}, "Open the player's profile on chess.com: ", el("a", { href: profile, target: "_blank", rel: "noopener noreferrer", textContent: `chess.com/member/${name}` }), "."),
        el("li", { textContent: "Use the Report option on the profile (or on the game page) and choose the fair-play / cheating reason." }),
        el("li", {}, "Add the game: ", r.game.url ? el("a", { href: r.game.url, target: "_blank", rel: "noopener noreferrer", textContent: r.game.url.replace("https://www.", "") }) : "the game link", ". You don't need to explain these numbers.")),
      el("p", { textContent: "Please don't accuse anyone in chat, the forums or on social media. chess.com's rules don't allow it, and a great game is not proof of anything." }),
      el("p", { className: "dim", textContent: "If chess.com has already closed the account, there's nothing left to report. The player overview shows the account's status." }));
  }
  $("guideDlg").showModal();
}

for (const d of document.querySelectorAll("dialog")) {
  d.querySelector(".close").addEventListener("click", () => d.close());
  d.addEventListener("click", (e) => {
    if (e.target === d) d.close(); // a click on the backdrop
  });
}

// ---- events ---------------------------------------------------------------------------------------------

$("scanForm").addEventListener("submit", (e) => {
  e.preventDefault();
  scan($("user").value.trim());
});
$("stopScan").addEventListener("click", () => stopScan());
$("first").addEventListener("click", () => step(-Infinity));
$("prev").addEventListener("click", () => step(-1));
$("play").addEventListener("click", () => toggle());
$("next").addEventListener("click", () => step(1));
$("last").addEventListener("click", () => step(Infinity));
$("flip").addEventListener("click", () => flip());
const saveSettings = () => chrome.storage.sync.set({ theater: { slow: state.slow, sound: state.sound } }).catch(() => {});
$("slow").addEventListener("change", () => {
  state.slow = $("slow").checked;
  saveSettings();
});
function setSound(on) {
  state.sound = on;
  sounds.enabled = on;
  $("sound").checked = on;
  saveSettings();
}
$("sound").addEventListener("change", () => setSound($("sound").checked));
$("reportGuide").addEventListener("click", () => openGuide());
$("about").addEventListener("click", () => $("aboutDlg").showModal());
$("games").addEventListener("click", (e) => {
  const b = e.target.closest(".g");
  if (!b || b.disabled) return;
  b.blur();
  pause();
  select(Number(b.dataset.i));
});
$("pgn").addEventListener("click", (e) => {
  const b = e.target.closest("button.mv");
  if (!b) return;
  b.blur();
  pause();
  setPly(Number(b.dataset.ply), MOVE);
});

addEventListener("keydown", (e) => {
  if ($("app").hidden || e.altKey || e.ctrlKey || e.metaKey) return;
  if (document.querySelector("dialog[open]")) return;
  const t = e.target;
  const tag = t && t.tagName;
  if (tag === "INPUT" && t.type !== "checkbox") return;
  if ((tag === "BUTTON" || tag === "INPUT") && (e.key === " " || e.key === "Enter")) return;
  const actions = {
    ArrowLeft: () => (e.shiftKey ? jump(-1) : step(-1)),
    ArrowRight: () => (e.shiftKey ? jump(1) : step(1)),
    " ": toggle,
    f: flip,
    F: flip,
    m: () => setSound(!state.sound),
    M: () => setSound(!state.sound),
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

// ---- start ----------------------------------------------------------------------------------------------

// Help text from the shipped calibration: what the numbers are compared with, and how often
// honest players came out unusual.
if (byPosition()) $("aboutBasis").textContent = basisText();
if (honestRatesText()) $("aboutRates").textContent = honestRatesText();

(async () => {
  const saved = await chrome.storage.sync.get({ theater: null, username: "" });
  state.slow = !(saved.theater && saved.theater.slow === false);
  $("slow").checked = state.slow;
  state.sound = !(saved.theater && saved.theater.sound === false);
  sounds.enabled = state.sound;
  $("sound").checked = state.sound;
  state.own = String(saved.username || "").toLowerCase();
  state.board = new Board($("board"), { orientation: "w" });
  state.telemetry = new Telemetry($("tracks"), {
    onScrub: (p) => {
      if (!row()) return;
      pause();
      setPly(p);
    },
    onHover: (p) => {
      if (!row() || state.raf) return;
      if (p === null) renderReadout(state.ply, false);
      else renderReadout(p, true);
    },
  });
  clearGame();
  const params = new URLSearchParams(location.search);
  const user = (params.get("user") || "").trim();
  // From the popup: ?user=X&scan=1 scans X; ?user=X&inspect=live-123 shows that one game.
  const ref = (params.get("inspect") || "").match(/^(?:(live|daily)-)?(\d{4,20})$/);
  if (!user || !api.validUsername(user)) showPlayers();
  else if (ref) inspect(user, { kind: ref[1] || null, number: ref[2] });
  else if (params.get("scan") === "1") openPlayer(user).then(() => scan(user));
  else openPlayer(user, params.get("game"));
})();
