import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ICONS, TITLES, iconFor, toolbarSwitcher } from "../../background/toolbar-icon.js";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { buildIcons, readPng, decodePng, encodePng, FILES, SOURCES, LOCKS, PALETTE } from "../../scripts/build-icons.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// A fake chrome.action whose setIcon calls finish only when the test says so.
function fakeAction() {
  const calls = [];
  const titles = [];
  let inFlight = 0;
  let maxInFlight = 0;
  return {
    calls,
    titles,
    get maxInFlight() {
      return maxInFlight;
    },
    setIcon(details) {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise((resolve, reject) => {
        calls.push({
          details,
          resolve: () => { inFlight--; resolve(); },
          reject: (err) => { inFlight--; reject(err); },
        });
      });
    },
    setTitle({ title }) {
      titles.push(title);
      return Promise.resolve();
    },
  };
}

const settle = () => new Promise((r) => setImmediate(r));

test("the lock picks the state", () => {
  assert.equal(iconFor({ locked: true, tabs: [{ tabId: 1 }] }), "locked");
  assert.equal(iconFor({ locked: false, tabs: [] }), "active");
  assert.equal(iconFor(undefined), "active");
  assert.equal(iconFor(null), "active");
});

test("both states come at 16 and 32 px, under the names asked for", () => {
  for (const state of ["active", "locked"]) {
    assert.deepEqual(Object.keys(ICONS[state]), ["16", "32"]);
    assert.equal(ICONS[state][16], `/icons/icon-${state}.png`);
    for (const [size, p] of Object.entries(ICONS[state])) {
      assert.match(p, /^\/icons\/[\w@.-]+\.png$/, "read from the extension's root");
      const buf = fs.readFileSync(path.join(ROOT, p));
      assert.equal(buf.readUInt32BE(0), 0x89504e47, `${p} is a PNG`);
      assert.deepEqual([buf.readUInt32BE(16), buf.readUInt32BE(20)], [Number(size), Number(size)], `${p} is ${size}x${size}`);
    }
  }
  assert.ok(TITLES.locked.includes("locked") && TITLES.active === "FishFryer");
});

test("the icon files are the ones the background asks for", () => {
  for (const state of ["active", "locked"]) {
    for (const size of [16, 32]) assert.equal(ICONS[state][size], `/${FILES[state][size]}`);
  }
});

test("the shipped toolbar icons are what scripts/build-icons.js makes", () => {
  const built = buildIcons();
  for (const state of ["active", "locked"]) {
    for (const size of [16, 32]) {
      const file = readPng(path.join(ROOT, FILES[state][size]));
      assert.ok(Buffer.from(file.data).equals(Buffer.from(built[state][size].data)), `${FILES[state][size]} is out of date: run node scripts/build-icons.js`);
    }
  }
});

test("full colour is the extension's own icon, unchanged", () => {
  for (const size of [16, 32]) {
    assert.ok(fs.readFileSync(path.join(ROOT, FILES.active[size])).equals(fs.readFileSync(path.join(ROOT, SOURCES[size]))));
  }
});

// The padlock's cells: every character of the LOCKS rows that isn't ".".
function padlockCells(size) {
  const { x, y, rows } = LOCKS[size];
  const cells = [];
  rows.forEach((row, dy) => [...row].forEach((ch, dx) => {
    if (ch !== ".") cells.push({ ch, px: x + dx, py: y + dy });
  }));
  return cells;
}

// A see-through padlock pixel must be its colour laid over the grey icon (or over nothing).
// Laid over grey, a colour keeps its channel differences (red minus blue, green minus blue),
// all scaled by one factor: the colour's share of the result. That share times the result's
// opacity is the colour's own opacity (Porter-Duff "over").
function seeThrough(want, got, where) {
  const [r, g, b, a] = got;
  const sa = want[3] / 255;
  assert.ok(a >= want[3] - 1, `${where}: at least as opaque as the padlock colour (${a})`);
  const wantDiff = [want[0] - want[2], want[1] - want[2]];
  const gotDiff = [r - b, g - b];
  const big = Math.abs(wantDiff[0]) >= Math.abs(wantDiff[1]) ? 0 : 1;
  if (wantDiff[big] === 0) {
    assert.ok(Math.abs(gotDiff[0]) <= 1 && Math.abs(gotDiff[1]) <= 1, `${where}: a grey over grey stays grey (${got})`);
    return;
  }
  const share = gotDiff[big] / wantDiff[big];
  assert.ok(Math.abs((share * a) / 255 - sa) <= 0.04, `${where}: the padlock colour makes up ${share.toFixed(2)} of it at opacity ${(a / 255).toFixed(2)} (its own opacity is ${sa.toFixed(2)})`);
  assert.ok(Math.abs(gotDiff[1 - big] - share * wantDiff[1 - big]) <= 2, `${where}: the padlock colour over grey (${got})`);
}

test("locked: a small padlock in the bottom-right corner, drawn as designed", () => {
  const share = {};
  for (const size of [16, 32]) {
    const locked = readPng(path.join(ROOT, FILES.locked[size]));
    const cells = padlockCells(size);
    assert.ok(cells.length > 0, `${size} px: there is a padlock`);
    let x0 = size, y0 = size, x1 = -1, y1 = -1;
    for (const { ch, px, py } of cells) {
      assert.ok(Object.hasOwn(PALETTE, ch), `${size} px: "${ch}" is in the palette`);
      assert.ok(px >= 0 && py >= 0 && px < size && py < size, `${size} px: the padlock is not cut off (${px},${py})`);
      x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
      const i = (py * size + px) * 4;
      const got = [...locked.data.subarray(i, i + 4)];
      const want = PALETTE[ch];
      if (want === "clear") assert.deepEqual(got, [0, 0, 0, 0], `${size} px: cut away at ${px},${py}`);
      else if ((want[3] ?? 255) === 255) assert.deepEqual(got, [want[0], want[1], want[2], 255], `${size} px: padlock pixel ${px},${py}`);
      else seeThrough(want, got, `${size} px: edge pixel "${ch}" at ${px},${py}`);
    }
    assert.ok(cells.length <= size * size * 0.3, `${size} px: the padlock is small (${cells.length} of ${size * size} pixels)`);
    assert.ok(x1 >= size - 2 && y1 >= size - 2, `${size} px: the padlock sits in the bottom-right corner`);
    assert.ok(x0 >= size * 0.4, `${size} px: the padlock keeps clear of the fish's head and eye (bottom left)`);
    share[size] = { w: (x1 - x0 + 1) / size, h: (y1 - y0 + 1) / size };
  }
  // The padlock takes about the same share of the icon at both sizes.
  assert.ok(Math.abs(share[16].w - share[32].w) <= 0.13 && Math.abs(share[16].h - share[32].h) <= 0.13, JSON.stringify(share));
});

test("locked: the rest is the icon in grey, dimmed but still a picture", () => {
  const luma = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  for (const size of [16, 32]) {
    const own = readPng(path.join(ROOT, SOURCES[size]));
    const locked = readPng(path.join(ROOT, FILES.locked[size]));
    const padlock = new Set(padlockCells(size).map(({ px, py }) => py * size + px));
    const greys = new Set();
    let weightOwn = 0;
    let weightLocked = 0;
    for (let p = 0; p < size * size; p++) {
      if (padlock.has(p)) continue;
      const i = p * 4;
      const [r, g, b, a] = locked.data.subarray(i, i + 4);
      const a0 = own.data[i + 3];
      assert.ok(r === g && g === b, `${size} px: grey at pixel ${p}`);
      assert.ok(a <= a0, `${size} px: no more opaque than the colour icon at pixel ${p}`);
      if (a0 > 0) {
        assert.ok(a > 0, `${size} px: still visible at pixel ${p}`);
        greys.add(r);
      }
      // How much each pixel stands out on a white toolbar.
      weightOwn += (a0 / 255) * (255 - luma(own.data, i));
      weightLocked += (a / 255) * (255 - r);
    }
    assert.ok(greys.size >= size / 2, `${size} px: still a picture, not a flat shape (${greys.size} greys)`);
    assert.ok(weightLocked <= 0.85 * weightOwn, `${size} px: dimmed (${(weightLocked / weightOwn).toFixed(2)} of the colour icon's weight)`);
  }
});

test("the PNG reader agrees with an independent decoder", () => {
  // sha256 of the pixels as Pillow decodes them. These two files use all five PNG row filters.
  const known = {
    "icons/icon16.png": "018cf54bc03fc8aaa3acf2915381128a110074000029ee7874f086ff4a41e5ba",
    "icons/icon32.png": "563661e535a90bdb74d60ec4ceeb9fbaf85ed247d9c43f9ed7f8a6c0c746a5d3",
  };
  for (const [file, hash] of Object.entries(known)) {
    assert.equal(crypto.createHash("sha256").update(readPng(path.join(ROOT, file)).data).digest("hex"), hash, file);
  }
});

test("the PNG writer gives back the same pixels, with correct checksums", () => {
  const built = buildIcons();
  for (const size of [16, 32]) {
    const img = built.locked[size];
    const png = encodePng(img);
    assert.ok(Buffer.from(decodePng(png).data).equals(Buffer.from(img.data)), `${size} px round trip`);
    if (typeof zlib.crc32 !== "function") continue; // an independent CRC, where Node has one
    for (let off = 8; off < png.length;) {
      const len = png.readUInt32BE(off);
      assert.equal(png.readUInt32BE(off + 8 + len), zlib.crc32(png.subarray(off + 4, off + 8 + len)) >>> 0, `CRC of ${png.toString("ascii", off + 4, off + 8)}`);
      off += 12 + len;
    }
  }
});

test("no badge anywhere in the extension", () => {
  const offenders = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!["node_modules", ".git", "test"].includes(e.name)) walk(p);
      } else if (/\.(js|mjs|html)$/.test(e.name) && /\bsetBadge\w*\s*\(/.test(fs.readFileSync(p, "utf8"))) {
        offenders.push(path.relative(ROOT, p));
      }
    }
  };
  walk(ROOT);
  assert.deepEqual(offenders, []);
});

test("one call at a time, ending on the state asked for last", async () => {
  const action = fakeAction();
  const shown = [];
  const show = toolbarSwitcher(action, { onShown: (s) => shown.push(s) });

  show("locked");
  show("active"); // while the first call is still loading its images
  show("locked");
  show("active");
  assert.equal(action.calls.length, 1, "the second call waits for the first");
  assert.deepEqual(action.calls[0].details, { path: ICONS.locked });
  assert.deepEqual(action.titles, [TITLES.locked, TITLES.active, TITLES.locked, TITLES.active], "the tooltip changes at once");

  action.calls[0].resolve();
  await settle();
  assert.equal(action.calls.length, 2);
  assert.deepEqual(action.calls[1].details, { path: ICONS.active });
  action.calls[1].resolve();
  await settle();
  assert.equal(action.calls.length, 2, "nothing more to send");
  assert.deepEqual(shown, ["locked", "active"]);
  assert.equal(action.maxInFlight, 1);
});

test("a state already showing is not sent again", async () => {
  const action = fakeAction();
  const show = toolbarSwitcher(action);
  show("active");
  action.calls[0].resolve();
  await settle();
  show("active");
  show("active");
  await settle();
  assert.equal(action.calls.length, 1);
  assert.deepEqual(action.titles, [TITLES.active]);
});

test("after a failed call the next show tries again", async () => {
  const action = fakeAction();
  const errors = [];
  const shown = [];
  const show = toolbarSwitcher(action, { onShown: (s) => shown.push(s), onError: (err, s) => errors.push([err.message, s]) });

  show("locked");
  action.calls[0].reject(new Error("Failed to fetch"));
  await settle();
  assert.deepEqual(errors, [["Failed to fetch", "locked"]]);
  assert.equal(action.calls.length, 1, "no retry loop");

  show("locked");
  assert.equal(action.calls.length, 2, "tried again");
  action.calls[1].resolve();
  await settle();
  assert.deepEqual(shown, ["locked"]);
});

test("a failed call goes straight on to a newer state", async () => {
  const action = fakeAction();
  const shown = [];
  const show = toolbarSwitcher(action, { onShown: (s) => shown.push(s) });
  show("locked");
  show("active");
  action.calls[0].reject(new Error("gone"));
  await settle();
  assert.equal(action.calls.length, 2);
  assert.deepEqual(action.calls[1].details, { path: ICONS.active });
  action.calls[1].resolve();
  await settle();
  assert.deepEqual(shown, ["active"]);
});

test("a failing onShown does not stop the switcher", async () => {
  const action = fakeAction();
  const show = toolbarSwitcher(action, { onShown: () => Promise.reject(new Error("storage full")) });
  show("locked");
  action.calls[0].resolve();
  await settle();
  show("active");
  assert.equal(action.calls.length, 2);
});

test("an unknown state is reported, never thrown, and changes nothing", () => {
  const action = fakeAction();
  const errors = [];
  const show = toolbarSwitcher(action, { onError: (err, s) => errors.push([err.message, s]) });
  assert.doesNotThrow(() => show("LIVE"));
  assert.equal(action.calls.length, 0);
  assert.deepEqual(action.titles, []);
  assert.equal(errors.length, 1);
  assert.match(errors[0][0], /unknown toolbar state/);
});

test("a tooltip that can't be set doesn't stop the icon, and is tried again", async () => {
  const action = fakeAction();
  let fail = true;
  action.setTitle = ({ title }) => {
    if (fail) throw new Error("no action");
    action.titles.push(title);
    return Promise.resolve();
  };
  const errors = [];
  const show = toolbarSwitcher(action, { onError: (err, s) => errors.push(s) });
  assert.doesNotThrow(() => show("locked"));
  assert.equal(action.calls.length, 1, "the icon is still sent");
  assert.deepEqual(errors, ["locked"]);
  action.calls[0].resolve();
  await settle();
  fail = false;
  show("locked");
  assert.deepEqual(action.titles, [TITLES.locked], "the tooltip is tried again");
  assert.equal(action.calls.length, 1, "the icon, already up, is not");
});

test("an onError that throws changes nothing", async () => {
  const action = fakeAction();
  const show = toolbarSwitcher(action, { onError: () => { throw new Error("console gone"); } });
  show("locked");
  action.calls[0].reject(new Error("Failed to fetch"));
  await settle();
  assert.doesNotThrow(() => show("nope"));
  show("locked");
  assert.equal(action.calls.length, 2);
});
