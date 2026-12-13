// FishFryer as shipped is switched off: shared/available.js says so, and the manifest asks for
// no access to chess.com and adds nothing to its pages. (The other unit tests run with the
// switch on; see test/switch-on.mjs.)

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as shipped from "../../shared/available.js?shipped";

test("the shipped switch is off and points to the source", () => {
  assert.equal(shipped.AVAILABLE, false);
  assert.equal(shipped.SOURCE_URL, "https://github.com/kerme232/Fishfryer");
  assert.match(shipped.COMING_SOON_MESSAGE, /coming soon/i);
});

test("the shipped manifest asks for no access to chess.com and adds nothing to its pages", () => {
  const manifest = JSON.parse(fs.readFileSync("manifest.json", "utf8"));
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.permissions, ["storage"]);
  assert.doesNotMatch(JSON.stringify(manifest), /chess\.com/);
});
