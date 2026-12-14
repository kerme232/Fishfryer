# Release notes

## 1.0.0

FishFryer runs on [fishfryer.org](https://fishfryer.org). Link a chess.com account by putting a
short code on its profile for a moment, pick one of its finished games, and Stockfish 19 checks
every position on your own computer. Each player's moves and move times are then compared with
what's typical for their rating.

The typical values are measured, not guessed. They come from 1,207 games of randomly chosen
chess.com players in all four time controls, analysed by Stockfish 19 at depth 16. How they were
measured, and how often FishFryer is wrong, is in [calibration.md](calibration.md).

- On honest players' games about 1 in 68 single games comes out "unusual" or more, and about
  1 in 1,110 "very unusual".
- For each player: a level, the combined score and how rare it is, the signals next to their
  typical values, a shift where the play changed and stayed changed, flat timing, the clock
  facts and a performance range.
- Only finished games are read, from the linked account's archive, where a game appears once
  it's over. The page never shows which move the engine preferred or how it rated a position.
- A small server part reads chess.com's public data and keeps the answers in Cloudflare's cache
  for a while. No database and no analytics.
- The earlier version, which ran inside chess.com's pages, is gone.
