// Calibration, step 4: measure what's typical, how far honest players stray from it, and
// how often FishFryer's levels and patterns fire on honest players and on players chess.com
// closed for fair-play violations.
//
//   node tools/calibrate/fit.js <data folder> [depth=16] [--write]
//
// Reads games.jsonl, closed.jsonl, statuses.json and analysis-d<depth>/ from the data folder.
// Every player-game runs through FishFryer's own code (moveStats, telling, assessPlayer,
// assessAcross). Only the model's numbers come from here.
//
// The honest sample is both players of every collected game, minus titled players and any
// account chess.com has closed (for any reason). It surely still holds some cheaters
// chess.com hasn't caught, so if anything the false-alarm rates below come out too high.
//
// False alarms use 5-fold cross-validation: we split by owner, fit on four fifths and test
// on the rest, so no game is judged by numbers it helped make.
//
// EXTRA (environment): comma-separated jsonl files of more honest games in the same format
// (tools/calibrate/collect.js with GAMES=30). We never fit on them. They show how levels and
// patterns behave over many games of one player (up to 30), honest and with a little engine help.
//
// --write saves website/app/forensics/calibration.js (the model) and tools/calibrate/results.json (counts
// and rates only, no usernames or game links).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseGame } from "../../website/app/forensics/pgn.js";
import { moveStats, telling } from "../../website/app/forensics/moves.js";
import { bookInfo } from "../../website/app/forensics/book.js";
import { assessPlayer, assessAcross, signalsOf, combine, expectationsOf, performanceRating, STRONG_RATING, MIN_MOVES } from "../../website/app/forensics/score.js";
import { variety, expectedSpread } from "../../website/app/forensics/timing.js";
import { typical } from "../../website/app/forensics/baseline.js";
import { FEATURES, featuresOf, baseSeconds, chanceOf, expectedOf } from "../../website/app/forensics/movemodel.js";
import { fitLogistic, fitLogLinear, logLoss } from "./logit.js";
import { seedOf, mulberry32 } from "../../website/app/forensics/cusum.js";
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
const EXTRA = (process.env.EXTRA || "").split(",").filter(Boolean);
// SEEN (environment): a JSON file { games: [game ids] } listing the closed accounts' games we
// looked at while choosing what to measure. The rest are reported separately, as a fresh check.
const SEEN = process.env.SEEN ? new Set(JSON.parse(fs.readFileSync(process.env.SEEN, "utf8")).games) : null;
const NOT_JUDGED = new Set(["no-rating", "titled", "strong", "not-enough"]);

// ---- loading ---------------------------------------------------------------------------------------

const statuses = fs.existsSync(path.join(dir, "statuses.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "statuses.json"), "utf8")) : null;
if (!statuses) console.warn("No statuses.json yet: every player counts as honest (preliminary run).");

async function loadRows() {
  const recs = [
    ...readJsonl(path.join(dir, "games.jsonl")).map((r) => ({ ...r, set: "sample" })),
    ...readJsonl(path.join(dir, "closed.jsonl")).map((r) => ({ ...r, set: "closed" })),
    ...EXTRA.flatMap((f) => readJsonl(path.resolve(dir, f)).map((r) => ({ ...r, set: "many" }))),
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
      else group = rec.set === "closed" ? "excluded" : "honest";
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
        variety: variety(stats, color, game),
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

// Local linear regression at x0 with a Gaussian kernel: the smoothed value there and the total
// weight behind it. With less than MIN_WEIGHT of data near x0 there's no value, so the ends of
// the table don't stretch a trend from far away. Only-move positions are much rarer than
// telling moves (a few a game), so their share gets its own, lower minimum (MIN_ONLY_WEIGHT).
const MIN_WEIGHT = Number(process.env.MIN_WEIGHT || 300);
const MIN_ONLY_WEIGHT = Number(process.env.MIN_ONLY_WEIGHT || 100);
function localLinear(pts, x0, h, min = MIN_WEIGHT) {
  const near = pts.map((p) => ({ x: p.x - x0, y: p.y, w: p.w * Math.exp(-0.5 * ((p.x - x0) / h) ** 2) })).filter((p) => p.w > 1e-9);
  const weight = sum(near.map((p) => p.w));
  return { value: weight >= min ? wls(near).a : null, weight };
}

// A table row with no value takes the value of the nearest row that has one.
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
    const only = KNOTS.map((k) => localLinear(onlyPts, k, BANDWIDTH, MIN_ONLY_WEIGHT));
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

// Fills in a row's telling moves and the only-move positions among them (once).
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
// the position and the rating (website/app/forensics/movemodel.js), fitted on honest players' telling moves.
function fitMoveModels(rows) {
  const top = {};
  const top3 = {};
  const loss = {};
  for (const tc of [...new Set(rows.map((r) => r.tc))].sort()) {
    const X = [];
    const yTop = [];
    const yTop3 = [];
    const yLoss = [];
    for (const r of rows) {
      if (r.tc !== tc) continue;
      movesOf(r);
      const base = baseSeconds(r.game);
      for (const s of r.tell) {
        X.push(featuresOf(s, r.rating, base));
        yTop.push(s.rank === 1 ? 1 : 0);
        yTop3.push(s.inLines ? 1 : 0);
        yLoss.push(s.loss);
      }
    }
    if (X.length < MIN_MODEL_MOVES) continue;
    top[tc] = rnd(fitLogistic(X, yTop, { lambda: 1 }));
    top3[tc] = rnd(fitLogistic(X, yTop3, { lambda: 1 }));
    loss[tc] = rnd(fitLogLinear(X, yLoss, { lambda: 1 }));
  }
  return Object.keys(top).length ? { features: FEATURES.length, top, top3, loss } : null;
}

// Per time class: the typical spread of move times (variety in website/app/forensics/timing.js) from the
// rating, the number of moves and the time control, by least squares on honest players' games.
const CLOCK_COLUMNS = (r) => [1, (r.rating - 1200) / 400, Math.log(r.variety.moves), Math.log(r.game.timeControl.base + 40 * (r.game.timeControl.inc || 0))];
const MIN_CLOCK_GAMES = Number(process.env.MIN_CLOCK_GAMES || 150);
function fitClock(rows) {
  const out = {};
  for (const tc of [...new Set(rows.map((r) => r.tc))].sort()) {
    const mine = rows.filter((r) => r.tc === tc && r.variety && r.game.timeControl && r.game.timeControl.kind === "live");
    if (mine.length < MIN_CLOCK_GAMES) continue;
    out[tc] = rnd(leastSquares(mine.map(CLOCK_COLUMNS), mine.map((r) => r.variety.spread)));
  }
  return Object.keys(out).length ? out : null;
}
function leastSquares(X, y) {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => new Array(k + 1).fill(0));
  X.forEach((x, n) => {
    for (let i = 0; i < k; i++) {
      A[i][k] += x[i] * y[n];
      for (let j = 0; j < k; j++) A[i][j] += x[i] * x[j];
    }
  });
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let q = c; q <= k; q++) A[r][q] -= f * A[c][q];
    }
  }
  return A.map((row, i) => row[k] / row[i]);
}

// A row's counts plus what the model expects for its moves, and each move's expected loss (mu).
function totalsWith(r, model) {
  movesOf(r);
  const typ = typical(r.tc, r.rating, model.curves);
  const { perMove, ...e } = expectationsOf(r.tell, r.faced, r.rating, r.game, typ, model);
  const vExp = r.variety ? expectedSpread(r.variety, r.rating, r.game, model) : null;
  const clock = vExp === null
    ? { clockGames: 0, clockDev: 0, clockSpread: 0, clockExpected: 0 }
    : { clockGames: 1, clockDev: vExp - r.variety.spread, clockSpread: r.variety.spread, clockExpected: vExp };
  return { t: { ...r.totals, ...e, ...clock }, mu: perMove ? perMove.map((m) => m.loss) : r.tell.map(() => typ.loss) };
}

// Per row: each deviation from expected (relative for loss) and the spread chance alone gives it.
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
    if (t.pTop3 !== undefined) {
      d.d3 = (t.top3 - t.pTop3) / t.n;
      d.b3 = t.vTop3 / t.n ** 2;
    }
    if (t.turns >= 1 && t.pTurn !== undefined) {
      d.dtp = (t.turnsFound - t.pTurn) / t.turns;
      d.btp = t.vTurn / t.turns ** 2;
    }
    if (t.clockGames) d.dc = t.clockDev;
    return d;
  });
}

// The average product of deviations across pairs of one owner's games (same time class).
// That's the part that comes with the player.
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

// A variance part, estimated on the high side: the BOOT_Q quantile over samples of the owners
// drawn with replacement. With few games the estimates are rough, even zero, and a part guessed
// too small would make honest players look unusual, most of all over several games together.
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

// With positions: false, fits only the single typical values per rating (no per-move model),
// for comparison.
function fitModel(rows, { verbose = false, positions = true } = {}) {
  const usable = rows.filter((r) => r.totals.n >= MIN_MOVES);
  const fitted = fitCurves(usable);
  const { curves, weights } = fitted;
  if (!Object.keys(curves).length) throw new Error("Too few games to fit anything yet.");
  const moves = positions ? fitMoveModels(usable) : null;
  const clock = positions ? fitClock(usable) : null;
  const base = { curves, moves, clock };
  const devs = deviations(usable, base);

  // Loss: E[rl²] = lossMove² · Σμ²/(Σμ)² + (lossGame² + lossPlayer²). We measure the
  // move-to-move part within games: each move's loss against its expected value μ, scaled by
  // how the whole game went, so a good or bad day doesn't count as chance.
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
  // Splits the rest into a game-to-game part (total minus the player's) and the player's own
  // part, both estimated on the high side (upper).
  const parts = (ds, dev, chance) => {
    const total = (xs) => Math.max(0, mean(xs.map((d) => d[dev] ** 2 - chance(d))));
    const player = (xs) => Math.max(0, Math.min(total(xs), playerShare(xs, dev).value || 0));
    return { game: upper(ds, (xs) => total(xs) - player(xs)), player: upper(ds, player) };
  };
  const lossParts = parts(devs, "rl", (d) => lossMove ** 2 * d.bl);

  // Top moves: E[dt²] = Σp(1−p)/n² + (topGame² + topPlayer²). Given each move's chance p, luck
  // alone makes the top-move count vary by exactly Σp(1−p), so topMove = 1. Anything more comes
  // from the game or the player. The regression slope is kept for the diagnostics.
  const topReg = wls(devs.map((d) => ({ x: d.bt, y: d.dt ** 2 })));
  const topMove2 = 1;
  const topParts = parts(devs, "dt", (d) => topMove2 * d.bt);

  const onlyDevs = devs.filter((d) => d.do !== undefined);
  const onlyReg = wls(onlyDevs.map((d) => ({ x: d.bo, y: d.do ** 2 })));
  const onlyMove2 = 1;
  const onlyParts = parts(onlyDevs, "do", (d) => onlyMove2 * d.bo);

  // The engine's top three, turning points and move times work the same way. Move times have
  // no chance part of their own: all of their spread is the game's or the player's.
  const top3Devs = devs.filter((d) => d.d3 !== undefined);
  const top3Parts = top3Devs.length ? parts(top3Devs, "d3", (d) => d.b3) : null;
  const turnDevs = devs.filter((d) => d.dtp !== undefined);
  const turnParts = turnDevs.length ? parts(turnDevs, "dtp", (d) => d.btp) : null;
  const clockDevs = devs.filter((d) => d.dc !== undefined);
  const clockParts = clockDevs.length ? parts(clockDevs, "dc", () => 0) : null;

  const spread = {
    ...(top3Parts ? { top3Move: 1, top3Game: round(Math.sqrt(top3Parts.game), 4), top3Player: round(Math.sqrt(top3Parts.player), 4) } : {}),
    ...(turnParts ? { turnMove: 1, turnGame: round(Math.sqrt(turnParts.game), 4), turnPlayer: round(Math.sqrt(turnParts.player), 4) } : {}),
    ...(clockParts ? { clockGame: round(Math.sqrt(clockParts.game), 4), clockPlayer: round(Math.sqrt(clockParts.player), 4) } : {}),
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

  // How closely the three signals move together within one game.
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
  const partial = { curves, spread, rho, rhoGrowth: 0, moves, clock };
  const pooled = poolOwners(usable, partial);
  const pp = [["loss", "top"], ["loss", "only"], ["top", "only"]].map(([a, b]) => pooled.map((p) => [pick(a)(p.signals), pick(b)(p.signals)]).filter(([x, y]) => x !== undefined && y !== undefined));
  const pc = pp.map(corr);
  const rhoPooled = avgCorr(pc, pp);
  const games = mean(pooled.map((p) => p.games));
  const rhoGrowth = round(Math.max(0, Math.min(0.95 - rho, (rhoPooled - rho) / (1 - 1 / games))), 3);

  // The same for every pair of signals, used to combine them (corrAt in website/app/forensics/score.js).
  // Pairs with too few games to tell keep the single rho. Growth is never negative, because a
  // lower correlation would make honest players' combined numbers look more unusual.
  const IDS = ["loss", "top", "top3", "only", "clock"];
  const corrs = { one: {}, growth: {} };
  for (let i = 0; i < IDS.length; i++) for (let j = i + 1; j < IDS.length; j++) {
    const [a, b] = [IDS[i], IDS[j]].sort();
    const key = `${a}|${b}`;
    const one = zs.map((s) => [pick(a)(s), pick(b)(s)]).filter(([x, y]) => x !== undefined && y !== undefined);
    const many = pooled.map((p) => [pick(a)(p.signals), pick(b)(p.signals)]).filter(([x, y]) => x !== undefined && y !== undefined);
    const c1 = one.length >= 50 ? corr(one) : rho;
    const cm = many.length >= 30 ? corr(many) : c1 + rhoGrowth * (1 - 1 / games);
    corrs.one[key] = round(Number.isFinite(c1) ? c1 : rho, 3);
    corrs.growth[key] = round(Math.max(0, Math.min(0.95 - corrs.one[key], (cm - corrs.one[key]) / (1 - 1 / games))), 3);
  }

  const model = { curves, spread, rho, rhoGrowth, moves, clock, corr: positions ? corrs : null };
  if (verbose) {
    model.diagnostics = {
      rows: usable.length,
      lossRegression: { slope: lossReg.b, intercept: lossReg.a, withinGame: lossMove },
      topRegression: { slope: topReg.b, intercept: topReg.a },
      onlyRegression: { slope: onlyReg.b, intercept: onlyReg.a, rows: onlyDevs.length },
      playerOwners: playerShare(devs, "rl").owners,
      correlations: { lossTop: cs[0], lossOnly: cs[1], topOnly: cs[2] },
      pooledCorrelations: { lossTop: pc[0], lossOnly: pc[1], topOnly: pc[2], owners: pooled.length, games },
      clockGames: clockDevs.length,
      turningGames: turnDevs.length,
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

// Takes an honest game and swaps a share of the player's moves (outside the opening, not
// forced) for the engine's first choice, to see how much engine use shows. The rest of the
// game and the clock times stay as they were, so it's only an approximation.
export const ENGINE_SHARES = [0.2, 0.5, 0.8, 1];
// agree: how often the swapped-in move is Stockfish's first choice at the calibration depth.
// Below 1 it stands in for a weaker engine or setting (many cheating tools run at a lower
// depth), whose other moves are Stockfish's second best.
function withEngine(r, share, agree = 1) {
  const rnd = mulberry32(seedOf(`${r.key}|${share}|${agree}`));
  const stats = r.stats.map((s) => {
    if (s.color !== r.color || s.pending || s.opening || s.forced || s.loss === null || rnd() >= share) return s;
    if (agree < 1 && rnd() >= agree && s.gap !== null) return { ...s, rank: 2, inLines: true, loss: Math.max(0, s.gap), winLoss: Math.max(0, s.winGap), missedMate: false };
    return { ...s, rank: 1, inLines: true, loss: 0, winLoss: 0, missedMate: false };
  });
  return { ...r, stats, tell: null, faced: null };
}
const WEAK_AGREE = 0.8;

// An honest game with just k engine moves, looked up at tense moments: the player is at most
// a pawn ahead and one move is clearly best (8+ win-chance points). They're picked at random,
// bigger leads more likely. This is someone who looks up a move or two a game.
export const SELECTIVE = [1, 2];
function withSelective(r, k) {
  const rnd = mulberry32(seedOf(`${r.key}|selective|${k}`));
  const cand = telling(r.stats, r.color).filter((s) => s.evalBefore !== null && s.evalBefore <= 100 && s.winGap !== null && s.winGap >= 8);
  const pick = new Set();
  for (let t = 0; t < k && cand.length; t++) {
    const total = sum(cand.map((s) => s.winGap));
    let u = rnd() * total;
    let j = 0;
    while (j < cand.length - 1 && u > cand[j].winGap) {
      u -= cand[j].winGap;
      j++;
    }
    pick.add(cand[j].ply);
    cand.splice(j, 1);
  }
  const stats = r.stats.map((s) => (pick.has(s.ply) && s.color === r.color ? { ...s, rank: 1, inLines: true, loss: 0, winLoss: 0, missedMate: false } : s));
  return { ...r, stats, tell: null, faced: null };
}

const bandOf = (rating) => (rating < 800 ? "under 800" : rating < 1400 ? "800–1399" : "1400–2099");

function tally() {
  return { judged: 0, unusual: 0, veryUnusual: 0, shift: 0, pauseShift: 0, flatTime: 0, turning: 0, anyPattern: 0, anything: 0, setAside: 0, zs: [], turningZs: [] };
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
    turningPoints: pct(t.turning),
    turningZMean: t.turningZs.length ? round(mean(t.turningZs), 3) : null,
    turningZSd: t.turningZs.length > 2 ? round(sd(t.turningZs), 3) : null,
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

// limit: judge only each player's latest `limit` games (an owner's games are newest first).
// Each group is counted under its number of games judged ("4 games") and under "all".
function evaluatePooled(rows, model, into, byKey = (r) => `${r.owner}|${r.tc}`, filter = (r) => r.isOwner, limit = Infinity) {
  const groups = new Map();
  for (const r of rows) {
    if (!filter(r)) continue;
    const k = byKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  for (const list of groups.values()) {
    const assessments = list.slice(0, limit).map((r) => judge(r, model));
    const a = assessAcross(assessments, model);
    if (a.games < 2 || NOT_JUDGED.has(a.level)) continue;
    const t = (into[`${a.games} games`] ||= tally());
    const all = (into.all ||= tally());
    for (const x of [t, all]) {
      x.judged++;
      if (a.level === "unusual") x.unusual++;
      if (a.level === "very-unusual") x.veryUnusual++;
      const turning = !!a.patterns["turning-points"];
      if (turning) x.turning++;
      if (a.turning && a.turning.z !== null) x.turningZs.push(a.turning.z);
      const anyPattern = turning || assessments.some((s) => s.patterns.length);
      if (anyPattern) x.anyPattern++;
      if (anyPattern || a.level === "unusual" || a.level === "very-unusual") x.anything++;
      x.zs.push(a.z);
    }
  }
}

const finish = (obj) => Object.fromEntries(Object.entries(obj).sort().map(([k, t]) => [k, rates(t)]));

// ---- main -----------------------------------------------------------------------------------------------

const rows = await loadRows();
const isHonest = (r) => r.group === "honest" || r.group === "unknown";
const honest = rows.filter((r) => isHonest(r) && r.set !== "many");
const many = rows.filter((r) => isHonest(r) && r.set === "many");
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

// Cross-validated false alarms and how much engine use shows, for the model as shipped (with
// the per-move model) and, for comparison, with only the single typical values per rating.
const VARIANTS = ["positions", "ratingOnly"];
const cv = Object.fromEntries(VARIANTS.map((v) => [v, { games: {}, pooled: {}, engine: Object.fromEntries(ENGINE_SHARES.map((sh) => [sh, { games: {}, pooled: {} }])) }]));
const cvGames = cv.positions.games;
const cvPooled = cv.positions.pooled;
const cvEngine = cv.positions.engine;
const cvWeak = {};
const cvSelective = Object.fromEntries(SELECTIVE.map((k) => [k, { games: {}, pooled: {} }]));
// Checks the performance rating (website/app/forensics/score.js) on honest players' games: how often
// their real rating falls inside the range, and how far off the estimate is.
const iprCheck = { games: 0, inside: 0, errors: [], widths: [], open: 0 };
const iprPooled = { games: 0, inside: 0, errors: [], widths: [], open: 0 };
function checkIpr(into, list, model) {
  const ipr = performanceRating(list.map((r) => ({ stats: r.stats, color: r.color, game: r.game })), model);
  if (!ipr) return;
  const rating = mean(list.map((r) => r.rating));
  into.games++;
  if (rating >= ipr.low && rating <= ipr.high) into.inside++;
  if (ipr.lowOpen || ipr.highOpen) into.open++;
  into.errors.push(ipr.rating - rating);
  into.widths.push(ipr.high - ipr.low);
}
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
  for (const k of SELECTIVE) {
    const doctored = test.map((r) => withSelective(r, k));
    evaluateGames(doctored, models.positions, cvSelective[k].games);
    evaluatePooled(doctored, models.positions, cvSelective[k].pooled);
  }
  for (const r of test) if (r.totals.n >= MIN_MOVES && r.judged) checkIpr(iprCheck, [r], models.positions);
  const owners = new Map();
  for (const r of test) {
    if (!r.isOwner || r.totals.n < MIN_MOVES || !r.judged) continue;
    const k = `${r.owner}|${r.tc}`;
    if (!owners.has(k)) owners.set(k, []);
    owners.get(k).push(r);
  }
  for (const list of owners.values()) if (list.length >= 2) checkIpr(iprPooled, list, models.positions);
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
const median = (xs) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? (v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null;
};
const summariseIpr = (c) => ({
  samples: c.games,
  insideRange: c.games ? round((100 * c.inside) / c.games, 1) : null,
  meanError: c.games ? Math.round(mean(c.errors)) : null,
  medianAbsError: c.games ? Math.round(median(c.errors.map(Math.abs))) : null,
  medianWidth: c.games ? Math.round(median(c.widths)) : null,
  openEnded: c.games ? round((100 * c.open) / c.games, 1) : null,
});
const iprSummary = { oneGame: summariseIpr(iprCheck), pooled: summariseIpr(iprPooled) };
console.log("\nPerformance rating, honest single games (cross-validated):", JSON.stringify(iprSummary));
const moveModelCheck = {
  moves: predict.top.y.length,
  topLogLoss: { ratingOnly: round(logLoss(predict.top.ratingOnly, predict.top.y), 4), positions: round(logLoss(predict.top.positions, predict.top.y), 4) },
  lossRelativeVariance: { ratingOnly: round(predict.loss.ratingOnly / predict.loss.games, 4), positions: round(predict.loss.positions / predict.loss.games, 4), games: predict.loss.games },
};
console.log("\nPer-move model, players it wasn't fitted on:", JSON.stringify(moveModelCheck));
// The shipped model on its own sample, to compare with the cross-validated rates.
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
const freshGames = {};
const freshPooled = {};
if (SEEN) {
  const fresh = fairPlay.filter((r) => !SEEN.has(r.game.id));
  evaluateGames(fresh, model, freshGames);
  evaluatePooled(fresh, model, freshPooled, (r) => r.user, () => true);
}
const oldDetGames = {};
if (oldModel) evaluateGames(fairPlay, oldModel, oldDetGames);
// Many games of one player (EXTRA), honest and with a little engine help, judged by the model
// as shipped (never fitted on these players), by how many of their latest games are taken.
const MANY_LIMITS = [5, 10, 20, 30];
const manyRes = {};
if (many.length) {
  const scenarios = {
    honest: (r) => r,
    "engine 20%": (r) => withEngine(r, 0.2),
    "weaker engine 20%": (r) => withEngine(r, 0.2, WEAK_AGREE),
    ...Object.fromEntries(SELECTIVE.map((k) => [`${k} engine move${k === 1 ? "" : "s"} a game`, (r) => withSelective(r, k)])),
  };
  for (const [name, f] of Object.entries(scenarios)) {
    const doctored = many.map((r) => (r.isOwner ? f(r) : r));
    for (const limit of MANY_LIMITS) {
      const into = {};
      evaluatePooled(doctored, model, into, (r) => `${r.owner}|${r.tc}`, (r) => r.isOwner, limit);
      (manyRes[name] ||= {})[`${limit} games`] = rates(into.all || tally());
    }
  }
  for (const limit of MANY_LIMITS) {
    const c = { games: 0, inside: 0, errors: [], widths: [], open: 0 };
    const owners = new Map();
    for (const r of many) {
      if (!r.isOwner || r.totals.n < MIN_MOVES || !r.judged) continue;
      const k = `${r.owner}|${r.tc}`;
      if (!owners.has(k)) owners.set(k, []);
      owners.get(k).push(r);
    }
    for (const list of owners.values()) checkIpr(c, list.slice(0, limit), model);
    iprSummary[`${limit} games`] = summariseIpr(c);
  }
  console.log("Performance rating over many games:", JSON.stringify(iprSummary));
  console.log("\nMany games of one player (EXTRA sample, never fitted on): % unusual or more / very unusual / turning-point pattern");
  console.table(Object.fromEntries(Object.entries(manyRes).map(([name, byLimit]) => [name, Object.fromEntries(Object.entries(byLimit).map(([k, v]) => [k, `${v.unusualOrMore}/${v.veryUnusual}/${v.turningPoints} (${v.judged})`]))])));
}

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
    manyPlayers: new Set(many.filter((r) => r.isOwner).map((r) => `${r.owner}|${r.tc}`)).size,
    fairPlayAccounts: new Set(fairPlay.map((r) => r.user)).size,
    excluded: groups.excluded || 0,
    moves: sum(honest.filter((r) => r.totals.n >= MIN_MOVES).map((r) => r.totals.n)),
  },
  model: { curves: model.curves, spread: model.spread, rho: model.rho, rhoGrowth: model.rhoGrowth, moves: model.moves, clock: model.clock, corr: model.corr },
  weights: model.weights,
  diagnostics: model.diagnostics,
  falseAlarms: { oneGame: finish(cvGames), pooled: finish(cvPooled), oneGameInSample: finish(inSample) },
  oldModel: oldModel ? { oneGame: finish(oldGames), pooled: finish(oldPooled), fairPlayOneGame: finish(oldDetGames) } : null,
  fairPlay: { oneGame: finish(detGames), pooled: finish(detPooled) },
  // Closed accounts' games we didn't look at while choosing the measures (see SEEN).
  fairPlayFresh: SEEN ? { oneGame: finish(freshGames), pooled: finish(freshPooled) } : null,
  engineShare: Object.fromEntries(ENGINE_SHARES.map((sh) => [`${Math.round(sh * 100)}%`, { oneGame: finish(cvEngine[sh].games), pooled: finish(cvEngine[sh].pooled) }])),
  moveModel: { features: FEATURES, check: moveModelCheck },
  // The same swap with a weaker engine: Stockfish's first choice WEAK_AGREE of the time, else its second.
  engineShareWeak: { agree: WEAK_AGREE, ...Object.fromEntries(ENGINE_SHARES.map((sh) => [`${Math.round(sh * 100)}%`, { oneGame: finish(cvWeak[sh].games), pooled: finish(cvWeak[sh].pooled) }])) },
  // Only one or two engine moves a game, at tense moments (withSelective).
  selective: Object.fromEntries(SELECTIVE.map((k) => [`${k} a game`, { oneGame: finish(cvSelective[k].games), pooled: finish(cvSelective[k].pooled) }])),
  manyGames: manyRes,
  performanceRating: iprSummary,
  // The same, judged with only the single typical values per rating (no per-move model).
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
  ...Object.fromEntries(Object.keys(results.selective).flatMap((k) => [
    [`engine ${k}, one game`, { positions: brief2(results.selective[k].oneGame.all), ratingOnly: "" }],
    [`engine ${k}, pooled`, { positions: brief2(results.selective[k].pooled.all), ratingOnly: "" }],
  ])),
  "fair-play closed, one game": { positions: brief2(results.fairPlay.oneGame.all), ratingOnly: brief2(results.ratingOnly.fairPlay.oneGame.all) },
  "fair-play closed, pooled": { positions: brief2(results.fairPlay.pooled.all), ratingOnly: brief2(results.ratingOnly.fairPlay.pooled.all) },
  ...(results.fairPlayFresh ? {
    "fair-play closed, fresh games, one game": { positions: brief2(results.fairPlayFresh.oneGame.all), ratingOnly: "" },
    "fair-play closed, fresh games, pooled": { positions: brief2(results.fairPlayFresh.pooled.all), ratingOnly: "" },
  } : {}),
});
console.log("Accounts closed for fair-play violations, one game:");
console.table(results.fairPlay.oneGame);
console.log("Accounts closed for fair-play violations, all their games together:");
console.table(results.fairPlay.pooled);

fs.writeFileSync(path.join(dir, `fit-d${depth}.json`), JSON.stringify(results, null, 1));

function brief(r) {
  if (!r) return null;
  const { judged, unusualOrMore, veryUnusual, turningPoints, anyPattern, anything } = r;
  return { judged, unusualOrMore, veryUnusual, turningPoints, anyPattern, anything };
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
    clock: model.clock,
    corr: model.corr,
    sample: { playerGames: s.honestPlayerGames, players: s.honestOwners, moves: s.moves, byTimeClass: s.byTimeClass, manyPlayers: s.manyPlayers },
    // How often levels and patterns came up, in percent: honest players (cross-validated) and
    // accounts chess.com closed for fair-play violations.
    rates: {
      oneGame: brief(results.falseAlarms.oneGame.all),
      pooled: brief(results.falseAlarms.pooled.all),
      fairPlayOneGame: brief(results.fairPlay.oneGame.all),
      fairPlayPooled: brief(results.fairPlay.pooled.all),
      fairPlayFreshOneGame: results.fairPlayFresh ? brief(results.fairPlayFresh.oneGame.all) : null,
      fairPlayFreshPooled: results.fairPlayFresh ? brief(results.fairPlayFresh.pooled.all) : null,
      fairPlayAccounts: s.fairPlayAccounts,
      engineShare: Object.fromEntries(Object.entries(results.engineShare).map(([k, v]) => [k, { oneGame: brief(v.oneGame.all), pooled: brief(v.pooled.all) }])),
      selective: Object.fromEntries(Object.entries(results.selective).map(([k, v]) => [k, { oneGame: brief(v.oneGame.all), pooled: brief(v.pooled.all) }])),
      manyGames: Object.fromEntries(Object.entries(results.manyGames).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([n, x]) => [n, brief(x)]))])),
    },
    performanceRating: results.performanceRating,
  }, null, 2)};
`;
  fs.writeFileSync(path.join(ROOT, "website/app/forensics/calibration.js"), body);
  const { diagnostics, ...pub } = results;
  const strip = (o) => {
    if (!o || typeof o !== "object") return;
    delete o.zs;
    delete o.turningZs;
    for (const v of Object.values(o)) strip(v);
  };
  strip(pub);
  fs.writeFileSync(path.join(ROOT, "tools/calibrate/results.json"), `${JSON.stringify({ ...pub, diagnostics }, null, 1)}\n`);
  console.log("\nWrote website/app/forensics/calibration.js and tools/calibrate/results.json");
}
