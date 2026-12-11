// Small SVG charts for the player overview, in the Replay Theater's colours. No libraries: the
// extension's pages may only run their own code. Each chart draws at its container's width and
// redraws when that changes. Hover a mark, or focus the chart and use the arrow keys, for its
// tooltip. Every chart also gets a table view from the page itself, so nothing needs hovering.

const NS = "http://www.w3.org/2000/svg";
// SVG attributes can't read CSS variables, so the tokens (ui/tokens.css) are written out here.
const COLOR = {
  counted: "#a1a1aa", // --dim: moves that count (telling moves), the main view, so one step brighter than the Theater's track
  context: "#52525b", // --off: moves that don't count; the table view and the tooltip say why
  only: "#e76624", // --only: only one move kept the balance
  shift: "#00a888", // --shift: a sudden lasting improvement
  freeze: "#338ced", // --freeze: a long think
  grid: "#27272a", // --rule
  axis: "#3f3f46", // --edge
  ink: "#e4e4e7", // --text
  halo: "#121214", // --canvas: under a line so it reads over the columns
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

const crisp = (v) => Math.round(v) + 0.5; // a 1px line on a pixel, not across two

// Tooltip, hover guide and keyboard handling shared by both charts.
// marks: [{ x, y, rows: [[value, label]], node }]; guide: [top, bottom] for a vertical guide line.
function interactive(wrap, svg, marks, { nearest, guide = null }) {
  const tip = htmlEl("div", "chart-tip");
  tip.hidden = true;
  tip.setAttribute("aria-live", "polite");
  wrap.append(tip);
  const line = guide ? svgEl("line", { class: "guide", y1: guide[0], y2: guide[1], stroke: COLOR.axis, "stroke-width": 1, visibility: "hidden" }) : null;
  if (line) svg.insertBefore(line, svg.firstChild);
  let current = -1;

  function show(i) {
    if (current >= 0 && marks[current]) marks[current].node.classList.remove("hot");
    current = i;
    const m = marks[i];
    if (!m) return hide();
    m.node.classList.add("hot");
    if (line) {
      line.setAttribute("x1", crisp(m.x));
      line.setAttribute("x2", crisp(m.x));
      line.setAttribute("visibility", "visible");
    }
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
    if (line) line.setAttribute("visibility", "hidden");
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

// What a move was, in words for the tooltip: "only move, found", "SHIFT".
function kindWords(mv) {
  const words = [];
  if ((mv.kinds || []).includes("only")) words.push(mv.found ? "only move, found" : "only move, missed");
  if ((mv.kinds || []).includes("freeze")) words.push("FREEZE");
  if ((mv.kinds || []).includes("shift")) words.push("SHIFT");
  return words.join(" · ");
}

// ---- centipawns lost, move by move ----------------------------------------------------------

// moves: [{ moveNumber, label, san, loss (null = not analysed), counted, why, best, spent,
//          kinds: ["only" | "freeze" | "shift"], found }]
// refs: [{ name, value }] dashed reference lines. shift: { from, to, moveNumber } indexes of the
// first and last move of a sudden lasting improvement, or null.
export function lossChart(container, { moves, refs = [], shift = null, cap = 300, title }) {
  container.classList.add("chart");
  responsive(container, (width) => {
    const height = 220;
    const m = { left: 44, right: refs.length ? 112 : 16, top: 22, bottom: 30 };
    const pw = width - m.left - m.right;
    const ph = height - m.top - m.bottom;
    const y = (v) => m.top + ph - (Math.min(v, cap) / cap) * ph;
    const band = pw / Math.max(1, moves.length);
    const barW = Math.max(1, Math.min(16, band - 2));

    const svg = svgEl("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", tabindex: 0, "aria-label": `${title} Arrow keys step through the moves.` });
    // Grid and y axis.
    for (const v of [0, 100, 200, 300].filter((t) => t <= cap)) {
      svg.append(svgEl("line", { x1: m.left, x2: m.left + pw, y1: crisp(y(v)), y2: crisp(y(v)), stroke: v ? COLOR.grid : COLOR.axis, "stroke-width": 1 }));
      svg.append(svgEl("text", { x: m.left - 8, y: y(v) + 4, "text-anchor": "end", class: "tick" }, v === cap ? `${v}+` : String(v)));
    }
    svg.append(svgEl("text", { x: m.left - 8, y: m.top - 10, "text-anchor": "end", class: "axis" }, "cp lost"));
    // X labels: move numbers, spaced at least ~30px apart.
    const every = [1, 2, 5, 10, 20, 50].find((s) => s * band >= 30) || 100;
    moves.forEach((mv, i) => {
      if (mv.moveNumber % every === 0 || (i === 0 && every === 1)) {
        svg.append(svgEl("text", { x: m.left + band * (i + 0.5), y: height - 12, "text-anchor": "middle", class: "tick" }, String(mv.moveNumber)));
      }
    });
    svg.append(svgEl("text", { x: m.left + pw, y: height - 1, "text-anchor": "end", class: "axis" }, "move"));

    // The SHIFT window, behind the columns.
    if (shift && shift.from >= 0 && shift.to >= shift.from && shift.to < moves.length) {
      const x0 = m.left + band * shift.from;
      const x1 = m.left + band * (shift.to + 1);
      svg.append(svgEl("rect", { class: "band", x: x0, y: m.top, width: x1 - x0, height: ph, fill: COLOR.shift, "fill-opacity": 0.12 }));
      svg.append(svgEl("line", { x1: crisp(x0), x2: crisp(x0), y1: m.top - 4, y2: y(0), stroke: COLOR.shift, "stroke-width": 1, "stroke-dasharray": "3 3" }));
      svg.append(svgEl("text", { x: x0 + 4, y: m.top + 9, class: "axis-note", fill: COLOR.shift }, `SHIFT from move ${shift.moveNumber}`));
    }

    // Columns: square, one per move, coloured by what the move was (only, then shift, then
    // counted, then not counted, as the Theater's track).
    const marks = [];
    moves.forEach((mv, i) => {
      const x = m.left + band * i + (band - barW) / 2;
      const kinds = mv.kinds || [];
      const fill = kinds.includes("only") ? COLOR.only : kinds.includes("shift") ? COLOR.shift : mv.counted ? COLOR.counted : COLOR.context;
      let node;
      if (mv.loss === null) node = svgEl("g");
      else if (mv.loss <= 0.5) node = svgEl("rect", { x, y: y(0) - 2, width: barW, height: 2 });
      else node = svgEl("rect", { x, y: y(mv.loss), width: barW, height: y(0) - y(mv.loss) });
      node.setAttribute("fill", fill);
      node.classList.add("mark");
      svg.append(node);
      if (kinds.includes("only")) {
        svg.append(svgEl("rect", { class: "kmark", x: m.left + band * (i + 0.5) - 3, y: m.top - 12, width: 6, height: 6, fill: mv.found ? COLOR.only : "none", stroke: COLOR.only, "stroke-width": 1 }));
      }
      const loss = mv.loss === null ? "not analysed" : `${Math.round(mv.loss)} cp lost`;
      marks.push({
        x: m.left + band * (i + 0.5),
        y: mv.loss === null ? y(0) : y(mv.loss),
        node,
        rows: [[`${mv.label} ${mv.san}`, kindWords(mv)], [loss, mv.counted ? "counted" : `not counted: ${mv.why}`],
          ...(mv.best && mv.best !== mv.san ? [[mv.best, "engine's best"]] : []),
          ...(mv.spent !== null && mv.spent !== undefined ? [[`${mv.spent.toFixed(1)} s`, "time"]] : [])],
      });
    });

    // Reference lines over a dark halo, named at their right end; labels pushed apart if they would touch.
    const placed = refs.map((r) => ({ ...r, ly: y(r.value) })).sort((a, b) => a.ly - b.ly);
    for (let i = 1; i < placed.length; i++) placed[i].ly = Math.max(placed[i].ly, placed[i - 1].ly + 26);
    for (const r of placed) {
      const ly = crisp(y(r.value));
      svg.append(svgEl("line", { x1: m.left, x2: m.left + pw, y1: ly, y2: ly, stroke: COLOR.halo, "stroke-width": 3 }));
      svg.append(svgEl("line", { x1: m.left, x2: m.left + pw, y1: ly, y2: ly, stroke: COLOR.ink, "stroke-width": 1, "stroke-dasharray": "3 3" }));
      const t = svgEl("text", { x: m.left + pw + 8, y: r.ly, class: "ref" });
      t.append(svgEl("tspan", { x: m.left + pw + 8, dy: 0 }, r.name), svgEl("tspan", { x: m.left + pw + 8, dy: 13, class: "ref-value" }, `${Math.round(r.value)} cp`));
      svg.append(t);
    }

    const wrap = htmlEl("div", "chart-wrap");
    wrap.append(svg);
    container.append(wrap);
    interactive(wrap, svg, marks, {
      nearest: (px, py) => (px < m.left || px > m.left + pw || py > height ? -1 : Math.min(moves.length - 1, Math.floor((px - m.left) / band))),
      guide: [m.top, y(0)],
    });
  });
}

// ---- time per move, by how hard the move was ----------------------------------------------------

// rows: [{ label, only, moves: [{ label, san, spent, freeze }] }]. Log scale: seconds from 0.5 up.
// freezeAt: the seconds a FREEZE starts at (a dashed line, drawn when a move here is one).
// empty: the sentence to show instead when no row has a move.
export function timeChart(container, { rows, title, freezeAt = null, empty = "No moves to show." }) {
  container.classList.add("chart");
  if (!rows.some((r) => r.moves.length)) {
    container.replaceChildren(htmlEl("p", "empty", empty));
    return;
  }
  responsive(container, (width) => {
    const rowH = 40;
    const m = { left: 160, right: 18, top: 8, bottom: 34 };
    const height = m.top + rows.length * rowH + m.bottom;
    const pw = width - m.left - m.right;
    const all = rows.flatMap((r) => r.moves.map((mv) => mv.spent));
    const lo = 0.5;
    const hi = Math.max(60, ...all);
    const x = (s) => m.left + (Math.log(Math.max(lo, Math.min(hi, s)) / lo) / Math.log(hi / lo)) * pw;

    const svg = svgEl("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", tabindex: 0, "aria-label": `${title} Arrow keys step through the moves.` });
    for (const t of [1, 2, 5, 10, 30, 60, 120, 300, 600].filter((v) => v <= hi)) {
      svg.append(svgEl("line", { x1: crisp(x(t)), x2: crisp(x(t)), y1: m.top, y2: height - m.bottom, stroke: COLOR.grid, "stroke-width": 1 }));
      svg.append(svgEl("text", { x: x(t), y: height - m.bottom + 14, "text-anchor": "middle", class: "tick" }, t >= 60 ? `${t / 60} min` : `${t} s`));
    }
    svg.append(svgEl("text", { x: m.left + pw, y: height - 2, "text-anchor": "end", class: "axis" }, "seconds per move · log scale"));
    const freezes = rows.some((r) => r.moves.some((mv) => mv.freeze));
    if (freezes && freezeAt) {
      svg.append(svgEl("line", { x1: crisp(x(freezeAt)), x2: crisp(x(freezeAt)), y1: m.top, y2: height - m.bottom, stroke: COLOR.freeze, "stroke-opacity": 0.6, "stroke-width": 1, "stroke-dasharray": "3 3" }));
    }

    const marks = [];
    const JITTER = [0, -7, 7, -3.5, 3.5, -10, 10];
    rows.forEach((row, r) => {
      const cy = m.top + rowH * r + rowH / 2;
      svg.append(svgEl("line", { x1: 0, x2: width - m.right, y1: crisp(m.top + rowH * (r + 1)), y2: crisp(m.top + rowH * (r + 1)), stroke: COLOR.grid, "stroke-width": 1 }));
      const times = row.moves.map((mv) => mv.spent).sort((a, b) => a - b);
      const med = times.length ? (times.length % 2 ? times[times.length >> 1] : (times[times.length / 2 - 1] + times[times.length / 2]) / 2) : null;
      svg.append(svgEl("text", { x: 0, y: cy - 3, class: "row-label" }, row.label));
      svg.append(svgEl("text", { x: 0, y: cy + 12, class: "tick" },
        times.length ? `${times.length} move${times.length === 1 ? "" : "s"} · median ${med >= 10 ? Math.round(med) : med.toFixed(1)} s` : "no moves of this kind"));
      row.moves.forEach((mv, i) => {
        const cx = x(mv.spent);
        const cyj = cy + JITTER[i % JITTER.length];
        const node = svgEl("circle", { cx, cy: cyj, r: 4, fill: mv.freeze ? COLOR.freeze : row.only ? COLOR.only : COLOR.counted, stroke: COLOR.halo, "stroke-width": 2, class: "mark" });
        svg.append(node);
        marks.push({ x: cx, y: cyj, node, rows: [[`${mv.spent.toFixed(1)} s`, `${mv.label} ${mv.san}`], [row.label, ""], ...(mv.freeze ? [["FREEZE", "a long think for this player"]] : [])] });
      });
      if (med !== null) {
        svg.append(svgEl("line", { x1: x(med), x2: x(med), y1: cy - 12, y2: cy + 12, stroke: COLOR.halo, "stroke-width": 4 }));
        svg.append(svgEl("line", { class: "median", x1: x(med), x2: x(med), y1: cy - 12, y2: cy + 12, stroke: COLOR.ink, "stroke-width": 2 }));
      }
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
