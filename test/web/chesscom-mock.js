// A fake chess.com Published-Data API for the tests. It replaces fetch for api.chess.com only;
// every other request goes out as usual. Edit `data` to change what it answers.
//
//   const mock = mockChessCom();  ...  mock.restore();

export function sampleData() {
  const game = (n, end, white, black, extra = {}) => ({
    url: `https://www.chess.com/game/live/${n}`,
    uuid: `0000000${n}-aaaa-4bbb-8ccc-${String(n).padStart(12, "0")}`,
    pgn: `[Event "Live Chess"]\n[White "${white.username}"]\n[Black "${black.username}"]\n[Result "1-0"]\n\n1. e4 {[%clk 0:09:58]} 1... e5 {[%clk 0:09:57]} 2. Qh5 {[%clk 0:09:50]} 2... Nc6 {[%clk 0:09:40]} 3. Bc4 {[%clk 0:09:45]} 3... Nf6 {[%clk 0:09:30]} 4. Qxf7# {[%clk 0:09:41]} 1-0\n`,
    time_control: "600", end_time: end, rated: true, time_class: "rapid", rules: "chess",
    white, black, ...extra,
  });
  const me = (rating, result) => ({ username: "Subject_A", rating, result, "@id": "https://api.chess.com/pub/player/subject_a" });
  const them = (name, rating, result) => ({ username: name, rating, result, "@id": `https://api.chess.com/pub/player/${name.toLowerCase()}` });
  return {
    profiles: {
      subject_a: { username: "Subject_A", location: "Somewhere", status: "basic" },
      opponent_b: { username: "Opponent_B", status: "basic" },
      titled_c: { username: "Titled_C", title: "IM", status: "basic" },
    },
    archives: { subject_a: ["2026/11", "2026/12"] },
    games: {
      "subject_a/2026/11": [
        game(1, 1764000000, me(1450, "win"), them("Opponent_B", 1462, "checkmated")),
        game(2, 1764100000, them("Titled_C", 2390, "win"), me(1455, "resigned")),
        game(3, 1764200000, me(1449, "win"), them("Opponent_B", 1460, "resigned"), { rules: "chess960" }),
      ],
      "subject_a/2026/12": [game(4, 1765600000, me(1452, "win"), them("Opponent_B", 1461, "checkmated"))],
    },
    titled: { IM: ["Titled_C", "someone_else"], GM: ["a_gm"] },
    busy: false, // answer 429 to everything
  };
}

export function mockChessCom(data = sampleData()) {
  const real = globalThis.fetch;
  const requests = [];
  const answer = (status, body) => new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url ?? String(input));
    if (url.hostname !== "api.chess.com") return real(input, init);
    const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
    requests.push({ path: url.pathname, userAgent: headers.get("User-Agent"), cf: init.cf });
    if (data.busy) return answer(429, { message: "slow down" });
    let m;
    if ((m = /^\/pub\/player\/([^/]+)$/.exec(url.pathname))) {
      const p = data.profiles[m[1]];
      return p ? answer(200, { "@id": `https://api.chess.com/pub/player/${m[1]}`, ...p }) : answer(404, { code: 0, message: "not found" });
    }
    if ((m = /^\/pub\/player\/([^/]+)\/games\/archives$/.exec(url.pathname))) {
      const months = data.archives[m[1]];
      return months ? answer(200, { archives: months.map((x) => `https://api.chess.com/pub/player/${m[1]}/games/${x}`) }) : answer(404, {});
    }
    if ((m = /^\/pub\/player\/([^/]+)\/games\/(\d{4})\/(\d{2})$/.exec(url.pathname))) {
      return answer(200, { games: data.games[`${m[1]}/${m[2]}/${m[3]}`] || [] });
    }
    if ((m = /^\/pub\/titled\/([A-Z]+)$/.exec(url.pathname))) return answer(200, { players: data.titled[m[1]] || [] });
    return answer(404, {});
  };
  return { data, requests, restore: () => { globalThis.fetch = real; } };
}
