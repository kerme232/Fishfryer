# Calibration: how FishFryer's typical values were measured

FishFryer compares a player's numbers in a game with what is typical for their rating and
time control, and says how unusual the difference is. Before version 1.0 the typical values,
and the spread allowed around them, were educated guesses. From version 1.0 they are
measured on real games, as described here. The same measurements also show how often
FishFryer's levels and patterns come up for honest players, and for players chess.com has
caught.

Everything below can be repeated with the scripts in [`tools/calibrate/`](../tools/calibrate/).
The numbers are in [`tools/calibrate/results.json`](../tools/calibrate/results.json), and the
values the extension uses are in [`website/app/forensics/calibration.js`](../website/app/forensics/calibration.js).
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
unchanged: the opening book, `moveStats` and the telling moves (`website/app/forensics/moves.js`), and
`assessPlayer` and `assessAcross` (`website/app/forensics/score.js`). Only the model's numbers come from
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
   honest telling moves, with these inputs (`website/app/forensics/movemodel.js`):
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

## Results

The tables come from `node tools/calibrate/report.js`.

### Sample

| Time class | Honest player-games (8+ telling moves) |
|---|---|
| blitz | 362 |
| bullet | 272 |
| daily | 262 |
| rapid | 311 |

1,207 honest player-games, 23,372 telling moves, 320 players with several games. 10 player-games left out (closed accounts, titled players). 729 player-games by 179 accounts closed for fair-play violations.

### Typical values

**blitz**

| Rating | Average loss (cp) | Top move | Only moves found |
|---|---|---|---|
| 200 | 159.2 | 32.5% | 49.8% |
| 400 | 159.2 | 32.5% | 49.8% |
| 600 | 137.0 | 35.7% | 49.8% |
| 800 | 119.4 | 35.7% | 50.5% |
| 1000 | 104.5 | 35.7% | 50.5% |
| 1200 | 98.8 | 35.7% | 50.5% |
| 1400 | 95.9 | 36.6% | 50.5% |
| 1600 | 86.0 | 38.6% | 55.9% |
| 1800 | 71.8 | 40.2% | 60.3% |
| 2000 | 68.0 | 41.0% | 61.0% |
| 2200 | 68.0 | 41.4% | 61.0% |

**bullet**

| Rating | Average loss (cp) | Top move | Only moves found |
|---|---|---|---|
| 200 | 206.8 | 25.0% | 51.5% |
| 400 | 206.8 | 25.0% | 51.5% |
| 600 | 164.9 | 26.9% | 51.5% |
| 800 | 146.3 | 29.6% | 51.5% |
| 1000 | 144.8 | 31.0% | 51.5% |
| 1200 | 134.8 | 33.0% | 51.5% |
| 1400 | 118.0 | 33.9% | 51.5% |
| 1600 | 107.2 | 34.2% | 51.5% |
| 1800 | 106.0 | 35.3% | 51.5% |
| 2000 | 100.9 | 35.5% | 51.5% |
| 2200 | 91.5 | 35.5% | 51.5% |

**daily**

| Rating | Average loss (cp) | Top move | Only moves found |
|---|---|---|---|
| 200 | 182.6 | 36.7% | 54.7% |
| 400 | 182.6 | 36.7% | 54.7% |
| 600 | 182.6 | 36.7% | 54.7% |
| 800 | 152.5 | 37.8% | 54.7% |
| 1000 | 114.5 | 37.8% | 54.7% |
| 1200 | 80.9 | 40.1% | 61.1% |
| 1400 | 60.3 | 42.8% | 67.9% |
| 1600 | 48.1 | 44.8% | 78.2% |
| 1800 | 36.8 | 47.6% | 83.7% |
| 2000 | 25.7 | 49.7% | 83.7% |
| 2200 | 19.5 | 49.7% | 83.7% |

**rapid**

| Rating | Average loss (cp) | Top move | Only moves found |
|---|---|---|---|
| 200 | 177.0 | 32.4% | 53.5% |
| 400 | 177.0 | 32.4% | 53.5% |
| 600 | 142.6 | 35.0% | 53.5% |
| 800 | 115.9 | 35.3% | 53.5% |
| 1000 | 100.1 | 36.3% | 53.5% |
| 1200 | 88.9 | 37.5% | 53.5% |
| 1400 | 78.7 | 37.8% | 54.7% |
| 1600 | 71.1 | 39.1% | 59.8% |
| 1800 | 68.5 | 39.9% | 65.8% |
| 2000 | 60.3 | 39.9% | 71.2% |
| 2200 | 36.9 | 39.9% | 71.2% |

### The per-move model, on players it wasn't fitted on

|  | Rating only | Per-move model |
|---|---|---|
| Top-move chances: log loss over 22,349 moves (lower is better) | 0.6622 | 0.5673 |
| Average loss: squared relative miss per game, 1,164 games (lower is better) | 0.4239 | 0.3149 |

### Spread and correlation

|  | Move to move | Game to game | Player to player |
|---|---|---|---|
| Average loss (share of the expected loss) | 1.343× the expected loss per move | 24.9% | 35% |
| Top move (percentage points) | the per-move chances | 0.0 | 5.9 |
| Only moves found (percentage points) | the per-move chances | 0.0 | 11.8 |

Correlation between the signals in one game: 0.556; the same across a player's games.

### False alarms: honest players, one game (cross-validated)

|  | Judged | Unusual or more | Very unusual | A pattern | Anything |
|---|---|---|---|---|---|
| all | 1,164 | 1.46% (1 in 68) | 0.09% (1 in 1,110) | 1.2% | 2.66% |
| tc:blitz | 357 | 1.4% (1 in 71) | 0% (–) | 1.12% | 2.52% |
| tc:bullet | 261 | 1.53% (1 in 65) | 0% (–) | 0.38% | 1.92% |
| tc:daily | 252 | 1.59% (1 in 63) | 0% (–) | 1.98% | 3.57% |
| tc:rapid | 294 | 1.36% (1 in 74) | 0.34% (1 in 290) | 1.36% | 2.72% |
| band:1400–2099 | 601 | 0.83% (1 in 120) | 0.17% (1 in 590) | 1.16% | 2% |
| band:800–1399 | 385 | 1.82% (1 in 55) | 0% (–) | 1.56% | 3.38% |
| band:under 800 | 178 | 2.81% (1 in 36) | 0% (–) | 0.56% | 3.37% |

### False alarms: an honest player's games together (cross-validated)

|  | Judged | Unusual or more | Very unusual | A pattern | Anything |
|---|---|---|---|---|---|
| all | 185 | 1.08% (1 in 93) | 0.54% (1 in 190) | 4.86% | 5.95% |
| 2 games | 78 | 1.28% (1 in 78) | 0% (–) | 3.85% | 5.13% |
| 3 games | 73 | 1.37% (1 in 73) | 1.37% (1 in 73) | 2.74% | 4.11% |
| 4 games | 34 | 0% (–) | 0% (–) | 11.76% | 11.76% |

### The old, guessed values on the same honest games

|  | Judged | Unusual or more | Very unusual | A pattern | Anything |
|---|---|---|---|---|---|
| one game | 1,164 | 3.18% (1 in 31) | 0.26% (1 in 380) | 1.2% | 4.3% |
| games together | 185 | 4.32% (1 in 23) | 0% (–) | 4.86% | 8.65% |
| fair-play closures, one game | 229 | 19.21% (1 in 5) | 2.18% (1 in 46) | 1.31% | 19.21% |

### Engine moves swapped into honest games (cross-validated)

| Engine's move on | One game: unusual or more | One game: very unusual | Games together: unusual or more | Games together: very unusual |
|---|---|---|---|---|
| 20% of moves | 7.22% | 0.34% | 9.19% | 0.54% |
| 50% of moves | 43.81% | 7.82% | 67.57% | 18.38% |
| 80% of moves | 85.48% | 44.59% | 97.84% | 77.84% |
| 100% of moves | 99.14% | 78.18% | 100% | 98.38% |

### The same with a weaker engine (Stockfish's first choice 80% of the time, else its second)

| Engine's move on | One game: unusual or more | One game: very unusual | Games together: unusual or more | Games together: very unusual |
|---|---|---|---|---|
| 20% of moves | 5.5% | 0.52% | 5.41% | 1.08% |
| 50% of moves | 27.58% | 2.32% | 36.22% | 4.86% |
| 80% of moves | 64.43% | 19.24% | 89.19% | 42.7% |
| 100% of moves | 83.93% | 40.38% | 97.3% | 76.22% |

### Accounts closed for fair-play violations

|  | Judged | Unusual or more | Very unusual | A pattern | Anything |
|---|---|---|---|---|---|
| one game | 229 | 30.57% (1 in 3) | 7.86% (1 in 13) | 1.31% | 30.57% |
| all their games together | 72 | 33.33% (1 in 3) | 13.89% (1 in 7) | 1.39% | 33.33% |

### The fresh check: closed accounts' games analysed after the measures were chosen

|  | Judged | Unusual or more | Very unusual | A pattern | Anything |
|---|---|---|---|---|---|
| one game | 101 | 24.75% (1 in 4) | 4.95% (1 in 20) | 0.99% | 24.75% |
| all their games together | 29 | 20.69% (1 in 5) | 6.9% (1 in 14) | 0% | 20.69% |

### A move or two a game: honest games with one or two moves swapped for the engine's at tense moments

|  | Judged | Unusual or more | Very unusual | A pattern | Anything |
|---|---|---|---|---|---|
| 1 a game, one game | 1,164 | 1.55% (1 in 65) | 0.09% (1 in 1,110) | 1.29% | 2.75% |
| 1 a game, games together | 185 | 1.08% (1 in 93) | 0.54% (1 in 190) | 4.86% | 5.95% |
| 2 a game, one game | 1,164 | 1.46% (1 in 68) | 0.09% (1 in 1,110) | 1.2% | 2.66% |
| 2 a game, games together | 185 | 1.08% (1 in 93) | 0.54% (1 in 190) | 5.41% | 6.49% |

### Many games of one player (a separate sample, never fitted on)

Unusual or more / very unusual / turning-point pattern, with the number of players judged.

|  | 5 games | 10 games | 20 games | 30 games |
|---|---|---|---|---|
| honest | 5% / 0% / 0% (20) | 0% / 0% / 0% (26) | 0% / 0% / 0% (26) | 0% / 0% / 3.85% (26) |
| engine 20% | 15% / 5% / 0% (20) | 15.38% / 0% / 0% (26) | 19.23% / 0% / 0% (26) | 19.23% / 0% / 3.85% (26) |
| weaker engine 20% | 10% / 0% / 0% (20) | 15.38% / 0% / 0% (26) | 11.54% / 0% / 0% (26) | 7.69% / 0% / 0% (26) |
| 1 engine move a game | 5% / 0% / 0% (20) | 0% / 0% / 0% (26) | 0% / 0% / 0% (26) | 0% / 0% / 3.85% (26) |
| 2 engine moves a game | 10% / 0% / 0% (20) | 0% / 0% / 0% (26) | 0% / 0% / 3.85% (26) | 11.54% / 0% / 19.23% (26) |

### Performance rating on honest games the model hadn't seen

|  | Samples | Own rating inside the range | Median miss | Median range width | Range open at one end |
|---|---|---|---|---|---|
| one game | 1,164 | 92.5% | 517 | 1,987 | 92.4% |
| a player's few games | 186 | 91.4% | 427 | 1,701 | 84.9% |
| 5 games | 29 | 79.3% | 497 | 1,511 | 93.1% |
| 10 games | 29 | 79.3% | 395 | 1,240 | 79.3% |
| 20 games | 29 | 82.8% | 319 | 1,022 | 41.4% |
| 30 games | 29 | 82.8% | 319 | 1,022 | 41.4% |

The last four rows take a player's latest 5, 10, 20 or 30 games from the many-games sample.
Only games with 8 or more telling moves count, and only 2 of those 30 players had more than
20 such games, so the 20 and 30 rows are the same.

### Per-move model against the rating alone (unusual or more / very unusual)

|  | Per-move model (shipped) | Rating only |
|---|---|---|
| Honest, one game | 1.46% / 0.09% | 1.55% / 0.09% |
| Honest, games together | 1.08% / 0.54% | 1.62% / 0% |
| Engine on 20% of moves, one game | 7.22% / 0.34% | 6.96% / 0.26% |
| Engine on 20% of moves, games together | 9.19% / 0.54% | 9.73% / 0% |
| Engine on 50% of moves, one game | 43.81% / 7.82% | 45.53% / 5.41% |
| Engine on 50% of moves, games together | 67.57% / 18.38% | 71.89% / 19.46% |
| Engine on 80% of moves, one game | 85.48% / 44.59% | 88.57% / 48.11% |
| Engine on 80% of moves, games together | 97.84% / 77.84% | 98.92% / 81.08% |
| Engine on 100% of moves, one game | 99.14% / 78.18% | 100% / 87.2% |
| Engine on 100% of moves, games together | 100% / 98.38% | 100% / 100% |
| Fair-play closures, one game | 30.57% / 7.86% | 15.72% / 1.31% |
| Fair-play closures, all their games | 33.33% / 13.89% | 29.17% / 4.17% |

## Limits

- **Small cells.** Some rating bands have few games, the lowest and highest most of all.
  Where a band had too few, its values are carried over from the nearest band that had
  enough, which is why 200 and 400 often match.
- **The honest sample isn't spotless.** Players who use an engine and haven't been caught are
  surely in it, so the false-alarm rates are, if anything, a little too high.
- **Swapped-in engine moves keep the player's own clock times.** Real engine use changes the
  timing too, so those rows say how much the moves alone give away.
- **Closed accounts.** chess.com doesn't say what an account did or in which games. Some were
  closed for a handful of games, or for things that don't show in the moves at all. So the
  share flagged (about 1 in 4 on the fresh games) is how often their last games stand out, not
  how much cheating FishFryer can find. Reaching most of them would mean flagging far more
  honest players, which FishFryer is built not to do.
- **Many games of one player** rests on 26 players, so one player moves a rate by almost 4
  percentage points. Read it as a rough guide. Many of their games were too short to count,
  so "30 games" usually means fewer.
- **The engine** looked at three lines at depth 16. Whether five lines would change the
  numbers hasn't been checked yet.
- **The performance rating is wide.** For one game the range usually spans nearly 2,000
  points, and it rarely says more than "somewhere around their rating" before 10 or more games.
- **Time.** The games are from late 2026. How people play, and how they cheat, changes.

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
