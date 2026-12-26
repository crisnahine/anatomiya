import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { needsColonInNames, removeTree } from "./platform.mjs";

import {
  LEARNED_ROWS,
  TABLED_ROWS,
  foldCounts,
  tabledRows,
  tabledTables,
  overviewFor,
  parseArgs,
} from "../scripts/measure-layout.mjs";
import {
  namesakeClause,
  pathOfRootLabel,
  renderLayout,
  rootLabelEnd,
  runnerCount,
  RUNNERS_SHOWN,
  specCount,
  TESTS_GROUPS,
} from "../plugins/anatomiya/lib/render-layout.mjs";
import { UNNAMED_RUNNER } from "../plugins/anatomiya/lib/test-shape.mjs";
import { layoutFacts } from "../plugins/anatomiya/lib/layout.mjs";
import { OVERVIEW_FILE, RULES_DIR } from "../plugins/anatomiya/lib/rules.mjs";
import { planMap, writeMap } from "../plugins/anatomiya/lib/write.mjs";

/**
 * The per-repository numbers the dimension bar asks for, off a scan result.
 *
 * The bar wants `applicability`, `candidates`, `conforming`, `ratio` and the
 * area, per repository, and a summary is what it refuses. So the harness prints
 * a line per area that carried a site, and these are the rules that line obeys.
 */
const dim = (key, over = {}) => ({
  key,
  applicability: 8,
  langFileCount: 40,
  candidates: 20,
  conforming: 19,
  ratio: 0.95,
  learned: "ApplicationRecord",
  gate: null,
  states: "claim",
  ...over,
});

const area = (path, dimensions) => ({ path, dimensions });

test("every learned row gets a table, whether or not the corpus counted one", () => {
  assert.deepEqual(LEARNED_ROWS, [
    "extends_base",
    "class_base",
    "module_include",
    "interface_prefix",
    "type_alias_prefix",
  ]);

  const tables = tabledTables(LEARNED_ROWS.map(() => []).map((rows, i) => [LEARNED_ROWS[i], rows]));
  for (const key of LEARNED_ROWS) assert.match(tables, new RegExp(`### ${key}`));
});

test("law_of_demeter gets a table too, with the gate the checker's answer closed it on", () => {
  // The type-checked dimension is the one a checker or baseline regression moves, and
  // the corpus has to show it per area the way it shows the syntactic five.
  assert.deepEqual(TABLED_ROWS, [...LEARNED_ROWS, "law_of_demeter"]);
  const areas = [
    area("src/app", [dim("law_of_demeter", { candidates: 119, conforming: 115, ratio: 0.966, learned: null })]),
    area("src/lib", [dim("law_of_demeter", { candidates: 30, states: null, gate: "degraded-semantic", learned: null })]),
  ];

  const rows = tabledRows("client", areas);
  assert.deepEqual(rows.get("law_of_demeter").map((r) => [r.area, r.stated]), [
    ["src/app", "yes"],
    ["src/lib", "no (degraded-semantic)"],
  ]);
  assert.match(tabledTables([...rows]), /### law_of_demeter\n\n.*\n.*\n\| client \| src\/app \| 8 \| 40 \| 119 \| 115 \| 0\.966 \| - \| yes \|/);
});

test("an area that carried no site of the row is not a line", () => {
  const areas = [
    area("app/models", [dim("class_base")]),
    area("app/jobs", [dim("class_base", { candidates: 0, conforming: 0, ratio: 0 })]),
    area("lib", [dim("extends_base")]),
  ];

  const rows = tabledRows("api", areas);

  assert.deepEqual(rows.get("class_base").map((r) => r.area), ["app/models"]);
  assert.deepEqual(rows.get("module_include"), []);
});

test("a repository is capped at its five biggest areas, biggest first", () => {
  // A repository with sixty leaf areas holding one class each is not what the
  // bar is asking about, and a table nobody reads to the end proves nothing.
  const areas = [10, 90, 50, 70, 30, 20].map((n, i) =>
    area(`app/a${i}`, [dim("class_base", { candidates: n, conforming: n })])
  );

  const rows = tabledRows("api", areas);

  assert.deepEqual(rows.get("class_base").map((r) => r.candidates), [90, 70, 50, 30, 20]);
});

test("two areas at one candidate count order by code unit, not by the host's locale", () => {
  // The five learned tables are recorded in the measurement document, and
  // `localeCompare` orders case by whatever ICU tables the host was built with.
  const areas = ["app/foo", "app/Foo"].map((path) => area(path, [dim("class_base", { candidates: 5 })]));

  assert.deepEqual(
    tabledRows("api", areas).get("class_base").map((r) => r.area),
    ["app/Foo", "app/foo"]
  );
});

test("the stated column carries the gate that stopped the row", () => {
  const areas = [
    area("app/models", [dim("class_base", { candidates: 30, conforming: 29 })]),
    area("app/controllers", [dim("class_base", { candidates: 20, states: null, gate: "ratio" })]),
    area("app/workers", [dim("class_base", { candidates: 10, conforming: 9, matchesDefault: true })]),
  ];

  const rows = tabledRows("api", areas);

  assert.deepEqual(rows.get("class_base").map((r) => r.stated), ["yes", "no (ratio)", "no (model default)"]);
});

test("the table prints one line per area, with the numbers the bar asks for", () => {
  const rows = tabledRows("api", [area("app/models", [dim("class_base", { learned: "ApplicationRecord" })])]);
  const line = tabledTables([...rows]).split("\n").find((l) => l.startsWith("| api |"));

  assert.equal(line, "| api | app/models | 8 | 40 | 20 | 19 | 0.950 | ApplicationRecord | yes |");
});

test("the namesake clause the recount reads back is the renderer's own", () => {
  // The recount held a copy of this sentence, the renderer took the singular
  // for a count of one, and babel's true line read back as a failure. There is
  // one spelling now, and this is the harness reading it.
  assert.equal(namesakeClause({ with: 1, of: 95, root: "test" }), "1 of 95 has a namesake test under test");
  assert.equal(namesakeClause({ with: 8, of: 651, root: null }), "8 of 651 have a namesake test");
  assert.equal(
    namesakeClause({ with: 1, of: 4, root: null }, ".js file"),
    "1 of 4 .js files has a namesake test"
  );
});

test("the roster nouns the recount reads back are the renderer's own", () => {
  // The recount held its own copy of each: a runner group's noun, the tests
  // line's second-group form, and how many of each the map shows before it
  // counts the rest. One spelling now, and the harness reads it.
  assert.equal(specCount(1, "rspec"), "1 RSpec spec");
  assert.equal(specCount(4, UNNAMED_RUNNER), "4 test files");
  assert.equal(runnerCount(3, "cypress"), "3 Cypress");
  assert.equal(runnerCount(1, UNNAMED_RUNNER), "1 test file");
  assert.equal(RUNNERS_SHOWN, 2);
  assert.equal(TESTS_GROUPS, 3);
  const recount = readFileSync(new URL("../scripts/measure-layout.mjs", import.meta.url), "utf8");
  for (const name of ["specCount", "runnerCount", "RUNNERS_SHOWN", "TESTS_GROUPS"]) {
    assert.match(recount, new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from "\\.\\./plugins/anatomiya/lib/render-layout\\.mjs"`), `${name} is the renderer's`);
    assert.doesNotMatch(recount, new RegExp(`const ${name} =`), `${name} is not respelled`);
  }
});

test("the clause names the directory the denominator was counted over, and both sides read it alike", () => {
  // The renderer and the recount each pick which field of the root record to
  // name. Reading different ones is invisible to every unit test and fails all
  // 35 repositories at once, which is how it was found: the renderer moved from
  // the printed label to the directory and the recount kept the label, which it
  // does not carry. Both take `dir`, and a shell's own files carry a label that
  // is not a path.
  assert.equal(
    namesakeClause({ with: 41, of: 53, root: null }, ".mjs file", "lib"),
    "41 of 53 .mjs files under lib have a namesake test"
  );
  assert.equal(
    namesakeClause({ with: 41, of: 53, root: null }, ".mjs file", "lib (files at this level)"),
    "41 of 53 .mjs files under lib (files at this level) have a namesake test",
    "the label would read as a directory name, which is why the record carries dir beside path"
  );
  assert.equal(
    namesakeClause({ with: 8, of: 651, root: null }, ".ts file", null),
    "8 of 651 .ts files have a namesake test",
    "a root with no directory of its own names none"
  );
});

test("the corpus directory is an argument, never a path off this machine", () => {
  // It read a home directory of the author's when nothing was passed, which
  // runs the acceptance over whatever happens to be there or over nothing at
  // all. The two other scripts in here take their input the same way.
  assert.equal(parseArgs(["/corpus"]).corpus, "/corpus");
  assert.match(parseArgs([]).error, /corpus/);
  assert.match(parseArgs(["--only", "webpack"]).error, /corpus/);
  assert.match(parseArgs(["--nope", "/corpus"]).error, /--nope/);
  // A second corpus was taken over the first without a word.
  assert.match(parseArgs(["/corpus", "/other"]).error, /one corpus directory/);
});

test("the options a run takes are read off the arguments beside the corpus", () => {
  const opts = parseArgs(["--md", "out.md", "/corpus", "--only", "webpack,eslint", "--facts", "f"]);

  assert.deepEqual(opts, {
    corpus: "/corpus",
    md: "out.md",
    facts: "f",
    only: "webpack,eslint",
    force: false,
  });
  assert.equal(parseArgs(["/corpus", "--force"]).force, true);
});

test("an option last on the line read the argument that was not there", () => {
  // `--only` read nothing and measured all thirty-five, which is the run the
  // one name was meant to replace.
  assert.match(parseArgs(["/corpus", "--only"]).error, /--only/);
  assert.match(parseArgs(["/corpus", "--md"]).error, /--md/);
});

test("the overview the recount reads back is the file a write puts on disk", () => {
  // The recount used to derive this body itself, because the writer would not
  // hand one back. The drift that hid in there is the rules directory: the
  // overview names the files it did not write, and the copy had to be told to.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-layout-"));
  mkdirSync(join(dir, RULES_DIR), { recursive: true });
  writeFileSync(join(dir, RULES_DIR, "house-style.md"), "# theirs\n");
  const result = {
    root: dir,
    scannedAt: "2026-01-01T00:00:00.000Z",
    durationMs: 12,
    corpus: { files: 20, truncated: false, dropped: {}, orphaned: 8 },
    parse: { parsed: 20, crashed: 0, skipped: 0 },
    suppressAll: false,
    areas: [],
    held: [],
    readNothing: false,
  };

  writeMap(result);

  const written = readFileSync(join(dir, RULES_DIR, OVERVIEW_FILE), "utf8");
  assert.match(written, /^- "house-style\.md"$/m);
  assert.equal(overviewFor(result), written);
  rmSync(dir, { recursive: true, force: true });
});

test("the recount reads every clause the fold line can carry", () => {
  // Nothing runs this parser until a corpus run does, and a spelling it cannot
  // read fails 35 repositories at once, eighteen minutes in. The reconciliation
  // it feeds counts files, so every clause has to add to the same number.
  assert.deepEqual(foldCounts("- and 2 more directories holding 3400 files"), { folded: 2, files: 3400 });
  assert.deepEqual(foldCounts("- and 1 more directory holding 1 file"), { folded: 1, files: 1 });
  assert.deepEqual(
    foldCounts("- and 2 more directories holding 3400 files and 147 files in 26 directories too small for a line of their own"),
    { folded: 2, files: 3547 }
  );
  assert.deepEqual(
    foldCounts(
      "- and 1 more directory holding 3 files, 4 files in 4 directories too small for a line of their own, and 14 at the repository root"
    ),
    { folded: 1, files: 21 }
  );
  assert.deepEqual(foldCounts("- and 14 files at the repository root"), { folded: 0, files: 14 });
  assert.deepEqual(
    foldCounts("- and 12 more files in directories too small for a line of their own"),
    { folded: 0, files: 12 },
    "a map written before the three were counted apart still reconciles"
  );
  assert.equal(foldCounts("- and something else entirely"), null);
});

test("every fold line the roster can print reconciles through the recount", () => {
  // The seam that broke: the renderer learned a third clause and the recount
  // kept two anchored regexes, which fails 35 repositories at once and only
  // when somebody runs the corpus. Asked over every shape rather than over the
  // three somebody thought of.
  const corpus = Array.from({ length: 3 }, (_, n) => n).flatMap((n) =>
    Array.from({ length: 8 }, (_, i) => ({ rel: `d${n}/f${i}.ts`, lang: "js", facets: null })));
  const facts = layoutFacts(corpus, { minFiles: 3 });
  let shapes = 0;

  for (const roots of [0, 1, 2]) {
    for (const files of [0, 1, 5]) {
      for (const dirs of [0, 1, 3]) {
        for (const strays of [0, 1, 7]) {
          for (const root of [0, 1, 9]) {
            // A folded root holds at least one file, and a directory under the
            // floor holds at least one too, so the other combinations are
            // records no scan can produce.
            if ((roots === 0) !== (files === 0)) continue;
            if ((dirs === 0) !== (strays === 0)) continue;
            const more = { roots, files, floor: { dirs, files: strays, root } };
            const line = renderLayout({ ...facts, principles: [], truncated: false, more })
              .find((l) => l.startsWith("- and "));
            const total = files + strays + root;
            if (total === 0) {
              assert.equal(line, undefined, `nothing to say: ${JSON.stringify(more)}`);
              continue;
            }
            shapes++;
            assert.ok(line !== undefined, `no line for ${JSON.stringify(more)}`);
            assert.deepEqual(foldCounts(line), { folded: roots, files: total }, line);
          }
        }
      }
    }
  }

  assert.equal(shapes, 74, "and the loop above is the whole series, not a sample of it");
});

const script = fileURLToPath(new URL("../scripts/measure-layout.mjs", import.meta.url));

/** The script run over a corpus of one committed repository holding these files. */
function recountOf(t, files) {
  const tmp = mkdtempSync(join(tmpdir(), "anatomiya-recount-"));
  t.after(() => removeTree(tmp));
  const corpus = join(tmp, "corpus");
  const dir = join(corpus, "one");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  const run = spawnSync(process.execPath, [script, corpus, "--md", join(tmp, "out.md")], { encoding: "utf8" });
  return { ...run, section: run.status === 0 ? readFileSync(join(tmp, "out.md"), "utf8") : "" };
}

test("the recount reads a root line whose files hold their own tests", (t) => {
  // The namesake clause is two clauses there, joined by the separator the line is split on.
  const inline = "pub fn f() {}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn runs() {}\n}\n";
  const run = recountOf(t, {
    "Cargo.toml": '[package]\nname = "one"\n',
    "src/a.rs": inline,
    "src/b.rs": inline,
    "src/c.rs": "pub fn c() {}\n",
    "src/d.rs": "pub fn d() {}\n",
    "tests/it.rs": "#[test]\nfn runs() {}\n",
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.section, /^- src: 4 \.rs; 0 of 2 have a namesake test; 2 hold their own tests$/m);
  assert.match(run.section, /^- tests: 1 cargo test spec under tests; 0 of 2 \.rs files under src have a namesake test; 2 hold their own tests$/m);
});

test("the recount reads a root holding a test tree, whose files are in no namesake count", (t) => {
  const fn = (name) => `export function ${name}() {\n  return 1;\n}\n`;
  const run = recountOf(t, {
    "pkg/a.js": fn("a"),
    "pkg/b.js": fn("b"),
    "pkg/c.js": fn("c"),
    "pkg/a.test.js": 'import { test } from "vitest";\ntest("a", () => {});\n',
    ...Object.fromEntries([0, 1, 2, 3].map((i) => [`pkg/test/apps/basic/r${i}.js`, fn(`r${i}`)])),
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.section, /^- pkg: 8 \.js; 1 vitest spec; 1 of 3 has a namesake test$/m);
});

test("the recount reads a root that names its source after two kinds of file this tool does not read", (t) => {
  const run = recountOf(t, {
    ...Object.fromEntries([0, 1, 2, 3, 4, 5].flatMap((i) => [[`pkg/locale/l${i}/a.mo`, `mo ${i}\n`], [`pkg/locale/l${i}/a.po`, `po ${i}\n`]])),
    ...Object.fromEntries([0, 1, 2, 3].map((i) => [`pkg/m${i}.py`, `def f${i}():\n    return ${i}\n`])),
    "pkg/README.txt": "pkg\n",
    "tests/test_m0.py": "def test_f0():\n    assert True\n",
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.section, /^- pkg: 6 \.mo, 6 \.po, 4 \.py and 1 other; 1 of 4 has a namesake test$/m);
});

test("the recount reads a root of components then modules, which prints a namesake clause for each", (t) => {
  const vitest = (name) => `import { test } from "vitest";\ntest("${name}", () => {});\n`;
  const run = recountOf(t, {
    ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [`src/ui/C${i}.vue`, `<script setup lang="ts">\nconst a = ${i}\n</script>\n<template><p>{{ a }}</p></template>\n`])),
    ...Object.fromEntries([0, 1, 2].map((i) => [`src/ui/m${i}.ts`, `export const m${i} = ${i};\n`])),
    ...Object.fromEntries(["C0", "C1", "m0", "m1"].map((n) => [`src/ui/__tests__/${n}.test.ts`, vitest(n)])),
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(
    run.section,
    /^- src\/ui: 8 \.vue, 7 \.ts; 4 vitest specs under __tests__; 2 of 8 \.vue files have a namesake test under src\/ui\/__tests__; 2 of 3 \.ts files have a namesake test under src\/ui\/__tests__$/m
  );
  assert.match(run.section, /^- tests: 4 vitest specs under src\/ui\/__tests__; 2 of 8 \.vue files under src\/ui have a namesake test; 2 of 3 \.ts files under src\/ui have a namesake test$/m);
});

test("the recount reads a root whose second kind of file is under the floor: one namesake clause, and two where a test credits one of the few", (t) => {
  const vitest = (name) => `import { test } from "vitest";\ntest("${name}", () => {});\n`;
  const holding = (tests) => ({
    ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [`src/ui/C${i}.vue`, `<script setup lang="ts">\nconst a = ${i}\n</script>\n<template><p>{{ a }}</p></template>\n`])),
    "src/ui/index.ts": "export const all = 8;\n",
    "src/ui/types.ts": "export const kinds = 2;\n",
    ...Object.fromEntries(tests.map((n) => [`src/ui/__tests__/${n}.test.ts`, vitest(n)])),
  });

  const bare = recountOf(t, holding(["C0", "C1"]));
  assert.equal(bare.status, 0, bare.stderr);
  assert.match(bare.section, /^- src\/ui: 8 \.vue, 4 \.ts; 2 vitest specs under __tests__; 2 of 8 have a namesake test under src\/ui\/__tests__$/m);
  assert.match(bare.section, /^- tests: 2 vitest specs under src\/ui\/__tests__; 2 of 8 \.vue files under src\/ui have a namesake test$/m);

  const credited = recountOf(t, holding(["C0", "C1", "index"]));
  assert.equal(credited.status, 0, credited.stderr);
  assert.match(
    credited.section,
    /^- src\/ui: 8 \.vue, 5 \.ts; 3 vitest specs under __tests__; 2 of 8 \.vue files have a namesake test under src\/ui\/__tests__; 1 of 2 \.ts files has a namesake test$/m
  );
  assert.match(credited.section, /^- tests: 3 vitest specs under src\/ui\/__tests__; 2 of 8 \.vue files under src\/ui have a namesake test; 1 of 2 \.ts files under src\/ui has a namesake test$/m);
});

test("the recount counts a root named tests, which prints with a slash so it is not the tests line", (t) => {
  // ripgrep's 22 files under `tests` were read as the tests line and left out of the sum.
  const run = recountOf(t, {
    ...Object.fromEntries([0, 1, 2, 3].map((i) => [`src/m${i}.js`, `export const m${i} = ${i};\n`])),
    ...Object.fromEntries([0, 1].map((i) => [`tests/m${i}.test.js`, `import { test } from "node:test";\ntest("m${i}", () => {});\n`])),
    ...Object.fromEntries([0, 1, 2].map((i) => [`tests/data/d${i}.txt`, "x\n"])),
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.section, /^- tests\/: 3 \.txt, 2 \.js; 2 node:test specs$/m);
  assert.match(run.section, /^- tests: 2 node:test specs under tests; /m);
  assert.equal(run.section.split("\n").filter((line) => line.startsWith("- tests: ")).length, 1, "one bullet carries the label");
});

test("the recount holds the clause on a test directory this tool cannot read to its own count", (t) => {
  const run = recountOf(t, {
    ...Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [`regress/case-${i}.sh`, `#!/bin/sh\necho ${i}\n`])),
    "regress/image_test.py": "import pytest\n\n\ndef test_image():\n    assert True\n",
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.section, /^- tests: 1 [\w ]+ under regress; only 1 of 7 source files under regress was recognised as a test$/m);
});

test("a root label the renderer printed reads back to the path it was printed from", () => {
  const paths = ["src", "tests", 'a "b" c: d', "lib/my pkg (files at this level)", 'x\\" y (files at this level)'];
  const layout = {
    size: 100,
    minFiles: 3,
    roots: paths.map((path) => ({ path, dir: path, files: 4, source: 4, exts: [[".js", 4]], other: 0, jsx: 0, jsxExt: null, tests: [], testRoot: false })),
    more: { roots: 0, files: 0 },
    tests: [],
    principles: [],
  };
  const bullets = renderLayout(layout).filter((l) => l.startsWith("- "));

  assert.deepEqual(
    bullets.map((l) => pathOfRootLabel(l.slice(2, 2 + rootLabelEnd(l.slice(2))))),
    paths
  );
});

test("the recount reads a root whose name is quoted, a separator inside the quotes included", needsColonInNames, (t) => {
  const node = (name) => `import { test } from "node:test";\ntest("${name}", () => {});\n`;
  const run = recountOf(t, {
    ...Object.fromEntries([0, 1, 2, 3].map((i) => [`a: b/m${i}.js`, `export const m${i} = ${i};\n`])),
    ...Object.fromEntries([0, 1, 2].map((i) => [`src/n${i}.js`, `export const n${i} = ${i};\n`])),
    ...Object.fromEntries([0, 1].map((i) => [`test/m${i}.test.js`, node(`m${i}`)])),
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.section, /^- "a: b": 4 \.js; 2 of 4 have a namesake test under test$/m);
  assert.match(run.section, /^- tests: 2 node:test specs under test; 2 of 4 \.js files under "a: b" have a namesake test$/m);
});

test("a corpus directory that cannot be listed is refused by name, not with a stack", () => {
  const run = spawnSync(process.execPath, [script, join(tmpdir(), "anatomiya-no-such-corpus")], { encoding: "utf8" });

  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr.split("\n")[0], /anatomiya-no-such-corpus cannot be listed/);
  assert.doesNotMatch(run.stderr, /\n\s+at /, "no stack trace");
});

test("the recount holds sibling modules to the producers, so a fixture under a test tree is in neither count", (t) => {
  const component = (name) => `export default function ${name}() {\n  return <div />;\n}\n`;
  const run = recountOf(t, {
    "ui/C0.tsx": component("C0"),
    "ui/C1.tsx": component("C1"),
    "ui/C2.tsx": component("C2"),
    "ui/types.ts": "export type T = string;\n",
    "ui/__tests__/fixtures.ts": "export const data = 1;\n",
    "ui/__tests__/C0.test.tsx": 'describe("C0", () => {\n  it("renders", () => {});\n});\n',
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.section, /^- ui: .*; 1 sibling module\b/m);
});
