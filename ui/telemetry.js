// Three tracks under the board, sharing one x axis (ply 0 to n):
//   EVAL   the engine's evaluation after each move as White's winning chance, shaded above
//          the midline when White is better, below when Black is
//   CPL    centipawns lost on each move (capped at 300), ONLY moves marked, shift windows shaded
//   CLOCK  seconds spent on each move, freezes marked, 3 to 8 s plateaus bracketed
// Click or drag on any track to scrub. Hovering reports the ply under the pointer.
// The move table has the same numbers, so this chart is never the only way to read them.

const NS = "http://www.w3.org/2000/svg";

export const COLORS = {
  only: "#e76624",
  freeze: "#9d7cf0",
  shift: "#00a888",
  mistake: "#f45a4f", // mistakes and blunders (ui/tokens.css --mistake-fill)
  inacc: "#fbb315", // inaccuracies (--inacc)
  bar: "#8a827a",
  barDim: "#4f4a45",
  plateau: "#cfc8c0",
  evalUp: "#e2dcd4",
  evalDown: "#6b645e",
  evalLine: "#cfc8c0",
  axis: "#4f4a45",
  text: "#aea59c", // --faint (ui/tokens.css): track names, keys and scales must stay readable
  cursor: "#f7f3ee",
  hover: "#8a827a",
};

// Each track's key sits in the left margin, under its name, next to the marks it explains.
const TRACKS = [
  { id: "eval", label: "Eval", h: 62, key: [] },
  { id: "cpl", label: "CPL", h: 56, key: [["mistake", "Mistake"], ["inacc", "Inaccuracy"], ["only", "Only"], ["shift", "Shift"]] },
  { id: "clock", label: "Clock", h: 52, key: [["freeze", "Freeze"], ["plateau", "3–8 s run"]] },
];
const GUTTER_L = 68;
const GUTTER_R = 34;
const CPL_CAP = 300;

let uid = 0;

function node(name, attrs = {}, parent = null) {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, String(v));
  if (parent) parent.append(n);
  return n;
}

const secs = (s) => (s >= 60 ? `${Math.round(s / 60)}m` : `${Math.round(s)}s`);

export class Telemetry {
  // onScrub(ply) while clicking or dragging; onHover(ply | null).
  constructor(container, { onScrub, onHover } = {}) {
    this.container = container;
    this.onScrub = onScrub;
    this.onHover = onHover;
    this.data = null;
    this.ply = 0;
    this.hoverPly = null;
    this.id = `tm${++uid}`;
    this.width = 0;
    this.observer = new ResizeObserver(() => {
      const w = this.container.clientWidth;
      if (w && w !== this.width) this.draw();
    });
    this.observer.observe(container);
  }

  // data: {
  //   n: plies,
  //   evals: White's win chance (0 to 100) after each ply (index 0 = start), null when unknown,
  //   moves: [{ ply, loss, spent, counted, kinds: [] }] for plies 1 to n,
  //   windows: [{ fromPly, toPly, plies }], plateaus: [{ fromPly, toPly, plies }],
  //   freezeAt: seconds or null (null: no clocks)
  // }
  set(data) {
    this.data = data;
    this.hoverPly = null;
    this.draw();
  }

  get height() {
    return TRACKS.reduce((a, t) => a + t.h, 0);
  }

  x(p) {
    const n = Math.max(1, this.data ? this.data.n : 1);
    return GUTTER_L + (p / n) * (this.width - GUTTER_L - GUTTER_R);
  }

  plyAt(clientX) {
    const box = this.svg.getBoundingClientRect();
    const n = this.data ? this.data.n : 0;
    const f = (clientX - box.left - GUTTER_L) / Math.max(1, box.width - GUTTER_L - GUTTER_R);
    return Math.max(0, Math.min(n, Math.round(f * n)));
  }

  draw() {
    this.width = this.container.clientWidth || 600;
    const W = this.width;
    const H = this.height;
    const svg = node("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Evaluation, centipawn loss and time for every move. The move table has the same numbers." });
    this.svg = svg;
    const d = this.data;
    let top = 0;
    const tracks = {};
    for (const t of TRACKS) {
      const g = node("g", { transform: `translate(0 ${top})`, class: `track ${t.id}` }, svg);
      tracks[t.id] = { g, h: t.h, top };
      const label = node("text", { x: 8, y: 13, fill: COLORS.text, class: "tlabel" }, g);
      label.textContent = t.label;
      t.key.forEach(([kind, text], i) => {
        const y = 23 + i * 10;
        if (kind === "plateau") node("path", { d: `M8.5 ${y + 1}V${y - 4.5}H14.5V${y + 1}`, fill: "none", stroke: COLORS.plateau, class: "key" }, g);
        else node("rect", { x: 8, y: y - 6, width: 7, height: 7, fill: COLORS[kind], class: "key" }, g);
        const kt = node("text", { x: 19, y: y + 1, fill: COLORS.text, class: "tkey" }, g);
        kt.textContent = text;
      });
      top += t.h;
    }
    if (d && d.n) {
      this.drawEval(tracks.eval);
      this.drawCpl(tracks.cpl);
      this.drawClock(tracks.clock);
    }
    this.hoverLine = node("line", { y1: 0, y2: H, stroke: COLORS.hover, "stroke-dasharray": "2 2", visibility: "hidden" }, svg);
    this.cursorLine = node("line", { y1: 0, y2: H, stroke: COLORS.cursor, "stroke-width": 1 }, svg);
    const hit = node("rect", { x: GUTTER_L, y: 0, width: Math.max(0, W - GUTTER_L - GUTTER_R), height: H, fill: "transparent", class: "hit" }, svg);
    this.bindPointer(hit);
    this.container.replaceChildren(svg);
    this.cursor(this.ply);
    this.hover(this.hoverPly);
  }

  drawEval({ g, h }) {
    const d = this.data;
    const mid = h / 2;
    const y = (w) => mid - ((w - 50) / 50) * (mid - 4);
    node("line", { x1: GUTTER_L, x2: this.width - GUTTER_R, y1: mid + 0.5, y2: mid + 0.5, stroke: COLORS.axis, "stroke-dasharray": "3 3" }, g);
    const pts = [];
    d.evals.forEach((w, p) => {
      if (w !== null && w !== undefined) pts.push([this.x(p), y(w)]);
    });
    if (pts.length > 1) {
      const line = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join("");
      const area = `${line}L${pts[pts.length - 1][0].toFixed(1)} ${mid}L${pts[0][0].toFixed(1)} ${mid}Z`;
      const defs = node("defs", {}, g);
      const up = node("clipPath", { id: `${this.id}-up` }, defs);
      node("rect", { x: 0, y: 0, width: this.width, height: mid }, up);
      const down = node("clipPath", { id: `${this.id}-down` }, defs);
      node("rect", { x: 0, y: mid, width: this.width, height: h - mid }, down);
      node("path", { d: area, fill: COLORS.evalUp, "fill-opacity": 0.85, "clip-path": `url(#${this.id}-up)` }, g);
      node("path", { d: area, fill: COLORS.evalDown, "clip-path": `url(#${this.id}-down)` }, g);
      node("path", { d: line, fill: "none", stroke: COLORS.evalLine, "stroke-width": 1 }, g);
    }
    for (const [text, yy] of [["W", 13], ["B", h - 5]]) {
      const t = node("text", { x: this.width - GUTTER_R + 8, y: yy, fill: COLORS.text, class: "tscale" }, g);
      t.textContent = text;
    }
  }

  barWidth() {
    const slot = (this.width - GUTTER_L - GUTTER_R) / Math.max(1, this.data.n);
    return Math.max(1, Math.min(6, slot * 0.62));
  }

  band(g, h, from, to, fill, opacity) {
    const half = (this.x(1) - this.x(0)) / 2;
    const x0 = this.x(from) - half;
    const x1 = this.x(to) + half;
    node("rect", { x: x0, y: 0, width: Math.max(1, x1 - x0), height: h - 1, fill, "fill-opacity": opacity }, g);
    return [x0, x1];
  }

  drawCpl({ g, h }) {
    const d = this.data;
    for (const w of d.windows) this.band(g, h, w.fromPly, w.toPly, COLORS.shift, 0.12);
    const bw = this.barWidth();
    const base = h - 1;
    const room = h - 14;
    for (const m of d.moves) {
      if (m.loss === null || m.loss === undefined) continue;
      const bh = Math.max(1, (Math.min(m.loss, CPL_CAP) / CPL_CAP) * room);
      // A bad move's bar takes its grade's colour (red for mistakes and blunders); an only
      // move keeps its square above the bar either way.
      const fill = m.grade === "mistake" || m.grade === "blunder" ? COLORS.mistake : m.grade === "inaccuracy" ? COLORS.inacc
        : m.kinds.includes("only") ? COLORS.only : m.kinds.includes("shift") ? COLORS.shift : m.counted ? COLORS.bar : COLORS.barDim;
      node("rect", { x: this.x(m.ply) - bw / 2, y: base - bh, width: bw, height: bh, fill, rx: Math.min(1, bw / 2) }, g);
      if (m.kinds.includes("only")) node("rect", { x: this.x(m.ply) - 3, y: 3, width: 6, height: 6, fill: COLORS.only }, g);
    }
    const t = node("text", { x: this.width - GUTTER_R + 6, y: 13, fill: COLORS.text, class: "tscale" }, g);
    t.textContent = String(CPL_CAP);
  }

  drawClock({ g, h }) {
    const d = this.data;
    if (d.freezeAt === null) {
      const t = node("text", { x: GUTTER_L + 8, y: h / 2 + 4, fill: COLORS.text, class: "tscale" }, g);
      t.textContent = "no clock times in this game";
      return;
    }
    const most = Math.max(0, ...d.moves.map((m) => m.spent || 0));
    const max = most >= d.freezeAt ? Math.max(60, d.freezeAt + 10) : Math.max(10, Math.ceil(most / 5) * 5);
    const base = h - 1;
    const room = h - 14;
    const y = (s) => base - (Math.min(s, max) / max) * room;
    for (const p of d.plateaus) {
      const [x0, x1] = this.band(g, h, p.fromPly, p.toPly, COLORS.plateau, 0.07);
      node("path", { d: `M${x0} 9V5H${x1}V9`, fill: "none", stroke: COLORS.plateau, "stroke-width": 1 }, g);
    }
    const inPlateau = new Set(d.plateaus.flatMap((p) => p.plies));
    if (max >= d.freezeAt) {
      const fy = Math.round(y(d.freezeAt)) + 0.5;
      node("line", { x1: GUTTER_L, x2: this.width - GUTTER_R, y1: fy, y2: fy, stroke: COLORS.freeze, "stroke-opacity": 0.6, "stroke-dasharray": "3 3" }, g);
      const t = node("text", { x: this.width - GUTTER_R + 6, y: fy + 3, fill: COLORS.text, class: "tscale" }, g);
      t.textContent = secs(d.freezeAt);
    } else {
      const t = node("text", { x: this.width - GUTTER_R + 6, y: 13, fill: COLORS.text, class: "tscale" }, g);
      t.textContent = secs(max);
    }
    const bw = this.barWidth();
    for (const m of d.moves) {
      if (m.spent === null || m.spent === undefined) continue;
      const top = y(m.spent);
      const bh = Math.max(1, base - top);
      const fill = m.kinds.includes("freeze") ? COLORS.freeze : inPlateau.has(m.ply) ? COLORS.plateau : COLORS.bar;
      node("rect", { x: this.x(m.ply) - bw / 2, y: base - bh, width: bw, height: bh, fill, rx: Math.min(1, bw / 2) }, g);
    }
  }

  bindPointer(hit) {
    let dragging = false;
    hit.addEventListener("pointerdown", (e) => {
      if (!this.data || !this.data.n) return;
      dragging = true;
      hit.setPointerCapture(e.pointerId);
      this.onScrub?.(this.plyAt(e.clientX));
      e.preventDefault();
    });
    hit.addEventListener("pointermove", (e) => {
      if (!this.data || !this.data.n) return;
      const p = this.plyAt(e.clientX);
      if (dragging) this.onScrub?.(p);
      this.hover(p);
      this.onHover?.(p);
    });
    const end = (e) => {
      dragging = false;
      if (hit.hasPointerCapture?.(e.pointerId)) hit.releasePointerCapture(e.pointerId);
    };
    hit.addEventListener("pointerup", end);
    hit.addEventListener("pointercancel", end);
    hit.addEventListener("pointerleave", () => {
      if (dragging) return;
      this.hover(null);
      this.onHover?.(null);
    });
  }

  cursor(ply) {
    this.ply = ply;
    if (!this.cursorLine || !this.data) return;
    const x = Math.round(this.x(ply)) + 0.5;
    this.cursorLine.setAttribute("x1", x);
    this.cursorLine.setAttribute("x2", x);
  }

  hover(ply) {
    this.hoverPly = ply;
    if (!this.hoverLine) return;
    if (ply === null || ply === undefined || !this.data) {
      this.hoverLine.setAttribute("visibility", "hidden");
      return;
    }
    const x = Math.round(this.x(ply)) + 0.5;
    this.hoverLine.setAttribute("x1", x);
    this.hoverLine.setAttribute("x2", x);
    this.hoverLine.setAttribute("visibility", "visible");
  }
}
