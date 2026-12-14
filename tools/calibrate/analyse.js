// Calibration, step 2: analyse every position of every collected game the same way the
// extension does (engine/analyse.js), with a native build of the same Stockfish.
//
//   node tools/calibrate/analyse.js <data folder> <stockfish binary> [depth=16] [workers=4] [input=games.jsonl]
//
// Writes one <data folder>/analysis-d<depth>/<id>.json per game ({ url, depth, positions }).
// Games already there are skipped, so you can stop it and run it again.
// MULTIPV (environment) keeps that many engine lines instead of the extension's 3, written to
// analysis-d<depth>-pv<n>/. It's for testing whether more lines tell us more.

import fs from "node:fs";
import path from "node:path";
import { parseGame, positionsOf } from "../../website/app/forensics/pgn.js";
import { analyseGame, MULTIPV } from "../../engine/analyse.js";
import { NativeEngine } from "./native-engine.js";
import { idOf } from "./data.js";

const [dir, bin, depthArg = "16", workersArg = "4", input = "games.jsonl"] = process.argv.slice(2);
if (!dir || !bin) throw new Error("usage: analyse.js <data folder> <stockfish binary> [depth] [workers] [input]");
const depth = Number(depthArg);
const multipv = Number(process.env.MULTIPV || MULTIPV);
const out = path.join(dir, multipv === MULTIPV ? `analysis-d${depth}` : `analysis-d${depth}-pv${multipv}`);
fs.mkdirSync(out, { recursive: true });

const noLock = { waitUnlocked: async () => {} };

const seen = new Set();
const queue = [];
for (const line of fs.readFileSync(path.join(dir, input), "utf8").split("\n")) {
  if (!line.trim()) continue;
  const rec = JSON.parse(line);
  const id = idOf(rec.url);
  if (seen.has(id)) continue;
  seen.add(id);
  if (!fs.existsSync(path.join(out, `${id}.json`))) queue.push({ id, rec });
}
const total = queue.length;
let done = 0;
let positions = 0;
const t0 = Date.now();
console.log(`${total} games to analyse at depth ${depth} (${seen.size - total} already done)`);

async function worker() {
  const engine = new NativeEngine(bin);
  for (let job; (job = queue.shift());) {
    let game;
    try {
      game = parseGame(job.rec.game);
    } catch (err) {
      fs.writeFileSync(path.join(out, `${job.id}.json`), JSON.stringify({ url: job.rec.url, depth, error: err.message }));
      done++;
      continue;
    }
    const fens = positionsOf(game);
    const results = await analyseGame(fens, { engine, lock: noLock, depth, multipv });
    fs.writeFileSync(path.join(out, `${job.id}.json`), JSON.stringify({ url: job.rec.url, depth, positions: results }));
    done++;
    positions += fens.length;
  }
  engine.stop();
}

const timer = setInterval(() => {
  const mins = (Date.now() - t0) / 60000;
  const rate = done / mins;
  console.log(`${new Date().toISOString().slice(11, 19)} ${done}/${total} games, ${positions} positions, ${rate.toFixed(1)} games/min, about ${rate ? Math.round((total - done) / rate) : "?"} min left`);
}, 60000);
await Promise.all(Array.from({ length: Number(workersArg) }, worker));
clearInterval(timer);
console.log(`Done: ${done} games in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
