import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeLock, prune, nextExpiry, markNavigating, sameLock, describeLock, lockTag, lockHeading, lockUntil, LIVE_TTL_MS, NAV_GRACE_MS, CHECK_MS,
} from "../../shared/lock-core.js";

const NOW = 1_000_000_000;

test("no tabs: unlocked", () => {
  assert.deepEqual(computeLock({}, NOW), { locked: false, tabs: [] });
  assert.deepEqual(computeLock(undefined, NOW), { locked: false, tabs: [] });
});

test("one live tab locks; its details are listed", () => {
  const lock = computeLock({ 7: { live: true, reason: "clock-ticking", path: "/game/live/1", at: NOW - 1000 } }, NOW);
  assert.equal(lock.locked, true);
  assert.deepEqual(lock.tabs, [{ tabId: 7, reason: "clock-ticking", path: "/game/live/1" }]);
});

test("a report lapses after the TTL", () => {
  const tabs = { 7: { live: true, reason: "play-page", at: NOW - LIVE_TTL_MS - 1 } };
  assert.equal(computeLock(tabs, NOW).locked, false);
  assert.deepEqual(prune(tabs, NOW), {});
  assert.equal(nextExpiry(tabs, NOW), null);
});

test("entries with live false never lock", () => {
  assert.equal(computeLock({ 3: { live: false, at: NOW } }, NOW).locked, false);
});

test("navigating shortens the lock to the grace period", () => {
  const tabs = markNavigating({ 7: { live: true, reason: "play-page", at: NOW - 5000 } }, 7, NOW);
  assert.equal(computeLock(tabs, NOW + NAV_GRACE_MS - 1).locked, true);
  assert.equal(computeLock(tabs, NOW + NAV_GRACE_MS).locked, false);
  assert.equal(nextExpiry(tabs, NOW), NOW + NAV_GRACE_MS);
  assert.deepEqual(markNavigating({}, 9, NOW), {});
});

test("nextExpiry picks the earliest live report", () => {
  const tabs = { 1: { live: true, at: NOW - 1000 }, 2: { live: true, at: NOW - 5000 } };
  assert.equal(nextExpiry(tabs, NOW), NOW - 5000 + LIVE_TTL_MS);
});

test("tabs are sorted so equal locks compare equal", () => {
  const a = computeLock({ 2: { live: true, at: NOW }, 1: { live: true, at: NOW } }, NOW);
  const b = computeLock({ 1: { live: true, at: NOW }, 2: { live: true, at: NOW } }, NOW);
  assert.ok(sameLock(a, b));
  assert.ok(!sameLock(a, { locked: false, tabs: [] }));
  assert.ok(!sameLock(null, a));
});

test("describeLock words", () => {
  assert.equal(describeLock({ locked: false, tabs: [] }), "No live game on screen.");
  assert.match(describeLock({ locked: true, tabs: [{ tabId: 1, reason: "clock-ticking" }] }), /clock is running in a chess\.com tab/);
  assert.match(describeLock({ locked: true, tabs: [{ tabId: 1, reason: "x" }, { tabId: 2, reason: "x" }] }), /in 2 chess\.com tabs/);
});

test("describeLock: no answer from the background, and tabs still being checked", () => {
  assert.match(describeLock({ locked: true, tabs: [], error: true }), /background isn't answering/);
  assert.match(describeLock({ locked: true, tabs: [] }), /checking for a live game/);
  assert.match(describeLock({ locked: true, tabs: [{ tabId: 3, reason: "checking" }] }), /open before FishFryer started/);
});

test("every page names a lock the same way, and says when it lifts", () => {
  const live = { locked: true, tabs: [{ tabId: 1, reason: "clock-ticking" }] };
  const noAnswer = { locked: true, tabs: [], error: true };
  assert.equal(lockTag(live), "Locked · live game");
  assert.equal(lockTag(noAnswer), "Locked · can't check");
  assert.equal(lockHeading(live), "Locked: a live game is on screen");
  assert.equal(lockHeading(noAnswer), "Locked: FishFryer can't check for a live game");
  assert.equal(lockUntil(live), "once the game is over");
  assert.match(lockUntil(noAnswer), /can confirm that no live game is on screen/);
});

test("a tab being checked locks, then lapses after CHECK_MS if it never reports", () => {
  const tabs = { 7: { live: true, reason: "checking", path: "/game/live/1", at: NOW, ttl: CHECK_MS } };
  assert.equal(computeLock(tabs, NOW + CHECK_MS - 1).locked, true);
  assert.equal(computeLock(tabs, NOW + CHECK_MS).locked, false);
});
