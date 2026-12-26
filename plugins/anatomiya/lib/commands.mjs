import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { absentInterpreter } from "./child.mjs";
import { pinPartition, scan } from "./scan.mjs";
import { writeMap } from "./write.mjs";
import { check } from "./check.mjs";
import { language } from "./langs.mjs";
import { collect, corpusByName, countUntrackedSource, gitRoot, lsFiles, mapTracked } from "./corpus.mjs";
import { buildPin, readPin, writePin, pinDelta, pinTarget, PIN_PATH } from "./baseline.mjs";
import { ask, askWhether, caseMagic, headSha, unaskedAs } from "./git.mjs";
import { encode, encodePath, firstLine } from "./encode.mjs";
import { byCode, escapes } from "./paths.mjs";
import { plural } from "./render-layout.mjs";
import { auditRules, excludeLine, EXCLUDE_LINES, isMapName, LISTED, listSome, PREFIX, recordFor, RULES_DIR, STORE_DIR, targetView, trackedRulesDir } from "./rules.mjs";
import { TARGETS, isClaude } from "./targets.mjs";
import { readFacts, refreshRecord } from "./facts.mjs";
import { buildVersion, NODE_PROBE_IDS, PROBE_IDS, couldNotRead, installProblem, lostGrammar, pluginRoot, probeName, readiness, readinessAfresh, readinessLines, remedyForMissing, versionLine } from "./readiness.mjs";
import { otherEntries, pinSummary, scanSummary } from "./summary.mjs";
import { untrackedSentence } from "./render.mjs";
import { removeStaleHook } from "./settings.mjs";
import { saveHistory } from "./history.mjs";
import { saveIndex } from "./code-index.mjs";
import { noIndex } from "./find-command.mjs";
import { usableIndex } from "./index-home.mjs";
import { commonDirOf, gitDirOf } from "./worktree.mjs";

/**
 * One entry per command: the whole recipe, composed once.
 *
 * The CLI used to compose these itself, which put the only copy of "what a pin
 * does" inside an argv parser. Everything here answers with objects and prints
 * nothing, so a caller that is not a terminal gets the same answer.
 */

/**
 * Scan the repository the path is in, and write the map unless this is a dry run.
 *
 * `targets` is the whole set of places it goes, or null for the ones already on.
 * `leaveAlone` is the other targets whose files this scan leaves as they are.
 * `carried` is the checker's last measured verdict, which only a refresh hands
 * in: the scan then does not run the checker, and a scan a person runs always does.
 * `history` in the answer says, per history walk, how many commits its store
 * supplied, how many git was asked for, and whether the store was written, and
 * `indexed` whether the code index was.
 */
export async function runScan(cwd, { dryRun = false, targets = null, leaveAlone = [], carried = null } = {}) {
  const history = {};
  const result = await scan(cwd, carried !== null ? { carried, history } : { history });
  // Only where it left nothing to read (B13). An engine missing for one
  // language costs that language's files and the scan goes on for the rest:
  // refusing here gave a TypeScript repository with one Gemfile no map at all
  // on every machine without Ruby, and the summary and the map say which
  // language went unread and what to do about it (B41).
  if (result.parse.missingParser && result.readNothing) throw notInstalled(result.parse, "scan");

  const plan = writeMap(result, { dryRun, targets, leaveAlone });
  // After the map, into the directory it made, and never on a dry run, which
  // drops what its walks read: the history stores are copies of what git
  // printed, kept beside the record, in no plan and no summary.
  await saveHistory(result.root, history, { write: !dryRun });
  const indexed = !dryRun && saveIndex(result.root, result.codeIndex());
  // 0.2.4 through 0.2.6 installed the re-delivery hook into the repository's own
  // settings, where `${CLAUDE_PLUGIN_ROOT}` is never substituted and Claude Code
  // refuses the hook by name on every prompt and every tool call. The plugin
  // declares it now, so what is left here is taking the broken one out. It
  // answers with a refusal rather than throwing one; the reasons are in
  // `removeStaleHook`.
  const hook = removeStaleHook(result.root, { dryRun });
  // The map stands whatever git answers, so a git that could not be asked is a line left out.
  const untracked = dryRun ? null : await untrackedMap(result.root, plan).catch(unaskedAs(null));
  // Asked only where a line below says who takes the next pin.
  const { status, unlisted } = result.baseline;
  const byHand = status === "unpinned" || unlisted ? await pinnedByHand(result.root).catch(unaskedAs(null)) : null;
  return { result, plan, hook, history, indexed, summary: scanSummary(result, plan, { dryRun, hook, untracked, byHand }) };
}

/** Why no background refresh ever takes a pin in this checkout, or null where one can. */
async function pinnedByHand(root) {
  if (await mapTracked(root)) return "committed";
  const remotes = await ask(root, ["remote"], "which remotes this clone has");
  return remotes.code === 0 && remotes.stdout.trim() === "" ? "no-remote" : null;
}

/**
 * The patterns that keep out of a commit what the next `git add -A` would put in one of this map, and the file they go
 * in, or null where it would put in none.
 *
 * Nothing else says so before the commit, and after it the refresh leaves the map as committed (A95). A directory
 * where git tracks a file of the map is committed on purpose, so what a scan adds there is nobody's surprise. Asked of
 * the files the plan names and never of a pattern alone, which a person's own file can match.
 */
async function untrackedMap(root, plan) {
  const magic = (await caseMagic(root)) ? ":(icase)" : "";
  const places = Object.entries(plan.targets).map(([id, { names }]) => {
    const dir = isClaude(TARGETS[id]) ? trackedRulesDir(root) : TARGETS[id].dir;
    return { line: excludeLine(TARGETS[id], dir), holds: names.map((name) => `${dir}/${name}`.toLowerCase()) };
  });
  places.splice(1, 0, { line: `${STORE_DIR}/`, holds: null });
  const listed = await ask(root, ["ls-files", "-z", "-t", "-c", "--others", "--exclude-standard", "--", ...places.map(({ line }) => magic + line)], "which files of the map it would commit");
  if (listed.code !== 0) return null;
  const entries = listed.stdout.split("\0").filter(Boolean).map((entry) => ({ untracked: entry.startsWith("? "), path: entry.slice(2).toLowerCase() }));
  const lines = places
    .filter(({ line, holds }) => {
      const ours = entries.filter(({ path }) => (holds === null ? path.startsWith(line) : holds.includes(path)));
      return ours.length > 0 && ours.every(({ untracked }) => untracked);
    })
    .map(({ line }) => line);
  if (lines.length === 0) return null;
  // A linked worktree's `.git` is a file, and the exclude it reads is its repository's own.
  const gitdir = gitDirOf(root);
  const path = join(gitdir === null ? join(root, ".git") : commonDirOf(gitdir), "info", "exclude");
  const inside = relative(root, path);
  return { lines, exclude: escapes(inside) ? path : inside.split(sep).join("/") };
}

/**
 * Accept the current population as the baseline (E5).
 *
 * A separate command, and it answers with the delta and no recommendation: the
 * moment a re-pin looks most warranted is the moment the agent's own output is
 * largest, and a suggestion there launders it.
 *
 * `collectFiles` is a seam for tests, which land a commit while the list is
 * read, and `parseFiles` one for the parse a pin at the area ceiling runs.
 */
export async function runPin(cwd, { dryRun = false, expect = null, collectFiles = collect, parseFiles } = {}) {
  const root = await gitRoot(cwd);
  const sha = await headSha(root);
  if (!sha) throw new Error("no commit to pin: this repository has no HEAD");
  // The refresh judges a commit and then pins; a commit landing between the two
  // would be pinned unjudged.
  if (expect !== null && sha !== expect) throw new Error(`HEAD moved from ${expect} to ${sha} before the pin was taken`);
  // Refused by the half that plans, so a dry run cannot answer with a clean
  // delta for a write that would land outside the repository.
  pinTarget(root);
  await refuseUnlikeHead(root);

  const { files, truncated, dropped } = await collectFiles(root);
  // Asked again once the list is read. It comes from the index, and reading it
  // takes seconds on a large repository: a commit or a `git add` landing in
  // that window put files into a pin labelled with the commit judged before.
  await refuseMoved(root, sha);
  // No repository size truncates the corpus any more, so this cannot fire from
  // `collect`. It stays because a pin must describe a whole population, and the
  // flag is the one thing that says whether this one is.
  if (truncated) throw new Error("only part of the corpus was read, so this would pin a partial population");
  // Paths outside a sparse checkout's cone are skip-worktree, so `git status`
  // is clean while the tree holds only part of HEAD. A file unreadable for any
  // other reason stays out of every scan as well, so it is no gap in the pin.
  if (dropped?.unreadable > 0) {
    const outside = await absentSkipWorktree(root);
    if (outside > 0) {
      throw new Error(
        `${plural(outside, "tracked file")} ${outside === 1 ? "is" : "are"} outside this sparse checkout, and a pin records HEAD: ` +
          "disable or widen the sparse checkout first, then pin"
      );
    }
  }
  // An empty population is not a smaller baseline, it is one that makes every
  // area written after it postdate it, so nothing is stated anywhere until a
  // human pins again. The usual cause is source nobody has committed yet, and
  // the scan counts that in the same state, so the refusal counts it too.
  if (files.length === 0) {
    const untracked = await countUntrackedSource(root);
    throw new Error(
      untracked
        ? `nothing to pin: ${untrackedSentence(untracked)}; commit them, then pin`
        : "nothing to pin: this repository tracks no source file"
    );
  }

  const areas = await pinPartition(files, { parseFiles });
  // The parse at the ceiling reads the tree for seconds more, so the tree it read is asked about again.
  await refuseMoved(root, sha);
  // No area is the empty population by another route: every area a later
  // commit makes postdates it.
  if (areas.length === 0) {
    const { shown, rest } = listSome(areas.orphaned.map((f) => f.rel).sort(byCode), LISTED.overview);
    const n = areas.orphaned.length;
    throw new Error(
      `nothing to pin: the ${plural(n, "source file")} tracked here ${n === 1 ? "sits" : "sit"} in no area ` +
        `(${shown.map(encodePath).join(", ")}${rest ? `, and ${rest} more` : ""}), and a pin with no area holds back ` +
        "every area made after it: pin once a directory holds enough source to be one"
    );
  }
  const next = buildPin(areas, { sha, corpus: files.length, ceiling: areas.ceiling, build: buildVersion() });
  // A pin on disk this build cannot read is compared against as nothing, and
  // replaced. Said, rather than printed as a first pin: it may be a conflict
  // somebody meant to resolve, or a newer build's.
  const { pin: previous, unreadable } = readPin(root);
  const delta = pinDelta(previous, next);
  if (!dryRun) writePin(root, next);

  return {
    summary: pinSummary({ root, previous, next, delta, path: PIN_PATH, dryRun, previousUnreadable: unreadable }),
    pin: next,
    previous,
    delta,
  };
}

/** Refuse a pin whose HEAD moved from `sha` or whose tree is no longer HEAD's. */
async function refuseMoved(root, sha) {
  if ((await headSha(root)) !== sha) throw new Error(`HEAD moved from ${sha} while the pin was being taken`);
  await refuseUnlikeHead(root);
}

/**
 * Refuse a tree that is not HEAD's. The pin records HEAD and the file list each
 * area holds, and that list is read from the index and the working tree.
 */
async function refuseUnlikeHead(root) {
  // Asked first and of the whole index: an unmerged path also shows in the
  // status below, whose advice to stash is one git refuses mid-merge. A tracked
  // source file under `.claude/` is corpus like any other. An unmerged path is
  // listed once per stage, so a pin taken mid-merge holds it three times and a
  // corpus larger than the tree, and the corpus fixes the area floor for every
  // scan after.
  // Each of the three throws `Unasked` where git gave no exit code, which the refresh worker tells from a refusal (F29).
  const unmerged = await ask(root, ["ls-files", "--unmerged", "-z"], "whether the index holds unmerged paths");
  if (unmerged.code !== 0) throw new Error(`could not read whether the index holds unmerged paths: ${unmerged.said}`);
  const merging = await askWhether(root, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], "whether a merge is in progress");
  const inMerge = "a merge is in progress, and a pin records HEAD: finish or abort the merge first, then pin";
  if (unmerged.stdout.length > 0) {
    // A rebase, cherry-pick, revert, am or stash pop leaves them too, with no merge to abort.
    throw new Error(merging ? inMerge : "the index holds unmerged paths, and a pin records HEAD: resolve them, or abort the operation that left them, then pin");
  }
  // A staged, edited or deleted tracked file is listed against a commit that
  // does not hold it, and every scan after reads that area as a population
  // change for as long as the pin stands. This tool's own output under
  // `.claude/` is left out, and its generated names in every other directory a
  // scan writes: a repository that commits its map rewrites it on every scan,
  // and it is never part of the population. A map written through a
  // `.claude/rules` link is stored under the link's target.
  const rules = trackedRulesDir(root);
  const exclude = `:(${["exclude", await caseMagic(root)].filter(Boolean).join(",")})`;
  const own = [...(rules === RULES_DIR ? [] : [excludeLine(TARGETS.claude, rules)]), ...EXCLUDE_LINES].map((line) => `${exclude}${line}`);
  const dirty = await ask(root, ["status", "--porcelain", "--untracked-files=no", "-z", "--", ".", `${exclude}.claude`, ...own], "whether the working tree matches HEAD");
  if (dirty.code !== 0) throw new Error(`could not read whether the working tree matches HEAD: ${dirty.said}`);
  if (dirty.stdout.length > 0) {
    // Stashing a merge in progress drops the merge.
    throw new Error(merging ? inMerge : "tracked files differ from HEAD, and a pin records HEAD: commit or stash them first, then pin");
  }
}

/** How many skip-worktree corpus paths the working tree does not hold. */
async function absentSkipWorktree(root) {
  const byName = await corpusByName(root);
  let n = 0;
  await lsFiles(root, (entry) => {
    const rel = entry.slice(2);
    if (entry.startsWith("S ") && byName(rel) && !lstatSync(join(root, rel), { throwIfNoEntry: false })) n++;
  }, ["-t"]);
  return n;
}

/** Answer the branch against the map on disk. */
export async function runCheck(cwd, { baseRef = null } = {}) {
  const report = await check(cwd, { baseRef });
  const { missingParser } = report.parse;
  if (missingParser) {
    // The scan's rule, for the same reason: a change that touched a Gemfile
    // beside a TypeScript file went unchecked because one file of another
    // language could not be read (B41). Refused only where every file this
    // change examined needed the missing engine, since a report of no findings
    // there reads as a check that ran (B13). Otherwise each unread file carries
    // its own caveat, and one more says which engine and what to do.
    const readable = report.examined.some((c) => !couldNotRead(report.parse, language(c.path)));
    if (!readable) throw notInstalled(report.parse, "check");
  }
  return { report };
}

/**
 * Which version this is, whether git and every engine this parses with are
 * installed, and what to do about each that is not.
 *
 * Led by the one thing wrong with the installation itself where there is one,
 * since every node-hosted row is then absent for that reason. Those rows are
 * told the remedy has been said, so they keep what was wrong with each engine
 * and drop what to do about it: printed on the lead and on every row it
 * explains, one sentence appeared four times and the report read as four faults
 * again, which is what the lead is there to stop.
 *
 * `cwd` is where it was run from. Inside a repository, each other directory the
 * map is written to there gets a line after the engines.
 */
export async function runDoctor({ cwd = null } = {}) {
  const rows = await readiness({ engines: PROBE_IDS });
  const problem = installProblem(rows);
  const lines = [versionLine(), ...readinessLines(rows, { installSaid: problem !== null }), ...(await targetLines(cwd))];
  return { rows, lines: problem === null ? lines : [problem, ...lines] };
}

/**
 * What keeps this checkout's own map from being rewritten in the background, or
 * nothing: the refresh leaves a map git tracks and says so to nobody, and why
 * one failed is on record where only the session is told that it did.
 */
async function refreshLines(root) {
  if (await mapTracked(root).catch(unaskedAs(null))) {
    return ["map: git tracks it, so no background refresh rewrites it; run `/anatomiya:scan` and commit what it writes"];
  }
  const state = refreshRecord(root);
  if (state?.ok !== false) return [];
  const at = Date.parse(state.at);
  return [
    `map: the last background refresh failed${Number.isFinite(at) ? ` at ${new Date(at).toISOString()}` : ""}: ` +
      `${encode(firstLine(String(state.error)))}; \`/anatomiya:scan\` tries it now`,
  ];
}

/**
 * The lines a doctor prints about this repository: what keeps its map from being
 * refreshed (`refreshLines`), and how many definitions its code
 * index holds, where a scan made a map here or in the main checkout. Then
 * one line per Cursor or Copilot target that is on, or that the record names
 * files in and nobody can read; none for any other. One a killed scan was
 * turning off reads as off at the next scan. A target that is on gets a
 * second line where its directory holds entries a scan counts as left there,
 * and it and `.claude/rules` one more where the next scan removes some.
 */
async function targetLines(cwd) {
  let root;
  try {
    root = await gitRoot(cwd);
  } catch {
    // Not a repository, no directory or no git: the engines are the whole answer.
    return [];
  }
  const facts = readFacts(root).facts;
  const lines = facts ? await refreshLines(root) : [];
  // Where a scan made a map here, or in the main checkout a linked worktree reads: elsewhere no index is missing.
  const index = usableIndex(root)?.index ?? null;
  if (facts || index !== null) lines.push(`code index: ${index === null ? noIndex(root) : `${plural(index.count, "definition")}, as of the last scan`}`);
  const claude = auditRules(root, facts).removing.length;
  if (claude > 0) lines.push(removingLine(TARGETS.claude.dir, claude));
  for (const target of Object.values(TARGETS).filter((t) => !isClaude(t))) {
    const { state, reason, turningOff: off, recorded } = targetView(root, facts, target);
    const known = recordFor(facts, target).names;
    if (state === "unknown" && recorded) lines.push(`${target.dir}: could not be read (${reason})`);
    if (state !== "on") continue;
    // The split a scan makes: the files the record names are the map's, and
    // the scan's summary counts every other entry as left there. A clone holds
    // the files and not the record, and there the key and a name a scan gives
    // a file are all there is to go on.
    const { ours, removing, unknown, foreign, occupied, listed } = auditRules(root, facts, target);
    const mine = known === null ? unknown.filter((name) => isMapName(name, target)) : ours;
    lines.push(`${target.dir}: ${off ? "off at the next scan" : `on, ${listed ? plural(mine.length, "file") : "could not be listed"}`}`);
    const others = unknown.length - (known === null ? mine.length : 0) + foreign.length + occupied.length;
    if (others > 0) lines.push(`${otherEntries(target.dir, others)} that a scan neither writes nor removes`);
    if (removing.length > 0) lines.push(removingLine(target.dir, removing.length));
  }
  return lines;
}

const removingLine = (dir, n) => `${otherEntries(dir, n)} that the next scan removes, since the scan that wrote the map was about to remove ${n === 1 ? "it" : "them"}`;

/**
 * Install what one npm install in this plugin's own directory provides: the
 * node-hosted engine, its extras, and the optional checker beside them.
 *
 * A command of its own, and the only one that installs anything or reaches a
 * package registry. A scan that installed its own dependencies on finding them
 * missing would make every run an outbound call, so `scan`, `check` and `pin`
 * refuse instead and this is what a person runs about it (F5).
 *
 * `platform` is a test seam with one real use: the Windows refusal below is a
 * refusal about the platform, and it can only be proved on one of them.
 */
export async function runSetup({ dryRun = false, platform = process.platform } = {}) {
  const root = pluginRoot();
  const rows = await readiness({ engines: NODE_PROBE_IDS });
  // A grammar file ships in the plugin and no install writes one, so its row is said as doctor says it and asks for no install.
  const lost = readinessLines(rows.filter(lostGrammar));
  // Present and not ready is a copy resolving from somewhere other than this
  // plugin's own install, one the tool will not use, and the install puts a
  // usable one ahead of it.
  const needed = rows.filter((r) => (!r.present || !r.ok) && !lostGrammar(r)).map(probeName);
  const where = `${INSTALL.join(" ")} in ${root}`;
  const state =
    needed.length === 0
      ? `nothing to install: ${rows.map((r) => `${probeName(r)} ${r.version ?? "no version"}`).join(", ")}`
      : `not installed: ${needed.join(", ")}`;

  // With nothing needed there is no install to describe: "nothing to install"
  // followed by "would run npm install" contradicted itself about one install.
  if (needed.length === 0) return answer(root, needed, { ok: lost.length === 0, output: [state, ...lost].join("\n") });
  if (dryRun) return answer(root, needed, { ok: lost.length === 0, output: [state, `would run ${where}`, ...lost].join("\n") });

  // npm ships as `npm.cmd` on Windows, and a spawn resolves an extension-less
  // name against `.com` and `.exe` only, so the attempt answers ENOENT on a
  // machine that has npm installed and on PATH. Running the batch file needs a
  // shell, which no subprocess here may use, so this hands the command over
  // rather than telling a Windows user to install what they already have.
  if (platform === "win32") {
    return answer(root, needed, {
      ok: false,
      output: `npm on Windows is a batch file, and running one needs a shell no command here may spawn\nrun it yourself: ${where}`,
    });
  }

  const { err, stdout, stderr } = await npmInstall(root);
  if (absentInterpreter(err)) {
    // npm cannot install itself, and neither can this. The same trap the Ruby
    // remedy closed: name the thing that is actually missing.
    return answer(root, needed, { ok: false, output: "npm was not found; install Node.js 22 with npm, then run setup again" });
  }
  // A child our own timer killed is not an install that ran and failed, and a
  // spawn that never started says nothing at all, so its own error stands in.
  const how = err ? `${where} ${err.killed ? `did not finish within ${INSTALL_TIMEOUT_MS / 60_000} minutes` : "failed"}` : `ran ${where}`;
  const said = err ? stderr || stdout || err.message : stdout;
  const lines = [state, how, tail(said)].filter(Boolean);
  if (err) return answer(root, needed, { ran: true, ok: false, output: [...lines, ...lost].join("\n") });

  // An exit of 0 says npm finished, not that anything loads. Measured with
  // `npm_config_optional=false`: npm left out oxc's native binding, which is an
  // optional dependency of the parser, answered "up to date", and setup
  // reported success to a doctor that went on sending the user back to setup.
  // So the engines are asked again, and one this run needs that still does not
  // load fails the setup under its own row's reason.
  // Asked of a fresh node: this process tried every engine before the install,
  // and a module whose evaluation threw stays failed here whatever npm did.
  const { rows: after, error } = await readinessAfresh({ engines: NODE_PROBE_IDS });
  const still = [];
  for (const r of after ?? []) if (!r.ok && !lostGrammar(r)) still.push(`${probeName(r)} (${r.reason})`);
  if (error) lines.push(`npm finished, and whether the engines load now could not be asked: ${error}`);
  else if (still.length) lines.push(`npm finished, and still not loading: ${still.join(", ")}`);
  // A missing runtime hides a lost grammar file until the install brings the runtime back, so the rows read after it are the ones asked.
  const lostNow = after ? readinessLines(after.filter(lostGrammar)) : lost;
  lines.push(...lostNow);
  const ok = !error && still.length === 0 && lostNow.length === 0;
  // A refresh that stopped for the missing runtime waits on its checkout's HEAD or its retry clock, and the map there is as it was.
  if (ok) {
    lines.push(
      "run `/anatomiya:scan` again in any repository you have a map in: a background refresh that stopped for what was missing may not run again until that checkout's HEAD moves"
    );
  }
  return answer(root, needed, { ran: true, ok, output: lines.join("\n") });
}

/**
 * The install, spelled once and both printed and run from here.
 *
 * `--ignore-scripts` is the load-bearing flag: without it a dependency's
 * install script runs arbitrary code in the plugin directory.
 *
 * `--include=optional` because the parser's native binding is an optional
 * dependency of `oxc-parser`, one per platform, and so is the checker. npm
 * reads `optional=false` or `omit=optional` from the user's own config, and
 * under it the install answered "up to date" and left no parser that loads;
 * an include wins over an omit of the same type, whoever set it.
 */
const INSTALL = Object.freeze(["npm", "install", "--omit=dev", "--include=optional", "--ignore-scripts", "--no-audit", "--no-fund"]);

// A cold install of a native parser on a slow link is minutes, so this is a
// bound on a hang rather than on a slow network.
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;

/** One shape whichever way a setup came out, so a caller reads the same fields every time. */
const answer = (root, needed, { ran = false, ok = true, output }) => ({
  pluginRoot: root,
  needed,
  ran,
  command: [...INSTALL],
  ok,
  output,
});

// What npm said, bounded: the buffer cap is 8 MB and a terminal is not.
const tail = (text, lines = 20) => text.trim().split("\n").slice(-lines).join("\n");

/**
 * The only subprocess this tool runs against a package registry.
 *
 * `cwd` is the plugin's own directory and never the repository being scanned:
 * every command runs inside somebody else's tree, and installing there would
 * leave this tool's dependencies in it. The environment is inherited, because
 * npm's registry, proxy and credential configuration lives there.
 */
function npmInstall(cwd) {
  return new Promise((resolve) => {
    execFile(
      INSTALL[0],
      INSTALL.slice(1),
      { cwd, env: process.env, encoding: "utf8", timeout: INSTALL_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ err, stdout, stderr })
    );
  });
}

/**
 * Claude Code installs a plugin's dependencies from the lockfile beside its
 * manifest, so this is what an install that did not run or did not finish
 * leaves. Both commands used to answer it as a repository with nothing in it:
 * the scan wrote an empty map and exited 0, the check reported no findings.
 *
 * The remedy is the missing engine's own. One sentence used to be appended to
 * whatever the parse said, so a machine with no `ruby` on it was told to run
 * npm, which is the one thing that cannot install an interpreter.
 */
function notInstalled(parse, command) {
  // Two lines of this tool's own, kept apart for a printer that puts a quoted argument on one.
  const lines = [parse.missingParser, `${remedyForMissing(parse)}, then ${command} again`];
  return Object.assign(new Error(lines.join("\n")), { lines });
}
