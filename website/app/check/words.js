// Words and numbers for the check page: clocks, dates, levels, the rows of statistics, patterns
// and notes. The page says what happened in the game, never the exact limits behind setting a
// shift aside, a turning point, a long think or flat timing. The docs describe those in words
// only.

import { LEVELS, MIN_MOVES, STRONG_RATING, IPR_MIN, IPR_MAX, rarity } from "../forensics/score.js";
import { CALIBRATION } from "../forensics/calibration.js";

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "dataset") Object.assign(node.dataset, v);
    else if (k === "style" && typeof v === "string") node.setAttribute("style", v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false && child !== "") node.append(child);
  return node;
}

export const lower = (s) => String(s || "").toLowerCase();

// ---- games ---------------------------------------------------------------------------

const DRAWS = ["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"];

// "win", "loss" or "draw" for the named player, or null if they didn't play.
export function resultFor(json, user) {
  const me = [json.white, json.black].find((s) => s && lower(s.username) === lower(user));
  if (!me) return null;
  if (me.result === "win") return "win";
  return DRAWS.includes(me.result) ? "draw" : "loss";
}

export function describeTc(json) {
  const tc = String(json.time_control || "");
  const m = tc.match(/^(\d+)(?:\+(\d+))?$/);
  if (m) {
    const base = Number(m[1]);
    const mins = base >= 60 ? `${+(base / 60).toFixed(1)}` : `${base}s`;
    return m[2] ? `${mins}+${m[2]}` : base >= 60 ? `${mins} min` : mins;
  }
  const d = tc.match(/^1\/(\d+)$/);
  if (d) {
    const days = Math.max(1, Math.round(Number(d[1]) / 86400));
    return `${days} day${days === 1 ? "" : "s"} per move`;
  }
  return json.time_class === "daily" ? "" : tc;
}

// "Rapid 10 min", "Blitz 3+2", "Daily 1 day per move".
export function tcLabel(json) {
  const text = `${json.time_class || ""} ${describeTc(json)}`.trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// "10+0", "3+2", "30s+0", "1d".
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
export const shortDay = (sec) => (sec ? new Date(sec * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

// "2026-12" -> "December 2026".
export function monthName(ym) {
  const [y, m] = String(ym).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

// ---- numbers ---------------------------------------------------------------------------

export const fmtPct = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
export const fmtCp = (x) => (x == null ? "–" : `${Math.round(x)}`);
export const fmt1 = (x) => (x == null ? "–" : (Math.round(x * 10) / 10).toFixed(1));
export const fmtTime = (x) => (x == null ? "" : `${x.toFixed(1)} s`);
export const fmtSecs = (x) => (x == null ? "–" : x >= 10 ? `${Math.round(x)} s` : `${x.toFixed(1)} s`);

export function chance(p) {
  return p <= 0.001 ? "under 1 in 1,000" : `about 1 in ${Math.round(1 / p).toLocaleString("en-US")}`;
}

// "p = 0.004", "p < 0.001".
export const pText = (p) => (p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`);

const MINUS = "−";
// "+2.4", "−0.3".
export function zText(z) {
  if (z === null || z === undefined || !Number.isFinite(z)) return "–";
  const v = Math.abs(z) < 0.05 ? 0 : z;
  return `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v).toFixed(1)}`;
}

function round2(n) {
  const p = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return Math.round(n / p) * p;
}

// "1 in 40", "1 in 1,200", "under 1 in a million", "common".
export function rarityText(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return n === Infinity ? "under 1 in a million" : "–";
  if (n < 2) return "common";
  if (n >= 1e6) return "under 1 in a million";
  const v = n < 100 ? Math.round(n) : round2(n);
  return `1 in ${v.toLocaleString("en-US")}`;
}

// Move-time variety as entropy in bits (forensics/timing.js, variety). It's a logarithm, so it
// goes below zero when the move times barely vary; below EVEN_BITS a few words go with it.
export const bits = (spread) => (spread === null || spread === undefined || !(spread > 0) ? null : Math.log2(spread * Math.sqrt(2 * Math.PI * Math.E)));
export const bitsText = (b) => (b === null || b === undefined || !Number.isFinite(b) ? "–" : b.toFixed(2));
export const EVEN_BITS = 0.5;
export const bitsWords = (b) => (b !== null && b !== undefined && Number.isFinite(b) && b < EVEN_BITS ? "very even move times" : "");
export const BITS_TITLE = `Move-time variety is a logarithm, so it can go below zero: the more alike the move times, the lower it goes. Below ${EVEN_BITS} bits the move times were very even.`;

// The performance range (score.js, performanceRating) as words: value "1450", "2400+" or "<200",
// range "1180–1720". narrow: the range is under IPR_SHOW_WIDTH points wide, so the middle value
// means something. From one game it rarely is.
export const IPR_SHOW_WIDTH = 1000;
export function iprText(ipr) {
  if (!ipr) return { value: "–", range: "", narrow: false };
  const value = ipr.above ? `${IPR_MAX}+` : ipr.below ? `<${IPR_MIN}` : String(ipr.rating);
  const range = `${ipr.lowOpen ? `<${IPR_MIN}` : ipr.low}–${ipr.highOpen ? `${IPR_MAX}+` : ipr.high}`;
  const narrow = !ipr.lowOpen && !ipr.highOpen && ipr.high - ipr.low <= IPR_SHOW_WIDTH;
  return { value, range, narrow };
}

// ---- levels ----------------------------------------------------------------------------

export const LEVEL_CLASS = {
  typical: "lvl-typical", unusual: "lvl-unusual", "very-unusual": "lvl-very-unusual",
  "not-enough": "lvl-none", "no-rating": "lvl-none", strong: "lvl-none", titled: "lvl-none",
};
const LEVEL_WORD = {
  typical: "Typical", unusual: "Unusual", "very-unusual": "Very unusual",
  "not-enough": "Too few", "no-rating": "No rating", strong: "Not judged", titled: "Not judged",
};

export const levelTag = (level) => el("span", { className: `tag ${LEVEL_CLASS[level] || "lvl-none"}`, textContent: LEVEL_WORD[level] || "–" });

// The short line under the score: [Typical] for a 1450. zWords says how rare that is.
export function levelLine(a) {
  const rating = a.player.rating;
  const tag = levelTag(a.level);
  switch (a.level) {
    case "typical": case "unusual": case "very-unusual":
      return [tag, ` for a ${rating}.`];
    case "not-enough": return [tag, ` telling moves: ${a.moves} of the ${MIN_MOVES} needed.`];
    case "no-rating": return [tag, " to compare with."];
    case "titled": return [tag, `: ${a.title}, a titled player.`];
    case "strong": return [tag, `: rated ${STRONG_RATING} or more.`];
    default: return [tag];
  }
}

// About 1 in 28 ordinary rapid players rated 1450 play this close to the engine in a game, or
// closer. Combined score +1.8: unusual starts at +2, very unusual at +3.
export function zWords(a, timeClass) {
  const who = `ordinary ${timeClass ? `${timeClass} ` : ""}players rated ${a.player.rating}`;
  const r = rarityText(a.rarity);
  const many = r === "common" ? "More than half of" : /^under/.test(r) ? `Under${r.slice(5)}` : `About ${r}`;
  return `${many} ${who} play this close to the engine in a game, or closer. Combined score ${zText(a.z)}: unusual starts at +2, very unusual at +3.`;
}

// The fryer: the combined score from -2 to +5, in three zones, as on the home page.
export const FRYER = { min: -2, max: 5, unusual: 2, very: 3 };
const fryerAt = (z) => (Math.min(FRYER.max, Math.max(FRYER.min, z)) - FRYER.min) / (FRYER.max - FRYER.min);
export function fryer(z) {
  const pct = (v) => `${(fryerAt(v) * 100).toFixed(2)}%`;
  return el("div", { className: "fryer", role: "img", "aria-label": `Combined score ${zText(z)}, on a scale where typical is below +2, unusual from +2 and very unusual from +3` },
    el("div", { className: "track" },
      el("span", { className: "zone typical" }), el("span", { className: "zone unusual" }), el("span", { className: "zone very" }),
      el("span", { className: "pin", style: `left:${pct(z)}` }, el("b", { textContent: zText(z) }))),
    el("div", { className: "ticks", "aria-hidden": "true" },
      el("span", { style: `left:${pct((FRYER.min + FRYER.unusual) / 2)}`, textContent: "typical" }),
      el("span", { style: `left:${pct(FRYER.unusual)}` }, "+2", el("span", { className: "lg", textContent: " unusual" })),
      el("span", { style: `left:${pct(FRYER.very)}` }, "+3", el("span", { className: "lg", textContent: " very unusual" }))));
}

// ---- moves ------------------------------------------------------------------------------

// Why a move isn't a telling move, or "" if it is (or the engine hasn't reached it yet).
export function notCountedWhy(s) {
  if (s.book) return "book move";
  if (s.opening) return "moves 1–12";
  if (s.forced) return "only legal move";
  if (s.pending) return "";
  if (!s.contested) return "game already decided";
  if (s.loss === null || s.loss === undefined) return "no score";
  return "";
}

// ---- the statistics, one row per signal ------------------------------------------------------

const pm = (sd, scale = 1) => (sd === null || sd === undefined ? "" : ` ± ${Math.round(sd * scale)}`);
export const SIGNALS = {
  loss: {
    label: "Average loss",
    title: "Centipawns lost per telling move, against the engine's first choice (100 is about a pawn). Lower is more engine-like.",
    value: (s) => `${Math.round(s.value)} cp`,
    typical: (s) => `${Math.round(s.expected)}${pm(s.sd)} cp`,
  },
  top: {
    label: "Engine's first choice",
    title: "Share of telling moves where the player chose the engine's first choice.",
    value: (s) => fmtPct(s.value),
    typical: (s) => `${fmtPct(s.expected)}${pm(s.sd, 100)}`,
  },
  top3: {
    label: "One of the engine's top 3",
    title: "Share of telling moves where the player chose one of the engine's first three choices. A weaker engine, or the engine's second choice now and then, still shows here.",
    value: (s) => fmtPct(s.value),
    typical: (s) => `${fmtPct(s.expected)}${pm(s.sd, 100)}`,
  },
  only: {
    label: "Only moves found",
    title: "Positions where one move kept the balance and it wasn't an obvious one (out of check, or a recapture): how many the player found.",
    value: (s) => `${s.found} of ${s.faced}`,
    typical: (s) => `${fmtPct(s.expected)}${pm(s.sd, 100)}`,
  },
  clock: {
    label: "Move-time variety",
    title: "How varied the move times were after the opening, with time in hand, in bits. People mix quick replies with long thinks; evenly spaced moves score low.",
    value: (s) => `${bitsText(bits(s.value))} bits`,
    typical: (s) => `${bitsText(bits(s.expected))} bits`,
    note: (s) => bitsWords(bits(s.value)),
  },
  turning: {
    label: "Turning points found",
    title: "Positions where the player was worse or level and one move was far better than every other: how many the player found. One game says little about these; many games together say more.",
  },
};

// The rows for one player's assessment (forensics/score.js, assessPlayer): every signal in the
// combined score, then the player's other numbers with nothing to compare them with. A row is
// { id, label, title, value, typical, z, note }. A typical value is never made up: without
// one it is "".
export function statRows(a) {
  const rows = a.signals.filter((s) => SIGNALS[s.id]).map((s) => {
    const d = SIGNALS[s.id];
    const note = d.note ? d.note(s) : "";
    return { id: s.id, label: d.label, title: d.title, value: d.value(s), typical: d.typical(s), z: s.z, note };
  });
  const has = (id) => rows.some((r) => r.id === id);
  const extra = (id, value, typical = "", note = "") => rows.push({ id, label: SIGNALS[id].label, title: SIGNALS[id].title, value, typical, z: null, note });
  const t = a.totals;
  if (t && t.n && !has("loss")) extra("loss", `${Math.round(t.lossSum / t.n)} cp`);
  if (t && t.n && !has("top")) extra("top", fmtPct(t.top / t.n));
  if (t && t.n && !has("top3")) extra("top3", fmtPct(t.top3 / t.n), t.pTop3 !== undefined ? fmtPct(t.pTop3 / t.n) : "");
  if (t && t.n && !has("only")) extra("only", t.faced ? `${t.found} of ${t.faced}` : "none faced", t.faced && a.expected && a.expected.only !== undefined ? fmtPct(a.expected.only) : "");
  const turn = a.turning;
  if (turn && t && t.n) extra("turning", turn.faced ? `${turn.found} of ${turn.faced}` : "none faced", turn.faced && turn.expected !== null && turn.expected !== undefined ? turn.expected.toFixed(1) : "");
  const v = a.variety;
  if (v && !has("clock")) extra("clock", `${bitsText(bits(v.spread))} bits`, v.expected ? `${bitsText(bits(v.expected))} bits` : "", bitsWords(bits(v.spread)));
  return rows;
}

// "+2.4 SD", "−0.3 SD", or "" outside the combined score.
export const sdText = (z) => (z === null || z === undefined ? "" : `${zText(z)} SD`);

// ---- patterns and notes ----------------------------------------------------------------------

export function patternText(p) {
  if (p.id === "pause-then-shift" || p.id === "shift") {
    const lead = p.id === "pause-then-shift" && p.pause
      ? `After a ${fmtSecs(p.pause.spent)} think on move ${p.pause.moveNumber}, in a worse position, the play changed. `
      : "The play changed partway through. ";
    return `${lead}From move ${p.fromMove} on: ${fmt1(p.after)} centipawns lost per move over ${p.movesAfter} telling moves, against ${fmt1(p.before)} before. A change this clear turns up by chance ${chance(p.p)}.`;
  }
  if (p.id === "flat-time") {
    return `Found ${p.found} of ${p.hard} hard only-moves at a steady ${fmtSecs(p.medianFound)} each, no slower than easy moves (${fmtSecs(p.medianEasy)}). Most players slow down for these and miss more of them.`;
  }
  return "";
}

const VETO_WORDS = {
  blunder: (v) => `a big mistake at move ${v.moveNumber}`,
  "missed-mate": (v) => `a missed mate in one at move ${v.moveNumber}`,
  premove: (v) => `an instant move at move ${v.moveNumber}`,
  gift: (v) => `the opponent giving away material at move ${v.moveNumber}`,
};
const andList = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// The assessment's notes, with a shift that was set aside told without the limits behind it.
export function notesOf(a) {
  const out = a.notes
    .filter((n) => !/^An improvement from move \d+ on was set aside/.test(n))
    .map((n) => String(n).replace(/^Only 0 telling moves\b/, "No telling moves"));
  for (const s of a.setAside) {
    out.push(`An improvement from move ${s.fromMove} on was set aside because of ${andList(s.vetoes.map((v) => (VETO_WORDS[v.id] || (() => `something at move ${v.moveNumber}`))(v)))}.`);
  }
  return out;
}

// ---- what "typical" rests on ------------------------------------------------------------------

const C = CALIBRATION;
const thousands = (n) => Math.round(n).toLocaleString("en-US");
const byPosition = () => !!(C.moves && C.moves.top && Object.keys(C.moves.top).length);

function oneIn(pct) {
  if (!pct) return "never";
  const n = 100 / pct;
  return `about 1 in ${n >= 100 ? thousands(Math.round(n / 10) * 10) : Math.round(n)}`;
}

export function basisText() {
  return byPosition()
    ? "what a typical player of their rating does in the same positions (finding a hard move counts for more than playing an obvious one)"
    : "what's typical at their rating and time control";
}

export function baselineNote(timeClass) {
  if (!C.measured) return "Typical values are FishFryer's rough estimates.";
  const own = C.sample.byTimeClass[timeClass];
  const label = timeClass || "this time control";
  const base = own
    ? `Typical values were measured on ${thousands(own)} ${label} games of randomly chosen chess.com players`
    : `${label.charAt(0).toUpperCase() + label.slice(1)} games have no typical values of their own, so rapid's are used, measured on ${thousands(C.sample.byTimeClass.rapid || 0)} rapid games of randomly chosen chess.com players`;
  return `${base}, analysed by Stockfish 19 at depth ${C.depth}.`;
}

// How often honest players' single games come out "unusual" or more.
export function levelRatesText() {
  const r = C.measured && C.rates && C.rates.oneGame;
  if (r) {
    return `Measured on ${thousands(r.judged)} honest players' single games: “unusual” or more came up ${oneIn(r.unusualOrMore)} (${r.unusualOrMore}%), “very unusual” ${oneIn(r.veryUnusual)} (${r.veryUnusual}%).`;
  }
  return `By the bell curve the levels are built on, about ${rarityText(rarity(2))} ordinary players' games come out “unusual” or more, and about ${rarityText(rarity(3))} “very unusual”.`;
}

export const CALIBRATED_DEPTH = C.depth;
export { LEVELS };
