/**
 * Which file each new one was moved from, told by their text alone.
 *
 * Git pairs a move on its own once both ends are tracked. In a working tree a
 * plain `mv` leaves a deletion and an untracked file, which it never pairs.
 */

// Git's own threshold for calling two files one that moved.
const ALIKE = 0.5;

/**
 * The old path of each new one that is mostly the same text, as a map from new
 * to old. The likest pair is taken first, and a path is used once. Both sides
 * are maps from path to text.
 */
export function pairedMoves(arrived, left) {
  const old = [...left].map(([path, text]) => ({ path, lines: linesIn(text) }));
  const pairs = [...arrived].flatMap(([to, text]) => {
    const lines = linesIn(text);
    return old.map(({ path, lines: was }) => ({ from: path, to, alike: alikeness(was, lines) })).filter((p) => p.alike >= ALIKE);
  });
  const cameFrom = new Map();
  const used = new Set();
  for (const { from, to } of pairs.sort((a, b) => b.alike - a.alike)) {
    if (used.has(from) || cameFrom.has(to)) continue;
    used.add(from);
    cameFrom.set(to, from);
  }
  return cameFrom;
}

/** Each line of a text and how often it stands there, with the characters they come to. */
function linesIn(text) {
  const counts = new Map();
  for (const line of text.split("\n")) counts.set(line, (counts.get(line) ?? 0) + 1);
  return { counts, size: text.length };
}

/** The share of the larger text that stands in both, by whole lines. */
function alikeness(a, b) {
  // Two empty files have every line in common and say nothing.
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const [line, n] of a.counts) shared += Math.min(n, b.counts.get(line) ?? 0) * (line.length + 1);
  return shared / Math.max(a.size, b.size);
}
