import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

import { PROSE_NAMES, READS, RULES, avoidedWords, checkDocs, claims, context, documents, documentsFrom, citesRows, counted, doneFilesGone, pathsThatMoved, proseNamed, readGlossary, recordProblems, rowsCitedInCode, rowsCitedMissing, sitesOwed, tableSplits } from "../scripts/check-docs.mjs";
import { DECISIONS_DIR, indexRows, readRowFile } from "../scripts/decisions.mjs";
import { hostedBy, LANGUAGES } from "../plugins/anatomiya/lib/langs.mjs";
import { PARSE_OUTCOMES } from "../plugins/anatomiya/lib/parse.mjs";
import { REL } from "../scripts/plugins.mjs";
import { removeTree } from "./platform.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const row = (over = {}) => ({ key: "k", counterClaim: null, ...over });

const sites = (over = {}) => ({
  defaults: new Set(["k"]),
  intake: new Map([["k", { key: "k", status: "shipped" }]]),
  dropped: new Set(),
  eligible: new Set(),
  refused: new Set(["k"]),
  ...over,
});

test("a row that reached every site owes nothing", () => {
  assert.deepEqual(sitesOwed(row(), sites()), []);
  assert.deepEqual(sitesOwed(row({ counterClaim: "handlers are named" }), sites({ eligible: new Set(["k"]), refused: new Set() })), []);
});

test("every site the row missed is reported, not the first one", () => {
  // An author misses more than one at a time, and two of the sites fail far
  // from the row. Reporting one per run sends them round the loop per site.
  const owed = sitesOwed(row(), sites({ defaults: new Set(), intake: new Map(), refused: new Set() }));

  assert.deepEqual(owed.map((o) => o.site), [
    `${REL.anatomiya}/lib/model-defaults.json`,
    "docs/dimension-intake.md",
    "test/fixtures/counter-pins.mjs",
  ]);
});

test("a missing model-defaults entry names the seeder as its remedy", () => {
  const owed = sitesOwed(row(), sites({ defaults: new Set() }));

  assert.equal(owed.length, 1);
  assert.equal(owed[0].site, `${REL.anatomiya}/lib/model-defaults.json`);
  assert.match(owed[0].remedy, /npm run defaults:seed/);
});

test("the intake row and the counter pin are never handed a command to run", () => {
  // Both are review gates by decision (G2, C6). Naming a script beside them
  // would read as an offer to generate the decision they exist to force.
  const owed = sitesOwed(row({ counterClaim: "handlers are named" }), sites({ intake: new Map(), eligible: new Set() }));

  assert.equal(owed.length, 2);
  for (const o of owed) assert.doesNotMatch(o.remedy, /npm run/);
});

test("an intake row that does not say shipped is reported", () => {
  const owed = sitesOwed(row(), sites({ intake: new Map([["k", { key: "k", status: "planned" }]]) }));

  assert.equal(owed.length, 1);
  assert.match(owed[0].missing, /planned/);
});

test("a key that ships and is also dropped is reported", () => {
  const owed = sitesOwed(row(), sites({ dropped: new Set(["k"]) }));

  assert.equal(owed.length, 1);
  assert.match(owed[0].missing, /dropped/);
});

test("a row carrying a counter owes ELIGIBLE, and one refusing it owes REFUSED", () => {
  const carrying = sitesOwed(row({ counterClaim: "handlers are named" }), sites({ eligible: new Set(), refused: new Set(["k"]) }));
  assert.equal(carrying.length, 1);
  assert.match(carrying[0].missing, /ELIGIBLE/);

  const refusing = sitesOwed(row(), sites({ refused: new Set() }));
  assert.equal(refusing.length, 1);
  assert.match(refusing[0].missing, /REFUSED/);
});

/**
 * The checker run against a copy of this repository, so a test can break one
 * file and read what the checker says about it.
 */
/**
 * What git sees here, as absolute paths.
 *
 * A copy taken with `cp -r` carries whatever else is sitting in the tree, and
 * the gate under test reads the repository's own files. Filtering the copy
 * through this keeps the fixture a copy of the repository rather than of the
 * machine it was made on.
 */
function repositoryFiles() {
  try {
    return new Set(
      execFileSync("git", ["-C", ROOT, "ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
        .split("\n")
        .filter(Boolean)
        .map((rel) => join(ROOT, rel))
    );
  } catch {
    return null;
  }
}

// The gate under test fails where git cannot say, and a suite that dies at
// import over the same question is a file whose other 30 cases stop running
// with nothing said. A tree that is not a checkout is a real place to run this
// from: this repository is copied to one for review.
const REPOSITORY_FILES = repositoryFiles();
const needsCheckout = REPOSITORY_FILES
  ? {}
  : { skip: "git cannot list this tree, so there is no repository for the fixture to be a copy of" };
const isRepositoryFile = (src) => statSync(src).isDirectory() || REPOSITORY_FILES.has(src);

function repoCopy(t) {
  const dir = copyWithNoRepository(t);
  // Nothing is staged or committed: the sweep asks git for the working tree, and
  // a commit would need an identity this suite has no business setting on the
  // machine it runs on.
  execFileSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}

/** The copy as files alone, which is no tree the gate can ask git about. */
function copyWithNoRepository(t) {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-check-docs-"));
  t.after(() => removeTree(dir));

  const filter = REPOSITORY_FILES ? isRepositoryFile : undefined;
  // `test` whole: a status cell names a test by its bare file name, and the gate holds it to the tree.
  for (const part of ["plugins", "docs", "scripts", "test", "site", ".claude-plugin"]) {
    cpSync(join(ROOT, part), join(dir, part), { recursive: true, filter });
  }
  for (const f of readdirSync(ROOT).filter((f) => f.endsWith(".md"))) cpSync(join(ROOT, f), join(dir, f));
  // The lockfile carries the version twice, and the checker reads both.
  for (const f of ["package.json", "package-lock.json"]) cpSync(join(ROOT, f), join(dir, f));
  // The gate parses source files with oxc, which the copy reaches through this checkout's install,
  // and the ignore file keeps git on Windows from walking that link as part of the tree.
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "junction");
  cpSync(join(ROOT, ".gitignore"), join(dir, ".gitignore"));
  return dir;
}

function check(dir) {
  try {
    return { status: 0, output: execFileSync(process.execPath, [join(dir, "scripts", "check-docs.mjs")], { encoding: "utf8", stdio: "pipe" }) };
  } catch (err) {
    return { status: err.status, output: `${err.stdout}${err.stderr}` };
  }
}

/** Rewrites a copied file read with LF endings, as a CRLF checkout has it too, and fails where the edit matched nothing. */
function edit(path, change) {
  const before = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  const after = change(before);
  assert.notEqual(after, before, `the edit to ${path} matched nothing`);
  writeFileSync(path, after);
}

/** The one count a document states in this phrasing, raised by one. The walkthrough unless named. */
function bumpCount(dir, phrasing, rel = "docs/how-it-works.md") {
  const path = join(dir, ...rel.split("/"));
  const text = readFileSync(path, "utf8");
  const stated = text.match(phrasing);
  assert.ok(stated, `the walkthrough states no count matching ${phrasing}`);
  const wrong = stated[0].replace(stated[1], String(Number(stated[1]) + 1));
  writeFileSync(path, text.replace(stated[0], wrong));
  return wrong;
}

test("an untouched copy of this repository passes", (t) => {
  // Every case below breaks one file in a copy. Without this one they would
  // all pass on a copy that was broken from the start.
  const { status, output } = check(repoCopy(t));

  assert.equal(status, 0, output);
  assert.match(output, /docs match the code/);
});

test("a reworded severity reason the table still quotes the old way fails", (t) => {
  const dir = repoCopy(t);
  edit(join(dir, REL.anatomiya, "lib", "verdict.mjs"), (text) => text.replaceAll("no baseline population recorded", "no baseline recorded"));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /the severity table's FIX row does not quote the reason "no baseline recorded"/);
});

test("a check whose reasons the gate cannot find fails rather than passing every one unread", (t) => {
  const dir = repoCopy(t);
  // Every reason is a literal in verdict.mjs now; the gate reads check.mjs too, in case one returns there.
  edit(join(dir, REL.anatomiya, "lib", "verdict.mjs"), (text) => text.replace(/severity: "(NIT|FIX|MUST-FIX)",(\s*)reason: /g, 'severity: "$1",$2reason: String('));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /no severity reason was read: the pattern that finds them matched nothing/);
});

test("a severity reason moved into a constant fails rather than going unread", (t) => {
  const dir = repoCopy(t);
  edit(join(dir, REL.anatomiya, "lib", "verdict.mjs"), (text) =>
    `const NO_BASELINE = "no baseline recorded";\n${text.replace('reason: "no baseline population recorded"', "reason: NO_BASELINE")}`,
  );

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /severity reasons this cannot read, not written as a literal: 1 of \d+/);
});

test("a tree git cannot list the files of fails the gate and says why", (t) => {
  const dir = copyWithNoRepository(t);

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /^::error::git: could not list the files here, so no path a document names was read against the tree: .*not a git repository/m);
  assert.doesNotMatch(output, /docs match the code/);
  assert.equal(output.split("\n").filter((line) => line.startsWith("::error::")).length, 1, "the one fault, said once");
});

test("the worktree recipe is read line by line, so a CRLF checkout passes and a missing line still fails", (t) => {
  // Git on Windows checks the README out with CRLF endings, where a search for
  // "\n**/path\n" matched none of the three lines.
  const dir = repoCopy(t);
  const path = join(dir, "README.md");
  const crlf = readFileSync(path, "utf8").replace(/\r?\n/g, "\r\n");
  writeFileSync(path, crlf);
  const clean = check(dir);
  assert.equal(clean.status, 0, clean.output);

  writeFileSync(path, crlf.replace("**/.claude/anatomiya/baseline.json\r\n", ""));
  const missing = check(dir);
  assert.equal(missing.status, 1);
  assert.match(missing.output, /does not have a worktree Claude Code makes copy \.claude\/anatomiya\/baseline\.json/);
});

test("a registry key with no model-defaults entry is named, with the seeder as its remedy", (t) => {
  const dir = repoCopy(t);
  const path = join(dir, REL.anatomiya, "lib", "model-defaults.json");
  const table = JSON.parse(readFileSync(path, "utf8"));
  delete table.swallowed_error;
  writeFileSync(path, JSON.stringify(table, null, 2) + "\n");

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /swallowed_error/);
  assert.match(output, /npm run defaults:seed/);
});

test("a command file that spells an invocation the CLI refuses fails", (t) => {
  // The command files are the only interface an agent uses, and the CLI
  // refuses an unknown verb or an option its verb does not take with exit 2.
  // A misspelled verb and a flag moved to the wrong verb both passed every
  // gate here and would have broken every /anatomiya:check.
  const dir = repoCopy(t);
  const path = join(dir, REL.anatomiya, "commands", "check.md");
  const body = readFileSync(path, "utf8");
  assert.ok(body.includes('bin/anatomiya.mjs" check .'), "check.md spells the invocation this case breaks");
  writeFileSync(path, body.replace('bin/anatomiya.mjs" check .', 'bin/anatomiya.mjs" chek .'));

  const typo = check(dir);
  assert.equal(typo.status, 1);
  assert.match(typo.output, /commands\/check\.md: .*chek/);

  writeFileSync(path, body.replace('bin/anatomiya.mjs" check .', 'bin/anatomiya.mjs" check . --deep'));

  const flag = check(dir);
  assert.equal(flag.status, 1);
  assert.match(flag.output, /commands\/check\.md: .*check \. --deep/);
});

test("a command a person copies from the usage guide or CONTRIBUTING is parsed too", (t) => {
  // Spelled from the repository root rather than through CLAUDE_PLUGIN_ROOT,
  // and a renamed flag left those lines stale with the gate green.
  for (const [rel, spelled] of [
    ["docs/usage.md", "anatomiya.mjs scan /path/to/your/repo --targets cursor,copilot"],
    ["CONTRIBUTING.md", "anatomiya.mjs scan /path/to/some/repo --dry-run"],
  ]) {
    const dir = repoCopy(t);
    const path = join(dir, rel);
    const body = readFileSync(path, "utf8");
    assert.ok(body.includes(`node plugins/anatomiya/bin/${spelled}`), `${rel} spells the invocation this case breaks`);
    writeFileSync(path, body.replace(spelled, `${spelled} --target x`));

    const { status, output } = check(dir);
    assert.equal(status, 1, `${rel} spells a flag the CLI refuses and passed`);
    assert.match(output, new RegExp(`${rel.replace(".", "\\.")}: .*--target x`));
  }
});

test("the rows a component's script is asked are read against the registry, per framework", (t) => {
  // "24 for Vue" sat beside "28 for JavaScript" with nothing reading it, so a
  // row listed for one framework and not the other would leave both stale.
  for (const [phrasing, lang] of [[/(\d+)\s+for\s+Vue/, "Vue"], [/(\d+)\s+for\s+Svelte/, "Svelte"]]) {
    for (const rel of ["docs/usage.md", "docs/how-it-works.md"]) {
      const dir = repoCopy(t);
      const wrong = bumpCount(dir, phrasing, rel);

      const { status, output } = check(dir);

      assert.equal(status, 1, `${rel} states "${wrong}" and passed`);
      assert.match(output, new RegExp(`${rel.replace(/[.]/g, "\\.")}: says "\\d+ for ${lang}", the registry holds \\d+ asked of a ${lang} script`));
    }
  }
});

test("the rows asked of each tree-sitter language are read against the registry", (t) => {
  assert.deepEqual(Object.keys(PROSE_NAMES), hostedBy("tree-sitter"), "one name for each language the registry routes to tree-sitter");
  // The gate does not start on a table and a registry that differ, in either direction.
  const { kotlin, ...short } = PROSE_NAMES;
  assert.throws(() => proseNamed(short), /^Error: PROSE_NAMES has no entry for kotlin$/);
  assert.throws(() => proseNamed({ ...PROSE_NAMES, zig: "Zig" }), /^Error: PROSE_NAMES holds zig, which nothing asks it about$/);
  assert.deepEqual(proseNamed().at(-1), [kotlin, "kotlin"]);
  for (const name of Object.values(PROSE_NAMES)) {
    const dir = repoCopy(t);
    const wrong = bumpCount(dir, new RegExp(`(\\d+)\\s+for\\s+${name.replace("#", "\\#")}(?![\\w#])`), "docs/how-it-works.md");

    const { status, output } = check(dir);

    assert.equal(status, 1, `docs/how-it-works.md states "${wrong}" and passed`);
    assert.ok(output.includes(`for ${name}", the registry holds`), `${name}: ${output}`);
  }
});

/** One count a document spells as a word, changed to another word, in a copy that then has to fail. */
function miscount(t, rel, from, to) {
  const dir = repoCopy(t);
  edit(join(dir, ...rel.split("/")), (text) => text.replace(from, to));
  return check(dir);
}

test("the count of runtime dependencies is read against the plugin's manifest, in every document that states it", (t) => {
  // "Two runtime dependencies" stood in four documents while the manifest gained a third: the gate read the names and never the count.
  for (const rel of ["README.md", "docs/usage.md", "SECURITY.md", "CONTRIBUTING.md", `${REL.anatomiya}/README.md`]) {
    const { status, output } = miscount(t, rel, /three runtime dependencies/i, "four runtime dependencies");

    assert.equal(status, 1, `${rel} states four runtime dependencies and passed`);
    assert.ok(output.includes(`${rel}: says "four runtime dependencies", the plugin's manifest declares 3`), output);
  }
});

test("the count of parser engines is read against the registry", (t) => {
  for (const rel of ["docs/how-it-works.md", "CONTEXT.md"]) {
    const { status, output } = miscount(t, rel, /four parser engines/, "five parser engines");

    assert.equal(status, 1, `${rel} states five parser engines and passed`);
    assert.ok(output.includes(`${rel}: says "five parser engines", the registry declares 4`), output);
  }
});

test("the count of engines node hosts is read against the registry", (t) => {
  const { status, output } = miscount(t, "docs/usage.md", /two node-hosted engines/, "three node-hosted engines");

  assert.equal(status, 1);
  assert.ok(output.includes(`docs/usage.md: says "three node-hosted engines", the registry declares 2 hosted by node`), output);
});

test("the count of grammars is read against the languages the registry routes to tree-sitter", (t) => {
  for (const rel of ["docs/usage.md", "SECURITY.md", "docs/how-it-works.md", `${REL.anatomiya}/README.md`]) {
    const { status, output } = miscount(t, rel, /seven(\s+)grammars/, "eight$1grammars");

    assert.equal(status, 1, `${rel} states eight grammars and passed`);
    assert.match(output, new RegExp(`${rel.replace(/[.]/g, "\\.")}: says "eight\\s+grammars", the registry routes 7 languages to tree-sitter`));
  }
});

test("the count of declarations the build contract states is read against the registry", (t) => {
  const { status, output } = miscount(t, `${DECISIONS_DIR}/B21.md`, `The registry holds ${LANGUAGES.length} declarations`, `The registry holds ${LANGUAGES.length + 1} declarations`);

  assert.equal(status, 1);
  assert.ok(output.includes(`${DECISIONS_DIR}/B21.md: says "The registry holds ${LANGUAGES.length + 1} declarations", the registry holds ${LANGUAGES.length}`), output);
});

test("the readiness table has a row for every line doctor prints, and for nothing else", (t) => {
  // The table listed four rows for a release after doctor printed a fifth engine's line.
  const lost = miscount(t, "docs/how-it-works.md", /^\| `tree-sitter` \| node \|.*\n/m, "");
  assert.equal(lost.status, 1);
  assert.ok(lost.output.includes("docs/how-it-works.md: the readiness table has no row for tree-sitter, which doctor prints a line for"), lost.output);

  const stale = miscount(t, "docs/how-it-works.md", "| `tree-sitter` | node |", "| `acorn` | node | it imports | the same install |\n| `tree-sitter` | node |");
  assert.equal(stale.status, 1);
  assert.ok(stale.output.includes("docs/how-it-works.md: the readiness table has a row for acorn, which doctor prints no line for"), stale.output);
});

test("the grammar packages the security notes name are the ones the manifest records, at its versions", (t) => {
  const { status, output } = miscount(t, "SECURITY.md", "tree-sitter-go@0.25.0", "tree-sitter-go@0.24.0");

  assert.equal(status, 1);
  assert.ok(output.includes("SECURITY.md: does not name the grammar package tree-sitter-go@0.25.0"), output);
});

test("the usage guide's share of the dimension total is read against the registry", (t) => {
  // "One of the 57 needs the type checker" survived a 58th row: the gate read
  // "N dimensions" and nothing else, so a count spelled any other way drifted.
  const dir = repoCopy(t);
  const wrong = bumpCount(dir, /One of the (\d+)/, "docs/usage.md");

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, new RegExp(wrong));
});

test("the JSX total the walkthrough explains is read against the registry", (t) => {
  // "The five JSX rows make the JSX total 32 rather than 27" stayed put while
  // a JavaScript row took both numbers up by one.
  const dir = repoCopy(t);
  const wrong = bumpCount(dir, /JSX total (\d+) rather than \d+/);

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, new RegExp(wrong));
});

test("a shipping count in the walkthrough the registry does not hold fails", (t) => {
  const dir = repoCopy(t);
  const wrong = bumpCount(dir, /(\d+) ship\b/);

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, new RegExp(wrong));
});

test("a per-language count in the walkthrough the registry does not hold fails", (t) => {
  const dir = repoCopy(t);
  const wrong = bumpCount(dir, /(\d+) that speak Ruby/);

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, new RegExp(wrong));
});

test("the count of type-checked rows is read as a number even spelled as a word", (t) => {
  // Prose spells one row "one". A phrasing nothing parses is a number that
  // drifts silently, which is the whole reason this file exists.
  const dir = repoCopy(t);
  const path = join(dir, "docs", "how-it-works.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("plus the one type-checked row", "plus the two type-checked rows"));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /type-checked/);
});

test("a per-language count spelled as a word is read against the registry", (t) => {
  const { status, output } = miscount(t, "docs/usage.md", "6 for PHP", "four for PHP");

  assert.equal(status, 1);
  assert.ok(output.includes(`docs/usage.md: says "four for PHP", the registry holds 6 asked of PHP`), output);
});

test("every registry count is read in words as well as digits", (t) => {
  // "twenty" is none of these counts, so each phrasing below has to fail on its own line.
  const dir = repoCopy(t);
  const swaps = {
    "docs/how-it-works.md": [
      [/\d+ ship, the filename row/, "twenty ship, the filename row"],
      ["29 for JavaScript", "twenty for JavaScript"],
      [/34\s+reachable in JSX/, "twenty reachable in JSX"],
      ["19 that speak Ruby", "twenty that speak Ruby"],
      ["9 file-to-file obligations", "twenty file-to-file obligations"],
      ["28 for Ruby", "twenty for Ruby"],
      [/25\s+for Vue/, "twenty for Vue"],
      ["25 for Svelte", "twenty for Svelte"],
      ["JSX total 34 rather than 29", "JSX total twenty rather than 29"],
    ],
    "README.md": [[/\d+ numbered decisions/, "twenty numbered decisions"]],
    "docs/usage.md": [[/One of the \d+ needs/, "One of the twenty needs"]],
  };
  for (const [rel, pairs] of Object.entries(swaps)) {
    edit(join(dir, ...rel.split("/")), (text) => pairs.reduce((out, [from, to]) => out.replace(from, to), text));
  }

  const { status, output } = check(dir);

  assert.equal(status, 1);
  for (const said of ["twenty ship", "twenty for JavaScript", "twenty reachable in JSX", "twenty that speak Ruby", "twenty file-to-file obligations", "twenty for Ruby", "twenty for Vue", "twenty for Svelte", "JSX total twenty rather than 29", "One of the twenty", "twenty numbered"]) {
    assert.ok(output.includes(`says "${said}"`), `${said}: ${output}`);
  }
});

test("a compound count reads as the whole compound, in any case and spelled with a space", (t) => {
  for (const said of ["Twenty-One for JavaScript", "Ninety-Nine for JavaScript", "twenty one for JavaScript"]) {
    const { status, output } = miscount(t, "docs/how-it-works.md", "29 for JavaScript", said);

    assert.equal(status, 1, said);
    assert.ok(output.includes(`says "${said}", the registry holds 29`), output);
  }
  for (const said of ["Twenty-Nine for JavaScript", "twenty nine for JavaScript"]) {
    const { output } = miscount(t, "docs/how-it-works.md", "29 for JavaScript", said);

    assert.ok(!output.includes("for JavaScript\", the registry"), `${said}: ${output}`);
  }
});

test("a count for JavaScript is read whatever follows it", (t) => {
  const { status, output } = miscount(t, "docs/how-it-works.md", "29 for JavaScript", "twenty-two for JavaScript and three engines");

  assert.equal(status, 1);
  assert.ok(output.includes(`says "twenty-two for JavaScript", the registry holds 29`), output);
});

test("a count word past thirteen is still a count", (t) => {
  const { status, output } = miscount(t, "SECURITY.md", /three runtime dependencies/i, "fourteen runtime dependencies");

  assert.equal(status, 1);
  assert.ok(output.includes(`SECURITY.md: says "fourteen runtime dependencies", the plugin's manifest declares 3`), output);
});

test("the grammars counted as grammar files are read against the registry", (t) => {
  const { status, output } = miscount(t, "docs/usage.md", /seven(\s+)grammars/, "eight$1grammar files");

  assert.equal(status, 1);
  assert.match(output, /docs\/usage\.md: says "eight\s+grammar files", the registry routes 7 languages to tree-sitter/);
});

test("the engines counted without the word parser are read against the registry", (t) => {
  const { status, output } = miscount(t, "docs/how-it-works.md", "drives the four parser engines", "drives the five engines");

  assert.equal(status, 1);
  assert.ok(output.includes(`docs/how-it-works.md: says "the five engines", the registry declares 4`), output);
});

test("a bare count of engines is read in the README, the walkthrough and the release note", (t) => {
  const dir = repoCopy(t);
  edit(join(dir, "README.md"), (text) => text.replace("three runtime dependencies", "three runtime dependencies across three engines"));
  edit(join(dir, "docs", "how-it-works.md"), (text) => text.replace("drives the four parser engines", "drives 5 engines"));
  edit(join(dir, "CHANGELOG.md"), (text) => text.replace("## [Unreleased]\n", "## [Unreleased]\n\nRead by six engines.\n"));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  for (const said of ['README.md: says "three engines"', 'docs/how-it-works.md: says "5 engines"', 'CHANGELOG.md: says "six engines"']) {
    assert.ok(output.includes(`${said}, the registry declares 4`), `${said}: ${output}`);
  }
});

test("the build contract's engines are a pair a row compares, not a count", (t) => {
  // A row says "spans two engines" of any two, so the gate reads no bare count there and keeps "parser engines".
  const { status, output } = miscount(t, `${DECISIONS_DIR}/B49.md`, "No row spans two engines", "No row spans three engines, of the five parser engines");

  assert.equal(status, 1, "the row file went unread");
  assert.ok(output.includes(`${DECISIONS_DIR}/B49.md: says "five parser engines", the registry declares 4`), output);
  assert.ok(!output.includes('says "three engines"'), output);
});

test("a hyphenated count word is read whole, so its last word is never the count", (t) => {
  // Read as "three", the sentence below would pass against a manifest declaring three.
  const dir = repoCopy(t);
  edit(join(dir, "SECURITY.md"), (text) => text.replace(/three runtime dependencies/i, "twenty-three runtime dependencies"));
  edit(join(dir, "docs", "how-it-works.md"), (text) => text.replace("29 for JavaScript", "twenty-nine for JavaScript"));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.ok(output.includes(`SECURITY.md: says "twenty-three runtime dependencies", the plugin's manifest declares 3`), output);
  assert.ok(!output.includes("twenty-nine"), output);
});

test("a count word stands for its number, to ninety-nine", () => {
  const read = ["no", "None", "zero", "one", "Nine", "ten", "nineteen", "twenty", "Twenty-one", "fifty", "ninety-nine", "42"].map(counted);

  assert.deepEqual(read, [0, 0, 0, 1, 9, 10, 19, 20, 21, 50, 99, 42]);
});

test("no, none and zero are counts of nothing", (t) => {
  const dir = repoCopy(t);
  edit(join(dir, "README.md"), (text) => text.replace("three runtime dependencies", "no runtime dependencies"));
  edit(join(dir, "docs", "usage.md"), (text) => text.replace("6 for PHP", "none for PHP"));
  edit(join(dir, "CONTEXT.md"), (text) => text.replace("four parser engines", "zero parser engines"));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  for (const said of [
    `README.md: says "no runtime dependencies", the plugin's manifest declares 3`,
    `docs/usage.md: says "none for PHP", the registry holds 6 asked of PHP`,
    `CONTEXT.md: says "zero parser engines", the registry declares 4`,
  ]) {
    assert.ok(output.includes(said), `${said}: ${output}`);
  }
});

test("a count word written with a capital is the same count", (t) => {
  const { status, output } = miscount(t, "docs/usage.md", "6 for PHP", "Four for PHP");

  assert.equal(status, 1);
  assert.ok(output.includes(`docs/usage.md: says "Four for PHP", the registry holds 6 asked of PHP`), output);

  const right = miscount(t, "docs/usage.md", "6 for PHP", "Six for PHP");
  assert.doesNotMatch(right.output, /PHP/, "the same count, read as one");
  assert.equal(right.status, 0, right.output);
});

test("the languages read as text are counted off the registry, in every wording that states how many", (t) => {
  const read = hostedBy("lexical").length;
  for (const [rel, right, wrong] of [
    ["README.md", `${read} more languages`, `${read - 1} more languages`],
    ["docs/usage.md", `${read} other languages`, `${read - 1} other languages`],
    ["docs/usage.md", `${read} languages read as text`, `${read - 1} languages read as text`],
    [`${REL.anatomiya}/bin/anatomiya.mjs`, `${read} more as text`, `${read - 1} more as text`],
    ["docs/assets/pipeline-dark.svg", `${read} more as text`, `${read - 1} more as text`],
    ["site/index.html", `${read} more languages`, `${read - 1} more languages`],
  ]) {
    const { status, output } = miscount(t, rel, right, wrong);
    assert.equal(status, 1, `${rel} states ${wrong} and passed`);
    assert.ok(output.includes(`${rel}: says "${wrong}", the registry reads ${read} languages as text`), output);
  }
});

test("the grammars counted as grammar packages are read against the registry", (t) => {
  const { status, output } = miscount(t, "SECURITY.md", "packages of the seven grammars", "packages of the eight grammar packages");

  assert.equal(status, 1);
  assert.ok(output.includes(`SECURITY.md: says "eight grammar packages", the registry routes 7 languages to tree-sitter`), output);
});

test("a caveat code the walkthrough does not document fails", (t) => {
  // The codes are a public surface as of `--format json`, and the one thing a
  // reader cannot do is tell a code the table forgot from one that was never
  // emitted.
  const dir = repoCopy(t);
  const path = join(dir, "docs", "how-it-works.md");
  // `\r?` because `.` does not match a carriage return: on a checkout with CRLF
  // endings `.*\n` never reached the newline, the row was never removed, and
  // the checker correctly reported a table with nothing missing from it.
  writeFileSync(path, readFileSync(path, "utf8").replace(/^\| `no-map` \|.*\r?\n/m, ""));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /does not document the caveat code no-map/);
});

test("a caveat-code count in the walkthrough the report does not hold fails", (t) => {
  // The table is held to the code in both directions and the sentence over it
  // was not, so a new code failed on the missing row and left the prose short.
  const dir = repoCopy(t);
  bumpCount(dir, /There\s+are (\d+)\./);

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /does not say there are \d+ caveat codes/);
});

test("a documented code the report can never emit fails too", (t) => {
  const dir = repoCopy(t);
  const path = join(dir, "docs", "how-it-works.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("| `no-map` |", "| `no-map-at-all` |"));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /documents no-map-at-all, which is not a caveat code/);
});

test("a severity reason check prints that the walkthrough's table does not quote fails", (t) => {
  // An agent relays the reason line as fact, and the table is where a reader
  // looks it up, so a paraphrase there is a reason nobody can find.
  const dir = repoCopy(t);
  edit(join(dir, "docs", "how-it-works.md"), (text) =>
    text.replace(/^\| FIX \|.*$/m, "| FIX | the area file had no room for it |")
  );

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /table's FIX row does not quote the reason "the area file had no room to state this claim"/);
});

test("a reason built from counts is read with the row's own placeholders, and a paraphrase of it still fails", (t) => {
  const dir = repoCopy(t);
  edit(join(dir, "docs", "how-it-works.md"), (text) =>
    text.replace(
      '"N of M baseline sites here, on a claim the rest of the repository carries"',
      "stated on the repository's bound"
    )
  );

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /FIX row does not quote the reason "\$\{base\.conforming\} of \$\{base\.candidates\} baseline sites here, on a claim the rest of the repository carries"/);
  assert.doesNotMatch(output, /baseline sites is thin"/);
});

test("a decision row whose cells outnumber the header is named, with the escape as its remedy", (t) => {
  // GitHub drops every cell past the header count, silently, so an unescaped
  // `|` inside a code span takes the Status column off the end of the row. It
  // happened to three rows at once, one of them losing its whole `done` list.
  const dir = repoCopy(t);
  const path = join(dir, "DECISIONS.md");
  const body = readFileSync(path, "utf8");
  const broken = body.replace("| C1 |", "| C1 | an `a || b` chain |");
  assert.notEqual(broken, body, "the fixture edited something");
  writeFileSync(path, broken);

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /row C1 on line \d+ has \d+ cells, not 4/);
  assert.match(output, /escape a `\|` inside a code span/);
});

/**
 * The version, moved in every manifest that states it.
 *
 * The plugin spells it in four files and the gate compares them, so a fixture
 * that edits one is a fixture about the mismatch rather than about whatever it
 * meant to set up.
 */
function bump(dir, version) {
  const at = (...parts) => join(dir, ...parts);
  const edit = (path, change) => {
    const json = JSON.parse(readFileSync(path, "utf8"));
    change(json);
    writeFileSync(path, JSON.stringify(json, null, 2));
  };
  edit(at(REL.anatomiya, "package.json"), (json) => { json.version = version; });
  edit(at(REL.anatomiya, ".claude-plugin", "plugin.json"), (json) => { json.version = version; });
  edit(at("package-lock.json"), (json) => { json.packages[REL.anatomiya].version = version; });
  edit(at(REL.anatomiya, "package-lock.json"), (json) => {
    json.version = version;
    json.packages[""].version = version;
  });
}

test("a plugin whose manifest moved without its changelog is named", (t) => {
  // A version can move to one no changelog describes, and without this the only
  // thing that would notice is the tag, after it is pushed.
  const dir = repoCopy(t);
  bump(dir, "9.9.9");

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /CHANGELOG\.md/);
  assert.match(output, /9\.9\.9/);
});

test("a changelog with no Unreleased heading is named", (t) => {
  // The release checklist puts an empty one back, and a release that forgets
  // leaves the next change with nowhere to be written down.
  // Spelled with slashes rather than joined: this is matched against what the
  // gate printed, and the gate answers in slashes on every platform.
  const dir = repoCopy(t);
  const path = join(dir, "CHANGELOG.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("## [Unreleased]", "## [Coming up]"));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /CHANGELOG\.md.*Unreleased/, output);
});

test("a changelog whose Unreleased link was replaced rather than kept is named", (t) => {
  // A release renames the heading and puts an empty one back, so the link under
  // it is retargeted and kept. Replaced, the heading it points at links nowhere.
  const dir = repoCopy(t);
  const path = join(dir, "CHANGELOG.md");
  edit(path, (text) => text.replace(/^\[Unreleased\]: .*\n/m, ""));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /CHANGELOG\.md: has no "\[Unreleased\]:" link definition/, output);
});

test("a changelog with no link definition for the version its manifest states is named", (t) => {
  const dir = repoCopy(t);
  const path = join(dir, "CHANGELOG.md");
  const version = JSON.parse(readFileSync(join(dir, REL.anatomiya, "package.json"), "utf8")).version;
  const escaped = version.replace(/\./g, "\\.");
  edit(path, (text) => text.replace(new RegExp(`^\\[${escaped}\\]: .*\\n`, "m"), ""));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, new RegExp(`CHANGELOG\\.md: has no "\\[${escaped}\\]:" link definition`), output);
});

test("a link definition inside a code fence defines nothing", (t) => {
  // Markdown renders a fenced line as text, so the heading still links nowhere.
  // A fence closes only on a bare run of its own character at least as long, so
  // the inner line of the last four leaves the fence open, a no-break space after it included. A CRLF checkout fences too.
  const fences = [["```", "```"], ["~~~md", "~~~"], ["   ```", "```"], ["~~~", "```\n{line}\n~~~"], ["````", "```\n{line}\n````"], ["```", "```js\n{line}\n```"], ["```", "```\u00a0\n{line}\n```"], ["```", "```", "\r\n"]];
  for (const [open, close, eol = "\n"] of fences) {
    const dir = repoCopy(t);
    const path = join(dir, "CHANGELOG.md");
    edit(path, (text) => {
      const line = text.match(/^\[Unreleased\]: .*$/m)[0];
      const body = close.includes("{line}") ? close.replace("{line}", line) : line + "\n" + close;
      assert.ok(text.includes(line + "\n"), "the definition to move is there");
      return (text.replace(line + "\n", "") + `\n${open}\n${body}\n`).replace(/\n/g, eol);
    });

    const { status, output } = check(dir);

    assert.equal(status, 1, `${open} fence: ${output}`);
    assert.match(output, /CHANGELOG\.md: has no "\[Unreleased\]:" link definition/, output);
  }
});

test("a line opening with an inline code span opens no fence", (t) => {
  // A backtick fence's info string cannot hold a backtick, so this is a paragraph.
  const dir = repoCopy(t);
  const path = join(dir, "CHANGELOG.md");
  edit(path, (text) => text.replace("## [Unreleased]\n", "## [Unreleased]\n\n```npm test``` now runs the docs check too.\n"));

  const { output } = check(dir);

  assert.doesNotMatch(output, /link definition/, output);
});

test("a link definition matches its heading whatever the label's case", (t) => {
  // Markdown matches link labels case-insensitively, so `[unreleased]:` resolves.
  const dir = repoCopy(t);
  const path = join(dir, "CHANGELOG.md");
  edit(path, (text) => text.replace(/^\[Unreleased\]: /m, "[unreleased]: "));

  const { output } = check(dir);

  assert.doesNotMatch(output, /link definition/, output);
});

test("a changelog with no section for the version names the file once, not twice", (t) => {
  const dir = repoCopy(t);
  bump(dir, "9.9.9");
  // The heading is there and its section is empty, so the claim under test is
  // the line `notesFor` adds rather than the missing-heading claim above it.
  writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n\n## [Unreleased]\n\n## [9.9.9] - 2026-01-01\n\n## [0.0.1] - 2026-01-01\n\nThe first one.\n");

  const { output } = check(dir);
  const said = output.split("\n").filter((line) => line.includes("has no section for"));

  assert.equal(said.length, 1);
  assert.equal(said[0].match(/CHANGELOG\.md/g).length, 1, `named the file twice: ${said[0]}`);
});

test("the marketplace's own changelog going missing is a sentence, not a stack trace", (t) => {
  // Two readers answer the same absence: the guard on the list the gate checks
  // first, and `notesFor`, which is asked afterwards whatever the guard found.
  // The author has one thing to do, and was told twice, in two wordings, one of
  // which named the file inside its own message and so printed the path twice
  // on one line.
  const dir = repoCopy(t);
  rmSync(join(dir, "CHANGELOG.md"));

  const { status, output } = check(dir);
  const said = output.split("\n").filter((line) => line.includes("CHANGELOG.md"));

  assert.equal(status, 1);
  assert.doesNotMatch(output, /ENOENT|at readFileSync/, "the gate threw rather than reporting");
  assert.equal(said.length, 1, `said it ${said.length} times:\n${said.join("\n")}`);
  assert.equal(said[0].match(/CHANGELOG\.md/g).length, 1, `named the file twice in one sentence: ${said[0]}`);
});

test("a plugin with two things wrong is told both, not one release at a time", (t) => {
  // The skip that stopped the changelog being reported twice took the version
  // check with it, which is the failure the block's own comment says it avoids.
  // The changelog is faulty rather than gone: a document on the gate's own list
  // going missing ends the run with that one sentence, which is the other half
  // of the same rule and is its own case above.
  const dir = repoCopy(t);
  const path = join(dir, REL.anatomiya, ".claude-plugin", "plugin.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  delete manifest.version;
  writeFileSync(path, JSON.stringify(manifest, null, 2));
  const changelog = join(dir, "CHANGELOG.md");
  writeFileSync(changelog, readFileSync(changelog, "utf8").replace("## [Unreleased]", "## [Coming up]"));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /CHANGELOG\.md: has no ## \[Unreleased\] heading/);
  assert.match(output, /plugin\.json: has no version/);
});

test("a released heading that lost its brackets is named, and its link left dangling with it", (t) => {
  // A bracketed heading is the shape the link definitions at the bottom point at, and
  // the version loop matches the number as a token on any `##` line, so it
  // reads an unbracketed heading as a section and says nothing.
  const dir = repoCopy(t);
  const path = join(dir, "CHANGELOG.md");
  // The plugin's, not the marketplace's: the root publishes nothing and carries
  // no version, and the headings in this changelog are the plugin's.
  const version = JSON.parse(readFileSync(join(dir, REL.anatomiya, "package.json"), "utf8")).version;
  writeFileSync(path, readFileSync(path, "utf8").replace(`## [${version}]`, `## ${version}`));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  // The sentence, not just the filename and the number: any message carrying
  // those two would have passed, including one about something else entirely.
  assert.match(
    output,
    new RegExp(`CHANGELOG\\.md: has no "## \\[${version.replace(/\./g, "\\.")}\\]" heading`),
    output,
  );
  // And what makes it worth catching: the link definition at the bottom is
  // still there, pointing at a heading that is not, which is what a reader
  // following it lands on.
  const after = readFileSync(path, "utf8");
  const escaped = version.replace(/\./g, "\\.");
  assert.match(after, new RegExp(`^\\[${escaped}\\]:`, "m"), "the link definition should still be there to dangle");
  assert.doesNotMatch(after, new RegExp(`^## \\[${escaped}\\]`, "m"), "and the heading it points at should be gone");
});

test("a version that is not semver is named as that, not as a tag namespace nobody claims", (t) => {
  // The guard asks only whether the field is a string, so `0.1` reaches the tag
  // resolver and the reader is told the namespace is unclaimed while the fault
  // is a field two files away.
  const dir = repoCopy(t);
  const path = join(dir, REL.anatomiya, ".claude-plugin", "plugin.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.version = "0.1";
  writeFileSync(path, JSON.stringify(manifest, null, 2));

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.match(output, /version is not semver: 0\.1/);
  assert.doesNotMatch(output, /no plugin in this marketplace is released by the tag/);
});


test("a document this gate is about going missing is a sentence, whichever one it is", (t) => {
  // Every read here is unguarded on purpose, and a guard at each site is a
  // guard somebody forgets: two had one and four did not, so a missing README
  // died on a stack 44 lines past the check that would have named it. This
  // module is imported by this file, so that stack failed the whole suite at
  // load rather than the gate at runtime.
  //
  // Driven off the list rather than a copy of four of its entries, which is
  // what "whichever one it is" says: a path added to the list and never removed
  // by a case is a guard nobody has watched fail.
  assert.ok(READS.length > 4, `the gate names ${READS.length} paths`);
  for (const rel of READS) {
    const dir = repoCopy(t);
    rmSync(join(dir, rel), { recursive: true, force: true });

    const { status, output } = check(dir);

    assert.equal(status, 1, rel);
    assert.doesNotMatch(output, /ENOENT|at readFileSync/, `${rel} threw rather than reporting`);
    assert.match(output, new RegExp(`${rel.replace(/\./g, "\\.")}.*is missing`), rel);
  }
});

test("a manifest that parses to something that is not one is said, not stepped over", (t) => {
  // `null` parses. Read as "did not parse" it said nothing here and then threw
  // on the summary line, which names no file at all.
  const dir = repoCopy(t);
  writeFileSync(join(dir, REL.anatomiya, ".claude-plugin", "plugin.json"), "null");

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.doesNotMatch(output, /Cannot read properties of null/);
  assert.match(output, /plugin\.json: parses to something that is not a manifest/);
});

// ----------------------------------------------------------------------------

const TRACKED = new Set([
  `${REL.anatomiya}/lib/hook.mjs`,
  `${REL.anatomiya}/hooks/hooks.json`,
  "docs/why.md",
]);

test("a path this repository still holds somewhere else is named with where it is now", () => {
  assert.deepEqual(pathsThatMoved("the read is in `lib/hook.mjs` today", "docs/why.md", TRACKED), [
    { spelled: "lib/hook.mjs", now: `${REL.anatomiya}/lib/hook.mjs`, several: false },
  ]);
});

test("a path in some other repository is left alone, because nothing here says where it went", () => {
  assert.deepEqual(pathsThatMoved("a Rails app spells it `app/models/user.rb`", "docs/why.md", TRACKED), []);
});

test("a path is read from the document's own directory before the repository root", () => {
  const text = "the read is in `lib/hook.mjs`";
  assert.deepEqual(pathsThatMoved(text, `${REL.anatomiya}/README.md`, TRACKED), []);
  assert.deepEqual(pathsThatMoved(text, "README.md", TRACKED), [
    { spelled: "lib/hook.mjs", now: `${REL.anatomiya}/lib/hook.mjs`, several: false },
  ]);
});

// The loader and the manifest name these relative to a plugin root, so prose
// that spells one that way is naming the contract rather than a file that moved.
test("a path the plugin contract names is the spelling a manifest uses, not a move", () => {
  assert.deepEqual(pathsThatMoved("declared in its own `hooks/hooks.json`", "README.md", TRACKED), []);
  assert.deepEqual(pathsThatMoved("named in `.claude-plugin/plugin.json`", "README.md", TRACKED), []);
});

// The exemption is the plugin's own copy, not the name: skipped on the name
// alone, the sweep would go quiet on that name for good, which is the silence
// this whole check exists to end.
test("a contract path that is not a plugin's own copy is a move like any other", () => {
  const elsewhere = new Set([...TRACKED, "tools/hooks/hooks.json"]);

  assert.deepEqual(pathsThatMoved("declared in `hooks/hooks.json`", "README.md", elsewhere), [
    { spelled: "hooks/hooks.json", now: `${REL.anatomiya}/hooks/hooks.json, tools/hooks/hooks.json`, several: true },
  ]);
});

// A tail matching two files switched the whole check off, and the shape that
// does it is a copy of the repository sitting inside it: a worktree taken out
// of git's hands, an unpacked archive. That is the same silence the rule exists
// to end, so it is said.
test("a tail matching two files that are not the plugins' own spelling is said, not passed over", () => {
  const withCopy = new Set([...TRACKED, `copy/${REL.anatomiya}/lib/hook.mjs`]);

  assert.deepEqual(pathsThatMoved("the read is in `lib/hook.mjs` today", "docs/why.md", withCopy), [
    { spelled: "lib/hook.mjs", now: `copy/${REL.anatomiya}/lib/hook.mjs, ${REL.anatomiya}/lib/hook.mjs`, several: true },
  ]);
});

test("a path that is still where the prose says it is passes", () => {
  assert.deepEqual(pathsThatMoved("see `docs/why.md`", "README.md", TRACKED), []);
});

test("a document naming a file that lives somewhere else now is failed, with where it went", needsCheckout, (t) => {
  const dir = repoCopy(t);
  const path = join(dir, "CONTRIBUTING.md");
  writeFileSync(path, `${readFileSync(path, "utf8")}\n\nThe registry is \`lib/registry.mjs\`.\n`);

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, new RegExp(`CONTRIBUTING\\.md: names .lib/registry\\.mjs., which is .${REL.anatomiya}/lib/registry\\.mjs. now`));
});

test("a tracked copy with nothing wrong still passes, so the sweep is not failing on its own reading", needsCheckout, (t) => {
  const { status, output } = check(repoCopy(t));

  assert.equal(status, 0, output);
});

const ROWS = [
  { id: "B1", decision: "one", why: "why", status: "**done** `scripts/check-docs.mjs`, pinned by `scripts/gone.mjs`" },
  { id: "B2", decision: "two, as B1 has it (B9, H3)", why: "`scripts/never.mjs` was measured, and `B7` is a key", status: "pending" },
  { id: "B3", decision: "three", why: "a Rails app keeps `test/models/user_test.rb`", status: "**done** `test/models/user_test.rb` `lib/hook.mjs`" },
];

test("a file a decision row names as done and the tree does not hold is named with its row", () => {
  // A row's status cell is the one place that says where a decision lives, and
  // a renamed file left it pointing at nothing with every gate passing.
  const tracked = new Set(["scripts/check-docs.mjs", "scripts/validate.mjs"]);

  assert.deepEqual(doneFilesGone(ROWS, tracked), [{ row: "B1", spelled: "scripts/gone.mjs" }]);
});

test("a path outside the status cell, or in a directory this tree does not hold, is another repository's", () => {
  const tracked = new Set(["scripts/check-docs.mjs", "test/fixtures/a.json"]);

  assert.deepEqual(doneFilesGone(ROWS, tracked).map((g) => g.spelled), ["scripts/gone.mjs"]);
  const whyNamesIt = [{ id: "B5", decision: "five", why: "`scripts/removed.mjs` was the slow path", status: "**done** `scripts/check-docs.mjs`" }];
  assert.deepEqual(doneFilesGone(whyNamesIt, tracked), [], "a Why names what was measured, and only the Status says where the decision lives");
  assert.deepEqual(doneFilesGone(ROWS, new Set()), [], "and a tree git cannot list answers nothing");
});

test("a bare file name a decision row names as done is held to the names this tree holds", () => {
  const rows = [{ id: "B4", decision: "four", why: "why", status: "**done** `check-docs.mjs`, `gone.mjs`, `defaults.mjs`, `tsconfig.json`" }];
  const tracked = new Set(["scripts/check-docs.mjs"]);

  assert.deepEqual(doneFilesGone(rows, tracked), [{ row: "B4", spelled: "gone.mjs" }], "an example name in prose is passed, and only .mjs names are read");
  assert.deepEqual(doneFilesGone(rows, new Set()), [], "and a tree git cannot list answers nothing");
});

test("a row citing an id no row has is named, and a key in a code span is not a citation", () => {
  assert.deepEqual(rowsCitedMissing(ROWS), [{ row: "B2", cited: "B9" }, { row: "B2", cited: "H3" }]);
});

test("a decision row naming a file that is gone fails the check", needsCheckout, (t) => {
  const dir = repoCopy(t);
  edit(join(dir, DECISIONS_DIR, "B55.md"), (text) => text.replace("**done** `scan.mjs` (`corpus.scriptOnly`)", "**done** `scripts/scan-gone.mjs` (`corpus.scriptOnly`)"));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.ok(output.includes(`${DECISIONS_DIR}/B55.md: names \`scripts/scan-gone.mjs\` as done, and no such file is here`), output);
});

test("a decision row naming a bare file name that is gone fails the check", needsCheckout, (t) => {
  const dir = repoCopy(t);
  edit(join(dir, DECISIONS_DIR, "B55.md"), (text) => text.replace("**done** `scan.mjs` (`corpus.scriptOnly`)", "**done** `scan-gone.mjs` (`corpus.scriptOnly`)"));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.ok(output.includes(`${DECISIONS_DIR}/B55.md: names \`scan-gone.mjs\` as done, and no such file is here`), output);
});

test("a decision row citing a row that does not exist fails the check", (t) => {
  const dir = repoCopy(t);
  edit(join(dir, DECISIONS_DIR, "B53.md"), (text) => text.replace("a recovered tree is not the file (B15)", "a recovered tree is not the file (B99)"));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.ok(output.includes(`${DECISIONS_DIR}/B53.md: cites B99, and no row has that id`), output);
});

test("a row id a comment cites and no row carries is named with its file, whether or not parentheses hold it", () => {
  const ids = new Set(["B1", "B2"]);
  const source = [
    "// Bounded, since the listing grows with the repository (B1, B9).",
    "// As H3 has it, and `C7` is a key, and U+E0100 is a code point.",
    'export const said = "see (D4)";',
    "/** One read per file (B2). */",
  ].join("\n");

  assert.deepEqual(rowsCitedInCode(ids, [["scripts/a.mjs", source]]), [{ rel: "scripts/a.mjs", cited: "B9" }, { rel: "scripts/a.mjs", cited: "H3" }]);
  assert.deepEqual(rowsCitedInCode(ids, [[`${REL.anatomiya}/lib/a.mjs`, "// (B9)"], [`${REL.anatomiya}/bin/a.mjs`, "// (B9)"]]).length, 2, "the library and the binary are read");
  assert.deepEqual(["test/a.test.mjs", "scripts/a.md", "scripts/a.mjs"].map(citesRows), [false, false, true], "a test and a document are other checks' to read");
});

test("a file oxc cannot parse is read whole for the rows it cites, its strings with its comments", () => {
  const source = ["const = ;", "// Bounded (B9).", 'export const said = "see (D4)";'].join("\n");

  assert.deepEqual(rowsCitedInCode(new Set(["B1"]), [["scripts/a.mjs", source]]), [{ rel: "scripts/a.mjs", cited: "B9" }, { rel: "scripts/a.mjs", cited: "D4" }]);
});

test("a comment citing a row that does not exist fails the check", (t) => {
  const dir = repoCopy(t);
  edit(join(dir, "scripts/decisions.mjs"), (text) => `${text}// Held to the record (B999).\n`);

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.ok(output.includes("scripts/decisions.mjs: a comment cites B999, and no row has that id"), output);
});

const INDEX = [
  "## B. Engine",
  "",
  "| # | Decision | Status | File |",
  "|---|---|---|---|",
  "| B1 | One `a \\| b` site. | done | [B1](docs/decisions/B1.md) |",
  "| B2 | Two. | partial | [B2](docs/decisions/B2.md) |",
].join("\n");
const rowFile = ({ id, section = "B. Engine", decision, status }) => `# ${id}\n\nSection: ${section}\n\n## Decision\n\n${decision}\n\n## Why\n\nBecause.\n\n## Status\n\n${status}\n`;
const FILES = { B1: { id: "B1", decision: "One `a | b` site.", status: "**done** `walk.mjs`" }, B2: { id: "B2", decision: "Two.", status: "partial: half of it" } };
const files = (over = {}) => new Map(Object.entries({ ...FILES, ...over }).filter(([, row]) => row).map(([name, row]) => [name, readRowFile(typeof row === "string" ? row : rowFile(row))]));

test("an index and the row files that say the same have no problem", () => {
  assert.deepEqual(recordProblems(indexRows(INDEX), files()), []);
});

test("an index row with no file, and a row file with no index row, are each named", () => {
  assert.deepEqual(recordProblems(indexRows(INDEX), files({ B2: null })), [{ where: "DECISIONS.md", detail: "row B2 on line 6 has no file docs/decisions/B2.md" }]);
  assert.deepEqual(recordProblems(indexRows(INDEX), files({ B7: { id: "B7", decision: "Seven.", status: "**done**" } })), [
    { where: "docs/decisions/B7.md", detail: "no row of DECISIONS.md has this id" },
  ]);
});

test("a row file that says another section, decision or status than its index row is named with both", () => {
  const said = (over) => recordProblems(indexRows(INDEX), files({ B2: { ...FILES.B2, ...over } }));

  assert.deepEqual(said({ section: "C. The counted-claim model" }), [
    { where: "docs/decisions/B2.md", detail: 'says "Section: C. The counted-claim model", and DECISIONS.md holds row B2 under "B. Engine"' },
  ]);
  assert.deepEqual(said({ decision: "Two, or three." }), [
    { where: "docs/decisions/B2.md", detail: "its Decision is not the Decision cell DECISIONS.md holds for row B2 on line 6: the two are one text, a `|` written `\\|` in the index" },
  ]);
  assert.deepEqual(said({ status: "**done** all of it" }), [
    { where: "docs/decisions/B2.md", detail: 'its Status opens "done", and DECISIONS.md says "partial" for row B2 on line 6' },
  ]);
});

test("a row file with no Decision, or a Status that opens with none of the three words, is named even where the index agrees", () => {
  const index = (cell, to) => INDEX.replace(cell, to);
  const none = "its Status opens with none of `**done**`, `partial` and `todo`, and the index says which of the three";

  assert.deepEqual(recordProblems(indexRows(INDEX), files({ B2: { ...FILES.B2, decision: "" } })), [{ where: "docs/decisions/B2.md", detail: "has nothing under `## Decision`" }]);
  assert.deepEqual(recordProblems(indexRows(index("| Two. |", "|  |")), files({ B2: { ...FILES.B2, decision: "" } })), [{ where: "docs/decisions/B2.md", detail: "has nothing under `## Decision`" }]);
  assert.deepEqual(recordProblems(indexRows(INDEX), files({ B2: { ...FILES.B2, status: "" } })), [{ where: "docs/decisions/B2.md", detail: none }]);
  assert.deepEqual(recordProblems(indexRows(index("| partial |", "|  |")), files({ B2: { ...FILES.B2, status: "" } })), [{ where: "docs/decisions/B2.md", detail: none }]);
  assert.deepEqual(recordProblems(indexRows(index("| partial |", "| see https |")), files({ B2: { ...FILES.B2, status: "see https://example.com: half of it" } })), [{ where: "docs/decisions/B2.md", detail: none }]);
});

test("a file under another row's name, a file that is no row file, and a row linking elsewhere are named", () => {
  assert.deepEqual(recordProblems(indexRows(INDEX), files({ B2: { ...FILES.B2, id: "B3" } })), [
    { where: "docs/decisions/B2.md", detail: "is headed # B3, and a row file is named by its id" },
  ]);
  assert.deepEqual(recordProblems(indexRows(INDEX), files({ B2: "Two.\n" })), [
    { where: "docs/decisions/B2.md", detail: "is not a row file: `# B2`, a `Section:` line, then `## Decision`, `## Why` and `## Status` in that order, each once" },
  ]);
  assert.deepEqual(recordProblems(indexRows(INDEX.replace("[B2](docs/decisions/B2.md)", "[B2](docs/decisions/B1.md)")), files()), [
    { where: "DECISIONS.md", detail: "row B2 on line 6 does not link to its file: its last cell is `[B2](docs/decisions/B2.md)`" },
  ]);
});

test("a second index line for one row, a row under another letter's section, and a link labelled as another row are each named", () => {
  assert.deepEqual(recordProblems(indexRows(`${INDEX}\n| B1 | One \`a \\| b\` site. | done | [B1](docs/decisions/B1.md) |`), files()), [
    { where: "DECISIONS.md", detail: "row B1 on line 7 is a second line for the row on line 5: two rows share an id" },
  ]);
  assert.deepEqual(recordProblems(indexRows(INDEX.replace("| B2 | Two. | partial | [B2](docs/decisions/B2.md) |", "| C1 | Two. | partial | [C1](docs/decisions/C1.md) |")), files({ B2: null, C1: { ...FILES.B2, id: "C1" } })), [
    { where: "DECISIONS.md", detail: 'row C1 on line 6 sits under "B. Engine", and a row is filed under the section of its letter' },
  ]);
  assert.deepEqual(recordProblems(indexRows(INDEX.replace("[B2](docs/decisions/B2.md)", "[B7](docs/decisions/B2.md)")), files()), [
    { where: "DECISIONS.md", detail: "row B2 on line 6 does not link to its file: its last cell is `[B2](docs/decisions/B2.md)`" },
  ]);
});

test("an index line written twice fails the check", (t) => {
  const dir = repoCopy(t);
  edit(join(dir, "DECISIONS.md"), (text) => text.replace(/^\| B1 \|.*$/m, (line) => `${line}\n${line}`));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.ok(output.includes("is a second line for the row on line"), output);
  assert.ok(output.includes("two rows share an id"), output);
});

test("an index of no rows, and a directory of no row files, are each a fault said aloud and never a pass", () => {
  assert.deepEqual(recordProblems(indexRows("## B. Engine\n"), new Map()), [
    { where: "DECISIONS.md", detail: "holds no row, so no decision was read" },
    { where: "docs/decisions", detail: "holds no row file, so no decision was read" },
  ]);
  assert.equal(recordProblems(indexRows(INDEX), new Map())[0].detail, "holds no row file, so no decision was read");
});

test("an index row and its file disagreeing fails the check", (t) => {
  const dir = repoCopy(t);
  edit(join(dir, "DECISIONS.md"), (text) => text.replace("| C1 | ", "| C1 | Never: "));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /docs\/decisions\/C1\.md: its Decision is not the Decision cell DECISIONS\.md holds for row C1 on line \d+/);
});

test("a row file with no index row fails the check", (t) => {
  const dir = repoCopy(t);
  writeFileSync(join(dir, DECISIONS_DIR, "C999.md"), rowFile({ id: "C999", section: "C. The counted-claim model", decision: "Nothing.", status: "**done**" }));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.ok(output.includes(`${DECISIONS_DIR}/C999.md: no row of DECISIONS.md has this id`), output);
});

test("a decisions directory holding no file fails the check, and says no decision was read", (t) => {
  const dir = repoCopy(t);
  for (const f of readdirSync(join(dir, DECISIONS_DIR))) rmSync(join(dir, DECISIONS_DIR, f));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.ok(output.includes(`::error::${DECISIONS_DIR}: holds no row file, so no decision was read`), output);
  assert.doesNotMatch(output, /docs match the code|ENOENT/);
});

test("the decisions directory is one of the paths the gate answers for by name", () => {
  // The list drives the case that removes each path in turn, so a directory left off it is one whose absence throws.
  assert.ok(READS.includes(DECISIONS_DIR));
});

// A tracked file removed from the working tree and not yet staged is still in
// git's list, and reading it threw a stack in place of the gate's answer.
test("a tracked document deleted from the working tree is passed over, not read", needsCheckout, (t) => {
  const dir = repoCopy(t);
  writeFileSync(join(dir, "docs", "gone.md"), "A note.\n");
  execFileSync("git", ["add", "docs/gone.md"], { cwd: dir });
  rmSync(join(dir, "docs", "gone.md"));

  const { status, output } = check(dir);

  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /ENOENT|at readFileSync/);
});

test("a document carrying the path of the machine it was written on is failed", needsCheckout, (t) => {
  const dir = repoCopy(t);
  const path = join(dir, "docs", "why.md");
  writeFileSync(path, `${readFileSync(path, "utf8")}\n\nRead from ${join(homedir(), "notes.md")}\n`);

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /docs\/why\.md: carries the path of the machine it was written on/);
});

test("a sibling of this machine's home is not its home", needsCheckout, (t) => {
  const dir = repoCopy(t);
  const path = join(dir, "test", "encode.test.mjs");
  writeFileSync(path, `${readFileSync(path, "utf8")}\n// Read from ${homedir()}x/notes.md\n`);

  const { status, output } = check(dir);

  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /carries the path of the machine/);
});

test("a home path that ends a sentence is failed, and one in a file that is neither a document nor a module", needsCheckout, (t) => {
  const dir = repoCopy(t);
  const append = (rel, line) => writeFileSync(join(dir, rel), `${readFileSync(join(dir, rel), "utf8")}\n${line}\n`);
  append("docs/why.md", `The notes were read from ${homedir()}.`);
  append("test/fuzz.js", `// copied from ${homedir()}/fuzz.js`);

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /docs\/why\.md: carries the path of the machine it was written on/);
  assert.match(output, /test\/fuzz\.js: carries the path of the machine it was written on/);
});

test("a document naming a home directory is failed whosever machine it is, and the placeholder home is not", needsCheckout, (t) => {
  const dir = repoCopy(t);
  const path = join(dir, "docs", "why.md");
  writeFileSync(path, `${readFileSync(path, "utf8")}\n\nRead from /home/alice/notes.md, as /Users/me/code/app shows.\n`);

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /docs\/why\.md: names the home directory \/home\/alice\//);
  assert.doesNotMatch(output, /\/Users\/me\//);
});

test("a measurement naming any home directory is failed, the placeholder too, behind either separator", needsCheckout, (t) => {
  const dir = repoCopy(t);
  const append = (rel, line) => writeFileSync(join(dir, rel), `${readFileSync(join(dir, rel), "utf8")}\n\n${line}\n`);
  append("docs/measurements/2026-08-16-layering-probe.md", "Run from /Users/me/code/app.");
  append("docs/measurements/2026-08-16-new-row-variance.md", "Run from C:/Users/alice/app.");
  append("docs/measurements/2026-08-16-vscode-nonnull-2.md", 'Run from "C:\\\\Users\\\\alice\\\\app".');

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /2026-08-16-layering-probe\.md: carries the local path \/Users\/me/);
  assert.match(output, /2026-08-16-new-row-variance\.md: carries the local path C:\/Users\/alice/);
  assert.match(output, /2026-08-16-vscode-nonnull-2\.md: carries the local path C:\\\\Users\\\\alice/);
});

test("this machine's home is caught behind the other separator, escaped, and in another case where the filesystem folds it", needsCheckout, (t) => {
  const dir = repoCopy(t);
  const other = process.platform === "win32" ? homedir().replaceAll("\\", "/") : homedir().replaceAll("/", "\\/");
  const append = (rel, line) => writeFileSync(join(dir, rel), `${readFileSync(join(dir, rel), "utf8")}\n${line}\n`);
  append("test/encode.test.mjs", `// copied from "${other}" in a string literal`);
  if (process.platform !== "linux") append("test/fuzz.js", `// copied from ${homedir().toUpperCase()}/x`);

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /test\/encode\.test\.mjs: carries the path of the machine it was written on/);
  if (process.platform !== "linux") assert.match(output, /test\/fuzz\.js: carries the path of the machine it was written on/);
});

test("a Windows path or a URL that spells this machine's home's names is not this machine's home", { ...needsCheckout, ...(process.platform === "win32" ? { skip: "this machine's home is a Windows path here" } : {}) }, (t) => {
  // A macOS runner's home spells the same names as the Windows runner's 8.3 temp path, and comments naming that path failed there.
  const dir = repoCopy(t);
  const append = (rel, line) => writeFileSync(join(dir, rel), `${readFileSync(join(dir, rel), "utf8")}\n${line}\n`);
  append("test/encode.test.mjs", `// tmpdir() answers C:${homedir().replaceAll("/", "\\").toUpperCase()}~1\\Temp on Windows`);
  append("test/fuzz.js", `// see https://example.test${homedir()}/notes`);
  append("test/hook.test.mjs", `// "C:${homedir().toUpperCase()}~1/AppData/Local/Temp"`);

  const { status, output } = check(dir);

  assert.equal(status, 0, output);
});

test("a home directory written with a drive letter and forward slashes is a home directory too", needsCheckout, (t) => {
  const dir = repoCopy(t);
  const path = join(dir, "docs", "why.md");
  writeFileSync(path, `${readFileSync(path, "utf8")}\n\nCopied from C:/Users/alice/notes.md.\n`);

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /docs\/why\.md: names the home directory C:\/Users\/alice\//);
});

test("a drive home written in lower case is a home directory, and a path that only holds users/ or home/ is not", needsCheckout, (t) => {
  // The documents describe Rails and JavaScript repositories, whose views, routes and pages say users and home.
  const dir = repoCopy(t);
  const append = (rel, line) => writeFileSync(join(dir, rel), `${readFileSync(join(dir, rel), "utf8")}\n\n${line}\n`);
  append("docs/how-it-works.md", "Copied from c:\\users\\bob\\notes.md.");
  append("docs/why.md", "Rails renders `app/views/users/show.html.erb` for `GET /api/users/:id`, `pages/home/index.tsx` is a page, and https://x.test/users/alice/repos a URL.");
  append("docs/measurements/2026-08-16-vscode.md", "Read `app/views/users/index.html.erb` and `src/home/feed.ts`.");

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /docs\/how-it-works\.md: names the home directory c:\\users\\bob\\$/m);
  assert.doesNotMatch(output, /docs\/why\.md:/);
  assert.doesNotMatch(output, /2026-08-16-vscode\.md:/);
});

test("the grammars' licenses are third-party text, so no house rule on prose reads them", needsCheckout, (t) => {
  const dir = repoCopy(t);
  const path = join(dir, REL.anatomiya, "grammars", "LICENSES.md");
  writeFileSync(path, `${readFileSync(path, "utf8")}\nSee offset 123,456,789 and /home/alice/LICENSE.\n`);

  const { status, output } = check(dir);

  assert.equal(status, 0, output);
});

test("a research note and a test module carrying that path are failed too", needsCheckout, (t) => {
  const dir = repoCopy(t);
  for (const rel of ["docs/research/what-no-row-reads.md", "test/encode.test.mjs"]) {
    const path = join(dir, rel);
    writeFileSync(path, `${readFileSync(path, "utf8")}\n// Read from ${join(homedir(), "notes.md")}\n`);
  }

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /docs\/research\/what-no-row-reads\.md: carries the path of the machine it was written on/);
  assert.match(output, /test\/encode\.test\.mjs: carries the path of the machine it was written on/);
});

test("a document quoting a byte offset into a build is failed, in any spelling the notes used", needsCheckout, (t) => {
  // A build's offsets come with the build's code beside them, and neither is this repository's to publish.
  const dir = repoCopy(t);
  const append = (rel, line) => writeFileSync(join(dir, rel), `${readFileSync(join(dir, rel), "utf8")}\n\n${line}\n`);
  append("docs/research/what-no-row-reads.md", "**read**, offset 123,456,789, the spawn generator.");
  append("docs/why.md", "The rule walk asks for it (BUNDLE@1234567).");
  append("docs/how-it-works.md", "It sits at offset 1234567.");
  append("docs/agents/domain.md", "Offset 12,345,678 holds it.");

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /docs\/research\/what-no-row-reads\.md: quotes a byte offset into a build/);
  assert.match(output, /docs\/why\.md: quotes a byte offset into a build/);
  assert.match(output, /docs\/how-it-works\.md: quotes a byte offset into a build/);
  assert.match(output, /docs\/agents\/domain\.md: quotes a byte offset into a build/);
});

// A note about a past release is what a changelog holds: the entry naming a
// file at the path it had then is true of that release and would be false
// rewritten to today's.
test("a changelog names the paths its releases had", (t) => {
  const dir = repoCopy(t);
  const path = join(dir, "CHANGELOG.md");
  writeFileSync(path, `${readFileSync(path, "utf8")}\n\nThe read was in \`lib/hook.mjs\` then.\n`);

  const { status, output } = check(dir);

  assert.equal(status, 0, output);
});

// --- the glossary -----------------------------------------------------------

const entry = (name, body, avoid) => `**${name}**:\n${body}\n_Avoid_: ${avoid}\n`;

test("a word an entry displaces is found where it is written, by file and line", () => {
  const { terms } = readGlossary(entry("Test tree", "A directory a runner reads tests from.", "test folder, spec directory"));

  const found = avoidedWords(terms, [["docs/a.md", "One line.\nThe specs sit in a test folder here.\n"]]);

  assert.deepEqual(found, [{ rel: "docs/a.md", line: 2, word: "test folder", term: "Test tree" }]);
});

test("a plural is the same word", () => {
  const { terms } = readGlossary(entry("Test tree", "A directory a runner reads tests from.", "spec directory, non-test"));

  const found = avoidedWords(terms, [["docs/a.md", "Two spec directories.\nSome non-tests.\n"]]);

  assert.deepEqual(found.map((f) => [f.line, f.word]), [[1, "spec directory"], [2, "non-test"]]);
});

test("a test name or a claim written as a template is read, and so is a test named through each", () => {
  const { terms } = readGlossary(entry("Test tree", "A directory a runner reads tests from.", "test folder"));
  const source = "test(`reads a test folder`, () => {});\nconst row = { claim: `files in a test folder` };\nit.each([1])(\"a test folder %s\", () => {});\n";

  assert.deepEqual(avoidedWords(terms, [["t.test.mjs", source]]).map((f) => f.line), [1, 2, 3]);
});

test("a source file the parser rejects is read whole", () => {
  const { terms } = readGlossary(entry("Test tree", "A directory a runner reads tests from.", "test folder"));

  assert.deepEqual(avoidedWords(terms, [["b.mjs", "const = ;\n// a test folder\n"]]).map((f) => f.line), [2]);
});

test("a word is not joined across a blank line, and a quote wrapped onto the next line is a quote", () => {
  const { terms } = readGlossary(entry("Test tree", "A directory a runner reads tests from.", "test folder"));

  assert.deepEqual(avoidedWords(terms, [["docs/a.md", "Ends with test\n\nfolder starts this one.\nA `quoted test\nfolder` here.\n"]]), []);
});

test("a single word and a word with a sense note are left to a reader", () => {
  const { terms } = readGlossary(entry("Producer", "A file a test could be written for.", "source file (for the counted set), trigger"));

  assert.deepEqual(avoidedWords(terms, [["docs/a.md", "A source file can trigger a scan.\n"]]), []);
});

test("a quote, and a term's own longer name, are not the word", () => {
  const glossary = entry("Namesake test", "A test named for its file.", "paired test") + "\n" + entry("Paired test project", "A project of tests.", "companion project");
  const { terms } = readGlossary(glossary);

  assert.deepEqual(avoidedWords(terms, [["docs/a.md", "The `paired test` label, and a Paired Test Project beside it.\n"]]), []);
});

test("a word wrapped across two lines is found at the line it starts on, in prose and in a comment", () => {
  const { terms } = readGlossary(entry("Test tree", "A directory a runner reads tests from.", "spec directory"));

  const found = avoidedWords(terms, [
    ["docs/a.md", "First.\nIt reads a spec\n  directory whole.\n"],
    ["lib/b.mjs", "const a = 1;\n// asks a spec\n// directory for specs\n"],
  ]);

  assert.deepEqual(found.map((f) => [f.rel, f.line]), [["docs/a.md", 2], ["lib/b.mjs", 2]]);
});

test("a source file is read in its comments, test names and claims, and not in its other strings", () => {
  const { terms } = readGlossary(entry("Test tree", "A directory a runner reads tests from.", "test folder, spec directory"));
  const source = 'test("reads a test folder", () => {\n  const fixture = "a spec directory";\n});\n// one test folder\nconst row = { claim: "files sit in a test folder" };\n';

  const found = avoidedWords(terms, [["test/a.test.mjs", source]]);

  assert.deepEqual(found.map((f) => [f.line, f.word]), [[1, "test folder"], [4, "test folder"], [5, "test folder"]]);
});

test("an entry parses to its definition and the words it displaces", () => {
  const { terms, problems } = readGlossary(entry("Area", "A directory holding enough source files.", "module, package"));

  assert.deepEqual(problems, []);
  assert.equal(terms.get("Area").body, "A directory holding enough source files.");
  assert.equal(terms.get("Area").avoid, "module, package");
});

test("a definition spanning several lines keeps all of them", () => {
  const { terms } = readGlossary(entry("Area", "One line.\nAnd a second.", "module"));

  assert.equal(terms.get("Area").body, "One line.\nAnd a second.");
});

test("an entry with no _Avoid_ line is named, and does not swallow the entry after it", (t) => {
  // A blank line closes an entry. Without that the parser reads the next
  // entry's definition as this one's and reports nothing at all.
  const text = `**Area**:\nA directory.\n\n${entry("Root", "A directory the roster names.", "folder")}`;
  const { terms, problems } = readGlossary(text);

  assert.deepEqual(problems, ["Area has no _Avoid_ line, so nothing says which words it displaces"]);
  assert.equal(terms.get("Area").body, "A directory.");
  assert.equal(terms.get("Root").avoid, "folder");
});

test("an entry with nothing under it is named", () => {
  const { problems } = readGlossary("**Area**:\n_Avoid_: module\n");

  assert.deepEqual(problems, ["Area has no definition under it"]);
});

test("an entry defined twice names both lines, so the author can delete one", () => {
  const { problems } = readGlossary(`${entry("Area", "First.", "module")}\n${entry("Area", "Second.", "package")}`);

  assert.deepEqual(problems, ["Area is defined twice, on line 1 and line 5"]);
});

test("an entry with its definition on the line of its name is named, and a bold word opening a later line is not", () => {
  const { problems } = readGlossary(`${entry("Area", "First.", "module")}\n**Family**: a group of languages.\n_Avoid_: kind\n`);
  assert.deepEqual(problems, ["Family has its definition on the line of its name, on line 5"]);
  assert.deepEqual(readGlossary(entry("Producer", "The word has a second meaning in a\n**co-change claim**: the class of file.", "cause")).problems, []);
});

test("bold words inside a definition are not entries", () => {
  // `Unexamined` names its four outcomes in bold mid-sentence. Reading those as
  // entries would report four definitions with no _Avoid_ line each.
  const { terms, problems } = readGlossary(entry("Unexamined", "Which of them: **crashed**, or **rejected**.", "failed"));

  assert.deepEqual(problems, []);
  assert.deepEqual([...terms.keys()], ["Unexamined"]);
});

test("a glossary checked out with CRLF endings parses the same as one with LF", () => {
  const lf = entry("Area", "A directory.", "module");
  const { terms, problems } = readGlossary(lf.replace(/\n/g, "\r\n"));

  assert.deepEqual(problems, []);
  assert.equal(terms.get("Area").body, "A directory.");
  assert.equal(terms.get("Area").avoid, "module");
});

test("the shipped glossary is whole", () => {
  // The unit cases above prove the parser reports; this one is the file.
  const { terms, problems } = readGlossary(readFileSync(join(ROOT, "CONTEXT.md"), "utf8"));

  assert.deepEqual(problems, []);
  assert.ok(terms.size > 30, `only ${terms.size} entries parsed`);
});

test("the glossary names every outcome the parser counts a file as", () => {
  const { terms } = readGlossary(readFileSync(join(ROOT, "CONTEXT.md"), "utf8"));
  const body = terms.get("Unexamined").body;

  for (const outcome of PARSE_OUTCOMES) {
    assert.match(body, new RegExp(`\\b${outcome}\\b`), `Unexamined does not name ${outcome}`);
  }
});

test("an entry that loses its _Avoid_ line fails the check", { ...needsCheckout }, (t) => {
  const dir = repoCopy(t);
  const path = join(dir, "CONTEXT.md");
  // Anchored and line-ending agnostic: git checks this file out CRLF on
  // Windows, and a literal "\n" matched nothing there, so the copy stayed
  // whole and the check passed while the case read as covered.
  writeFileSync(path, readFileSync(path, "utf8").replace(/^_Avoid_: module, package, folder, scope\r?\n/m, ""));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /Area has no _Avoid_ line/);
});

test("an outcome the glossary stops naming fails the check", { ...needsCheckout }, (t) => {
  // The one claim here that reaches the code. A sixth outcome added to
  // `PARSE_OUTCOMES` and never written down reaches a reader as a word the
  // glossary does not hold, and this is what says so.
  const dir = repoCopy(t);
  const path = join(dir, "CONTEXT.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("**oversize** past the per-file cap", "past the per-file cap"));

  const { status, output } = check(dir);

  assert.equal(status, 1, output);
  assert.match(output, /Unexamined does not name oversize/);
});

// Importing this module ran the whole gate: the two tests that reach a reader
// spawned the binary for `--help`, ran `git ls-files` and read every document
// before their first assertion. The gate is a function now, and this is the
// one call that runs it, on the checkout the suite is in.
test("the gate is a function, and on this checkout it answers no problem", needsCheckout, () => {
  const { problems, owed, summary } = checkDocs();

  assert.deepEqual(problems, []);
  assert.equal(owed.size, 0);
  assert.match(summary, /^docs match the code: \d+ dimensions/);
});

test("a blank line between two rows of one table is found, and two tables side by side are not", () => {
  // Three of the index's eight tables were cut this way: GitHub ends a table at
  // a blank line, so every row after it rendered as a line of raw pipes.
  const cut = ["| # | Decision |", "|---|---|", "| A1 | one |", "", "| A2 | two |", "| A3 | three |"].join("\n");
  const two = ["| a | b |", "|---|---|", "| 1 | 2 |", "", "| c | d |", "|---|---|", "| 3 | 4 |"].join("\n");
  const crlf = cut.replaceAll("\n", "\r\n");

  assert.deepEqual(tableSplits(cut), [4]);
  assert.deepEqual(tableSplits(two), []);
  assert.deepEqual(tableSplits(crlf), [4], "a checkout with CRLF endings reads the same");
  assert.deepEqual(tableSplits("text\n\n| a | b |\n|---|---|\n"), []);
});

test("the usage guide's dimension counts are read against the registry", (t) => {
  // The README's long sections moved to docs/usage.md with their counts, and a
  // count no gate reads is one that drifts.
  const dir = repoCopy(t);
  const wrong = bumpCount(dir, /(\d+) for Ruby/, "docs/usage.md");

  const { status, output } = check(dir);

  assert.equal(status, 1);
  assert.ok(output.includes(`docs/usage.md: says "${wrong}"`), output);
});

test("the usage guide's runtime dependency count is read against the manifest", (t) => {
  const { status, output } = miscount(t, "docs/usage.md", "three runtime dependencies", "four runtime dependencies");

  assert.equal(status, 1);
  assert.ok(output.includes('docs/usage.md: says "four runtime dependencies"'), output);
});

// --- a rule over documents held as strings ------------------------------------

// Every case above copies the repository and runs the gate whole. A rule is a
// function of the context, and the context reads through `documentsFrom`, so
// a rule's own cases hand it the two documents it reads and nothing else.
const ruleOver = (rule, files) => {
  const { problems, claim } = claims();
  RULES[rule](context(documentsFrom(files), claim));
  return problems;
};

test("a dimension count a document states is read against the registry, over strings", () => {
  const problems = ruleOver("dimensionCounts", { "README.md": "It counts 3 dimensions.\n", "docs/usage.md": "", "docs/how-it-works.md": "", "CHANGELOG.md": "" });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /^README\.md: says "3 dimensions", the registry holds \d+$/);
});

test("section 4's table holds one line for each row read off a tree, with its precision, over strings", () => {
  const rel = "docs/how-it-works.md";
  const table = readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  const over = (from, to) => ruleOver("rowTable", { [rel]: table.replace(from, to) });
  assert.deepEqual(over("", ""), []);
  assert.deepEqual(over(/^\| `swallowed_error` .*\r?\n/m, ""), [`${rel}: section 4's table says nothing of swallowed_error, which is precise`]);
  assert.deepEqual(over("| `swallowed_error` | precise", "| `swallowed_error` | partial"), [`${rel}: section 4's table says partial of swallowed_error, which is precise`]);
  assert.deepEqual(over("| `swallowed_error` |", "| `gone_row` | partial |\n| `swallowed_error` |"), [`${rel}: section 4's table lists gone_row, which no row has`]);
});

test("the runtime dependency set is held to the plugin's manifest, over strings", () => {
  const files = {
    [`${REL.anatomiya}/package.json`]: JSON.stringify({ dependencies: { "oxc-parser": "1.0.0" } }),
    "SECURITY.md": "oxc-parser is the only runtime dependency.\n",
    "README.md": "nothing named\n",
  };
  assert.deepEqual(ruleOver("runtimeDependencies", files), [
    'SECURITY.md: says "only runtime dependency" with 1 of them',
    "README.md: does not name the runtime dependency oxc-parser",
  ]);
});

test("a measurement carrying a local path is named, over strings", () => {
  const problems = ruleOver("measurementPaths", { "docs/measurements/2026-01-01-run.md": "| repo | /Users/someone/code/app |\n", "docs/measurements/notes.txt": "/Users/someone\n" });
  assert.deepEqual(problems, ["docs/measurements/2026-01-01-run.md: carries the local path /Users/someone"]);
});

test("the 0.90 bar has to be stated somewhere, over strings", () => {
  assert.deepEqual(ruleOver("gateTable", { "README.md": "", "docs/usage.md": "", "docs/how-it-works.md": "" }), ["docs: no document states the 0.90 bar, which is the one number that never moves"]);
  assert.deepEqual(ruleOver("gateTable", { "README.md": "the 0.90 bar", "docs/usage.md": "", "docs/how-it-works.md": "" }), []);
});

test("a rule that runs the binary says nothing over strings, rather than throwing", () => {
  assert.deepEqual(ruleOver("commandSurface", { "README.md": "" }), []);
});

test("one reading serves every rule: a document asked for twice is read once", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-documents-"));
  t.after(() => removeTree(dir));
  writeFileSync(join(dir, "a.md"), "one");
  const docs = documents(dir);
  assert.equal(docs.read("a.md"), "one");
  writeFileSync(join(dir, "a.md"), "two");
  assert.equal(docs.read("a.md"), "one", "the second ask is the first reading");
  assert.equal(docs.readOr("gone.md", null), null);
  assert.match(docs.readJson("gone.md").problem, /is missing/);
});

test("every rule is in the table once, and the table is what the gate runs", () => {
  assert.deepEqual(Object.keys(RULES), [
    "dimensionCounts", "rowTable", "buildContract", "gateTable", "caveatCodes", "severityReasons", "workingTree", "commandSurface",
    "glossaryShape", "intakeTable", "runtimeDependencies", "enginesAndGrammars", "measurementPaths", "trackedDocuments", "versions",
  ]);
  for (const [name, rule] of Object.entries(RULES)) assert.equal(typeof rule, "function", name);
});
