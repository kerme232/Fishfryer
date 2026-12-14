// Helpers shared by the analysis page, the player overview and the ban tracker: formatting,
// levels and the live-game lock in words, the statistics table, and the wording of patterns
// and notes.

import { LEVELS } from "../website/app/forensics/score.js";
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
  // Daily games: "1/86400" means a day per move (callers put the "daily" time class in front).
  const d = tc.match(/^1\/(\d+)$/);
  if (d) {
    const days = Math.max(1, Math.round(Number(d[1]) / 86400));
    return `${days} day${days === 1 ? "" : "s"} per move`;
  }
  return json.time_class === "daily" ? "" : tc;
}

// Time class and clock together, as the pages list them: "rapid 10 min", "blitz 3+2",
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

export const dayOf = (sec) => (sec ? new Date(sec * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

export const fmtPct = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
export const fmtCp = (x) => (x == null ? "–" : `${Math.round(x)}`);
export const fmtTime = (x) => (x == null ? "–" : `${x.toFixed(1)} s`);
export const fmtSecs = (x) => (x == null ? "–" : x >= 10 ? `${Math.round(x)} s` : `${x.toFixed(1)} s`);

export function chance(p) {
  return p <= 0.001 ? "under 1 in 1,000" : `about 1 in ${Math.round(1 / p)}`;
}

// A key-value list. Each row is [label, value, title]; title is the hover text.
export function kvList(rows, className = "kv") {
  const dl = el("dl", { className });
  for (const [label, value, title = ""] of rows) {
    dl.append(el("dt", { title, textContent: label }), el("dd", { textContent: value, title }));
  }
  return dl;
}

// The live-game lock in words, for a page whose heading already says "locked". It's
// describeLock (shared/lock-core.js) without the "Locked: " start, e.g. "A game clock is
// running in a chess.com tab."
export function lockReason(l) {
  const text = describeLock(l).replace(/^Locked: /, "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Rewords a note from the assessment (forensics/score.js) for the pages: "Only 0 telling
// moves" becomes "No telling moves".
export const noteText = (note) => String(note).replace(/^Only 0 telling moves\b/, "No telling moves");

// The plain sentence first, then the number behind it: "About 1 in 120 ordinary rapid players
// rated 1180 play this close to the engine, or closer, in a game. Combined score +2.4 SD;
// unusual starts at +2, very unusual at +3." who: "ordinary rapid players rated 1180"; over:
// "in a game" or "over this many games".
export function zSentence(z, rarity, who, over = "in a game") {
  const r = rarityText(rarity);
  const many = r === "common" ? "More than half of" : /^under/.test(r) ? `Under${r.slice(5)}` : `About ${r}`;
  return el("p", { className: "vsum" },
    `${many} ${who} play this close to the engine, or closer, ${over}. Combined score `,
    el("b", { className: "num", textContent: `${zText(z)} SD` }), "; unusual starts at +2, very unusual at +3.");
}

// The fryer thermometer: the combined score on a scale from -2 to +5 SD, in three zones
// (typical below +2, unusual from +2, very unusual from +3), with a pin at the score. It
// draws the number zSentence gives in words; it says nothing the sentence doesn't.
export const FRYER = { min: -2, max: 5, unusual: 2, very: 3 };
export const fryerAt = (z) => (Math.min(FRYER.max, Math.max(FRYER.min, z)) - FRYER.min) / (FRYER.max - FRYER.min);
export function fryer(z) {
  const pct = (v) => `${(fryerAt(v) * 100).toFixed(2)}%`;
  const pin = el("span", { className: "pin", style: `left: ${pct(z)}` }, el("b", { className: "num", textContent: zText(z) }));
  return el("div", { className: "fryer", role: "img", "aria-label": `Combined score ${zText(z)} SD, on a scale where typical is below +2, unusual from +2 and very unusual from +3` },
    el("div", { className: "track", style: `grid-template-columns: ${FRYER.unusual - FRYER.min}fr ${FRYER.very - FRYER.unusual}fr ${FRYER.max - FRYER.very}fr` },
      el("span", { className: "zone typical" }), el("span", { className: "zone unusual" }), el("span", { className: "zone very" }), pin),
    el("div", { className: "ticks", "aria-hidden": "true" },
      el("span", { style: `left: ${pct((FRYER.min + FRYER.unusual) / 2)}`, textContent: "typical" }),
      el("span", { style: `left: ${pct(FRYER.unusual)}`, textContent: "+2 unusual" }),
      el("span", { style: `left: ${pct(FRYER.very)}`, textContent: "+3 very unusual" })));
}

// Levels in words for the house pages: the Replay Theater's tag, then the rest of the
// phrase, e.g. [Unusual] for this rating, [Too few] telling moves, [Not judged] titled player.
// Each entry is [tag word, the rest]. Joined, they read exactly like LEVELS (forensics/score.js),
// and that's also the element's textContent. The colon after NOT JUDGED is for screen readers.
export const LEVEL_WORDS = {
  typical: ["Typical", " for this rating"],
  unusual: ["Unusual", " for this rating"],
  "very-unusual": ["Very unusual", " for this rating"],
  "not-enough": ["Too few", " telling moves"],
  "no-rating": ["No rating", " to compare with"],
  strong: ["Not judged", ":", LEVELS.strong.replace(/^Not judged:/, "")],
  titled: ["Not judged", ":", LEVELS.titled.replace(/^Not judged:/, "")],
};

// Builds <span class="level KEY"><span class="tag lvl-…">Word</span> the rest</span>. The
// tooltip says what the level means (and the combined z, if given).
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

// For an analysis that isn't finished yet. It's a state rather than a level:
// [PENDING] not analysed yet, or [PENDING] 12 of 71 positions analysed.
export function pendingPhrase(rest, title = "Compared with the rating once every position of the game is analysed") {
  return el("span", { className: "level pending", title },
    el("span", { className: "tag pending", textContent: "Pending" }), rest ? ` ${rest}` : "");
}

// Why a move isn't a telling move (forensics/moves.js telling), worded for the player
// overview's table and the analysis page's COUNTED column. Returns "" if it counts, or if it's
// still waiting for the engine and we don't know yet.
export function notCountedWhy(s) {
  if (s.book) return "book move";
  if (s.opening) return "opening (moves 1–12)";
  if (s.forced) return "only legal move";
  if (s.pending) return "";
  if (!s.contested) return "position already decided";
  if (s.loss === null || s.loss === undefined) return "no score";
  return "";
}

// The comparison with the rating, one row per signal (forensics/score.js signalsOf), in plain
// words; code is the Replay Theater's name for it, which the tooltip gives. Every page writes
// typical values the same way: "81 ± 17", "35% ± 17", with the unit on the value and ± one
// standard deviation in the same unit. The column head says "Typical", so the values don't
// repeat it.
const pm = (sd, scale = 1) => (sd === null || sd === undefined ? "" : ` ± ${Math.round(sd * scale)}`);
export const SIGNALS = {
  loss: {
    label: "Average loss",
    code: "CPL",
    title: "Centipawns lost per telling move, compared with the engine's best move (100 is about a pawn). Lower is more engine-like. CPL in the Replay Theater.",
    value: (s) => `${Math.round(s.value)} cp`,
    typical: (s) => `${Math.round(s.expected)}${pm(s.sd)}`,
  },
  top: {
    label: "Engine's top move",
    code: "TOP-1",
    title: "Share of telling moves where the player chose the engine's first choice. TOP-1 in the Replay Theater.",
    value: (s) => fmtPct(s.value),
    typical: (s) => `${fmtPct(s.expected)}${pm(s.sd, 100)}`,
  },
  top3: {
    label: "One of the engine's top 3",
    code: "TOP-3",
    title: "Share of telling moves where the player chose one of the engine's first three choices. A weaker engine, or picking the engine's second choice now and then, still shows here. TOP-3 in the Replay Theater.",
    value: (s) => fmtPct(s.value),
    typical: (s) => `${fmtPct(s.expected)}${pm(s.sd, 100)}`,
  },
  only: {
    label: "Only moves found",
    code: "ONLY-MOVES",
    title: "Positions where only one move kept the balance, and it wasn't an obvious one (out of check, or a recapture): how many the player found. ONLY-MOVES in the Replay Theater.",
    value: (s) => `${s.found} of ${s.faced} (${fmtPct(s.value)})`,
    typical: (s) => `${fmtPct(s.expected)}${pm(s.sd, 100)}`,
  },
  clock: {
    label: "Move-time variety",
    code: "CLK ENTROPY",
    title: "How varied the move times were (after the opening, with time in hand), in bits: people mix quick replies with long thinks; evenly spaced moves score low. CLK ENTROPY in the Replay Theater.",
    value: (s) => `${bitsText(bits(s.value))} bits`,
    typical: (s) => `${bitsText(bits(s.expected))} bits`,
    note: (s) => bitsWords(bits(s.value)),
  },
  turning: {
    label: "Turning points found",
    code: "TURNING",
    title: "Positions where the player was worse or level and one move was more than 2 pawns better than every other: how many the player found, of those they faced. Typical: how many a typical player of this rating finds in those very positions. One game says almost nothing; across many games it does. TURNING in the Replay Theater.",
  },
};

const sdText = (z) => (z === null || z === undefined ? "" : `${z >= 0 ? "+" : "−"}${Math.abs(z).toFixed(1)} SD`);

// Rows of the statistics table for one assessment (assessPlayer, or assessAcross for several
// games): every signal in the combined score, then other numbers the Replay Theater shows that
// aren't scored here (no typical value yet, or not used for one game). A row is
// { id, label, code, title, value, typical, z }. With nothing to compare with, typical is ""
// and z is null; we never make up a typical value. note: words for the value (move-time
// variety below 0.5 bits), explained by noteTitle.
export function statRows(a) {
  const rows = a.signals.filter((s) => SIGNALS[s.id]).map((s) => ({
    id: s.id, label: SIGNALS[s.id].label, code: SIGNALS[s.id].code, title: SIGNALS[s.id].title,
    value: SIGNALS[s.id].value(s), typical: SIGNALS[s.id].typical(s), z: s.z,
    ...(SIGNALS[s.id].note && SIGNALS[s.id].note(s) ? { note: SIGNALS[s.id].note(s), noteTitle: BITS_TITLE } : {}),
  }));
  const has = (id) => rows.some((r) => r.id === id);
  const extra = (id, value, typical, note = "") => rows.push({ id, label: SIGNALS[id].label, code: SIGNALS[id].code, title: SIGNALS[id].title, value, typical, z: null, ...(note ? { note, noteTitle: BITS_TITLE } : {}) });
  const t = a.totals;
  // No comparison (too few telling moves, or not judged): still show the player's own numbers.
  if (t && t.n && !has("loss")) extra("loss", `${Math.round(t.lossSum / t.n)} cp`, "");
  if (t && t.n && !has("top")) extra("top", fmtPct(t.top / t.n), "");
  if (t && t.n && !has("top3")) {
    extra("top3", fmtPct(t.top3 / t.n), t.pTop3 !== undefined ? fmtPct(t.pTop3 / t.n) : "");
  }
  if (t && t.n && !has("only")) { // fewer than 3 faced: too few to compare
    extra("only", t.faced ? `${t.found} of ${t.faced}` : "none faced", t.faced && a.expected && a.expected.only !== undefined ? fmtPct(a.expected.only) : "");
  }
  const turn = a.turning;
  if (turn) {
    extra("turning", turn.faced ? `${turn.found} of ${turn.faced}` : "none faced", turn.faced && turn.expected !== null && turn.expected !== undefined ? turn.expected.toFixed(1) : "");
  }
  const v = a.variety;
  if (v && !has("clock")) {
    extra("clock", `${bitsText(bits(v.spread))} bits`, v.expected ? `${bitsText(bits(v.expected))} bits` : "", bitsWords(bits(v.spread)));
  }
  return rows;
}

// rows: from statRows (or signals, read the way statRows reads them).
// heads: [this column, typical column, its title].
// compare: false for a player who isn't compared with the rating (own numbers only).
export function statsTable(rows, [thisHead, typicalHead, typicalTitle], { compare = true } = {}) {
  const heads = [el("th", {}), el("th", { textContent: thisHead })];
  if (compare) {
    heads.push(el("th", { textContent: typicalHead, title: typicalTitle }),
      el("th", { textContent: "vs typical", title: "Standard deviations (SD) more engine-like than typical (+) or less (−): less loss, more of the engine's moves. 2 or more is unusual, 3 or more very unusual. Blank: not part of the combined score here." }));
  }
  return el("table", { className: `signals${compare ? "" : " own"}` },
    el("thead", {}, el("tr", {}, ...heads)),
    el("tbody", {}, ...rows.map((r) => {
      const hi = compare && r.z !== null && r.z !== undefined && r.z >= 2;
      const label = el("td", { textContent: r.label, title: r.title });
      // The value sits alone in .v so it reads on its own, with any words below it.
      const value = r.note
        ? el("td", { className: hi ? "hi" : "", title: r.noteTitle || "" }, el("span", { className: "v", textContent: r.value }), el("span", { className: "vnote", textContent: r.note }))
        : el("td", { className: hi ? "hi" : "" }, el("span", { className: "v", textContent: r.value }));
      const cells = [label, value];
      if (compare) cells.push(el("td", { className: "typ", textContent: r.typical }), el("td", { className: hi ? "hi" : "", textContent: sdText(r.z) }));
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
