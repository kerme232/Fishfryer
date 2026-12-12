// Calibration, step 5: prints the tables for docs/calibration.md from tools/calibrate/results.json.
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

if (R.moveModel && R.moveModel.check) {
  const c = R.moveModel.check;
  out.push("### The per-move model, on players it wasn't fitted on\n");
  out.push(table(["", "Rating only", "Per-move model"], [
    [`Top-move chances: log loss over ${n(c.moves)} moves (lower is better)`, String(c.topLogLoss.ratingOnly), String(c.topLogLoss.positions)],
    [`Average loss: squared relative miss per game, ${n(c.lossRelativeVariance.games)} games (lower is better)`, String(c.lossRelativeVariance.ratingOnly), String(c.lossRelativeVariance.positions)],
  ]));
  out.push("");
}

out.push("### Spread and correlation\n");
const s = R.model.spread;
out.push(table(["", "Move to move", "Game to game", "Player to player"], [
  ["Average loss (share of the expected loss)", `${s.lossMove}× the expected loss per move`, pct(+(s.lossGame * 100).toFixed(1)), pct(+(s.lossPlayer * 100).toFixed(1))],
  ["Top move (percentage points)", s.topMove === 1 ? "the per-move chances" : `${s.topMove}× a coin's`, (s.topGame * 100).toFixed(1), (s.topPlayer * 100).toFixed(1)],
  ["Only moves found (percentage points)", s.onlyMove === 1 ? "the per-move chances" : `${s.onlyMove}× a coin's`, (s.onlyGame * 100).toFixed(1), (s.onlyPlayer * 100).toFixed(1)],
]));
out.push(`\nCorrelation between the signals in one game: ${R.model.rho}; ${R.model.rhoGrowth
  ? `across a player's games it grows by ${R.model.rhoGrowth} × (1 − 1/games).`
  : "the same across a player's games."}\n`);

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

if (R.engineShareWeak) {
  const w = R.engineShareWeak;
  out.push(`\n### The same with a weaker engine (Stockfish's first choice ${Math.round(w.agree * 100)}% of the time, else its second)\n`);
  out.push(table(["Engine's move on", "One game: unusual or more", "One game: very unusual", "Games together: unusual or more", "Games together: very unusual"],
    Object.entries(w).filter(([k]) => k !== "agree").map(([k, v]) => [`${k} of moves`, pct(v.oneGame.all?.unusualOrMore), pct(v.oneGame.all?.veryUnusual), pct(v.pooled.all?.unusualOrMore), pct(v.pooled.all?.veryUnusual)])));
}

out.push("\n### Accounts closed for fair-play violations\n");
out.push(table(head, rateRows({ "one game": R.fairPlay.oneGame.all, "all their games together": R.fairPlay.pooled.all }, ["one game", "all their games together"])));

if (R.fairPlayFresh) {
  out.push("\n### The fresh check: closed accounts' games analysed after the measures were chosen\n");
  out.push(table(head, rateRows({ "one game": R.fairPlayFresh.oneGame.all, "all their games together": R.fairPlayFresh.pooled.all }, ["one game", "all their games together"])));
}

if (R.selective) {
  out.push("\n### A move or two a game: honest games with one or two moves swapped for the engine's at tense moments\n");
  out.push(table(head, rateRows(Object.fromEntries(Object.entries(R.selective).flatMap(([k, v]) => [
    [`${k}, one game`, v.oneGame.all], [`${k}, games together`, v.pooled.all]])), Object.keys(R.selective).flatMap((k) => [`${k}, one game`, `${k}, games together`]))));
}

if (R.manyGames) {
  const sizes = [...new Set(Object.values(R.manyGames).flatMap((v) => Object.keys(v)))];
  out.push("\n### Many games of one player (a separate sample, never fitted on)\n");
  out.push("Unusual or more / very unusual / turning-point pattern, with the number of players judged.\n");
  out.push(table(["", ...sizes], Object.entries(R.manyGames).map(([k, v]) => [k, ...sizes.map((z) => (v[z]
    ? `${pct(v[z].unusualOrMore)} / ${pct(v[z].veryUnusual)} / ${pct(v[z].turningPoints)} (${n(v[z].judged)})` : "–"))])));
}

if (R.performanceRating) {
  out.push("\n### Performance rating on honest games the model hadn't seen\n");
  const label = { oneGame: "one game", pooled: "a player's few games" };
  out.push(table(["", "Samples", "Own rating inside the range", "Median miss", "Median range width", "Range open at one end"],
    Object.entries(R.performanceRating).map(([k, v]) => [label[k] || k, n(v.samples), pct(v.insideRange), n(v.medianAbsError), n(v.medianWidth), pct(v.openEnded)])));
}

if (R.ratingOnly) {
  const RO = R.ratingOnly;
  const both = (label, a, b) => [label, `${pct(a?.unusualOrMore)} / ${pct(a?.veryUnusual)}`, `${pct(b?.unusualOrMore)} / ${pct(b?.veryUnusual)}`];
  out.push("\n### Per-move model against the rating alone (unusual or more / very unusual)\n");
  out.push(table(["", "Per-move model (shipped)", "Rating only"], [
    both("Honest, one game", R.falseAlarms.oneGame.all, RO.falseAlarms.oneGame.all),
    both("Honest, games together", R.falseAlarms.pooled.all, RO.falseAlarms.pooled.all),
    ...Object.keys(R.engineShare).flatMap((k) => [
      both(`Engine on ${k} of moves, one game`, R.engineShare[k].oneGame.all, RO.engineShare[k].oneGame.all),
      both(`Engine on ${k} of moves, games together`, R.engineShare[k].pooled.all, RO.engineShare[k].pooled.all),
    ]),
    both("Fair-play closures, one game", R.fairPlay.oneGame.all, RO.fairPlay.oneGame.all),
    both("Fair-play closures, all their games", R.fairPlay.pooled.all, RO.fairPlay.pooled.all),
  ]));
}
console.log(out.join("\n"));
