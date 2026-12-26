import { test } from "node:test";
import assert from "node:assert/strict";
import { needsCaseSensitiveFilesystem, needsFoldingFilesystem, needsPosixPaths, needsPosixSpecialFiles, needsSymlinks, removeTree } from "./platform.mjs";
import { repository } from "./repository.mjs";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync, realpathSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, isAbsolute, sep } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";

import { collect, corpusDrop, countUntrackedSource, generatedAt, isDenied, isCorpusPath, isExcludedDir, isSource, mapTracked, safeResolve, gitRoot, frameworksIn } from "../plugins/anatomiya/lib/corpus.mjs";
import { language } from "../plugins/anatomiya/lib/langs.mjs";
import * as areaLib from "../plugins/anatomiya/lib/areas.mjs";
import { claudeCodeReaches } from "./paths-reader.mjs";
import { scriptGit, unaskedWhere } from "./git-script.mjs";
import { GIT } from "../plugins/anatomiya/lib/git.mjs";
import { doublingRatio, LINEAR } from "./growth.mjs";

const { discover, globEntry, globText, assertGlobSafe, areaId, AREA } = areaLib;

// The two halves the area record carries, composed the way the renderer does.
const glob = (dir, langs) => globText(globEntry(dir, langs));

/** A temp directory removed by the runner, so a failed assertion still cleans up. */
function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-"));
  t.after(() => removeTree(dir));
  return dir;
}

function repo(t, build = () => {}) {
  const { dir, git, write } = repository(t, { prefix: "anatomiya-", body: () => "export const x = 1\n" });
  build(dir, { git, write, mkdir: (rel) => mkdirSync(join(dir, rel), { recursive: true }) });
  return dir;
}

/** Files as `discover` wants them, one per generated path. */
function fakeFiles(paths, lang = "js") {
  return paths.map((rel) => ({ rel, lang }));
}

test("corpus takes tracked source files only", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    write("src/b.ts");
    write("untracked.ts");
    write("README.md", "# hi\n");
    git("add", "src", "README.md");
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);
  const rels = files.map((f) => f.rel).sort();

  assert.deepEqual(rels, ["src/a.ts", "src/b.ts"]);
  assert.equal(dropped.notSource, 1, "the tracked README is counted, not silently gone");
});

test("documentation a tool built is generated, and a docs directory somebody writes is source", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("docs/index.html", "<html></html>\n");
    write("docs/undocumented.json", "{}\n");
    write("docs/js/theme.js");
    write("out/Lib.docset/Contents/search.js");
    // An index page alone is a site somebody wrote, and so is a search index with no page beside it.
    write("site/index.html", "<html></html>\n");
    write("site/app.js");
    write("search/searchindex.js");
    // TypeDoc's search index is a name anybody's own page may use, and counts beside the style sheet TypeDoc writes.
    write("page/index.html", "<html></html>\n");
    write("page/assets/search.js");
    write("api/index.html", "<html></html>\n");
    write("api/assets/search.js");
    write("api/assets/highlight.css", "a {}\n");
    git("add", ".");
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel).sort(), ["page/assets/search.js", "search/searchindex.js", "site/app.js"]);
  assert.equal(dropped.generated, 3);
});

/** The source a repository of these files has counted, by path, in the order of the listing. */
async function countedOf(t, files) {
  const dir = repo(t, (d, { git, write }) => {
    for (const [rel, text] of Object.entries(files)) write(rel, text);
    git("add", "-A", "-f");
    git("commit", "-qm", "init");
  });
  return (await collect(dir)).files.map((f) => f.rel).sort();
}

test("the index files each documentation generator writes mark its site, and one of a pair alone does not", async (t) => {
  const generators = {
    jazzy: ["undocumented.json"],
    sphinx: ["searchindex.js", "objects.inv"],
    oldmdbook: ["searchindex.js", "elasticlunr.min.js"],
    mdbook: ["searchindex-3f1cf707.js"],
    doxygen: ["doxygen.css"],
    javadoc: ["element-list"],
    oldjavadoc: ["package-list"],
    rustdoc: ["search-index.js", "crates.js"],
    newrustdoc: ["search.index/root.js", "crates.js"],
    yard: ["method_list.html", "class_list.html"],
    typedoc: ["assets/search.js", "assets/highlight.css"],
  };
  const site = (dir, names) => Object.fromEntries(["index.html", "theme.js", ...names].map((name) => [`${dir}/${name}`, "x\n"]));
  const built = Object.entries(generators).flatMap(([who, names]) => Object.entries(site(`docs/${who}`, names)));
  const half = Object.entries(generators).filter(([, names]) => names.length > 1);
  // The first name of each pair, a script or a page a site's own author may write.
  const hand = half.flatMap(([who, [first]]) => Object.entries(site(`hand/${who}`, [first])));
  // A script somebody named like mdBook's, whose hash is eight hex digits.
  hand.push(...Object.entries(site("hand/help", ["searchindex-help.js", "searchindex-ab.js"])));
  // An application whose component has the name of the file javadoc writes.
  hand.push(...Object.entries(site("hand/app", ["package-list/list.js"])));

  assert.deepEqual(await countedOf(t, Object.fromEntries([...built, ...hand])), hand.map(([rel]) => rel).filter((rel) => rel.endsWith(".js")).sort());
});

test("a copy of somebody else's project is left out by its directory, and a directory that only sounds like one stays", async (t) => {
  const c = "int f(void) { return 1; }\n";
  const theirs = {
    "third_party/zlib/inflate.c": c, "tests/thirdparty/doctest.h": c, "3rdparty/lua/lapi.c": c, "apps/r/src/vendored/hex.erl": "f() -> 1.\n",
    "Carthage/Checkouts/A/Source/S.swift": "func f() {}\n",
    "ios/Pods/Expecta/EXP.m": c, "ios/Pods/Manifest.lock": "PODS:\n",
    "test/googletest-1.16.0/src/gtest.cc": c, "test/googletest-1.16.0/LICENSE": "BSD\n",
    "deps/hiredis/hiredis.c": c, "deps/hiredis/COPYING": "BSD\n",
    "src/fmt/bundled/core.h": c, "src/fmt/bundled/fmt.license.rst": "MIT\n",
  };
  const own = {
    // A page about Kubernetes pods, a package with its own licence, a version nobody unpacked, and this repository's own `external`.
    "web/Pods/list.ts": "export const a = 1\n",
    "packages/dio/dio.c": c, "packages/dio/LICENSE": "MIT\n",
    "sig/v1.8.1/a.c": c,
    "src/external/client.c": c,
    "src/third_party_auth/login.c": c,
    // Its own modules about licences, and a directory of them.
    "api/deps/auth.py": "a = 1\n", "api/deps/license.py": "a = 1\n", "api/deps/check-license": "sh\n",
    "web/external/pay.ts": "export const a = 1\n", "web/external/license.client.ts": "export const a = 1\n", "web/external/license.json": "{}\n",
    "app/external/bill/a.ts": "export const a = 1\n", "app/external/LICENSE/a.ts": "export const a = 1\n",
    // One directory per release at the root is how the project keeps its own code.
    "fabric-1.20.1/src/Mod.java": "class Mod {}\n", "fabric-1.20.1/LICENSE": "MIT\n",
    "forge-1.19.2/src/Mod.java": "class Mod {}\n", "forge-1.19.2/LICENSE": "MIT\n",
  };

  assert.deepEqual(await countedOf(t, { ...theirs, ...own }), Object.keys(own).filter((rel) => !/(?:LICENSE|check-license|\.json)$/.test(rel)).sort());
});

test("a .lua file beside the source it was compiled from is generated, and one Teal only declares is source", async (t) => {
  const lua = "local M = {}\nfunction M.load(a)\n  return a\nend\nreturn M\n";
  const built = ["app/util.moon", "src/core/cfg.tl", "src/view.yue", "src/macros.fnl"].map((rel) => rel.replace(/\.\w+$/, ".lua"));
  const own = [
    "src/core/dir.lua", "src/vendored.lua", "src/config.lua",
    // The source of another name, or of the same one in another directory.
    "src/util.lua", "app/util_spec.lua",
  ];
  const dir = repo(t, (d, { git, write }) => {
    for (const rel of [...built, ...own]) write(rel, lua);
    write("app/util.moon", "load = (a) -> a\n{ :load }\n");
    write("src/core/cfg.tl", "local function load(a: string): string\n  return a\nend\nreturn { load = load }\n");
    write("src/view.yue", "export load = (a) -> a\n");
    write("src/macros.fnl", "(fn load [a] a)\n{: load}\n");
    write("src/core/dir.d.tl", "local record dir\nend\nreturn dir\n");
    // A directory by that name is no source, and JavaScript beside TypeScript is asked nothing.
    write("src/config.tl/keep.txt", "x\n");
    write("web/a.ts", "export const a = 1\n");
    write("web/a.js", "export const a = 1\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files, uncounted, dropped } = await collect(dir);
  const drop = await corpusDrop(dir);
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir }).toString().trim();

  assert.deepEqual(files.map((f) => f.rel).filter((rel) => /\.(?:lua|js)$/.test(rel)).sort(), [...own, "web/a.js"].sort());
  assert.equal(dropped.generated, built.length);
  assert.deepEqual(uncounted, [...built].sort().map((rel) => ({ rel, lang: "lua" })));
  // The check and the Stop hook ask one path at a time, and the drift asks a commit the tree may not hold.
  assert.deepEqual([...built, ...own].filter((rel) => drop(rel) === "generated"), built);
  assert.deepEqual([...(await generatedAt(dir, head, [...built, ...own]))], built);
});

test("a file left out by what its directory holds carries that directory, so a glob cuts it out by name", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("deps/hiredis/src/a.c", "int a;\n");
    write("deps/hiredis/COPYING", "BSD\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { uncounted, dropped } = await collect(dir);

  assert.deepEqual(uncounted, [{ rel: "deps/hiredis/src/a.c", lang: "c", excludedAt: "deps/hiredis" }]);
  assert.equal(dropped.excluded, 1);
});

test("collect lists non-source tracked files as others", async (t) => {
  const dir = repo(t, (d, { write, git }) => {
    write("src/a.ts"); write("README.md", "# r\n"); write("docs/x.md", "x\n"); write("node_modules/y.md", "y\n");
    git("add", "-A"); git("commit", "-qm", "init");
  });
  const { files, others } = await collect(dir);
  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
  assert.deepEqual(others.map((f) => f.rel).sort(), ["README.md", "docs/x.md"]);
});

test("collect leaves the map's own files out of others, by the names a scan gives them", async (t) => {
  const own = [
    ".claude/rules/anatomiya-overview.md", ".claude/rules/anatomiya-area-0123abcd.md",
    ".cursor/rules/anatomiya-overview.mdc", ".cursor/rules/anatomiya-area-0123abcd.mdc",
    ".github/instructions/anatomiya-overview.instructions.md", ".github/instructions/anatomiya-area-0123abcd.instructions.md",
    ".claude/anatomiya/facts.json", ".claude/anatomiya/layout.json",
  ];
  const theirs = [
    ".claude/rules/team.md", ".cursor/rules/team.mdc", ".github/instructions/review.instructions.md", ".github/workflows/ci.yml",
    // The prefix alone, an id that is not eight hex digits, and the other target's extension.
    ".cursor/rules/anatomiya-notes.mdc", ".github/instructions/anatomiya-notes.instructions.md", ".claude/rules/anatomiya-notes.md",
    ".cursor/rules/anatomiya-area-0123.mdc", ".cursor/rules/anatomiya-overview.md",
    // The same names anywhere but a target's own directory.
    "docs/anatomiya-overview.mdc", "docs/anatomiya-area-0123abcd.instructions.md", "anatomiya-overview.md",
    ".cursor/rules/deep/anatomiya-overview.mdc", "packages/a/.github/instructions/anatomiya-overview.instructions.md",
  ];
  const dir = repo(t, (d, { write, git }) => {
    write("src/a.ts");
    for (const rel of [...own, ...theirs]) write(rel, "x\n");
    git("add", "-A"); git("commit", "-qm", "init");
  });

  const { others } = await collect(dir);

  assert.deepEqual(others.map((f) => f.rel).sort(), [...theirs].sort());
});

test("collect leaves the map's own files out under a target directory spelled in another case, where the repository folds case", needsFoldingFilesystem, async (t) => {
  const own = [".Cursor/Rules/anatomiya-overview.mdc", ".GitHub/Instructions/anatomiya-area-0123abcd.instructions.md"];
  // A name in another case is somebody's file on any volume: the writer never puts one there.
  const theirs = [".Cursor/Rules/team.mdc", ".Cursor/Rules/Anatomiya-Area-0123abcd.mdc"];
  let git;
  const dir = repo(t, (d, made) => {
    git = made.git;
    made.write("src/a.ts");
    for (const rel of [...own, ...theirs]) made.write(rel, "x\n");
    git("add", "-A"); git("commit", "-qm", "init");
  });
  assert.equal(String(git("config", "core.ignorecase")).trim(), "true", "the control: git saw this volume fold");

  assert.deepEqual((await collect(dir)).others.map((f) => f.rel).sort(), [...theirs].sort());

  // Told the volume keeps case, `.Cursor/Rules` is a directory this tool does not write.
  git("config", "core.ignorecase", "false");
  assert.deepEqual((await collect(dir)).others.map((f) => f.rel).sort(), [...own, ...theirs].sort());
});

test("collect asks git whether the repository folds case only for a path that needs the answer", async (t) => {
  const asked = async (paths) => {
    const dir = repo(t, (d, { write, git }) => {
      write("src/a.ts");
      for (const rel of paths) write(rel, "x\n");
      git("add", "-A"); git("commit", "-qm", "init");
    });
    const trace = `${dir}.trace`;
    t.after(() => rmSync(trace, { force: true }));
    process.env.GIT_TRACE2_EVENT = trace;
    try {
      await collect(dir);
    } finally {
      delete process.env.GIT_TRACE2_EVENT;
    }
    const started = readFileSync(trace, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === "start");
    return started.filter((e) => e.argv.includes("core.ignorecase")).length;
  };

  // The map's own directories as a scan spells them, and somebody's file beside them: nothing to ask.
  assert.equal(await asked([".cursor/rules/anatomiya-overview.mdc", ".cursor/rules/team.mdc", "README.md"]), 0);
  // A map name under a directory in another letter case is this tool's only where the repository folds.
  assert.equal(await asked([".Cursor/Rules/anatomiya-overview.mdc"]), 1);
  // Another case and no map name: somebody's file whatever git answers.
  assert.equal(await asked([".Cursor/Rules/team.mdc"]), 0);
});

test("collect follows a .claude/rules link to where git tracks the map, and nowhere else", needsSymlinks, async (t) => {
  const named = ["agents/rules/anatomiya-overview.md", "agents/rules/anatomiya-area-0123abcd.md"];
  const build = (link) => repo(t, (d, { write, mkdir, git }) => {
    write("src/a.ts");
    for (const rel of ["agents/rules/team.md", ...named]) write(rel, "x\n");
    if (link) { mkdir(".claude"); symlinkSync("../agents/rules", join(d, ".claude", "rules"), "dir"); }
    else write(".claude/rules/team.md", "x\n");
    git("add", "-A"); git("commit", "-qm", "init");
  });
  const under = async (dir) => (await collect(dir)).others.map((f) => f.rel).filter((rel) => rel.startsWith("agents/")).sort();

  assert.deepEqual(await under(build(true)), ["agents/rules/team.md"]);
  assert.deepEqual(await under(build(false)), [...named, "agents/rules/team.md"].sort());
});

test("an index read of .gitattributes that could not be asked stops the corpus, and is not read as an index that marks nothing", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write(".gitattributes", "gen.ts linguist-generated\n");
    write("a.ts");
    write("gen.ts");
    git("add", "-A");
  });
  assert.ok((await collect(dir)).files.some((f) => f.rel === "a.ts"));

  for (const pattern of [" cat-file blob :.gitattributes ", " ls-files -v -z -- .gitattributes "]) {
    const calls = scriptGit(t, unaskedWhere((line) => line.includes(pattern)));
    await assert.rejects(() => collect(dir), /git could not be asked .*\.gitattributes/, pattern);
    calls.restore();
  }
});

test("the corpus stops on an index read that could not be asked only once the read beside it has ended", async (t) => {
  // The two reads start together, and a throw passed on from the first would leave the other git running behind it.
  const dir = repo(t, (d, { git, write }) => {
    write(".gitattributes", "gen.ts linguist-generated\n");
    write("a.ts");
    git("add", "-A");
  });
  const ended = join(dir, "..", `${basename(dir)}.ended`);
  t.after(() => rmSync(ended, { force: true }));
  scriptGit(t, (_args, line) => {
    if (line.includes(" cat-file blob :.gitattributes ")) return { signal: "SIGTERM" };
    if (!line.includes(" ls-files -v -z -- .gitattributes ")) return null;
    return new Promise((done) => setTimeout(() => {
      writeFileSync(ended, "");
      done({ stdout: "" });
    }, 500));
  });

  await assert.rejects(() => collect(dir), /git could not be asked for the index's \.gitattributes/);
  assert.equal(existsSync(ended), true, "the listing beside it was not left running");
});

test("an index copy of .gitattributes past the bound of the read leaves the working tree's file to decide", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write(".gitattributes", "gen.ts linguist-generated\n");
    write("a.ts");
    write("gen.ts");
    git("add", "-A");
  });
  // git did answer, with more than is read: that is no git that could not be asked.
  scriptGit(t, (_args, line) => (line.includes(" cat-file blob :.gitattributes ") ? { stdout: Buffer.alloc(GIT.maxBytes + 1) } : null));

  const rels = (await collect(dir)).files.map((f) => f.rel);
  assert.ok(rels.includes("a.ts") && !rels.includes("gen.ts"), JSON.stringify(rels));
});

test("a tracked .env contributes nothing even though git lists it", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    write(".env", "AWS_SECRET=leak\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
  assert.equal(dropped.denied, 1, "denied is a count beside the other three, not a flag");
});

test("a tracked symlink pointing outside the repository is dropped", async (t) => {
  const outside = tmp(t);
  writeFileSync(join(outside, "secret.ts"), "export const KEY = 'leak'\n");

  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    symlinkSync(join(outside, "secret.ts"), join(d, "src", "linked.ts"));
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
  assert.equal(dropped.escaped, 1);
});

test("a tracked symlink to a file inside the repository is dropped, since its target is counted where it is tracked", needsSymlinks, async (t) => {
  // Measured: a link kept here was parsed through to today's target, so every
  // site in the target counted twice, and the baseline reused that parse for a
  // path whose link blob had not changed since the pin: an uncommitted edit to
  // the target moved the pinned counts from 52/52 to 52/55 and dropped the
  // directive. What git tracks for a link is the target's name, not source.
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    symlinkSync("a.ts", join(d, "src", "linked.ts"));
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
  assert.equal(dropped.escaped, 1, "dropped where a link out of the repository is");
});

/** A second index entry for `rel`'s file under `alias`, as a commit made on Linux leaves it. */
function stageAlias(d, git, alias) {
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: d, input: "export const alias = 2;\n" }).toString().trim();
  git("update-index", "--add", "--cacheinfo", `100644,${blob},${alias}`);
  git("commit", "-qm", "alias");
}

// A checkout made on macOS lists a decomposed name on disk under its composed
// spelling, which is what `written` against `onDisk` stands for.
for (const [kind, onDisk, alias, written = onDisk, precompose = "false"] of [
  ["case", "src/lib/a.ts", "src/lib/A.ts"],
  ["a directory's case", "src/lib/a.ts", "src/Lib/a.ts"],
  ["Unicode form", "src/lib/é.ts", "src/lib/é.ts"],
  ["case, under a directory decomposed on disk", "src/café/a.ts", "src/café/A.ts", "src/café/a.ts", "true"],
  ["case, in a name decomposed on disk", "src/lib/café.ts", "src/lib/CAFÉ.ts", "src/lib/café.ts", "true"],
]) {
  const guard = precompose === "true" && process.platform !== "darwin" ? { skip: "only git on macOS precomposes a decomposed name" } : needsFoldingFilesystem;
  test(`two index entries that differ only in ${kind} are one file read once, under the name on disk`, guard, async (t) => {
    // Both names opened the one file the working tree holds, so its sites counted
    // twice and the other entry's own blob was never read.
    const dir = repo(t, (d, { git, write }) => {
      git("config", "core.precomposeunicode", precompose);
      write(written);
      write("src/lib/b.ts");
      git("add", "-A");
      git("commit", "-qm", "init");
      stageAlias(d, git, alias);
    });

    const { files, dropped } = await collect(dir);

    assert.deepEqual(files.map((f) => f.rel).sort(), [onDisk, "src/lib/b.ts"].sort());
    assert.equal(dropped.unreadable, 1, "the entry whose blob the tree does not hold is named as unread");
  });
}

test("two index entries the volume folds past lower case, the long s onto s, are one file read once", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/lib/s.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
    stageAlias(d, git, "src/lib/ſ.ts");
  });
  if (!existsSync(join(dir, "src", "lib", "ſ.ts"))) return t.skip("this volume keeps the long s apart from s");

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/lib/s.ts"]);
  assert.equal(dropped.unreadable, 1);
});

/** Every path `name` on node:fs is called with during the test, seen through the module's named export too. */
async function spyFs(t, name) {
  const fs = (await import("node:fs")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  const real = fs[name];
  const seen = [];
  fs[name] = (p, ...rest) => {
    seen.push(String(p));
    return real(p, ...rest);
  };
  syncBuiltinESMExports();
  t.after(() => {
    fs[name] = real;
    syncBuiltinESMExports();
  });
  return seen;
}

test("many index entries that fold onto one directory's files read that directory once", needsFoldingFilesystem, async (t) => {
  // Each collision read every directory on both paths again, so a directory of
  // case pairs cost its size squared and the scan ran past git's clock.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 20; i++) write(`src/lib/f${i}.ts`);
    git("add", "-A");
    git("commit", "-qm", "init");
    const index = Array.from({ length: 20 }, (_, i) => {
      const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: d, input: `export const alias = ${i};\n` }).toString().trim();
      return `100644 ${blob}\tsrc/lib/F${i}.ts\n`;
    }).join("");
    execFileSync("git", ["update-index", "--index-info"], { cwd: d, input: index });
    git("commit", "-qm", "aliases");
  });
  const read = await spyFs(t, "readdirSync");

  const { files, dropped } = await collect(dir);

  assert.equal(files.length, 20);
  assert.equal(dropped.unreadable, 20);
  const lib = read.filter((p) => p.endsWith(join("src", "lib")));
  assert.equal(lib.length, 1, lib.join("\n"));
});

test("collect resolves the repository root and each directory once, not once per file", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 20; i++) write(`src/${i % 2 ? "odd/" : ""}f${i}.ts`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  const resolved = await spyFs(t, "realpathSync");

  const { files } = await collect(dir);

  assert.equal(files.length, 20);
  // Other steps resolve it a few times too; what matters is no count per file.
  assert.ok(resolved.filter((p) => p === dir).length < files.length, resolved.join("\n"));
  assert.deepEqual(resolved.filter((p) => p.startsWith(join(dir, "src"))).sort(), [join(dir, "src"), join(dir, "src", "odd")]);
});

test("the untracked count and a drop filter resolve the root once per listing too", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/seed.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
    for (let i = 0; i < 20; i++) write(`src/u${i}.ts`);
  });
  const resolved = await spyFs(t, "realpathSync");
  const rootReads = () => resolved.filter((p) => p === dir).length;

  assert.equal(await countUntrackedSource(dir), 20);
  const counted = rootReads();
  assert.ok(counted < 20, resolved.join("\n"));
  const drop = await corpusDrop(dir);
  for (let i = 0; i < 20; i++) assert.equal(drop(`src/u${i}.ts`), null);
  assert.ok(rootReads() - counted < 20, resolved.join("\n"));
});

test("a root re-pointed between two listings is resolved again, not read off the first", needsSymlinks, (t) => {
  // A process outlives one listing: a root reached through a link that moved
  // kept the old target, so a file of the new one read as outside, and a link
  // out of the new root was judged against the old, wider one.
  const base = mkdtempSync(join(tmpdir(), "anatomiya-reroot-"));
  t.after(() => removeTree(base));
  mkdirSync(join(base, "A", "sub"), { recursive: true });
  mkdirSync(join(base, "B"));
  writeFileSync(join(base, "B", "f.ts"), "");
  writeFileSync(join(base, "A", "secret"), "");
  symlinkSync("../secret", join(base, "A", "sub", "leak"));
  const root = join(base, "L");
  symlinkSync(join(base, "A"), root);
  assert.equal(safeResolve(root, "f.ts"), null);
  unlinkSync(root);
  symlinkSync(join(base, "B"), root);
  assert.equal(safeResolve(root, "f.ts"), realpathSync(join(base, "B", "f.ts")));
  unlinkSync(root);
  symlinkSync(join(base, "A", "sub"), root);
  assert.equal(safeResolve(root, "leak"), null);
});

test("two files that differ only in case on a case-sensitive filesystem are both read", needsCaseSensitiveFilesystem, async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/lib/a.ts");
    write("src/lib/A.ts", "export const upper = 2;\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel).sort(), ["src/lib/A.ts", "src/lib/a.ts"]);
  assert.equal(dropped.unreadable, 0);
});

test("untracked source is counted by the same rule the corpus is collected by", async (t) => {
  // The number tells the reader to commit these files and scan again, so it has
  // to be a count of files a scan would then read. A symlink out of the
  // repository is one `collect` drops and this must drop too.
  const outside = tmp(t);
  writeFileSync(join(outside, "secret.ts"), "export const KEY = 'leak'\n");

  const dir = repo(t, (d, { write }) => {
    write("src/a.ts");
    write("src/b.ts");
    write("src/notes.md");
    symlinkSync(join(outside, "secret.ts"), join(d, "src", "linked.ts"));
  });

  const { files } = await collect(dir);
  assert.deepEqual(files, [], "nothing is committed, so the corpus is empty");
  assert.equal(await countUntrackedSource(dir), 2, "two readable source files, not the markdown or the escape");
});

test("a filename containing a newline stays one corpus entry", needsPosixPaths, async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    write("src/we\nird.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files } = await collect(dir);

  assert.equal(files.length, 2, "NUL-split must not turn one hostile name into two");
  assert.ok(files.some((f) => f.rel.includes("\n")));
});

test("a tracked path starting with a dash is collected, not read as an option", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("-rf.ts");
    write("src/--output=x.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel).sort(), ["-rf.ts", "src/--output=x.ts"]);
  assert.ok(files.every((f) => f.abs.startsWith(realpathSync(dir))));
});

test("excluded directories are counted rather than dropped in silence", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    write("node_modules/pkg/index.js");
    write("test/fixtures/weird.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
  assert.equal(dropped.excluded, 2);
});

test("a repository with no commits yields an empty corpus, not an error", async (t) => {
  const dir = repo(t);

  const { files, truncated, dropped } = await collect(dir);

  assert.deepEqual(files, []);
  assert.equal(truncated, false);
  assert.deepEqual(dropped, { denied: 0, excluded: 0, escaped: 0, notSource: 0, generated: 0, unreadable: 0 });
});

test("staged-but-never-committed files are corpus, because git lists them", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    git("add", "-A");
  });

  const { files } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
});

test("a directory outside any repository fails loudly on both entry points", async (t) => {
  const dir = tmp(t);

  await assert.rejects(() => gitRoot(dir), /not a git repository/);
  await assert.rejects(() => collect(dir), /git ls-files exited/);
});

test("gitRoot returns the top level from a subdirectory", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  // Compared against the root's own answer, not against a path this test spells
  // itself. One directory has several valid spellings on Windows, where git
  // prints the long name and a temporary directory carries the 8.3 form, and
  // asserting one of them tests the platform rather than the function.
  const fromRoot = await gitRoot(dir);
  assert.equal(await gitRoot(join(dir, "src")), fromRoot);
  assert.equal(isAbsolute(fromRoot), true, "callers join against this");
  assert.equal(fromRoot.includes("/") && sep === "\\", false, "and compare it with native separators");
  assert.equal(realpathSync(fromRoot), fromRoot, "already resolved, so no caller has to");
});

test("a file inside a repository picks the repository it is in", async (t) => {
  // The usage says a path picks the repository it is in. A file was handed to
  // git as a working directory, which cannot be one, and the spawn failure was
  // reported as `not a git repository` about a file git tracks.
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  assert.equal(await gitRoot(join(dir, "src", "a.ts")), await gitRoot(dir));
});

test("a path that does not exist is named as missing, not as a bad repository", async (t) => {
  // Measured: `check does-not-exist` said `not a git repository`, which sends
  // the reader to `git init` for what is a typo.
  const missing = join(tmp(t), "does-not-exist");

  await assert.rejects(() => gitRoot(missing), (err) => {
    assert.match(err.message, /^no such directory: /);
    assert.doesNotMatch(err.message, /not a git repository/);
    return true;
  });
});

test("a repository git refuses to read is reported in git's own words", async (t) => {
  // Dubious ownership is the case that matters, a checkout owned by another uid
  // in a container, and every such refusal read `not a git repository`, which
  // hides the safe.directory fix git itself names. Ownership cannot be staged
  // without root, so this uses another refusal of the same shape: a repository
  // format this git does not read.
  const dir = repo(t, (d, { git }) => git("config", "core.repositoryformatversion", "99"));

  await assert.rejects(() => gitRoot(dir), (err) => {
    assert.match(err.message, /repo version/i, "git's own reason is in the message");
    assert.doesNotMatch(err.message, /^not a git repository/);
    assert.doesNotMatch(err.message, /Command failed/, "git's words, not the spawn wrapper's");
    return true;
  });
});

test("a directory in no repository is named whole in the refusal, however it was typed", async (t) => {
  const dir = realpathSync.native(tmp(t));
  const from = process.cwd();
  process.chdir(dir);
  t.after(() => process.chdir(from));

  await assert.rejects(() => gitRoot("."), (err) => {
    assert.equal(err.message, `not a git repository: ${dir}`);
    return true;
  });
});

test("a submodule is a repository of its own and no file of this one, whatever its path is spelled like", async (t) => {
  let head;
  const dir = repo(t, (d, { git, write, mkdir }) => {
    write("src/a.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
    head = git("rev-parse", "HEAD").trim();
    git("update-index", "--add", "--cacheinfo", `160000,${head},libs/spdlog`);
    git("update-index", "--add", "--cacheinfo", `160000,${head},vendor.ts`);
    mkdir("libs/spdlog");
    mkdir("vendor.ts");
  });

  const { files, others, submodules, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
  assert.deepEqual(submodules, ["libs/spdlog", "vendor.ts"]);
  assert.deepEqual(others, []);
  assert.deepEqual(Object.values(dropped).filter((n) => n > 0), [], JSON.stringify(dropped));
});

test("whether the map is committed is answered yes, no, or not at all where git gave no listing", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  assert.equal(await mapTracked(dir), false);
  mkdirSync(join(dir, ".claude", "rules"), { recursive: true });
  writeFileSync(join(dir, ".claude", "rules", "anatomiya-overview.md"), "");
  execFileSync("git", ["add", "-f", ".claude"], { cwd: dir });
  assert.equal(await mapTracked(dir), true);

  scriptGit(t, (_args, line) => (line.includes(" ls-files ") ? { code: 128, stderr: "fatal: index file corrupt" } : null));
  assert.equal(await mapTracked(dir), null);
});

test("fixture and vendor directories are excluded", () => {
  assert.equal(isExcludedDir("test/fixtures/weird/a.ts"), true);
  assert.equal(isExcludedDir("src/__fixtures__/a.ts"), true);
  assert.equal(isExcludedDir("node_modules/pkg/a.js"), true);
  assert.equal(isExcludedDir("src/features/billing/a.ts"), false);
  assert.equal(isExcludedDir("src/fixtures-helper/a.ts"), false, "the segment must match whole");
});

test("a path is corpus when it is source, not denied and not under an excluded directory, and nothing else is asked of it", () => {
  // The three predicates were composed by hand at three call sites, so the
  // composition has one spelling here. The generated-file head read and the
  // realpath check are not path-only questions and stay with `collect`.
  assert.equal(isCorpusPath("src/a.mjs"), true);
  assert.equal(isCorpusPath("src/a.md"), false, "not source");
  assert.equal(isCorpusPath(".git/hooks/a.js"), false, "denied");
  assert.equal(isCorpusPath("node_modules/pkg/a.js"), false, "an excluded directory");
});

test("the other names deliberately unidiomatic code goes by are excluded too", () => {
  // Same code, different directory name. angular keeps 2,010 files of golden
  // compiler output under `test_cases`, which became 55 of its 339 areas and
  // every one of its 476 unparseable files; the map taught an agent the house
  // style of expected output.
  for (const p of [
    "packages/compiler-cli/test/compliance/test_cases/a.js",
    "pkg/testdata/a.ts",
    "pkg/test-data/a.ts",
    "src/golden/a.ts",
    "src/goldens/a.ts",
    "src/__mocks__/fs.js",
    "src/mocks/handlers.ts",
  ]) {
    assert.equal(isExcludedDir(p), true, p);
  }
  // Whole segments only, and `examples` stays in: 8,967 paths in the corpus
  // match it and a good share of them are code someone maintains.
  for (const p of ["src/test_cases_helper/a.ts", "src/mocksmith/a.ts", "examples/basic/a.ts"]) {
    assert.equal(isExcludedDir(p), false, p);
  }
});

test("a repository's own fixture naming is caught by compounding, not just the bare word", () => {
  // webpack: 347 of 393 areas and 3 of 14 stated directives, two contradicting
  // each other on the same dimension, came from `cases`, `configCases`,
  // `statsCases`, `watchCases`, `hotCases`, `benchmarkCases`,
  // `memoryLimitCases` and `typesCases`, none of which matched a whole-segment
  // `cases`. angular's `golden-test` is a hyphenated compound `/goldens?/`
  // does not reach. prisma's `_fixture` is singular and underscore-prefixed
  // (309 source files); diaspora's `jasmine_fixtures` is the same shape the
  // other way round. next.js spells two of its fixture trees singular with no
  // underscore at all: `tests/fixture`, `tests/snapshot` (75 of 500 areas).
  for (const p of [
    "test/cases/mjs/a.js",
    "test/configCases/foo/a.js",
    "test/statsCases/foo/a.js",
    "test/watchCases/foo/a.js",
    "test/hotCases/foo/a.js",
    "test/benchmarkCases/foo/a.js",
    "test/memoryLimitCases/foo/a.js",
    "test/typesCases/foo/a.js",
    "packages/core/schematics/migrations/signal-migration/test/golden-test/a.ts",
    "prisma/relation-mode-gh-1-to-n/_fixture/contract.d.ts",
    "spec/controllers/jasmine_fixtures/a.rb",
    "tests/fixture/a.ts",
    "tests/snapshot/a.ts",
  ]) {
    assert.equal(isExcludedDir(p), true, p);
  }
});

test("the widened fixture match stops at a real word boundary", () => {
  // A rule that reaches `golden-test` and `configCases` must not also reach a
  // directory a human could plausibly name: `use-cases` and `showcases` are
  // real compounds already in use, and `spec/data` and `tests/execution` are
  // common enough words that excluding them bare would cost more real
  // directories than the fixture trees it would catch. chef's own `spec/data`
  // (8 of 70 areas) and next.js's `tests/execution` are the measured leaks
  // this rule still does not reach.
  for (const p of [
    "docs/use-cases/a.ts",
    "src/showcases/a.ts",
    "spec/data/a.rb",
    "tests/execution/a.ts",
    // "golden record" is master-data vocabulary, GoldenGate is an Oracle
    // product and the golden ratio is a number. Compounding on any word after
    // the hyphen reached all three; only the test compound was ever measured.
    "app/services/golden_record.rb",
    "lib/golden-gate/replicate.mjs",
    "lib/golden_ratio/compute.mjs",
  ]) {
    assert.equal(isExcludedDir(p), false, p);
  }
});

test("a build/ nested under a repository's own source shell is not compiled output", () => {
  // turbopack-cli/src/build/mod.rs is real Rust source: the bare-word match on
  // `build` swallowed it, harmless there only because Rust is not parsed. A
  // hand-written module named for the "build" verb has to survive this rule
  // wherever the language it is written in is one this tool does read.
  assert.equal(isExcludedDir("turbopack-cli/src/build/mod.rs"), false);
  assert.equal(isExcludedDir("packages/cli/src/build/index.ts"), false);
  // Compiled output at a package root, or nested one directory into a
  // monorepo package, is unaffected: neither sits under a source shell.
  assert.equal(isExcludedDir("build/index.js"), true);
  assert.equal(isExcludedDir("source/core/coverage/ut_coverage.pks"), false);
  assert.equal(isExcludedDir("src/tools/coverage/report.ts"), false);
  assert.equal(isExcludedDir("coverage/lcov-report/src/x.js"), true);
  assert.equal(isExcludedDir("packages/app/coverage"), true);
  assert.equal(isExcludedDir("packages/app/build/index.js"), true);
});

test("deny-list covers credential-shaped paths", () => {
  for (const p of [".env", ".envrc", "app/.envrc", "config/.env.production", "certs/server.pem", "id_rsa",
                   ".claude/settings.local.json", ".git/config"]) {
    assert.equal(isDenied(p), true, p);
  }
  assert.equal(isDenied("src/environment.ts"), false);
  assert.equal(isDenied("src/envelope/key.ts"), false, "a .ts is not a private key");
});

test("safeResolve refuses traversal", (t) => {
  const dir = tmp(t);
  assert.equal(safeResolve(dir, "../../etc/passwd"), null);
  assert.equal(safeResolve(dir, "ok.ts"), null); // missing file fails closed
});

test("safeResolve returns the resolved path, so the caller reads what was checked", (t) => {
  const dir = tmp(t);
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "a.ts"), "export const x = 1\n");
  symlinkSync(join(dir, "src", "a.ts"), join(dir, "src", "link.ts"));

  assert.equal(safeResolve(dir, "src/a.ts"), join(realpathSync(dir), "src", "a.ts"));
  assert.equal(safeResolve(dir, "src/link.ts"), join(realpathSync(dir), "src", "a.ts"));
});

test("language is derived from the extension", () => {
  assert.equal(language("a.rb"), "ruby");
  assert.equal(language("a.rake"), "ruby");
  assert.equal(language("a.tsx"), "jsx");
  assert.equal(language("a.jsx"), "jsx");
  assert.equal(language("a.ts"), "js");
  assert.equal(language("a.mjs"), "js");
  assert.equal(language("a.cjs"), "js");
});

test("isSource takes what the two parsers can read, and nothing else", () => {
  for (const p of ["a.ts", "a.tsx", "a.js", "a.jsx", "a.mjs", "a.cjs", "a.rb", "a.rake"]) {
    assert.equal(isSource(p), true, p);
  }
  // TypeScript's module extensions. oxc reads both today, `import = require`
  // included, and the corpus held 346 of them with nothing counting any.
  for (const p of ["a.mts", "a.cts", "src/deep/b.mts"]) {
    assert.equal(isSource(p), true, p);
  }
  // Ruby whose filename does not say so. prism reads all of these with zero
  // errors, and they are the files least likely to be edited by someone who
  // remembers the habit in them.
  for (const p of ["Rakefile", "Gemfile", "config.ru", "a.gemspec", "app/views/x.json.jbuilder"]) {
    assert.equal(isSource(p), true, p);
  }
  for (const p of ["lib/Rakefile", "sub/Gemfile", "sub/config.ru"]) {
    assert.equal(isSource(p), true, `${p} is the same file one directory down`);
  }
  for (const p of ["a.md", "a.json", "a.ts.snap", "Gemfile.lock", "Rakefile.md", "config.ruby"]) {
    assert.equal(isSource(p), false, p);
  }
  // Sorbet signatures describe types, not what anyone wrote. 318 in the corpus,
  // and a claim counted over them speaks for no code.
  assert.equal(isSource("a.rbi"), false, "a.rbi");
});

test("the filename that carries no extension still names its language", () => {
  for (const p of ["Rakefile", "Gemfile", "config.ru", "a.gemspec", "app/views/x.json.jbuilder"]) {
    assert.equal(language(p), "ruby", p);
  }
  assert.equal(language("a.mts"), "js");
  assert.equal(language("a.cts"), "js");
});

// --- areas ---

test("no generated glob ends in a bare /**", () => {
  const areas = discover(fakeFiles(
    Array.from({ length: 6 }, (_, i) => `app/services/s${i}.rb`), "ruby"));

  assert.equal(areas.length, 1);
  for (const a of areas) for (const g of a.globs) assert.doesNotThrow(() => assertGlobSafe(g));
  assert.deepEqual(areas[0].globs.map((g) => areaLib.globText(g)), [
    "app/services/**/*.{gemspec,jbuilder,rake,rb}",
  ]);
  assert.throws(() => assertGlobSafe({ negated: false, dir: "app", tail: "**" }), /bare \/\*\*/);
});

/** Which files `globs` reach, read as Claude Code reads the rendered `paths` list. */
const matches = (globs, rel) => claudeCodeReaches(globs.map((g) => areaLib.globText(g)), rel);

test("an area's globs match the files it counted and no others", () => {
  // The bug: `lib/core/**/*` matched `lib/core/deep`, whose own area measured
  // the same dimension over its own files and was suppressed by a gate. The
  // ancestor's directive reached the directory that failed the gate.
  const files = fakeFiles([
    ...Array.from({ length: 5 }, (_, i) => `lib/core/c${i}.js`),
    ...Array.from({ length: 5 }, (_, i) => `lib/core/deep/d${i}.js`),
  ]);
  const areas = discover(files);
  const byPath = new Map(areas.map((a) => [a.path, a]));

  assert.deepEqual([...byPath.keys()].sort(), ["lib/core", "lib/core/deep"]);
  for (const a of areas) {
    const mine = new Set(a.files.map((f) => f.rel));
    for (const f of files) {
      assert.equal(matches(a.globs, f.rel), mine.has(f.rel), `${a.path} vs ${f.rel}`);
    }
  }
});

test("an area's globs do not reach the fixture and generated files its counts left out", () => {
  // The excluded subtrees were not in the tree the cover was built from, so the
  // area read as holding its whole subtree and emitted one bare recursive glob:
  // 40 counted files, 67 reached.
  const files = fakeFiles([
    ...Array.from({ length: 8 }, (_, i) => `src/comp/c${i}.ts`),
    ...Array.from({ length: 8 }, (_, i) => `src/other/o${i}.ts`),
  ]);
  const uncounted = [
    ...fakeFiles(["src/comp/fixtures/F.ts", "src/comp/test_cases/a/Case.ts", "src/comp/Gen.ts", "src/comp/gen/G.ts"]),
    ...fakeFiles(["src/other/fixtures/deep/x.rb"], "ruby"),
  ];
  const areas = discover(files, { uncounted });

  assert.deepEqual(areas.map((a) => a.path), ["src/comp", "src/other"]);
  for (const a of areas) {
    const mine = new Set(a.files.map((f) => f.rel));
    for (const f of [...files, ...uncounted]) {
      assert.equal(matches(a.globs, f.rel), mine.has(f.rel), `${a.path} vs ${f.rel}`);
      assert.equal(areaLib.globsReach(a.globs, f.rel), mine.has(f.rel), `globsReach: ${a.path} vs ${f.rel}`);
    }
  }
  assert.deepEqual(
    areas[1].globs.map((g) => areaLib.globText(g)),
    ["src/other/**/*.{cjs,cts,js,mjs,mts,ts}"],
    "a left-out file in a language the glob cannot spell costs no pattern"
  );
});

test("a left-out file inside an area keeps its glob recursive, so a new subdirectory is still reached", () => {
  // Laid into the tree as foreign, one generated file made the area root read as
  // shared, and the one-level positive shape won the tie.
  const files = fakeFiles([
    ...Array.from({ length: 8 }, (_, i) => `src/comp/c${i}.ts`),
    ...Array.from({ length: 8 }, (_, i) => `src/other/o${i}.ts`),
  ]);
  for (const left of [["src/comp/Gen.ts"], ["src/comp/gen/G.ts"], ["src/comp/Gen.ts", "src/comp/gen/G.ts"]]) {
    const [comp] = discover(files, { uncounted: fakeFiles(left) });
    assert.equal(comp.path, "src/comp");
    assert.equal(areaLib.globText(comp.globs[0]), "src/comp/**/*.{cjs,cts,js,mjs,mts,ts}", left.join());
    assert.equal(matches(comp.globs, "src/comp/feature/New.ts"), true, left.join());
    assert.equal(areaLib.globsReach(comp.globs, "src/comp/feature/New.ts"), true, left.join());
    for (const rel of left) assert.equal(matches(comp.globs, rel), false, rel);
  }
});

test("an excluded directory repeated under many directories is cut out by its name, once", () => {
  // prisma keeps a `_fixture/` beside every functional test: cut out one
  // directory at a time, a 111-file area needed 106 patterns, and an area file
  // holds 40 lines.
  const tests = Array.from({ length: 20 }, (_, i) => `t/functional/case${i}`);
  const files = fakeFiles(tests.map((d) => `${d}/run.test.ts`));
  const uncounted = tests.flatMap((d) => [
    { rel: `${d}/_fixture/config.ts`, lang: "js", excludedAt: `${d}/_fixture` },
    { rel: `${d}/_fixture/generated/contract.d.ts`, lang: "js", excludedAt: `${d}/_fixture` },
  ]);
  const [a] = discover(files, { uncounted, minFiles: 3 });

  assert.deepEqual(a.globs.map((g) => areaLib.globText(g)), [
    "t/functional/**/*.{cjs,cts,js,mjs,mts,ts}",
    "!t/functional/**/_fixture/**/*.{cjs,cts,js,mjs,mts,ts}",
  ]);
  for (const f of [...files, ...uncounted]) {
    assert.equal(matches(a.globs, f.rel), !f.rel.includes("_fixture"), f.rel);
    assert.equal(areaLib.globsReach(a.globs, f.rel), !f.rel.includes("_fixture"), `globsReach: ${f.rel}`);
  }
});

test("a left-out file named only by its extension is cut out like any other", () => {
  const files = fakeFiles(Array.from({ length: 8 }, (_, i) => `src/comp/c${i}.ts`));
  const uncounted = [{ rel: "src/comp/gen/.ts", lang: "js" }];
  const [a] = discover(files, { uncounted, minFiles: 3 });

  for (const f of [...files, ...uncounted]) {
    assert.equal(matches(a.globs, f.rel), !f.rel.includes("gen/"), f.rel);
    assert.equal(areaLib.globsReach(a.globs, f.rel), !f.rel.includes("gen/"), `globsReach: ${f.rel}`);
  }
});

test("an excluded name that also names a counted directory is cut out by path instead", () => {
  // `build` is output only where no `src` sits above it, so the name alone
  // would cut `src/build/` out of the area that counted it.
  const files = fakeFiles([
    ...Array.from({ length: 6 }, (_, i) => `pkg/src/build/m${i}.ts`),
    ...Array.from({ length: 6 }, (_, i) => `pkg/src/s${i}.ts`),
  ]);
  const uncounted = [{ rel: "pkg/build/out.ts", lang: "js", excludedAt: "pkg/build" }];
  const areas = discover(files, { uncounted, minFiles: 3 });

  for (const a of areas) {
    const mine = new Set(a.files.map((f) => f.rel));
    for (const f of [...files, ...uncounted]) assert.equal(matches(a.globs, f.rel), mine.has(f.rel), `${a.path} vs ${f.rel}`);
  }
});

test("a left-out file whose name no pattern can spell is never written into one", () => {
  // `!src/comp/a,b.ts` reads as `!src/comp/a` and `b.ts`, which reaches every
  // `b.ts` in the repository. The recursive fallback over-reaches by one file.
  const files = fakeFiles(Array.from({ length: 8 }, (_, i) => `src/comp/c${i}.ts`));
  const areas = discover(files, { uncounted: fakeFiles(["src/comp/a,b.ts", "src/comp/fixtures/F.ts"]) });

  assert.deepEqual(areas[0].globs.map((g) => areaLib.globText(g)), ["src/comp/**/*.{cjs,cts,js,mjs,mts,ts}"]);
});

test("globsReach answers what the delivery channel would, over every glob shape", () => {
  // `check` reads this to decide whether the map ever handed this file's author
  // the sentence it is about to enforce. Held against the reference matcher
  // above rather than against itself: reading only the directory half said a
  // `.jsx` file in a `.js` area was delivered, and the check reported MUST-FIX
  // on a claim whose `paths` list cannot spell that extension.
  const layouts = [
    [
      ...Array.from({ length: 5 }, (_, i) => ({ rel: `lib/c${i}.js`, lang: "js" })),
      ...Array.from({ length: 5 }, (_, i) => ({ rel: `lib/deep/d${i}.js`, lang: "js" })),
    ],
    [
      ...Array.from({ length: 5 }, (_, i) => ({ rel: `lib/tasks/t${i}.rake`, lang: "ruby" })),
      { rel: "lib/tasks/Rakefile", lang: "ruby" },
    ],
    [
      ...Array.from({ length: 6 }, (_, i) => ({ rel: `src/c${i}.tsx`, lang: "jsx" })),
      ...Array.from({ length: 6 }, (_, i) => ({ rel: `src/util/u${i}.ts`, lang: "js" })),
    ],
    Array.from({ length: 5 }, (_, i) => ({ rel: `m${i}.mjs`, lang: "js" })),
  ];
  const probes = [
    "lib/c0.js", "lib/deep/d0.js", "lib/BadName.jsx", "lib/deep/x.jsx", "lib/tasks/Rakefile",
    "lib/tasks/t0.rake", "lib/tasks/sub/Rakefile", "src/c0.tsx", "src/util/u0.ts", "src/util/u0.tsx",
    "src/new/Late.tsx", "m0.mjs", "sub/m0.mjs", "README.md", "lib/deep/deeper/x.js",
    // The delivery channel folds case, so a file added in another case is delivered too.
    "LIB/c0.js", "lib/DEEP/d0.js", "lib/C0.JS", "lib/tasks/RAKEFILE", "SRC/Util/u0.ts",
    // A file named only by its extension is that language's, and `*.js` reaches it.
    "lib/.js", "lib/deep/.js", "src/util/.ts",
  ];

  for (const files of layouts) {
    for (const a of discover(files)) {
      for (const rel of probes) {
        assert.equal(areaLib.globsReach(a.globs, rel), matches(a.globs, rel), `${a.path} vs ${rel}`);
      }
    }
  }
});

test("a record written before the globs were stored reads as delivered", () => {
  // Which is what the check did before this existed, and the only honest answer
  // when the record does not say.
  assert.equal(areaLib.globsReach(undefined, "lib/x.js"), true);
  assert.equal(areaLib.globsReach([], "lib/x.js"), true);
});

test("an area's globs reach every shape it counted, extension or not", () => {
  // The rule #4 established: an area's paths matches the files its counts were
  // taken over. A brace of extensions cannot spell `Rakefile`, so admitting a
  // file with no extension has to widen the glob or the file is counted and
  // never delivered, which is the same defect arriving from the other side.
  const ruby = [
    ...Array.from({ length: 5 }, (_, i) => ({ rel: `lib/tasks/t${i}.rake`, lang: "ruby" })),
    { rel: "lib/tasks/Rakefile", lang: "ruby" },
    { rel: "lib/tasks/Gemfile", lang: "ruby" },
  ];
  const rubyAreas = discover(ruby);
  assert.equal(rubyAreas.length, 1);
  for (const f of ruby) assert.equal(matches(rubyAreas[0].globs, f.rel), true, f.rel);

  const js = [
    ...Array.from({ length: 5 }, (_, i) => ({ rel: `src/lib/m${i}.ts`, lang: "js" })),
    { rel: "src/lib/entry.mts", lang: "js" },
    { rel: "src/lib/legacy.cts", lang: "js" },
  ];
  const jsAreas = discover(js);
  assert.equal(jsAreas.length, 1);
  for (const f of js) assert.equal(matches(jsAreas[0].globs, f.rel), true, f.rel);

  for (const a of [...rubyAreas, ...jsAreas]) {
    for (const g of a.globs) assert.doesNotThrow(() => assertGlobSafe(g), g);
  }
});

test("an area holding its whole subtree still emits one recursive glob", () => {
  const areas = discover(fakeFiles([
    ...Array.from({ length: 5 }, (_, i) => `lib/core/c${i}.js`),
    ...Array.from({ length: 2 }, (_, i) => `lib/core/deep/d${i}.js`),
  ]));

  assert.equal(areas.length, 1);
  assert.deepEqual(areas[0].globs.map((g) => areaLib.globText(g)), [
    "lib/core/**/*.{cjs,cts,js,mjs,mts,ts}",
  ]);
});

test("an area with many owned directories and few foreign ones states the foreign ones", () => {
  // 20 directories the area holds, one that became its own area. Twenty
  // patterns to name what it owns, two to cut out what it does not.
  const files = fakeFiles([
    ...Array.from({ length: 20 }, (_, i) => `app/svc/d${i}/a.js`),
    ...Array.from({ length: 8 }, (_, i) => `app/svc/own/o${i}.js`),
  ]);
  const areas = discover(files, { minFiles: 3 });
  const parent = areas.find((a) => a.path === "app/svc");

  assert.ok(areas.some((a) => a.path === "app/svc/own"), "the deeper directory is its own area");
  assert.deepEqual(parent.globs.map((g) => areaLib.globText(g)), [
    "app/svc/**/*.{cjs,cts,js,mjs,mts,ts}",
    "!app/svc/own/**/*.{cjs,cts,js,mjs,mts,ts}",
  ]);
  assert.equal(matches(parent.globs, "app/svc/own/o1.js"), false);
  assert.equal(matches(parent.globs, "app/svc/d3/a.js"), true);
});

test("a negation never ends in a bare /**, which the matcher would strip", () => {
  const areas = discover(fakeFiles([
    ...Array.from({ length: 20 }, (_, i) => `app/svc/d${i}/a.js`),
    ...Array.from({ length: 8 }, (_, i) => `app/svc/own/o${i}.js`),
  ]), { minFiles: 3 });

  for (const a of areas) {
    for (const g of a.globs) assert.doesNotThrow(() => assertGlobSafe(g), g);
  }
});

test("a file no area holds receives no area's globs", () => {
  // `app/svc` clears the floor on its subtree, but its own remainder does not,
  // so those two files are uncovered. An ancestor glob used to deliver to them.
  const files = fakeFiles([
    ...Array.from({ length: 2 }, (_, i) => `app/svc/loose${i}.js`),
    ...Array.from({ length: 8 }, (_, i) => `app/svc/own/o${i}.js`),
  ]);
  const areas = discover(files, { minFiles: 3 });

  assert.deepEqual(areas.map((a) => a.path), ["app/svc/own"]);
  assert.equal(areas.orphaned.length, 2);
  for (const a of areas) assert.equal(matches(a.globs, "app/svc/loose0.js"), false);
});

test("an area the ceiling synthesized delivers to nothing it left uncovered", () => {
  // `capCount` creates a host area at a directory whose own bucket was already
  // orphaned, so the host holds files under that directory and none in it. A
  // recursive glob from there reaches the orphans, which is the nesting bug
  // arriving by a second route.
  const files = fakeFiles([
    "lib/loose0.js", "lib/loose1.js",
    ...Array.from({ length: 4 }, (_, i) => `lib/a/x${i}.js`),
    ...Array.from({ length: 4 }, (_, i) => `lib/b/y${i}.js`),
    ...Array.from({ length: 4 }, (_, i) => `src/c/z${i}.js`),
  ]);
  const areas = discover(files, { minFiles: 3, maxAreas: 2 });
  const host = areas.find((a) => a.path === "lib");

  assert.equal(host.fileCount, 8, "the host holds the two subdirectories and neither loose file");
  assert.deepEqual(areas.orphaned.map((f) => f.rel), ["lib/loose0.js", "lib/loose1.js"]);
  for (const f of areas.orphaned) {
    for (const a of areas) assert.equal(matches(a.globs, f.rel), false, `${a.path} <- ${f.rel}`);
  }
});

test("a directory below the floor folds into its parent", () => {
  const areas = discover(fakeFiles([
    ...Array.from({ length: 5 }, (_, i) => `src/lib/a${i}.ts`),
    ...Array.from({ length: 2 }, (_, i) => `src/lib/tiny/b${i}.ts`),
  ]));

  assert.equal(areas.length, 1);
  assert.equal(areas[0].path, "src/lib");
  assert.equal(areas[0].fileCount, 7, "the folded files must still be counted");
  assert.deepEqual(areas.orphaned, []);
});

test("a directory the old root table would have missed still becomes an area", () => {
  const areas = discover(fakeFiles(
    Array.from({ length: 8 }, (_, i) => `scripts/hooks/h${i}.mjs`)));

  assert.equal(areas.length, 1);
  assert.equal(areas[0].path, "scripts/hooks");
});

test("a parent left below the floor by its own subtree is uncovered, not an area", () => {
  const areas = discover(fakeFiles([
    ...Array.from({ length: 10 }, (_, i) => `app/big/a${i}.ts`),
    ...Array.from({ length: 2 }, (_, i) => `app/b${i}.ts`),
  ]));

  assert.deepEqual(areas.map((a) => a.path), ["app/big"]);
  assert.deepEqual(areas.orphaned.map((f) => f.rel).sort(), ["app/b0.ts", "app/b1.ts"]);
});

test("files at the repository root never form an area", () => {
  const areas = discover(fakeFiles(
    Array.from({ length: 9 }, (_, i) => `r${i}.ts`)));

  assert.deepEqual(areas.map((a) => a.path), []);
  assert.equal(areas.orphaned.length, 9, "a root glob would render every claim over every area");
});

const goFiles = (paths) => fakeFiles(paths, "go");
const rootGo = (n) => goFiles(Array.from({ length: n }, (_, i) => `g${i}.go`));

test("a package at the repository root is an area of the files directly there", () => {
  const files = [...rootGo(5), ...goFiles(Array.from({ length: 5 }, (_, i) => `binding/b${i}.go`))];
  const areas = discover(files, { minFiles: 5 });

  assert.deepEqual(areas.map((a) => [a.path, a.fileCount, a.langs]), [[".", 5, ["go"]], ["binding", 5, ["go"]]]);
  assert.equal(areas[0].id, areaId("."));
  assert.deepEqual(areas[0].files.map((f) => f.rel), ["g0.go", "g1.go", "g2.go", "g3.go", "g4.go"]);
  assert.deepEqual(areas.orphaned, []);
});

test("a root package under the floor is uncovered like any directory under it", () => {
  const areas = discover([...rootGo(4), ...goFiles(Array.from({ length: 5 }, (_, i) => `binding/b${i}.go`))], { minFiles: 5 });

  assert.deepEqual(areas.map((a) => a.path), ["binding"]);
  assert.deepEqual(areas.orphaned.map((f) => f.rel), ["g0.go", "g1.go", "g2.go", "g3.go"]);
});

test("the floor a root package clears is counted over its own language's files alone", () => {
  // Four of the nine root files are the package. The other five are whatever
  // a root collects, and they neither make the area nor join it.
  const others = fakeFiles(Array.from({ length: 5 }, (_, i) => `conf${i}.ts`));
  const under = discover([...rootGo(4), ...others], { minFiles: 5 });
  assert.deepEqual(under.map((a) => a.path), []);
  assert.equal(under.orphaned.length, 9);

  const over = discover([...rootGo(5), ...others], { minFiles: 5 });
  assert.deepEqual(over.map((a) => [a.path, a.fileCount, a.langs]), [[".", 5, ["go"]]]);
  assert.deepEqual(over.orphaned.map((f) => f.rel), others.map((f) => f.rel));
});

test("a root package takes no file from a directory below it", () => {
  // `tiny` and `deep/er` are under the floor and fold toward the root, where
  // they have nothing in common with the package and stay uncovered.
  const folded = goFiles(["tiny/t0.go", "tiny/t1.go", "deep/er/d0.go"]);
  const files = [...rootGo(6), ...folded, ...goFiles(Array.from({ length: 5 }, (_, i) => `render/r${i}.go`))];
  const areas = discover(files, { minFiles: 5 });

  assert.deepEqual(areas.map((a) => [a.path, a.fileCount]), [[".", 6], ["render", 5]]);
  assert.deepEqual(areas.orphaned.map((f) => f.rel).sort(), folded.map((f) => f.rel).sort());
  const root = areas[0];
  for (const f of files) assert.equal(matches(root.globs, f.rel), !f.rel.includes("/"), f.rel);
  for (const f of files) assert.equal(areaLib.globsReach(root.globs, f.rel), !f.rel.includes("/"), f.rel);
});

test("a repository of nothing but a root package still gets a pattern that stops at the root", () => {
  // One recursive pattern is the shorter cover of a subtree an area wholly
  // owns, and here it would hand the package's claims to every directory added later.
  const areas = discover(rootGo(8), { minFiles: 5 });

  assert.deepEqual(areas.map((a) => a.path), ["."]);
  assert.deepEqual(areas[0].globs, [{ negated: false, dir: "", tail: "*.go" }]);
  assert.deepEqual(areas[0].globs.map((g) => globText(g)), ["/*.go"]);
  assert.equal(matches(areas[0].globs, "g0.go"), true);
  assert.equal(matches(areas[0].globs, "later/x.go"), false);
});

test("the root package's pattern is anchored where Claude Code reads it", () => {
  // The reader's own rule: a pattern with no slash matches at every depth, and
  // one that starts with a slash matches from the root alone.
  assert.equal(claudeCodeReaches(["*.go"], "binding/x.go"), true);
  for (const [rel, reached] of [["gin.go", true], ["binding/x.go", false], ["a/b/c.go", false], ["gin.py", false]]) {
    assert.equal(claudeCodeReaches(["/*.go"], rel), reached, rel);
    assert.equal(matches([globEntry(".", ["go"], { recursive: false })], rel), reached, rel);
  }
  assert.equal(globText(globEntry(".", ["go"], { recursive: false })), "/*.go");
  assert.equal(globText(globEntry(".", ["go"])), "**/*.go", "a recursive pattern from the root needs no anchor");
  assert.equal(globText({ negated: true, dir: "", tail: "gen.go" }), "!/gen.go", "the negation marker stays in front");
  assert.equal(globText(globEntry("lib", ["go"], { recursive: false })), "lib/*.go");
});

test("a root package's pattern leaves out the root files its counts left out", () => {
  const uncounted = goFiles(["zz_generated.go", "binding/gen.go", "weird[1].go"]);
  const areas = discover([...rootGo(5), ...goFiles(Array.from({ length: 5 }, (_, i) => `binding/b${i}.go`))], { minFiles: 5, uncounted });
  const root = areas.find((a) => a.path === ".");

  // A name that is glob syntax cannot be cut out, and one file reached is less than every directory reached.
  assert.deepEqual(root.globs.map((g) => globText(g)), ["/*.go", "!/zz_generated.go"]);
  assert.equal(matches(root.globs, "zz_generated.go"), false);
  assert.equal(matches(root.globs, "g0.go"), true);
  assert.equal(matches(root.globs, "binding/gen.go"), false);
});

test("the ceiling never folds an area into the root package", () => {
  const files = [
    ...rootGo(9),
    ...["a", "b", "c"].flatMap((d) => goFiles(Array.from({ length: 5 }, (_, i) => `${d}/f${i}.go`))),
  ];
  const areas = discover(files, { minFiles: 5, maxAreas: 2 });

  assert.equal(areas.length, 2);
  assert.deepEqual(areas.find((a) => a.path === ".").files.map((f) => f.rel).filter((r) => r.includes("/")), []);
  assert.equal(areas.reduce((n, a) => n + a.fileCount, 0) + areas.orphaned.length, files.length);
});

test("a root package is discovered the same whatever order the files arrived in", () => {
  const files = [...rootGo(7), ...fakeFiles(["a.ts", "b.ts"]), ...goFiles(Array.from({ length: 6 }, (_, i) => `x/f${i}.go`))];
  const shape = (areas) => JSON.stringify([areas.map((a) => [a.path, a.files.map((f) => f.rel).sort(), a.globs]), areas.orphaned.map((f) => f.rel).sort()]);

  assert.equal(shape(discover([...files].reverse(), { minFiles: 5 })), shape(discover(files, { minFiles: 5 })));
  assert.deepEqual(discover(files, { minFiles: 5 }).map((a) => a.path), [".", "x"]);
});

test("an empty corpus discovers nothing and still carries an orphan list", () => {
  const areas = discover([]);

  assert.equal(areas.length, 0);
  assert.deepEqual(areas.orphaned, []);
});

test("folding small areas into one host grows with the files folded, not their square", () => {
  // Each fold copied the host's whole file list: 60,000 files under one host took 2.5 s.
  const tree = (dirs) => fakeFiles([
    ...Array.from({ length: 10 }, (_, i) => `src/top${i}.ts`),
    ...Array.from({ length: dirs }, (_, d) => Array.from({ length: 10 }, (_, i) => `src/d${d}/f${i}.ts`)).flat(),
  ]);
  const folded = discover(tree(1000), { minFiles: 5, maxAreas: 50 });
  const host = folded.find((a) => a.path === "src");
  assert.equal(host.fileCount, 10 + 10 * 951, "the control: the folds land on one host");
  // The host's own files, then each folded area's in the order the fold took them.
  assert.deepEqual(host.files.slice(9, 12).map((f) => f.rel), ["src/top9.ts", "src/d0/f0.ts", "src/d0/f1.ts"]);

  const ratio = doublingRatio((dirs) => { const files = tree(dirs); return () => discover(files, { minFiles: 5, maxAreas: 50 }); }, 1000);
  assert.ok(ratio < LINEAR, `twice the folded areas took ${ratio.toFixed(2)} times as long`);
});

test("the area cap holds and folding loses no file", () => {
  const minFiles = 5;
  const maxAreas = 120;
  const dirs = maxAreas + 2;
  const paths = [
    ...Array.from({ length: 6 }, (_, i) => `src/top${i}.ts`),
    ...Array.from({ length: dirs }, (_, d) =>
      Array.from({ length: minFiles }, (_, i) => `src/d${d}/f${i}.ts`)).flat(),
  ];
  const areas = discover(fakeFiles(paths), { minFiles, maxAreas });

  assert.equal(areas.length, maxAreas);
  const kept = areas.reduce((n, a) => n + a.fileCount, 0);
  assert.equal(kept + areas.orphaned.length, paths.length, "every file is in an area or uncovered");
  for (const a of areas) assert.equal(a.fileCount, a.files.length);
});

test("directories with no area above them fold into their parent, not into nothing", () => {
  // A directory holding only subdirectories is never itself an area, so the
  // walk to a host used to reach the repository root and drop the files. On a
  // 100,000-file repository that orphaned 76,000 of them; the parent directory
  // is a real scope and folding into it is what covers a large tree.
  const minFiles = 5;
  const maxAreas = 120;
  const dirs = maxAreas + 40;
  const paths = Array.from({ length: dirs }, (_, d) =>
    Array.from({ length: minFiles }, (_, i) => `src/mod${d}/f${i}.ts`)).flat();

  const areas = discover(fakeFiles(paths), { minFiles, maxAreas });

  assert.deepEqual(areas.orphaned, [], "nothing sits at the root with a home one level up");
  assert.ok(areas.length <= maxAreas, `${areas.length} areas exceeds the ceiling`);
  assert.equal(
    areas.reduce((n, a) => n + a.fileCount, 0),
    paths.length,
    "every file is still counted exactly once"
  );
  assert.ok(areas.some((a) => a.path === "src"), "the created host is the real parent directory");
});

test("a host the ceiling creates is folded in size order, not after every larger area", () => {
  // Measured before the fix: the three-file host `x/y` was appended to the end
  // of the queue, so `m` with ten files was folded to nothing first and the
  // map kept a three-file area while ten files went uncovered.
  const paths = [
    ...Array.from({ length: 3 }, (_, i) => `x/y/v/f${i}.ts`),
    ...Array.from({ length: 10 }, (_, i) => `m/f${i}.ts`),
    ...Array.from({ length: 20 }, (_, i) => `n/f${i}.ts`),
    ...Array.from({ length: 30 }, (_, i) => `o/f${i}.ts`),
  ];
  const areas = discover(fakeFiles(paths), { minFiles: 3, maxAreas: 3 });

  assert.deepEqual(areas.map((a) => a.path), ["m", "n", "o"]);
  assert.equal(areas.orphaned.length, 3, "the smallest files are the ones left uncovered");
});

test("a host that grows by a fold waits its turn at its new size", () => {
  // `a` absorbs `a/b` and holds seven files, more than `c`, so `c` is the next
  // fold. Kept at the place its four files had earned, `a` was folded next and
  // all seven went uncovered where six had to.
  const paths = [
    ...Array.from({ length: 3 }, (_, i) => `a/b/f${i}.ts`),
    ...Array.from({ length: 4 }, (_, i) => `a/f${i}.ts`),
    ...Array.from({ length: 6 }, (_, i) => `c/f${i}.ts`),
    ...Array.from({ length: 7 }, (_, i) => `d/f${i}.ts`),
    ...Array.from({ length: 50 }, (_, i) => `e/f${i}.ts`),
  ];
  const areas = discover(fakeFiles(paths), { minFiles: 3, maxAreas: 3 });

  assert.deepEqual(areas.map((a) => [a.path, a.fileCount]), [["a", 7], ["d", 7], ["e", 50]]);
  assert.equal(areas.orphaned.length, 6);
});

const filesIn = (dir, n, lang = "js") => fakeFiles(Array.from({ length: n }, (_, i) => `${dir}/f${i}.${lang === "rust" ? "rs" : "ts"}`), lang);
const rustOnly = (a) => a.langs.every((l) => l === "rust");
const counted = (areas, countsNothing) => areas.filter((a) => !countsNothing(a)).length;

test("an area that counts nothing gives its place under the ceiling back to a folded one", () => {
  // Five three-file areas and a crate that states nothing, under a ceiling of five:
  // the crate is the largest, so a three-file area folded away for a place the
  // crate then left empty.
  const files = [...["a", "b", "c", "d", "e"].flatMap((d) => filesIn(d, 3)), ...filesIn("crate", 20, "rust")];

  const without = discover(files, { minFiles: 3, maxAreas: 5 });
  assert.equal(counted(without, rustOnly), 4, "the fold alone leaves a place empty");

  const areas = discover(files, { minFiles: 3, maxAreas: 5, countsNothing: rustOnly });
  assert.deepEqual(areas.map((a) => a.path), ["a", "b", "c", "crate", "d", "e"]);
  assert.deepEqual(areas.orphaned, [], "no area is folded for the crate");
});

test("places go back to the largest folded areas first, in the order the fold ranks them", () => {
  const files = [
    ...filesIn("a", 3), ...filesIn("b", 4), ...filesIn("c", 5), ...filesIn("d", 6), ...filesIn("e", 7),
    ...filesIn("r", 20, "rust"),
  ];
  const areas = discover(files, { minFiles: 3, maxAreas: 3, countsNothing: rustOnly });

  assert.deepEqual(areas.map((a) => a.path), ["c", "d", "e", "r"]);
  assert.deepEqual(areas.orphaned.map((f) => f.rel).sort(), [...filesIn("a", 3), ...filesIn("b", 4)].map((f) => f.rel).sort());
});

test("an area given back that counts nothing gives its own place back too", () => {
  const files = [...filesIn("a", 3), ...filesIn("b", 4, "rust"), ...filesIn("c", 5), ...filesIn("d", 6), ...filesIn("r", 20, "rust")];
  const areas = discover(files, { minFiles: 3, maxAreas: 3, countsNothing: rustOnly });

  assert.deepEqual(areas.map((a) => a.path), ["a", "b", "c", "d", "r"]);
  assert.equal(counted(areas, rustOnly), 3);
});

/**
 * discover run in a worker, so a give-back that never settles fails at the
 * deadline: a test's own timeout cannot interrupt a synchronous loop.
 * `countsNothing` crosses as its source, so it may name nothing outside itself.
 */
async function discoverWithin(files, { countsNothing, ...options }, ms = 10_000) {
  const lib = new URL("../plugins/anatomiya/lib/areas.mjs", import.meta.url).href;
  const worker = new Worker(
    `const { parentPort, workerData: w } = require("node:worker_threads");
    import(w.lib).then(({ discover }) => {
      const areas = discover(w.files, { ...w.options, countsNothing: eval(w.countsNothing) });
      parentPort.postMessage({ areas: [...areas], ceiling: areas.ceiling, orphaned: areas.orphaned });
    });`,
    { eval: true, workerData: { lib, files, options, countsNothing: String(countsNothing) } }
  );
  let timer;
  try {
    const out = await Promise.race([
      new Promise((resolve, reject) => worker.once("message", resolve).once("error", reject)),
      new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`the give-back did not settle in ${ms} ms`)), ms))),
    ]);
    return Object.assign(out.areas, { ceiling: out.ceiling, orphaned: out.orphaned });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

test("giving places back stops at twice the ceiling, the most a pin of the corpus may name", async () => {
  const files = [...filesIn("a", 3), ...[10, 11, 12, 13, 14].flatMap((n, i) => filesIn(`r${i}`, n, "rust"))];
  const areas = await discoverWithin(files, { minFiles: 3, maxAreas: 2, countsNothing: rustOnly });

  assert.deepEqual(areas.map((a) => a.path), ["r1", "r2", "r3", "r4"]);
  assert.equal(areas.ceiling, 4);
  assert.deepEqual(areas.orphaned.map((f) => f.rel).sort(), [...filesIn("a", 3), ...filesIn("r0", 10, "rust")].map((f) => f.rel).sort());
});

test("every area comes back when those counting nothing leave room for all of them", async () => {
  const files = [...filesIn("a", 3), ...filesIn("r", 10, "rust"), ...filesIn("s", 20, "rust")];
  const areas = await discoverWithin(files, { minFiles: 3, maxAreas: 2, countsNothing: rustOnly });

  assert.deepEqual(areas.map((a) => a.path), ["a", "r", "s"]);
  assert.deepEqual(areas.orphaned, []);
});

test("giving places back never holds more counted areas than the ceiling, whatever order the files came in", () => {
  // A predicate no real reduce would answer, where a smaller area can count what
  // a larger one did not, so a give-back can overshoot and has to step down.
  let seed = 7;
  const rand = (n) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
  const odd = (a) => createHash("sha1").update(`${a.path}:${a.fileCount}`).digest()[0] % 3 === 0;
  const shape = (areas) => JSON.stringify([areas.map((a) => [a.path, a.files.map((f) => f.rel).sort()]), areas.orphaned.map((f) => f.rel).sort()]);
  // Two rounds where giving back overshoots and steps down: areas and counted areas it settles on.
  const settled = { 12: [5, 4], 28: [8, 5] };
  for (let round = 0; round < 40; round++) {
    const files = [];
    for (let d = 0; d < 30; d++) {
      const dir = ["p", "q", `p/s${rand(4)}`, `q/t${rand(3)}/u`][rand(4)] + `/d${d}`;
      files.push(...fakeFiles(Array.from({ length: 3 + rand(9) }, (_, i) => `${dir}/f${i}.ts`)));
    }
    const maxAreas = 4 + rand(10);
    const areas = discover(files, { minFiles: 3, maxAreas, countsNothing: odd });

    assert.ok(counted(areas, odd) <= maxAreas, `round ${round}: ${counted(areas, odd)} counted over ${maxAreas}`);
    if (settled[round]) assert.deepEqual([areas.length, counted(areas, odd)], settled[round], `round ${round}`);
    assert.equal(areas.reduce((n, a) => n + a.fileCount, 0) + areas.orphaned.length, files.length, `round ${round}`);
    const shuffled = [...files];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = rand(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    assert.equal(shape(discover(shuffled, { minFiles: 3, maxAreas, countsNothing: odd })), shape(areas), `round ${round}`);
  }
});

test("a file whose only home would be the repository root is uncovered, not bucketed", () => {
  // The rule the fold above must not break: a root area is everything that
  // failed to find a home, and a claim over it describes no code anyone owns.
  const minFiles = 5;
  const maxAreas = 120;
  const paths = [
    ...Array.from({ length: maxAreas + 2 }, (_, d) =>
      Array.from({ length: minFiles }, (_, i) => `top${d}/f${i}.ts`)).flat(),
  ];

  const areas = discover(fakeFiles(paths), { minFiles, maxAreas });

  assert.ok(!areas.some((a) => a.path === "."), "no root bucket");
  assert.equal(
    areas.reduce((n, a) => n + a.fileCount, 0) + areas.orphaned.length,
    paths.length,
    "every file is in an area or reported uncovered"
  );
});

test("the area floor rises with the corpus, stops at eight, and never falls below three", () => {
  // A fixed 5 gives a measured 2,468-file repository 209 areas of median 7
  // files and 1.61 stated claims for the file being edited, against 127 areas
  // of median 11 and 1.81 at a floor of 8. A fixed 8 leaves a 12-file
  // repository with no area at all and every one of its files uncovered.
  assert.deepEqual(
    [12, 15, 224, 467, 2024, 2025, 2468, 5477, 100000].map((n) => areaLib.areaFloor(n)),
    [3, 3, 3, 4, 7, 8, 8, 8, 8]
  );
});

test("the area ceiling never binds before the size floor", () => {
  // The ceiling is a budget backstop reading "the average area holds at least
  // 16 files", not a size rule. Where it binds first, "fold the smallest until
  // the count fits" replaces the floor: measured cost of the fixed 120 at the
  // same floor is 194 stated claims against 220 on the TypeScript repository
  // and 60 against 81 on the Ruby one.
  assert.equal(areaLib.areaCeiling(467), 120);
  assert.equal(areaLib.areaCeiling(2468), 155);
  assert.equal(areaLib.areaCeiling(5477), 343);
  assert.equal(areaLib.areaCeiling(100000), 500);

  const dirs = 120;
  const paths = Array.from({ length: dirs }, (_, d) =>
    Array.from({ length: 20 }, (_, i) => `src/mod${d}/f${i}.ts`)).flat();
  const found = discover(fakeFiles(paths));

  assert.ok(dirs < areaLib.areaCeiling(paths.length), "the corpus must be under its own ceiling");
  assert.equal(found.length, dirs);
  assert.deepEqual(found.orphaned, []);
  assert.ok(found.every((a) => a.path.startsWith("src/mod")), "no area was folded into a host");
});

test("the area layout is taken from the pin, so a corpus crossing a floor boundary keeps its areas", () => {
  // The floor is a step function with boundaries at 441, 729, 1089, 1521 and
  // 2025 files, so one added file re-partitions the repository, changing area
  // ids and the filenames under .claude/rules. Re-scanning against a layout the
  // pin did not know suppressed 914 of 1,677 measured slots as
  // population-change and dropped stated claims from 277 to 143.
  assert.equal(areaLib.areaFloor(2024), 7);
  assert.equal(areaLib.areaFloor(2025), 8);

  const paths = [
    ...Array.from({ length: 2018 }, (_, i) => `src/big/f${i}.ts`),
    ...Array.from({ length: 7 }, (_, i) => `src/small/f${i}.ts`),
  ];

  const pinned = discover(fakeFiles(paths), { minFiles: areaLib.areaFloor(2024) });
  assert.deepEqual(pinned.map((a) => a.path).sort(), ["src/big", "src/small"]);

  const today = discover(fakeFiles(paths));
  assert.deepEqual(today.map((a) => a.path), ["src/big"],
    "today's own corpus size folds the seven-file directory away");
});

test("the area table holds only numbers something reads", () => {
  assert.deepEqual(AREA.floor, [3, 8]);
  assert.equal(AREA.floorDivisor, 6);
  assert.deepEqual(AREA.ceiling, [120, 500]);
  assert.equal(AREA.filesPerArea, 16);
  // Discovery splits at every directory that clears the floor, unconditionally,
  // so the rule this named was already the default and nothing ever read it. An
  // unused number in an exported table reads as a live rule and gets cited.
  assert.equal(AREA.splitAbove, undefined);
  assert.equal(AREA.minFiles, undefined, "the floor is a function of the corpus now");
  assert.equal(AREA.maxAreas, undefined, "the ceiling is a function of the corpus now");
});

test("area ids are stable hashes of the path", () => {
  assert.equal(areaId("app/services"), areaId("app/services"));
  assert.notEqual(areaId("app/services"), areaId("app/models"));
  assert.match(areaId("app/services"), /^[0-9a-f]{8}$/);
});

test("mixed languages produce a brace-expanded extension list", () => {
  assert.equal(glob("src", ["js", "jsx"]), "src/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}");
  assert.equal(glob("src", ["jsx"]), "src/**/*.{jsx,tsx}");
  assert.equal(glob(".", ["ruby"]), "**/*.{gemspec,jbuilder,rake,rb}");
});

test("a glob over no known language throws instead of matching nothing", () => {
  assert.throws(() => glob("src", ["astro"]), /no known extensions/);
  assert.throws(() => glob("src", []), /no known extensions/);
});

test("an area's globs spell, for a language read as text, only the extensions the repository's files wear", () => {
  const pathsOf = (files) => discover(files, { minFiles: 3 }).flatMap((a) => a.globs.map((g) => areaLib.globText(g)));
  // Shell owns twenty-one extensions, and an area with one script in it paid for every one.
  assert.deepEqual(pathsOf(fakeFiles(["bin/a.sh", "bin/b.sh", "bin/c.bash"], "shell")), ["bin/**/*.{bash,sh}"]);
  // One worn anywhere in the repository is spelled in every area of the language.
  const two = fakeFiles(["bin/a.sh", "bin/b.sh", "bin/c.sh", "ci/a.zsh", "ci/b.zsh", "ci/c.zsh"], "shell");
  assert.deepEqual(pathsOf(two).sort(), ["bin/**/*.{sh,zsh}", "ci/**/*.{sh,zsh}"]);
  // One only a file the corpus left out wears is not, so nothing has to cut that file back out.
  const beside = discover(fakeFiles(["bin/a.sh", "bin/b.sh", "bin/c.sh"], "shell"), { minFiles: 3, uncounted: [{ rel: "bin/gen.zsh", lang: "shell" }] });
  assert.deepEqual(beside.flatMap((a) => a.globs.map((g) => areaLib.globText(g))), ["bin/**/*.sh"]);
  // Where no file wears one, a directory of Makefiles, the pattern spells every one the language has.
  assert.deepEqual(pathsOf(fakeFiles(["mk/a/Makefile", "mk/b/Makefile", "mk/c/Makefile"], "makefile")), ["mk/**/*.{mak,make,makefile,mk,mkfile}", "mk/**/Makefile"]);
  // A language a parser reads keeps them all, so a first `.mts` still loads its area's file.
  assert.deepEqual(pathsOf(fakeFiles(["src/a.ts", "src/b.ts", "src/c.ts"])), ["src/**/*.{cjs,cts,js,mjs,mts,ts}"]);
});

test("the frameworks a repository uses are read from its own corpus", () => {
  // Measured across 19 Ruby repositories: app/models, db/migrate or
  // config/application.rb separates 14 Rails from 5 plain with no error. It has
  // to be the corpus and not `git ls-files`: rubocop's only app/models files
  // are three fixtures under spec/fixtures, which the corpus already drops, and
  // reading the raw list calls rubocop a Rails application.
  const rails = frameworksIn(fakeFiles(["app/models/user.rb", "lib/x.rb"], "ruby"));
  assert.deepEqual([...rails], ["rails"]);

  assert.deepEqual([...frameworksIn(fakeFiles(["db/migrate/1_x.rb"], "ruby"))], ["rails"]);
  assert.deepEqual([...frameworksIn(fakeFiles(["config/application.rb"], "ruby"))], ["rails"]);
  // An engine keeps the same shape one directory down, which is decidim, the
  // one repository config/application.rb alone gets wrong.
  assert.deepEqual([...frameworksIn(fakeFiles(["decidim-core/app/models/a.rb"], "ruby"))], ["rails"]);

  assert.deepEqual([...frameworksIn(fakeFiles(["lib/tool.rb", "spec/tool_spec.rb"], "ruby"))], []);
  assert.deepEqual([...frameworksIn(fakeFiles(["src/app.ts"], "js"))], [], "a JS repository has no Rails");
  assert.deepEqual([...frameworksIn([])], []);
});

test("the deepest area containing a path is the one whose claims it carries", () => {
  // Nested areas both contain the file, and only the deepest one measured it.
  // The rule lived twice, in the check's finding attribution and in the
  // baseline's drift count, so a fix to one left the other reporting drift
  // against an ancestor.
  const paths = ["app", "app/models", "lib"];

  assert.equal(areaLib.areaOwner("app/models/user.rb", paths), "app/models");
  assert.equal(areaLib.areaOwner("app/jobs/mail.rb", paths), "app");
  assert.equal(areaLib.areaOwner("bin/run.rb", paths), null);
});

test("a sibling sharing a name prefix does not own the path", () => {
  // "app/model" is a prefix of "app/models/user.rb" as a string and contains
  // none of it as a directory. Testing the prefix without the separator hands
  // the file to a directory it was never counted in.
  assert.equal(areaLib.areaOwner("app/models/user.rb", ["app/model"]), null);
});

test("the repository root owns the files directly in it and none below", () => {
  // "." is a prefix of no path. It is the package at the root, so it holds what
  // sits there, and a directory below it is another area's or nobody's.
  assert.equal(areaLib.areaOwner("lib/a.ts", [".", "lib"]), "lib");
  assert.equal(areaLib.areaOwner("a.ts", ["."]), ".");
  assert.equal(areaLib.areaOwner("a.ts", ["lib", "."]), ".");
  assert.equal(areaLib.areaOwner("tiny/a.go", [".", "lib"]), null, "an uncovered directory stays uncovered");
  assert.equal(areaLib.areaOwner("lib/deep/a.go", [".", "lib"]), "lib");
  assert.equal(areaLib.areaOwner("lib/a.go", ["."]), null);
});

test("an area carries its globs as structure, so nothing has to read the pattern back", () => {
  // The cover entries were built structured and flattened to strings, and the
  // renderer then recovered the halves with a regex it kept its own copy of.
  // One grammar, two modules, and the regex knew only the extension form: a
  // bare name from A12 fell through to the path encoder, which strips a leading
  // `**` as a markdown bullet and leaves `/Rakefile`.
  const areas = areaLib.discover(fakeFiles(
    Array.from({ length: 6 }, (_, i) => `app/services/s${i}.rb`), "ruby"));

  assert.deepEqual(areas[0].globs, [
    { negated: false, dir: "app/services", tail: "**/*.{gemspec,jbuilder,rake,rb}" },
  ]);
});

test("a bare name the extension brace cannot spell is its own entry, with its own tail", () => {
  // A12. The tail is what a renderer must not encode, and here it carries no
  // `*.` at all, which is the shape the regex missed.
  const files = [
    ...fakeFiles(Array.from({ length: 5 }, (_, i) => `lib/tasks/t${i}.rake`), "ruby"),
    ...fakeFiles(["lib/tasks/Rakefile"], "ruby"),
  ];

  const areas = areaLib.discover(files);

  assert.deepEqual(areas[0].globs.map((g) => g.tail).sort(), [
    "**/*.{gemspec,jbuilder,rake,rb}",
    "**/Rakefile",
  ]);
});

test("a directory whose name is glob syntax never becomes an area root", () => {
  // A path is repository-controlled (F4), and a directory may legally be called
  // `**`. Spelled into a pattern it stops naming that directory: as a glob it
  // over-reaches to the whole tree, and encoded it loses the leading `*` run to
  // the markdown bullet rule and matches nothing. Neither is deliverable, so
  // the files fold into an ancestor whose name can be spelled, where the
  // recursive tail still reaches them.
  const files = [
    ...fakeFiles(Array.from({ length: 4 }, (_, i) => `app/a${i}.ts`)),
    ...fakeFiles(Array.from({ length: 6 }, (_, i) => `app/**/s${i}.ts`)),
  ];

  const areas = areaLib.discover(files);

  assert.deepEqual(areas.map((a) => a.path), ["app"], "the glob-shaped directory hosts nothing");
  for (const g of areas[0].globs) assert.ok(!g.dir.includes("*"), `dir is spellable: ${g.dir}`);
  assert.equal(matches(areas[0].globs, "app/**/s0.ts"), true, "and its files are still covered");
});

test("no emitted pattern begins with a bare separator", () => {
  // What a lost leading `*` run leaves behind. It reads like a working absolute
  // path and matches nothing.
  const files = [
    ...fakeFiles(Array.from({ length: 4 }, (_, i) => `app/a${i}.ts`)),
    ...fakeFiles(Array.from({ length: 6 }, (_, i) => `app/**/s${i}.ts`)),
  ];

  for (const a of areaLib.discover(files)) {
    for (const g of a.globs) assert.ok(!areaLib.globText(g).replace(/^!/, "").startsWith("/"), areaLib.globText(g));
  }
});

test("no cover entry names a directory a pattern cannot spell", () => {
  // The fold keeps a glob-shaped directory from rooting an area, but an area
  // above it still has to describe the subtree it holds. Naming it there puts
  // the same unspellable segment into the pattern by the other route.
  const files = [
    ...fakeFiles(Array.from({ length: 4 }, (_, i) => `app/a${i}.ts`)),
    ...fakeFiles(Array.from({ length: 4 }, (_, i) => `app/**/s${i}.ts`)),
    ...fakeFiles(Array.from({ length: 8 }, (_, i) => `app/deep/d${i}.ts`)),
  ];

  const areas = areaLib.discover(files);

  for (const a of areas) {
    for (const g of a.globs) {
      assert.ok(!/[*?[\]{}!]/.test(g.dir), `${a.path} names an unspellable directory: ${g.dir}`);
    }
  }
  const app = areas.find((a) => a.path === "app");
  assert.equal(matches(app.globs, "app/**/s0.ts"), true, "and it still covers what it counted");
  assert.equal(matches(app.globs, "app/deep/d0.ts"), false, "without reaching the area below it");
});

test("area discovery does not depend on the order the files arrived in", () => {
  // A5: the overview must be byte-stable across scans of unchanged source, and
  // its listing is this order. `git ls-files` happens to answer sorted today,
  // which is not the same as the map not caring: a filter, a merge or a cache
  // that reorders the corpus would silently rewrite an always-loaded file.
  const files = [];
  for (const d of ["src/api", "src/web", "lib/http", "lib/util", "app/models"]) {
    for (let i = 0; i < 6; i++) files.push({ rel: `${d}/f${i}.ts`, abs: `/r/${d}/f${i}.ts`, lang: "js" });
  }

  const forward = discover(files).map((a) => a.path);
  const backward = discover([...files].reverse()).map((a) => a.path);

  assert.deepEqual(backward, forward);
  assert.deepEqual(forward, [...forward].sort(), "and the order is one a human can predict");
});

test("a yarn directory is vendor, wherever it sits", () => {
  // Measured: 14 files across the 35-repository corpus, every one a
  // machine-generated bundle, and the 2 MB releases sit at the parse timeout
  // boundary, flipping between crashed and rejected across runs, which moves
  // the always-loaded overview (A5).
  assert.equal(isExcludedDir(".yarn/releases/yarn-4.8.1.cjs"), true);
  assert.equal(isExcludedDir("workspaces/ui/.yarn/plugins/plugin-backstage.cjs"), true);
  assert.equal(isExcludedDir("src/yarn-utils/a.ts"), false, "a directory merely named yarn-ish stays");
});

// --- generated code ---

test("a file stamped with a generated-file marker does not enter the corpus", async (t) => {
  // babel's own runtime helpers carry no such marker and still are compiler
  // output (DECISIONS.md has the fuller story); prisma's do, word for word:
  // `// GENERATED FILE - DO NOT EDIT`, on an area of 24 files every one
  // stamped, mined and reported as a 3-author human convention.
  const dir = repo(t, (d, { git, write }) => {
    write("gen/a.ts", "// GENERATED FILE - DO NOT EDIT\nexport const a = 1\n");
    write("gen/b.ts", "export const b = 1\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["gen/b.ts"]);
  assert.equal(dropped.generated, 1);
});

test("the source an exclusion left out is listed, so a paths glob can cut it back out", async (t) => {
  // An area's glob is built over the counted files, so a fixture or generated
  // file inside its directory was reached by a pattern that never counted it.
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    write("src/fixtures/F.ts");
    write("src/g.ts", "// @generated\nexport const g = 1\n");
    write("src/fixtures/data.json", "{}\n");
    write("README.md", "# hi\n");
    write(".env.ts", "export const KEY = 1\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { uncounted } = await collect(dir);

  assert.deepEqual(uncounted.map((f) => f.rel).sort(), ["src/fixtures/F.ts", "src/g.ts"]);
  assert.ok(uncounted.every((f) => f.lang === "js"), "each carries the language a glob would spell it by");
  assert.deepEqual(
    Object.fromEntries(uncounted.map((f) => [f.rel, f.excludedAt ?? null])),
    { "src/fixtures/F.ts": "src/fixtures", "src/g.ts": null },
    "and the excluded directory it sits under, where one decided it"
  );
});

test("a source file whose extension or name is in another case is listed as left out", async (t) => {
  // Claude Code's matcher folds case, so an area's `*.rb` reaches `Legacy.RB`,
  // which the corpus does not count.
  const dir = repo(t, (d, { git, write }) => {
    write("app/a.rb", "class A\nend\n");
    write("app/Legacy.RB", "class Legacy\nend\n");
    write("app/RAKEFILE", "task :x\n");
    write("lib/Old.JS", "export const x = 1\n");
    write("lib/fixtures/F.TS", "export const f = 1\n");
    write("lib/notes.TXT", "hi\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files, uncounted } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["app/a.rb"]);
  assert.deepEqual(
    Object.fromEntries(uncounted.map((f) => [f.rel, [f.lang, f.excludedAt ?? null]])),
    {
      "app/Legacy.RB": ["ruby", null],
      "app/RAKEFILE": ["ruby", null],
      "lib/Old.JS": ["js", null],
      "lib/fixtures/F.TS": ["js", "lib/fixtures"],
    }
  );
});

test("every generated marker is read", async (t) => {
  // `DO NOT EDIT` alone was one of them and should never have been: it is an
  // ordinary operational warning, and a file carrying it was dropped from the
  // corpus with no trace anywhere in the map. It counts only beside a word
  // about generation, which is how every generator that stamps it writes it.
  const catch2 = ["", "//              Copyright Catch2 Authors", "// Distributed under the Boost Software License, Version 1.0.", "//   (See accompanying file LICENSE.txt or copy at", "//        https://www.boost.org/LICENSE_1_0.txt)", "", "// SPDX-License-Identifier: BSL-1.0", "", "//  Catch v3.16.1", "//  Generated: 2026-10-08 14:47:24.489083", "//  ---", "//  This file is an amalgamation of multiple different files."].join("\n");
  const heads = {
    "a.ts": "// @generated",
    "b.ts": "// GENERATED FILE - DO NOT EDIT",
    "c.ts": "// Code generated by protoc-gen-go.",
    "client.py": "# Code generated by Microsoft (R) Python Code Generator.",
    "catch_amalgamated.cpp": catch2,
    "catch.hpp": "/*\n *  Catch v2.13.10\n *  Generated: 2022-10-16 11:01:23.452308\n *  ----\n *  This file has been merged from multiple headers. Please don't edit it directly",
    "dump.sql": "--\n-- PostgreSQL database dump\n--",
    "mysql.sql": "-- MySQL dump 10.13  Distrib 8.0.36, for Linux (x86_64)",
    "maria.sql": "/*M!999999\\- enable the sandbox mode */\n-- MariaDB dump 10.19  Distrib 10.11.6-MariaDB, for Linux (x86_64)",
    "model.g.dart": "// GENERATED CODE - DO NOT MODIFY BY HAND",
    "api.mocks.dart": "// Mocks generated by Mockito 5.2.0 from annotations\n// in dio/test/api.dart.\n// Do not manually edit this file.",
    "registrant.cc": "//\n//  Generated file. Do not edit.\n//",
    "schema.go": "// Generated file, do not edit directly.",
    // The object of "do not edit" is this file, however it is said.
    "byhand.js": "// Generated by build.js. Please do not edit this by hand.",
    "manually.js": "// Auto-generated. Do not edit this manually.",
    "directly.js": "// This was generated from schema.yaml. Do not modify this directly.",
    "source.js": "// Do not edit this automatically generated source file.",
    "module.js": "// Generated by gen. Do not edit this module.",
    "wrapped.erl": "%% Automatically generated, do not edit\n%% Generated by gpb_compile version 4.21\n-module(a).",
    "wrapped.py": "# Automatically generated, do not edit\n# this file, but the schema it is written from.",
    "openapi.ts": "/* tslint:disable */\n/**\n * Petstore\n *\n * NOTE: This class is auto generated by OpenAPI Generator (https://openapi-generator.tech).\n * Do not edit the class manually.\n */",
    "openapi.py": '# coding: utf-8\n\n"""\n    Petstore\n\n    Generated by OpenAPI Generator (https://openapi-generator.tech)\n\n    Do not edit the class manually.\n"""',
    "Mappings.scala": "/*\n * DO NOT EDIT THE SCALA CODE IN THIS FILE, IT IS GENERATED.\n */",
    // The string a file opens with says what the file is, as a comment does.
    "copts.bzl": '"""GENERATED! DO NOT EDIT\n"""',
    "licensed.bzl": '# Copyright 2024\n"""Generated by gen.py. DO NOT EDIT."""\ndef f(x):\n    return x',
    "licensed.jl": '# Copyright 2024\n"""\nGenerated by gen.jl. DO NOT EDIT.\n"""\nmodule A\nend',
    "var_info.clj": '(ns lint.impl.var-info\n  "GENERATED, DO NOT EDIT."\n  {:no-doc true})',
    "tables.ex": 'defmodule App.Tables do\n  @moduledoc """\n  Generated by mix gen. DO NOT EDIT.\n  """\nend',
    "raw.ex": 'defmodule App.Raw do\n  @moduledoc ~S"""\n  Generated by mix gen. DO NOT EDIT.\n  """\nend',
    "RcppExports.R": "# Generated by using Rcpp::compileAttributes() -> do not edit by hand",
    "Strings.swift": "// swiftlint:disable all\n// Generated using SwiftGen — https://github.com/SwiftGen/SwiftGen",
    "parser.c": "/* A Bison parser, made by GNU Bison 3.8.2.  */",
    "lexer.c": '#line 2 "src/lexer.c"\n\n#define  YY_INT_ALIGNED short int\n\n/* A lexical scanner generated by flex */',
    "hash.c": "/* ANSI-C code produced by gperf version 3.1 */",
    "ext.c": "/* Generated by Cython 0.29.36 */",
    "x.grpc.pb.cc": "// Generated by the gRPC C++ plugin.\n// If you make any local change, they will be lost.",
    "wrap.cxx": "/* ----\n * This file was automatically generated by SWIG (https://www.swig.org).",
    "moc_x.cpp": "/****\n** Meta object code from reading C++ file 'x.h'",
  };

  const hand = { "d.ts": "export const d = 1\n" };
  assert.deepEqual(await countedOf(t, { ...Object.fromEntries(Object.entries(heads).map(([rel, head]) => [rel, `${head}\n`])), ...hand }), ["d.ts"]);
});

test("a head that only mentions a generator, or warns a caller, is somebody's own file", async (t) => {
  const heads = {
    // Docusaurus's import path, a compiler's prose, a module that calls a generator, and advice about a value beside a word about generation.
    "theme.js": "import siteConfig from '@generated/docusaurus.config';",
    "cimport.zig": "// The code generated by the compiler is read here.",
    "gen.sh": "# Runs the generator. Generated files are checked in; see README.",
    "LibRLP.sol": "// Holds generated proofs. Do NOT modify the `_data` directly.",
    "nextId.js": "// Unique id generator.\n// Please do not edit the alphabet: ids already in the database depend on it.",
    "alphabet.js": "// Unique id generator.\n// Please do not edit this alphabet: ids already in the database depend on it.",
    "stored.js": "// Unique id generator. Its alphabet is stored with each row, so please do not edit\n// the characters or their order.",
    "invoice.py": '"""Invoice number generator.\n\nDo not modify this function without talking to finance.\n"""',
    "ids.go": "// Package ids is a unique id generator.\n//\n// Do not modify this package without a migration.\npackage ids",
    "client.ts": "// Wraps the client generated by OpenAPI Generator, with retries.",
    "icons.mjs": "// Rebuilds the generated icon modules.\n// Do not edit those by hand: change the SVGs and run this script.",
    // An import alias, a macro of Julia's, and the credit people give an assistant.
    "user.ts": "import { useUser } from '@generated';\nimport type { User } from '@generated-types';",
    "dot.jl": "@generated function dot3(a, b)",
    "norm.jl": "@generated norm3(a) = :(a)",
    "deploy.sh": "# Code generated by GitHub Copilot with Claude Sonnet 4.6",
    // What a template and a generator kept by hand write into other files.
    "cache.lua": "return [[\n# DO NOT EDIT THIS FILE\n# It is auto-generated.\n]]",
    "make.sh": '#!/bin/sh\necho "// Code generated by make.sh. DO NOT EDIT." > out.go',
    "heredoc.sh": "#!/bin/sh\ncat > out.go <<EOF\n// Code generated by heredoc.sh. DO NOT EDIT.\nEOF",
    "print.lua": 'print "// Code generated by print.lua. DO NOT EDIT."',
    "puts.tcl": 'puts "// Code generated by puts.tcl. DO NOT EDIT."',
    "write.exs": 'IO.puts "// Code generated by write.exs. DO NOT EDIT."',
    "header.clj": '(ns build.header)\n(def header "// Code generated by build. DO NOT EDIT.")',
    "make.dart": "const header = \'\'\'\n// GENERATED CODE - DO NOT MODIFY BY HAND\n\'\'\';",
  };

  assert.deepEqual(await countedOf(t, Object.fromEntries(Object.entries(heads).map(([rel, head]) => [rel, `${head}\n`]))), Object.keys(heads).sort());
});

test("a warning not to edit is not a claim that a generator wrote it", async (t) => {
  // A hand-written file whose head carries an operational warning, or one that
  // documents the markers this very filter looks for. Both vanished entirely,
  // not merely from the evidence: `collect` drops before any accounting, so
  // nothing in the map said they existed. This tool's own `lib/corpus.mjs`
  // holds the literal phrase and stayed in the corpus only because the comment
  // above it happens to run past the head cap.
  const dir = repo(t, (d, { git, write }) => {
    write("a.ts", "// DO NOT EDIT without updating ops/runbook.md\nexport const a = 1\n");
    // A module that documents the markers, the way this filter's own source
    // does, with the mention below the header where a generator never stamps.
    write("b.ts", `${"//\n".repeat(12)}const M = /@generated|DO NOT EDIT/\nexport const b = M\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["a.ts", "b.ts"]);
  assert.equal(dropped.generated, 0);
});

test("a marker found only past the head of the file does not count", async (t) => {
  // The read is bounded rather than whole-file: a marker "in the first lines"
  // means the first lines, and a bound protects against a pathological
  // single-line bundle the same way the size cap protects the parser.
  const dir = repo(t, (d, { git, write }) => {
    write("a.ts", `${"x".repeat(5000)}\n// @generated\nexport const a = 1\n`);
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["a.ts"], "the marker sits past the head cap");
});

test("a generated directory contributes nothing while an identical hand-written one does", async (t) => {
  // The fixture-defence gates catch code that looks unusual; generated code
  // looks ordinary. Excluding the marked files one by one is what keeps a
  // wholly-generated directory from ever reaching a stated directive, with no
  // second rule about directories at all.
  const dir = repo(t, (d, { git, write }) => {
    for (let i = 0; i < 6; i++) {
      write(`lib/gen/f${i}.ts`, `// GENERATED FILE - DO NOT EDIT\nexport const f${i} = ${i}\n`);
      write(`lib/hand/f${i}.ts`, `export const f${i} = ${i}\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files } = await collect(dir);
  const rels = files.map((f) => f.rel);

  assert.deepEqual(rels.filter((r) => r.startsWith("lib/gen/")), []);
  assert.equal(rels.filter((r) => r.startsWith("lib/hand/")).length, 6);
});

test("a path .gitattributes marks linguist-generated is excluded with no marker in the file", async (t) => {
  // next.js vendors ~678 files of byte-for-byte @babel/runtime, carrying no
  // marker of its own: an unmodified copy of somebody else's published
  // package has no reason to say so.
  const dir = repo(t, (d, { git, write }) => {
    write(".gitattributes", "compiled/** linguist-generated\n");
    write("compiled/pkg/index.js", "export const x = 1\n");
    write("src/a.ts", "export const a = 1\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
});

test("gitattributes negation, an extension pattern and an unsupported shape are all handled", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write(".gitattributes", [
      "# a comment, and a blank line below",
      "",
      "generated/** linguist-generated",
      "generated/keep.ts -linguist-generated",
      "*.pb.ts linguist-generated",
      "*.txt text", // an unrelated attribute, never linguist-generated
      "libs/*/output/** linguist-generated", // a mid-path wildcard this reader does not expand
      // A character class, which git reads as matching `class1.ts`. Refusing
      // the pattern and escaping it into a literal look alike on every path
      // that holds no bracket, so the one that does is what tells them apart:
      // escaped, this would drop a file git's own rule never names.
      "class[1].ts linguist-generated",
    ].join("\n") + "\n");
    write("generated/drop.ts", "export const a = 1\n");
    write("generated/keep.ts", "export const b = 1\n");
    write("proto/thing.pb.ts", "export const c = 1\n");
    write("libs/foo/output/index.ts", "export const e = 1\n");
    write("class[1].ts", "export const f = 1\n");
    write("src/a.ts", "export const d = 1\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel).sort(), [
    "class[1].ts",
    "generated/keep.ts",
    "libs/foo/output/index.ts",
    "src/a.ts",
  ]);
});

test("a repository with no .gitattributes reads as having no generated declarations", async (t) => {
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const { files } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
});

test("areas list in code-unit order, so the host's locale cannot pick which ones the overview names", () => {
  // The overview names areas in this order until its budget runs out, and
  // `localeCompare` put `ä` before `B` under en_US and after `z` under sv_SE.
  const areas = discover(
    fakeFiles(["a", "B", "ä"].flatMap((d) => Array.from({ length: 6 }, (_, i) => `${d}/f${i}.js`))),
    { minFiles: 3 }
  );
  assert.deepEqual(areas.map((a) => a.path), ["B", "a", "ä"]);
});

test("a tracked path that is a fifo in the working tree is dropped, not handed to a parser", needsPosixSpecialFiles, async (t) => {
  // It has no source to read, the same as a tracked file that is gone. Handed
  // on, it held a parse worker until the watchdog fired and was then reported
  // as a file that crashed the parser.
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    write("src/b.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  rmSync(join(dir, "src/b.ts"));
  execFileSync("mkfifo", [join(dir, "src/b.ts")]);

  const { files, dropped } = await collect(dir);

  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
  assert.equal(dropped.escaped, 1);
});

test("a path git lists once per merge stage is one corpus entry", async (t) => {
  // During an unresolved merge `ls-files` prints a conflicted path once per
  // stage it holds, two or three times, and each line was counted: a scan run
  // mid-merge doubled or tripled every conflicted file's sites.
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts", "export const a = 1\n");
    write("src/b.ts", "export const b = 1\n");
    git("add", "-A");
    git("commit", "-qm", "base");
    git("checkout", "-qb", "side");
    write("src/a.ts", "export const a = 2\n");
    git("commit", "-qam", "side");
    git("checkout", "-q", "-");
    write("src/a.ts", "export const a = 3\n");
    git("commit", "-qam", "main");
    try {
      git("merge", "-q", "side");
    } catch {
      // The conflict is the point.
    }
  });
  const listed = execFileSync("git", ["ls-files", "-z"], { cwd: dir }).toString().split("\0");
  assert.ok(listed.filter((r) => r === "src/a.ts").length > 1, "the fixture holds an unmerged path");

  const { files } = await collect(dir);
  assert.deepEqual(files.map((f) => f.rel).sort(), ["src/a.ts", "src/b.ts"]);
});

/**
 * What `git check-attr` itself answers for each path, so the reader is judged
 * against git rather than against a restatement of git's rules.
 */
function gitSaysGenerated(dir, rels) {
  const out = execFileSync("git", ["check-attr", "-z", "linguist-generated", "--", ...rels], { cwd: dir }).toString();
  const f = out.split("\0");
  const said = new Map();
  for (let i = 0; i + 2 < f.length; i += 3) said.set(f[i], f[i + 2] === "set" || f[i + 2] === "true");
  return said;
}

test("gitattributes patterns anchor and float the way git's own matching does", async (t) => {
  // Measured against the reader before this: `/gen/**` matched nothing, since
  // no corpus path carries a leading slash, and `schema.ts` matched only the
  // root file, where git matches a slashless pattern at any depth.
  const rels = [
    "gen/a.ts",
    "src/gen/a.ts",
    "schema.ts",
    "src/db/schema.ts",
    "api/client.ts",
    "src/api/client.ts",
    "root.ts",
    "src/root.ts",
    "top.pb.ts",
    "top/x.pb.ts",
    "out/deep.ts",
    "out/nested/deep.ts",
    "src/a.ts",
  ];
  const dir = repo(t, (d, { git, write }) => {
    write(".gitattributes", [
      "/gen/** linguist-generated",
      "schema.ts linguist-generated",
      "api/client.ts linguist-generated",
      "/root.ts linguist-generated",
      "/*.pb.ts linguist-generated",
      // A bare directory name sets nothing on the files under it in git.
      "out linguist-generated",
    ].join("\n") + "\n");
    for (const rel of rels) write(rel, "export const x = 1\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });

  const said = gitSaysGenerated(dir, rels);
  const kept = new Set((await collect(dir)).files.map((f) => f.rel));
  for (const rel of rels) {
    assert.equal(!kept.has(rel), said.get(rel), `${rel}: git says generated is ${said.get(rel)}`);
  }
  // Not vacuous: git answers both ways over this table.
  assert.ok([...said.values()].includes(true) && [...said.values()].includes(false));
});

test("however a listed path sits on disk, it is read where the whole path resolves, or refused for what stands in its way", { ...needsSymlinks, ...needsPosixPaths }, async (t) => {
  // Its directory is resolved once a listing and only the file asked for itself, so every way
  // a directory or a file can be a link, be gone or be shut has to end where resolving the whole path does.
  if (process.getuid?.() === 0) return t.skip("root reads through any mode");
  const base = realpathSync(tmp(t));
  mkdirSync(join(base, "outside"));
  for (const name of ["o.ts", "c.ts"]) writeFileSync(join(base, "outside", name), "export const KEY = 'leak'\n");
  const read = ["src/a.ts", "src/é.ts", "src/深い/b.ts", "real/r.ts", "in/r.ts"];
  const escaped = ["src/to-file.ts", "src/to-outside.ts", "src/to-nothing.ts", "real/to-dir.ts", "out/c.ts"];
  const unreadable = ["gone/g.ts", "gone/deep/g.ts", "src/away.ts", "file.ts/under.ts", "locked/k.ts"];
  const dir = repo(t, (d, { git, write }) => {
    for (const rel of [...read, "out/c.ts", ...unreadable]) write(rel);
    symlinkSync("a.ts", join(d, "src", "to-file.ts"));
    symlinkSync(join(base, "outside", "o.ts"), join(d, "src", "to-outside.ts"));
    symlinkSync("nowhere.ts", join(d, "src", "to-nothing.ts"));
    symlinkSync("../src", join(d, "real", "to-dir.ts"));
    git("add", "-A");
    git("commit", "-qm", "init");
    // What the index still lists, moved on disk since.
    for (const rel of ["in", "out", "gone", "src/away.ts", "file.ts"]) rmSync(join(d, rel), { recursive: true });
    symlinkSync("real", join(d, "in"));
    symlinkSync(join(base, "outside"), join(d, "out"));
    write("file.ts");
  });
  const linked = join(base, "linked");
  symlinkSync(dir, linked);
  chmodSync(join(dir, "locked"), 0o000);

  try {
    for (const root of [dir, linked]) {
      const { files, dropped } = await collect(root);
      assert.deepEqual(files.map(({ rel, abs }) => [rel, abs]).sort(), read.map((rel) => [rel, realpathSync(join(dir, rel))]).sort());
      assert.deepEqual([dropped.escaped, dropped.unreadable], [escaped.length, unreadable.length]);

      const drop = await corpusDrop(root);
      for (const rel of read) assert.equal(drop(rel), null, rel);
      for (const rel of escaped) assert.equal(drop(rel), "escaped", rel);
      for (const rel of unreadable) assert.equal(drop(rel), "unreadable", rel);

      for (const rel of [...read, "src/to-file.ts"]) assert.equal(safeResolve(root, rel), realpathSync(join(dir, rel)), rel);
      for (const rel of ["src/to-outside.ts", "src/to-nothing.ts", "out/c.ts", ...unreadable]) assert.equal(safeResolve(root, rel), null, rel);
    }
  } finally {
    // Here rather than in an `after`: the fixture registers its own removal
    // first, and a directory nobody may read cannot be removed.
    chmodSync(join(dir, "locked"), 0o755);
  }
});

test("a file in a directory the scan cannot enter is counted as unreadable, not as escaped", needsPosixPaths, async (t) => {
  // Charged to `escaped` it vanished with no word said: that is the symlink
  // and fifo bucket, and nothing prints it.
  if (process.getuid?.() === 0) return t.skip("root reads through any mode");
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    write("locked/b.ts");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  chmodSync(join(dir, "locked"), 0o000);

  // Restored here rather than in an `after`: the fixture registers its own
  // removal first, and a directory nobody may read cannot be removed.
  let files, dropped;
  try {
    ({ files, dropped } = await collect(dir));
  } finally {
    chmodSync(join(dir, "locked"), 0o755);
  }
  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
  assert.equal(dropped.unreadable, 1);
  assert.equal(dropped.escaped, 0);
});

test("a tracked name that is not UTF-8 is counted as unreadable rather than vanishing", needsPosixPaths, async (t) => {
  // Decoded to U+FFFD the name no longer names the file on disk, so realpath
  // failed and it was charged as escaped and never mentioned.
  const dir = repo(t, (d, { git, write }) => {
    write("src/a.ts");
    const rel = Buffer.concat([Buffer.from("src/"), Buffer.from([0x66, 0xff, 0x2e, 0x74, 0x73])]);
    // APFS refuses the name with EILSEQ, so there the index alone holds it, as
    // a clone made on Linux would.
    try {
      writeFileSync(Buffer.concat([Buffer.from(d + "/"), rel]), "export const x = 1\n");
    } catch (e) {
      if (e.code !== "EILSEQ") throw e;
    }
    git("add", "-A");
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: d, input: "export const x = 1\n" }).toString().trim();
    const entry = Buffer.concat([Buffer.from(`100644 ${blob}\t`), rel, Buffer.from([0])]);
    execFileSync("git", ["update-index", "-z", "--index-info"], { cwd: d, input: entry });
    git("commit", "-qm", "init");
  });

  const { files, dropped } = await collect(dir);
  assert.deepEqual(files.map((f) => f.rel), ["src/a.ts"]);
  assert.equal(dropped.unreadable, 1);
  assert.equal(dropped.escaped, 0);
});
