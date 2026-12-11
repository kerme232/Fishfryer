// Keeps the per-player game summaries that refine the rating baselines, in
// chrome.storage.local. Players whose accounts chess.com has closed (as far as the ban
// tracker has seen) are never learned from, and their games drop out again if the
// tracker finds them closed later.

import { addSample, sampleOf } from "../forensics/baseline.js";
import { telling } from "../forensics/moves.js";
import { MIN_MOVES } from "../forensics/score.js";

const isClosed = (status) => !!status && (status.s === "fair_play" || status.s === "closed");

// Bumped whenever what counts as a telling move changes, so sums from the old rule are
// dropped instead of mixed in. 2: moves 1–12 never count.
export const BASELINE_VERSION = 3; // 3: the full-size engine at depth 16 and more

async function stored() {
  const { baseline, statusCache = {} } = await chrome.storage.local.get(["baseline", "statusCache"]);
  const current = baseline && baseline.v === BASELINE_VERSION;
  return { samples: (current && baseline.samples) || {}, statusCache };
}

export async function loadSamples() {
  const { samples, statusCache } = await stored();
  return Object.fromEntries(Object.entries(samples).filter(([, s]) => !(s && s.u && isClosed(statusCache[s.u]))));
}

// Adds both players of a fully analysed game. Returns the updated samples.
export async function learnFrom(game, stats) {
  let { samples, statusCache } = await stored();
  for (const color of ["w", "b"]) {
    const side = color === "w" ? game.white : game.black;
    const user = String(side.name).toLowerCase();
    if (isClosed(statusCache[user])) continue;
    const tell = telling(stats, color);
    if (tell.length < MIN_MOVES || !side.rating) continue;
    samples = addSample(samples, `${game.id}|${color}`, { ...sampleOf(tell, game.timeClass, side.rating), u: user });
  }
  await chrome.storage.local.set({ baseline: { v: BASELINE_VERSION, samples } });
  return loadSamples();
}
