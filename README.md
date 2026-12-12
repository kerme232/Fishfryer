<p align="center"><img src="docs/logo.png" alt="FishFryer logo" width="160"></p>

# FishFryer

Post-game fair-play checks for finished chess.com games, as a Chrome extension.
Open source under GPL-3.0. Not affiliated with chess.com.

> **Status: all six steps built, pre-flight audit done (0.7.0).** The killswitch, the ban
> tracker, Stockfish analysis of finished games, the comparison with each player's rating,
> the player overview, and the Replay Theater with its 30-game archive scan work. Nothing has
> been tested against real chess.com pages yet, only against mock pages that imitate them.

## What it does today

**Ban tracker.** Type a username and press *Check opponents*: it reads that player's
finished games from chess.com's public API, then looks up every opponent's account status.
It lists the ones chess.com has closed for fair-play violations, with the player's record
against each of them, and also accounts closed for other reasons (which isn't necessarily
cheating) and accounts chess.com no longer has. Counts only, always with how many were
checked; a long check says roughly how many minutes are left, and a live game pauses it.

**Game analysis.** Pick any player's finished game and FishFryer runs Stockfish 19 (the
full-size engine with its full neural network, WebAssembly, in your browser) over every position
with the top 3 lines, at depth 16, 18 (standard) or 20. For each move it shows
the time taken (from the game's clock), the evaluation, the engine's best move, where the move
ranked, the centipawns it lost, how far the engine's best move was ahead of its second best,
and whether the move counts (and if not, why not). Results are saved after every position, so a
game is only analysed once per depth. The ban tracker links each game straight to this page.

**Move grades.** Every analysed move gets a grade by how much of the mover's chance of winning
it gave away, on the same win-chance curve the comparison uses: 5 points out of 100 or more is an
inaccuracy (`?!`, yellow), 10 a mistake (`?`, red), 15 a blunder (`??`, a deeper red), and the
engine's first choice is a best move (green). Forced moves aren't graded. Because the grades go
by winning chance, a pawn thrown away in an even game counts for more than one thrown away in a
game that's already won. Each grade shows as a round badge: a disc with its mark in it, or a
small plain green disc for a best move. The game page puts the badge after each move and shows
each player's counts ("1 blunder, 0 mistakes, 2 inaccuracies, 12 best moves"); the player
overview does the same, and colours its chart to match. In the Replay Theater the badge also
sits on the board, on the square the piece moved to, for the move just played. Grades describe
the moves only: they don't change the levels or any other number.

**Compared with the rating.** Once every position is analysed, each player's numbers are
compared with what's typical at their rating and time control, and the page says whether they
are *typical*, *unusual* or *very unusual* for that rating. See [How the comparison
works](#how-the-comparison-works). Both players always get exactly the same treatment.

**Player overview.** Every game analysed on this computer for one player, in one place: each
game's level, the same numbers pooled across their latest 30 games of one time control, as
the Replay Theater pools them (more games, less chance; see
[Across several games](#across-several-games)), the account's status on chess.com, and two
charts for any one game: centipawns lost move by move (with the typical value for the
rating, and any sudden change marked), and time per move grouped by how hard the move was.
Each chart has a table view. It ends by pointing to the Report option on the player's
chess.com profile; FishFryer itself reports nothing and exports nothing.

**Replay Theater.** A one-screen workstation for a player's finished games, in three panes.

- **Left, archive scanner.** Enter a username and press Scan: FishFryer reads the player's
  latest 30 finished standard games of one time control from chess.com's monthly archives
  and analyses each one that hasn't been analysed yet (Stockfish, depth 16, top 3 lines),
  one at a time. Each row shows the opponent, time control, result and the game's level as
  a tag (`Typical`, `Unusual`, `Very unusual`, or `Few moves` when there's too little to
  judge). Above the list, the same numbers pooled over those games.
- **Center, board and telemetry.** Player bars above and below the board (name, rating, time
  left, time on the latest move), transport controls, and three tracks on one shared ply axis:
  the evaluation, the centipawns lost on each move, and the seconds spent on each move. Click
  or drag on any track to scrub the board. Hover to read any move.
- **Right, this game.** A pinned strip with the game's level, a headline, and four raw
  numbers for the player against what's typical at their rating: average loss (CPL), engine
  top-move share (TOP-1), only moves found (ONLY-MOVES) and how much their time per move varied
  (CLK SD), and the player's grade counts. Below it, the moves in two columns, each with its
  centipawn loss, its grade and its time.

*Anomalies* are moves worth a second look, for both players alike. Book and forced moves
never count, and only moves aren't looked for in moves 1–12:

- **ONLY**: one move kept the balance (the next best was at least 15 win-chance points worse,
  which is always more than 150 cp), the position wasn't decided, and the move wasn't an
  obvious one (a recapture, one of only two legal moves, a way out of check with three choices
  or fewer). Found or missed.
- **FREEZE**: a think of 45 seconds or more that is also at least 4 times the player's usual
  time.
- **SHIFT**: the moves after a sudden, lasting drop in centipawn loss, when the game has one
  (the change point from [How the comparison works](#how-the-comparison-works)) that wasn't
  set aside by a veto. The headline then reads, for example, `Moves 31–42: TOP-1 92% (typ 37%)`;
  otherwise it describes the whole game (`…, shift set aside` when a veto applied).

The tags read `Typical`, `Unusual`, `Very unusual`, `Few moves`, `No rating`, `Rated 2100+`
or `Titled`. They describe numbers, not people: there is no `Engine`, `Clean` or
`Toggle` tag, because a single game can't support either kind of claim (about 1 honest game
in 40 comes out unusual).

The move table tints anomalies in their colour, and the tracks mark them too. Runs
of six or more moves at a steady 3 to 8 seconds are bracketed on the clock track, but they
aren't anomalies: plenty of people play like that. With *Slow on anomalies* on, playback
stops before each one and runs the mover's clock down for as long as they really thought
(up to 15 seconds), then moves on; at the end of a game it continues with the next.

Keyboard: ← and → step, Shift+← and Shift+→ jump to the previous or next anomaly, Space plays
and pauses, F flips the board, Home and End go to either end, `[` and `]` change game.

The labels describe what was measured, never why: there is no "engine", "cheater" or "clean"
label anywhere. *Report guide* explains how to use the Report option on chess.com (or, for
your own games, that there's nothing to report); *?* explains every number and its limits.
The board only ever shows moves that were played (no arrows, nothing drawn on it; the
engine's choice is text). The page hides whenever a live game is on screen: playback stops
and stays paused, and a scan pauses and carries on from the same position once the game is
over. Open it from the toolbar popup or from the player overview.

**Killswitch.** Whenever a live game is on screen in any chess.com tab, FishFryer locks:
nothing runs, scans pause, the engine is switched off mid-search, and the toolbar icon turns
grey with a small amber padlock. Its tooltip says why. Work continues from the same position once
the game is over, and the icon is back in full colour. A chess.com game page counts as live
while it loads (the safe choice), so a finished game can show the grey icon until its clocks
and result have appeared.

**Toolbar popup.** 320 pixels wide, in the Replay Theater's style. The tag at the top right
reads `Ready`, or `Locked: live game` while a live game is on screen in any tab; then
nothing in the popup can be started. When the active tab is a chess.com game page, the popup
shows its players (read from the tab's title) and *Open in Replay Theater* opens that
game: at once if it was analysed before at depth 18 or more, otherwise after finding it among
the player's finished games of the last 3 months and analysing it at depth 18. A game still being played is never in that
archive. When one of the players is you (the username saved by the other pages), it opens your
opponent's side; click the other name to switch. The username box opens the theater and scans
that player's latest games. *Recent* lists the last three games opened in the theater: the
player looked at, their opponent and rating, and the same level tag the theater shows
(`Typical`, `Unusual`, `Very unusual`, `Few moves`, `No rating`, `Rated 2100+`, `Titled`); click
one to open it again. The ban tracker, the analysis page and the overview are in the bottom row.

## Ground rules

These are part of the design, not settings:

1. **Finished games only.** FishFryer only reads games from chess.com's monthly archives,
   which only ever contain finished games. It never looks at a game in progress.
2. **Locked during live games.** See the next section.
3. **No live help.** No arrows, no hints, no evaluations of a position you're playing.
4. **Statistics, not verdicts.** Numbers are compared with what's typical for the player's
   rating, with the number of moves behind them shown. The page says how unusual the numbers
   are, never why. One game proves nothing.
5. **No accusation exports.** chess.com doesn't allow public cheating accusations. There is
   no export, copy or share button anywhere. If you suspect someone, use the Report option on
   their chess.com profile.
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

Chrome only adds content scripts to pages that load after an extension starts. So each time
FishFryer starts (installed, updated, reloaded, switched back on, or the browser restarted),
the background finds the chess.com tabs that are already open, locks on each for up to 15
seconds (`checking`), and adds the guard to them; the guard then answers within a second.
This is what the `scripting` permission is for.

The background (`background/service-worker.js`) keeps the reports in session storage and is
the single source of truth. FishFryer's own pages start out locked, ask the background every
3 seconds, and lock if it doesn't answer within 4. Every chess.com API request waits for the
lock to be off, and one in flight when a lock arrives is cancelled and sent again after the
game; without a lock connected the API client refuses to send anything. The engine's worker is
terminated outright the moment a lock arrives; the position it was on is searched again from
scratch after the game. The player overview and the Replay Theater hide everything while a
live game is on screen.

Nothing in FishFryer writes to a chess.com page: the guard only reads it, and there are no
clicks, injected elements, arrows or highlights anywhere. The only network requests are GETs
to `api.chess.com/pub`, sent without cookies.

The killswitch is the second layer. The first is that FishFryer only ever works with finished
games, so even an unlocked FishFryer has nothing to say about a game in progress.

## The engine

FishFryer bundles Stockfish 19, the strongest chess engine there is, in its full-size browser
build: the same engine and neural network as desktop Stockfish, compiled to WebAssembly and
copied unchanged (see `engine/NOTICE.md`). It is not a fork: FishFryer only sends it positions
from finished games and reads back its top three moves and their scores.

It runs single-threaded so that a given depth always gives the same answer, which keeps
analyses repeatable. Depths: 16 for the Replay Theater's scans, 18 for a game opened from the
popup and for the analysis page's standard setting, 20 for its deep setting. In Chromium on
one core of the test machine (a 2.3 GHz server core), a 71-position game took about 3 minutes
at depth 16 and 5 at 18, against 10 seconds for the small "lite" build at depth 12 that
FishFryer used before. A full scan of 30 games therefore takes a while: it runs in the
background, saves as it goes, and carries on where it stopped. Games analysed by the old
engine are analysed again.

What this can and can't do: someone cheating with Stockfish on a fast desktop can search
deeper than a browser can in reasonable time, so FishFryer is not "stronger than the
cheater's engine". What it measures is how closely a player's moves agree with a strong
engine's. When a deeper search changes Stockfish's first choice, it is usually between moves
of nearly equal value, and FishFryer counts centipawns lost and the top three moves, not only
exact first-choice matches. Still, a player using a different engine, a different depth, or a
deliberately weakened engine agrees less often with FishFryer's choices and looks more
ordinary than they are.

## How the comparison works

**Telling moves.** Most moves say nothing about engine use, so they are left out:

- *Opening theory.* Moves that stay inside the 3,865 named lines of Lichess's
  [chess-openings](https://github.com/lichess-org/chess-openings) list (CC0, bundled). The
  game leaves the book at its first move into a position that isn't on any of those lines. The opening's name is
  shown, and book moves are dimmed in the move list (`no: book` in its Counted column).
- *Moves 1–12*, even past the named lines: prepared players know 10–15 moves of theory and
  the standard traps, and memorised moves look exactly like engine moves. They are marked
  `no: moves 1–12` in the analysis page's move list and `MOVES 1–12` in the theater.
- *Forced moves*, with only one legal option.
- *Decided positions*: once one side has a 90% win chance or more (by the engine's
  evaluation, turned into win chances the way Lichess does), almost any move looks accurate.

What's left are the telling moves. At least 8 are needed for a player to get a level.

**Three signals**, each compared with the typical value for the rating:

| Signal | What it measures |
|---|---|
| Average loss | Centipawns lost per telling move compared with the engine's best |
| Engine's top move | Share of telling moves where the engine's first choice was played |
| Only moves found | Of the positions where only one move kept the balance (a gap of 15 win-chance points or more to the second best), how many were found. Obvious ones don't count: getting out of check with three or fewer options, or taking back a piece that was just taken. Needs at least 3. |

Each becomes a z-score (standard deviations more engine-like than typical). They are combined
assuming they are strongly related, so three moderate signals don't add up to more than
they're worth. A combined 2 or more is *unusual*, 3 or more is *very unusual*.

**Two patterns** are reported alongside, without changing the level:

- *A sudden lasting change*: a CUSUM change-point in the per-move losses, checked with a
  permutation test (999 shuffles, seeded so results don't change between runs). It's only
  reported if a change this clear turns up by chance less than 1 time in 100, the better
  stretch averages 15 cp or less, and it lasts at least 8 telling moves. When a long think
  (at least 30 s, and at least 4× the player's usual time) in a worse position comes just
  before it, that is said too.
- *Flat timing on hard moves* (live games): finding at least 5 hard only-moves, and at least
  80% of them, at a steady pace no slower than easy moves. Moves in time trouble and
  premoves are left out.

**Precision over recall.** Two more rules make a false alarm less likely, at the cost of
missing some real engine use:

- *Players rated 2100 or more, and titled players, aren't judged* (`Rated 2100+`,
  `Titled`): strong players legitimately play engine-like chess, and the typical values up
  there rest on very few games. Titles (GM, IM, FM, CM, NM and the women's titles) come from
  the player's chess.com profile. The numbers are still shown; the level and the patterns
  aren't. One such game makes a player's pooled result N/A too.
- *Vetoes on a shift.* A sudden lasting change is set aside, with a note saying why, when the
  10 moves from its first move show a human at the board: an unforced move that lost more than
  250 cp, a missed mate in one, or a premove under 0.4 s. It's also set aside when the opponent
  gave away material (a move that lost 300 cp or more and left the player over 4 pawns up)
  before move 15 and within the 10 moves before the shift. A veto only covers its own window:
  a mistake elsewhere in the game neither clears nor taints it. Vetoes don't change the level.

**What "typical" means.** The typical values were measured on 1,207 games of randomly
chosen chess.com players (2026, all four time controls, ratings 200 to 2199), analysed by
Stockfish 19 at depth 16, with accounts chess.com has closed left out. They ship with the
extension and are the same for everyone: the games you analyse never change them. How they
were measured, and every number below, is in [docs/calibration.md](docs/calibration.md).

**How often it's wrong.** Measured on honest players' games the model wasn't fitted on:

| | One game | A player's games together |
|---|---|---|
| Unusual or very unusual | 1.5% (1 in 68) | 1.1% (1 in 93) |
| Very unusual | 0.1% (1 in 1,110) | 0.5% (1 in 190) |
| A pattern reported | 1.2% | 4.9% (in any one of the games) |

And of the same honest games with a share of the player's moves swapped for the engine's
first choice (the clock times stay the player's own):

| Engine's move on | One game: unusual or more | One game: very unusual | Games together: unusual or more |
|---|---|---|---|
| 20% of moves | 7% | 0.3% | 9% |
| 50% | 44% | 8% | 68% |
| 80% | 85% | 45% | 98% |
| 100% | 99% | 78% | 100% |

A move or two from an engine at the right moment doesn't show in a single game at all: the
rates are the same as for honest games.

Of accounts chess.com closed for fair-play violations, about 1 in 4 games stand out
(25% unusual or more, 5% very unusual, on games not looked at while choosing what to
measure). chess.com doesn't say what those accounts did or in which games, and many were
closed for things that don't show in the moves, so this is how often their games look
unusual, not how much cheating FishFryer finds. That is why the page never says "cheating",
and why the right next step is the Report option on the player's chess.com profile:
chess.com's Fair Play team sees far more data than any extension can.

### Across several games

The player overview pools a player's telling moves from their latest 30 analysed games of
one time control, the most played first, the same games the Replay Theater pools (each game
compared with the typical value for the rating and time control it was played at). More
games make chance matter less, but one thing doesn't average out: how strong a player
really is compared with their rating. A fast improver or a new account plays above their
rating in every game. So the spread FishFryer allows for has three parts, all measured:
chance from move to move, good and bad days (25% of the typical loss), and true strength
versus rating (35% of the typical loss, 6 points of top-move share). A single game is judged
exactly as before; the third part is what stops many games of a strong but honest player
from adding up to "very unusual".

On a separate sample of 26 players with 30 games each (never used for fitting):

| Player | 5 games | 10 games | 30 games |
|---|---|---|---|
| Honest | 5% / 0% | 0% / 0% | 0% / 0% |
| Engine on 20% of moves | 15% / 5% | 15% / 0% | 19% / 0% |
| 2 engine moves a game | 10% / 0% | 0% / 0% | 12% / 0% |

(Unusual or more / very unusual. Each player is almost 4% here, and games too short to count
are skipped, so read it as a rough guide.) The overview also lists each game's own level: an
engine used in a few games is diluted in the pooled numbers but can stand out game by game.

## Install (unpacked)

1. Download the newest `fishfryer-<version>.zip` from
   [Releases](https://github.com/kerme232/Fishfryer/releases) and unzip it (or download or clone
   this repository).
2. Open `chrome://extensions`, turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped `fishfryer` folder (or the repository folder).
4. Click the FishFryer icon. On a finished chess.com game, *Open in Replay Theater*
   opens it; or type a username and press *Scan*. The ban tracker is in the bottom row.

Chrome 116 or later.

### Updating

Copies downloaded from GitHub can't update themselves, so each release works for about two
months (the date is in `shared/release.js`). In the last two weeks the popup shows the date;
after it, FishFryer's pages show where to get the newest version instead of running. To update:

1. Download the newest zip from [Releases](https://github.com/kerme232/Fishfryer/releases).
2. Unzip it and copy everything inside into your FishFryer folder, replacing the old files.
3. Open `chrome://extensions` and click ↻ (Reload) on FishFryer.

Use the same folder: Chrome keeps your saved analyses and settings with the extension, and a
copy loaded from another folder counts as a different extension. The live-game guard doesn't
look at the date and keeps working either way.

## Privacy

FishFryer talks to one server: `api.chess.com`, one request at a time with at least 300 ms
between them, as chess.com asks. A `429 Too Many Requests` (or a temporary 5xx) is retried
after 1, 2, 4, 8 and 16 seconds, never sooner than chess.com's `Retry-After`, then reported.
The player overview reads only what's saved on this computer, plus one account-status lookup;
a Replay Theater scan also looks up the profiles of the players in the scanned games, for
their titles (cached for 12 hours).
The engine and the opening list run inside the extension; positions are never sent anywhere
(this is why FishFryer bundles an opening list instead of querying the Lichess Opening
Explorer). Nothing about the games you analyse changes the typical values: those are fixed,
measured values that ship with the extension (see [docs/calibration.md](docs/calibration.md)).
Your username and the statuses and titles it looked up are stored in your browser only.
Each release's end date (see *Updating*) is compared with this computer's clock; nothing is
sent anywhere to check it.
The popup reads the address and title of the active tab, only when it's a chess.com page,
to offer that game; nothing about the tab is sent anywhere. The last 20 games opened in the
Replay Theater (players, rating and level) are kept in extension storage for its *Recent* list.

Permissions: `storage`; `scripting`, only to add the live-game guard to chess.com tabs that
were open before FishFryer started; and host access to `chess.com` (the guard) and
`api.chess.com` (the archives). Nothing is listed in `web_accessible_resources`, so chess.com
pages can't load or detect FishFryer's files; the engine runs only inside FishFryer's own pages,
allowed by `'wasm-unsafe-eval'` in their content security policy. Past months'
games are cached so repeat scans are fast; the current month is always read fresh. The Replay
Theater's font is bundled, so no page ever contacts a font service.

## Development

```bash
npm test
```

```bash
xvfb-run -a npm run e2e
```

`npm test` runs the unit tests (Node 20+). `npm run e2e` loads the extension in Chromium with
Playwright, serves mock chess.com pages and a mock chess.com API, and checks the killswitch, the
ban tracker, the analysis (with the real engine), the player overview and the Replay
Theater (including its layout rules and a scan with the real engine), the toolbar popup
(its layout rules, a game opened from a chess.com tab, the lookup and recent games) end to
end, and last, a restart with a live game already open. Extensions need a headed browser; on Linux without a
screen, use `xvfb-run`. Set `E2E_SHOTS=<folder>` to save screenshots, and
`E2E_ONLY=theater,player` (suite names) to run only some suites.

To make a release: `node tools/release.mjs 1.0.0` sets the version, sets the end date to 60
days from today (`--days` to change it) and writes `dist/fishfryer-1.0.0.zip` for the GitHub
release (the extension without tests and tools). The browser tests refuse to run once the
date in `shared/release.js` has passed, since every page would show only the notice.

The engine and chess.js are committed so the extension loads as-is. To update them:
`npm install`, then `npm run vendor` (see `engine/NOTICE.md`).

The toolbar icon's two states, `icons/icon-active.png` (full colour) and
`icons/icon-locked.png` (dimmed grey with an amber padlock), each have a 32-pixel version
(`icon-active@2x.png`, `icon-locked@2x.png`): Chrome shows the 16 px image pixel for pixel
on screens at 100%, the 32 px one at 200%, and shrinks the 32 px one in between.
`node scripts/build-icons.js` makes them from `icons/icon16.png` and `icon32.png`; the
padlock is drawn pixel by pixel for each size in that script.

The opening list is generated from Lichess's chess-openings TSV files:
`node scripts/build-book.js [folder with a.tsv … e.tsv]` (without a folder it downloads them
from GitHub) writes `forensics/book-data.js`.

`test/fixtures/bot-game.json` and `bot-game-2.json` are games generated with Stockfish in
Node: "Student" picks among the engine's top three at a low depth, "BotF" always plays the
engine's best move at a steady 3.5 to 4.5 seconds. The end-to-end tests use them to check that
an engine-perfect player stands out and a human-like one doesn't. The second game is short
(25 moves): with moves 1–12 left out it has too few telling moves for a level, so the pooled
result rests on the first game.

The Replay Theater's tests use a game built in the browser (`test/e2e/synthetic.js`): random
quiet moves with made-up engine lines (30 moves), arranged so it has exactly one freeze, one
only move found and one only move missed, all after move 12. It's saved straight into the extension's database, so most of
the tests need no engine run. The scan test uses BotF's mock archive, where one short game
hasn't been analysed yet.

## Layout

```
manifest.json
background/service-worker.js   killswitch state, answers "get-lock"
background/toolbar-icon.js     the toolbar icon: full colour, or grey with a padlock while locked
content/live-guard.js          reports live games from chess.com tabs
shared/lock-core.js            the lock rule (pure, unit-tested)
shared/lock-client.js          used by FishFryer pages to wait for / react to the lock
shared/bans-core.js            ban tracker logic (pure, unit-tested)
shared/recent.js               the popup's recent games; reading chess.com game addresses and titles
api/chesscom.js                chess.com public API: GET only, one request at a time, 300 ms apart,
                               exponential backoff on 429/5xx, gated and cancelled by the lock
api/profiles.js                account status and title from profiles (cached)
api/cache.js                   IndexedDB: analyses (partial ones too) and analysed games by player
engine/uci.js                  Stockfish in a Web Worker over UCI; kill() ends it at once
engine/analyse.js              every position of a game, MultiPV 3, waits out the lock
engine/stockfish-19-single.*   the engine, full size, unmodified (GPL-3.0, see engine/NOTICE.md)
forensics/pgn.js               finished games only: moves, positions, time per move from clocks
forensics/evals.js             scores, mates, win chances
forensics/moves.js             per-move loss, rank, gaps, only moves, obvious moves, telling moves
forensics/book.js              opening theory from the bundled list (book-data.js, CC0, generated)
forensics/baseline.js          typical values per rating and time class, read off the measured tables
forensics/calibration.js       the measured tables, spreads and rates (written by tools/calibrate/fit.js)
forensics/cusum.js             change-point in per-move losses, with a permutation test
forensics/timing.js            time vs difficulty from the clocks, long thinks
forensics/score.js             a player vs their rating, in one game or pooled across games
forensics/moments.js           anomalies (only moves, freezes, shift windows) and 3–8 s runs
vendor/chess.js                move rules (BSD-2, see vendor/NOTICE.md)
ui/bans.html, .js, .css        the ban tracker
ui/game.html, game.js          the analysis page
ui/player.html, .js, .css      the player overview
ui/player-data.js              loads a player's analysed games (overview and theater)
ui/theater.html, .js, .css     the Replay Theater
ui/scan.js                     the theater's archive scan: latest games, or one game by number
ui/levels.js                   the square level tags (theater and popup)
ui/calibration-notes.js        plain-language notes on the measured values and rates
ui/telemetry.js                the three tracks under the board (SVG, click and drag to scrub)
ui/board.js                    the board: pieces and last-move squares, nothing else
ui/pieces/                     piece images (mpchess, GPL-3.0, see ui/pieces/NOTICE.md)
ui/charts.js                   SVG charts: loss per move, time by difficulty (hover + keyboard)
ui/verdict.js                  levels in words, the statistics table, shared wording
ui/forensic-text.js            the newer numbers in words: z, how rare, IPR, move-time variety
ui/tokens.css, house.css       colours and fonts for every screen; the pages' shared style
popup/                         toolbar popup: status, the game in the active tab, lookup, recent games
icons/                         the logo at 16-128 px; the toolbar's two states (icon-active*, icon-locked*)
docs/logo.png                  the logo
test/unit/                     node:test
test/e2e/                      Playwright with mock pages and API (suites/ holds the scenarios)
scripts/vendor.js              copies the engine and chess.js from node_modules
scripts/build-book.js          builds forensics/book-data.js from Lichess's opening list
scripts/build-icons.js         makes the toolbar icons (full colour and locked) from the logo
tools/calibrate/               measuring the typical values on real games (docs/calibration.md):
                               collect.js, status.js, analyse.js (native Stockfish), fit.js, report.js
```

Next: testing against real chess.com pages.

## License

GPL-3.0. See [LICENSE](LICENSE). Bundles Stockfish (GPL-3.0), chess.js (BSD-2-Clause),
opening names and positions from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings)
(CC0 1.0), and the mpchess chess pieces by Maxime Chupin (GPL-3.0).
