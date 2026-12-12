// Toolbar popup: the killswitch's state, the chess.com game in the active tab, a username
// lookup, and the last few games opened in the Replay Theater. It only opens pages. Nothing
// is fetched or analysed here.
//
// We can read the active tab's address and title because FishFryer has host access to
// chess.com. That needs no "tabs" permission, and we don't look at any other site.
// The tests use popup.html?tab=<id> to read that tab instead of the active one.

import { LockClient } from "../shared/lock-client.js";
import { describeLock, lockTag } from "../shared/lock-core.js";
import { validUsername } from "../api/chesscom.js";
import { recentGames, gameRefOf, sameGame, playersOfTitle } from "../shared/recent.js";
import { levelTag } from "../ui/levels.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient({ pollMs: 1500 });

const state = {
  mode: "pending", // pending | locked | ready
  lock: null,
  tab: null,
  ref: null, // { kind, number, username } of the game in the active tab
  players: null, // { white: { name, title }, black: { name, title } } from the tab's title
  side: "w", // whose side Inspect opens
  own: "", // the username saved by the other pages (lowercase)
  recent: null, // newest first, once read
};

function el(tag, props = {}, ...children) {
  const n = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c !== null && c !== undefined && c !== false) n.append(c);
  return n;
}

const pageUrl = (path, params = null) => chrome.runtime.getURL(path) + (params ? `?${new URLSearchParams(params)}` : "");
async function go(url) {
  await chrome.tabs.create({ url });
  window.close();
}
const typed = () => $("user").value.trim();

// ---- killswitch ---------------------------------------------------------------------------------

lock.onChange((l) => {
  state.lock = l;
  state.mode = l.pending ? "pending" : l.locked ? "locked" : "ready";
  render();
});

function renderStatus() {
  const s = $("status");
  s.className = `stag ${state.mode}`;
  s.textContent = { pending: "CHECKING…", locked: lockTag(state.lock), ready: "IDLE • READY" }[state.mode];
  s.title = state.mode === "ready" ? "No live game on screen in any tab" : describeLock(state.lock);

  const line = $("lockText");
  line.hidden = state.mode !== "locked";
  if (state.mode !== "locked") return;
  const here = !!state.tab && (state.lock.tabs || []).some((t) => t.tabId === state.tab.id);
  // The lock covers every tab: a game in any of them stops everything, this tab's game too.
  line.textContent = `${describeLock(state.lock)}${state.tab && !here && state.lock.tabs && state.lock.tabs.length ? " Everything stays off until it ends, in every tab." : ""}`;
}

// ---- the game in the active tab -------------------------------------------------------------------

async function activeTab() {
  const id = Number(new URLSearchParams(location.search).get("tab"));
  if (id) return chrome.tabs.get(id).catch(() => null);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  return tab || null;
}

// Whose side to open: your opponent if you're one of the players, otherwise the player whose
// archive the game came from (?username=), otherwise White.
function pickSide() {
  const { white, black } = state.players;
  const w = white.name.toLowerCase();
  const b = black.name.toLowerCase();
  if (state.own && state.own === w) return "b";
  if (state.own && state.own === b) return "w";
  if (state.ref.username.toLowerCase() === b) return "b";
  return "w";
}

function subject() {
  if (state.players) return state.players[state.side === "w" ? "white" : "black"].name;
  return state.ref.username || typed();
}

function playerButton(color) {
  const p = state.players[color === "w" ? "white" : "black"];
  const b = el("button", { type: "button", className: "pl", title: `Inspect ${p.name}'s side (${color === "w" ? "White" : "Black"})` },
    el("span", { className: `sw ${color}` }),
    p.title ? el("span", { className: "ttl", textContent: p.title }) : null,
    el("span", { className: "nm", textContent: p.name }));
  b.dataset.side = color;
  b.setAttribute("aria-pressed", String(state.side === color));
  b.addEventListener("click", () => {
    state.side = color;
    renderTab();
  });
  return b;
}

function renderTab() {
  const box = $("tabBox");
  box.hidden = !state.ref || state.mode !== "ready";
  if (box.hidden) return;
  const ref = state.ref;
  const who = subject();

  const known = (state.recent || []).find((e) => sameGame(gameRefOf(e.url), ref) && String(e.subject).toLowerCase() === who.toLowerCase());
  $("tabMeta").replaceChildren(...[el("span", { textContent: `#${ref.number}` }), known && levelTag(known.level)].filter(Boolean));

  $("tabPlayers").replaceChildren(...(state.players
    ? [playerButton("w"), el("span", { className: "vs", textContent: "vs" }), playerButton("b")]
    : [who && validUsername(who)
      ? el("span", { className: "solo" }, "Player ", el("b", { textContent: who }))
      : el("span", { className: "solo", textContent: "Type the player's username below, then Inspect." })]));

  const btn = $("inspect");
  btn.disabled = !validUsername(who);
  btn.title = btn.disabled ? "" : `Analyse ${who}'s side of game #${ref.number} in the Replay Theater`;
}

$("inspect").addEventListener("click", () => {
  const who = subject();
  if (state.mode !== "ready" || !validUsername(who)) return;
  const ref = state.ref;
  go(pageUrl("ui/theater.html", { user: who, inspect: `${ref.kind ? `${ref.kind}-` : ""}${ref.number}` }));
});

// ---- archive lookup ------------------------------------------------------------------------------

$("lookup").addEventListener("submit", (e) => {
  e.preventDefault();
  if (state.mode !== "ready") return;
  const user = typed();
  const bad = !validUsername(user);
  $("user").setAttribute("aria-invalid", String(bad));
  $("lookupError").hidden = !bad;
  $("lookupError").textContent = user ? "That doesn't look like a chess.com username." : "Type a chess.com username first.";
  if (!bad) go(pageUrl("ui/theater.html", { user, scan: "1" }));
});
$("user").addEventListener("input", () => {
  $("user").removeAttribute("aria-invalid");
  $("lookupError").hidden = true;
  if (state.ref && !state.players && !state.ref.username) renderTab();
});

// ---- recent games ---------------------------------------------------------------------------------

function renderRecent() {
  if (!state.recent) return;
  const off = state.mode !== "ready";
  $("recent").replaceChildren(...state.recent.map((e) => {
    const b = el("button", { type: "button", className: "r", disabled: off, title: `${e.subject} against ${e.opponent}: open in the Replay Theater` },
      el("span", { className: "who" },
        e.title ? el("span", { className: "ttl", textContent: e.title }) : null,
        el("span", { className: "sub", textContent: e.subject }),
        el("span", { className: "vs", textContent: ` vs ${e.opponent}` })),
      el("span", { className: "rt", textContent: e.rating ? String(e.rating) : "–" }),
      levelTag(e.level));
    b.addEventListener("click", () => go(pageUrl("ui/theater.html", { user: e.subject, game: e.id })));
    return el("li", {}, b);
  }));
  $("recentEmpty").hidden = state.recent.length > 0;
}

// ---- other pages ----------------------------------------------------------------------------------

// The ban tracker and the analysis page get the typed username and save it themselves once
// used. The overview opens on its list of players.
function openTool(page, withUser = true) {
  const user = typed();
  go(pageUrl(page, withUser && validUsername(user) ? { user } : null));
}
$("bans").addEventListener("click", () => openTool("ui/bans.html"));
$("analyse").addEventListener("click", () => openTool("ui/game.html"));
$("player").addEventListener("click", () => openTool("ui/player.html", false));

// ---- start ----------------------------------------------------------------------------------------

function render() {
  renderStatus();
  renderTab();
  renderRecent();
  $("scan").disabled = state.mode !== "ready";
}

(async () => {
  const [{ username }, tab, recent] = await Promise.all([
    chrome.storage.sync.get({ username: "" }),
    activeTab(),
    recentGames(3).catch(() => []),
  ]);
  $("user").value = username || "";
  state.own = String(username || "").toLowerCase();
  state.tab = tab;
  state.recent = recent;
  state.ref = tab ? gameRefOf(tab.url) : null;
  if (state.ref) {
    state.players = playersOfTitle(tab.title);
    if (state.players) state.side = pickSide();
  }
  render();
})();
