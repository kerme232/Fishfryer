// Plain-text forms of the advanced numbers, shared by the Replay Theater, the game page and the
// player overview: the combined z, how rare it is among ordinary players, the performance
// rating and the clock entropy.

import { IPR_MIN, IPR_MAX } from "../forensics/score.js";

// A performance rating is shown as a number only when its range is at most this wide: one
// game, even a few, fit almost any rating (docs/calibration.md).
export const IPR_SHOW_WIDTH = 1000;

const MINUS = "−";

// "+2.4", "−0.3", "–" for none.
export function zText(z) {
  if (z === null || z === undefined || !Number.isFinite(z)) return "–";
  const v = Math.abs(z) < 0.05 ? 0 : z;
  return `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v).toFixed(1)}`;
}

function round2(n) {
  const p = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return Math.round(n / p) * p;
}

// "1 in 40", "1 in 1,200", "under 1 in a million", "common" (1 in 2 or more often), "–".
export function rarityText(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return n === Infinity ? "under 1 in a million" : "–";
  if (n < 2) return "common";
  if (n >= 1e6) return "under 1 in a million";
  const v = n < 100 ? Math.round(n) : round2(n);
  return `1 in ${v.toLocaleString("en-US")}`;
}

// The same, short enough for a metric tile: "1 in 7,100", "1 in 32k", "1 in 1M+".
export function rarityShort(n) {
  if (n === Infinity || (Number.isFinite(n) && n >= 1e6)) return "1 in 1M+";
  if (Number.isFinite(n) && n >= 1e4) return `1 in ${Math.round(round2(n) / 1000)}k`;
  return rarityText(n);
}

// { value, range, narrow }: "1650" with "1400–1900", or "2400+" / "<200" at the ends;
// narrow is false when the range is too wide to mean much (IPR_SHOW_WIDTH).
export function iprText(ipr) {
  if (!ipr) return { value: "–", range: "", narrow: false };
  const value = ipr.above ? `${IPR_MAX}+` : ipr.below ? `<${IPR_MIN}` : String(ipr.rating);
  const range = `${ipr.lowOpen ? `<${IPR_MIN}` : ipr.low}–${ipr.highOpen ? `${IPR_MAX}+` : ipr.high}`;
  const narrow = !ipr.lowOpen && !ipr.highOpen && ipr.high - ipr.low <= IPR_SHOW_WIDTH;
  return { value, range, narrow };
}

// The spread of log move times (forensics/timing.js, variety) as entropy in bits.
export const bits = (spread) => (spread === null || spread === undefined || !(spread > 0) ? null : Math.log2(spread * Math.sqrt(2 * Math.PI * Math.E)));
export const bitsText = (b) => (b === null || b === undefined || !Number.isFinite(b) ? "–" : b.toFixed(2));
