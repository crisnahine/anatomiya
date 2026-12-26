import { test } from "node:test";
import assert from "node:assert/strict";
import { asksById, scriptGit, unaskedWhere } from "./git-script.mjs";
import { needsPosixPaths, needsPosixPermissions, needsPosixSpecialFiles, removeTree } from "./platform.mjs";
import { repository } from "./repository.mjs";
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { doublingRatio, LINEAR } from "./growth.mjs";

import {
  buildPin, loadPin, readPin, writePin, pinDelta, pinTarget, formatDelta,
  baselinePopulation, measure, resolve, PIN_PATH,
} from "../plugins/anatomiya/lib/baseline.mjs";
import { ASKED_LANGS } from "../plugins/anatomiya/lib/registry.mjs";
import {
  showBlob, mergeBase, diffRange, shaReachable, resolveBaseRef, isSha,
} from "../plugins/anatomiya/lib/git.mjs";

// The temporary repository is torn down through `t.after` rather than a call at
// the end of the body: a failing assertion throws, and a cleanup line below it
// never runs.
function repo(t, build) {
  const { dir, git, write, commit } = repository(t, { prefix: "anatomiya-baseline-test-" });
  build(dir, { git, write, head: () => git("rev-parse", "HEAD").trim(), commit });
  return dir;
}

// The dimension stands in for any real one: a site is a file, and a file that
// throws does not conform. The guards under test are about which files get
// counted, not about what the parser sees inside them.
const CONFORMING = "export function f() { return { ok: true } }\n";
const VIOLATING = "export function f() { throw new Error('x') }\n";

async function countAtBaseline(root, sha, rels) {
  let candidates = 0;
  let conforming = 0;
  for (const rel of rels) {
    const blob = await showBlob(root, sha, rel);
    const text = blob.ok ? blob.content.toString("utf8") : null;
    if (text == null) continue;
    candidates++;
    if (!text.includes("throw ")) conforming++;
  }
  return { candidates, conforming, ratio: candidates ? conforming / candidates : 0 };
}

function area(path, rels) {
  return { id: "aaaaaaaa", path, files: rels.map((rel) => ({ rel })) };
}

// --- B12: the baseline reads only what differs from the pin ---

test("only the files that differ from the pin are read back out of it", async (t) => {
  // Every unchanged file has the same bytes in the working tree as at the
  // pinned commit, so the corpus pass already parsed exactly the content the
  // baseline asks about. Reading them again costs one `git cat-file` process
  // per file: measured at 6.9s against 1.4s to parse the whole corpus, on a
  // repository where nothing had changed.
  //
  // The parser is passed in, which is what lets this be asked at all: measuring
  // the baseline used to live in the scan, where the only way to reach it was
  // to build a repository and run the whole pipeline over it.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a.ts", CONFORMING);
    write("src/b.ts", CONFORMING);
    sha = commit("init");
  });
  // b.ts now differs from the pin; a.ts does not.
  writeFileSync(join(dir, "src", "b.ts"), VIOLATING);

  const rels = ["src/a.ts", "src/b.ts"];
  const areas = [area("src", rels)];
  writePin(dir, buildPin(areas, { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  const asked = [];
  await measure(dir, state, areas, {
    headParsed: new Map(rels.map((rel) => [rel, { rel, ok: true, hits: {} }])),
    parse: async (files) => {
      asked.push(...files.map((f) => f.rel));
      return { records: new Map(files.map((f) => [f.rel, { rel: f.rel, ok: true, hits: {} }])) };
    },
    reduce: () => [],
  });

  assert.deepEqual(asked, ["src/b.ts"], "a.ts was already parsed at exactly these bytes");
});

// --- E1: the baseline is the pinned file list, never today's glob ---

test("moving the violating files out of the area does not lift the baseline", async (t) => {
  const services = Array.from({ length: 14 }, (_, i) => `src/services/s${i}.ts`);
  let sha;

  const dir = repo(t, (d, { write, commit, git }) => {
    for (const [i, rel] of services.entries()) write(rel, i < 3 ? VIOLATING : CONFORMING);
    sha = commit("init");

    // The laundering move: the three violating files go to a directory the
    // corpus denies, so today's glob over src/services selects only conformers.
    mkdirSync(join(d, "src/fixtures"), { recursive: true });
    for (let i = 0; i < 3; i++) git("mv", `src/services/s${i}.ts`, `src/fixtures/s${i}.ts`);
    commit("move fixtures");
  });

  const pin = buildPin([area("src/services", services)], { sha });
  const current = services.slice(3);

  // What the guard replaces: re-run the current glob against the old commit.
  const naive = await countAtBaseline(dir, sha, current);
  assert.equal(naive.candidates, 11);
  assert.equal(naive.ratio, 1, "re-globbing at the baseline sha reads a perfect convention");

  const pinned = await countAtBaseline(dir, sha, pin.areas[0].files);
  assert.equal(pinned.candidates, 14);
  assert.ok(pinned.ratio < 0.9, "the pinned population still carries the three violations");

  const state = await resolve(dir, { pin, baseRef: "main" });
  const population = baselinePopulation(state, area("src/services", current));

  assert.equal(population.status, "population-change");
  assert.equal(population.directive, false);
  assert.equal(population.missing.length, 3);
  assert.deepEqual(population.missing, ["src/services/s0.ts", "src/services/s1.ts", "src/services/s2.ts"]);
});

test("the baseline population is the pinned list even when the glob still matches it", async (t) => {
  const files = ["src/a/x.ts", "src/a/y.ts", "src/a/z.ts"];
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    for (const rel of files) write(rel, CONFORMING);
    sha = commit("init");
  });

  const pin = buildPin([area("src/a", files)], { sha });
  const state = await resolve(dir, { pin, baseRef: "main" });

  // A file added after the pin is visible as added, and never enters the
  // population the ratio is computed over.
  const population = baselinePopulation(state, area("src/a", [...files, "src/a/new.ts"]));

  assert.equal(population.status, "ok");
  assert.deepEqual(population.files.map((f) => f.rel), files);
  assert.deepEqual(population.added, ["src/a/new.ts"]);
});

// --- E2: baseline conformance comes from blobs, never the working tree ---

test("editing baseline files in the working tree does not move the baseline", async (t) => {
  const files = Array.from({ length: 14 }, (_, i) => `src/svc/s${i}.ts`);
  let sha;

  const dir = repo(t, (d, { write, commit }) => {
    for (const [i, rel] of files.entries()) write(rel, i < 3 ? VIOLATING : CONFORMING);
    sha = commit("init");
  });

  const before = await countAtBaseline(dir, sha, files);
  assert.equal(before.conforming, 11);

  // The agent fixes the three violations in place, uncommitted.
  for (let i = 0; i < 3; i++) writeFileSync(join(dir, `src/svc/s${i}.ts`), CONFORMING);

  const worktree = files.filter((rel) => !readFileSync(join(dir, rel), "utf8").includes("throw "));
  assert.equal(worktree.length, 14, "the working tree now reads as a perfect convention");

  const after = await countAtBaseline(dir, sha, files);
  assert.deepEqual(after, before, "the baseline is two populations or it is one population");
});

test("an empty blob and an absent path are different answers", async (t) => {
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/empty.ts", "");
    sha = commit("init");
  });

  const empty = await showBlob(dir, sha, "src/empty.ts");
  assert.equal(empty.ok, true);
  assert.equal(empty.content.length, 0);

  const absent = await showBlob(dir, sha, "src/gone.ts");
  assert.equal(absent.ok, false);
  assert.equal(absent.reason, "absent");
});

test("a path that is a directory at the baseline sha does not read back as source", async (t) => {
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });

  // `git show <sha>:src/a` prints a tree listing and exits 0, and that listing
  // would go on to be parsed as a file. Asserting the object type is the whole
  // reason this is `cat-file blob`.
  const tree = await showBlob(dir, sha, "src/a");
  assert.equal(tree.ok, false);
  assert.equal((await showBlob(dir, sha, "src/a")).ok, false, "a tree is not a blob");
});

// --- E3: an unreachable baseline sha drops everything to counts ---

test("a squashed-away baseline commit drops every directive to counts", async (t) => {
  const files = ["src/a/x.ts", "src/a/y.ts"];
  let sha;

  const dir = repo(t, (d, { write, commit, git }) => {
    write("src/a/keep.ts", CONFORMING);
    commit("init");

    git("checkout", "-q", "-b", "feature");
    for (const rel of files) write(rel, CONFORMING);
    sha = commit("feature work");

    // Squash-merge to main: the branch's commits never land, and deleting the
    // branch leaves the pinned sha naming nothing.
    git("checkout", "-q", "main");
    git("branch", "-qD", "feature");
    git("reflog", "expire", "--expire=now", "--all");
    git("gc", "--prune=now", "-q");
  });

  const pin = buildPin([area("src/a", files)], { sha });

  assert.equal(await shaReachable(dir, sha), false);

  const state = await resolve(dir, { pin, baseRef: "main" });
  assert.equal(state.status, "unreachable");
  assert.equal(state.countsOnly, true);

  const population = baselinePopulation(state, area("src/a", files));
  assert.equal(population.directive, false);
  assert.equal(population.status, "unreachable");
});

test("a pinned commit git could not be asked about is not read as gone", async (t) => {
  const files = ["src/a/x.ts", "src/a/y.ts"];
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    for (const rel of files) write(rel, CONFORMING);
    sha = commit("init");
  });
  const pin = buildPin([area("src/a", files)], { sha });
  assert.equal((await resolve(dir, { pin, baseRef: "main" })).status, "ok");

  scriptGit(t, unaskedWhere(asksById));

  await assert.rejects(() => resolve(dir, { pin, baseRef: "main" }), new RegExp(`git could not be asked whether commit ${sha} is still in this repository`));
});

for (const [what, asks] of [
  ["the commit the pin and HEAD share", (pinned) => ` merge-base ${pinned} HEAD `],
  ["the commit the pin and the base share", (pinned, tip) => ` merge-base ${pinned} ${tip} `],
]) {
  test(`${what}, where git could not be asked for it, stops the baseline and is not read as none`, async (t) => {
    const files = ["src/a/x.ts", "src/a/y.ts"];
    let pinned, tip;
    const dir = repo(t, (d, { write, commit }) => {
      for (const rel of files) write(rel, CONFORMING);
      pinned = commit("init");
      write("src/a/z.ts", CONFORMING);
      tip = commit("later");
    });
    const pin = buildPin([area("src/a", files)], { sha: pinned });

    scriptGit(t, unaskedWhere((line) => line.includes(asks(pinned, tip))));

    await assert.rejects(() => resolve(dir, { pin, baseRef: "main" }), /git could not be asked for the merge base of/);
  });
}

test("the pin stores no counts, so there is nothing to fall back to", () => {
  const pin = buildPin([area("src/a", ["src/a/x.ts"])], { sha: "a".repeat(40) });
  const text = JSON.stringify(pin);

  for (const key of ["candidates", "conforming", "applicability", "ratio"]) {
    assert.ok(!text.includes(key), `a pinned ${key} is the number the guard exists to verify`);
  }
});

test("a pin file that will not load drops to counts-only, never to a smaller population", async (t) => {
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    write("src/a/y.ts", VIOLATING);
    sha = commit("init");
  });

  const good = buildPin([area("src/a", ["src/a/x.ts", "src/a/y.ts"])], { sha });
  writePin(dir, good);
  assert.deepEqual(loadPin(dir), good);

  const pinFile = join(dir, PIN_PATH);
  const broken = [
    JSON.stringify({ ...good, areas: [{ path: "src/a", files: ["src/a/x.ts", null] }] }),
    JSON.stringify({ ...good, areas: [{ path: "src/a" }] }),
    JSON.stringify({ ...good, areas: "src/a" }),
    JSON.stringify({ ...good, schema: 99 }),
    JSON.stringify({ ...good, sha: "not-a-sha" }),
    "{",
    "",
  ];

  for (const body of broken) {
    writeFileSync(pinFile, body);
    // Half a pin reads as a smaller accepted population than the human signed
    // off on, which is the direction that manufactures claims.
    assert.equal(loadPin(dir), null, body.slice(0, 60));

    // Not "unpinned": a file is there, and the next test is about saying so.
    const state = await resolve(dir, { baseRef: "main" });
    assert.equal(state.status, "pin-unreadable");
    assert.equal(state.countsOnly, true);
    assert.equal(baselinePopulation(state, area("src/a", ["src/a/x.ts"])).directive, false);
  }
});

test("a pin on disk that will not load says why, rather than reading as no pin", async (t) => {
  // A committed pin that conflicted on a merge, and one a newer build wrote,
  // each printed "no baseline pinned" on the scan and the check, in a
  // repository that had one. Counts-only is still the answer; the reason is
  // what a human needs to put the pin back.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  const good = buildPin([area("src/a", ["src/a/x.ts"])], { sha });
  writePin(dir, good);
  const text = JSON.stringify(good, null, 2);
  const cases = [
    ["merge-conflict markers", `<<<<<<< HEAD\n${text}\n=======\n${text}\n>>>>>>> b1\n`, /does not parse as JSON/],
    ["a newer schema", JSON.stringify({ ...good, schema: 2 }), /schema 2 and this build reads 1/],
  ];

  for (const [name, body, why] of cases) {
    writeFileSync(join(dir, PIN_PATH), body);
    const state = await resolve(dir, { baseRef: "main" });
    assert.equal(state.status, "pin-unreadable", name);
    assert.equal(state.countsOnly, true, name);
    assert.match(state.unreadable, why, name);
  }
});

test("a pin on disk that will not open says so, rather than reading as no pin", needsPosixPermissions, async (t) => {
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  writePin(dir, buildPin([area("src/a", ["src/a/x.ts"])], { sha }));
  chmodSync(join(dir, PIN_PATH), 0o000);

  const state = await resolve(dir, { baseRef: "main" });

  assert.equal(state.status, "pin-unreadable");
  assert.match(state.unreadable, /could not be opened/);
});

test("a .claude symlinked outside the repository refuses the pin write", async (t) => {
  // F2 for the pin. The scan and the facts record resolve their directory
  // component by component, and the pin joined it: a tracked
  // `.claude -> ../victim` (git mode 120000, so it survives a clone) had
  // `anatomiya pin` write baseline.json into a directory the repository does
  // not own.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  const outside = mkdtempSync(join(tmpdir(), "anatomiya-outside-"));
  t.after(() => removeTree(outside));
  symlinkSync(outside, join(dir, ".claude"));

  const pin = buildPin([area("src/a", ["src/a/x.ts"])], { sha });
  assert.throws(() => writePin(dir, pin), /outside the repository/);
  assert.deepEqual(readdirSync(outside), [], "nothing was written through the link");
});

test("a pin read through a .claude symlinked outside the repository is no pin", async (t) => {
  // The read side of the same rule. The pin decides which population every gate
  // reads, so a record sitting in a directory the repository does not own must
  // not get to decide what the branch is judged against. Counts-only, the same
  // answer an unreadable pin gets.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  const outside = mkdtempSync(join(tmpdir(), "anatomiya-outside-"));
  t.after(() => removeTree(outside));
  const planted = buildPin([area("src/a", ["src/a/x.ts"])], { sha });
  mkdirSync(join(outside, "anatomiya"), { recursive: true });
  writeFileSync(join(outside, "anatomiya", "baseline.json"), JSON.stringify(planted));
  symlinkSync(outside, join(dir, ".claude"));

  assert.equal(loadPin(dir), null);
  const state = await resolve(dir, { baseRef: "main" });
  assert.equal(state.status, "unpinned");
});

test("a branch forked before the pin does not read the base's later files as missing", async (t) => {
  // The pin follows the default branch, so a feature branch cut before it
  // never held the files the base added since. Counting them as gone closed
  // every area the base touched, on a branch that deleted nothing.
  let pinSha;
  const dir = repo(t, (d, { git, write, commit }) => {
    for (const n of ["a", "b", "c", "d"]) write(`src/a/${n}.ts`, CONFORMING);
    commit("fork point");
    git("branch", "feature");
    write("src/a/e.ts", CONFORMING);
    pinSha = commit("the base moves on");
    git("checkout", "-q", "feature");
  });
  writePin(dir, buildPin([area("src/a", ["src/a/a.ts", "src/a/b.ts", "src/a/c.ts", "src/a/d.ts", "src/a/e.ts"])], { sha: pinSha }));

  const state = await resolve(dir, { baseRef: "main" });
  const population = baselinePopulation(state, area("src/a", ["src/a/a.ts", "src/a/b.ts", "src/a/c.ts", "src/a/d.ts"]));

  assert.deepEqual(population.missing, []);
  assert.equal(population.status, "ok");
  assert.equal(population.directive, true);
});

test("a file the branch itself deleted is still missing, fork or no fork", async (t) => {
  let pinSha;
  const dir = repo(t, (d, { git, write, commit }) => {
    for (const n of ["a", "b", "c", "d"]) write(`src/a/${n}.ts`, CONFORMING);
    commit("fork point");
    git("branch", "feature");
    write("src/a/e.ts", CONFORMING);
    pinSha = commit("the base moves on");
    git("checkout", "-q", "feature");
    git("rm", "-q", "src/a/d.ts");
    commit("the branch deletes one");
  });
  writePin(dir, buildPin([area("src/a", ["src/a/a.ts", "src/a/b.ts", "src/a/c.ts", "src/a/d.ts", "src/a/e.ts"])], { sha: pinSha }));

  const state = await resolve(dir, { baseRef: "main" });
  const population = baselinePopulation(state, area("src/a", ["src/a/a.ts", "src/a/b.ts", "src/a/c.ts"]));

  assert.deepEqual(population.missing, ["src/a/d.ts"]);
  assert.equal(population.status, "population-change");
});

test("a sha reaching a git argument is validated as a sha", () => {
  for (const bad of ["", "HEAD", "main", "-", "--upload-pack=touch", "a".repeat(65), "A".repeat(40), null, 40]) {
    assert.equal(isSha(bad), false, String(bad));
  }
  assert.equal(isSha("a".repeat(40)), true);
  assert.equal(isSha("a".repeat(64)), true, "a sha256 object name");
  assert.equal(isSha("0f1e2d3"), true);

  assert.throws(() => buildPin([], { sha: "HEAD" }), /not a sha/);
});

test("an unreachable sha is refused before it reaches a blob read", async (t) => {
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    commit("init");
  });

  assert.equal(await shaReachable(dir, "--upload-pack=touch"), false);
  assert.equal(await shaReachable(dir, "b".repeat(40)), false);
  assert.equal(await shaReachable(dir, null), false);

  const blob = await showBlob(dir, "not-a-sha", "src/a/x.ts");
  assert.equal(blob.ok, false);
  assert.equal(blob.reason, "bad sha");
});

// --- E4: an area that postdates the baseline states nothing ---

test("a greenfield area emits no directive", async (t) => {
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/old/a.ts", CONFORMING);
    write("src/old/b.ts", CONFORMING);
    sha = commit("init");

    for (let i = 0; i < 8; i++) write(`src/new/n${i}.ts`, CONFORMING);
    commit("new area");
  });

  const pin = buildPin([area("src/old", ["src/old/a.ts", "src/old/b.ts"])], { sha });
  const state = await resolve(dir, { pin, baseRef: "main" });

  const fresh = Array.from({ length: 8 }, (_, i) => `src/new/n${i}.ts`);
  const population = baselinePopulation(state, area("src/new", fresh));

  assert.equal(population.status, "postdates-baseline");
  assert.equal(population.directive, false);
  assert.equal(population.files.length, 0);
});

// --- E5: re-pinning is a separate command that prints what it accepts ---

test("re-pinning prints the population delta and nothing suggests it", async (t) => {
  const first = ["src/a/x.ts", "src/a/y.ts", "src/a/z.ts"];
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    for (const rel of first) write(rel, VIOLATING);
    sha = commit("init");
  });

  const oldPin = buildPin([area("src/a", first)], { sha });
  writePin(dir, oldPin);
  assert.deepEqual(loadPin(dir), oldPin);

  const newPin = buildPin([area("src/a", ["src/a/x.ts", "src/a/w.ts"])], { sha });
  const delta = pinDelta(oldPin, newPin);

  assert.equal(delta.addedFiles, 1);
  assert.equal(delta.removedFiles, 2);
  const printed = formatDelta(delta);
  assert.match(printed, /2 leave it/);
  assert.match(printed, /src\/a\/y\.ts/);

  // The scan path never points a human at a re-pin. The prior design suggested
  // it exactly when post-baseline sites outnumbered baseline ones, which is the
  // moment the agent's own output is largest.
  const state = await resolve(dir, { pin: oldPin, baseRef: "main" });
  const population = baselinePopulation(state, area("src/a", ["src/a/x.ts"]));
  for (const s of [state.status, state.baseRefReason, population.status]) {
    assert.ok(!/re-?pin/i.test(String(s)), `a scan-path string invites a re-pin: ${s}`);
  }
});

test("a file that only moved to another area neither enters nor leaves the population", () => {
  // One file added under a nested directory lifted it over the area floor, and
  // the re-pin printed "3 files enter the baseline population, 2 leave it" with
  // the two that moved listed as leaving. Both are still counted at the pin, in
  // the new area, and a floor step re-partitions many areas at once, so the
  // line a human reads before accepting a pin reported departures that never
  // happened.
  const sha = "a".repeat(40);
  const oldPin = buildPin([area("src/services", ["src/services/a.ts", "src/services/sub/s1.ts", "src/services/sub/s2.ts"])], { sha });
  const newPin = buildPin([
    area("src/services", ["src/services/a.ts"]),
    area("src/services/sub", ["src/services/sub/s1.ts", "src/services/sub/s2.ts", "src/services/sub/s3.ts"]),
  ], { sha: "b".repeat(40) });

  const delta = pinDelta(oldPin, newPin);
  const printed = formatDelta(delta);

  assert.equal(delta.addedFiles, 1);
  assert.equal(delta.removedFiles, 0);
  assert.match(printed, /^1 file enters the baseline population, 0 leave it, 2 files move between areas$/m, printed);
  assert.match(printed, /^"src\/services"  \+0 -0, 2 moved out$/m, printed);
  assert.match(printed, /^"src\/services\/sub" \(new area\)  \+1 -0, 2 moved in$/m, printed);
  assert.doesNotMatch(printed, /^ {2}- /m, "nothing is listed as leaving");
});

// --- which pinned area a current one descends from ---

/** A resolved pin of `count` areas of `each` files, and the current areas holding the same files. */
function pinnedTree(count, each) {
  const pinned = Array.from({ length: count }, (_, a) => area(`src/d${a}`, Array.from({ length: each }, (_, i) => `src/d${a}/f${i}.ts`)));
  const areas = new Map(pinned.map((p) => [p.path, { id: p.id, path: p.path, files: new Set(p.files.map((f) => f.rel)) }]));
  return { state: { countsOnly: false, status: "ok", renames: new Map(), sinceFork: new Set(), areas }, current: pinned };
}

test("a current area is matched to the pinned area holding most of its files, the first in pin order on a tie", () => {
  const { state } = pinnedTree(0, 0);
  state.areas.set("src/a", { id: "a", path: "src/a", files: new Set(["src/a/x.ts", "src/a/y.ts"]) });
  state.areas.set("src/b", { id: "b", path: "src/b", files: new Set(["src/b/x.ts", "src/b/y.ts"]) });

  assert.equal(baselinePopulation(state, area("src/c", ["src/b/x.ts", "src/a/x.ts"])).areaPath, "src/a");
  assert.equal(baselinePopulation(state, area("src/c", ["src/a/x.ts", "src/b/x.ts", "src/b/y.ts"])).areaPath, "src/b");
  assert.equal(baselinePopulation(state, area("src/c", ["src/c/new.ts"])).status, "postdates-baseline");
});

test("matching every area to its pinned one grows with the files, not the areas times the files", () => {
  // Each area was looked up in every pinned area: 500 areas over 50,000 files took 0.5 s a scan.
  const { state, current } = pinnedTree(400, 20);
  assert.equal(current.every((a) => baselinePopulation(state, a).areaPath === a.path), true, "the control: each finds its own");

  const ratio = doublingRatio((count) => { const tree = pinnedTree(count, 20); return () => { for (const a of tree.current) baselinePopulation(tree.state, a); }; }, 200);
  assert.ok(ratio < LINEAR, `twice the areas took ${ratio.toFixed(2)} times as long`);
});

// --- E6: drift is measured to the base ref, never to HEAD ---

test("the branch's own changes are not map drift", async (t) => {
  const files = Array.from({ length: 6 }, (_, i) => `src/app/a${i}.ts`);
  let sha;

  const dir = repo(t, (d, { write, commit, git }) => {
    for (const rel of files) write(rel, CONFORMING);
    sha = commit("init");

    write("src/app/a0.ts", CONFORMING + "// touched\n");
    write("src/app/a1.ts", CONFORMING + "// touched\n");
    commit("main moves on");

    git("checkout", "-q", "-b", "feature");
    for (let i = 2; i < 6; i++) write(`src/app/a${i}.ts`, CONFORMING + "// branch\n");
    for (let i = 0; i < 5; i++) write(`src/app/b${i}.ts`, CONFORMING);
    commit("branch work");
  });

  const pin = buildPin([area("src/app", files)], { sha });
  const state = await resolve(dir, { pin, baseRef: "main" });

  assert.equal(state.drift.total, 2, "drift is baseline..base-ref");
  assert.equal(state.drift.byArea.get("src/app"), 2);

  // Over ..HEAD the same repository reports the branch's own nine files as
  // drift, so a claim's severity would fall as the change under review grows.
  const overHead = await diffRange(dir, sha, "HEAD");
  assert.equal(overHead.changed.size, 11);
});

test("a pin taken on this branch is not drift against the base it sits ahead of", async (t) => {
  // `anatomiya pin` puts the pin at HEAD, and the range between two commits is
  // symmetric: pinning on a branch read the branch's own commits as a map that
  // had moved, so a branch touching a quarter of the mapped files crossed the
  // cliff and capped every one of its own findings at FIX.
  const files = Array.from({ length: 6 }, (_, i) => `src/app/a${i}.ts`);
  let sha;

  const dir = repo(t, (d, { write, commit, git }) => {
    for (const rel of files) write(rel, CONFORMING);
    commit("init");

    git("checkout", "-q", "-b", "feature");
    for (let i = 0; i < 4; i++) write(`src/app/a${i}.ts`, CONFORMING + "// branch\n");
    sha = commit("branch work");
  });

  const pin = buildPin([area("src/app", files)], { sha });
  const state = await resolve(dir, { pin, baseRef: "main" });

  assert.equal(state.drift.total, 0, "the pin already holds everything the base does");
});

test("a squash merge is not drift: the base holds the same bytes the pin does", async (t) => {
  // Measuring from the commit the two share moved the range start back past
  // work the pin already holds, so a base whose tree is byte-identical to the
  // pin reported four changed files and capped every finding at FIX.
  const files = Array.from({ length: 6 }, (_, i) => `src/app/a${i}.ts`);
  let sha;

  const dir = repo(t, (d, { write, commit, git }) => {
    for (const rel of files) write(rel, CONFORMING);
    commit("init");

    git("checkout", "-q", "-b", "feature");
    for (let i = 0; i < 4; i++) write(`src/app/a${i}.ts`, CONFORMING + "// branch\n");
    sha = commit("branch work");

    git("checkout", "-q", "main");
    git("merge", "--squash", "feature");
    commit("squashed feature");
  });

  const pin = buildPin([area("src/app", files)], { sha });
  const state = await resolve(dir, { pin, baseRef: "main" });

  assert.equal(state.drift.total, 0, "the base's bytes are the pin's bytes");
});

test("a file a generator wrote that the base added is no drift, whether its head or the attributes say so", async (t) => {
  // Read off the path alone, two clients a generator stamped, added on main beside
  // eight pinned sources, were 2 of 8 changed, which is the cap.
  const files = Array.from({ length: 8 }, (_, i) => `src/app/a${i}.ts`);
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    for (const [i, rel] of files.entries()) write(rel, `export const a${i} = ${i};\n`);
    write(".gitattributes", "src/app/marked.ts linguist-generated\n");
    sha = commit("init");
    write("src/app/schema.gen.ts", "// @generated\nexport const s = 1;\n");
    write("src/app/client.ts", "// Code generated by protoc-gen-ts. DO NOT EDIT.\nexport const c = 1;\n");
    write("src/app/marked.ts", "export const m = 1;\n");
    commit("main adds what a generator wrote");
    git("checkout", "-q", "-b", "work");
  });
  const pin = buildPin([area("src/app", files)], { sha });

  assert.equal((await resolve(dir, { pin, baseRef: "main" })).drift.total, 0);

  // The control: a file somebody wrote, added the same way, still moves it.
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  git("checkout", "-q", "main");
  writeFileSync(join(dir, "src/app/hand.ts"), "export const h = 1;\n");
  git("add", "-A");
  git("commit", "-qm", "main adds a file by hand");
  git("checkout", "-q", "-B", "work", "main");
  assert.equal((await resolve(dir, { pin, baseRef: "main" })).drift.total, 1);
});

test("a file the base added under a built site or a copy of another project, or in another format, is no drift", async (t) => {
  const files = Array.from({ length: 8 }, (_, i) => `src/app/a${i}.ts`);
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    for (const [i, rel] of files.entries()) write(rel, `export const a${i} = ${i};\n`);
    sha = commit("init");
    write("src/app/api/index.html", "<html></html>\n");
    write("src/app/api/doxygen.css", "a {}\n");
    write("src/app/api/js/dynsections.js", "var a = 1;\n");
    write("src/app/deps/lib/COPYING", "BSD\n");
    write("src/app/deps/lib/lib.js", "var a = 1;\n");
    // A shell session cram checks, under the extension Perl's tests have.
    write("src/app/run.t", "  $ mytool\n  ok\n");
    commit("main adds them");
    // The branch deleted those two, so only the base's own listing can say it.
    git("checkout", "-q", "-b", "work");
    git("rm", "-rq", "src/app/api", "src/app/deps");
    commit("work drops the first two");
  });

  assert.equal((await resolve(dir, { pin: buildPin([area("src/app", files)], { sha }), baseRef: "main" })).drift.total, 0);
});

test("a file the base added that git could not be asked for stops the drift, never reads as one nobody generated", async (t) => {
  const files = Array.from({ length: 8 }, (_, i) => `src/app/a${i}.ts`);
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    for (const [i, rel] of files.entries()) write(rel, `export const a${i} = ${i};\n`);
    sha = commit("init");
    write("src/app/schema.gen.ts", "// @generated\nexport const s = 1;\n");
    commit("main adds what a generator wrote");
    git("checkout", "-q", "-b", "work");
  });
  const pin = buildPin([area("src/app", files)], { sha });
  scriptGit(t, unaskedWhere((line) => line.includes(" cat-file ") && line.includes("src/app/schema.gen.ts")));

  await assert.rejects(resolve(dir, { pin, baseRef: "main" }), /git could not be asked/);
});

test("a file the map never counted is no drift, and a source file the base added is", async (t) => {
  // The share's denominator is the pinned source population, and every changed
  // path under an area's directory was its numerator: ten JSON edits beside
  // twelve source files read as 10 of 12 and capped every finding at FIX.
  const files = Array.from({ length: 12 }, (_, i) => `src/f${i}.js`);
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    for (const rel of files) write(rel, CONFORMING);
    for (let i = 0; i < 10; i++) write(`src/data/d${i}.json`, "{}\n");
    write("src/README.md", "# src\n");
    write("src/__fixtures__/x.js", CONFORMING);
    // Source the pin left out: a generator's output is counted nowhere.
    write("src/schema.ts", "// @generated\nexport const a = 1;\n");
    sha = commit("init");

    for (let i = 0; i < 10; i++) write(`src/data/d${i}.json`, '{"a":1}\n');
    write("src/data/added.json", "{}\n");
    write("src/README.md", "# src, again\n");
    write("src/__fixtures__/x.js", VIOLATING);
    write("src/__fixtures__/added.js", VIOLATING);
    write("src/schema.ts", "// @generated\nexport const a = 2;\n");
    commit("main moves on, outside what the map counts");
    git("checkout", "-q", "-b", "work");
  });
  const pin = buildPin([area("src", files)], { sha });

  assert.equal((await resolve(dir, { pin, baseRef: "main" })).drift.total, 0);

  // What the map does count still moves it: a pinned file edited, and a source file added.
  execFileSync("git", ["checkout", "-q", "main"], { cwd: dir });
  writeFileSync(join(dir, "src/f0.js"), VIOLATING);
  writeFileSync(join(dir, "src/f12.js"), CONFORMING);
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-qm", "main moves the code"], { cwd: dir });
  execFileSync("git", ["checkout", "-q", "-B", "work", "main"], { cwd: dir });

  const state = await resolve(dir, { pin, baseRef: "main" });
  assert.equal(state.drift.total, 2);
  assert.equal(state.drift.byArea.get("src"), 2);
});

test("a language no claim is asked of is on neither side of the drift, and one read as text that has claims is on both", async (t) => {
  const scripts = Array.from({ length: 4 }, (_, i) => `src/f${i}.js`);
  const lua = ["src/a.lua", "src/b.lua"];
  const seeds = Array.from({ length: 20 }, (_, i) => `src/seeds/s${i}.sql`);
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    for (const rel of scripts) write(rel, CONFORMING);
    for (const rel of lua) write(rel, "local M = {}\nreturn M\n");
    for (const rel of seeds) write(rel, "INSERT INTO a VALUES (1);\n");
    sha = commit("init");
    write(seeds[0], "INSERT INTO a VALUES (2);\n");
    write("src/seeds/more.sql", "INSERT INTO a VALUES (3);\n");
    git("rm", "-q", seeds[1]);
    write(scripts[0], VIOLATING);
    write(lua[0], "local M = { 1 }\nreturn M\n");
    write("src/c.lua", "return 1\n");
    commit("main moves on");
    git("checkout", "-q", "-b", "work");
  });
  const driftOf = async (files) => (await resolve(dir, { pin: buildPin([area("src", files)], { sha }), baseRef: "main", asked: ASKED_LANGS })).drift;

  const all = await driftOf([...scripts, ...lua, ...seeds]);
  assert.deepEqual({ total: all.total, mapped: all.mapped }, { total: 3, mapped: 6 });
  assert.equal((await driftOf(seeds)).mapped, 0, "a pin of nothing a claim is asked of");
});

test("what a file is to the drift is read from the pin's own range, not the shared commit's", async (t) => {
  // After a squash merge the shared commit sits behind the pin: a file the pin
  // already held reads as added from there, and a generated file the pin left
  // out was charged every time it was regenerated.
  const files = Array.from({ length: 6 }, (_, i) => `src/app/a${i}.ts`);
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    for (const rel of files) write(rel, CONFORMING);
    commit("init");
    git("checkout", "-q", "-b", "feature");
    write("src/app/schema.ts", "// @generated\nexport const a = 1;\n");
    sha = commit("generate");
    git("checkout", "-q", "main");
    git("merge", "--squash", "feature");
    commit("squashed feature");
    write("src/app/schema.ts", "// @generated\nexport const a = 2;\n");
    commit("regenerate");
    git("checkout", "-q", "-b", "work");
  });
  const pin = buildPin([area("src/app", files)], { sha });

  assert.equal((await resolve(dir, { pin, baseRef: "main" })).drift.total, 0);
});

test("a file the base renamed is one change of the map each, not two", async (t) => {
  // Both names of a rename are in the range's changed set, so one `git mv` of
  // eight pinned files read as 2 of 8, which is the cliff itself.
  const files = Array.from({ length: 8 }, (_, i) => `src/app/a${i}.ts`);
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    for (const [i, rel] of files.entries()) write(rel, `export const a${i} = ${i};\n`);
    sha = commit("init");
    git("mv", "src/app/a0.ts", "src/app/b0.ts");
    // Out of the population under a name no source file has.
    git("mv", "src/app/a1.ts", "src/app/a1.ts.orig");
    commit("rename on main");
    git("checkout", "-q", "-b", "work");
  });
  const pin = buildPin([area("src/app", files)], { sha });

  assert.equal((await resolve(dir, { pin, baseRef: "main" })).drift.total, 2);
});

test("a pinned file the base moved out of every area is still a change of the map", async (t) => {
  const files = Array.from({ length: 6 }, (_, i) => `src/app/a${i}.ts`);
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    for (const [i, rel] of files.entries()) write(rel, `export const a${i} = ${i};\n`);
    sha = commit("init");
    git("mv", "src/app/a0.ts", "a0.ts");
    commit("move to the root");
    git("checkout", "-q", "-b", "work");
  });
  const pin = buildPin([area("src/app", files)], { sha });

  const state = await resolve(dir, { pin, baseRef: "main" });
  assert.equal(state.drift.total, 1);
  assert.equal(state.drift.byArea.get("src/app"), 1);
});

test("asked for drift alone, the reads only the scan needs are not made", async (t) => {
  // The check reads the drift and the pin's status from `resolve`, and paid for
  // the rename map to HEAD and the fork's file list besides, which it never read.
  const files = Array.from({ length: 6 }, (_, i) => `src/app/a${i}.ts`);
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    for (const rel of files) write(rel, CONFORMING);
    sha = commit("init");
    write("src/app/a0.ts", VIOLATING);
    commit("main moves on");
    git("checkout", "-q", "-b", "work");
  });
  const pin = buildPin([area("src/app", files)], { sha });

  const calls = scriptGit(t);
  const state = await resolve(dir, { pin, baseRef: "main", driftOnly: true });

  assert.equal(state.drift.total, 1);
  assert.deepEqual(calls().filter((c) => c.includes(`${sha}..HEAD`) || c.includes(` merge-base ${sha} HEAD `)), []);
  assert.equal(state.renames.size, 0);
  assert.equal(state.sinceFork.size, 0);
});

test("HEAD is refused as a base ref", async (t) => {
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    commit("init");
  });

  assert.equal((await resolveBaseRef(dir, "HEAD")).ok, false);
  assert.equal((await resolveBaseRef(dir, "@")).ok, false);
  assert.equal((await resolveBaseRef(dir, "--upload-pack=touch")).ok, false);
  assert.equal((await resolveBaseRef(dir, "")).ok, false);
  assert.equal((await resolveBaseRef(dir, "no-such-ref")).ok, false);

  // Nothing in BASE_REFS names @{upstream}: a pushed feature branch tracks
  // itself, and the merge base of HEAD with itself is HEAD.
  const found = await resolveBaseRef(dir);
  assert.equal(found.ok, true);
  assert.equal(found.ref, "main");
});

test("no base branch is a stated reason, not a thrown error or an empty sha", async (t) => {
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
    git("branch", "-m", "main", "wip/nobody-reviews-this");
  });

  const base = await resolveBaseRef(dir);
  assert.equal(base.ok, false);
  assert.match(base.reason, /no base branch/);

  // The baseline itself still resolves: the pinned population is readable
  // without a base ref, only drift is unmeasurable.
  const state = await resolve(dir, { pin: buildPin([area("src/a", ["src/a/x.ts"])], { sha }) });
  assert.equal(state.status, "ok");
  assert.equal(state.countsOnly, false);
  assert.equal(state.baseRef, null);
  assert.equal(state.drift, null);
  assert.match(state.baseRefReason, /no base branch/);

  assert.equal(baselinePopulation(state, area("src/a", ["src/a/x.ts"])).directive, true);
});

test("no merge base is not an empty merge base", async (t) => {
  const dir = repo(t, (d, { write, commit, git }) => {
    write("src/a/x.ts", CONFORMING);
    commit("init");
    git("checkout", "-q", "--orphan", "other");
    git("rm", "-rqf", ".");
    write("src/b/y.ts", CONFORMING);
    commit("unrelated");
    git("checkout", "-q", "main");
  });

  const found = await mergeBase(dir, "main", "main");
  assert.equal(found.found, true);
  assert.ok(found.sha);

  // git exits 1 here with empty stdout and no stderr. Code that reads stdout
  // without the exit code passes "" downstream as if it were a sha.
  const none = await mergeBase(dir, "main", "other");
  assert.equal(none.found, false);
  assert.equal(none.failed, false);
  assert.equal(none.sha, null);

  const broken = await mergeBase(dir, "main", "no-such-ref");
  assert.equal(broken.found, false);
  assert.equal(broken.failed, true);
});

// --- E7: a renamed directory keeps its claims ---

test("a renamed directory keeps its baseline population", async (t) => {
  const before = Array.from({ length: 8 }, (_, i) => `src/services/s${i}.ts`);
  let sha;

  const dir = repo(t, (d, { write, commit, git }) => {
    for (const [i, rel] of before.entries()) write(rel, i === 0 ? VIOLATING : CONFORMING);
    sha = commit("init");
    git("mv", "src/services", "src/domain");
    commit("rename the directory");
  });

  const pin = buildPin([area("src/services", before)], { sha });
  const after = before.map((rel) => rel.replace("src/services/", "src/domain/"));

  const state = await resolve(dir, { pin, baseRef: "main" });
  assert.equal(state.renames.get("src/domain/s0.ts"), "src/services/s0.ts");

  const population = baselinePopulation(state, area("src/domain", after));
  assert.equal(population.status, "ok");
  assert.equal(population.areaPath, "src/services");
  assert.deepEqual(population.files.map((f) => f.rel), before);
  assert.equal(population.files[0].currentRel, "src/domain/s0.ts");

  const counts = await countAtBaseline(dir, sha, population.files.map((f) => f.rel));
  assert.equal(counts.candidates, 8);
  assert.equal(counts.conforming, 7, "the pre-rename violation is still counted");

  // Without the rename map the new paths do not exist at the baseline sha, so
  // the area matches no pin and loses every claim it had.
  const blind = baselinePopulation({ ...state, renames: new Map() }, area("src/domain", after));
  assert.equal(blind.status, "postdates-baseline");
});

test("a rename made on the branch under review is still followed", async (t) => {
  const before = Array.from({ length: 6 }, (_, i) => `src/services/s${i}.ts`);
  let sha;

  const dir = repo(t, (d, { write, commit, git }) => {
    for (const rel of before) write(rel, CONFORMING);
    sha = commit("init");
    git("checkout", "-q", "-b", "feature");
    git("mv", "src/services", "src/domain");
    commit("rename on the branch");
  });

  // The rename is not in baseline..main, only in baseline..HEAD. Following the
  // drift range alone would read this area as greenfield.
  const pin = buildPin([area("src/services", before)], { sha });
  const state = await resolve(dir, { pin, baseRef: "main" });

  assert.equal(state.drift.total, 0, "drift still ignores the branch's own moves");

  const population = baselinePopulation(state, area("src/domain", before.map((r) => r.replace("services", "domain"))));
  assert.equal(population.status, "ok");
  assert.equal(population.files.length, 6);
});

test("a path holding a newline stays one path through the rename map", needsPosixPaths, async (t) => {
  const odd = "src/services/we\nird.ts";
  const files = ["src/services/plain.ts", odd];
  let sha;

  const dir = repo(t, (d, { write, commit, git }) => {
    for (const rel of files) write(rel, CONFORMING);
    sha = commit("init");
    git("mv", "src/services", "src/domain");
    commit("rename the directory");
  });

  const pin = buildPin([area("src/services", files)], { sha });
  assert.equal(loadPin(dir), null, "nothing is written yet");
  writePin(dir, pin);
  assert.deepEqual(loadPin(dir).areas[0].files, [odd, "src/services/plain.ts"].sort());

  const state = await resolve(dir, { pin, baseRef: "main" });

  // A newline-split diff turns this one rename record into three junk entries,
  // and the moved file loses the claims it carried.
  assert.equal(state.renames.size, 2);
  assert.equal(state.renames.get("src/domain/we\nird.ts"), odd);

  const moved = files.map((rel) => rel.replace("src/services/", "src/domain/"));
  const population = baselinePopulation(state, area("src/domain", moved));
  assert.equal(population.status, "ok");
  assert.deepEqual(population.missing, []);
  assert.deepEqual(population.files.map((f) => f.rel).sort(), [...files].sort());

  const counts = await countAtBaseline(dir, sha, population.files.map((f) => f.rel));
  assert.equal(counts.candidates, 2, "both blobs come back by their pinned paths");
});

// --- the scan-facing seam ---

test("one call answers everything the scan needs about an area's baseline", async (t) => {
  // The scan used to assemble this itself: load the pin, resolve the state,
  // build a population per area, measure, and then read `population.files`,
  // `population.missing`, `f.currentRel ?? f.rel` and `population.status` back
  // out. Four record shapes and an ordering nobody wrote down.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a.ts", CONFORMING);
    write("src/b.ts", CONFORMING);
    sha = commit("init");
  });

  const rels = ["src/a.ts", "src/b.ts"];
  const areas = [area("src", rels)];
  writePin(dir, buildPin(areas, { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  const measured = await measure(dir, state, areas, {
    headParsed: new Map(rels.map((rel) => [rel, { rel, ok: true, hits: {} }])),
    parse: async () => ({ records: new Map() }),
    reduce: () => [{ key: "d", candidates: 4, conforming: 4 }],
  });

  const one = measured.get("aaaaaaaa");
  assert.equal(one.gate, null, "nothing closes an area whose pinned files are all still there");
  assert.deepEqual(one.population, { status: "ok", files: 2, missing: 0 });
  assert.equal(one.pinned.fileCount, 2, "the gates read the pinned population's shape, not today's");
  assert.equal(one.pinned.dirCount, 1);
  assert.deepEqual(one.dims, [{ key: "d", candidates: 4, conforming: 4 }]);
});

test("an area holding a file the pin never had is closed before any gate is asked", async (t) => {
  // E1: a pinned file that left the area is a population a human has not
  // accepted, and it closes the area rather than being folded into the counts.
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    write("src/a.ts", CONFORMING);
    write("src/b.ts", CONFORMING);
    sha = commit("init");
    git("mv", "src/b.ts", "src/moved.ts");
    commit("move");
  });

  const areas = [area("src", ["src/a.ts", "src/b.ts"])];
  writePin(dir, buildPin(areas, { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  const measured = await measure(dir, state, [area("src", ["src/a.ts"])], {
    headParsed: new Map(),
    parse: async () => ({ records: new Map() }),
    reduce: () => [],
  });

  assert.equal(measured.get("aaaaaaaa").gate, "population-change");
});

test("a file the parser rejects at the pin and rejects today has not changed population", async (t) => {
  // Suppressing the whole area on any unexamined pinned file reads a permanent
  // blind spot as a population that moved. React is written in Flow, which oxc
  // does not take: 287 of its files are rejected at either revision, and 507 of
  // its 986 slots were closed for it. Nothing about that population changed. A
  // file that has become examinable since the pin still closes the area,
  // because the baseline is then missing sites today can see.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a.ts", CONFORMING);
    write("src/flow.ts", CONFORMING);
    sha = commit("init");
  });

  const areas = [area("src", ["src/a.ts", "src/flow.ts"])];
  writePin(dir, buildPin(areas, { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  // What the scan holds for HEAD: one file examined, one the parser rejected.
  const headParsed = new Map([
    ["src/a.ts", { rel: "src/a.ts", ok: true, hits: {}, kind: "ok" }],
    ["src/flow.ts", { rel: "src/flow.ts", ok: false, kind: "rejected" }],
  ]);

  // The pin side has to carry a record too: an empty map is a blob that never
  // came back, which is a different cause with a different answer.
  const pinned = new Map([
    ["src/a.ts", { rel: "src/a.ts", ok: true, hits: {}, kind: "ok" }],
    ["src/flow.ts", { rel: "src/flow.ts", ok: false, kind: "rejected" }],
  ]);

  const measured = await measure(dir, state, areas, {
    headParsed,
    parse: async () => ({ records: pinned }),
    reduce: () => [{ key: "d", candidates: 4, conforming: 4 }],
  });

  assert.equal(measured.get("aaaaaaaa").gate, null, "a file rejected at both revisions is a constant, not a change");
});

/**
 * The guard side of E8, which nothing reached: coverage named `unread++` as a
 * line the whole suite never executes, so every mutation to this branch
 * survived and the E1/E2 suppression could be deleted with CI green.
 */
const twoFiles = (t) => {
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a.ts", CONFORMING);
    write("src/other.ts", CONFORMING);
    sha = commit("init");
  });
  return { dir, sha };
};

const measureWith = (dir, state, areas, pinned, head) =>
  measure(dir, state, areas, {
    headParsed: head,
    parse: async () => ({ records: pinned }),
    reduce: () => [{ key: "d", candidates: 4, conforming: 4 }],
  });

const rec = (rel, ok) => [rel, ok ? { rel, ok: true, hits: {}, kind: "ok" } : { rel, ok: false, kind: "rejected" }];

test("a pinned file readable today but not at the pin closes the area", async (t) => {
  // The baseline is then missing sites today can see, which is a population
  // this cannot count. The file has to differ between the two revisions or
  // `reuseUnchanged` hands the pin side today's record and the blob is never
  // read at all.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a.ts", CONFORMING);
    write("src/other.ts", CONFORMING);
    sha = commit("init");
    write("src/other.ts", `${CONFORMING}\nexport const changed = 1\n`);
    commit("edit");
  });
  const areas = [area("src", ["src/a.ts", "src/other.ts"])];
  writePin(dir, buildPin(areas, { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  const measured = await measureWith(
    dir, state, areas,
    new Map([rec("src/a.ts", true), rec("src/other.ts", false)]),
    new Map([rec("src/a.ts", true), rec("src/other.ts", true)])
  );

  assert.equal(measured.get("aaaaaaaa").gate, "population-change");
});

test("a pinned file with no record at HEAD at all closes the area", async (t) => {
  // Absent is not the same as examined-and-rejected, and reading it as the
  // second is how a blob nobody fetched became a stated directive.
  const { dir, sha } = twoFiles(t);
  const areas = [area("src", ["src/a.ts", "src/other.ts"])];
  writePin(dir, buildPin(areas, { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  const measured = await measureWith(
    dir, state, areas,
    new Map([rec("src/a.ts", true), rec("src/other.ts", false)]),
    new Map([rec("src/a.ts", true)])
  );

  assert.equal(measured.get("aaaaaaaa").gate, "population-change");
});

test("a pinned blob that never came back closes the area, whatever HEAD says of it", async (t) => {
  // `showBlob` refuses a file over the same 4 MiB cap the parser skips at, so
  // an oversize pinned file is refused at the pin and skipped at HEAD. Read as
  // a blind spot, the area stated a directive with that file's sites counted at
  // neither revision and nothing saying so.
  const { dir, sha } = twoFiles(t);
  const areas = [area("src", ["src/a.ts", "src/other.ts"])];
  writePin(dir, buildPin(areas, { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  const measured = await measureWith(
    dir, state, areas,
    new Map([rec("src/a.ts", true)]),
    new Map([rec("src/a.ts", true), rec("src/other.ts", false)])
  );

  assert.equal(measured.get("aaaaaaaa").gate, "population-change");
});

test("a pinned file read as text closes the rows of its own language alone where it is gone, or was past the size cap and is not today", async (t) => {
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a.ts", CONFORMING);
    write("src/seed.sql", "INSERT INTO a VALUES (1);\n");
    sha = commit("init");
  });
  const pinned = [area("src", ["src/a.ts", "src/seed.sql"])];
  writePin(dir, buildPin(pinned, { sha }));
  const state = await resolve(dir, { baseRef: "main" });
  // The pin's own copy of the seed file is past the cap, so it has no record, and today's differs from it.
  writeFileSync(join(dir, "src/seed.sql"), "INSERT INTO a VALUES (2);\n");
  const closedBy = async (head, areas = pinned) => {
    const { gate, lost } = (await measureWith(dir, state, areas, new Map([rec("src/a.ts", true)]), new Map([rec("src/a.ts", true), ...head]))).get("aaaaaaaa");
    return { gate, lost: [...lost] };
  };

  assert.deepEqual(await closedBy([rec("src/seed.sql", false)]), { gate: null, lost: [] }, "past the cap at both");
  assert.deepEqual(await closedBy([rec("src/seed.sql", true)]), { gate: null, lost: ["sql"] }, "readable today");
  assert.deepEqual(await closedBy([], [area("src", ["src/a.ts"])]), { gate: null, lost: ["sql"] }, "removed");
  assert.deepEqual(await closedBy([], [area("src", ["src/seed.sql"])]), { gate: "population-change", lost: ["js"] }, "a parsed language's file removed");
});

test("a rejected file that was renamed is still found at HEAD under its new name", async (t) => {
  // The HEAD lookup has to follow the rename map, or a file renamed since the
  // pin is never matched, reads as having no HEAD record, and closes the area
  // that E8 exists to keep open.
  let sha;
  const dir = repo(t, (d, { write, commit, git }) => {
    write("src/a.ts", CONFORMING);
    write("src/flow.ts", CONFORMING);
    sha = commit("init");
    git("mv", "src/flow.ts", "src/renamed.ts");
    commit("rename");
  });
  const areas = [area("src", ["src/a.ts", "src/renamed.ts"])];
  writePin(dir, buildPin([area("src", ["src/a.ts", "src/flow.ts"])], { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  const measured = await measureWith(
    dir, state, areas,
    new Map([rec("src/a.ts", true), rec("src/flow.ts", false)]),
    // At HEAD the file carries its new name, and it is still rejected.
    new Map([rec("src/a.ts", true), rec("src/renamed.ts", false)])
  );

  assert.equal(measured.get("aaaaaaaa").gate, null, "rejected at both revisions, under either name");
});

test("a pinned record that parsed but carries no sites is not a counted file", async (t) => {
  // `usable` is what the counts are taken over, so a record with no hits at all
  // cannot join it. Dropping the `hits` half of the test let a record that
  // answered nothing stand in for one that answered.
  const { dir, sha } = twoFiles(t);
  const areas = [area("src", ["src/a.ts", "src/other.ts"])];
  writePin(dir, buildPin(areas, { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  // Hitless on both sides: the file is unchanged, so `reuseUnchanged` hands the
  // pin side today's record and a hitless one there is what reaches the loop.
  const hitless = { rel: "src/other.ts", ok: true, kind: "ok" };
  const measured = await measureWith(
    dir, state, areas,
    new Map([rec("src/a.ts", true), ["src/other.ts", hitless]]),
    new Map([rec("src/a.ts", true), ["src/other.ts", hitless]])
  );

  assert.equal(measured.get("aaaaaaaa").gate, "population-change");
});

test("resolve reads the pin itself, so the caller never holds one", async (t) => {
  // The corpus size the layout was resolved from travels with the state: the
  // area floor is a step function of it, so deriving it from today's file count
  // re-partitions the repository on one added file and every area then reads as
  // a population change against a pin that knew the old layout.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a.ts", CONFORMING);
    sha = commit("init");
  });
  writePin(dir, buildPin([area("src", ["src/a.ts"])], { sha, corpus: 41 }));

  const state = await resolve(dir, { baseRef: "main" });

  assert.equal(state.partitionSize, 41);
  assert.equal(state.countsOnly, false);
});

test("a baseline pass that answered for part of its population says so", async (t) => {
  // F7 applies to both corpus reads, not just the first. The baseline
  // materialises blobs and parses them a second time, and the Ruby bridge can
  // hit its per-line guard there exactly as it can on the working tree. Dropped,
  // the scan states directives over a population it only partly counted.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a.ts", CONFORMING);
    sha = commit("init");
  });
  // The file differs from the pin, so it is materialised and reparsed rather
  // than reused from the corpus pass.
  writeFileSync(join(dir, "src", "a.ts"), VIOLATING);

  const areas = [area("src", ["src/a.ts"])];
  writePin(dir, buildPin(areas, { sha }));
  const state = await resolve(dir, { baseRef: "main" });

  const measured = await measure(dir, state, areas, {
    headParsed: new Map(),
    parse: async (files) => ({
      records: new Map(files.map((f) => [f.rel, { rel: f.rel, ok: true, hits: {} }])),
      truncated: true,
    }),
    reduce: () => [],
  });

  assert.equal(measured.truncated, true, "the second corpus read carries the same flag the first does");
});

test("the pin delta agrees with its own counts, at one and at many", () => {
  // This line is what a human reads before accepting a population, and the
  // first pass at the plural fixed the noun and left both verbs plural.
  const one = formatDelta({ from: null, to: "a".repeat(40), addedFiles: 1, removedFiles: 1, areas: [] });
  const many = formatDelta({ from: null, to: "a".repeat(40), addedFiles: 3, removedFiles: 2, areas: [] });

  assert.match(one, /^1 file enters the baseline population, 1 leaves it$/m);
  assert.match(many, /^3 files enter the baseline population, 2 leave it$/m);
});

test("a first pin says how many areas entered, not one line per area", () => {
  // On a first pin every area is new by arithmetic, so a line per directory
  // says the same thing once per directory: 128 of the 133 lines on a measured
  // 127-area repository. A re-pin is where the per-area delta is the point,
  // because there the numbers differ from each other.
  const areas = Array.from({ length: 4 }, (_, i) => ({
    path: `src/a${i}`,
    added: [`src/a${i}/x.ts`, `src/a${i}/y.ts`],
    removed: [],
    isNew: true,
  }));

  const first = formatDelta({ from: null, to: "a".repeat(40), addedFiles: 8, removedFiles: 0, areas });

  assert.match(first, /^baseline pinned at aaaaaaaa$/m);
  assert.match(first, /^8 files enter the baseline population, 0 leave it$/m);
  assert.match(first, /^4 areas enter it$/m, first);
  assert.doesNotMatch(first, /\(new area\)/, "no line per area on a first pin");
  assert.doesNotMatch(first, /src\/a0/, "and no path repeated once per directory");
});

test("a re-pin keeps the per-area delta, which is the whole point of one", () => {
  const areas = [
    { path: "src/a", added: ["src/a/w.ts"], removed: ["src/a/y.ts"], isNew: false },
    { path: "src/b", added: ["src/b/n.ts"], removed: [], isNew: true },
  ];

  const again = formatDelta({ from: "b".repeat(40), to: "a".repeat(40), addedFiles: 2, removedFiles: 1, areas });

  assert.match(again, /^"src\/a"  \+1 -1$/m, again);
  assert.match(again, /^"src\/b" \(new area\)  \+1 -0$/m, again);
  assert.match(again, /^ {2}- "src\/a\/y\.ts"$/m, "and the files that left it");
  assert.doesNotMatch(again, /areas enter it/, "the count line is the first pin's");
});

test("a pin and its delta list areas in code-unit order, whatever the host's locale", () => {
  const area = (path) => ({ id: path, path, files: [{ rel: `${path}/f.ts` }] });
  const pin = buildPin([area("a"), area("ä"), area("B")], { sha: "a".repeat(40) });

  assert.deepEqual(pin.areas.map((a) => a.path), ["B", "a", "ä"]);
  assert.deepEqual(pinDelta(null, pin).areas.map((a) => a.path), ["B", "a", "ä"]);
});

test("a pin path holding a fifo reads as no pin, rather than waiting on it", needsPosixSpecialFiles, (t) => {
  // A plain read of a fifo waits for a writer for ever, and this runs on every
  // scan and every check. Driven in a child with a bound, because a hung read
  // holds this process too.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-fifo-"));
  t.after(() => removeTree(dir));
  mkdirSync(join(dir, ".claude/anatomiya"), { recursive: true });
  execFileSync("mkfifo", [join(dir, PIN_PATH)]);

  const script = `import { loadPin } from ${JSON.stringify(new URL("../plugins/anatomiya/lib/baseline.mjs", import.meta.url).href)};
    process.stdout.write(JSON.stringify(loadPin(${JSON.stringify(dir)})));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 8000 });

  assert.equal(run.signal, null, `still waiting on the fifo after 8 seconds: killed by ${run.signal}`);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout), null);
});

test("a linked worktree with no pin of its own reads its main checkout's, and its own once it has one", async (t) => {
  // The pin names commits in the history every worktree shares, and a worktree
  // is where a session goes to work: with no pin of its own, every finding there
  // was capped at FIX in a repository that had one. The hooks already read the
  // main checkout's map there; the pin follows the same rule.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  const main = buildPin([area("src/a", ["src/a/x.ts"])], { sha });
  writePin(dir, main);
  const wt = join(mkdtempSync(join(tmpdir(), "anatomiya-baseline-wt-")), "wt");
  t.after(() => removeTree(join(wt, "..")));
  execFileSync("git", ["worktree", "add", "-q", wt], { cwd: dir, stdio: "pipe" });

  assert.deepEqual(loadPin(wt), main, "borrowed from the main checkout");

  const own = buildPin([area("src/a", ["src/a/x.ts", "src/a/y.ts"])], { sha });
  writePin(wt, own);
  assert.deepEqual(loadPin(wt), own, "its own once written");
  assert.deepEqual(loadPin(dir), main, "and the main checkout's is untouched");
});

/* --- where a pin can be written, said before one is planned (A19) --- */

test("a pin that cannot be written there is refused by name, before a dry run answers", async (t) => {
  // Measured: `pin --dry-run` said "would write" and `pin` then died on a raw
  // ENOTDIR, EEXIST or EISDIR out of mkdir or the rename. `pinTarget` is what
  // the dry run asks, so it refuses the shapes the write cannot get past.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  const pin = buildPin([area("src/a", ["src/a/x.ts"])], { sha });
  const cases = [
    [".claude", "file", ".claude is not a directory, so no pin is written there: remove it and pin again"],
    [".claude/anatomiya", "file", ".claude/anatomiya is not a directory, so no pin is written there: remove it and pin again"],
    [PIN_PATH, "dir", `${PIN_PATH} is not a file, so no pin is written there: remove it and pin again`],
    [".claude/anatomiya", "link", ".claude/anatomiya is a link to .claude/notes.md, which is not a directory, so no pin is written there: replace the link with a directory and pin again"],
  ];
  for (const [at, shape, message] of cases) {
    await removeTree(join(dir, ".claude"));
    mkdirSync(join(dir, at, ".."), { recursive: true });
    if (shape === "file") writeFileSync(join(dir, at), "occupied\n");
    if (shape === "dir") mkdirSync(join(dir, at));
    if (shape === "link") {
      writeFileSync(join(dir, ".claude", "notes.md"), "notes\n");
      symlinkSync("notes.md", join(dir, at));
    }
    assert.throws(() => pinTarget(dir), (err) => err.message === message, `${at} as a ${shape}`);
    assert.throws(() => writePin(dir, pin), (err) => err.message === message, `${at} as a ${shape}, written`);
  }
});

test("a pin store linked elsewhere in the repository is neither written nor read", async (t) => {
  // Measured: a committed `.claude/anatomiya -> ../.git/hooks` had `pin` write
  // baseline.json into .git/hooks while printing `.claude/anatomiya`. Inside the
  // repository is not the rule; inside its own `.claude` is.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  const hooks = join(dir, ".git", "hooks");
  const pin = buildPin([area("src/a", ["src/a/x.ts"])], { sha });
  writeFileSync(join(hooks, "baseline.json"), JSON.stringify(pin));
  const before = readdirSync(hooks).sort();
  mkdirSync(join(dir, ".claude"), { recursive: true });
  symlinkSync("../.git/hooks", join(dir, ".claude", "anatomiya"));

  assert.throws(() => pinTarget(dir), /resolves outside the repository's own \.claude directory/);
  assert.throws(() => writePin(dir, pin), /resolves outside the repository's own \.claude directory/);
  assert.deepEqual(readdirSync(hooks).sort(), before);
  assert.equal(loadPin(dir), null, "and the pin there is not this repository's");
});

test("a baseline.json linked out of the repository is no pin", async (t) => {
  // The directory was resolved and the leaf was not: a committed
  // `.claude/anatomiya/baseline.json -> /elsewhere/baseline.json` had readPin
  // return the pin outside. A write replaces the link as an entry.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  const outside = mkdtempSync(join(tmpdir(), "anatomiya-outside-"));
  t.after(() => removeTree(outside));
  const planted = buildPin([area("src/a", ["src/a/x.ts"])], { sha });
  writeFileSync(join(outside, "baseline.json"), JSON.stringify(planted));
  mkdirSync(join(dir, ".claude", "anatomiya"), { recursive: true });
  symlinkSync(join(outside, "baseline.json"), join(dir, PIN_PATH));

  assert.deepEqual(readPin(dir), { pin: null, unreadable: null });

  const own = buildPin([area("src/a", ["src/a/x.ts"])], { sha, corpus: 1 });
  writePin(dir, own);
  assert.deepEqual(loadPin(dir), own);
  assert.deepEqual(JSON.parse(readFileSync(join(outside, "baseline.json"), "utf8")), planted, "untouched");
});

test("a pinned corpus size that is not a count of files is not a pin", async (t) => {
  // Measured: `corpus: -5` made the area floor NaN, so every one-file directory
  // became an area; a count smaller than the files the pin itself lists is one
  // no scan wrote either.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    write("src/a/y.ts", CONFORMING);
    sha = commit("init");
  });
  const good = buildPin([area("src/a", ["src/a/x.ts", "src/a/y.ts"])], { sha, corpus: 2 });
  mkdirSync(join(dir, ".claude", "anatomiya"), { recursive: true });
  for (const corpus of [-5, 1.5, "41", null, 1, 2 ** 53]) {
    writeFileSync(join(dir, PIN_PATH), JSON.stringify({ ...good, corpus }));
    const read = readPin(dir);
    assert.equal(read.pin, null, JSON.stringify(corpus));
    assert.match(read.unreadable, /corpus/, JSON.stringify(corpus));
  }
  writeFileSync(join(dir, PIN_PATH), JSON.stringify(good));
  assert.deepEqual(loadPin(dir), good);

  // A pin handed in directly has not been through readPin, and its size is not
  // carried either.
  const state = await resolve(dir, { pin: { ...good, corpus: -5 }, baseRef: "main" });
  assert.equal(state.partitionSize, null);
  assert.deepEqual(buildPin([], { sha, corpus: -5 }).corpus, undefined);
});

test("a pinned area ceiling no give-back could have settled on is not a pin", async (t) => {
  // A give-back returns as many areas as its ceiling and rises only past the
  // plain one, which is 120 for a corpus this size.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  const areas = Array.from({ length: 122 }, (_, i) => area(`m${i}`, [`m${i}/x.ts`]));
  const good = buildPin(areas, { sha, corpus: 122, ceiling: 122 });
  assert.equal(good.ceiling, 122);
  mkdirSync(join(dir, ".claude", "anatomiya"), { recursive: true });
  const notACount = "the area ceiling it names is not a count of its areas";
  const outside = "the area ceiling it names is outside what a pin of its corpus can settle on";
  for (const [ceiling, why] of [[-1, notACount], [121.5, notACount], ["122", notACount], [null, notACount], [123, notACount], [120, outside]]) {
    writeFileSync(join(dir, PIN_PATH), JSON.stringify({ ...good, ceiling }));
    const read = readPin(dir);
    assert.equal(read.pin, null, JSON.stringify(ceiling));
    assert.equal(read.unreadable, why, JSON.stringify(ceiling));
  }
  // No pin this build writes names a ceiling without the corpus it was measured against.
  const { corpus, ...uncounted } = good;
  writeFileSync(join(dir, PIN_PATH), JSON.stringify({ ...uncounted, ceiling: 121 }));
  assert.deepEqual(readPin(dir), { pin: null, unreadable: "the area ceiling it names comes with no corpus size" });
  writeFileSync(join(dir, PIN_PATH), JSON.stringify(good));
  assert.equal(loadPin(dir).ceiling, 122, "a give-back's own pin names its whole count");
  writeFileSync(join(dir, PIN_PATH), JSON.stringify({ ...good, ceiling: 121 }));
  assert.equal(loadPin(dir).ceiling, 121);
  assert.equal((await resolve(dir, { baseRef: "main" })).ceiling, 121);
  const gone = await resolve(dir, { pin: { ...good, ceiling: 121, sha: "0".repeat(40) }, baseRef: "main" });
  assert.deepEqual([gone.status, gone.ceiling], ["unreachable", 121], "a pin past reach still names the partition");

  assert.equal((await resolve(dir, { pin: { ...good, ceiling: -1 }, baseRef: "main" })).ceiling, null);
  assert.equal(buildPin(areas, { sha, corpus: 122 }).ceiling, undefined, "no give-back names no ceiling");
});

test("a pinned area ceiling is bounded by twice the plain one, whatever the pin lists", async (t) => {
  // The pin lists its own areas and sizes its own corpus, so only the plain
  // ceiling of that corpus, itself clamped, may bound what a pin can lift.
  let sha;
  const dir = repo(t, (d, { write, commit }) => {
    write("src/a/x.ts", CONFORMING);
    sha = commit("init");
  });
  mkdirSync(join(dir, ".claude", "anatomiya"), { recursive: true });
  const pinOf = (n, corpus) => buildPin(Array.from({ length: n }, (_, i) => area(`zz${i}`, [`zz${i}/a.ts`])), { sha, corpus, ceiling: n });
  // 1080 files: a plain ceiling of 120, and 80 forged areas on 120 real ones.
  for (const [n, corpus, ok] of [[200, 1080, true], [240, 1080, true], [241, 1080, false], [1000, 1e9, true], [1001, 1e9, false]]) {
    writeFileSync(join(dir, PIN_PATH), JSON.stringify(pinOf(n, corpus)));
    const read = readPin(dir);
    assert.equal(read.pin?.ceiling ?? null, ok ? n : null, `${n} areas on ${corpus} files`);
    if (!ok) assert.equal(read.unreadable, "the area ceiling it names is outside what a pin of its corpus can settle on");
  }
});
