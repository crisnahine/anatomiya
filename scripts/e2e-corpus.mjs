#!/usr/bin/env node
/**
 * From-zero acceptance: the real CLI, on a fresh clone, from no map at all.
 *
 * Every child of the corpus directory that is a git repository is cloned into a
 * scratch directory, scanned, scanned again, pinned, scanned a third time,
 * checked on a clean tree, and then checked again against a branch carrying one
 * file built to break a row the map actually stated. The clone is removed
 * afterwards, always, so the scratch directory ends empty.
 *
 * It runs the plugin's own binary in its own process rather than
 * importing `scan`, which is what separates this from `measure-layout.mjs`: the
 * argument parsing, the exit codes, the records the commands print and the files
 * that land on disk are the surface a user meets, and none of them are exercised
 * by an in-process call.
 *
 * Read-only over the corpus. A repository is cloned with `--local`, which
 * hardlinks the object store, and nothing is ever written back into it.
 *
 * The tree this runs from has to hold still, or the run has to run a build of
 * one commit. Each repository shells out to `bin/anatomiya.mjs`, in the working
 * tree unless `--frozen <sha>` names the commit to build (`frozen-build.mjs`),
 * so a file edited while a run was in flight put two builds in one report:
 * measured here, editing during a 35 repository run produced two stability
 * failures on one repository that no isolated run of it could reproduce, on
 * this tree or on the commit before it, and a frozen re-run passed all 36.
 */
import { spawnSync } from "node:child_process";
import { cp } from "node:fs/promises";
import { appendFileSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { semanticCell } from "./cells.mjs";
import { corpusRepos, invokedAs, readArgv, selectRepos } from "./entry.mjs";
import { runFrozen } from "./frozen-build.mjs";
import { BINARY, REL } from "./plugins.mjs";
import { isSource } from "../plugins/anatomiya/lib/corpus.mjs";
import { hasInstall } from "../plugins/anatomiya/lib/semantic.mjs";
import { byCode } from "../plugins/anatomiya/lib/paths.mjs";
import { underArea } from "../plugins/anatomiya/lib/areas.mjs";
import { isTextKind, textKind } from "../plugins/anatomiya/lib/dimensions-naming.mjs";
import { LANGUAGES, assertKeyed, familyOf, hostedBy, language, lexicalFactsOf } from "../plugins/anatomiya/lib/langs.mjs";
import { CLASSES } from "../plugins/anatomiya/lib/stems.mjs";
import { rowByKey } from "../plugins/anatomiya/lib/registry.mjs";
import { FACTS_PATH, FACTS_SCHEMA, factsAt, readRecord } from "../plugins/anatomiya/lib/facts.mjs";
import { rendersAsDirective, statedSide } from "../plugins/anatomiya/lib/slot.mjs";
import { PIN_PATH } from "../plugins/anatomiya/lib/baseline.mjs";
import { MAX_LINES } from "../plugins/anatomiya/lib/render.mjs";
import { isGeneratedName, OVERVIEW_FILE, RULES_DIR } from "../plugins/anatomiya/lib/rules.mjs";
import { nativeUpTo } from "../plugins/anatomiya/lib/contained.mjs";
import { TARGETS, isClaude, overviewName, parseTargets } from "../plugins/anatomiya/lib/targets.mjs";
import { scanLines } from "../plugins/anatomiya/lib/summary.mjs";
import { TRUNCATED_LAYOUT } from "../plugins/anatomiya/lib/render-layout.mjs";
import { formatReport } from "../plugins/anatomiya/lib/check-report.mjs";
import { classParts, statedClaims } from "../plugins/anatomiya/lib/cochange.mjs";

const LAYOUT_HEADING = "## What lives where";

// --- the records the commands print -----------------------------------------

/**
 * What a command answered, off `--format json`, or null when it printed
 * something else.
 *
 * Read as a record rather than scraped off the lines: every count on those
 * lines is spelled by `plural`, so each drops its `s` at one, and a parser
 * written against the plural spelling read a one-file repository as a run that
 * printed nothing at all.
 */
export function readJson(stdout) {
  try {
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

/** Which of the facts a scan always answers this run did not. */
export function summaryProblems(s) {
  const problems = [];
  if (typeof s.files !== "number") problems.push("no file count");
  if (typeof s.areas !== "number") problems.push("no area count");
  if (typeof s.claims?.stated !== "number") problems.push("no claims");
  // Null is a scan that counted no layout at all, which the lines say by
  // printing nothing, and this harness has always read that as a failure.
  if (!s.layoutLine) problems.push("no layout line");
  if (!s.baseline) problems.push("no baseline");
  if (typeof s.wrote !== "number") problems.push("no wrote count");
  return problems;
}

// The roots column is what the scan printed, so it is read off the layout line
// the scan wrote rather than recounted from the areas.
export const rootsPrinted = (s) => {
  const m = /^layout: (\d+) roots?/.exec(s.layoutLine ?? "");
  return m ? Number(m[1]) : null;
};

/**
 * Why the roots column could not be read, or nothing. A line the reader did
 * not parse printed `null/-/-` in the table with no failure, on a run nobody
 * watches; the truncation sentence is the one layout line that legitimately
 * carries no count.
 */
export const rootsProblems = (s) => {
  if (rootsPrinted(s) !== null || s.layoutLine === TRUNCATED_LAYOUT) return [];
  return [`the layout line does not open with a roots count: ${JSON.stringify(s.layoutLine ?? null)}`];
};

/**
 * The summary with the one number that legitimately moves taken out, so two
 * runs over unchanged source can be compared whole.
 */
export function timeless(stdout) {
  return stdout.replace(/, \d+ms, root /, ", <ms>, root ");
}

// The lines a scan prints, rendered from the record it printed. Through the
// module that owns the wording, so the acceptance run and the terminal never
// come to two spellings of one summary.
const printed = (s) => scanLines(s).join("\n");

// --- what landed on disk ----------------------------------------------------

function frontmatterEnd(lines) {
  if (lines[0] !== "---") return 0;
  const close = lines.indexOf("---", 1);
  return close === -1 ? 0 : close + 1;
}

/**
 * The overview loads on every turn, so the bound is measured over the body a
 * reader reads rather than over the file.
 */
export function overviewProblems(text) {
  const problems = [];
  const lines = text.trimEnd().split("\n");
  const end = frontmatterEnd(lines);
  if (lines.slice(0, end).some((l) => /^\s*paths\s*:/.test(l))) {
    problems.push("the overview carries a paths key, so it no longer loads on every turn");
  }
  const body = lines.length - end;
  if (body > MAX_LINES) problems.push(`the overview has ${body} body lines, past ${MAX_LINES}`);
  if (!lines.includes(LAYOUT_HEADING) && !lines.includes(TRUNCATED_LAYOUT)) {
    problems.push(`the overview has neither "${LAYOUT_HEADING}" nor the truncation notice`);
  }
  return problems;
}

// What tells each reader the file is an area's: anything else is the overview's frontmatter, or none.
const SCOPED = {
  cursor: (head) => head.includes("alwaysApply: false"),
  copilot: (head) => head.some((l) => /^applyTo: ".+"$/.test(l) && l !== 'applyTo: "**"'),
};

/**
 * An area file is delivered by its `paths` list, so a missing one is not a
 * formatting slip: the file loads on every turn, which is the overview's job.
 *
 * The list itself is exempt from the bound, because a glob dropped to save a
 * line mis-delivers the whole file. Nothing under it is.
 */
export function areaProblems(name, text, target = TARGETS.claude) {
  const problems = [];
  const lines = text.trimEnd().split("\n");
  const end = frontmatterEnd(lines);
  if (!isClaude(target)) {
    if (!SCOPED[target.id](lines.slice(0, end))) {
      problems.push(`${JSON.stringify(name)} does not carry the scope ${target.reader} matches an area file by`);
    }
    if (lines.length - end > MAX_LINES) problems.push(`${JSON.stringify(name)} has ${lines.length - end} body lines, past ${MAX_LINES}`);
    return problems;
  }
  const globs = lines.filter((l) => /^ {2}- /.test(l)).length;
  const at = lines.slice(0, end).indexOf("paths:");
  if (at === -1 || globs === 0) problems.push(`${JSON.stringify(name)} has no paths pattern, so it loads on every turn`);
  // The matcher strips a trailing /** before matching, so "app/**" excludes the
  // directory itself and an exclusion written under it silently does nothing.
  for (const line of lines.slice(0, end)) {
    const glob = line.match(/^ {2}- "(.+)"$/)?.[1];
    if (glob?.endsWith("/**")) problems.push(`${JSON.stringify(name)} has a glob ending in a bare /**: ${glob}`);
  }

  const body = lines.length - end;
  if (body > MAX_LINES) problems.push(`${JSON.stringify(name)} has ${body} body lines, past ${MAX_LINES}`);
  const whole = lines.length - Math.max(0, globs - 1);
  if (whole > MAX_LINES) problems.push(`${JSON.stringify(name)} is ${lines.length} lines with ${globs} globs`);
  return problems;
}

/** The record the check reads, against the shape this build writes. */
export function factsProblems(facts) {
  const problems = [];
  if (facts.schema !== FACTS_SCHEMA) problems.push(`${FACTS_PATH} is schema ${facts.schema}, not ${FACTS_SCHEMA}`);
  if (!facts.layout) problems.push(`${FACTS_PATH} carries no layout`);
  for (const a of facts.areas) {
    if (!a.kinds) problems.push(`${FACTS_PATH} area ${JSON.stringify(a.path)} carries no kinds`);
  }
  return problems;
}

/**
 * How many areas answered each sibling question. Null is an area with no static
 * import surface, which was never asked; an empty list is one that was asked and
 * imports nothing, so the two do not fold together.
 */
export function rosterCounts(facts) {
  return {
    imports: facts.areas.filter((a) => a.imports !== null && a.imports !== undefined).length,
    reused: facts.areas.filter((a) => a.reused !== null && a.reused !== undefined).length,
  };
}

// The roots column, in the one shape a reader compares down the table: root
// lines printed, then the two roster answers. A run that never got as far as
// the record says so with a dash rather than with a shorter column.
export const rootsColumn = (roots, roster = null) =>
  `${roots}/${roster ? roster.imports : "-"}/${roster ? roster.reused : "-"}`;

/** The write line's own count, against the generated names in the directory it wrote to. */
export function wroteProblems(wrote, names, dir = RULES_DIR) {
  if (wrote === names.length) return [];
  return [
    `the scan says it wrote ${wrote} files and ${dir}/ holds ${names.length} generated files: ${names.join(", ")}`,
  ];
}

// --- the synthetic violation ------------------------------------------------

// In the order they are tried. The first is stated far more often than the two
// base rows, and it needs no parse to answer, so it is the probe with the
// fewest ways to go quiet.
const PROBE_ROWS = ["file_naming_case", "extends_base", "class_base", "class_inherits"];

// Deliberately the opposite spelling rather than the next class in the list: a
// PascalCase name in a snake_case Ruby directory is the shape a reviewer would
// actually catch, and a snake_case one is that shape's mirror.
const OTHER_CLASS = { snake_case: "PascalCase", "kebab-case": "PascalCase", camelCase: "PascalCase", PascalCase: "snake_case" };
const STEM = { camelCase: "zzProbeFile", PascalCase: "ZzProbeFile", "kebab-case": "zz-probe-file", snake_case: "zz_probe_file" };

const langsOf = (key) => rowByKey(key)?.langs ?? [];

// Per family, a file that holds a comment and nothing else, and a class given
// the wrong base, each one its own grammar reads whole: a JavaScript comment in
// a `.py` file is a rejected file, and the check reads that as nothing to say.
// Null where the language has no class to give a base.
//
// The seven languages tree-sitter reads state neither of those rows, so each
// also holds one function per side the check judges of the rows it is asked:
// `undocumented` a public one without its doc comment, `untyped` and `typed`
// one without and with a return type, `swallowed` a handler that binds
// the error and reads nothing of it, `printed` one that writes to the console.
// Absent where no such row lists the language.
const JS_PROBE = { comment: "// e2e probe\n", subclass: "class ZzProbe extends NotTheBase {}\n" };

/** A probe for a language read lexically: a comment in its own first marker, and no class, since `type_base` is no row a probe breaks. */
function lexicalProbe(id) {
  const { line, block } = lexicalFactsOf(id);
  const [open, close] = line?.length ? [line[0]] : block[0];
  return { comment: close ? `${open} e2e probe ${close}\n` : `${open} e2e probe\n`, subclass: null };
}

const PROBES = {
  ...Object.fromEntries(hostedBy("lexical").map((id) => [id, lexicalProbe(id)])),
  js: JS_PROBE,
  ruby: { comment: "# e2e probe\n", subclass: "class ZzProbe < NotTheBase\nend\n" },
  python: {
    comment: "# e2e probe\n",
    subclass: "class ZzProbe(NotTheBase):\n    pass\n",
    undocumented: "def zz_probe() -> int:\n    return 1\n",
    untyped: 'def zz_probe():\n    """Probe."""\n    return 1\n',
    typed: 'def zz_probe() -> int:\n    """Probe."""\n    return 1\n',
    printed: 'def zz_probe() -> int:\n    """Probe."""\n    print("zz")\n    return 1\n',
    swallowed: 'def zz_probe() -> int:\n    """Probe."""\n    try:\n        return run()\n    except Exception as error:\n        return 2\n',
  },
  php: {
    comment: "<?php\n// e2e probe\n",
    subclass: "<?php\n\nclass ZzProbe extends NotTheBase\n{\n}\n",
    undocumented: "<?php\n\nfunction zz_probe(): int\n{\n    return 1;\n}\n",
    untyped: "<?php\n\n/** Probes. */\nfunction zz_probe()\n{\n    return 1;\n}\n",
    typed: "<?php\n\n/** Probes. */\nfunction zz_probe(): int\n{\n    return 1;\n}\n",
    swallowed: "<?php\n\n/** Probes. */\nfunction zz_probe(): int\n{\n    try {\n        return 1;\n    } catch (\\Exception $e) {\n        return 2;\n    }\n}\n",
    printed: "<?php\n\n/** Probes. */\nfunction zz_probe(): int\n{\n    echo 'zz';\n    return 1;\n}\n",
  },
  go: {
    comment: "// e2e probe\npackage zzprobe\n",
    subclass: null,
    undocumented: "package zzprobe\n\nfunc ZzProbe() {}\n",
    printed: "package zzprobe\n\n// ZzProbe probes.\nfunc ZzProbe() {\n\tfmt.Println(\"zz\")\n}\n",
  },
  java: {
    comment: "// e2e probe\n",
    subclass: "class ZzProbe extends NotTheBase {}\n",
    undocumented: "public class ZzProbe {\n    public void probe() {}\n}\n",
    swallowed: "class ZzProbe {\n    void probe() {\n        try {\n            run();\n        } catch (Exception e) {\n            return;\n        }\n    }\n}\n",
    printed: "class ZzProbe {\n    void probe() {\n        System.out.println(\"zz\");\n    }\n}\n",
  },
  csharp: {
    comment: "// e2e probe\n",
    subclass: "class ZzProbe : NotTheBase {}\n",
    undocumented: "public class ZzProbe\n{\n    public void Probe() { }\n}\n",
    printed: "public class ZzProbe\n{\n    /// <summary>Probes.</summary>\n    public void Probe() { Console.WriteLine(\"zz\"); }\n}\n",
    swallowed: "public class ZzProbe\n{\n    /// <summary>Probes.</summary>\n    public void Probe()\n    {\n        try { Run(); }\n        catch (Exception error) { return; }\n    }\n}\n",
  },
  rust: {
    comment: "// e2e probe\n",
    subclass: null,
    undocumented: "pub fn zz_probe() {}\n",
    printed: "/// Probes.\npub fn zz_probe() {\n    println!(\"zz\");\n}\n",
  },
  kotlin: {
    comment: "// e2e probe\n",
    subclass: "class ZzProbe : NotTheBase()\n",
    undocumented: "fun zzProbe() {}\n",
    printed: "/** Probes. */\nfun zzProbe() {\n    println(\"zz\")\n}\n",
    swallowed: "/** Probes. */\nfun zzProbe() {\n    try {\n        run()\n    } catch (e: Exception) {\n        return\n    }\n}\n",
  },
};

// The rows a function breaks, in the order they are tried, each with the body that breaks its claim and the one that
// breaks its inverse. The doc comment rows have none of the second: no documented function breaks a sentence.
const SITE_PROBES = {
  public_doc_comment: { claim: "undocumented" },
  declared_return_type: { claim: "untyped", counter: "typed" },
  caught_error_used: { claim: "swallowed" },
  logger_over_print: { claim: "printed" },
  function_doc_comment: { claim: "undocumented" },
};

// The function a doc comment row is broken with, in the languages read lexically that a corpus is likeliest to hold.
const DOC_PROBES = {
  c: "int zz_probe(void) {\n  return 1;\n}\n",
  cpp: "int zz_probe() {\n  return 1;\n}\n",
  dart: "int zzProbe() {\n  return 1;\n}\n",
  lua: "function zz_probe()\n  return 1\nend\n",
  shell: "zz_probe() {\n  :\n}\n",
  swift: "func zzProbe() -> Int {\n  1\n}\n",
};
for (const [id, body] of Object.entries(DOC_PROBES)) PROBES[id].undocumented = body;

assertKeyed("PROBES", PROBES, [...new Set(LANGUAGES.map((l) => l.family))]);

/** The probe file's text for one extension and row, or null where the language cannot break that row. */
export function probeBody(ext, key, kind = null) {
  const probe = PROBES[familyOf(language(`f${ext}`))];
  if (key !== "file_naming_case") return probe.subclass;
  // Only a JavaScript file can carry the element a row narrowed to JSX asks about.
  return kind === "jsx" && probe === JS_PROBE ? "// e2e probe\nexport const ZzProbeElement = () => <div />\n" : probe.comment;
}

/** The area's own commonest extension that the row speaks and a check opens, of the kind of file it was learned over. */
function extFor(area, key, kind = null) {
  const asText = hostedBy("lexical");
  const learnedOver = (lang) => kind === null || (asText.includes(lang) ? textKind(lang) === kind : !isTextKind(kind));
  const langs = langsOf(key).filter(learnedOver);
  const exts = (area.kinds && area.kinds.exts) || [];
  return exts.map(([ext]) => ext).find((ext) => isSource(`f${ext}`) && langs.includes(language(`f${ext}`))) ?? null;
}

/**
 * One file that breaks a row the map stated, or null when nothing stated one.
 *
 * The two base rows get a filename that votes for no naming class at all, or
 * the finding this probe reads back would be the naming row's rather than the
 * one it set out to break.
 *
 * A row that narrowed its population needs a probe inside it. A naming row
 * learned over the files that hold JSX says nothing about one that does not, so
 * a bare comment planted in a components directory breaks nothing and the probe
 * reads back as the check going quiet. The body carries an element there.
 */
export function probePlan(facts) {
  for (const area of facts.areas) {
    for (const key of PROBE_ROWS) {
      const d = (area.dimensions || []).find((x) => x.key === key);
      if (!d || !rendersAsDirective(d)) continue;
      if (typeof d.learned !== "string" || d.learned === "") continue;
      if (key === "file_naming_case" && !CLASSES.includes(d.learned)) continue;
      const ext = extFor(area, key, d.learnedKind ?? null);
      if (ext === null) continue;

      const stem = key === "file_naming_case" ? STEM[OTHER_CLASS[d.learned]] : "zzprobe";
      const body = probeBody(ext, key, d.learnedKind ?? null);
      if (body === null) continue;
      return { area: area.path, dimension: key, learned: d.learned, path: underArea(area.path, `${stem}${ext}`), body };
    }
  }
  return siteProbePlan(facts);
}

/**
 * One function that breaks a row of `SITE_PROBES` where an area states
 * one, on the side it states: where functions declare what they return an
 * untyped one, and where they declare nothing a typed one.
 */
function siteProbePlan(facts) {
  for (const area of facts.areas) {
    for (const [key, bodies] of Object.entries(SITE_PROBES)) {
      const d = (area.dimensions || []).find((x) => x.key === key);
      if (!d || d.matchesDefault === true) continue;
      const { side, states } = statedSide(d);
      if (states === null) continue;
      const ext = extFor(area, key);
      if (ext === null) continue;
      const body = PROBES[familyOf(language(`f${ext}`))][bodies[side]];
      if (typeof body !== "string") continue;
      const { claim, counterClaim } = rowByKey(key);
      return { area: area.path, dimension: key, learned: side === "counter" ? counterClaim : claim, path: underArea(area.path, `zzprobe${ext}`), body };
    }
  }
  return null;
}

/** What the probe column says: the row a finding named the probe for, that none did, or why there was nothing to probe. */
export function probeCell(plan, facts, named = false) {
  if (plan) return named ? `yes ${plan.dimension}` : "no";
  if (facts.areas.length === 0) return "n.a. (no area)";
  const stated = facts.areas.some((area) => (area.dimensions || []).some(rendersAsDirective));
  return stated ? "n.a. (no stated row one file breaks)" : "n.a. (no claim stated)";
}

/**
 * One new producer of the first co-change claim the map stated, on a branch
 * that touches no companion, or null where the map states none. A class that
 * spans sibling directories gets a new sibling, which is where such a claim is
 * decided. Empty, so it reads in every language.
 */
export function cochangePlan(facts) {
  const [claim] = statedClaims(facts?.layout?.cochange);
  if (!claim) return null;
  const { dir, spans, suffix } = classParts(claim.producer);
  const name = `zz_cochange_probe${suffix}`;
  const path = dir === null ? name : spans ? `${dir}/zzcochange/${name}` : `${dir}/${name}`;
  return { producer: claim.producer, path, body: "" };
}

/** The co-change column: the severity and claim a finding named the probe at, that none did, or that the map states none. */
export function cochangeCell(plan, report = null) {
  if (!plan) return "n.a. (no claim stated)";
  const named = (report?.findings ?? []).find((f) => f.dimension === "cochange" && f.path === plan.path);
  return named ? `yes ${named.severity} ${plan.producer}` : "no";
}

/** The paths the report's findings name, and nothing off the rest of it. */
export function findingPaths(report) {
  return report.findings.map((f) => f.path);
}

/** Whether the row the probe was built to break is one that names it: another row's finding on the file says nothing of it. */
export function namesTheProbe(report, plan) {
  return plan !== null && report.findings.some((f) => f.path === plan.path && f.dimension === plan.dimension);
}

// --- the report -------------------------------------------------------------

export const COLUMNS = [
  "repo",
  "files",
  "areas",
  "stated",
  "roots",
  "wrote",
  "stable",
  "pin",
  "clean",
  "probe",
  "cochange",
  "semantic",
  "seconds",
];

export function tableOf(rows, columns = COLUMNS) {
  const out = [`| ${columns.join(" | ")} |`, `|${columns.map(() => "---").join("|")}|`];
  for (const r of rows) out.push(`| ${columns.map((c) => r[c]).join(" | ")} |`);
  return out.join("\n");
}

const USAGE = `usage: node scripts/e2e-corpus.mjs <corpusDir> <scratchDir> [options]

  <corpusDir>        a directory whose children are the repositories to run
  <scratchDir>       where each clone goes; every clone is removed again
  --only <a,b>       run these repositories rather than every child
  --targets <list>   hand this to each repository's first scan, as cursor,copilot
  --frozen <sha>     run this harness and the binary at that commit rather than the working tree's,
                     so the checkout may change while the run is in flight
`;

export function parseArgs(argv) {
  const read = readArgv(argv, { only: { type: "string" }, targets: { type: "string" }, frozen: { type: "string" } }, { positionals: true });
  if (read.error) return read;
  const [corpus, scratch, ...rest] = read.positionals;
  if (corpus === undefined) return { error: "the corpus directory is required" };
  if (scratch === undefined) return { error: "the scratch directory is required" };
  if (rest.length > 0) return { error: "two directories, the corpus and the scratch, not more" };
  const targets = read.values.targets ?? null;
  try {
    if (targets !== null) parseTargets(targets);
  } catch (err) {
    return { error: err.message };
  }
  return { corpus, scratch, only: read.values.only ?? null, targets, frozen: read.values.frozen ?? null };
}


const inside = (path, dir) => path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

// The three shapes one pair of directories is refused for.
function overlap(corpus, scratch) {
  if (corpus === scratch) {
    return `the corpus and the scratch directory are the same directory, ${corpus}, so every clone would be written into the corpus`;
  }
  if (inside(scratch, corpus)) {
    return `the scratch directory ${scratch} is inside the corpus ${corpus}, so every clone would be written into the corpus`;
  }
  if (inside(corpus, scratch)) {
    return `the corpus ${corpus} is inside the scratch directory ${scratch}, and this run removes what it finds under the scratch directory by name`;
  }
  return null;
}

/**
 * Whether these two directories are safe to run between, on resolved paths.
 *
 * The corpus is read-only and the scratch directory is a place this run makes
 * and removes clones in, so one inside the other is either a write into the
 * corpus or a removal of it. Swapped arguments are the ordinary way to reach
 * both. Entries already there are the third refusal: a clone is removed by name
 * before it is made, so a directory holding somebody else's work is a directory
 * this run would delete from.
 *
 * Asked twice, the shape the repository already confines paths with: lexically
 * because it costs nothing, then on both realpaths, since `resolve` normalises
 * `..` but never follows a symlink and every write here does.
 */
export function checkDirs(corpus, scratch, entries) {
  for (const [c, s] of [[corpus, scratch], [nativeUpTo(corpus), nativeUpTo(scratch)]]) {
    const refused = overlap(c, s);
    if (refused) return refused;
  }
  if (entries.length) {
    return `the scratch directory ${scratch} already holds ${entries.length} ${entries.length === 1 ? "entry" : "entries"} (${entries.join(", ")}), and a clone is removed by name before it is made`;
  }
  return null;
}

// --- the driver -------------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url));
// The plugin the marketplace lists, spelled where `scripts/plugins.mjs` says.
const BIN = BINARY;
const MAX_BUFFER = 256 * 1024 * 1024;

const git = (args, cwd) => run("git", args, cwd);
// Run from the scratch directory, not from this tool's own tree: a command
// that reads the working directory would otherwise be answered by the
// repository under test's own source.
const anatomiya = (args, cwd) => run(process.execPath, [BIN, ...args], cwd);

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: MAX_BUFFER });
  return { status: r.status, out: r.stdout ?? "", err: (r.stderr ?? "").trim() || (r.error?.message ?? "") };
}

/**
 * Copy every `node_modules` the source has installed into the clone, or say why
 * it could not. A clone carries tracked files only, so without this the type
 * checker reads `no-dependencies` in every repository and the corpus never runs
 * it. Copied rather than linked, because the checker refuses a linked install,
 * and cloned on a filesystem that can, because a monorepo's install is large.
 * Asynchronous because `cpSync` aborts the whole process on an unreadable
 * directory and refuses to copy over a link the clone already tracks, where
 * `cp` rejects and replaces.
 */
export async function copyDependencies(source, clone) {
  const listed = git(["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"], source);
  if (listed.status !== 0) return { error: `could not list what ${source} has installed: ${listed.err}` };
  const dirs = [...new Set(listed.out.split("\0").map(installOf).filter(Boolean))].sort(byCode);
  for (const rel of dirs) {
    try {
      await cp(join(source, rel), join(clone, rel), { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
    } catch (err) {
      return { copied: dirs, error: `could not copy ${rel}: ${err.code ?? err.message}` };
    }
  }
  // The source may ignore its install through info/exclude or a global file,
  // neither of which a clone carries, and an install the clone does not ignore
  // is counted as untracked source.
  if (dirs.length > 0) {
    const exclude = git(["rev-parse", "--git-path", "info/exclude"], clone);
    if (exclude.status !== 0) return { copied: dirs, error: `could not find where ${clone} keeps its excludes: ${exclude.err}` };
    const path = resolve(clone, exclude.out.trim());
    mkdirSync(dirname(path), { recursive: true });
    // Led by a newline in case the file does not end in one; unslashed so a
    // linked install matches too; escaped so a bracket in a name is literal.
    appendFileSync(path, `\n${dirs.map((rel) => `/${escapeGlob(rel)}\n`).join("")}`);
  }
  return { copied: dirs };
}

const escapeGlob = (rel) => rel.replace(/[\\[\]*?]/g, "\\$&").replace(/ $/, "\\ ");

/**
 * The install a path ignored by git sits in, or null. A `node_modules/*` rule
 * makes git list each package rather than the directory.
 */
function installOf(path) {
  const parts = path.replace(/\/$/, "").split("/");
  const at = parts.indexOf("node_modules");
  return at === -1 ? null : parts.slice(0, at + 1).join("/");
}

/** What a clone with its packages installed still says that it should not. */
export function dependencyProblems(clone, semantic) {
  if (semantic?.reason !== "no-dependencies" || !hasInstall(clone)) return [];
  return ["node_modules holds packages, and the checker still read no-dependencies"];
}

/**
 * Remove a clone, or say why it is still there.
 *
 * `git commit` starts a detached `gc --auto`, and on a repository with enough
 * history it is still writing into `.git/` while the walk is unlinking: the
 * first run died on ENOTEMPTY over whitehall's 39,480 commits. The clone turns
 * the collector off, and the retries cover whatever else holds a file open.
 */
function removeTree(path) {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return null;
  } catch (err) {
    return err && err.message ? err.message : String(err);
  }
}

/** Every generated file in every target's directory, by its path in the repository. */
function ruleFiles(clone) {
  const out = new Map();
  for (const target of Object.values(TARGETS)) {
    const dir = join(clone, target.dir);
    if (!existsSync(dir)) continue;
    for (const n of readdirSync(dir).filter((n) => isGeneratedName(n, target)).sort()) {
      out.set(`${target.dir}/${n}`, readFileSync(join(dir, n), "utf8"));
    }
  }
  return out;
}

function sameFiles(a, b) {
  if (a.size !== b.size) return false;
  for (const [name, body] of a) if (b.get(name) !== body) return false;
  return true;
}

/**
 * What a scan left in a repository, held to the count it printed and to every
 * rule above, with the rule files and the record it read so a caller can keep
 * comparing them.
 */
export function writtenProblems(repo, wrote, targets = {}) {
  const problems = [];
  const written = ruleFiles(repo);
  for (const target of Object.values(TARGETS)) {
    // Another target's directory is somebody else's until the scan's own record says it is on.
    const said = isClaude(target) ? wrote : targets[target.id]?.state === "on" ? targets[target.id].wrote : null;
    if (said === null) continue;
    const at = `${target.dir}/`;
    const names = [...written.keys()].filter((k) => k.startsWith(at)).map((k) => k.slice(at.length));
    const overview = overviewName(target);
    if (!names.includes(overview)) problems.push(`no ${overview} was written`);
    else problems.push(...overviewProblems(written.get(at + overview)));
    for (const n of names) if (n !== overview) problems.push(...areaProblems(n, written.get(at + n), target));
    problems.push(...wroteProblems(said, names, target.dir));
  }

  const facts = readRecord(join(repo, FACTS_PATH)).record;
  if (facts === null) problems.push(`no readable ${FACTS_PATH} was written`);
  else problems.push(...factsProblems(facts));
  return { problems, written, facts };
}

/**
 * The ref the probe's check is based on: the branch, or the commit itself on a
 * detached checkout, which is how a frozen copy at a sha arrives. `null` with
 * no commit at all.
 */
export function baseOf(clone) {
  if (git(["rev-parse", "--verify", "-q", "HEAD"], clone).status !== 0) return null;
  const branch = git(["symbolic-ref", "--short", "HEAD"], clone);
  return (branch.status === 0 ? branch.out : git(["rev-parse", "HEAD"], clone).out).trim();
}

/** The whole flow for one repository, on a clone that is removed either way. */
async function runRepo(name, source, scratchDir, targets) {
  const clone = join(scratchDir, name);
  const started = Date.now();
  const problems = [];
  const row = { ...Object.fromEntries(COLUMNS.map((c) => [c, "-"])), repo: name };
  const fail = (what) => problems.push(`${name}: ${what}`);

  try {
    removeTree(clone);
    const cloned = git(["clone", "--local", "--quiet", source, clone]);
    if (cloned.status !== 0) {
      fail(`clone failed: ${cloned.err}`);
      return { row, problems };
    }
    git(["config", "gc.auto", "0"], clone);
    git(["config", "maintenance.auto", "false"], clone);
    const base = baseOf(clone);
    if (base === null) {
      row.probe = "no commits";
      return { row, problems };
    }
    const deps = await copyDependencies(source, clone);
    if (deps.error) fail(deps.error);

    /* 1 and 2: the first scan, and what it wrote. */
    // The first scan alone: a target stays on for the scans after it.
    const first = anatomiya(["scan", clone, ...(targets ? ["--targets", targets] : []), "--format", "json"], scratchDir);
    if (first.status !== 0) {
      fail(`scan exited ${first.status}: ${first.err.split("\n")[0]}`);
      return { row, problems };
    }
    const s1 = readJson(first.out);
    if (s1 === null) {
      fail(`the scan printed no record: ${first.out.split("\n")[0]}`);
      return { row, problems };
    }
    for (const p of summaryProblems(s1)) fail(p);
    Object.assign(row, {
      files: s1.files,
      areas: s1.areas,
      stated: `${s1.claims?.stated}/${s1.claims?.total}`,
      roots: rootsColumn(rootsPrinted(s1)),
      wrote: s1.wrote,
    });
    for (const p of rootsProblems(s1)) fail(p);

    const overview = join(clone, RULES_DIR, OVERVIEW_FILE);
    const factsFile = join(clone, FACTS_PATH);
    const { problems: wrongs, written, facts } = writtenProblems(clone, s1.wrote, s1.targets);
    for (const p of wrongs) fail(p);
    if (facts !== null) {
      row.roots = rootsColumn(rootsPrinted(s1), rosterCounts(facts));
      row.semantic = semanticCell(facts.semantic);
      for (const p of dependencyProblems(clone, facts.semantic)) fail(p);
    }

    /* 3: the same source twice, byte for byte, or the map is not worth a
       cached read. */
    const second = anatomiya(["scan", clone, "--format", "json"], scratchDir);
    if (second.status !== 0) fail(`the second scan exited ${second.status}: ${second.err.split("\n")[0]}`);
    row.stable = sameFiles(written, ruleFiles(clone)) ? "yes" : "no";
    if (row.stable === "no") fail("the second scan wrote a different map over unchanged source");
    const s2 = readJson(second.out);
    if (s2 === null) fail("the second scan printed no record");
    else if (timeless(printed(s2)) !== timeless(printed(s1))) {
      fail("the second scan's summary differs from the first beyond its timing");
      row.stable = "no";
    }

    /* 4: pin, then scan against it. */
    const pinned = anatomiya(["pin", clone], scratchDir);
    row.pin = pinned.status === 0 && existsSync(join(clone, PIN_PATH)) ? "ok" : "no";
    if (row.pin === "no") fail(`pin exited ${pinned.status}: ${pinned.err.split("\n")[0] || `no ${PIN_PATH}`}`);
    const sha = git(["rev-parse", "HEAD"], clone).out.trim();

    const third = anatomiya(["scan", clone, "--format", "json"], scratchDir);
    if (third.status !== 0) fail(`the scan after the pin exited ${third.status}: ${third.err.split("\n")[0]}`);
    const s3 = readJson(third.out);
    if (s3 === null) fail("the scan after the pin printed no record");
    else if (s3.baseline?.countsOnly || s3.baseline?.sha !== sha) {
      fail(`the baseline reads ${s3.baseline?.countsOnly ? "counts only" : s3.baseline?.sha}, not the pinned ${sha}`);
    }
    const summary = s3 ? printed(s3) : "";
    if (existsSync(overview)) for (const p of overviewProblems(readFileSync(overview, "utf8"))) fail(p);

    /* 5: the clean tree. Findings never set the exit code. */
    const clean = anatomiya(["check", clone, "--format", "json"], scratchDir);
    if (clean.status !== 0) fail(`check exited ${clean.status} on a clean tree: ${clean.err.split("\n")[0]}`);
    const cleanReport = readJson(clean.out);
    if (cleanReport === null) fail("the check printed no record on the clean tree");
    else row.clean = findingPaths(cleanReport).length;
    // The head line the check prints, rendered from the record it printed: the
    // writer owns that wording. The record has already been through the
    // encoder, which passes an encoded value through unchanged.
    const head = cleanReport ? formatReport(cleanReport).split("\n")[0] : null;

    /*
     * One file on a branch of its own from the pin, and the check's record on
     * it, as `{ report, clash }`: the report null where the check printed none,
     * and `clash` true, with no report, where the file is already there. The
     * clone is a copy, but the probe body is not this repository's code and
     * overwriting a real file would measure the tool against a file it wrote.
     */
    const probeOn = (branch, path, body, what) => {
      if (git(["checkout", "-q", "-b", branch, sha], clone).status !== 0) fail(`could not branch the clone for the ${what}`);
      if (existsSync(join(clone, path))) {
        fail(`${path} already exists, so the ${what} would overwrite real code`);
        return { report: null, clash: true };
      }
      mkdirSync(dirname(join(clone, path)), { recursive: true });
      writeFileSync(join(clone, path), body);
      git(["add", "--", path], clone);
      const committed = git(["-c", "user.name=e2e", "-c", "user.email=e2e@local", "commit", "-qm", `e2e ${what}`], clone);
      if (committed.status !== 0) fail(`could not commit the ${what}: ${committed.err.split("\n")[0]}`);
      const asked = anatomiya(["check", clone, "--base", base, "--format", "json"], scratchDir);
      if (asked.status !== 0) fail(`check exited ${asked.status} on the ${what} branch: ${asked.err.split("\n")[0]}`);
      const report = readJson(asked.out);
      if (report === null) fail(`the check printed no record on the ${what} branch`);
      return { report, clash: false };
    };

    /* 6: one file built to break a row the map stated. */
    const { facts: mapped, problem: mapProblem } = factsAt(factsFile);
    if (mapProblem) {
      fail(`${FACTS_PATH} was not read back: ${mapProblem.why}`);
      return { row, problems, head, summary };
    }
    const plan = probePlan(mapped);
    const probePath = plan ? plan.path : "e2e-probe.md";
    const { report: probeReport, clash } = probeOn("e2e/probe", probePath, plan ? plan.body : "e2e probe\n", "probe");
    if (clash) return { row, problems, head, summary };
    const named = probeReport ? findingPaths(probeReport) : [];
    row.probe = probeCell(plan, mapped, probeReport !== null && namesTheProbe(probeReport, plan));
    if (plan) {
      if (row.probe === "no") fail(`no finding names ${probePath}, and ${plan.dimension} states ${plan.learned} in ${plan.area}`);
    } else if (named.length !== 0) fail(`a markdown file drew ${named.length} finding(s)`);

    // And a producer of a stated co-change claim, on a branch that touches no companion.
    const shipped = cochangePlan(mapped);
    if (!shipped) row.cochange = cochangeCell(null);
    else {
      // A clash leaves the cell unset, as it does the probe's: the probe never ran.
      const probed = probeOn("e2e/cochange", shipped.path, shipped.body, "co-change probe");
      if (probed.clash) return { row, problems, head, summary };
      row.cochange = cochangeCell(shipped, probed.report);
      if (row.cochange === "no") fail(`no co-change finding names ${shipped.path}, and the map states ${shipped.producer} ships with a companion`);
    }
    return { row, problems, head, summary };
  } catch (err) {
    fail(err && err.stack ? err.stack : String(err));
    return { row, problems };
  } finally {
    // In the finally, and never allowed to throw out of it: a clone left behind
    // is a finding about this harness, not a reason to abandon the other 35.
    const left = removeTree(clone);
    if (left) fail(`the clone could not be removed: ${left}`);
    row.seconds = ((Date.now() - started) / 1000).toFixed(1);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) {
    console.error(`${opts.error}\n\n${USAGE}`);
    process.exit(2);
  }
  // Handed over before the directories are checked: the run is the harness at that commit, and it checks them.
  if (opts.frozen !== null) {
    const ran = runFrozen(opts.frozen, "scripts/e2e-corpus.mjs", process.argv.slice(2));
    if (ran.error) {
      console.error(`${ran.error}\n\n${USAGE}`);
      process.exit(2);
    }
    process.exit(ran.status);
  }
  const corpusDir = resolve(opts.corpus);
  const scratchDir = resolve(opts.scratch);

  // Asked before the directory is made, so a scratch path inside the corpus is
  // refused rather than created there.
  const refused = checkDirs(corpusDir, scratchDir, existsSync(scratchDir) ? readdirSync(scratchDir) : []);
  if (refused) {
    console.error(`${refused}\n\n${USAGE}`);
    process.exit(2);
  }
  const found = corpusRepos(corpusDir);
  if (found.error) {
    console.error(`${found.error}\n\n${USAGE}`);
    process.exit(2);
  }
  // This tool's own repository, last, because the acceptance has to include the
  // one repository whose map its authors read every day.
  const repos = [...found.repos, { name: "anatomiya", source: resolve(HERE, "..") }];

  const selected = selectRepos(repos, opts.only);
  if (selected.error) {
    console.error(`${selected.error}\n\n${USAGE}`);
    process.exit(2);
  }
  // Last, so a run refused for any of the reasons above leaves no directory
  // behind it.
  mkdirSync(scratchDir, { recursive: true });

  const rows = [];
  const problems = [];
  const heads = new Map();
  const summaries = new Map();
  for (const { name, source } of selected.repos) {
    const out = await runRepo(name, source, scratchDir, opts.targets);
    rows.push(out.row);
    problems.push(...out.problems);
    if (out.head) heads.set(name, out.head);
    if (out.summary) summaries.set(name, out.summary);
    console.log(`| ${COLUMNS.map((c) => out.row[c]).join(" | ")} |`);
  }

  console.log("");
  console.log(tableOf(rows));
  console.log("");
  for (const [name, head] of heads) console.log(`${name}: ${head}`);
  // The summary of the scan against the pin, per repository. The table reduces
  // it to five numbers, and the lines themselves are what a user actually reads.
  for (const [name, summary] of summaries) console.log(`\n--- ${name} scan against the pin ---\n${summary.trimEnd()}`);

  const left = readdirSync(scratchDir);
  if (left.length) problems.push(`the scratch directory still holds ${left.length} entries: ${left.join(", ")}`);

  if (problems.length) {
    console.error(`\n${problems.length} failed assertion(s):`);
    for (const p of problems) console.error(`- ${p}`);
    process.exit(1);
  }
  console.error(`\n${rows.length} of ${rows.length} repositories passed`);
}

// Guarded, because the tests import the helpers from here and an unguarded run
// would clone a corpus instead of asserting.
if (invokedAs(import.meta.url)) {
  await main();
}
