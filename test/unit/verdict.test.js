// The wording the game analysis page and the player overview share (ui/verdict.js): levels in
// plain words, clocks, why a move doesn't count, and the statistics table rows, which never
// show a typical value that wasn't measured.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LEVELS } from "../../website/app/forensics/score.js";
import { LEVEL_WORDS, FRYER, fryerAt, describeTc, tcLabel, tcShort, notCountedWhy, statRows, noteText, lockReason } from "../../ui/verdict.js";
import { levelRatesText } from "../../ui/calibration-notes.js";
import { bits, bitsWords, BITS_TITLE, EVEN_BITS } from "../../ui/forensic-text.js";

test("each level's tag and words read exactly as the level", () => {
  assert.deepEqual(Object.keys(LEVEL_WORDS).sort(), Object.keys(LEVELS).sort());
  for (const [level, words] of Object.entries(LEVEL_WORDS)) assert.equal(words.join(""), LEVELS[level], level);
});

test("clocks, long and short", () => {
  assert.equal(describeTc({ time_control: "600" }), "10 min");
  assert.equal(describeTc({ time_control: "180+2" }), "3+2");
  assert.equal(describeTc({ time_control: "1/86400", time_class: "daily" }), "1 day per move");
  assert.equal(describeTc({ time_control: "1/259200", time_class: "daily" }), "3 days per move");
  assert.equal(tcLabel({ time_control: "600", time_class: "rapid" }), "rapid 10 min");
  assert.equal(tcShort({ time_control: "600" }), "10+0");
  assert.equal(tcShort({ time_control: "30" }), "30s+0");
  assert.equal(tcShort({ time_control: "90+1" }), "1.5+1");
  assert.equal(tcShort({ time_control: "1/86400", time_class: "daily" }), "1d");
});

test("why a move isn't counted", () => {
  assert.equal(notCountedWhy({ book: true, opening: true }), "book move");
  assert.equal(notCountedWhy({ opening: true }), "opening (moves 1–12)");
  assert.equal(notCountedWhy({ forced: true, pending: true }), "only legal move");
  assert.equal(notCountedWhy({ pending: true }), "", "not known before the engine has seen it");
  assert.equal(notCountedWhy({ contested: false, loss: 0 }), "position already decided");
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
  assert.deepEqual(rows.map((r) => r.id), ["loss", "top", "top3", "only", "turning", "clock"]);
  assert.equal(rows[0].value, "40 cp");
  assert.equal(rows[0].typical, "81 ± 17");
  assert.equal(rows[1].typical, "35% ± 17");
  assert.equal(rows[2].value, "90%");
  assert.equal(rows[2].typical, "", "no top-3 model: blank, not guessed");
  assert.equal(rows[3].value, "2 of 2");
  assert.equal(rows[4].value, "2 of 3");
  assert.equal(rows[4].typical, "");
  assert.match(rows[5].value, /^\d\.\d\d bits$/);
  assert.equal(rows[5].typical, "");
  for (const r of rows.slice(2)) assert.equal(r.z, null);
  for (const r of rows) assert.ok(r.code && r.label && r.title, r.id);

  // Not compared (too few telling moves): only the player's own numbers.
  const few = statRows({ signals: [], totals: { n: 4, lossSum: 100, top: 1, top3: 3, faced: 0, found: 0 }, expected: {}, turning: { faced: 0, found: 0, expected: null }, variety: null });
  assert.deepEqual(few.map((r) => [r.id, r.value, r.typical]), [["loss", "25 cp", ""], ["top", "25%", ""], ["top3", "75%", ""], ["only", "none faced", ""], ["turning", "none faced", ""]]);
});

test("how often ordinary games come out at each level: measured, or a marked estimate", () => {
  const text = levelRatesText();
  assert.ok(/^Measured on/.test(text) || (/1 in 44/.test(text) && /1 in 740/.test(text) && /rough estimate/.test(text)), text);
});

test("no telling moves at all reads “No telling moves”, not “Only 0”", () => {
  assert.equal(noteText("Only 0 telling moves (after the opening, with a real choice, before the game was decided). FishFryer needs at least 8."),
    "No telling moves (after the opening, with a real choice, before the game was decided). FishFryer needs at least 8.");
  const four = "Only 4 telling moves (after the opening, with a real choice, before the game was decided). FishFryer needs at least 8.";
  assert.equal(noteText(four), four);
  assert.equal(noteText("Only 10 of 20 telling moves had one clearly best option."), "Only 10 of 20 telling moves had one clearly best option.");
});

test("move-time variety below 0.5 bits comes with plain words, the number kept", () => {
  assert.equal(EVEN_BITS, 0.5);
  assert.equal(bitsWords(-1.89), "very even move times");
  assert.equal(bitsWords(0.49), "very even move times");
  assert.equal(bitsWords(0.5), "");
  assert.equal(bitsWords(1.4), "");
  assert.equal(bitsWords(null), "");
  assert.match(BITS_TITLE, /below zero/);
  // The bits are a logarithm, so very similar move times give a number below zero.
  assert.ok(bits(0.1) < 0);
  const rows = statRows({ signals: [], totals: null, turning: null, variety: { spread: 0.1, expected: null } });
  assert.equal(rows.length, 1);
  assert.match(rows[0].value, /^-\d\.\d\d bits$/);
  assert.equal(rows[0].note, "very even move times");
  assert.equal(rows[0].noteTitle, BITS_TITLE);
  const varied = statRows({ signals: [], totals: null, turning: null, variety: { spread: 0.9, expected: null } });
  assert.equal(varied[0].note, undefined, "no words above 0.5 bits");
});

test("the lock in words, for a heading that already says locked", () => {
  assert.equal(lockReason({ locked: true, tabs: [{ reason: "clock-ticking" }] }), "A game clock is running in a chess.com tab.");
  assert.equal(lockReason({ locked: true, tabs: [], error: true }), "FishFryer's background isn't answering, so it can't confirm that no live game is on screen.");
  assert.equal(lockReason({ locked: false, tabs: [] }), "No live game on screen.");
});

test("the fryer thermometer: -2 to +5, the zones where the levels start", () => {
  assert.equal(fryerAt(FRYER.min), 0);
  assert.equal(fryerAt(FRYER.max), 1);
  assert.equal(fryerAt(-9), 0, "below the scale: pinned to the left end");
  assert.equal(fryerAt(12), 1, "above the scale: pinned to the right end");
  assert.equal(fryerAt(2), 4 / 7, "unusual starts at +2, as in the levels");
  assert.equal(fryerAt(3), 5 / 7, "very unusual starts at +3");
  assert.equal(FRYER.unusual, 2);
  assert.equal(FRYER.very, 3);
});
