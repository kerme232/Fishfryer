// What's typical at a rating, per time class: average loss, top-move share and share of only
// moves found, on "telling" moves only (after the book, with a real choice, not yet decided).
//
// Measured on games of randomly chosen chess.com players (forensics/calibration.js, written
// by tools/calibrate/fit.js; see docs/calibration.md). The values stay fixed. Games analysed
// on this computer aren't a random sample (someone wanted to look at those players), so we
// don't learn from them.

import { CALIBRATION } from "./calibration.js";

// The table for a time class, or rapid's if it has none of its own.
export function curveFor(timeClass, curves = CALIBRATION.curves) {
  return curves[timeClass] || curves.rapid || Object.values(curves)[0];
}

// Typical values at a rating, read off the table: a straight line between rows, and the
// end row's values for ratings past either end.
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
