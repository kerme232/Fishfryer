// What's typical for a rating, by time class: average loss, share of engine top moves and
// share of only moves found, on "telling" moves only (after the book, with a choice, not
// yet decided).
//
// The values are measured: forensics/calibration.js, written by tools/calibrate/fit.js
// from games of randomly chosen chess.com players (docs/calibration.md). They stay fixed:
// FishFryer doesn't adjust them with the games analysed on this computer, because those
// aren't a random sample (they're the games of players someone wanted to look at).

import { CALIBRATION } from "./calibration.js";

// The table for a time class. Time classes without one of their own use rapid's.
export function curveFor(timeClass, curves = CALIBRATION.curves) {
  return curves[timeClass] || curves.rapid || Object.values(curves)[0];
}

// Typical values at a rating, read off the table (straight lines between its rows; ratings
// beyond either end get the end's values).
export function typical(timeClass, rating, curves = CALIBRATION.curves) {
  const table = curveFor(timeClass, curves);
  const r = Math.max(table[0][0], Math.min(table[table.length - 1][0], Number(rating) || 1200));
  for (let i = 1; i < table.length; i++) {
    const [r1, l1, t1, o1] = table[i - 1];
    const [r2, l2, t2, o2] = table[i];
    if (r <= r2) {
      const f = (r - r1) / (r2 - r1);
      return { loss: l1 + f * (l2 - l1), top: t1 + f * (t2 - t1), only: o1 + f * (o2 - o1) };
    }
  }
  const [, l, t, o] = table[table.length - 1];
  return { loss: l, top: t, only: o };
}
