// Stand-ins for chess.com pages. They only copy the parts the guard looks at:
// clock elements, a game-over window, result marks and a few buttons.

import { TAB_GAME } from "./mock-api.js";

const clockScript = (startRunning) => `
<script>
  let left = 600, running = ${startRunning};
  const fmt = (s) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  setInterval(() => {
    if (!running) return;
    left--;
    document.querySelector(".clock-bottom .clock-time-monospace").textContent = fmt(left);
  }, 1000);
  window.stallClock = () => { running = false; };
  window.endGame = () => {
    running = false;
    document.querySelector(".clock-bottom").classList.remove("clock-player-turn");
    const modal = document.createElement("div");
    modal.className = "game-over-modal-content";
    modal.innerHTML = '<div class="header-title">White Won</div><div>by checkmate</div><button>Game Review</button><button>Rematch</button>';
    document.body.append(modal);
    const result = document.createElement("div");
    result.className = "game-result";
    result.textContent = "1-0";
    document.querySelector(".move-list").append(result);
  };
</script>`;

const board = (bottomClass = "clock-player-turn", time = "10:00") => `
  <div class="clock-component clock-black clock-top"><span class="clock-time-monospace">10:00</span></div>
  <div style="width:400px;height:400px;background:#769656"></div>
  <div class="clock-component clock-white clock-bottom ${bottomClass}"><span class="clock-time-monospace">${time}</span></div>`;

const shell = (body, title = "chess.com mock") => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;

const livePage = shell(`
  ${board()}
  <div class="move-list"><div class="move">1. e4 e5</div></div>
  <button>Offer draw</button><button>Resign</button>
  <nav><a>New Game</a><a>Games</a><a>Players</a></nav>
  ${clockScript(true)}`);

export const pages = {
  "/game/live/111": livePage,
  "/game/live/333": livePage,
  "/game/live/444": livePage,
  // Finished: frozen clocks, one still carrying the "turn" class, and the result shown.
  "/game/live/222": shell(`
    ${board("clock-player-turn", "3:12")}
    <div class="move-list"><div class="move">1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#</div><div class="game-result">1-0</div></div>
    <button>Game Review</button>`),
  // A finished game titled the way chess.com titles game pages, for the popup.
  [new URL(TAB_GAME.url).pathname]: shell(`
    ${board("", "0:57")}
    <div class="move-list"><div class="move">1. e4 e5 2. Nf3 Nc6</div><div class="game-result">0-1</div></div>
    <button>Game Review</button>`, `Chess: ${TAB_GAME.white.username} vs ${TAB_GAME.black.username} - Chess.com`),
  // Lobby before a game: clocks drawn, nothing running, no result.
  "/play/online": shell(`${board("", "10:00")}<button>Play</button><nav><a>New Game</a></nav>`),
  // Someone else's game being watched: clocks tick on a non-play page.
  "/watch": shell(`${board("")}${clockScript(true)}`),
  "/member/someone": shell(`<h1>someone</h1><p>Joined 2020</p><a href="/games">Games</a>`),
};
