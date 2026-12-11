// The moments worth slowing down for when replaying one player's game. Only that player's
// own moves count, and only moves that say something: never book moves, forced moves, or
// moves still waiting for the engine.
//
//   only-found    only one move kept the balance (not an obvious one) and it was played
//   only-missed   the same, and something else was played
//   long-think    far longer than the player's usual time (live games)
//   shift         the first move of a sudden lasting improvement (see score.js)
//
// Both kinds of only-move are shown: missing them is as much a part of the picture as
// finding them.

export const KINDS = {
  "only-found": "Only move found",
  "only-missed": "Only move missed",
  "long-think": "Long think",
  shift: "The play changes here",
};

// stats: moveStats() for the game; a: assessPlayer() for this player in it.
// Returns Map(ply -> [{ kind, title }]) in move order.
export function keyMoments(stats, color, a) {
  const out = new Map();
  const add = (ply, kind) => {
    if (!out.has(ply)) out.set(ply, []);
    out.get(ply).push({ kind, title: KINDS[kind] });
  };
  const limit = a.timing ? a.timing.limit : null;
  const shift = a.patterns.find((p) => p.id === "shift" || p.id === "pause-then-shift");
  let shiftDone = false;
  for (const s of stats) {
    if (s.color !== color || s.pending || s.book || s.forced) continue;
    if (shift && !shiftDone && s.moveNumber === shift.fromMove) {
      add(s.ply, "shift");
      shiftDone = true;
    }
    if (s.contested && s.onlyMove && !s.obvious) add(s.ply, s.rank === 1 ? "only-found" : "only-missed");
    if (limit !== null && s.spent !== null && !s.first && s.spent >= limit) add(s.ply, "long-think");
  }
  return out;
}
