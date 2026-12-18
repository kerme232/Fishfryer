<p align="center"><img src="docs/logo.png" alt="FishFryer logo" width="160"></p>

# FishFryer

Post-game fair-play statistics for finished chess.com games, at [fishfryer.org](https://fishfryer.org).

Link your chess.com account, pick one of its finished games, and Stockfish 19 checks every
position on your own computer. FishFryer then compares each player's moves and move times with
what's typical for their rating, says how rare the result is, and finds the move where a
player's play changed and stayed changed. It never says that anyone cheated: only chess.com's
Fair Play team can decide that.

## Where things are

- `website/`: fishfryer.org, served by Cloudflare Pages. See [website/README.md](website/README.md).
  `website/check.html` is where a linked account's finished games are checked, and
  `website/app/` holds the engine (`engine/`), the statistics (`forensics/`) and that page's
  scripts (`check/`).
- `functions/` and `server/`: the site's server part (Cloudflare Pages Functions). It links a
  chess.com account and reads that account's finished games, and sends visitors who arrive at a
  pages.dev address to fishfryer.org.
- `docs/`: [how the typical values were measured](docs/calibration.md), and the release notes.
- `tools/calibrate/`: the scripts that measured them. `tools/website/`: the scripts that made the
  home page's sample game, its figures and the share picture, and that split the engine into
  parts.
- `scripts/`: `vendor.js` copies chess.js and the engine from `node_modules` into `website/app/`;
  `build-book.js` builds the opening book.
- `test/`: the unit tests (`test/unit/`) and the website's tests (`test/web/`).

## Tests

```bash
npm test
```

```bash
npm run web
```

`npm test` runs the unit tests (Node 20+): the engine code, the statistics and the check page's
words. `npm run web` runs the website's tests: the engine in a headless Chromium page
(Playwright), the server part against a fake chess.com, and the check page from linking an
account to a finished check, so no real requests go out. Checking the home page's sample game
takes a few minutes; `FF_QUICK=1 npm run web` leaves it out.

## Updating the engine or chess.js

```bash
npm install
```

```bash
npm run vendor
```

The engine file is checked against the hash in `website/app/engine/NOTICE.txt` before it is split
into parts. A different engine also means measuring the typical values again
([docs/calibration.md](docs/calibration.md)).

## License

GPL-3.0. See [LICENSE](LICENSE). Bundles Stockfish (GPL-3.0), chess.js (BSD-2-Clause),
opening names and positions from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings)
(CC0 1.0), the mpchess chess pieces by Maxime Chupin (GPL-3.0), and the Geist fonts by Vercel
(SIL Open Font License 1.1).

Not affiliated with chess.com.
