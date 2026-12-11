// A plain chess board for replaying finished games: the pieces, the squares of the move just
// played, and coordinates. It has no arrows and no way to mark a move that wasn't played: the
// engine's choice is only ever shown as text, next to the board.

const FILES = "abcdefgh";
const PIECE_NAMES = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };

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

export class Board {
  // orientation: "w" puts White at the bottom.
  constructor(container, { orientation = "w" } = {}) {
    this.container = container;
    this.orientation = orientation;
    this.cells = new Map();
    this.build();
  }

  build() {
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
  }

  flip(orientation) {
    if (orientation === this.orientation) return;
    this.orientation = orientation;
    const last = this.fen;
    this.build();
    if (last) this.show(last, this.last);
  }

  // last: { from, to } of the move just played, or null.
  show(fen, last = null) {
    this.fen = fen;
    this.last = last;
    const next = squaresOf(fen);
    for (const [sq, cell] of this.cells) {
      const want = next[sq] || null;
      if ((this.pieces[sq] || null) !== want) {
        const old = cell.querySelector("img");
        if (old) old.remove();
        if (want) {
          const img = document.createElement("img");
          img.src = `pieces/${want}.svg`;
          img.alt = `${want[0] === "w" ? "white" : "black"} ${PIECE_NAMES[want[1].toLowerCase()]}`;
          img.draggable = false;
          cell.append(img);
        }
      }
      cell.classList.toggle("last", !!last && (sq === last.from || sq === last.to));
    }
    this.pieces = next;
  }
}
