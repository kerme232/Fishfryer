// Prints the bars of the result panel at the top of website/index.html (inside <div class="plot">),
// from the sample game in website/demo-data.js: one bar per telling move by White for the
// centipawns lost (cut off at 120) and one for the seconds spent (log scale, up to 150 s).
// If the sample game changes, run this and paste the output over the old bars, and copy the
// panel into tools/website/og.html too:  node tools/website/make-case.cjs
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "../../website/demo-data.js"), "utf8");
const D = new Function(`${src}; return DEMO;`)();
const W = D.plies.filter((p) => p.c === "w" && p.telling);
const win = D.w.window;
const CAP = 120, TMAX = Math.log10(1 + 150);
const r3 = (x) => Math.round(x * 1000) / 1000;
const inShift = (p) => p.n >= win.from && p.n <= win.to;
const cp = W.map((p) => {
  const cls = ["c", inShift(p) ? "a" : "", p.loss === 0 ? "z" : "", p.loss > CAP ? "cap" : ""].filter(Boolean).join(" ");
  const v = p.loss > CAP ? ` data-v="${p.loss}"` : "";
  return `<i class="${cls}" style="--h:${r3(Math.min(p.loss, CAP) / CAP)}"${v}></i>`;
}).join("");
const secs = W.map((p) => {
  const fz = p.marks.includes("freeze");
  const v = fz ? ` data-v="${p.spent.toFixed(1)} s"` : "";
  return `<i class="s${fz ? " fz" : ""}" style="--h:${r3(Math.log10(1 + p.spent) / TMAX)}"${v}></i>`;
}).join("");
const col = (n) => W.findIndex((p) => p.n === n) + 1;
const first = W[0].n, last = W[W.length - 1].n;
const ticks = [first, 20, win.from, 35, last].map((n) => `<span class="tk" style="grid-column:${col(n)}">${n}</span>`).join("");
process.stdout.write(
  `<span class="pk pk-c" aria-hidden="true">Centipawns lost</span>${cp}` +
  `<span class="pk pk-s" aria-hidden="true">Seconds</span>${secs}` +
  `<span class="sband" aria-hidden="true" style="grid-column:${col(win.from)} / ${col(win.to) + 1}"><span>Shift<span class="lg"> from move ${win.from}</span> · p = ${win.p}</span></span>` +
  ticks + "\n");
