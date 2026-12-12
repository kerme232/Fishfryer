// Engine scores as plain numbers.
//
// A score is { cp } or { mate }, from White's point of view. Mates become very large
// centipawn values. Losses and gaps are measured on scores clamped to ±1000, so one
// blunder in a won position doesn't swamp a whole game.

export const MATE = 100000;
export const CLAMP = 1000;

export function cpOf(score) {
  if (!score) return 0;
  if (typeof score.mate === "number") {
    if (score.mate === 0) return 0;
    return score.mate > 0 ? MATE - score.mate : -MATE - score.mate;
  }
  return Number(score.cp) || 0;
}

export const clamp = (cp) => Math.max(-CLAMP, Math.min(CLAMP, cp));

// Chance of winning (0 to 100) from a centipawn score, on the curve Lichess fitted to its games.
export function winPercent(cp) {
  const c = clamp(cp);
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

// "+0.35", "−1.20", "#3", "−#2" from White's point of view.
export function formatEval(score) {
  if (!score) return "";
  if (typeof score.mate === "number") return score.mate === 0 ? "#" : `${score.mate < 0 ? "−" : ""}#${Math.abs(score.mate)}`;
  const v = (Number(score.cp) || 0) / 100;
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`;
}
