// A player's fully analysed games, read from this computer's cache and judged against
// their rating. Shared by the player overview and the Replay Theater.

import { analysesFor } from "../api/cache.js";
import { loadSamples } from "../api/baseline-store.js";
import { parseGame } from "../forensics/pgn.js";
import { moveStats } from "../forensics/moves.js";
import { bookInfo } from "../forensics/book.js";
import { assessPlayer } from "../forensics/score.js";

// Newest first: [{ json, game, color, book, positions, stats, a, depth }].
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
    const color = String(game.white.name).toLowerCase() === String(user).toLowerCase() ? "w" : "b";
    const book = await bookInfo(game).catch(() => ({ plies: 0, opening: "" }));
    const positions = entry.analysis.positions;
    const stats = moveStats(game, positions, { bookPlies: book.plies });
    const a = assessPlayer({ stats, color, game, samples, key: `${game.id}|${color}` });
    rows.push({ json: entry.analysis.game, game, color, book, positions, stats, a, depth: entry.depth });
  }
  return rows;
}

export const outcome = (game, color) => (game.result === "1/2-1/2" ? "draw" : (game.result === "1-0") === (color === "w") ? "win" : "loss");
export const OUTCOME_TEXT = { win: "Won", loss: "Lost", draw: "Draw" };
