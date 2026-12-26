#!/usr/bin/env node
import { unsupportedNode } from "../lib/node-floor.mjs";

// Loaded only once the node is known to parse them: a static import failing to
// parse runs nothing here, the floor check included.
let locator, readPayload, respond, parseTargets;
async function load() {
  ({ locator } = await import("../lib/encode.mjs"));
  ({ readPayload, respond } = await import("../lib/payload.mjs"));
  ({ parseTargets } = await import("../lib/targets.mjs"));
}

const USAGE = [
  "usage: anatomiya scan   [path] [--dry-run] [--targets <list>] [--format <name>]",
  "       anatomiya check  [path] [--base <ref>] [--format <name>]",
  "       anatomiya pin    [path] [--dry-run] [--format <name>]",
  "       anatomiya find   <words>... [--format <name>]",
  "       anatomiya doctor",
  "       anatomiya setup  [--dry-run]",
  "       anatomiya --version",
  "",
  "A command word is required. Given none, this usage is what prints, and",
  "nothing is written; an unknown one is refused by name.",
  "",
  "scan runs the typescript checker on its own where it can resolve types: the",
  "optional typescript dependency is installed, the repository's own",
  "dependencies are on disk inside it, and it has a root tsconfig.json, a root",
  "tsconfig.base.json where there is none, or a TypeScript source file that is",
  "not a declaration file. It measured 5.6 to 5.7 seconds against 1.3 without",
  "it on a 3,347-file repository, about 4.5 times. check never runs it,",
  "because the checker is whole-program and a check would have to build the",
  "corpus twice. A background refresh does not run it where the last run",
  "measured it as degraded and this version, the root config and node_modules",
  "(its size and time, and its install record's) are unchanged; a scan you run",
  "always does. After a failed run of the checker the next refresh runs it",
  "again, and from the second failed run in a row under those it does not. An",
  "edit to a config the root config extends or references does not end a",
  "carried verdict.",
  "",
  "scan also reads the default branch's newest 20,000 first-parent changes, up",
  "to the pin where there is one, to say what a change adding one kind of file",
  "also touches. It needs git 2.31 or newer and the history itself: an older",
  "git, or a shallow clone at depth one, states nothing.",
  "",
  "--format is text by default. json prints the same answer as a record, for a",
  "reader that is not a terminal. github prints one annotation per finding and",
  "is a check option only, since nothing else here has findings. doctor and",
  "setup print lines for a person to read and take neither.",
  "",
  "--targets is a scan option: a comma-separated list of cursor and copilot.",
  "The same map is then also written under .cursor/rules for Cursor and under",
  ".github/instructions for GitHub Copilot. A target stays on for every later",
  "scan while its anatomiya-overview file is there, until --targets names a",
  "set without it. --targets claude turns the others off and removes what",
  "this tool wrote there. A scan killed while turning a target off leaves its",
  "overview behind, and the next scan without --targets finishes the job.",
  "",
  "[path] picks the repository, not a subtree: every command covers the whole",
  "repository the path is in, and scan prints the root it resolved to. find,",
  "doctor and setup take no path: find asks the repository it is run in, and",
  "doctor and setup answer about this installation. doctor also prints a line",
  "for each Cursor or Copilot target that is on in the repository it is run",
  "in, which says off at the next scan where a killed scan was turning it off;",
  "one for a target the record names that it cannot read; and one for any",
  "directory the map is written to where the next scan removes files a killed",
  "scan was about to remove.",
  "",
  "doctor prints the version of this plugin, a line for node, one for git, one",
  "for each engine (oxc, prism, tree-sitter and lexical) and one for each",
  "package beside them: flow-remove-types and the optional typescript. The",
  "tree-sitter line counts the grammar files that load and are the ones this",
  "plugin shipped (grammars: 7 of 7). tree-sitter reads Python, PHP, Go, Java,",
  "C#, Rust and Kotlin, and lexical reads 274 more as text, with nothing to",
  "install. Run inside a mapped repository it also says how many definitions",
  "its code index holds, where the last background refresh of the map failed",
  "when and why, and where git tracks the map that no refresh rewrites it.",
  "",
  "find lists the six definitions in the code index the last scan wrote that",
  "best answer its words, each with its parameters, place, kind, how many",
  "files import it and its doc sentence. The index is of the last commit a",
  "scan read.",
  "",
  "setup installs the packages the node-hosted engines load, in the plugin's",
  "own directory. It is the only command that installs anything and the only",
  "one that reaches a package registry, and nothing else here runs it. On",
  "Windows it prints the command to run by hand instead. A grammar file is no",
  "package: one that does not load, or is not the file this plugin shipped, is",
  "fixed by reinstalling the plugin.",
].join("\n");

/**
 * Every command: which of the shared arguments it answers to, and its arm. An
 * argument a command has no use for is refused with the usage rather than
 * accepted and quietly ignored. The arm lives here so a verb cannot be declared
 * without one: the dispatch that ended in a bare else scanned for any verb it
 * did not name. Each arm imports its own modules, so a hook that runs on every
 * tool call does not load the scan and the parser a person's command needs.
 */
const COMMANDS = {
  scan: {
    path: true,
    dryRun: true,
    formats: ["text", "json"],
    async run(cwd, opts) {
      const { scanByHand } = await import("../lib/refresh-run.mjs");
      const { scanJson, scanLines } = await import("../lib/summary.mjs");
      const scanned = await scanByHand(cwd, { dryRun: opts.dryRun, targets: opts.targets });
      if (opts.format === "json") process.stdout.write(scanJson(scanned.summary));
      else console.log(scanLines(scanned.summary).join("\n"));
    },
  },
  check: {
    path: true,
    dryRun: false,
    formats: ["text", "json", "github"],
    async run(cwd, opts) {
      const { runCheck } = await import("../lib/commands.mjs");
      const { formatReport, formatReportGithub, formatReportJson } = await import("../lib/check-report.mjs");
      const writers = { text: formatReport, json: formatReportJson, github: formatReportGithub };
      const { report } = await runCheck(cwd, { baseRef: opts.baseRef });
      // Findings never set the exit code, in any format. A non-zero exit here
      // means the check could not run, which is what the command file tells the
      // agent to trust.
      process.stdout.write(writers[opts.format](report));
    },
  },
  pin: {
    path: true,
    dryRun: true,
    formats: ["text", "json"],
    async run(cwd, opts) {
      const { runPin } = await import("../lib/commands.mjs");
      const { pinJson, pinLines } = await import("../lib/summary.mjs");
      const { summary } = await runPin(cwd, { dryRun: opts.dryRun });
      if (opts.format === "json") process.stdout.write(pinJson(summary));
      else console.log(pinLines(summary).join("\n"));
    },
  },
  find: {
    path: false,
    words: true,
    dryRun: false,
    formats: ["text", "json"],
    async run(_cwd, opts) {
      const { runFind } = await import("../lib/find-command.mjs");
      const { lines, hits, indexed } = await runFind(sessionDir(false), opts.words);
      if (opts.format === "json") process.stdout.write(`${JSON.stringify({ indexed, hits })}\n`);
      else console.log(lines.join("\n"));
    },
  },
  doctor: {
    path: false,
    dryRun: false,
    formats: ["text"],
    // The one verb that runs on a node under the floor: saying so, with the
    // fix, is its job, and its own row does.
    anyNode: true,
    async run(_cwd, opts) {
      if (opts.version) {
        const { versionLine } = await import("../lib/readiness.mjs");
        console.log(versionLine());
        return;
      }
      // Exit 0 whichever way it came out: what it found is the report, and a
      // non-zero exit would read as a probe that could not run.
      const { runDoctor } = await import("../lib/commands.mjs");
      const { lines } = await runDoctor({ cwd: sessionDir(true) });
      console.log(lines.join("\n"));
    },
  },
  setup: {
    path: false,
    dryRun: true,
    formats: ["text"],
    async run(_cwd, opts) {
      const { runSetup } = await import("../lib/commands.mjs");
      const { ok, output } = await runSetup({ dryRun: opts.dryRun });
      if (!ok) fail(output);
      console.log(output);
    },
  },
  // Not for a person: a hook runs these, hands them the payload on stdin and
  // reads one JSON object back. They take a path because a hook's own cwd is
  // the repository it fired in. `hook` is what the never-fail guarantee below
  // is keyed on, so a third verb inherits it by declaring itself here.
  echo: {
    path: true,
    dryRun: false,
    formats: ["json"],
    hook: true,
    async run(cwd) {
      // A hook, so its own failure is the one thing it must never be: a non-zero
      // exit interrupts the run it exists to help. Every path here writes an
      // object and exits 0, including the one where stdin was never readable and
      // the one where nobody is left to read the answer.
      const { runEcho } = await import("../lib/hook-verbs.mjs");
      respond(await runEcho(cwd, await readPayload()));
    },
  },
  notice: {
    path: true,
    dryRun: false,
    formats: ["json"],
    hook: true,
    async run(cwd) {
      // The same guarantee `echo` makes, on the event before the tool rather
      // than the one after it.
      const { runNotice } = await import("../lib/hook-verbs.mjs");
      respond(await runNotice(cwd, await readPayload()));
    },
  },
  allow: {
    path: true,
    dryRun: false,
    formats: ["json"],
    hook: true,
    async run() {
      // The same guarantee, on the plugin's own tool.
      const { runAllow } = await import("../lib/hook-verbs.mjs");
      respond(runAllow(await readPayload()));
    },
  },
  reuse: {
    path: true,
    dryRun: false,
    formats: ["json"],
    hook: true,
    async run(cwd) {
      // The same guarantee again, at the end of a turn.
      const { runReuse } = await import("../lib/hook-verbs.mjs");
      respond(await runReuse(cwd, await readPayload()));
    },
  },
  refresh: {
    path: true,
    dryRun: false,
    formats: ["json"],
    hook: true,
    async run(cwd) {
      // At a session's start and whenever HEAD moves: names the git files to
      // watch and starts the worker below, and returns before it does anything.
      const { runRefresh } = await import("../lib/refresh.mjs");
      respond(runRefresh(cwd, await readPayload()));
    },
  },
  // Not a hook and not for a person either: the detached worker `refresh`
  // starts, with its stdio closed, so nothing reads what it would print. Its
  // own clock ends it if a scan never does (F5).
  "refresh-run": {
    path: true,
    dryRun: false,
    formats: ["text"],
    async run(cwd) {
      const { WORKER_DEADLINE_MS } = await import("../lib/refresh.mjs");
      setTimeout(() => process.exit(1), WORKER_DEADLINE_MS).unref();
      const { refreshRepository } = await import("../lib/refresh-run.mjs");
      await refreshRepository(cwd);
    },
  },
};

// The names the flag takes: every format some command answers in.
const FORMATS = new Set(Object.values(COMMANDS).flatMap((spec) => spec.formats));

function fail(message, code = 2) {
  console.error(message);
  process.exit(code);
}

/**
 * Refuse the arguments in one sentence, with the usage under it.
 *
 * The sentence quotes what the caller typed, so it is printed with every
 * unprintable character as a space: an argument holding an escape sequence or
 * a line break otherwise reaches the terminal as one, under this tool's name.
 */
function refuse(sentence) {
  fail(`${locator(sentence)}\n${USAGE}`);
}

/**
 * The directory this process is in, or nothing where it has been removed under it.
 *
 * `process.cwd()` refuses with ENOENT once the directory a session started in is
 * unlinked, which `git worktree remove` does to a session sitting in one. Node
 * caches the answer and clears it only on a `chdir`, so a process that read it
 * once keeps the stale path for ever and one that never did refuses for ever:
 * the failure is whole-process, which is why a session goes quiet for the rest
 * of its life rather than for one call, and why a case that proves anything
 * about it has to start a process with the directory already gone.
 *
 * A hook may not lose the turn over it: the payload carries its own `cwd`, and
 * its readers already answer with no base at all, so the absent one is let
 * through to them. A scan needs a real directory to walk, and says which one is
 * missing rather than handing nothing to a git call to fail on later.
 */
function sessionDir(isHook) {
  try {
    return process.cwd();
  } catch {
    if (isHook) return null;
    throw new Error("the directory this was run from has been removed, so there is no repository to answer about: give a path");
  }
}

/**
 * Anything starting with `-` is a flag, never a path. A tracked file may be
 * named `--instruction-file-path=.git/config`, and taking it as the positional
 * argument would hand it straight to a subprocess.
 */
function parseArgs(argv) {
  // The command word is required. It used to default to `scan`, which writes,
  // so typing the bare name to see what the tool does replaced the map, and a
  // mistyped command was read as a path and refused as a bad repository, which
  // names the wrong fix. A mistyped option was already refused by name.
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") return { cmd: null, help: true };
  if (argv[0] === "--version") return { cmd: "doctor", version: true };
  if (!Object.hasOwn(COMMANDS, argv[0])) {
    if (argv[0].startsWith("-")) refuse(`no command given, and an option cannot stand in for one: ${argv[0]}`);
    refuse(`unknown command: ${argv[0]}`);
  }
  const cmd = argv.shift();
  const spec = COMMANDS[cmd];
  const opts = { cmd, path: null, dryRun: false, baseRef: null, format: "text", targets: null, words: [] };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") return { ...opts, help: true };
    if (arg === "--deep") {
      refuse("--deep is not an option: scan runs the type checker on its own where it can resolve types");
    }
    if (arg === "--dry-run") {
      if (!spec.dryRun) refuse(`${cmd} takes no --dry-run option`);
      opts.dryRun = true;
      continue;
    }
    if (arg === "--base" || arg.startsWith("--base=")) {
      if (cmd !== "check") refuse(`${cmd} takes no --base option`);
      const value = arg === "--base" ? argv[++i] : arg.slice("--base=".length);
      if (!value || value.startsWith("-")) refuse("--base needs a ref");
      opts.baseRef = value;
      continue;
    }
    if (arg === "--targets" || arg.startsWith("--targets=")) {
      if (cmd !== "scan") refuse(`${cmd} takes no --targets option`);
      if (opts.targets !== null) refuse("--targets may be given once");
      const value = arg === "--targets" ? argv[++i] : arg.slice("--targets=".length);
      try {
        // An option where the list belongs is a list nobody gave.
        opts.targets = parseTargets(value?.startsWith("-") ? "" : value);
      } catch (err) {
        refuse(err.message);
      }
      continue;
    }
    if (arg === "--format" || arg.startsWith("--format=")) {
      const value = arg === "--format" ? argv[++i] : arg.slice("--format=".length);
      if (!value || value.startsWith("-")) refuse("--format needs a name");
      if (!FORMATS.has(value)) refuse(`unknown format: ${value}`);
      // Refused rather than accepted and answered in text: a format that was
      // asked for and quietly not used reads as a run whose output shape nobody
      // has to check.
      if (!spec.formats.includes(value)) {
        refuse(`${cmd} does not answer in ${value}: it answers in ${spec.formats.join(" and ")}`);
      }
      opts.format = value;
      continue;
    }
    if (arg.startsWith("-")) refuse(`unknown option: ${arg}`);
    if (spec.words) {
      opts.words.push(arg);
      continue;
    }
    if (!spec.path) refuse(`${cmd} takes no path: it answers about this installation`);
    if (opts.path !== null) refuse("only one path may be given");
    opts.path = arg;
  }

  if (spec.words && opts.words.length === 0 && !opts.help) refuse(`${cmd} needs at least one word to look for`);
  return opts;
}

// Before any work, so a hook answers its empty object and every other verb one
// sentence: on a node older than the manifests declare, a scan got as far as a
// builtin that node lacks and died there with a TypeError naming neither Node
// nor a fix. doctor runs anyway wherever this node can load it.
const verb = Object.hasOwn(COMMANDS, process.argv[2] ?? "") ? COMMANDS[process.argv[2]] : null;
let cannotRun = unsupportedNode();
// A module that fails to load, in a half-updated install say, gets from a hook
// the answer an older node gets; any other verb fails on it.
if (cannotRun === null) {
  await load().catch((err) => {
    if (!verb?.hook) throw err;
    cannotRun = String(err);
  });
} else if (verb?.anyNode) cannotRun = await load().then(() => null, () => cannotRun);

if (cannotRun !== null) {
  console.error(`anatomiya: ${cannotRun}`);
  if (verb?.hook) process.stdout.on("error", () => {}).write("{}");
  else process.exitCode = 1;
} else {
  // A reader that stops early (`check | head`) closes the pipe, and the next
  // write failed with an unhandled EPIPE and a stack trace. Output nobody reads
  // any more is not a failure of the command.
  process.stdout.on("error", (err) => {
    if (err?.code === "EPIPE") process.exit(process.exitCode ?? 0);
    throw err;
  });

  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    // Returned rather than exited from: a write to a pipe is asynchronous once it
    // is larger than the buffer, and `process.exit` drops what has not flushed.
    console.log(USAGE);
  } else {
    try {
      const spec = COMMANDS[opts.cmd];
      // Only the verbs that answer about a repository ask where this process is.
      // `doctor` and `setup` answer about this installation and take no path, so
      // a directory removed under them decides nothing they say.
      const cwd = spec.path ? opts.path ?? sessionDir(spec.hook === true) : null;
      await spec.run(cwd, opts);
    } catch (err) {
      // The hook answers for itself, whatever went wrong and wherever it came from.
      // A non-zero exit interrupts the run it exists to help, and it would do it on
      // every turn and every tool call for the life of that session, so the
      // guarantee belongs at the boundary rather than at each site that might throw.
      if (COMMANDS[opts.cmd]?.hook) {
        // Answered, and then nothing: the exit code is 0 because nothing set it,
        // and no `process.exit` runs, which would drop a write the pipe has not
        // flushed. Why goes to stderr, which on exit 0 only Claude Code's debug
        // log shows: without it a broken install reads as nothing to say.
        console.error(`anatomiya ${opts.cmd}: ${locator(String(err?.stack ?? err).split("\n").slice(0, 2).join(" "))}`);
        respond({});
      } else {
        // A missing repository, an unreadable tree or a git that will not run are
        // all ordinary conditions here, and a stack trace is not what the caller
        // needs.
        // The sentence can quote a path or a ref the caller typed, so each line the
        // tool wrote is printed as `refuse` prints its own.
        const lines = err?.lines ?? [err && err.message ? err.message : String(err)];
        console.error(`anatomiya: ${lines.map(locator).join("\n")}`);
        process.exitCode = 1;
      }
    }
  }
}
