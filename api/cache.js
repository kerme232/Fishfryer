// IndexedDB store for finished analyses, so a game is only analysed once per depth.
// Partial results are saved too: an analysis stopped by the killswitch or by closing the
// page carries on where it left off.
//
// Two stores:
//   analysis  { key: "<game id>|<engine>|d<depth>", positions, complete, game, savedAt }
//   games     { id, players: [lowercase names], names, end, key, depth }
//             one row per fully analysed game, pointing at its deepest complete analysis;
//             indexed by player, for the player overview.
//
// Only analyses by the current engine (ENGINE_ID) count as done: games analysed by an
// earlier engine are analysed again, and their old records are simply left unused.

import { ENGINE_ID } from "../engine/uci.js";

const DB_NAME = "fishfryer";
const DB_VERSION = 2;
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("analysis")) d.createObjectStore("analysis", { keyPath: "key" });
        if (!d.objectStoreNames.contains("games")) {
          d.createObjectStore("games", { keyPath: "id" }).createIndex("players", "players", { multiEntry: true });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(stores, mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode);
    let result;
    Promise.resolve(fn(t)).then((r) => (result = r), reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const request = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export const analysisKey = (gameId, engineId, depth) => `${gameId}|${engineId}|d${depth}`;
const depthOf = (key) => Number((key.match(/\|d(\d+)$/) || [])[1]) || 0;
const engineOf = (key) => String(key).split("|")[1] || "";
const current = (row) => !!row && engineOf(row.key) === ENGINE_ID;
const gameIdOf = (key) => key.slice(0, key.indexOf("|"));

export function getAnalysis(key) {
  return tx("analysis", "readonly", (t) => request(t.objectStore("analysis").get(key)));
}

// record: { key, positions: [...], complete: bool, game: the chess.com game JSON }
export function putAnalysis({ key, positions, complete, game = null }) {
  return tx(["analysis", "games"], "readwrite", async (t) => {
    t.objectStore("analysis").put({ key, positions, complete, ...(game ? { game } : {}), savedAt: Date.now() });
    if (!complete || !game) return;
    const games = t.objectStore("games");
    const id = gameIdOf(key);
    const old = await request(games.get(id));
    if (current(old) && old.depth > depthOf(key)) return; // keep pointing at the deeper analysis
    games.put({
      id,
      players: [game.white, game.black].map((s) => String(s.username).toLowerCase()),
      names: [game.white.username, game.black.username],
      end: game.end_time || 0,
      key,
      depth: depthOf(key),
    });
  });
}

// One game's deepest complete analysis, as { ...games row, analysis }, or null.
export function analysedGame(id) {
  return tx(["analysis", "games"], "readonly", async (t) => {
    const row = await request(t.objectStore("games").get(id));
    if (!current(row)) return null;
    const analysis = await request(t.objectStore("analysis").get(row.key));
    return analysis && analysis.complete && analysis.game ? { ...row, analysis } : null;
  });
}

// Every fully analysed game a player took part in, newest first, each with its analysis.
export function analysesFor(user) {
  return tx(["analysis", "games"], "readonly", async (t) => {
    const rows = (await request(t.objectStore("games").index("players").getAll(String(user).toLowerCase()))).filter(current);
    rows.sort((a, b) => b.end - a.end);
    const store = t.objectStore("analysis");
    const out = [];
    for (const row of rows) {
      const analysis = await request(store.get(row.key));
      if (analysis && analysis.complete && analysis.game) out.push({ ...row, analysis });
    }
    return out;
  });
}

// Everyone with at least one fully analysed game: [{ name, games }], most games first.
export function analysedPlayers() {
  return tx("games", "readonly", async (t) => {
    const rows = (await request(t.objectStore("games").getAll())).filter(current);
    const byName = new Map();
    for (const row of rows) {
      row.players.forEach((key, i) => {
        const entry = byName.get(key) || { name: row.names[i], games: 0, last: 0 };
        entry.games++;
        if (row.end >= entry.last) {
          entry.last = row.end;
          entry.name = row.names[i];
        }
        byName.set(key, entry);
      });
    }
    return [...byName.values()].sort((a, b) => b.games - a.games || b.last - a.last);
  });
}
