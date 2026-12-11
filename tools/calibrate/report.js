// Calibration, step 5: the tables for docs/calibration.md, from tools/calibrate/results.json.
//
//   node tools/calibrate/report.js > /tmp/tables.md

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const R = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/calibrate/results.json"), "utf8"));
const n = (x) => Math.round(x).toLocaleString("en-US");
const pct = (x) => (x === null || x === undefined ? "–" : `${x}%`);
const oneIn = (x) => (!x ? "–" : `1 in ${n(100 / x >= 100 ? Math.round(100 / x / 10) * 10 : Math.round(100 / x))}`);
const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const out = [];

out.push("### Sample\n");
out.push(table(["Time class", "Honest player-games (8+ telling moves)"], Object.entries(R.sample.byTimeClass).map(([tc, c]) => [tc, n(c)])));
out.push(`\n${n(R.sample.honestPlayerGames)} honest player-games, ${n(R.sample.moves)} telling moves, ${n(R.sample.honestOwners)} players with several games. `
  + `${n(R.sample.excluded)} player-games left out (closed accounts, titled players). `
  + `${n(R.sample.fairPlayPlayerGames)} player-games by ${n(R.sample.fairPlayAccounts)} accounts closed for fair-play violations.\n`);

out.push("### Typical values\n");
for (const [tc, rows] of Object.entries(R.model.curves)) {
  out.push(`**${tc}**\n`);
  out.push(table(["Rating", "Average loss (cp)", "Top move", "Only moves found"], rows.map(([r, l, t, o]) => [String(r), l.toFixed(1), `${(t * 100).toFixed(1)}%`, `${(o * 100).toFixed(1)}%`])));
  out.push("");
}

out.push("### Spread and correlation\n");
const s = R.model.spread;
out.push(table(["", "Move to move", "Game to game", "Player to player"], [
  ["Average loss (share of the typical loss)", `${s.lossMove}× the mean per move`, pct(+(s.lossGame * 100).toFixed(1)), pct(+(s.lossPlayer * 100).toFixed(1))],
  ["Top move (percentage points)", `${s.topMove}× a coin's`, (s.topGame * 100).toFixed(1), (s.topPlayer * 100).toFixed(1)],
  ["Only moves found (percentage points)", `${s.onlyMove}× a coin's`, (s.onlyGame * 100).toFixed(1), (s.onlyPlayer * 100).toFixed(1)],
]));
out.push(`\nCorrelation between the signals in one game: ${R.model.rho}; across a player's games it grows by ${R.model.rhoGrowth} × (1 − 1/games).\n`);

const rateRows = (obj, keys) => keys.filter((k) => obj[k]).map((k) => [k, n(obj[k].judged), `${pct(obj[k].unusualOrMore)} (${oneIn(obj[k].unusualOrMore)})`, `${pct(obj[k].veryUnusual)} (${oneIn(obj[k].veryUnusual)})`, pct(obj[k].anyPattern), pct(obj[k].anything)]);
const head = ["", "Judged", "Unusual or more", "Very unusual", "A pattern", "Anything"];

out.push("### False alarms: honest players, one game (cross-validated)\n");
const g = R.falseAlarms.oneGame;
out.push(table(head, rateRows(g, ["all", ...Object.keys(g).filter((k) => k.startsWith("tc:")), ...Object.keys(g).filter((k) => k.startsWith("band:"))])));
out.push("\n### False alarms: an honest player's games together (cross-validated)\n");
const p = R.falseAlarms.pooled;
out.push(table(head, rateRows(p, ["all", ...Object.keys(p).filter((k) => k !== "all")])));
if (R.oldModel) {
  out.push("\n### The old, guessed values on the same honest games\n");
  out.push(table(head, rateRows({ "one game": R.oldModel.oneGame.all, "games together": R.oldModel.pooled.all, "fair-play closures, one game": R.oldModel.fairPlayOneGame.all }, ["one game", "games together", "fair-play closures, one game"])));
}

out.push("\n### Engine moves swapped into honest games (cross-validated)\n");
out.push(table(["Engine's move on", "One game: unusual or more", "One game: very unusual", "Games together: unusual or more", "Games together: very unusual"],
  Object.entries(R.engineShare).map(([k, v]) => [`${k} of moves`, pct(v.oneGame.all?.unusualOrMore), pct(v.oneGame.all?.veryUnusual), pct(v.pooled.all?.unusualOrMore), pct(v.pooled.all?.veryUnusual)])));

out.push("\n### Accounts closed for fair-play violations\n");
out.push(table(head, rateRows({ "one game": R.fairPlay.oneGame.all, "all their games together": R.fairPlay.pooled.all }, ["one game", "all their games together"])));
console.log(out.join("\n"));
