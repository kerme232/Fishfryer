# Calibration: how FishFryer's typical values were measured

FishFryer compares a player's numbers in a game with what is typical for their rating and
time control, and says how unusual the difference is. Up to version 0.9 the typical values,
and the spread allowed around them, were educated guesses. From version 0.10 they are
measured on real games, as described here. The same measurements also show how often
FishFryer's levels and patterns come up for honest players, and for players chess.com has
caught.

Everything below can be repeated with the scripts in [`tools/calibrate/`](../tools/calibrate/).
The numbers are in [`tools/calibrate/results.json`](../tools/calibrate/results.json), and the
values the extension uses are in [`forensics/calibration.js`](../forensics/calibration.js).
Both are written by the scripts and contain no usernames or game links.

## What was collected

**Games.** All games came from chess.com's public API, the same data anyone can download. For
each time class (bullet, blitz, rapid, daily) and each 200-point rating band from 200 to 2199,
eight players were picked who had at least four rated standard games of that time class in
their last two months of play. Their four latest such games were kept: 32 games per band and
time class.

**Who was picked.** The search started from random players in the public lists of ten
countries (Iceland, New Zealand, Norway, Ireland, Finland, Denmark, Singapore, South Africa,
Portugal, Czechia) and from the opponents of a few titled players (for the higher bands). From
there, the opponents found in those games were picked at random to fill the bands that were
still short. Titled players and closed accounts were never picked.

**Both players count.** Every game is used twice: once for the player who was picked, once for
their opponent, who is in effect a second random player of about the same rating. The picked
players' four games each are what show how much a player's numbers vary from game to game,
and how much is down to the player.

**The honest sample** is everyone in those games except:

- accounts chess.com has closed, for any reason, or that no longer exist;
- titled players (FishFryer never judges them anyway).

Some players who use an engine and haven't been caught are surely still in it. That makes the
false-alarm rates below a little too high, if anything, not too low.

**The fair-play sample.** Account statuses were looked up for every player in the games and
for a few thousand more players taken at random from the opponents seen while collecting.
For each account chess.com has closed for fair-play violations, up to four of its latest
rated games were added: the games just before the closure.

## How the games were analysed

The extension's engine (Stockfish 19 compiled to WebAssembly, with its built-in network
`nn-1a298aa575a0.nnue`) is too slow for thousands of games, so the games were analysed by the
same engine compiled natively: the official Stockfish source at tag `sf_19`, with that same
network. On 24 positions from real games it gave exactly the same lines, scores and even node
counts as the extension's build, about 2.4 times faster.

The settings are the extension's own for a scan: every position to depth 16, the best three
lines, one thread, 64 MB of hash. From there on every number comes from FishFryer's own code,
unchanged: the opening book, `moveStats` and the telling moves (`forensics/moves.js`), and
`assessPlayer` and `assessAcross` (`forensics/score.js`). Only the model's numbers come from
the fitting.

## What was fitted

1. **Typical values.** For each time class, the average loss per telling move, the share of
   the engine's top moves and the share of only moves found, at ratings 200, 400, … 2200. Each
   is a smoothed average of the honest player-games around that rating (a local linear fit,
   weighting games by their number of telling moves and by distance in rating, with a
   200-point Gaussian kernel), then forced to improve, or stay level, as the rating goes up.
   Between those ratings the extension draws straight lines.
2. **Spread.** How far an honest player's numbers stray from the typical value, in three
   parts:
   - *move to move*: chance. For the average loss this is the variance of single moves'
     losses; for the two shares it is compared with tossing a coin with the typical odds once
     per move;
   - *game to game*: good and bad days;
   - *player to player*: how strong the player really is compared with their rating (a fast
     improver, a new account, someone who is better at slow games). This part doesn't
     shrink with more games.

   The move-to-move part comes from how much more single games with few telling moves vary
   than games with many. The player part comes from how much a picked player's four games
   vary together. The game part is the rest.
3. **How closely the three signals go together**: their correlation in single games, and how
   much it grows across a player's games (where they increasingly measure the same thing:
   true strength).

## How it was checked

- **False alarms** were measured on honest games the model hadn't seen: the picked players
  were split into five groups, and each group's games (with their opponents) were judged by a
  model fitted on the other four groups' games (cross-validation). Both single games and each
  picked player's games together were judged.
- **Engine moves swapped in.** To see how much engine use shows, honest games were judged
  again with a share of the player's own moves (outside the opening, not forced) replaced by
  the engine's first choice: 20%, 50%, 80% and every move. The rest of the game, and the
  clock times, stay as they were, so this is only an approximation, but it uses real
  positions and real players' own variation rather than a simulation.
- **Accounts closed for fair-play violations**, judged by the model fitted on all the honest
  games.

## Results

The tables come from `node tools/calibrate/report.js`.

RESULTS

## Limits

LIMITS

## Repeating it

You need Node.js 22 or later, a native Stockfish 19 build with the network
`nn-1a298aa575a0.nnue` (the official release binaries include it), and a folder outside the
repository for the raw data, which holds usernames and must not be committed.

```bash
NODE_USE_ENV_PROXY=1 node tools/calibrate/collect.js ~/calib
```

```bash
TIME_CLASSES=daily NODE_USE_ENV_PROXY=1 node tools/calibrate/collect.js ~/calib
```

```bash
NODE_USE_ENV_PROXY=1 node tools/calibrate/status.js ~/calib 3000
```

```bash
node tools/calibrate/analyse.js ~/calib /path/to/stockfish 16 4
```

```bash
node tools/calibrate/analyse.js ~/calib /path/to/stockfish 16 4 closed.jsonl
```

```bash
node tools/calibrate/fit.js ~/calib 16 --write
```

```bash
node tools/calibrate/report.js
```

`NODE_USE_ENV_PROXY=1` is only needed behind an HTTP proxy. The collector asks chess.com for
one thing at a time, 350 ms apart, as its API asks of scripts; collecting takes about half an
hour, and the analysis about four hours on four cores. Every step can be stopped and started
again: it carries on where it left off.
