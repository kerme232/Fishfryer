// The move grades (forensics/quality.js) as round badges, shared by the analysis page, the
// player overview and the Replay Theater. A badge is a coloured disc with the grade's mark in
// it: ?! on yellow, ? on red, ?? on deep red. A best move is a small plain green disc. The
// discs are an exception to the house style's small rounded corners.

import { GRADE, GRADES, countText } from "../forensics/quality.js";

function span(className, text = "") {
  const e = document.createElement("span");
  e.className = className;
  if (text) e.textContent = text;
  return e;
}

// The disc alone. Its word is in the label (or in a word beside it), for screen readers.
export function gradeBadge(g, title = "") {
  const b = span(`gb gr-${g}`, GRADE[g].mark);
  b.setAttribute("role", "img");
  b.setAttribute("aria-label", GRADE[g].word);
  if (title) b.title = title;
  return b;
}

// The disc with its word after it: "?? Blunder". A best move gets the disc only, since there
// are many of them; the key says what the green disc means.
export function gradeLabel(g, title = "", { word = g !== "best" } = {}) {
  const l = span(`gl gr-${g}`);
  if (title) l.title = title;
  const b = gradeBadge(g);
  if (word) b.setAttribute("aria-hidden", "true");
  l.append(b);
  if (word) l.append(span("gw", GRADE[g].word));
  return l;
}

// One player's counts, worst first: a disc and "1 blunder" for each grade. A grade nobody
// earned gets a grey disc and dimmer words. short: the disc and the number only (the
// Theater's narrow pane), with the words on hover and for screen readers.
export function gradeCountItems(counts, { short = false } = {}) {
  return GRADES.map((g) => {
    const item = span(`gcount${counts[g] ? "" : " zero"}`);
    const b = gradeBadge(g);
    b.setAttribute("aria-hidden", "true");
    const words = countText(g, counts[g]);
    if (short) {
      item.title = words;
      item.append(b, span("n", String(counts[g])), span("vh", words.replace(/^\d+/, "")));
    } else item.append(b, words);
    return item;
  });
}

// For the Theater's board (ui/board.js): the badge on the square the piece moved to.
export function boardBadge(g) {
  return { kind: g, text: GRADE[g].mark };
}
