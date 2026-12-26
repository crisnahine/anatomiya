import { test } from "node:test";
import assert from "node:assert/strict";
import { needsPathControl, needsPosixPaths, needsShebang, needsSymlinks, removeTree } from "./platform.mjs";
import { repository } from "./repository.mjs";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { countsNothingIn, scan } from "../plugins/anatomiya/lib/scan.mjs";
import { collect as collectCorpus } from "../plugins/anatomiya/lib/corpus.mjs";
import { renderArea, renderOverview } from "../plugins/anatomiya/lib/render.mjs";
import { planMap, writeMap } from "../plugins/anatomiya/lib/write.mjs";
import { TARGETS } from "../plugins/anatomiya/lib/targets.mjs";
import { factsJson } from "../plugins/anatomiya/lib/facts.mjs";
import { scanLines, scanSummary } from "../plugins/anatomiya/lib/summary.mjs";
import { areaId, discover, globsReach } from "../plugins/anatomiya/lib/areas.mjs";
import { holdsTestIn, ownLayout } from "../plugins/anatomiya/lib/hook.mjs";
import { echoContext } from "../plugins/anatomiya/lib/echo.mjs";
import { isTestPath, noticeFor } from "../plugins/anatomiya/lib/precedent.mjs";
import { runNotice } from "../plugins/anatomiya/lib/hook-verbs.mjs";
import { claudeCodeReaches } from "./paths-reader.mjs";
import { buildPin, PIN_PATH, PIN_SCHEMA, readPin, resolve as resolveBaseline, writePin } from "../plugins/anatomiya/lib/baseline.mjs";
import { parseAll } from "../plugins/anatomiya/lib/parse.mjs";
import { RUBY_GUARDS } from "../plugins/anatomiya/lib/ruby.mjs";
import { defaultPoolSize } from "../plugins/anatomiya/lib/pool.mjs";
import { checkerBlocked, loadTypeScript, runSemantic, verdictStamp } from "../plugins/anatomiya/lib/semantic.mjs";
import { buildVersion } from "../plugins/anatomiya/lib/readiness.mjs";
import { needsRuby } from "./ruby-available.mjs";

// Claude Code's bodies on a plan, by filename.
const bodiesOf = (plan) => new Map(plan.targets.claude.write.map((w) => [w.name, w.body]));

// The directory is removed through the test context, so a failing assertion
// still cleans up instead of leaving a repository in the temporary directory.
function repo(t, build) {
  // A scan that failed can leave a history read behind it, which holds the directory open on Windows; the
  // repository's own removal waits for it.
  const { dir, git, write, author } = repository(t, { prefix: "anatomiya-scan-", body: () => "export const x = 1\n" });
  build(dir, { git, write, author, pin });
  return dir;

  /** Accept a baseline: the pinned file list per area, at the given commit. */
  function pin(areas, sha = git("rev-parse", "HEAD").trim()) {
    const body = { schema: PIN_SCHEMA, sha, areas };
    const abs = join(dir, PIN_PATH);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, JSON.stringify(body, null, 2) + "\n");
    return sha;
  }
}

/** Module-level bindings, which is what the module_state_const dimension counts. */
function moduleSource(i, kind = "const") {
  return `const first${i} = 1\n${kind} second${i} = 2\nexport { first${i}, second${i} }\n`;
}

function dimension(result, path, key) {
  const area = result.areas.find((a) => a.path === path);
  assert.ok(area, `area ${path} exists`);
  const dim = area.dimensions.find((d) => d.key === key);
  assert.ok(dim, `${path} counts ${key}`);
  return dim;
}

/** Everything a second scan of unchanged source must reproduce exactly. */
function stable(result) {
  return {
    corpus: result.corpus,
    parse: result.parse,
    suppressAll: result.suppressAll,
    baseline: result.baseline,
    areas: result.areas.map((a) => ({
      id: a.id,
      path: a.path,
      glob: a.glob,
      fileCount: a.fileCount,
      baseline: a.baseline,
      dimensions: a.dimensions.map((d) => ({
        key: d.key,
        applicability: d.applicability,
        candidates: d.candidates,
        conforming: d.conforming,
        authors: d.authors,
        ratio: d.ratio,
        directive: d.directive,
        gate: d.gate,
        files: d.files,
        exceptions: d.exceptions,
        baseline: d.baseline,
      })),
    })),
  };
}

test("a scan that fails while the checker runs beside it stops the checker", async (t) => {
  if (defaultPoolSize() === 1) return t.skip("with no spare core the checker waits for the parse");
  if (!(await loadTypeScript())) return t.skip("typescript is not installed");
  const dir = repo(t, (d, { git, write }) => {
    write("tsconfig.json", "{}\n");
    write("src/a.ts");
    git("add", ".");
    git("commit", "-qm", "init");
    write("node_modules/dep/index.js", "\n");
  });
  assert.equal(await checkerBlocked(dir, { checkedRels: ["src/a.ts"] }), null, "the fixture has to open the checker's gate");
  const signals = [];
  const fakeChecker = (root, files, { signal }) => {
    signals.push(signal);
    return new Promise((done) => signal.addEventListener("abort", () => done({ records: new Map(), error: "stopped" })));
  };

  await assert.rejects(scan(dir, { guards: { nope: {} }, runChecker: fakeChecker }), /nope/);
  // Either the checker started before the parse failed or its gate is still
  // settling; give the gate the time it takes to reach the checker.
  await new Promise((resolve) => setTimeout(resolve, 1_500));

  assert.ok(signals.every((s) => s.aborted), "a checker the failed scan started was left to run out its clock");
});

test("a scan that counted tracked source never also counts untracked source", async (t) => {
  // The overview's head lines for the two states say opposite things: one says
  // nothing was counted, the other says the counts were cut short. The bound
  // has room for one of them, and `render.test.mjs` holds the roster over the
  // reachable half on the strength of this.
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.js", "export const a = 1;\n");
    write("src/b.js", "export const b = 2;\n");
    git("add", "-A");
    git("commit", "-qm", "init");
    write("src/loose.js", "export const c = 3;\n");
  });

  const result = await scan(dir);

  assert.ok(result.corpus.files > 0, "the corpus holds the tracked files");
  assert.equal(result.corpus.untracked, 0, "so the untracked count is not asked for");
});

test("a scan that found no tracked source is never also a truncated scan", async (t) => {
  // The other half of the same pair. Both head lines together is the shape the
  // roster has no room for, so each direction is held rather than assumed.
  const dir = repo(t, (d, { git, write }) => {
    write("README.md", "# hi\n");
    git("add", "-A");
    git("commit", "-qm", "init");
    write("src/loose.js", "export const c = 3;\n");
  });

  const result = await scan(dir);

  assert.ok(result.corpus.untracked > 0, "the untracked source is counted");
  assert.equal(result.corpus.truncated, false);
  assert.equal(result.suppressAll, false, "so no truncation line joins the untracked one");
});

test("a repository with no source files produces no areas", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("README.md", "# hi\n");
    write("docs/design.md", "# design\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.equal(result.corpus.files, 0);
  assert.deepEqual(result.areas, []);
  assert.deepEqual(result.parse, {
    parsed: 0,
    crashed: 0,
    skipped: 0,
    // A file that answers `ok: false` is charged here rather than counted as
    // parsed, which is what made a repository nothing could read look empty.
    failed: 0,
    syntaxErrors: 0,
    missingParser: null,
    missingStripper: false,
    // No file routed to an engine, so none ran: an engine that never started
    // reports no version, and none of them is missing either.
    engines: {},
    missingEngines: [],
    // No language is unreadable when the corpus holds none: an empty repository
    // is answered, not blindly skipped, and a scan of it may still clean up.
    unreadable: [],
  });

  // The overview still renders, because an empty repository is a real answer.
  assert.match(renderOverview(result, { uncovered: 0 }), /^## Areas \(0\)$/m);
});

test("a repository with no history produces no authors and still scans", async (t) => {
  // `git ls-files` sees the index, `git log` has nothing to read. The author
  // gate handles the gap; it is not an error that should lose the scan.
  // Twenty files, not six: `moduleSource` yields two sites each, and the
  // evidence gate refuses a perfect record under 35 sites before the author
  // gate is ever consulted. This test is about the author gate.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 20; i++) write(`src/m${i}.ts`, moduleSource(i));
    git("add", "-A");
  });

  const result = await scan(dir);

  assert.equal(result.corpus.files, 20);
  assert.equal(result.areas.length, 1);
  const dims = result.areas[0].dimensions;
  assert.ok(dims.length > 0, "counts are still produced");
  for (const d of dims) {
    assert.equal(d.authors, 0);
    assert.equal(d.directive, false);
    assert.equal(d.gate, "authors", "D4: nobody's convention is not a convention");
  }
});

test("scanning a directory outside any repository fails loudly", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-scan-nogit-"));
  t.after(() => removeTree(dir));

  await assert.rejects(() => scan(dir), /not a git repository/);
});

test("a file that kills the parser costs that one file", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    // Deep nesting is what was measured taking oxc down with an uncatchable
    // SIGSEGV from inside parseSync (B2).
    write("src/bomb.ts", "const x = " + "[".repeat(60_000) + "1" + "]".repeat(60_000) + "\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.equal(result.corpus.files, 7);
  assert.equal(result.parse.crashed, 1, "the crash is reported, not swallowed");
  assert.equal(result.parse.parsed, 7, "every file got an answer");
  assert.equal(result.areas.length, 1, "the six healthy files still make an area");

  const dim = dimension(result, "src", "module_state_const");
  assert.equal(dim.applicability, 6, "the crashed file contributes no sites");
  assert.ok(!dim.files.includes("src/bomb.ts"));
});

test("the scan counts a grammar's unread files apart, and a record of the older languages is the one it was", async (t) => {
  const older = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    write("src/broken.ts", "export const broken = 5\nfoo(\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const before = (await scan(older)).parse;
  assert.equal(before.syntaxErrors, 1);
  assert.equal("rejections" in before, false, "nothing new on a record no grammar touched");

  const mixed = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    write("src/broken.ts", "export const broken = 5\nfoo(\n");
    // Correct Kotlin the grammar has no rule for: a member on the line that closes its class.
    write("app/A.kt", "class A { fun f() {} }\n");
    write("app/B.kt", "class B { val x = 1 }\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const after = (await scan(mixed)).parse;
  assert.equal(after.syntaxErrors, 3, "the count of files rejected, whoever rejected them");
  assert.deepEqual(after.rejections, { syntax: 1, grammar: 2 });
});

test("the scan counts the files it read with one branch of their conditionals, and says so under Not covered", async (t) => {
  const member = (i) => `namespace App;\n\npublic class M${i}\n{\n    public int F(int x)\n    {\n        return x + ${i};\n    }\n}\n`;
  const older = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/M${i}.cs`, member(i));
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const before = await scan(older);
  assert.equal("oneBranch" in before.parse, false, "nothing new on the record of a run that read every file whole");
  assert.doesNotMatch(renderOverview(before, { uncovered: 0 }), /one branch/);

  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/M${i}.cs`, member(i));
    write("src/Chain.cs", 'namespace App;\n\npublic class Chain\n{\n    public bool F(string s)\n    {\n        return s\n#if SPAN\n            .Trim()\n#else\n            .TrimEnd()\n#endif\n            .StartsWith("a");\n    }\n}\n');
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const after = await scan(dir);
  assert.equal(after.parse.syntaxErrors, 0);
  assert.equal(after.parse.oneBranch, 1);
  assert.match(renderOverview(after, { uncovered: 0 }), /^- 1 file was read with one branch of each #if, not the others$/m);
});

test("a file the parser could not read costs that one file", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    // oxc recovers instead of dying, so this file was charged as parsed and its
    // recovery walked as if it were the file. Whatever the recovery leaves is
    // not what anyone wrote, and on react/react 288 files are this shape.
    write("src/broken.ts", "export const broken = 5\nfoo(\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.equal(result.corpus.files, 7);
  assert.equal(result.parse.syntaxErrors, 1, "reported as what it is, not as a file that could not be read");
  assert.equal(result.parse.failed, 0, "a syntax error is not the same as an unreadable file");
  assert.equal(result.parse.parsed, 7, "every file got an answer");

  const dim = dimension(result, "src", "module_state_const");
  assert.equal(dim.applicability, 6, "the unreadable file contributes no sites");
  assert.ok(!dim.files.includes("src/broken.ts"));
});

test("a directory nothing could be counted in is not a directory that was too small", async (t) => {
  // Discovery put all six in an area; the area was then dropped because no
  // dimension found a site, which is the parse failure and not the floor. The
  // uncovered count folded the two together and named only the floor.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/broken${i}.ts`, `export const a${i} = 1\nfoo(\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.equal(result.corpus.files, 6);
  assert.equal(result.parse.syntaxErrors, 6, "none of them was read");
  assert.equal(result.areas.length, 0, "so the area they were in states nothing and is dropped");
  assert.equal(result.corpus.orphaned, 0, "and none of them was left without an area by discovery");
});

test("the corpus tallies every file it has no language for, by extension", async (t) => {
  // The overview names an unread language from this field, and it exists
  // because the roster cannot be counted back off for the number: a root prints
  // its top two extensions and folds the rest away, which held 781 of the
  // 1,016 files next.js had in a language this did not read. Pinned here rather than only at the renderer, where a
  // hand-built record would pass whatever the scan actually stored.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 4; i++) write(`src/a${i}.ts`, `export const a${i} = 1\n`);
    for (let i = 0; i < 3; i++) write(`styles/core/m${i}.css`, `.m${i} { top: ${i}px }\n`);
    write("styles/api/n0.css", ".n { top: 0 }\n");
    write("README.md", "# hi\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.deepEqual(result.corpus.otherExts, [[".css", 4], [".md", 1]]);
  assert.equal("scriptOnly" in result.corpus, false, "a repository with no component carries no count of them");
  assert.equal(result.corpus.files, 4, "and the source count is the four it can read");
});

test("a language whose parser could not run at all is named", async (t) => {
  // The condition is "the parser never ran", which is what a missing
  // interpreter looks like: every file charged as a crash. It is not "no file
  // came back ok". A syntax error also fails a file, and treating that as a
  // blind run let one bad file in a one-file language freeze the whole map.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    // Deep nesting takes oxc down with a SIGSEGV, which is a crash, and this is
    // the only .jsx file in the repository.
    write("src/bomb.jsx", "const x = " + "[".repeat(60_000) + "1" + "]".repeat(60_000) + "\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.equal(result.parse.crashed, 1);
  assert.deepEqual(result.parse.unreadable, ["jsx"], "no jsx file was readable, and the parser never answered");
});

test("a file skipped before the parser ran is no proof the parser answered", async (t) => {
  // An oversize file never reaches the engine, so it says nothing about
  // whether the engine is there. Counted as an answer, one generated bundle
  // beside a missing engine let the scan remove every area of that language.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    write("src/bomb.jsx", "const x = " + "[".repeat(60_000) + "1" + "]".repeat(60_000) + "\n");
    write("gen/big.jsx", "export const v = 1\n".repeat(60_000));
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.equal(result.parse.skipped, 1, "the bundle was skipped for its size");
  assert.deepEqual(result.parse.unreadable, ["jsx"], "and the one jsx file the parser was handed never answered");
});

test("a language every file of which was skipped for its size is not a blind one", async (t) => {
  // The symmetric case: nothing reached the engine, so nothing says it failed.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    write("gen/big.jsx", "export const v = 1\n".repeat(60_000));
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.equal(result.parse.skipped, 1);
  assert.deepEqual(result.parse.unreadable, []);
  assert.equal(result.readNothing, false);
});

test("an area holding a file of a language no file of which was read is held, not described", async (t) => {
  // Decided per language (B41): described from the half of its files that
  // answered, the area's file would be written over with claims this run had
  // no way to measure. It is handed to the writer to leave as it is, while a
  // directory of the language that was read is described as usual.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    write("src/bomb.jsx", "const x = " + "[".repeat(60_000) + "1" + "]".repeat(60_000) + "\n");
    for (let i = 0; i < 6; i++) write(`lib/n${i}.ts`, moduleSource(10 + i));
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.deepEqual(result.parse.unreadable, ["jsx"]);
  assert.deepEqual(result.held.map((a) => a.path), ["src"]);
  assert.deepEqual(result.areas.map((a) => a.path), ["lib"], "the directory that was read is still described");
  assert.equal(result.readNothing, false);
});

test("one file with a syntax error is not a language this run went blind on", async (t) => {
  // Measured: six healthy .ts files and one broken .jsx froze the entire map,
  // wrote nothing, and told the reader a interpreter was missing. jsx is its
  // own language, so one file is the whole population of it.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    write("src/broken.jsx", "export const x = <div>\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.equal(result.parse.syntaxErrors, 1, "the file is still reported unread");
  assert.deepEqual(result.parse.unreadable, [], "but the parser ran, so this run can still speak");
});

test("a file discovery could not place is counted as orphaned", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) write(`src/deep/m${i}.ts`, moduleSource(i));
    // Two files one level up, below the floor, with no ancestor that clears it.
    write("src/loose.ts", moduleSource(90));
    write("src/other.ts", moduleSource(91));
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.deepEqual(result.areas.map((a) => a.path), ["src/deep"]);
  assert.equal(result.corpus.orphaned, 2, "the two the floor left behind");
});

test("an area's globs stay off the fixture and generated files the corpus left out", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 8; i++) write(`src/comp/m${i}.ts`, moduleSource(i));
    write("src/comp/fixtures/F.ts", moduleSource(90));
    write("src/comp/Gen.ts", "// Code generated by protoc. DO NOT EDIT.\nexport const g = 1\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  const [comp] = result.areas;
  assert.equal(comp.path, "src/comp");
  assert.equal(globsReach(comp.globs, "src/comp/m0.ts"), true);
  assert.equal(globsReach(comp.globs, "src/comp/fixtures/F.ts"), false);
  assert.equal(globsReach(comp.globs, "src/comp/Gen.ts"), false);
});

test("a path with a newline or a leading dash survives the whole scan", needsPosixPaths, async (t) => {
  // F1 and F5 end to end: the corpus is NUL-split, and no repository-controlled
  // path reaches an argument position where git or the parser reads it as an
  // option. A path lost here would silently shrink an area's population.
  const odd = ["src/we\nird.ts", "src/-dash.ts"];
  const dir = repo(t, (d, { git, write, author }) => {
    for (let i = 0; i < 5; i++) write(`src/m${i}.ts`, moduleSource(i));
    git("add", "-A");
    git("commit", "-qm", "init");
    // Only these two files carry the second author, so the author count is
    // where a path the log walk dropped would show up.
    author("second@t.test");
    write(odd[0], moduleSource(90));
    write(odd[1], moduleSource(91));
    git("add", "-A");
    git("commit", "-qm", "odd paths");
  });

  const result = await scan(dir);

  assert.equal(result.corpus.files, 7);
  assert.equal(result.parse.crashed, 0);
  const dim = dimension(result, "src", "module_state_const");
  for (const rel of odd) assert.ok(dim.files.includes(rel), `${JSON.stringify(rel)} was counted`);
  assert.equal(dim.authors, 2, "git log attributed the odd paths too");
});

test("the author who wrote only the exception is not a second author of the habit", async (t) => {
  // D4 counts authors over the files carrying the side being stated. Sixty
  // files by one person hold every conforming site, and a second person wrote
  // the one file that breaks the habit. Counted over every file with a site,
  // the deviator became the second pair of hands the gate asks for, and the
  // map stated one person's habit as the directory's convention.
  const counterOnly = "let first = 1\nlet second = 2\nexport { first, second }\n";
  const dir = repo(t, (d, { git, write, author }) => {
    for (let i = 0; i < 60; i++) write(`src/m${i}.ts`, moduleSource(i));
    git("add", "-A");
    git("commit", "-qm", "init");
    author("second@t.test");
    write("src/zz.ts", counterOnly);
    git("add", "-A");
    git("commit", "-qm", "the exception");
  });

  const result = await scan(dir);
  const dim = dimension(result, "src", "module_state_const");

  assert.equal(result.authors.repo, 2, "the bar is two: this repository has two people in it");
  assert.deepEqual({ candidates: dim.candidates, conforming: dim.conforming }, { candidates: 122, conforming: 120 });
  assert.equal(dim.authors, 1, "only one person wrote a conforming site");
  assert.equal(dim.directive, false);
  assert.equal(dim.gate, "authors");
});

test("two scans of an unchanged repository agree", async (t) => {
  // This is what makes the overview's byte-stability claim reachable (A5).
  const dir = repo(t, (d, { git, write, author }) => {
    for (let i = 0; i < 20; i++) write(`src/m${i}.ts`, moduleSource(i));
    git("add", "-A");
    git("commit", "-qm", "init");
    author("second@t.test");
    write("src/m0.ts", moduleSource(0) + "const extra = 3\nexport { extra }\n");
    git("commit", "-qam", "second");
  });

  const first = await scan(dir);
  const second = await scan(dir);

  assert.deepEqual(stable(second), stable(first));

  const overview = (r) => renderOverview(r, { uncovered: 0 });
  assert.equal(Buffer.compare(Buffer.from(overview(first)), Buffer.from(overview(second))), 0);

  // Two authors and a leaf directory, so the map has something to state. A
  // scan that agreed with itself while saying nothing would prove little.
  const stated = first.areas.flatMap((a) => a.dimensions).filter((d) => d.directive);
  assert.ok(stated.length > 0, "the fixture reaches a stated directive");
});

test("the gates read the baseline population, not the current one", async (t) => {
  // D6. Two of six files violate at the pin, so the baseline ratio is 0.83; the
  // working tree is then repaired to 1.00. Gating on today's counts would let an
  // agent clear its own bar by writing conforming sites.
  // Twenty files, five violating at the pin: the baseline ratio is 0.875 and
  // fails, while the repaired tree has the 35 sites the evidence gate wants, so
  // the control below proves the suppression is the baseline and nothing else.
  const files = Array.from({ length: 20 }, (_, i) => `src/m${i}.ts`);
  const dir = repo(t, (d, { git, write, author, pin }) => {
    for (let i = 0; i < 20; i++) write(`src/m${i}.ts`, moduleSource(i, i < 5 ? "let" : "const"));
    git("add", "-A");
    git("commit", "-qm", "init");
    pin([{ path: "src", files }]);

    author("second@t.test");
    for (let i = 0; i < 5; i++) write(`src/m${i}.ts`, moduleSource(i));
    git("commit", "-qam", "repair");
  });

  const pinned = await scan(dir);
  const dim = dimension(pinned, "src", "module_state_const");

  assert.deepEqual(pinned.areas[0].baseline, { status: "ok", files: 20, missing: 0 });
  assert.deepEqual(
    { candidates: dim.baseline.candidates, conforming: dim.baseline.conforming },
    { candidates: 40, conforming: 35 },
    "E2: the baseline is read at the pinned commit, not from the working tree"
  );
  assert.equal(dim.candidates, 40);
  assert.equal(dim.conforming, 40, "D7: today's counts still print");
  assert.equal(dim.authors, 2);
  assert.equal(dim.directive, false);
  assert.equal(dim.gate, "ratio");

  // The control: the same tree with no pin does state the directive, so the
  // suppression above is the baseline and not some unrelated gate.
  rmSync(join(dir, PIN_PATH), { force: true });
  const unpinned = await scan(dir);
  const same = dimension(unpinned, "src", "module_state_const");
  assert.equal(same.baseline, null);
  assert.equal(same.directive, true);
});

test("an unreachable pinned commit drops the scan to counts", async (t) => {
  // E3. Squash-merge deletes the branch and the pinned sha with it. Never fall
  // back to stored counts: the pin stores none.
  const dir = repo(t, (d, { git, write, author, pin }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`, moduleSource(i));
    git("add", "-A");
    git("commit", "-qm", "init");
    author("second@t.test");
    write("src/m0.ts", moduleSource(0) + "const extra = 3\nexport { extra }\n");
    git("commit", "-qam", "second");
    pin([{ path: "src", files: ["src/m0.ts"] }], "0".repeat(40));
  });

  const result = await scan(dir);

  assert.equal(result.baseline.status, "unreachable");
  assert.equal(result.baseline.countsOnly, true);
  assert.deepEqual(result.areas[0].baseline, { status: "unreachable", files: 0, missing: 0 });
  const dims = result.areas[0].dimensions;
  assert.ok(dims.length > 0, "counts are still produced");
  for (const d of dims) {
    assert.equal(d.directive, false);
    assert.equal(d.gate, "unreachable");
    assert.equal(d.baseline, null);
  }
});

test("an area that postdates the baseline states nothing", async (t) => {
  // E4. Greenfield directories are where agents write most, and there the
  // baseline would be the agent's own output at 100%.
  const dir = repo(t, (d, { git, write, author, pin }) => {
    for (let i = 0; i < 20; i++) write(`old/m${i}.ts`, moduleSource(i));
    git("add", "-A");
    git("commit", "-qm", "init");
    pin([{ path: "old", files: Array.from({ length: 20 }, (_, i) => `old/m${i}.ts`) }]);

    author("second@t.test");
    for (let i = 0; i < 20; i++) write(`src/n${i}.ts`, moduleSource(i));
    write("old/m0.ts", moduleSource(0) + "const extra = 3\nexport { extra }\n");
    git("add", "-A");
    git("commit", "-qm", "greenfield");
  });

  const result = await scan(dir);

  const greenfield = result.areas.find((a) => a.path === "src");
  assert.equal(greenfield.baseline.status, "postdates-baseline");
  for (const d of greenfield.dimensions) {
    assert.equal(d.directive, false);
    assert.equal(d.gate, "postdates-baseline");
  }

  // The pinned area beside it is unaffected, so this is not a scan-wide stop.
  const old = dimension(result, "old", "module_state_const");
  assert.equal(old.baseline.candidates, 40);
  assert.equal(old.directive, true);
});

test("a greenfield area does not state its inverse either", async (t) => {
  // The same E4 stop, on the other side. Forcing `directive` false alone leaves
  // a two-sided dimension free to state its counter from a population that is
  // entirely the agent's own output, which is the identical laundering with the
  // sentence flipped.
  const arrows = (i) => `const a${i} = () => 1\nconst b${i} = () => 2\nexport { a${i}, b${i} }\n`;

  const dir = repo(t, (d, { git, write, author, pin }) => {
    for (let i = 0; i < 20; i++) write(`old/m${i}.ts`, moduleSource(i));
    git("add", "-A");
    git("commit", "-qm", "init");
    pin([{ path: "old", files: Array.from({ length: 20 }, (_, i) => `old/m${i}.ts`) }]);

    for (let i = 0; i < 10; i++) write(`src/n${i}.ts`, arrows(i));
    git("add", "-A");
    git("commit", "-qm", "greenfield, first hand");

    author("second@t.test");
    for (let i = 10; i < 20; i++) write(`src/n${i}.ts`, arrows(i));
    git("add", "-A");
    git("commit", "-qm", "greenfield, second hand");
  });

  const result = await scan(dir);
  const d = dimension(result, "src", "function_style");

  // Every count the counter's gates read is at its maximum, so nothing but the
  // block is holding the sentence back.
  assert.equal(d.candidates, 40);
  assert.equal(d.conforming, 0);
  assert.equal(d.counterRatio, 1);
  assert.ok(d.counterBound >= 0.9, `counter bound ${d.counterBound} clears the bar on its own`);
  assert.equal(d.counterAuthors, 2, "both people wrote the counter sites");

  assert.equal(d.states, null, "the inverse is blocked with the claim");
  assert.equal(d.directive, false);
  assert.equal(d.gate, "postdates-baseline");
  assert.equal(d.counterGate, "postdates-baseline");
});

test("a pinned file that left the area suppresses until a human re-pins", async (t) => {
  // E1. The pinned list is the population. A violating file moved out of the
  // area would otherwise lift the baseline ratio with every other guard holding.
  const dir = repo(t, (d, { git, write, author, pin }) => {
    for (let i = 0; i < 8; i++) write(`src/m${i}.ts`, moduleSource(i, i < 2 ? "let" : "const"));
    git("add", "-A");
    git("commit", "-qm", "init");
    pin([{ path: "src", files: Array.from({ length: 8 }, (_, i) => `src/m${i}.ts`) }]);

    author("second@t.test");
    git("rm", "-q", "src/m0.ts", "src/m1.ts");
    git("commit", "-qm", "drop the violations");
  });

  const result = await scan(dir);

  assert.deepEqual(result.areas[0].baseline, { status: "population-change", files: 8, missing: 2 });
  const dim = dimension(result, "src", "module_state_const");
  assert.equal(dim.candidates, 12, "the current counts print");
  assert.equal(dim.conforming, 12);
  assert.equal(dim.directive, false);
  assert.equal(dim.gate, "population-change");
  assert.equal(dim.baseline, null);
});

test("no repository size truncates the corpus", async (t) => {
  // There was a 50,000-file cap here, and hitting it did not trim the tail: it
  // set `truncated`, which suppresses every directive in the whole map. A
  // repository one file over the line got counts and no conventions at all.
  // The cap existed because the parent held every syntax tree; the trees stay
  // in their workers now, so nothing is left for a file count to protect.
  const dir = repo(t, (d, { git, write, author }) => {
    for (let i = 0; i < 200; i++) write(`src/m${i}.ts`, moduleSource(i));
    git("add", "-A");
    git("commit", "-qm", "init");
    author("second@t.test");
    write("src/m0.ts", moduleSource(0) + "const extra = 3\nexport { extra }\n");
    git("commit", "-qam", "second");
  });

  const out = await scan(dir);

  assert.equal(out.corpus.files, 200);
  assert.equal(out.corpus.truncated, false);
  assert.equal(out.suppressAll, false);
  assert.ok(
    out.areas.flatMap((a) => a.dimensions).some((d) => d.directive),
    "a corpus this size states directives rather than being suppressed wholesale"
  );
});

test("a corpus only partly answered states nothing at all", needsRuby, async (t) => {
  // F7, through its one remaining cause: the Ruby stream's per-line guard. A
  // partial corpus answered for an arbitrary subset, and a ratio counted over
  // that subset and rendered as a convention is worse than reporting counts.
  // The suppression has to reach the dimension, not just the overview's note,
  // or the area files still state directives.
  const dir = repo(t, (d, { git, write, author }) => {
    for (let i = 0; i < 8; i++) write(`app/services/s${i}.rb`, `class S${i}\n  TZ = Time.zone.now\nend\n`);
    // The line guard reads the undrained buffer, so it needs one file whose
    // tree spans stdout chunks: 400 KB of JSON against a 64 KB pipe chunk.
    write("app/services/big.rb", Array.from({ length: 2000 }, (_, i) => `X${i} = Time.zone.now`).join("\n") + "\n");
    git("add", "-A");
    git("commit", "-qm", "init");
    author("second@t.test");
    write("app/services/s0.rb", "class S0\n  TZ = Time.zone.now\n  OTHER = Time.zone.now\nend\n");
    git("commit", "-qam", "second");
  });

  const full = await scan(dir);
  assert.equal(full.suppressAll, false);

  const partial = await scan(dir, { guards: { ruby: { ...RUBY_GUARDS, maxLineBytes: 8 } } });

  assert.equal(partial.corpus.truncated, true);
  assert.equal(partial.suppressAll, true);
  assert.equal(partial.layout.truncated, true);
  assert.equal(partial.layout.roots.length, 0, "a roster over an arbitrary subset is worse than none");
  assert.ok(full.layout.roots.length > 0, "the same repository answered whole does get one");
  for (const a of partial.areas) {
    assert.equal(a.kinds, null, "and no area describes its own kinds from that subset either");
  }
  for (const d of partial.areas.flatMap((a) => a.dimensions)) {
    assert.equal(d.directive, false, "no directive survives a partial corpus");
    assert.equal(d.gate, "corpus-truncated");
  }
});

test("a rake task with no spec is counted, and one with a spec conforms", needsRuby, async (t) => {
  // Issue #7: an obligation between two files, not syntax inside one. The count
  // is a set-membership test over the corpus, so nothing here needs the parser
  // to see the spec at all.
  const dir = repo(t, (d, { git, write }) => {
    write("lib/tasks/backfill.rake", "task :backfill do\n  puts 1\nend\n");
    write("lib/tasks/cleanup.rake", "task :cleanup do\n  puts 2\nend\n");
    write("lib/tasks/reindex.rake", "task :reindex do\n  puts 3\nend\n");
    write("spec/lib/tasks/backfill_spec.rb", "describe 'backfill' do\nend\n");
    git("add", "-A");
    git("commit", "-qm", "one");
  });

  const result = await scan(dir);
  const area = result.areas.find((a) => a.path === "lib/tasks");

  assert.ok(area, `no lib/tasks area: ${result.areas.map((a) => a.path).join(", ")}`);
  const row = area.dimensions.find((dim) => dim.key === "rake_task_spec");
  assert.ok(row, `no obligation counted: ${area.dimensions.map((dim) => dim.key).join(", ")}`);
  assert.equal(row.candidates, 3, "one site per rake task");
  assert.equal(row.conforming, 1, "only backfill ships a spec");
});

test("the baseline counts an obligation against the pinned corpus, not today's", needsRuby, async (t) => {
  // An obligation is answered by which files exist, so a branch that DELETES a
  // spec changes the answer without touching the producer. The producer's bytes
  // are unchanged, so the baseline reuses the corpus parse, and that record
  // carries hits computed over today's file list. Reusing them makes the
  // baseline agree with the branch and the violation disappears.
  const dir = repo(t, (d, { git, write, author, pin }) => {
    for (const n of ["backfill", "cleanup", "reindex"]) {
      write(`lib/tasks/${n}.rake`, `task :${n} do\n  puts 1\nend\n`);
      write(`spec/lib/tasks/${n}_spec.rb`, `describe '${n}' do\nend\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
    pin([{ path: "lib/tasks", files: ["lib/tasks/backfill.rake", "lib/tasks/cleanup.rake", "lib/tasks/reindex.rake"] }]);

    author("second@t.test");
    git("rm", "-q", "spec/lib/tasks/cleanup_spec.rb");
    git("commit", "-qm", "drop a spec");
  });

  const result = await scan(dir);
  const area = result.areas.find((a) => a.path === "lib/tasks");
  const row = area.dimensions.find((dim) => dim.key === "rake_task_spec");

  assert.equal(row.conforming, 2, "today: cleanup lost its spec");
  assert.equal(row.candidates, 3);
  assert.ok(row.baseline, "no baseline counts at all");
  assert.equal(row.baseline.conforming, 3, "at the pin every task had a spec");
  assert.equal(row.baseline.candidates, 3);
});

test("a spec in the wrong directory is counted, so a narrow predicate is visible", needsRuby, async (t) => {
  // Measured on alphagov/whitehall: the app/models area scores 0 of 160, and 117
  // of those models have a test one directory deeper. Without this count the row
  // reads "this repository does not test its models".
  const dir = repo(t, (d, { git, write }) => {
    for (const n of ["backfill", "cleanup", "reindex"]) {
      write(`lib/tasks/${n}.rake`, `task :${n} do\n  puts 1\nend\n`);
    }
    write("spec/lib/tasks/backfill_spec.rb", "describe 'backfill' do\nend\n");
    // cleanup is specced, one directory away from where the predicate looks.
    write("spec/tasks/cleanup_spec.rb", "describe 'cleanup' do\nend\n");
    git("add", "-A");
    git("commit", "-qm", "one");
  });

  const result = await scan(dir);
  const area = result.areas.find((a) => a.path === "lib/tasks");
  const row = area.dimensions.find((dim) => dim.key === "rake_task_spec");

  assert.equal(row.candidates, 3);
  assert.equal(row.conforming, 1, "only backfill is specced where the predicate looks");
  assert.equal(row.companionsElsewhere, 1, "cleanup is specced, one directory away");
});

test("a Ruby repository with no Rails in it is not asked a Rails question", needsRuby, async (t) => {
  // zone_aware_time's counterClaim is null, so off-Rails it can only ever print
  // "0 of N sites" forever: Homebrew 123 sites, puppet 197, fastlane 97, chef
  // 96, none of them able to state either side.
  const dir = repo(t, (d, { git, write, author }) => {
    for (let i = 0; i < 6; i++) {
      write(`lib/tool${i}.rb`, `class Tool${i}\n  def call\n    Time.now\n  end\nend\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
    author("second@t.test");
    write("lib/tool0.rb", "class Tool0\n  def call\n    Time.now\n  end\nend\n\n");
    git("add", "-A");
    git("commit", "-qm", "second author");
  });

  const result = await scan(dir);
  const area = result.areas.find((a) => a.path === "lib");

  assert.ok(area, "the area exists");
  assert.equal(
    area.dimensions.find((d) => d.key === "zone_aware_time"),
    undefined,
    "no line that can only ever read zero"
  );
  assert.ok(area.dimensions.length > 0, "and the Ruby claims that are Ruby still count");
});

test("a Rails repository is still asked", needsRuby, async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) {
      write(`app/models/thing${i}.rb`, `class Thing${i}\n  def stamp\n    Time.now\n  end\nend\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);
  const area = result.areas.find((a) => a.path === "app/models");

  assert.ok(
    area.dimensions.some((d) => d.key === "zone_aware_time"),
    "app/models is the shape, so the question applies"
  );
});

/** The checker runs where the repository's own dependencies are on disk. */
function withDeps(dir) {
  mkdirSync(join(dir, "node_modules", "left-pad"), { recursive: true });
  return dir;
}

function typedRepo(t, { deps = "dir", pinned = false, areas = ["src/models"], broken = false } = {}) {
  return repo(t, (d, { git, write, pin }) => {
    write("tsconfig.json", `{"compilerOptions":{"strict":true}}`);
    write(".gitignore", "node_modules\n");
    const pinnedAreas = [];
    for (const path of areas) {
      const files = Array.from({ length: 8 }, (_, i) => `${path}/m${i}.ts`);
      if (broken) files.push(`${path}/bad.ts`);
      for (const [i, rel] of files.entries()) {
        write(rel, rel.endsWith("bad.ts") ? "export const = ;\n" : `export class M${i} { name = "m${i}"; label() { return this.name.trim() } }\n`);
      }
      pinnedAreas.push({ path, files });
    }
    if (deps === "dir") write("node_modules/left-pad/index.js", "");
    if (deps === "link") {
      const elsewhere = mkdtempSync(join(tmpdir(), "anatomiya-deps-"));
      t.after(() => removeTree(elsewhere));
      symlinkSync(elsewhere, join(d, "node_modules"), "dir");
    }
    git("add", "-A");
    git("commit", "-qm", "init");
    if (pinned) pin(pinnedAreas);
  });
}

// What a tier no run measured says of its measurement.
const UNMEASURED = { carried: false, measuredAt: null, measuredUnder: null, failures: 0 };

const CARRIED = { status: "degraded", reason: "low-resolution", typedResolutionRate: 0.61, measuredAt: "2026-10-08T01:02:03.000Z", measuredUnder: "s1", failures: 0 };

test("a measured tier says when it was measured and under what", async (t) => {
  const dir = typedRepo(t);
  const r = await scan(dir);

  assert.equal(r.semantic.ran, true);
  assert.equal(r.semantic.carried, false);
  assert.equal(r.semantic.measuredAt, r.scannedAt);
  assert.equal(r.semantic.measuredUnder, verdictStamp(dir, buildVersion()));
  assert.equal(r.semantic.failures, 0);
});

/** A checker whose child cannot start, counting its runs; `mended` runs the real one. */
function failingChecker() {
  const seen = { runs: 0, mended: false };
  const runChecker = (root, files, options) => {
    seen.runs++;
    return runSemantic(root, files, seen.mended ? options : { ...options, workerPath: join(root, "no-such-worker.mjs") });
  };
  return { seen, runChecker };
}

/** What a refresh reads back from the record of a scan whose checker failed. */
const failedBefore = (semantic) => ({ status: semantic.status, reason: semantic.reason, typedResolutionRate: null, measuredAt: semantic.measuredAt, measuredUnder: semantic.measuredUnder, failures: semantic.failures });

test("a checker that fails is counted, and measured again on its first failure", async (t) => {
  const dir = typedRepo(t);
  const { seen, runChecker } = failingChecker();

  const first = (await scan(dir, { runChecker })).semantic;
  assert.deepEqual(first, { ran: true, status: "degraded", reason: "tier-failed", typedResolutionRate: null, carried: false, measuredAt: first.measuredAt, measuredUnder: verdictStamp(dir, buildVersion()), failures: 1 });

  const second = (await scan(dir, { runChecker, carried: failedBefore(first) })).semantic;
  assert.equal(seen.runs, 2, "one failure was carried");
  assert.deepEqual([second.ran, second.carried, second.reason, second.failures], [true, false, "tier-failed", 2]);
  assert.equal((await scan(dir, { runChecker })).semantic.failures, 1, "a scan handed nothing counts from one");
  assert.equal((await scan(dir, { runChecker, carried: { ...failedBefore(first), measuredUnder: "another-stamp" } })).semantic.failures, 1, "a failure under another stamp was counted on");
});

test("a checker that failed twice under one stamp is not run, and its failure is recorded as carried", async (t) => {
  const dir = typedRepo(t);
  const { seen, runChecker } = failingChecker();
  const first = (await scan(dir, { runChecker })).semantic;
  const twice = { ...failedBefore(first), failures: 2 };

  const measured = await scan(dir, { runChecker, carried: failedBefore(first) });
  const r = await scan(dir, { runChecker, carried: twice });

  assert.equal(seen.runs, 2, "the checker ran though it had failed twice");
  assert.deepEqual(r.semantic, { ran: false, ...twice, carried: true });
  assert.deepEqual(r.areas, measured.areas, "the carried failure and the measured one describe different areas");
});

test("a success after a failure resets the count", async (t) => {
  const dir = typedRepo(t);
  const { seen, runChecker } = failingChecker();
  const first = (await scan(dir, { runChecker })).semantic;

  seen.mended = true;
  const mended = (await scan(dir, { runChecker, carried: failedBefore(first) })).semantic;

  assert.deepEqual([mended.ran, mended.status, mended.failures], [true, "ok", 0]);
});

test("a carried verdict stands in for the checker's run, and is marked", async (t) => {
  const dir = typedRepo(t);
  let runs = 0;
  const runChecker = (...args) => {
    runs++;
    return runSemantic(...args);
  };

  const r = await scan(dir, { runChecker, carried: CARRIED });

  assert.equal(runs, 0, "the checker ran though its verdict was handed in");
  assert.deepEqual(r.semantic, { ran: false, ...CARRIED, carried: true });
  assert.ok(!r.areas.some((a) => a.dimensions.some((d) => d.tier === "semantic")), "a type-checked row was counted with no checker");
  assert.equal((await scan(dir, { runChecker })).semantic.ran, true, "and with none handed in the checker measures");
  assert.equal(runs, 1);
});

test("a carried verdict does not stand in where the checker could not run at all", async (t) => {
  const r = await scan(typedRepo(t, { deps: null }), { carried: CARRIED });

  assert.deepEqual(r.semantic, { ran: false, status: null, reason: "no-dependencies", typedResolutionRate: null, ...UNMEASURED });
});

test("the checker runs on its own where the repository can use it", async (t) => {
  const r = await scan(typedRepo(t));
  assert.equal(r.semantic.ran, true);
  assert.ok(r.areas.some((a) => a.dimensions.some((d) => d.key === "law_of_demeter")));
});

test("the checker stays off in a repository with no file it reads", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 8; i++) write(`app/m${i}.py`, "x = 1\n");
    write("node_modules/left-pad/index.js", "");
    git("add", "app");
    git("commit", "-qm", "init");
  });
  assert.equal((await scan(dir)).semantic.reason, "no-checked-files");
});

for (const [name, opts, reason] of [
  ["with no dependencies on disk", { deps: null }, "no-dependencies"],
  ["with its dependencies linked in from elsewhere", { deps: "link" }, "no-dependencies"],
]) {
  test(`the checker stays off ${name}`, { skip: opts.deps === "link" && process.platform === "win32" }, async (t) => {
    const r = await scan(typedRepo(t, opts));
    assert.deepEqual(r.semantic, { ran: false, status: null, reason, typedResolutionRate: null, ...UNMEASURED });
    assert.ok(!r.areas.some((a) => a.dimensions.some((d) => d.key === "law_of_demeter")));
  });
}

test("the checker stays off in plain JavaScript, with its dependencies installed and a declaration file beside it", async (t) => {
  // A package's hand-written index.d.ts types nothing its .js files import, so
  // it is not the TypeScript that would let the checker resolve.
  const dir = repo(t, (d, { git, write }) => {
    write(".gitignore", "node_modules\n");
    for (let i = 0; i < 8; i++) write(`app/m${i}.js`, `export const m${i} = (o) => o.a.b.c();\n`);
    write("index.d.ts", "export declare const m0: unknown;\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const r = await scan(withDeps(dir));
  assert.deepEqual(r.semantic, { ran: false, status: null, reason: "plain-javascript", typedResolutionRate: null, ...UNMEASURED });
});

const demeterRow = async (dir, path = "src/models") => dimension(await scan(dir), path, "law_of_demeter");

test("a pinned repository baselines a type-checked row over its pinned files", async (t) => {
  const row = await demeterRow(typedRepo(t, { pinned: true }));
  assert.equal(row.gate, "ratio");
  assert.deepEqual([row.baseline.candidates, row.baseline.conforming], [8, 0]);
});

for (const [name, change] of [
  ["edited in the working tree", (dir) => writeFileSync(join(dir, "src/models/m0.ts"), `export const m0 = 1\n`)],
  [
    "renamed in a commit",
    (dir) => {
      const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
      git("mv", "src/models/m0.ts", "src/models/renamed.ts");
      git("commit", "-qm", "rename");
    },
  ],
]) {
  test(`a checked file ${name} since the pin closes its area's type-checked row`, async (t) => {
    // Read back from the pin, the file has no type-checked hits, so counting the
    // rest would let an edit take a violation out of the baseline.
    const dir = typedRepo(t, { pinned: true });
    change(dir);
    const row = await demeterRow(dir);
    assert.equal(row.gate, "semantic-unbaselined");
    assert.equal(row.states, null);
  });
}

test("an edit closes only the area that holds it", async (t) => {
  const dir = typedRepo(t, { pinned: true, areas: ["src/models", "src/other"] });
  writeFileSync(join(dir, "src/other/m0.ts"), `export const m0 = 1\n`);

  assert.equal((await demeterRow(dir, "src/other")).gate, "semantic-unbaselined");
  assert.equal((await demeterRow(dir, "src/models")).gate, "ratio");
});

test("a file that parses on neither side has not moved, so it closes nothing", async (t) => {
  const row = await demeterRow(typedRepo(t, { pinned: true, broken: true }));
  assert.equal(row.gate, "ratio");
  assert.deepEqual([row.baseline.candidates, row.baseline.conforming], [8, 0]);
});

test("a degraded checker suppresses its own claims across a real scan", async (t) => {
  // B8's whole point. The tier ran on two real repositories at 70% and 29%
  // resolution, and both stated semantic claims anyway, because the tier's
  // state reached the record and never reached the verdict.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-degraded-"));
  t.after(() => removeTree(dir));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  mkdirSync(join(dir, "src"), { recursive: true });
  // A tsconfig that does not parse, so the tier is degraded by rule whatever
  // resolved. A missing one no longer is: the checker runs on its defaults
  // there and the rate decides.
  writeFileSync(join(dir, "tsconfig.json"), "{ this is not json");
  for (let i = 0; i < 14; i++) {
    writeFileSync(
      join(dir, "src", `f${i}.ts`),
      `export function f${i}(s: string) {\n  return s.trim().toLowerCase()\n}\n`
    );
  }
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t.test");
  git("config", "user.name", "T");
  git("add", "-A");
  git("commit", "-qm", "init");

  const r = await scan(withDeps(dir));

  assert.equal(r.semantic.ran, true);
  assert.equal(r.semantic.status, "degraded", `the tier was expected degraded, got ${r.semantic.reason}`);
  // Neither a line nor a slot: the counts are a checker's that resolved too
  // few types to be believed, and a refresh that carries the verdict has none.
  assert.ok(r.areas.length > 0);
  for (const area of r.areas) {
    assert.deepEqual(area.dimensions.filter((d) => d.tier === "semantic").map((d) => d.key), [], area.path);
  }
  assert.doesNotMatch(factsJson(r), /law_of_demeter|"tier":\s*"semantic"/);
  const bodies = [...bodiesOf(planMap(r)).values()].join("\n");
  assert.doesNotMatch(bodies, /call chain|degraded-semantic/);
  assert.match(bodies, /^- type-checked claims are not counted: \S+( of)? type lookups resolved \(\S+\)$/m);
});

test("an area only the checker counted in is described by no scan whose checker degraded", async (t) => {
  // A carried verdict folds no type-checked row, so such an area is one
  // nothing was counted in. A scan that measures the verdict has to agree.
  const rows = (r) => r.areas.flatMap((a) => a.dimensions.map((d) => d.key));

  assert.deepEqual(rows(await scan(typedRepo(t), { parseFiles: onlyTyped })), ["law_of_demeter"], "the fixture counts another row");

  const dir = typedRepo(t);
  writeFileSync(join(dir, "tsconfig.json"), "{ this is not json");
  const measured = await scan(dir, { parseFiles: onlyTyped });
  assert.equal(measured.semantic.status, "degraded");
  assert.deepEqual(measured.areas, []);
  assert.deepEqual((await scan(dir, { parseFiles: onlyTyped, carried: CARRIED })).areas, []);
});

/** A scan's answer less the moments it was taken at. */
// The index is built on demand, so it is compared as built.
const still = (r) => ({ ...r, scannedAt: null, durationMs: null, semantic: { ...r.semantic, measuredAt: null }, codeIndex: r.codeIndex() });

/** The parse with every hit taken out, so an area is counted in only by the checker. */
const onlyTyped = async (files, options) => {
  const parsed = await parseAll(files, options);
  for (const r of parsed.records.values()) r.hits = {};
  return parsed;
};

/** The checker's run with every site it answered charged as a violation in a named function, which no stub is. */
const walkedAsViolations = async (...args) => {
  const whole = await runSemantic(...args);
  for (const record of whole.records.values()) {
    if (record.hits.law_of_demeter) record.hits = { law_of_demeter: [{ conforming: false, where: "label" }] };
  }
  return whole;
};

test("under a refused config the facts do not move with what the type-checked hits say", async (t) => {
  if (!(await loadTypeScript())) return t.skip("typescript is not installed");
  const dir = typedRepo(t);
  writeFileSync(join(dir, "tsconfig.json"), "{ this is not json");

  const stubbed = await scan(dir, { parseFiles: onlyTyped });
  const walked = await scan(dir, { parseFiles: onlyTyped, runChecker: walkedAsViolations });

  assert.equal(stubbed.semantic.reason, "unparseable");
  // Taken over the area's files, so the area was folded on its sites alone.
  assert.equal(stubbed.semantic.typedResolutionRate, 1);
  assert.deepEqual(still(stubbed), still(walked));
});

/** The real checker, with what the scan answered when asked whether to stop it, and what the checker then answered. */
function watchedChecker({ ask = true, workerPath } = {}) {
  const seen = { stop: [], hits: null };
  const runChecker = async (root, files, options) => {
    const stopWhen = async (sited) => {
      const answer = await options.stopWhen(sited);
      seen.stop.push(answer);
      return answer;
    };
    const whole = await runSemantic(root, files, { ...options, stopWhen: ask ? stopWhen : null, workerPath });
    seen.hits = [...whole.records.values()].flatMap((r) => r.hits.law_of_demeter ?? []);
    return whole;
  };
  return { seen, runChecker };
}

/**
 * The shipped checker worker with its `done` dropped, so the walk's rows reach the parent but
 * cannot end the run before it decides. A parent that never stops it times out.
 */
function heldWorker(t) {
  const home = mkdtempSync(join(tmpdir(), "anatomiya-held-"));
  t.after(() => removeTree(home));
  const worker = join(home, "held.mjs");
  writeFileSync(
    worker,
    [
      "const send = process.send.bind(process);",
      "process.send = (msg) => {",
      "  if (!msg.done) send(msg);",
      "};",
      `await import(${JSON.stringify(new URL("../plugins/anatomiya/lib/semantic-worker.mjs", import.meta.url).href)});`,
    ].join("\n")
  );
  return worker;
}

/** Eight files whose chains run through a package that is not installed, and one chain through two types of their own. */
function untypedRepo(t, { pinned = false } = {}) {
  return repo(t, (d, { git, write, pin }) => {
    write("tsconfig.json", `{"compilerOptions":{"strict":true}}`);
    write(".gitignore", "node_modules\n");
    for (let i = 0; i < 8; i++) {
      write(
        `src/models/m${i}.ts`,
        `import { make } from "absent";\nclass B { v() { return 1 } }\nclass A { b() { return new B() } }\nexport const own${i} = new A().b().v();\nexport const far${i} = make().a.b.c.d.e.f.g.h.i.j();\n`
      );
    }
    write("node_modules/left-pad/index.js", "");
    git("add", "-A");
    git("commit", "-qm", "init");
    if (pinned) pin([{ path: "src/models", files: Array.from({ length: 8 }, (_, i) => `src/models/m${i}.ts`) }]);
  });
}

test("a degraded rate stops the dimension walk, and the facts are the ones a whole walk writes", async (t) => {
  if (!(await loadTypeScript())) return t.skip("typescript is not installed");
  const dir = untypedRepo(t);
  // The walk cannot finish before the verdict lands: over eight small files a loaded runner finished it before the scan had decided.
  const stopping = watchedChecker({ workerPath: heldWorker(t) });
  const walking = watchedChecker({ ask: false });

  // Only the checker counts in the area, so its files are in the rate on the strength of the stubs alone.
  const stopped = await scan(dir, { parseFiles: onlyTyped, runChecker: stopping.runChecker });
  const walked = await scan(dir, { parseFiles: onlyTyped, runChecker: walking.runChecker });

  assert.deepEqual(stopping.seen.stop, [true]);
  assert.deepEqual(stopping.seen.hits, Array(8).fill({ conforming: true, where: null }), "the stubs, and no row the checker walked");
  assert.equal(walking.seen.hits.filter((h) => !h.conforming).length, 8, "the fixture's own chains are violations to a checker that walks");
  assert.deepEqual({ status: stopped.semantic.status, reason: stopped.semantic.reason }, { status: "degraded", reason: "low-resolution" });
  assert.ok(stopped.semantic.typedResolutionRate > 0 && stopped.semantic.typedResolutionRate < 0.8, `resolved ${stopped.semantic.typedResolutionRate}`);
  assert.deepEqual(still(stopped), still(walked));
  // With every other row counted too, so the areas are written and not only the
  // verdict, and against a pin, whose baseline is folded from the same hits.
  for (const whole of [dir, untypedRepo(t, { pinned: true })]) {
    const written = await scan(whole, { runChecker: stopping.runChecker });
    assert.ok(written.areas.length > 0);
    assert.deepEqual(still(written), still(await scan(whole, { runChecker: walking.runChecker })));
  }
  assert.deepEqual(stopping.seen.stop, [true, true, true]);
});

test("a run stopped as degraded that the fold reads as ok is refused, not written", async (t) => {
  // The stubs credit every site as conforming. Kept by a tier that reads ok, they would print as counted.
  const dir = typedRepo(t);
  const stoppedAsOk = async (root, files) => ({
    records: new Map(files.map((f) => [f.rel, { hits: { law_of_demeter: [{ conforming: true, where: null }] }, resolution: { resolved: 9, total: 10 } }])),
    config: { status: "ok", reason: null },
    status: "degraded",
    reason: "low-resolution",
    typedResolutionRate: 0.1,
    error: null,
    stopped: true,
  });

  await assert.rejects(scan(dir, { runChecker: stoppedAsOk }), /the checker was stopped as degraded and the fold reads it ok/);
});

test("an ok rate waits for the real hits", async (t) => {
  if (!(await loadTypeScript())) return t.skip("typescript is not installed");
  const { seen, runChecker } = watchedChecker();

  const r = await scan(typedRepo(t), { runChecker });

  assert.deepEqual(seen.stop, [false]);
  assert.equal(r.semantic.status, "ok");
  const row = r.areas.flatMap((a) => a.dimensions).find((d) => d.key === "law_of_demeter");
  // Every chain here runs through two types. A stub would have counted all eight as conforming.
  assert.deepEqual([row.candidates, row.conforming], [8, 0]);
});

test("the resolution rate is taken over the areas the map describes", async (t) => {
  // A directory of vendored bundles is discovered as an area, counts nothing
  // and is dropped, and the map then says nothing was counted in it. Its
  // untyped accesses still took a fully typed repository to 26% and closed
  // every type-checked claim.
  const dir = repo(t, (d, { git, write }) => {
    write("tsconfig.json", `{"include":["src","public"],"compilerOptions":{"strict":true,"allowJs":true}}`);
    for (let i = 0; i < 8; i++) {
      write(`src/models/m${i}.ts`, `export class M${i} { name = "m${i}"; label() { return this.name.trim() } }\n`);
      write(`src/services/s${i}.ts`, `import { M${i} } from "../models/m${i}"\nexport const s${i} = new M${i}().label().length\n`);
      const body = Array.from({ length: 150 }, (_, n) => `o.f${n}=function(a,b){return a.x.y+b.z;};`).join("");
      write(`public/js/lib${i}.js`, `(function(){var o={};${body}})();\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const r = await scan(withDeps(dir));

  assert.ok(!r.areas.some((a) => a.path === "public/js"), "the bundles are counted in no area");
  assert.equal(r.semantic.status, "ok", `degraded for ${r.semantic.reason} at ${r.semantic.typedResolutionRate}`);
  assert.equal(r.semantic.typedResolutionRate, 1);
});

test("areas holding no checked file take no rate from a dropped bundle directory", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 8; i++) {
      write(`app/models/m${i}.rb`, `class M${i} < ApplicationRecord\n  validates :name, presence: true\nend\n`);
      write(`app/services/s${i}_service.rb`, `class S${i}Service\n  def call\n    M${i}.first\n  end\nend\n`);
      const body = Array.from({ length: 150 }, (_, n) => `o.f${n}=function(a,b){return a.x.y+b.z;};`).join("");
      write(`public/js/lib${i}.js`, `(function(){var o={};${body}})();\n`);
    }
    // Plain JavaScript with no config is skipped before the checker runs.
    write("tsconfig.json", "{}\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const r = await scan(withDeps(dir));

  assert.ok(r.areas.length > 0 && !r.areas.some((a) => a.path === "public/js"), "only the Ruby areas are described");
  assert.equal(r.semantic.status, "ok", `degraded for ${r.semantic.reason} at ${r.semantic.typedResolutionRate}`);
  assert.equal(r.semantic.typedResolutionRate, null);
});

test("a repository whose every area was dropped takes no rate from it", async (t) => {
  // No area was discovered and every area was dropped both leave nothing
  // folded; only the first is a repository the whole corpus speaks for.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 8; i++) {
      const body = Array.from({ length: 150 }, (_, n) => `o.f${n}=function(a,b){return a.x.y+b.z;};`).join("");
      write(`public/js/lib${i}.js`, `(function(){var o={};${body}})();\n`);
    }
    // Plain JavaScript with no config is skipped before the checker runs.
    write("tsconfig.json", "{}\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const r = await scan(withDeps(dir));

  assert.deepEqual(r.areas, []);
  assert.equal(r.semantic.status, "ok", `degraded for ${r.semantic.reason} at ${r.semantic.typedResolutionRate}`);
  assert.equal(r.semantic.typedResolutionRate, null);
});

/** A workspace whose packages import each other through an alias only the base config declares. */
function aliasedWorkspace(t, { base }) {
  return repo(t, (d, { git, write }) => {
    if (base) {
      write("tsconfig.base.json", `{"compilerOptions":{"strict":true,"baseUrl":".","paths":{"@acme/util":["libs/util/src/index.ts"]}}}`);
    }
    write(".gitignore", "node_modules\n");
    write(
      "libs/util/src/index.ts",
      `export class Leaf { label = "x"; }\nexport class Mid { beta = new Leaf(); }\nexport class Top { alpha = new Mid(); }\nexport function make(): Top { return new Top(); }\n`
    );
    for (let i = 0; i < 8; i++) {
      write(`apps/web/src/m${i}.ts`, `import { make } from "@acme/util";\nexport const v${i} = make().alpha.beta.label.length;\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });
}

test("a workspace root with only a base config resolves through it", async (t) => {
  // Measured on six Nx-style roots: three read degraded on the compiler's
  // defaults and ok once the aliases in tsconfig.base.json were read.
  const r = await scan(withDeps(aliasedWorkspace(t, { base: true })));

  assert.equal(r.semantic.ran, true);
  assert.equal(r.semantic.status, "ok", `degraded for ${r.semantic.reason} at ${r.semantic.typedResolutionRate}`);
  assert.equal(r.semantic.reason, null);
  assert.ok(r.semantic.typedResolutionRate >= 0.8, `resolved ${r.semantic.typedResolutionRate}`);
});

test("the same workspace with no config at its root reads its aliases as any", async (t) => {
  const r = await scan(withDeps(aliasedWorkspace(t, { base: false })));

  assert.equal(r.semantic.status, "degraded");
  assert.equal(r.semantic.reason, "no-tsconfig");
});

test("root code below the area floor keeps its rate beside a dropped bundle directory", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 1; i <= 3; i++) write(`f${i}.ts`, `import { make } from "foo";\nexport const v${i} = make().alpha.beta.gamma;\n`);
    for (let i = 0; i < 8; i++) {
      const body = Array.from({ length: 150 }, (_, n) => `o.f${n}=function(a,b){return a.x.y+b.z;};`).join("");
      write(`public/js/lib${i}.js`, `(function(){var o={};${body}})();\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const r = await scan(withDeps(dir));

  assert.deepEqual(r.areas, []);
  assert.equal(r.semantic.status, "degraded");
  assert.equal(r.semantic.reason, "no-tsconfig");
  assert.equal(r.semantic.typedResolutionRate, 0);
});

test("root code below the area floor keeps its rate beside Ruby areas, with or without a Ruby", async (t) => {
  // Areas holding no checked file leave the rate to the files in no area, so
  // a machine that holds Ruby areas back answers the same as one that reads them.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 1; i <= 3; i++) write(`f${i}.ts`, `import { make } from "foo";\nexport const v${i} = make().alpha.beta.gamma;\n`);
    for (let i = 0; i < 8; i++) {
      write(`app/models/m${i}.rb`, `class M${i} < ApplicationRecord\n  validates :name, presence: true\nend\n`);
      write(`app/services/s${i}_service.rb`, `class S${i}Service\n  def call\n    M${i}.first\n  end\nend\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const verdict = (r) => ({ status: r.semantic.status, reason: r.semantic.reason, rate: r.semantic.typedResolutionRate });
  const expected = { status: "degraded", reason: "no-tsconfig", rate: 0 };

  assert.deepEqual(verdict(await scan(withDeps(dir))), expected);

  if (process.platform === "win32") return;
  const bin = mkdtempSync(join(tmpdir(), "anatomiya-bin-"));
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    return removeTree(bin);
  });
  symlinkSync(execFileSync("sh", ["-c", "command -v git"]).toString().trim(), join(bin, "git"));
  process.env.PATH = bin;

  const blind = await scan(withDeps(dir));

  assert.deepEqual(blind.parse.unreadable, ["ruby"], "the Ruby areas are held");
  assert.deepEqual(verdict(blind), expected);
});

test("a repository with no area is still measured over every file it holds", async (t) => {
  // An empty measured set read as a corpus with no property access, so an
  // install that resolved nothing reported ok with no rate.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 1; i <= 3; i++) write(`f${i}.ts`, `import { make } from "foo";\nexport const v${i} = make().alpha.beta.gamma;\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const r = await scan(withDeps(dir));

  assert.deepEqual(r.areas, []);
  assert.equal(r.semantic.status, "degraded");
  assert.equal(r.semantic.reason, "no-tsconfig");
  assert.equal(r.semantic.typedResolutionRate, 0);
});

test("the scan writes down which kinds of file live where", async (t) => {
  // The denominator the roster exists for: five Cypress specs beside five
  // components is a repository that tests in Cypress, and nothing in the map
  // said so, because every other row counts a site inside a file.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 5; i++) {
      write(
        `src/components/Thing${i}.tsx`,
        `export const Thing${i} = () => {\n  const label = "thing${i}"\n  return <div className="thing">{label}</div>\n}\n`
      );
      write(
        `cypress/integration/thing${i}.spec.js`,
        `describe("thing${i}", () => {\n  it("loads", () => {\n    cy.visit("/")\n  })\n})\n`
      );
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  assert.equal(result.layout.truncated, false);
  assert.deepEqual(result.layout.roots.map((r) => r.path).sort(), ["cypress/integration", "src/components"]);
  assert.equal(result.layout.tests[0].runner, "cypress", "the directory answers where the parse could not");
  assert.equal(result.layout.tests[0].files, 5);
  assert.deepEqual(result.layout.principles, ["test_shape"]);

  const components = result.areas.find((a) => a.path === "src/components");
  assert.ok(components, "the area exists");
  assert.deepEqual(components.kinds.exts, [[".tsx", 5]], "an area is counted the way a root is");
  assert.equal(components.kinds.jsx, 5);
});

test("an area names what its files import and what other files import from it", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) {
      write(
        `src/components/Thing${i}.tsx`,
        `import styled from "styled-components"\nimport { fullName } from "../utils/user"\n` +
          `const Box${i} = styled.div\`\`\nexport const Thing${i} = () => <Box${i}>{fullName()}</Box${i}>\n`
      );
    }
    write("src/utils/user.ts", "export function fullName(): string {\n  return \"x\"\n}\n");
    write("src/utils/dates.ts", "export function today(): number {\n  return 1\n}\n");
    write("src/utils/ids.ts", "export function nextId(): number {\n  return 2\n}\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  const components = result.areas.find((a) => a.path === "src/components");
  assert.ok(components, "the importing area exists");
  assert.deepEqual(
    components.imports,
    [{ module: "styled-components", files: 6, of: 6 }],
    "a relative sibling import is not a convention, so only the package is named"
  );

  const utils = result.areas.find((a) => a.path === "src/utils");
  assert.ok(utils, "the imported area exists");
  assert.deepEqual(utils.reused, [{ name: "fullName", file: "src/utils/user.ts", importers: 6 }]);
  assert.deepEqual(utils.imports, [], "nothing in here imports anything, which is a count and not a gap");
});

test("a workspace package imported by its name credits the file its index hands the name on from", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("package.json", '{ "name": "mono", "private": true, "workspaces": ["packages/*"] }\n');
    write("packages/common/package.json", '{ "name": "@acme/common", "main": "./dist/index.js" }\n');
    write("packages/common/src/index.ts", 'export * from "./strings"\nexport * from "./numbers"\n');
    write("packages/common/src/strings.ts", "export function capitalize(s: string): string {\n  return s\n}\n");
    write("packages/common/src/numbers.ts", "export function clamp(n: number): number {\n  return n\n}\n");
    write("packages/common/src/dates.ts", "export function today(): number {\n  return 1\n}\n");
    for (let i = 0; i < 4; i++) {
      write(`packages/app/src/view${i}.ts`, `import { capitalize } from "@acme/common"\nexport const v${i} = (): string => capitalize("x")\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  const common = result.areas.find((a) => a.path === "packages/common/src");
  assert.ok(common, "the package's area exists");
  assert.deepEqual(common.reused, [{ name: "capitalize", file: "packages/common/src/strings.ts", importers: 4 }]);
});

test("a Ruby area is asked what other files reach in for by name, and not what it imports", needsRuby, async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 4; i++) {
      write(`app/models/thing${i}.rb`, `class Thing${i}\n  def call\n    1\n  end\nend\n`);
    }
    write("app/lib/tag_manager.rb", "class TagManager\n  def local_url?(url)\n    true\n  end\nend\n");
    for (let i = 0; i < 3; i++) write(`app/lib/other${i}.rb`, `class Other${i}\nend\n`);
    for (let i = 0; i < 3; i++) {
      write(`app/services/s${i}.rb`, `class S${i}\n  def call(url)\n    TagManager.instance.local_url?(url)\n  end\nend\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  const models = result.areas.find((a) => a.path === "app/models");
  assert.ok(models, "the area exists");
  assert.equal(models.imports, null, "Ruby has no import to count, and zero would read as a measured none");
  assert.deepEqual(models.reused, [], "nothing reaches in here, which is a count and not a gap");
  const lib = result.areas.find((a) => a.path === "app/lib");
  assert.deepEqual(lib?.reused, [{ name: "TagManager#local_url?", file: "app/lib/tag_manager.rb", importers: 3 }]);
});

/* --- the pooled prior is built from the whole repository (#56) --- */

/** A file with one interface, prefixed or not, which is what interface_prefix counts. */
const iface = (i, prefix = "I") => `export interface ${prefix}Thing${i} { a: number }\n`;

test("a small perfect directory borrows the confidence of the rest of the repository", async (t) => {
  // The Wilson bound needs about 35 perfect sites to reach 0.90, and a measured
  // front end's median area holds 11 files, so a directory could be perfectly
  // consistent and never speak. `interface_prefix` held at 2,125 of 2,152 sites
  // repo-wide, cleared the ratio gate in 116 of its 118 areas, and stated in six.
  const dir = repo(t, (d, { git, write, author }) => {
    for (let i = 0; i < 60; i++) write(`src/big/f${i}.ts`, iface(i));
    for (let i = 0; i < 9; i++) write(`src/small/g${i}.ts`, iface(100 + i));
    git("add", "-A");
    git("commit", "-qm", "init");
    author("second@t.test");
    write("src/small/g0.ts", iface(100) + "export const touched = 1\n");
    git("add", "-A");
    git("commit", "-qm", "second hand");
  });

  const r = await scan(dir);
  const small = dimension(r, "src/small", "interface_prefix");

  assert.equal(small.candidates, 9, "nine sites is all it has");
  assert.ok(small.bound < 0.9, `its own bound cannot carry it: ${small.bound}`);
  assert.equal(small.gate, null, JSON.stringify({ gate: small.gate, priorBound: small.priorBound }));
  assert.equal(small.borrowed, true);
});

test("a directory whose population nobody accepted lends nothing", async (t) => {
  // The pool is built from slots no other condition has closed. A greenfield
  // area's population is the agent's own output (E4), so counting it into the
  // prior would let the agent lend itself the confidence to state a claim.
  const dir = repo(t, (d, { git, write, author, pin }) => {
    for (let i = 0; i < 9; i++) write(`src/small/g${i}.ts`, iface(100 + i));
    git("add", "-A");
    git("commit", "-qm", "init");
    author("second@t.test");
    // The big directory arrives after the pin, so its counts postdate the
    // baseline and it may not vote.
    for (let i = 0; i < 60; i++) write(`src/big/f${i}.ts`, iface(i));
    git("add", "-A");
    const sha = git("rev-parse", "HEAD").trim();
    git("commit", "-qm", "greenfield");
    pin([{ id: "s", path: "src/small", files: Array.from({ length: 9 }, (_, i) => `src/small/g${i}.ts`) }], sha);
  });

  const r = await scan(dir);
  const small = dimension(r, "src/small", "interface_prefix");

  assert.equal(small.gate, "evidence", JSON.stringify({ gate: small.gate, priorBound: small.priorBound }));
  assert.equal(small.borrowed, false);
});

test("the parse starts before the baseline answers, and the map is the same as when it waited", async (t) => {
  // The parse needs only the files and the frameworks; awaiting the baseline's
  // git reads first held it for nothing. A baseline that answers only once the
  // parse has started proves the order, and the pinned fixture makes the
  // baseline's answer reach the map.
  const files = Array.from({ length: 20 }, (_, i) => `src/m${i}.ts`);
  const dir = repo(t, (d, { git, write, author, pin }) => {
    for (let i = 0; i < 20; i++) write(`src/m${i}.ts`, moduleSource(i, i < 5 ? "let" : "const"));
    git("add", "-A");
    git("commit", "-qm", "init");
    pin([{ path: "src", files }]);
    author("second@t.test");
    for (let i = 0; i < 5; i++) write(`src/m${i}.ts`, moduleSource(i));
    git("commit", "-qam", "repair");
  });
  const plain = await scan(dir);

  let parseStarted;
  const started = new Promise((resolve) => (parseStarted = resolve));
  const parseFiles = (input, options) => {
    parseStarted("parse first");
    return parseAll(input, options);
  };
  let order = null;
  const resolveState = async (root) => {
    let timer;
    order = await Promise.race([started, new Promise((resolve) => (timer = setTimeout(resolve, 5_000, "baseline first")))]);
    clearTimeout(timer);
    // And slower than the parse may take, so the parse is still running when it answers.
    await new Promise((resolve) => setTimeout(resolve, 200));
    return resolveBaseline(root);
  };
  const delayed = await scan(dir, { resolveState, parseFiles });

  assert.equal(order, "parse first");
  assert.equal(plain.areas[0].baseline.status, "ok", "the fixture reaches the baseline");
  assert.deepEqual(stable(delayed), stable(plain));
});

test("a directory of components becomes an area that counts its scripts and its names", async (t) => {
  const names = ["UserCard", "OrderList", "DataTable", "FormInput", "NavBar", "ErrorPage", "BigTable", "SidePanel"];
  const script = `import { api } from "../api";\n\nasync function loadItem(id) {\n  try {\n    return await api.get(id);\n  } catch (err) {\n    console.error(err);\n  }\n}\n`;
  const dir = repo(t, (d, { git, write }) => {
    for (const name of names) {
      write(`src/components/${name}.vue`, `<template>\n  <div @click="loadItem(1)" />\n</template>\n\n<script setup>\n${script}</script>\n`);
      write(`src/lib/${name}.svelte`, `<script>\n${script}</script>\n\n<button onclick={() => loadItem(1)}>load</button>\n`);
    }
    // Markup alone: no script to read, and still a component with a name.
    write("src/components/PlainBanner.vue", "<template>\n  <p>hello</p>\n</template>\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);

  for (const [path, ext, files] of [["src/components", ".vue", 9], ["src/lib", ".svelte", 8]]) {
    const area = result.areas.find((a) => a.path === path);
    assert.ok(area, `${path} is an area`);
    assert.match(renderArea(area), new RegExp(`^paths:\\n  - "${path}/\\*\\*/\\*\\${ext}"$`, "m"));
    const named = dimension(result, path, "file_naming_case");
    assert.equal(named.learned, "PascalCase");
    assert.equal(named.learnedKind, "component");
    assert.equal(named.candidates, files, "a component with no script still votes with its name");
    assert.deepEqual(
      [dimension(result, path, "swallowed_error").candidates, dimension(result, path, "function_naming_case").candidates],
      [8, 8],
      "the script rows count inside the block"
    );
  }

  const lines = [...scanLines(scanSummary(result, planMap(result))), renderOverview(result, { uncovered: 0 })].join("\n");
  assert.doesNotMatch(lines, /nothing was counted in/);
  assert.deepEqual(result.corpus.scriptOnly, [[".vue", 9], [".svelte", 8]]);
  assert.match(lines, /^- of 17 \.vue and \.svelte files only the script block is read, not the template$/m);
});

test("an area of a language no row is scored for has a file where a line names what is taken from it or what it calls, and none otherwise", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/lib/text.nim", "proc trimName*(s: string): string = s\n");
    for (let i = 0; i < 6; i++) {
      write(`src/lib/part${i}.nim`, `let part${i}* = ${i}\n`);
      write(`src/pages/page${i}.nim`, `import ../lib/text\n\nproc show${i}*() =\n  echo trimName("x")\n`);
      write(`src/data/row${i}.nim`, `let row${i}* = ${i}\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);
  assert.deepEqual(result.areas.map((a) => [a.path, a.dimensions, a.reused, a.called]), [
    ["src/lib", [], [{ name: "trimName", file: "src/lib/text.nim", importers: 6 }], []],
    ["src/pages", [], [], [{ name: "trimName", file: "src/lib/text.nim", callers: 6 }]],
  ]);
  const plan = planMap(result);
  const bodies = plan.targets.claude.write.map((w) => w.body);
  assert.equal(bodies.filter((b) => /^most imported from here: trimName \(6 files\)$/m.test(b)).length, 1);
  assert.equal(bodies.filter((b) => /^functions files here call from elsewhere: trimName in src\/lib\/text\.nim \(6 files\)$/m.test(b)).length, 1);
  const overview = bodies.find((b) => b.includes("# Repository map"));
  assert.match(overview, /^- 2 areas, each in its own file/m);
  assert.match(overview, /^- 6 source files sit in a directory nothing was counted in$/m);
  assert.match(overview, new RegExp(`^Generated files: ${bodies.length} under `, "m"), "the overview counts the files that are written");
});

test("a claim counted over a Gemfile names it, not the label the kinds line gives a file with no extension", async (t) => {
  const rescued = "begin\n  run\nrescue StandardError => e\n  warn e\nend\n";
  const dir = repo(t, (d, { git, write }) => {
    for (const name of ["load", "save", "list", "drop"]) write(`tools/${name}.rb`, rescued);
    write("tools/Gemfile", `source "https://rubygems.org"\n${rescued}`);
    for (const ext of ["js", "mjs", "cjs"]) write(`tools/old.${ext}`, "const old = 1;\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);
  const text = bodiesOf(planMap(result)).get([...bodiesOf(planMap(result)).keys()].find((name) => name !== "anatomiya-overview.md"));

  assert.match(text, /^kinds: .*\(none\)/m);
  assert.match(text, /^rescue blocks use the error they caught, in \.rb files and Gemfile: /m);
  assert.match(text, /^module-level bindings are const, in \.cjs, \.js and \.mjs files: /m);
});

test("two stray files of another language put no scope on an area's claims", async (t) => {
  const rescued = "begin\n  run\nrescue StandardError => e\n  warn e\nend\n";
  const dir = repo(t, (d, { git, write }) => {
    for (const name of ["load", "save", "list", "drop"]) write(`tools/${name}.rb`, rescued);
    for (const name of ["old", "older"]) write(`tools/${name}.js`, "const old = 1;\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);
  const text = bodiesOf(planMap(result)).get([...bodiesOf(planMap(result)).keys()].find((name) => name !== "anatomiya-overview.md"));

  assert.match(text, /^rescue blocks use the error they caught: /m);
  assert.match(text, /^module-level bindings are const, in \.js files: /m, "the two files' own row was not asked of the four");
  assert.doesNotMatch(factsJson(result), /filesByLang/, "the record does not hold the count");
});

test("a claim learned from the modules of a directory says so beside the components it was not asked of", async (t) => {
  const caught = "try {\n  run();\n} catch (err) {\n  console.error(err);\n}\n";
  const dir = repo(t, (d, { git, write }) => {
    for (const name of ["load", "save", "list", "drop"]) {
      write(`src/routes/${name}.ts`, `export const ${name} = 1;\n${caught}`);
      write(`src/routes/${name}.svelte`, `<script>\n  let { data } = $props();\n${caught}</script>\n\n<p>{data}</p>\n`);
    }
    write("src/routes/old.js", "const old = 1;\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const result = await scan(dir);
  const text = bodiesOf(planMap(result)).get([...bodiesOf(planMap(result)).keys()].find((name) => name !== "anatomiya-overview.md"));

  assert.match(text, /^module-level bindings are const, in \.js and \.ts files: /m);
  assert.match(text, /^catch blocks use the error they caught: /m, "a row asked of every file here names none");
  assert.doesNotMatch(factsJson(result), /extsByLang|askedExts/, "the record holds neither");
});

test("a claim names only the extensions its row was asked of, and a row asked of no file prints nothing", async (t) => {
  const handler = (name) => `export const ${name} = () => {\n  const onPick = () => {};\n  return <List onPick={onPick} />;\n};\n`;
  const dir = repo(t, (d, { git, write }) => {
    for (const name of ["Load", "Save", "List", "Drop"]) write(`src/panel/${name}.tsx`, handler(name));
    for (const name of ["load", "save", "list", "drop"]) write(`src/panel/use-${name}.ts`, `export const ${name} = 1;\n`);
    for (const name of ["Panel", "Side", "Top"]) write(`src/panel/${name}.vue`, "<template><p /></template>\n");
    for (const name of ["load", "save", "list", "drop"]) write(`src/hooks/use-${name}.ts`, `export const ${name} = 1;\n`);
    write("src/hooks/Hook.vue", "<template><p /></template>\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const bodies = bodiesOf(planMap(await scan(dir)));
  const text = (dirName) => [...bodies.values()].find((body) => body.includes(`# ${dirName}`));

  assert.match(text("src/panel"), /^an event handler prop is given [^,]+, [^,]+, in \.tsx files: /m);
  assert.doesNotMatch(text("src/hooks"), /event handler prop|^\s*, in /m);
});

/** A team's own files beside where each target's map lands, and enough source for one area. */
function teamRepo(t) {
  return repo(t, (d, { git, write }) => {
    for (let i = 0; i < 8; i++) write(`src/m${i}.ts`, moduleSource(i));
    for (const f of ["workflows/ci.yml", "workflows/release.yml", "dependabot.yml"]) write(`.github/${f}`, "on: push\n");
    for (const f of ["team", "style", "review"]) write(`.cursor/rules/${f}.mdc`, "# ours\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
}

/** Every file in every target's directory, by path. */
function mapBytes(dir) {
  const out = {};
  for (const target of Object.values(TARGETS)) {
    for (const name of readdirSync(join(dir, target.dir)).sort()) {
      out[`${target.dir}/${name}`] = readFileSync(join(dir, target.dir, name), "utf8");
    }
  }
  return out;
}

const rosterLines = (bytes, dirName) =>
  bytes[".claude/rules/anatomiya-overview.md"].split("\n").filter((l) => l.startsWith(`- ${dirName}`));

async function threeScans(t, afterFirst) {
  const dir = teamRepo(t);
  writeMap(await scan(dir), { targets: Object.keys(TARGETS) });
  const first = mapBytes(dir);
  afterFirst(dir);
  writeMap(await scan(dir), { targets: null });
  const second = mapBytes(dir);
  writeMap(await scan(dir), { targets: null });
  return { first, second, third: mapBytes(dir) };
}

test("three scans with every target on leave every file byte-identical after the first", async (t) => {
  // A repository that commits its map: the second scan's listing holds the first scan's files.
  const { first, second, third } = await threeScans(t, (dir) => {
    const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
    git("add", "-A");
    git("commit", "-qm", "the map");
    const tracked = git("ls-files").toString();
    for (const target of Object.values(TARGETS)) assert.ok(tracked.includes(`${target.dir}/anatomiya-overview`), target.dir);
  });

  assert.ok(Object.keys(first).some((p) => p.startsWith(".github/instructions/anatomiya-area-")), "an area file per target");
  assert.ok(Object.keys(first).some((p) => p.startsWith(".cursor/rules/anatomiya-area-")));
  assert.deepEqual(second, first);
  assert.deepEqual(third, first);
  assert.deepEqual(rosterLines(third, ".github"), ["- .github: 3 .yml"]);
  assert.deepEqual(rosterLines(third, ".cursor"), ["- .cursor/rules: 3 .mdc"]);
  assert.deepEqual(rosterLines(third, ".claude"), [], "nor the store and the map under .claude");
});

/** A Go module whose package is the repository root, beside a subpackage, a directory under the floor and a directory named as the root area is. */
function goRootRepo(t) {
  const fn = (pkg, name) => `package ${pkg}\n\n// ${name} runs.\nfunc ${name}() int {\n\treturn 1\n}\n`;
  return repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) {
      write(`g${i}.go`, fn("gin", `Run${i}`));
      write(`g${i}_test.go`, `package gin\n\nimport "testing"\n\nfunc TestRun${i}(t *testing.T) {\n}\n`);
      write(`binding/b${i}.go`, fn("binding", `Bind${i}`));
      write(`the repository root/n${i}.go`, fn("named", `Name${i}`));
    }
    write("tiny/t.go", fn("tiny", "Tiny"));
    write("conf.js", "module.exports = {}\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
}

test("a package at the repository root gets an area file wherever a reader can be given its pattern, the same over three scans", async (t) => {
  const dir = goRootRepo(t);
  const result = await scan(dir);
  writeMap(result, { targets: Object.keys(TARGETS) });
  const first = mapBytes(dir);
  for (let i = 0; i < 2; i++) {
    writeMap(await scan(dir), { targets: null });
    assert.deepEqual(mapBytes(dir), first, `scan ${i + 2}`);
  }

  assert.deepEqual(result.areas.map((a) => [a.path, a.fileCount]), [[".", 12], ["binding", 6], ["the repository root", 6]]);
  const rootFiles = result.areas[0].globs;
  const tracked = execFileSync("git", ["ls-files"], { cwd: dir }).toString().split("\n").filter(Boolean);
  // conf.js and the directory under the floor are in no area: the root area owns its own language's direct files.
  assert.equal(result.corpus.orphaned, 2);
  assert.ok(scanLines(scanSummary(result, planMap(result))).some((l) => l.startsWith("2 files in no area: ")));

  const fileOf = (target, path) => first[`${target.dir}/anatomiya-area-${areaId(path)}${target.ext}`].split("\n");
  const past = (lines, head) => lines.slice(lines.indexOf(head));
  const { claude, cursor, copilot } = TARGETS;
  const HEAD = "# the repository root  12 files";

  // Claude Code: the patterns as written reach the root's own .go files and nothing else that is tracked.
  const paths = fileOf(claude, ".").filter((l) => l.startsWith('  - "')).map((l) => JSON.parse(l.slice(4)));
  assert.deepEqual(paths, ["/*.go"]);
  for (const rel of tracked) {
    const mine = !rel.includes("/") && rel.endsWith(".go");
    assert.equal(claudeCodeReaches(paths, rel), mine, rel);
    assert.equal(globsReach(rootFiles, rel), mine, rel);
  }
  // Cursor reads it at the root alone with no slash. VS Code reads it under every parent directory, so
  // Copilot has no file for the root, and its overview says which area that is.
  assert.ok(fileOf(cursor, ".").includes("globs: *.go"));
  assert.deepEqual(past(fileOf(cursor, "."), HEAD), past(fileOf(claude, "."), HEAD));
  assert.equal(first[`${copilot.dir}/anatomiya-area-${areaId(".")}${copilot.ext}`], undefined);
  assert.match(first[`${copilot.dir}/anatomiya-overview${copilot.ext}`], /^- 1 area has no pattern GitHub Copilot can be given, so no file here covers it: the repository root\.$/m);

  // Two areas a reader could confuse, on two heads.
  assert.ok(fileOf(claude, "the repository root").includes('# "the repository root"  6 files'));
  for (const [name, body] of Object.entries(first)) {
    const lines = body.trimEnd().split("\n");
    assert.ok(lines.length - (lines.indexOf("---", 1) + 1) <= 43, `${name}: ${lines.length} lines`);
    assert.doesNotMatch(body, /^# \.  /m, name);
  }

  // The hooks: the echo hands over the overview a scan with a root area wrote, and a test written at the root, where tests already sit, draws no notice.
  const echoed = echoContext(dir);
  assert.match(echoed, /^## Areas \(3\)$/m);
  assert.match(echoed, /^- 2 source files sit in no area /m);
  const layout = ownLayout(dir).layout;
  assert.equal(noticeFor("fresh_test.go", layout, { holdsTest: holdsTestIn(dir, isTestPath) }), null);
});

test("three scans with every target on and the map untracked leave every file byte-identical", async (t) => {
  const { first, second, third } = await threeScans(t, () => {});

  assert.deepEqual(second, first);
  assert.deepEqual(third, first);
  assert.deepEqual(rosterLines(third, ".github"), ["- .github: 3 .yml"]);
  assert.deepEqual(rosterLines(third, ".cursor"), ["- .cursor/rules: 3 .mdc"]);
});

test("three scans leave a map committed through a .claude/rules link byte-identical", needsSymlinks, async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 8; i++) write(`src/m${i}.ts`, moduleSource(i));
    write("agents/rules/team.md", "# ours\n");
    mkdirSync(join(d, ".claude"));
    symlinkSync("../agents/rules", join(d, ".claude", "rules"), "dir");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" }).toString();
  const written = () => Object.fromEntries(
    readdirSync(join(dir, "agents/rules")).sort().map((n) => [n, readFileSync(join(dir, "agents/rules", n), "utf8")])
  );
  const scanned = async () => { writeMap(await scan(dir)); return written(); };

  const first = await scanned();
  git("add", "-A");
  git("commit", "-qm", "the map");
  assert.match(git("ls-files"), /^agents\/rules\/anatomiya-overview\.md$/m, "git tracks the map under the link's target");
  const second = await scanned();
  const third = await scanned();

  assert.ok(Object.keys(first).some((n) => n.startsWith("anatomiya-area-")), "an area file");
  assert.deepEqual(second, first);
  assert.deepEqual(third, first);
  const roster = third["anatomiya-overview.md"].split("## What lives where\n\n")[1].split("\n\n")[0].split("\n");
  // The link and the team's one file, and none of the three the scan wrote beside it.
  assert.deepEqual(roster, ["- src: 8 .ts", "- and 2 files in 2 directories too small for a line of their own"]);
});

// One small repository per language, in the layout that language's own
// repositories were measured to use: three sources, two of them tested.
const SEVEN = {
  python: {
    runner: "pytest",
    source: (s) => [`src/shop/${s}.py`, `def ${s}():\n    return 1\n`],
    test: (s) => [`tests/test_${s}.py`, `from shop.${s} import ${s}\n\n\ndef test_${s}():\n    assert ${s}() == 1\n`],
  },
  php: {
    runner: "phpunit",
    source: (s) => [`src/Shop/${cap(s)}.php`, `<?php\n\nnamespace Shop;\n\nclass ${cap(s)}\n{\n}\n`],
    test: (s) => [
      `tests/Shop/${cap(s)}Test.php`,
      `<?php\n\nnamespace Shop\\Tests;\n\nclass ${cap(s)}Test extends TestCase\n{\n    public function testRuns(): void\n    {\n    }\n}\n`,
    ],
  },
  go: {
    runner: "go test",
    source: (s) => [`shop/${s}.go`, `package shop\n\nfunc ${cap(s)}() int {\n\treturn 1\n}\n`],
    test: (s) => [`shop/${s}_test.go`, `package shop\n\nimport "testing"\n\nfunc Test${cap(s)}(t *testing.T) {\n}\n`],
  },
  java: {
    runner: "junit",
    source: (s) => [`src/main/java/shop/${cap(s)}.java`, `package shop;\n\nclass ${cap(s)} {\n}\n`],
    test: (s) => [
      `src/test/java/shop/${cap(s)}Test.java`,
      `package shop;\n\nimport org.junit.jupiter.api.Test;\n\nclass ${cap(s)}Test {\n    @Test\n    void runs() {}\n}\n`,
    ],
  },
  csharp: {
    runner: "xunit",
    source: (s) => [`src/Shop/${cap(s)}.cs`, `namespace Shop;\n\npublic class ${cap(s)}\n{\n}\n`],
    test: (s) => [`test/Shop.Tests/${cap(s)}Tests.cs`, `namespace Shop.Tests;\n\npublic class ${cap(s)}Tests\n{\n    [Fact]\n    public void Runs() {}\n}\n`],
  },
  kotlin: {
    runner: "kotlin.test",
    source: (s) => [`shop/commonMain/src/shop/${cap(s)}.kt`, `package shop\n\nclass ${cap(s)}\n`],
    test: (s) => [
      `shop/commonTest/src/shop/${cap(s)}Test.kt`,
      `package shop\n\nimport kotlin.test.Test\n\nclass ${cap(s)}Test {\n    @Test\n    fun runs() {\n    }\n}\n`,
    ],
  },
};
const cap = (s) => s[0].toUpperCase() + s.slice(1);

for (const [lang, { runner, source, test: spec }] of Object.entries(SEVEN)) {
  test(`${lang}: a scan counts the tests by their runner and the sources that have one of their name`, async (t) => {
    const dir = repo(t, (d, { git, write }) => {
      for (const s of ["cart", "order", "price"]) write(...source(s));
      for (const s of ["cart", "order"]) write(...spec(s));
      git("add", "-A");
      git("commit", "-q", "-m", "init");
    });

    const result = await scan(dir);
    assert.deepEqual(result.layout.tests.map((g) => [g.runner, g.files]), [[runner, 2]]);
    const companions = result.layout.roots.map((r) => r.companions).filter(Boolean);
    assert.deepEqual(companions.map((c) => [c.with, c.of]), [[2, 3]], JSON.stringify(result.layout.roots));
    const overview = renderOverview(result, { uncovered: 0 });
    assert.match(overview, new RegExp(`^- tests: 2 ${runner}.*; 2 of 3 `, "m"), overview);
  });
}

test("rust: a scan counts a file that holds its own tests apart, and only what cargo collects as test files", async (t) => {
  const inline = (s) => `pub fn ${s}() -> i64 {\n    1\n}\n\n#[cfg(test)]\nmod tests {\n    use super::*;\n\n    #[test]\n    fn runs() {\n        assert_eq!(${s}(), 1);\n    }\n}\n`;
  const dir = repo(t, (d, { git, write }) => {
    for (const s of ["cart", "order"]) write(`src/${s}.rs`, inline(s));
    write("src/price.rs", "pub fn price() -> i64 {\n    1\n}\n");
    write("tests/checkout.rs", "#[test]\nfn pays() {}\n");
    write("tests/refund.rs", "#[test]\nfn refunds() {}\n");
    write("tests/util.rs", "pub fn setup() {}\n");
    write("tests/common/mod.rs", "pub fn setup() {}\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
  });

  const result = await scan(dir);
  assert.deepEqual(result.layout.tests.map((g) => [g.runner, g.files]), [["cargo test", 3]]);
  const overview = renderOverview(result, { uncovered: 0 });
  assert.match(overview, /^- tests: 3 cargo test.*; 0 of 1 .*; 2 hold their own tests$/m, overview);
});

test("a row that leaves test files out leaves out every file the kinds line of its area calls a test", async (t) => {
  const undocumented = (n) => Array.from({ length: n }, (_, i) => `pub fn helper${i}() {}\n`).join("\n");
  const dir = repo(t, (d, { git, write }) => {
    write("Cargo.toml", '[package]\nname = "shop"\n');
    for (let i = 0; i < 6; i++) write(`src/m${i}.rs`, `/// Runs.\npub fn run${i}() {}\n`);
    // cargo builds each of these as a test target, a case in it or none.
    for (let i = 0; i < 3; i++) write(`tests/cased${i}.rs`, `#[test]\nfn works() {}\n\n${undocumented(2)}`);
    for (let i = 0; i < 3; i++) write(`tests/bare${i}.rs`, undocumented(2));
    // A `tests` directory in no crate is a directory, and what it holds is source.
    for (let i = 0; i < 6; i++) write(`notes/tests/n${i}.rs`, undocumented(1));
    for (let i = 0; i < 5; i++) write(`py/tests/test_m${i}.py`, `def test_m${i}():\n    pass\n`);
    write("py/tests/conftest.py", "import pytest\n\n\n@pytest.fixture\ndef client():\n    return 1\n\n\ndef make_app():\n    return 1\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
  });

  const result = await scan(dir);
  assert.deepEqual(Object.fromEntries(result.layout.tests.map((g) => [g.runner, g.files])), { "cargo test": 6, pytest: 6 });
  // An area none of whose files holds a site of any row is not written.
  const counted = Object.fromEntries(result.areas.map((a) => [a.path, a.dimensions.map((d) => [d.key, d.candidates])]));
  assert.deepEqual(counted, { "notes/tests": [["public_doc_comment", 6]], src: [["public_doc_comment", 6]] });
});

test("python: a package is asked for a test of its directory's name, since its __init__ is the package", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (const s of ["cart", "order", "price"]) write(`src/shop/${s}.py`, `def ${s}():\n    return 1\n`);
    for (const s of ["__init__", "tag", "provider"]) write(`src/shop/json/${s}.py`, `def ${s.replace(/_/g, "") || "x"}():\n    return 1\n`);
    for (const s of ["cart", "order", "json"]) write(`tests/test_${s}.py`, `def test_${s}():\n    assert True\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "init");
  });

  const result = await scan(dir);
  const [shop] = result.layout.roots.filter((r) => r.companions);
  assert.deepEqual([shop.path, shop.companions.with, shop.companions.of, shop.companions.root], ["src/shop", 3, 6, "tests"]);
  // The package's own directory, counted as an area, credits the same file and no other.
  const json = result.areas.find((a) => a.path === "src/shop/json");
  assert.deepEqual([json.kinds.companions.with, json.kinds.companions.of], [1, 3]);
});

test("java: a test paired with the class of its own module answers no class of that name in another", async (t) => {
  const cls = (name) => `package com.x;\n\npublic class ${name} {\n}\n`;
  const spec = (name) => `package com.x;\n\nimport org.junit.jupiter.api.Test;\n\nclass ${name}Test {\n    @Test\n    void runs() {}\n}\n`;
  const dir = repo(t, (d, { git, write }) => {
    for (const s of ["Foo", "A", "B"]) write(`mod-a/src/main/java/com/x/${s}.java`, cls(s));
    for (const s of ["Foo", "C", "D"]) write(`mod-b/src/main/java/com/x/${s}.java`, cls(s));
    for (const s of ["Foo", "A", "B"]) write(`mod-a/src/test/java/com/x/${s}Test.java`, spec(s));
    git("add", "-A");
    git("commit", "-q", "-m", "init");
  });

  const result = await scan(dir);
  const counted = Object.fromEntries(result.layout.roots.filter((r) => r.companions).map((r) => [r.path, [r.companions.with, r.companions.of]]));
  assert.deepEqual(counted, { "mod-a/src/main/java/com/x": [3, 3], "mod-b/src/main/java/com/x": [0, 3] });
});

test("php: a component that keeps a Tests directory beside its classes is counted as tested by it", async (t) => {
  const cls = (ns, name) => `<?php\n\nnamespace ${ns};\n\nclass ${name}\n{\n}\n`;
  const spec = (ns, name) => `<?php\n\nnamespace ${ns}\\Tests;\n\nuse PHPUnit\\Framework\\TestCase;\n\nclass ${name}Test extends TestCase\n{\n    public function testRuns(): void\n    {\n    }\n}\n`;
  const dir = repo(t, (d, { git, write }) => {
    for (const s of ["Item", "Pool", "Lock"]) write(`src/Component/Cache/${s}.php`, cls("S\\Cache", s));
    for (const s of ["Item", "Pool"]) write(`src/Component/Cache/Tests/${s}Test.php`, spec("S\\Cache", s));
    // The same class name in another component, with no test of its own.
    for (const s of ["Item", "Queue", "Worker"]) write(`src/Component/Messenger/${s}.php`, cls("S\\Messenger", s));
    git("add", "-A");
    git("commit", "-q", "-m", "init");
  });

  const result = await scan(dir);
  assert.deepEqual(result.layout.tests.map((g) => [g.runner, g.files]), [["phpunit", 2]]);
  // Two of the six, and not three: `Messenger/Item.php` is not credited with the test of `Cache/Item.php`.
  const [component] = result.layout.roots;
  assert.deepEqual([component.path, component.companions.with, component.companions.of, component.companions.root], ["src/Component", 2, 6, "src/Component/Cache/Tests"]);
});

test("csharp: a test project named in the singular is paired with the project its name carries", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (const s of ["Cart", "Order", "Price"]) write(`src/Shop/${s}.cs`, `namespace Shop;\n\npublic class ${s}\n{\n}\n`);
    for (const s of ["Cart", "Order"]) write(`test/Shop.Test/Sub/${s}Tests.cs`, `namespace Shop.Test;\n\npublic class ${s}Tests\n{\n    [Fact]\n    public void Runs() {}\n}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "init");
  });

  const result = await scan(dir);
  const companions = result.layout.roots.map((r) => r.companions).filter(Boolean);
  assert.deepEqual(companions.map((c) => [c.with, c.of]), [[2, 3]], JSON.stringify(result.layout.roots));
});

test("a Go test beside a Python file of its stem is no test of the Python file", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (const s of ["cart", "order", "price"]) write(`shop/${s}.py`, `def ${s}():\n    return 1\n`);
    write("shop/cart_test.go", 'package shop\n\nimport "testing"\n\nfunc TestCart(t *testing.T) {\n}\n');
    write("shop/order_test.go", 'package shop\n\nimport "testing"\n\nfunc TestOrder(t *testing.T) {\n}\n');
    git("add", "-A");
    git("commit", "-q", "-m", "init");
  });

  const result = await scan(dir);
  const [shop] = result.layout.roots;
  assert.deepEqual([shop.companions.with, shop.companions.of, shop.companions.ext], [0, 3, ".py"]);
});

/** 120 three-file areas, exactly at the ceiling of 120, and a 20-file crate that states nothing. */
function ceilingRepo(t) {
  return repo(t, (d, { git, write }) => {
    for (let a = 0; a < 120; a++) for (let i = 0; i < 3; i++) write(`m${String(a).padStart(3, "0")}/f${i}.ts`, moduleSource(i));
    for (let i = 0; i < 20; i++) write(`crate/src/r${i}.rs`, `fn helper${i}() -> i64 {\n    1\n}\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });
}

test("at the ceiling, a crate that counts nothing takes no place from an area that counts", async (t) => {
  // The crate is the largest area, so the fold takes a three-file one for it,
  // and then the crate is dropped for counting nothing.
  const dir = ceilingRepo(t);

  const first = await scan(dir);
  assert.equal(first.areas.length, 120);
  assert.equal(first.corpus.orphaned, 0, "no area is folded for the crate");
  assert.ok(!first.areas.some((a) => a.path.startsWith("crate")));
  assert.deepEqual(stable(await scan(dir)), stable(first));

  // The pin gives the places back the way the scan did, so it holds the areas
  // the scan printed, and a scan under it reads every one as the population pinned.
  const { runPin } = await import("../plugins/anatomiya/lib/commands.mjs");
  const { pin } = await runPin(dir);
  assert.deepEqual(pin.areas.map((a) => a.path).filter((p) => p !== "crate/src"), first.areas.map((a) => a.path));
  const pinned = await scan(dir);
  assert.equal(pinned.baseline.status, "ok");
  assert.equal(pinned.areas.length, 120);
  assert.equal(pinned.corpus.orphaned, 0);
  assert.ok(pinned.areas.every((a) => a.baseline.status === "ok"), "every area reads the population its pin holds");
});

test("an area the checker reads is never one that counts nothing, so no pin or scan depends on the checker", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 3; i++) write(`a/f${i}.ts`, moduleSource(i));
    for (let i = 0; i < 3; i++) write(`b/r${i}.rs`, `fn helper${i}() -> i64 {\n    1\n}\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const files = (await collectCorpus(dir)).files;
  const countsNothing = countsNothingIn(files, new Map(), []);
  const area = (path, lang) => ({ path, langs: [lang], files: files.filter((f) => f.lang === lang), fileCount: 3 });

  assert.equal(countsNothing(area("a", "js")), false, "nothing parsed, and still the checker could count here");
  assert.equal(countsNothing(area("b", "rust")), true);
});

test("at the ceiling, an area held for a language this run could not read keeps its place", async (t) => {
  // Its file stays on disk as the last run wrote it, so it still takes a place
  // in the listing although this run counted nothing in it.
  const noRust = async (files, options) => {
    const parsed = await parseAll(files, options);
    for (const [rel, r] of parsed.records) if (rel.endsWith(".rs")) parsed.records.set(rel, { ...r, ok: false, crashed: true, hits: null });
    return parsed;
  };
  const result = await scan(ceilingRepo(t), { parseFiles: noRust });

  assert.deepEqual(result.parse.unreadable, ["rust"]);
  assert.deepEqual(result.held.map((a) => a.path), ["crate/src"]);
  assert.equal(result.areas.length + result.held.length, 120);
  assert.equal(result.corpus.orphaned, 3);
});

/**
 * At the ceiling of 120 under a host: `pkg` and 119 three-file areas inside it, a
 * crate that states nothing, and a Python area that counts.
 */
function hostedCeilingRepo(t) {
  return repo(t, (d, { git, write }) => {
    for (let i = 0; i < 3; i++) write(`pkg/p${i}.ts`, moduleSource(i));
    for (let a = 0; a < 119; a++) for (let i = 0; i < 3; i++) write(`pkg/m${String(a).padStart(3, "0")}/f${i}.ts`, moduleSource(i));
    for (let i = 0; i < 20; i++) write(`crate/src/r${i}.rs`, `fn helper${i}() -> i64 {\n    1\n}\n`);
    for (let i = 0; i < 3; i++) write(`py/m${i}.py`, `def run${i}(a):\n    return a\n\n\nclass Job${i}:\n    pass\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });
}

const statuses = (result) => {
  const out = {};
  for (const a of result.areas) out[a.baseline.status] = (out[a.baseline.status] ?? 0) + 1;
  return out;
};

test("under a pin at the ceiling, an area that stops counting gives no place back and moves no area", async (t) => {
  const dir = hostedCeilingRepo(t);
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  const { runPin } = await import("../plugins/anatomiya/lib/commands.mjs");
  await runPin(dir);
  const before = await scan(dir);
  assert.ok(before.areas.some((a) => a.path === "py"), "the Python area counts at the pin");
  assert.deepEqual(statuses(before), { ok: before.areas.length });

  for (let i = 0; i < 3; i++) writeFileSync(join(dir, "py", `m${i}.py`), `X${i} = 1\n`);
  git("commit", "-qam", "count nothing");
  const after = await scan(dir);

  assert.ok(!after.areas.some((a) => a.path === "py"), "the Python area now counts nothing");
  assert.deepEqual(statuses(after), { ok: after.areas.length });
  assert.deepEqual(after.areas.map((a) => a.path), before.areas.map((a) => a.path).filter((p) => p !== "py"));

  // A pin whose commit is gone still names the partition the scan folds to.
  const pinFile = join(dir, PIN_PATH);
  writeFileSync(pinFile, JSON.stringify({ ...JSON.parse(readFileSync(pinFile, "utf8")), sha: "0".repeat(40) }));
  const gone = await scan(dir);
  assert.equal(gone.baseline.status, "unreachable");
  assert.deepEqual(gone.areas.map((a) => a.path), after.areas.map((a) => a.path));
});

test("a pin that names no ceiling is read at the plain ceiling, so one taken before the give-back moves no area", async (t) => {
  const dir = hostedCeilingRepo(t);
  const { files } = await collectCorpus(dir);
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir }).toString().trim();
  // What a pin from a build with no give-back holds: the plain fold.
  const plain = discover(files);
  assert.equal(plain.length, 120);
  writePin(dir, buildPin(plain, { sha, corpus: files.length }));

  const result = await scan(dir);
  assert.equal(result.baseline.status, "ok");
  assert.deepEqual(statuses(result), { ok: result.areas.length });
  assert.ok(!result.areas.some((a) => a.path === "pkg/m000"), "the area folded at the pin stays folded");
});

test("a pin given back past twice its plain ceiling is one the next scan and check still read", async (t) => {
  // 1,518 files: floor 6, plain ceiling 120. 200 of the 244 areas hold only
  // constants, so the give-back would hand back all 244, past the 240 a pin may name.
  const dir = repo(t, (d, { git, write }) => {
    git("checkout", "-q", "-b", "main");
    for (let a = 0; a < 200; a++) for (let i = 0; i < 6; i++) write(`c${String(a).padStart(3, "0")}/x${i}.py`, `X${i} = ${i}\n`);
    for (let a = 0; a < 43; a++) for (let i = 0; i < 6; i++) write(`k${String(a).padStart(2, "0")}/m${i}.py`, `def run${i}(a):\n    return go(a)\n`);
    for (let i = 0; i < 60; i++) write(`core/m${String(i).padStart(2, "0")}.py`, `def run${i}(a):\n    return go(a)\n\n\ndef pick${i}(a):\n    return a\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  // A child with a deadline, so a give-back that never settles fails here instead of hanging the run.
  const bin = fileURLToPath(new URL("../plugins/anatomiya/bin/anatomiya.mjs", import.meta.url));
  execFileSync(process.execPath, [bin, "pin"], { cwd: dir, stdio: "pipe", timeout: 60_000 });

  const { pin, unreadable } = readPin(dir);
  assert.equal(unreadable ?? null, null);
  assert.deepEqual([pin.corpus, pin.ceiling, pin.areas.length], [1518, 240, 240]);

  const { runScan } = await import("../plugins/anatomiya/lib/commands.mjs");
  const { result } = await runScan(dir);
  assert.equal(result.baseline.status, "ok");

  git("checkout", "-q", "-b", "work");
  writeFileSync(join(dir, "core", "typed.py"), "def typed(a) -> int:\n    return a\n");
  git("add", "core/typed.py");
  git("commit", "-qm", "typed");
  const { check } = await import("../plugins/anatomiya/lib/check.mjs");
  const report = await check(dir, { baseRef: "main" });
  assert.equal(report.staleReason, null);
  assert.deepEqual(report.findings.map((f) => [f.path, f.severity]), [["core/typed.py", "MUST-FIX"]]);
});

test("an area's answer is asked again at each size a fold gives it", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 3; i++) write(`h/x${i}.py`, `X${i} = 1\n`);
    for (let i = 0; i < 3; i++) write(`h/c/m${i}.py`, `def run${i}(a):\n    return a\n\n\nclass Job${i}:\n    pass\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const { files } = await collectCorpus(dir);
  const { records } = await parseAll(files, { frameworks: [] });
  const countsNothing = countsNothingIn(files, records, []);
  const host = (fs) => ({ path: "h", langs: ["python"], files: fs, fileCount: fs.length });

  // The host as it stands with its child folded in, then with the child given back.
  assert.equal(countsNothing(host(files)), false, "the child's files count");
  assert.equal(countsNothing(host(files.filter((f) => !f.rel.startsWith("h/c/")))), true);
});

test("a pin counts an area whose only row is a pairing, as the scan does", needsRuby, async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let a = 0; a < 119; a++) for (let i = 0; i < 3; i++) write(`m${String(a).padStart(3, "0")}/f${i}.ts`, moduleSource(i));
    for (let i = 0; i < 20; i++) write(`crate/src/r${i}.rs`, `fn helper${i}() -> i64 {\n    1\n}\n`);
    for (let i = 0; i < 4; i++) write(`app/models/model${i}.rb`, `class Model${i}\nend\n`);
    for (let i = 0; i < 4; i++) write(`spec/models/model${i}_spec.rb`, `RSpec.describe Model${i} do\n  it "works" do\n    expect(1).to eq(1)\n  end\nend\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const first = await scan(dir);
  const models = first.areas.find((a) => a.path === "app/models");
  assert.deepEqual(models?.dimensions.map((d) => d.key), ["model_spec"], "the fixture's model area counts through its pairing alone");

  const { runPin } = await import("../plugins/anatomiya/lib/commands.mjs");
  const { pin } = await runPin(dir);
  assert.deepEqual(pin.areas.map((a) => a.path).filter((p) => p !== "crate/src"), first.areas.map((a) => a.path));
});

/* --- what the default branch's changes touched together --- */

/** Forty services, each landed with an entry in the registry by one of two people, between ten README edits. */
function shippingHistory(t, { pinned = false, notes = false, solo = false } = {}) {
  return repo(t, (dir, { git, write, author, pin }) => {
    git("checkout", "-q", "-b", "main");
    if (solo) author("a@t.test");
    write("README.md", "# r\n");
    write("src/registry.ts", "export const all = []\n");
    git("add", "-A");
    git("commit", "-qm", "root");
    for (let i = 0; i < 40; i++) {
      author(i % 2 && !solo ? "b@t.test" : "a@t.test");
      write(`src/services/s${i}.ts`, `export const s${i} = ${i}\n`);
      if (notes) write(`src/services/n${i}.md`, `# ${i}\n`);
      write("src/registry.ts", `export const all = [${i}]\n`);
      if (i % 4 === 0) write("README.md", `# r ${i}\n`);
      git("add", "-A");
      git("commit", "-qm", `service ${i}`);
    }
    for (let i = 0; i < 40; i++) {
      write("README.md", `# readme ${i}\n`);
      git("add", "-A");
      git("commit", "-qm", `readme ${i}`);
    }
    if (pinned) pin([{ id: areaId("src/services"), path: "src/services", files: Array.from({ length: 40 }, (_, i) => `src/services/s${i}.ts`) }]);
  });
}

test("a scan states what a class's additions ship with, and the area file says it after the directives", async (t) => {
  const dir = shippingHistory(t);
  const result = await scan(dir);
  const { cochange } = result.layout;

  assert.equal(cochange.unit, "first-parent");
  assert.equal(cochange.from, "base");
  // The root commit is read and counts as no change.
  assert.equal(cochange.read, 81);
  assert.equal(cochange.counted, 80);
  assert.equal(cochange.shallow, false);
  const stated = cochange.claims.filter((c) => c.directive);
  assert.deepEqual(stated.map((c) => [c.producer, c.companion, c.candidates, c.conforming, c.authors, c.area]), [
    ["src/services/*.ts", { kind: "edits", path: "src/registry.ts" }, 40, 40, 2, "src/services"],
  ]);

  writeMap(result, {});
  const file = readdirSync(join(dir, ".claude/rules")).find((n) => n !== "anatomiya-overview.md");
  const body = readFileSync(join(dir, ".claude/rules", file), "utf8");
  assert.match(body, /^a \.ts file added to "src\/services" ships with an edit to "src\/registry\.ts"\n {2}40 of the last 40 changes that added one, 2 authors; 40 of 40 such files here came in a change the scan counted$/m, body);
  // The overview has no room for a per-pair line and is byte-stable without one.
  assert.doesNotMatch(readFileSync(join(dir, ".claude/rules/anatomiya-overview.md"), "utf8"), /ships with/);
  // The layout file carries it to the hooks.
  assert.deepEqual(JSON.parse(readFileSync(join(dir, ".claude/anatomiya/layout.json"), "utf8")).layout.cochange, JSON.parse(JSON.stringify(cochange)));

  // And the notice says it before a new service is written, and nothing for one that exists.
  const write = (rel) => ({ hook_event_name: "PreToolUse", tool_name: "Write", cwd: dir, tool_input: { file_path: join(dir, rel) } });
  const said = (await runNotice(dir, write("src/services/new.ts"))).hookSpecificOutput.additionalContext;
  assert.match(said, /^ {2}A \.ts file added here ships with an edit to "src\/registry\.ts": 40 of the last 40 changes that added one\.$/m);
  assert.deepEqual(await runNotice(dir, write("src/services/s0.ts")), {});
  assert.deepEqual(await runNotice(dir, write("src/other/new.ts")), {});
});

test("a claim whose producers the area's globs never reach is carried by no area file", async (t) => {
  const dir = shippingHistory(t, { notes: true });
  const result = await scan(dir);
  const stated = result.layout.cochange.claims.filter((c) => c.directive && c.companion.path === "src/registry.ts");
  assert.deepEqual(stated.map((c) => [c.producer, c.area]), [
    ["src/services/*.md", null],
    ["src/services/*.ts", "src/services"],
  ]);
  writeMap(result, {});
  const file = readdirSync(join(dir, ".claude/rules")).find((n) => n !== "anatomiya-overview.md");
  const body = readFileSync(join(dir, ".claude/rules", file), "utf8");
  assert.doesNotMatch(body, /\.md file added/, body);
  assert.match(body, /^a \.ts file added to "src\/services"/m, body);
});

test("a repository one person wrote holds a claim to that one person's hands", async (t) => {
  const [claim] = (await scan(shippingHistory(t, { solo: true }))).layout.cochange.claims.filter((c) => c.producer === "src/services/*.ts");
  assert.deepEqual([claim.authors, claim.authorsRequired, claim.directive], [1, 1, true]);
});

test("a claim whose producers sit in an area this scan writes no file for has no area", async (t) => {
  const dir = shippingHistory(t, { pinned: true });
  // The pin keeps the area, and nothing read from its files leaves it nothing to say.
  const parseFiles = async (files, options) => {
    const parsed = await parseAll(files, options);
    for (const rel of [...parsed.records.keys()]) if (rel.startsWith("src/services/")) parsed.records.delete(rel);
    return parsed;
  };
  const result = await scan(dir, { parseFiles });
  assert.equal(result.areas.some((a) => a.path === "src/services"), false);
  const [claim] = result.layout.cochange.claims.filter((c) => c.producer === "src/services/*.ts");
  assert.deepEqual([claim.directive, claim.area], [true, null]);
});

test("a pinned scan walks from the pin, and two scans of one history write one map", async (t) => {
  const dir = shippingHistory(t, { pinned: true });
  const first = await scan(dir);
  assert.equal(first.layout.cochange.from, "pin");
  writeMap(first, {});
  const files = () => readdirSync(join(dir, ".claude/rules")).map((n) => readFileSync(join(dir, ".claude/rules", n), "utf8"));
  const before = files();
  writeMap(await scan(dir), {});
  assert.deepEqual(files(), before);
});

test("a scan that fails while the co-change walk runs stops the walk's git", { ...needsShebang, ...needsPathControl }, async (t) => {
  const dir = shippingHistory(t);
  const bin = mkdtempSync(join(tmpdir(), "anatomiya-walk-bin-"));
  t.after(() => removeTree(bin));
  const pidFile = join(bin, "pid");
  const real = execFileSync("sh", ["-c", "command -v git"]).toString().trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\ncase "$*" in *--diff-merges*) echo $$ > '${pidFile}'; exec sleep 60;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  t.after(() => {
    process.env.PATH = path;
  });
  const until = async (done, ms = 20_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (done()) return true;
    return false;
  };
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  // The parse fails once the walk's git is running.
  const parseFiles = async () => {
    await until(() => existsSync(pidFile));
    throw new Error("the parse failed");
  };

  await assert.rejects(scan(dir, { parseFiles }), /the parse failed/);
  const pid = Number(readFileSync(pidFile, "utf8"));
  assert.ok(await until(() => !alive(pid), 5_000), `git log ${pid} still running after the scan failed`);
});

test("a repository with no commit records a walk that read nothing", async (t) => {
  const dir = repo(t, (d, { write }) => {
    for (let i = 0; i < 6; i++) write(`src/m${i}.ts`);
  });
  const { cochange } = (await scan(dir)).layout;
  assert.equal(cochange.read, 0);
  assert.equal(cochange.tip, null);
  assert.deepEqual(cochange.claims, []);
});

test("a directory renamed since the pin keeps the hands that wrote it", async (t) => {
  const dir = repo(t, (d, { git, write, author, pin }) => {
    for (let i = 0; i < 20; i++) write(`src/old/m${i}.ts`, moduleSource(i));
    git("add", "-A");
    git("commit", "-qm", "init");
    author("second@t.test");
    for (let i = 20; i < 40; i++) write(`src/old/m${i}.ts`, moduleSource(i));
    git("add", "-A");
    git("commit", "-qm", "second hand");
    pin([{ path: "src/old", files: Array.from({ length: 40 }, (_, i) => `src/old/m${i}.ts`) }]);
    git("mv", "src/old", "src/fresh");
    git("commit", "-qm", "rename");
  });
  const d = dimension(await scan(dir), "src/fresh", "module_state_const");
  assert.deepEqual([d.authors, d.gate, d.states], [2, null, "claim"]);
});
