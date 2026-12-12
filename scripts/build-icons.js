// Makes the two looks of the toolbar icon (background/toolbar-icon.js switches between them):
//
//   icons/icon-active.png, icon-active@2x.png   full colour: icon16.png and icon32.png as they are
//   icons/icon-locked.png, icon-locked@2x.png   the same icons greyed out, with a small amber padlock
//
//   node scripts/build-icons.js
//
// On a screen at 100% Chrome shows the 16 px images pixel for pixel, and at 200% the 32 px
// ones (it shrinks the 32 px ones in between). So we draw the padlock by hand for each size
// below instead of scaling one. We read and write the PNGs with node:zlib, so nothing needs
// installing (Node 20 or later).

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---- the design --------------------------------------------------------------------------
// How we grey the icon: take its brightness (Rec. 709 luma), boost the contrast around mid-grey,
// lighten toward white (Chrome lightens disabled extensions by 0.2 too), then multiply the
// opacity by alpha. The extra contrast keeps the board and the fish readable. At 72% opacity
// the icon has about 60% of the colour icon's contrast on a light toolbar. On a dark one it
// stands out about as much (it's a bit lighter), so there the amber padlock says "locked".
export const DIM = { contrast: 1.35, lighten: 0.2, alpha: 0.72 };

// The padlock is the only colour left: the popup's "locked" amber with a dark brown outline.
// The outline shows its shape on light toolbars and the amber on dark ones, so it still reads
// in grey or for colour-blind users. Each character in a padlock row is looked up here: a
// colour to paint over the grey icon, or "clear" to cut a transparent gap. "." leaves it alone.
export const PALETTE = {
  O: [51, 34, 0, 255], // outline, shackle opening and keyhole: #332200
  A: [251, 179, 21, 255], // amber: #fbb315, the popup's colour for "locked"
  // Pixels the round arch only partly covers: 58% amber and 42% outline, mixed in linear light.
  e: [199, 141, 14, 255],
  // The outline at 80%, 60% and 30% opacity over the grey icon, to round the corners.
  "+": [51, 34, 0, 204],
  o: [51, 34, 0, 153],
  ",": [51, 34, 0, 77],
};

// The padlock for each size, with its top-left corner at (x, y). It's 7 x 9 pixels at 16 px
// and 14 x 18 at 32 px. It sits in the bottom-right corner, where Chrome puts badges, with its
// left edge clear of the fish's head and eye. At 16 px the shackle stands on two-pixel legs so
// its opening shows; with shorter legs it looked like a cap on a box.
export const LOCKS = {
  16: {
    x: 9,
    y: 7,
    rows: [
      ".,OOO,.",
      ".OAAAO.",
      ".OAOAO.",
      ".OAOAO.",
      "oOOOOOo",
      "OAAAAAO",
      "OAAOAAO",
      "OAAAAAO",
      "oOOOOOo",
    ],
  },
  32: {
    x: 18,
    y: 14,
    rows: [
      "....,+OO+,....",
      "...oOOOOOOo...",
      "..,OOeAAeOO,..",
      "..+OeAAAAeO+..",
      "..OOAAOOAAOO..",
      "..OOAAOOAAOO..",
      "..OOAAOOAAOO..",
      "..OOAAOOAAOO..",
      ",OOOOOOOOOOOO,",
      "OOOOOOOOOOOOOO",
      "OOAAAAAAAAAAOO",
      "OOAAAAAAAAAAOO",
      "OOAAAAOOAAAAOO",
      "OOAAAAOOAAAAOO",
      "OOAAAAAAAAAAOO",
      "OOAAAAAAAAAAOO",
      "OOOOOOOOOOOOOO",
      ",OOOOOOOOOOOO,",
    ],
  },
};

// ---- PNG -------------------------------------------------------------------------------------
// Reads 8-bit RGB or RGBA PNGs, not interlaced (like our icons). Returns { w, h, data } in RGBA.
export const readPng = (file) => decodePng(fs.readFileSync(file), file);

export function decodePng(buf, file = "PNG") {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file}: not a PNG`);
  let off = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const kind = buf.toString("ascii", off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (kind === "IHDR") {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      depth = body[8];
      type = body[9];
      interlace = body[12];
    } else if (kind === "IDAT") idat.push(body);
    else if (kind === "IEND") break;
    off += 12 + len;
  }
  if (depth !== 8 || (type !== 6 && type !== 2) || interlace) throw new Error(`${file}: only 8-bit RGB(A), non-interlaced PNGs`);
  const bpp = type === 6 ? 4 : 3;
  const stride = w * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = px.subarray(y * stride, (y + 1) * stride);
    const up = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) row[i] = (src[i] + predict(filter, row, up, i, bpp)) & 255;
  }
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = px[i * bpp + c];
    data[i * 4 + 3] = bpp === 4 ? px[i * bpp + 3] : 255;
  }
  return { w, h, data };
}

function predict(filter, row, up, i, bpp) {
  const a = i >= bpp ? row[i - bpp] : 0;
  const b = up ? up[i] : 0;
  const c = up && i >= bpp ? up[i - bpp] : 0;
  if (filter === 1) return a;
  if (filter === 2) return b;
  if (filter === 3) return (a + b) >> 1;
  if (filter === 4) {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  }
  return 0;
}

// PNG's CRC-32. zlib.crc32 would do, but it only exists from Node 20.15 and 22.2.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes) {
  let c = ~0;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

function chunk(kind, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(kind, 4, "ascii");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

// Writes RGBA, each row with its smallest filter. The same input always gives the same bytes.
export function encodePng({ w, h, data }) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = data.subarray(y * stride, (y + 1) * stride);
    const up = y ? data.subarray((y - 1) * stride, y * stride) : null;
    let best = null;
    for (let filter = 0; filter < 5; filter++) {
      const line = Buffer.alloc(stride);
      let cost = 0;
      for (let i = 0; i < stride; i++) {
        const v = (row[i] - predict(filter, row, up, i, 4)) & 255;
        line[i] = v;
        cost += v < 128 ? v : 256 - v;
      }
      if (!best || cost < best.cost) best = { filter, line, cost };
    }
    raw[y * (stride + 1)] = best.filter;
    best.line.copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- the locked look ---------------------------------------------------------------------------
export function dim({ w, h, data }, { contrast, lighten, alpha } = DIM) {
  const out = new Uint8Array(data);
  for (let i = 0; i < out.length; i += 4) {
    let y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    y = 128 + (y - 128) * contrast;
    y += (255 - y) * lighten;
    out[i] = out[i + 1] = out[i + 2] = Math.round(Math.min(255, Math.max(0, y)));
    out[i + 3] = Math.round(data[i + 3] * alpha);
  }
  return { w, h, data: out };
}

export function stamp({ w, h, data }, { x, y, rows }, palette = PALETTE) {
  const out = new Uint8Array(data);
  rows.forEach((row, dy) => [...row].forEach((ch, dx) => {
    const v = palette[ch];
    const px = x + dx, py = y + dy;
    if (!v || px < 0 || py < 0 || px >= w || py >= h) return;
    const i = (py * w + px) * 4;
    if (v === "clear") {
      out.fill(0, i, i + 4);
      return;
    }
    const [r, g, b, a = 255] = v;
    const sa = a / 255, da = out[i + 3] / 255, oa = sa + da * (1 - sa);
    if (oa <= 0) return;
    out[i] = Math.round((r * sa + out[i] * da * (1 - sa)) / oa);
    out[i + 1] = Math.round((g * sa + out[i + 1] * da * (1 - sa)) / oa);
    out[i + 2] = Math.round((b * sa + out[i + 2] * da * (1 - sa)) / oa);
    out[i + 3] = Math.round(oa * 255);
  }));
  return { w, h, data: out };
}

export const FILES = {
  active: { 16: "icons/icon-active.png", 32: "icons/icon-active@2x.png" },
  locked: { 16: "icons/icon-locked.png", 32: "icons/icon-locked@2x.png" },
};
export const SOURCES = { 16: "icons/icon16.png", 32: "icons/icon32.png" };

export function buildIcons() {
  const out = { active: {}, locked: {} };
  for (const size of [16, 32]) {
    const icon = readPng(path.join(root, SOURCES[size]));
    if (icon.w !== size || icon.h !== size) throw new Error(`${SOURCES[size]} should be ${size}x${size}`);
    out.active[size] = icon;
    out.locked[size] = stamp(dim(icon), LOCKS[size]);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const icons = buildIcons();
  for (const state of ["active", "locked"]) {
    for (const size of [16, 32]) {
      const file = path.join(root, FILES[state][size]);
      if (state === "active") fs.copyFileSync(path.join(root, SOURCES[size]), file); // the very same file
      else fs.writeFileSync(file, encodePng(icons[state][size]));
      console.log(`wrote ${FILES[state][size]}`);
    }
  }
}
