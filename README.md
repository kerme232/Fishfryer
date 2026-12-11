<p align="center"><img src="docs/logo.png" alt="FishFryer logo" width="160"></p>

# FishFryer

Post-game fair-play checks for finished chess.com games, as a Chrome extension.
Open source under GPL-3.0. Not affiliated with chess.com.

> **Status: step 1 of 6.** The killswitch and the ban tracker work. Game forensics
> (Stockfish analysis of finished games) and the Replay Theater come next.

## What it does today

**Ban tracker.** Reads your finished games from chess.com's public API, then looks up
every opponent's account status. It lists the ones chess.com has closed for fair-play
violations, with your record against each of them. It also shows accounts closed for other
reasons (which isn't necessarily cheating) and accounts chess.com no longer lists.

**Killswitch.** Whenever a live game is on screen in any chess.com tab, FishFryer locks:
nothing runs, scans pause, and the toolbar badge reads `LIVE`. Work continues once the game
is over.

## Ground rules

These are part of the design, not settings:

1. **Finished games only.** FishFryer only reads games from chess.com's monthly archives,
   which only ever contain finished games. It never looks at a game in progress.
2. **Locked during live games.** See the next section.
3. **No live help.** No arrows, no hints, no evaluations of a position you're playing.
4. **Statistics, not verdicts.** Once forensics arrive, numbers are compared to what's normal
   for the player's rating, with the sample size shown. One game proves nothing.
5. **No accusation exports.** chess.com doesn't allow public cheating accusations. If you
   suspect someone, use chess.com's own Report button.
6. **Same numbers for everyone, and no tips.** Your own games are measured exactly like your
   opponents'. FishFryer never suggests how to make play look less engine-like.

## How the killswitch decides

`content/live-guard.js` runs on every chess.com page. It never reads moves or changes the
page; it only reports to the background whether a live game might be on screen. The rule is
*if in doubt, lock*:

| Locked when | Reason shown |
|---|---|
| A clock's time changed in the last 4 seconds, on any chess.com page | `clock-ticking` |
| A clock is marked as running and no result is shown | `clock-running` |
| A play page (`/play/…`, `/game/live/…`) shows clocks and no result | `play-page` |
| A play page is still loading | `page-loading` |

It unlocks when the result is shown (game-over window, `1-0` in the move list, a
Game Review or Rematch button), when the tab is closed, or 10 seconds after the tab leaves
chess.com. A live report is trusted for 3 minutes and repeated every 20 seconds, so a lock
can't lapse while the game tab is open.

The background (`background/service-worker.js`) keeps the reports in session storage and is
the single source of truth. FishFryer's own pages start out locked, check with the background
before every request, and stop the moment a lock arrives.

The killswitch is the second layer. The first is that FishFryer only ever works with finished
games, so even an unlocked FishFryer has nothing to say about a game in progress.

## Install (unpacked)

1. Download or clone this repository.
2. Open `chrome://extensions`, turn on **Developer mode**.
3. Click **Load unpacked** and choose the repository folder.
4. Click the FishFryer icon, enter your chess.com username, and open the ban tracker.

Chrome 116 or later.

## Privacy

FishFryer talks to one server: `api.chess.com`, one request at a time, as chess.com asks.
Your username and the statuses it looked up are stored in your browser only. Past months'
games are cached so repeat scans are fast; the current month is always read fresh.

## Development

```bash
npm test
```

```bash
xvfb-run -a npm run e2e
```

`npm test` runs the unit tests (Node 20+). `npm run e2e` loads the extension in Chromium with
Playwright, serves mock chess.com pages and a mock chess.com API, and checks the killswitch and
the ban tracker end to end. Extensions need a headed browser; on Linux without a screen, use
`xvfb-run`. Set `E2E_SHOTS=<folder>` to save screenshots.

## Layout

```
manifest.json
background/service-worker.js   killswitch state, badge, answers "get-lock"
content/live-guard.js          reports live games from chess.com tabs
shared/lock-core.js            the lock rule (pure, unit-tested)
shared/lock-client.js          used by FishFryer pages to wait for / react to the lock
shared/bans-core.js            ban tracker logic (pure, unit-tested)
api/chesscom.js                chess.com public API: one request at a time, waits out 429s
ui/bans.html, bans.js          the ban tracker
ui/theme.css                   shared styles
popup/                         toolbar popup
icons/, docs/logo.png
test/unit/                     node:test
test/e2e/                      Playwright with mock pages and API
```

Coming next: `engine/` (Stockfish WASM worker), `forensics/` (centipawn loss, move sharpness,
time vs complexity, CUSUM change-points, rating baselines) and the Replay Theater.

## License

GPL-3.0. See [LICENSE](LICENSE).
