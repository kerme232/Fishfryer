// Anomalies in one game, for the Replay Theater: moves worth a second look. Both players get
// exactly the same treatment. Book moves, forced moves and moves still waiting for the
// engine are never anomalies; only moves are not looked for in moves 1–12 (memorised theory).
//
//   only     only one move kept the balance: the next best was at least 15 win-chance points
//            worse (which always means more than 150 cp), it wasn't an obvious move (a
//            recapture, one of two legal moves, getting out of check with three or fewer
//            choices), and the position wasn't already decided. Found or missed.
//   freeze   a think of at least 45 s that is also long for this player (at least 4 times
//            their usual time). Games with clocks only.
//   shift    the telling moves of a sudden lasting improvement: the change point found in
//            score.js, which has to pass a permutation test (p < 0.01) first.
//
// Plateaus, runs of six or more of a player's own moves that each took 3 to 8 seconds, are
// marked on the clock track. They are not anomalies: plenty of people play at a steady pace.
//
// None of these says why a move was played. They are places to look, not findings.

import { telling } from "./moves.js";

export const FREEZE_SECONDS = 45;
export const PLATEAU = { min: 3, max: 8, moves: 6 };
export const KINDS = { only: "ONLY", freeze: "FREEZE", shift: "SHIFT" };
const ORDER = ["only", "freeze", "shift"];

// stats: moveStats() for the game; assess: { w, b } from assessPlayer() (either may be missing).
// Returns {
//   byPly:    Map(ply -> kinds, in ORDER),
//   windows:  [{ color, fromMove, toMove, fromPly, toPly, plies, n, top, expTop, before, after, p, pause }],
//             (expTop: the share of top moves a typical player of this rating would play on
//             those same moves, when there's a per-move model; else null)
//   plateaus: [{ color, fromPly, toPly, plies }],
//   stops:    plies where playback slows and Shift+arrow lands: only and freeze moves, and the
//             first move of each shift window, in order
// }
export function anomalies(stats, assess) {
  const byPly = new Map();
  const add = (ply, kind) => {
    const kinds = byPly.get(ply) || [];
    if (!kinds.includes(kind)) kinds.push(kind);
    kinds.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    byPly.set(ply, kinds);
  };
  const windows = [];
  const plateaus = [];
  const stops = new Set();

  for (const color of ["w", "b"]) {
    const a = assess && assess[color];
    if (!a) continue;

    const shift = (a.patterns || []).find((p) => p.id === "shift" || p.id === "pause-then-shift");
    if (shift) {
      const inside = telling(stats, color).filter((s) => s.moveNumber >= shift.fromMove);
      if (inside.length) {
        const last = inside[inside.length - 1];
        windows.push({
          color,
          fromMove: shift.fromMove,
          toMove: last.moveNumber,
          fromPly: inside[0].ply,
          toPly: last.ply,
          plies: inside.map((s) => s.ply),
          n: inside.length,
          top: inside.filter((s) => s.rank === 1).length,
          expTop: expectedTop(a, inside),
          before: shift.before,
          after: shift.after,
          p: shift.p,
          pause: shift.id === "pause-then-shift",
        });
        for (const s of inside) add(s.ply, "shift");
        stops.add(inside[0].ply);
      }
    }

    const limit = a.timing ? Math.max(FREEZE_SECONDS, a.timing.limit) : null;
    for (const s of stats) {
      if (s.color !== color || s.pending || s.book || s.forced) continue;
      if (!s.opening && s.contested && s.onlyMove && !s.obvious) {
        add(s.ply, "only");
        stops.add(s.ply);
      }
      if (limit !== null && s.spent !== null && !s.first && s.spent >= limit) {
        add(s.ply, "freeze");
        stops.add(s.ply);
      }
    }

    if (a.timing) plateaus.push(...plateausOf(stats, color));
  }

  return {
    byPly,
    windows,
    plateaus: plateaus.sort((x, y) => x.fromPly - y.fromPly),
    stops: [...stops].sort((x, y) => x - y),
  };
}

// The share of top moves a typical player would play on `moves`, from the assessment's
// per-move chances, or null without them.
function expectedTop(a, moves) {
  if (!a.perMove || !moves.length) return null;
  const at = new Map(a.perMove.map((m) => [m.ply, m.top]));
  const ps = moves.map((s) => at.get(s.ply)).filter((p) => p !== undefined);
  return ps.length === moves.length ? ps.reduce((x, y) => x + y, 0) / ps.length : null;
}

// Runs of at least PLATEAU.moves consecutive own moves, each taking PLATEAU.min to PLATEAU.max
// seconds. The first move and book moves break a run.
export function plateausOf(stats, color) {
  const out = [];
  let run = [];
  const close = () => {
    if (run.length >= PLATEAU.moves) out.push({ color, fromPly: run[0].ply, toPly: run[run.length - 1].ply, plies: run.map((s) => s.ply) });
    run = [];
  };
  for (const s of stats) {
    if (s.color !== color) continue;
    const steady = !s.first && !s.book && s.spent !== null && s.spent >= PLATEAU.min && s.spent <= PLATEAU.max;
    if (steady) run.push(s);
    else close();
  }
  close();
  return out;
}

// The stop before / after `ply` (exclusive), or null.
export function stopBefore(stops, ply) {
  for (let i = stops.length - 1; i >= 0; i--) if (stops[i] < ply) return stops[i];
  return null;
}
export function stopAfter(stops, ply) {
  for (const s of stops) if (s > ply) return s;
  return null;
}
