// Opening book: positions from Lichess's list of named openings (CC0). Moves that stay
// inside it are known theory, so they say nothing about engine use and are left out of
// every statistic. A game leaves the book at its first move into an unnamed position.

// A position without move counters or en passant: board, side to move, castling.
export function positionKey(fen) {
  return hash(fen.split(" ").slice(0, 3).join(" "));
}

// cyrb53: a fast 53-bit string hash, written in base 36.
function hash(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

let book = null;
// Loading the list takes a moment the first time; pages can start it early.
export async function load() {
  if (!book) {
    const { BOOK_KEYS, BOOK_NAMES } = await import("./book-data.js");
    const names = new Map(BOOK_NAMES.split("\n").map((row) => row.split("\t")));
    book = { keys: new Set(BOOK_KEYS.split(" ")), names };
  }
  return book;
}

// How many plies from the start are book, and the name of the deepest named position.
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export async function bookInfo(game) {
  if (game.startFen !== START) return { plies: 0, opening: "" }; // set-up positions have no book
  const { keys, names } = await load();
  let plies = 0;
  let opening = "";
  for (const ply of game.plies) {
    const key = positionKey(ply.fenAfter);
    if (!keys.has(key)) break;
    plies++;
    if (names.has(key)) opening = names.get(key);
  }
  return { plies, opening };
}
