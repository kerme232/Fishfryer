// Step 1 of the website's sample game (website/demo-data.js). Two made-up players play a rapid
// game: Stockfish picks moves with some randomness, roughly like a person, until move 26. Then
// White thinks for 131.4 s and plays the engine's best moves. Each try is analysed and scored
// by FishFryer's own code (like tools/calibrate does), and we keep the try that shows the
// mid-game shift best.
//   node tools/website/make-game.mjs <stockfish binary> <out.json> [firstSeed=1] [tries=30]
// Then: node tools/website/export-demo.mjs <out.json> website/demo-data.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { NativeEngine } = await import(`${R}/tools/calibrate/native-engine.js`);
const { analysePosition, analyseGame } = await import(`${R}/engine/analyse.js`);
const { Chess } = await import(`${R}/website/app/vendor/chess.js`);
const { parseGame, positionsOf } = await import(`${R}/website/app/forensics/pgn.js`);
const { moveStats } = await import(`${R}/website/app/forensics/moves.js`);
const { bookInfo } = await import(`${R}/website/app/forensics/book.js`);
const { assessPlayer, performanceRating } = await import(`${R}/website/app/forensics/score.js`);
const { anomalies } = await import(`${R}/website/app/forensics/moments.js`);
const { mulberry32 } = await import(`${R}/website/app/forensics/cusum.js`);

const [bin, outFile, firstSeed = "1", tries = "30"] = process.argv.slice(2);
const OPENING = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6"];
const val = (s, sign) => ("mate" in s ? (s.mate * sign > 0 ? 10000 : -10000) : s.cp * sign);

function pick(lines, sign, T, rnd) {
  const vs = lines.map((l) => val(l.score, sign));
  const ws = vs.map((v) => Math.exp(-(vs[0] - v) / T));
  let r = rnd() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < ws.length; i++) if ((r -= ws[i]) <= 0) return lines[i].uci;
  return lines[0].uci;
}
const clk = (s) => {
  const t = Math.max(0, s);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = (t % 60).toFixed(1).padStart(4, "0");
  return `${h}:${String(m).padStart(2, "0")}:${sec}`;
};
const lognorm = (rnd, median, sigma) => {
  const u = Math.max(1e-9, rnd()), v = rnd();
  return median * Math.exp(sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v));
};

async function play(seed, engine) {
  const rnd = mulberry32(seed);
  const chess = new Chess();
  const sans = [];
  for (const san of OPENING) sans.push(chess.move(san).san);
  let result = null, checked = false, at27 = null;
  while (!result) {
    const move = Math.floor(sans.length / 2) + 1;
    const color = chess.turn();
    const sign = color === "w" ? 1 : -1;
    const strong = color === "w" && move >= 27;
    if (color === "w" && move === 27 && !checked) {
      checked = true;
      const e = await analysePosition(engine, chess.fen(), 12, 1);
      at27 = val(e.lines[0].score, 1);
      if (at27 < -260 || at27 > -50) return { sans, result: `skip (eval at 27: ${at27})`, rnd };
    }
    const a = await analysePosition(engine, chess.fen(), strong ? 18 : 10, 4);
    if (!a.lines.length) break;
    const T = color === "w" ? (move >= 27 ? 0 : 130) : move >= 27 ? 55 : 120;
    const uci = T === 0 ? a.lines[0].uci : pick(a.lines, sign, T, rnd);
    const mv = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    sans.push(mv.san);
    if (chess.isGameOver()) result = chess.isCheckmate() ? (color === "w" ? "1-0" : "0-1") : "1/2-1/2";
    else if (color === "w" && move >= 34) {
      const e = await analysePosition(engine, chess.fen(), 12, 1);
      const v = val(e.lines[0].score, 1);
      if (v >= 500 || move >= 45) result = v >= 200 ? "1-0" : "1/2-1/2";
    }
  }
  return { sans, result: result || "1/2-1/2", rnd };
}

function clocksFor(sans, rnd) {
  const left = { w: 600, b: 600 };
  return sans.map((_, i) => {
    const color = i % 2 ? "b" : "w";
    const move = Math.floor(i / 2) + 1;
    let s;
    if (move === 1) s = color === "w" ? 0.6 : 1.4;
    else if (color === "w" && move === 27) s = 131.4;
    else if (color === "w" && move >= 28 && move <= 33) s = [4.2, 4.4, 4.1, 4.6, 4.3, 4.2][move - 28];
    else if (color === "w" && move > 33) s = 3.4 + rnd() * 1.8;
    else s = Math.min(48, Math.max(1.1, lognorm(rnd, color === "w" ? 7 : 9, 0.75)));
    s = Math.round(s * 10) / 10;
    left[color] -= s;
    return { spent: s, left: Math.round(left[color] * 10) / 10 };
  });
}

function pgnOf(sans, clocks, result, termination) {
  const head = [
    ["Event", "Live Chess"], ["Site", "Chess.com"], ["Date", "2026.11.14"], ["White", "subject_a"], ["Black", "opponent_b"],
    ["Result", result], ["WhiteElo", "1450"], ["BlackElo", "1462"], ["TimeControl", "600"], ["Termination", termination],
  ].map(([k, v]) => `[${k} "${v}"]`).join("\n");
  const body = sans.map((s, i) => `${i % 2 ? `${Math.floor(i / 2) + 1}...` : `${i / 2 + 1}.`} ${s} {[%clk ${clk(clocks[i].left)}]}`).join(" ");
  return `${head}\n\n${body} ${result}`;
}

const engine = new NativeEngine(bin);
await engine.start();
let bestFound = null;
for (let seed = Number(firstSeed); seed < Number(firstSeed) + Number(tries); seed++) {
  await engine.newGame();
  const { sans, result, rnd } = await play(seed, engine);
  if (result !== "1-0") { console.log(seed, "result", result, "moves", Math.ceil(sans.length / 2)); continue; }
  const clocks = clocksFor(sans, rnd);
  const lastW = sans.length % 2 ? sans.length : sans.length - 1;
  const termination = "subject_a won by resignation";
  const json = {
    url: "https://www.chess.com/game/live/100000000001", pgn: pgnOf(sans, clocks, result, termination), time_control: "600",
    time_class: "rapid", rated: true, rules: "chess", end_time: 1794700800,
    white: { username: "subject_a", rating: 1450, result: "win" }, black: { username: "opponent_b", rating: 1462, result: "resigned" },
  };
  const game = parseGame(json);
  const fens = positionsOf(game);
  await engine.newGame();
  const positions = await analyseGame(fens, { engine, lock: { waitUnlocked: async () => {} }, depth: 16 });
  const book = await bookInfo(game).catch(() => ({ plies: 0 }));
  const stats = moveStats(game, positions, { bookPlies: book.plies });
  const assess = Object.fromEntries(["w", "b"].map((c) => [c, assessPlayer({ stats, color: c, game, key: `${game.id}|${c}`, titles: {} })]));
  const anom = anomalies(stats, assess);
  const win = anom.windows.find((w) => w.color === "w");
  const onlyW = [...anom.byPly.entries()].filter(([ply, k]) => ply % 2 === 1 && k.includes("only") && stats[ply - 1].moveNumber >= 27).length;
  const a = assess.w;
  const { telling } = await import(`${R}/website/app/forensics/moves.js`);
  const tw = telling(stats, "w");
  const pre = tw.filter((x) => x.moveNumber < 27), post = tw.filter((x) => x.moveNumber >= 27);
  const mean = (xs) => (xs.length ? xs.reduce((u, x) => u + x.loss, 0) / xs.length : NaN);
  console.log(seed, `telling pre ${pre.length} cpl ${mean(pre).toFixed(0)} post ${post.length} cpl ${mean(post).toFixed(0)}`);
  console.log(seed, "moves", Math.ceil(sans.length / 2), "level", a.level, "z", a.z?.toFixed(2), "window", win ? `${win.fromMove}-${win.toMove} ${win.before.toFixed(0)}->${win.after.toFixed(0)} pause=${win.pause}` : "none", "only", onlyW, "patterns", a.patterns.map((p) => p.id).join(","), "setAside", (a.setAside || []).length, "black", assess.b.level);
  const score = (win ? 10 : 0) + (win && win.pause ? 5 : 0) + (win && win.fromMove === 27 ? 5 : 0) + Math.min(onlyW, 3) * 2 + (assess.b.level === "typical" ? 2 : 0);
  if (!bestFound || score > bestFound.score) bestFound = { score, seed, json, positions, depth: 16, book: book.plies };
  if (score >= 26) break;
}
engine.stop();
fs.writeFileSync(outFile, JSON.stringify(bestFound));
console.log("best seed", bestFound?.seed, "score", bestFound?.score);
