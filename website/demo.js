// The sample game on the landing page: a board that follows the notes as they scroll by, a chart
// of White's moves, and the full game score. The game is in demo-data.js, scored by FishFryer's
// own code. No libraries.
(() => {
  "use strict";
  const D = window.DEMO || (typeof DEMO !== "undefined" ? DEMO : null);
  if (!D) return;
  const P = D.plies;
  const N = P.length;
  const $ = (id) => document.getElementById(id);
  const NS = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };
  const moveName = (p) => `${p.n}${p.c === "w" ? "." : "…"} ${p.san}`;
  const secs = (s) => (s === null || s === undefined ? "–" : s.toFixed(1));
  const clockText = (s) => {
    if (s === null || s === undefined) return "–";
    const m = Math.floor(s / 60), r = s - m * 60;
    return `${m}:${r < 10 ? "0" : ""}${r.toFixed(1)}`;
  };
  const CHOICE = { 1: "engine's first choice", 2: "engine's second choice", 3: "engine's third choice" };
  const MARK = { freeze: "Freeze", shift: "Shift", only: "Only move" };
  let ply = 0;

  // Board. The page already holds the starting picture; this replaces it with squares it can update.
  const board = $("board");
  board.replaceChildren();
  const squares = [];
  for (let r = 7; r >= 0; r--) {
    for (let f = 0; f < 8; f++) {
      const sq = document.createElement("div");
      sq.className = `sq ${(r + f) % 2 ? "l" : "d"}`;
      if (f === 0) sq.insertAdjacentHTML("beforeend", `<span class="co r">${r + 1}</span>`);
      if (r === 0) sq.insertAdjacentHTML("beforeend", `<span class="co f">${"abcdefgh"[f]}</span>`);
      const img = document.createElement("img");
      img.alt = "";
      img.hidden = true;
      sq.appendChild(img);
      board.appendChild(sq);
      squares.push({ name: "abcdefgh"[f] + (r + 1), sq, img, piece: "" });
    }
  }
  function drawBoard() {
    const fen = ply === 0 ? D.startFen : P[ply - 1].fen;
    const cells = [];
    for (const row of fen.split("/")) for (const ch of row) /\d/.test(ch) ? cells.push(...Array(Number(ch)).fill("")) : cells.push(ch);
    const last = ply ? P[ply - 1] : null;
    squares.forEach((s, i) => {
      const ch = cells[i];
      if (ch !== s.piece) {
        s.piece = ch;
        if (ch) {
          s.img.src = `pieces/${ch === ch.toUpperCase() ? "w" : "b"}${ch.toUpperCase()}.svg`;
          s.img.hidden = false;
        } else s.img.hidden = true;
      }
      s.sq.classList.toggle("hl", !!last && (s.name === last.from || s.name === last.to));
    });
    board.setAttribute("aria-label", last ? `Position after ${moveName(last)}` : "Starting position");
  }

  // The line under the board
  function clockAt(color) {
    for (let i = ply - 1; i >= 0; i--) if (P[i].c === color && P[i].clock !== null) return P[i].clock;
    return D.base;
  }
  function drawReadout() {
    const r = $("readout");
    r.replaceChildren();
    const mv = document.createElement("span");
    mv.className = "mv";
    const dt = document.createElement("span");
    dt.className = "dt";
    r.append(mv, " ", dt);
    if (!ply) {
      mv.textContent = "Start";
      dt.textContent = "White to move.";
      return;
    }
    const p = P[ply - 1];
    mv.textContent = moveName(p);
    if (p.c === "b") {
      const m = document.createElement("span");
      m.className = "more";
      m.textContent = ". White to move.";
      dt.append(`${secs(p.spent)}\u00a0s`, m);
      return;
    }
    const more = [];
    if (!p.telling) more.push(p.opening ? "opening, not counted" : "not counted");
    else {
      if (p.loss !== null) more.push(`${p.loss} cp lost`);
      more.push(CHOICE[p.rank] || "not in the engine's top three");
    }
    const m = document.createElement("span");
    m.className = "more";
    m.textContent = ` · ${more.join(" · ")}`;
    dt.append(`${secs(p.spent)}\u00a0s`, m);
    for (const m of p.marks) {
      const s = document.createElement("span");
      s.className = `mk ${m}`;
      s.textContent = MARK[m] || m;
      r.appendChild(s);
    }
  }

  // The chart and the game score need this script, so the page shows them only now.
  $("fig").hidden = false;
  $("scoreH").hidden = false;

  // Chart of White's moves, drawn at the size it is shown so the text stays readable
  const whites = P.map((p, i) => ({ p, ply: i + 1 })).filter((x) => x.p.c === "w");
  const win = D.w.window;
  const chart = $("chart");
  let cursor = null, chartW = 0;
  const H = 200, CPL_T = 26, CPL_B = 92, T_T = 124, T_B = 176, tMax = Math.log10(1 + 150);
  function drawChart() {
    const w = Math.round(chart.getBoundingClientRect().width);
    if (!w || w === chartW) return;
    chartW = w;
    chart.replaceChildren();
    chart.setAttribute("viewBox", `0 0 ${w} ${H}`);
    const bw = w / whites.length;
    const xMid = (k) => (k + 0.5) * bw;
    const barW = Math.max(2, Math.min(10, bw * 0.62));
    if (win) {
      const a = (win.from - 1) * bw, b = win.to * bw;
      svg("rect", { x: a, y: CPL_T - 6, width: b - a, height: T_B - CPL_T + 6, fill: "rgba(52,211,153,0.1)" }, chart);
      svg("line", { x1: a + 0.5, x2: a + 0.5, y1: CPL_T - 6, y2: T_B, stroke: "#34d399", "stroke-width": 1 }, chart);
      svg("text", { x: a + 7, y: CPL_T + 8, style: "fill:#34d399" }, chart).textContent = `Shift, moves ${win.from}–${win.to}`;
    }
    svg("text", { x: 0, y: 13 }, chart).textContent = "Centipawns lost";
    svg("text", { x: 0, y: T_T - 10 }, chart).textContent = "Seconds spent";
    for (const y of [CPL_B, T_B]) svg("line", { x1: 0, x2: w, y1: y + 0.5, y2: y + 0.5, stroke: "rgba(214,232,222,0.16)" }, chart);
    whites.forEach(({ p }, k) => {
      const x = xMid(k) - barW / 2;
      const off = !p.telling;
      if (p.loss !== null && p.loss > 0) {
        const h = Math.max(2, (Math.min(300, p.loss) / 300) * (CPL_B - CPL_T));
        svg("rect", { x, y: CPL_B - h, width: barW, height: h, rx: 1, fill: off ? "#3a4741" : "#c8d0ca" }, chart);
        if (p.marks.includes("only")) svg("circle", { cx: xMid(k), cy: CPL_B - h - 7, r: 3.5, fill: "#e76624" }, chart);
      } else if (p.marks.includes("only")) svg("circle", { cx: xMid(k), cy: CPL_B - 7, r: 3.5, fill: "#e76624" }, chart);
      if (p.spent !== null) {
        const h = Math.max(2, (Math.log10(1 + p.spent) / tMax) * (T_B - T_T));
        const fz = p.marks.includes("freeze");
        svg("rect", { x, y: T_B - h, width: barW, height: h, rx: 1, fill: fz ? "#4c9cf0" : off ? "#3a4741" : "#8d9992" }, chart);
        if (fz) svg("text", { x: xMid(k) + barW / 2 + 5, y: T_B - h + 10, style: "fill:#9cc8f7" }, chart).textContent = `${secs(p.spent)} s`;
      }
    });
    for (const n of [1, 10, 20, 30, 40]) {
      if (n > whites.length) continue;
      svg("text", { x: xMid(n - 1), y: H - 4, "text-anchor": n === 1 ? "start" : "middle" }, chart).textContent = n === 1 ? "Move 1" : n;
    }
    cursor = svg("line", { y1: CPL_T - 8, y2: T_B + 2, stroke: "#eef2ed", "stroke-width": 1.5, opacity: 0.9 }, chart);
    drawCursor();
  }
  function drawCursor() {
    if (!cursor) return;
    const k = ply ? Math.floor((ply - 1) / 2) : -1;
    cursor.setAttribute("visibility", k >= 0 ? "visible" : "hidden");
    const x = (Math.max(0, k) + 0.5) * (chartW / whites.length);
    cursor.setAttribute("x1", x);
    cursor.setAttribute("x2", x);
  }
  function plyFromEvent(e) {
    const r = chart.getBoundingClientRect();
    const k = Math.max(0, Math.min(whites.length - 1, Math.floor(((e.clientX - r.left) / r.width) * whites.length)));
    return whites[k].ply;
  }
  let dragging = false;
  chart.addEventListener("pointerdown", (e) => { dragging = true; chart.setPointerCapture(e.pointerId); go(plyFromEvent(e)); });
  chart.addEventListener("pointermove", (e) => { if (dragging) go(plyFromEvent(e)); });
  chart.addEventListener("pointerup", () => { dragging = false; });
  if ("ResizeObserver" in window) new ResizeObserver(drawChart).observe($("chartBox"));
  else window.addEventListener("resize", drawChart);
  drawChart();

  // The full game score, one button per move
  const score = $("score");
  const buttons = [];
  let pair = null; // a move number and its two moves stay on one line
  P.forEach((p, i) => {
    if (p.c === "w" || !pair) {
      pair = document.createElement("span");
      pair.className = "fm";
      const n = document.createElement("span");
      n.className = "n";
      n.textContent = `${p.n}.`;
      pair.append(n, " ");
      score.append(pair, " ");
    }
    const b = document.createElement("button");
    b.type = "button";
    const cls = [];
    if (p.c === "w") {
      if (p.marks.includes("shift")) cls.push("w-shift");
      if (p.marks.includes("freeze")) cls.push("w-freeze");
      if (p.marks.includes("only")) cls.push("w-only");
    }
    b.className = cls.join(" ");
    const san = document.createElement("span");
    san.className = "san";
    san.textContent = p.san;
    const s = document.createElement("span");
    s.className = "s";
    s.textContent = secs(p.spent);
    b.append(san, s);
    b.setAttribute("aria-label", `${moveName(p)}, ${secs(p.spent)} seconds${p.c === "w" && p.marks.length ? `, ${p.marks.map((m) => MARK[m] || m).join(", ")}` : ""}`);
    b.addEventListener("click", () => go(i + 1));
    buttons[i + 1] = b;
    if (p.c === "w") pair.append(b, " ");
    else pair.append(b);
  });

  function go(i) {
    ply = Math.max(0, Math.min(N, i));
    drawBoard();
    drawReadout();
    drawCursor();
    buttons.forEach((b, k) => b && b.setAttribute("aria-current", String(k === ply)));
    $("clkTop").textContent = clockText(clockAt("b"));
    $("clkBottom").textContent = clockText(clockAt("w"));
  }
  $("prev").addEventListener("click", () => go(ply - 1));
  $("next").addEventListener("click", () => go(ply + 1));
  const stage = $("demo");
  stage.tabIndex = 0;
  stage.addEventListener("keydown", (e) => {
    const keys = { ArrowLeft: -1, ArrowRight: 1 };
    if (e.key in keys) { e.preventDefault(); go(ply + keys[e.key]); }
    else if (e.key === "Home") { e.preventDefault(); go(0); }
    else if (e.key === "End") { e.preventDefault(); go(N); }
  });

  // Each note names a position. When a note reaches the middle of the screen, the board shows it.
  const steps = [...document.querySelectorAll(".step[data-ply]")];
  go(Number(steps[0] ? steps[0].dataset.ply : 0));
  if ("IntersectionObserver" in window) {
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) go(Number(e.target.dataset.ply));
    }, { rootMargin: "-48% 0px -40% 0px" });
    steps.forEach((s) => seen.observe(s));
  }
})();
