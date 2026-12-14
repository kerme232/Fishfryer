// Draws the figures in the Method section of website/index.html and writes them into the page,
// between <!-- figures --> and <!-- /figures -->. The sample game's numbers come from
// website/demo-data.js; the win-chance curve from its formula; the false-alarm dots from the
// calibration (docs/calibration.md on main: 1,164 games, 1.46% unusual or more, 0.09% very
// unusual). Run it again if any of those change:  node tools/website/make-figures.cjs
const fs = require("fs");
const path = require("path");
const page = path.join(__dirname, "../../website/index.html");
const src = fs.readFileSync(path.join(__dirname, "../../website/demo-data.js"), "utf8");
const D = new Function(`${src}; return DEMO;`)();
const W = D.plies.filter((p) => p.c === "w");
const T = W.filter((p) => p.telling);
const win = D.w.window;
const f1 = (x) => x.toFixed(1);
const r2 = (x) => Math.round(x * 100) / 100;
const pct = (x) => `${r2(x * 100)}%`;

// Win chance
const wc = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
const curve = [];
for (let cp = -1000; cp <= 1000; cp += 20) curve.push(`${r2((cp + 1000) / 10)},${r2(100 - wc(cp))}`);
const lvl = wc(100) - wc(0), won = wc(800) - wc(700);
const figWin = `
          <figure class="mf" aria-labelledby="mf-win">
            <figcaption class="mf-head"><h3 id="mf-win">Win chance</h3><code>W(cp) = 50 + 50 · (2 / (1 + e<sup>−0.00368208·cp</sup>) − 1)</code></figcaption>
            <div class="mf-plot wcp" role="img" aria-label="The win-chance curve: 50 at a score of 0, close to 100 at +1000 centipawns and close to 0 at −1000. From 0 to 100 centipawns it rises ${f1(lvl)} points; from 700 to 800 only ${f1(won)}.">
              <svg viewBox="0 0 200 100" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="hl" x="100" y="0" width="10" height="100"/><rect class="hl" x="170" y="0" width="10" height="100"/><line class="mid" x1="0" y1="50" x2="200" y2="50"/><path class="ln" d="M${curve.join(" L")}"/></svg>
              <span class="ya" style="top:0">100</span><span class="ya" style="top:50%">50</span><span class="ya" style="top:100%">0</span>
              <span class="note-a">0 → 100 cp: +${f1(lvl)}</span>
              <span class="note-b">700 → 800 cp: +${f1(won)}</span>
            </div>
            <div class="xa" aria-hidden="true"><span>−1000 cp</span><span>0</span><span>+1000 cp</span></div>
            <p>Turns a score in centipawns into a win chance from 0 to 100. The same 100 centipawns are worth ${f1(lvl)} points in a level position and ${f1(won)} in a won one.</p>
          </figure>`;

// Telling moves: White's moves, one cell each
const cells = W.map((p) => `<i class="${p.telling ? "t" : ""}">${p.n}</i>`).join("");
const firstT = T[0].n, lastT = T[T.length - 1].n;
const figTell = `
          <figure class="mf" aria-labelledby="mf-tell">
            <figcaption class="mf-head"><h3 id="mf-tell">Telling moves</h3><code>move ≥ 13 · not in the book · legal moves &gt; 1 · 10 &lt; W &lt; 90</code></figcaption>
            <div class="mf-plot tell" role="img" aria-label="White's ${W.length} moves in the sample game: moves 1 to ${firstT - 1} are the opening, ${T.length} moves from ${firstT} to ${lastT} are telling, and move ${W.length} isn't counted.">${cells}</div>
            <ul class="mkey" aria-hidden="true"><li><i></i>Opening, 1–${firstT - 1}</li><li><i class="t"></i>Telling, ${firstT}–${lastT}</li><li><i></i>Not counted, ${W.length}</li></ul>
            <p>Only telling moves are scored, and with fewer than 8 there is no result. In the sample game, ${T.length} of White's ${W.length} moves are telling.</p>
          </figure>`;

// Freeze: seconds on each telling move, log scale up to 150 s, with the limit
const TMAX = Math.log10(1 + 150);
const h = (t) => r2(Math.log10(1 + t) / TMAX);
const after = W.filter((p) => !p.opening && p.spent !== null).map((p) => p.spent).sort((a, b) => a - b);
const median = after.length % 2 ? after[(after.length - 1) / 2] : (after[after.length / 2 - 1] + after[after.length / 2]) / 2;
const limit = Math.max(45, 4 * median);
const fz = T.find((p) => p.marks.includes("freeze"));
const tbars = T.map((p) => `<i class="${p === fz ? "fz" : ""}" style="--h:${h(p.spent)}"></i>`).join("");
const figFreeze = `
          <figure class="mf" aria-labelledby="mf-freeze">
            <figcaption class="mf-head"><h3 id="mf-freeze">Freeze</h3><code>t ≥ max(45 s, 4 × median t)</code></figcaption>
            <div class="mf-plot frz" role="img" aria-label="Seconds White spent on each telling move, on a log scale, with the freeze limit at ${Math.round(limit)} seconds. Only move ${fz.n}, at ${f1(fz.spent)} seconds, goes past it." style="--n:${T.length};--lim:${h(limit)}">${tbars}
              <span class="lim"><span>${Math.round(limit)} s</span></span><span class="fzl" style="grid-column:${T.indexOf(fz) + 1}">${fz.n}. ${fz.san} · ${f1(fz.spent)} s</span>
            </div>
            <p>White's median after the opening is ${f1(median)} s, so the limit here is ${Math.round(limit)} s. A freeze marks a place to look; it adds nothing to the score.</p>
          </figure>`;

// Shift: the CUSUM of centipawns lost (capped at 300) over the telling moves
const x = T.map((p) => Math.min(300, p.loss));
const mean = x.reduce((a, b) => a + b, 0) / x.length;
const C = [0];
x.forEach((v) => C.push(C[C.length - 1] + v - mean));
let k = 0;
C.forEach((c, i) => { if (Math.abs(c) > Math.abs(C[k])) k = i; });
const cmax = Math.max(...C.map(Math.abs)) * 1.12;
const cx = (i) => r2((i / x.length) * 200), cy = (c) => r2(50 - (c / cmax) * 50);
const cpath = C.map((c, i) => `${cx(i)},${cy(c)}`).join(" L");
const kMove = T[k - 1].n;
const figShift = `
          <figure class="mf" aria-labelledby="mf-shift" style="--k:${r2((k / x.length) * 100)}%">
            <figcaption class="mf-head"><h3 id="mf-shift">Shift</h3><code>C(k) = Σ<sub>i≤k</sub> (x<sub>i</sub> − x̄) · k* = argmax |C(k)|</code></figcaption>
            <div class="mf-plot cus" role="img" aria-label="The running total of White's centipawns lost minus their average, over ${x.length} telling moves. It climbs to ${Math.round(C[k])} after move ${kMove}, then falls steadily to zero by the last move.">
              <svg viewBox="0 0 200 100" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="band" x="${cx(k)}" y="0" width="${r2(200 - cx(k))}" height="100"/><line class="mid" x1="0" y1="50" x2="200" y2="50"/><path class="ln" d="M${cpath}"/></svg>
              <i class="dot" style="top:${cy(C[k])}%"></i>
              <span class="note-a" style="top:${cy(C[k])}%">k*: after move ${kMove}</span>
              <span class="ya" style="top:50%">0</span>
            </div>
            <div class="xa" aria-hidden="true"><span>move ${T[0].n}</span><span class="g">shift from ${win.from}</span><span>${T[T.length - 1].n}</span></div>
            <p>The running total of each move's loss minus the average climbs while White plays loosely, and falls steadily from move ${win.from}. Shuffled 999 times, the same losses swung as far 8 times: p = ${win.p}. A shift also needs at least 8 telling moves after the change, averaging 15 centipawns lost or less.</p>
          </figure>`;

// False alarms: one dot per honest game, the unusual ones in the thermometer's colours
const N = 1164, UNUSUAL = Math.round(0.0146 * N), VERY = 1;
// Where the marked games sit means nothing: the order of the dots is arbitrary. A seeded random
// pick keeps the picture the same every time this runs.
let seed = 20261214;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const marked = new Map();
for (let j = 0; marked.size < UNUSUAL;) {
  const at = Math.floor(rnd() * N);
  if (!marked.has(at)) marked.set(at, j++ < VERY ? "v" : "u");
}
const dots = Array.from({ length: N }, (_, i) => (marked.has(i) ? `<i class="${marked.get(i)}"></i>` : "<i></i>")).join("");
const figFalse = `
          <figure class="mf wide" aria-labelledby="mf-false">
            <figcaption class="mf-head"><h3 id="mf-false">False alarms</h3><code>one game each from honest players · five-fold cross-validation</code></figcaption>
            <div class="fa">
              <div class="mf-plot dots" role="img" aria-label="${N.toLocaleString("en")} dots, one per honest player's game. ${UNUSUAL} are marked unusual or more, and one of them very unusual.">${dots}</div>
              <dl class="fa-n">
                <div><dt><span class="sw u"></span>Unusual or more</dt><dd><b>${UNUSUAL}</b> of ${N.toLocaleString("en")} games</dd><dd>1.46%, about 1 in 68</dd></div>
                <div><dt><span class="sw v"></span>Very unusual</dt><dd><b>${VERY}</b> of ${N.toLocaleString("en")}</dd><dd>0.09%</dd></div>
                <div><dt>How</dt><dd class="txt">Each game judged by a model fitted on other players' games, never its own. No tool has zero false alarms; this is how often they happen.</dd></div>
              </dl>
            </div>
          </figure>`;

const block = `<!-- figures: drawn by tools/website/make-figures.cjs -->
        <div class="mfigs">${figWin}${figTell}${figFreeze}${figShift}${figFalse}
        </div>
        <!-- /figures -->`;
let html = fs.readFileSync(page, "utf8");
const re = /<!-- figures[^>]*-->[\s\S]*?<!-- \/figures -->/;
if (!re.test(html)) throw new Error("index.html has no <!-- figures --> ... <!-- /figures --> markers");
html = html.replace(re, block);
fs.writeFileSync(page, html);
console.log(`figures written: k* after move ${kMove}, C=${Math.round(C[k])}, median ${f1(median)} s, limit ${Math.round(limit)} s, +${f1(lvl)} / +${f1(won)}, ${UNUSUAL} + ${VERY} dots`);
