// Runs the engine over every position of a finished game.
//
// Before each position we wait until no live game is on screen. If one shows up mid-search,
// the page kills the engine (see ui/game.js), the search rejects with EngineKilled, and we
// search that position again from scratch once it's safe.

import { Chess } from "../website/app/vendor/chess.js";
import { EngineKilled } from "./uci.js";

// Full-size Stockfish 19 on one thread: a 70-position game takes a few minutes at depth 18.
export const DEPTHS = { quick: 16, standard: 18, deep: 20 };
export const MULTIPV = 3;

// Positions that end the game need no engine.
export function terminalOf(fen) {
  const c = new Chess(fen);
  const legal = c.moves().length;
  if (c.isCheckmate()) return { terminal: "checkmate", legal: 0 };
  if (legal === 0 || c.isInsufficientMaterial()) return { terminal: "draw", legal };
  return { terminal: null, legal };
}

const sideOf = (fen) => fen.split(" ")[1] === "b" ? "b" : "w";

// multipv: how many of the engine's best lines to keep (the calibration tries other values).
export async function analysePosition(engine, fen, depth, multipv = MULTIPV) {
  const sideToMove = sideOf(fen);
  const { terminal, legal } = terminalOf(fen);
  if (terminal) return { depth, legal, terminal, sideToMove, lines: [] };
  const expect = Math.min(multipv, legal);
  const result = await engine.analyse(fen, { depth, multipv, expect });
  const sign = sideToMove === "w" ? 1 : -1; // UCI scores are from the side to move
  const lines = result.lines.map((info) => ({
    uci: info.pv[0],
    score: "mate" in info.score ? { mate: sign * info.score.mate } : { cp: sign * info.score.cp },
  }));
  return { depth: result.depth, legal, terminal: null, sideToMove, lines };
}

// fens: every position of the game. results: positions already done (index -> result),
// filled in as we go. onPosition(index, result) is called after each one.
export async function analyseGame(fens, { engine, lock, depth, signal, results = [], onPosition, multipv = MULTIPV } = {}) {
  let fresh = true;
  for (let i = 0; i < fens.length; i++) {
    if (results[i]) continue;
    for (;;) {
      signal?.throwIfAborted();
      await lock.waitUnlocked(signal);
      signal?.throwIfAborted();
      try {
        if (fresh || !engine.running) {
          await engine.newGame();
          fresh = false;
        }
        results[i] = await analysePosition(engine, fens[i], depth, multipv);
        break;
      } catch (err) {
        if (err instanceof EngineKilled && !signal?.aborted) continue; // killed by the lock: try again when safe
        throw err;
      }
    }
    onPosition?.(i, results[i]);
  }
  return results;
}
