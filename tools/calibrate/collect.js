// Calibration, step 1: collect a sample of finished games from chess.com's public API.
//
//   NODE_USE_ENV_PROXY=1 node tools/calibrate/collect.js <data folder>
//
// Settings (environment, defaults in parentheses): TIME_CLASSES (bullet,blitz,rapid), OWNERS
// per time class and rating band (8), GAMES per owner (4) and MONTHS of archives to read (2).
// For 30 games per owner, to see how scores add up over many games, look back further:
//
//   OWNERS=1 GAMES=30 MONTHS=6 NODE_USE_ENV_PROXY=1 node tools/calibrate/collect.js <other folder>
//
// We pick players ("owners") across rating bands and time classes, and keep each owner's
// latest few rated standard games in that time class. We start from random players on a few
// countries' public lists, plus the opponents of titled players (to reach the higher bands).
// After that, opponents seen in fetched games fill the bands that are still short. Titled
// players and closed accounts are never owners. One request at a time, 350 ms apart.
//
// Output goes in the data folder, never in the repository, because it holds usernames:
//   games.jsonl   one line per game: { url, owner, tc, band, game }
//   state.json    progress, so an interrupted run can carry on
// Run it again to resume. It stops once every band is full.

import fs from "node:fs";
import path from "node:path";
import { get, enc, usable, recentGames, counter } from "./api.js";

export const TIME_CLASSES = (process.env.TIME_CLASSES || "bullet,blitz,rapid").split(",");
export const BANDS = [200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000]; // [b, b + 200)
const OWNERS_PER_BUCKET = Number(process.env.OWNERS || 8);
const GAMES_PER_OWNER = Number(process.env.GAMES || 4);
const MONTHS_BACK = Number(process.env.MONTHS || 2);
const COUNTRIES = ["IS", "NZ", "NO", "IE", "FI", "DK", "SG", "ZA", "PT", "CZ"];
const TITLED = ["CM", "NM", "WCM", "WFM", "FM"];

const dir = process.argv[2];
if (!dir) throw new Error("usage: collect.js <data folder>");
fs.mkdirSync(dir, { recursive: true });
const statePath = path.join(dir, "state.json");
const gamesPath = path.join(dir, "games.jsonl");

const bandOf = (r) => (r >= 200 && r < 2200 ? Math.floor(r / 200) * 200 : null);
const bucketKey = (tc, band) => `${tc}|${band}`;
const rand = (n) => Math.floor(Math.random() * n);

// ---- state ----------------------------------------------------------------------------------------

const state = fs.existsSync(statePath)
  ? JSON.parse(fs.readFileSync(statePath, "utf8"))
  : { visited: {}, pool: {}, seeds: [], owners: [], counts: {}, urls: {} };
const save = () => fs.writeFileSync(statePath, JSON.stringify(state));

const target = () => {
  const out = [];
  for (const tc of TIME_CLASSES) for (const band of BANDS) {
    const short = OWNERS_PER_BUCKET - (state.counts[bucketKey(tc, band)] || 0);
    if (short > 0) out.push({ tc, band, short });
  }
  return out;
};

// Remembers the opponents in these games, with each one's latest rating per time class.
function learnOpponents(games, user) {
  for (const g of games) {
    for (const side of [g.white, g.black]) {
      if (!side || !side.username || side.username.toLowerCase() === user) continue;
      const key = side.username.toLowerCase();
      if (state.visited[key]) continue;
      const entry = (state.pool[key] ||= {});
      const prev = entry[g.time_class];
      if (!prev || prev.end < g.end_time) entry[g.time_class] = { rating: side.rating, end: g.end_time };
    }
  }
}

// Looks at one player and makes them an owner if they fit a bucket that's still short.
async function visit(user, wantTc = null) {
  const key = user.toLowerCase();
  if (state.visited[key]) return false;
  state.visited[key] = true;
  delete state.pool[key];
  const games = await recentGames(key, MONTHS_BACK);
  learnOpponents(games, key);
  if (!games.length) return false;
  const short = target();
  const order = wantTc ? [wantTc, ...TIME_CLASSES.filter((t) => t !== wantTc)] : TIME_CLASSES;
  for (const tc of order) {
    const mine = games.filter((g) => usable(g, tc) && !state.urls[g.url]);
    if (mine.length < GAMES_PER_OWNER) continue;
    const me = [mine[0].white, mine[0].black].find((s) => s.username.toLowerCase() === key);
    const band = bandOf(me && me.rating);
    if (band === null || !short.some((b) => b.tc === tc && b.band === band)) continue;
    const profile = await get(`player/${enc(key)}`);
    if (!profile || profile.title || String(profile.status || "").startsWith("closed")) return false;
    const picked = mine.slice(0, GAMES_PER_OWNER);
    for (const g of picked) {
      state.urls[g.url] = true;
      fs.appendFileSync(gamesPath, `${JSON.stringify({ url: g.url, owner: key, tc, band, game: g })}\n`);
    }
    state.owners.push({ user: key, tc, band, games: picked.map((g) => g.url) });
    state.counts[bucketKey(tc, band)] = (state.counts[bucketKey(tc, band)] || 0) + 1;
    return true;
  }
  return false;
}

// A random pool player for the shortest bucket that has one, or null.
function fromPool() {
  const short = target().sort((a, b) => b.short - a.short);
  for (const { tc, band } of short) {
    const hits = Object.entries(state.pool).filter(([, e]) => e[tc] && bandOf(e[tc].rating) === band);
    if (hits.length) return { user: hits[rand(hits.length)][0], tc };
  }
  return null;
}

async function seed() {
  if (state.seeds.length) return;
  for (const c of COUNTRIES) {
    const list = await get(`country/${c}/players`);
    const players = (list && list.players) || [];
    for (let i = 0; i < 30 && players.length; i++) state.seeds.push({ user: players[rand(players.length)], titled: false });
  }
  for (const t of TITLED) {
    const list = await get(`titled/${t}`);
    const players = (list && list.players) || [];
    for (let i = 0; i < 8 && players.length; i++) state.seeds.push({ user: players[rand(players.length)], titled: true });
  }
  state.seeds.sort(() => Math.random() - 0.5);
  save();
}

// ---- main -------------------------------------------------------------------------------------------

await seed();
let lastReport = 0;
while (target().length) {
  const pick = fromPool();
  if (pick) {
    await visit(pick.user, pick.tc);
  } else if (state.seeds.length) {
    const s = state.seeds.shift();
    if (s.titled) {
      // Titled players are never owners. We only use them to find opponents.
      const key = s.user.toLowerCase();
      if (!state.visited[key]) {
        state.visited[key] = true;
        learnOpponents(await recentGames(key, MONTHS_BACK), key);
      }
    } else await visit(s.user);
  } else {
    console.log("No candidates left.");
    break;
  }
  save();
  if (Date.now() - lastReport > 30000) {
    lastReport = Date.now();
    const filled = TIME_CLASSES.map((tc) => `${tc} ${BANDS.map((b) => state.counts[bucketKey(tc, b)] || 0).join(",")}`).join(" | ");
    console.log(`${new Date().toISOString().slice(11, 19)} owners ${state.owners.length} requests ${counter.requests} pool ${Object.keys(state.pool).length} :: ${filled}`);
  }
}
save();
console.log(`Done: ${state.owners.length} owners, ${Object.keys(state.urls).length} games, ${counter.requests} requests this run.`);
