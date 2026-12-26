/**
 * Where the tracked files live, counted directory by directory.
 *
 * Pure: it is handed a list of layout files and answers with counts. Nothing
 * here reads the filesystem or git, so the whole roster is testable from a
 * literal array and cannot move between two scans of the same tree.
 *
 * A layout file is `{ rel, lang, facets }`: the path, the language the corpus
 * gave it (null for anything this tool does not parse), and the facets the
 * parse worker read (null when the file was not parsed at all).
 */

import { namesakeCompanions, namesakeIndex } from "./companions.mjs";
import { familyOf, isComponent, language, placeTestsOf, readAsText } from "./langs.mjs";
import { baseOf, dirOf, extOf, stemOf, withoutExtension, byCode } from "./paths.mjs";
import { PRECEDENT_FLOOR } from "./principles.mjs";
import { answersFor, FAMILY_TEST_NAMES, isBuildFile, isTestFile, isTestTree, NAMED_BY_NO_TEST, TEST_DIRS, TEST_ROOTS, testsUnmatched, UNNAMED_RUNNER, underTestTree } from "./test-shape.mjs";

/**
 * The floor rises with the corpus, so a directory earns a line by holding a
 * share of the repository rather than a fixed number of files. Three is the
 * bottom: below it every directory in a small repository is a root.
 */
export const minRootFiles = (n) => Math.max(3, Math.ceil(0.01 * n));

const inTestRoot = (rel) => rel.includes("/") && TEST_ROOTS.has(rel.slice(0, rel.indexOf("/")));

/**
 * What a root's label carries when its record covers one level and not the
 * subtree below it.
 *
 * Exported because a reader has to be able to tell the two apart: such a root's
 * `tests` counts nothing its children hold, so its zero says the level is
 * untested and not the directory.
 */
export const LEVEL_ONLY_LABEL = " (files at this level)";

/**
 * The files in a test tree that mirror a source file outside it.
 *
 * eslint's `tests/lib/rules/no-var.js` covers `lib/rules/no-var.js`. It carries
 * the name of the thing it tests and nothing else: no runner import, no
 * top-level `describe`, no suffix. What says it is a test is where it sits,
 * which is the source tree's own shape one directory down.
 *
 * Strip the test root and the rest has to tail-match a source path outside it,
 * the way `companions.mjs` matches a namesake, here in reverse. A single
 * segment left over is a bare basename and matches whatever happens to share
 * it, so it is refused for the reason `siblings.mjs` refuses one.
 *
 * Computed once over the whole layout corpus, because the question is about the
 * corpus and asking it per file walks it again.
 *
 * A language with a test name of its own takes no mirror, and the set holds
 * the one place such a language's tool collects by instead: `placedTests`.
 */
export function mirroredTests(files) {
  const named = (f) => FAMILY_TEST_NAMES[familyOf(f.lang)] !== undefined;
  const outside = new Set();
  for (const f of files) {
    if (!f.lang || inTestRoot(f.rel)) continue;
    const segments = withoutExtension(f.rel).split("/");
    for (let i = 0; i < segments.length; i++) outside.add(segments.slice(i).join("/"));
  }

  const mirrored = placedTests(files);
  for (const f of files) {
    if (!f.lang || named(f) || !inTestRoot(f.rel)) continue;
    const under = withoutExtension(f.rel).slice(f.rel.indexOf("/") + 1);
    if (under.includes("/") && outside.has(under)) mirrored.add(f.rel);
  }
  return mirrored;
}

/**
 * The files a language's tool builds as tests by where they sit: every one
 * directly in the declared directory of a project, whatever it holds. A
 * project is a directory with the declared manifest or source directory in
 * it. A file one level deeper is a module those targets include, and is a test
 * only by its own facets.
 *
 * No manifest is read, so a crate that sets `autotests = false` is counted by
 * cargo's default too: ripgrep builds one target, and the 10 files counted
 * under its `tests` are that target and its 9 modules.
 *
 * Asked of paths and languages alone, so it is answered before any file is
 * parsed and handed to the parse: a row that leaves test files out leaves
 * these out.
 */
export function placedTests(files) {
  const out = new Set();
  const places = new Set(files.map((f) => (f.lang ? placeTestsOf(f.lang) : null)).filter(Boolean));
  for (const place of places) {
    const projects = new Set();
    for (const { rel } of files) {
      if (baseOf(rel) === place.manifest) projects.add(dirOf(rel));
      const dirs = dirOf(rel).split("/");
      for (let i = 0; i < dirs.length; i++) if (dirs[i] === place.sources) projects.add(dirs.slice(0, i).join("/"));
    }
    for (const f of files) {
      if (!f.lang || placeTestsOf(f.lang) !== place || baseOf(dirOf(f.rel)) !== place.dir) continue;
      if (projects.has(dirOf(dirOf(f.rel)))) out.add(f.rel);
    }
  }
  return out;
}

// A component with no script still holds its markup, which is the file.
const holdsNothing = (facets) => facets?.empty === true && !facets.embedded;

// A component in a `__tests__` directory is what the tests there mount, so no test is owed it.
const isFixture = (f) => isComponent(f.lang) && dirOf(f.rel).split("/").some((seg) => TEST_DIRS.has(seg));

// A file a test can be about. A helper under a test tree has tests of its own
// name, so it keeps them: left out, a fixture's test goes to whichever source
// file elsewhere shares its stem.
const answersATest = (f, mirrored) =>
  Boolean(f.lang) && !holdsNothing(f.facets) && !isTestFile(f, mirrored) && !isStoryFile(f.rel) && !isFixture(f);

/**
 * A file a test could be written for: source this tool reads that holds
 * something a test could name, and is not a test, a story, a declaration file,
 * a file a runner loads for its own use, or anything under a test tree of its family.
 *
 * A runner's own file is one by the parse, which names its runner. What sits
 * under a test tree is what the tests run on, whatever root it is counted in:
 * Newtonsoft.Json's `Src` read `63 of 631` with 388 of the 631 under
 * `Src/Newtonsoft.Json.Tests`, and kit's `packages/adapter-vercel` read
 * `0 of 13` over the 13 files of its test apps alone. The cost is a library
 * whose own source sits under such a name, which the root rule already paid:
 * storybook's `code/core/src/test`, 6 files of 2,053, and django's `django/test`, 7 of 755.
 *
 * `f.facets` is null where the caller holds no parse, and the file is then
 * read by its path alone. Asked by a root's namesake count, by the placement
 * finding of what a change put in a directory, and by
 * `scripts/measure-layout.mjs`, so the three cannot differ on it.
 */
export const isProducer = (f, mirrored = null) =>
  answersATest(f, mirrored) && !NAMED_BY_NO_TEST.has(f.lang) && !isBuildFile(f.rel) && !extOf(f.rel).startsWith(".d.") && !underTestTree(dirOf(f.rel), familyOf(f.lang));

/**
 * The extensions a root's line prints with their counts, and the ones its
 * namesake counts are taken over: the commonest printed that holds a file a
 * test could be written for, and the other this tool reads where either is a
 * component's. Null for one the root has none of.
 *
 * The two commonest print. Where neither is an extension this tool reads, the
 * commonest it does read prints after them, or the line says nothing
 * of the source: django's own package read `1226 .mo, 1226 .po and 1164 other`
 * with 907 `.py` files inside the 1164. Only from the floor a test precedent
 * is read at: flask's `docs` is 76 `.rst`, 5 `.png` and one `conf.py`, which
 * is not that root's source, and `0 of 1 have a namesake test` says nothing.
 * The floor is asked of each read extension in turn, commonest first: five
 * `.d.ts` beside four `.js` named neither, the declarations holding nothing a
 * test could be written for.
 *
 * Over an extension that holds one, not the first this tool reads: webpack's
 * `schemas/plugins` is 39 `.d.ts` beside 39 `.js`, and the count was taken
 * over the declarations.
 *
 * Exported because `scripts/measure-layout.mjs` recounts the printed line and
 * a second copy of this rule there would measure the disagreement.
 */
export function printedExtensions(own, mirrored = null) {
  const all = tally(own.map((f) => extOf(f.rel)));
  const read = (ext) => own.some((f) => f.lang && extOf(f.rel) === ext);
  const producers = (ext) => own.filter((f) => extOf(f.rel) === ext && isProducer(f, mirrored)).length;
  const exts = all.slice(0, 2);
  if (!exts.some(([ext]) => read(ext))) {
    const source = all.find(([ext]) => read(ext) && producers(ext) >= PRECEDENT_FLOOR);
    if (source) exts.push(source);
  }
  // The denominator has to be a number the line already printed: one of the
  // printed extensions, not always the first of them. supabase's own
  // marketing site prints more screenshots than components, and matching
  // only exts[0] read every producer there as zero instead of naming its
  // `.tsx` files.
  const first = exts.find(([ext]) => producers(ext) > 0)?.[0] ?? null;
  // Where one of the two printed extensions is a component's the other is counted too, and apart:
  // summed into the first, the denominator is a number the line never printed.
  const component = (ext) => own.some((f) => isComponent(f.lang) && extOf(f.rel) === ext);
  const other = exts.find(([ext]) => ext !== first && read(ext) && (component(ext) || component(first)))?.[0] ?? null;
  return { exts, counted: [first, other] };
}


// Component Story Format's own filename convention. Dotted and plural, so a
// file that merely mentions "stories" in passing is not this: storybook's own
// overview read "2559 sibling modules named index/types/input.stories", filing
// its most common fixture name beside private helper functions.
const STORY_NAME = /\.stories\.[^./]+$/;

/**
 * Whether a file is a story rather than source to imitate or a test.
 *
 * Named by extension alone once past the `.stories.` marker: a literal-JSX
 * story and a plain one are the same fixture, and neither belongs in the
 * populations `rootFacts` asks about namesakes and sibling modules.
 */
export const isStoryFile = (rel) => STORY_NAME.test(baseOf(rel));

/**
 * What to call the runner on the line. A Cypress spec imports nothing in most
 * repositories, so the directory answers where the parse could not; anything
 * else unnamed prints as `test files` rather than a guess.
 */
export function runnerOf(rel, facets) {
  if (facets?.testRunner) return facets.testRunner;
  // A tool that collects by place alone is its language's one runner.
  const byPlace = placeTestsOf(language(rel))?.runner;
  if (byPlace) return byPlace;
  return dirOf(rel).split("/").includes("cypress") ? "cypress" : UNNAMED_RUNNER;
}

/**
 * Directory names that say nothing about what is inside them, so the roster
 * descends past them to the name a reader can use. Six words, not a taxonomy:
 * anything else is a name worth printing.
 *
 * `apps` sits beside `packages` for the reason `packages` is here at all: a
 * monorepo splits independently named things under a plural wrapper. Without
 * it supabase's `packages/*` descended into each package while `apps/*`
 * rolled seven sites, a dashboard, a marketing site, two showcases, a docs
 * site and a course app, into one bullet, and the always-loaded namesake rate
 * printed a blend, 4.0%, of a real 6.9% diluted by sites nobody was going to
 * write per-file tests for.
 */
const SHELL_NAMES = new Set(["src", "lib", "app", "apps", "packages", "source"]);

// At most seven lines, so the section can never crowd out the area listing.
const ROOT_BUDGET = 7;

// A directory one child almost fills is that child under another name.
const WRAPPER_SHARE = 0.8;

/**
 * The directories that get a line, and what folded away.
 *
 * There is no table of known roots. The tree is walked from the repository
 * root, which is never a root itself except in a repository that is one flat
 * directory; a directory is descended into when its name is a shell or when one
 * child holds almost all of it, and is otherwise a root. Anything below the
 * floor folds into the nearest root above it, or into the `more` count.
 *
 * Sorted by source files first, so an asset or documentation directory prints
 * after the code and never displaces it, and by path last, so two runs over one
 * tree order the lines the same way.
 */
export function layoutRoots(files, { minFiles, budget = ROOT_BUDGET }) {
  const tree = new Map();
  const node = (d) => tree.get(d) ?? tree.set(d, { direct: [], total: 0, children: new Set() }).get(d);
  for (const f of files) {
    const dir = dirOf(f.rel);
    node(dir).direct.push(f);
    for (let cur = dir; ; cur = dirOf(cur)) {
      node(cur).total++;
      if (cur === "") break;
      node(dirOf(cur)).children.add(cur);
    }
  }

  const out = [];
  const visit = (dir, isRoot) => {
    const n = node(dir);
    if (!isRoot && n.total < minFiles) return;
    const kids = [...n.children];
    const biggest = kids.reduce((b, k) => (node(k).total > (b === null ? 0 : node(b).total) ? k : b), null);
    const wrapper = biggest !== null && node(biggest).total >= WRAPPER_SHARE * n.total;
    if (!isRoot && !SHELL_NAMES.has(baseOf(dir)) && !wrapper) {
      out.push({ path: dir, dir, files: files.filter((f) => f.rel.startsWith(`${dir}/`)) });
      return;
    }
    // Nothing under it to descend into, so it is a root under its own name: the
    // label below separates a directory's own files from its children's lines
    // and there are no children here. The repository root is a root in this one
    // case and no other, which is a repository that is one flat directory.
    if (kids.length === 0) {
      if (n.direct.length >= minFiles) out.push({ path: isRoot ? "." : dir, dir, files: n.direct });
      return;
    }
    // rubocop prints `lib/rubocop (files at this level): 45 .rb` beside
    // `lib/rubocop/cop`, so the files a shell holds itself are their own
    // candidate.
    const before = out.length;
    if (!isRoot && n.direct.length >= minFiles) {
      out.push({ path: `${dir}${LEVEL_ONLY_LABEL}`, dir, files: n.direct });
    }
    for (const k of kids) visit(k, false);
    // Descending named nothing, so the directory is what the reader gets.
    // Measured on webpack: `lib` is 652 files with 117 of them at this level
    // and no child clearing the floor, and the map named `test` and `examples`
    // and never mentioned webpack's source at all. Same on supabase's
    // `packages`, 880 files across small packages.
    if (!isRoot && out.length === before) {
      out.push({ path: dir, dir, files: files.filter((f) => f.rel.startsWith(`${dir}/`)) });
    }
  };
  visit("", true);

  const covered = new Set(out.flatMap((r) => r.files.map((f) => f.rel)));
  const stray = files.filter((f) => !covered.has(f.rel));
  const source = new Map(out.map((r) => [r, r.files.filter((f) => f.lang).length]));
  out.sort((a, b) => source.get(b) - source.get(a) || b.files.length - a.files.length || byCode(a.path, b.path));
  const folded = out.slice(budget);
  const strayDirs = stray.map((f) => dirOf(f.rel));
  return {
    roots: out.slice(0, budget),
    // Three populations, because one sentence used to carry all three and the
    // noun in it was the folded directories. Summed, this repository's own map
    // billed one folded root holding 3 files for 21, and the api map charged
    // 164 files to `public` and `app/views`: 147 in 26 directories, `config` at
    // 39 of them, `config/initializers` at 33 and `lib/tasks/archived` at 27,
    // and 17 at the repository root.
    //
    // The repository root is counted apart from the directories under the
    // floor rather than as one of them: `visit` guards the floor test with
    // `!isRoot`, so the root never took that test and failing it is not why it
    // has no line. It is also not a place, which is the same answer
    // `majorityDir` gives. 17 of the api's 164, and 14 of this repository's
    // 18, sit there.
    more: {
      roots: folded.length,
      files: folded.reduce((n, r) => n + r.files.length, 0),
      floor: {
        dirs: new Set(strayDirs.filter((d) => d !== "")).size,
        files: strayDirs.filter((d) => d !== "").length,
        root: strayDirs.filter((d) => d === "").length,
      },
    },
  };
}

/**
 * The deepest directory that holds nearly all of these files, or null.
 *
 * Not the prefix every one of them shares. Measured across the corpus, 28 of 35
 * repositories keep one file of a runner outside the tree the rest sit in, and
 * a strict prefix collapses on that one file: the line read "1448 test files
 * under ." on angular and "106 Cypress specs under ." on the client, where the
 * whole job of the clause is to say where they are.
 *
 * The bar is the wrapper share, because it is the same question the roots ask:
 * a child holding four fifths of a directory stands in for it. Null rather than
 * "." where no directory clears it, since the repository root is not a place and
 * a clause naming it says nothing.
 */
export const majorityDir = (dirs) => {
  const bar = WRAPPER_SHARE * dirs.length;
  const prefix = [];
  for (;;) {
    const under = dirs.filter((d) => d.startsWith(prefix.length ? `${prefix.join("/")}/` : ""));
    const next = tally(under.map((d) => d.split("/")[prefix.length]).filter(Boolean));
    if (next.length === 0 || next[0][1] < bar) break;
    prefix.push(next[0][0]);
  }
  return prefix.length === 0 ? null : prefix.join("/");
};

/**
 * One group per runner, with the directory prefix its files share, biggest
 * first. This is the denominator the roster exists for: four vitest files
 * beside 102 Cypress specs read as the exception they are.
 */
export function testsLine(files, mirrored = null) {
  const byRunner = Map.groupBy(files.filter((f) => isTestFile(f, mirrored)), (f) => runnerOf(f.rel, f.facets));
  return [...byRunner]
    .map(([runner, tests]) => {
      const group = tests.map((f) => dirOf(f.rel));
      const root = majorityDir(group);
      // How many are genuinely under it. `majorityDir` names the directory four
      // fifths of them sit in, deliberately, because a strict prefix collapses
      // on the one file a repository keeps outside the tree; the renderer then
      // printed the whole count beside that name and disagreed with the root
      // line two lines above it.
      const under = root === null ? group.length : group.filter((d) => d === root || d.startsWith(`${root}/`)).length;
      return { runner, root, files: group.length, under };
    })
    .sort((a, b) => b.files - a.files || byCode(a.root ?? "", b.root ?? "") || byCode(a.runner, b.runner));
}

// Under it a test directory is one this tool cannot read: its tests are driven by a makefile, or by a program of the repository's own.
const RECOGNISED_SHARE = 0.25;
// PostgreSQL and tmux keep their tests under a word no other family uses.
const REGRESSION_DIR = "regress";

/**
 * The biggest test directory a group of the tests line sits in where under a
 * quarter of the source files were recognised as tests, or null.
 *
 * The group names the few it knows, and `1 test file under regress` passed for
 * the whole of a directory holding 416 shell scripts its makefile runs. Asked
 * of a directory named for tests alone, since one that keeps specs beside the
 * source has as many files that are none.
 */
export function unreadTestDir(files, groups, mirrored = null) {
  const found = new Map();
  for (const f of files) {
    if (f.lang === null) continue;
    const segments = dirOf(f.rel).split("/");
    const at = segments.findIndex((segment) => segment === REGRESSION_DIR || isTestTree(segment, familyOf(f.lang)));
    if (at === -1) continue;
    const dir = segments.slice(0, at + 1).join("/");
    const held = found.get(dir) ?? { dir, tests: 0, of: 0 };
    held.of += 1;
    if (isTestFile(f, mirrored)) held.tests += 1;
    found.set(dir, held);
  }
  const named = (dir) => groups.some((g) => g.root === dir || g.root?.startsWith(`${dir}/`));
  const unread = [...found.values()].filter((d) => d.tests < RECOGNISED_SHARE * d.of && named(d.dir));
  return unread.sort((a, b) => b.of - a.of || byCode(a.dir, b.dir))[0] ?? null;
}

// The modules a JSX file could have inlined instead. JSX extensions are absent
// on purpose: a component beside a component is not the question.
export const MODULE_EXTS = new Set([".ts", ".js", ".mjs", ".cjs", ".mts", ".cts"]);

export const tally = (values) => {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || byCode(a[0], b[0]));
};

// The directory name most of the root's tests sit in, which is the difference
// between a `__tests__` directory and a spec beside the file it covers. Null
// unless it is where most of them are, or the name would speak for a minority.
//
// The vote count travels with the name, because a strict majority is as few as
// half the group plus one: `8 RSpec specs under admin` named 5 of the 8, and
// the line had no field to say so.
const sharedSub = (group, dir) => {
  const ranked = tally(group.map((f) => dirOf(f.rel)).filter((d) => d !== dir).map(baseOf));
  return ranked.length > 0 && ranked[0][1] * 2 > group.length ? { name: ranked[0][0], under: ranked[0][1] } : null;
};

const testGroups = (tests, dir) =>
  [...Map.groupBy(tests, (f) => runnerOf(f.rel, f.facets))]
    .map(([runner, group]) => {
      const sub = sharedSub(group, dir);
      return { runner, files: group.length, sub: sub?.name ?? null, under: sub?.under ?? group.length };
    })
    .sort((a, b) => b.files - a.files || byCode(a.runner, b.runner));

// Which extension the renderer marks `(JSX)`: the first one the line prints
// whose files are at least half JSX. An extension outside the printed two is
// not on the line, so a mark on it would have nothing to attach to.
const jsxExtension = (jsxFiles, exts) => {
  const jsxByExt = new Map(tally(jsxFiles.map((f) => extOf(f.rel))));
  for (const [ext, count] of exts) {
    if ((jsxByExt.get(ext) ?? 0) * 2 >= count) return ext;
  }
  return null;
};

// The three commonest module stems that appear more than once. A stem seen once
// is no habit, and ranking unique stems only put the first three in code order.
const repeatedStems = (modules) =>
  tally(modules.map((f) => stemOf(f.rel)))
    .filter(([, n]) => n > 1)
    .slice(0, 3)
    .map(([stem]) => stem);

/**
 * The counted ground for the granularity sentence: how many sibling modules the
 * root holds beside its components, what they are named, and how many of the
 * components define a function they keep to themselves. Both numbers print and
 * no side is chosen.
 */
const helperFacet = (own, jsxFiles, mirrored) => {
  if (jsxFiles.length === 0) return null;
  // A file the parse never reached has no JSX facet to be false, and reading its
  // absence as "not a component" charged the sentence with unread files. A
  // story with no JSX in it is not a private helper either, or storybook's own
  // `input.stories.ts`, repeated once per package, tallied as the sentence's
  // top stem. Held to the namesake count's producers, so a fixture under a test
  // tree, which is no test, is no module beside the components either.
  const modules = own.filter((f) => f.facets && MODULE_EXTS.has(extOf(f.rel)) && !f.facets.jsx && isProducer(f, mirrored));
  if (modules.length === 0) return null;
  return {
    siblingModules: modules.length,
    stems: repeatedStems(modules),
    inlineFiles: jsxFiles.filter((f) => f.facets?.inlineHelpers > 0).length,
  };
};

/**
 * The indexes a root's record is counted against, walked once over the
 * whole corpus.
 *
 * One object rather than an argument each, because they are one answer: the
 * mirror decides which files are tests, the test files are what a namesake is
 * looked for among, the stem map is that list keyed, and the matched families
 * and the names are what it was seen to answer. A root holding two of them
 * built from different populations counts one root against another repository.
 */
export function layoutIndexes(files, mirrored = mirroredTests(files)) {
  const testFiles = files.filter((f) => isTestFile(f, mirrored));
  // The sources the whole corpus holds, so a test file can be assigned to the
  // one it was written for. A root only ever holds one side of a collision, so
  // asked per root the question cannot see that another directory already owns
  // the answer, and `app/services/payments` was credited with the shipping specs.
  //
  // A file the parse read and found empty is left out of both sides. It is not
  // a producer, so no root would ever count it, and letting it win ownership
  // retires the spec outright: the real file elsewhere in the tree then reads
  // untested and the roster loses the place along with the count.
  const sources = files.filter((f) => answersATest(f, mirrored));
  const byStem = namesakeIndex(testFiles, sources);
  // The tests of each language, tallied once: every root and area asks how many there are.
  const perLang = new Map(tally(testFiles.map((f) => f.lang)));
  return { testFiles, mirrored, byStem, perLang, matched: matchedFamilies(files, testFiles, mirrored, byStem), named: namedByTests(byStem) };
}


/** The families this repository's tests are seen to answer by name, each of its files asked in its own directory. */
function matchedFamilies(files, testFiles, mirrored, byStem) {
  const matched = new Set();
  const answered = new Map();
  for (const f of testFiles.length === 0 ? [] : files) {
    if (!isProducer(f, mirrored)) continue;
    const family = familyOf(f.lang);
    if (matched.has(family)) continue;
    if (namesakeCompanions([f], testFiles, dirOf(f.rel), byStem).with === 0) continue;
    for (const one of answersFor(family)) {
      answered.set(one, (answered.get(one) ?? 0) + 1);
      if (answered.get(one) >= PRECEDENT_FLOOR) matched.add(one);
    }
  }
  return matched;
}

// A name without what each side writes its own way: `Mojo/Asset.pm` is tested by `mojo/asset.t`, `phx.new.ex` by `phx_new_test.exs`.
const spokenName = (family, stem) => `${family}\u0000${stem.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase()}`;

// Where the name of a test read as text is kept for a parsed file to ask: `test/cart.bats` can be about `lib/cart.js`.
const FROM_TEXT = "";

/** Every name a test covers, for each family it can answer, and under `FROM_TEXT` where the test is read as text. */
function namedByTests(byStem) {
  const named = new Set();
  for (const [stem, tests] of byStem) {
    for (const lang of new Set(tests.map((t) => language(t.rel)))) {
      for (const family of [...answersFor(familyOf(lang)), ...(readAsText(lang) ? [FROM_TEXT] : [])]) named.add(spokenName(family, stem));
    }
  }
  return named;
}

/**
 * How many of a directory's files of one extension have a namesake test, or null where the number would say what this
 * tool failed to match and not what the repository tests. Asked by `scripts/measure-layout.mjs` too.
 *
 * A session told `0 of 40` writes no test, so a low count needs more behind it than matches that were not found. A
 * language read as text has no layout here to be sure of: its count prints where most of the files have a test, or
 * where the repository's tests are seen to answer that language by name. Even then a zero is dropped where a test
 * carries the name of one of the files, and only its place or its spelling was refused, and so is a parsed language's
 * where that test is read as text. And no count is taken where more tests are written in another language that can be
 * about these files, as Spock's Groovy is about Java and Hardhat's JavaScript about Solidity, nor a zero where one
 * is: that test may be the one nobody matched.
 */
export function namesakeCount(files, { testFiles, perLang, byStem, matched, named }, dir) {
  if (files.length === 0 || testFiles.length === 0) return null;
  const text = readAsText(files[0].lang);
  const family = familyOf(files[0].lang);
  const testsIn = (asked) => [...perLang].reduce((n, [lang, tests]) => n + (asked(lang) ? tests : 0), 0);
  const foreign = testsIn((lang) => testsUnmatched(lang, family));
  if (foreign > testsIn((lang) => answersFor(familyOf(lang)).includes(family))) return null;
  const count = namesakeCompanions(files, testFiles, dir, byStem);
  const carried = (key) => files.some((f) => named.has(spokenName(key, stemOf(f.rel))));
  const fromText = !text && count.with === 0 && carried(FROM_TEXT);
  if (!text && (count.with > 0 || (foreign === 0 && !fromText))) return count;
  const known = matched.has(family) && (count.with > 0 || !(fromText || carried(family)));
  if (known || count.with * 2 >= count.of) return count;
  // What holds its own tests was read and not matched, so it is said whatever the rest would be.
  return count.inline > 0 ? { with: 0, of: 0, root: null, inline: count.inline } : null;
}

/**
 * One root's record, counted against the whole corpus's indexes: a namesake
 * test lives wherever the repository keeps its tests, which is rarely inside
 * the root it answers.
 *
 * Clauses that count nothing are absent rather than zero: a root with no
 * source file is not asked whether its files have tests, and neither is one
 * inside a test tree, whose files that are not tests are what the tests run on.
 */
export function rootFacts(root, indexes) {
  const { mirrored } = indexes;
  const dir = root.dir ?? (root.path === "." ? "" : root.path);
  const own = root.files;
  const tests = own.filter((f) => isTestFile(f, mirrored));
  const jsxFiles = own.filter((f) => f.facets?.jsx);
  const { exts, counted: [producerExt, otherExt] } = printedExtensions(own, mirrored);
  // Neither source to imitate nor a test, so a story never fills the
  // namesake question: storybook's `.stories.tsx` is literal JSX and would
  // otherwise stand for the component beside it.
  // A file the parse read and found empty is not a test and is not something a
  // test could be written for either, so it belongs in neither side of the
  // pair. Left in, a commented-out spec was counted twice against the
  // repository: once as the source that lost its test, once as a new producer.
  const producersOf = (counted) => own.filter((f) => extOf(f.rel) === counted && isProducer(f, mirrored));
  const producers = producersOf(producerExt);
  const others = producersOf(otherExt);
  const stories = own.filter((f) => isStoryFile(f.rel));

  const record = {
    path: root.path,
    // The directory itself, beside the label the line is printed under: a root
    // of a shell's own files is labelled `lib (files at this level)`, which
    // names no directory and cannot be read as one in a sentence.
    dir,
    files: own.length,
    source: own.filter((f) => f.lang).length,
    exts,
    other: own.length - exts.reduce((n, [, count]) => n + count, 0),
    jsx: jsxFiles.length,
    jsxExt: jsxExtension(jsxFiles, exts),
    tests: testGroups(tests, dir),
    // A root more than half of which is tests is a test directory, and the
    // renderer prints it as one and nothing else.
    testRoot: tests.length * 2 > own.length,
  };
  if (stories.length > 0) record.stories = stories.length;
  const companions = namesakeCount(producers, indexes, dir);
  const otherCompanions = namesakeCount(others, indexes, dir);
  // The extension the count is over, which is not always the root's first.
  if (companions !== null) record.companions = { ...companions, ext: producerExt };
  if (otherCompanions !== null) record.otherCompanions = { ...otherCompanions, ext: otherExt };
  const helpers = helperFacet(own, jsxFiles, mirrored);
  if (helpers !== null) record.helpers = helpers;
  return record;
}

/**
 * The whole `layout` record, minus the two fields the scan owns: whether the
 * corpus was truncated, and which principles the roster grounds.
 *
 * `indexes` is taken rather than built where the caller has one: a scan needs
 * the same three for the area kinds, and the two of them walking the corpus
 * apart is one walk too many for an answer that cannot differ.
 */
export function layoutFacts(
  files,
  { minFiles = minRootFiles(files.length), budget = ROOT_BUDGET, indexes = layoutIndexes(files) } = {}
) {
  const { roots, more } = layoutRoots(files, { minFiles, budget });
  const tests = testsLine(files, indexes.mirrored);
  const unread = unreadTestDir(files, tests, indexes.mirrored);
  return {
    size: files.length,
    minFiles,
    roots: roots.map((root) => rootFacts(root, indexes)),
    more,
    tests,
    ...(unread === null ? {} : { unreadTests: unread }),
  };
}
