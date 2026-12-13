// Step 2 of the website's sample game: turns make-game.mjs's output into website/demo-data.js
// and scores it with FishFryer's own code (moveStats, assessPlayer, anomalies).
//   node tools/website/export-demo.mjs <game.json> website/demo-data.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { parseGame } = await import(`${R}/forensics/pgn.js`);
const { moveStats, telling } = await import(`${R}/forensics/moves.js`);
const { assessPlayer, performanceRating } = await import(`${R}/forensics/score.js`);
const { anomalies } = await import(`${R}/forensics/moments.js`);
const { bits, zText, rarityText, iprText } = await import(`${R}/ui/forensic-text.js`);

const [inFile, outFile] = process.argv.slice(2);
const best = JSON.parse(fs.readFileSync(inFile, "utf8"));
const game = parseGame(best.json);
const stats = moveStats(game, best.positions, { bookPlies: best.book });
const assess = Object.fromEntries(["w", "b"].map((c) => [c, assessPlayer({ stats, color: c, game, key: `${game.id}|${c}`, titles: {} })]));
const anom = anomalies(stats, assess);
const win = anom.windows.find((w) => w.color === "w");
const evalOf = (pos) => {
  if (!pos) return null;
  if (pos.terminal === "checkmate") return pos.sideToMove === "w" ? -10000 : 10000;
  if (pos.terminal) return 0;
  const s = pos.lines[0].score;
  return "mate" in s ? (s.mate > 0 ? 10000 : -10000) : s.cp;
};
const tellSet = new Set(["w", "b"].flatMap((c) => telling(stats, c).map((s) => s.ply)));
const plies = stats.map((s, i) => ({
  n: s.moveNumber, c: s.color, san: s.san, from: s.uci.slice(0, 2), to: s.uci.slice(2, 4),
  fen: game.plies[i].fenAfter.split(" ")[0],
  ev: evalOf(best.positions[i + 1]),
  best: s.bestSan, rank: s.rank, loss: s.loss === null ? null : Math.round(s.loss),
  gap: s.gap === null ? null : Math.round(s.gap), spent: s.spent, clock: s.clock,
  marks: anom.byPly.get(s.ply) || [], telling: tellSet.has(s.ply), opening: !!s.opening,
}));
const a = assess.w;
const tw = telling(stats, "w");
const mean = (xs) => (xs.length ? xs.reduce((u, x) => u + x.loss, 0) / xs.length : null);
const pre = tw.filter((s) => win && s.moveNumber < win.fromMove);
const post = tw.filter((s) => win && s.moveNumber >= win.fromMove);
const ipr = performanceRating([{ stats, color: "w", game }]);
const it = iprText(ipr);
const freezePly = plies.find((p) => p.c === "w" && p.marks.includes("freeze"));
const data = {
  white: game.white, black: game.black, result: game.result, termination: game.termination,
  timeClass: game.timeClass, base: game.timeControl.base, startFen: game.startFen.split(" ")[0],
  plies,
  w: {
    level: a.level, z: a.z, zText: zText(a.z), rarity: rarityText(a.rarity), moves: a.moves,
    cpl: mean(tw), top1: tw.filter((s) => s.rank === 1).length / tw.length,
    turning: a.turning ? { found: a.turning.found, faced: a.turning.faced, expected: a.turning.expected } : null,
    variety: a.variety ? { bits: bits(a.variety.spread), expected: a.variety.expected ? bits(a.variety.expected) : null } : null,
    ipr: { value: it.value, range: it.range, narrow: it.narrow },
    window: win ? { from: win.fromMove, to: win.toMove, fromPly: win.fromPly, toPly: win.toPly, n: win.n, top: win.top, before: win.before, after: win.after, p: win.p, pause: win.pause } : null,
    pre: { n: pre.length, cpl: mean(pre), top1: pre.length ? pre.filter((s) => s.rank === 1).length / pre.length : null },
    post: { n: post.length, cpl: mean(post), top1: post.length ? post.filter((s) => s.rank === 1).length / post.length : null },
    freeze: freezePly ? { n: freezePly.n, spent: freezePly.spent } : null,
    patterns: a.patterns.map((p) => p.id), notes: a.notes,
  },
  b: { level: assess.b.level, z: assess.b.z, zText: zText(assess.b.z) },
};
fs.writeFileSync(outFile, `// Sample game for the demo: made-up players, moves played by Stockfish with human-like\n// sampling, scored by FishFryer's own code. Generated; do not edit.\nconst DEMO = ${JSON.stringify(data)};\n`);
console.log(JSON.stringify({ ...data, plies: data.plies.length }, null, 1).slice(0, 3000));
