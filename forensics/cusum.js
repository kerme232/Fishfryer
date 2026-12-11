// CUSUM change-point test: did a player's move quality shift partway through a game?
//
// For a series x1…xn (here: centipawns lost per move), the cumulative sum of deviations
// from the mean, C(k) = Σ_{i≤k} (x_i − mean), drifts away from zero and turns back where
// the level of the series changes. The split k with the largest |C(k)| is the most likely
// change point. To tell a real shift from chance, the same statistic is computed on
// shuffled copies of the series: if few shuffles produce a swing as large, the change is
// unlikely to be luck (a permutation test, so no assumption about how losses are spread).

// Small seeded generator, so the same game always gets the same answer.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedOf(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// Largest |C(k)| over splits that leave at least minSegment values on each side.
function swing(xs, m, minSegment) {
  let c = 0;
  let best = -1;
  let at = -1;
  for (let k = 1; k < xs.length; k++) {
    c += xs[k - 1] - m;
    if (k >= minSegment && k <= xs.length - minSegment && Math.abs(c) > best) {
      best = Math.abs(c);
      at = k;
    }
  }
  return { best, at };
}

// Returns { at, before, after, p } (at = how many values come before the change), or null
// when the series is too short. p is the share of shuffles with a swing at least as large.
export function changePoint(xs, { minSegment = 6, permutations = 999, seed = 1 } = {}) {
  const n = xs.length;
  if (n < 2 * minSegment) return null;
  const m = mean(xs);
  const observed = swing(xs, m, minSegment);
  if (observed.at < 0) return null;

  const rnd = mulberry32(seed);
  const copy = xs.slice();
  let asLarge = 0;
  for (let p = 0; p < permutations; p++) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    if (swing(copy, m, minSegment).best >= observed.best - 1e-9) asLarge++;
  }
  return {
    at: observed.at,
    before: mean(xs.slice(0, observed.at)),
    after: mean(xs.slice(observed.at)),
    p: (asLarge + 1) / (permutations + 1),
  };
}
