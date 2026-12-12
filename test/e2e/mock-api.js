// A fake api.chess.com/pub with two months of games for "tester".
// It counts requests, notes how many ran at once, and answers 429 once.

import { readFileSync } from "node:fs";

const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const CUR = `${now.getUTCFullYear()}/${pad(now.getUTCMonth() + 1)}`;
const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const PREV = `${prevDate.getUTCFullYear()}/${pad(prevDate.getUTCMonth() + 1)}`;
const BASE = "https://api.chess.com/pub";

let id = 1000;
function game(oppName, myResult, oppResult, { white = true, rated = true, timeClass = "blitz", end, pgn, tc = "180+2" } = {}) {
  const me = { username: "Tester", result: myResult, rating: 1200 };
  const opp = { username: oppName, result: oppResult, rating: 1250 };
  id++;
  const g = {
    url: `https://www.chess.com/game/live/${id}`,
    end_time: end || 1_700_000_000 + id,
    rated,
    time_class: timeClass,
    time_control: tc,
    rules: "chess",
    white: white ? me : opp,
    black: white ? opp : me,
  };
  if (pgn) g.pgn = pgnText(g, pgn);
  return g;
}

// A PGN the way chess.com writes it. moves: [[san, seconds left on the clock], ...]
const clk = (s) => `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
function pgnText(g, { result, termination, moves }) {
  const head = {
    Event: "Live Chess", Site: "Chess.com", White: g.white.username, Black: g.black.username, Result: result,
    WhiteElo: g.white.rating, BlackElo: g.black.rating, TimeControl: g.time_control, Termination: termination, Link: g.url,
  };
  const text = moves.map(([san, left], i) => `${i % 2 ? `${Math.floor(i / 2) + 1}...` : `${i / 2 + 1}.`} ${san} {[%clk ${clk(left)}]}`).join(" ");
  return `${Object.entries(head).map(([k, v]) => `[${k} "${v}"]`).join("\n")}\n\n${text} ${result}\n`;
}

// Ten moves of a quiet Italian game, 5 seconds a move on a 10-minute clock.
const ITALIAN = "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2 Re8".split(" ")
  .map((san, i) => [san, 600 - 5 * Math.floor(i / 2)]);

const MONTHS = {
  [PREV]: [
    game("CheatA", "checkmated", "win"),
    game("CheatA", "resigned", "win", { white: false, timeClass: "rapid" }),
    game("CheatA", "timeout", "win", { rated: false }),
    game("GoodC", "win", "resigned"),
    game("ClosedB", "agreed", "agreed"),
    game("GhostD", "abandoned", "win"),
  ],
  [CUR]: [
    game("CheatA", "win", "resigned", {
      white: false, tc: "600", timeClass: "rapid",
      pgn: { result: "0-1", termination: "Tester won by resignation", moves: ITALIAN },
    }),
    game("NewE", "checkmated", "win", {
      pgn: { result: "0-1", termination: "NewE won by checkmate", moves: [["f3", 182], ["e5", 182], ["g4", 175], ["Qh4#", 178.5]] },
    }),
    game("GoodC", "timeout", "win", {
      tc: "60", timeClass: "bullet",
      pgn: { result: "0-1", termination: "GoodC won on time", moves: [["e4", 60], ["e5", 60], ["Nf3", 58], ["Nc6", 57]] },
    }),
  ],
};

// A second player, "Student", with two long games against a steady engine-like opponent.
function botGame(file) {
  const bot = JSON.parse(readFileSync(new URL(`../fixtures/${file}`, import.meta.url), "utf8"));
  const g = game("BotF", "checkmated", "win", { tc: bot.timeControl, timeClass: "rapid", pgn: { result: bot.result, termination: `BotF won by ${bot.termination}`, moves: bot.moves } });
  g.white = { ...g.white, username: "Student", rating: 1150 };
  g.black = { ...g.black, rating: 1180 };
  g.pgn = g.pgn.replace('[White "Tester"]', '[White "Student"]').replace('[WhiteElo "1200"]', '[WhiteElo "1150"]').replace('[BlackElo "1250"]', '[BlackElo "1180"]');
  return g;
}
const BOT_GAMES = [botGame("bot-game.json"), botGame("bot-game-2.json")];
BOT_GAMES[1].end_time = BOT_GAMES[0].end_time - 86400; // a day earlier
export const BOT_GAME = BOT_GAMES[0];
// BotF's archive holds the two games above plus this newer short one, which nobody has
// analysed yet. The Replay Theater's scan should find it.
export const FRESH_GAME = game("BotF", "win", "resigned", {
  end: BOT_GAMES[0].end_time + 3600, tc: "600", timeClass: "rapid",
  pgn: { result: "1-0", termination: "Tester won by resignation", moves: ITALIAN },
});
// For the popup's "Inspect": a game only TabH's archive has, so Inspect on a chess.com tab
// has to look it up there and analyse it. Tester (White) resigns after four moves.
export const TAB_GAME = game("TabH", "resigned", "win", {
  tc: "60", timeClass: "bullet",
  pgn: { result: "0-1", termination: "TabH won by resignation", moves: [["e4", 60], ["e5", 60], ["Nf3", 58], ["Nc6", 57]] },
});
const ARCHIVES = { tester: MONTHS, student: { [CUR]: BOT_GAMES }, botf: { [CUR]: [...BOT_GAMES, FRESH_GAME] }, tabh: { [CUR]: [TAB_GAME] } };

const PLAYERS = {
  cheata: "closed:fair_play_violations",
  newe: "closed:fair_play_violations",
  closedb: "closed",
  goodc: "premium",
  tester: "basic",
  student: "basic",
  botf: "premium",
  tabh: "basic",
};

export const CURRENT_GAMES = MONTHS[CUR];

export class MockApi {
  constructor() {
    this.count = 0;
    this.retried = 0;
    this.inFlight = 0;
    this.maxInFlight = 0;
    this.delayMs = 0;
    this.sent429 = false;
    this.last = {};
  }

  statusOf(name) {
    return this.last[name];
  }

  async handle(route) {
    this.count++;
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      const url = new URL(route.request().url());
      const p = url.pathname.replace(/^\/pub/, "");
      let m;
      const json = (status, body, headers = {}) => route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) });

      if ((m = p.match(/^\/player\/([^/]+)\/games\/archives$/))) {
        const months = ARCHIVES[m[1]];
        if (!months) return json(404, { code: 0, message: "User not found" });
        return json(200, { archives: Object.keys(months).sort().map((x) => `${BASE}/player/${m[1]}/games/${x}`) });
      }
      if ((m = p.match(/^\/player\/([^/]+)\/games\/(\d{4}\/\d{2})$/))) {
        return json(200, { games: (ARCHIVES[m[1]] || {})[m[2]] || [] });
      }
      if ((m = p.match(/^\/player\/([^/]+)$/))) {
        const name = decodeURIComponent(m[1]);
        if (name === "closedb" && !this.sent429) {
          this.sent429 = true;
          this.retried++;
          this.last[name] = 429;
          return json(429, { message: "Too many requests" }, { "Retry-After": "1" });
        }
        if (!(name in PLAYERS)) {
          this.last[name] = 404;
          return json(404, { code: 0, message: "User not found" });
        }
        this.last[name] = 200;
        return json(200, { username: name, status: PLAYERS[name], url: `https://www.chess.com/member/${name}` });
      }
      return json(404, { message: "unknown" });
    } finally {
      this.inFlight--;
    }
  }
}
