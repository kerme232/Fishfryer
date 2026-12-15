// The check page. Link a chess.com account with a code on its profile, pick one of its finished
// games, and Stockfish goes over every position on this computer. Then each player's moves and
// move times are compared with what's typical for their rating (website/app/forensics/).
//
// The server part (functions/api/) only says which account is linked and hands over that
// account's finished games. The engine, the numbers and the result stay on this computer.

import * as api from "./api.js";
import { parseGame, positionsOf } from "../forensics/pgn.js";
import { moveStats, telling } from "../forensics/moves.js";
import { bookInfo, load as loadBook } from "../forensics/book.js";
import { assessPlayer, MIN_MOVES } from "../forensics/score.js";
import { anomalies } from "../forensics/moments.js";
import { Engine } from "../engine/uci.js";
import { analyseGame } from "../engine/analyse.js";
import { el, lower, resultFor, tcLabel, tcShort, dayOf, shortDay, monthName, basisText, baselineNote, levelRatesText, CALIBRATED_DEPTH } from "./words.js";
import { playerPanel, waitingPanel, moveRows, MOVES_KEY } from "./result.js";

const $ = (id) => document.getElementById(id);
const engine = new Engine();
const NO_BOOK = { plies: 0, opening: "" };
const LINK_KEY = "ff-link"; // sessionStorage: the code being linked, so a reload keeps it
const USERNAME = /^[A-Za-z0-9_-]{2,30}$/;
const RES = { win: ["W", "Won"], loss: ["L", "Lost"], draw: ["D", "Drawn"] };

const state = {
  user: "",
  listing: 0, // goes up with every list asked for; older answers are dropped
  json: null, game: null, book: NO_BOOK, titles: null,
  depth: CALIBRATED_DEPTH,
  // "<game id>|<depth>" -> positions, filled in as the engine goes. Only a run that is going or
  // finished is kept: see analyse().
  done: new Map(),
  run: null, // { controller, game, depth, positions, times, loaded }
};

// ---- small helpers ---------------------------------------------------------------------

function show(part) {
  for (const id of ["off", "link", "linked"]) $(id).hidden = id !== part;
}

function status(text, retry = null) {
  const node = $("status");
  node.replaceChildren(text || "");
  if (retry) {
    const again = el("button", { type: "button", className: "btn quiet small", textContent: "Try again" });
    again.addEventListener("click", retry);
    node.append(" ", again);
  }
  node.hidden = !text;
}

function message(id, text, bad = false) {
  $(id).textContent = text || "";
  $(id).classList.toggle("bad", !!bad);
}

function busy(button, on, text) {
  button.disabled = on;
  if (on) {
    button.dataset.text = button.textContent;
    if (text) button.textContent = text;
  } else if (button.dataset.text) {
    button.textContent = button.dataset.text;
    delete button.dataset.text;
  }
}

function saved() {
  try {
    const s = JSON.parse(sessionStorage.getItem(LINK_KEY) || "null");
    return s && s.until > Date.now() && s.code && s.username ? s : null;
  } catch {
    return null;
  }
}
const forget = () => { try { sessionStorage.removeItem(LINK_KEY); } catch { /* nothing kept */ } };

// ---- start -------------------------------------------------------------------------------

// For the site's owner, when the server part has no usable SESSION_SECRET (server/session.js).
const OFF_WHY = {
  missing: "For the site's owner: this copy of the site has no SESSION_SECRET. Add it in Cloudflare under Settings, Variables and secrets, for Production, then publish the site again.",
  short: "For the site's owner: SESSION_SECRET is there, but shorter than 32 characters. Replace it in Cloudflare with 48 or more random letters and numbers, then publish the site again.",
  name: "For the site's owner: a variable in Cloudflare is named almost like SESSION_SECRET. Check its name for a space or a small letter, then publish the site again.",
};

async function init() {
  status("Loading…");
  try {
    const me = await api.me();
    status("");
    if (me.username) showLinked(me.username);
    else showLink();
  } catch (err) {
    if (err.status === 503) {
      status("");
      show("off");
      message("offWhy", OFF_WHY[err.data && err.data.reason] || "");
    } else {
      status(err.message, init);
    }
  }
}

// ---- linking -------------------------------------------------------------------------------

function showLink(note = "") {
  show("link");
  message("linkMsg", note, !!note);
  const s = saved();
  if (s) return codeStep(s);
  $("codeStep").hidden = true;
  $("startForm").hidden = false;
  $("username").focus();
}

function codeStep(s) {
  $("startForm").hidden = true;
  $("codeStep").hidden = false;
  $("code").textContent = s.code;
  $("username").value = s.username;
  $("copy").focus();
  lookByItself(s);
}

// While the code is out, the page looks for it on the profile by itself: every AUTO_SECONDS
// while the page is in view, and at once when the person comes back to it from chess.com.
// The server keeps chess.com's answer for 30 seconds, so chess.com is asked at most twice a
// minute however often this looks. It stops once the account is linked or the code runs out.
const AUTO_SECONDS = 10;
let autoUntil = 0;
let autoTimer = 0;

function lookByItself(s) {
  autoUntil = s.until;
  lookAgain();
}

function stopLooking() {
  autoUntil = 0;
  clearTimeout(autoTimer);
}

function lookAgain(ms = AUTO_SECONDS * 1000) {
  clearTimeout(autoTimer);
  if (autoUntil) autoTimer = setTimeout(autoLook, ms);
}

async function autoLook() {
  if (!autoUntil) return;
  if (Date.now() > autoUntil) {
    stopLooking();
    forget();
    showLink("That code has run out. Start again to get a new one.");
    return;
  }
  if (!document.hidden) await lookForCode(false);
  lookAgain();
}

document.addEventListener("visibilitychange", () => {
  if (autoUntil && !document.hidden) lookAgain(0);
});

// One look at the profile at a time. byHand: the person pressed "Check now", so the page says
// how it went; the page's own looks only speak up once the account is linked or the code has
// run out.
let looking = false;
let loud = false;

async function lookForCode(byHand) {
  if (byHand) {
    loud = true;
    busy($("checkLink"), true, "Checking…");
    message("linkMsg", "");
  }
  if (looking) return;
  looking = true;
  try {
    const r = await api.checkLink();
    if (r.username) {
      stopLooking();
      forget();
      showLinked(r.username, { justLinked: true });
    } else if (loud) {
      message("linkMsg", r.message || "The code isn't on your profile yet. Try again shortly.");
    }
  } catch (err) {
    if (err.status === 400) {
      stopLooking();
      forget();
      showLink(err.message);
    } else if (loud) {
      message("linkMsg", err.message, true);
    }
  } finally {
    if (loud) busy($("checkLink"), false);
    looking = false;
    loud = false;
  }
}

$("startForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("username").value.trim();
  if (!USERNAME.test(name)) {
    $("username").setAttribute("aria-invalid", "true");
    message("linkMsg", name ? "That isn't a chess.com username: 2 to 30 letters, digits, _ or -." : "Type your chess.com username first.", true);
    $("username").focus();
    return;
  }
  $("username").removeAttribute("aria-invalid");
  busy($("startBtn"), true, "Looking it up…");
  message("linkMsg", "");
  try {
    const r = await api.startLink(name);
    const s = { username: r.username, code: r.code, until: Date.now() + r.minutes * 60000 };
    try { sessionStorage.setItem(LINK_KEY, JSON.stringify(s)); } catch { /* the code still shows */ }
    codeStep(s);
  } catch (err) {
    message("linkMsg", err.message, true);
    if (err.status === 503) init();
  } finally {
    busy($("startBtn"), false);
  }
});

$("copy").addEventListener("click", async () => {
  const code = $("code").textContent;
  try {
    await navigator.clipboard.writeText(code);
    $("copy").textContent = "Copied";
    setTimeout(() => { $("copy").textContent = "Copy"; }, 2000);
  } catch {
    const range = document.createRange();
    range.selectNodeContents($("code"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    message("linkMsg", "The code is selected: copy it with Ctrl+C, or ⌘C on a Mac.");
  }
});

$("checkLink").addEventListener("click", () => lookForCode(true));

$("restart").addEventListener("click", () => {
  stopLooking();
  forget();
  message("linkMsg", "");
  $("codeStep").hidden = true;
  $("startForm").hidden = false;
  $("username").select();
  $("username").focus();
});

// ---- the linked account's games ------------------------------------------------------------

async function showLinked(username, { justLinked = false } = {}) {
  state.user = username;
  show("linked");
  $("who").textContent = username;
  status(justLinked ? `Linked. You can take the code off your chess.com profile now.` : "");
  $("month").replaceChildren();
  $("list").replaceChildren();
  message("gamesMsg", "Loading your months…");
  try {
    const r = await api.months();
    if (!r.months.length) {
      message("gamesMsg", "No finished games on chess.com yet.");
      return;
    }
    $("month").replaceChildren(...r.months.map((m) => el("option", { value: m, textContent: monthName(m) })));
    await listMonth(r.months[0]);
    if (justLinked) $("month").focus();
  } catch (err) {
    if (err.status === 401) return relink();
    message("gamesMsg", err.message, true);
  }
}

$("month").addEventListener("change", () => listMonth($("month").value));

async function listMonth(month) {
  const token = ++state.listing;
  $("month").value = month;
  message("gamesMsg", `Loading ${monthName(month)}…`);
  $("list").setAttribute("aria-busy", "true");
  try {
    const r = await api.games(month);
    if (token !== state.listing) return;
    $("list").replaceChildren(...r.games.map(gameItem));
    const n = r.games.length;
    message("gamesMsg", n ? `${n} finished game${n === 1 ? "" : "s"}, newest first.` : `No finished standard games in ${monthName(month)}.`);
  } catch (err) {
    if (token !== state.listing) return;
    if (err.status === 401) return relink();
    message("gamesMsg", err.message, true);
  } finally {
    if (token === state.listing) $("list").removeAttribute("aria-busy");
  }
}

function gameItem(g) {
  const res = resultFor(g, state.user) || "draw";
  const white = lower(g.white.username) === lower(state.user);
  const opp = white ? g.black : g.white;
  const button = el("button", { type: "button", className: "ck-g", dataset: { url: g.url }, "aria-current": state.json && state.json.url === g.url ? "true" : "false" },
    el("span", { className: `res ${res}`, "aria-hidden": "true", textContent: RES[res][0] }),
    el("span", { className: "sr", textContent: `${RES[res][1]} ` }),
    el("span", { className: "opp" }, el("span", { className: "vs", textContent: "vs " }), opp.username, " ", el("span", { className: "rt", textContent: opp.rating ? String(opp.rating) : "" })),
    " ",
    el("span", { className: "sub", textContent: [tcShort(g), white ? "white" : "black", shortDay(g.end_time), g.rated ? "" : "unrated"].filter(Boolean).join(" · ") }));
  button.addEventListener("click", () => selectGame(g));
  return el("li", {}, button);
}

// The link ran out (or was undone elsewhere): back to the start.
function relink() {
  stopRun();
  state.user = "";
  state.json = null;
  state.game = null;
  showLink("Your link has run out. Link your account again to see your games.");
}

$("unlink").addEventListener("click", async () => {
  busy($("unlink"), true);
  try {
    await api.logout();
    stopRun();
    state.user = "";
    state.json = null;
    state.game = null;
    state.done.clear();
    $("game").hidden = true;
    $("empty").hidden = false;
    status("Unlinked on this computer.");
    showLink();
  } catch (err) {
    status(err.message);
  } finally {
    busy($("unlink"), false);
  }
});

// ---- one game --------------------------------------------------------------------------------

async function selectGame(json) {
  if (state.json === json) {
    $("game-h").focus();
    return;
  }
  stopRun();
  status("");
  state.json = json;
  for (const b of $("list").querySelectorAll(".ck-g")) b.setAttribute("aria-current", "false");
  const li = [...$("list").children].find((node) => node.firstChild && node.firstChild.dataset.url === json.url);
  if (li) li.firstChild.setAttribute("aria-current", "true");
  message("gameMsg", "");
  $("empty").hidden = true;
  $("game").hidden = false;
  $("result").replaceChildren();
  $("movesBox").hidden = true;
  let game;
  try {
    game = parseGame(json);
  } catch (err) {
    state.game = null;
    $("game-h").textContent = "This game can't be checked";
    $("meta").textContent = "";
    $("opening").textContent = "";
    message("gameMsg", err.message, true);
    $("go").hidden = true;
    return;
  }
  state.game = game;
  state.book = NO_BOOK;
  state.titles = null;
  $("game-h").replaceChildren(game.white.name, el("span", { className: "rt", textContent: ` ${game.white.rating || ""}` }),
    el("span", { className: "vs", textContent: " vs " }), game.black.name, el("span", { className: "rt", textContent: ` ${game.black.rating || ""}` }));
  const result = game.result.replace("1/2-1/2", "½–½").replace("1-0", "1–0").replace("0-1", "0–1");
  const meta = [game.termination ? `${result}, ${game.termination}` : result, tcLabel(json), game.rated ? "rated" : "unrated", dayOf(game.end)].filter(Boolean).join(" · ");
  $("meta").replaceChildren(meta, game.url ? " · " : "", game.url ? el("a", { href: game.url, rel: "noopener", target: "_blank", textContent: "Game on chess.com" }) : "");
  $("opening").textContent = "";
  render();
  $("game-h").focus({ preventScroll: true });
  if (matchMedia("(max-width: 1079px)").matches) $("game").scrollIntoView({ behavior: "smooth", block: "start" });
  const [book, titles] = await Promise.all([bookInfo(game).catch(() => NO_BOOK), titlesOf(game)]);
  if (state.game !== game) return;
  state.book = book;
  state.titles = titles;
  $("opening").textContent = openingText(game, book);
  render();
}

// Players with a chess title aren't judged. null: couldn't find out just now.
function titlesOf(game) {
  return api.titles([game.white.name, game.black.name]).then((r) => r.titles, () => null);
}

function openingText(game, book) {
  const first = moveStats(game, [], { bookPlies: book.plies })[0];
  if (first && !first.opening) return "A set-up position: no opening book, and moves 1 to 12 can count.";
  if (book.opening) return `${book.opening}. The first ${book.plies} half-move${book.plies === 1 ? " is" : "s are"} known opening theory. Book moves and moves 1 to 12 never count.`;
  return "No named opening. Moves 1 to 12 never count.";
}

const positionsFor = (game, depth) => {
  const key = `${game.id}|${depth}`;
  if (!state.done.has(key)) state.done.set(key, []);
  return state.done.get(key);
};
const count = (positions) => positions.filter(Boolean).length;

$("depth").value = String(state.depth);
$("depth").addEventListener("change", () => {
  state.depth = Number($("depth").value);
  render();
});

$("go").addEventListener("click", () => analyse());
$("stop").addEventListener("click", () => {
  if (stopRun()) message("gameMsg", "Stopped. The next check starts again from the first position, so every check of a game gives the same numbers.");
  render();
  $("go").focus();
});

// The engine goes over the positions in order and keeps what it learnt from the earlier ones,
// as in the calibration. A run that was cut off can't be carried on the same way, so every run
// starts from the first position with a fresh engine: the same game at the same depth always
// gives the same numbers.
async function analyse() {
  const game = state.game;
  if (!game || state.run) return;
  const depth = state.depth;
  const total = game.plies.length + 1;
  if (count(positionsFor(game, depth)) >= total) return;
  const key = `${game.id}|${depth}`;
  const positions = [];
  state.done.set(key, positions);
  const run = { controller: new AbortController(), game, depth, key, positions, times: [], loaded: null };
  state.run = run;
  setRunning(true);
  message("gameMsg", "");
  engine.onLoad = (got, total) => {
    if (state.run !== run) return;
    run.loaded = [got, total];
    showProgress();
  };
  render();
  try {
    await analyseGame(positionsOf(game), {
      engine,
      depth,
      signal: run.controller.signal,
      results: positions,
      onPosition: () => {
        run.times.push(performance.now());
        if (state.game === game) renderSoon();
      },
    });
    if (state.titles === null) state.titles = await titlesOf(game);
  } catch (err) {
    if (!run.controller.signal.aborted) {
      drop(run);
      if (state.game === game) message("gameMsg", `The engine stopped: ${err.message || err}. Check the game again to start from the first position.`, true);
    }
  } finally {
    if (state.run === run) {
      engine.kill(); // nothing left to search: let the engine's memory go
      state.run = null;
      setRunning(false);
    }
    if (state.game === game) render();
  }
}

// Throws away a run that didn't finish (see analyse()).
function drop(run) {
  if (state.done.get(run.key) === run.positions && count(run.positions) < run.game.plies.length + 1) state.done.delete(run.key);
}

function stopRun() {
  const run = state.run;
  if (run) {
    run.controller.abort(new DOMException("Stopped", "AbortError"));
    state.run = null;
    setRunning(false);
    drop(run);
  }
  engine.kill();
  return run;
}

function setRunning(on) {
  $("stop").hidden = !on;
  $("go").hidden = on;
  $("depth").disabled = on;
  document.body.dataset.engine = on ? "on" : "off";
}

addEventListener("pagehide", () => engine.kill());

// ---- drawing ------------------------------------------------------------------------------

let soon = 0;
function renderSoon() {
  if (soon) return;
  soon = requestAnimationFrame(() => {
    soon = 0;
    render();
  });
}

const MB = (n) => Math.round(n / 1e6);

function showProgress() {
  const game = state.game;
  if (!game) return;
  const run = state.run && state.run.game === game ? state.run : null;
  const depth = run ? run.depth : state.depth;
  const positions = positionsFor(game, depth);
  const total = game.plies.length + 1;
  const done = Math.min(total, count(positions));
  let text;
  if (run) {
    if (!run.times.length && done < total) {
      text = run.loaded && run.loaded[0] < run.loaded[1]
        ? `Loading Stockfish: ${MB(run.loaded[0])} of ${MB(run.loaded[1])} MB. This happens once; afterwards it starts at once.`
        : "Starting Stockfish…";
    } else {
      const left = total - done;
      // Time per position: the larger of the average over the last ten and over the whole run.
      // The opening goes quicker than the middlegame, and the last ten alone can be a quick
      // stretch before slow ones; either way, better to say too much time than too little.
      const all = run.times;
      const t = all.slice(-11);
      const per = t.length >= 3 ? Math.max((t[t.length - 1] - t[0]) / (t.length - 1), (all[all.length - 1] - all[0]) / (all.length - 1)) : null;
      const eta = per && left ? Math.max(1, Math.round((per * left) / 1000)) : null;
      text = `Checking position ${Math.min(done + 1, total)} of ${total} at depth ${depth}…${eta ? ` About ${eta < 60 ? `${eta} s` : `${Math.round(eta / 60)} min`} left.` : ""}`;
    }
  } else if (done >= total) {
    text = `All ${total} positions checked at depth ${depth}.`;
  } else {
    text = `${total} positions to check at depth ${depth}. Every check runs on your computer.`;
  }
  $("progress").textContent = text;
  $("bar").style.width = `${((done / total) * 100).toFixed(1)}%`;
  $("meter").setAttribute("aria-valuemax", String(total));
  $("meter").setAttribute("aria-valuenow", String(done));
  $("meter").classList.toggle("done", done >= total);
  $("go").hidden = !!run || done >= total;
}

function render() {
  const game = state.game;
  if (!game) return;
  showProgress();
  if ($("howto").dataset.tc !== game.timeClass) {
    $("howto").dataset.tc = game.timeClass;
    $("howto").replaceChildren(...howto(game));
  }
  const run = state.run && state.run.game === game ? state.run : null;
  const positions = positionsFor(game, run ? run.depth : state.depth);
  const total = game.plies.length + 1;
  const complete = count(positions) >= total;
  const stats = moveStats(game, positions, { bookPlies: state.book.plies });
  if (!complete) {
    const done = count(positions);
    const so = (color) => {
      const n = telling(stats, color).length;
      return done ? `${done} of ${total} positions checked, ${n} telling move${n === 1 ? "" : "s"} so far.` : "Not checked yet.";
    };
    $("result").replaceChildren(waitingPanel("w", game.white, so("w")), waitingPanel("b", game.black, so("b")));
    $("movesBox").hidden = true;
    return;
  }
  const assess = {};
  for (const color of ["w", "b"]) {
    assess[color] = assessPlayer({ stats, color, game, key: `${game.id}|${color}`, titles: state.titles || {} });
  }
  const anom = anomalies(stats, assess);
  const panels = ["w", "b"].map((color) => playerPanel(assess[color], { game, stats, anom }));
  $("result").replaceChildren(...panels);
  if (state.titles === null) {
    message("gameMsg", "chess.com's lists of titled players couldn't be read just now. FishFryer doesn't judge titled players: if either player holds a chess title, set this result aside and check again later.", true);
  }
  $("moves").tBodies[0].replaceChildren(...moveRows(stats, anom));
  $("movesBox").hidden = false;
}

function howto(game) {
  return [
    el("p", { className: "t", textContent: "Statistics, not proof" }),
    el("p", { textContent: `Each player is compared with ${basisText()}, on telling moves only: after the opening book and move 12, with more than one legal move, before the game was decided. At least ${MIN_MOVES} are needed. ${baselineNote(game.timeClass)}` }),
    el("p", { textContent: "One game proves nothing: strong players have great games, and a player who is better than their rating will often look unusual. If an account worries you, use the Report option on its chess.com profile: chess.com's Fair Play team can see far more than this page." }),
    el("p", { textContent: levelRatesText() }),
  ];
}

$("movesKey").textContent = MOVES_KEY;
loadBook().catch(() => {});
init();
