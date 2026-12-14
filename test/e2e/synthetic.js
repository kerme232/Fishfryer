// A made-up analysed game with known anomalies, so we can test the Replay Theater without
// running the engine. "Mover" (White) plays 30 moves against "Sparring":
//   move 15  a 50-second think                       -> freeze
//   move 17  the only move that holds, found in 4 s  -> only move found
//   move 19  the only move that holds, missed        -> only move missed
// All three come after move 12, since moves 1-12 never count. Otherwise both players take
// 5 s a move, so each has a 3-8 s run on the clock track. The engine lines are invented:
// the played move is usually best by a little.

import { Chess } from "../../website/app/vendor/chess.js";
import { parseGame } from "../../website/app/forensics/pgn.js";
import { analysisKey } from "../../api/cache.js";
import { ENGINE_ID } from "../../engine/uci.js";

const pad = (n) => String(n).padStart(2, "0");
const clk = (s) => `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const DEPTH = 14;

export const ANOMALY_PLIES = { freeze: 29, onlyFound: 33, onlyMissed: 37 };

export function syntheticGame() {
  // Repeatable "random" moves with no captures, checks or mates, so no move is forced,
  // obvious or game-ending.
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

  // Engine lines, from White's side.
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

// A short made-up game from a set-up position, with a bit of everything the board shows:
// en passant, castling, a capture, a promotion with check, and checkmate. "Scripter" (White)
// beats "Foil". The engine lines are invented: the played move is always best.
export const SCRIPTED_FEN = "2r3k1/1P3ppp/8/3pP3/8/8/5PPP/R3K2R w KQ d6 0 1";
export const SCRIPTED_MOVES = ["exd6", "Rd8", "O-O", "Rxd6", "b8=Q+", "Rd8", "Qxd8#"];

export function scriptedGame() {
  const chess = new Chess(SCRIPTED_FEN);
  const left = { w: 600, b: 600 };
  const text = SCRIPTED_MOVES.map((san, i) => {
    const color = i % 2 ? "b" : "w";
    left[color] -= 5;
    chess.move(san);
    return `${i % 2 ? `${Math.floor(i / 2) + 1}...` : `${i / 2 + 1}.`} ${san} {[%clk ${clk(left[color])}]}`;
  }).join(" ");
  const url = "https://www.chess.com/game/live/9002";
  const json = {
    url, end_time: 1_700_200_000, rated: true, time_class: "rapid", time_control: "600", rules: "chess",
    white: { username: "Scripter", rating: 1500, result: "win" },
    black: { username: "Foil", rating: 1500, result: "checkmated" },
  };
  json.pgn = [
    `[Event "Live Chess"]`, `[Site "Chess.com"]`, `[White "Scripter"]`, `[Black "Foil"]`, `[Result "1-0"]`,
    `[WhiteElo "1500"]`, `[BlackElo "1500"]`, `[TimeControl "600"]`, `[SetUp "1"]`, `[FEN "${SCRIPTED_FEN}"]`,
    `[Termination "Scripter won by checkmate"]`, `[Link "${url}"]`, "", `${text} 1-0`, "",
  ].join("\n");

  const replay = new Chess(SCRIPTED_FEN);
  const positions = [];
  for (let i = 0; i <= SCRIPTED_MOVES.length; i++) {
    const toMove = replay.turn();
    const legal = replay.moves({ verbose: true });
    if (i === SCRIPTED_MOVES.length) {
      positions.push({ depth: DEPTH, legal: 0, terminal: "checkmate", sideToMove: toMove, lines: [] });
      break;
    }
    const played = legal.find((m) => m.san === SCRIPTED_MOVES[i]);
    const others = legal.filter((m) => m.lan !== played.lan).map((m) => m.lan);
    const s = toMove === "w" ? 1 : -1;
    const lines = [[played.lan, 30], ...others.slice(0, 2).map((uci, k) => [uci, 10 - 10 * k])].map(([uci, cp]) => ({ uci, score: { cp: s * cp } }));
    positions.push({ depth: DEPTH, legal: legal.length, terminal: null, sideToMove: toMove, lines });
    replay.move(played.san);
  }
  const game = parseGame(json);
  return { key: analysisKey(game.id, ENGINE_ID, DEPTH), positions, complete: true, game: json };
}
