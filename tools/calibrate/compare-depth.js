// Calibration, side check: do the numbers change when the same games are analysed deeper?
//
//   node tools/calibrate/compare-depth.js <data folder> [shallow=16] [deep=18]
//
// First run analyse.js at the deeper depth on a sample. Then, for every game analysed at both
// depths, this compares each player's average loss, top-move share and only-move share side
// by side. The typical values are measured at one depth, so this tells us how far off they
// are for games analysed at another.

import fs from "node:fs";
import path from "node:path";
import { parseGame } from "../../website/app/forensics/pgn.js";
import { moveStats, telling } from "../../website/app/forensics/moves.js";
import { bookInfo } from "../../website/app/forensics/book.js";
import { MIN_MOVES } from "../../website/app/forensics/score.js";
import { idOf, readJsonl } from "./data.js";

const [dir, aArg = "16", bArg = "18"] = process.argv.slice(2);
if (!dir) throw new Error("usage: compare-depth.js <data folder> [shallow] [deep]");
const read = (depth, url) => {
  const f = path.join(dir, `analysis-d${depth}`, `${idOf(url)}.json`);
  if (!fs.existsSync(f)) return null;
  const r = JSON.parse(fs.readFileSync(f, "utf8"));
  return r.error ? null : r.positions;
};

const totals = (stats, color) => {
  const tell = telling(stats, color);
  const faced = tell.filter((s) => s.onlyMove && !s.obvious);
  return { n: tell.length, loss: tell.reduce((a, s) => a + s.loss, 0), top: tell.filter((s) => s.rank === 1).length, faced: faced.length, found: faced.filter((s) => s.rank === 1).length };
};

const pairs = [];
for (const rec of readJsonl(path.join(dir, "games.jsonl"))) {
  const deep = read(bArg, rec.url);
  if (!deep) continue;
  const shallow = read(aArg, rec.url);
  if (!shallow) continue;
  const game = parseGame(rec.game);
  const book = await bookInfo(game).catch(() => ({ plies: 0 }));
  const sa = moveStats(game, shallow, { bookPlies: book.plies });
  const sb = moveStats(game, deep, { bookPlies: book.plies });
  for (const color of ["w", "b"]) {
    const a = totals(sa, color);
    const b = totals(sb, color);
    if (a.n >= MIN_MOVES && b.n >= MIN_MOVES) pairs.push({ tc: rec.tc, a, b });
  }
}

const sum = (xs) => xs.reduce((x, y) => x + y, 0);
function summary(list) {
  const agg = (k, f) => sum(list.map((p) => p[k][f]));
  const lossA = agg("a", "loss") / agg("a", "n");
  const lossB = agg("b", "loss") / agg("b", "n");
  const topA = agg("a", "top") / agg("a", "n");
  const topB = agg("b", "top") / agg("b", "n");
  const onlyA = agg("a", "found") / agg("a", "faced");
  const onlyB = agg("b", "found") / agg("b", "faced");
  return {
    playerGames: list.length,
    movesShallow: agg("a", "n"),
    movesDeep: agg("b", "n"),
    lossShallow: +lossA.toFixed(1), lossDeep: +lossB.toFixed(1), lossRatio: +(lossB / lossA).toFixed(3),
    topShallow: +topA.toFixed(4), topDeep: +topB.toFixed(4), topDiff: +(topB - topA).toFixed(4),
    onlyShallow: +onlyA.toFixed(4), onlyDeep: +onlyB.toFixed(4), onlyDiff: +(onlyB - onlyA).toFixed(4),
    onlyFacedShallow: agg("a", "faced"), onlyFacedDeep: agg("b", "faced"),
  };
}

const out = { all: summary(pairs) };
for (const tc of [...new Set(pairs.map((p) => p.tc))].sort()) out[tc] = summary(pairs.filter((p) => p.tc === tc));
console.table(out);
fs.writeFileSync(path.join(dir, `depth-${aArg}-vs-${bArg}.json`), JSON.stringify(out, null, 1));
