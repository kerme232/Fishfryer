// How likely a human of a given rating is to play the engine's first choice in a position.
// One "typical at this rating" number treats every move alike, yet a game full of recaptures
// and obvious replies gives anyone a high top-move share, and a sharp game a low one. So each
// telling move gets its own chance from the player's rating and the position: how much better
// the best move is than the second and third (win-chance points), how many legal moves there
// are, whether the move is obvious (a recapture, few ways out of check), whether the best
// move takes a piece, how decided the game is, the time left on the clock and how far into
// the game it is.
//
// The chance comes from a logistic model fitted per time class on honest players' games
// (tools/calibrate/fit.js; coefficients in forensics/calibration.js). A second logistic model
// gives the chance of one of the engine's first three choices (TOP_LINES), which still
// catches a weaker engine or a player who picks the engine's second choice. A log-linear
// model gives the centipawns a typical player loses on the move: little in a quiet position,
// a lot more when only one move is good. All three use the same features.
//
// Summed over a game, the chances give the expected number of top moves, and chance alone
// spreads that by the sum of p(1 − p): a hard move found counts for a lot, an obvious one for
// little. Summed over the only-move positions or the turning points (forensics/moves.js,
// TURNING), they give the expected number of each that a typical player finds.

export const FEATURES = [
  "intercept", "rating", "gap2", "gap3", "rating x gap2", "sharp", "legal", "obvious",
  "capture", "decided", "clock", "no clock", "time trouble", "move number", "turning point",
];

// Seconds on the clock at the start (3+2: 180). Daily games have none.
export function baseSeconds(game) {
  const tc = game && game.timeControl;
  return tc && tc.kind === "live" && tc.base > 0 ? tc.base : null;
}

const LN9 = Math.log(9); // a gap of 8 win-chance points: the best move is clearly better

// s: one move from moveStats.
export function featuresOf(s, rating, base) {
  const r = (rating - 1200) / 400;
  const g2 = Math.log1p(Math.max(0, s.winGap ?? 0));
  const g3 = s.winGap3 === null || s.winGap3 === undefined ? g2 : Math.log1p(Math.max(0, s.winGap3));
  const known = !!base && s.clockBefore !== null && s.clockBefore !== undefined;
  const share = known ? Math.min(1, Math.max(0, s.clockBefore / base)) : 0;
  return [
    1,
    r,
    g2,
    g3,
    r * g2,
    Math.max(0, g2 - LN9),
    Math.log(Math.max(2, s.legal || 2)),
    s.obvious ? 1 : 0,
    s.bestCapture ? 1 : 0,
    s.winBefore === null || s.winBefore === undefined ? 0 : Math.abs(s.winBefore - 50) / 50,
    share,
    known ? 0 : 1,
    known ? Math.max(0, 0.1 - share) * 10 : 0,
    Math.log(Math.max(1, s.moveNumber || 1)),
    s.turning ? 1 : 0,
  ];
}

export function chanceOf(x, coef) {
  let z = 0;
  for (let i = 0; i < x.length; i++) z += coef[i] * x[i];
  return 1 / (1 + Math.exp(-z));
}

export const expectedOf = (x, coef) => {
  let z = 0;
  for (let i = 0; i < x.length; i++) z += coef[i] * x[i];
  return Math.exp(Math.min(z, 12));
};

// The model's coefficients for this time class: { top, top3, loss } (top3 may be null).
// null if it has none, or they were fitted on other features.
function coefFor(model, game) {
  const m = model && model.moves;
  if (!m || m.features !== FEATURES.length || !game) return null;
  const top = m.top && m.top[game.timeClass];
  const loss = m.loss && m.loss[game.timeClass];
  const top3 = (m.top3 && m.top3[game.timeClass]) || null;
  return top && loss ? { top, top3, loss } : null;
}

// For each of `moves`: the chance a typical player of this rating plays the engine's first
// choice (top) or one of its first three (top3, null if the model has none), and the
// centipawns they'd usually lose (loss). Null when the model has nothing for this time
// class; then the single typical values for the rating are used instead.
export function moveExpectations(moves, rating, game, model) {
  const coef = coefFor(model, game);
  if (!coef || !rating) return null;
  const base = baseSeconds(game);
  return moves.map((s) => {
    const x = featuresOf(s, rating, base);
    return { top: chanceOf(x, coef.top), top3: coef.top3 ? chanceOf(x, coef.top3) : null, loss: expectedOf(x, coef.loss) };
  });
}
