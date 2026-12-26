/**
 * The `## What lives where` section, and the same counts wherever else they
 * print: one line per area, and one line on the scan's own summary.
 *
 * Its own module because it is the one block of the map written from the
 * roster rather than from the dimensions. `render.mjs` composes the file and
 * asks for these lines; nothing here knows what an area or a directive is.
 */
import { encode, nameText, sanitisePath } from "./encode.mjs";
import { LEVEL_ONLY_LABEL } from "./layout.mjs";
import { PRECEDENT_FLOOR, PRINCIPLES } from "./principles.mjs";
import { RUNNER_LABELS, UNNAMED_RUNNER } from "./test-shape.mjs";

/**
 * A count and its noun, agreeing.
 *
 * Exported because the scan's summary prints the same counts this file does and
 * had its own hardcoded plurals: a thirty-five repository corpus turned up
 * "1 files hold syntax the parser rejected" on seven of them, on the summary
 * and in the file that loads on every turn.
 *
 * Here rather than in `render.mjs`, which imports this module and would have to
 * be imported back: a cycle in `lib/` loads under ESM hoisting and fails later,
 * as a half-initialised binding.
 */
export const plural = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * A directory name printed inside a sentence, quoted only where `nameText`
 * quotes it.
 *
 * A name the encoder empties, `###` or a setext underline, would render as
 * `- : 30 .ts`, which is a bullet about nothing.
 *
 * Exported because the notice names a path and a root in the overview's spelling.
 */
export const pathText = (p) => (p === "." ? ROOT_LABEL : nameText(sanitisePath(p)) || "(unnamed)");

// What a flat repository's one root is called, since "." reads as punctuation.
export const ROOT_LABEL = "(repository root)";

// A record is read off the disk, where a repository can commit one, so a runner outside the table is its text and not this tool's.
const runnerLabel = (runner) => (Object.hasOwn(RUNNER_LABELS, runner) ? RUNNER_LABELS[runner] : encode(runner));

/**
 * A runner group's count with its noun: `4 RSpec specs`, or `4 test files`
 * for the runner nothing named.
 */
export const specCount = (n, runner) =>
  runner === UNNAMED_RUNNER ? plural(n, "test file") : plural(n, `${runnerLabel(runner)} spec`);

/**
 * The count of a later group on the tests line, which spells the unit once, on
 * the group that sets it, and reads the groups after it off that one.
 */
export const runnerCount = (n, runner) =>
  runner === UNNAMED_RUNNER ? plural(n, "test file") : `${n} ${runnerLabel(runner)}`;

/**
 * The count under the named directory, ahead of the whole group, where the two
 * differ.
 *
 * The vote that picks a name needs only a strict majority, so `8 RSpec specs
 * under admin` named 5 of the 8. One spelling for the three lines that print
 * the pair: an area's kinds line, a root line and the tests line.
 *
 * A record written before the field carries none and reads as the whole group
 * being under the name, which is what it used to print.
 */
const underPart = (g) => (g.under !== undefined && g.under !== g.files ? `${g.under} of ` : "");

// One clause per runner group, named the way `specCount` names a root line's:
// a root line, an area's kinds line and the precedent rule read the same
// `tests` field, and a rule that phrased it itself would drift from all three.
export const testsParts = (tests) =>
  tests.map((t) => `${underPart(t)}${specCount(t.files, t.runner)}${t.sub ? ` under ${pathText(t.sub)}` : ""}`);

// The count with a test is the subject of the clause, not the denominator
// beside it, so "1 of 504" takes the singular and "2 of 504" does not.
const namesakeVerb = (withTest) => (withTest === 1 ? "has" : "have");

/**
 * How many of a set of files have a test of their own name, in the one spelling
 * the root line, the tests line and an area's kinds line all print.
 *
 * The denominator is nouned on the tests line, which speaks for the whole
 * repository and has to say what it is counting, and bare on the two lines that
 * already named the directory. Only the root line names where the namesakes
 * are; the other two are about the files, not the place. Half the matches are
 * enough to name it, so the count there prints where it is not all of them.
 *
 * Exported for the same reason `plural` is: the corpus harness reads this
 * clause back off the printed line, and its own copy of the verb went stale.
 */
export const namesakeClause = ({ with: withTest, of, root, under, inline = 0 }, noun = null, over = null) => {
  // Which directory the denominator was counted over. Only the tests line asks
  // for it: that line speaks for the whole repository, and `1046 of 1575 .rb
  // files have a namesake test` read repository-wide when 1575 was `app/services`
  // alone.
  const place = over ? ` under ${placeText(over)}` : "";
  // A file that holds its own tests is in neither number, so the line says how many there are.
  const held = (subject) => `${subject} ${inline === 1 ? "holds its" : "hold their"} own tests`;
  if (of === 0 && inline > 0) return held(`${noun === null ? inline : plural(inline, noun)}${place}`);
  return (
    `${withTest} of ${noun === null ? of : plural(of, noun)}${place}` +
    ` ${namesakeVerb(withTest)} a namesake test` +
    (root ? `${under !== undefined && under !== withTest ? `, ${under}` : ""} under ${pathText(root)}` : "") +
    (inline > 0 ? `; ${held(inline)}` : "")
  );
};

/** The noun of a namesake count over one extension. Exported because `scripts/measure-layout.mjs` rebuilds the clause it reads back. */
export const extNoun = (c) => `${encode(c.ext)} file`;

/**
 * The namesake counts of a root that get a clause, the first extension's then
 * the other's, null for one that gets none.
 *
 * The smaller of two populations is spoken of from the floor the precedent gate
 * reads a directory at: 28 of shadcn-svelte's 88 area files read `0 of 1 .ts
 * file have a namesake test` for a lone `index.ts` beside its components.
 * Under the floor a test that credits one of its files earns the clause, since that count is a fact and not an absence.
 *
 * Exported because `scripts/measure-layout.mjs` reads the clauses back.
 */
export const spokenCounts = (r) => {
  const first = r.companions ?? null;
  const also = r.otherCompanions ?? null;
  if (first === null || also === null) return [first, also];
  const spoken = (c) => (c.of >= PRECEDENT_FLOOR || c.with > 0 ? c : null);
  return also.of <= first.of ? [first, spoken(also)] : [spoken(first), also];
};

// Two counts on one line each name their extension; the first alone stays bare.
const namesakeParts = (r, place = {}) => {
  const [first, also] = spokenCounts(r);
  return [
    ...(first ? [namesakeClause({ ...first, ...place }, also ? extNoun(first) : null)] : []),
    ...(also ? [namesakeClause({ ...also, ...place }, extNoun(also))] : []),
  ];
};

// The leftover past the two printed extensions rides along with them, so a
// root line and an area's kinds line spell "and N other" off one expression.
const extText = (r) =>
  r.exts.map(([ext, n]) => `${n} ${encode(ext)}${ext === r.jsxExt ? " (JSX)" : ""}`).join(", ") +
  (r.other ? ` and ${r.other} other` : "");

// A story is neither source to imitate nor a test, so it earns a clause of
// its own rather than folding into the extension count or the tests count.
// Absent rather than zero: most roots hold none, and "0 story files" on every
// line would answer a question nobody but storybook is asking.
const storiesPart = (r) => (r.stories ? [plural(r.stories, "story file")] : []);

/**
 * What this area itself holds, from the same counts the roster made over the
 * whole tree.
 *
 * A root line's `and k other` is a leftover over every tracked path under a
 * directory; an area is the narrower set of files a dimension could speak
 * about, so the two leftovers count different populations and the worry was
 * printing one beside the other, where a reader could take them for the same
 * number.
 *
 * That worry is about a root line, and there is none on this line: `rootFacts`
 * is handed the area's own files as `own`, so this line's `other` and the file
 * count in the heading above it are the same population counted twice. Hiding
 * it did not avoid the comparison, it broke the arithmetic the heading and
 * this line owe each other: eslint's `packages/eslint-config-eslint` printed
 * "5 .js, 4 .ts" under a heading of 10 files, the tenth being a `.mts` this
 * line never named.
 */
export function kindsLine(kinds) {
  if (kinds.exts.length === 0) return null;
  const parts = [extText(kinds), ...storiesPart(kinds)];
  // A denominator prints even at zero, so the line always says how many of
  // its own files are tests; above zero it names the runner the way a root
  // line does, rather than summing every group into one bare "test file".
  parts.push(...(kinds.tests.length === 0 ? [plural(0, "test file")] : testsParts(kinds.tests)));
  parts.push(...namesakeParts(kinds, { root: null }));
  return `kinds: ${parts.join("; ")}`;
}

const LAYOUT_HEADING = "## What lives where";

/**
 * The one layout line that carries no count. The two harnesses that read a
 * layout line back take it from here, since a reworded sentence spelled twice
 * would fail every truncated repository.
 */
export const TRUNCATED_LAYOUT = "layout: not counted, the scan was truncated";

/**
 * A test root names two runners and counts the rest, the way the extension
 * clause names two extensions: the third one is not what the line is for.
 */
export const RUNNERS_SHOWN = 2;

const TESTS_LABEL = "tests";

// A root's path, whose words after a shell's own files are this tool's, so only the directory before them is quoted.
const placeText = (p) =>
  p.endsWith(LEVEL_ONLY_LABEL) ? `${pathText(p.slice(0, -LEVEL_ONLY_LABEL.length))}${LEVEL_ONLY_LABEL}` : pathText(p);

// A root named exactly what the tests line is labelled prints as the directory it is, so no two bullets share a label.
const rootLabel = (r) => {
  const said = placeText(r.path);
  return said === TESTS_LABEL ? `${said}/` : said;
};

// A quoted name at the start of a label, escapes and all.
const QUOTED = /^"(?:[^"\\]|\\.)*"/;

/**
 * The path a root line's label names: the label, less the slash that keeps a
 * root named `tests` apart from the tests line, and less the quotes `nameText`
 * put round a name. Exported because `scripts/measure-layout.mjs` reads the
 * label back.
 */
export const pathOfRootLabel = (label) => {
  const quoted = label.match(QUOTED);
  if (quoted) return `${JSON.parse(quoted[0])}${label.slice(quoted[0].length)}`;
  return label === `${TESTS_LABEL}/` ? TESTS_LABEL : label;
};

/** Where a root line's label ends, which is past any `: ` inside a quoted name. Exported for the same reader. */
export const rootLabelEnd = (body) => body.indexOf(": ", body.match(QUOTED)?.[0].length ?? 0);

/** One directory: what it holds, what tests it holds, what has a namesake. */
function rootLine(r) {
  // More than half of it is tests, so its extension counts are the specs
  // themselves and the namesake clause would ask a test tree for specs.
  //
  // Counted by runner and not by what sits in the directory: whitehall's
  // `test/` holds 766 files of which 538 are minitest specs, and calling all
  // 766 minitest specs disagreed with the tests line two lines below it. The
  // rest are fixtures and support files, and `and k other` is what the
  // extension clause already spells them.
  if (r.testRoot && r.tests.length > 0) {
    const shown = r.tests.slice(0, RUNNERS_SHOWN);
    const rest = r.files - shown.reduce((n, t) => n + t.files, 0);
    const named = shown.map((t) => specCount(t.files, t.runner)).join(", ");
    return `- ${rootLabel(r)}: ${named}${rest ? ` and ${rest} other` : ""}`;
  }

  const parts = [extText(r), ...storiesPart(r), ...testsParts(r.tests)];
  parts.push(...namesakeParts(r));
  if (r.helpers) {
    const { siblingModules, stems, inlineFiles } = r.helpers;
    const named = stems.length > 0 ? ` named ${stems.map((s) => encode(s)).join("/")}` : "";
    parts.push(`${plural(siblingModules, "sibling module")}${named}`);
    // Only the JSX files are asked, so they are the denominator.
    parts.push(`${inlineFiles} of ${plural(r.jsx, "JSX file")} inline${inlineFiles === 1 ? "s" : ""} a helper`);
  }
  return `- ${rootLabel(r)}: ${parts.join("; ")}`;
}

/**
 * At most three groups, then a count: four vitest files beside 102 Cypress
 * specs is the denominator this line exists to be, and a fourth runner is not.
 */
export const TESTS_GROUPS = 3;

/** What the groups leave out: a test directory most of whose files this tool cannot tell for tests. */
export const unreadClause = ({ dir, tests, of }) => 
  `only ${tests} of ${of} source files under ${pathText(dir)} ${tests === 1 ? "was recognised as a test" : "were recognised as tests"}`;

/**
 * One line for the whole repository's tests, and the namesake count of the
 * largest source root that has one.
 *
 * That trailing clause is what makes the line a denominator rather than a
 * total: a repository whose tests are all feature-named e2e specs says out
 * loud that nothing under its biggest directory has a test of its own. The
 * root is named by its top extension, because this tool learns no vocabulary
 * of kinds and "504 components" would be one.
 */
function testsLineText(layout) {
  if (layout.tests.length === 0) return null;

  const shown = layout.tests.slice(0, TESTS_GROUPS);
  // A runner with no directory of its own is spread across the repository, and
  // `under .` was the clause on 28 of the 35 measured repositories.
  const parts = shown.map((g, i) => {
    // "1332 of 1333 RSpec specs under spec" is what the roster's own `- spec:`
    // line above it counted, and printing 1333 beside the name made one
    // generated file contradict itself.
    const count = i === 0 ? specCount(g.files, g.runner) : runnerCount(g.files, g.runner);
    return `${underPart(g)}${count}${g.root ? ` under ${pathText(g.root)}` : ""}`;
  });
  const rest = layout.tests.length - shown.length;
  if (rest > 0) parts.push(`and ${rest} more`);
  if (layout.unreadTests) parts.push(unreadClause(layout.unreadTests));

  const top = layout.roots.find((r) => !r.testRoot && r.companions && r.exts.length > 0);
  if (top) {
    // Over the root's own label, not its directory: a `lib (files at this level)`
    // root counts only the files directly in `lib`, and "4 of 4 .js files under
    // lib" read as the whole subtree two lines below `lib/sub: 0 of 4`. The
    // repository root as a root has an empty `dir` and no clause, as before.
    const ext = top.companions.ext ?? top.exts[0][0];
    const [first, also] = spokenCounts(top);
    if (first) parts.push(namesakeClause({ ...first, root: null }, `${encode(ext)} file`, top.dir && top.path));
    if (also) parts.push(namesakeClause({ ...also, root: null }, extNoun(also), top.dir && top.path));
  }
  return `- ${TESTS_LABEL}: ${parts.join("; ")}`;
}

const directories = (n) => `${n} ${n === 1 ? "directory" : "directories"}`;

// The roster's own threshold, named apart from the area floor that the Not
// covered line calls "the per-directory floor": the two sat ten lines apart
// under one word, and most files this clause counts do have an area.
const TOO_SMALL = "too small for a line of their own";

/**
 * The three populations that did not get a line of their own, each counted
 * where it is.
 *
 * A clause each, because one sentence carrying all three bound every number to
 * the first noun: this repository's own map billed one folded root holding 3
 * files for 21, and the api map charged 164 files to `public` and `app/views`:
 * 147 in 26 directories, `config` at 39 of them, `config/initializers` at 33
 * and `lib/tasks/archived` at 27, and 17 at the repository root.
 *
 * The repository root is its own clause and not one of the directories under
 * the floor. It never took the floor test, so failing it is not why it has no
 * line, and 14 of this repository's 18 sit there.
 *
 * `floor` is null on a record written before the three were counted apart, and
 * there `files` is still all of them summed, which is what that record printed.
 */
function foldLine(roots, files, floor) {
  const folded =
    roots > 0 ? `${roots} more ${roots === 1 ? "directory" : "directories"} holding ${plural(files, "file")}` : null;
  if (floor === null) {
    if (folded) return `- and ${folded}`;
    // No directory was folded, so the count is files the floor left behind and
    // "and 0 more directories" would be a number nobody can act on.
    if (files > 0) {
      return `- and ${files} more ${files === 1 ? "file" : "files"} in directories ${TOO_SMALL}`;
    }
    return null;
  }
  const parts = [folded];
  if (floor.files > 0) parts.push(`${plural(floor.files, "file")} in ${directories(floor.dirs)} ${TOO_SMALL}`);
  // The noun rides on the first clause that needs it, so a line that is only
  // this one still says what it counts.
  if (floor.root > 0) {
    parts.push(`${parts.some(Boolean) ? floor.root : plural(floor.root, "file")} at the repository root`);
  }
  const said = parts.filter(Boolean);
  if (said.length === 0) return null;
  // Two clauses join on a bare "and", three on a comma series, which is how
  // the extension clause one line above already reads.
  const join = said.length > 2 ? ", and " : said.length > 1 ? " and " : "";
  return `- and ${said.slice(0, -1).join(", ")}${join}${said.at(-1)}`;
}

// The heading, the blank under it, and the blank that closes the block. Under
// four lines the section cannot say one thing, so it says none of it.
const LAYOUT_FRAME = 3;

/**
 * Where this repository keeps its files, in at most sixteen lines and inside
 * whatever `budget` the rest of the overview leaves.
 *
 * It sits above the area listing because a directory that already holds 504
 * components is what decides where the next one goes, and the names of the
 * areas are the part of this file already established as the one to squeeze.
 * It is still not worth the bound, so it gives way: every sentence goes at
 * once where the budget cannot hold them beside the tests line, then the
 * tests line, and what is left is spent on root lines, the ones with no room
 * folding into the count that was already there. A sentence only a root with
 * no line arms goes too, and gives its line to a root.
 *
 * Counts over an arbitrary subset rendered as a description of the tree is the
 * failure the truncation rule exists for, so a truncated scan says so and
 * counts nothing.
 */
export function renderLayout(layout, budget = Infinity) {
  if (!layout) return [];
  if (budget < LAYOUT_FRAME + 1) return [];
  if (layout.truncated) {
    return [LAYOUT_HEADING, "", TRUNCATED_LAYOUT, ""];
  }
  if (layout.roots.length === 0 && layout.tests.length === 0) return [];

  // The record stores the keys; the sentences live where their gates do.
  const principle = new Map(PRINCIPLES.map((p) => [p.key, p]));
  const stored = (layout.principles ?? []).map((k) => principle.get(k)).filter(Boolean);
  const floor = layout.more.floor ?? null;

  // What the budget leaves once these sentences have their lines, or null where nothing fits.
  const fit = (sentences) => {
    let said = sentences;
    let tests = testsLineText(layout);
    const owed = () => LAYOUT_FRAME + (tests ? 1 : 0) + (said.length > 0 ? 1 + said.length : 0);
    if (owed() > budget) said = [];
    if (owed() > budget) tests = null;
    if (owed() > budget) return null;

    // A root line each, and the line that counts what did not get one.
    const room = budget - owed();
    // Every population the fold line can carry, because the line is reserved on
    // this and a term left out is invisible while any other term is non-zero: a
    // repository whose whole remainder sits at its root lost the sentence
    // outright at the budget that leaves room for exactly its roots.
    const already =
      layout.more.roots > 0 || layout.more.files > 0 || (floor?.files ?? 0) > 0 || (floor?.root ?? 0) > 0;
    const whole = layout.roots.length + (already ? 1 : 0);
    const shown = layout.roots.slice(0, whole <= room ? layout.roots.length : Math.max(0, room - 1));
    return { said, tests, room, shown };
  };

  let page = fit(stored);
  if (page === null) return [];
  // A sentence the printed roots do not arm holds no line, so the roots are fitted
  // without it, up to the first that would arm it: the two cannot both have the line.
  const unarmed = stored.filter((p) => p.onPage && !p.onPage(page.shown));
  if (unarmed.length > 0) {
    const without = fit(stored.filter((p) => !unarmed.includes(p)));
    const arms = without.shown.findIndex((_, i) => unarmed.some((p) => p.onPage(without.shown.slice(0, i + 1))));
    page = { ...without, shown: arms === -1 ? without.shown : without.shown.slice(0, arms) };
  }
  const { tests, room, shown } = page;
  const gaveWay = layout.roots.slice(shown.length);

  const lines = [LAYOUT_HEADING, ""];
  for (const r of shown) lines.push(rootLine(r));
  // A root the budget squeezed out is a real directory holding its own files,
  // so it joins the folded half and never the count of what sits under none.
  const fold = foldLine(
    layout.more.roots + gaveWay.length,
    layout.more.files + gaveWay.reduce((n, r) => n + r.files, 0),
    floor
  );
  if (fold && shown.length < room) lines.push(fold);

  if (tests) lines.push(tests);
  const said = page.said.map((p) => p.sentence);
  if (said.length > 0) lines.push("", ...said);

  lines.push("");
  return lines;
}

/**
 * The scan summary's own line for the layout: how many roots it counted and
 * how many folded away, unbudgeted, because the block on disk can drop lines
 * to its own budget and the terminal is where the whole count still has to
 * show up.
 */
export function layoutSummary(layout, areas = []) {
  if (!layout) return null;
  if (layout.truncated) return TRUNCATED_LAYOUT;

  const testsPart =
    layout.tests.length === 0
      ? "none"
      : layout.tests
          // Through the same clause the map's own lines print, rather than the
          // raw key and a hardcoded noun: this line read `1369 rspec` and
          // `1 test files` where the file it summarises read `1368 of 1369
          // RSpec specs` and `1 test file`. All three parts of it, count
          // included, or the two surfaces still disagree by a number (A20).
          .map(
            (g, i) =>
              `${underPart(g)}${(i === 0 ? specCount : runnerCount)(g.files, g.runner)}` +
              `${g.root ? ` under ${pathText(g.root)}` : ""}`)
          .join(", ");
  const withImports = areas.filter((a) => a.imports?.length > 0).length;
  const withReuse = areas.filter((a) => a.reused?.length > 0).length;
  const withCalls = areas.filter((a) => a.called?.length > 0).length;

  return (
    `layout: ${plural(layout.roots.length, "root")}, ${layout.more.roots} folded, tests: ${testsPart}; ` +
    `roster lines: ${plural(withImports, "area")} with imports, ${withReuse} with reuse, ${withCalls} with calls elsewhere`
  );
}

