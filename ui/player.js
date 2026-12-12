// Player overview: every game analysed on this computer for one player, compared with their
// rating. We pool the games of one time control, as the Replay Theater does, because what's
// typical differs between bullet and rapid and the two screens must agree. One game at a
// time gets charts.
//
// It only reads saved analyses. The one thing it asks chess.com for is the account's status.
// While a live game is on screen it shows nothing at all.

import * as api from "../api/chesscom.js";
import { LockClient } from "../shared/lock-client.js";
import { describeLock, lockTag, lockHeading } from "../shared/lock-core.js";
import { statusFresh, pruneStatusCache } from "../shared/bans-core.js";
import { entryOf } from "../api/profiles.js";
import { analysedPlayers } from "../api/cache.js";
import { telling } from "../forensics/moves.js";
import { assessAcross, performanceRating, MIN_MOVES, STRONG_RATING } from "../forensics/score.js";
import { timeGroups } from "../forensics/timing.js";
import { anomalies, FREEZE_SECONDS } from "../forensics/moments.js";
import { gradeOf, gradeWhy, gradeCounts, countText, GRADE, GRADES } from "../forensics/quality.js";
import { CALIBRATION } from "../forensics/calibration.js";
import { loadPlayerGames, outcome, OUTCOME_TEXT } from "./player-data.js";
import { SCAN_GAMES } from "./scan.js";
import { lossChart, timeChart } from "./charts.js";
import { el, tcShort, tcLabel, dayOf, fmtSecs, fryer, kvList, levelPhrase, lockReason, noteText, notCountedWhy, patternText, statRows, statsTable, zSentence } from "./verdict.js";
import { iprText } from "./forensic-text.js";
import { basisText, honestRatesText, engineShareText, levelRatesText } from "./calibration-notes.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient();
api.useLock(lock); // chess.com requests wait out the live-game lock and are cancelled if it comes on

// self: the username typed in on the analysis page, ban tracker or popup ("you").
// rows: every analysed game of the player, newest first. tc: the time control shown.
const state = { self: "", name: "", rows: [], tc: "", selected: null, status: null };

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const sideOf = (r) => (r.color === "w" ? r.game.white : r.game.black);
const oppOf = (r) => (r.color === "w" ? r.game.black : r.game.white);
const colourWord = (c) => (c === "w" ? "White" : "Black");
const profileUrl = (name) => `https://www.chess.com/member/${encodeURIComponent(name)}`;
const classOf = (r) => r.game.timeClass || "other";
const COMPARED = new Set(["typical", "unusual", "very-unusual"]);

// ---- the killswitch: nothing is shown while a live game is on screen -------------------------

lock.onChange((l) => {
  const pending = !!l.pending;
  $("content").hidden = l.locked;
  $("lock").hidden = !l.locked || pending;
  $("lockHead").textContent = lockHeading(l);
  $("lockText").textContent = lockReason(l);
  $("lockMore").textContent = l.error
    ? "Nothing is shown, and nothing is running. The overview comes back once FishFryer can confirm that no live game is on screen."
    : "Nothing is shown while a game is being played, and nothing is running. The overview comes back once the game is over.";
  const tag = $("lockTag");
  tag.textContent = pending ? "Checking…" : l.locked ? lockTag(l) : "Ready";
  tag.className = `stag${pending ? "" : l.locked ? " locked" : " ready"}`;
  tag.title = pending ? "Checking whether a live game is on screen" : describeLock(l);
});

// ---- the main column's states: nothing chosen, loading, nothing found, couldn't read ----------

function emptyState(what, text, links = [], { error = false } = {}) {
  $("overview").hidden = true;
  $("status").className = `empty${error ? " bad" : ""}`;
  $("status").replaceChildren(el("span", { className: "what", textContent: what }), el("span", { className: "say", textContent: text }),
    ...(links.length ? [el("span", { className: "actions" }, ...links)] : []));
}

function statusLine(text) {
  $("status").className = "status";
  $("status").textContent = text;
}

function clearStatus() {
  $("status").className = "";
  $("status").replaceChildren();
}

const READ_ERROR = "FishFryer couldn't read the analyses saved on this computer. Reload the page to try again.";

// ---- the list of players, always in the side pane ------------------------------------------------

async function showPlayers(current) {
  let players = null;
  try {
    players = await analysedPlayers();
  } catch {
    players = null;
  }
  $("players").hidden = false;
  const who = String(current || "").toLowerCase();
  if (!players) {
    $("playerCount").textContent = "";
    $("playerList").replaceChildren(el("li", { className: "none", textContent: "Couldn't read the games saved here." }));
    if (!current) emptyState("Couldn't read", READ_ERROR, [], { error: true });
    return;
  }
  $("playerCount").textContent = String(players.length);
  $("playerCount").title = plural(players.length, "player");
  $("playerList").replaceChildren(...(players.length ? players.map((p) => el("li", {},
    el("a", { href: `?${new URLSearchParams({ user: p.name })}`, ...(p.name.toLowerCase() === who ? { "aria-current": "page" } : {}) },
      el("span", { className: "pname", textContent: p.name, title: p.name }),
      el("span", { className: "count", textContent: plural(p.games, "game") })))) : [el("li", { className: "none", textContent: "None yet." })]));
  if (current) return;
  if (players.length) emptyState("No player chosen", "Pick a player on the left, or type any chess.com username.");
  else {
    emptyState("Nothing analysed yet", "No games have been analysed on this computer yet. Analyse a finished game, or scan a player's games in the Replay Theater.", [
      el("a", { className: "button", href: "game.html", textContent: "Analyse a finished game" }),
      el("a", { className: "button", href: "theater.html", textContent: "Open the Replay Theater" })]);
  }
}

// ---- one player -------------------------------------------------------------------------------------

async function showPlayer(user, focusId) {
  statusLine(`Loading ${user}'s analysed games…`);
  let rows;
  try {
    rows = await loadPlayerGames(user);
  } catch {
    emptyState("Couldn't read", READ_ERROR, [], { error: true });
    return;
  }
  if (!rows.length) {
    emptyState("No analysed games", `No fully analysed games for “${user}” on this computer yet.`, [
      el("a", { className: "button", href: `game.html?${new URLSearchParams({ user })}`, textContent: "Analyse one of their games" }),
      el("a", { className: "button", href: `theater.html?${new URLSearchParams({ user })}`, textContent: "Open them in the Replay Theater" })]);
    return;
  }
  state.rows = rows;
  const name = sideOf(rows[0]).name;
  state.name = name;
  clearStatus();
  $("overview").hidden = false;
  $("name").textContent = name;
  const days = [dayOf(rows[rows.length - 1].game.end), dayOf(rows[0].game.end)].filter(Boolean);
  $("playerSpan").textContent = [plural(rows.length, "analysed game"), days.length ? `from ${[...new Set(days)].join(" to ")}` : ""].filter(Boolean).join(" ");
  $("profile").href = profileUrl(name);
  $("profile").hidden = false;
  $("replayAll").href = `theater.html?${new URLSearchParams({ user: name })}`;
  document.title = `FishFryer · Player overview · ${name}`;

  // Time controls, most played first. Ties go to the one with the newest game, as in the Theater.
  const counts = new Map();
  for (const r of rows) counts.set(classOf(r), (counts.get(classOf(r)) || 0) + 1);
  const classes = [...counts.entries()].sort((x, y) => y[1] - x[1]);
  const focus = focusId ? rows.find((r) => r.game.id === focusId) : null;
  classTabs(classes);
  showClass(focus ? classOf(focus) : classes[0][0], focus);

  state.status = null;
  $("account").textContent = "checking…";
  $("account").className = "";
  showNext();
  accountStatus(name).then((s) => {
    state.status = s;
    $("account").textContent = STATUS_TEXT[s] || "";
    $("account").className = s === "fair_play" ? "bad" : "";
    $("profile").hidden = s === "missing";
    showNext();
  }, () => {
    $("account").textContent = "Couldn't check the account's status on chess.com.";
  });
}

function classTabs(classes) {
  const nav = $("classes");
  nav.hidden = classes.length < 2;
  nav.replaceChildren(el("span", { className: "k", textContent: "Time control" }), ...classes.map(([tc, n]) => {
    const b = el("button", { type: "button", dataset: { tc }, title: `Show the ${tc} games: ${plural(n, "analysed game")}` },
      el("span", { textContent: tc.charAt(0).toUpperCase() + tc.slice(1) }), el("span", { className: "n", textContent: String(n) }));
    b.addEventListener("click", () => showClass(tc, null));
    return b;
  }));
}

// Shows one time control. We pool its newest SCAN_GAMES games, the same ones the Replay
// Theater pools, so both screens give a player the same level.
function showClass(tc, focus) {
  state.tc = tc;
  for (const b of $("classes").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.tc === tc));
  const all = state.rows.filter((r) => classOf(r) === tc);
  const pooled = all.slice(0, SCAN_GAMES);
  summary(pooled, all, tc);
  gamesTable(all, pooled.length, tc);
  const pick = focus && classOf(focus) === tc ? focus : all.find((r) => COMPARED.has(r.a.level)) || all[0];
  showDetail(pick, { reveal: true });
}

// ---- the games of one time control taken together ---------------------------------------------------

function summary(rows, all, tc) {
  const k = rows.length;
  const across = assessAcross(rows.map((r) => r.a));
  const judged = across.z !== null && across.z !== undefined;
  const head = el("div", { className: "sechead" },
    el("h2", { textContent: `Across ${k} analysed ${tc} game${k === 1 ? "" : "s"}` }),
    el("span", { className: "meta", textContent: all.length > k ? `The latest ${k} of ${all.length}` : "" }));
  const body = el("div", { className: "body" });

  body.append(el("div", { className: "headline" }, levelPhrase(across.level, across.z),
    el("span", { className: "vtext", textContent: across.notJudged ? plural(k, "game")
      : across.games ? `${across.games} of ${plural(k, "game")} compared, ${plural(across.moves, "telling move")}` : `none of ${plural(k, "game")} compared` })));
  if (judged) body.append(fryer(across.z), zSentence(across.z, across.rarity, `ordinary ${tc} players of the same rating`, "over this many games"));

  if (across.notJudged) {
    body.append(el("p", { className: "vsum", textContent: across.level === "titled"
      ? `${across.title || "Titled"} player: FishFryer doesn't judge titled players. Strong players legitimately play engine-like chess.`
      : `Rated ${STRONG_RATING} or more in at least one of these games: FishFryer doesn't judge players that strong. They legitimately play engine-like chess, and the typical values rest on very few games.` }));
  } else {
    const rows2 = statRows(across);
    if (rows2.length) {
      body.append(statsTable(rows2, [across.games === 1 ? "This game" : "These games", "Typical", across.expected && across.expected.positions
        ? "What a typical player of the same rating would score on these same moves, in these positions, ± one standard deviation"
        : "Each game's typical value for the player's rating at the time, weighted by its moves, ± one standard deviation"]));
      body.append(el("p", { className: "key", textContent: `+ means more engine-like than typical: less loss, more of the engine's moves.${rows2.some((r) => !r.typical) ? " A blank typical value: nothing to compare with (none measured yet, or nothing faced)." : ""}` }));
    }
  }

  // Counts: how many games and moves the numbers rest on, and how many games stand out alone.
  const flagged = rows.filter((r) => r.a.level === "unusual" || r.a.level === "very-unusual").length;
  const counts = [["Games compared", across.notJudged ? `none of ${k}` : `${across.games} of ${k}`,
    across.notJudged ? "Players this strong, or titled, aren't compared with their rating" : `Games with a rating and at least ${MIN_MOVES} telling moves`]];
  if (!across.notJudged) {
    counts.push(["Telling moves", across.games ? String(across.moves) : "–", "Moves after the opening (moves 1–12 never count), with a real choice, before the game was decided, in the games compared"],
      ["Unusual or more on their own", across.games ? `${flagged} of ${across.games}` : "–", `Games that are unusual or very unusual for the rating by themselves. ${levelRatesText()}`]);
  }
  if (!across.notJudged) {
    const ipr = performanceRating(rows.map((r) => ({ stats: r.stats, color: r.color, game: r.game })));
    if (ipr) {
      const t = iprText(ipr);
      counts.push(["Performance rating", t.narrow ? `${t.value} (${t.range})` : "needs more games",
        `The rating at which the moves of these ${plural(ipr.games, "game")} would be exactly typical (range ${t.range}). Shown once the range is narrow enough to mean something; one game, even a few, fit almost any rating.`]);
    }
  }
  body.append(kvList(counts));
  if (across.games) body.append(el("p", { className: "foot rates", textContent: `For comparison: ${levelRatesText().replace(/^./, (c) => c.toLowerCase())}` }));

  // Notes: games left out and why, then the patterns.
  const notes = [];
  const few = rows.filter((r) => r.a.level === "not-enough").length;
  const noRating = rows.filter((r) => r.a.level === "no-rating").length;
  if (!across.notJudged && (few || noRating)) {
    const parts = [few ? `${plural(few, "game")} ${few === 1 ? "has" : "have"} fewer than ${MIN_MOVES} telling moves` : "",
      noRating ? `${plural(noRating, "game")} ${noRating === 1 ? "has" : "have"} no rating to compare with` : ""].filter(Boolean);
    const n = few + noRating;
    notes.push(el("li", { className: "note", textContent: `${parts.join(", and ")}: ${n === 1 ? "it isn't" : parts.length > 1 ? "neither is" : "they aren't"} counted.` }));
  }
  const shifts = (across.patterns.shift || 0) + (across.patterns["pause-then-shift"] || 0);
  if (shifts) {
    const paused = across.patterns["pause-then-shift"] || 0;
    notes.push(el("li", { className: "pattern" }, el("span", { className: "tag k-shift", textContent: "Shift" }),
      ` A sudden lasting improvement in ${shifts} of ${plural(k, "game")}${paused ? `, ${paused} of them right after a long think in a worse position` : ""}.`));
  }
  if (across.patterns["flat-time"]) {
    notes.push(el("li", { className: "pattern" }, el("span", { className: "tag", textContent: "Flat timing" }),
      ` Hard only-moves found at a flat, steady pace in ${across.patterns["flat-time"]} of ${plural(k, "game")}.`));
  }
  if (across.patterns["turning-points"]) {
    notes.push(el("li", { className: "pattern" }, el("span", { className: "tag", textContent: "Turning points" }), ` ${patternText({ id: "turning-points" })}`));
  }
  if (all.length > k) {
    notes.push(el("li", { className: "note", textContent: `Only the latest ${SCAN_GAMES} ${tc} games are taken together, as in the Replay Theater; the ${plural(all.length - k, "older game")} ${all.length - k === 1 ? "is" : "are"} listed below them.` }));
  }
  if (notes.length) body.append(el("ul", { className: "notes" }, ...notes));
  if (across.games >= 2) {
    body.append(el("p", {
      className: "foot",
      textContent: "More games make chance matter less, but not how strong the player really is compared with their rating: "
        + "a fast improver or a new account plays above their rating in every game. FishFryer allows for that, "
        + "so many games of a strong but honest player don't add up to “very unusual” on their own.",
    }));
  }
  body.append(el("p", { className: "foot" }, "Statistics, not proof: a reason to look closer. ", el("a", { href: "#howtoHead", textContent: "What these numbers mean" })));
  $("summary").replaceChildren(head, body);
}

// ---- the games table ----------------------------------------------------------------------------

function gamesTable(all, pooled, tc) {
  const trs = [];
  all.forEach((r, i) => {
    if (i === pooled && all.length > pooled) {
      trs.push(el("tr", { className: "sep" }, el("td", { colSpan: 8, textContent: `Older ${tc} games: not in the numbers above` })));
    }
    trs.push(gameRow(r, i >= pooled));
  });
  $("games").tBodies[0].replaceChildren(...trs);
  $("gamesBox").classList.toggle("long", all.length > 12);
  $("gamesHead").textContent = `${tc.charAt(0).toUpperCase() + tc.slice(1)} games`;
  $("gamesMeta").textContent = `${plural(all.length, "game")}, newest first${all.length > 12 ? ", scroll for more" : ""}`;
}

function gameRow(r, older) {
  const opp = oppOf(r);
  const res = outcome(r.game, r.color);
  const loss = r.a.signals.find((s) => s.id === "loss");
  const top = r.a.signals.find((s) => s.id === "top");
  const shift = r.a.patterns.find((p) => p.id === "shift" || p.id === "pause-then-shift");
  const day = dayOf(r.game.end) || "–";
  const oppColour = r.color === "w" ? "b" : "w";
  const tr = el("tr", { dataset: { id: r.game.id }, className: older ? "older" : "" },
    el("td", { className: "date" }, el("button", {
      type: "button", className: "pickgame", textContent: day, "aria-controls": "detail",
      "aria-label": `Show the game of ${day} against ${opp.name} below`,
    })),
    el("td", { className: "opp", title: `${opp.name}${opp.rating ? ` (${opp.rating})` : ""} played ${colourWord(oppColour)}; ${sideOf(r).name} played ${colourWord(r.color)}` },
      el("i", { className: `sw ${oppColour}` }), opp.name, ...(opp.rating ? [" ", el("span", { className: "rt", textContent: String(opp.rating) })] : [])),
    el("td", { className: "lvl" }, levelPhrase(r.a.level, r.a.z),
      ...(shift ? [el("span", { className: "tag k-shift", textContent: "Shift", title: `A sudden lasting improvement from move ${shift.fromMove}` })] : [])),
    el("td", { className: "num", textContent: String(r.a.moves) }),
    el("td", { className: "num" }, loss ? String(Math.round(loss.value)) : "–", ...(loss ? [el("span", { className: "typ", textContent: `typ ${Math.round(loss.expected)}` })] : [])),
    el("td", { className: "num" }, top ? `${Math.round(top.value * 100)}%` : "–", ...(top ? [el("span", { className: "typ", textContent: `typ ${Math.round(top.expected * 100)}%` })] : [])),
    el("td", { className: "tc", textContent: tcShort(r.json), title: tcLabel(r.json) }),
    el("td", { className: `res ${res}`, textContent: OUTCOME_TEXT[res] }));
  tr.addEventListener("click", (e) => showDetail(r, { keyboard: e.detail === 0 }));
  return tr;
}

// ---- one game, with charts ------------------------------------------------------------------------

function showDetail(row, { keyboard = false, reveal = false } = {}) {
  state.selected = row;
  for (const tr of $("games").tBodies[0].rows) {
    if (tr.dataset.id) tr.setAttribute("aria-current", tr.dataset.id === row.game.id ? "true" : "false");
  }
  const url = new URL(location.href);
  url.searchParams.set("game", row.game.id);
  history.replaceState(null, "", url);

  const { game, json, color, stats, a, book } = row;
  const me = sideOf(row);
  const opp = oppOf(row);
  const day = dayOf(game.end);
  $("detail").hidden = false;
  $("detailTitle").replaceChildren(`vs ${opp.name}`, ...(opp.rating ? [" ", el("span", { className: "rt", textContent: String(opp.rating) })] : []), day ? `, ${day}` : "");
  $("detailLevel").replaceChildren(levelPhrase(a.level, a.z), el("span", { className: "vtext", textContent: a.level === "not-enough"
    ? `${a.moves} of ${MIN_MOVES} telling moves needed` : plural(a.moves, "telling move") }));

  const res = outcome(game, color);
  const q = new URLSearchParams({ user: me.name, game: game.id });
  $("detailMeta").replaceChildren(
    el("p", { className: "subject", textContent: [`${me.name}${me.rating ? ` (${me.rating})` : ""} played ${colourWord(color)}`, OUTCOME_TEXT[res],
      `${tcShort(json)} ${game.timeClass || ""}`.trim(), `analysed at depth ${row.depth}`].filter(Boolean).join(", ") }),
    el("p", { className: "opening", textContent: book.opening || "No known opening" }),
    el("div", { className: "actions" },
      el("a", { className: "button replay", href: `theater.html?${q}`, textContent: "Replay this game", title: "This game move by move in the Replay Theater" }),
      el("a", { className: "button", href: `game.html?${new URLSearchParams({ user: me.name, game: game.url || "", end: String(game.end || "") })}`, textContent: "Move-by-move analysis", title: "Both players' numbers and every move, on the analysis page" }),
      ...(game.url ? [el("a", { className: "button ext", href: game.url, target: "_blank", rel: "noopener noreferrer", textContent: "Game on chess.com" })] : [])));

  detailStats(row);
  const moves = movesOf(row);
  lossPart(row, moves);
  timePart(row, moves);
  showNext();

  if (keyboard) $("detailTitle").focus();
  else if (!reveal) {
    const top = $("detail").getBoundingClientRect().top;
    if (top > window.innerHeight) $("detail").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  if (reveal) {
    // Scroll the capped table so the picked row is in view, without moving the page.
    const tr = [...$("games").tBodies[0].rows].find((t) => t.dataset.id === row.game.id);
    const box = $("gamesBox");
    if (tr && box.classList.contains("long")) {
      const head = box.querySelector("thead").offsetHeight;
      if (tr.offsetTop < box.scrollTop + head || tr.offsetTop + tr.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = tr.offsetTop - head;
    }
  }
}

function detailStats(row) {
  const { a, game } = row;
  const me = sideOf(row);
  const parts = [];
  const rows = statRows(a);
  if (a.z !== null && a.z !== undefined) {
    parts.push(fryer(a.z), zSentence(a.z, a.rarity, `ordinary ${game.timeClass ? `${game.timeClass} ` : ""}players rated ${me.rating}`));
    parts.push(statsTable(rows, ["This game", `Typical at ${me.rating}`, a.expected && a.expected.positions
      ? `What a typical ${game.timeClass || ""} player rated ${me.rating} would score on these same moves, in these positions, ± one standard deviation`
      : `For ${game.timeClass || "this time control"} games at this rating, ± one standard deviation`]));
  } else if (a.totals && a.totals.n && rows.length) {
    parts.push(statsTable(rows, ["This game"], { compare: false }));
  }
  const notes = [
    ...a.patterns.map((p) => el("li", { className: "pattern" },
      el("span", { className: `tag${p.id === "flat-time" ? "" : " k-shift"}`, textContent: p.id === "flat-time" ? "Flat timing" : "Shift" }), " ", patternText(p))),
    ...a.notes.map((n) => el("li", { className: "note", textContent: noteText(n) })),
  ];
  if (notes.length) parts.push(el("ul", { className: "notes" }, ...notes));
  $("detailStats").hidden = !parts.length;
  $("detailStats").replaceChildren(...parts);
}

// The player's moves in this game, with the Replay Theater's marks on each (ONLY, FREEZE and
// SHIFT from forensics/moments.js, worked out once per game).
function movesOf(row) {
  const { stats, color } = row;
  if (!row.anom) row.anom = anomalies(stats, row.assess);
  const counted = new Set(telling(stats, color));
  return stats.filter((s) => s.color === color).map((s) => ({
    grade: gradeOf(s),
    gradeWhy: gradeWhy(s),
    gradeRow: gradeOf(s) ? [gradeText(gradeOf(s)), gradeOf(s) === "best" ? "the engine's first choice" : `${Math.round(s.winLoss)} points of winning chance lost`] : null,
    ply: s.ply,
    moveNumber: s.moveNumber,
    label: color === "w" ? `${s.moveNumber}.` : `${s.moveNumber}…`,
    san: s.san,
    loss: s.pending ? null : s.loss,
    counted: counted.has(s),
    why: notCountedWhy(s) || "no score",
    best: s.bestSan,
    spent: s.spent,
    first: !!s.first,
    kinds: row.anom.byPly.get(s.ply) || [],
    found: s.rank === 1,
  }));
}

function kindTags(m) {
  const tags = [];
  if (m.kinds.includes("only")) {
    tags.push(el("span", { className: `tag k-only${m.found ? "" : " missed"}`, textContent: m.found ? "Only found" : "Only missed",
      title: `Only one move kept the balance, and it wasn't an obvious one: ${m.found ? "found" : "missed"}` }));
  }
  if (m.kinds.includes("freeze")) {
    tags.push(el("span", { className: "tag k-freeze", textContent: "Freeze", title: `${fmtSecs(m.spent)} on this move: ${FREEZE_SECONDS} s or more, and at least 4 times this player's usual time` }));
  }
  if (m.kinds.includes("shift")) tags.push(el("span", { className: "tag k-shift", textContent: "Shift", title: "Part of a sudden lasting improvement" }));
  return tags;
}

const gradeText = (g) => (GRADE[g].mark ? `${GRADE[g].mark} ${GRADE[g].word}` : GRADE[g].word);
const gradeTag = (m) => (m.grade ? el("span", { className: `tag gr gr-${m.grade}`, textContent: gradeText(m.grade), title: m.gradeWhy }) : "");

const keyItem = (mark, text) => el("li", {}, mark, text);
const sq = (cls) => el("span", { className: `sq ${cls}`, "aria-hidden": "true" });
const dot = (kind) => el("span", { className: `dot ${kind}`, "aria-hidden": "true", textContent: "●" }); // the chart's round marks, as a glyph

function lossPart(row, moves) {
  const { a, color } = row;
  const me = sideOf(row);
  const lossSignal = a.signals.find((s) => s.id === "loss");
  const refs = lossSignal ? [{ name: `Typical at ${me.rating}`, value: lossSignal.expected }, { name: "This game", value: lossSignal.value }] : [];
  const win = row.anom.windows.find((w) => w.color === color);
  const shift = win ? { from: moves.findIndex((m) => m.ply === win.fromPly), to: moves.findIndex((m) => m.ply === win.toPly), moveNumber: win.fromMove } : null;
  const only = moves.filter((m) => m.kinds.includes("only"));

  $("lossHelp").textContent = `One column per move by ${me.name}. Only the telling moves count toward the numbers above: the brighter grey columns, and any red or yellow ones the table view lists as counted.`
    + (refs.length ? ` Dashed lines: ${me.name}'s average over telling moves in this game, and what's typical at ${me.rating}.` : "");
  const counts = gradeCounts(row.stats, color);
  $("lossGrades").replaceChildren(...GRADES.map((g) => el("span", { className: `tag gr${counts[g] ? ` gr-${g}` : ""}`, textContent: countText(g, counts[g]) })));
  $("lossLegend").replaceChildren(
    keyItem(sq("c-counted"), "Counted (telling move)"),
    keyItem(sq("c-context"), "Not counted: moves 1–12, book, forced, or already decided"),
    ...(counts.blunder + counts.mistake ? [keyItem(sq("c-mistake"), "Mistake or blunder")] : []),
    ...(counts.inaccuracy ? [keyItem(sq("c-inacc"), "Inaccuracy")] : []),
    ...(only.length ? [keyItem(sq("c-only"), `Only move (${only.length}): square filled if found`)] : []),
    ...(shift ? [keyItem(el("span", { className: "band", "aria-hidden": "true" }), "SHIFT: sudden lasting improvement")] : []),
    ...(refs.length ? [keyItem(el("span", { className: "dash", "aria-hidden": "true" }), "Typical / this game")] : []));
  const host = el("div");
  $("lossChart").replaceChildren(host);
  lossChart(host, {
    moves,
    refs,
    shift,
    title: `Centipawns ${me.name} lost on each move.${lossSignal ? ` Average over telling moves ${Math.round(lossSignal.value)}, typical ${Math.round(lossSignal.expected)}.` : ""}`
      + (win ? ` A sudden lasting improvement from move ${win.fromMove}.` : ""),
  });

  $("lossCount").textContent = plural(moves.length, "move");
  $("lossTable").replaceChildren(
    el("thead", {}, el("tr", {}, ...[["Move"], ["Played"], ["Engine's best"], ["Lost (cp)", "num"], ["Counted"], ["Time", "num"], ["Note"]]
      .map(([h, c]) => el("th", { className: c || "", textContent: h })))),
    el("tbody", {}, ...moves.map((m) => el("tr", { className: [m.counted ? "" : "off", m.kinds[0] ? `k-${m.kinds[0]}` : ""].filter(Boolean).join(" ") },
      el("td", { className: "n", textContent: m.label }),
      el("td", { className: "mv" }, m.san, gradeTag(m)),
      el("td", { textContent: m.best || "" }),
      el("td", { className: `num lost${m.grade && m.grade !== "best" ? ` gr-${m.grade}` : ""}`, textContent: m.loss === null || m.loss === undefined ? "" : String(Math.round(m.loss)) }),
      el("td", { className: `why${m.counted ? " yes" : ""}`, textContent: m.counted ? "yes" : `no: ${m.why}` }),
      el("td", { className: `num t${m.first ? " first" : ""}`, textContent: m.spent === null || m.spent === undefined ? "" : fmtSecs(m.spent),
        title: m.first ? "The first move: left out of every time measure" : "" }),
      el("td", {}, ...kindTags(m))))));
}

function timePart(row, moves) {
  const { stats, color, game } = row;
  const me = sideOf(row);
  const groups = timeGroups(stats, color, game);
  $("timeBlock").hidden = !groups;
  $("noTime").hidden = !!groups;
  if (!groups) return;
  const byPly = new Map(moves.map((m) => [m.ply, m]));
  const toMoves = (list) => list.map((s) => ({ label: color === "w" ? `${s.moveNumber}.` : `${s.moveNumber}…`, san: s.san, spent: s.spent,
    freeze: (byPly.get(s.ply)?.kinds || []).includes("freeze") }));
  const rows = [
    { label: "Easy moves", moves: toMoves(groups.easy) },
    { label: "One clearly best move", moves: toMoves(groups.sharp) },
    { label: "Hard only-moves, found", only: true, moves: toMoves(groups.found) },
    { label: "Hard only-moves, missed", only: true, moves: toMoves(groups.missed) },
  ];
  const n = rows.reduce((acc, r) => acc + r.moves.length, 0);
  const freezes = rows.some((r) => r.moves.some((m) => m.freeze));

  $("timeHelp").textContent = `Each dot is one of ${me.name}'s moves; the bright tick is the median (middle) time. `
    + "Easy moves: several moves were about equally good. One clearly best move: the best move was clearly better than the rest. "
    + "Hard only-moves: only one move kept the balance, it wasn't an obvious one like a recapture, and there was time to think. "
    + "Left out: moves 1–12, each side's first move, forced moves, moves in time trouble (under 15 s, or under a tenth of the starting time), premoves, and positions that were already decided. "
    + "Most players slow down when only one move works.";
  $("timeLegend").replaceChildren(
    keyItem(dot("counted"), "One move"),
    keyItem(el("span", { className: "tick", "aria-hidden": "true" }), "Median"),
    keyItem(dot("only"), "Hard only-move"),
    ...(freezes ? [keyItem(dot("freeze"), `Long think (FREEZE: ${FREEZE_SECONDS} s or more, and 4× their usual)`)] : []));
  const host = el("div");
  $("timeChart").replaceChildren(host);
  timeChart(host, {
    rows,
    title: `Seconds ${me.name} spent per move, grouped by how hard the move was.`,
    freezeAt: FREEZE_SECONDS,
    empty: "No moves to show: every move was in moves 1–12, forced, in time trouble, a premove, or in a decided position.",
  });
  $("timeTable").closest("details").hidden = !n;
  $("timeLegend").hidden = !n;
  $("timeCount").textContent = plural(n, "move");
  $("timeTable").replaceChildren(
    el("thead", {}, el("tr", {}, ...[["Kind of move"], ["Move"], ["Time", "num"], ["Note"]].map(([h, c]) => el("th", { className: c || "", textContent: h })))),
    el("tbody", {}, ...rows.flatMap((r) => r.moves.map((m) => el("tr", { className: m.freeze ? "k-freeze" : r.only ? "k-only" : "" },
      el("td", { className: "why", textContent: r.label }),
      el("td", { textContent: `${m.label} ${m.san}` }),
      el("td", { className: "num", textContent: fmtSecs(m.spent) }),
      el("td", {}, ...(m.freeze ? [el("span", { className: "tag k-freeze", textContent: "Freeze" })] : [])))))));
}

// ---- the account, and what to do next ---------------------------------------------------------------

const STATUS_TEXT = {
  active: "chess.com lists this account as open.",
  fair_play: "chess.com has closed this account for fair-play violations.",
  closed: "chess.com has closed this account, but not for fair-play violations.",
  missing: "chess.com no longer lists this account.",
};

async function accountStatus(name) {
  const key = name.toLowerCase();
  const cached = ((await chrome.storage.local.get("statusCache")).statusCache || {})[key];
  if (statusFresh(cached)) return cached.s;
  await lock.waitUnlocked();
  const entry = entryOf(await api.player(name));
  const cache = pruneStatusCache((await chrome.storage.local.get("statusCache")).statusCache);
  cache[key] = entry;
  await chrome.storage.local.set({ statusCache: cache });
  return entry.s;
}

function showNext() {
  const name = state.name;
  const head = (text) => el("div", { className: "sechead" }, el("h2", { textContent: text }));
  const plain = (title, text) => $("next").replaceChildren(head(title), el("div", { className: "inset" }, el("p", { textContent: text })));
  if (state.self && name.toLowerCase() === state.self.toLowerCase()) {
    return plain("These are your own games", "FishFryer measures your games exactly like anyone else's. It never suggests how to change the numbers.");
  }
  if (state.status === "fair_play") return plain("Already dealt with", "chess.com has already closed this account for fair-play violations. There's nothing left to report.");
  if (state.status === "closed") return plain("Already closed", "chess.com has closed this account, though not for fair-play violations. There's nothing left to report.");
  if (state.status === "missing") return plain("No account to report", "chess.com no longer lists this account, so there's nothing to report.");
  const url = state.selected && state.selected.game.url;
  $("next").replaceChildren(head("If you think this account is cheating"), el("div", { className: "inset" },
    el("p", { textContent: "FishFryer never reports anyone, and has nothing to export or share. Numbers like these are a reason to look closer, not proof." }),
    el("ol", { className: "steps" },
      el("li", {}, el("span", { textContent: "Open the player's profile on chess.com." }),
        el("a", { className: "button ext", href: profileUrl(name), target: "_blank", rel: "noopener noreferrer", textContent: `Open ${name}'s chess.com profile` })),
      el("li", { textContent: "Use the Report option on the profile (or on the game page) and choose the fair-play / cheating reason." }),
      el("li", {}, el("span", {}, "Add the game: ", url ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", textContent: url.replace("https://www.", "") }) : "the game's link",
        ". You don't need to explain these numbers."))),
    el("p", { className: "dim", textContent: "chess.com's Fair Play team can see far more than any extension and decides in private. Please don't accuse anyone publicly: chess.com's rules don't allow it." })));
}

// ---- what the numbers mean ----------------------------------------------------------------------------

function howto() {
  const tag = (cls, text) => el("span", { className: `tag ${cls}`, textContent: text });
  const defs = [
    ["Telling moves", `Moves after the opening (moves 1–12 never count), with a real choice, before the game was decided. A game needs at least ${MIN_MOVES} to be compared.`],
    ["Compared with", `${basisText().charAt(0).toUpperCase()}${basisText().slice(1)}.`],
    [[tag("lvl-typical", "Typical"), tag("lvl-unusual", "Unusual"), tag("lvl-very-unusual", "Very unusual")],
      "Average loss, the engine's top move and only moves found are each compared with typical and combined into one score. Unusual means 2 or more standard deviations (SD) more engine-like than typical, very unusual 3 or more."],
    ["Typical, ±", "The typical value for the player's rating, and how much it varies from game to game (one standard deviation)."],
    ["Honest players", [honestRatesText(), honestRatesText(true)].filter(Boolean).join(" ") || levelRatesText()],
    ...(CALIBRATION.measured ? [] : [["Typical values", "These typical values are FishFryer's rough estimates until they are measured."]]),
    ...(engineShareText() ? [["Engine use", engineShareText()]] : []),
    ["Not proof", "A handful of games is never proof, and a player who is better than their rating (a new account, a fast improver) can look unusual."],
  ];
  const dl = el("dl", { className: "defs" });
  for (const [term, text] of defs) dl.append(el("dt", {}, ...(Array.isArray(term) ? term : [term])), el("dd", { textContent: text }));
  $("howto").replaceChildren(dl);
}

// ---- start ------------------------------------------------------------------------------------------

howto();

function pickError(text) {
  $("pickStatus").textContent = text;
  $("user").setAttribute("aria-invalid", text ? "true" : "false");
}

$("user").addEventListener("input", () => pickError(""));
$("pick").addEventListener("submit", (e) => {
  e.preventDefault();
  const user = $("user").value.trim();
  if (!user) pickError("Type a chess.com username first.");
  else if (!api.validUsername(user)) pickError("That doesn't look like a chess.com username.");
  else {
    location.search = `?${new URLSearchParams({ user })}`;
    return;
  }
  $("user").focus();
});

(async () => {
  state.self = (await chrome.storage.sync.get({ username: "" })).username || "";
  const params = new URLSearchParams(location.search);
  const user = (params.get("user") || "").trim();
  $("user").value = user;
  const valid = user && api.validUsername(user);
  showPlayers(valid ? user : "");
  if (valid) showPlayer(user, params.get("game"));
  else if (user) pickError("That doesn't look like a chess.com username.");
})();
