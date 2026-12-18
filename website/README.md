# fishfryer.org

Static files for the FishFryer website. No build step, no external requests: fonts, chess
pieces and scripts are all in this folder.

- `index.html`: the home page. The title next to the sample game's result (centipawns lost and
  seconds on each move, the two halves of the game, the whole-game score), then a walk through
  that game next to a board that follows the text, then Method (five figures, then the other
  settings in a list), What it won't do and Questions.
- `docs/`: the docs, six short pages (Introduction, Engine analysis, Statistics, Patterns,
  Limits and calibration, Reference) in a docs layout: the page list on the left, the page in
  the middle, its headings on the right.
- `terms.html`: the Terms of Service, numbered sections and clauses in the same layout as the
  docs.
- `check.html`: Check a game. Link a chess.com account, pick one of its finished games, and
  Stockfish checks every position on the visitor's computer. Then each player's result, drawn
  the way the home page draws the sample game, and every move. The page never shows which move
  the engine preferred or how it rated a position.

The docs pages and `terms.html` repeat the same page list, top bar and footer. A change to any
of those has to be made in all seven files, and to the top bar in `check.html` too.

The figures on the home page and in the docs are typed in by hand, from the source code
(`app/engine/`, `app/forensics/`) and `docs/calibration.md` on the `main` branch, and the sample
game's numbers from `demo-data.js`. The bars in the result panel at the top are printed by
`node tools/website/make-case.cjs`, also from `demo-data.js`. The five figures under Method
(win chance, telling moves, freeze, shift, false alarms) are drawn by
`node tools/website/make-figures.cjs` from `demo-data.js` and the calibration counts at the top
of that script. If a threshold or the calibration changes, change the pages
too. FishFryer's name in characters at the bottom of every page, and the numbers and patches of
characters on the cards, are drawn from the Geist font by `node tools/website/make-ascii.mjs`,
which writes them into the pages and into `site.css`. The docs describe the rules for setting a shift aside in words only, without their
numbers.

## Deploy on Cloudflare Pages

1. Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git, pick this repository.
2. Production branch: `main`. Framework preset: None. Build command: *(none)*. Build output
   directory: `website`. (Before the check page the site was published from the `website`
   branch. Switch it to `main` before the check page is merged, so the merge is what goes
   live: Settings → Build → Branch control → edit → Production branch. Older dashboards call
   the section Builds & deployments.)
3. Add the custom domain `fishfryer.org` under the project's Custom domains.

Every push to the production branch then redeploys the site within a minute or two.

`_redirects` shows the Terms at `/privacy-policy` and `/privacypolicy`, opened at the Privacy
section, for forms that ask for a privacy policy address.

The site has one address. `functions/_middleware.js` sends every pages.dev address
(fishfryer.pages.dev, and the one Cloudflare gives each deployment and branch) to the same page
on fishfryer.org. `_routes.json` keeps it, and the server part, to the pages and `/api/`: the
files a page loads are served directly and don't count towards Cloudflare's daily limit for the
server part. A new file that pages load belongs on that list too.

Links on the site have no `#` and no `.html`. Write `href="statistics"`, and to point at one
part of a page add that part's id in `data-to`: `href="statistics" data-to="the-five-signals"`.
`nav.js` does the scrolling and keeps the address clean; without it the link opens the page at
the top.

`_headers` sets a strict Content-Security-Policy and other security headers on every page, and
`Cache-Control: no-cache`, so visitors always get the newest copy of each file. The engine parts are
the exception: they are cached for a year, because a new engine comes with new part names.

Every page loads the stylesheets and scripts with a version on the end, like
`site.css?v=20261214`. When you change `site.css`, `docs.css` or a script, change that number in
all nine pages (`index.html`, `check.html`, `terms.html` and the six in `docs/`) to the day's
date, with a letter on the end for a second change on the same day (`20261214b`), so a copy a
visitor or Cloudflare kept from before can't be used with the new page.

## Server part

`functions/` and `server/`, at the top of the repository (not in this folder), answer the
addresses under `/api/`. Cloudflare Pages finds `functions/` there by itself and runs it next to
these files, with no build step.

- `/api/link/start` and `/api/link/check`: link a chess.com account. The first gives a code to
  put in the Location field of that account's chess.com profile; the second reads the profile
  and, if the code is there, links the account on this computer for 30 days. This stands in
  until "Sign in with chess.com" is approved.
- `/api/me` and `/api/logout`: which account is linked, and unlinking it.
- `/api/months` and `/api/games/YYYY-MM`: the months in which the linked account has games, and
  its finished standard-chess games of one month. Never anyone else's.
- `/api/titles?names=`: which of up to 20 players hold a title.

The link is kept in a signed cookie, so there is no database. Signing needs a secret, set once
in Cloudflare:

1. Make a long random password, 48 characters or more (a password manager can make one). The
   server part refuses anything under 32.
2. In the Pages project: Settings → Variables and Secrets → Add. Type: Secret. Name:
   `SESSION_SECRET`. Value: the password. Add it for Production and for Preview.
3. Publish the site again, so the secret takes effect: a deployment only sees the secrets that
   were saved before it started. Any push to the production branch starts a new one.

Without it every `/api/` address answers that signing in isn't set up yet, and the check page
says "Not switched on yet" with a note for the owner: no `SESSION_SECRET`, one shorter than 32
characters, or a variable whose name is almost `SESSION_SECRET`. Keep the secret in Cloudflare
only. Changing it unlinks every account.

The server part reads chess.com's Published-Data API with a User-Agent that names this site and
where to reach its developer, and keeps the answers in Cloudflare's cache for a while, so many
visitors don't mean many requests to chess.com. The monthly archives it reads hold a game only
once the game is over.

Every branch other than the production branch gets its own preview address. To keep previews
to yourself: Settings → General → Enable access policy.

To run the site with its server part on your own computer, from the top of the repository:
`npx wrangler pages dev website --binding SESSION_SECRET=<any 32 characters or more>`.

The check page (`check.html`) is the only page that uses the server part. The engine and the
statistics run in the visitor's own page: the server part never sees a game's analysis, only
which account is linked and that account's finished games.

## Files

- `site.css`: the styles for every page.
- `app/forensics/`: the statistics: telling moves, the per-move model, the signals, the combined
  score, the patterns and the calibrated values. The same code the calibration was measured with.
- `app/vendor/`: chess.js (BSD 2-Clause), for reading games and moves.
- `app/engine/`: Stockfish 19 for checking games on the site. Its engine file is about 95 MB
  and Pages serves files of up to 25 MiB, so it is stored in four parts, `stockfish-19.1` to
  `stockfish-19.4`, written by `node tools/website/split-engine.mjs`. `worker.js` joins them back
  together as they arrive and starts Stockfish; `uci.js` talks to it. `NOTICE.txt` gives the
  license and the source of this exact build.
- `docs.css`: the docs layout and its charcoal colours, used by `docs/`, `terms.html` and
  `check.html` on top of `site.css`.
- `check.css`: the check page's own styles, on top of `site.css` and `docs.css`.
- `app/check/`: the check page's scripts. `check.js` runs the page, `api.js` talks to the server
  part, `result.js` draws each player's result and the list of moves, and `words.js` writes the
  page's numbers and sentences. Like the docs, the page describes the limits behind a set-aside
  shift, a turning point, a long think and flat timing in words only.
- `docs.js`: marks the heading in view under "On this page". Optional: the pages work without it.
- `ascii.js`: the oil of characters rolling under the top section and the footer of the home
  page. It moves only while it's on screen, and stands still for visitors who ask for less
  motion. Optional, like `docs.js`.
- `nav.js`: scrolls to the part a `data-to` link names, on the same page or after opening
  another, and opens the privacy addresses at the Privacy section. Optional, like `docs.js`.
- `demo.js`: the sample game. The board shows the position each note names as it scrolls past,
  and the script draws the chart and the full game score. No libraries. The board in `index.html`
  holds the first position as plain HTML, so it shows before the script runs.
- `og.jpg`: the picture shown when the site is shared (1200×630), rendered from
  `tools/website/og.html` by `node tools/website/make-og.cjs`.
- `demo-data.js`: the sample game, generated by `tools/website/make-game.mjs` and `tools/website/export-demo.mjs`: made-up players,
  moves played by Stockfish with human-like sampling, then analysed and scored by FishFryer's own
  code, so every number in the demo is real FishFryer output for that game.
- `pieces/`: the mpchess pieces by Maxime Chupin (GPL-3.0), for the sample game's board.
- `fonts/`: Geist and Geist Mono by Vercel, variable weights (SIL Open Font License 1.1, text in
  `OFL-Geist.txt`), from the `geist` npm package, version 1.10.0.
