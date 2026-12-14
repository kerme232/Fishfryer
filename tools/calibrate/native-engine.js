// A native Stockfish process with the same interface as Engine in website/app/engine/uci.js,
// so website/app/engine/analyse.js can drive it unchanged. It uses the check page's settings
// (one thread, 64 MB hash, MultiPV 3, a new game per game, "go depth D movetime 60000"), so a
// native build of the same Stockfish gives the same lines as the website's build. We checked:
// identical lines and node counts at depth 16 on a game's positions.

import { spawn } from "node:child_process";
import { parseInfo, pickLines, MAX_MOVETIME } from "../../website/app/engine/uci.js";

export class NativeEngine {
  constructor(bin) {
    this.bin = bin;
    this.proc = null;
    this.waiter = null;
    this.search = null;
    this.multipv = 0;
    this.ready = null;
    this.buf = "";
  }

  get running() {
    return !!this.proc;
  }

  start() {
    if (this.proc) return this.ready;
    const p = spawn(this.bin, [], { stdio: ["pipe", "pipe", "ignore"] });
    this.proc = p;
    this.multipv = 0;
    this.buf = "";
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (d) => {
      this.buf += d;
      for (let i; (i = this.buf.indexOf("\n")) >= 0;) {
        const line = this.buf.slice(0, i).trimEnd();
        this.buf = this.buf.slice(i + 1);
        this.onLine(line);
      }
    });
    p.on("exit", () => {
      if (this.proc === p) this.proc = null;
      const w = this.waiter;
      this.waiter = null;
      if (w) w.reject(new Error("The engine exited"));
    });
    this.ready = (async () => {
      await this.command("uci", /^uciok/);
      this.send("setoption name Threads value 1");
      this.send("setoption name Hash value 64");
      await this.command("isready", /^readyok/);
    })();
    return this.ready;
  }

  send(cmd) {
    if (this.proc) this.proc.stdin.write(`${cmd}\n`);
  }

  command(cmd, until) {
    return new Promise((resolve, reject) => {
      if (!this.proc) return reject(new Error("The engine isn't running"));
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

  async newGame() {
    await this.start();
    this.send("ucinewgame");
    await this.command("isready", /^readyok/);
  }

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

  stop() {
    if (this.proc) this.proc.kill();
    this.proc = null;
  }
}
