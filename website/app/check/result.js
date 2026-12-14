// One player's result, drawn the way the home page draws the sample game: a bar for the
// centipawns lost on each telling move and one for the seconds spent on it, the two halves of a
// shift if there is one, then the whole game averaged on the fryer, the statistics against
// what's typical for the rating, and the notes. Also the list of every move.
//
// Nothing here shows which move the engine preferred or how it rated a position: only how
// much each move lost and how often the player's moves matched the engine's choices.

import { telling } from "../forensics/moves.js";
import { FREEZE_SECONDS } from "../forensics/moments.js";
import { performanceRating } from "../forensics/score.js";
import { el, fmt1, fmtPct, fmtSecs, fmtTime, pText, fryer, levelLine, levelTag, zWords, statRows, sdText, patternText, notesOf, notCountedWhy, iprText } from "./words.js";

const CAP = 120; // centipawns: a taller bar is cut off, with its value on top
const TOP_SECONDS = 150; // seconds, on a log scale
const TMAX = Math.log10(1 + TOP_SECONDS);
const r3 = (x) => Math.round(x * 1000) / 1000;
const pct1 = (x) => (x == null ? "–" : `${(x * 100).toFixed(1)}%`);
const COLOR = { w: "White", b: "Black" };

// Labels on bars only where they don't crowd each other.
function spaced(minGap) {
  let last = -Infinity;
  return (i) => {
    if (i - last < minGap) return false;
    last = i;
    return true;
  };
}

function plot(a, tell, { win, clocked, freezes }) {
  const n = tell.length;
  const col = (ply) => tell.findIndex((s) => s.ply === ply) + 1;
  const kids = [el("span", { className: "pk pk-c", "aria-hidden": "true", textContent: "Centipawns lost" })];
  const cpLabel = spaced(4);
  tell.forEach((s, i) => {
    const capped = s.loss > CAP;
    const label = capped && cpLabel(i) ? String(Math.round(s.loss)) : null;
    kids.push(el("i", {
      className: ["c", win && s.moveNumber >= win.fromMove ? "a" : "", capped ? "cap" : ""].filter(Boolean).join(" "),
      style: `--h:${r3(Math.min(s.loss, CAP) / CAP)}`,
      dataset: label ? { v: label } : undefined,
      title: `Move ${s.moveNumber}: ${Math.round(s.loss)} cp lost`,
    }));
  });
  if (clocked) {
    kids.push(el("span", { className: "pk pk-s", "aria-hidden": "true", textContent: "Seconds" }));
    const sLabel = spaced(6);
    tell.forEach((s, i) => {
      const fz = freezes.has(s.ply);
      const label = fz && s.spent !== null && sLabel(i) ? `${s.spent.toFixed(1)} s` : null;
      kids.push(el("i", {
        className: ["s", fz ? "fz" : "", s.spent > TOP_SECONDS ? "cap" : "", label && i > n * 0.75 ? "r" : ""].filter(Boolean).join(" "),
        style: `--h:${s.spent === null ? 0 : r3(Math.log10(1 + Math.min(s.spent, TOP_SECONDS)) / TMAX)}`,
        dataset: label ? { v: label } : undefined,
        title: s.spent === null ? `Move ${s.moveNumber}: no clock time` : `Move ${s.moveNumber}: ${fmtTime(s.spent)}`,
      }));
    });
  }
  if (win) {
    kids.push(el("span", { className: "sband", "aria-hidden": "true", style: `grid-column:${col(win.fromPly)} / ${col(win.toPly) + 1}` },
      el("span", {}, "Shift", el("span", { className: "lg", textContent: ` from move ${win.fromMove}` }), ` · ${pText(win.p)}`)));
  }
  // Move numbers under the bars: the first, the last, where a shift starts, and round tens.
  const gap = Math.max(3, Math.round(n / 7));
  const wanted = [0, n - 1, win ? col(win.fromPly) - 1 : -1, ...tell.map((s, i) => (s.moveNumber % 10 === 0 ? i : -1))];
  const chosen = [];
  for (const i of wanted) if (i >= 0 && chosen.every((j) => Math.abs(j - i) >= gap)) chosen.push(i);
  for (const i of chosen) kids.push(el("span", { className: "tk", style: `grid-column:${i + 1}`, textContent: String(tell[i].moveNumber) }));

  const name = a.player.name;
  const first = tell[0].moveNumber;
  const last = tell[n - 1].moveNumber;
  const said = [`${name}'s ${n} telling moves, moves ${first} to ${last}: centipawns lost on each${clocked ? ", and seconds spent on each" : ""}.`];
  if (win) said.push(`From move ${win.fromMove} the losses drop to ${fmt1(win.after)} per move, from ${fmt1(win.before)} before.`);
  return el("div", {
    className: `plot${clocked ? "" : " noclock"}`, role: "img", "aria-label": said.join(" "),
    style: `grid-template-columns:repeat(${n}, minmax(0, 1fr));column-gap:${n > 60 ? 1 : n > 36 ? 2 : 3}px`,
  }, ...kids);
}

function halves(tell, win) {
  const before = tell.filter((s) => s.moveNumber < win.fromMove);
  const after = tell.filter((s) => s.moveNumber >= win.fromMove);
  const top = (xs) => (xs.length ? xs.filter((s) => s.rank === 1).length / xs.length : null);
  const half = (xs, avg, className = "") => el("div", { className },
    el("dt", { textContent: xs.length ? `Moves ${xs[0].moveNumber}–${xs[xs.length - 1].moveNumber}` : "" }),
    el("dd", {}, el("b", { textContent: fmt1(avg) }), " centipawns lost per move"),
    el("dd", {}, el("b", { textContent: pct1(top(xs)) }), " engine's first choice"));
  return el("dl", { className: "halves" }, half(before, win.before), half(after, win.after, "after"));
}

function signals(a, rating) {
  const rows = statRows(a);
  if (!rows.length) return "";
  const compare = a.z !== null && a.z !== undefined;
  const head = el("tr", {}, el("th", { scope: "col" }, el("span", { className: "sr", textContent: "Measure" })), el("th", { scope: "col", textContent: "This game" }));
  if (compare) head.append(el("th", { scope: "col", textContent: `Typical at ${rating}` }), el("th", { scope: "col", textContent: "vs typical", title: "Standard deviations more engine-like than typical (+) or less (−). +2 or more is unusual, +3 or more very unusual. Blank: not part of the combined score." }));
  const body = rows.map((r) => {
    const hi = compare && r.z !== null && r.z >= 2;
    // data-label: on a phone each row is stacked, with these as small captions.
    const cells = [
      el("th", { scope: "row", textContent: r.label, title: r.title }),
      el("td", { className: hi ? "hi" : "", dataset: { label: "This game" } }, el("span", { className: "v", textContent: r.value }), r.note ? el("span", { className: "vnote", textContent: r.note }) : ""),
    ];
    if (compare) {
      cells.push(el("td", { className: "typ", dataset: { label: `Typical at ${rating}` }, textContent: r.typical }),
        el("td", { className: `num${hi ? " hi" : ""}`, dataset: { label: "vs typical" }, textContent: sdText(r.z) }));
    }
    return el("tr", { className: r.z === null ? "extra" : "" }, ...cells);
  });
  return el("table", { className: `ck-sig${compare ? "" : " own"}` }, el("thead", {}, head), el("tbody", {}, ...body));
}

const kvRow = (label, value, title) => el("div", {}, el("dt", { textContent: label, title }), el("dd", { textContent: value }));

// Clock facts for games with a clock: usual time on easy moves, hard only-moves found with time
// to think, and freezes.
function clockRows(a, freezes, game) {
  const t = a.timing;
  if (!t || !t.calmMoves) return [];
  const mine = [...freezes].filter((ply) => game.plies[ply - 1] && game.plies[ply - 1].color === a.color).length;
  return [
    kvRow("Usual time on easy moves", fmtSecs(t.medianEasy), "Median time on moves where several options were about equally good, after move 12, with time in hand"),
    kvRow("Hard only-moves found, with time to think", t.hard ? `${t.found} of ${t.hard}${t.found ? `, median ${fmtSecs(t.medianFound)}` : ""}` : "none faced",
      "Only moves (one move kept the balance, and not an obvious one) played with time in hand: how many were found, and how long they took"),
    kvRow("Freezes", String(mine), `Thinks of ${FREEZE_SECONDS} seconds or more that were also at least 4 times this player's usual time`),
  ];
}

// The ratings at which these moves would be ordinary, for a player who is judged. From one game
// the range is usually wide; the docs explain it (statistics, performance range).
function performanceRow(a, { stats, game }) {
  if (a.z === null || a.z === undefined) return null;
  const t = iprText(performanceRating([{ stats, color: a.color, game }]));
  if (!t.range) return null;
  return kvRow("Performance range", t.range, "The ratings at which these moves would be ordinary, judged on the moves alone. From one game the range is usually wide.");
}

function facts(a, freezes, { game, stats }) {
  const live = !!(game.timeControl && game.timeControl.kind === "live");
  const rows = [...(live ? clockRows(a, freezes, game) : []), performanceRow(a, { stats, game })].filter(Boolean);
  return [
    rows.length ? el("dl", { className: `ck-kv${rows.length === 4 ? " four" : ""}` }, ...rows) : "",
    live ? "" : el("p", { className: "ck-fine", textContent: "A daily game: no clock times." }),
  ];
}

function notes(a) {
  const items = [
    ...a.patterns.map((p) => el("li", { className: "pattern" },
      el("span", { className: `tag ${p.id === "flat-time" ? "k-flat" : "k-shift"}`, textContent: p.id === "flat-time" ? "Flat timing" : "Shift" }), " ", patternText(p))),
    ...notesOf(a).map((text) => el("li", { textContent: text })),
  ];
  return items.length ? el("ul", { className: "ck-notes" }, ...items) : "";
}

function head(color, player, title, extra) {
  return el("figcaption", { className: "case-head" },
    el("span", { className: "tag", textContent: COLOR[color] }),
    el("span", { className: "who" }, el("b", { textContent: player.name }), ` ${player.rating || "unrated"}`, title ? el("span", { className: "tag ttl", textContent: title }) : ""),
    el("span", { className: "tc", textContent: extra }));
}

// A player's finished result. a: assessPlayer(...); ctx: { game, stats, anom }.
export function playerPanel(a, { game, stats, anom }) {
  const color = a.color;
  const tell = telling(stats, color);
  const win = anom.windows.find((w) => w.color === color) || null;
  const freezes = new Set([...anom.byPly].filter(([, kinds]) => kinds.includes("freeze")).map(([ply]) => ply));
  const clocked = !!(game.timeControl && game.timeControl.kind === "live") && tell.some((s) => s.spent !== null);
  const id = `res-${color}`;
  const parts = [head(color, a.player, a.title, `${tell.length} telling move${tell.length === 1 ? "" : "s"}`)];
  if (tell.length) parts.push(plot(a, tell, { win, clocked, freezes }));
  if (win) parts.push(halves(tell, win));
  const whole = el("div", { className: "whole" });
  if (a.z !== null && a.z !== undefined) {
    whole.append(el("p", { className: "whole-k", textContent: "The whole game, averaged" }), fryer(a.z),
      el("p", { className: "whole-say" }, ...levelLine(a)), el("p", { className: "ck-z", textContent: zWords(a, game.timeClass) }));
  } else {
    whole.append(el("p", { className: "whole-say" }, ...levelLine(a)));
  }
  parts.push(whole, signals(a, a.player.rating), ...facts(a, freezes, { game, stats }), notes(a));
  return el("figure", { className: "case ck-case", id, dataset: { color, level: a.level }, "aria-label": `${COLOR[color]}: ${a.player.name}` }, ...parts);
}

// Before the check is done: the player and how far the engine has got.
export function waitingPanel(color, player, text) {
  return el("figure", { className: "case ck-case waiting", dataset: { color }, "aria-label": `${COLOR[color]}: ${player.name}` },
    head(color, player, "", ""),
    el("p", { className: "whole-say" }, el("span", { className: "tag lvl-none", textContent: "Waiting" }), ` ${text}`));
}

// ---- every move ---------------------------------------------------------------------------

export const MOVES_KEY = "One row per move. Time: seconds spent on the move. Lost: centipawns lost against the engine's first choice (100 is about a pawn). "
  + "Top 3: where the move stood among the engine's first three choices; a dash means it wasn't one of them. Counted: whether it's a telling move, and if not, why not. "
  + "The page never shows which move the engine preferred, only how the moves played compare with its choices.";

const MARK = {
  only: (s) => el("span", { className: `tag k-only${s.rank === 1 ? "" : " missed"}`, textContent: s.rank === 1 ? "Only found" : "Only missed", title: "Only one move kept the balance, and it wasn't an obvious one" }),
  freeze: (s) => el("span", { className: "tag k-freeze", textContent: "Freeze", title: `${fmtSecs(s.spent)} on this move: ${FREEZE_SECONDS} s or more, and at least 4 times this player's usual time` }),
};

export function moveRows(stats, anom) {
  return stats.map((s) => {
    const kinds = anom.byPly.get(s.ply) || [];
    const why = notCountedWhy(s);
    const win = anom.windows.find((w) => w.color === s.color && w.fromPly === s.ply);
    const move = el("td", { className: "mv" },
      el("span", { className: "n", textContent: s.color === "w" ? `${s.moveNumber}.` : `${s.moveNumber}…` }), ` ${s.san}`,
      ...kinds.filter((k) => MARK[k]).map((k) => MARK[k](s)),
      win ? el("span", { className: "tag k-shift", textContent: "Shift", title: `A sudden lasting improvement starts here (moves ${win.fromMove}–${win.toMove})` }) : "");
    const rank = s.pending ? "" : s.rank && s.rank <= 3 ? String(s.rank) : "–";
    return el("tr", { className: [s.color, why ? "off" : ""].filter(Boolean).join(" "), dataset: { ply: String(s.ply) } },
      move,
      el("td", { className: "num", textContent: s.spent == null ? "" : fmtTime(s.spent), title: s.first && s.spent != null ? "Each side's first move: chess.com hardly runs the clock for it" : "" }),
      el("td", { className: "num", textContent: s.pending || s.loss == null ? "" : String(Math.round(s.loss)) }),
      el("td", { className: `num${s.rank === 1 ? " r1" : ""}`, textContent: rank }),
      el("td", { className: "why", textContent: s.pending ? "" : why ? `no: ${why}` : "yes" }));
  });
}

export { levelTag, fmtPct };
