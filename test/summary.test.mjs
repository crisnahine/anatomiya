import { test } from "node:test";
import assert from "node:assert/strict";

import { pinJson, pinLines, pinSummary, scanJson, scanLines, scanSummary, SUMMARY_SCHEMA } from "../plugins/anatomiya/lib/summary.mjs";
import { buildPin, pinDelta, PIN_PATH } from "../plugins/anatomiya/lib/baseline.mjs";
import { truncatedHistoryLine } from "../plugins/anatomiya/lib/render.mjs";
import { layoutSummary } from "../plugins/anatomiya/lib/render-layout.mjs";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { runScan } from "../plugins/anatomiya/lib/commands.mjs";
import { removeTree } from "./platform.mjs";

const RUNNING_SESSION = "a running session gets the new overview on its next prompt or tool call, and a new session, a compaction or /clear loads the whole map";
const UNPINNED =
  "no baseline pinned: claims are measured against the current tree, and no finding can exceed FIX. Inside Claude Code the plugin's background refresh pins one when this checkout sits on the tip of origin's default branch with nothing uncommitted, or `/anatomiya:pin` takes one by hand";

/** A summary with every count at rest, so a case names only what it changes. */
const summary = (o = {}) => ({
  files: 40,
  areas: 2,
  durationMs: 12,
  root: "/repo",
  untracked: 0,
  claims: { stated: 3, matchingDefault: 0, total: 9 },
  engines: null,
  layoutLine: null,
  baseline: { status: "unpinned", sha: null, drift: null, baseRef: null, countsOnly: true },
  truncated: false,
  orphaned: 0,
  barren: 0,
  unexamined: [],
  semantic: null,
  historyError: null,
  rules: { foreign: [], unknown: [], unreadable: [], listed: true, replaced: [] },
  removed: 0,
  wrote: 5,
  blind: [],
  dryRun: false,
  ...o,
});

test("a scan with nothing to report prints the head, the claims, the baseline and the write", () => {
  assert.deepEqual(scanLines(summary()), [
    "40 files, 2 areas, 12ms, root /repo",
    "3 of 9 claims stated, the rest print as counts",
    UNPINNED,
    "wrote 5 files",
    RUNNING_SESSION,
  ]);
});

test("the usage guide's sample run is the lines a scan prints for that run", () => {
  // A new user compares a first run with this block, and scan.md has the agent
  // report these lines. The block kept a baseline and an orphan line in
  // wording the CLI had stopped printing, and none of the engines, layout or
  // running-session lines it had started printing, and no gate read it. The
  // run's own facts go through the printer, so a wording change fails here
  // until the guide says it too. Measured: excalidraw at 438d898, first run.
  const readme = readFileSync(new URL("../docs/usage.md", import.meta.url), "utf8");
  const section = readme.slice(readme.indexOf("## What it prints"));
  const block = /```\r?\n([\s\S]*?)\r?\n```/.exec(section)[1].split(/\r?\n/);

  const areas = Array.from({ length: 38 }, (_, i) => ({
    imports: i < 14 ? ["x"] : [],
    reused: i < 21 ? ["y"] : [],
    called: i < 19 ? ["z"] : [],
  }));
  const layout = {
    roots: Array.from({ length: 7 }, () => ({})),
    more: { roots: 3 },
    tests: [
      { runner: "test files", root: "packages", files: 98, under: 96 },
      { runner: "vitest", root: "packages/excalidraw", files: 43, under: 35 },
    ],
  };
  const run = summary({
    files: 696,
    areas: 38,
    durationMs: 1225,
    root: "/Users/me/code/excalidraw",
    claims: { stated: 90, matchingDefault: 48, total: 700 },
    engines: { oxc: { version: "0.155.0" }, lexical: { version: "1" } },
    layoutLine: layoutSummary(layout, areas),
    orphaned: 17,
    wrote: 39,
  });

  assert.deepEqual(block, scanLines(run));
});

test("a map git shows as untracked is told what keeps it out of a commit, as one line and as a record", () => {
  const untrackedMap = { lines: [".claude/rules/anatomiya-*.md", ".claude/anatomiya/"], exclude: ".git/info/exclude" };
  assert.deepEqual(scanLines(summary({ untrackedMap })).slice(-2), [
    "git shows this map as untracked: to keep it out of your commits, add `.claude/rules/anatomiya-*.md`, `.claude/anatomiya/` to .git/info/exclude, each on a line of its own; a map that is committed is no longer refreshed",
    RUNNING_SESSION,
  ]);
  const hostile = { lines: ["ru\u001b[31mles/anatomiya-*.md"], exclude: "/a\nb/info/exclude" };
  const printed = JSON.stringify(JSON.parse(scanJson(summary({ untrackedMap: hostile }))).untrackedMap);
  assert.doesNotMatch(printed + scanLines(summary({ untrackedMap: hostile })).join(""), /\u001b|\\u001b|\\n|\n/, "a path is the repository's to name");
});

test("the counts on the summary read at one", () => {
  // Measured across a thirty-five repository corpus: seven scans printed
  // "1 files hold syntax the parser rejected". Every count here reaches a
  // person, and several are 1 on a real repository.
  const lines = scanLines(
    summary({ files: 1, areas: 1, untracked: 1, claims: { stated: 1, matchingDefault: 1, total: 1 }, wrote: 1 })
  ).join("\n");

  assert.doesNotMatch(lines, /\b1 (files|areas|claims|source files)\b/, `a count of one wearing a plural:\n${lines}`);
});

test("the untracked sentence reads at one and at many", () => {
  // Fixing the count and leaving the clause after it is the same defect one
  // word along. Nothing on the line has to agree with a number twice.
  const untrackedLine = (n) => scanLines(summary({ untracked: n }))[1];

  assert.equal(
    untrackedLine(1),
    "1 source file in the working tree is untracked. The corpus is tracked files only, so nothing there was counted"
  );
  assert.equal(
    untrackedLine(3),
    "3 source files in the working tree are untracked. The corpus is tracked files only, so nothing there was counted"
  );
});

test("claims that match the model default are counted apart on the same line", () => {
  assert.equal(
    scanLines(summary({ claims: { stated: 3, matchingDefault: 6, total: 9 } }))[1],
    "3 of 9 claims stated, 6 match the model default"
  );
});

test("the clause after the claims says what is left, at none, one and many", () => {
  // The rest is what neither stated nor matched the model default, the way scanSummary partitions the slots.
  const claimsLine = (stated, matchingDefault, total) => scanLines(summary({ claims: { stated, matchingDefault, total } }))[1];

  assert.equal(claimsLine(0, 0, 0), "0 of 0 claims stated");
  assert.equal(claimsLine(0, 0, 1), "0 of 1 claim stated, it prints as a count", "with nothing beside it there is no other");
  assert.equal(claimsLine(1, 0, 1), "1 of 1 claim stated");
  assert.equal(claimsLine(0, 0, 2), "0 of 2 claims stated, they print as counts", "nothing stated leaves no rest");
  assert.equal(claimsLine(0, 0, 9), "0 of 9 claims stated, they print as counts");
  assert.equal(claimsLine(1, 0, 3), "1 of 3 claims stated, the rest print as counts");
  assert.equal(claimsLine(1, 0, 2), "1 of 2 claims stated, the other prints as a count");
  assert.equal(claimsLine(0, 1, 1), "0 of 1 claim stated, 1 matches the model default");
  assert.equal(claimsLine(0, 1, 2), "0 of 2 claims stated, 1 matches the model default, the other prints as a count");
  assert.equal(claimsLine(1, 1, 2), "1 of 2 claims stated, 1 matches the model default");
});

test("the engines that answered print with their versions, right after the head", () => {
  // Which build produced these counts. A map is compared against the last one
  // far more often than it is read fresh, and a parser version moving under it
  // is the first thing to rule out.
  const lines = scanLines(summary({ engines: { oxc: { version: "0.144.0" }, prism: { version: "1.5.2" } } }));

  assert.equal(lines[1], "engines: oxc 0.144.0, prism 1.5.2");
});

test("an engine that answered no version is left off the line rather than printed as null", () => {
  const one = scanLines(summary({ engines: { oxc: { version: "0.144.0" }, prism: { version: null } } }));
  assert.equal(one[1], "engines: oxc 0.144.0");

  // Nothing answered at all, so there is no line: a scan of a repository with
  // no source in it has no engine to name.
  const none = scanLines(summary({ engines: { prism: { version: null } } }));
  assert.ok(!none.some((l) => l.startsWith("engines:")), none.join("\n"));
});

test("the layout line prints where there is one", () => {
  const line = "layout: 2 roots, 0 folded, tests: none; roster lines: 0 areas with imports, 0 with reuse, 0 with calls elsewhere";

  assert.equal(scanLines(summary({ layoutLine: line }))[2], line);
});

test("a truncated corpus says every directive is suppressed", () => {
  assert.ok(
    scanLines(summary({ truncated: true })).includes(
      "only part of the corpus was read, so every directive is suppressed and only counts print"
    )
  );
});

test("the two causes of an uncovered file are named apart", () => {
  // One folded number printed beside "N files crashed the parser" invited
  // exactly the reading the overview line was fixed to stop.
  const lines = scanLines(summary({ orphaned: 3, barren: 1 }));

  // Not "too few per directory": a file at the repository root or under a
  // directory no glob can spell is in no area too, and the count does not
  // say which.
  assert.ok(
    lines.includes(
      "3 files in no area: at the repository root, under the per-directory floor, or under a name no glob can spell"
    ),
    lines.join("\n")
  );
  assert.ok(lines.includes("1 file in a directory nothing was counted in"));
});

test("the unexamined lines are printed as the renderer worded them", () => {
  const lines = scanLines(summary({ unexamined: ["2 files crashed the parser", "1 file exceeded the size cap"] }));

  assert.ok(lines.includes("2 files crashed the parser"));
  assert.ok(lines.includes("1 file exceeded the size cap"));
});

test("tracked files the working tree would not hand over are counted aloud", () => {
  // A file under a directory the scan may not enter, or one whose name is not
  // UTF-8, used to be charged to the escaped bucket, which nothing prints.
  const s = scanSummary(
    result({ corpus: { files: 40, untracked: 0, truncated: false, dropped: { escaped: 3, unreadable: 2 } } }),
    plan()
  );
  assert.equal(s.unreadFiles, 2);
  assert.ok(scanLines(s).includes("2 files could not be read, so nothing in them was counted"));
  assert.ok(scanLines(summary({ unreadFiles: 1 })).includes("1 file could not be read, so nothing in it was counted"));
  assert.ok(!scanLines(summary()).some((l) => l.includes("could not be read")));
});

test("unread history is reported with the reason it could not be read", () => {
  assert.ok(
    scanLines(summary({ historyError: "git log failed" })).includes(
      "history could not be read, so every claim fails the author gate: git log failed"
    )
  );
});

test("a co-change walk git refused, or one that stopped at its cap, says why nothing ships together", () => {
  const walked = (cochange) => result({ layout: { roots: [], tests: [], more: { roots: 0, files: 0, floor: null }, principles: [], truncated: false, cochange } });
  const refused = scanSummary(walked({ error: "fatal: unrecognized argument: --diff-merges=first-parent", truncated: false, claims: [] }), plan());
  assert.ok(
    scanLines(refused).includes("what ships together could not be read, so no co-change claim was stated: fatal: unrecognized argument: --diff-merges=first-parent"),
    scanLines(refused).join("\n")
  );
  const capped = scanSummary(walked({ error: null, truncated: true, claims: [] }), plan());
  assert.ok(scanLines(capped).includes("what ships together stopped at the most pairs it counts, so no co-change claim was stated"));
  assert.ok(!scanLines(scanSummary(result(), plan())).some((l) => l.includes("ships together")), "a walk that ran says nothing");
});

test("the terminal says the history was a window, how big it was, and what it cost", () => {
  // The overview carries the claim alone, because it owes byte-stability and
  // both numbers move. This is the surface that may print them.
  // Built by the module that owns the sentence, and asked for here through it,
  // so a reworded claim moves both surfaces or fails this.
  const shallow = { commits: 503, oldest: "2026-01-22T00:43:30Z" };
  const lines = scanLines(summary({ historyTruncated: truncatedHistoryLine(shallow, 105), authorGated: 105 }));

  assert.ok(
    lines.includes(
      "history truncated: shallow clone, 503 commits since 2026-01-22, so author counts are a floor" +
        " and 105 claims print as counts on the author gate; `git fetch --unshallow` brings the rest, for the next scan"
    ),
    lines.join("\n")
  );

  const bare = scanLines(summary({ historyTruncated: truncatedHistoryLine({ commits: null, oldest: null }, 0) }));

  assert.ok(
    bare.includes("history truncated: shallow clone, so author counts are a floor; `git fetch --unshallow` brings the rest, for the next scan"),
    "a clone that could not say how much it holds, whose gate cost nothing, still says it is one"
  );
});

test("the terminal builds its own truncation line from what the scan read", () => {
  // Handed in ready-made, this passes with the scan never asking: the wire from
  // `result.authors.shallow` through `scanSummary` is the half that carries it.
  const s = scanSummary(
    result({ authors: { files: 9, error: null, repo: 1, shallow: { commits: 1, oldest: "2026-01-22T00:00:00Z" } } }),
    plan()
  );

  assert.equal(
    s.historyTruncated,
    "history truncated: shallow clone, 1 commit since 2026-01-22, so author counts are a floor; `git fetch --unshallow` brings the rest, for the next scan"
  );
  assert.equal(scanSummary(result(), plan()).historyTruncated, null, "and a whole clone says nothing");
});

test("the author-gate count is taken on the side the map prints", () => {
  // A slot shown on its counter side prints the counter's gate, so counting the
  // claim side's gate says fewer claims went to counts than the map shows.
  const flipped = {
    key: "function_style",
    claim: "module-level functions are declared with function",
    counterClaim: "module-level functions are assigned to variables",
    candidates: 40,
    conforming: 0,
    directive: false,
    states: null,
    gate: "ratio",
    counterGate: "authors",
  };
  const unflipped = { ...flipped, conforming: 40, gate: "evidence", counterGate: "authors" };
  const s = scanSummary(
    result({
      areas: [{ path: "src", dimensions: [flipped, unflipped] }],
      authors: { files: 9, error: null, repo: 1, shallow: { commits: 1, oldest: "2026-09-30T00:00:00Z" } },
    }),
    plan()
  );

  assert.equal(s.authorGated, 1);
  assert.ok(s.historyTruncated.includes(" and 1 claim prints as counts on the author gate; "), s.historyTruncated);
});

test("a history that could not be read at all says that, and not that it was a window", () => {
  // The shallow probe is a `rev-parse` and answers even where the log failed,
  // so both were true at once: the terminal said the gate held claims to counts
  // and then named a gate no slot was on, because they had all failed the
  // earlier one.
  const s = scanSummary(
    result({ authors: { files: 0, error: "git log failed", repo: null, shallow: { commits: 1, oldest: null } } }),
    plan()
  );

  assert.equal(s.historyTruncated, null);
  assert.ok(scanLines(s).some((l) => l.startsWith("history could not be read")));
  assert.ok(!scanLines(s).some((l) => l.startsWith("history truncated")));
});

test("a rule file this tool did not write is named, not counted", () => {
  const lines = scanLines(summary({ rules: { ...summary().rules, foreign: ["house-style.md"] } }));

  assert.ok(lines.includes('"house-style.md" in .claude/rules/ was not written by this tool'));
});

test("a rule file listing is bounded and counts what it did not name", () => {
  const names = Array.from({ length: 22 }, (_, i) => `f${i}.md`);

  const lines = scanLines(summary({ rules: { ...summary().rules, foreign: names } }));

  assert.equal(lines.filter((l) => l.includes("was not written by this tool")).length, 20);
  // The tail counts files, so its verb is theirs: "2 more file(s) ... that was"
  // gave one line two numbers.
  assert.ok(lines.includes("and 2 more files in .claude/rules/ that were not written by this tool"), lines.join("\n"));
});

test("the tail of every rule file listing agrees with its count", () => {
  const names = (n) => Array.from({ length: n }, (_, i) => `f${i}.md`);
  const tail = (rules, n) => scanLines(summary({ rules: { ...summary().rules, ...rules } })).find((l) => l.startsWith("and "));

  assert.equal(tail({ foreign: names(21) }), "and 1 more file in .claude/rules/ that was not written by this tool");
  assert.equal(
    tail({ unknown: names(22) }),
    "and 2 more files in .claude/rules/ that carry our frontmatter but no map names them, so they were left alone"
  );
  assert.equal(
    tail({ unreadable: names(22) }),
    "and 2 more files in .claude/rules/ that could not be read, so whose they are was not established"
  );
  assert.equal(
    tail({ replaced: names(22) }),
    "and 2 more files in .claude/rules/ that held a name this scan writes, so they were replaced"
  );
});

test("temporary files an earlier run left are counted apart from the area files that went", () => {
  const one = scanSummary(result(), plan({ staged: ["anatomiya-overview.md.tmp-1-0123456789abcdef"] }));
  assert.equal(one.stagedRemoved, 1);
  assert.equal(one.removed, 0);
  assert.ok(scanLines(one).includes("1 temporary file an earlier run left in .claude/rules was removed"), scanLines(one).join("\n"));
  const many = scanSummary(result(), plan({ staged: ["a", "b"], remove: ["anatomiya-area-1.md"] }), { dryRun: true });
  assert.ok(scanLines(many).includes("2 temporary files an earlier run left in .claude/rules would be removed"));
  assert.ok(scanLines(many).includes("1 area file would be removed: its area is gone or states nothing"));
  assert.ok(scanLines({ ...many, dryRun: false }).includes("2 temporary files an earlier run left in .claude/rules were removed"));
  // None left, none said, and the record has no key for it.
  assert.equal("stagedRemoved" in scanSummary(result(), plan()), false);
  assert.equal("stagedRemoved" in scanSummary(result(), plan({ staged: [] })), false);
});

test("a record past the bound is said once per file, in the tense of the run, and absent where there is none", () => {
  const oversized = [{ at: ".claude/anatomiya/layout.json", size: 73400320 }];
  const dry = scanSummary(result(), plan({ oversized }), { dryRun: true });
  assert.ok(scanLines(dry).includes(`".claude/anatomiya/layout.json" is 73400320 bytes, past the 64 MiB any command reads of a record, so it would be replaced without being read`), scanLines(dry).join("\n"));
  assert.deepEqual(JSON.parse(scanJson(dry)).oversized, oversized);
  assert.equal("oversized" in scanSummary(result(), plan({ oversized: [] })), false);
  assert.equal("oversized" in JSON.parse(scanJson(scanSummary(result(), plan()))), false);
});

test("temporary files left in the store are counted apart from the ones left beside the map", () => {
  const one = scanSummary(result(), plan({ staged: ["a", "b"], storeStaged: ["facts.json.tmp-1-0123456789abcdef"] }));
  assert.deepEqual([one.stagedRemoved, one.storeStagedRemoved], [2, 1]);
  assert.ok(scanLines(one).includes("1 temporary file an earlier run left in .claude/anatomiya was removed"), scanLines(one).join("\n"));
  assert.ok(scanLines(one).includes("2 temporary files an earlier run left in .claude/rules were removed"));
  const many = scanSummary(result(), plan({ storeStaged: ["a", "b"] }), { dryRun: true });
  assert.ok(scanLines(many).includes("2 temporary files an earlier run left in .claude/anatomiya would be removed"));
  assert.equal("stagedRemoved" in many, false);
  assert.equal("storeStagedRemoved" in scanSummary(result(), plan()), false);
  assert.equal("storeStagedRemoved" in scanSummary(result(), plan({ storeStaged: [] })), false);
});

test("a temporary file that could not be removed is counted as left, apart from the ones that went", () => {
  const one = scanSummary(result(), plan({ staged: ["a"], stagedLeft: ["anatomiya-overview.md.tmp-1-0123456789abcdef"], storeStagedLeft: ["b", "c"] }));
  assert.deepEqual([one.stagedRemoved, one.stagedLeft, one.storeStagedLeft, "storeStagedRemoved" in one], [1, 1, 2, false]);
  const lines = scanLines(one);
  assert.ok(lines.includes("1 temporary file an earlier run left in .claude/rules was removed"), lines.join("\n"));
  assert.ok(lines.includes("1 temporary file an earlier run left in .claude/rules could not be removed, so it was left as it is"), lines.join("\n"));
  assert.ok(lines.includes("2 temporary files an earlier run left in .claude/anatomiya could not be removed, so they were left as they are"), lines.join("\n"));
  // None left, none said, and the record has no key for it.
  for (const key of ["stagedLeft", "storeStagedLeft"]) {
    assert.equal(key in scanSummary(result(), plan()), false);
    assert.equal(key in scanSummary(result(), plan({ [key]: [] })), false);
  }
  assert.equal(scanLines(scanSummary(result(), plan({ staged: ["a"] }))).some((line) => line.includes("could not be removed")), false);
});

test("each directory holding entries that stops a refresh is said in a line of its own, the same in a dry run, and absent where there is none", () => {
  const blocked = [".claude/anatomiya/refresh.lock", ".claude/anatomiya/refresh.lock.0123456789abcdef", ".claude/anatomiya/refresh.json"];
  const said = blocked.map((path) => `"${path}" is a directory holding entries, so no refresh of the map can run in this checkout while it stays: remove it to clear this`);
  for (const dryRun of [false, true]) {
    const summary = scanSummary(result(), plan({ refreshBlocked: blocked }), { dryRun });
    assert.deepEqual(scanLines(summary).filter((line) => line.includes("refresh.")), said);
    assert.deepEqual(JSON.parse(scanJson(summary)).refreshBlocked, blocked);
  }
  // The path goes through the encoder, as every path the summary prints does.
  const forged = scanLines(scanSummary(result(), plan({ refreshBlocked: ["a\nb"] })));
  assert.equal(forged.some((line) => line.includes("\n")), false, forged.join("\n"));
  assert.equal(forged.some((line) => line.startsWith('"<path this map cannot print as written, 3 chars>" is a directory holding entries')), true, forged.join("\n"));
  for (const none of [plan(), plan({ refreshBlocked: [] })]) {
    assert.equal("refreshBlocked" in scanSummary(result(), none), false);
    assert.equal(scanLines(scanSummary(result(), none)).some((line) => line.includes("refresh.")), false);
  }
});

test("one removed area file and one default-matching claim read at one", () => {
  const lines = scanLines(summary({ removed: 1, claims: { stated: 3, matchingDefault: 1, total: 9 } }));

  assert.ok(lines.includes("1 area file removed: its area is gone or states nothing"), lines.join("\n"));
  assert.ok(lines.includes("3 of 9 claims stated, 1 matches the model default, the rest print as counts"), lines.join("\n"));
  const many = scanLines(summary({ removed: 2, dryRun: true }));
  assert.ok(many.includes("2 area files would be removed: their area is gone or states nothing"), many.join("\n"));
});

test("a root and a history error reach the terminal on one line each", () => {
  // `--format json` encoded both and the lines printed them raw: a git stderr
  // of two lines added a stray line under the summary, and a root directory
  // named with a newline forged one.
  const lines = scanLines(
    summary({
      root: "/repo\nwrote 0 files",
      historyError: "fatal: bad revision 'HEAD'\nhint: something else",
    })
  );

  for (const l of lines) assert.doesNotMatch(l, /\n/, JSON.stringify(l));
  assert.equal(lines[0], "40 files, 2 areas, 12ms, root /repo wrote 0 files");
  assert.ok(
    lines.includes("history could not be read, so every claim fails the author gate: fatal: bad revision 'HEAD'"),
    lines.join("\n")
  );
});

test("the three kinds of rule file the scan leaves alone each get their own sentence", () => {
  const lines = scanLines(
    summary({
      rules: { foreign: [], unknown: ["anatomiya-old.md"], unreadable: ["locked.md"], listed: false, replaced: [] },
    })
  );

  assert.ok(
    lines.includes('"anatomiya-old.md" in .claude/rules/ carries our frontmatter but no map names it, so it was left alone')
  );
  assert.ok(lines.includes('"locked.md" in .claude/rules/ could not be read, so whose it is was not established'));
  assert.ok(lines.includes(".claude/rules/ could not be listed, so nothing in it was examined"));
});

test("a dry run does not report in the past tense", () => {
  // A dry run writes nothing, so every line about what happened to a file is
  // about something that did not happen.
  const rules = { ...summary().rules, replaced: ["anatomiya-overview.md"] };
  const dry = scanLines(summary({ dryRun: true, rules, removed: 2 }));
  const real = scanLines(summary({ rules, removed: 2 }));

  assert.ok(
    dry.includes('"anatomiya-overview.md" in .claude/rules/ holds a name this scan writes, so it would be replaced')
  );
  assert.ok(dry.includes("2 area files would be removed: their area is gone or states nothing"));
  assert.ok(dry.includes("would write 5 files"));
  assert.ok(
    real.includes('"anatomiya-overview.md" in .claude/rules/ held a name this scan writes, so it was replaced')
  );
  assert.ok(real.includes("2 area files removed: their area is gone or states nothing"));
  assert.ok(real.includes("wrote 5 files"));
});

test("a dry run does not tell a running session what it will get", () => {
  // Nothing was written, so there is nothing to pick up.
  assert.ok(!scanLines(summary({ dryRun: true })).includes(RUNNING_SESSION));
  assert.ok(scanLines(summary()).includes(RUNNING_SESSION));
});

test("a run that read no file of a language says so and stops", () => {
  // Nothing was written, and the reason is not "this repository has nothing in
  // it". Said before the count, because the count is 0 and reads as the first.
  const lines = scanLines(summary({ blind: ["ruby"], wrote: 0 }));

  assert.deepEqual(lines.slice(-2), [
    "read no ruby file at all, so nothing was written and the previous map was left alone",
    "this is usually a missing interpreter rather than a repository that changed",
  ]);
  assert.ok(!lines.some((l) => /^(?:would write|wrote) /.test(l)), "no write line at all");
  assert.ok(!lines.includes(RUNNING_SESSION));
});

test("a run blind to a language names the engine behind it and what to do", () => {
  // Measured with ruby on PATH and no prism: the scan said "this is usually a
  // missing interpreter", which is true of the other cause. The interpreter was
  // there; the library was not, and nothing on screen said so.
  const lines = scanLines(summary({ blind: ["ruby"], wrote: 0, engines: { prism: { version: null } } }));

  assert.deepEqual(lines.slice(-2), [
    "read no ruby file at all, so nothing was written and the previous map was left alone",
    "prism reported no version: install Ruby 3.4 or newer, which ships prism 1.x, or, on Ruby 2.7 to 3.3, run gem install prism, and put ruby on PATH",
  ]);
});

test("an engine that answered and still read nothing is not called a missing install", () => {
  // It ran, so the remedy is not an install: the files are what failed, and
  // saying otherwise sends the reader to fix something that is not broken.
  const lines = scanLines(summary({ blind: ["ruby"], wrote: 0, engines: { prism: { version: "1.5.2" } } }));

  assert.equal(lines.at(-1), "prism 1.5.2 ran and answered for none of them");
});

test("an engine its own clock stopped before it answered is not called a missing install", () => {
  // doctor reported the parser installed; the workers stalled at startup. The
  // setup remedy fixes nothing there, and the cause was never printed.
  const lines = scanLines(
    summary({ blind: ["js"], wrote: 0, engines: { oxc: { version: null, stalled: "no ready answer in 20000ms" } } })
  );

  assert.equal(lines.at(-1), "oxc was stopped by its own clock before it answered: no ready answer in 20000ms");
  assert.ok(!lines.some((l) => l.includes("setup")), lines.join("\n"));
});

test("a run that read no file of a language for want of its grammar says to reinstall, not to set up", () => {
  const lines = scanLines(
    summary({ uncounted: ["kotlin"], held: 1, engines: { "tree-sitter": { version: "0.27.0" } }, missingGrammars: ["kotlin"] })
  );

  const at = lines.indexOf("read no kotlin file at all, so none was counted and 1 area holding one was left as the last scan wrote it");
  assert.ok(at !== -1, lines.join("\n"));
  assert.match(lines[at + 1], /^the plugin's kotlin grammar did not load: reinstall /);
  assert.ok(!lines.some((l) => l.includes("setup") || l.includes("ran and answered")), lines.join("\n"));
});

test("the files of a language no engine or grammar was there for are counted on the line that says why", () => {
  const lines = scanLines(
    summary({
      uncounted: ["js", "kotlin", "ruby"],
      engines: { oxc: { version: "0.151.0" }, "tree-sitter": { version: "0.27.0" }, prism: { version: null } },
      missingGrammars: ["kotlin"],
      unanswered: { kotlin: 1, ruby: 9 },
    })
  );

  const at = lines.indexOf("read no js or kotlin or ruby file at all, so none was counted");
  assert.deepEqual(lines.slice(at + 1, at + 4), [
    "1 file: the plugin's kotlin grammar did not load: reinstall this plugin, which ships its grammar files in its own directory",
    // The JavaScript files crashed a parser that was there, and are counted on that line.
    "oxc 0.151.0 ran and answered for none of them",
    "9 files: prism reported no version: install Ruby 3.4 or newer, which ships prism 1.x, or, on Ruby 2.7 to 3.3, run gem install prism, and put ruby on PATH",
  ]);
});

test("a run blind to two languages names both", () => {
  assert.ok(
    scanLines(summary({ blind: ["js", "ruby"], wrote: 0 })).includes(
      "read no js or ruby file at all, so nothing was written and the previous map was left alone"
    )
  );
});

test("a run that read one language and not another says which, why, and writes the rest", () => {
  // The other half of a blind run (B41): a TypeScript repository with one
  // Gemfile on a machine without Ruby. The map is written, so the write line
  // stays, and the language it read none of is named with the engine's remedy
  // beside how many area files were left as the last scan wrote them.
  const lines = scanLines(summary({ uncounted: ["ruby"], held: 2, engines: { prism: { version: null } } }));

  const at = lines.indexOf(
    "read no ruby file at all, so none was counted and 2 areas holding one were left as the last scan wrote them"
  );
  assert.ok(at !== -1, lines.join("\n"));
  assert.equal(
    lines[at + 1],
    "prism reported no version: install Ruby 3.4 or newer, which ships prism 1.x, or, on Ruby 2.7 to 3.3, run gem install prism, and put ruby on PATH"
  );
  assert.ok(lines.includes("wrote 5 files"), "the rest of the map was written");
  assert.ok(!lines.some((l) => l.includes("nothing was written")), lines.join("\n"));
});

test("the baseline line says which population the gates read", () => {
  const line = (baseline) => scanLines(summary({ baseline }))[2];

  assert.equal(line(summary().baseline), UNPINNED);
  assert.equal(
    line({ status: "unreachable", sha: "abcdef1234567890", drift: null, baseRef: null, countsOnly: false }),
    "the pinned commit abcdef12 is gone from this clone, so every claim dropped to counts"
  );
  assert.equal(
    line({ status: "ok", sha: "abcdef1234567890", drift: null, baseRef: null, countsOnly: false }),
    "baseline abcdef12"
  );
  assert.equal(
    line({ status: "ok", sha: "abcdef1234567890", drift: 1, baseRef: { ref: "main" }, countsOnly: false }),
    "baseline abcdef12, 1 file changed since the pin (measured against main)"
  );
  assert.equal(
    line({ status: "ok", sha: "abcdef1234567890", drift: 4, baseRef: null, countsOnly: false }),
    "baseline abcdef12, 4 files changed since the pin (measured against the base)"
  );
});

test("an unreachable pin with no sha at all still says which commit it looked for", () => {
  assert.equal(
    scanLines(summary({ baseline: { status: "unreachable", sha: null, drift: null, baseRef: null, countsOnly: false } }))[2],
    "the pinned commit ? is gone from this clone, so every claim dropped to counts"
  );
});

test("a pin on disk that will not load is named with why, never as no pin at all", () => {
  // A pin that conflicted on a merge, or that a newer build wrote, printed
  // UNPINNED and its "`anatomiya pin` accepts one", in a repository whose pin a
  // human had committed.
  const baseline = { status: "pin-unreadable", unreadable: "it is schema 2 and this build reads 1", sha: null, countsOnly: true, baseRef: null, drift: null };

  const lines = scanLines(scanSummary(result({ baseline }), plan()));

  assert.ok(
    lines.includes(
      "the pin on disk could not be read because it is schema 2 and this build reads 1, so claims are measured against the current tree and no finding can exceed FIX"
    ),
    lines.join("\n")
  );
  assert.ok(!lines.includes(UNPINNED));
});

/* --- the facts the summary is built from --- */

const dim = (o = {}) => ({
  key: "swallowed_error",
  claim: "catch blocks use the error they caught",
  candidates: 22,
  conforming: 21,
  directive: true,
  ...o,
});

const result = (o = {}) => ({
  root: "/repo",
  durationMs: 12,
  corpus: { files: 40, untracked: 0, truncated: false },
  areas: [{ path: "src", dimensions: [dim(), dim({ matchesDefault: true }), dim({ directive: false })] }],
  layout: null,
  baseline: { status: "unpinned", sha: null, countsOnly: true, baseRef: null, drift: null },
  parse: { crashed: 0, failed: 0, syntaxErrors: 0, skipped: 0, missingStripper: false, engines: { oxc: { version: "0.144.0" } } },
  authors: { error: null },
  ...o,
});

// What a directory's entry on the plan carries, which a case may name at the top for Claude Code's.
const DIRECTORY_FIELDS = ["write", "remove", "staged", "stagedLeft", "foreign", "unknown", "replaced", "unreadableRules", "listed"];

const plan = (o = {}) => {
  const run = Object.fromEntries(Object.entries(o).filter(([key]) => !DIRECTORY_FIELDS.includes(key)));
  const claude = {
    dir: ".claude/rules",
    state: "on",
    reason: null,
    on: true,
    named: true,
    first: false,
    was: [],
    pending: [],
    write: [{ name: "anatomiya-overview.md", body: "" }, { name: "anatomiya-area-1.md", body: "" }],
    remove: [],
    staged: [],
    foreign: [],
    unknown: [],
    replaced: [],
    unreadableRules: [],
    listed: true,
    unfiled: [],
    names: [],
    ...Object.fromEntries(Object.entries(o).filter(([key]) => DIRECTORY_FIELDS.includes(key))),
  };
  return { uncovered: 0, orphaned: 0, barren: 0, unreadable: [], held: [], blind: false, ...run, targets: { claude, ...run.targets } };
};

test("a case's directory entry carries every key a scan's own entry does", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-summary-test-"));
  t.after(() => removeTree(dir));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  mkdirSync(join(dir, "src"));
  for (let i = 0; i < 12; i++) writeFileSync(join(dir, "src", `f${i}.js`), `export const f${i} = ${i};\n`);

  const { plan: scanned } = await runScan(dir, { dryRun: true });

  assert.deepEqual(Object.keys(plan().targets.claude).sort(), Object.keys(scanned.targets.claude).sort());
});

test("a stated co-change claim an area file prints counts as a stated claim, and one printed nowhere does not", () => {
  const claim = (o = {}) => ({
    producer: "src/*.ts", companion: { kind: "edits", path: "src/index.ts" }, candidates: 40, conforming: 40, newest: [8, 8],
    authors: 2, authorsRequired: 2, lift: 3, files: [40, 40], area: "src", gate: null, directive: true, ...o,
  });
  const cochange = { from: "pin", claims: [claim(), claim({ companion: { kind: "edits", path: "a.yml" }, area: null }), claim({ companion: { kind: "edits", path: "b.yml" }, gate: "evidence", directive: false })] };
  const s = scanSummary(result({ layout: { roots: [], tests: [], more: { roots: 0, files: 0, floor: null }, principles: [], truncated: false, cochange } }), plan());
  assert.deepEqual(s.claims, { stated: 2, matchingDefault: 1, total: 4 });
});

test("the summary carries every fact the scan prints", () => {
  const s = scanSummary(result(), plan());

  assert.deepEqual(s, {
    files: 40,
    areas: 1,
    durationMs: 12,
    root: "/repo",
    untracked: 0,
    claims: { stated: 1, matchingDefault: 1, total: 3 },
    engines: { oxc: { version: "0.144.0" } },
    layoutLine: null,
    baseline: { status: "unpinned", sha: null, drift: null, baseRef: null, countsOnly: true, unreadable: null },
    // Absent and unchanged read the same here on purpose: the line this drives
    // is said once, when the settings actually moved. The refusal beside it is
    // the other outcome, and a scan that neither installed nor refused says
    // nothing about either.
    hookRemoved: false,
    hookRefused: null,
    truncated: false,
    orphaned: 0,
    barren: 0,
    unreadFiles: 0,
    unexamined: [],
    // Null on a scan that never asked for the tier and on one where it ran
    // clean. Only a tier that ran badly has anything to say.
    semantic: null,
    historyError: null,
    // Null on a whole clone, and on one this tool could not ask. A window is
    // the only thing that fills it, and the count beside it is what the author
    // gate then held to counts.
    historyTruncated: null,
    authorGated: 0,
    rules: { foreign: [], unknown: [], unreadable: [], listed: true, replaced: [] },
    removed: 0,
    wrote: 2,
    blind: [],
    uncounted: [],
    held: 0,
    dryRun: false,
  });
});

test("a slot the model states by default is counted apart from one it does not", () => {
  // Through the renderer's own partition, or the summary disagrees with the
  // map: a stated slot the model writes by default renders as a counts line.
  const s = scanSummary(result(), plan());

  assert.deepEqual(s.claims, { stated: 1, matchingDefault: 1, total: 3 });
});

test("the uncovered files split into the two the plan names apart", () => {
  const s = scanSummary(result(), plan({ uncovered: 9, orphaned: 4, barren: 5 }));

  assert.equal(s.orphaned, 4);
  assert.equal(s.barren, 5);
});

test("the dry run flag is the run's, not the plan's", () => {
  assert.equal(scanSummary(result(), plan()).dryRun, false);
  assert.equal(scanSummary(result(), plan(), { dryRun: true }).dryRun, true);
});

test("the parse tallies reach the summary as the sentences the overview uses", () => {
  const s = scanSummary(result({ parse: { crashed: 2, failed: 0, syntaxErrors: 1, skipped: 0 } }), plan());

  assert.deepEqual(s.unexamined, ["2 files crashed the parser", "1 file holds syntax the parser rejected"]);
});

test("a grammar's unread files reach the summary and its JSON under the grammar's own sentence", () => {
  const note = "That is a syntax error or syntax the grammar does not cover; the files may be fine.";
  const of = (parse) => scanSummary(result({ parse: { crashed: 0, failed: 0, skipped: 0, ...parse } }), plan());

  const serilog = of({ syntaxErrors: 18, rejections: { grammar: 18 } });
  assert.deepEqual(serilog.unexamined, [`18 files could not be read by this tool's grammar. ${note}`]);
  assert.ok(scanLines(serilog).includes(`18 files could not be read by this tool's grammar. ${note}`));
  assert.deepEqual(JSON.parse(scanJson(serilog)).unexamined, serilog.unexamined);

  const older = of({ syntaxErrors: 2 });
  assert.deepEqual(older.unexamined, ["2 files hold syntax the parser rejected"]);
  assert.ok(!scanLines(older).some((line) => /grammar/.test(line)));

  const mixed = of({ syntaxErrors: 3, rejections: { grammar: 2, syntax: 1 } });
  assert.deepEqual(mixed.unexamined, ["1 file holds syntax the parser rejected", `2 files could not be read by this tool's grammar. ${note}`]);
});

test("files read with one branch of their conditionals reach the summary and its JSON", () => {
  const s = scanSummary(result({ parse: { crashed: 0, failed: 0, skipped: 0, syntaxErrors: 0, oneBranch: 7 } }), plan());
  const line = "7 files were read with one branch of each #if, not the others";

  assert.deepEqual(s.unexamined, [line]);
  assert.ok(scanLines(s).includes(line));
  assert.deepEqual(JSON.parse(scanJson(s)).unexamined, [line]);
});

test("the summary and its lines agree on a whole scan", () => {
  const s = scanSummary(
    result({
      corpus: { files: 41, untracked: 2, truncated: false },
      authors: { error: "no history" },
    }),
    plan({ uncovered: 3, orphaned: 2, barren: 1, foreign: ["house-style.md"], remove: ["anatomiya-area-9.md"] })
  );

  assert.deepEqual(scanLines(s), [
    "41 files, 1 area, 12ms, root /repo",
    "engines: oxc 0.144.0",
    "2 source files in the working tree are untracked. The corpus is tracked files only, so nothing there was counted",
    "1 of 3 claims stated, 1 matches the model default, the other prints as a count",
    UNPINNED,
    "2 files in no area: at the repository root, under the per-directory floor, or under a name no glob can spell",
    "1 file in a directory nothing was counted in",
    "history could not be read, so every claim fails the author gate: no history",
    '"house-style.md" in .claude/rules/ was not written by this tool',
    "1 area file removed: its area is gone or states nothing",
    "wrote 2 files",
    RUNNING_SESSION,
  ]);
});

/* --- the other directories the map goes to --- */

const COPILOT_DIR = ".github/instructions";

/** One other target on the plan, off and untouched, so a case names only what it changes. */
const target = (o = {}) => ({
  dir: ".cursor/rules",
  state: "off",
  reason: null,
  on: false,
  write: [],
  remove: [],
  staged: [],
  foreign: [],
  unknown: [],
  replaced: [],
  unreadableRules: [],
  listed: true,
  unfiled: [],
  names: [],
  ...o,
});
const files = (n) => Array.from({ length: n }, (_, i) => ({ name: `anatomiya-${i}`, body: "" }));
const others = (cursor = {}, copilot = {}) => ({ targets: { cursor: target(cursor), copilot: target({ dir: COPILOT_DIR, ...copilot }) } });

// Captured from the build before any target reached the summary.
const BEFORE_LINES = [
  "40 files, 1 area, 12ms, root /repo",
  "engines: oxc 0.144.0",
  "1 of 3 claims stated, 1 matches the model default, the other prints as a count",
  UNPINNED,
  "wrote 2 files",
  RUNNING_SESSION,
];
const BEFORE_JSON =
  '{\n  "schema": 2,\n  "files": 40,\n  "areas": 1,\n  "durationMs": 12,\n  "root": "/repo",\n  "untracked": 0,\n  "claims": {\n    "stated": 1,\n    "matchingDefault": 1,\n    "total": 3\n  },\n  "engines": {\n    "oxc": {\n      "version": "0.144.0"\n    }\n  },\n  "layoutLine": null,\n  "baseline": {\n    "status": "unpinned",\n    "sha": null,\n    "drift": null,\n    "baseRef": null,\n    "countsOnly": true,\n    "unreadable": null\n  },\n  "hookRemoved": false,\n  "hookRefused": null,\n  "truncated": false,\n  "orphaned": 0,\n  "barren": 0,\n  "unreadFiles": 0,\n  "unexamined": [],\n  "semantic": null,\n  "historyError": null,\n  "historyTruncated": null,\n  "authorGated": 0,\n  "rules": {\n    "foreign": [],\n    "unknown": [],\n    "unreadable": [],\n    "listed": true,\n    "replaced": []\n  },\n  "removed": 0,\n  "wrote": 2,\n  "blind": [],\n  "uncounted": [],\n  "held": 0,\n  "dryRun": false\n}\n';

test("with no other target on and none asked for, the lines and the record are what they were", () => {
  // Off and never asked for, or unread with no file recorded there: whatever the directory holds is not this scan's to say.
  const strangers = others(
    { foreign: ["anatomiya-overview.mdc"], unknown: ["anatomiya-area-deadbeef.mdc"], unreadableRules: ["anatomiya-area-0badf00d.mdc"] },
    { state: "unknown", reason: ".github is a link", listed: false }
  );
  for (const p of [plan(), plan(others()), plan(strangers)]) {
    const s = scanSummary(result(), p);

    assert.deepEqual(scanLines(s), BEFORE_LINES);
    assert.equal(scanJson(s), BEFORE_JSON);
  }
});

test("each other target that was written says how many files, where, and for which tool", () => {
  // Cursor named on this scan, Copilot on from an earlier one: the same line.
  const s = scanSummary(result(), plan(others({ on: true, write: files(2) }, { state: "on", on: true, write: files(1) })));

  assert.deepEqual(s.targets, {
    cursor: { state: "on", dir: ".cursor/rules", wrote: 2, removed: 0, unfiled: 0, foreign: 0 },
    copilot: { state: "on", dir: COPILOT_DIR, wrote: 1, removed: 0, unfiled: 0, foreign: 0 },
  });
  assert.deepEqual(scanLines(s), [
    ...BEFORE_LINES.slice(0, -1),
    "wrote 2 files under .cursor/rules for Cursor",
    "wrote 1 file under .github/instructions for GitHub Copilot",
    RUNNING_SESSION,
  ]);
});

test("a target a plain scan writes for the first time says which file switched it on and what switches it off", () => {
  const first = others({ state: "on", on: true, first: true, write: files(3) }, { state: "on", on: true, first: false, write: files(1) });
  const s = scanSummary(result(), plan(first));
  const clause = ", which .cursor/rules/anatomiya-overview.mdc switched on: `scan --targets claude` switches it off";

  assert.deepEqual(s.targets.cursor, { state: "on", dir: ".cursor/rules", wrote: 3, removed: 0, unfiled: 0, foreign: 0, switchedOnBy: ".cursor/rules/anatomiya-overview.mdc" });
  assert.equal("switchedOnBy" in s.targets.copilot, false);
  assert.deepEqual(scanLines(s).slice(-3), [
    `wrote 3 files under .cursor/rules for Cursor${clause}`,
    "wrote 1 file under .github/instructions for GitHub Copilot",
    RUNNING_SESSION,
  ]);
  assert.equal(JSON.parse(scanJson(s)).targets.cursor.switchedOnBy, ".cursor/rules/anatomiya-overview.mdc");
  assert.equal(scanLines(scanSummary(result(), plan(first), { dryRun: true })).at(-2), `would write 3 files under .cursor/rules for Cursor${clause}`);
  // A blind run writes nothing there, so it has nothing to explain.
  assert.equal("switchedOnBy" in scanSummary(result(), plan(others({ state: "on", on: true, first: true, names: ["a"], remove: ["b"] }))).targets.cursor, false);
});

test("a target turned off says what was removed and that it is off", () => {
  const s = scanSummary(result(), plan(others({ state: "on", remove: ["a", "b", "c"] })));

  assert.deepEqual(s.targets, { cursor: { state: "off", dir: ".cursor/rules", wrote: 0, removed: 3, unfiled: 0, foreign: 0 } });
  assert.deepEqual(scanLines(s).slice(-3), ["removed 3 files under .cursor/rules", ".cursor/rules is off now", RUNNING_SESSION]);
});

test("a temporary file an earlier run left in another tool's directory is counted with what was removed there", () => {
  const tmp = (name) => `${name}.tmp-1-0123456789abcdef`;
  const s = scanSummary(result(), plan(others({ state: "on", on: true, remove: ["a"], staged: [tmp("b")] }, { staged: [tmp("c")] })));

  assert.deepEqual([s.targets.cursor.removed, s.targets.copilot.removed], [2, 1]);
  assert.ok(scanLines(s).includes("removed 1 file under .github/instructions"), "an off directory holding nothing but a leftover still says it");
});

test("a target that stays on and lost an area's file is not called off", () => {
  const s = scanSummary(result(), plan(others({}, { state: "on", on: true, write: files(2), remove: ["a"] })));

  assert.deepEqual(scanLines(s).slice(-3), [
    "wrote 2 files under .github/instructions for GitHub Copilot",
    "removed 1 file under .github/instructions",
    RUNNING_SESSION,
  ]);
});

test("a dry run says what it would do in each other directory", () => {
  const p = plan(others({ on: true, write: files(3) }, { state: "on", remove: ["a"] }));
  const lines = scanLines(scanSummary(result(), p, { dryRun: true }));

  assert.deepEqual(lines.slice(-4), [
    "would write 2 files",
    "would write 3 files under .cursor/rules for Cursor",
    "would remove 1 file under .github/instructions",
    ".github/instructions would be off",
  ]);
});

test("the areas a target has no file for are counted, and only the ones that have one elsewhere", () => {
  // An area that states nothing has no file in any directory.
  const two = result({ areas: [...result().areas, { path: "lib", dimensions: [dim()] }, { path: "docs", dimensions: [] }] });
  const many = scanSummary(two, plan(others({ state: "on", on: true, write: files(1), unfiled: ["docs", "lib", "src"] })));
  const one = scanSummary(two, plan(others({}, { state: "on", on: true, write: files(2), unfiled: ["docs", "lib"] })));

  assert.equal(many.targets.cursor.unfiled, 2);
  assert.ok(scanLines(many).includes("2 areas have no pattern Cursor can be given, so no file under .cursor/rules covers them"));
  assert.ok(
    scanLines(one).includes("1 area has no pattern GitHub Copilot can be given, so no file under .github/instructions covers it")
  );
  const none = scanSummary(two, plan(others({ state: "on", on: true, write: files(3), unfiled: ["docs"] })));
  assert.equal(scanLines(none).some((l) => l.includes("no pattern")), false);
});

test("files under this tool's names that it did not write are counted where they were left", () => {
  const one = scanSummary(result(), plan(others({ state: "on", on: true, write: files(2), foreign: ["a"] })));
  const on = scanSummary(result(), plan(others({ state: "on", on: true, write: files(2), foreign: ["a"], unknown: ["b"] })));
  // Turned off by this scan, so it is said once more on the way out.
  const off = scanSummary(result(), plan(others({ state: "on", remove: ["c"], foreign: ["a"] })));

  assert.equal(one.targets.cursor.foreign, 1);
  assert.deepEqual(scanLines(one).slice(-3), [
    "wrote 2 files under .cursor/rules for Cursor",
    ".cursor/rules holds 1 entry named anatomiya-* that this scan neither wrote nor removed; it was left as it is",
    RUNNING_SESSION,
  ]);
  assert.ok(scanLines(on).includes(".cursor/rules holds 2 entries named anatomiya-* that this scan neither wrote nor removed; they were left as they are"));
  assert.ok(scanLines(off).includes(".cursor/rules holds 1 entry named anatomiya-* that this scan neither wrote nor removed; it was left as it is"));
});

test("a file that could not be read in a target this scan wrote is named under that directory, as one in .claude/rules is", () => {
  const names = ["anatomiya-area-0badf00d.mdc", "anatomiya-area-deadbeef.mdc"];
  const s = scanSummary(result(), plan({ unreadableRules: ["anatomiya-area-1.md"], ...others({ state: "on", on: true, write: files(2), unreadableRules: names }) }));

  assert.deepEqual(s.targets.cursor, { state: "on", dir: ".cursor/rules", wrote: 2, removed: 0, unfiled: 0, foreign: 0, unreadable: names });
  assert.deepEqual(scanLines(s).slice(-4), [
    "wrote 2 files under .cursor/rules for Cursor",
    '"anatomiya-area-0badf00d.mdc" in .cursor/rules/ could not be read, so whose it is was not established',
    '"anatomiya-area-deadbeef.mdc" in .cursor/rules/ could not be read, so whose it is was not established',
    RUNNING_SESSION,
  ]);
  assert.ok(scanLines(s).includes('"anatomiya-area-1.md" in .claude/rules/ could not be read, so whose it is was not established'));
  const crafted = scanSummary(result(), plan(others({ state: "on", on: true, write: files(2), unreadableRules: ["anatomiya-ev\u202eli.mdc"] })));
  assert.doesNotMatch(JSON.parse(scanJson(crafted)).targets.cursor.unreadable[0], /\u202e/);
});

test("a target that was on and could not be read says why, and one never written says nothing", () => {
  const unread = { state: "unknown", reason: ".cursor is a link", remedy: "make .cursor a directory of this repository", listed: false };
  const was = scanSummary(result(), plan(others({ ...unread, names: ["anatomiya-overview.mdc"] })));
  const never = scanSummary(result(), plan(others(unread)));

  assert.deepEqual(was.targets, {
    cursor: { state: "unknown", dir: ".cursor/rules", wrote: 0, removed: 0, unfiled: 0, foreign: 0, reason: ".cursor is a link", remedy: unread.remedy },
  });
  // The record says what to do about it beside why, as the line does.
  assert.deepEqual(JSON.parse(scanJson(was)).targets, was.targets);
  assert.deepEqual(scanLines(was).slice(-3), [
    "wrote 2 files",
    ".cursor/rules could not be read (.cursor is a link), so nothing there was written or removed: make .cursor a directory of this repository, then scan again",
    RUNNING_SESSION,
  ]);
  assert.deepEqual(scanLines(never), BEFORE_LINES);
});

test("a target one locked file stopped says which file, and what to do about it", () => {
  const locked = { state: "unknown", reason: ".cursor/rules/anatomiya-overview.mdc could not be replaced (EPERM)", remedy: "close what holds it or change its mode", unwritable: true };
  const s = scanSummary(result(), plan(others(locked)));

  assert.ok(
    scanLines(s).includes(
      ".cursor/rules could not be written (.cursor/rules/anatomiya-overview.mdc could not be replaced (EPERM)), so nothing there was written or removed: close what holds it or change its mode, then scan again"
    ),
    scanLines(s).join("\n")
  );
  assert.deepEqual(JSON.parse(scanJson(s)).targets.cursor, { state: "unknown", dir: ".cursor/rules", wrote: 0, removed: 0, unfiled: 0, foreign: 0, ...locked });
});

test("a target that was on and could not be written says so whatever the record names, with the remedy", () => {
  const locked = { state: "unknown", reason: ".cursor/rules is not writable", remedy: "fix its permissions", unwritable: true };
  // A clone that brought a committed overview has no record of a file there.
  const s = scanSummary(result(), plan(others(locked)));

  assert.deepEqual(s.targets, {
    cursor: { state: "unknown", dir: ".cursor/rules", wrote: 0, removed: 0, unfiled: 0, foreign: 0, reason: locked.reason, remedy: locked.remedy, unwritable: true },
  });
  assert.deepEqual(scanLines(s).slice(-3), [
    "wrote 2 files",
    ".cursor/rules could not be written (.cursor/rules is not writable), so nothing there was written or removed: fix its permissions, then scan again",
    RUNNING_SESSION,
  ]);
  assert.deepEqual(JSON.parse(scanJson(s)).targets, s.targets);
});

test("a target that could not be read says the remedy its reason came with, and no other", () => {
  const unread = { state: "unknown", reason: ".cursor could not be read", listed: false, names: ["anatomiya-overview.mdc"] };
  const line = ".cursor/rules could not be read (.cursor could not be read), so nothing there was written or removed";
  // Not one this module could have worked out from the reason.
  const given = scanSummary(result(), plan(others({ ...unread, remedy: "ask whoever owns it" }, { ...unread, remedy: "make it readable", unreadableRules: ["anatomiya-area-0badf00d.instructions.md"] })));
  assert.ok(scanLines(given).includes(`${line}: ask whoever owns it, then scan again`), scanLines(given).join("\n"));
  assert.ok(scanLines(given).includes(`${COPILOT_DIR} could not be read (.cursor could not be read), so nothing there was written or removed: make it readable, then scan again`));

  // A reason that came with none prints alone.
  const bare = scanSummary(result(), plan(others(unread, { ...unread, unreadableRules: ["anatomiya-area-0badf00d.instructions.md"] })));
  assert.ok(scanLines(bare).includes(line), scanLines(bare).join("\n"));
  assert.equal("remedy" in JSON.parse(scanJson(bare)).targets.cursor, false);
  // A record read back carries each remedy, so its lines are the ones the scan printed.
  const read = JSON.parse(scanJson(given));
  assert.deepEqual([read.targets.cursor.remedy, read.targets.copilot.remedy], ["ask whoever owns it", "make it readable"]);
  assert.deepEqual(scanLines(read).filter((l) => l.includes("could not be read (")), scanLines(given).filter((l) => l.includes("could not be read (")));
});

test("a target the scan was told to leave alone says nothing, whatever the record names there", () => {
  const left = scanSummary(result(), plan(others({ state: "on", leftAlone: true, names: ["anatomiya-overview.mdc"] })));

  assert.deepEqual(scanLines(left), BEFORE_LINES);
  assert.equal(scanJson(left), BEFORE_JSON);
});

test("a run that wrote nothing leaves a target as it found it", () => {
  const s = scanSummary(result(), plan({ blind: true, unreadable: ["ruby"], ...others({ on: true }, { state: "on", on: true }) }));

  assert.equal(s.targets.cursor.state, "off");
  assert.equal(s.targets.copilot.state, "on");
  assert.equal(scanLines(s).some((l) => l.includes(".cursor/rules") || l.includes(COPILOT_DIR)), false);
});

test("the record carries each target's counts, and the schema it had", () => {
  const s = JSON.parse(scanJson(scanSummary(result(), plan(others({ on: true, write: files(2) })))));

  assert.equal(s.schema, 2);
  assert.deepEqual(s.targets, { cursor: { state: "on", dir: ".cursor/rules", wrote: 2, removed: 0, unfiled: 0, foreign: 0 } });
  assert.deepEqual(Object.keys(s).slice(-2), ["dryRun", "targets"]);
});

/* --- the pin --- */

const pinFor = (paths) =>
  buildPin(
    paths.map((p, i) => ({ id: `id${i}`, path: p, files: [{ rel: `${p}/a.js` }, { rel: `${p}/b.js` }] })),
    { sha: "abcdef1234567890abcdef1234567890abcdef12", corpus: paths.length * 2 }
  );

test("a pin prints the delta it accepted, then what it wrote", () => {
  const next = pinFor(["lib"]);
  const delta = pinDelta(null, next);

  const s = pinSummary({ previous: null, next, delta, path: PIN_PATH, dryRun: false });

  assert.deepEqual(pinLines(s), [
    "baseline pinned at abcdef12",
    "2 files enter the baseline population, 0 leave it",
    // A first pin counts the areas rather than listing them: every one of them
    // is new by arithmetic, so the list said the same thing once per directory.
    "1 area enters it",
    "",
    "wrote .claude/anatomiya/baseline.json",
    "run `/anatomiya:scan` to measure the map against it",
    RUNNING_SESSION,
  ]);
});

test("a pin that would write says so and sends nobody off to scan", () => {
  const next = pinFor(["lib"]);
  const s = pinSummary({ previous: null, next, delta: pinDelta(null, next), path: PIN_PATH, dryRun: true });

  assert.deepEqual(pinLines(s).slice(-2), ["", "would write .claude/anatomiya/baseline.json"]);
  assert.ok(!pinLines(s).includes(RUNNING_SESSION));
  // Nothing was pinned, so the first line does not say it was, and a re-pin says it would move.
  assert.match(pinLines(s)[0], /^baseline would be pinned at /);
  const moved = buildPin([{ id: "id0", path: "lib", files: [{ rel: "lib/a.js" }, { rel: "lib/b.js" }] }], { sha: "1234567890abcdef1234567890abcdef12345678", corpus: 2 });
  const again = pinSummary({ previous: next, next: moved, delta: pinDelta(next, moved), path: PIN_PATH, dryRun: true });
  assert.match(pinLines(again)[0], /^baseline would move \S+ -> /);
});

test("a pin that gains a root area names it in words, and a directory of that name as a path", () => {
  const previous = pinFor(["lib"]);
  const rootAt = (path) => ({ id: "root", path, files: [{ rel: "a.go" }, { rel: "b.go" }] });
  const next = buildPin(
    [
      { id: "id0", path: "lib", files: [{ rel: "lib/a.js" }, { rel: "lib/b.js" }] },
      rootAt("."),
      { ...rootAt("the repository root"), id: "named" },
      // The encoder would print two spaces as one, so this name prints as a marker, not as the root's words.
      { id: "spaced", path: "the  repository root", files: [{ rel: "c.go" }] },
    ],
    { sha: "abcdef1234567890abcdef1234567890abcdef12", corpus: 7 }
  );
  const s = pinSummary({ previous, next, delta: pinDelta(previous, next), path: PIN_PATH, dryRun: true });
  const lines = pinLines(s);

  assert.ok(lines.includes('"the repository root" (new area)  +2 -0'), lines.join("\n"));
  assert.ok(lines.includes('"./the repository root" (new area)  +2 -0'), lines.join("\n"));
  assert.ok(lines.includes('"<path this map cannot print as written, 20 chars>" (new area)  +1 -0'), lines.join("\n"));
  assert.equal(lines.filter((l) => l.startsWith('"the repository root"')).length, 1, lines.join("\n"));
  assert.ok(!lines.some((l) => l.startsWith('"."')), lines.join("\n"));
  // The record keeps the path, which is what the pin and the facts are keyed by.
  assert.deepEqual(JSON.parse(pinJson(s)).delta.areas.map((a) => a.path).sort(), [".", "the  repository root", "the repository root"]);
});

test("the pin summary carries the shas either side of the delta", () => {
  const previous = pinFor(["lib"]);
  const next = pinFor(["lib", "test"]);
  const delta = pinDelta(previous, next);

  const s = pinSummary({ previous, next, delta, path: PIN_PATH, dryRun: false });

  assert.equal(s.sha, next.sha);
  assert.equal(s.previousSha, previous.sha);
  assert.equal(s.areas, 2);
  assert.equal(s.path, PIN_PATH);
  assert.equal(s.dryRun, false);
  assert.equal(s.delta, delta);
});

test("a first pin has no previous sha", () => {
  const next = pinFor(["lib"]);

  assert.equal(pinSummary({ previous: null, next, delta: pinDelta(null, next), path: PIN_PATH, dryRun: false }).previousSha, null);
});

/* --- the records a machine reads --- */

test("a scan answers as a record, with the shape it is", () => {
  const text = scanJson(summary({ layoutLine: "layout: 2 roots, 0 folded, tests: none" }));
  const s = JSON.parse(text);

  assert.equal(s.schema, SUMMARY_SCHEMA);
  assert.equal(s.files, 40);
  assert.equal(s.areas, 2);
  assert.equal(s.claims.stated, 3);
  assert.equal(s.claims.total, 9);
  assert.equal(s.layoutLine, "layout: 2 roots, 0 folded, tests: none");
  assert.equal(s.baseline.countsOnly, true);
  assert.equal(s.wrote, 5);
  assert.ok(text.endsWith("\n"), "one record, one trailing newline");
});

test("a pin answers as a record, carrying the delta it accepted", () => {
  const next = pinFor(["lib"]);
  const delta = pinDelta(null, next);

  const s = JSON.parse(pinJson(pinSummary({ previous: null, next, delta, path: PIN_PATH, dryRun: true })));

  assert.equal(s.schema, SUMMARY_SCHEMA);
  assert.equal(s.sha, next.sha);
  assert.equal(s.previousSha, null);
  assert.equal(s.areas, 1);
  assert.equal(s.path, PIN_PATH);
  assert.equal(s.dryRun, true);
  assert.deepEqual(s.delta.areas, delta.areas);
});

// A bidi override and a zero-width joiner: `JSON.stringify` escapes neither,
// because both are category Cf rather than Cc.
const CF = /[​-‏‪-‮]/;

test("the scan record neutralises every value the repository named", () => {
  // The lines encode as they render, so a writer that is not the renderer is
  // the one surface a crafted filename reaches whole.
  const s = JSON.parse(
    scanJson(
      summary({
        root: "/repo/ev‮li",
        historyError: "fatal: bad object ‍head",
        cochangeError: "fatal: bad object ‍head",
        rules: {
          foreign: ["ho‮use.md"],
          unknown: ["un‍known.md"],
          unreadable: ["unre‮adable.md"],
          replaced: ["repl‍aced.md"],
          listed: true,
        },
      })
    )
  );

  const named = [
    s.root,
    s.historyError,
    s.cochangeError,
    ...s.rules.foreign,
    ...s.rules.unknown,
    ...s.rules.unreadable,
    ...s.rules.replaced,
  ];
  for (const value of named) assert.doesNotMatch(value, CF, value);
});

test("an ASCII scan record comes back from the writer unchanged", () => {
  const s = summary({
    historyError: "fatal: not a git repository",
    cochangeError: "fatal: bad revision 'HEAD'",
    rules: { foreign: ["house.md"], unknown: [], unreadable: [], listed: true, replaced: [] },
  });

  const out = JSON.parse(scanJson(s));

  assert.equal(out.root, s.root);
  assert.equal(out.historyError, s.historyError);
  assert.equal(out.cochangeError, s.cochangeError);
  assert.deepEqual(out.rules, s.rules);
});

test("the scan record carries the root and rule files whole, as the text line and check json do", () => {
  // Paths a reader opens: a cap or the mixed-script placeholder leaves nothing to `cd` to.
  const long = `/work/${"a".repeat(60)}/${"b".repeat(60)}/r`;
  const mixed = "/work/раyments/r";
  for (const root of [long, mixed]) {
    const rules = { foreign: [`${"c".repeat(130)}.md`], unknown: ["раyments.md"], unreadable: [], listed: true, replaced: [] };
    const s = summary({ root, rules });

    const out = JSON.parse(scanJson(s));

    assert.equal(out.root, root);
    assert.ok(scanLines(s)[0].endsWith(`root ${out.root}`), "the text line and the record name one root");
    assert.deepEqual(out.rules, rules);
  }
});

test("the pin record carries a long file path whole", () => {
  const dir = `lib/${"d".repeat(130)}`;
  const next = pinFor([dir]);

  const s = JSON.parse(pinJson(pinSummary({ previous: null, next, delta: pinDelta(null, next), path: PIN_PATH, dryRun: true })));

  assert.deepEqual(s.delta.areas[0].added, [`${dir}/a.js`, `${dir}/b.js`]);
});

test("the pin record neutralises the paths only it prints", () => {
  // The added list is printed by this writer and by nothing else, so it has no
  // encoded counterpart anywhere: the line a human reads counts them.
  const next = pinFor(["li‮b"]);
  const delta = pinDelta(null, next);

  const s = JSON.parse(pinJson(pinSummary({ previous: null, next, delta, path: PIN_PATH, dryRun: true })));

  for (const a of s.delta.areas) {
    for (const value of [a.path, ...a.added, ...a.removed]) assert.doesNotMatch(value, CF, value);
  }
});

test("the pin record neutralises the paths a move names as well", () => {
  // A file that only changed area is carried in lists of its own, and those
  // come out of the same repository-controlled pin as the added list.
  const sha = "abcdef1234567890abcdef1234567890abcdef12";
  const previous = buildPin([{ id: "a", path: "lib", files: [{ rel: "lib/a.js" }, { rel: "lib/su‮b/b.js" }] }], { sha });
  const next = buildPin([
    { id: "a", path: "lib", files: [{ rel: "lib/a.js" }] },
    { id: "b", path: "lib/su‮b", files: [{ rel: "lib/su‮b/b.js" }] },
  ], { sha });
  const delta = pinDelta(previous, next);

  const s = JSON.parse(pinJson(pinSummary({ previous, next, delta, path: PIN_PATH, dryRun: true })));

  assert.equal(s.delta.movedFiles, 1);
  const moved = s.delta.areas.flatMap((a) => [...a.movedIn, ...a.movedOut]);
  assert.equal(moved.length, 2, "the file is named on both sides of the move");
  for (const value of moved) assert.doesNotMatch(value, CF, value);
});

/* --- a tier that ran badly reaches the terminal too (#72) --- */

test("a degraded semantic tier is on the summary, not only in the map", () => {
  // The checker costs a few times a plain scan. On a measured 2,486-file React
  // repository it added 110 slots, every one of them read zero, and the summary
  // said nothing: the reader paid 24 seconds instead of 12 and had no way to
  // know the tier answered nothing. The map, `facts.json` and every area file
  // all said so; the terminal the caller was watching was the one surface that
  // did not.
  const lines = scanLines(
    summary({ semantic: "type-checked claims are not counted: 15% of type lookups resolved (low-resolution)" })
  );

  assert.ok(
    lines.includes("type-checked claims are not counted: 15% of type lookups resolved (low-resolution)"),
    lines.join("\n")
  );
});

test("a tier that ran cleanly, and one that never ran, say nothing", () => {
  // A clean tier is the tier working, and a scan that left it off never asked.
  // `null` is the only value a run produces for either, so the comparison is
  // against the sentence rather than against another falsy spelling of it.
  const lines = scanLines(summary({ semantic: null }));

  assert.ok(!lines.some((l) => l.startsWith("type-checked claims")), lines.join("\n"));
  assert.deepEqual(lines, scanLines(summary()));
});
