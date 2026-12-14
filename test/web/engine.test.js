// The engine on the website: four parts that join back into the same file, served with the
// site's own headers, and searching exactly like the unsplit engine did.
//   npm run web

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { startSite, WEBSITE } from "./server.js";

const { chromium } = createRequire(import.meta.url)("playwright");
const ENGINE = path.join(WEBSITE, "app/engine");
const PARTS = [1, 2, 3, 4].map((i) => path.join(ENGINE, `stockfish-19.${i}`));
const SHA = "991bede2f253ebb08ff01fcc48270f4b9c8e66b12d5bd5f8d6f52eb3e3b3a740";
// Lines the unsplit engine gave (test/web/fixtures/engine-sf19.json): same depth, same answer.
const FIXTURE = JSON.parse(fs.readFileSync(new URL("./fixtures/engine-sf19.json", import.meta.url)));

let site, browser;
before(async () => {
  site = await startSite();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await site?.close();
});

test("the parts join back into the engine file, each small enough for Pages", () => {
  const hash = crypto.createHash("sha256");
  for (const p of PARTS) {
    const size = fs.statSync(p).size;
    assert.ok(size < 25 * 1024 * 1024, `${path.basename(p)} is ${size} bytes`);
    hash.update(fs.readFileSync(p));
  }
  assert.equal(hash.digest("hex"), SHA);
  assert.match(fs.readFileSync(path.join(ENGINE, "NOTICE.txt"), "utf8"), new RegExp(SHA));
});

test("engine parts are cached for good, the rest is checked every time", async () => {
  const part = await fetch(site.url + "/app/engine/stockfish-19.1", { method: "HEAD" });
  assert.equal(part.headers.get("cache-control"), "public, max-age=31536000, immutable");
  const worker = await fetch(site.url + "/app/engine/worker.js", { method: "HEAD" });
  assert.equal(worker.headers.get("cache-control"), "no-cache");
  assert.match(worker.headers.get("content-security-policy"), /script-src 'self' 'wasm-unsafe-eval'/);
});

test("the engine starts on the site and searches like the unsplit one", async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(site.url + "/");
  const got = await page.evaluate(async ({ positions, depth, multipv }) => {
    const { Engine } = await import("/app/engine/uci.js");
    const engine = new Engine();
    const loads = [];
    engine.onLoad = (got, total) => loads.push([got, total]);
    const out = [];
    for (const { fen } of positions) {
      await engine.newGame();
      const r = await engine.analyse(fen, { depth, multipv, expect: multipv });
      out.push({ fen, depth: r.depth, bestmove: r.bestmove, lines: r.lines.map((l) => ({ multipv: l.multipv, score: l.score, pv: l.pv.slice(0, 4) })) });
    }
    engine.kill();
    return { out, loads };
  }, FIXTURE);
  assert.deepEqual(got.out, FIXTURE.positions);
  assert.deepEqual(errors, []);
  // The page hears how much of the engine file has arrived, in order, up to all of it.
  assert.ok(got.loads.length > 10, `${got.loads.length} progress lines`);
  assert.ok(got.loads.every(([n, total], i) => total === 99169054 && n <= total && (i === 0 || n >= got.loads[i - 1][0])));
  assert.deepEqual(got.loads.at(-1), [99169054, 99169054]);
  await page.close();
});

test("kill() stops a search at once", async () => {
  const page = await browser.newPage();
  await page.goto(site.url + "/");
  const result = await page.evaluate(async () => {
    const { Engine, EngineKilled } = await import("/app/engine/uci.js");
    const engine = new Engine();
    await engine.newGame();
    const search = engine.analyse("r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8", { depth: 40 });
    setTimeout(() => engine.kill(), 300);
    try { await search; return "finished"; } catch (e) { return e instanceof EngineKilled ? "killed" : String(e); }
  });
  assert.equal(result, "killed");
  await page.close();
});

test("analyseGame runs a whole game and stops when asked", async () => {
  const page = await browser.newPage();
  await page.goto(site.url + "/");
  const out = await page.evaluate(async () => {
    const { Engine } = await import("/app/engine/uci.js");
    const { analyseGame } = await import("/app/engine/analyse.js");
    const engine = new Engine();
    // 1. f3 e5 2. g4 Qh4#
    const fens = [
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      "rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1",
      "rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2",
      "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2",
      "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3",
    ];
    const seen = [];
    const results = await analyseGame(fens, { engine, depth: 10, onPosition: (i) => seen.push(i) });
    const whole = { seen, terminal: results.map((r) => r.terminal), lines: results.map((r) => r.lines.length), mateIn1: results[3].lines[0].score };
    const ctl = new AbortController();
    const long = analyseGame(Array(30).fill(fens[0]), { engine, depth: 24, signal: ctl.signal });
    setTimeout(() => ctl.abort(), 300);
    let stopped;
    try { await long; stopped = "finished"; } catch (e) { stopped = e.name; }
    return { whole, stopped, running: engine.running };
  });
  assert.deepEqual(out.whole.seen, [0, 1, 2, 3, 4]);
  assert.deepEqual(out.whole.terminal, [null, null, null, null, "checkmate"]);
  assert.deepEqual(out.whole.lines, [3, 3, 3, 3, 0]);
  assert.deepEqual(out.whole.mateIn1, { mate: -1 }); // Black to move mates: scores are from White's side
  assert.equal(out.stopped, "AbortError");
  assert.equal(out.running, false);
  await page.close();
});
