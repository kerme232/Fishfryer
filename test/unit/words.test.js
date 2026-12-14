// The check page's words and numbers (website/app/check/words.js): clocks, why a move doesn't
// count, the rows of statistics, which never show a typical value that wasn't measured, the
// patterns and notes, and the short forms of z-scores, rarity and the performance range.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LEVELS, rarity, IPR_MIN, IPR_MAX } from "../../website/app/forensics/score.js";
import {
  LEVEL_CLASS, FRYER, describeTc, tcLabel, tcShort, monthName, resultFor, notCountedWhy, statRows, sdText, pText,
  patternText, notesOf, zWords, zText, rarityText, iprText, IPR_SHOW_WIDTH, bits, bitsWords, BITS_TITLE, EVEN_BITS,
} from "../../website/app/check/words.js";

test("every level has its own look, and the fryer's zones start where the levels do", () => {
  assert.deepEqual(Object.keys(LEVEL_CLASS).sort(), Object.keys(LEVELS).sort());
  assert.deepEqual(FRYER, { min: -2, max: 5, unusual: 2, very: 3 });
});

test("clocks, months and results", () => {
  assert.equal(describeTc({ time_control: "600" }), "10 min");
  assert.equal(describeTc({ time_control: "180+2" }), "3+2");
  assert.equal(describeTc({ time_control: "1/86400", time_class: "daily" }), "1 day per move");
  assert.equal(describeTc({ time_control: "1/259200", time_class: "daily" }), "3 days per move");
  assert.equal(tcLabel({ time_control: "600", time_class: "rapid" }), "Rapid 10 min");
  assert.equal(tcShort({ time_control: "600" }), "10+0");
  assert.equal(tcShort({ time_control: "30" }), "30s+0");
  assert.equal(tcShort({ time_control: "90+1" }), "1.5+1");
  assert.equal(tcShort({ time_control: "1/86400", time_class: "daily" }), "1d");
  assert.equal(monthName("2026-11"), "November 2026");
  assert.equal(monthName("2007-01"), "January 2007");
  const g = { white: { username: "Subject_A", result: "win" }, black: { username: "opp", result: "resigned" } };
  assert.equal(resultFor(g, "subject_a"), "win", "usernames match whatever their case");
  assert.equal(resultFor(g, "OPP"), "loss");
  assert.equal(resultFor({ white: { username: "a", result: "agreed" }, black: { username: "b", result: "agreed" } }, "a"), "draw");
});

test("why a move isn't counted", () => {
  assert.equal(notCountedWhy({ book: true, opening: true }), "book move");
  assert.equal(notCountedWhy({ opening: true }), "moves 1–12");
  assert.equal(notCountedWhy({ forced: true, pending: true }), "only legal move");
  assert.equal(notCountedWhy({ pending: true }), "", "not known before the engine has seen it");
  assert.equal(notCountedWhy({ contested: false, loss: 0 }), "game already decided");
  assert.equal(notCountedWhy({ contested: true, loss: 12 }), "");
});

test("statistics rows: compared signals first, then the player's own numbers with no made-up typical", () => {
  const judged = {
    signals: [
      { id: "loss", value: 40.4, expected: 81, sd: 17.2, z: 2.36 },
      { id: "top", value: 0.6, expected: 0.35, sd: 0.17, z: 1.47 },
    ],
    totals: { n: 20, lossSum: 808, top: 12, top3: 18, faced: 2, found: 2 },
    expected: { loss: 81, top: 0.35, only: 0.4 },
    turning: { faced: 3, found: 2, expected: null },
    variety: { spread: 0.9, expected: null },
  };
  const rows = statRows(judged);
  assert.deepEqual(rows.map((r) => [r.id, r.value, r.typical]), [
    ["loss", "40 cp", "81 ± 17 cp"],
    ["top", "60%", "35% ± 17"],
    ["top3", "90%", ""],
    ["only", "2 of 2", "40%"],
    ["turning", "2 of 3", ""],
    ["clock", "1.90 bits", ""],
  ]);
  assert.deepEqual(rows.map((r) => r.z), [2.36, 1.47, null, null, null, null], "only the compared signals have a z-score");
  for (const r of rows) assert.ok(r.label && r.title, r.id);
  assert.deepEqual([sdText(2.36), sdText(-0.31), sdText(null)], ["+2.4 SD", "−0.3 SD", ""]);

  // Not compared (too few telling moves): only the player's own numbers.
  const few = statRows({ signals: [], totals: { n: 4, lossSum: 100, top: 1, top3: 3, faced: 0, found: 0 }, expected: {}, turning: { faced: 0, found: 0, expected: null }, variety: null });
  assert.deepEqual(few.map((r) => [r.id, r.value, r.typical]), [["loss", "25 cp", ""], ["top", "25%", ""], ["top3", "75%", ""], ["only", "none faced", ""], ["turning", "none faced", ""]]);
});

test("move-time variety below 0.5 bits comes with plain words, the number kept", () => {
  assert.equal(EVEN_BITS, 0.5);
  assert.equal(bitsWords(-1.89), "very even move times");
  assert.equal(bitsWords(0.49), "very even move times");
  assert.equal(bitsWords(0.5), "");
  assert.equal(bitsWords(null), "");
  assert.match(BITS_TITLE, /below zero/);
  assert.ok(bits(0.1) < 0, "a logarithm: very similar move times give a number below zero");
  const [even] = statRows({ signals: [], totals: null, turning: null, variety: { spread: 0.1, expected: null } });
  assert.deepEqual([even.id, even.value, even.note], ["clock", "-1.27 bits", "very even move times"]);
  const [varied] = statRows({ signals: [], totals: null, turning: null, variety: { spread: 0.9, expected: null } });
  assert.equal(varied.note, "");
});

test("patterns and notes say what happened, in words", () => {
  const shift = { id: "shift", fromMove: 27, after: 0.8, movesAfter: 17, before: 42.9, p: 0.009 };
  assert.equal(patternText(shift), "The play changed partway through. From move 27 on: 0.8 centipawns lost per move over 17 telling moves, against 42.9 before. A change this clear turns up by chance about 1 in 111.");
  assert.match(patternText({ ...shift, id: "pause-then-shift", pause: { spent: 131.4, moveNumber: 27 } }), /^After a 131 s think on move 27, in a worse position, the play changed\. From move 27 on:/);
  assert.equal(patternText({ id: "flat-time", found: 4, hard: 4, medianFound: 3.1, medianEasy: 3.4 }),
    "Found 4 of 4 hard only-moves at a steady 3.1 s each, no slower than easy moves (3.4 s). Most players slow down for these and miss more of them.");
  assert.deepEqual(notesOf({ notes: ["Only 0 telling moves (after the opening, with a real choice, before the game was decided). FishFryer needs at least 8."], setAside: [] }),
    ["No telling moves (after the opening, with a real choice, before the game was decided). FishFryer needs at least 8."]);
  assert.deepEqual(notesOf({ notes: [], setAside: [{ fromMove: 20, vetoes: [{ id: "blunder", moveNumber: 31 }] }] }),
    ["An improvement from move 20 on was set aside because of a big mistake at move 31."]);
  assert.deepEqual([pText(0.0004), pText(0.009)], ["p < 0.001", "p = 0.009"]);
});

test("z-scores, rarity and the performance range in short", () => {
  assert.deepEqual([zText(-0.31), zText(0.01), zText(2.36), zText(null)], ["−0.3", "0.0", "+2.4", "–"]);
  assert.deepEqual([1.5, rarity(2), rarity(3), 2e6, Infinity, null].map(rarityText),
    ["common", "1 in 44", "1 in 740", "under 1 in a million", "under 1 in a million", "–"]);
  assert.equal(zWords({ z: 1.8, rarity: 28, player: { rating: 1450 } }, "rapid"),
    "About 1 in 28 ordinary rapid players rated 1450 play this close to the engine in a game, or closer. Combined score +1.8: unusual starts at +2, very unusual at +3.");
  assert.deepEqual(iprText(null), { value: "–", range: "", narrow: false });
  assert.deepEqual(iprText({ rating: IPR_MAX, above: true, low: 1573, high: IPR_MAX, lowOpen: false, highOpen: true }), { value: `${IPR_MAX}+`, range: `1573–${IPR_MAX}+`, narrow: false });
  assert.equal(iprText({ rating: IPR_MIN, below: true, low: IPR_MIN, high: 900, lowOpen: true, highOpen: false }).range, `<${IPR_MIN}–900`);
  assert.equal(iprText({ rating: 1500, low: 1100, high: 1100 + IPR_SHOW_WIDTH, lowOpen: false, highOpen: false }).narrow, true);
  assert.equal(iprText({ rating: 1500, low: 600, high: 2300, lowOpen: false, highOpen: false }).narrow, false);
});
