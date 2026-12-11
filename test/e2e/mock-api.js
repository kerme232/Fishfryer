// A stand-in for api.chess.com/pub with two months of games for "tester".
// It counts requests, records how many ran at once, and answers 429 once.

const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const CUR = `${now.getUTCFullYear()}/${pad(now.getUTCMonth() + 1)}`;
const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const PREV = `${prevDate.getUTCFullYear()}/${pad(prevDate.getUTCMonth() + 1)}`;
const BASE = "https://api.chess.com/pub";

let id = 1000;
function game(oppName, myResult, oppResult, { white = true, rated = true, timeClass = "blitz", end } = {}) {
  const me = { username: "Tester", result: myResult, rating: 1200 };
  const opp = { username: oppName, result: oppResult, rating: 1250 };
  id++;
  return {
    url: `https://www.chess.com/game/live/${id}`,
    end_time: end || 1_700_000_000 + id,
    rated,
    time_class: timeClass,
    rules: "chess",
    white: white ? me : opp,
    black: white ? opp : me,
  };
}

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
    game("CheatA", "win", "resigned", { white: false }),
    game("NewE", "checkmated", "win"),
    game("GoodC", "timeout", "win"),
  ],
};

const PLAYERS = {
  cheata: "closed:fair_play_violations",
  newe: "closed:fair_play_violations",
  closedb: "closed",
  goodc: "premium",
  tester: "basic",
};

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
        if (m[1] !== "tester") return json(404, { code: 0, message: "User not found" });
        return json(200, { archives: [PREV, CUR].map((x) => `${BASE}/player/tester/games/${x}`) });
      }
      if ((m = p.match(/^\/player\/tester\/games\/(\d{4}\/\d{2})$/))) {
        return json(200, { games: MONTHS[m[1]] || [] });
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
