// Plain-language notes about where the typical values come from and how often the levels
// come up for honest players: read from forensics/calibration.js, so they always match the
// numbers in use.

import { CALIBRATION } from "../forensics/calibration.js";

const C = CALIBRATION;
const thousands = (n) => Math.round(n).toLocaleString("en-US");

// "about 1 in 40" for 2.5%.
export function oneIn(pct) {
  if (!pct) return "never";
  const n = 100 / pct;
  return `about 1 in ${n >= 100 ? thousands(Math.round(n / 10) * 10) : Math.round(n)}`;
}

// Under a player's numbers: what "typical" is based on.
export function baselineNote(timeClass) {
  if (!C.measured) return "Typical values are FishFryer's rough estimates.";
  const own = C.sample.byTimeClass[timeClass];
  const label = timeClass || "this time control";
  const base = own
    ? `Typical values measured on ${thousands(own)} ${label} games of randomly chosen chess.com players (accounts chess.com closed left out)`
    : `Typical values: ${label} games have no table of their own, so rapid's is used, measured on ${thousands(C.sample.byTimeClass.rapid || 0)} rapid games of randomly chosen chess.com players`;
  return `${base}, analysed by Stockfish 19 at depth ${C.depth}.`;
}

// How often honest players come out unusual: one game, or several games together.
export function honestRatesText(pooled = false) {
  if (!C.measured || !C.rates) return "";
  const r = pooled ? C.rates.pooled : C.rates.oneGame;
  if (!r) return "";
  const what = pooled ? "honest players' games taken together (2 to 4 games each)" : "honest players' single games";
  return `Measured on ${thousands(r.judged)} ${what}: “unusual” or more came up ${oneIn(r.unusualOrMore)} (${r.unusualOrMore}%), `
    + `“very unusual” ${oneIn(r.veryUnusual)} (${r.veryUnusual}%).`;
}
