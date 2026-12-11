// What's normal for a rating.
//
// FishFryer starts from rough estimates (PRIORS below) and refines them with every game
// analysed on this computer, by time class and 200-point rating band. The estimates are
// deliberately modest guesses, not measured data: they carry the weight of only a handful
// of games, so real analysed games soon outweigh them. Accounts chess.com has closed are
// never learned from.

// rating, average centipawn loss, share of engine top moves, share of only moves found.
// Measured on "telling" moves only: after the book, with a choice, not yet decided.
export const PRIORS = [
  [600, 130, 0.28, 0.30],
  [1000, 100, 0.33, 0.38],
  [1400, 75, 0.38, 0.46],
  [1800, 55, 0.43, 0.54],
  [2200, 38, 0.48, 0.62],
  [2600, 27, 0.53, 0.70],
  [3000, 20, 0.57, 0.76],
];

// How many moves (or only-move positions) the estimates count as.
export const PRIOR_MOVES = 200;
export const PRIOR_ONLY = 40;

export function prior(rating) {
  const r = Math.max(PRIORS[0][0], Math.min(PRIORS[PRIORS.length - 1][0], Number(rating) || 1200));
  for (let i = 1; i < PRIORS.length; i++) {
    const [r1, l1, t1, o1] = PRIORS[i - 1];
    const [r2, l2, t2, o2] = PRIORS[i];
    if (r <= r2) {
      const f = (r - r1) / (r2 - r1);
      return { loss: l1 + f * (l2 - l1), top: t1 + f * (t2 - t1), only: o1 + f * (o2 - o1) };
    }
  }
  const [, l, t, o] = PRIORS[PRIORS.length - 1];
  return { loss: l, top: t, only: o };
}

export function bucketOf(timeClass, rating) {
  const band = Math.floor((Number(rating) || 1200) / 200) * 200;
  return `${timeClass || "any"}|${band}`;
}

// One player's game, reduced to sums: moves, total loss, top moves, only moves faced/found.
export function sampleOf(telling, timeClass, rating) {
  return {
    b: bucketOf(timeClass, rating),
    n: telling.length,
    loss: Math.round(telling.reduce((a, s) => a + s.loss, 0)),
    top: telling.filter((s) => s.rank === 1).length,
    ot: telling.filter((s) => s.onlyMove && !s.obvious).length,
    of: telling.filter((s) => s.onlyMove && !s.obvious && s.rank === 1).length,
  };
}

const gameOf = (key) => key.slice(0, key.lastIndexOf("|"));

// samples: { "<game id>|<color>": sample }. excludeGame: a game id whose players are both
// left out (the game being judged).
export function expected(samples, timeClass, rating, excludeGame = null) {
  const b = bucketOf(timeClass, rating);
  const sum = { games: 0, n: 0, loss: 0, top: 0, ot: 0, of: 0 };
  for (const [key, s] of Object.entries(samples || {})) {
    if (!s || s.b !== b || (excludeGame !== null && gameOf(key) === excludeGame)) continue;
    sum.games++;
    sum.n += s.n;
    sum.loss += s.loss;
    sum.top += s.top;
    sum.ot += s.ot;
    sum.of += s.of;
  }
  const p = prior(rating);
  return {
    loss: (p.loss * PRIOR_MOVES + sum.loss) / (PRIOR_MOVES + sum.n),
    top: (p.top * PRIOR_MOVES + sum.top) / (PRIOR_MOVES + sum.n),
    only: (p.only * PRIOR_ONLY + sum.of) / (PRIOR_ONLY + sum.ot),
    games: sum.games,
  };
}

// Keeps the newest `max` samples.
export function addSample(samples, key, sample, max = 4000) {
  const out = { ...(samples || {}) };
  delete out[key];
  out[key] = sample;
  const keys = Object.keys(out);
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) delete out[k];
  return out;
}
