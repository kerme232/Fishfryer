// Stockfish in a Web Worker, talked to over UCI.
//
// Only FishFryer's own extension pages create an Engine, and only for positions from
// finished games. kill() ends the worker at once. The killswitch calls it as soon as a live
// game appears, and any search in progress rejects with EngineKilled.
// An out-of-date copy (shared/release.js) won't start the engine, and nor will a switched-off
// one (shared/available.js).

import { isExpired, EXPIRED_MESSAGE } from "../shared/release.js";
import { AVAILABLE, COMING_SOON_MESSAGE } from "../shared/available.js";

export const ENGINE_NAME = "Stockfish 19";
export const ENGINE_ID = "sf19"; // part of cache keys: change it when the engine changes
// A search normally stops at its depth. This cap only catches the rare position that would
// take far longer; we keep the depth it reached and save that with it.
export const MAX_MOVETIME = 60000;

export class EngineKilled extends Error {
  constructor() {
    super("The engine was stopped");
    this.name = "EngineKilled";
  }
}

// One UCI "info" line -> { depth, multipv, score: { cp } | { mate }, bound, nodes, time, pv: [uci, ...] } or null.
export function parseInfo(line) {
  if (!line.startsWith("info ") || line.startsWith("info string")) return null;
  const t = line.split(/\s+/);
  const info = { multipv: 1 };
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case "depth": info.depth = Number(t[++i]); break;
      case "seldepth": info.seldepth = Number(t[++i]); break;
      case "multipv": info.multipv = Number(t[++i]); break;
      case "nodes": info.nodes = Number(t[++i]); break;
      case "nps": info.nps = Number(t[++i]); break;
      case "time": info.time = Number(t[++i]); break;
      case "hashfull": case "tbhits": case "currmovenumber": case "currmove": i++; break;
      case "score": {
        const kind = t[++i];
        const value = Number(t[++i]);
        if (kind === "cp") info.score = { cp: value };
        else if (kind === "mate") info.score = { mate: value };
        if (t[i + 1] === "lowerbound" || t[i + 1] === "upperbound") info.bound = t[++i];
        break;
      }
      case "wdl": i += 3; break;
      case "pv": info.pv = t.slice(i + 1); i = t.length; break;
      default: break;
    }
  }
  if (info.depth == null || !info.score || !info.pv || !info.pv.length) return null;
  return info;
}

// The deepest depth that reported every line we expect. Failing that, the newest line per rank.
export function pickLines(byDepth, expect) {
  const depths = [...byDepth.keys()].sort((a, b) => b - a);
  for (const d of depths) {
    const lines = byDepth.get(d);
    if (lines.size >= expect) return { depth: d, lines: [...lines.values()].sort((a, b) => a.multipv - b.multipv).slice(0, expect) };
  }
  const newest = new Map();
  for (const d of depths.slice().reverse()) for (const [k, info] of byDepth.get(d)) newest.set(k, info);
  return { depth: depths[0] || 0, lines: [...newest.values()].sort((a, b) => a.multipv - b.multipv).slice(0, expect) };
}

export class Engine {
  constructor(url = new URL("./stockfish-19-single.js", import.meta.url)) {
    this.url = url;
    this.worker = null;
    this.waiter = null;
    this.search = null;
    this.multipv = 0;
    this.ready = null;
  }

  get running() {
    return !!this.worker;
  }

  start() {
    if (this.worker) return this.ready;
    if (!AVAILABLE) return Promise.reject(new Error(COMING_SOON_MESSAGE));
    if (isExpired()) return Promise.reject(new Error(EXPIRED_MESSAGE));
    const worker = new Worker(this.url);
    this.worker = worker;
    this.multipv = 0;
    worker.onmessage = (e) => this.onLine(String(e.data));
    worker.onerror = (e) => {
      e.preventDefault();
      this.fail(new Error("The engine crashed"));
    };
    this.ready = (async () => {
      await this.command("uci", /^uciok/);
      this.send("setoption name Hash value 64");
      await this.command("isready", /^readyok/);
    })();
    this.ready.catch(() => {});
    return this.ready;
  }

  send(cmd) {
    if (this.worker) this.worker.postMessage(cmd);
  }

  command(cmd, until) {
    return new Promise((resolve, reject) => {
      if (!this.worker) return reject(new EngineKilled());
      this.waiter = { until, resolve, reject };
      this.send(cmd);
    });
  }

  onLine(line) {
    if (this.search && line.startsWith("info ")) {
      const info = parseInfo(line);
      if (info && !info.bound) {
        let lines = this.search.byDepth.get(info.depth);
        if (!lines) this.search.byDepth.set(info.depth, (lines = new Map()));
        lines.set(info.multipv, info);
      }
    }
    if (this.waiter && this.waiter.until.test(line)) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve(line);
    }
  }

  fail(err) {
    const w = this.waiter;
    this.waiter = null;
    this.kill();
    if (w) w.reject(err);
  }

  async newGame() {
    await this.start();
    this.send("ucinewgame");
    await this.command("isready", /^readyok/);
  }

  // Searches one position. expect = how many lines to return (at most the number of legal moves).
  async analyse(fen, { depth = 18, multipv = 3, expect = multipv, movetime = MAX_MOVETIME } = {}) {
    await this.start();
    if (this.multipv !== multipv) {
      this.send(`setoption name MultiPV value ${multipv}`);
      this.multipv = multipv;
    }
    this.search = { byDepth: new Map() };
    this.send(`position fen ${fen}`);
    const done = await this.command(`go depth ${depth} movetime ${movetime}`, /^bestmove/);
    const { byDepth } = this.search;
    this.search = null;
    const picked = pickLines(byDepth, expect);
    return { depth: picked.depth, lines: picked.lines, bestmove: done.split(/\s+/)[1] };
  }

  kill() {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    this.search = null;
    this.ready = null;
    const w = this.waiter;
    this.waiter = null;
    if (w) w.reject(new EngineKilled());
  }
}
