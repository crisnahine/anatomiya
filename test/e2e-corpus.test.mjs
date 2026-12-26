import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { needsPosixSeparators, needsSymlinks, needsUnreadableDirs, removeTree } from "./platform.mjs";
import { git, initWithCommit, scratch } from "./git-worktrees.mjs";
import { FACTS_PATH, FACTS_SCHEMA } from "../plugins/anatomiya/lib/facts.mjs";
import { scanJson, scanSummary } from "../plugins/anatomiya/lib/summary.mjs";
import { layoutSummary } from "../plugins/anatomiya/lib/render-layout.mjs";
import {
  COLUMNS,
  areaProblems,
  baseOf,
  checkDirs,
  cochangeCell,
  cochangePlan,
  copyDependencies,
  dependencyProblems,
  factsProblems,
  findingPaths,
  namesTheProbe,
  overviewProblems,
  parseArgs,
  probeBody,
  probeCell,
  probePlan,
  readJson,
  rootsColumn,
  rootsProblems,
  rootsPrinted,
  rosterCounts,
  summaryProblems,
  tableOf,
  timeless,
  writtenProblems,
  wroteProblems,
} from "../scripts/e2e-corpus.mjs";
import { semanticCell } from "../scripts/cells.mjs";

/** What a scan of a pinned Rails repository prints, line for line. */
const SCAN = [
  "252 files, 32 areas, 517ms, root /tmp/e2e/errbit",
  "0 of 71 claims stated, they print as counts",
  "layout: 7 roots, 7 folded, tests: 100 rspec under spec; roster lines: 0 areas with imports, 0 with reuse, 0 with calls elsewhere",
  "baseline 4bd14f9f, 0 files changed since the pin (measured against origin/HEAD)",
  "9 files in no area: at the repository root, under the per-directory floor, or under a name no glob can spell",
  "wrote 33 files",
  "a running session gets the new overview on its next prompt or tool call, and a new session, a compaction or /clear loads the whole map",
  "",
].join("\n");

/** The same scan as the record `--format json` prints. */
const RECORD = {
  schema: 1,
  files: 252,
  areas: 32,
  durationMs: 517,
  root: "/tmp/e2e/errbit",
  claims: { stated: 0, matchingDefault: 0, total: 71 },
  layoutLine: "layout: 7 roots, 7 folded, tests: 100 rspec under spec; roster lines: 0 areas with imports, 0 with reuse, 0 with calls elsewhere",
  baseline: { status: "ok", sha: "4bd14f9f0000000000000000000000000000abcd", drift: 0, baseRef: null, countsOnly: false },
  wrote: 33,
};

test("the harness reads the fields the scan's record answers", () => {
  const s = readJson(JSON.stringify(RECORD));

  assert.deepEqual(summaryProblems(s), []);
  assert.equal(s.files, 252);
  assert.equal(s.areas, 32);
  assert.equal(s.claims.stated, 0);
  assert.equal(s.claims.total, 71);
  assert.equal(s.baseline.sha, RECORD.baseline.sha);
  assert.equal(s.wrote, 33);
  // The table's roots column is what the scan printed, so it comes off the
  // layout line rather than from a second count of the areas.
  assert.equal(rootsPrinted(s), 7);
  assert.equal(rootsPrinted({ layoutLine: null }), null);
  // A layout line the reader cannot parse printed `null/-/-` in the table with
  // no failure, on a run nobody watches. The truncation sentence is the one
  // layout line that legitimately carries no count.
  assert.deepEqual(rootsProblems(s), []);
  assert.deepEqual(rootsProblems({ layoutLine: "layout: not counted, the scan was truncated" }), []);
  // Off the writer as well as the literal: the harness once spelled this
  // sentence for itself, and a reworded one would have failed every truncated
  // repository.
  assert.deepEqual(rootsProblems({ layoutLine: layoutSummary({ truncated: true }) }), []);
  for (const rel of ["scripts/e2e-corpus.mjs", "scripts/measure-layout.mjs"]) {
    assert.doesNotMatch(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"), /not counted, the scan was truncated/, `${rel} spells the writer's sentence`);
  }
  assert.deepEqual(rootsProblems({ layoutLine: "layout: seven roots, 0 folded" }), [
    'the layout line does not open with a roots count: "layout: seven roots, 0 folded"',
  ]);
  assert.equal(readJson("wrote 33 files"), null, "a run that printed lines is not a record");
});

test("the record the scan really writes answers every field the harness reads", () => {
  // The fixture above is hand-written, so a renamed field would go red in
  // `summary.test.mjs` and quietly start reporting "no claims" here, on a run
  // nobody watches. Through the writer, so what is read is what a scan prints.
  const record = readJson(
    scanJson(
      scanSummary(
        {
          root: "/repo",
          durationMs: 12,
          corpus: { files: 40, untracked: 0, truncated: false },
          areas: [{ path: "src", dimensions: [] }],
          layout: { truncated: false, roots: ["."], more: { roots: 0 }, tests: [] },
          baseline: { status: "unpinned", sha: null, countsOnly: true, baseRef: null, drift: null },
          parse: { crashed: 0, failed: 0, syntaxErrors: 0, skipped: 0, missingStripper: false },
          authors: { error: null },
        },
        {
          uncovered: 0, orphaned: 0, barren: 0, unreadable: [], held: [], blind: false,
          targets: {
            claude: { write: [{ name: "anatomiya-overview.md", body: "" }], remove: [], staged: [], foreign: [], unknown: [], replaced: [], unreadableRules: [], listed: true },
          },
        }
      )
    )
  );

  assert.deepEqual(summaryProblems(record), []);
  assert.equal(rootsPrinted(record), 1, "the writer's own layout line opens with the roots count");
});

test("a record missing a field says which field, rather than reading as zero", () => {
  assert.deepEqual(summaryProblems({ wrote: 3 }), [
    "no file count",
    "no area count",
    "no claims",
    "no layout line",
    "no baseline",
  ]);
});

test("two runs of unchanged source differ only in the duration", () => {
  const again = SCAN.replace("517ms", "1004ms");

  assert.equal(timeless(again), timeless(SCAN));
  assert.notEqual(timeless(again.replace("252 files", "251 files")), timeless(SCAN));
});

const front = ["---", "generator: anatomiya", "---", ""];

test("an overview at the bound passes and one line past it does not", () => {
  const body = (n) => [...front, "## What lives where", ...Array.from({ length: n - 2 }, (_, i) => `- d${i}: 2 .ts`)];

  assert.deepEqual(overviewProblems(body(40).join("\n")), []);
  assert.deepEqual(overviewProblems(body(41).join("\n")), ["the overview has 41 body lines, past 40"]);
});

test("an overview carrying a paths key is refused, since it would load only beside those paths", () => {
  const body = ["---", "generator: anatomiya", "paths:", '  - "src/**/*.ts"', "---", "", "## What lives where"];
  assert.deepEqual(overviewProblems(body.join("\n")), ["the overview carries a paths key, so it no longer loads on every turn"]);
  const inline = ["---", "generator: anatomiya", "paths: []", "---", "", "## What lives where"];
  assert.deepEqual(overviewProblems(inline.join("\n")), ["the overview carries a paths key, so it no longer loads on every turn"]);
});

test("an overview with no layout section says so, and the truncation notice stands in for one", () => {
  assert.deepEqual(overviewProblems([...front, "# Repository map"].join("\n")), [
    'the overview has neither "## What lives where" nor the truncation notice',
  ]);
  assert.deepEqual(
    overviewProblems([...front, "layout: not counted, the scan was truncated"].join("\n")),
    []
  );
});

test("an area file with no paths pattern loads on every turn, which is the one thing it may not do", () => {
  const noKey = ["---", "generator: anatomiya", "---", "", "# lib  4 files"].join("\n");
  const emptyKey = ["---", "generator: anatomiya", "paths:", "---", "", "# lib  4 files"].join("\n");

  assert.deepEqual(areaProblems("a.md", noKey), ['"a.md" has no paths pattern, so it loads on every turn']);
  assert.deepEqual(areaProblems("a.md", emptyKey), ['"a.md" has no paths pattern, so it loads on every turn']);
  assert.deepEqual(areaProblems("a.md", ["---", "generator: anatomiya", "paths:", '  - "lib/*.ts"', "---", "", "# lib"].join("\n")), []);
});

test("a paths list past the bound is the documented exemption, and the body it carries is not", () => {
  // The globs are delivery: one dropped to save a line mis-delivers the whole
  // file, so the list is exempt and everything under it is not.
  const globs = Array.from({ length: 60 }, (_, i) => `  - "d${i}/*.ts"`);
  const head = ["---", "generator: anatomiya", "paths:", ...globs, "---", ""];

  assert.deepEqual(areaProblems("wide.md", [...head, "# wide  9 files"].join("\n")), []);

  const long = [...head, ...Array.from({ length: 40 }, (_, i) => `line ${i}`)];
  assert.deepEqual(areaProblems("wide.md", long.join("\n")), [
    '"wide.md" has 41 body lines, past 40',
    '"wide.md" is 105 lines with 60 globs',
  ]);
});

const facts = (over = {}) => ({
  schema: FACTS_SCHEMA,
  layout: { roots: [], more: { roots: 0, files: 0 }, tests: [] },
  areas: [{ id: "a1", path: "lib", kinds: { exts: [[".mjs", 9]] }, imports: [], reused: null, dimensions: [] }],
  ...over,
});

test("a facts record is read against the schema this build writes", () => {
  const p = FACTS_PATH;
  assert.deepEqual(factsProblems(facts()), []);
  assert.deepEqual(factsProblems(facts({ schema: 10 })), [`${p} is schema 10, not ${FACTS_SCHEMA}`]);
  assert.deepEqual(factsProblems(facts({ layout: null })), [`${p} carries no layout`]);
  assert.deepEqual(factsProblems(facts({ areas: [{ id: "a1", path: "lib", kinds: null, dimensions: [] }] })), [
    `${p} area "lib" carries no kinds`,
  ]);
});

test("the roster counts the areas that answered each sibling question, not the ones that were asked", () => {
  // Null is an area with no static import surface, which was never asked. An
  // empty list is an area that was asked and imports nothing.
  assert.deepEqual(rosterCounts(facts()), { imports: 1, reused: 0 });
});

/* --- the synthetic violation --- */

const dim = (key, over = {}) => ({ key, states: "claim", directive: "x", learned: "snake_case", ...over });

const rubyArea = (dimensions) => ({
  id: "a1",
  path: "app/models",
  kinds: { exts: [[".rb", 14]] },
  imports: null,
  reused: null,
  dimensions,
});

test("the probe breaks the learned naming class the map actually stated", () => {
  const plan = probePlan({ areas: [rubyArea([dim("file_naming_case")])] });

  assert.equal(plan.dimension, "file_naming_case");
  assert.equal(plan.learned, "snake_case");
  assert.equal(plan.path, "app/models/ZzProbeFile.rb");
  assert.match(plan.body, /^#/);
});

test("a probe for an area at the repository root is a file at the root", () => {
  const plan = probePlan({ areas: [{ ...rubyArea([dim("file_naming_case")]), path: "." }] });

  assert.equal(plan.path.includes("/"), false, plan.path);
});

test("the probe spells the other class in each direction the learning can go", () => {
  const at = (learned) => probePlan({ areas: [rubyArea([dim("file_naming_case", { learned })])] }).path;

  assert.equal(at("PascalCase"), "app/models/zz_probe_file.rb");
  assert.equal(at("camelCase"), "app/models/ZzProbeFile.rb");
  assert.equal(at("kebab-case"), "app/models/ZzProbeFile.rb");
});

test("a Ruby base row gets a class body and a filename that votes for no class at all", () => {
  // The filename must not answer the naming row too, or the finding this probe
  // is looking for is not the finding it reads back.
  const plan = probePlan({ areas: [rubyArea([dim("class_base", { learned: "ApplicationRecord" })])] });

  assert.equal(plan.dimension, "class_base");
  assert.equal(plan.path, "app/models/zzprobe.rb");
  assert.match(plan.body, /^class ZzProbe < NotTheBase\b/);
});

test("a JavaScript base row extends something the repository does not", () => {
  const area = { id: "a", path: "src", kinds: { exts: [[".ts", 20]] }, dimensions: [dim("extends_base", { learned: "Component" })] };
  const plan = probePlan({ areas: [area] });

  assert.equal(plan.path, "src/zzprobe.ts");
  assert.match(plan.body, /^class ZzProbe extends NotTheBase\b/);
});

test("a tree-sitter base row gets a class that inherits something the repository does not, read back through its grammar", async () => {
  const { parseTreeFile } = await import("../plugins/anatomiya/lib/tree-sitter-file.mjs");
  for (const [lang, ext] of [["python", ".py"], ["php", ".php"], ["java", ".java"], ["csharp", ".cs"], ["kotlin", ".kt"]]) {
    const area = { id: "a", path: "src", kinds: { exts: [[ext, 20]] }, dimensions: [dim("class_inherits", { learned: "Model" })] };
    const plan = probePlan({ areas: [area] });

    assert.equal(plan.dimension, "class_inherits", lang);
    const read = await parseTreeFile(plan.body, plan.path, lang);
    assert.deepEqual((read.hits.class_inherits ?? []).map((h) => h.class), ["NotTheBase"], lang);
  }
});

test("the probe is of the kind of file the row was learned over, and only that row's finding answers it", () => {
  const mixed = (learnedKind) => ({ ...rubyArea([dim("file_naming_case", { learnedKind })]), kinds: { exts: [[".sh", 40], [".c", 30], [".ts", 20]] } });
  const pathFor = (kind) => probePlan({ areas: [mixed(kind)] }).path;
  assert.deepEqual([pathFor("module"), pathFor("text shell"), pathFor("text c")], ["app/models/ZzProbeFile.ts", "app/models/ZzProbeFile.sh", "app/models/ZzProbeFile.c"]);

  const plan = probePlan({ areas: [mixed("module")] });
  const found = (dimension) => namesTheProbe({ findings: [{ path: plan.path, dimension }] }, plan);
  assert.deepEqual([found("file_opening"), found("file_naming_case"), namesTheProbe({ findings: [] }, null)], [false, true, false]);
});

test("a row the map suppressed states nothing, so there is nothing to break", () => {
  const suppressed = probePlan({ areas: [rubyArea([dim("file_naming_case", { states: null, directive: null })])] });
  const byDefault = probePlan({ areas: [rubyArea([dim("file_naming_case", { matchesDefault: true })])] });

  assert.equal(suppressed, null);
  assert.equal(byDefault, null);
});

test("an area whose dominant extension the check would not read is not where the probe goes", () => {
  // `dimensionsFor` decides what a check opens, and the probe has to land in a
  // language it opens or the file is never examined and the run reads clean.
  const yaml = { id: "a", path: "config", kinds: { exts: [[".yml", 30]] }, dimensions: [dim("file_naming_case")] };
  const both = [yaml, rubyArea([dim("file_naming_case")])];

  assert.equal(probePlan({ areas: [yaml] }), null);
  assert.equal(probePlan({ areas: both }).path, "app/models/ZzProbeFile.rb");
});

const shipsWith = (o = {}) => ({
  producer: "lib/rubocop/cop/style/*.rb",
  companion: { kind: "edits", path: "config/default.yml" },
  candidates: 100, conforming: 100, newest: [20, 20], authors: 22, authorsRequired: 2, lift: 9.5,
  files: [266, 299], area: "lib/rubocop/cop", gate: null, directive: true,
  ...o,
});

test("the co-change probe adds one producer of a stated claim and none of its companion", () => {
  const plan = cochangePlan({ areas: [], layout: { cochange: { claims: [shipsWith({ gate: "evidence", directive: false, producer: "app/*.rb" }), shipsWith()] } } });

  assert.equal(plan.path, "lib/rubocop/cop/style/zz_cochange_probe.rb");
  assert.equal(plan.producer, "lib/rubocop/cop/style/*.rb");
  assert.equal(plan.body, "");
  // A class spanning sibling directories gets a new sibling, and the root's a file at the root.
  assert.equal(cochangePlan({ layout: { cochange: { claims: [shipsWith({ producer: "plugins/*/*.json" })] } } }).path, "plugins/zzcochange/zz_cochange_probe.json");
  assert.equal(cochangePlan({ layout: { cochange: { claims: [shipsWith({ producer: "*.md" })] } } }).path, "zz_cochange_probe.md");
});

test("a repository that states no co-change claim says so in its own column", () => {
  assert.equal(cochangePlan({ layout: { cochange: { claims: [shipsWith({ gate: "evidence", directive: false })] } } }), null);
  assert.equal(cochangePlan({ layout: null }), null);
  assert.equal(cochangeCell(null), "n.a. (no claim stated)");
  const plan = cochangePlan({ layout: { cochange: { claims: [shipsWith()] } } });
  const report = (dimension, path) => ({ findings: [{ dimension, path, severity: "FIX" }] });
  // The severity rides along, so the column shows which rung the probe landed on.
  assert.equal(cochangeCell(plan, report("cochange", plan.path)), "yes FIX lib/rubocop/cop/style/*.rb");
  assert.equal(cochangeCell(plan, report("file_naming_case", plan.path)), "no");
  assert.equal(cochangeCell(plan, null), "no");
});

test("the report's finding paths are read off its findings and nothing else", () => {
  const report = {
    counts: { "MUST-FIX": 1, FIX: 0, NIT: 1 },
    findings: [
      { severity: "MUST-FIX", path: "app/models/ZzProbeFile.rb", line: 1, claim: "files here are named snake_case" },
      { severity: "NIT", path: "app/models/other.rb", line: 12, claim: "classes here inherit ApplicationRecord" },
    ],
  };

  assert.deepEqual(findingPaths(report), ["app/models/ZzProbeFile.rb", "app/models/other.rb"]);
});

/* --- the report --- */

test("the table prints one row per repository, in the order they ran", () => {
  const rows = [
    { repo: "errbit", files: 252, areas: 32, stated: 0, roots: 7, wrote: 33, stable: "yes", pin: "ok", clean: 0, probe: "n.a.", cochange: "n.a. (no claim stated)", semantic: "off no-dependencies", seconds: 4.1 },
  ];

  const out = tableOf(rows).split("\n");
  assert.equal(out[0], `| ${COLUMNS.join(" | ")} |`);
  assert.equal(out[1], `|${COLUMNS.map(() => "---").join("|")}|`);
  assert.equal(out[2], "| errbit | 252 | 32 | 0 | 7 | 33 | yes | ok | 0 | n.a. | n.a. (no claim stated) | off no-dependencies | 4.1 |");
});

test("the arguments name a corpus and a scratch directory, and refuse anything else", () => {
  assert.deepEqual(parseArgs(["/corpus", "/scratch"]), { corpus: "/corpus", scratch: "/scratch", only: null, targets: null, frozen: null });
  assert.equal(parseArgs(["/corpus", "/scratch", "--frozen", "abc123"]).frozen, "abc123");
  assert.deepEqual(parseArgs(["/corpus", "/scratch", "--only", "a,b"]).only, "a,b");
  assert.match(parseArgs(["/corpus"]).error, /scratch directory/);
  assert.match(parseArgs([]).error, /corpus directory/);
  assert.equal(parseArgs(["--wat", "/c", "/s"]).code, "ERR_PARSE_ARGS_UNKNOWN_OPTION");
  // A third path was dropped without a word.
  assert.match(parseArgs(["/c", "/s", "/x"]).error, /two directories/);
});

test("--targets is handed to the first scan as written, and a name no scan takes is refused before any clone", () => {
  assert.equal(parseArgs(["/corpus", "/scratch", "--targets", "cursor,copilot"]).targets, "cursor,copilot");
  assert.match(parseArgs(["/corpus", "/scratch", "--targets", "windsurf"]).error, /unknown target: windsurf/);
  assert.match(parseArgs(["/corpus", "/scratch", "--targets"]).error, /--targets/);
});

test("--only with nothing after it is an error, not a run of everything", () => {
  // It read the next argument, which was not there, and a run that was meant
  // to be one repository silently became all thirty-six.
  assert.match(parseArgs(["/corpus", "/scratch", "--only"]).error, /--only/);
});

test("a scratch directory that overlaps the corpus, or already holds entries, is refused", needsPosixSeparators, () => {
  assert.equal(checkDirs("/corpus", "/scratch", []), null);
  assert.match(checkDirs("/corpus", "/corpus", []), /same directory/);
  // The nested case: the clones land inside the corpus this run may not write.
  assert.match(checkDirs("/corpus", "/corpus/scratch", []), /inside the corpus/);
  // The swapped arguments: the corpus is what the removal would walk.
  assert.match(checkDirs("/scratch/corpus", "/scratch", []), /removes/);
  assert.match(checkDirs("/corpus", "/scratch", ["whitehall", "eslint"]), /2 entries/);
  assert.equal(checkDirs("/corpus", "/corpus-scratch", []), null, "a shared prefix is not a parent");
});

test("a scratch directory holding one dotfile is refused, and the message names it", () => {
  // `.DS_Store` is the entry a mac puts there by looking at the directory, and
  // a refusal that would not say which entry reads as a bug in the guard.
  const refused = checkDirs("/corpus", "/scratch", [".DS_Store"]);

  assert.match(refused, /1 entry/);
  assert.match(refused, /\.DS_Store/);
});

test("a scratch directory that reaches the corpus through a symlink is refused", (t) => {
  // Lexically the two are siblings. `resolve` normalises `..` and never follows
  // a link, which is the repository's own reason for realpathing both sides.
  const home = mkdtempSync(join(tmpdir(), "e2e-dirs-"));
  t.after(() => removeTree(home));
  const corpus = join(home, "corpus");
  mkdirSync(join(corpus, "inner"), { recursive: true });
  const scratch = join(home, "scratch");
  symlinkSync(join(corpus, "inner"), scratch);

  assert.match(checkDirs(corpus, scratch, []), /inside the corpus/);
  assert.match(checkDirs(scratch, corpus, []), /removes/);
});

test("the roots column is one string, whether or not the record was read", () => {
  assert.equal(rootsColumn(7, { imports: 5, reused: 4 }), "7/5/4");
  assert.equal(rootsColumn(7), "7/-/-");
});

test("the write line's count has to be the number of files in the rules directory", () => {
  assert.deepEqual(wroteProblems(2, ["anatomiya-overview.md", "anatomiya-lib.md"]), []);
  assert.match(wroteProblems(2, ["anatomiya-overview.md"])[0], /wrote 2 .* holds 1 generated files/);
});

test("the probe lands inside the population a narrowed row learned over", () => {
  // A naming row learned over the files that hold JSX says nothing about one
  // that does not, so a bare comment planted in a components directory breaks
  // nothing and the probe reads back as the check going quiet. Three
  // repositories failed the run that way before the body carried an element.
  const jsxArea = (over) => ({
    id: "a2",
    path: "src/components",
    kinds: { exts: [[".tsx", 40]] },
    imports: null,
    reused: null,
    dimensions: [dim("file_naming_case", { learned: "PascalCase", ...over })],
  });

  const narrowed = probePlan({ areas: [jsxArea({ learnedKind: "jsx" })] });
  assert.equal(narrowed.path, "src/components/zz_probe_file.tsx");
  assert.match(narrowed.body, /<div \/>/, narrowed.body);

  // A row that narrowed nothing keeps the bare comment: nothing about the file
  // has to hold JSX for it to answer.
  const whole = probePlan({ areas: [jsxArea({})] });
  assert.equal(whole.path, "src/components/zz_probe_file.tsx");
  assert.doesNotMatch(whole.body, /<div \/>/);

  // Ruby cannot carry an element whatever the record says.
  const ruby = probePlan({ areas: [rubyArea([dim("file_naming_case", { learnedKind: "jsx" })])] });
  assert.match(ruby.body, /^#/);
});

test("a glob ending in a bare /** is refused, since an exclusion under it silently does nothing", () => {
  // The matcher strips a trailing /** before matching, so "app/**" excludes the
  // directory itself and nothing under it can be re-included.
  const body = ["---", "generator: anatomiya", "paths:", '  - "app/**"', "---", "", "# app"].join("\n");
  assert.deepEqual(areaProblems("a.md", body), ['"a.md" has a glob ending in a bare /**: app/**']);
});

test("what a scan wrote is held to the count it printed and to every rule the corpus run keeps", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "e2e-written-"));
  t.after(() => removeTree(repo));
  mkdirSync(join(repo, ".claude/rules"), { recursive: true });
  mkdirSync(join(repo, ".claude/anatomiya"), { recursive: true });
  writeFileSync(join(repo, ".claude/rules/anatomiya-overview.md"), [...front, "## What lives where"].join("\n"));
  writeFileSync(join(repo, ".claude/rules/anatomiya-area-1.md"), ["---", "generator: anatomiya", "paths:", '  - "lib/**/*.ts"', "---", "", "# lib"].join("\n"));
  writeFileSync(join(repo, FACTS_PATH), JSON.stringify(facts()));

  const good = writtenProblems(repo, 2);
  assert.deepEqual(good.problems, []);
  assert.deepEqual([...good.written.keys()], [".claude/rules/anatomiya-area-1.md", ".claude/rules/anatomiya-overview.md"]);
  assert.equal(good.facts.schema, FACTS_SCHEMA);

  assert.match(writtenProblems(repo, 3).problems.join("\n"), /says it wrote 3 files/);
  writeFileSync(join(repo, FACTS_PATH), "{ half a record");
  assert.deepEqual(writtenProblems(repo, 2).problems, [`no readable ${FACTS_PATH} was written`]);
  rmSync(join(repo, FACTS_PATH));
  assert.deepEqual(writtenProblems(repo, 2).problems, [`no readable ${FACTS_PATH} was written`]);
  rmSync(join(repo, ".claude/rules/anatomiya-overview.md"));
  assert.match(writtenProblems(repo, 1).problems.join("\n"), /no anatomiya-overview\.md was written/);
});

test("what a scan wrote for Cursor and Copilot is listed and held to the same rules, once the scan says the target is on", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "e2e-written-"));
  t.after(() => removeTree(repo));
  const put = (rel, lines) => {
    mkdirSync(join(repo, rel, ".."), { recursive: true });
    writeFileSync(join(repo, rel), lines.join("\n"));
  };
  const key = ["---", "generator: anatomiya"];
  put(".claude/rules/anatomiya-overview.md", [...front, "## What lives where"]);
  put(".cursor/rules/anatomiya-overview.mdc", [...key, "alwaysApply: true", "---", "", "## What lives where"]);
  put(".cursor/rules/anatomiya-area-0123abcd.mdc", [...key, "globs: lib/**/*.ts", "alwaysApply: false", "---", "", "# lib"]);
  put(".cursor/rules/team.mdc", ["# the team's own"]);
  put(".github/instructions/anatomiya-overview.instructions.md", [...key, 'applyTo: "**"', "---", "", "## What lives where"]);
  put(".github/instructions/anatomiya-area-0123abcd.instructions.md", [...key, 'applyTo: "lib/**/*.ts"', "---", "", "# lib"]);
  put(FACTS_PATH, [JSON.stringify(facts())]);
  const on = { cursor: { state: "on", wrote: 2 }, copilot: { state: "on", wrote: 2 } };

  const good = writtenProblems(repo, 1, on);
  assert.deepEqual(good.problems, []);
  assert.deepEqual([...good.written.keys()], [
    ".claude/rules/anatomiya-overview.md",
    ".cursor/rules/anatomiya-area-0123abcd.mdc",
    ".cursor/rules/anatomiya-overview.mdc",
    ".github/instructions/anatomiya-area-0123abcd.instructions.md",
    ".github/instructions/anatomiya-overview.instructions.md",
  ]);

  // A target the scan did not report on is listed for the comparison and held to nothing.
  put(".github/instructions/anatomiya-area-89abcdef.instructions.md", [...key, 'applyTo: "**"', "---", "", "# app"]);
  assert.deepEqual(writtenProblems(repo, 1).problems, []);
  assert.deepEqual(writtenProblems(repo, 1, { ...on, copilot: { state: "off", wrote: 0 } }).problems, []);
  assert.equal(writtenProblems(repo, 1).written.size, 6);

  const copilot = writtenProblems(repo, 1, on).problems.join("\n");
  assert.match(copilot, /wrote 2 files and \.github\/instructions\/ holds 3 generated files/);
  assert.match(copilot, /"anatomiya-area-89abcdef\.instructions\.md" does not carry the scope GitHub Copilot matches an area file by/);

  put(".cursor/rules/anatomiya-area-0123abcd.mdc", [...key, "alwaysApply: true", "---", "", "# lib"]);
  assert.match(writtenProblems(repo, 1, on).problems.join("\n"), /"anatomiya-area-0123abcd\.mdc" does not carry the scope Cursor matches/);
  rmSync(join(repo, ".cursor/rules/anatomiya-overview.mdc"));
  assert.match(writtenProblems(repo, 1, on).problems.join("\n"), /no anatomiya-overview\.mdc was written/);
});

test("the semantic column says whether the checker ran, what it answered and why not", () => {
  assert.equal(semanticCell({ ran: true, status: "ok", reason: null, typedResolutionRate: 0.9064 }), "ok 90.6%");
  assert.equal(
    semanticCell({ ran: true, status: "degraded", reason: "no-tsconfig", typedResolutionRate: 0.12 }),
    "degraded no-tsconfig 12.0%"
  );
  // No property access anywhere is ok with no rate, and a rate of 0 is a rate.
  assert.equal(semanticCell({ ran: true, status: "ok", reason: null, typedResolutionRate: null }), "ok");
  assert.equal(semanticCell({ ran: true, status: "degraded", reason: "low-resolution", typedResolutionRate: 0 }), "degraded low-resolution 0.0%");
  assert.equal(semanticCell({ ran: false, status: null, reason: "no-dependencies", typedResolutionRate: null }), "off no-dependencies");
  // A facts record from before the tier carries no semantic key at all.
  assert.equal(semanticCell(undefined), "-");
});

/** A source repository ignoring its installs, and an empty directory to copy them into. */
function installed(t) {
  const home = scratch(t, "e2e-deps-");
  const source = join(home, "source");
  const clone = join(home, "clone");
  mkdirSync(clone);
  git(clone, "init", "-q");
  const write = (rel, body = "x\n") => {
    mkdirSync(join(source, rel, ".."), { recursive: true });
    writeFileSync(join(source, rel), body);
  };
  write(".gitignore", "node_modules/\ndist/\n");
  git(source, "init", "-q");
  write("node_modules/left-pad/index.js");
  write("packages/a/node_modules/b/index.js");
  write("dist/out.js");
  return { source, clone };
}

test("a clone gets every installed node_modules the source holds, and nothing else it ignores", async (t) => {
  // A clone carries tracked files only, so without this the checker read
  // no-dependencies in all 36 repositories and the corpus never ran it.
  const { source, clone } = installed(t);

  assert.deepEqual(await copyDependencies(source, clone), { copied: ["node_modules", "packages/a/node_modules"] });
  assert.equal(readFileSync(join(clone, "node_modules/left-pad/index.js"), "utf8"), "x\n");
  assert.equal(readFileSync(join(clone, "packages/a/node_modules/b/index.js"), "utf8"), "x\n");
  // The checker refuses a linked node_modules, so the copy has to be a directory.
  assert.ok(lstatSync(join(clone, "node_modules")).isDirectory());
  assert.throws(() => lstatSync(join(clone, "dist")), { code: "ENOENT" });
  // The clone does not carry the source's info/exclude or global excludes, so
  // the copy is excluded there too, or a scan counts it as untracked source.
  assert.equal(git(clone, "status", "--porcelain", "--untracked-files=all").toString(), "");
});

test("the clone's exclude names each install literally, on a line of its own", async (t) => {
  // A template's exclude can end without a newline, and a bracket in a
  // directory name is a character class unless it is escaped.
  const { source, clone } = installed(t);
  mkdirSync(join(source, "pk/[s]/node_modules/b"), { recursive: true });
  writeFileSync(join(source, "pk/[s]/node_modules/b/index.js"), "x\n");
  writeFileSync(join(source, ".gitignore"), "node_modules/\n");
  writeFileSync(join(clone, ".git/info/exclude"), "# last line");

  assert.deepEqual((await copyDependencies(source, clone)).copied, ["node_modules", "packages/a/node_modules", "pk/[s]/node_modules"]);
  assert.equal(git(clone, "status", "--porcelain", "--untracked-files=all").toString(), "");
  assert.match(readFileSync(join(clone, ".git/info/exclude"), "utf8"), /^# last line\n/);
});

test("a link the source tracks inside its install is left as the clone has it", needsSymlinks, async (t) => {
  // cpSync refuses to copy over an existing link, and the clone already holds
  // every tracked one.
  const { source, clone } = installed(t);
  mkdirSync(join(source, "node_modules/.pnpm/c"), { recursive: true });
  symlinkSync(".pnpm/c", join(source, "node_modules/c"));
  writeFileSync(join(source, ".gitignore"), "node_modules/*\n!node_modules/c\n");
  mkdirSync(join(clone, "node_modules"));
  symlinkSync(".pnpm/c", join(clone, "node_modules/c"));

  const out = await copyDependencies(source, clone);

  assert.equal(out.error, undefined);
  assert.equal(readlinkSync(join(clone, "node_modules/c")), ".pnpm/c");
  assert.equal(readFileSync(join(clone, "node_modules/left-pad/index.js"), "utf8"), "x\n");
});

test("a copy that fails names the install it stopped on", needsUnreadableDirs, async (t) => {
  const { source, clone } = installed(t);
  const locked = join(source, "node_modules/left-pad");
  chmodSync(locked, 0o000);
  let out;
  try {
    out = await copyDependencies(source, clone);
  } finally {
    // Before the scratch directory's own cleanup, which cannot remove it locked.
    chmodSync(locked, 0o755);
  }

  assert.match(out.error, /could not copy node_modules: EACCES/);
});

test("an install ignored by its contents rather than by its name is still copied whole", async (t) => {
  // With a tracked file inside, `node_modules/*` makes git list each package
  // rather than the directory.
  const { source, clone } = installed(t);
  writeFileSync(join(source, ".gitignore"), "node_modules/*\n!node_modules/.keep\npackages/a/node_modules/*\n");
  writeFileSync(join(source, "node_modules/.keep"), "");
  git(source, "add", ".gitignore", "node_modules/.keep");

  assert.deepEqual(await copyDependencies(source, clone), { copied: ["node_modules", "packages/a/node_modules"] });
  assert.equal(readFileSync(join(clone, "node_modules/left-pad/index.js"), "utf8"), "x\n");
});

test("an installed clone whose checker still reads no-dependencies fails the run", (t) => {
  // The copy is what lets the corpus run the checker; a clone that reads
  // no-dependencies after it is the blind run coming back.
  const clone = scratch(t, "e2e-deps-finding-");
  const off = (reason) => ({ ran: false, status: null, reason, typedResolutionRate: null });
  assert.deepEqual(dependencyProblems(clone, off("no-dependencies")), [], "nothing installed");
  // A root install of tool caches only is no install to the checker either.
  mkdirSync(join(clone, "node_modules/.vite"), { recursive: true });
  assert.deepEqual(dependencyProblems(clone, off("no-dependencies")), [], "caches only");
  mkdirSync(join(clone, "node_modules/left-pad"));
  assert.deepEqual(dependencyProblems(clone, off("no-dependencies")), [
    "node_modules holds packages, and the checker still read no-dependencies",
  ]);
  assert.deepEqual(dependencyProblems(clone, off("plain-javascript")), []);
  assert.deepEqual(dependencyProblems(clone, undefined), []);
});

test("a source with nothing installed copies nothing", async (t) => {
  const { source, clone } = installed(t);
  rmSync(join(source, "node_modules"), { recursive: true });
  rmSync(join(source, "packages"), { recursive: true });

  assert.deepEqual(await copyDependencies(source, clone), { copied: [] });
});

test("a source git cannot list is an error that says why, not a clone quietly left uninstalled", async (t) => {
  // Copying nothing reads no-dependencies again, which is the blind run this exists to end.
  const home = scratch(t, "e2e-deps-nogit-");
  mkdirSync(join(home, "plain"));

  assert.match((await copyDependencies(join(home, "plain"), home)).error, /could not list .*not a git repository/i);
  // A directory that is not there fails before git runs, and has no stderr to quote.
  assert.match((await copyDependencies(join(home, "missing"), home)).error, /could not list .*ENOENT/);
});

test("links inside an install are copied as the same links", needsSymlinks, async (t) => {
  // pnpm's node_modules is relative links into node_modules/.pnpm; a link
  // rewritten to the source's absolute path would read the corpus, not the clone.
  const { source, clone } = installed(t);
  mkdirSync(join(source, "node_modules/.pnpm/c/node_modules/c"), { recursive: true });
  symlinkSync(".pnpm/c/node_modules/c", join(source, "node_modules/c"));

  await copyDependencies(source, clone);

  assert.equal(readlinkSync(join(clone, "node_modules/c")), ".pnpm/c/node_modules/c");
});

test("a detached checkout is based on its commit, and only a repository with none has no base", (t) => {
  // A frozen copy at a sha is detached, and its row once read "no commits" and
  // counted as passed without running.
  const dir = scratch(t, "anatomiya-e2e-base-");
  git(dir, "init", "-q");
  assert.equal(baseOf(dir), null);
  initWithCommit(dir);
  const branch = git(dir, "symbolic-ref", "--short", "HEAD").toString().trim();
  assert.equal(baseOf(dir), branch);
  const sha = git(dir, "rev-parse", "HEAD").toString().trim();
  git(dir, "checkout", "-q", "--detach");
  assert.equal(baseOf(dir), sha);
});

test("a probe in each of the seven languages is a file its own grammar reads whole", async () => {
  const { parseTreeFile } = await import("../plugins/anatomiya/lib/tree-sitter-file.mjs");
  const { LANGUAGES } = await import("../plugins/anatomiya/lib/langs.mjs");
  const seven = LANGUAGES.filter((l) => l.engine === "tree-sitter");
  assert.equal(seven.length, 7);
  for (const { id, exts } of seven) {
    for (const key of ["file_naming_case", "class_base"]) {
      const body = probeBody(`.${exts[0]}`, key);
      if (body === null) continue;
      const read = await parseTreeFile(body, `src/zzprobe.${exts[0]}`, id);
      assert.equal(read.ok, true, `${id} ${key}: ${JSON.stringify(body)}`);
    }
    assert.equal(typeof probeBody(`.${exts[0]}`, "file_naming_case"), "string", id);
  }
  // A comment in the language's own character, never JavaScript's where the language has another.
  assert.match(probeBody(".py", "file_naming_case"), /^# e2e probe/);
  assert.match(probeBody(".php", "file_naming_case"), /^<\?php\n/);
  assert.match(probeBody(".go", "file_naming_case"), /^package \w+$/m);
  assert.match(probeBody(".py", "class_base"), /^class ZzProbe\(NotTheBase\):/);
  assert.match(probeBody(".cs", "class_base"), /^class ZzProbe : NotTheBase\b/);
  // Neither language has a class to give the wrong base.
  assert.equal(probeBody(".go", "class_base"), null);
  assert.equal(probeBody(".rs", "extends_base"), null);
});

test("a probe in a language read lexically is a comment in its own marker", async () => {
  const { readDefinitions } = await import("../plugins/anatomiya/lib/lexical-read.mjs");
  const { declOf, hostedBy, lexicalFactsOf } = await import("../plugins/anatomiya/lib/langs.mjs");
  for (const id of hostedBy("lexical")) {
    const { code, definitions } = readDefinitions(probeBody(`.${declOf(id).scratchExt}`, "file_naming_case"), id, lexicalFactsOf(id));
    assert.deepEqual([definitions, /[a-z]/i.test(code)], [[], false], id);
  }
  assert.equal(probeBody(".swift", "file_naming_case"), "// e2e probe\n");
  assert.equal(probeBody(".sh", "file_naming_case"), "# e2e probe\n");
});

test("the JavaScript and Ruby probes are the bodies they always were", () => {
  assert.equal(probeBody(".ts", "file_naming_case"), "// e2e probe\n");
  assert.equal(probeBody(".vue", "file_naming_case"), "// e2e probe\n");
  assert.equal(probeBody(".tsx", "file_naming_case", "jsx"), "// e2e probe\nexport const ZzProbeElement = () => <div />\n");
  assert.equal(probeBody(".rb", "file_naming_case", "jsx"), "# e2e probe\n");
  assert.equal(probeBody(".ts", "extends_base"), "class ZzProbe extends NotTheBase {}\n");
  assert.equal(probeBody(".rb", "class_base"), "class ZzProbe < NotTheBase\nend\n");
});

/* --- the seven languages' own rows --- */

const SEVEN_EXT = { python: ".py", php: ".php", go: ".go", java: ".java", csharp: ".cs", rust: ".rs", kotlin: ".kt" };
const areaOf = (ext, dimensions, path = "src/shop") => ({ id: "a1", path, kinds: { exts: [[ext, 12]] }, imports: null, reused: null, dimensions });
const row = (key, over = {}) => ({ key, states: "claim", directive: "x", candidates: 40, conforming: 40, ...over });
const inverse = (key, counterClaim) => row(key, { states: "counter", counterClaim, conforming: 0 });

test("where no naming or base row is stated, the probe breaks a row its language's own grammar is asked", async () => {
  const { parseTreeFile } = await import("../plugins/anatomiya/lib/tree-sitter-file.mjs");
  const { rowByKey } = await import("../plugins/anatomiya/lib/registry.mjs");
  const sitesOf = async (plan, lang, key) => {
    const read = await parseTreeFile(plan.body, plan.path, lang);
    assert.equal(read.ok, true, `${plan.path}: ${JSON.stringify(plan.body)}`);
    return (read.hits[key] ?? []).map((h) => h.conforming);
  };
  for (const [lang, ext] of Object.entries(SEVEN_EXT)) {
    for (const key of ["public_doc_comment", "declared_return_type", "caught_error_used", "logger_over_print"]) {
      const { langs, claim, counterClaim, counterUnjudged } = rowByKey(key);
      const stated = probePlan({ areas: [areaOf(ext, [row(key)])] });
      if (!langs.includes(lang)) {
        assert.equal(stated, null, `${key} is never asked of ${lang}`);
        continue;
      }
      assert.deepEqual([stated.dimension, stated.learned, stated.path], [key, claim, `src/shop/zzprobe${ext}`]);
      // Through the grammar: the file holds one site of the row, and it breaks the sentence the area states.
      assert.deepEqual(await sitesOf(stated, lang, key), [false], `${lang} ${key}`);
      if (typeof counterClaim !== "string") continue;
      const other = probePlan({ areas: [areaOf(ext, [inverse(key, counterClaim)])] });
      if (counterUnjudged) {
        assert.equal(other, null, `the check holds nobody to the inverse of ${key}`);
        continue;
      }
      assert.deepEqual([other.dimension, other.learned], [key, counterClaim]);
      assert.deepEqual(await sitesOf(other, lang, key), [true], `${lang} ${key}, the inverse`);
    }
  }
});

test("the doc row of a language read lexically is broken by an undocumented function, and by nothing where the area states the inverse", async () => {
  const { parseLexicalFile } = await import("../plugins/anatomiya/lib/lexical-file.mjs");
  const { rowByKey } = await import("../plugins/anatomiya/lib/registry.mjs");
  const { claim, counterClaim } = rowByKey("function_doc_comment");
  for (const [lang, ext] of [["c", ".c"], ["cpp", ".cc"], ["dart", ".dart"], ["lua", ".lua"], ["shell", ".sh"], ["swift", ".swift"]]) {
    const plan = probePlan({ areas: [areaOf(ext, [row("function_doc_comment")])] });
    assert.deepEqual([plan.dimension, plan.learned], ["function_doc_comment", claim], ext);
    const { hits } = parseLexicalFile(plan.body, plan.path, lang);
    assert.deepEqual(hits.function_doc_comment.map((h) => h.conforming), [false], `${ext}: ${JSON.stringify(plan.body)}`);
    assert.equal(probePlan({ areas: [areaOf(ext, [inverse("function_doc_comment", counterClaim)])] }), null, ext);
  }
});

test("a naming or base row is tried before a row of the seven, and a row nothing states breaks nothing", () => {
  // An area holding TypeScript beside Python states a row of each, and the older probe is the one it gets.
  const both = { ...areaOf(".ts", [row("public_doc_comment"), dim("file_naming_case")]), kinds: { exts: [[".ts", 8], [".py", 6]] } };
  assert.deepEqual([probePlan({ areas: [both] }).dimension, probePlan({ areas: [both] }).path], ["file_naming_case", "src/shop/ZzProbeFile.ts"]);
  // The filename row is not asked of the seven, so stated beside one of their rows it is passed over.
  const python = probePlan({ areas: [areaOf(".py", [dim("file_naming_case"), row("public_doc_comment")])] });
  assert.deepEqual([python.dimension, python.path], ["public_doc_comment", "src/shop/zzprobe.py"]);
  // Counted and not stated, a default the model already writes, or stated where the area's files are another language's.
  const quiet = [
    areaOf(".py", [row("public_doc_comment", { states: null, directive: null, candidates: 10, conforming: 5 })]),
    areaOf(".py", [row("public_doc_comment", { matchesDefault: true })]),
    areaOf(".md", [row("public_doc_comment")]),
    areaOf(".go", [row("declared_return_type")]),
  ];
  for (const area of quiet) assert.equal(probePlan({ areas: [area] }), null, JSON.stringify(area.dimensions));
  // The first area that states one is where the probe goes.
  assert.equal(probePlan({ areas: [...quiet, areaOf(".rs", [row("public_doc_comment")], "crates/core/src")] }).path, "crates/core/src/zzprobe.rs");
});

test("a repository with nothing to probe says which kind of nothing", () => {
  assert.equal(probeCell(null, { areas: [] }), "n.a. (no area)");
  assert.equal(probeCell(null, { areas: [areaOf(".go", [row("public_doc_comment", { states: null, directive: null })])] }), "n.a. (no claim stated)");
  assert.equal(probeCell(null, { areas: [areaOf(".ts", [row("swallowed_error")])] }), "n.a. (no stated row one file breaks)");
});
