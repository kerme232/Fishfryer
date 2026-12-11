// Pieces shared by the analysis page and the player overview: formatting, level
// badges, the signals table and the wording of the patterns.

import { LEVELS } from "../forensics/score.js";
import { bits, bitsText } from "./forensic-text.js";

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
  return json.time_class === "daily" ? "daily" : tc;
}

export const dayOf = (sec) => (sec ? new Date(sec * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");

export const fmtPct = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
export const fmtCp = (x) => (x == null ? "–" : `${Math.round(x)}`);
export const fmtTime = (x) => (x == null ? "–" : `${x.toFixed(1)} s`);
export const fmtSecs = (x) => (x == null ? "–" : x >= 10 ? `${Math.round(x)} s` : `${x.toFixed(1)} s`);

export function chance(p) {
  return p <= 0.001 ? "under 1 in 1,000" : `about 1 in ${Math.round(1 / p)}`;
}

export function rawList(rows) {
  const dl = el("dl", { className: "raw" });
  for (const [label, value, title] of rows) dl.append(el("dt", { textContent: label, title: title || "" }), el("dd", { textContent: value }));
  return dl;
}

export function levelBadge(level, z) {
  const badge = el("span", { className: `level ${level || ""}`, textContent: level ? LEVELS[level] : "Not finished" });
  if (z !== null && z !== undefined) badge.title = `Combined score: ${z.toFixed(1)} standard deviations from typical`;
  return badge;
}

export const SIGNALS = {
  loss: {
    label: "Average loss",
    title: "Centipawns lost per telling move, compared with the engine's best move. Lower is more engine-like.",
    value: (s) => `${Math.round(s.value)} cp`,
    typical: (s) => `${Math.round(s.expected)} ± ${Math.round(s.sd)}`,
  },
  top: {
    label: "Engine's top move",
    title: "Share of telling moves where the player chose the engine's first choice.",
    value: (s) => fmtPct(s.value),
    typical: (s) => `${fmtPct(s.expected)} ± ${Math.round(s.sd * 100)}`,
  },
  top3: {
    label: "One of the engine's top 3",
    title: "Share of telling moves where the player chose one of the engine's first three choices. A weaker engine, or picking the engine's second choice now and then, still shows here.",
    value: (s) => fmtPct(s.value),
    typical: (s) => `${fmtPct(s.expected)} ± ${Math.round(s.sd * 100)}`,
  },
  only: {
    label: "Only moves found",
    title: "Positions where only one move kept the balance, and it wasn't an obvious one (out of check, or a recapture).",
    value: (s) => `${s.found} of ${s.faced}`,
    typical: (s) => `${fmtPct(s.expected)} ± ${Math.round(s.sd * 100)}`,
  },
  clock: {
    label: "Move-time variety",
    title: "How varied the move times were (after the opening, with time in hand), in bits: people mix quick replies with long thinks; evenly spaced moves score low.",
    value: (s) => `${bitsText(bits(s.value))} bits`,
    typical: (s) => `${bitsText(bits(s.expected))} bits`,
  },
};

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

// signals: from assessPlayer or assessAcross. heads: [this column, typical column, its title].
export function signalsTable(signals, [thisHead, typicalHead, typicalTitle]) {
  return el("table", { className: "signals" },
    el("thead", {}, el("tr", {},
      el("th", {}), el("th", { textContent: thisHead }), el("th", { textContent: typicalHead, title: typicalTitle }),
      el("th", { textContent: "vs typical", title: "Standard deviations more engine-like than typical (positive) or less (negative)" }))),
    el("tbody", {}, ...signals.filter((s) => SIGNALS[s.id]).map((s) => {
      const def = SIGNALS[s.id];
      return el("tr", {},
        el("td", { textContent: def.label, title: def.title }),
        el("td", { className: s.z >= 2 ? "hi" : "", textContent: def.value(s) }),
        el("td", { textContent: def.typical(s) }),
        el("td", { className: s.z >= 2 ? "hi" : "", textContent: `${s.z >= 0 ? "+" : "−"}${Math.abs(s.z).toFixed(1)} SD` }));
    })));
}
