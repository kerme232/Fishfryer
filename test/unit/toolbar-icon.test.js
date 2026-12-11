import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ICONS, TITLES, iconFor, toolbarSwitcher } from "../../background/toolbar-icon.js";
import { buildIcons, readPng, FILES, SOURCES, LOCKS, PALETTE, DIM } from "../../scripts/build-icons.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// A stand-in for chrome.action whose setIcon calls finish only when the test says so.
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

test("locked: the same icon dimmed to grey, with a small padlock in the bottom-right corner", () => {
  assert.ok(DIM.lighten > 0 || DIM.alpha < 1, "dimmed");
  const lockBoxes = {};
  for (const size of [16, 32]) {
    const own = readPng(path.join(ROOT, SOURCES[size]));
    const locked = readPng(path.join(ROOT, FILES.locked[size]));
    const { x, y, rows } = LOCKS[size];
    const marked = (px, py) => {
      const ch = (rows[py - y] || "")[px - x];
      return ch !== undefined && ch !== "." && PALETTE[ch] !== undefined;
    };
    let x0 = size, y0 = size, x1 = -1, y1 = -1;
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const i = (py * size + px) * 4;
        if (marked(px, py)) {
          x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
          continue;
        }
        const [r, g, b, a] = locked.data.subarray(i, i + 4);
        assert.ok(r === g && g === b, `${size} px: grey at ${px},${py}`);
        assert.ok(a <= own.data[i + 3], `${size} px: no more opaque than the colour icon at ${px},${py}`);
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    assert.ok(x1 === size - 1 || x1 === size - 2, `${size} px: the padlock reaches the right edge`);
    assert.ok(y1 === size - 1 || y1 === size - 2, `${size} px: the padlock reaches the bottom edge`);
    assert.ok(w <= size * 0.6 && h <= size * 0.7, `${size} px: the padlock is small (${w}x${h})`);
    assert.ok(x0 >= size * 0.4, `${size} px: the padlock keeps clear of the fish's head and eye (bottom left)`);
    lockBoxes[size] = { w: w / size, h: h / size };
  }
  // The same padlock at both sizes: about the same share of the icon.
  assert.ok(Math.abs(lockBoxes[16].w - lockBoxes[32].w) <= 0.13 && Math.abs(lockBoxes[16].h - lockBoxes[32].h) <= 0.13, JSON.stringify(lockBoxes));
});

test("no badge anywhere in the extension", () => {
  const offenders = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!["node_modules", "test", ".git", "vendor", "engine"].includes(e.name)) walk(p);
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

test("an unknown state is refused", () => {
  const show = toolbarSwitcher(fakeAction());
  assert.throws(() => show("LIVE"), /unknown toolbar state/);
});
