// Draws FishFryer's name in characters, for the footers, and writes it into the pages between
// <!-- ascii:NAME --> and <!-- /ascii:NAME -->. Also draws the numbers and the patches of
// characters that the cards wear, and writes them into site.css as custom properties, between
// /* ascii:css */ and /* /ascii:css */. The letters are set in Geist, and Chromium (from
// Playwright) does the drawing, so nothing else is needed:  node tools/website/make-ascii.mjs
// Add --print to see the results in the terminal instead of writing them.
//
// The pages show the characters in Geist Mono with a line height of LINE em; a character there is
// 0.6 em wide, so each character cell is 0.6 / LINE times as wide as it is tall.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { chromium } = createRequire(path.join(ROOT, "package.json"))("playwright");
const LINE = 1.1;
const CELL = 0.6 / LINE;
const RAMP = " .:-=+*#%@";

const font = (f) => fs.readFileSync(path.join(ROOT, "website/fonts", f)).toString("base64");

// Runs in the page: sets the text `cols` cells across and returns, for each cell, how much of it
// the letters cover, from 0 to 1.
async function sample({ geist, jobs, CELL }) {
  const bytes = Uint8Array.from(atob(geist), (c) => c.charCodeAt(0));
  document.fonts.add(await new FontFace("Geist", bytes, { weight: "100 900" }).load());

  const PX = 12; // pixels per cell across
  const out = {};
  for (const job of jobs) {
    const cw = PX, ch = PX / CELL;
    const W = job.cols * cw;
    const cv = document.createElement("canvas");
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    const lines = job.text.split("\n");
    ctx.font = `${job.weight} 100px Geist`;
    const wide = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const size = (100 * W * (1 - 2 * job.pad)) / wide;
    ctx.font = `${job.weight} ${size}px Geist`;
    const m = ctx.measureText(job.only || "FishFryer");
    const asc = m.actualBoundingBoxAscent, desc = m.actualBoundingBoxDescent;
    const lineH = (asc + desc) * job.leading;
    const H = Math.ceil((lineH * (lines.length - 1) + asc + desc) / ch + 2 * job.padRows) * ch;
    cv.width = W; cv.height = H;
    ctx.font = `${job.weight} ${size}px Geist`;
    ctx.letterSpacing = `${job.track * size}px`;
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "alphabetic";
    lines.forEach((l, i) => {
      const w = ctx.measureText(l).width;
      const x = job.align === "left" ? W * job.pad : (W - w) / 2;
      ctx.fillText(l, x, job.padRows * ch + asc + i * lineH);
    });
    const data = ctx.getImageData(0, 0, W, H).data;
    const rows = Math.round(H / ch);
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < job.cols; c++) {
        let a = 0, n = 0;
        const y0 = Math.floor(r * ch), y1 = Math.floor((r + 1) * ch), x0 = c * cw;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x0 + cw; x++) {
            a += data[(y * W + x) * 4 + 3] / 255;
            n++;
          }
        }
        row.push(a / n);
      }
      cells.push(row);
    }
    out[job.name] = cells;
  }
  return out;
}

// A small, repeatable source of noise, so the characters vary without changing from run to run.
function noise(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 2 ** 32);
}

// Letters: the edge of each letter in light characters, the inside in heavy ones, darker towards
// the bottom so the letters seem lit from above.
function letters(cells, seed) {
  const rnd = noise(seed);
  const rows = cells.length, cols = cells[0].length;
  const inside = cells.map((row) => row.map((a) => a > 0.5));
  // How far each cell is from the outside, in cells (a rough distance, good enough here)
  const far = inside.map((row) => row.map((v) => (v ? 99 : 0)));
  for (let pass = 0; pass < 2; pass++) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const rr = pass ? rows - 1 - r : r, cc = pass ? cols - 1 - c : c, d = pass ? 1 : -1;
        if (!far[rr][cc]) continue;
        const up = far[rr + d]?.[cc] ?? 0, side = far[rr][cc + d] ?? 0;
        far[rr][cc] = Math.min(far[rr][cc], up + 1, side + CELL * 2);
      }
    }
  }
  const top = cells.findIndex((row) => row.some((a) => a > 0.5));
  const bottom = rows - 1 - [...cells].reverse().findIndex((row) => row.some((a) => a > 0.5));
  return cells.map((row, r) => row.map((a, c) => {
    if (a < 0.06) return " ";
    if (!inside[r][c]) return RAMP[1 + Math.min(4, Math.floor(a * 9))];
    const depth = Math.min(1, (far[r][c] - 0.5) / 2.2);
    const fall = (r - top) / Math.max(1, bottom - top);
    const v = 0.45 + 0.4 * depth - 0.35 * fall + 0.25 * (rnd() - 0.5);
    return RAMP[Math.max(5, Math.min(9, Math.round(5 + v * 5)))];
  }).join("").replace(/\s+$/, ""));
}

// A patch of characters for a card's corner: thick in the top right corner, thinning out
// towards the middle, in slow waves.
function patch(cols, rows, seed) {
  const rnd = noise(seed);
  const a = 0.6 + rnd() * 0.8, b = rnd() * 6, k = 0.35 + rnd() * 0.25;
  const out = [];
  for (let r = 0; r < rows; r++) {
    let line = "";
    for (let c = 0; c < cols; c++) {
      const dx = (cols - 1 - c) / cols, dy = (r / rows) * 1.25;
      const near = Math.max(0, 1 - Math.hypot(dx, dy));
      const wave = 0.5 + 0.5 * Math.sin(c * k + Math.sin(r * a + b) * 1.8 + r * 0.9);
      const v = near ** 1.6 * (0.55 + 0.45 * wave) + 0.12 * (rnd() - 0.5);
      line += RAMP[Math.max(0, Math.min(7, Math.floor(v * 9)))];
    }
    out.push(line.replace(/\s+$/, ""));
  }
  return out;
}

const NUMBERS = ["01", "02", "03", "04", "05"];
const JOBS = [
  { name: "word", text: "FishFryer", weight: 800, cols: 132, pad: 0.004, padRows: 0.2, track: -0.02, leading: 1, align: "center" },
  { name: "stack", text: "Fish\nFryer", weight: 800, cols: 66, pad: 0.01, padRows: 0.2, track: -0.02, leading: 1.08, align: "left" },
  ...NUMBERS.map((n) => ({ name: `n${n}`, text: n, weight: 800, cols: 30, pad: 0.02, padRows: 0.1, track: 0.04, leading: 1, align: "center", only: n })),
];

const browser = await chromium.launch();
let got;
try {
  const page = await browser.newPage();
  got = await page.evaluate(sample, { geist: font("Geist.woff2"), jobs: JOBS, CELL });
} finally {
  await browser.close();
}

const art = {
  word: letters(got.word, 7).join("\n"),
  stack: letters(got.stack, 11).join("\n"),
};
const trim = (s) => s.replace(/^\n+|\n+$/g, "");
// For the cards: CSS strings, a line break written as \A
const css = {};
NUMBERS.forEach((n, i) => { css[`--ascii-n${i + 1}`] = letters(got[`n${n}`], 20 + i).filter((l) => l.trim()); });
for (let i = 1; i <= 4; i++) css[`--ascii-patch${i}`] = trim(patch(34, 9, 100 + i).join("\n")).split("\n");
const cssString = (lines) => `"${lines.join("\\A ")}"`;

if (process.argv.includes("--print")) {
  for (const [k, v] of Object.entries(art)) console.log(`--- ${k}\n${trim(v)}`);
  for (const [k, v] of Object.entries(css)) console.log(`--- ${k}\n${v.join("\n")}`);
} else {
  const block = `/* ascii:css */\n:root {\n${Object.entries(css).map(([k, v]) => `  ${k}: ${cssString(v)};`).join("\n")}\n}\n/* /ascii:css */`;
  const sheet = path.join(ROOT, "website/site.css");
  fs.writeFileSync(sheet, fs.readFileSync(sheet, "utf8").replace(/\/\* ascii:css \*\/[\s\S]*?\/\* \/ascii:css \*\//, () => block));
  console.log("website/site.css: written");
  const blocks = {
    word: `<pre class="ascii word" aria-hidden="true">${trim(art.word)}</pre>`,
    stack: `<pre class="ascii stack" aria-hidden="true">${trim(art.stack)}</pre>`,
  };
  const pages = ["website/index.html", "website/check.html", "website/terms.html", ...fs.readdirSync(path.join(ROOT, "website/docs")).filter((f) => f.endsWith(".html")).map((f) => `website/docs/${f}`)];
  for (const rel of pages) {
    const file = path.join(ROOT, rel);
    let html = fs.readFileSync(file, "utf8");
    let n = 0;
    for (const [k, v] of Object.entries(blocks)) {
      html = html.replace(new RegExp(`<!-- ascii:${k} -->[\\s\\S]*?<!-- /ascii:${k} -->`, "g"), () => (n++, `<!-- ascii:${k} -->${v}<!-- /ascii:${k} -->`));
    }
    if (n) { fs.writeFileSync(file, html); console.log(`${rel}: ${n} written`); }
  }
}
