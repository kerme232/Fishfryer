<p align="center"><img src="docs/logo.png" alt="FishFryer logo" width="160"></p>

# FishFryer

Coming Soon.

This is FishFryer's source code, here to read. It's switched off (`shared/available.js`):
every page shows only "Coming Soon" and a link back here, and nothing else runs.

## Tests

```bash
npm test
```

```bash
xvfb-run -a npm run e2e
```

`npm test` runs the unit tests (Node 20+). `npm run e2e` runs the browser tests with
Playwright and mock pages. Browser extensions need a browser with a window, so on Linux without
a screen use `xvfb-run`. Both check the code on a copy with the switch on; the browser tests
then load this folder as it is and check that it's switched off.

## License

GPL-3.0. See [LICENSE](LICENSE). Bundles Stockfish (GPL-3.0), chess.js (BSD-2-Clause),
opening names and positions from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings)
(CC0 1.0), and the mpchess chess pieces by Maxime Chupin (GPL-3.0).

Not affiliated with chess.com.
