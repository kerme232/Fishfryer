// The landing page's interactive sample: a small, read-only copy of FishFryer's Replay Theater,
// driven by demo-data.js (a made-up game scored by FishFryer's own code). No libraries.
(() => {
  "use strict";
  const D = window.DEMO || (typeof DEMO !== "undefined" ? DEMO : null);
  if (!D) return;
  const P = D.plies;
  const N = P.length;
  const W = D.w;
  const $ = (id) => document.getElementById(id);
  const NS = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };
  const MINUS = "−";
  const signed = (v, digits = 2) => `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v).toFixed(digits)}`;
  const evalText = (ev) => (ev === null || ev === undefined ? "–" : Math.abs(ev) >= 10000 ? (ev > 0 ? "+M" : `${MINUS}M`) : signed(ev / 100));
  const secs = (s) => (s === null || s === undefined ? "–" : `${s.toFixed(1)}s`);
  const clockText = (s) => {
    if (s === null || s === undefined) return "–";
    const m = Math.floor(s / 60), r = s - m * 60;
    return `${m}:${r < 10 ? "0" : ""}${r.toFixed(1)}`;
  };
  const LEVEL = { typical: ["TYPICAL", "typical"], unusual: ["UNUSUAL", "unusual"], "very-unusual": ["V.UNUSUAL", "vunusual"], "not-enough": ["FEW MOVES", ""], "no-rating": ["NO RATING", ""] };
  const win = W.window;
  const freezeIdx = P.findIndex((p) => p.c === "w" && p.marks.includes("freeze"));
  let ply = 0;
  let timer = null;

  // ---- players ----
  $("nameTop").textContent = D.black.name;
  $("ratingTop").textContent = D.black.rating;
  $("nameBottom").textContent = D.white.name;
  $("ratingBottom").textContent = D.white.rating;

  // ---- tiles (whole-game figures for the subject, White) ----
  const after = freezeIdx >= 0 ? P.filter((p, i) => i > freezeIdx && p.c === "w").slice(0, 6) : [];
  const afterAvg = after.length ? after.reduce((a, p) => a + p.spent, 0) / after.length : null;
  const lvl = LEVEL[W.level] || [W.level.toUpperCase(), ""];
  const tiles = [
    ["Window CPL", win ? `${Math.round(win.after)} cp` : "–",
      win ? `moves ${win.from}–${win.to} · was ${Math.round(win.before)} cp before` : "no shift found"],
    ["Estimated IPR", W.ipr.narrow ? W.ipr.value : "–",
      W.ipr.narrow ? W.ipr.range : `1 game fits ${W.ipr.range}: too wide to show`],
    ["Clock rhythm", W.freeze && afterAvg ? `${W.freeze.spent.toFixed(1)}s → ${afterAvg.toFixed(1)}s` : "–",
      `${W.freeze ? `FREEZE at move ${W.freeze.n}, then the next ${after.length} moves` : ""}${W.variety ? ` · ${W.variety.bits.toFixed(2)} bits` : ""}`],
    ["Level", null, win ? `SHIFT moves ${win.from}–${win.to} · p = ${win.p.toFixed(3)}` : ""],
  ];
  const dl = $("tiles");
  for (const [label, value, sub] of tiles) {
    const div = document.createElement("div");
    div.className = "tile";
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    if (value === null) {
      const tag = document.createElement("span");
      tag.className = `tag ${lvl[1]}`;
      tag.textContent = lvl[0];
      dd.append(tag, ` z ${W.zText}`);
      dd.title = `Whole game: ${W.moves} telling moves, ${W.zText} standard deviations from typical for a ${D.white.rating} (about ${W.rarity} ordinary players score this high). The shift below is what the average hides.`;
    } else dd.textContent = value;
    const s = document.createElement("span");
    s.className = "sub";
    s.textContent = sub;
    dd.appendChild(s);
    div.append(dt, dd);
    dl.appendChild(div);
  }
  if (win && W.pre && W.post) {
    $("caption").textContent = `A made-up ${D.timeClass} game. The moves were played by Stockfish with human-like mistakes until move ${win.from - 1}, then a ${W.freeze ? W.freeze.spent.toFixed(1) + "-second" : "long"} think, then engine-perfect play. The whole game still averages out as ${lvl[0].toLowerCase()} (z ${W.zText}), but the change-point test finds moves ${win.from}–${win.to}: ${Math.round(W.pre.cpl)} cp lost per move before, ${Math.round(W.post.cpl)} after. Every number shown is FishFryer's own output for this game.`;
  }

  // ---- board ----
  const board = $("board");
  const squares = [];
  for (let r = 7; r >= 0; r--) {
    for (let f = 0; f < 8; f++) {
      const sq = document.createElement("div");
      sq.className = `sq ${(r + f) % 2 ? "l" : "d"}`;
      const name = "abcdefgh"[f] + (r + 1);
      if (r === 0) sq.insertAdjacentHTML("beforeend", `<span class="co f">${"abcdefgh"[f]}</span>`);
      if (f === 0) sq.insertAdjacentHTML("beforeend", `<span class="co r">${r + 1}</span>`);
      const img = document.createElement("img");
      img.alt = "";
      img.hidden = true;
      sq.appendChild(img);
      board.appendChild(sq);
      squares.push({ name, sq, img, piece: "" });
    }
  }
  const NAMES = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
  function drawBoard() {
    const fen = ply === 0 ? D.startFen : P[ply - 1].fen;
    const cells = [];
    for (const row of fen.split("/")) for (const ch of row) /\d/.test(ch) ? cells.push(...Array(Number(ch)).fill("")) : cells.push(ch);
    const last = ply ? P[ply - 1] : null;
    const pieces = [];
    squares.forEach((s, i) => {
      const ch = cells[i];
      if (ch !== s.piece) {
        s.piece = ch;
        if (ch) {
          const color = ch === ch.toUpperCase() ? "w" : "b";
          s.img.src = `pieces/${color}${ch.toUpperCase()}.svg`;
          s.img.hidden = false;
        } else s.img.hidden = true;
      }
      if (ch) pieces.push(`${ch === ch.toUpperCase() ? "white" : "black"} ${NAMES[ch.toLowerCase()]} on ${s.name}`);
      s.sq.classList.toggle("hl", !!last && (s.name === last.from || s.name === last.to));
    });
    board.setAttribute("aria-label", last ? `Position after ${last.n}${last.c === "w" ? "." : "…"} ${last.san}` : "Starting position");
  }

  // ---- clocks, readout ----
  function clockAt(color) {
    for (let i = ply - 1; i >= 0; i--) if (P[i].c === color && P[i].clock !== null) return P[i].clock;
    return D.base;
  }
  function drawReadout() {
    const r = $("readout");
    r.replaceChildren();
    const add = (label, value) => {
      const span = document.createElement("span");
      if (label) span.append(`${label} `);
      const b = document.createElement("b");
      b.textContent = value;
      span.appendChild(b);
      r.appendChild(span);
    };
    if (!ply) {
      r.append("Start position · press Play, or Jump to spike");
      return;
    }
    const p = P[ply - 1];
    add("", `${p.n}${p.c === "w" ? "." : "…"} ${p.san}`);
    add("EVAL", evalText(p.ev));
    add("BEST", p.best || "–");
    add("RANK", p.rank ? `#${p.rank}` : "–");
    add("CPL", p.loss === null ? "–" : String(p.loss));
    add("Δ1→2", p.gap === null ? "–" : String(p.gap));
    add("TIME", secs(p.spent));
    for (const m of p.marks) {
      const tag = document.createElement("span");
      tag.className = `tag ${m}`;
      tag.textContent = m.toUpperCase();
      r.appendChild(tag);
    }
    if (!p.telling) {
      const s = document.createElement("span");
      s.textContent = p.opening ? "not counted: opening" : "not counted";
      r.appendChild(s);
    }
  }

  // ---- chart ----
  const chart = $("chart");
  const X0 = 36, X1 = 634, CW = (X1 - X0) / N;
  const xOf = (i) => X0 + (i + 0.5) * CW; // centre of ply index i (0-based)
  const CPL_TOP = 10, CPL_BOT = 66, T_TOP = 84, T_BOT = 140;
  svg("text", { x: 2, y: CPL_TOP + 7 }, chart).textContent = "CPL";
  svg("text", { x: 2, y: CPL_BOT }, chart).textContent = "0";
  svg("text", { x: 2, y: T_TOP + 7 }, chart).textContent = "TIME";
  svg("text", { x: 2, y: T_BOT }, chart).textContent = "log";
  if (win) {
    const a = X0 + (win.fromPly - 1) * CW, b = X0 + win.toPly * CW;
    svg("rect", { x: a, y: CPL_TOP - 6, width: b - a, height: T_BOT - CPL_TOP + 8, fill: "rgba(0,168,136,0.11)" }, chart);
    svg("line", { x1: a, x2: a, y1: CPL_TOP - 6, y2: T_BOT + 2, stroke: "#00a888", "stroke-width": 1 }, chart);
    svg("text", { x: a + 4, y: CPL_TOP + 1, style: "fill:#5eead4" }, chart).textContent = `SHIFT ${win.from}–${win.to}`;
  }
  for (const y of [CPL_BOT, T_BOT]) svg("line", { x1: X0, x2: X1, y1: y + 0.5, y2: y + 0.5, stroke: "rgba(255,255,255,0.1)" }, chart);
  const tMax = Math.log10(1 + 150);
  P.forEach((p, i) => {
    const w = Math.max(1.5, CW - 1.5);
    const subject = p.c === "w";
    if (p.loss !== null && p.loss > 0) {
      const h = Math.max(1.5, (Math.min(300, p.loss) / 300) * (CPL_BOT - CPL_TOP));
      svg("rect", { x: xOf(i) - w / 2, y: CPL_BOT - h, width: w, height: h, fill: subject ? "#d4d4d8" : "#52525b" }, chart);
    }
    if (p.marks.includes("only")) svg("rect", { x: xOf(i) - 3, y: CPL_TOP - 3, width: 6, height: 6, fill: "#e76624" }, chart);
    if (p.spent !== null) {
      const h = Math.max(1, (Math.log10(1 + p.spent) / tMax) * (T_BOT - T_TOP));
      const fill = p.marks.includes("freeze") ? "#338ced" : subject ? "#a1a1aa" : "#3f3f46";
      svg("rect", { x: xOf(i) - w / 2, y: T_BOT - h, width: w, height: h, fill }, chart);
    }
  });
  if (freezeIdx >= 0) svg("text", { x: xOf(freezeIdx) + 5, y: T_TOP + 7, style: "fill:#93c5fd" }, chart).textContent = `${P[freezeIdx].spent.toFixed(1)}s`;
  const cursor = svg("line", { y1: 2, y2: T_BOT + 4, stroke: "#fafafa", "stroke-width": 1, opacity: 0.85 }, chart);
  function drawCursor() {
    const x = ply ? xOf(ply - 1) : X0;
    cursor.setAttribute("x1", x);
    cursor.setAttribute("x2", x);
  }
  function plyFromEvent(e) {
    const r = chart.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 640;
    return Math.max(0, Math.min(N, Math.floor((x - X0) / CW) + 1));
  }
  let dragging = false;
  chart.addEventListener("pointerdown", (e) => { dragging = true; chart.setPointerCapture(e.pointerId); go(plyFromEvent(e)); });
  chart.addEventListener("pointermove", (e) => { if (dragging) go(plyFromEvent(e)); });
  chart.addEventListener("pointerup", () => { dragging = false; });

  // ---- move list ----
  const rows = $("moveRows");
  const buttons = [];
  for (let i = 0; i < N; i += 2) {
    const tr = document.createElement("tr");
    const n = document.createElement("td");
    n.className = "n";
    n.textContent = P[i].n;
    tr.appendChild(n);
    for (const j of [i, i + 1]) {
      const td = document.createElement("td");
      const p = P[j];
      if (p) {
        const b = document.createElement("button");
        b.type = "button";
        const inWin = win && p.c === "w" && j + 1 >= win.fromPly && j + 1 <= win.toPly;
        b.className = [inWin ? "inwin" : "", p.marks.includes("freeze") ? "m-freeze" : p.marks.includes("only") ? "m-only" : "", p.loss >= 100 ? "bad" : ""].filter(Boolean).join(" ");
        b.innerHTML = `<span class="s"></span><span class="t"></span>`;
        b.firstChild.textContent = p.san;
        b.lastChild.textContent = secs(p.spent);
        b.setAttribute("aria-label", `${p.n}${p.c === "w" ? "." : "…"} ${p.san}, ${secs(p.spent)}${p.marks.length ? `, ${p.marks.join(" ")}` : ""}`);
        b.addEventListener("click", () => { stop(); go(j + 1); });
        buttons[j + 1] = b;
        td.appendChild(b);
      }
      tr.appendChild(td);
    }
    rows.appendChild(tr);
  }
  const list = $("moves");
  function drawList() {
    buttons.forEach((b, k) => b && b.setAttribute("aria-current", String(k === ply)));
    const b = buttons[ply];
    if (!b) return;
    const lr = list.getBoundingClientRect(), br = b.getBoundingClientRect();
    const head = 31; // the sticky column header
    if (br.top < lr.top + head) list.scrollTop += br.top - lr.top - head;
    else if (br.bottom > lr.bottom) list.scrollTop += br.bottom - lr.bottom + 2;
  }

  // ---- navigation ----
  function go(i) {
    ply = Math.max(0, Math.min(N, i));
    drawBoard();
    drawReadout();
    drawCursor();
    drawList();
    $("clkTop").textContent = clockText(clockAt("b"));
    $("clkBottom").textContent = clockText(clockAt("w"));
    $("plyText").textContent = `ply ${ply}/${N}`;
    $("plyTop").textContent = ply ? `move ${P[ply - 1].n}` : "start";
  }
  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
    $("play").textContent = "▶ Play";
  }
  function tick() {
    if (ply >= N) return stop();
    go(ply + 1);
    const p = P[ply - 1];
    timer = setTimeout(tick, p.marks.length ? 1300 : 600);
  }
  $("play").addEventListener("click", () => {
    if (timer) return stop();
    if (ply >= N) go(0);
    $("play").textContent = "❚❚ Pause";
    tick();
  });
  $("prev").addEventListener("click", () => { stop(); go(ply - 1); });
  $("next").addEventListener("click", () => { stop(); go(ply + 1); });
  $("spike").addEventListener("click", () => { stop(); go(freezeIdx >= 0 ? freezeIdx + 1 : win ? win.fromPly : 0); });
  if (freezeIdx < 0 && !win) $("spike").hidden = true;
  $("demo").addEventListener("keydown", (e) => {
    const keys = { ArrowLeft: -1, ArrowRight: 1 };
    if (e.key in keys) { e.preventDefault(); stop(); go(ply + keys[e.key]); }
    else if (e.key === "Home") { e.preventDefault(); stop(); go(0); }
    else if (e.key === "End") { e.preventDefault(); stop(); go(N); }
  });
  $("demo").tabIndex = 0;

  // ---- the small diagrams in "How it works", from the same game ----
  const subj = P.filter((p) => p.c === "w" && p.telling && p.loss !== null);
  const cz = document.getElementById("cusumViz");
  if (cz && subj.length > 4) {
    const xs = subj.map((p) => Math.min(300, p.loss));
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    let s = 0;
    const S = xs.map((x) => (s += x - mean));
    const lo = Math.min(0, ...S), hi = Math.max(0, ...S), k = xs.length;
    const bw = 300 / k;
    xs.forEach((x, i) => svg("rect", { x: i * bw + 1, y: 76 - (x / 300) * 30, width: Math.max(1, bw - 2), height: (x / 300) * 30 + 0.5, fill: "#3f3f46" }, cz));
    const y = (v) => 6 + ((hi - v) / (hi - lo || 1)) * 38;
    svg("polyline", { points: S.map((v, i) => `${(i + 0.5) * bw},${y(v)}`).join(" "), fill: "none", stroke: "#d4d4d8", "stroke-width": 1.5 }, cz);
    const cut = S.indexOf(hi);
    svg("line", { x1: (cut + 0.5) * bw, x2: (cut + 0.5) * bw, y1: 2, y2: 78, stroke: "#00a888", "stroke-dasharray": "3 3" }, cz);
    svg("text", { x: Math.min(214, (cut + 0.5) * bw + 5), y: 10, style: "fill:#5eead4" }, cz).textContent = `cut: move ${subj[cut + 1] ? subj[cut + 1].n : subj[cut].n}`;
  }
  const cl = document.getElementById("clockViz");
  if (cl) {
    const ws = P.filter((p) => p.c === "w" && p.spent !== null && !p.opening);
    const bw = 300 / ws.length, max = Math.log10(1 + 150);
    ws.forEach((p, i) => {
      const h = Math.max(1, (Math.log10(1 + p.spent) / max) * 66);
      const fz = p.marks.includes("freeze");
      svg("rect", { x: i * bw + 1, y: 76 - h, width: Math.max(1, bw - 2), height: h, fill: fz ? "#338ced" : "#52525b" }, cl);
      if (fz) svg("text", { x: Math.min(230, i * bw + bw + 3), y: 14, style: "fill:#93c5fd" }, cl).textContent = `FREEZE ${p.spent.toFixed(1)}s`;
    });
  }

  go(0);
})();
