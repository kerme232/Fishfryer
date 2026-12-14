<p align="center"><img src="docs/logo.png" alt="FishFryer logo" width="160"></p>

# FishFryer

Coming Soon.

This is FishFryer's source code, here to read. It's switched off (`shared/available.js`):
every page shows only "Coming Soon" and a link back here, and nothing else runs.

## Where things are

- `website/`: fishfryer.org, served by Cloudflare Pages. See [website/README.md](website/README.md).
  `website/app/` holds the engine and the statistics the site checks games with.
- `functions/` and `server/`: the site's server part (Cloudflare Pages Functions). It links a
  chess.com account and reads that account's finished games.
- The rest (`manifest.json`, `background/`, `content/`, `popup/`, `ui/`, `shared/`, `api/`,
  `engine/`) is the earlier version, which ran inside chess.com's pages. It stays switched off
  and goes once the site does everything it did.

## Tests

```bash
npm test
```

```bash
npm run web
```

```bash
xvfb-run -a npm run e2e
```

`npm test` runs the unit tests (Node 20+). `npm run web` runs the website's tests: the engine in
a headless Chromium page (Playwright) and the server part against a fake chess.com, so no real
requests go out. `npm run e2e` runs the browser tests of the earlier version with Playwright and
mock pages. Browser extensions need a browser with a window, so on Linux without a screen use
`xvfb-run`. Those check the code on a copy with the switch on, then load this folder as it is
and check that it's switched off.

## License

GPL-3.0. See [LICENSE](LICENSE). Bundles Stockfish (GPL-3.0), chess.js (BSD-2-Clause),
opening names and positions from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings)
(CC0 1.0), and the mpchess chess pieces by Maxime Chupin (GPL-3.0).

Not affiliated with chess.com.
