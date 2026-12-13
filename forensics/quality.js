// Move grades, the way most chess sites give them: by how much of the mover's chance of
// winning a move gave away, on the curve in evals.js (winPercent, 0 to 100).
//
//   best         the engine's first choice
//   inaccuracy   5 points or more given away   ?!
//   mistake      10 points or more             ?
//   blunder      15 points or more             ??
//
// These are Lichess's steps (0.1, 0.2 and 0.3 on its −1 to 1 scale). A grade describes the
// move and nothing else: grades don't feed the levels or any other number. Book moves are
// graded too (the book has named traps such as Fool's Mate, and 2. g4 there is still a
// blunder); moves with one legal reply and moves the engine hasn't reached yet are not.

export const STEPS = { inaccuracy: 5, mistake: 10, blunder: 15 };

export const GRADES = ["blunder", "mistake", "inaccuracy", "best"]; // worst first

export const GRADE = {
  blunder: { word: "Blunder", mark: "??", one: "blunder", many: "blunders" },
  mistake: { word: "Mistake", mark: "?", one: "mistake", many: "mistakes" },
  inaccuracy: { word: "Inaccuracy", mark: "?!", one: "inaccuracy", many: "inaccuracies" },
  best: { word: "Best", mark: "", one: "best move", many: "best moves" },
};

export function gradeOf(s) {
  if (!s || s.pending || s.forced) return null;
  if (s.winLoss === null || s.winLoss === undefined) return null;
  if (s.winLoss >= STEPS.blunder) return "blunder";
  if (s.winLoss >= STEPS.mistake) return "mistake";
  if (s.winLoss >= STEPS.inaccuracy) return "inaccuracy";
  return s.rank === 1 ? "best" : null;
}

export function gradeCounts(stats, color) {
  const counts = { blunder: 0, mistake: 0, inaccuracy: 0, best: 0 };
  for (const s of stats) {
    if (s.color !== color) continue;
    const g = gradeOf(s);
    if (g) counts[g]++;
  }
  return counts;
}

// Hover text: why a move got its grade.
export function gradeWhy(s, g = gradeOf(s)) {
  if (!g) return "";
  if (g === "best") return "Best: the engine's first choice";
  const lost = Math.round(s.winLoss);
  return `${GRADE[g].word}: gave away ${lost} points of winning chance out of 100 (${STEPS[g]} or more)`;
}

// "1 blunder", "2 mistakes", "0 inaccuracies", "14 best moves"
export function countText(grade, n) {
  return `${n} ${n === 1 ? GRADE[grade].one : GRADE[grade].many}`;
}

// The bad grades in one line, worst first: "1 blunder, 2 mistakes, 3 inaccuracies".
export function gradeSummary(counts) {
  const bad = GRADES.filter((g) => g !== "best" && counts[g]).map((g) => countText(g, counts[g]));
  return bad.length ? bad.join(", ") : "No inaccuracies, mistakes or blunders";
}
