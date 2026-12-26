#!/usr/bin/env node
/**
 * The with-map / without-map diff on one stated claim (G5); what a whole
 * session gets from the plugin is `scripts/ab-scenario.mjs` (G18).
 *
 * Never a review-comment count: comment data only sees what got through review,
 * preventable comments were 8.5% of a measured 4,616-comment corpus, and 93.5%
 * of pull requests held at least one comment the map could not have prevented,
 * so they came back anyway.
 *
 * The order below is the experiment. Step 4 is the one that makes the rest
 * mean anything: an arm where the map did not attach, or an arm where it
 * attached and should not have, measured nothing at all.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseArgs, USAGE } from "./ab/args.mjs";
import { rankAreas, noHeadroom } from "./ab/pick.mjs";
import { buildArms, probeFor } from "./ab/arms.mjs";
import { runTrial } from "./ab/run.mjs";
import { engineRan } from "./ab/engine.mjs";
import { scoreArm } from "./ab/score.mjs";
import { render } from "./ab/render.mjs";
import { repoLabel } from "./ab/label.mjs";
import { BINARY } from "./plugins.mjs";
import { die, invokedAs } from "./entry.mjs";
import { RESULTS_ROOT, runFrozen } from "./frozen-build.mjs";
import { isCorpusPath } from "../plugins/anatomiya/lib/corpus.mjs";
import { FACTS_PATH, factsAt } from "../plugins/anatomiya/lib/facts.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Where a result file goes: the checkout a frozen run was started from, else this one.
const results = process.env[RESULTS_ROOT] ?? root;

async function main(argv) {
  const args = parseArgs(argv);
  if (args.error) die(`${args.error}\n\n${USAGE}`);
  // The run is the harness at that commit, binary and plugin both; this one only starts it.
  if (args.frozen !== undefined) {
    const ran = runFrozen(args.frozen, "scripts/ab.mjs", argv);
    if (ran.error) die(ran.error);
    process.exit(ran.status);
  }

  // No settings gate: a trial loads only the project and local sources, which
  // `buildArms` has cleared, so the operator's own settings never reach one.

  // 1. A map measured against an accepted baseline, which is what arm A is for.
  mapAndPin(args.repo);

  // 2. Where the arms could differ at all.
  const { facts, problem } = factsAt(join(args.repo, FACTS_PATH));
  if (problem) die(`${FACTS_PATH} in ${args.repo} was not read: ${problem.why}`);
  // A named target measures the claim the experiment is about; the ranking is
  // the default for when the question is only "where is there headroom".
  const ranked = rankAreas(facts).filter(
    (r) => (!args.key || r.key === args.key) && (!args.area || r.path === args.area)
  );
  const target = ranked[0];
  const refused = noHeadroom(target, args);
  if (refused) die(refused);
  console.log(`measuring ${target.key} in ${target.path}: ${target.ratio.toFixed(3)}, headroom ${target.headroom.toFixed(3)}`);

  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: args.repo, encoding: "utf8" }).trim();
  // What the result file calls this repository. Never the path it sits at: the
  // file is a document other people read, and a home directory is neither theirs
  // nor checkable.
  let origin = null;
  let label;
  let result;
  try {
    try {
      origin = execFileSync("git", ["remote", "get-url", "origin"], { cwd: args.repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      // A clone with no origin names itself by its directory, which is all it has.
    }
    label = repoLabel(args.repo, origin);
    const prompt = readFileSync(args.task, "utf8");

    // 3. Two checkouts of one commit, one holding the map.
    const arms = await buildArms(args.repo, sha);
    try {
      // 4. An unverified arm is not an arm.
      const said = await verifyInjection(arms, probeFileIn(args.repo, target.path), target.path, args.engine);

      // 5. The trials.
      const trials = await runTrials(arms, prompt, args.engine, args.trials);

      // 6. The result file quotes the engine the trials reported, not the flags they
      // were given. A run whose arms answered from two engines measured nothing.
      const ran = engineRan(args.engine, [...trials.a, ...trials.b]);
      if (ran.error) throw new Error(ran.error);
      if (ran.note) console.log(ran.note);
      result = { target, sha, label, said, engine: ran.engine, ...(await scoreTrials(trials, target, facts.corpus?.frameworks ?? [])) };
    } finally {
      await arms.dispose();
    }
  } catch (err) {
    die(err.message);
  }

  // 7. The file a reader quotes.
  const out = args.out ?? join(results, "docs/measurements", `${label.split("/").at(-1)}.md`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, render(result, args));
  console.log(`wrote ${out}`);
}

/** Scan, pin, then scan again, so the map arm A copies is measured against an accepted baseline. */
export function mapAndPin(repo) {
  for (const verb of ["scan", "pin", "scan"]) execFileSync(process.execPath, [BINARY, verb, repo], { stdio: "inherit" });
}

/**
 * A file under `area` the corpus holds, to probe with, because the map's own
 * globs are what attach it: a tracked file the scan excluded attaches nothing,
 * and a hand-kept extension list here missed every `.mjs` repository, this one
 * included. Throws where the area holds none.
 */
export function probeFileIn(repo, area) {
  const found = execFileSync("git", ["ls-files", "-z", "--", `${area}/`], { cwd: repo, encoding: "utf8" })
    .split("\0")
    .find((f) => f && isCorpusPath(f));
  if (!found) throw new Error(`no readable file under ${area} to probe with`);
  return found;
}

/**
 * What Claude Code loaded in a session, by its own `InstructionsLoaded` event: the first heading of each area file, or
 * `line` where a file holds it. Null where it reported no instruction file at all: nothing loaded, or a build that
 * fires no such event. Each event is a file of its own in `events`: the hooks of two run at once, and appended to one
 * file the second begins inside the first one's line.
 */
function given(events, line) {
  const files = readdirSync(events).map((name) => JSON.parse(readFileSync(join(events, name), "utf8")).file_path).sort();
  if (files.length === 0) return null;
  if (line !== null) return files.some((file) => readFileSync(file, "utf8").includes(line)) ? [line] : [];
  const areas = [...new Set(files)].filter((file) => basename(file).startsWith("anatomiya-area-"));
  return areas.map((file) => /^# (.*)$/m.exec(readFileSync(file, "utf8"))?.[1] ?? basename(file));
}

/**
 * Read `file` in each arm, and refuse the run where arm A was not given `area`'s map or arm B was given any. `perArm`
 * holds what only one arm runs with, such as no plugin at all, and `line` what arm A is given in place of a map.
 *
 * The build is believed ahead of the model: over eight sessions that each loaded the map of a directory above the
 * file, Haiku said NONE in three.
 */
export async function verifyInjection(arms, file, area, engine, log = console.log, perArm = {}, line = null) {
  const probe = probeFor(file);
  const said = {};
  const loaded = {};
  const logs = mkdtempSync(join(tmpdir(), "anatomiya-probe-"));
  try {
    for (const name of ["a", "b"]) {
      const events = join(logs, name);
      mkdirSync(events);
      const settings = { hooks: { InstructionsLoaded: [{ hooks: [{ type: "command", command: `cat > "$(mktemp '${events}/XXXXXX')"` }] }] } };
      const r = await runTrial(arms[name], probe, { ...engine, ...perArm[name], tools: ["Read"], settings });
      if (!r.ok) throw new Error(`the probe could not run in arm ${name}: ${r.reason}`);
      said[name] = r.stdout.trim().split("\n").at(-1) ?? "";
      loaded[name] = given(events, line);
    }
  } finally {
    rmSync(logs, { recursive: true, force: true });
  }
  const what = line === null ? "map" : "line";
  if (loaded.a !== null || line !== null) for (const name of ["a", "b"]) said[name] = loaded[name]?.join("; ") || "NONE";
  if (!said.a.includes(line ?? area)) throw new Error(`arm A did not receive the ${what}: it was given "${said.a}"`);
  if (!/NONE/i.test(said.b)) throw new Error(`arm B received a ${what} it should not have: it was given "${said.b}"`);
  log(`injection verified: A was given "${said.a}", B "${said.b}"`);
  return said;
}

/**
 * Alternating, so a rate limit partway through hits both arms equally, and each
 * from the commit, so no trial starts from another's files. `perArm` is as for
 * `verifyInjection`.
 */
export async function runTrials(arms, prompt, engine, count, log = console.log, perArm = {}) {
  const trials = { a: [], b: [] };
  for (let i = 0; i < count; i++) {
    for (const name of ["a", "b"]) {
      await arms.reset();
      const r = await runTrial(arms[name], prompt, { ...engine, ...perArm[name] });
      trials[name].push(r);
      const why = !r.ok ? `, ended early: ${r.reason}` : r.wrote.length ? "" : `, wrote nothing: ${r.reason}`;
      log(`  trial ${i + 1} arm ${name}: ${r.wrote.length} file(s)${why}`);
    }
  }
  return trials;
}

/** Both arms scored by the predicate the map stated, never by a second one. */
export async function scoreTrials(trials, target, frameworks) {
  const options = { key: target.key, frameworks, learned: target.learned ?? null, learnedKind: target.learnedKind ?? null };
  return { a: await scoreArm(trials.a, options), b: await scoreArm(trials.b, options) };
}

// One function rather than module scope, so every binding the seven steps share
// is declared where all of them can read it: two declared inside the `try`
// around the trials were read after it, and the document threw once every
// trial had been paid for.
if (invokedAs(import.meta.url)) await main(process.argv.slice(2));

