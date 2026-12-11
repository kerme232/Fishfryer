// Small SVG charts for the player overview. No libraries: the extension's pages may only
// run their own code. Each chart draws at its container's width and redraws when that
// changes. Hover a mark, or focus the chart and use the arrow keys, for its tooltip.
// Every chart also gets a table view from the page itself, so nothing needs hovering.

const NS = "http://www.w3.org/2000/svg";
const COLOR = {
  counted: "#26b083", // telling moves (validated against the panel surface)
  context: "#5d7266", // moves that don't count
  grid: "#213629",
  axis: "#3a5544",
  ink: "#e4eee7",
  ink2: "#94a99b",
  surface: "#14231b",
};

function svgEl(tag, attrs = {}, text = "") {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text) node.textContent = text;
  return node;
}

function htmlEl(tag, className, text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// A column with a 4px rounded data end and a square base.
function columnPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// Tooltip and keyboard handling shared by both charts. marks: [{ x, y, rows: [[value, label]], node }]
function interactive(wrap, svg, marks, { nearest }) {
  const tip = htmlEl("div", "chart-tip");
  tip.hidden = true;
  wrap.append(tip);
  let current = -1;

  function show(i) {
    if (current >= 0 && marks[current]) marks[current].node.classList.remove("hot");
    current = i;
    const m = marks[i];
    if (!m) return hide();
    m.node.classList.add("hot");
    tip.replaceChildren(...m.rows.map(([value, label], k) => {
      const row = htmlEl("div", k ? "tip-row" : "tip-row first");
      row.append(htmlEl("strong", "", value));
      if (label) row.append(htmlEl("span", "", label));
      return row;
    }));
    tip.hidden = false;
    const box = wrap.getBoundingClientRect();
    const sbox = svg.getBoundingClientRect();
    const left = sbox.left - box.left + m.x;
    const top = sbox.top - box.top + m.y;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(box.width - w, left - w / 2))}px`;
    tip.style.top = `${Math.max(0, top - tip.offsetHeight - 10)}px`;
  }
  function hide() {
    if (current >= 0 && marks[current]) marks[current].node.classList.remove("hot");
    tip.hidden = true;
  }

  svg.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect();
    const i = nearest(e.clientX - r.left, e.clientY - r.top);
    if (i < 0) hide();
    else if (i !== current || tip.hidden) show(i);
  });
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("focus", () => show(current >= 0 ? current : 0));
  svg.addEventListener("blur", hide);
  svg.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (e.key === "Escape") return hide();
    if (!step || !marks.length) return;
    e.preventDefault();
    show(Math.max(0, Math.min(marks.length - 1, (current < 0 ? -step : current) + step)));
  });
}

function responsive(container, draw) {
  let last = 0;
  const observer = new ResizeObserver(() => redraw());
  const redraw = () => {
    if (!container.isConnected) return observer.disconnect(); // replaced by a newer chart
    const w = Math.round(container.clientWidth);
    if (!w || w === last) return;
    last = w;
    container.replaceChildren();
    draw(w);
  };
  observer.observe(container);
  redraw();
}

// ---- centipawns lost, move by move ----------------------------------------------------------

// moves: [{ moveNumber, label, san, loss (null = not analysed), counted, why, best, spent }]
// refs: [{ name, value }] dashed reference lines; change: index of the move a change starts at.
export function lossChart(container, { moves, refs = [], change = null, cap = 300, title }) {
  container.classList.add("chart");
  responsive(container, (width) => {
    const height = 220;
    const m = { left: 40, right: 112, top: 16, bottom: 28 };
    const pw = width - m.left - m.right;
    const ph = height - m.top - m.bottom;
    const y = (v) => m.top + ph - (Math.min(v, cap) / cap) * ph;
    const band = pw / Math.max(1, moves.length);
    const barW = Math.max(1, Math.min(24, band - 2));

    const svg = svgEl("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", tabindex: 0, "aria-label": title });
    // Grid and y axis.
    for (const v of [0, 100, 200, 300].filter((t) => t <= cap)) {
      svg.append(svgEl("line", { x1: m.left, x2: m.left + pw, y1: y(v), y2: y(v), stroke: v ? COLOR.grid : COLOR.axis, "stroke-width": 1 }));
      svg.append(svgEl("text", { x: m.left - 8, y: y(v) + 4, "text-anchor": "end", class: "tick" }, v === cap ? `${v}+` : String(v)));
    }
    // X labels: move numbers, spaced at least ~30px apart.
    const every = [1, 2, 5, 10, 20, 50].find((s) => s * band >= 30) || 100;
    moves.forEach((mv, i) => {
      if (mv.moveNumber % every === 0 || (i === 0 && every === 1)) {
        svg.append(svgEl("text", { x: m.left + band * (i + 0.5), y: height - 8, "text-anchor": "middle", class: "tick" }, String(mv.moveNumber)));
      }
    });

    // Columns.
    const marks = [];
    moves.forEach((mv, i) => {
      const x = m.left + band * i + (band - barW) / 2;
      let node;
      if (mv.loss === null) node = svgEl("g");
      else if (mv.loss <= 0.5) node = svgEl("rect", { x, y: y(0) - 2, width: barW, height: 2 });
      else node = svgEl("path", { d: columnPath(x, y(mv.loss), barW, y(0) - y(mv.loss)) });
      node.setAttribute("fill", mv.counted ? COLOR.counted : COLOR.context);
      node.classList.add("mark");
      svg.append(node);
      const loss = mv.loss === null ? "not analysed" : `${Math.round(mv.loss)} cp lost`;
      marks.push({
        x: m.left + band * (i + 0.5),
        y: mv.loss === null ? y(0) : y(mv.loss),
        node,
        rows: [[`${mv.label} ${mv.san}`, ""], [loss, mv.counted ? "counted" : `not counted: ${mv.why}`],
          ...(mv.best && mv.best !== mv.san ? [[mv.best, "engine's best"]] : []),
          ...(mv.spent !== null && mv.spent !== undefined ? [[`${mv.spent.toFixed(1)} s`, "time"]] : [])],
      });
    });

    // Where the play changed.
    if (change !== null && change >= 0 && change < moves.length) {
      const x = m.left + band * change;
      svg.append(svgEl("line", { x1: x, x2: x, y1: m.top - 6, y2: y(0), stroke: COLOR.ink2, "stroke-width": 1.5, "stroke-dasharray": "6 4" }));
      svg.append(svgEl("text", { x: x + 4, y: m.top + 4, class: "ref" }, `change from move ${moves[change].moveNumber}`));
    }

    // Reference lines, named at their right end; labels pushed apart if they would touch.
    const placed = refs.map((r) => ({ ...r, ly: y(r.value) })).sort((a, b) => a.ly - b.ly);
    for (let i = 1; i < placed.length; i++) placed[i].ly = Math.max(placed[i].ly, placed[i - 1].ly + 26);
    for (const r of placed) {
      svg.append(svgEl("line", { x1: m.left, x2: m.left + pw, y1: y(r.value), y2: y(r.value), stroke: COLOR.ink2, "stroke-width": 1.5, "stroke-dasharray": "6 4" }));
      const t = svgEl("text", { x: m.left + pw + 8, y: r.ly, class: "ref" });
      t.append(svgEl("tspan", { x: m.left + pw + 8, dy: 0 }, r.name), svgEl("tspan", { x: m.left + pw + 8, dy: 13, class: "ref-value" }, `${Math.round(r.value)} cp`));
      svg.append(t);
    }

    const wrap = htmlEl("div", "chart-wrap");
    wrap.append(svg);
    container.append(wrap);
    interactive(wrap, svg, marks, {
      nearest: (px, py) => (px < m.left || px > m.left + pw || py > height ? -1 : Math.min(moves.length - 1, Math.floor((px - m.left) / band))),
    });
  });
}

// ---- time per move, by how hard the move was ----------------------------------------------------

// rows: [{ label, moves: [{ label, san, spent }] }]. Log scale: seconds from 0.5 up.
export function timeChart(container, { rows, title }) {
  container.classList.add("chart");
  responsive(container, (width) => {
    const rowH = 40;
    const m = { left: 168, right: 18, top: 8, bottom: 26 };
    const height = m.top + rows.length * rowH + m.bottom;
    const pw = width - m.left - m.right;
    const all = rows.flatMap((r) => r.moves.map((mv) => mv.spent));
    const lo = 0.5;
    const hi = Math.max(60, ...all);
    const x = (s) => m.left + (Math.log(Math.max(lo, Math.min(hi, s)) / lo) / Math.log(hi / lo)) * pw;

    const svg = svgEl("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", tabindex: 0, "aria-label": title });
    for (const t of [1, 2, 5, 10, 30, 60, 120, 300, 600].filter((v) => v <= hi)) {
      svg.append(svgEl("line", { x1: x(t), x2: x(t), y1: m.top, y2: height - m.bottom, stroke: COLOR.grid, "stroke-width": 1 }));
      svg.append(svgEl("text", { x: x(t), y: height - 8, "text-anchor": "middle", class: "tick" }, t >= 60 ? `${t / 60} min` : `${t} s`));
    }

    const marks = [];
    const JITTER = [0, -7, 7, -3.5, 3.5, -10, 10];
    rows.forEach((row, r) => {
      const cy = m.top + rowH * r + rowH / 2;
      if (r) svg.append(svgEl("line", { x1: 0, x2: width - m.right, y1: m.top + rowH * r, y2: m.top + rowH * r, stroke: COLOR.grid, "stroke-width": 1 }));
      const times = row.moves.map((mv) => mv.spent).sort((a, b) => a - b);
      const med = times.length ? (times.length % 2 ? times[times.length >> 1] : (times[times.length / 2 - 1] + times[times.length / 2]) / 2) : null;
      svg.append(svgEl("text", { x: 0, y: cy - 3, class: "row-label" }, row.label));
      svg.append(svgEl("text", { x: 0, y: cy + 12, class: "tick" },
        times.length ? `${times.length} move${times.length === 1 ? "" : "s"} · median ${med >= 10 ? Math.round(med) : med.toFixed(1)} s` : "none"));
      row.moves.forEach((mv, i) => {
        const cx = x(mv.spent);
        const cyj = cy + JITTER[i % JITTER.length];
        const node = svgEl("circle", { cx, cy: cyj, r: 4, fill: COLOR.counted, stroke: COLOR.surface, "stroke-width": 2, class: "mark" });
        svg.append(node);
        marks.push({ x: cx, y: cyj, node, rows: [[`${mv.spent.toFixed(1)} s`, `${mv.label} ${mv.san}`], [row.label, ""]] });
      });
      if (med !== null) svg.append(svgEl("line", { x1: x(med), x2: x(med), y1: cy - 13, y2: cy + 13, stroke: COLOR.ink, "stroke-width": 2, "stroke-linecap": "round" }));
    });

    const wrap = htmlEl("div", "chart-wrap");
    wrap.append(svg);
    container.append(wrap);
    interactive(wrap, svg, marks, {
      nearest: (px, py) => {
        let best = -1;
        let bestD = 16 * 16; // within 16px, so the hit area is ~32px across
        marks.forEach((mk, i) => {
          const d = (mk.x - px) ** 2 + (mk.y - py) ** 2;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        });
        return best;
      },
    });
  });
}
