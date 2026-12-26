import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ANATOMIYA, BINARY, REL } from "../scripts/plugins.mjs";
import { parseSync } from "oxc-parser";
import { boundNames } from "../plugins/anatomiya/lib/walk.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIB = join(ANATOMIYA, "lib");

/**
 * Who imports whom, inside one directory. Node's own modules and the one npm
 * dependency are not part of this repository's shape.
 */
function graph(dir = LIB, { dynamic = true } = {}) {
  const edges = new Map();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".mjs"))) {
    const src = readFileSync(join(dir, file), "utf8");
    // Every spelling that closes a cycle, not just the one this repo writes
    // most: a bare `import "./x.mjs"` runs the module for its side effects and
    // a dynamic `import("./x.mjs")` is the form `hook-verbs.mjs` already uses,
    // quoted or as a template literal with no substitution. A cycle through
    // either would pass a check that only knew `from`. What a module costs to
    // load is its static imports alone, which `dynamic: false` asks.
    const spelling = dynamic
      ? /(?:from\s*|import\s+)["']\.\/([^"']+\.mjs)["']|import\s*\(\s*(?:["']\.\/([^"']+\.mjs)["']|`\.\/([^`$]+\.mjs)`)/g
      : /(?:from\s*|import\s+)["']\.\/([^"']+\.mjs)["']/g;
    const local = [...src.matchAll(spelling)].map((m) => m[1] ?? m[2] ?? m[3]);
    edges.set(file, [...new Set(local)]);
  }
  return edges;
}

/** Every cycle the edges hold, as a path each. */
function cyclesIn(edges) {
  const cycles = [];
  // Reset per root, so the report names every cycle rather than the first one
  // reached. A shared set stops the walk at a module some earlier root already
  // passed through, which is enough to fail the gate but not to fix it.
  let seen = new Set();
  const walk = (file, path) => {
    const at = path.indexOf(file);
    if (at !== -1) return void cycles.push([...path.slice(at), file].join(" -> "));
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of edges.get(file) || []) walk(next, [...path, file]);
  };
  for (const file of edges.keys()) {
    seen = new Set();
    walk(file, []);
  }
  return [...new Set(cycles)];
}

test("no module in lib imports its way back to itself", () => {
  // A cycle loads under ESM hoisting, so nothing fails at run time and the
  // first symptom is a module reading a half-initialised binding from a
  // partner that is still evaluating. `ruby.mjs` carried a comment refusing an
  // import for exactly this reason, and the comment was deleted in the same
  // change that took the import.
  assert.deepEqual(cyclesIn(graph()), []);
});

test("no script in scripts imports its way back to itself either", () => {
  // `scripts/` had no import graph of its own until the gates started sharing:
  // eleven files reach `entry.mjs`, `shipped.mjs` reads `validate.mjs`'s list
  // of loadable kinds, and `check-docs.mjs` runs `release.mjs`'s resolver. The
  // same hoisting applies, and one of these files runs in CI as the only thing
  // standing between a broken manifest and a release.
  const edges = graph(join(ROOT, "scripts"));

  assert.ok(edges.size > 0, "no scripts were read");
  assert.deepEqual(cyclesIn(edges), []);
});

/** Every module in `lib/` this one can reach, itself included. */
function reachedFrom(entry, edges = graph()) {
  const reached = new Set();
  const walk = (file) => {
    if (reached.has(file)) return;
    reached.add(file);
    for (const next of edges.get(file) || []) walk(next);
  };
  walk(entry);
  return reached;
}

// The three shells the pool forks, each with the body it hosts behind it.
const WORKERS = ["parse-worker.mjs", "tree-sitter-worker.mjs", "lexical-worker.mjs"];

test("no module the parse worker reaches imports node:child_process", () => {
  // A parse child loading every engine's rows reaches the two Ruby dimension
  // files, and those took their walkers from `ruby.mjs`, the module that
  // spawns Ruby. That put the spawn machinery and the inline prism script into
  // all eight forked workers, which is the exact cost `langs.mjs` and
  // `limits.mjs` exist to avoid. `ruby-walk.mjs` is the importable leaf.
  for (const worker of WORKERS) {
    const offenders = [...reachedFrom(worker)].filter((file) =>
      /from\s*["']node:child_process["']/.test(readFileSync(join(LIB, file), "utf8"))
    );
    assert.deepEqual(offenders, [], worker);
  }
});

test("every bridge that runs a child takes the guards from the one supervisor", () => {
  // The same rule read from the other end: `child.mjs` is where the spawn, the
  // stderr cap, the clocks and the kill live for all three bridges, so it is
  // also the module that must stay on the far side of the parse worker's walk.
  // A fourth engine that wrote the battery a fourth time would fail here.
  const edges = graph();

  for (const bridge of ["pool.mjs", "ruby.mjs", "semantic.mjs"]) {
    assert.ok(edges.get(bridge).includes("child.mjs"), `${bridge} guards a child of its own again`);
  }
  assert.equal(reachedFrom("parse-worker.mjs", edges).has("child.mjs"), false);
});

test("a signal goes to a child from the one function that sends it only where the child started", () => {
  // A kill of a child with no pid signals this process's own group, and a
  // guard written by hand at each site is one a new site forgets.
  // Not a signal to a child of this tool's: a probe of whether a pid is alive
  // (signal 0), and the handle `guardedChild` gives, whose `kill(reason)`
  // takes a reason and sends through the one function.
  const NOT_A_CHILD_SIGNAL = [/\bprocess\.kill\(pid, 0\)/g, /\bsup\.kill\(/g];
  const sites = [];
  for (const file of readdirSync(LIB).filter((f) => f.endsWith(".mjs"))) {
    for (const [i, line] of readFileSync(join(LIB, file), "utf8").split("\n").entries()) {
      if (NOT_A_CHILD_SIGNAL.reduce((left, allowed) => left.replace(allowed, ""), line).includes(".kill(")) sites.push(`${file}:${i + 1}`);
    }
  }
  assert.equal(sites.length, 1, `a kill outside signalChild: ${sites.join(", ")}`);
  assert.match(sites[0], /^child\.mjs:/);
});

/**
 * Every place outside `git.mjs` that carries on without an answer git could not
 * give, by file and function, with what it does then (F29): a question asked
 * with `unaskedAs`, a streamed read whose rejection it catches, and every test
 * of `Unasked`. SAYS SO: the caller degrades and its output says the read could
 * not be made. NOTHING DONE: nothing is written, moved or stated. STOP: the
 * function throws on every failure, in its own words, or passes the one git
 * could not be asked on. OPEN: not ruled yet.
 */
const UNASKED_HANDLED = {
  "authors.mjs authorsByFile": ["SAYS SO", "a history git could not be asked for is unread history, whatever HEAD says"],
  "authors.mjs headState": ["SAYS SO", "asked after the log failed; unasked, as any answer but exit code 1, keeps the history error on the map"],
  "authors.mjs shallowHistory": ["SAYS SO", "a count or a root not read leaves the clone shallow with that part null"],
  "changeset.mjs gainedByFile": ["SAYS SO", "null, which the check words as ranges that could not be read and the stop hook reads as nothing to ask"],
  "changeset.mjs changedFiles": ["SAYS SO", "not readable, and the check says the diff could not be read"],
  "changeset.mjs pendingPaths": ["SAYS SO", "null, which the check words as pending edits it could not list and the stop hook reads as nothing to ask"],
  "cochange-walk.mjs startCochange": ["SAYS SO", "a null tree beside the walk, which the record states as a tree that could not be read"],
  "check.mjs absentAt": ["SAYS SO", "null, and the placement finding is declined with a caveat"],
  "check.mjs addPairingFindings": ["SAYS SO", "null, and the caveat says the file list at HEAD could not be read, so no obligation was checked"],
  "check.mjs remoteSha": ["SAYS SO", "no commit to fetch, then the caveat that the base could not be fetched"],
  "check.mjs resolveBase": ["SAYS SO", "the shallow fetch: not fetched is the next candidate, then the same caveat"],
  "check.mjs trackedFiles": ["STOP", "passes the could-not-ask on; a listing git refused is read as a test being there and declines the placement"],
  "commands.mjs refreshLines": ["NOTHING DONE", "no line that git tracks the map, and a failed refresh is still said"],
  "commands.mjs runScan": ["NOTHING DONE", "the map is written either way, and the line about keeping it out of a commit, or the reason no refresh pins here, is left out"],
  "corpus.mjs lsFiles": ["STOP", "hands the stream's rejection to its caller, Unasked where git left no exit code"],
  "corpus.mjs rootAttributes": ["STOP", "throws where git could not be asked; an answer past the byte bound leaves the working tree's file to decide"],
  "history.mjs historyFields": ["SAYS SO", "rejects into the walk's error, which the summary and the record state"],
  "history.mjs isTracked": ["NOTHING DONE", "reads as tracked, so no store is written"],
  "history.mjs readBesides": ["NOTHING DONE", "no stamp, so nothing is replayed or kept and the plain walk answers"],
  "refresh-run.mjs committedTargets": ["NOTHING DONE", "reads as committed, so that copy is left alone"],
  "refresh-run.mjs followPin": ["SAYS SO", "the pin is held as unread; a pin that could not ask ends the worker"],
  "refresh-run.mjs gitBusy": ["NOTHING DONE", "reads as busy, and the worker leaves"],
  "refresh-run.mjs madeHereOnLine": ["SAYS SO", "the walk is unread and the pin is held as unread"],
  "refresh-run.mjs refreshRepository": ["NOTHING DONE", "reads as outside a checkout's root, and the worker leaves"],
  "refresh-run.mjs remoteTip": ["NOTHING DONE", "no remote named, so fewer candidates and no pin"],
  "refresh-run.mjs stampOf": ["NOTHING DONE", "no stamp, so no scan and no record"],
  "session-change.mjs gitDir": ["NOTHING DONE", "no git directory, so the stop asks nothing"],
  "session-change.mjs headMovesFromGit": ["NOTHING DONE", "no moves read, so no commit is charged to the turn"],
  "session-change.mjs gitChange": ["NOTHING DONE", "a checkout whose attributes git could not be asked for asks nothing, and the others are still read"],
};

test("outside git.mjs git is asked by the kind of question, and what carries on through unaskedAs, a stream's rejection or a test of Unasked is listed", () => {
  const raw = [];
  const found = new Set();
  for (const file of readdirSync(LIB).filter((name) => name.endsWith(".mjs") && name !== "git.mjs")) {
    let fn = null;
    for (const line of readFileSync(join(LIB, file), "utf8").split("\n")) {
      const named = /^(?:export )?(?:async )?function\*? (\w+)|^(?:export )?const (\w+) = /.exec(line);
      if (named) fn = named[1] ?? named[2];
      if (/^\s*(?:\/\/|\*|import )/.test(line)) continue;
      if (/\bgitBuffered\(|\banswered\(|\banswerWith\b/.test(line)) raw.push(`${file} ${fn}`);
      if (/\bunaskedAs\(|\bgitStreamed\(|instanceof Unasked/.test(line)) found.add(`${file} ${fn}`);
    }
  }
  assert.deepEqual(raw, [], "a raw result carries no exit code where git gave none: ask with ask() or askWhether(), which throw where git could not be asked (F29); and only a test scripts git in its place");
  const unlisted = [...found].filter((site) => !(site in UNASKED_HANDLED));
  assert.deepEqual(unlisted, [],
    `${unlisted.join(", ")}: this carries on where git could not be asked (F29). Add the function to UNASKED_HANDLED as SAYS SO ` +
    "(the output says the read could not be made), NOTHING DONE (nothing is written, moved or stated) or STOP. Anything else states or writes what git did not say.");
  assert.deepEqual(Object.keys(UNASKED_HANDLED).filter((site) => !found.has(site)), [], "listed, and no such place is left");
  for (const [site, [verdict, why]] of Object.entries(UNASKED_HANDLED)) {
    assert.ok(["SAYS SO", "NOTHING DONE", "STOP", "OPEN"].includes(verdict) && why.length > 0, site);
  }
  assert.deepEqual(Object.keys(UNASKED_HANDLED).filter((site) => UNASKED_HANDLED[site][0] === "OPEN"), [], "no place joins the list unruled");
});

// `.catch(() => null)` on a git reader took a `TypeError` along with `Unasked`
// and worded it as a listing git could not make, and the guard above could not
// see it: nothing on the line said `unaskedAs`. A rejection a git reader hands
// on is caught by the kind of error, never whole.
test("a git reader's rejection is caught by its kind, never whole", () => {
  const readers = [...readFileSync(join(LIB, "git.mjs"), "utf8").matchAll(/^export (?:async )?function (\w+)\(/gm)].map((m) => m[1]);
  assert.ok(readers.length >= 10, `read ${readers.length} git readers`);
  const call = new RegExp(`\\b(?:${readers.join("|")})\\([^;]*?\\)\\s*\\.catch\\(\\(\\)\\s*=>`, "g");
  const whole = [];
  for (const file of readdirSync(LIB).filter((name) => name.endsWith(".mjs") && name !== "git.mjs")) {
    const src = scan(readFileSync(join(LIB, file), "utf8"));
    for (const m of src.matchAll(call)) whole.push(`${file}:${src.slice(0, m.index).split("\n").length}`);
  }
  assert.deepEqual(whole, [], "catch with unaskedAs(value), which rethrows what is not an Unasked (F29)");
});

test("the writers do not reach the pipeline that produced the record", () => {
  // Three of the four readers of the old module wanted a writer or the caveat
  // table and paid a parser, a git runner and the whole registry for it. The
  // record is the only thing between the two halves, so the reach is the seam:
  // a writer that reaches back into the pipeline has taken a second way to
  // learn something the record already carries.
  assert.deepEqual([...reachedFrom("check-report.mjs")].sort(), [
    "check-report.mjs",
    "contained.mjs",
    "encode.mjs",
    "paths.mjs",
    "rules.mjs",
    "store.mjs",
    "targets.mjs",
  ]);
});

test("a slot's shape is one module that reads nothing of a repository, and the scan reaches no renderer for it", () => {
  // One definition of a slot for every reader, which every hook loads through the record.
  const edges = graph();
  assert.deepEqual([...reachedFrom("slot.mjs", edges)].sort(), ["gates.mjs", "slot.mjs"]);
  assert.equal(reachedFrom("scan.mjs", edges).has("render.mjs"), false, "scan.mjs reaches render.mjs");
});

test("the grammar deciding what a branch introduced reaches no git, no child and no disk, and only the judge reaches it", () => {
  // The identity of a site was pinned by comments in four other test files,
  // one citing a line that had moved, because the rule had no interface of its
  // own: the only way to run it was a repository committed twice. A leaf with a
  // namesake test is the fix, and it stays a leaf only while nothing but the
  // judge imports it and it imports nothing that reads a repository.
  const edges = graph();
  const reached = reachedFrom("introduced.mjs", edges);
  for (const module of ["git.mjs", "child.mjs", "corpus.mjs", "revision.mjs", "check.mjs"]) {
    assert.equal(reached.has(module), false, `introduced.mjs reaches ${module}`);
  }
  const importers = [...edges].filter(([, deps]) => deps.includes("introduced.mjs")).map(([file]) => file);
  assert.deepEqual(importers, ["judge.mjs"]);
});

test("the check and the end of a turn judge a file through one module", () => {
  // A second judge would drift from the first, and a session would be told to change a line the check passes.
  const edges = graph();
  const importers = [...edges].filter(([, deps]) => deps.includes("judge.mjs")).map(([file]) => file).sort();
  assert.deepEqual(importers, ["check.mjs", "session-judge.mjs"]);
});

test("the change set reaches no parser, no dimension and no writer, and the Stop hook does not load the check", () => {
  // The Stop hook needs two git readers, and taking them from the check loaded
  // 48 modules, the parser and every dimension among them, on every turn.
  const edges = graph();
  const reached = reachedFrom("changeset.mjs", edges);
  for (const module of ["parse.mjs", "dimensions.mjs", "render.mjs", "write.mjs", "check.mjs"]) {
    assert.equal(reached.has(module), false, `changeset.mjs reaches ${module}`);
  }
  for (const module of ["check.mjs", "judge.mjs", "parse.mjs", "session-judge.mjs"]) {
    assert.equal(reachedFrom("stop.mjs", edges).has(module), false, `stop.mjs reaches ${module}`);
  }
});

test("the change set and the Stop hook reach no dimension module at all", () => {
  const edges = graph();
  for (const from of ["changeset.mjs", "stop.mjs"]) {
    const dims = [...reachedFrom(from, edges)].filter((file) => file.startsWith("dimensions"));
    assert.deepEqual(dims, [], `${from} reaches ${dims.join(", ")}`);
  }
});

test("the repository reader takes the capability stems without the walker", () => {
  // The notice hook imports this module for `isCorpusPath`, and taking the
  // stems from the capability rows loaded the walker and oxc along with it.
  const reached = reachedFrom("corpus.mjs");
  for (const module of ["walk.mjs", "dimensions-capability.mjs", "dimensions.mjs"]) {
    assert.equal(reached.has(module), false, `corpus.mjs reaches ${module}`);
  }
});

// A field a row adds to a hit crossed the worker boundary only if the copy in
// `collectHits` named it, and nothing held that copy to what a reader reads:
// `nesting` was dropped once and the base-class row stated nothing. The table
// is one owner now, and this reads every field the fold takes off a hit; the
// check takes the same crossed hits through `collectHits`. `elsewhere` is the
// fold's own, since the obligation rows build their sites in pairing.mjs, and
// `at` is a grouped site the fold builds from a hit.
test("every field a reader takes off a site crossed the worker boundary, or is that reader's own", async () => {
  const { HIT_FIELDS } = await import("../plugins/anatomiya/lib/walk.mjs");
  const crossed = new Set(HIT_FIELDS.map(([name]) => name));
  // The floor is what stops the alias list going quiet: a spelling nobody
  // matches reads as nothing to hold, and nothing passes.
  const readers = [
    ["reduce.mjs", /\b(?:h|hit|at)\.([a-zA-Z]+)\b/g, new Set(["elsewhere"]), 5],
  ];
  for (const [file, alias, own, floor] of readers) {
    const src = scan(readFileSync(join(LIB, file), "utf8"));
    const read = new Set([...src.matchAll(alias)].map((m) => m[1]));

    assert.ok(read.size >= floor, `${file} reads only ${[...read].join(", ")}`);
    assert.deepEqual([...read].filter((f) => !crossed.has(f) && !own.has(f)).sort(), [], file);
  }
});

// The check and the row tests took raw hits while the scan took what crossed, so a field the
// boundary dropped worked in both and was missing from the map.
// The oxc bridge handed a row three fields, the prism bridge one, the tree bridge four and the check four, so a
// row reading `facets` counted in the check and saw `undefined` in the scan, with no error either side. Every
// caller builds the context through the one table now, and this reads each call's third argument.
test("every bridge and the check hand a row its file context through fileContext", () => {
  const thirdArgOf = (src, call) => {
    const args = [];
    let depth = 0;
    let at = src.indexOf("(", call) + 1;
    let start = at;
    for (; at < src.length; at++) {
      const c = src[at];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") {
        if (depth === 0) break;
        depth--;
      } else if (c === "," && depth === 0) {
        args.push(src.slice(start, at).trim());
        start = at + 1;
      }
    }
    args.push(src.slice(start, at).trim());
    return args[2] ?? null;
  };
  const wrong = [];
  let calls = 0;
  for (const file of readdirSync(LIB).filter((f) => f.endsWith(".mjs") && f !== "walk.mjs")) {
    const src = scan(readFileSync(join(LIB, file), "utf8"));
    for (const m of src.matchAll(/\b(?:collectHits|hitsOf)\(/g)) {
      calls++;
      const extra = thirdArgOf(src, m.index);
      // `introduced.mjs`'s own `hitsOf` hands its `extra` on; the semantic job's rows read no file context.
      if (extra !== null && extra !== "extra" && !extra.startsWith("fileContext(")) wrong.push(`${file}: ${extra.slice(0, 60)}`);
    }
  }
  assert.ok(calls >= 6, `read ${calls} calls`);
  assert.deepEqual(wrong, []);
});

test("a row is run through hit collection alone, by the scan, the check and the tests", () => {
  const lib = readdirSync(LIB).filter((f) => f.endsWith(".mjs") && /\.run\(/.test(scan(readFileSync(join(LIB, f), "utf8"))));
  assert.deepEqual(lib, ["walk.mjs"]);
  const TEST = join(ROOT, "test");
  // walk.test.mjs holds the walk itself, and a row's refusal of a missing input is asserted where it throws.
  const tests = readdirSync(TEST)
    .filter((f) => f.endsWith(".test.mjs") && f !== "walk.test.mjs")
    .flatMap((f) => readFileSync(join(TEST, f), "utf8").split("\n").filter((line) => /\.run\(/.test(line) && !/assert\.throws/.test(line)).map((line) => `${f}: ${line.trim()}`));
  assert.deepEqual(tests, []);
});

// The filename row's sentence was rebuilt in the check from the template
// alone, skipping the two rules `claimFor` carries, and C25 records that
// duplication producing a defect once. The judge words every learned row
// through its owner now.
test("the judge words a learned row's claim through its owner", () => {
  const src = scan(readFileSync(join(LIB, "judge.mjs"), "utf8"));
  const naming = /import \{([^}]*)\} from "\.\/dimensions-naming\.mjs"/.exec(src);
  assert.ok(naming, "judge.mjs imports the naming registry");
  const names = naming[1].split(",").map((s) => s.trim());
  assert.ok(names.includes("claimFor"), names.join(", "));
  assert.ok(!names.includes("fillClass"), "the template is filled by its owner, not here");
  assert.doesNotMatch(src, /claimTemplate/);
});

test("whether a row is asked of a file is read in one module", () => {
  // The scan, the fold and the check each held a copy of these gates, and a
  // copy one of them missed made the map and the check disagree with no error.
  const readers = readdirSync(LIB)
    .filter((f) => f.endsWith(".mjs") && /\.(?:blindWhenStripped|needsTypeSyntax)\b/.test(scan(readFileSync(join(LIB, f), "utf8"))))
    .sort();
  // dimensions.mjs refuses a malformed declaration at load, walk.mjs answers the question.
  assert.deepEqual(readers, ["dimensions.mjs", "walk.mjs"]);
});

test("the parse worker does not reach the registry", () => {
  // The worker runs the tree rows off `dimensionsFor` and nothing else: an
  // obligation has no program to run against and a filename row answers off
  // the corpus, so composing all three in eight forked children buys nothing.
  for (const worker of WORKERS) assert.equal(reachedFrom(worker).has("registry.mjs"), false, worker);
});

test("a parser is loaded by the body that parses with it, and by no other module", () => {
  // Statically imported anywhere, a runtime that is not installed is a module
  // that will not load: the worker would not start, and no file could say why.
  const loads = (file) => /import\(\s*["']web-tree-sitter["']\s*\)|from\s*["']web-tree-sitter["']/.test(readFileSync(join(LIB, file), "utf8"));
  assert.deepEqual(readdirSync(LIB).filter((f) => f.endsWith(".mjs") && loads(f)), ["tree-sitter-runtime.mjs"]);
  assert.doesNotMatch(readFileSync(join(LIB, "tree-sitter-runtime.mjs"), "utf8"), /from\s*["']web-tree-sitter["']/);
});

// What only a tree-sitter read needs: the engine's body, its rows, its walk and the tables behind them.
const TREE_SITTER_ONLY = ["csharp-directives.mjs", "dimensions-tree.mjs", "inert-tree.mjs", "tree-facets.mjs", "tree-shapes.mjs", "tree-sitter-file.mjs", "tree-sitter-runtime.mjs", "tree-walk.mjs"];

test("a Ruby shard thread loads the prism rows and no other engine's", () => {
  // The thread's heap hold is sized over what its own modules hold (`heldHeap`),
  // so a module it loads and never calls is taken out of every file's margin.
  // Measured on Linux arm64, Node 24, median of 20 threads: 8.09 MB used once
  // `dimensions.mjs` is loaded with every engine's rows, 7.43 MB with the prism tables alone.
  const loaded = reachedFrom("ruby-shard.mjs", graph(LIB, { dynamic: false }));
  assert.deepEqual([...TREE_SITTER_ONLY, "dimensions.mjs"].filter((file) => loaded.has(file)), []);
});

test("a JavaScript parse child loads the oxc rows and no tree-sitter module or prism row", () => {
  const loaded = reachedFrom("parse-worker.mjs", graph(LIB, { dynamic: false }));
  const others = [...TREE_SITTER_ONLY, "dimensions.mjs", "dimensions-ruby.mjs", "dimensions-rails.mjs"];
  assert.deepEqual(others.filter((file) => loaded.has(file)), []);
  assert.ok(loaded.has("dimensions-base.mjs"));
});

test("a parse child that reads no component loads no component scanner, and no child loads another engine's body", () => {
  // Counted from each shell's static imports: what a child holds before its first file.
  const loads = (shell) => reachedFrom(shell, graph(LIB, { dynamic: false }));
  assert.deepEqual(["blank.mjs", "script-blocks.mjs", "csharp-directives.mjs", "tree-sitter-file.mjs"].filter((file) => loads("parse-worker.mjs").has(file)), []);
  // The oxc naming rows too: a URL row over tree-sitter takes its path words from the stems leaf.
  assert.deepEqual(["script-blocks.mjs", "parse-file.mjs", "dimensions-base.mjs", "dimensions-naming.mjs", "dimensions-jsx.mjs"].filter((file) => loads("tree-sitter-worker.mjs").has(file)), []);
  // Loaded on the first component instead, by the body that reads one.
  assert.ok(reachedFrom("parse-worker.mjs").has("script-blocks.mjs"));
});

test("no JavaScript row names a site by its function alone, without the class around it", () => {
  // Two classes each holding a `run` are one place by the bare name, and the
  // check then matches a new copy to the old one and reports the old line.
  const bare = [];
  for (const file of ["dimensions-base.mjs", "dimensions-extra.mjs", "dimensions-jsx.mjs", "dimensions-capability.mjs"]) {
    const src = readFileSync(join(LIB, file), "utf8");
    for (const m of src.matchAll(/where(?::|\s*=)\s*declName\(ctx\.\w+\)/g)) bare.push(`${file}: ${m[0]}`);
  }
  assert.deepEqual(bare, []);
});

test("a module that branches on a row's kind loads the registry that stamps it", () => {
  // `stampKind` writes the field in place while the registry is assembled, so
  // a reader that never loads it reads undefined off a tree row and takes the
  // other branch without a word. `dimensions.mjs` writes the stamp and
  // `registry.mjs` runs it, which is where both of them read the field.
  const offenders = [];
  for (const [file, imports] of graph()) {
    if (file === "dimensions.mjs" || file === "registry.mjs") continue;
    if (!/\b(?:d|dim|dimension|row)\.kind\b/.test(readFileSync(join(LIB, file), "utf8"))) continue;
    if (!imports.includes("registry.mjs")) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});

/**
 * The bodies of the named exports in one lib module, keyed by name.
 *
 * Read from source, because what is under test is which runner a function
 * reaches for, and both runners answer the same values.
 */
function bodies(file) {
  const src = readFileSync(join(LIB, file), "utf8");
  const out = new Map();
  for (const m of src.matchAll(/^(?:export )?(?:async )?function (\w+)\(/gm)) {
    const start = m.index;
    const next = src.slice(start + 1).search(/^(?:export )?(?:async )?function \w+\(/m);
    out.set(m[1], next === -1 ? src.slice(start) : src.slice(start, start + 1 + next));
  }
  return out;
}

test("every git read that grows with the repository is streamed, never buffered", () => {
  // Measured: `execFile` throws `RangeError: Invalid string length` from
  // inside Node's own exit handler, `maxBuffer` does not protect against it,
  // and V8 caps any string at 0x1fffffe8 bytes. Both runners answer the same
  // values on a small repository, so the only thing that says which one a
  // function used is the call it makes.
  const git = bodies("git.mjs");
  const changeset = bodies("changeset.mjs");

  for (const [name, body] of [
    ["filesAt", git.get("filesAt")],
    ["pathSet", git.get("pathSet")],
    ["changedSinceWorktree", git.get("changedSinceWorktree")],
    ["diffRange", git.get("diffRange")],
    ["changedFiles", changeset.get("changedFiles")],
  ]) {
    assert.ok(body, `${name} is not a named function any more`);
    assert.doesNotMatch(body, /gitBuffered\(/, `${name} buffers a listing that grows with the repository`);
  }
});

test("the bounded git reads stay on the buffered runner", () => {
  // The split is real rather than incidental: a blob, a ref and one sha are
  // bounded by what they are, and streaming them buys nothing.
  const git = bodies("git.mjs");

  for (const name of ["showBlob", "commitAt", "mergeBase", "shaReachable"]) {
    assert.match(git.get(name), /gitBuffered\(/, `${name} left the runner it belongs on`);
  }
});

/**
 * The names the roster module defines, wherever they are read.
 *
 * `render.mjs` re-exported four of them so its own callers could keep taking
 * them from there, which is two homes for one name: a reader who greps for
 * `plural` finds the definition, the pass-through and importers of each, and
 * nothing says which is the one to add the next name beside.
 */
const ROSTER_NAMES = ["kindsLine", "layoutSummary", "namesakeClause", "plural", "renderLayout", "ROOT_LABEL"];

function sourceFiles() {
  // The marketplace's own directories, and the plugin's.
  // Answered with slashes on every platform: `readdirSync` gives the host's
  // separator, and every rule below compares what comes back against a path
  // this repository spells one way. On Windows the module allowed to hold the
  // plugin path was reported as breaking its own rule, and the filter for what
  // the plugin ships matched none of it.
  return ["scripts", "test", `${REL.anatomiya}/bin`, `${REL.anatomiya}/commands`, `${REL.anatomiya}/hooks`, `${REL.anatomiya}/lib`].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true })
      .filter((name) => typeof name === "string" && name.endsWith(".mjs"))
      .map((name) => `${dir}/${name.split(/[\\/]/).join("/")}`)
  );
}

/**
 * The source with its comments blanked, and its string bodies too when asked.
 *
 * Blanked rather than cut, so every offset still lines up with the file a
 * reader opens. The `/` is the whole difficulty: it opens a regular expression
 * only where a value cannot already be sitting to its left, and a stripper that
 * skips that test reads `/(["'])/` as the start of a string and blanks the rest
 * of the file, which is a rule that passes because it saw nothing. A template's
 * `${...}` is code and stays whatever is asked for, since the path a rule looks
 * for can be spelled in either half.
 */
function scan(src, { strings = false } = {}) {
  const blank = (text) => text.replace(/[^\n]/g, " ");
  let out = "";
  let prev = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const two = src.slice(i, i + 2);
    if (two === "//") {
      const stop = src.indexOf("\n", i);
      const end = stop === -1 ? src.length : stop;
      out += blank(src.slice(i, end));
      i = end;
      continue;
    }
    if (two === "/*") {
      const stop = src.indexOf("*/", i + 2);
      const end = stop === -1 ? src.length : stop + 2;
      out += blank(src.slice(i, end));
      i = end;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      const body = src.slice(i + 1, Math.min(j, src.length));
      out += c + (strings ? blank(body) : body) + (j < src.length ? c : "");
      prev = c;
      i = Math.min(j + 1, src.length);
      continue;
    }
    if (c === "`") {
      out += c;
      let j = i + 1;
      while (j < src.length && src[j] !== "`") {
        if (src[j] === "\\") {
          out += "  ";
          j += 2;
          continue;
        }
        if (src.slice(j, j + 2) === "${") {
          // The expression is code: copied through, with its own braces
          // counted so a nested object literal does not end it early. Counting
          // starts at the brace and not at the `$`, or the first pass sees no
          // brace, leaves the depth at zero and ends the expression on the
          // character that opened it.
          let depth = 0;
          const from = j;
          j += 1;
          do {
            if (src[j] === "{") depth++;
            else if (src[j] === "}") depth--;
            j++;
          } while (j < src.length && depth > 0);
          out += scan(src.slice(from, j), { strings });
          continue;
        }
        out += strings ? (src[j] === "\n" ? "\n" : " ") : src[j];
        j++;
      }
      out += j < src.length ? "`" : "";
      prev = "`";
      i = Math.min(j + 1, src.length);
      continue;
    }
    // A value to the left means division; anything else means a literal.
    if (c === "/" && !/[\w$)\]]/.test(prev)) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length && (inClass || src[j] !== "/")) {
        if (src[j] === "\\") j += 2;
        else {
          if (src[j] === "[") inClass = true;
          else if (src[j] === "]") inClass = false;
          else if (src[j] === "\n") break;
          j++;
        }
      }
      out += blank(src.slice(i, Math.min(j + 1, src.length)));
      prev = "/";
      i = Math.min(j + 1, src.length);
      continue;
    }
    out += c;
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

test("a roster name is taken from the module that defines it and from no other", () => {
  const wrong = [];
  for (const rel of sourceFiles()) {
    const src = readFileSync(join(ROOT, rel), "utf8");
    for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
      const names = m[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean);
      const taken = names.filter((n) => ROSTER_NAMES.includes(n));
      if (taken.length > 0 && !m[2].endsWith("render-layout.mjs")) wrong.push(`${rel}: ${taken.join(", ")} from ${m[2]}`);
    }
  }

  assert.deepEqual(wrong, []);
});

test("no file under scripts/ hardcodes the rules or store directory instead of importing it", () => {
  // A comment cannot import a constant: the only file left here names
  // `.claude/rules/` in a prose aside about a past bash-output miscount.
  const EXEMPT = new Set(["scripts/measure-delivery.mjs"]);
  const offenders = [];
  for (const rel of sourceFiles().filter((f) => f.split(/[\\/]/)[0] === "scripts")) {
    // The listing carries the host's separator and this set is written in the
    // one every other path here uses, so the exemption is looked up in posix.
    if (EXEMPT.has(rel.split(/[\\/]/).join("/"))) continue;
    const src = readFileSync(join(ROOT, rel), "utf8");
    if (src.includes(".claude/rules") || src.includes(".claude/anatomiya")) offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});

test("no repository-relative plugin path is spelled outside the one module that holds it", () => {
  // The move that put the plugins under `plugins/` had to find every file that
  // spelled the path by hand. What this covers is the repository-relative
  // spelling, the one a constant can carry: a relative import cannot go through
  // one, so `../plugins/anatomiya/lib/x.mjs` in a test is a specifier rather
  // than a second copy of the fact.
  //
  // What it cannot see is the other direction. Routing a string through `REL`
  // satisfies this rule whether or not the string was ever this repository's
  // path, and a sweep did exactly that to four fixtures: a module specifier in
  // a synthetic corpus, a `bin` on a fixture PATH, a scanned repository's own
  // source directory. Each still passed, and each had stopped testing what its
  // name says. A path inside a fixture tree is that tree's, not ours.
  const offenders = [];
  for (const rel of sourceFiles()) {
    if (rel === "scripts/plugins.mjs") continue;
    // Code, not prose: a comment naming the directory is documentation, and
    // saying `${REL.anatomiya}` in a sentence would make it worse. What this is
    // about is a second place the program itself reads the path from.
    const src = scan(readFileSync(join(ROOT, rel), "utf8"));
    // `"./plugins/anatomiya"` is the idiomatic spelling and the first pattern
    // here missed it, and a path handed to `join` a segment at a time is the
    // same fact spelled without a slash in it.
    if (/["'`](?:\.\/)?plugins\/anatomiya\b/.test(src)) offenders.push(rel);
    else if (/["'`]plugins["'`]\s*,\s*["'`]anatomiya["'`]/.test(src)) offenders.push(rel);
  }

  assert.ok(sourceFiles().length > 50, "no source files were read");
  assert.deepEqual(offenders, []);
});

/**
 * Every name one module offers the rest of the repository.
 *
 * Read off the module rather than listed here, so a name added to it is
 * covered by the rule the moment it exists.
 */
function exportedBy(rel) {
  // Blanked first: a test's fixture source carries `export` lines inside a
  // template literal, and those are the fixture's exports, not the file's.
  const src = scan(readFileSync(join(ROOT, rel), "utf8"), { strings: true });
  const names = new Set();
  for (const [, name] of src.matchAll(/^export\s+(?:async\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(name);
  // The list form too, by the name it exports under: `export { a as b }`
  // offers `b`, and `hook.mjs` offers `SETTINGS_PATH` this way.
  for (const [, list] of src.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const entry of list.split(",")) {
      const name = entry.trim().split(/\s+as\s+/).at(-1);
      if (name) names.add(name);
    }
  }
  return names;
}

// A name imported nowhere and declared nowhere is a `ReferenceError` waiting
// for the one run that gets that far. `scripts/ab.mjs` carried one for a whole
// review round: its old path constant was replaced by this module's `BINARY`
// and the import was never added, and the arg gate three lines above it made
// the script look healthy to everything that ran it.
test("a name this repository's own module offers is imported where it is used, not assumed", () => {
  const offered = exportedBy("scripts/plugins.mjs");
  assert.ok(offered.size > 0, "read no exported names");
  const assumed = [];
  for (const rel of sourceFiles()) {
    if (rel === "scripts/plugins.mjs") continue;
    // Strings blanked as well: `installed` is a word an assertion sentence
    // uses far more often than this repository's function of that name.
    const src = scan(readFileSync(join(ROOT, rel), "utf8"), { strings: true });
    for (const name of offered) {
      if (!new RegExp(`\\b${name}\\b`).test(src)) continue;
      const imported = new RegExp(`import[^;]*\\b${name}\\b[^;]*from`).test(src);
      const declared = new RegExp(`(?:const|let|var|function|class)\\s+${name}\\b|\\b${name}\\s*[,}][^=]*=\\s`).test(src);
      if (!imported && !declared) assumed.push(`${rel}: ${name}`);
    }
  }

  assert.deepEqual(assumed, []);
});

// An export nobody reads is interface with no caller: it widens what the module
// promises, C19 counts it as a site, and nothing keeps it honest. The registry
// gates stay exported standalone so a failure names the rule under test, and
// each has a test reading it. Read by word rather than by import edge, because
// tests reach some names through a namespace or a dynamic import; a name two
// files both export passes on the other's use, which only makes this lenient.
test("every export is read somewhere outside its own file", () => {
  assert.ok(exportedBy(`${REL.anatomiya}/lib/settings.mjs`).has("SETTINGS_PATH"), "the list form of export is read");
  const files = sourceFiles();
  assert.ok(files.length >= 100, `read ${files.length} files`);
  const texts = files.map((rel) => [rel, scan(readFileSync(join(ROOT, rel), "utf8"), { strings: true })]);
  const unread = [];
  for (const rel of files) {
    for (const name of exportedBy(rel)) {
      const word = new RegExp(`\\b${name.replace(/\$/g, "\\$")}\\b`);
      if (!texts.some(([other, text]) => other !== rel && word.test(text))) unread.push(`${rel}: ${name}`);
    }
  }

  assert.deepEqual(unread, []);
});

// The binary listed its verbs three times: the table, a dispatch chain of
// named arms ending in a bare else that scanned, and the usage text. A verb
// added to the table with no arm silently scanned. The usage stays a
// hand-written subset (A24); the table is the one reachable owner, so every
// verb in it carries its own arm.
test("every verb the binary declares carries its own arm in the one table", () => {
  const src = readFileSync(BINARY, "utf8");
  const { program } = parseSync("anatomiya.mjs", src, { sourceType: "module" });
  const table = program.body
    .flatMap((n) => (n.type === "VariableDeclaration" ? n.declarations : []))
    .find((d) => d.id.type === "Identifier" && d.id.name === "COMMANDS");
  assert.ok(table && table.init.type === "ObjectExpression", "COMMANDS is an object literal");
  const keyOf = (p) => p.key.name ?? p.key.value;
  const verbs = table.init.properties.map((p) => [keyOf(p), p.value]);
  assert.ok(verbs.length >= 5, `read ${verbs.length} verbs`);
  for (const [verb, value] of verbs) {
    const keys = value.type === "ObjectExpression" ? value.properties.map(keyOf) : [];
    assert.ok(keys.includes("run"), `${verb} carries no run`);
  }
  // A command is imported inside the arm that runs it, so no arm can exist
  // outside the table for a verb to fall through to, and a hook loads only its
  // own. The binary itself imports only the node floor, which imports nothing
  // and parses on any node, and loads what reading argv and the never-fail
  // boundary need once the floor has passed: the targets leaf is the names
  // `--targets` takes, and the encoder is what a refusal quoting argv is
  // printed through, which the hook module loads already. The offsets are
  // asserted first: compared against undefined, every import would read as inside.
  const own = program.body.filter((n) => n.type === "ImportDeclaration").map((n) => n.source.value);
  assert.deepEqual(own, ["../lib/node-floor.mjs"]);
  assert.match(readFileSync(join(LIB, "node-floor.mjs"), "utf8"), /^(?![\s\S]*\bimport\b)/, "the floor imports nothing");
  assert.ok(Number.isInteger(table.init.start) && Number.isInteger(table.init.end), "the table carries offsets");
  const loads = [...scan(src).matchAll(/\bimport\(\s*"([^"]+)"/g)];
  assert.ok(loads.length >= verbs.length, `read ${loads.length} arm imports`);
  const outside = loads.filter((m) => m.index < table.init.start || m.index >= table.init.end).map((m) => m[1]);
  assert.deepEqual(outside.sort(), ["../lib/encode.mjs", "../lib/payload.mjs", "../lib/targets.mjs"]);
});

/**
 * What one verb of the binary loads: the binary's own imports and the modules
 * its arm imports, followed through static imports only. A dynamic import in a
 * function body loads when that function runs, not when its module does, so
 * `lazy` also follows those at every depth.
 */
function armReach(verb, { lazy = false } = {}) {
  const src = readFileSync(BINARY, "utf8");
  const { program } = parseSync("anatomiya.mjs", src, { sourceType: "module" });
  const table = program.body
    .flatMap((n) => (n.type === "VariableDeclaration" ? n.declarations : []))
    .find((d) => d.id.type === "Identifier" && d.id.name === "COMMANDS");
  const arm = table.init.properties.find((p) => (p.key.name ?? p.key.value) === verb).value;
  const roots = [
    ...program.body.filter((n) => n.type === "ImportDeclaration").map((n) => n.source.value),
    ...[...(src.slice(0, table.init.start) + src.slice(table.init.end)).matchAll(/\bimport\(\s*"([^"]+)"/g)].map((m) => m[1]),
    ...[...src.slice(arm.start, arm.end).matchAll(/\bimport\s*\(\s*(?:["']([^"']+)["']|`([^`$]+)`)\s*\)/g)].map((m) => m[1] ?? m[2]),
  ].map((spec) => spec.replace(/^\.\.\/lib\//, ""));
  const edges = graph(LIB, { dynamic: lazy });
  // readiness.mjs's lazy imports serve the engine probes, which no hook runs.
  if (lazy) edges.set("readiness.mjs", graph(LIB, { dynamic: false }).get("readiness.mjs"));
  return new Set(roots.flatMap((root) => [...reachedFrom(root, edges)]));
}

// Written out rather than counted, so a module joining the echo's load shows by name.
const ECHO_LOADS = [
  "contained.mjs",
  "encode.mjs",
  "facts.mjs",
  "gates.mjs",
  "hook-verbs.mjs",
  "hook.mjs",
  "node-floor.mjs",
  "paths.mjs",
  "payload.mjs",
  "rules.mjs",
  "slot.mjs",
  "store.mjs",
  "targets.mjs",
  "worktree.mjs",
];

test("a hook verb loads none of the scan, the check or the parser", () => {
  // Counted from each verb's imports, its function's lazy ones included: none
  // of the heavy modules, no oxc, and the echo's exact static list. A hook runs
  // on every tool call, and the binary once imported every command up front,
  // oxc's native binding among them.
  for (const verb of ["echo", "notice", "allow", "reuse", "refresh"]) {
    const reached = armReach(verb, { lazy: true });
    assert.ok(reached.has("payload.mjs"), `${verb}: the binary's own imports were not read`);
    for (const heavy of ["scan.mjs", "parse.mjs", "walk.mjs", "dimensions.mjs", "reduce.mjs", "check.mjs"]) {
      assert.equal(reached.has(heavy), false, `${verb} reaches ${heavy}`);
    }
    const oxc = [...reached].filter((f) => /(?:from|import|require|\))\s*\(?\s*["']oxc-parser["']/.test(readFileSync(join(LIB, f), "utf8")));
    assert.deepEqual(oxc, [], `${verb} loads oxc`);
  }
  assert.deepEqual([...armReach("echo")].sort(), ECHO_LOADS);
  // The other arms by count, before any lazy import and with each followed (A100).
  const sizes = (opts) => Object.fromEntries(["echo", "notice", "allow", "reuse", "refresh"].map((verb) => [verb, armReach(verb, opts).size]));
  assert.deepEqual(sizes(), { echo: 14, notice: 14, allow: 14, reuse: 14, refresh: 35 });
  assert.deepEqual(sizes({ lazy: true }), { echo: 56, notice: 56, allow: 56, reuse: 56, refresh: 35 });
  assert.ok(armReach("notice", { lazy: true }).has("precedent.mjs"), "the notice's lazy import was not followed");
  assert.ok(armReach("reuse", { lazy: true }).has("stop.mjs"), "the stop's lazy import was not followed");
  // The refresh's worker is started by every session start, and most find the map current: the scan loads with the first one it runs.
  const worker = armReach("refresh-run");
  for (const heavy of ["commands.mjs", "scan.mjs", "parse.mjs", "walk.mjs", "dimensions.mjs", "reduce.mjs", "check.mjs", "write.mjs"]) {
    assert.equal(worker.has(heavy), false, `refresh-run loads ${heavy} before it has a scan to run`);
  }
  assert.ok(armReach("refresh-run", { lazy: true }).has("scan.mjs"), "the worker's lazy import was not followed");
  // The find arm: the index reader and the query side, and none of the scan behind the other commands,
  // since the reuse check's reason sends the subagent to it up to three times per ask (A124).
  const find = armReach("find", { lazy: true });
  for (const heavy of ["scan.mjs", "parse.mjs", "walk.mjs", "dimensions.mjs", "reduce.mjs", "check.mjs", "write.mjs", "commands.mjs"]) {
    assert.equal(find.has(heavy), false, `find reaches ${heavy}`);
  }
  assert.ok(find.has("find-command.mjs") && find.has("find.mjs"), "the find arm was not followed");
});

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/**
 * Every read in a module that no scope in reach declares, where a block in the
 * same module does.
 *
 * Resolved the way the engine resolves it: a block, a `for` head, a `switch`,
 * a `catch`, a function and a named class expression each open a scope, `var`
 * hoists to the nearest function or the module, an import or a top-level
 * declaration is the module's, and so is every global node provides. `typeof`
 * is left alone, since it never throws. What is left is a name that exists in
 * the file and not where it is read, which is the one shape `node --check`
 * passes and the first run to get there throws on.
 */
function readOutsideTheirBlock(src, file) {
  const { program } = parseSync(file, src, { sourceType: "module" });
  const inBlocks = new Set();
  const out = [];
  const lineOf = (offset) => src.slice(0, offset).split("\n").length;
  const open = (parent, kind) => ({ names: new Set(), parent, kind });
  const resolves = (name, scope) => {
    for (let s = scope; s; s = s.parent) if (s.names.has(name)) return true;
    return false;
  };
  // What a statement list declares into the scope holding it, ahead of the
  // walk, so a read above its declaration still resolves.
  const hoist = (stmts, scope, block) => {
    for (let stmt of stmts) {
      if (stmt.type === "ExportNamedDeclaration" || stmt.type === "ExportDefaultDeclaration") stmt = stmt.declaration;
      if (!stmt) continue;
      const names = [];
      if (stmt.type === "VariableDeclaration" && stmt.kind !== "var") for (const d of stmt.declarations) boundNames(d.id, names);
      else if (stmt.type === "FunctionDeclaration" || stmt.type === "ClassDeclaration") {
        if (stmt.id) names.push(stmt.id.name);
      } else if (stmt.type === "ImportDeclaration") for (const sp of stmt.specifiers) names.push(sp.local.name);
      for (const n of names) {
        scope.names.add(n);
        if (block) inBlocks.add(n);
      }
    }
  };
  // `var` declared anywhere below, short of the next function.
  const hoistVars = (node, scope) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) hoistVars(n, scope);
      return;
    }
    if (FUNCTIONS.has(node.type)) return;
    if (node.type === "VariableDeclaration" && node.kind === "var") {
      for (const d of node.declarations) for (const n of boundNames(d.id)) scope.names.add(n);
    }
    for (const k of Object.keys(node)) if (k !== "type") hoistVars(node[k], scope);
  };
  // A pattern binds names the scope already holds, and reads only what its
  // defaults and computed keys say.
  const visitPattern = (p, scope) => {
    if (!p) return;
    switch (p.type) {
      case "AssignmentPattern":
        visitPattern(p.left, scope);
        return visit(p.right, scope);
      case "ObjectPattern":
        for (const q of p.properties) {
          if (q.type === "RestElement") visitPattern(q.argument, scope);
          else {
            if (q.computed) visit(q.key, scope);
            visitPattern(q.value, scope);
          }
        }
        return;
      case "ArrayPattern":
        for (const el of p.elements) visitPattern(el, scope);
        return;
      case "RestElement":
        return visitPattern(p.argument, scope);
    }
  };
  const visit = (node, scope) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) visit(n, scope);
      return;
    }
    switch (node.type) {
      case "Identifier":
        if (!resolves(node.name, scope) && inBlocks.has(node.name)) out.push({ name: node.name, line: lineOf(node.start) });
        return;
      case "BlockStatement":
      case "StaticBlock": {
        const inner = open(scope, "block");
        hoist(node.body, inner, true);
        return visit(node.body, inner);
      }
      case "SwitchStatement": {
        visit(node.discriminant, scope);
        const inner = open(scope, "block");
        hoist(node.cases.flatMap((c) => c.consequent), inner, true);
        for (const c of node.cases) {
          visit(c.test, inner);
          visit(c.consequent, inner);
        }
        return;
      }
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement": {
        const inner = open(scope, "block");
        const head = node.init ?? node.left;
        if (head && head.type === "VariableDeclaration") hoist([head], inner, true);
        visit(head, inner);
        visit(node.test, inner);
        visit(node.update, inner);
        visit(node.right, inner);
        return visit(node.body, inner);
      }
      case "CatchClause": {
        const inner = open(scope, "block");
        for (const n of boundNames(node.param)) {
          inner.names.add(n);
          inBlocks.add(n);
        }
        visitPattern(node.param, inner);
        return visit(node.body, inner);
      }
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression": {
        const inner = open(scope, "function");
        if (node.type === "FunctionExpression" && node.id) inner.names.add(node.id.name);
        for (const p of node.params) for (const n of boundNames(p)) inner.names.add(n);
        hoistVars(node.body, inner);
        for (const p of node.params) visitPattern(p, inner);
        if (node.body.type === "BlockStatement") {
          hoist(node.body.body, inner, false);
          return visit(node.body.body, inner);
        }
        return visit(node.body, inner);
      }
      case "VariableDeclaration":
        for (const d of node.declarations) {
          visitPattern(d.id, scope);
          visit(d.init, scope);
        }
        return;
      case "ClassDeclaration":
        visit(node.superClass, scope);
        return visit(node.body, scope);
      case "ClassExpression": {
        const inner = open(scope, "block");
        if (node.id) inner.names.add(node.id.name);
        visit(node.superClass, inner);
        return visit(node.body, inner);
      }
      case "UnaryExpression": {
        // `typeof x` answers "undefined" for a name nothing declares, with or
        // without the parentheses oxc keeps as a node of their own.
        let asked = node.argument;
        while (asked.type === "ParenthesizedExpression") asked = asked.expression;
        if (node.operator === "typeof" && asked.type === "Identifier") return;
        return visit(node.argument, scope);
      }
      case "MethodDefinition":
      case "PropertyDefinition":
      case "Property":
        if (node.computed) visit(node.key, scope);
        return visit(node.value, scope);
      case "MemberExpression":
        visit(node.object, scope);
        if (node.computed) visit(node.property, scope);
        return;
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "BreakStatement":
      case "ContinueStatement":
      case "MetaProperty":
        return;
      case "ExportNamedDeclaration":
      case "ExportDefaultDeclaration":
        return visit(node.declaration, scope);
      case "LabeledStatement":
        return visit(node.body, scope);
      default:
        for (const k of Object.keys(node)) if (k !== "type") visit(node[k], scope);
    }
  };
  const module = open(null, "module");
  // What the running node provides as a global is in reach everywhere, so a
  // local named after one shadows it inside its block and nothing else
  // changes. The set is this node's rather than a list kept here, which is the
  // one fact about it a reader has to know.
  for (const name of Object.getOwnPropertyNames(globalThis)) module.names.add(name);
  hoist(program.body, module, false);
  hoistVars(program.body, module);
  visit(program.body, module);
  return out;
}

// A binding declared inside a block and read outside it is a `ReferenceError`
// on the one run that gets that far. `scripts/ab.mjs` carried one: `label`
// and `result` had moved inside the `try` around the trials,
// the two lines that write the result document stayed at module scope, and
// every trial was paid for before the throw. Nothing imports the file, so no
// case could reach it, and the argument gate above made it look healthy to the
// one case that spawns it.
test("a name declared inside a block is read only where that block is in reach", () => {
  const outside = [];
  for (const rel of sourceFiles()) {
    for (const { name, line } of readOutsideTheirBlock(readFileSync(join(ROOT, rel), "utf8"), rel)) {
      outside.push(`${rel}:${line}: ${name}`);
    }
  }

  assert.deepEqual(outside, []);
});

// The rule above sees whatever this resolves, so it is driven directly.
test("the block reader tells a read inside a block from one outside it", () => {
  const reads = (src) => readOutsideTheirBlock(src, "t.mjs").map((r) => `${r.line}:${r.name}`);
  assert.deepEqual(reads("try { const a = 1; } catch {}\nconsole.log(a);"), ["2:a"]);
  assert.deepEqual(reads("try { const a = 1; console.log(a); } catch {}"), []);
  assert.deepEqual(reads("let a;\ntry { a = 1; } catch {}\nconsole.log(a);"), []);
  assert.deepEqual(reads("{ let a = 1; }\nconst f = () => a;"), ["2:a"]);
  assert.deepEqual(reads("{ let a = 1; }\nconst f = (a) => a;"), []);
  assert.deepEqual(reads("{ var a = 1; }\nconsole.log(a);"), []);
  assert.deepEqual(reads("for (const i of []) {}\nconsole.log(i);"), ["2:i"]);
  assert.deepEqual(reads("try {} catch (e) {}\nconsole.log(e);"), ["2:e"]);
  assert.deepEqual(reads("{ const a = 1; }\nconst o = { a: 1 };\nconsole.log(o.a);"), []);
  assert.deepEqual(reads("switch (1) { case 1: { const a = 1; } }\nconsole.log(a);"), ["2:a"]);
  assert.deepEqual(reads("{ const a = 1; }\nfunction f() { return a; }"), ["2:a"]);
  assert.deepEqual(reads("function f() { if (1) { const process = 2; return process; } }\nconsole.log(process.env.HOME);"), [], "a global stays in reach where a block shadows its name");
  assert.deepEqual(reads("{ const maybe = 1; }\nconsole.log(typeof maybe);"), [], "typeof never throws");
  assert.deepEqual(reads("{ const N = 1; }\nconst C = class N { m() { return N; } };"), [], "a class expression's own name is in reach inside it");
  assert.deepEqual(reads("{ const a = 1; }\nconsole.log(typeof (a));"), [], "parentheses do not make typeof throw");
  assert.deepEqual(reads("{ const a = 1; }\nconsole.log(typeof (((a))));"), [], "however many of them");
  assert.deepEqual(reads("{ const a = 1; }\nconsole.log(typeof a.b);"), ["2:a"], "typeof of a member reads its object");
  // Shapes that are legal and unusual, none of which reads past a block.
  assert.deepEqual(reads("outer: for (const a of []) { inner: for (const b of []) { if (a) break outer; if (b) continue inner; } }"), []);
  assert.deepEqual(reads("async function f(y) { for await (const x of y) { use(x); } }"), []);
  assert.deepEqual(reads("{ const a = 1; }\nconst v = obj?.a?.b;"), [], "a property is not a read of the name");
  assert.deepEqual(reads("label: { const a = 1; break label; }"), []);
  assert.deepEqual(reads("{ const a = 1; }\nfunction f() { return new.target; }"), []);
  assert.deepEqual(reads("{ const a = 1; }\nconst o = { [a]: 2 };"), ["2:a"], "a computed key reads the name");
  assert.deepEqual(reads("{ const a = 1; }\nconst s = `${a}`;"), ["2:a"], "a template reads the name");
});

/**
 * Spellings that are not under a checkout of this repository, each with why.
 *
 * A marketplace install puts the plugin's own directory at the root, so the
 * binary sits at `bin/anatomiya.mjs` with nothing in front of it. A step that
 * models one has to spell it that way, or it is running this checkout instead,
 * which is the thing that step exists to stop trusting. Named one at a time, so
 * a spelling nobody has ruled on is still refused.
 */
const NOT_UNDER_A_CHECKOUT = new Map([
  ["$install/bin/anatomiya.mjs", "a marketplace install, where the plugin's own directory is the root"],
]);

// A workflow step and a package script cannot import a constant, so the rule
// for them is agreement rather than absence: every one of these spelled the
// binary by hand, and the move that put it under `plugins/` had to find all
// eight without anything to list them.
test("every spelling of the binary outside the modules that can import it agrees with the one that holds it", () => {
  const rel = relative(ROOT, BINARY).split(/[\\/]/).join("/");
  const wrong = [];
  const files = ["package.json", ...readdirSync(join(ROOT, ".github", "workflows")).map((f) => join(".github", "workflows", f))];
  let spelled = 0;
  for (const file of files) {
    const text = readFileSync(join(ROOT, file), "utf8");
    for (const [, named] of text.matchAll(/([\w$./-]*bin\/anatomiya\.mjs)/g)) {
      spelled++;
      // A workflow spells it under the checkout it is running, so what has to
      // agree is the tail rather than the whole path.
      if (!named.endsWith(rel) && !NOT_UNDER_A_CHECKOUT.has(named)) wrong.push(`${file}: ${named}`);
    }
  }

  assert.ok(spelled >= 8, `found only ${spelled} spellings to check`);
  assert.deepEqual(wrong, []);
});

// The rules above see whatever this leaves them, so it is driven directly: the
// stripper it replaced passed every one of these by deleting too much, and a
// rule that reads an empty file states that nothing is wrong with it.
test("the scanner tells a regular expression from a comment, and a template's code from its text", () => {
  // Stated as what survives and what does not, with every offset still where
  // it was: a hand-counted run of blanks is a number to keep in step and says
  // nothing about the rule that reads the answer.
  const holds = (src, kept, gone, opts) => {
    const out = scan(src, opts);
    assert.equal(out.length, src.length, `offsets moved in ${src}`);
    for (const one of kept) assert.ok(out.includes(one), `${one} should have survived ${src}`);
    for (const one of gone) assert.ok(!out.includes(one), `${one} should have gone from ${src}`);
  };

  const P = '"plugins/x"';
  holds('const EMPTY = /\\//; const P = "plugins/x";', [P], ["/\\//"]);
  holds('const R = /(["\'])a\\1/; const P = "plugins/x";', [P], ["a\\1"]);
  holds("const A = `a/*b`; const P = \"plugins/x\"; const C = `c*/d`;", [P, "`a/*b`", "`c*/d`"], []);
  holds('const U = "//example.com"; const P = "plugins/x";', [P, '"//example.com"'], []);
  holds('const P = "plugins/x"; // plugins/y\nconst Q = 2;', [P, "const Q = 2;"], ["plugins/y"]);
  holds('const P = "plugins/x"; /* plugins/y */ const Q = 2;', [P, "const Q = 2;"], ["plugins/y"]);
  holds('const A = 6 / 2 / 3; const P = "plugins/x";', [P, "6 / 2 / 3"], []);
  // The escape is the point: read as the end of the string, `b'; const P = 1;`
  // becomes text and the tail of the line disappears with it.
  holds("const s = 'a\\\\'b'; const P = \"plugins/x\";", ['"plugins/x"'], [], { strings: false });

  // Asked for with the string bodies gone, the quotes stay where they were and
  // a template's `${...}` is still code.
  holds('const P = "installed";', ['const P = "', '";'], ["installed"], { strings: true });
  holds("const P = `a${installed}b`;", ["${installed}"], ["`a$"], { strings: true });
});

// The release that moved anatomiya to its next version failed here first: eight
// cases spawned the real command with the previous version spelled into them,
// seven refused at the argument gate and passed anyway, and the eighth read the
// manifests and went red. A fixture that happens to carry the real version is
// the same trap from the other side, since it passes for a reason that is about
// to change.
test("no test spells this repository's own version, which moves", () => {
  const version = JSON.parse(readFileSync(join(ANATOMIYA, "package.json"), "utf8")).version;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const offenders = [];
  for (const rel of sourceFiles()) {
    if (rel.split(/[\\/]/)[0] !== "test") continue;
    if (scan(readFileSync(join(ROOT, rel), "utf8")).includes(version)) offenders.push(rel);
  }

  assert.deepEqual(offenders, [], `read it from the manifest instead: ${version}`);
});
