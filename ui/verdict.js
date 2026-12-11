// Pieces shared by the analysis page, the player overview and the ban tracker: formatting,
// levels in words, the table of statistics, the wording of the patterns and notes, and the
// live-game lock in words.

import { LEVELS } from "../forensics/score.js";
import { describeLock } from "../shared/lock-core.js";
import { bits, bitsText, bitsWords, BITS_TITLE, zText, rarityText } from "./forensic-text.js";
import { LEVEL_TAG, LEVEL_TITLE } from "./levels.js";

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "dataset") Object.assign(node.dataset, v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  for (const child of children) node.append(child);
  return node;
}

export const RESULT_MARK = { win: "W", loss: "L", draw: "½" };
export function resultFor(json, user) {
  const me = [json.white, json.black].find((s) => s && String(s.username).toLowerCase() === user.toLowerCase());
  if (!me) return null;
  if (me.result === "win") return "win";
  return ["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"].includes(me.result) ? "draw" : "loss";
}

export function describeTc(json) {
  const tc = String(json.time_control || "");
  const m = tc.match(/^(\d+)(?:\+(\d+))?$/);
  if (m) {
    const base = Number(m[1]);
    const mins = base >= 60 ? `${base / 60}` : `${base}s`;
    return m[2] ? `${mins}+${m[2]}` : base >= 60 ? `${mins} min` : mins;
  }
  // Daily games: "1/86400" is a day per move (callers put the time class, "daily", in front).
  const d = tc.match(/^1\/(\d+)$/);
  if (d) {
    const days = Math.max(1, Math.round(Number(d[1]) / 86400));
    return `${days} day${days === 1 ? "" : "s"} per move`;
  }
  return json.time_class === "daily" ? "" : tc;
}

// The time class and the clock in one go, as the pages list them: "rapid 10 min", "blitz 3+2",
// "daily 1 day per move".
export const tcLabel = (json) => `${json.time_class || ""} ${describeTc(json)}`.trim();

// The clock in the Replay Theater's short form: "10+0", "3+2", "30s+0", "1d".
export function tcShort(json) {
  const tc = String(json.time_control || "");
  const m = tc.match(/^(\d+)(?:\+(\d+))?$/);
  if (m) {
    const base = Number(m[1]);
    return `${base >= 60 ? +(base / 60).toFixed(1) : `${base}s`}+${m[2] || 0}`;
  }
  const d = tc.match(/^1\/(\d+)$/);
  if (d) return `${Math.max(1, Math.round(Number(d[1]) / 86400))}d`;
  return json.time_class === "daily" ? "daily" : tc || "–";
}

export const dayOf = (sec) => (sec ? new Date(sec * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");

export const fmtPct = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
export const fmtCp = (x) => (x == null ? "–" : `${Math.round(x)}`);
export const fmtTime = (x) => (x == null ? "–" : `${x.toFixed(1)} s`);
export const fmtSecs = (x) => (x == null ? "–" : x >= 10 ? `${Math.round(x)} s` : `${x.toFixed(1)} s`);

export function chance(p) {
  return p <= 0.001 ? "under 1 in 1,000" : `about 1 in ${Math.round(1 / p)}`;
}

// Label, value; the title explains. [label, value, title, code] per row, code optional: the
// Replay Theater's name for the number, shown after the plain words.
export function kvList(rows, className = "kv") {
  const dl = el("dl", { className });
  for (const [label, value, title = "", code = ""] of rows) {
    dl.append(el("dt", { title }, label, code ? el("span", { className: "code", textContent: code }) : ""), el("dd", { textContent: value, title }));
  }
  return dl;
}

// The live-game lock in words for a page that already says "locked" in its heading:
// describeLock (shared/lock-core.js) without its "Locked: " lead. "A game clock is running in a
// chess.com tab."
export function lockReason(l) {
  const text = describeLock(l).replace(/^Locked: /, "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// A note from the assessment (forensics/score.js) in the pages' words: "Only 0 telling moves"
// reads "No telling moves".
export const noteText = (note) => String(note).replace(/^Only 0 telling moves\b/, "No telling moves");

// "Combined score +2.4 SD: about 1 in 120 ordinary rapid players rated 1180 score this high or
// higher in a game." who: "ordinary rapid players rated 1180"; over: "in a game" or "over this
// many games".
export function zSentence(z, rarity, who, over = "in a game") {
  const r = rarityText(rarity);
  const how = r === "common" ? `more than half of ${who} score this high or higher ${over}`
    : `${/^under/.test(r) ? r : `about ${r}`} ${who} score this high or higher ${over}`;
  return el("p", { className: "vsum" },
    "Combined score ", el("b", { className: "num", textContent: `${zText(z)} SD` }), `: ${how}. Unusual starts at +2, very unusual at +3.`);
}

// A level in words for the house pages: the Replay Theater's square tag, then the rest of the
// phrase, e.g. [UNUSUAL] for this rating, [TOO FEW] telling moves, [NOT JUDGED] titled player.
// [tag word, the rest]: together they read exactly as LEVELS (forensics/score.js), which is
// also the element's textContent (a colon after NOT JUDGED is there for screen readers only).
export const LEVEL_WORDS = {
  typical: ["Typical", " for this rating"],
  unusual: ["Unusual", " for this rating"],
  "very-unusual": ["Very unusual", " for this rating"],
  "not-enough": ["Too few", " telling moves"],
  "no-rating": ["No rating", " to compare with"],
  strong: ["Not judged", ":", LEVELS.strong.replace(/^Not judged:/, "")],
  titled: ["Not judged", ":", LEVELS.titled.replace(/^Not judged:/, "")],
};

// <span class="level KEY"><span class="tag lvl-…">Word</span> the rest</span>, with what the
// level means (and the combined z, when given) as its tooltip.
export function levelPhrase(level, z = null) {
  const words = LEVEL_WORDS[level];
  if (!words) return pendingPhrase("");
  const [word, ...rest] = words;
  const tag = el("span", { className: `tag ${(LEVEL_TAG[level] || [])[1] || "lvl-none"}`, textContent: word });
  if (rest.length === 2) tag.append(el("span", { className: "sr", textContent: rest[0] }));
  const out = el("span", { className: `level ${level}` }, tag, rest[rest.length - 1]);
  out.title = `${LEVEL_TITLE[level] || LEVELS[level]}${z !== null && z !== undefined ? ` (combined z ${z.toFixed(1)})` : ""}`;
  return out;
}

// An analysis that isn't complete yet: a state, not a level. [PENDING] not analysed yet /
// [PENDING] 12 of 71 positions analysed.
export function pendingPhrase(rest, title = "Compared with the rating once every position of the game is analysed") {
  return el("span", { className: "level pending", title },
    el("span", { className: "tag pending", textContent: "Pending" }), rest ? ` ${rest}` : "");
}

// Why a move isn't one of the telling moves (forensics/moves.js telling), in the words the
// player overview's table and the analysis page's COUNTED column both use. "" if it counts
// (or, while it waits for the engine, if the reason isn't known yet).
export function notCountedWhy(s) {
  if (s.book) return "book move";
  if (s.opening) return "opening (moves 1–12)";
  if (s.forced) return "only legal move";
  if (s.pending) return "";
  if (!s.contested) return "position already decided";
  if (s.loss === null || s.loss === undefined) return "no score";
  return "";
}

// The comparison with the rating, one row per signal (forensics/score.js signalsOf). Each has
// its Replay Theater code (shown next to the plain words), and the typical value is written
// one way on every page: "typ 81 ± 17", "typ 35% ± 17" (the unit on the value, the ± is one
// standard deviation in the same unit).
const pm = (sd, scale = 1) => (sd === null || sd === undefined ? "" : ` ± ${Math.round(sd * scale)}`);
export const SIGNALS = {
  loss: {
    label: "Average loss",
    code: "CPL",
    title: "Centipawns lost per telling move, compared with the engine's best move (100 is about a pawn). Lower is more engine-like. CPL in the Replay Theater.",
    value: (s) => `${Math.round(s.value)} cp`,
    typical: (s) => `typ ${Math.round(s.expected)}${pm(s.sd)}`,
  },
  top: {
    label: "Engine's top move",
    code: "TOP-1",
    title: "Share of telling moves where the player chose the engine's first choice. TOP-1 in the Replay Theater.",
    value: (s) => fmtPct(s.value),
    typical: (s) => `typ ${fmtPct(s.expected)}${pm(s.sd, 100)}`,
  },
  top3: {
    label: "One of the engine's top 3",
    code: "TOP-3",
    title: "Share of telling moves where the player chose one of the engine's first three choices. A weaker engine, or picking the engine's second choice now and then, still shows here. TOP-3 in the Replay Theater.",
    value: (s) => fmtPct(s.value),
    typical: (s) => `typ ${fmtPct(s.expected)}${pm(s.sd, 100)}`,
  },
  only: {
    label: "Only moves found",
    code: "ONLY-MOVES",
    title: "Positions where only one move kept the balance, and it wasn't an obvious one (out of check, or a recapture): how many the player found. ONLY-MOVES in the Replay Theater.",
    value: (s) => `${s.found} of ${s.faced} · ${fmtPct(s.value)}`,
    typical: (s) => `typ ${fmtPct(s.expected)}${pm(s.sd, 100)}`,
  },
  clock: {
    label: "Move-time variety",
    code: "CLK ENTROPY",
    title: "How varied the move times were (after the opening, with time in hand), in bits: people mix quick replies with long thinks; evenly spaced moves score low. CLK ENTROPY in the Replay Theater.",
    value: (s) => `${bitsText(bits(s.value))} bits`,
    typical: (s) => `typ ${bitsText(bits(s.expected))} bits`,
    note: (s) => bitsWords(bits(s.value)),
  },
  turning: {
    label: "Turning points found",
    code: "TURNING",
    title: "Positions where the player was worse or level and one move was more than 2 pawns better than every other: how many the player found, of those they faced. Typical: how many a typical player of this rating finds in those very positions. One game says almost nothing; across many games it does. TURNING in the Replay Theater.",
  },
};

const sdText = (z) => (z === null || z === undefined ? "" : `${z >= 0 ? "+" : "−"}${Math.abs(z).toFixed(1)} SD`);

// The rows of the statistics table for one assessment (assessPlayer, or assessAcross for
// several games): every signal in the combined score, then what the Replay Theater also shows
// that isn't in it here (no typical value yet, or not used for one game). A row is
// { id, label, code, title, value, typical, z }: typical "" and z null when there's nothing
// to compare with. Nothing is made up: a missing typical value stays blank. note: words that
// go with the value (move-time variety below 0.5 bits), with noteTitle explaining them.
export function statRows(a) {
  const rows = a.signals.filter((s) => SIGNALS[s.id]).map((s) => ({
    id: s.id, label: SIGNALS[s.id].label, code: SIGNALS[s.id].code, title: SIGNALS[s.id].title,
    value: SIGNALS[s.id].value(s), typical: SIGNALS[s.id].typical(s), z: s.z,
    ...(SIGNALS[s.id].note && SIGNALS[s.id].note(s) ? { note: SIGNALS[s.id].note(s), noteTitle: BITS_TITLE } : {}),
  }));
  const has = (id) => rows.some((r) => r.id === id);
  const extra = (id, value, typical, note = "") => rows.push({ id, label: SIGNALS[id].label, code: SIGNALS[id].code, title: SIGNALS[id].title, value, typical, z: null, ...(note ? { note, noteTitle: BITS_TITLE } : {}) });
  const t = a.totals;
  // Not compared (too few telling moves, not judged): the player's own numbers still show.
  if (t && t.n && !has("loss")) extra("loss", `${Math.round(t.lossSum / t.n)} cp`, "");
  if (t && t.n && !has("top")) extra("top", fmtPct(t.top / t.n), "");
  if (t && t.n && !has("top3")) {
    extra("top3", fmtPct(t.top3 / t.n), t.pTop3 !== undefined ? `typ ${fmtPct(t.pTop3 / t.n)}` : "");
  }
  if (t && t.n && !has("only")) { // fewer than 3 faced: too few to compare
    extra("only", t.faced ? `${t.found} of ${t.faced}` : "none faced", t.faced && a.expected && a.expected.only !== undefined ? `typ ${fmtPct(a.expected.only)}` : "");
  }
  const turn = a.turning;
  if (turn) {
    extra("turning", turn.faced ? `${turn.found} of ${turn.faced}` : "none faced", turn.faced && turn.expected !== null && turn.expected !== undefined ? `typ ${turn.expected.toFixed(1)}` : "");
  }
  const v = a.variety;
  if (v && !has("clock")) {
    extra("clock", `${bitsText(bits(v.spread))} bits`, v.expected ? `typ ${bitsText(bits(v.expected))} bits` : "", bitsWords(bits(v.spread)));
  }
  return rows;
}

// rows: from statRows (or signals, read as statRows would). heads: [this column, typical
// column, its title]. codes: show each row's Replay Theater code after its plain words.
// compare: false for a player who isn't compared with the rating: their own numbers only.
// typ: false leaves the "typ" off the typical values, for a column whose head already says
// "Typical" (the player overview).
export function statsTable(rows, [thisHead, typicalHead, typicalTitle], { codes = false, compare = true, typ = true } = {}) {
  const heads = [el("th", {}), el("th", { textContent: thisHead })];
  if (compare) {
    heads.push(el("th", { textContent: typicalHead, title: typicalTitle }),
      el("th", { textContent: "vs typical", title: "Standard deviations (SD) more engine-like than typical (+) or less (−): less loss, more of the engine's moves. 2 or more is unusual, 3 or more very unusual. Blank: not part of the combined score here." }));
  }
  return el("table", { className: `signals${compare ? "" : " own"}` },
    el("thead", {}, el("tr", {}, ...heads)),
    el("tbody", {}, ...rows.map((r) => {
      const hi = compare && r.z !== null && r.z !== undefined && r.z >= 2;
      const label = codes
        ? el("td", { title: r.title }, el("span", { className: "lbl", textContent: r.label }), el("span", { className: "code", textContent: r.code }))
        : el("td", { textContent: r.label, title: r.title });
      // The value alone in .v, so it reads on its own; words that go with it under it.
      const value = r.note
        ? el("td", { className: hi ? "hi" : "", title: r.noteTitle || "" }, el("span", { className: "v", textContent: r.value }), el("span", { className: "vnote", textContent: r.note }))
        : el("td", { className: hi ? "hi" : "" }, el("span", { className: "v", textContent: r.value }));
      const cells = [label, value];
      if (compare) cells.push(el("td", { className: "typ", textContent: typ ? r.typical : r.typical.replace(/^typ /, "") }), el("td", { className: hi ? "hi" : "", textContent: sdText(r.z) }));
      return el("tr", { className: `${r.z === null || r.z === undefined ? "extra " : ""}sig-${r.id}` }, ...cells);
    })));
}

export function patternText(p) {
  if (p.id === "pause-then-shift" || p.id === "shift") {
    const lead = p.id === "pause-then-shift"
      ? `After a ${fmtSecs(p.pause.spent)} think on move ${p.pause.moveNumber}, in a worse position (${Math.round(p.pause.winBefore)}% win chance), the play changed. `
      : "The play changed partway through. ";
    return `${lead}From move ${p.fromMove} on: ${Math.round(p.after)} cp lost per move over ${p.movesAfter} telling moves, against ${Math.round(p.before)} before. A change this clear turns up by chance ${chance(p.p)}.`;
  }
  if (p.id === "turning-points") {
    return "Across these games, far more turning points were found than is typical for the rating: positions where the player was worse or level and one move was more than 2 pawns better than the rest.";
  }
  if (p.id === "flat-time") {
    return `Found ${p.found} of ${p.hard} hard only-moves at a steady ${fmtSecs(p.medianFound)} each, no slower than easy moves (${fmtSecs(p.medianEasy)}). Most players slow down for these and miss more of them.`;
  }
  return "";
}

// The old player overview's helpers, until it moves to kvList, levelPhrase and statRows.
export function rawList(rows) {
  const dl = el("dl", { className: "raw" });
  for (const [label, value, title] of rows) dl.append(el("dt", { textContent: label, title: title || "" }), el("dd", { textContent: value }));
  return dl;
}

// The old pages' pill (theme.css / common.css). The house pages use levelPhrase.
export function levelBadge(level, z) {
  const badge = el("span", { className: `level ${level || ""}`, textContent: level ? LEVELS[level] : "Pending" });
  if (z !== null && z !== undefined) badge.title = `Combined score: ${z.toFixed(1)} standard deviations from typical`;
  return badge;
}

// The old form, for the signals alone.
export function signalsTable(signals, heads) {
  return statsTable(statRows({ signals }), heads);
}
