// Runs the engine over every position of a finished game, one position at a time.
//
// The page only ever passes games from a finished-games archive. Stopping (the signal, or the
// page closing and killing the engine) ends the run. Positions already in `results` are
// skipped, but the check page always starts a run from the first position with an empty
// `results`: the engine's memory of earlier positions shapes its later answers a little, so
// only a whole run in one go gives the same numbers every time.

import { Chess } from "../vendor/chess.js";
import { EngineKilled } from "./uci.js";

// Full-size Stockfish 19 on one thread takes about 2 seconds a position at depth 16, twice as
// long at 18 and four times at 20.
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

// multipv: how many of the engine's best lines to keep.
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
export async function analyseGame(fens, { engine, depth, signal, results = [], onPosition, multipv = MULTIPV } = {}) {
  const stop = () => engine.kill();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    let fresh = true;
    for (let i = 0; i < fens.length; i++) {
      if (results[i]) continue;
      signal?.throwIfAborted();
      if (fresh || !engine.running) {
        await engine.newGame();
        fresh = false;
      }
      try {
        results[i] = await analysePosition(engine, fens[i], depth, multipv);
      } catch (err) {
        if (err instanceof EngineKilled && signal?.aborted) signal.throwIfAborted();
        throw err;
      }
      onPosition?.(i, results[i]);
    }
    return results;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}
