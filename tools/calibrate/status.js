// Calibration, step 3: who was honest, and a set of games by accounts chess.com closed
// for fair-play violations.
//
//   NODE_USE_ENV_PROXY=1 node tools/calibrate/status.js <data folder> [extra=3000]
//
// 1. Looks up the account status of every player in games.jsonl. Closed accounts are left
//    out of the honest sample (fit.js reads statuses.json).
// 2. Looks up `extra` more players from the collector's pool of opponents, to find more
//    accounts closed for fair-play violations.
// 3. For each of those, keeps up to CLOSED_GAMES of their latest rated games (bullet, blitz,
//    rapid, daily): the games just before the account was closed. Written to closed.jsonl in the
//    same format as games.jsonl, owner = the closed account.
// Resumable: statuses.json and closed.jsonl grow as it goes.
//
// A closed account didn't necessarily cheat in every game, so these games measure how often
// FishFryer notices *something* in games of caught players, not how often it catches a
// cheated game.

import fs from "node:fs";
import path from "node:path";
import { get, enc, usable, recentGames, counter } from "./api.js";

const CLOSED_GAMES = 4;
const FAIR_PLAY = "closed:fair_play_violations";
const [dir, extraArg = "3000"] = process.argv.slice(2);
if (!dir) throw new Error("usage: status.js <data folder> [extra]");
const statusPath = path.join(dir, "statuses.json");
const closedPath = path.join(dir, "closed.jsonl");
const state = JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8"));
const statuses = fs.existsSync(statusPath) ? JSON.parse(fs.readFileSync(statusPath, "utf8")) : {};
const save = () => fs.writeFileSync(statusPath, JSON.stringify(statuses));
const bandOf = (r) => (r >= 200 && r < 2200 ? Math.floor(r / 200) * 200 : null);

const inGames = new Set();
for (const line of fs.readFileSync(path.join(dir, "games.jsonl"), "utf8").split("\n")) {
  if (!line.trim()) continue;
  const { game } = JSON.parse(line);
  for (const side of [game.white, game.black]) if (side && side.username) inGames.add(side.username.toLowerCase());
}
const pool = Object.keys(state.pool).filter((u) => !inGames.has(u)).sort(() => Math.random() - 0.5);
const todo = [...inGames, ...pool.slice(0, Number(extraArg))].filter((u) => !(u in statuses));
console.log(`${inGames.size} players in games, ${todo.length} statuses to look up`);

const collected = new Set();
if (fs.existsSync(closedPath)) {
  for (const line of fs.readFileSync(closedPath, "utf8").split("\n")) if (line.trim()) collected.add(JSON.parse(line).owner);
}

async function collectClosed(user) {
  if (collected.has(user)) return;
  collected.add(user);
  const games = (await recentGames(user, 3)).filter((g) => usable(g));
  let kept = 0;
  for (const g of games) {
    if (kept >= CLOSED_GAMES) break;
    const me = [g.white, g.black].find((s) => s.username.toLowerCase() === user);
    if (!me) continue;
    fs.appendFileSync(closedPath, `${JSON.stringify({ url: g.url, owner: user, tc: g.time_class, band: bandOf(me.rating), game: g, closed: true })}\n`);
    kept++;
  }
}

let done = 0;
let lastReport = Date.now();
for (const user of todo) {
  const profile = await get(`player/${enc(user)}`);
  statuses[user] = profile ? { s: String(profile.status || ""), t: String(profile.title || "") } : { s: "missing", t: "" };
  done++;
  if (statuses[user].s === FAIR_PLAY) await collectClosed(user);
  if (done % 50 === 0) save();
  if (Date.now() - lastReport > 60000) {
    lastReport = Date.now();
    const fp = Object.values(statuses).filter((x) => x.s === FAIR_PLAY).length;
    console.log(`${new Date().toISOString().slice(11, 19)} ${done}/${todo.length} looked up, ${fp} fair-play closures, ${counter.requests} requests`);
  }
}
// Fair-play closures found earlier whose games weren't collected yet.
for (const [user, x] of Object.entries(statuses)) if (x.s === FAIR_PLAY) await collectClosed(user);
save();
const tally = {};
for (const x of Object.values(statuses)) tally[x.s] = (tally[x.s] || 0) + 1;
console.log(`Done: ${JSON.stringify(tally)}; ${collected.size} closed accounts' games collected`);
