// A made-up analysed game with known anomalies, for testing the Replay Theater without
// running the engine. "Mover" (White) plays 30 moves against "Sparring":
//   move 15  a 50-second think (everything else takes 5 s)  -> freeze
//   move 17  the only move that holds, found in 4 s          -> only move found
//   move 19  the only move that holds, missed                -> only move missed
// (all after move 12: moves 1–12 never count). Both players otherwise take 5 s a move, so
// both have a 3–8 s run on the clock track. The engine lines are invented: the played move
// is usually best by a little.

import { Chess } from "../../vendor/chess.js";
import { parseGame } from "../../forensics/pgn.js";
import { analysisKey } from "../../api/cache.js";
import { ENGINE_ID } from "../../engine/uci.js";

const pad = (n) => String(n).padStart(2, "0");
const clk = (s) => `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const DEPTH = 14;

export const ANOMALY_PLIES = { freeze: 29, onlyFound: 33, onlyMissed: 37 };

export function syntheticGame() {
  // Deterministic "random" moves that avoid captures, checks and mates, so no move is
  // forced, obvious or game-ending.
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const chess = new Chess();
  const moves = [];
  while (moves.length < 60) {
    const quiet = chess.moves({ verbose: true }).filter((m) => !m.captured && !m.san.includes("+") && !m.san.includes("#"));
    const options = quiet.filter((m) => m.piece !== "k").length ? quiet.filter((m) => m.piece !== "k") : quiet;
    const m = options[Math.floor(rnd() * options.length)];
    chess.move(m.san);
    moves.push(m);
  }

  const spentOf = (i) => (i < 2 ? 0 : i + 1 === ANOMALY_PLIES.freeze ? 50 : i + 1 === ANOMALY_PLIES.onlyFound ? 4 : 5);
  const left = { w: 300, b: 300 };
  const text = moves.map((m, i) => {
    const color = i % 2 ? "b" : "w";
    left[color] -= spentOf(i);
    return `${i % 2 ? `${Math.floor(i / 2) + 1}...` : `${i / 2 + 1}.`} ${m.san} {[%clk ${clk(left[color])}]}`;
  }).join(" ");
  const url = "https://www.chess.com/game/live/9001";
  const json = {
    url, end_time: 1_700_100_000, rated: true, time_class: "blitz", time_control: "300", rules: "chess",
    white: { username: "Mover", rating: 1300, result: "win" },
    black: { username: "Sparring", rating: 1300, result: "resigned" },
  };
  json.pgn = [
    `[Event "Live Chess"]`, `[Site "Chess.com"]`, `[White "Mover"]`, `[Black "Sparring"]`, `[Result "1-0"]`,
    `[WhiteElo "1300"]`, `[BlackElo "1300"]`, `[TimeControl "300"]`, `[Termination "Mover won by resignation"]`, `[Link "${url}"]`,
    "", `${text} 1-0`, "",
  ].join("\n");

  // Engine lines, White's point of view.
  const replay = new Chess();
  const positions = [];
  for (let i = 0; i <= moves.length; i++) {
    const legal = replay.moves({ verbose: true });
    const toMove = replay.turn();
    const played = moves[i];
    const others = legal.filter((m) => !played || m.lan !== played.lan).map((m) => m.lan);
    const s = toMove === "w" ? 1 : -1; // turns the mover's view into White's
    let lines;
    if (!played) lines = [{ uci: others[0], score: { cp: 20 } }];
    else if (i + 1 === ANOMALY_PLIES.onlyFound) lines = [[played.lan, 20], [others[0], -300], [others[1], -350]];
    else if (i + 1 === ANOMALY_PLIES.onlyMissed) lines = [[others[0], 20], [others[1], -300], [others[2], -350]];
    else lines = [[played.lan, 20], [others[0], 10], [others[1], 0]];
    if (played) lines = lines.map(([uci, cp]) => ({ uci, score: { cp: s * cp } }));
    // After the missed only move, the position is clearly worse for Mover.
    if (i === ANOMALY_PLIES.onlyMissed) lines = lines.map((l, k) => ({ ...l, score: { cp: k ? -260 : -250 } }));
    positions.push({ depth: DEPTH, legal: legal.length, terminal: null, sideToMove: toMove, lines });
    if (played) replay.move(played.san);
  }
  const game = parseGame(json);
  return { key: analysisKey(game.id, ENGINE_ID, DEPTH), positions, complete: true, game: json };
}
