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
   Between those ratings the extension draws straight lines. These are the typical values for
   a rating as such; the extension falls back on them if it has no per-move model for a time
   class.
2. **What's typical in each position: the per-move model.** A single typical value per rating
   treats every move alike, but a game full of recaptures and forced replies gives anyone a
   high share of top moves, and a sharp game a low one. So each telling move gets two numbers
   of its own: the chance that a typical player of that rating plays the engine's first
   choice there, and the centipawns they would typically lose. They come from a logistic
   model (the chance) and a log-linear model (the loss), fitted per time class on all the
   honest telling moves, with these inputs (`forensics/movemodel.js`):
   - how much better the best move is than the second best and than the third, in
     win-chance points on a log scale, with an extra step once the lead passes 8 points, and
     the lead over the second best times the rating;
   - the number of legal moves (log);
   - whether the move is obvious (a recapture, getting out of check with few choices, one of
     two legal moves) and whether the best move takes a piece;
   - how decided the position is (how far the win chance is from 50%);
   - the clock: the share of the starting time left, and a step below 10% (daily games have
     none);
   - the move number (log) and the player's rating;
   - whether the position is a turning point: the player to move is worse or level (between 4
     pawns down and 1 pawn up) and the best move is more than 2 pawns better than every other.

   A third model, logistic on the same inputs, gives the chance of playing one of the
   engine's first three choices.

   A player's expected number of top moves in a game is then the sum of these chances, and
   chance alone spreads it by the sum of p(1 − p): finding a hard move counts for a lot,
   playing an obvious one for little. The same chances on the only-move positions give the
   expected number of only moves found, and the expected losses add up to the expected
   average loss. The idea is the one behind Kenneth Regan's statistical fair-play method,
   simplified to what a scan computes (three engine lines per position rather than every
   legal move).
3. **Spread.** How far an honest player's numbers stray from what's expected, in three
   parts:
   - *move to move*: chance. For the two shares it follows from the per-move chances (the
     sum of p(1 − p)). For the average loss it is measured inside games: each move's loss
     against its expected value, after allowing for how the whole game went;
   - *game to game*: good and bad days;
   - *player to player*: how strong the player really is compared with their rating (a fast
     improver, a new account, someone who is better at slow games). This part doesn't
     shrink with more games.

   The player part comes from how much a picked player's four games vary together; the game
   part is the rest. Both are estimated erring high: each is the 80th percentile of its
   estimate over 200 resamples of the picked players, so a part that this many games can't
   pin down is taken as bigger rather than smaller. A part taken too small would make honest
   players look unusual, above all when several of their games are judged together.
4. **Move times.** How varied a player's move times are: the spread (standard deviation) of
   the logarithm of the seconds per move, on the moves after the opening made with time in
   hand (not in time trouble), in games with at least 10 such moves. Its typical value comes
   from a least-squares fit per time class on the rating, the number of such moves (log) and
   the time control (log of the base time plus 40 increments). The signal is how much more
   even the times were than that; it has no chance part of its own, only the game and player
   parts above. Shown as "clock entropy" in bits (the entropy of a bell curve that wide).
5. **How closely the signals go together**: the correlation of every pair of the five signals
   (average loss, top move, one of the top three, only moves, move times) in single games, and
   how much it grows across a player's games (where they increasingly measure the same thing:
   true strength). Growth is never taken as negative: a correlation taken too small would make
   honest players' combined numbers look more unusual.

## How it was checked

Everything below was decided before looking at the accounts closed for fair-play violations
analysed later: the measures that are combined were chosen on 128 of their player-games (with
the honest games), and the closed accounts' games analysed after that serve as a fresh check.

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
- **The per-move model against the rating alone.** All of the above was done twice on the same
  games and the same groups: with the per-move model, and with the single typical values for
  the rating only. The per-move model is used because it raised neither kind of false alarm
  and caught more (see the results). Its predictions were also scored on players it wasn't
  fitted on: the log loss of its top-move chances, and how far games' average losses strayed
  from what it expected, against the same for the rating alone.
- **A move or two a game.** Honest games again, with only one or two of the player's moves
  swapped for the engine's first choice, at tense moments: the player not more than a pawn
  ahead and one move clearly best (8 or more win-chance points), the bigger leads more likely
  to be picked.
- **Many games of one player.** A separate sample of 30 recent games of one time control
  from each of 30 more players (one per time control and 200-point band), never fitted on,
  judged 5, 10, 20 and 30 games at a time: honest, and with engine moves swapped in as above.
  This is what the turning-point pattern and the levels over many games rest on.
- **Performance rating.** On honest games the model hadn't seen: how often the player's own
  rating falls inside the range, how far the estimate is from it, and how wide the range is,
  for one game, a player's few games and 5 to 30 games.

### Tried and not used

- **A softmax over the engine's lines** (a chance for each of the engine's three lines and for
  "any other move", with the rating setting how sharply the better lines are preferred), as in
  Regan's method. On players it wasn't fitted on it predicted both "top move" and "one of the
  top three" slightly worse than the logistic models above (log loss 0.5737 against 0.5710 for
  the top move in blitz, 0.5858 against 0.5836 for the top three), so the logistic models are
  used.
- **The likelihood of the moves under that model as a z-score.** Playing the engine's move can
  lower it: in many positions "some other move" is likelier for a human than the engine's
  first choice. Engine use moved it the wrong way (−0.18 on average for the closed accounts).
- **Turning points against routine moves** (how much better the player did at turning points
  than elsewhere). The closed accounts showed no difference (−0.04 on average): they did as
  well elsewhere. Counting turning points found against what's typical in those very positions
  is what's kept.
- **"Faster on hard moves than on easy ones."** Honest players already are, in about 60% of
  the hard moves they find in blitz and rapid (often a piece left hanging), and the closed
  accounts were no faster.
- **"No move under 1.2 s and none of 35 s or more."** True of 13% of honest players' rapid
  games and 4% of blitz ones (never in bullet, where 35 s is a quarter of the clock). The
  spread of the move times is used instead.
- **Five engine lines instead of three.** See the results for the comparison.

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
