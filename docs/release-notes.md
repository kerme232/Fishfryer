# Release notes

## 1.0.0

The typical values FishFryer compares a player with are now measured, where before they were
educated guesses. They come from 1,207 games of randomly chosen chess.com players in all four
time controls, analysed by Stockfish 19 at depth 16. How they were measured, and how often
FishFryer is wrong, is in [calibration.md](calibration.md).

- On honest players' games about 1 in 68 single games comes out "unusual" or more, and about
  1 in 1,110 "very unusual". The guessed values gave 1 in 31 and 1 in 380 on the same games.
- New numbers, now that they have typical values to compare with: the share of the engine's
  top three moves, turning points, how varied the move times are, and a performance rating.
- The analysis page, player overview and ban tracker have the Replay Theater's look.
- The Replay Theater saves its scan after every position, as the analysis page does.
- When chess.com refuses a request (often because of a VPN or proxy), the page says so.
- Each copy from GitHub stops working on a set date (this one on February 10, 2027). After
  that its pages say where to get the newest version. The live-game lock keeps working
  regardless.
