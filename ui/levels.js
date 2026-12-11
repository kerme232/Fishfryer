// The square level tags shared by the Replay Theater and the toolbar popup. They describe
// how one player's numbers compare with their rating; they are not verdicts.

import { MIN_MOVES, STRONG_RATING } from "../forensics/score.js";

export const LEVEL_TAG = {
  typical: ["TYPICAL", "lvl-typical"],
  unusual: ["UNUSUAL", "lvl-unusual"],
  "very-unusual": ["V.UNUSUAL", "lvl-very-unusual"],
  "not-enough": ["FEW MOVES", "lvl-none"],
  "no-rating": ["NO RATING", "lvl-none"],
  strong: ["N/A 2100+", "lvl-none"],
  titled: ["N/A TITLED", "lvl-none"],
};

export const LEVEL_TITLE = {
  typical: "Typical for this rating",
  unusual: "Unusual for this rating: 2 or more standard deviations from typical",
  "very-unusual": "Very unusual for this rating: 3 or more standard deviations from typical",
  "not-enough": `Fewer than ${MIN_MOVES} telling moves: nothing to say`,
  "no-rating": "No rating to compare with",
  strong: `Not judged: players rated ${STRONG_RATING} or more legitimately play engine-like chess`,
  titled: "Not judged: titled players legitimately play engine-like chess",
};

// <span class="tag lvl-…">LABEL</span>, with the meaning (and z, when given) as its tooltip.
export function levelTag(level, z = null) {
  const [text, cls] = LEVEL_TAG[level] || ["–", "lvl-none"];
  const n = document.createElement("span");
  n.className = `tag ${cls}`;
  n.textContent = text;
  n.title = `${LEVEL_TITLE[level] || ""}${z !== null && z !== undefined ? ` (z ${z.toFixed(1)})` : ""}`;
  return n;
}
