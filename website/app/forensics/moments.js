// Anomalies in one game, marked on the check page's move list: moves worth a second look.
// Both players are treated exactly the same. Book moves, forced moves and moves still waiting
// for the engine are never anomalies, and we don't look for only moves in moves 1-12
// (memorised theory).
//
//   only     one move kept the balance: the next best was at least 15 win-chance points worse
//            (always over 150 cp), the move wasn't obvious (a recapture, one of two legal moves,
//            out of check with three or fewer choices) and the game wasn't decided. Found or missed.
//   freeze   a think of at least 45 s that is also long for this player (at least 4 times
//            their usual time). Only in games with clocks.
//   shift    the telling moves of a sudden lasting improvement: the change point from
//            score.js, which must first pass a permutation test (p < 0.01).
//
// Plateaus (six or more of a player's own moves in a row, each taking 3 to 8 seconds) are
// marked on the clock track. They aren't anomalies: plenty of people play at a steady pace.
//
// None of these says why a move was played; they only mark places to look.

import { telling } from "./moves.js";

export const FREEZE_SECONDS = 45;
export const PLATEAU = { min: 3, max: 8, moves: 6 };
export const KINDS = { only: "Only move", freeze: "Freeze", shift: "Shift" };
const ORDER = ["only", "freeze", "shift"];

// stats: moveStats() for the game; assess: { w, b } from assessPlayer() (either may be missing).
// Returns {
//   byPly:    Map(ply -> kinds, in ORDER),
//   windows:  [{ color, fromMove, toMove, fromPly, toPly, plies, n, top, expTop, before, after, p, pause }],
//             (expTop: the top-move share a typical player of this rating would get on the
//             same moves, from the per-move model; null without one)
//   plateaus: [{ color, fromPly, toPly, plies }],
//   stops:    plies where playback slows and Shift+arrow jumps to (only and freeze moves, and
//             the first move of each shift window), in order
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

// The top-move share a typical player would get on `moves`, from the assessment's per-move
// chances; null without them.
function expectedTop(a, moves) {
  if (!a.perMove || !moves.length) return null;
  const at = new Map(a.perMove.map((m) => [m.ply, m.top]));
  const ps = moves.map((s) => at.get(s.ply)).filter((p) => p !== undefined);
  return ps.length === moves.length ? ps.reduce((x, y) => x + y, 0) / ps.length : null;
}

// Runs of at least PLATEAU.moves own moves in a row, each taking PLATEAU.min to PLATEAU.max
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

// The nearest stop before or after `ply` (never `ply` itself), or null.
export function stopBefore(stops, ply) {
  for (let i = stops.length - 1; i >= 0; i--) if (stops[i] < ply) return stops[i];
  return null;
}
export function stopAfter(stops, ply) {
  for (const s of stops) if (s > ply) return s;
  return null;
}
