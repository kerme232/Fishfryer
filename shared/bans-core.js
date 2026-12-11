// Ban tracker logic, kept free of browser APIs so it can be unit-tested.

// chess.com game result codes (Published-Data API). Anything not a win or a draw is a loss.
const DRAWS = new Set(["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"]);

export function outcomeFor(code) {
  if (code === "win") return "win";
  if (DRAWS.has(code)) return "draw";
  return "loss";
}

const GAME_URL = /^https:\/\/www\.chess\.com\//;

// One month of games from the API -> this player's games, in a small form worth caching.
export function gamesForUser(games, username) {
  const me = String(username || "").trim().toLowerCase();
  const out = [];
  for (const g of games || []) {
    if (!g || !g.white || !g.black) continue;
    const white = String(g.white.username || "").toLowerCase();
    const black = String(g.black.username || "").toLowerCase();
    let mine, theirs, color;
    if (white === me) [mine, theirs, color] = [g.white, g.black, "white"];
    else if (black === me) [mine, theirs, color] = [g.black, g.white, "black"];
    else continue;
    if (!theirs.username || !mine.result) continue;
    out.push({
      opp: String(theirs.username),
      key: String(theirs.username).toLowerCase(),
      color,
      outcome: outcomeFor(mine.result),
      rated: g.rated !== false,
      timeClass: String(g.time_class || ""),
      rules: String(g.rules || "chess"),
      end: Number(g.end_time) || 0,
      url: GAME_URL.test(String(g.url || "")) ? String(g.url) : "",
    });
  }
  return out;
}

const MONTH_IN_URL = /\/games\/(\d{4})\/(\d{2})\/?$/;

export function monthOf(url) {
  const m = String(url).match(MONTH_IN_URL);
  return m ? { year: Number(m[1]), month: Number(m[2]) } : null;
}

export function monthLabel(url) {
  const m = monthOf(url);
  if (!m) return "";
  return new Date(Date.UTC(m.year, m.month - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function isCurrentMonth(url, now = new Date()) {
  const m = monthOf(url);
  return !!m && m.year === now.getUTCFullYear() && m.month === now.getUTCMonth() + 1;
}

// The archives to read, newest first. months = 0 means all of them.
export function pickArchives(urls, months, now = new Date()) {
  const current = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const picked = [];
  for (const url of urls || []) {
    const m = monthOf(url);
    if (!m) continue;
    const index = m.year * 12 + (m.month - 1);
    if (months > 0 && index <= current - months) continue;
    picked.push({ url, index });
  }
  return picked.sort((a, b) => b.index - a.index).map((p) => p.url);
}

// A profile from the API (or null when the account is gone) -> what we show.
export function classifyStatus(profile) {
  if (!profile) return "missing";
  const status = String(profile.status || "");
  if (status === "closed:fair_play_violations") return "fair_play";
  if (status.startsWith("closed")) return "closed";
  return "active";
}

const HOUR = 3600_000;

// How long a looked-up status is reused. Open accounts are checked again sooner,
// since they are the ones that might be closed next.
export function statusFresh(entry, now = Date.now()) {
  if (!entry || typeof entry.t !== "number") return false;
  const age = now - entry.t;
  if (entry.s === "fair_play" || entry.s === "closed") return age < 7 * 24 * HOUR;
  return age < 12 * HOUR;
}

// Drops cache entries nobody will reuse.
export function pruneStatusCache(cache, now = Date.now()) {
  const out = {};
  for (const [key, entry] of Object.entries(cache || {})) if (entry && now - entry.t < 30 * 24 * HOUR) out[key] = entry;
  return out;
}

// Groups games by opponent and joins the statuses known so far.
export function summarize(games, statuses) {
  const byOpp = new Map();
  for (const g of games) {
    let row = byOpp.get(g.key);
    if (!row) {
      row = { key: g.key, opp: g.opp, games: 0, win: 0, loss: 0, draw: 0, last: 0, lastUrl: "", timeClasses: new Set() };
      byOpp.set(g.key, row);
    }
    row.games++;
    row[g.outcome]++;
    if (g.timeClass) row.timeClasses.add(g.timeClass);
    if (g.end >= row.last) {
      row.last = g.end;
      row.lastUrl = g.url;
      row.opp = g.opp;
    }
  }

  const rows = [...byOpp.values()].map((r) => ({ ...r, timeClasses: [...r.timeClasses].sort(), status: statuses[r.key] || null }));
  const order = (a, b) => b.loss - a.loss || b.games - a.games || b.last - a.last || a.key.localeCompare(b.key);
  const fairPlay = rows.filter((r) => r.status === "fair_play").sort(order);
  const closed = rows.filter((r) => r.status === "closed").sort(order);
  const missing = rows.filter((r) => r.status === "missing").sort(order);

  const sum = (list, field) => list.reduce((n, r) => n + r[field], 0);
  return {
    fairPlay,
    closed,
    missing,
    totals: {
      games: games.length,
      opponents: rows.length,
      checked: rows.filter((r) => r.status).length,
      fairPlay: fairPlay.length,
      closed: closed.length,
      missing: missing.length,
      vsFairPlay: { games: sum(fairPlay, "games"), win: sum(fairPlay, "win"), loss: sum(fairPlay, "loss"), draw: sum(fairPlay, "draw") },
    },
  };
}
