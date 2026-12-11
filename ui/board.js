// A plain chess board for replaying finished games: the pieces, the squares of the move just
// played, a king in check, the result at the end, and coordinates. It has no arrows and no way
// to mark a move that wasn't played: the engine's choice is only ever shown as text, next to
// the board.
//
// Moves slide. show() compares the new position with the one on the board and pairs each
// piece that left a square with a piece of the same kind that arrived, nearest first (the
// move played goes first, so a promoting pawn slides and becomes its new piece). Those slide;
// pieces that were taken fade out where they stood as the capturing piece lands; pieces that
// appear from nowhere (stepping back over a capture) fade in. A jump of many moves slides
// everything that moved. Nothing moves for people who ask for reduced motion.

const FILES = "abcdefgh";
const PIECE_NAMES = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
export const SLIDE_MS = 170; // one move
export const JUMP_MS = 240; // several moves at once
const EASE = "cubic-bezier(.22, .75, .3, 1)"; // quick start, gentle landing
const FADE_MS = 150;

// FEN -> { "e4": "wP", ... }
export function squaresOf(fen) {
  const out = {};
  const rows = String(fen).split(" ")[0].split("/");
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else {
        out[`${FILES[f]}${8 - r}`] = `${ch === ch.toUpperCase() ? "w" : "b"}${ch.toUpperCase()}`;
        f++;
      }
    }
  });
  return out;
}

const coords = (sq) => [FILES.indexOf(sq[0]), Number(sq[1])];
const distance = (a, b) => {
  const [fa, ra] = coords(a);
  const [fb, rb] = coords(b);
  return (fa - fb) ** 2 + (ra - rb) ** 2;
};

// Which piece that left a square went where: [[from, to], …]. move: { from, to } of the move
// played (or undone), paired first even when the piece changes (a promotion).
export function pairMoves(before, after, move = null) {
  const gone = Object.keys(before).filter((sq) => before[sq] !== after[sq]);
  const came = Object.keys(after).filter((sq) => after[sq] !== before[sq]);
  const pairs = [];
  const usedFrom = new Set();
  const usedTo = new Set();
  if (move && gone.includes(move.from) && came.includes(move.to) && before[move.from][0] === after[move.to][0]) {
    pairs.push([move.from, move.to]);
    usedFrom.add(move.from);
    usedTo.add(move.to);
  }
  const options = [];
  for (const g of gone) for (const c of came) if (before[g] === after[c] && !usedFrom.has(g) && !usedTo.has(c)) options.push([distance(g, c), g, c]);
  options.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]));
  for (const [, g, c] of options) {
    if (usedFrom.has(g) || usedTo.has(c)) continue;
    pairs.push([g, c]);
    usedFrom.add(g);
    usedTo.add(c);
  }
  return { pairs, taken: gone.filter((sq) => !usedFrom.has(sq)), added: came.filter((sq) => !usedTo.has(sq)) };
}

const stillPlease = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Board {
  // orientation: "w" puts White at the bottom.
  constructor(container, { orientation = "w" } = {}) {
    this.container = container;
    this.orientation = orientation;
    this.cells = new Map();
    this.anims = [];
    this.ghosts = [];
    this.build();
  }

  build() {
    this.settle();
    const grid = document.createElement("div");
    grid.className = "board-grid";
    this.cells.clear();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const file = this.orientation === "w" ? f : 7 - f;
        const rank = this.orientation === "w" ? 8 - r : r + 1;
        const sq = `${FILES[file]}${rank}`;
        const cell = document.createElement("div");
        cell.className = `sq ${(file + rank) % 2 ? "dark" : "light"}`; // file counts from 0, rank from 1: a1 is dark
        cell.dataset.sq = sq;
        if (f === 0) cell.append(Object.assign(document.createElement("span"), { className: "coord rank", textContent: String(rank) }));
        if (r === 7) cell.append(Object.assign(document.createElement("span"), { className: "coord file", textContent: FILES[file] }));
        grid.append(cell);
        this.cells.set(sq, cell);
      }
    }
    this.container.replaceChildren(grid);
    this.pieces = {};
    this.imgs = new Map();
  }

  flip(orientation) {
    if (orientation === this.orientation) return;
    this.orientation = orientation;
    const { fen, last, extras } = this;
    this.build();
    if (fen) this.show(fen, last, extras);
  }

  // Ends every slide and fade at once: their pieces are where they belong.
  settle() {
    for (const a of this.anims) a.finish();
    this.anims = [];
    for (const g of this.ghosts) g.remove();
    this.ghosts = [];
  }

  piece(code) {
    const img = document.createElement("img");
    this.dress(img, code);
    img.draggable = false;
    return img;
  }

  dress(img, code) {
    img.src = `pieces/${code}.svg`;
    img.alt = `${code[0] === "w" ? "white" : "black"} ${PIECE_NAMES[code[1].toLowerCase()]}`;
    img.dataset.piece = code;
  }

  // last: { from, to } of the move just played, or null.
  // animate: slide from the position on the board. move: { from, to } of the move that leads
  // here (for a step back: the move undone, from its arrival square to its start).
  // check: "check" or "mate" for the side to move's king. result: { w: "1", b: "0" } at the
  // end of the game, with a title saying how it ended.
  show(fen, last = null, { animate = false, move = null, duration = SLIDE_MS, check = null, result = null } = {}) {
    this.settle();
    this.fen = fen;
    this.last = last;
    this.extras = { check, result };
    const next = squaresOf(fen);
    const moving = animate && !stillPlease();
    const { pairs, taken, added } = pairMoves(this.pieces, next, move);

    // Every square's position before anything changes (the grid itself never moves).
    const rect = new Map();
    if (moving) for (const sq of [...pairs.flat(), ...taken]) rect.set(sq, this.cells.get(sq).getBoundingClientRect());

    // Lift every piece that leaves its square, then put the movers down where they arrive.
    const lifted = new Map();
    for (const sq of [...pairs.map((p) => p[0]), ...taken]) {
      const img = this.imgs.get(sq);
      if (!img) continue;
      img.remove();
      this.imgs.delete(sq);
      lifted.set(sq, img);
    }
    for (const [from, to] of pairs) {
      const img = lifted.get(from) || this.piece(next[to]);
      lifted.delete(from);
      if (img.dataset.piece !== next[to]) this.dress(img, next[to]);
      this.cells.get(to).append(img);
      this.imgs.set(to, img);
      if (moving) {
        const a = rect.get(from);
        const b = rect.get(to);
        img.classList.add("moving");
        const anim = img.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: "translate(0, 0)" }], { duration, easing: EASE });
        anim.onfinish = anim.oncancel = () => img.classList.remove("moving");
        this.anims.push(anim);
      }
    }
    for (const sq of added) {
      const img = this.piece(next[sq]);
      this.cells.get(sq).append(img);
      this.imgs.set(sq, img);
      if (moving) this.anims.push(img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, delay: duration * 0.4, easing: "ease-out", fill: "backwards" }));
    }
    // Taken pieces fade where they stood, under whatever lands there.
    for (const [sq, img] of lifted) {
      if (!moving) continue;
      const cell = this.cells.get(sq);
      img.classList.add("ghost");
      cell.insertBefore(img, cell.querySelector("img"));
      this.ghosts.push(img);
      const anim = img.animate([{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(.72)" }], { duration: FADE_MS, delay: duration * 0.55, easing: "ease-in", fill: "forwards" });
      anim.onfinish = () => img.remove();
      this.anims.push(anim);
    }
    this.pieces = next;

    // Squares: the move just played, a king in check, the result.
    const toMove = String(fen).split(" ")[1] === "b" ? "b" : "w";
    const kings = { w: null, b: null };
    for (const [sq, code] of Object.entries(next)) if (code[1] === "K") kings[code[0]] = sq;
    for (const [sq, cell] of this.cells) {
      cell.classList.toggle("last", !!last && (sq === last.from || sq === last.to));
      cell.classList.toggle("check", !!check && sq === kings[toMove]);
      cell.classList.toggle("mate", check === "mate" && sq === kings[toMove]);
      const mark = cell.querySelector(".mark");
      if (mark) mark.remove();
    }
    if (result) {
      for (const color of ["w", "b"]) {
        const sq = kings[color];
        if (!sq || !result[color]) continue;
        const text = result[color];
        const kind = text === "1" ? "win" : text === "0" ? "loss" : "draw";
        this.cells.get(sq).append(Object.assign(document.createElement("span"), { className: `mark ${kind}`, textContent: text, title: result.title || "" }));
      }
    }
  }
}
