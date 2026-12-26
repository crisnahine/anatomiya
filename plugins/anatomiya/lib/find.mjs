/**
 * The query side of the code index: how `find` splits the words it is asked,
 * weighs each, and ranks the definitions an index lists. Apart from
 * `code-index.mjs`, which builds and writes the index with the scan's imports,
 * so the Stop hook can ask it without loading those.
 */
import { printableOnly } from "./encode.mjs";
import { byCode } from "./paths.mjs";
import { stemWords } from "./stems.mjs";

/**
 * How `find` weighs a match: a word in the name, the class, the doc sentence or the path; how much the
 * files importing a definition add, as `1 + reach * log2(1 + importers)`; what a match in a test is
 * worth; and how many hits it prints. Six, because twelve hits and one call per idea cost a subagent's
 * search more tokens than no index at all, and six and three calls a third less (A124).
 * `scripts/find-replay.mjs` scores a set against the recorded queries (H60).
 */
export const RANKING = Object.freeze({ name: 3, container: 2, doc: 1, path: 1, reach: 0.15, test: 0.5, shown: 6 });

// One word to a search however it ends: `urls` finds `compareUrl`, `indentation` finds `indent`.
const SUFFIXES = ["ations", "ation", "ings", "ing", "ers", "er", "ed", "es", "e", "s"];
function foldOnce(word) {
  // `properties` and `retried` are `property` and `retry`; a word ending in y keeps it, so `factory` is no `factor`.
  if (/[^aeiou]ie[sd]$/.test(word) && word.length >= 5) return `${word.slice(0, -3)}y`;
  for (const suffix of SUFFIXES) if (word.endsWith(suffix) && word.length - suffix.length >= 3 && !word.endsWith("ss")) return word.slice(0, -suffix.length);
  return word;
}
// Twice, so a word and its plural meet whichever ending each took: `statuses` and `status` both fold to `statu`.
const fold = (word) => foldOnce(foldOnce(word));
const wordsOf = (text) => (text ? stemWords(text.replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/ /g, "_")).map(fold) : []);
const runTogether = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
// What a C name says in shorthand, by the functions of the standard's own <string.h> and <stdlib.h>, run together in
// `strscpy` and apart in `jv_mem_alloc`. A closed list, since any other short form is one repository's guess.
const HELD = { str: "string", wcs: "string", mem: "memory" };
const DONE = { cpy: "copy", cat: "concatenate", cmp: "compare", chr: "character", dup: "duplicate", len: "length", spn: "span", tok: "token", alloc: "allocate", malloc: "allocate", calloc: "allocate", realloc: "allocate" };
const SHORTHAND = new RegExp(`^(${Object.keys(HELD).join("|")})(?:n?case|[nlsrz])?(${Object.keys(DONE).join("|")})$`);
const SHORT_FOR = new Map();
for (const [short, long] of Object.entries({ ...HELD, ...DONE })) SHORT_FOR.set(fold(long), [...(SHORT_FOR.get(fold(long)) ?? []), short]);

/** The words a name's shorthand stands for. `mem` alone is what ML and Lisp ask of a set, so what is held counts beside what is done to it. */
function spelledOut(name) {
  const pieces = stemWords(name).flatMap((word) => SHORTHAND.exec(word)?.slice(1) ?? [word]);
  if (!pieces.some((piece) => Object.hasOwn(DONE, piece))) return [];
  return pieces.flatMap((piece) => (Object.hasOwn(DONE, piece) ? [fold(DONE[piece])] : Object.hasOwn(HELD, piece) ? [fold(HELD[piece])] : []));
}

// A name is also its words run together, which is how a person types one: `unindent` finds `unIndent`.
const nameWords = (name, short) => [...wordsOf(name), fold(runTogether(name)), ...(short ? spelledOut(name) : [])];

/** What a name may hold of the asked words in shorthand, as a pattern, or null where no shorthand stands for any: most queries, which then pay nothing for it. */
function shorthandFor(asked) {
  const shorts = asked.flatMap((word) => SHORT_FOR.get(word) ?? []);
  return shorts.length ? new RegExp(shorts.join("|"), "i") : null;
}
const pathTerms = (rel) => wordsOf(rel.replace(/\.[^/.]+$/, "").replace(/\//g, " "));

// Words a sentence carries and no name means: in a doc they match nearly everything. Folded as a query word is.
const FILLER = new Set(["the", "an", "and", "or", "of", "to", "in", "on", "for", "with", "by", "from", "at", "as", "is", "it", "this", "that", "its", "into"].map(fold));

/** The query's words, split as a name is, so `compareUrls`, `compare urls` and `compare_urls` ask the same words; a letter alone or a filler word asks nothing. */
export const queryWords = (words) => [...new Set(words.flatMap(wordsOf).filter((word) => !/^\p{L}$/u.test(word) && !FILLER.has(word)))];

/**
 * Each asked word's weight: the rarer it is among the definitions, by every place a
 * match is scored, the more it says. A session asks in a sentence's words, and
 * unweighed, `new` or `id` in a hundred names buries `uuid` in one, and `the` in
 * every doc outweighs both. `holding` is the definitions that hold one, so ranking
 * reads no other a second time.
 */
function weightsOf(index, asked, deadline) {
  const seen = new Map([...asked].map((w) => [w, 0]));
  const holding = new Set();
  const shorthand = shorthandFor(asked);
  let total = 0;
  for (const [, , symbols] of index.files) {
    for (const symbol of symbols) {
      const [name, , , container, , doc] = symbol;
      if (performance.now() > deadline) return null;
      total++;
      const short = shorthand?.test(name) === true;
      if (!short && !mayHold(`${name} ${container ?? ""} ${doc ?? ""}`, asked)) continue;
      for (const w of new Set([...nameWords(name, short), ...wordsOf(container), ...wordsOf(doc)])) {
        if (!seen.has(w)) continue;
        seen.set(w, seen.get(w) + 1);
        holding.add(symbol);
      }
    }
  }
  return { weight: new Map([...seen].map(([w, n]) => [w, Math.log(1 + total / (1 + n))])), holding };
}

// Text holding none of the asked words cannot match one, since a folded word, less a `y` it took for
// `ies`, starts the word it came from; so it is passed over before it is split, most of a query's time.
const mayHold = (text, asked) => {
  const lower = text.toLowerCase();
  // With its separators taken out too, for the name run together.
  const joined = lower.replace(/[^\p{L}\p{N}]/gu, "");
  return asked.some((w) => {
    const start = w.endsWith("y") ? w.slice(0, -1) : w;
    return lower.includes(start) || joined.includes(start);
  });
};

/**
 * The definitions that best answer `words`: each asked word, by its weight, counts
 * in the best place it matches, three in the name, two in its class, one in its
 * doc sentence or its path, so a word said in three places is still one word. The
 * more files import a definition the more its match weighs, and a test's half as
 * much. A word only the path holds finds nothing. Ties go to the one more files
 * import, then to the one in fewer directories, a Terraform module's own ahead of its
 * examples' copies, then by path and line. One word typed alone may be a name, `c_contains`
 * or `toCookie`, and what is called exactly that, in any casing, comes first,
 * whatever else holds its words. `where`, given a path, says whether its file's
 * definitions may be hits, and `fits`, given a definition's kind and the asked words
 * it holds, whether that one may; every definition still weighs the words.
 */
export function findSymbols(index, words, ranking = RANKING, { deadline = Infinity, where = null, fits = null } = {}) {
  if (Object.keys(RANKING).some((k) => typeof ranking[k] !== "number")) throw new TypeError("a ranking names every weight RANKING does");
  const asked = queryWords(words);
  const typed = words.join(" ").trim();
  const whole = /\s/.test(typed) ? "" : runTogether(typed);
  if (asked.length === 0 && whole === "") return [];
  const weighed = weightsOf(index, asked, deadline);
  if (weighed === null) return [];
  const { weight, holding } = weighed;
  const shorthand = shorthandFor(asked);
  const hits = [];
  for (const [rel, test, symbols] of index.files) {
    if (where !== null && !where(rel)) continue;
    let inPath = null;
    for (const symbol of symbols) {
      const [name, kind, line, container, params, doc, importers] = symbol;
      // A ranking cut short would put whatever the cut reached first; past `deadline` there is none.
      if (performance.now() > deadline) return [];
      const exact = whole !== "" && runTogether(name) === whole;
      if (!exact && !holding.has(symbol)) continue;
      const places = [[new Set(nameWords(name, shorthand?.test(name) === true)), ranking.name], [new Set(wordsOf(container)), ranking.container], [new Set(wordsOf(doc)), ranking.doc]];
      let score = 0;
      const held = [];
      inPath ??= new Set(pathTerms(rel));
      for (const w of asked) {
        const best = Math.max(...places.map(([set, at]) => (set.has(w) ? at : 0)));
        if (best > 0) held.push(w);
        score += Math.max(best, inPath.has(w) ? ranking.path : 0) * weight.get(w);
      }
      // What a repository already leans on is the helper to call: at 0.15, 4 importers weigh a match 1.35 times, 19 1.65, 252 2.2.
      const reach = 1 + ranking.reach * Math.log2(1 + importers);
      // A test names what it tests, so it matches every word of the helper it covers; it ranks behind that helper.
      if ((held.length > 0 || exact) && (fits === null || fits(kind, held))) hits.push({ exact, symbols, hit: { name, kind, line, container, params, doc, importers, rel, test: test === 1, score: score * reach * (test === 1 ? ranking.test : 1) } });
    }
  }
  hits.sort(({ exact: p, hit: a }, { exact: q, hit: b }) => q - p || b.score - a.score || b.importers - a.importers || a.rel.split("/").length - b.rel.split("/").length || byCode(a.rel, b.rel) || a.line - b.line);
  // Overloads of one function, its versions under `#ifdef`, a property's reader and writer: one answer, which took up to
  // every place there is. The best of them stands for all, and says how many more there are.
  const best = new Map();
  for (const { symbols, hit } of hits) {
    if (best.size === ranking.shown) break;
    const alike = ([name, kind, , container]) => name === hit.name && kind === hit.kind && container === hit.container;
    const key = JSON.stringify([hit.rel, hit.name, hit.kind, hit.container]);
    if (!best.has(key)) best.set(key, printable({ ...hit, more: symbols.filter(alike).length - 1 }));
  }
  return [...best.values()];
}

// Each piece is the repository's own text, a comment's or a committed index's, and reaches a terminal, a
// transcript or a JSON reader: none may carry a control, a direction or an invisible character, nor a tag that closes
// what a session is reading or opens one of its own, `<system-reminder>`. A type's `Array<string>` stays. The tag is
// looked for last, since what is taken out before it can stand between its `<` and the rest, and over the whole of a
// line, since two pieces side by side can each hold half of one.
const TAG = /<(?=[\s\\<]{0,20}(?:\/|[a-z]+-[a-z]))/gi;
/** A text with the `<` of each such tag out: the last thing done to what a session reads. */
export const withoutTags = (text) => text.replace(TAG, " ");
const printable = (hit) => ({
  ...hit,
  ...Object.fromEntries(["name", "rel", "container", "params", "doc"].map((key) => [key, typeof hit[key] === "string" ? withoutTags(printableOnly(hit[key])) : hit[key]])),
});

/** One line per hit, as `find` prints it. */
export function formatHit(h) {
  const what = `${h.container ? `${h.kind} of ${h.container}` : h.kind}${h.more > 0 ? `, +${h.more} of this name` : ""}`;
  const importedBy = h.importers > 0 ? `, ${h.importers} ${h.importers === 1 ? "file imports" : "files import"} it` : "";
  return withoutTags(`${h.name}${h.params ?? ""}  ${h.rel}:${h.line}  ${what}${importedBy}${h.test ? ", in a test file" : ""}${h.doc ? `  - ${h.doc}` : ""}`);
}
