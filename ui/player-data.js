// A player's fully analysed games, read from this computer's cache and judged against
// their rating. Shared by the player overview and the Replay Theater.

import { analysesFor } from "../api/cache.js";
import { loadSamples } from "../api/baseline-store.js";
import { parseGame } from "../forensics/pgn.js";
import { moveStats } from "../forensics/moves.js";
import { bookInfo } from "../forensics/book.js";
import { assessPlayer } from "../forensics/score.js";

const NO_BOOK = { plies: 0, opening: "" };

// One analysed game seen from `user`'s side:
// { json, game, color, book, positions, stats, assess: { w, b }, a: assess[color], depth }.
// Both players are assessed the same way; `a` is the one the page is about.
export async function buildRow({ json, positions, depth }, user, samples, game = parseGame(json)) {
  const color = String(game.white.name).toLowerCase() === String(user).toLowerCase() ? "w" : "b";
  const book = await bookInfo(game).catch(() => NO_BOOK);
  const stats = moveStats(game, positions, { bookPlies: book.plies });
  const row = { json, game, color, book, positions, stats, depth, assess: null, a: null };
  return assessRow(row, samples);
}

// (Re)judges a row against the current baselines, e.g. after more games were learned from.
export function assessRow(row, samples) {
  const { game, stats } = row;
  row.assess = Object.fromEntries(["w", "b"].map((c) => [c, assessPlayer({ stats, color: c, game, samples, key: `${game.id}|${c}` })]));
  row.a = row.assess[row.color];
  return row;
}

// Newest first.
export async function loadPlayerGames(user) {
  const entries = await analysesFor(user);
  if (!entries.length) return [];
  const samples = await loadSamples().catch(() => ({}));
  const rows = [];
  for (const entry of entries) {
    let game;
    try {
      game = parseGame(entry.analysis.game);
    } catch {
      continue;
    }
    rows.push(await buildRow({ json: entry.analysis.game, positions: entry.analysis.positions, depth: entry.depth }, user, samples, game));
  }
  return rows;
}

export const outcome = (game, color) => (game.result === "1/2-1/2" ? "draw" : (game.result === "1-0") === (color === "w") ? "win" : "loss");
export const OUTCOME_TEXT = { win: "Won", loss: "Lost", draw: "Draw" };
