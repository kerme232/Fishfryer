// Plain-language notes about where the typical values come from and how often the levels
// come up for honest players: read from forensics/calibration.js, so they always match the
// numbers in use.

import { CALIBRATION } from "../forensics/calibration.js";
import { rarity } from "../forensics/score.js";
import { rarityText } from "./forensic-text.js";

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
  return `${base}, analysed by Stockfish 19 at depth ${C.depth}.${byPosition() && own ? " Each move is compared with how often players of this rating find the engine's move in positions like it." : ""}`;
}

// Whether the typical values come from each position (the per-move model) or from the rating
// alone.
export const byPosition = () => !!(C.moves && C.moves.top && Object.keys(C.moves.top).length);

// What a player's numbers are compared with, for help texts.
export function basisText() {
  return byPosition()
    ? "what a typical player of their rating does in the same positions (finding a hard move counts for more than playing an obvious one)"
    : "what's typical at their rating and time control";
}

// How much engine use shows: honest players' games with a share of their moves swapped for
// the engine's first choice, as measured.
export function engineShareText() {
  const e = C.measured && C.rates && C.rates.engineShare;
  const at = (k, part) => e && e[k] && e[k][part] && e[k][part].unusualOrMore;
  if (![at("20%", "oneGame"), at("20%", "pooled"), at("50%", "oneGame"), at("50%", "pooled")].every((x) => typeof x === "number")) return "";
  const p = (x) => `${Math.round(x)}%`;
  return `Occasional engine use is hard to see: in honest games with some moves swapped for the engine's, 20% of moves came out “unusual” or more in ${p(at("20%", "oneGame"))} of single games `
    + `and ${p(at("20%", "pooled"))} of players' games taken together; half the moves in ${p(at("50%", "oneGame"))} and ${p(at("50%", "pooled"))}.`;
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

// How often an ordinary player's game (or games taken together) comes out at each level: the
// measured rates once the calibration has them, otherwise what the bell curve the levels are
// built on says (z 2 and z 3), marked as a rough estimate. Never a made-up figure.
export function levelRatesText(pooled = false) {
  const measured = honestRatesText(pooled);
  if (measured) return measured;
  return `By the bell curve the levels are built on, about ${rarityText(rarity(2))} ordinary players' ${pooled ? "sets of games" : "games"} come out “unusual” or more, `
    + `and about ${rarityText(rarity(3))} “very unusual”: a rough estimate until the typical values are measured.`;
}
