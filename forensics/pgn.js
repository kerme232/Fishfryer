// Reads a finished chess.com game: its moves, the position before and after each one,
// and how long each move took. Refuses anything that isn't a finished standard game.

import { Chess } from "../vendor/chess.js";

export class GameError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "GameError";
    this.code = code;
  }
}

const RESULTS = new Set(["1-0", "0-1", "1/2-1/2"]);

// "600" -> 10 min, "180+2" -> 3 min + 2 s, "1/259200" -> daily (3 days a move), "-" -> none.
export function parseTimeControl(tc) {
  const s = String(tc || "").trim();
  let m;
  if ((m = s.match(/^(\d+)(?:\+(\d+(?:\.\d+)?))?$/))) return { kind: "live", base: Number(m[1]), inc: Number(m[2] || 0) };
  if ((m = s.match(/^1\/(\d+)$/))) return { kind: "daily", perMove: Number(m[1]) };
  return { kind: "none" };
}

// "[%clk 0:02:59.9]" -> 179.9 seconds; null when there is no clock.
export function parseClock(comment) {
  const m = String(comment || "").match(/\[%clk\s+(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/);
  if (!m) return null;
  return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

// Seconds spent on one move. chess.com's [%clk] is the clock after the move, increment
// already added, so: before − after + increment. 3+2: 182.0 → 175.0 means 9 s. A small
// negative (rounding) counts as 0; a larger one means the clocks don't add up (the
// time control was changed, or the record is damaged), so the time is unknown (null)
// rather than a fake premove.
export function timeSpent(before, after, inc = 0) {
  const raw = Math.round((before - after + inc) * 10) / 10;
  if (!Number.isFinite(raw) || raw < -0.5) return null;
  return Math.max(0, raw);
}

// "[%timestamp 37]" -> 3.7 seconds (some chess.com exports give the time per move this way).
export function parseTimestamp(comment) {
  const m = String(comment || "").match(/\[%timestamp\s+(\d+)\]/);
  return m ? Number(m[1]) / 10 : null;
}

// PGN text -> { headers, moves: [{ san, comment }], result }. Skips variations and NAGs.
export function parsePgn(pgn) {
  const text = String(pgn || "").replace(/\r\n?/g, "\n");
  const headers = {};
  const headerRe = /^\s*\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm;
  let m;
  let bodyStart = 0;
  while ((m = headerRe.exec(text))) {
    headers[m[1]] = m[2].replace(/\\(.)/g, "$1");
    bodyStart = headerRe.lastIndex;
  }
  const body = text.slice(bodyStart).replace(/^;.*$/gm, "");
  const tokenRe = /\{[^}]*\}|\(|\)|\$\d+|\d+\.(?:\.\.)?|1-0|0-1|1\/2-1\/2|½-½|\*|[^\s{}()]+/g;
  const moves = [];
  let depth = 0;
  let result = null;
  while ((m = tokenRe.exec(body))) {
    const tok = m[0];
    if (tok === "(") { depth++; continue; }
    if (tok === ")") { depth = Math.max(0, depth - 1); continue; }
    if (depth > 0) continue;
    if (tok[0] === "{") {
      if (moves.length) moves[moves.length - 1].comment += tok.slice(1, -1);
      continue;
    }
    if (tok[0] === "$" || /^\d+\.(?:\.\.)?$/.test(tok)) continue;
    if (tok === "1-0" || tok === "0-1" || tok === "1/2-1/2" || tok === "½-½" || tok === "*") {
      result = tok === "½-½" ? "1/2-1/2" : tok;
      continue;
    }
    moves.push({ san: tok.replace(/[!?]+$/, ""), comment: "" });
  }
  return { headers, moves, result };
}

const GAME_ID = /\/game\/(live|daily)\/(\d+)/;

// A game object from the chess.com API -> everything the analysis needs.
export function parseGame(json) {
  if (!json || typeof json.pgn !== "string") throw new GameError("This game has no moves to read.", "no-pgn");
  if (json.rules && json.rules !== "chess") throw new GameError(`FishFryer only reads standard chess, not ${json.rules}.`, "variant");

  const { headers, moves, result: bodyResult } = parsePgn(json.pgn);
  const result = headers.Result || bodyResult;
  if (!RESULTS.has(result)) throw new GameError("This game isn't finished. FishFryer only reads finished games.", "unfinished");

  const startFen = headers.SetUp === "1" && headers.FEN ? headers.FEN : undefined;
  let chess;
  try {
    chess = new Chess(startFen);
  } catch {
    throw new GameError("The game's starting position can't be read.", "bad-fen");
  }
  const initialFen = chess.fen();

  const tc = parseTimeControl(json.time_control || headers.TimeControl);
  const lastClock = { w: tc.kind === "live" ? tc.base : null, b: tc.kind === "live" ? tc.base : null };
  const seen = { w: 0, b: 0 };
  const plies = [];

  for (const [i, raw] of moves.entries()) {
    const legal = chess.moves().length;
    const inCheck = chess.inCheck();
    let mv;
    try {
      mv = chess.move(raw.san);
    } catch {
      throw new GameError(`Move ${Math.floor(i / 2) + 1} (${raw.san}) can't be played.`, "illegal");
    }
    const color = mv.color;
    const clock = parseClock(raw.comment);
    const clockBefore = tc.kind === "live" ? lastClock[color] : null;
    let spent = null;
    if (tc.kind === "live") {
      const stamp = parseTimestamp(raw.comment);
      if (stamp !== null) spent = stamp;
      else if (clock !== null && lastClock[color] !== null) spent = timeSpent(lastClock[color], clock, tc.inc);
      // A move without a clock breaks the chain: the next move's time is unknown, not
      // "two moves' worth", which would look like a long pause.
      lastClock[color] = clock;
    }
    seen[color]++;
    plies.push({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color,
      san: mv.san,
      uci: mv.lan,
      fenBefore: mv.before,
      fenAfter: mv.after,
      legal,
      inCheck,
      capture: !!mv.captured,
      clockBefore,
      clock,
      spent,
      first: seen[color] === 1, // chess.com doesn't run the clock on each side's first move
    });
  }

  const url = String(json.url || headers.Link || "");
  const idMatch = url.match(GAME_ID);
  const side = (s, nameKey, eloKey) => ({
    name: String((s && s.username) || headers[nameKey] || "?"),
    rating: Number((s && s.rating) || headers[eloKey]) || null,
  });

  return {
    id: json.uuid || (idMatch ? `${idMatch[1]}-${idMatch[2]}` : url),
    url: /^https:\/\/www\.chess\.com\//.test(url) ? url : "",
    white: side(json.white, "White", "WhiteElo"),
    black: side(json.black, "Black", "BlackElo"),
    result,
    termination: headers.Termination || "",
    timeControl: tc,
    timeClass: String(json.time_class || ""),
    rated: json.rated !== false,
    end: Number(json.end_time) || 0,
    startFen: initialFen,
    finalFen: chess.fen(),
    plies,
  };
}

// The positions to analyse: before every move, plus the final one.
export function positionsOf(game) {
  return [game.startFen, ...game.plies.map((p) => p.fenAfter)];
}
