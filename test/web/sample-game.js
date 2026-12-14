// The home page's sample game (website/demo-data.js) as chess.com hands a game over: the same
// moves and clock times, in the same shape tools/website/make-game.mjs wrote it, so checking it
// gives the home page's result (a shift from move 27 for White, typical over the whole game).

import fs from "node:fs";
import path from "node:path";
import { WEBSITE } from "./server.js";

const clk = (s) => {
  const t = Math.max(0, s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = (t % 60).toFixed(1).padStart(4, "0");
  return `${h}:${String(m).padStart(2, "0")}:${sec}`;
};

export function sampleDemo() {
  const src = fs.readFileSync(path.join(WEBSITE, "demo-data.js"), "utf8");
  return new Function(`${src}; return DEMO;`)();
}

export function sampleGame() {
  const D = sampleDemo();
  const head = [
    ["Event", "Live Chess"], ["Site", "Chess.com"], ["Date", "2026.11.14"], ["White", D.white.name], ["Black", D.black.name],
    ["Result", D.result], ["WhiteElo", String(D.white.rating)], ["BlackElo", String(D.black.rating)], ["TimeControl", String(D.base)], ["Termination", D.termination],
  ].map(([k, v]) => `[${k} "${v}"]`).join("\n");
  const body = D.plies.map((p, i) => `${i % 2 ? `${Math.floor(i / 2) + 1}...` : `${i / 2 + 1}.`} ${p.san} {[%clk ${clk(p.clock)}]}`).join(" ");
  return {
    url: "https://www.chess.com/game/live/100000000001",
    pgn: `${head}\n\n${body} ${D.result}`,
    time_control: String(D.base), time_class: D.timeClass, rated: true, rules: "chess", end_time: 1794700800,
    white: { username: D.white.name, rating: D.white.rating, result: "win" },
    black: { username: D.black.name, rating: D.black.rating, result: "resigned" },
  };
}
