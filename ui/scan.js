// Archive scanner for the Replay Theater: a player's latest finished games from chess.com's
// monthly archives, each analysed once with the same engine as the analysis page.
//
// Monthly archives only ever hold finished games. A game that already has a complete
// analysis by the current engine, at least as deep as asked, is reused as it is. Analysis
// waits out the killswitch like everywhere else (engine/analyse.js) and is saved as it goes,
// so a scan stopped by a live game, or by closing the page, carries on where it left off.

import { parseGame, positionsOf } from "../forensics/pgn.js";
import { moveStats } from "../forensics/moves.js";
import { bookInfo } from "../forensics/book.js";
import { analyseGame, DEPTHS } from "../engine/analyse.js";
import { ENGINE_ID } from "../engine/uci.js";
import { analysisKey, analysedGame, getAnalysis, putAnalysis } from "../api/cache.js";
import { learnFrom } from "../api/baseline-store.js";

export const SCAN_GAMES = 15;
export const SCAN_DEPTH = DEPTHS.quick; // 15 games: the quickest of the full engine's depths
export const INSPECT_DEPTH = DEPTHS.standard; // one game, opened from the popup
export const MAX_MONTHS = 24; // never walk back further than this looking for games

const standard = (g) => !!g && typeof g.pgn === "string" && (g.rules || "chess") === "chess";

// archives: monthly archive URLs, oldest first (as chess.com lists them).
// month(url): that month's games. Returns up to `count` standard games, newest first,
// each as { json, game } (games that can't be read are skipped).
export async function latestGames(archives, month, count = SCAN_GAMES) {
  const out = [];
  for (const url of [...archives].reverse().slice(0, MAX_MONTHS)) {
    const games = (await month(url)).filter(standard).sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
    for (const json of games) {
      try {
        out.push({ json, game: parseGame(json) });
      } catch {
        // not a finished standard game: skip it
      }
      if (out.length >= count) return out;
    }
  }
  return out;
}

// One particular game, found in a player's archive by its chess.com number (see
// shared/recent.js gameRefOf), newest months first, at most `months` of them. Returns
// { json, game } or null; null also when it's there but isn't a finished standard game.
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

// One game, analysed at `depth` (or read back if it already was, at least that deep).
// onProgress(done, total) as positions finish. Returns { json, game, positions, depth, cached }.
export async function analyseOne({ json, game }, { engine, lock, signal, onProgress, depth = SCAN_DEPTH } = {}) {
  const done = await analysedGame(game.id).catch(() => null);
  if (done && done.depth >= depth) return { json: done.analysis.game, game, positions: done.analysis.positions, depth: done.depth, cached: true };

  const key = analysisKey(game.id, ENGINE_ID, depth);
  const saved = await getAnalysis(key).catch(() => null);
  const positions = saved ? saved.positions : [];
  const fens = positionsOf(game);
  const count = () => positions.filter(Boolean).length;
  onProgress?.(count(), fens.length);
  let unsaved = 0;
  try {
    await analyseGame(fens, {
      engine,
      lock,
      depth,
      signal,
      results: positions,
      onPosition: () => {
        onProgress?.(count(), fens.length);
        if (++unsaved >= 8) {
          unsaved = 0;
          putAnalysis({ key, positions, complete: false, game: json }).catch(() => {});
        }
      },
    });
  } catch (err) {
    putAnalysis({ key, positions, complete: false, game: json }).catch(() => {});
    throw err;
  }
  await putAnalysis({ key, positions, complete: true, game: json });
  // A fully analysed game becomes part of this computer's picture of each rating.
  const book = await bookInfo(game).catch(() => ({ plies: 0 }));
  await learnFrom(game, moveStats(game, positions, { bookPlies: book.plies })).catch(() => {});
  return { json, game, positions, depth, cached: false };
}
