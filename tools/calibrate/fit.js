// Calibration, step 4: measure what's typical, how far honest players stray from it, and
// how often FishFryer's levels and patterns fire on honest players and on players chess.com
// closed for fair-play violations.
//
//   node tools/calibrate/fit.js <data folder> [depth=16] [--write]
//
// Reads games.jsonl, closed.jsonl, statuses.json and analysis-d<depth>/ from the data folder.
// Every player-game goes through FishFryer's own code (moveStats, telling, assessPlayer,
// assessAcross): only the model's numbers come from here.
//
// Honest sample: both players of every collected game, unless chess.com has closed the
// account (for any reason) or it has a title. Some cheaters chess.com hasn't caught are
// surely in it, so the false-alarm rates below are, if anything, too high.
//
// False alarms are measured by 5-fold cross-validation: the model is fitted on the players
// of four fifths of the owners and tried on the rest, so no game is judged by numbers it
// helped make.
//
// --write: forensics/calibration.js (the model) and tools/calibrate/results.json (counts and
// rates only, no usernames or game links).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseGame } from "../../forensics/pgn.js";
import { moveStats, telling } from "../../forensics/moves.js";
import { bookInfo } from "../../forensics/book.js";
import { assessPlayer, assessAcross, signalsOf, combine, expectationsOf, STRONG_RATING, MIN_MOVES } from "../../forensics/score.js";
import { typical } from "../../forensics/baseline.js";
import { FEATURES, featuresOf, baseSeconds, chanceOf, expectedOf } from "../../forensics/movemodel.js";
import { fitLogistic, fitLogLinear, logLoss } from "./logit.js";
import { seedOf, mulberry32 } from "../../forensics/cusum.js";
import { idOf, readJsonl } from "./data.js";

const args = process.argv.slice(2);
const write = args.includes("--write");
const [dir, depthArg = "16"] = args.filter((a) => !a.startsWith("--"));
if (!dir) throw new Error("usage: fit.js <data folder> [depth] [--write]");
const depth = Number(depthArg);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const KNOTS = [200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200];
const BANDWIDTH = 200; // rating points: how far the smoothing for one table row reaches
const FOLDS = 5;
const FAIR_PLAY = "closed:fair_play_violations";
const NOT_JUDGED = new Set(["no-rating", "titled", "strong", "not-enough"]);

// ---- loading ---------------------------------------------------------------------------------------

const statuses = fs.existsSync(path.join(dir, "statuses.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "statuses.json"), "utf8")) : null;
if (!statuses) console.warn("No statuses.json yet: every player counts as honest (preliminary run).");

async function loadRows() {
  const recs = [
    ...readJsonl(path.join(dir, "games.jsonl")).map((r) => ({ ...r, set: "sample" })),
    ...readJsonl(path.join(dir, "closed.jsonl")).map((r) => ({ ...r, set: "closed" })),
  ];
  const rows = [];
  const seen = new Set();
  let missing = 0;
  for (const rec of recs) {
    const tag = `${rec.set}|${rec.url}`;
    if (seen.has(tag)) continue;
    seen.add(tag);
    const file = path.join(dir, `analysis-d${depth}`, `${idOf(rec.url)}.json`);
    if (!fs.existsSync(file)) {
      missing++;
      continue;
    }
    const res = JSON.parse(fs.readFileSync(file, "utf8"));
    if (res.error) continue;
    let game;
    try {
      game = parseGame(rec.game);
    } catch {
      continue;
    }
    if (!res.positions || res.positions.length < game.plies.length + 1 || res.positions.some((p) => !p)) continue;
    const book = await bookInfo(game).catch(() => ({ plies: 0 }));
    const stats = moveStats(game, res.positions, { bookPlies: book.plies });
    for (const color of ["w", "b"]) {
      const side = color === "w" ? game.white : game.black;
      const user = String(side.name).toLowerCase();
      const isOwner = user === rec.owner;
      if (rec.set === "closed" && !isOwner) continue; // opponents of closed accounts: status unknown
      const st = statuses ? statuses[user] : { s: "", t: "" };
      const title = st && st.t ? st.t : "";
      const key = `${game.id}|${color}`;
      const base = assessPlayer({ stats, color, game, key, titles: title ? { [user]: title } : {} });
      let group;
      if (!st) group = "unknown";
      else if (st.s === FAIR_PLAY) group = "fair-play";
      else if (st.s.startsWith("closed") || st.s === "missing" || title) group = "excluded";
      else group = rec.set === "sample" ? "honest" : "excluded";
      rows.push({
        group, set: rec.set, owner: rec.owner, isOwner, user, tc: game.timeClass, rating: side.rating, key,
        fold: seedOf(rec.owner) % FOLDS,
        stats, color, game, title,
        totals: base.totals,
        judged: !NOT_JUDGED.has(base.level),
        level0: base.level,
        patterns: base.patterns.map((p) => p.id),
        setAside: base.setAside.length,
        losses: telling(stats, color).map((s) => s.loss),
      });
    }
  }
  if (missing) console.warn(`${missing} games not analysed at depth ${depth} yet.`);
  return rows;
}

// ---- small statistics ----------------------------------------------------------------------------

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : NaN);

// Weighted least squares y = a + b x. Returns { a, b }.
function wls(pts) {
  let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const { x, y, w = 1 } of pts) {
    sw += w; sx += w * x; sy += w * y; sxx += w * x * x; sxy += w * x * y;
  }
  const d = sw * sxx - sx * sx;
  if (!sw) return { a: NaN, b: NaN };
  if (Math.abs(d) < 1e-12) return { a: sy / sw, b: 0 };
  const b = (sw * sxy - sx * sy) / d;
  return { a: (sy - b * sx) / sw, b };
}

// Local linear regression at x0 with a Gaussian kernel: the smoothed value there, and the
// total weight behind it. Too little data near x0 (less than MIN_WEIGHT): no value, so that
// the ends of the table don't extrapolate a trend from far away.
const MIN_WEIGHT = Number(process.env.MIN_WEIGHT || 300);
function localLinear(pts, x0, h) {
  const near = pts.map((p) => ({ x: p.x - x0, y: p.y, w: p.w * Math.exp(-0.5 * ((p.x - x0) / h) ** 2) })).filter((p) => p.w > 1e-9);
  const weight = sum(near.map((p) => p.w));
  return { value: weight >= MIN_WEIGHT ? wls(near).a : null, weight };
}

// Table rows without a value take the nearest row's value that has one.
function fillEnds(values) {
  const known = values.map((v, i) => (v === null || !Number.isFinite(v) ? null : i)).filter((i) => i !== null);
  if (!known.length) return values;
  return values.map((v, i) => (v !== null && Number.isFinite(v) ? v : values[known.reduce((a, b) => (Math.abs(b - i) < Math.abs(a - i) ? b : a))]));
}

// Pool-adjacent-violators: the closest non-decreasing sequence (weighted).
function isotonic(values, weights) {
  const blocks = values.map((v, i) => ({ v, w: Math.max(weights[i], 1e-9), n: 1 }));
  for (let i = 0; i < blocks.length - 1;) {
    if (blocks[i].v > blocks[i + 1].v) {
      const a = blocks[i], b = blocks[i + 1];
      blocks.splice(i, 2, { v: (a.v * a.w + b.v * b.w) / (a.w + b.w), w: a.w + b.w, n: a.n + b.n });
      if (i > 0) i--;
    } else i++;
  }
  return blocks.flatMap((b) => Array(b.n).fill(b.v));
}

function corr(pairs) {
  if (pairs.length < 3) return NaN;
  const mx = mean(pairs.map((p) => p[0])), my = mean(pairs.map((p) => p[1]));
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pairs) {
    sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

const sd = (xs) => {
  const m = mean(xs);
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
};

// ---- the fit -------------------------------------------------------------------------------------------

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

function fitCurves(rows) {
  const curves = {};
  const weights = {};
  for (const tc of [...new Set(rows.map((r) => r.tc))].sort()) {
    const mine = rows.filter((r) => r.tc === tc);
    const lossPts = mine.map((r) => ({ x: r.rating, y: r.totals.lossSum / r.totals.n, w: r.totals.n }));
    const topPts = mine.map((r) => ({ x: r.rating, y: r.totals.top / r.totals.n, w: r.totals.n }));
    const onlyPts = mine.filter((r) => r.totals.faced).map((r) => ({ x: r.rating, y: r.totals.found / r.totals.faced, w: r.totals.faced }));
    const loss = KNOTS.map((k) => localLinear(lossPts, k, BANDWIDTH));
    const top = KNOTS.map((k) => localLinear(topPts, k, BANDWIDTH));
    const only = KNOTS.map((k) => localLinear(onlyPts, k, BANDWIDTH));
    // Better players lose less, play the top move more often and find more only moves.
    if (!loss.some((p) => p.value !== null)) continue;
    const lossV = isotonic(fillEnds(loss.map((p) => p.value)).map((v) => -v), loss.map((p) => p.weight)).map((v) => -v);
    const topV = isotonic(fillEnds(top.map((p) => p.value)), top.map((p) => p.weight));
    const onlyV = isotonic(fillEnds(only.map((p) => p.value)), only.map((p) => p.weight));
    curves[tc] = KNOTS.map((k, i) => [k, round(lossV[i], 1), round(topV[i], 3), round(onlyV[i], 3)]);
    weights[tc] = KNOTS.map((k, i) => [k, Math.round(loss[i].weight), Math.round(only[i].weight)]);
  }
  return { curves, weights };
}

// ---- the per-move model ---------------------------------------------------------------------------

// A row's telling moves and the only-move positions among them.
function movesOf(r) {
  if (!r.tell) {
    r.tell = telling(r.stats, r.color);
    r.faced = r.tell.filter((s) => s.onlyMove && !s.obvious);
  }
  return r;
}

const MIN_MODEL_MOVES = Number(process.env.MIN_MODEL_MOVES || 3000);
const rnd = (xs, d = 4) => xs.map((x) => round(x, d));

// Per time class: the chance of the top move (logistic) and the expected loss (log-linear) from
// the position and the rating (forensics/movemodel.js), on honest players' telling moves.
function fitMoveModels(rows) {
  const top = {};
  const loss = {};
  for (const tc of [...new Set(rows.map((r) => r.tc))].sort()) {
    const X = [];
    const yTop = [];
    const yLoss = [];
    for (const r of rows) {
      if (r.tc !== tc) continue;
      movesOf(r);
      const base = baseSeconds(r.game);
      for (const s of r.tell) {
        X.push(featuresOf(s, r.rating, base));
        yTop.push(s.rank === 1 ? 1 : 0);
        yLoss.push(s.loss);
      }
    }
    if (X.length < MIN_MODEL_MOVES) continue;
    top[tc] = rnd(fitLogistic(X, yTop, { lambda: 1 }));
    loss[tc] = rnd(fitLogLinear(X, yLoss, { lambda: 1 }));
  }
  return Object.keys(top).length ? { features: FEATURES.length, top, loss } : null;
}

// A row's counts with the model's expectations for its moves, and the expected loss of each
// move (mu).
function totalsWith(r, model) {
  movesOf(r);
  const typ = typical(r.tc, r.rating, model.curves);
  const { perMove, ...e } = expectationsOf(r.tell, r.faced, r.rating, r.game, typ, model);
  return { t: { ...r.totals, ...e }, mu: perMove ? perMove.map((m) => m.loss) : r.tell.map(() => typ.loss) };
}

// Per row: relative loss deviation, top-move and only-move deviations, and their chance parts.
function deviations(rows, model) {
  return rows.map((r) => {
    const { t, mu } = totalsWith(r, model);
    const d = {
      row: r, t, mu,
      rl: (t.lossSum - t.lossExp) / t.lossExp,
      bl: t.lossExp2 / t.lossExp ** 2, // 1/n when every move expects the same loss
      dt: (t.top - t.pTop) / t.n,
      bt: t.vTop / t.n ** 2,
    };
    if (t.faced >= 3) {
      d.do = (t.found - t.pOnly) / t.faced;
      d.bo = t.vOnly / t.faced ** 2;
    }
    return d;
  });
}

// Mean product of different games' deviations of the same owner (same time class): the
// part that comes with the player.
function playerShare(devs, field) {
  const byOwner = new Map();
  for (const d of devs) {
    if (!d.row.isOwner || d[field] === undefined) continue;
    const k = `${d.row.owner}|${d.row.tc}`;
    if (!byOwner.has(k)) byOwner.set(k, []);
    byOwner.get(k).push(d[field]);
  }
  const per = [];
  for (const xs of byOwner.values()) {
    if (xs.length < 2) continue;
    const prods = [];
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) prods.push(xs[i] * xs[j]);
    per.push(mean(prods));
  }
  return { value: mean(per), owners: per.length };
}

// How far a variance part could be, erring high: the BOOT_Q quantile of its estimate over
// samples of the owners drawn with replacement. With few games the estimates are rough (and
// can come out as zero); a part guessed too small would make honest players look unusual,
// above all when several of their games are taken together.
const BOOT = 200;
const BOOT_Q = 0.8;
function upper(devs, estimate) {
  const byOwner = new Map();
  for (const d of devs) {
    if (!byOwner.has(d.row.owner)) byOwner.set(d.row.owner, []);
    byOwner.get(d.row.owner).push(d);
  }
  const owners = [...byOwner.values()];
  const rnd = mulberry32(seedOf(`boot|${devs.length}`));
  const values = [];
  for (let b = 0; b < BOOT; b++) {
    const sample = [];
    for (let i = 0; i < owners.length; i++) sample.push(...owners[Math.floor(rnd() * owners.length)]);
    const v = estimate(sample);
    if (Number.isFinite(v)) values.push(v);
  }
  values.sort((a, b) => a - b);
  return values.length ? values[Math.min(values.length - 1, Math.floor(BOOT_Q * values.length))] : NaN;
}

// positions: false fits the single typical values for the rating only (no per-move model), for
// comparison.
function fitModel(rows, { verbose = false, positions = true } = {}) {
  const usable = rows.filter((r) => r.totals.n >= MIN_MOVES);
  const fitted = fitCurves(usable);
  const { curves, weights } = fitted;
  if (!Object.keys(curves).length) throw new Error("Too few games to fit anything yet.");
  const moves = positions ? fitMoveModels(usable) : null;
  const base = { curves, moves };
  const devs = deviations(usable, base);

  // Loss: E[rl²] = lossMove² · Σμ²/(Σμ)² + (lossGame² + lossPlayer²). The move-to-move part
  // is measured inside games: each move's loss against its expected value μ, scaled by how
  // the whole game went (so a good or bad day doesn't count as chance).
  const lossReg = wls(devs.map((d) => ({ x: d.bl, y: d.rl ** 2 })));
  const lossMove = (() => {
    let num = 0, den = 0;
    for (const d of devs) {
      const xs = d.row.losses;
      const n = xs.length;
      if (n < 2) continue;
      const ratio = d.t.lossSum / d.t.lossExp;
      for (let i = 0; i < n; i++) num += (xs[i] - ratio * d.mu[i]) ** 2;
      den += (sum(d.mu.map((m) => m * m)) * (n - 1)) / n;
    }
    return Math.sqrt(num / den);
  })();
  // Each part: the game-to-game part (total minus the player's) and the player's own part, both
  // erring high (upper).
  const parts = (ds, dev, chance) => {
    const total = (xs) => Math.max(0, mean(xs.map((d) => d[dev] ** 2 - chance(d))));
    const player = (xs) => Math.max(0, Math.min(total(xs), playerShare(xs, dev).value || 0));
    return { game: upper(ds, (xs) => total(xs) - player(xs)), player: upper(ds, player) };
  };
  const lossParts = parts(devs, "rl", (d) => lossMove ** 2 * d.bl);

  // Top moves: E[dt²] = Σp(1−p)/n² + (topGame² + topPlayer²). Given each move's chance, the
  // count of top moves varies by exactly Σp(1−p) by chance (topMove = 1); anything more is the
  // game or the player. (The regression slope is kept for the diagnostics.)
  const topReg = wls(devs.map((d) => ({ x: d.bt, y: d.dt ** 2 })));
  const topMove2 = 1;
  const topParts = parts(devs, "dt", (d) => topMove2 * d.bt);

  const onlyDevs = devs.filter((d) => d.do !== undefined);
  const onlyReg = wls(onlyDevs.map((d) => ({ x: d.bo, y: d.do ** 2 })));
  const onlyMove2 = 1;
  const onlyParts = parts(onlyDevs, "do", (d) => onlyMove2 * d.bo);

  const spread = {
    lossMove: round(lossMove, 3),
    lossGame: round(Math.sqrt(lossParts.game), 3),
    lossPlayer: round(Math.sqrt(lossParts.player), 3),
    topMove: round(Math.sqrt(topMove2), 3),
    topGame: round(Math.sqrt(topParts.game), 4),
    topPlayer: round(Math.sqrt(topParts.player), 4),
    onlyMove: round(Math.sqrt(onlyMove2), 3),
    onlyGame: round(Math.sqrt(onlyParts.game), 4),
    onlyPlayer: round(Math.sqrt(onlyParts.player), 4),
  };

  // How closely the three signals go together in one game.
  const zs = devs.map((d) => signalsOf(d.t, null, 1, spread));
  const pick = (id) => (s) => (s.find((x) => x.id === id) || {}).z;
  const pairs = [["loss", "top"], ["loss", "only"], ["top", "only"]].map(([a, b]) => zs.map((s) => [pick(a)(s), pick(b)(s)]).filter(([x, y]) => x !== undefined && y !== undefined));
  const cs = pairs.map(corr);
  const avgCorr = (cs, ps) => {
    const ok = cs.map((c, i) => [c, ps[i].length]).filter(([c]) => Number.isFinite(c));
    return sum(ok.map(([c, n]) => c * n)) / sum(ok.map(([, n]) => n));
  };
  const rho = round(avgCorr(cs, pairs), 3);

  // And across an owner's games.
  const partial = { curves, spread, rho, rhoGrowth: 0, moves };
  const pooled = poolOwners(usable, partial);
  const pp = [["loss", "top"], ["loss", "only"], ["top", "only"]].map(([a, b]) => pooled.map((p) => [pick(a)(p.signals), pick(b)(p.signals)]).filter(([x, y]) => x !== undefined && y !== undefined));
  const pc = pp.map(corr);
  const rhoPooled = avgCorr(pc, pp);
  const games = mean(pooled.map((p) => p.games));
  const rhoGrowth = round(Math.max(0, Math.min(0.95 - rho, (rhoPooled - rho) / (1 - 1 / games))), 3);

  const model = { curves, spread, rho, rhoGrowth, moves };
  if (verbose) {
    model.diagnostics = {
      rows: usable.length,
      lossRegression: { slope: lossReg.b, intercept: lossReg.a, withinGame: lossMove },
      topRegression: { slope: topReg.b, intercept: topReg.a },
      onlyRegression: { slope: onlyReg.b, intercept: onlyReg.a, rows: onlyDevs.length },
      playerOwners: playerShare(devs, "rl").owners,
      correlations: { lossTop: cs[0], lossOnly: cs[1], topOnly: cs[2] },
      pooledCorrelations: { lossTop: pc[0], lossOnly: pc[1], topOnly: pc[2], owners: pooled.length, games },
      zSpread: {
        loss: sd(zs.map(pick("loss")).filter((z) => z !== undefined)),
        top: sd(zs.map(pick("top")).filter((z) => z !== undefined)),
        only: sd(zs.map(pick("only")).filter((z) => z !== undefined)),
      },
    };
    model.weights = weights;
  }
  return model;
}

// Each owner's games of one time class, judged together.
function poolOwners(rows, model) {
  const groups = new Map();
  for (const r of rows) {
    if (!r.isOwner) continue;
    const k = `${r.owner}|${r.tc}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const out = [];
  for (const list of groups.values()) {
    const a = assessAcross(list.map((r) => judge(r, model)), model);
    if (a.games >= 2) out.push(a);
  }
  return out;
}

function judge(r, model) {
  return assessPlayer({ stats: r.stats, color: r.color, game: r.game, key: r.key, titles: r.title ? { [r.user]: r.title } : {}, model });
}

// ---- evaluation ------------------------------------------------------------------------------------------

// The same honest game, with a share of the player's own moves (outside the opening, not
// forced) replaced by the engine's first choice: how much engine use shows. The rest of the
// game, and the clock times, stay as they were, so this is only an approximation.
export const ENGINE_SHARES = [0.2, 0.5, 0.8, 1];
// agree: how often the swapped-in move is Stockfish's first choice at the calibration depth.
// Below 1 it stands for a weaker engine or setting (many cheating tools run a lower depth),
// whose other choices are taken as Stockfish's second best.
function withEngine(r, share, agree = 1) {
  const rnd = mulberry32(seedOf(`${r.key}|${share}|${agree}`));
  const stats = r.stats.map((s) => {
    if (s.color !== r.color || s.pending || s.opening || s.forced || s.loss === null || rnd() >= share) return s;
    if (agree < 1 && rnd() >= agree && s.gap !== null) return { ...s, rank: 2, loss: Math.max(0, s.gap), winLoss: Math.max(0, s.winGap), missedMate: false };
    return { ...s, rank: 1, loss: 0, winLoss: 0, missedMate: false };
  });
  return { ...r, stats, tell: null, faced: null };
}
const WEAK_AGREE = 0.8;

const bandOf = (rating) => (rating < 800 ? "under 800" : rating < 1400 ? "800–1399" : "1400–2099");

function tally() {
  return { judged: 0, unusual: 0, veryUnusual: 0, shift: 0, pauseShift: 0, flatTime: 0, anyPattern: 0, anything: 0, setAside: 0, zs: [] };
}
function count(t, r, a) {
  t.judged++;
  if (a.level === "unusual") t.unusual++;
  if (a.level === "very-unusual") t.veryUnusual++;
  const ids = a.patterns.map((p) => p.id);
  if (ids.includes("shift")) t.shift++;
  if (ids.includes("pause-then-shift")) t.pauseShift++;
  if (ids.includes("flat-time")) t.flatTime++;
  if (ids.length) t.anyPattern++;
  if (ids.length || a.level === "unusual" || a.level === "very-unusual") t.anything++;
  if (a.setAside.length) t.setAside++;
  t.zs.push(a.z);
}
function rates(t) {
  const pct = (x) => (t.judged ? round((100 * x) / t.judged, 2) : null);
  return {
    judged: t.judged,
    unusualOrMore: pct(t.unusual + t.veryUnusual),
    veryUnusual: pct(t.veryUnusual),
    shift: pct(t.shift),
    pauseThenShift: pct(t.pauseShift),
    flatTime: pct(t.flatTime),
    anyPattern: pct(t.anyPattern),
    anything: pct(t.anything),
    setAside: pct(t.setAside),
    zMean: t.zs.length ? round(mean(t.zs), 3) : null,
    zSd: t.zs.length > 2 ? round(sd(t.zs), 3) : null,
  };
}

function evaluateGames(rows, model, into) {
  for (const r of rows) {
    if (!r.judged) continue;
    const a = judge(r, model);
    if (NOT_JUDGED.has(a.level)) continue;
    for (const k of ["all", `tc:${r.tc}`, `band:${bandOf(r.rating)}`]) count((into[k] ||= tally()), r, a);
  }
}

function evaluatePooled(rows, model, into, byKey = (r) => `${r.owner}|${r.tc}`, filter = (r) => r.isOwner) {
  const groups = new Map();
  for (const r of rows) {
    if (!filter(r)) continue;
    const k = byKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  for (const list of groups.values()) {
    const assessments = list.map((r) => judge(r, model));
    const a = assessAcross(assessments, model);
    if (a.games < 2 || NOT_JUDGED.has(a.level)) continue;
    const t = (into[`${a.games} games`] ||= tally());
    const all = (into.all ||= tally());
    for (const x of [t, all]) {
      x.judged++;
      if (a.level === "unusual") x.unusual++;
      if (a.level === "very-unusual") x.veryUnusual++;
      const anyPattern = assessments.some((s) => s.patterns.length);
      if (anyPattern) x.anyPattern++;
      if (anyPattern || a.level === "unusual" || a.level === "very-unusual") x.anything++;
      x.zs.push(a.z);
    }
  }
}

const finish = (obj) => Object.fromEntries(Object.entries(obj).sort().map(([k, t]) => [k, rates(t)]));

// ---- main -----------------------------------------------------------------------------------------------

const rows = await loadRows();
const honest = rows.filter((r) => r.group === "honest" || r.group === "unknown");
const fairPlay = rows.filter((r) => r.group === "fair-play");
const groups = {};
for (const r of rows) groups[r.group] = (groups[r.group] || 0) + 1;
console.log(`Player-games: ${JSON.stringify(groups)}`);

const model = fitModel(honest, { verbose: true });
console.log("\nTypical values (rating, avg loss, top share, only share):");
for (const [tc, table] of Object.entries(model.curves)) console.log(`  ${tc}: ${table.map((r) => r.join("/")).join("  ")}`);
console.log("\nSpread:", JSON.stringify(model.spread));
console.log(`rho ${model.rho}, rhoGrowth ${model.rhoGrowth}`);
console.log("Diagnostics:", JSON.stringify(model.diagnostics, null, 1));

// Cross-validated false alarms, and how much engine use shows: the model as shipped (with the
// per-move model) and, for comparison, the single typical values for the rating only.
const VARIANTS = ["positions", "ratingOnly"];
const cv = Object.fromEntries(VARIANTS.map((v) => [v, { games: {}, pooled: {}, engine: Object.fromEntries(ENGINE_SHARES.map((sh) => [sh, { games: {}, pooled: {} }])) }]));
const cvGames = cv.positions.games;
const cvPooled = cv.positions.pooled;
const cvEngine = cv.positions.engine;
const cvWeak = {};
// And how well each predicts the moves of players it wasn't fitted on.
const predict = { top: { positions: [], ratingOnly: [], y: [] }, loss: { positions: 0, ratingOnly: 0, games: 0 } };
for (let k = 0; k < FOLDS; k++) {
  const train = honest.filter((r) => r.fold !== k);
  const test = honest.filter((r) => r.fold === k);
  const models = { positions: fitModel(train), ratingOnly: fitModel(train, { positions: false }) };
  for (const v of VARIANTS) {
    const m = models[v];
    evaluateGames(test, m, cv[v].games);
    evaluatePooled(test, m, cv[v].pooled);
    for (const sh of ENGINE_SHARES) {
      const doctored = test.map((r) => withEngine(r, sh));
      evaluateGames(doctored, m, cv[v].engine[sh].games);
      evaluatePooled(doctored, m, cv[v].engine[sh].pooled);
    }
  }
  for (const sh of ENGINE_SHARES) {
    const doctored = test.map((r) => withEngine(r, sh, WEAK_AGREE));
    evaluateGames(doctored, models.positions, (cvWeak[sh] ||= { games: {}, pooled: {} }).games);
    evaluatePooled(doctored, models.positions, cvWeak[sh].pooled);
  }
  const mm = models.positions.moves;
  for (const r of test) {
    if (r.totals.n < MIN_MOVES || !r.judged) continue;
    movesOf(r);
    const coef = mm && mm.top[r.tc];
    if (!coef) continue;
    const typ = typical(r.tc, r.rating, models.ratingOnly.curves);
    const base = baseSeconds(r.game);
    let lp = 0;
    for (const s of r.tell) {
      const x = featuresOf(s, r.rating, base);
      predict.top.positions.push(chanceOf(x, coef));
      predict.top.ratingOnly.push(typ.top);
      predict.top.y.push(s.rank === 1 ? 1 : 0);
      lp += expectedOf(x, mm.loss[r.tc]);
    }
    // Squared relative deviation of the game's average loss from what was expected.
    predict.loss.positions += ((r.totals.lossSum - lp) / lp) ** 2;
    predict.loss.ratingOnly += ((r.totals.lossSum / r.totals.n - typ.loss) / typ.loss) ** 2;
    predict.loss.games++;
  }
}
const moveModelCheck = {
  moves: predict.top.y.length,
  topLogLoss: { ratingOnly: round(logLoss(predict.top.ratingOnly, predict.top.y), 4), positions: round(logLoss(predict.top.positions, predict.top.y), 4) },
  lossRelativeVariance: { ratingOnly: round(predict.loss.ratingOnly / predict.loss.games, 4), positions: round(predict.loss.positions / predict.loss.games, 4), games: predict.loss.games },
};
console.log("\nPer-move model, players it wasn't fitted on:", JSON.stringify(moveModelCheck));
// The model as shipped, on its own sample (for comparison with the cross-validated rates).
const inSample = {};
evaluateGames(honest, model, inSample);
// FishFryer's old, guessed model (version 0.9 and before), on the same games.
const GUESS = [[600, 130, 0.28, 0.3], [1000, 100, 0.33, 0.38], [1400, 75, 0.38, 0.46], [1800, 55, 0.43, 0.54], [2200, 38, 0.48, 0.62], [2600, 27, 0.53, 0.7], [3000, 20, 0.57, 0.76]];
const oldModel = {
  curves: { bullet: GUESS, blitz: GUESS, rapid: GUESS, daily: GUESS },
  spread: { lossMove: 1.6, lossGame: 0.15, lossPlayer: 0.2, topMove: 1, topGame: 0.036, topPlayer: 0.048, onlyMove: 1, onlyGame: 0.048, onlyPlayer: 0.064 },
  rho: 0.5,
  rhoGrowth: 0.3,
};
const oldGames = {};
const oldPooled = {};
if (oldModel) {
  evaluateGames(honest, oldModel, oldGames);
  evaluatePooled(honest, oldModel, oldPooled);
}

const detGames = {};
const detPooled = {};
evaluateGames(fairPlay, model, detGames);
evaluatePooled(fairPlay, model, detPooled, (r) => r.user, () => true);
const oldDetGames = {};
if (oldModel) evaluateGames(fairPlay, oldModel, oldDetGames);
const flatModel = fitModel(honest, { positions: false });
const flatDetGames = {};
const flatDetPooled = {};
evaluateGames(fairPlay, flatModel, flatDetGames);
evaluatePooled(fairPlay, flatModel, flatDetPooled, (r) => r.user, () => true);

const results = {
  date: new Date().toISOString().slice(0, 10),
  depth,
  sample: {
    honestPlayerGames: honest.filter((r) => r.totals.n >= MIN_MOVES).length,
    honestOwners: new Set(honest.filter((r) => r.isOwner).map((r) => `${r.owner}|${r.tc}`)).size,
    byTimeClass: Object.fromEntries([...new Set(honest.map((r) => r.tc))].sort().map((tc) => [tc, honest.filter((r) => r.tc === tc && r.totals.n >= MIN_MOVES).length])),
    fairPlayPlayerGames: fairPlay.length,
    fairPlayAccounts: new Set(fairPlay.map((r) => r.user)).size,
    excluded: groups.excluded || 0,
    moves: sum(honest.filter((r) => r.totals.n >= MIN_MOVES).map((r) => r.totals.n)),
  },
  model: { curves: model.curves, spread: model.spread, rho: model.rho, rhoGrowth: model.rhoGrowth, moves: model.moves },
  weights: model.weights,
  diagnostics: model.diagnostics,
  falseAlarms: { oneGame: finish(cvGames), pooled: finish(cvPooled), oneGameInSample: finish(inSample) },
  oldModel: oldModel ? { oneGame: finish(oldGames), pooled: finish(oldPooled), fairPlayOneGame: finish(oldDetGames) } : null,
  fairPlay: { oneGame: finish(detGames), pooled: finish(detPooled) },
  engineShare: Object.fromEntries(ENGINE_SHARES.map((sh) => [`${Math.round(sh * 100)}%`, { oneGame: finish(cvEngine[sh].games), pooled: finish(cvEngine[sh].pooled) }])),
  moveModel: { features: FEATURES, check: moveModelCheck },
  // The same swap with a weaker engine: Stockfish's first choice WEAK_AGREE of the time, else its second.
  engineShareWeak: { agree: WEAK_AGREE, ...Object.fromEntries(ENGINE_SHARES.map((sh) => [`${Math.round(sh * 100)}%`, { oneGame: finish(cvWeak[sh].games), pooled: finish(cvWeak[sh].pooled) }])) },
  // The same, judged with the single typical values for the rating only (no per-move model).
  ratingOnly: {
    falseAlarms: { oneGame: finish(cv.ratingOnly.games), pooled: finish(cv.ratingOnly.pooled) },
    engineShare: Object.fromEntries(ENGINE_SHARES.map((sh) => [`${Math.round(sh * 100)}%`, { oneGame: finish(cv.ratingOnly.engine[sh].games), pooled: finish(cv.ratingOnly.engine[sh].pooled) }])),
    fairPlay: { oneGame: finish(flatDetGames), pooled: finish(flatDetPooled) },
  },
};

console.log("\nFalse alarms, one game (cross-validated):");
console.table(results.falseAlarms.oneGame);
console.log("False alarms, an owner's games together (cross-validated):");
console.table(results.falseAlarms.pooled);
if (oldModel) {
  console.log("Old guessed model, one game, same honest games:");
  console.table(results.oldModel.oneGame);
}
console.log("Honest games with a share of moves replaced by the engine's (cross-validated), all:");
console.table(Object.fromEntries(Object.entries(results.engineShare).flatMap(([k, v]) => [[`${k} one game`, v.oneGame.all], [`${k} pooled`, v.pooled.all]])));
console.log("Per-move model against the rating only (cross-validated, all games):");
const brief2 = (x) => (x ? `${x.unusualOrMore}% / ${x.veryUnusual}%` : "–");
console.table({
  "honest, one game": { positions: brief2(results.falseAlarms.oneGame.all), ratingOnly: brief2(results.ratingOnly.falseAlarms.oneGame.all) },
  "honest, pooled": { positions: brief2(results.falseAlarms.pooled.all), ratingOnly: brief2(results.ratingOnly.falseAlarms.pooled.all) },
  ...Object.fromEntries(Object.keys(results.engineShare).flatMap((k) => [
    [`engine ${k}, one game`, { positions: brief2(results.engineShare[k].oneGame.all), ratingOnly: brief2(results.ratingOnly.engineShare[k].oneGame.all) }],
    [`engine ${k}, pooled`, { positions: brief2(results.engineShare[k].pooled.all), ratingOnly: brief2(results.ratingOnly.engineShare[k].pooled.all) }],
  ])),
  ...Object.fromEntries(Object.keys(results.engineShare).flatMap((k) => [
    [`weaker engine ${k}, one game`, { positions: brief2(results.engineShareWeak[k].oneGame.all), ratingOnly: "" }],
    [`weaker engine ${k}, pooled`, { positions: brief2(results.engineShareWeak[k].pooled.all), ratingOnly: "" }],
  ])),
  "fair-play closed, one game": { positions: brief2(results.fairPlay.oneGame.all), ratingOnly: brief2(results.ratingOnly.fairPlay.oneGame.all) },
  "fair-play closed, pooled": { positions: brief2(results.fairPlay.pooled.all), ratingOnly: brief2(results.ratingOnly.fairPlay.pooled.all) },
});
console.log("Accounts closed for fair-play violations, one game:");
console.table(results.fairPlay.oneGame);
console.log("Accounts closed for fair-play violations, all their games together:");
console.table(results.fairPlay.pooled);

fs.writeFileSync(path.join(dir, `fit-d${depth}.json`), JSON.stringify(results, null, 1));

function brief(r) {
  if (!r) return null;
  const { judged, unusualOrMore, veryUnusual, anyPattern, anything } = r;
  return { judged, unusualOrMore, veryUnusual, anyPattern, anything };
}

if (write) {
  const s = results.sample;
  const body = `// Generated by tools/calibrate/fit.js on ${results.date}. Don't edit by hand: run the
// calibration again instead (docs/calibration.md).
//
// Measured on ${s.honestPlayerGames} honest player-games (${s.moves} telling moves) from chess.com, analysed
// by Stockfish 19 at depth ${depth}. curves: per time class, rows of
// [rating, average loss (cp), share of top moves, share of only moves found].
export const CALIBRATION = ${JSON.stringify({
    measured: true,
    date: results.date,
    depth,
    curves: model.curves,
    spread: model.spread,
    rho: model.rho,
    rhoGrowth: model.rhoGrowth,
    moves: model.moves,
    sample: { playerGames: s.honestPlayerGames, players: s.honestOwners, moves: s.moves, byTimeClass: s.byTimeClass },
    // How often levels and patterns came up: honest players (cross-validated) and accounts
    // chess.com closed for fair-play violations. Percentages.
    rates: {
      oneGame: brief(results.falseAlarms.oneGame.all),
      pooled: brief(results.falseAlarms.pooled.all),
      fairPlayOneGame: brief(results.fairPlay.oneGame.all),
      fairPlayPooled: brief(results.fairPlay.pooled.all),
      fairPlayAccounts: s.fairPlayAccounts,
      engineShare: Object.fromEntries(Object.entries(results.engineShare).map(([k, v]) => [k, { oneGame: brief(v.oneGame.all), pooled: brief(v.pooled.all) }])),
    },
  }, null, 2)};
`;
  fs.writeFileSync(path.join(ROOT, "forensics/calibration.js"), body);
  const { diagnostics, ...pub } = results;
  for (const g of Object.values(pub.falseAlarms)) for (const t of Object.values(g)) delete t.zs;
  fs.writeFileSync(path.join(ROOT, "tools/calibrate/results.json"), `${JSON.stringify({ ...pub, diagnostics }, null, 1)}\n`);
  console.log("\nWrote forensics/calibration.js and tools/calibrate/results.json");
}
