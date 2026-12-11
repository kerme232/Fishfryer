// How likely a human of a given rating is to play the engine's first choice in a given
// position. A single number for "typical at this rating" treats every move alike, but a game
// full of recaptures and obvious replies gives anyone a high share of top moves, and a
// sharp game a low one. So each telling move gets its own chance, from the position:
//
//   how much better the best move is than the second and the third (win-chance points),
//   how many legal moves there are, whether the move is obvious (a recapture, few ways out
//   of check), whether the best move takes a piece, how decided the game is, how much time
//   was left on the clock and how far into the game it is,
//
// and from the player's rating. A logistic model, fitted per time class on honest players'
// games (tools/calibrate/fit.js, coefficients in forensics/calibration.js). The centipawns a
// typical player of that rating loses on the move come from the same features (a log-linear
// model): a quiet position costs little, one with a single good move a lot more.
//
// A player's expected number of top moves in a game is then the sum of these chances, and
// chance alone spreads it by the sum of p(1 − p): finding a hard move counts for a lot,
// playing an obvious one for little. The same chances, on the positions with only one good
// move, give the expected number of only moves found, and on the turning points (see
// forensics/moves.js, TURNING) the expected number of turning points found. A second logistic
// model on the same features gives the chance of playing one of the engine's first three
// choices (TOP_LINES), which a weaker engine or a player picking the engine's second choice
// still does.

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

// The model's coefficients for this time class, if it has them and they were fitted on the
// same features: { top, top3, loss } (top3 may be null) or null.
function coefFor(model, game) {
  const m = model && model.moves;
  if (!m || m.features !== FEATURES.length || !game) return null;
  const top = m.top && m.top[game.timeClass];
  const loss = m.loss && m.loss[game.timeClass];
  const top3 = (m.top3 && m.top3[game.timeClass]) || null;
  return top && loss ? { top, top3, loss } : null;
}

// For each of `moves`: the chance a typical player of this rating plays the engine's first
// choice (top), one of its first three (top3, null if the model has none) and the centipawns
// they'd typically lose (loss). Null when the model has nothing for this time class: then the
// single typical values for the rating are used.
export function moveExpectations(moves, rating, game, model) {
  const coef = coefFor(model, game);
  if (!coef || !rating) return null;
  const base = baseSeconds(game);
  return moves.map((s) => {
    const x = featuresOf(s, rating, base);
    return { top: chanceOf(x, coef.top), top3: coef.top3 ? chanceOf(x, coef.top3) : null, loss: expectedOf(x, coef.loss) };
  });
}
