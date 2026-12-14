// Archive scanner for the Replay Theater: finds a player's latest finished games in
// chess.com's monthly archives and analyses each once, with the analysis page's engine.
//
// Monthly archives only hold finished games. If a game already has a complete analysis by
// the current engine, at least as deep as asked, we reuse it. Analysis waits out the
// killswitch like everywhere else (engine/analyse.js) and is saved as it goes, so a scan cut
// short by a live game or a closed page picks up where it stopped.

import { parseGame, positionsOf } from "../website/app/forensics/pgn.js";
import { analyseGame, DEPTHS } from "../engine/analyse.js";
import { ENGINE_ID } from "../engine/uci.js";
import { analysisKey, analysedGame, getAnalysis, putAnalysis } from "../api/cache.js";

// A scan reads one time class (the player's most played, unless you pick another) so the
// games can be pooled: what's typical differs between bullet and rapid.
export const SCAN_GAMES = 30;
export const SCAN_CLASSES = ["bullet", "blitz", "rapid", "daily"];
export const SCAN_DEPTH = DEPTHS.quick; // 30 games: the quickest of the full engine's depths
export const INSPECT_DEPTH = DEPTHS.standard; // one game, opened from the popup
export const MAX_MONTHS = 24; // never look further back than this for games

const standard = (g) => !!g && typeof g.pgn === "string" && (g.rules || "chess") === "chess";

// archives: monthly archive URLs, oldest first (as chess.com lists them).
// month(url): that month's games.
// Returns up to `count` standard games, newest first, each as { json, game }, skipping any
// we can't read. With timeClass, only games of that time class.
export async function latestGames(archives, month, count = SCAN_GAMES, timeClass = "") {
  const out = [];
  for (const url of [...archives].reverse().slice(0, MAX_MONTHS)) {
    const games = (await month(url)).filter(standard).sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
    for (const json of games) {
      try {
        const game = parseGame(json);
        if (!timeClass || game.timeClass === timeClass) out.push({ json, game });
      } catch {
        // not a finished standard game: skip it
      }
      if (out.length >= count) return out;
    }
  }
  return out;
}

// The time class of most of the player's latest `count` standard games ("" if none).
export async function mostPlayed(archives, month, count = SCAN_GAMES) {
  const counts = new Map();
  for (const { game } of await latestGames(archives, month, count)) counts.set(game.timeClass, (counts.get(game.timeClass) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

// Finds one game in a player's archive by its chess.com number (see shared/recent.js
// gameRefOf), looking at most `months` months back, newest first. Returns { json, game },
// or null if it isn't there or isn't a finished standard game.
export const INSPECT_MONTHS = 3;
export async function findGame(archives, month, ref, months = INSPECT_MONTHS) {
  for (const url of [...archives].reverse().slice(0, months)) {
    for (const json of await month(url)) {
      const m = String((json && json.url) || "").match(/\/game\/(live|daily)\/(\d+)/);
      if (!m || m[2] !== ref.number || (ref.kind && ref.kind !== m[1])) continue;
      if (!standard(json)) return null;
      try {
        return { json, game: parseGame(json) };
      } catch {
        return null;
      }
    }
  }
  return null;
}

// Analyses one game at `depth`, or reads it back if it was already done at least that deep.
// onProgress(done, total) runs as positions finish. Returns { json, game, positions, depth, cached }.
export async function analyseOne({ json, game }, { engine, lock, signal, onProgress, depth = SCAN_DEPTH } = {}) {
  const done = await analysedGame(game.id).catch(() => null);
  if (done && done.depth >= depth) return { json: done.analysis.game, game, positions: done.analysis.positions, depth: done.depth, cached: true };

  const key = analysisKey(game.id, ENGINE_ID, depth);
  const saved = await getAnalysis(key).catch(() => null);
  const positions = saved ? saved.positions : [];
  const fens = positionsOf(game);
  const count = () => positions.filter(Boolean).length;
  onProgress?.(count(), fens.length);
  try {
    await analyseGame(fens, {
      engine,
      lock,
      depth,
      signal,
      results: positions,
      onPosition: () => {
        onProgress?.(count(), fens.length);
        putAnalysis({ key, positions, complete: false, game: json }).catch(() => {}); // after every position: a reload loses at most one
      },
    });
  } catch (err) {
    putAnalysis({ key, positions, complete: false, game: json }).catch(() => {});
    throw err;
  }
  await putAnalysis({ key, positions, complete: true, game: json });
  return { json, game, positions, depth, cached: false };
}
