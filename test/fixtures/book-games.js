// Two finished games the way chess.com's public API hands them over, for the opening book test:
// ten moves of a quiet Italian game and Fool's Mate. Each move has the clock left after it.

const pad = (n) => String(n).padStart(2, "0");
const clk = (s) => `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

function game({ id, white, black, timeClass, tc, result, termination, moves }) {
  const url = `https://www.chess.com/game/live/${id}`;
  const g = { url, end_time: 1_700_000_000 + id, rated: true, time_class: timeClass, time_control: tc, rules: "chess", white, black };
  const head = {
    Event: "Live Chess", Site: "Chess.com", White: white.username, Black: black.username, Result: result,
    WhiteElo: white.rating, BlackElo: black.rating, TimeControl: tc, Termination: termination, Link: url,
  };
  const text = moves.map(([san, left], i) => `${i % 2 ? `${Math.floor(i / 2) + 1}...` : `${i / 2 + 1}.`} ${san} {[%clk ${clk(left)}]}`).join(" ");
  g.pgn = `${Object.entries(head).map(([k, v]) => `[${k} "${v}"]`).join("\n")}\n\n${text} ${result}\n`;
  return g;
}

// 5 seconds a move on a 10-minute clock.
const ITALIAN = "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2 Re8".split(" ")
  .map((san, i) => [san, 600 - 5 * Math.floor(i / 2)]);

export const ITALIAN_GAME = game({
  id: 1001, timeClass: "rapid", tc: "600", result: "0-1", termination: "Tester won by resignation", moves: ITALIAN,
  white: { username: "CheatA", result: "resigned", rating: 1250 }, black: { username: "Tester", result: "win", rating: 1200 },
});

export const FOOLS_MATE = game({
  id: 1002, timeClass: "blitz", tc: "180+2", result: "0-1", termination: "NewE won by checkmate",
  moves: [["f3", 182], ["e5", 182], ["g4", 175], ["Qh4#", 178.5]],
  white: { username: "Tester", result: "checkmated", rating: 1200 }, black: { username: "NewE", result: "win", rating: 1250 },
});
