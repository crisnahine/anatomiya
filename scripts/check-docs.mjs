/**
 * Facts the prose states that the code also states, and the sites a new
 * registry key has yet to reach.
 *
 * Every number here drifted at least once: the README claimed 21 dimensions
 * after 31 shipped, and a gate table listed floors the gates had stopped
 * reading. A reader cannot tell a stale number from a true one, and a wrong
 * number in the file that explains the tool is worse than no file.
 *
 * The sites are here for the same reason from the other end: a row's
 * scaffolding is scattered, and two of the sites fail in files an author has
 * never opened. This is the one place that lists all of them.
 *
 * Only mechanically derivable claims are checked. Prose that describes a
 * measurement is left to a human.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { parseSync } from "oxc-parser";

import { DECISIONS_DIR, escaped, indexRows, readRowFile, rowFiles, shortStatus } from "./decisions.mjs";
import { invokedAs, isFile } from "./entry.mjs";
import { REL } from "./plugins.mjs";
import { RELEASES, notesFor, tagFor } from "./release.mjs";
import { SEMVER } from "./validate.mjs";
import { CAVEATS } from "../plugins/anatomiya/lib/check-report.mjs";
import { pairingsFor } from "../plugins/anatomiya/lib/pairing.mjs";
import { REGISTRY, rowsForLangs, rowsOfKind } from "../plugins/anatomiya/lib/registry.mjs";
import { EXCLUDE_LINES, PREFIX, RULES_DIR } from "../plugins/anatomiya/lib/rules.mjs";
import { escapeRe } from "../plugins/anatomiya/lib/paths.mjs";
import { FACTS_PATH, LAYOUT_PATH } from "../plugins/anatomiya/lib/facts.mjs";
import { PIN_PATH } from "../plugins/anatomiya/lib/baseline.mjs";
import { GATES } from "../plugins/anatomiya/lib/gates.mjs";
import { ENGINES, LANGUAGES, assertKeyed, hostedBy } from "../plugins/anatomiya/lib/langs.mjs";
import { PROBE_IDS } from "../plugins/anatomiya/lib/readiness.mjs";
import { PARSE_OUTCOMES } from "../plugins/anatomiya/lib/parse.mjs";
import { ELIGIBLE, REFUSED } from "../test/fixtures/counter-pins.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The documents of one tree, each read once however many rules read it, behind
 * the one interface every rule takes (G20). `read` throws for a file that is not
 * there, as `readFileSync` does: every path a rule reads is checked against
 * `READS` first, and the two guards that read past that list keep their meaning.
 * `tracked` is git's list of the working tree, asked once; `list` names a
 * directory's entries; `rows` is the decision record's files; `at` is the
 * absolute path for the two rules that run a process in the tree. The same
 * interface over strings is `documentsFrom`, so a rule's test hands it the two
 * documents the rule reads and no copy of the repository.
 */
export function documents(root) {
  const texts = new Map();
  const read = (rel) => {
    let text = texts.get(rel);
    if (text === undefined) {
      text = readFileSync(join(root, rel), "utf8");
      texts.set(rel, text);
    }
    return text;
  };
  let listed;
  return {
    root,
    read,
    readOr: (rel, absent) => readOrAbsent(read, rel, absent),
    readJson: (rel) => jsonOf(read, rel),
    has: (rel) => existsSync(join(root, rel)),
    list: (dir) => readdirSync(join(root, dir)),
    // Through `read`, so the sweep over every tracked file reads a row file the record already read.
    rows: () => rowFiles(root, read),
    tracked: () => (listed ??= repositoryFiles(root)),
    at: (rel) => join(root, rel),
  };
}

/** `documents` over `{ rel: text }`: no tree, so `root` is null and the rules that run a process there say nothing. */
export function documentsFrom(files) {
  const read = (rel) => {
    if (!Object.hasOwn(files, rel)) throw Object.assign(new Error(`ENOENT: no such file or directory, open '${rel}'`), { code: "ENOENT" });
    return files[rel];
  };
  const under = (dir) => [...new Set(Object.keys(files).filter((rel) => rel.startsWith(`${dir}/`)).map((rel) => rel.slice(dir.length + 1).split("/")[0]))];
  return {
    root: null,
    read,
    readOr: (rel, absent) => readOrAbsent(read, rel, absent),
    readJson: (rel) => jsonOf(read, rel),
    has: (rel) => Object.hasOwn(files, rel) || under(rel).length > 0,
    list: under,
    rows: () => new Map(under(DECISIONS_DIR).filter((f) => f.endsWith(".md")).map((f) => [f.slice(0, -3), files[`${DECISIONS_DIR}/${f}`]])),
    tracked: () => Object.keys(files),
    at: () => null,
  };
}

/** The same read for a file whose absence is itself one of the claims. */
function readOrAbsent(read, rel, absent) {
  try {
    return read(rel);
  } catch {
    return absent;
  }
}

/**
 * A manifest as an object, or the reason it is not one.
 *
 * Both halves through one guard: a file that is not there and a file that does
 * not parse are the same thing to a reader who has to fix it, and either one
 * thrown from here ends the run before it has said which file it was.
 */
function jsonOf(read, rel) {
  try {
    return { value: JSON.parse(read(rel)), problem: null };
  } catch (err) {
    const missing = err.code === "ENOENT";
    return { value: null, problem: missing ? "is missing, so nothing says what version this plugin is at" : `could not be read: ${err.message}` };
  }
}

/** The problems a run collects, and the one way a rule adds to them. */
export function claims() {
  const problems = [];
  const claim = (where, ok, detail) => {
    if (!ok) problems.push(`${where}: ${detail}`);
  };
  return { problems, claim };
}

/**
 * The intake table, as rows.
 *
 * Markdown rather than JSON because the table is read by people in a pull
 * request far more often than by this parser, and a decision nobody reads is a
 * decision that gets made twice.
 */
export function readIntake(text) {
  const rows = [];
  const problems = [];
  const lines = text.split(/\r?\n/);
  const header = lines.findIndex((l) => /^\|\s*key\s*\|/.test(l));
  if (header === -1) {
    problems.push("docs/dimension-intake.md has no table header row");
    return { rows, problems };
  }

  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length !== 5) {
      problems.push(`intake row has ${cells.length} cells, not 5: ${line.slice(0, 60)}`);
      continue;
    }
    const [key, absorbs, renamedFrom, status, why] = cells;
    if (!["shipped", "planned", "dropped"].includes(status)) {
      problems.push(`intake row ${key} has status "${status}"`);
      continue;
    }
    rows.push({
      key: key === "-" ? null : key,
      absorbs: absorbs === "-" || absorbs === "" ? [] : absorbs.split(";").map((x) => x.trim()).filter(Boolean),
      renamedFrom,
      status,
      why,
    });
  }

  return { rows, problems };
}


/**
 * Which of the sites a row owes it has not reached, all of them rather than the
 * first.
 *
 * The row itself is one edit and the rest are scattered: the model-defaults
 * table fails a test that names no remedy, the counter pin fails a gate battery
 * on a count, and the intake row is the decision the key exists because of. An
 * author who missed one reads a failure in a file they have never opened, so
 * every site is asked at once and each answer says what to do about it.
 *
 * The intake row and the counter pin are review gates (G2, C6), so neither
 * remedy is a command to run. Saying a person has not decided yet is the whole
 * job; deciding for them is what the gates exist to stop.
 */
export function sitesOwed(row, { defaults, intake, dropped, eligible, refused }) {
  const owed = [];
  const pin = "test/fixtures/counter-pins.mjs";

  if (!defaults.has(row.key)) {
    owed.push({ site: `${REL.anatomiya}/lib/model-defaults.json`, missing: "no entry", remedy: "run npm run defaults:seed" });
  }

  const written = intake.get(row.key);
  if (!written) {
    owed.push({
      site: "docs/dimension-intake.md",
      missing: "no row",
      remedy: "write one: the glossary entries the key answers, what it is renamed from, and why (G2)",
    });
  } else if (written.status !== "shipped") {
    owed.push({ site: "docs/dimension-intake.md", missing: `a row marked ${written.status}`, remedy: "mark it shipped, or stop shipping it" });
  }
  if (dropped.has(row.key)) {
    owed.push({ site: "docs/dimension-intake.md", missing: "a dropped row as well", remedy: "a key ships or it is dropped, never both" });
  }

  if (typeof row.counterClaim === "string" && !eligible.has(row.key)) {
    owed.push({ site: pin, missing: "no entry in ELIGIBLE", remedy: "pin it there, and measure the counter its own cross-repository spread (C6)" });
  }
  if (row.counterClaim === null && !refused.has(row.key)) {
    owed.push({ site: pin, missing: "no entry in REFUSED", remedy: "pin it there, with the reason its inverse is a defect beside it (C6)" });
  }

  return owed;
}

/**
 * The glossary, as entries.
 *
 * An entry is a bold name alone on a line, the lines under it, and an
 * `_Avoid_` line closing it. A blank line closes one too, which is how an
 * entry that never reached its `_Avoid_` is caught rather than swallowing
 * the entry after it.
 *
 * Only the shape is read here. What an entry means against the code is a
 * human's to check, and eleven of them had drifted before anyone did.
 */
export function readGlossary(text) {
  const terms = new Map();
  const problems = [];
  let open = null;

  const close = () => {
    if (!open) return;
    if (!open.body) problems.push(`${open.name} has no definition under it`);
    if (!open.avoid) problems.push(`${open.name} has no _Avoid_ line, so nothing says which words it displaces`);
    terms.set(open.name, { body: open.body, avoid: open.avoid, line: open.line });
    open = null;
  };

  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    // The whole line, so the bold words inside a definition are not entries.
    const named = /^\*\*(.+?)\*\*:\s*$/.exec(line);
    if (named) {
      close();
      const held = terms.get(named[1]);
      if (held) problems.push(`${named[1]} is defined twice, on line ${held.line} and line ${i + 1}`);
      open = { name: named[1], body: "", avoid: null, line: i + 1 };
      continue;
    }
    // Read as no entry at all, one with its definition beside its name left the glossary without a word. Only where a
    // paragraph opens: a definition's own line may start with a bold word.
    const joined = !lines[i - 1]?.trim() && /^\*\*([^*]+)\*\*:\s*\S/.exec(line);
    if (joined) problems.push(`${joined[1]} has its definition on the line of its name, on line ${i + 1}`);
    if (!open) continue;
    if (line.startsWith("_Avoid_:")) {
      open.avoid = line.slice("_Avoid_:".length).trim();
      close();
      continue;
    }
    if (!line.trim()) {
      close();
      continue;
    }
    open.body += (open.body ? "\n" : "") + line;
  }
  close();
  return { terms, problems };
}

/**
 * Each word a glossary entry displaces, found in a document or a source file, by file and line.
 *
 * Held only where the sense cannot be another: an entry of two or more words, or a hyphenated one,
 * with no note in parentheses. A single word (`rule`, `check`) and a noted one (`source file (for
 * the counted set)`) have another sense here that only a reader can tell apart. A quote in
 * backticks is a quote, and a match inside a term's own longer name (`paired test` in `paired test
 * project`) is that term. A comment's markers and a line's indent are read past, so a word wrapped
 * onto the next line is still found.
 */
export function avoidedWords(terms, files) {
  const names = [...terms.keys()].map((n) => n.toLowerCase());
  const held = [];
  for (const [term, { avoid }] of terms) {
    for (const entry of (avoid ?? "").split(",")) {
      const word = entry.trim();
      if (!/[\s-]/.test(word) || word.includes("(")) continue;
      const escaped = escapeRe(word).replace(/\s+/g, "\\s+");
      // The plural is the same word: `non-tests`, `spec directories`.
      const spelled = escaped.endsWith("y") ? `${escaped.slice(0, -1)}(?:y|ies)` : `${escaped}(?:e?s)?`;
      held.push({ term, word, re: new RegExp(`(?<![\\w-])${spelled}(?![\\w-])`, "gi") });
    }
  }
  const found = [];
  for (const [rel, text] of files) {
    // What a source file says is read by parsing it, which a file that holds none of the words is spared.
    if (rel.endsWith(".mjs")) {
      const flat = text.replace(/\r?\n\s*(?:\/\/|\/\*\*?|\*(?!\/))?\s*/g, " ");
      if (!held.some(({ re }) => flat.search(re) !== -1)) continue;
    }
    const starts = [];
    let joined = "";
    for (const line of (rel.endsWith(".mjs") ? spokenIn(rel, text) : text).split(/\r?\n/)) {
      starts.push(joined.length);
      const body = line.replace(/^\s*(?:\/\/|\/\*\*?|\*(?!\/))?\s*/, "");
      // A blank line ends a paragraph, and no word runs across it.
      joined += body.trim() ? `${body} ` : `${PARAGRAPH} `;
    }
    // After the join, so a quote wrapped onto the next line is still a quote.
    joined = joined.replace(QUOTED, (m) => " ".repeat(m.length));
    const lower = joined.toLowerCase();
    for (const { term, word, re } of held) {
      for (const m of joined.matchAll(re)) {
        if (names.some((n) => n.length > word.length && covers(lower, n, m.index, m[0].length))) continue;
        let line = 0;
        while (line + 1 < starts.length && starts[line + 1] <= m.index) line++;
        found.push({ rel, line: line + 1, word, term });
      }
    }
  }
  return found;
}

const NAMES_A_TEST = new Set(["test", "it", "describe"]);
// `test.skip(...)`, and `it.each(table)(...)`, name a test as `test(...)` does.
const calleeName = (callee) =>
  callee?.type === "Identifier" ? callee.name : callee?.type === "MemberExpression" ? calleeName(callee.object) : callee?.type === "CallExpression" ? calleeName(callee.callee) : null;

/** The parts of a source file the glossary binds, its comments, test names and claims, each in place and the rest blanked. */
export function spokenIn(rel, source) {
  let parsed;
  try {
    parsed = parseSync(rel, source);
  } catch {
    return source;
  }
  // oxc reports a syntax error rather than throwing it, and a file it could not read is read whole.
  if (parsed.errors.length > 0) return source;
  const spans = parsed.comments.map((c) => [c.start, c.end]);
  // A test name or a claim written as a template keeps its text; only its delimiters go, so the quote rule leaves it.
  const unquoted = [];
  // A stack, since a nested fixture would run a recursive walk out of stack.
  const stack = [parsed.program];
  while (stack.length) {
    const node = stack.pop();
    if (node === null || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (const n of node) stack.push(n);
      continue;
    }
    const said =
      node.type === "CallExpression" && NAMES_A_TEST.has(calleeName(node.callee))
        ? node.arguments[0]
        : node.type === "Property" && !node.computed && (node.key?.name ?? node.key?.value) === "claim"
          ? node.value
          : null;
    if (said) {
      spans.push([said.start, said.end]);
      if (said.type === "TemplateLiteral") unquoted.push(said.start, said.end - 1);
    }
    for (const value of Object.values(node)) if (value && typeof value === "object") stack.push(value);
  }
  const out = source.replace(/[^\r\n]/g, " ").split("");
  for (const [from, to] of spans) for (let i = from; i < to; i++) out[i] = source[i];
  for (const at of unquoted) out[at] = " ";
  return out.join("");
}

const PARAGRAPH = "\u00b6";
const QUOTED = /`[^`\u00b6]*`/g;

/** Whether an occurrence of `name` in `text` spans the stretch from `at` for `length`. */
function covers(text, name, at, length) {
  for (let i = text.indexOf(name); i !== -1 && i <= at; i = text.indexOf(name, i + 1)) {
    if (i + name.length >= at + length) return true;
  }
  return false;
}

/**
 * The name prose gives each language tree-sitter reads, by the id the registry
 * knows it by. Held to the registry where this loads, so a language added
 * there has its "N for X" count read here or the gate does not start.
 */
export const PROSE_NAMES = { python: "Python", php: "PHP", go: "Go", java: "Java", csharp: "C#", rust: "Rust", kotlin: "Kotlin" };

/** Each language tree-sitter hosts as `[its name in prose, its id]`, refused where the names and the registry differ on a language. */
export function proseNamed(names = PROSE_NAMES, hosted = hostedBy("tree-sitter")) {
  assertKeyed("PROSE_NAMES", names, hosted);
  return hosted.map((id) => [names[id], id]);
}

const TREE_LANGS = proseNamed();

/**
 * Every number word prose spells a count in, read by every count check below.
 *
 * Two tables went stale apart: one check read words to thirteen and the rest
 * read digits, so "four for PHP" and "fourteen runtime dependencies" passed.
 */
const ONES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEENS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const NUMERALS = new Map([
  ...["no", "none", "zero"].map((word) => [word, 0]),
  ...ONES.map((word, i) => [word, i + 1]),
  ...TEENS.map((word, i) => [word, i + 10]),
  ...TENS.flatMap((ten, i) => [[ten, 20 + i * 10], ...ONES.map((one, j) => [`${ten}-${one}`, 21 + i * 10 + j])]),
]);
// A word opening a sentence is the same count, and so is each half of a compound in a title or split by a space.
const spelled = (w) => w.split("-").map((part) => `[${part[0]}${part[0].toUpperCase()}]${part.slice(1)}`).join("(?:-|\\s+)");
const N = `\\b(?:\\d+|${[...NUMERALS.keys()].map(spelled).join("|")})\\b`;
/** The number a count spelled in digits or in words stands for. */
export const counted = (word) => NUMERALS.get(word.toLowerCase().replace(/\s+/g, "-")) ?? Number(word);

/**
 * Every file of this repository git can see, or `{ error }` holding git's own
 * first line where it cannot say.
 *
 * The working tree rather than the index: a file added and not staged is still
 * a file the prose may name, and a gate that reads the index answers about a
 * tree nobody has. Ignored files are left out, since a local working directory
 * is not part of what a reader is sent to. The same reading leaves out a file
 * still in the index but deleted from the tree: there is nothing there to read,
 * and reading it threw a stack in place of the gate's answer.
 */
function repositoryFiles(root) {
  try {
    return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      .split("\n")
      .filter(Boolean)
      // A regular file only: a link git lists as an entry, such as a linked node_modules, leads to a directory.
      .filter((rel) => isFile(join(root, rel)));
  } catch (err) {
    return { error: String(err.stderr || err.message).trim().split("\n")[0] };
  }
}

/** A path spelled in prose: backticked, carrying a directory, ending in a suffix a file here has. */
const DOC_PATH = /`([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+\.(?:mjs|js|ts|json|md|yml|yaml|rb))`/g;

/**
 * Paths a document spells that this repository holds somewhere else now.
 *
 * A relocation moves a file and leaves every sentence naming it pointing at
 * nothing. Absence alone does not say which those are: these documents spell
 * far more paths belonging to the repositories this tool scans than to this
 * one. The tree is the discriminator, so there is no list to keep: a path
 * missing from where it is spelled, whose tail is a file here, is one of ours
 * that moved, and one that matches nothing belongs to the example around it.
 *
 * Read from the document's own directory first, since a document inside a
 * plugin spells that plugin's paths the way the plugin's own manifest does,
 * and a tail two plugins both hold is that shared spelling rather than a move.
 *
 * A bare directory is out of scope, and measured rather than assumed: of the 14
 * this repository spells that are one directory here now, `agents/` and
 * `workflows/` are the plugin contract's own vocabulary and most of the rest
 * name a directory the way `files` and a manifest name it, relative to the
 * plugin. A rule over one-segment names cries wolf, so what a reader gets is
 * this sentence rather than a gate that gets argued with.
 */

/**
 * The files the plugin contract names, which prose spells relative to a plugin
 * root because the loader and the manifest spell them that way. "its own
 * `hooks/hooks.json`" is right as written, and rewriting it to this plugin's
 * copy would make it a claim about one plugin where the sentence is about any.
 *
 * Exempt only where the file it matches is the one a plugin root holds. The
 * rule this replaces read the same exemption off two plugins holding one tail,
 * which a marketplace with one plugin can no longer say; a bare name skipped
 * before the match is read would switch the sweep off for that name for good,
 * and a gate that goes quiet is the failure this whole check exists for.
 */
const CONTRACT_PATHS = new Set([".claude-plugin/plugin.json", "hooks/hooks.json"]);

/** Where each plugin's own copy of a contract path sits. */
const PLUGIN_ROOTS = Object.values(REL);

export function pathsThatMoved(text, docRel, tracked) {
  const from = docRel.includes("/") ? docRel.slice(0, docRel.lastIndexOf("/")) : "";
  const moved = new Map();
  for (const [, spelled] of text.matchAll(DOC_PATH)) {
    if (moved.has(spelled) || tracked.has(spelled)) continue;
    if (from && tracked.has(`${from}/${spelled}`)) continue;
    const now = [...tracked].filter((f) => f.endsWith(`/${spelled}`)).sort();
    if (now.length === 0) continue;
    // A contract path sitting where a plugin root puts it is the spelling the
    // manifest uses, not a file that moved. Anywhere else it is a move like any
    // other, which is what keeps the name under the rule.
    if (now.every((f) => CONTRACT_PATHS.has(spelled) && PLUGIN_ROOTS.some((dir) => f === `${dir}/${spelled}`))) continue;
    if (now.length === 1) {
      moved.set(spelled, { spelled, now: now[0], several: false });
      continue;
    }
    // A tail matching twice is a tail this cannot decide, and passing
    // over it is the silence the rule exists to end: a copy of the repository
    // sitting inside it, a worktree git has stopped tracking or an unpacked
    // archive, gives every moved path a second match and switches the whole
    // check off with nothing said.
    moved.set(spelled, { spelled, now: now.join(", "), several: true });
  }
  return [...moved.values()];
}

const OWN_CODE = /^(?:plugins|scripts|test)\//;
const dirOf = (rel) => rel.slice(0, rel.lastIndexOf("/"));

// A42 names a canary under `test/` that was deleted with the plugin it watched,
// and what the row should say instead is a decision, not a typo.
const DONE_UNHELD = new Set(["A42"]);

/** A bare module name, the spelling most rows' Status uses for a file of ours. */
const DONE_BARE = /`([A-Za-z0-9._-]+\.mjs)`/g;

// Bare names a Status spells as an example in prose, not as a file here.
const DONE_EXAMPLES = new Set([
  // H25: the module a test of the companion table would credit by mistake.
  "defaults.mjs",
]);

/**
 * Files a decision row's Status names as done that this tree does not hold.
 *
 * `pathsThatMoved` answers only for a path found somewhere else, so a file
 * renamed or deleted outright left its row pointing at nothing. The tree is the
 * discriminator here too: a path whose own directory holds no file is another
 * repository's (`test/models/user_test.rb`), and one whose directory does is ours.
 * A bare `.mjs` name is held to the file names the tree holds at any depth.
 */
export function doneFilesGone(rows, tracked) {
  const dirs = new Set([...tracked].map(dirOf));
  const names = new Set([...tracked].map((rel) => rel.slice(rel.lastIndexOf("/") + 1)));
  const gone = [];
  for (const { id: row, status } of rows) {
    const done = status.indexOf("**done**");
    if (done < 0 || DONE_UNHELD.has(row)) continue;
    for (const [, spelled] of status.slice(done).matchAll(DOC_PATH)) {
      if (OWN_CODE.test(spelled) && !tracked.has(spelled) && dirs.has(dirOf(spelled))) gone.push({ row, spelled });
    }
    for (const [, spelled] of status.slice(done).matchAll(DONE_BARE)) {
      if (names.size > 0 && !names.has(spelled) && !DONE_EXAMPLES.has(spelled)) gone.push({ row, spelled });
    }
  }
  return gone;
}

/** Row ids a decision row cites that no row carries. A code span is skipped: `B7` there is a key, not a row. */
export function rowsCitedMissing(rows) {
  const ids = new Set(rows.map((row) => row.id));
  return rows.flatMap((row) =>
    [...[row.decision, row.why, row.status].join(" ").replace(/`[^`]*`/g, "").matchAll(/\b[A-H]\d+\b/g)]
      .filter(([cited]) => !ids.has(cited))
      .map(([cited]) => ({ row: row.id, cited }))
  );
}

/** Whether a file's comments are read for the rows they cite: the shipped code and the scripts. */
export const citesRows = (rel) => rel.endsWith(".mjs") && [`${REL.anatomiya}/lib/`, `${REL.anatomiya}/bin/`, "scripts/"].some((dir) => rel.startsWith(dir));

/**
 * Row ids the comments of `files` cite that no row carries, by file. The caller hands it the files `citesRows` names.
 *
 * Every comment is read and nothing else: a comment is where CONTRIBUTING puts a citation, and a
 * string is a message or a fixture. An id outside parentheses counts, since a comment also writes
 * "as H12 has it". A code span is skipped as in a row, and so is a code point (`U+E0100`).
 */
export function rowsCitedInCode(ids, files) {
  const missing = [];
  for (const [rel, source] of files) {
    let comments = [source];
    try {
      const parsed = parseSync(rel, source);
      // A file oxc could not read is read whole, as `spokenIn` reads it.
      if (parsed.errors.length === 0) comments = parsed.comments.map((c) => source.slice(c.start, c.end));
    } catch {}
    const cited = new Set(comments.flatMap((text) => [...text.replace(/`[^`]*`/g, "").matchAll(/(?<![+\w])[A-H]\d+\b/g)].map(([id]) => id)));
    for (const id of cited) if (!ids.has(id)) missing.push({ rel, cited: id });
  }
  return missing;
}

/**
 * The lines, counted from 1, of each blank line that cuts one Markdown table in
 * two: GitHub ends a table there and renders every row after it as raw pipes.
 * A blank line before a second table's own header row is two tables, not a cut.
 */
export function tableSplits(text) {
  const lines = text.split(/\r?\n/);
  const row = (l) => l?.startsWith("|") ?? false;
  const header = (i) => row(lines[i]) && /^\|[\s:|-]+\|$/.test(lines[i + 1] ?? "") && lines[i + 1].includes("-");
  const cuts = [];
  for (let i = 1; i < lines.length - 1; i++) {
    if (lines[i].trim() === "" && row(lines[i - 1]) && row(lines[i + 1]) && !header(i + 1)) cuts.push(i + 1);
  }
  return cuts;
}

/**
 * Where the index and the row files say different things about the record.
 *
 * A row is written in two places, and every rule that reads what a row says
 * reads its file, so an index left behind is a table of contents for some other
 * record with every gate passing. `rows` is the index as `indexRows` reads it,
 * and `files` is row id to the file as `readRowFile` reads it. An index or
 * a directory holding nothing is a fault too: with no row, each rule below this
 * one reads nothing and reports that as agreement.
 */
export function recordProblems(rows, files) {
  const problems = [];
  const say = (where, detail) => problems.push({ where, detail });
  if (rows.length === 0) say("DECISIONS.md", "holds no row, so no decision was read");
  if (files.size === 0) {
    say(DECISIONS_DIR, "holds no row file, so no decision was read");
    return problems;
  }
  const first = new Map();
  for (const row of rows) {
    const rel = `${DECISIONS_DIR}/${row.id}.md`;
    const at = `row ${row.id} on line ${row.line}`;
    // A row id appearing twice is a row nobody can cite.
    if (first.has(row.id)) {
      say("DECISIONS.md", `${at} is a second line for the row on line ${first.get(row.id)}: two rows share an id`);
      continue;
    }
    first.set(row.id, row.line);
    if (!row.section?.startsWith(`${row.id[0]}. `)) say("DECISIONS.md", `${at} sits under "${row.section}", and a row is filed under the section of its letter`);
    if (row.file !== rel) say("DECISIONS.md", `${at} does not link to its file: its last cell is \`[${row.id}](${rel})\``);
    if (!files.has(row.id)) {
      say("DECISIONS.md", `${at} has no file ${rel}`);
      continue;
    }
    const file = files.get(row.id);
    if (!file) {
      say(rel, `is not a row file: \`# ${row.id}\`, a \`Section:\` line, then \`## Decision\`, \`## Why\` and \`## Status\` in that order, each once`);
      continue;
    }
    if (file.id !== row.id) say(rel, `is headed # ${file.id}, and a row file is named by its id`);
    if (file.section !== row.section) say(rel, `says "Section: ${file.section}", and DECISIONS.md holds row ${row.id} under "${row.section}"`);
    if (file.decision === "") say(rel, "has nothing under `## Decision`");
    else if (escaped(file.decision) !== row.decision) say(rel, `its Decision is not the Decision cell DECISIONS.md holds for ${at}: the two are one text, a \`|\` written \`\\|\` in the index`);
    const opens = shortStatus(file.status);
    if (!opens) say(rel, "its Status opens with none of `**done**`, `partial` and `todo`, and the index says which of the three");
    else if (opens !== row.status) say(rel, `its Status opens "${opens}", and DECISIONS.md says "${row.status}" for ${at}`);
  }
  const indexed = new Set(rows.map((row) => row.id));
  for (const name of files.keys()) {
    if (!indexed.has(name)) say(`${DECISIONS_DIR}/${name}.md`, "no row of DECISIONS.md has this id");
  }
  return problems;
}

/** Whether a document is the decision record: its index, or one of its row files. */
const inRecord = (rel) => rel === "DECISIONS.md" || rel.startsWith(`${DECISIONS_DIR}/`);

// A document that records a past state names the paths that state had, and
// today's path in it would be a claim the measurement never made.
const RECORDS_THE_PAST = [/^docs\/measurements\//, /^docs\/research\//];

// The ways a note cited a place in a proprietary build beside its code: `offset 123,456,789`, `offset 1234567` and `BUNDLE@1234567` (G17).
const BUILD_OFFSET = /\boffsets? \d{1,3}(?:,\d{3}){2,}\b|\boffsets? \d{6,}\b|@\d{6,}\b/i;

// A path under a home directory, less `/Users/me`, the placeholder the README shows output under. It starts
// a path, so the `users/` of a view or a route is none.
const HOME_SHAPED = /(?<![\w.-])(?:\/Users|\/home|[A-Za-z]:[\\/]+[Uu]sers)[\\/]+(?!me[\\/])[^\s\\/`'"<>)]+[\\/]/;

// The same shape in a generated document, which spells no placeholder and may end at the name.
const HOME_PATH = /(?<![\w.-])(?:\/Users|\/home|[A-Za-z]:[\\/]+[Uu]sers)[\\/]+[^\s\\/]+/;

// Text this repository ships and does not write, which no rule on house prose reads.
const THIRD_PARTY = new Set([`${REL.anatomiya}/grammars/LICENSES.md`, `${REL.anatomiya}/lib/lexical-LICENSES.md`]);

// A changelog is both at once, and exempting it whole was the wider half of the
// rule than the reason for it: its released sections are the past, and the
// section the next release ships describes the tree in hand. Each plugin has
// one, so this is the name at any depth rather than the one at the root.
const CHANGELOG = /(^|\/)CHANGELOG\.md$/;

/** The heading a changelog keeps for the next change, spelled once. */
const UNRELEASED = "## [Unreleased]";

/**
 * The fence a Markdown line leaves open, given `fence`, the run that opened the
 * block the line is in, or null outside one: three or more backticks or tildes
 * after at most three spaces open a block, unless a backtick run's info string
 * holds a backtick.
 */
export function fenceAfter(line, fence) {
  const [, run, rest] = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/) ?? [];
  // Only a run of the opener's character, at least as long, then spaces or tabs, closes it.
  if (fence !== null) return run && run[0] === fence[0] && run.length >= fence.length && !/[^ \t]/.test(rest) ? null : fence;
  return run && !(run[0] === "`" && rest.includes("`")) ? run : null;
}

/** Whether a changelog defines the link its `## [label]` heading points at, read as Markdown reads it: outside a fence, any case. */
const linkDefined = (text, label) => {
  const want = `[${label}]: `.toLowerCase();
  let fence = null;
  for (const line of text.split(/\r?\n/)) {
    const after = fenceAfter(line, fence);
    if (fence === null && after === null && line.toLowerCase().startsWith(want)) return true;
    fence = after;
  }
  return false;
};

/** The section a changelog's next release ships, or nothing where it has none. */
const unreleased = (text) => {
  const start = text.indexOf(UNRELEASED);
  if (start === -1) return "";
  const next = text.indexOf("\n## [", start + 1);
  return next === -1 ? text.slice(start) : text.slice(start, next);
};

/** A parsed value that is a manifest rather than a list or a literal. */
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Every path this gate reads by name, whichever kind of file it is.
 *
 * Checked once, first, because every read below is unguarded on purpose: a
 * guard at each site is a guard somebody forgets, and the two that had one
 * still left four that did not. The list is what makes that safe, so a read
 * added below and not added here is the guard missing again: four were, and
 * each one answered a missing file with a stack rather than the sentence
 * naming it. What no list here can cover is a file the imports above read,
 * `lib/model-defaults.json` among them: those are resolved before the first
 * statement in this module runs, and the sentence for one of those belongs to
 * the module that imports it.
 */
export const READS = [
  "README.md",
  "CONTRIBUTING.md",
  "CHANGELOG.md",
  "DECISIONS.md",
  DECISIONS_DIR,
  "CONTEXT.md",
  "SECURITY.md",
  "package.json",
  `${REL.anatomiya}/package.json`,
  `${REL.anatomiya}/README.md`,
  `${REL.anatomiya}/grammars/grammars.json`,
  `${REL.anatomiya}/bin/anatomiya.mjs`,
  `${REL.anatomiya}/commands`,
  `${REL.anatomiya}/lib/check.mjs`,
  `${REL.anatomiya}/lib/judge.mjs`,
  `${REL.anatomiya}/lib/verdict.mjs`,
  "docs/how-it-works.md",
  "docs/usage.md",
  "docs/why.md",
  "docs/dimension-intake.md",
  "docs/measurements",
  "site/index.html",
];
/** A value computed on its first read and kept, so a rule that never asks never pays and the ones that do share one. */
const once = (fn) => {
  let value;
  let done = false;
  return () => {
    if (!done) {
      value = fn();
      done = true;
    }
    return value;
  };
};

// Obligations and filename rows count here too. A checker blind to a whole
// dimension class would pass while the README undercounted by nine, which is
// the drift this script exists to catch.
const total = REGISTRY.length;
const js = rowsForLangs(["js"]).length;
const jsx = rowsForLangs(["jsx"]).length;
const ruby = rowsForLangs(["ruby"]).length;
const component = { Vue: rowsForLangs(["vue"]).length, Svelte: rowsForLangs(["svelte"]).length };
const obligations = rowsOfKind("pairing").length;
// Section 4 of the walkthrough counts the rows asked of a file, so the
// obligations are counted apart from them there: they are one question about
// two paths rather than a question asked of a site.
const shipping = total - obligations;
const rubyRows = ruby - pairingsFor(["ruby"]).length;
const typeChecked = REGISTRY.filter((d) => d.tier === "semantic").length;
const codes = new Set(Object.values(CAVEATS));

/**
 * What the rules share of one tree, parsed once each on first use: the
 * documents, the decision record, the glossary, the intake table, the plugin's
 * dependencies, the two directories of documents, git's list of the tree and the
 * verbs the binary prints. A rule reads these and makes its claims; nothing here
 * claims, so a rule's test can hand `documentsFrom` the two files it reads.
 */
export function context(docs, claim) {
  const indexed = once(() => indexRows(docs.read("DECISIONS.md")));
  const rowsRead = once(() => new Map([...docs.rows()].map(([id, text]) => [id, readRowFile(text)])));
  const listed = once(() => docs.tracked());
  return {
    docs,
    claim,
    indexed,
    rowsRead,
    record: once(() => [...rowsRead().values()].filter(Boolean)),
    glossary: once(() => readGlossary(docs.read("CONTEXT.md"))),
    intake: once(() => readIntake(docs.read("docs/dimension-intake.md"))),
    deps: once(() => Object.keys(JSON.parse(docs.read(`${REL.anatomiya}/package.json`)).dependencies ?? {})),
    commandDocs: once(() => docs.list(`${REL.anatomiya}/commands`).filter((f) => f.endsWith(".md")).map((f) => `${REL.anatomiya}/commands/${f}`)),
    topDocs: once(() => docs.list("docs").filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)),
    listed,
    tracked: once(() => new Set(Array.isArray(listed()) ? listed() : [])),
    // The verbs the binary's usage line names, in its order and once each.
    commands: once(() => {
      const usage = execFileSync(process.execPath, [docs.at(`${REL.anatomiya}/bin/anatomiya.mjs`), "--help"], { encoding: "utf8" });
      return [...new Set([...usage.matchAll(/anatomiya\s+(\w+)/g)].map((m) => m[1]))];
    }),
  };
}

/**
 * Every rule, each a function of the context, run in this order. A rule reads
 * the documents through the context and claims through it; two rules reading
 * one document read it once. Written as a table rather than one body so a rule
 * can be run on its own over `documentsFrom`, and so a rule added shows by name.
 */
export const RULES = {
  dimensionCounts,
  rowTable,
  buildContract,
  gateTable,
  caveatCodes,
  severityReasons,
  workingTree,
  commandSurface,
  glossaryShape,
  intakeTable,
  runtimeDependencies,
  enginesAndGrammars,
  measurementPaths,
  trackedDocuments,
  versions,
};

// --- the dimension registry -------------------------------------------------

function dimensionCounts({ docs, claim }) {
  // A released entry states the number that shipped in it and stays true forever.
  // Reading the whole changelog made every past release a claim about today, so
  // the first number that ever changed would fail three entries that are correct.
  //
  // Its absence is not reported here: the version rule asks every plugin's
  // changelog for the same heading, and two sentences about one missing heading
  // is one more than a reader needs.
  for (const rel of ["README.md", "docs/usage.md", "docs/how-it-works.md", "CHANGELOG.md"]) {
    const text = rel === "CHANGELOG.md" ? unreleased(docs.read(rel)) : docs.read(rel);
    // Digits only: prose spells a share of the dimensions as a word ("one to
    // three dimensions each"), and the total is always written as a number.
    for (const m of text.matchAll(/(\d+)\s+dimensions/g)) {
      claim(rel, Number(m[1]) === total, `says "${m[1]} dimensions", the registry holds ${total}`);
    }
    const said = (phrasing) => text.matchAll(new RegExp(phrasing.replaceAll("(N)", `(${N})`), "g"));
    for (const m of said(`(N)\\s+for\\s+JavaScript`)) {
      claim(rel, counted(m[1]) === js, `says "${m[1]} for JavaScript", the registry holds ${js}`);
    }
    for (const m of said(`(N)\\s+reachable\\s+in\\s+JSX`)) {
      claim(rel, counted(m[1]) === jsx, `says "${m[1]} reachable in JSX", the registry holds ${jsx}`);
    }
    for (const m of said(`(N)\\s+for\\s+Ruby`)) {
      claim(rel, counted(m[1]) === ruby, `says "${m[1]} for Ruby", the registry holds ${ruby}`);
    }
    for (const m of said(`(N)\\s+for\\s+(Vue|Svelte)\\b`)) {
      claim(rel, counted(m[1]) === component[m[2]], `says "${m[1]} for ${m[2]}", the registry holds ${component[m[2]]} asked of a ${m[2]} script`);
    }
    for (const [name, id] of TREE_LANGS) {
      for (const m of said(`(N)\\s+for\\s+${name.replace(/\W/g, "\\$&")}(?![\\w#])`)) {
        claim(rel, counted(m[1]) === rowsForLangs([id]).length, `says "${m[1]} for ${name}", the registry holds ${rowsForLangs([id]).length} asked of ${name}`);
      }
    }
    for (const m of said(`(N)\\s+file-to-file obligations`)) {
      claim(rel, counted(m[1]) === obligations, `says "${m[1]} file-to-file obligations", the registry holds ${obligations}`);
    }
    for (const m of said(`(N)\\s+ship\\b`)) {
      claim(rel, counted(m[1]) === shipping, `says "${m[1]} ship", the registry holds ${shipping} outside the obligations`);
    }
    for (const m of said(`(N)\\s+that speak Ruby`)) {
      claim(rel, counted(m[1]) === rubyRows, `says "${m[1]} that speak Ruby", the registry holds ${rubyRows} outside the obligations`);
    }
    for (const m of said(`plus the (N) type-checked rows?`)) {
      claim(rel, counted(m[1]) === typeChecked, `says "${m[1]} type-checked", the registry holds ${typeChecked}`);
    }
    // The total spelled as a share of itself, and the JavaScript and JSX totals
    // spelled as the gap between them. Both drifted while every phrasing above
    // held, because nothing read them.
    for (const m of said(`One\\s+of\\s+the\\s+(N)`)) {
      claim(rel, counted(m[1]) === total, `says "One of the ${m[1]}", the registry holds ${total}`);
    }
    for (const m of said(`JSX\\s+total\\s+(N)\\s+rather\\s+than\\s+(N)`)) {
      claim(
        rel,
        counted(m[1]) === jsx && counted(m[2]) === js,
        `says "JSX total ${m[1]} rather than ${m[2]}", the registry holds ${jsx} and ${js}`
      );
    }
  }

  // A dimension either states its inverse or records that it may not. An absent
  // field is indistinguishable from one nobody classified.
  for (const d of REGISTRY) {
    claim(
      `${REL.anatomiya}/lib/dimensions.mjs`,
      d.counterClaim === null || typeof d.counterClaim === "string",
      `${d.key} has no counterClaim decision, which reads the same as refused`
    );
  }
}

// --- the table of rows ------------------------------------------------------

/** Section 4 of the walkthrough prints a line for each row read off a tree. The rows read off paths have sections of their own. */
function rowTable({ docs, claim }) {
  const rel = "docs/how-it-works.md";
  const tabled = new Map([...docs.read(rel).matchAll(/^\| `([a-z_]+)` \| (precise|partial) \|/gm)].map((m) => [m[1], m[2]]));
  for (const d of REGISTRY.filter((row) => row.kind === "tree")) {
    claim(rel, tabled.get(d.key) === d.precision, `section 4's table says ${tabled.get(d.key) ?? "nothing"} of ${d.key}, which is ${d.precision}`);
  }
  for (const key of tabled.keys()) claim(rel, REGISTRY.some((d) => d.key === key), `section 4's table lists ${key}, which no row has`);
}

// --- the build contract -----------------------------------------------------

function buildContract({ docs, claim, indexed, rowsRead, record }) {
  // Three files state this count, and they have disagreed with each other: the
  // table held 55 rows, the README said 55 and CONTRIBUTING said 54. It is the
  // one number in the docs that moves on every substantive change, so all three
  // are read against the table rather than against one another.
  const rows = indexed().length;
  for (const rel of ["README.md", "docs/why.md", "CONTRIBUTING.md"]) {
    for (const m of docs.read(rel).matchAll(new RegExp(`(${N})\\s+numbered (?:decisions|rows)`, "g"))) {
      claim(rel, counted(m[1]) === rows, `says "${m[1]} numbered", DECISIONS.md holds ${rows} rows`);
    }
  }

  // A row whose cells outnumber the header's is a row whose tail GitHub drops,
  // silently: an unescaped `|` inside a code span splits the cell it sits in, and
  // the File column falls off the end, the row's link with it. The escape is
  // `\|`, which the file already uses.
  for (const row of indexed()) {
    claim("DECISIONS.md", row.cells === 4, `row ${row.id} on line ${row.line} has ${row.cells} cells, not 4: escape a \`|\` inside a code span as \`\\|\``);
  }

  // The index says a row exists and its file says what the row is, so the two
  // are held to each other before anything below reads a row.
  for (const { where, detail } of recordProblems(indexed(), rowsRead())) claim(where, false, detail);

  // "(B13)" read as the source of a rule another row holds, and nothing read it.
  // An id that names the wrong row still passes; one that names no row does not.
  for (const { row, cited } of rowsCitedMissing(record())) {
    claim(`${DECISIONS_DIR}/${row}.md`, false, `cites ${cited}, and no row has that id`);
  }
}

// --- the gate table ---------------------------------------------------------

function gateTable({ docs, claim }) {
  const gateText = docs.read("README.md") + docs.read("docs/usage.md") + docs.read("docs/how-it-works.md");
  claim(
    "docs",
    /\b0\.90\b/.test(gateText),
    "no document states the 0.90 bar, which is the one number that never moves"
  );
  claim(`${REL.anatomiya}/lib/gates.mjs`, GATES.minRatio === 0.9, `minRatio is ${GATES.minRatio}, and it is fixed at 0.90 by decision`);

  // Anything the gates stopped reading must stop being described.
  for (const dead of ["minCandidates", "minAuthors", "maxSingleFileShare"]) {
    claim(`${REL.anatomiya}/lib/gates.mjs`, GATES[dead] === undefined, `${dead} is back in GATES; it was replaced by a repository-relative rule`);
    claim("docs", !gateText.includes(dead), `the docs still name ${dead}, which the gates no longer read`);
  }
}

// --- the caveat codes -------------------------------------------------------

// The codes became a public surface the day `--format json` printed them, so
// the table documenting them is held to the code in both directions: an
// undocumented code is a field a CI job cannot branch on, and a documented one
// that no longer exists is a branch nothing will ever take.
function caveatCodes({ docs, claim }) {
  const text = docs.read("docs/how-it-works.md");
  const start = text.indexOf("### The caveat codes");
  claim("docs/how-it-works.md", start !== -1, "has no ### The caveat codes section to read");
  // To the next heading of either level, so the window is this subsection
  // rather than whatever is written after it. It is the last of section 8
  // today, which is the only reason stopping at the next `##` read the same.
  const next = start === -1 ? -1 : text.slice(start).search(/\n#{2,3} /);
  const caveatText = start === -1 ? "" : next === -1 ? text.slice(start) : text.slice(start, start + next);

  const documented = new Set([...caveatText.matchAll(/^\| `([a-z-]+)` \|/gm)].map((m) => m[1]));
  for (const code of codes) {
    claim("docs/how-it-works.md", documented.has(code), `does not document the caveat code ${code}`);
  }
  for (const code of documented) {
    claim("docs/how-it-works.md", codes.has(code), `documents ${code}, which is not a caveat code`);
  }
  // The prose count is the one thing the two directions above cannot catch: a
  // code added to both the record and the table still leaves the sentence over it
  // stating the old number. A RegExp because the sentence wraps mid-phrase.
  claim(
    "docs/how-it-works.md",
    new RegExp(`There\\s+are ${codes.size}\\.`).test(caveatText),
    `does not say there are ${codes.size} caveat codes`
  );
}

// --- the severity reasons ---------------------------------------------------

// An agent relays a finding's reason line as fact, and the severity table is
// where a reader looks it up, so each row quotes every reason check prints at
// that severity. Read from the source because the reasons are built inline.
// A `${...}` in a reason is any placeholder the row spells, such as N or <area>.
function severityReasons({ docs, claim }) {
  const walkthroughLines = docs.read("docs/how-it-works.md").split(/\r?\n/);
  // The ladders sit in `verdict.mjs`; the judge and the check are read too, so a reason written there as a literal is held as well.
  const checkSource = ["verdict", "judge", "check"].map((name) => docs.read(`${REL.anatomiya}/lib/${name}.mjs`)).join("\n");
  const reasons = checkSource.matchAll(
    /severity: "(NIT|FIX|MUST-FIX)",\s*reason: (?:"([^"]*)"|`([^`]*)`)/g
  );
  let reasonsRead = 0;
  for (const [, severity, plain, template] of reasons) {
    reasonsRead++;
    const reason = plain ?? template;
    const row = walkthroughLines.find((line) => line.startsWith(`| ${severity} |`));
    const quoted = reason
      .split(/\$\{[^}]*\}/)
      .map(escapeRe)
      .join('[^"]+');
    claim(
      "docs/how-it-works.md",
      row !== undefined && new RegExp(`"${quoted}"`).test(row),
      `the severity table's ${severity} row does not quote the reason "${reason}"`
    );
  }
  // A pattern that matches nothing passes every reason it never read.
  claim(`${REL.anatomiya}/lib/verdict.mjs`, reasonsRead > 0, "no severity reason was read: the pattern that finds them matched nothing");
  // A reason held in a constant is one the table is never checked against.
  const reasonSites = checkSource.match(/severity: "(?:NIT|FIX|MUST-FIX)",\s*reason:/g)?.length ?? 0;
  claim(
    `${REL.anatomiya}/lib/verdict.mjs`,
    reasonsRead === reasonSites,
    `severity reasons this cannot read, not written as a literal: ${reasonSites - reasonsRead} of ${reasonSites}`
  );
}

// --- what a scan leaves in the working tree ---------------------------------

function workingTree({ docs, claim }) {
  // The README spells these by hand, and nothing read them: adding another thing
  // a scan writes without adding its line leaves a reader with a dirty
  // `git status` and a document that says the opposite.
  for (const line of EXCLUDE_LINES) {
    claim("README.md", docs.read("README.md").includes(`'${line}'`), `does not tell a reader to exclude ${line}`);
  }

  // The `.worktreeinclude` a worktree Claude Code makes is copied from. The
  // exclude above hides the pin along with the map, and a worktree is handed
  // only what that file names. A linked worktree with no pin reads its main
  // checkout's (baseline.mjs `readPin`), but only where `mainCheckoutOf` can
  // name that checkout, so the pin line is what keeps the copied map beside
  // the pin it was checked against everywhere else. Read as lines, since git on
  // Windows checks the README out with CRLF endings.
  const readmeLines = new Set(docs.read("README.md").split(/\r?\n/));
  for (const path of [`${RULES_DIR}/${PREFIX}*.md`, FACTS_PATH, LAYOUT_PATH, PIN_PATH]) {
    claim("README.md", readmeLines.has(`**/${path}`), `does not have a worktree Claude Code makes copy ${path}`);
  }
}

// --- the command surface ----------------------------------------------------

// Runs the binary, so it asks nothing of documents held as strings.
function commandSurface({ docs, claim, commands, commandDocs, topDocs }) {
  if (docs.root === null) return;
  for (const cmd of commands()) {
    const file = docs.readOr(`${REL.anatomiya}/commands/${cmd}.md`, null);
    claim(`${REL.anatomiya}/commands/`, file !== null, `${cmd} is in the usage line and has no command file`);
    if (file !== null) claim(`${REL.anatomiya}/commands/${cmd}.md`, file.trim().length > 0, "is empty");
  }

  const readme = docs.read("README.md");
  for (const cmd of commands()) {
    claim("README.md", readme.includes(`/anatomiya:${cmd}`), `does not mention /anatomiya:${cmd}`);
  }

  // Every invocation the documents spell, parsed by the CLI's own argument
  // rules. A file existing for each verb said nothing about what the file tells
  // the agent to run, so a misspelled verb or a flag its verb refuses shipped
  // green and broke every run of that command. `--help` last is the dry
  // validator: the parser refuses a bad verb or option before it reaches it,
  // and answers with the usage, writing nothing, once everything before it
  // parsed. A command's own approval of its call, `allowed-tools: Bash(... find *)`,
  // is read as the call it approves.
  const INVOCATION = /node (?:"\$\{CLAUDE_PLUGIN_ROOT\}\/|plugins\/anatomiya\/)bin\/anatomiya\.mjs"?([^`\n]*?)(?:[ ]\*)?\)?(?=`|$)/gm;
  const parsed = new Map();
  for (const rel of ["README.md", "CONTRIBUTING.md", ...topDocs(), ...commandDocs()]) {
    for (const m of docs.read(rel).matchAll(INVOCATION)) {
      const args = m[1].trim().split(/\s+/).filter(Boolean);
      const key = args.join(" ");
      if (!parsed.has(key)) {
        try {
          execFileSync(process.execPath, [docs.at(`${REL.anatomiya}/bin/anatomiya.mjs`), ...args, "--help"], {
            encoding: "utf8",
            stdio: "pipe",
          });
          parsed.set(key, null);
        } catch (err) {
          parsed.set(key, String(err.stderr || err.message).split("\n")[0]);
        }
      }
      const refused = parsed.get(key);
      claim(rel, refused === null, `runs "anatomiya.mjs ${key}", which the CLI refuses: ${refused}`);
    }
  }
}

// --- the glossary -----------------------------------------------------------

// Shape only. The one claim here that reaches the code is the entry spelling
// out a closed set the code owns: a sixth parse outcome reaches a reader as a
// word the glossary does not hold, and nothing else would say so.
function glossaryShape({ claim, glossary }) {
  for (const problem of glossary().problems) claim("CONTEXT.md", false, problem);

  const unexamined = glossary().terms.get("Unexamined");
  claim("CONTEXT.md", unexamined !== undefined, "has no Unexamined entry, which is where a file's outcomes are named");
  if (unexamined) {
    const unnamed = PARSE_OUTCOMES.filter((outcome) => !new RegExp(`\\b${outcome}\\b`).test(unexamined.body));
    claim("CONTEXT.md", unnamed.length === 0, `Unexamined does not name ${unnamed.join(", ")}, which parse.mjs counts a file as`);
  }
}

// --- the intake table -------------------------------------------------------

// A dimension that ships without an intake row is one nobody decided to build:
// the collapse, the rename and the drop were never asked about it. The README's
// dimension count has already drifted once, and this is the same failure with a
// worse consequence, so the table is checked rather than trusted.
function intakeTable({ claim, intake }) {
  for (const p of intake().problems) claim("docs/dimension-intake.md", false, p);

  // Two rows claiming one entry print the same three numbers twice under two
  // names, which is the duplication the collapse exists to stop.
  const absorbedBy = new Map();
  for (const r of intake().rows) {
    for (const entry of r.absorbs) {
      const previous = absorbedBy.get(entry);
      claim("docs/dimension-intake.md", previous === undefined, `"${entry}" is absorbed by both ${previous} and ${r.key ?? "a dropped row"}`);
      absorbedBy.set(entry, r.key ?? "a dropped row");
    }
  }
}

// --- the sites a new registry key has to reach ------------------------------

/** What each registry key still owes of the sites a row has to reach, by key. */
function owedSites({ docs, intake }) {
  const sites = {
    defaults: new Set(Object.keys(JSON.parse(docs.read(`${REL.anatomiya}/lib/model-defaults.json`)))),
    intake: new Map(intake().rows.filter((r) => r.key).map((r) => [r.key, r])),
    dropped: new Set(intake().rows.filter((r) => r.status === "dropped" && r.key).map((r) => r.key)),
    eligible: new Set(ELIGIBLE),
    refused: new Set(REFUSED),
  };

  const owed = new Map();
  for (const row of REGISTRY) {
    const missing = sitesOwed(row, sites);
    if (missing.length) owed.set(row.key, missing);
  }
  return owed;
}

// --- runtime dependencies ---------------------------------------------------

// SECURITY.md said "oxc-parser is the only runtime dependency" for as long as
// there were two of them. A reader deciding whether to run this on a work
// repository is reading exactly that sentence, so the set is checked rather
// than trusted.
// The plugin's own manifest, not the marketplace's: the root declares the
// workspaces and no dependency of its own, so read from there the count was
// zero and every document that names one still said two.
function runtimeDependencies({ docs, claim, deps }) {
  for (const doc of ["SECURITY.md", "README.md"]) {
    const text = docs.read(doc);
    for (const dep of deps()) claim(doc, text.includes(dep), `does not name the runtime dependency ${dep}`);
    claim(doc, !/only runtime dependency/.test(text), `says "only runtime dependency" with ${deps().length} of them`);
  }
}

// --- the engines and the grammars --------------------------------------------

// Each of these is a count a third engine moved, and none was read: "two
// runtime dependencies" stood in four documents beside a manifest declaring
// three.
function enginesAndGrammars({ docs, claim, deps, rowsRead, commandDocs }) {
  const hosted = hostedBy("tree-sitter").length;
  const COUNTS = [
    [`(${N})\\s+runtime\\s+dependencies`, deps().length, (n) => `the plugin's manifest declares ${n}`],
    [`(${N})\\s+parser\\s+engines`, Object.keys(ENGINES).length, (n) => `the registry declares ${n}`],
    [`(${N})\\s+node-hosted\\s+engines`, Object.values(ENGINES).filter((e) => e.host === "node").length, (n) => `the registry declares ${n} hosted by node`],
    // Told apart by the document: a build contract row says "spans two engines"
    // of the pair it compares, where every other document counts them.
    [`(?:(?:the|all)\\s+)?(${N})\\s+engines\\b`, Object.keys(ENGINES).length, (n) => `the registry declares ${n}`, inRecord],
    [`(${N})\\s+(?:vendored\\s+)?grammar(?:s|\\s+files|\\s+packages)\\b`, hosted, (n) => `the registry routes ${n} languages to tree-sitter`],
    [`\\b(\\d+)\\s+(?:(?:more|other)\\s+languages|(?:languages\\s+read|more)\\s+as\\s+text)`, hostedBy("lexical").length, (n) => `the registry reads ${n} languages as text`, inRecord],
    [`The registry holds (${N}) declarations`, LANGUAGES.length, (n) => `the registry holds ${n}`],
  ];
  const rowDocs = [...rowsRead().keys()].map((name) => `${DECISIONS_DIR}/${name}.md`);
  const stating = ["README.md", "docs/usage.md", "SECURITY.md", "CONTRIBUTING.md", "CONTEXT.md", "DECISIONS.md", ...rowDocs, "CHANGELOG.md", "docs/how-it-works.md", `${REL.anatomiya}/README.md`, `${REL.anatomiya}/bin/anatomiya.mjs`, "docs/assets/pipeline-light.svg", "docs/assets/pipeline-dark.svg", "site/index.html", ...commandDocs()];
  for (const rel of stating) {
    const text = rel === "CHANGELOG.md" ? unreleased(docs.read(rel)) : docs.read(rel);
    for (const [phrasing, held, source, pairsIn] of COUNTS) {
      if (pairsIn?.(rel)) continue;
      for (const m of text.matchAll(new RegExp(phrasing, "gi"))) {
        claim(rel, counted(m[1]) === held, `says "${m[0]}", ${source(held)}`);
      }
    }
  }

  // The table section 10 prints, held to what doctor asks: an engine added to
  // the registry prints a line the day it lands, and a reader looking its row
  // up found four where doctor printed five.
  const readiness = docs.read("docs/how-it-works.md");
  const from = readiness.indexOf("## 10. Readiness and setup");
  claim("docs/how-it-works.md", from !== -1, "has no ## 10. Readiness and setup section to read the readiness table from");
  const tabled = new Set([...readiness.slice(Math.max(from, 0)).matchAll(/^\| `([a-z-]+)` \|/gm)].map((m) => m[1]));
  const printed = [...PROBE_IDS, ...Object.values(ENGINES).flatMap((e) => (e.extras ?? []).map((extra) => extra.module))];
  for (const id of printed) claim("docs/how-it-works.md", tabled.has(id), `the readiness table has no row for ${id}, which doctor prints a line for`);
  for (const id of tabled) claim("docs/how-it-works.md", printed.includes(id), `the readiness table has a row for ${id}, which doctor prints no line for`);

  // The grammars are the one dependency a user runs that no manifest of theirs
  // lists, so the document a reader vets this tool by names each at its version.
  const vendored = docs.readJson(`${REL.anatomiya}/grammars/grammars.json`);
  claim(`${REL.anatomiya}/grammars/grammars.json`, Array.isArray(vendored.value), vendored.problem ?? "is not a list of grammars");
  for (const grammar of Array.isArray(vendored.value) ? vendored.value : []) {
    const named = `${grammar.package}@${grammar.version}`;
    claim("SECURITY.md", docs.read("SECURITY.md").includes(`\`${named}\``), `does not name the grammar package ${named}`);
  }
}

// --- committed documents carry no local path --------------------------------

// The first A/B result committed here carried /Users/<name>/Documents/... into
// a public repository, in its title and in its table. Where a clone sat on the
// machine that ran something is not part of the record, and nobody else can
// check it. Measurements are generated, so the generator was fixed too; this is
// the net under it. A generated document never spells the README's placeholder,
// so the shape of a home directory alone is enough here.
function measurementPaths({ docs, claim }) {
  for (const rel of docs.list("docs/measurements").filter((f) => f.endsWith(".md"))) {
    const text = docs.read(`docs/measurements/${rel}`);
    const hit = text.match(HOME_PATH);
    claim(`docs/measurements/${rel}`, !hit, `carries the local path ${hit ? hit[0] : ""}`);
  }
}

// --- committed documents name paths this repository has ---------------------

// Moving two plugins under `plugins/` left 68 sentences pointing at files that
// had gone, in the contributor guide, the security notes and the build
// contract. Nothing read them, because a number that drifts fails a gate here
// and a path that drifts failed nothing.
// Git's list rather than a walk, because the local working directories a tool
// leaves behind are full of paths that were never this repository's, and
// because a tree git cannot answer for is not this repository: the gate runs on
// a checkout, and there is nothing there to check a path against. That is a
// failure and never a pass: with no list, every check below reads nothing and
// the summary line says the documents match.
function trackedDocuments({ docs, claim, listed, tracked, glossary, record }) {
  claim("git", Array.isArray(listed()), `could not list the files here, so no path a document names was read against the tree: ${listed().error}`);
  // The same leak the measurements are checked for, from the other kind of
  // document. A hand-written one spells the placeholder, and `/Users/me/code/app`
  // in the README is how the output is shown to a reader. What may never ship is
  // this machine's own home, which is the one that got into a public repository
  // before: a note written while reading an installed build carried it nine
  // times, and the net under the generated documents did not reach it. A note or a
  // comment carries a path as easily as a document, so every tracked text file is read.
  const HOME = homedir();
  // A drive's home behind either separator, escaped or not, and a POSIX one behind its own, as JSON may
  // escape it, and never inside a drive path. From the start of a path, in either case where the filesystem
  // folds it, and up to a name character, so a home of /Users/me does not claim /Users/meg, and a full stop ends it.
  const sep = /^[A-Za-z]:/.test(HOME) ? "[\\\\/]+" : "\\\\?/";
  const HOME_AT =
    HOME && HOME.length > 3
      ? new RegExp(`(?<![\\w.-])(?<![A-Za-z]:)${HOME.split(/[\\/]+/).map(escapeRe).join(sep)}(?![\\w-])(?!\\.[\\w-])`, process.platform === "linux" ? "" : "i")
      : null;
  for (const rel of tracked()) {
    if (rel.endsWith(".wasm")) continue;
    const text = docs.read(rel);
    if (HOME_AT) claim(rel, !HOME_AT.test(text), "carries the path of the machine it was written on");
    if (!rel.endsWith(".md") || THIRD_PARTY.has(rel)) continue;
    claim(rel, !BUILD_OFFSET.test(text), "quotes a byte offset into a build");
    for (const line of tableSplits(text)) claim(`${rel}:${line}`, false, "a blank line cuts a table in two, and GitHub shows every row after it as raw pipes");
    // CI runs on a runner's home, so another machine's home is caught by its shape; the measurements have their own net above.
    const named = rel.startsWith("docs/measurements/") ? null : text.match(HOME_SHAPED);
    claim(rel, !named, `names the home directory ${named?.[0]}`);
    if (RECORDS_THE_PAST.some((r) => r.test(rel))) continue;
    for (const { spelled, now, several } of pathsThatMoved(CHANGELOG.test(rel) ? unreleased(text) : text, rel, tracked())) {
      claim(rel, false, several ? `names \`${spelled}\`, which is these files now: ${now}` : `names \`${spelled}\`, which is \`${now}\` now`);
    }
  }
  // CONTRIBUTING bars a word on an `_Avoid_` line from a claim, a test name and a comment, and the
  // documents keep to it as well.
  const written = [...tracked()].filter((rel) => /\.(?:md|mjs)$/.test(rel) && rel !== "CONTEXT.md" && !THIRD_PARTY.has(rel));
  for (const { rel, line, word, term } of avoidedWords(glossary().terms, written.map((rel) => [rel, CHANGELOG.test(rel) ? unreleased(docs.read(rel)) : docs.read(rel)]))) {
    claim(`${rel}:${line}`, false, `says "${word}", a word the ${term} entry in CONTEXT.md displaces`);
  }
  for (const { row, spelled } of doneFilesGone(record(), tracked())) {
    claim(`${DECISIONS_DIR}/${row}.md`, false, `names \`${spelled}\` as done, and no such file is here`);
  }
  // A comment cited two rows before either was written, and every check passed.
  const rowIds = new Set(record().map((row) => row.id));
  for (const { rel, cited } of rowsCitedInCode(rowIds, [...tracked()].filter(citesRows).map((rel) => [rel, docs.read(rel)]))) {
    claim(rel, false, `a comment cites ${cited}, and no row has that id`);
  }
}

// --- versions ---------------------------------------------------------------

// Every plugin the marketplace can release, not only the one at the root: the
// second plugin's version answered to nothing but semver, so it could move to a
// number no changelog described and the tag would be the first to say so, after
// it was pushed. `notesFor` is what the release itself runs, so a version that
// passes here is one that will tag.
function versions({ docs, claim }) {
  for (const release of RELEASES) {
    // Read through a guard the rest of this file does not need: every other path
    // here reads a file this repository is known to have, and these two are the
    // ones a release moves. One that is not there, or one that does not parse,
    // threw past the sentence naming it, which is the one thing the author needed.
    const manifest = docs.readJson(release.manifests[0]);
    claim(release.manifests[0], manifest.problem === null, manifest.problem ?? "");

    // Asked whatever the manifest did, so a plugin with two things wrong is told
    // both at once rather than one release at a time. A changelog that is not
    // there is that, rather than one missing a heading.
    const changelog = docs.readOr(release.changelog, null);
    claim(release.changelog, changelog !== null, "is missing, so there is nothing to release this plugin with");
    if (changelog !== null) {
      claim(release.changelog, changelog.includes(UNRELEASED), `has no ${UNRELEASED} heading to write the next change under`);
      claim(release.changelog, linkDefined(changelog, "Unreleased"), `has no "[Unreleased]:" link definition, so its heading links nowhere`);
    }
    // `null` parses, and is not a manifest. Read as "did not parse" it said
    // nothing here and then threw on the summary line, which names no file.
    claim(release.manifests[0], isObject(manifest.value), "parses to something that is not a manifest");
    if (!isObject(manifest.value)) continue;

    // The version has to be there, and be a version, before it can be matched
    // against anything: a field that is not one reaches the tag resolver and the
    // reader is told a namespace is unclaimed while the fault is two files away.
    const version = manifest.value.version;
    claim(release.manifests[0], typeof version === "string", "has no version");
    if (typeof version !== "string") continue;
    claim(release.manifests[0], SEMVER.test(version), `version is not semver: ${version}`);
    if (!SEMVER.test(version)) continue;

    // The heading the link definitions at the bottom point at. `sectionFor` reads
    // the number as a token on any `##` line, so an unbracketed heading is a
    // section to it and the link under it dangles with nothing saying so.
    if (changelog !== null) {
      claim(release.changelog, changelog.includes(`## [${version}]`), `has no "## [${version}]" heading for the version its manifest states`);
      claim(release.changelog, linkDefined(changelog, version), `has no "[${version}]:" link definition for the version its manifest states`);
    }

    // `notesFor` answers a missing changelog in its own wording, and the author
    // has one file to put back either way. It reads the tree, so documents held
    // as strings end here.
    if (changelog === null || docs.root === null) continue;

    const answered = notesFor(docs.root, tagFor(release, version));
    // Reported against the file the author has to edit: the changelog problems
    // `notesFor` returns are about the changelog, whatever read them. Its
    // sentences name that file, and `claim` names it again, so the leading path
    // comes back off before it is printed under itself.
    const about =
      [release.changelog, ...release.manifests].find((rel) => answered.problem?.startsWith(`${rel} `) || answered.problem?.includes(`${rel} says`)) ??
      release.manifests[0];
    const said = answered.problem?.startsWith(`${about} `) ? answered.problem.slice(about.length + 1) : answered.problem;
    claim(about, answered.problem === null, said ?? "");
  }
}

// ----------------------------------------------------------------------------

/**
 * Every claim, run once over one reading of the tree, and what it found.
 *
 * A function rather than the module's own top level: importing a reader here
 * used to run the whole gate, so the two tests that reach one spawned the
 * binary for `--help`, ran `git ls-files` and read every document before
 * their first assertion. `problems` and `claim` live inside it so a second
 * call answers for itself.
 */
export function checkDocs(root = ROOT) {
  const docs = documents(root);
  const { problems, claim } = claims();

  const absent = READS.filter((rel) => !docs.has(rel));
  if (absent.length > 0) {
    for (const rel of absent) problems.push(`${rel}: is missing, and this gate is every claim it makes`);
    return { problems, owed: new Map(), summary: null };
  }

  const c = context(docs, claim);
  for (const rule of Object.values(RULES)) rule(c);
  const owed = owedSites(c);

  // Only where nothing failed: the line reads a manifest's version, and a
  // manifest that is not one was already claimed above.
  const summary = problems.length || owed.size ? null :
    `docs match the code: ${total} dimensions (${js} js, ${jsx} jsx, ${ruby} ruby, ${obligations} of them file-to-file obligations), ` +
    `${c.commands().length} commands, ${codes.size} caveat codes, ${c.deps().length} runtime dependencies, ` +
    `${c.intake().rows.length} intake rows, ${RELEASES.map((r) => `${r.plugin} ${JSON.parse(docs.read(r.manifests[0])).version}`).join(" and ")}`;
  return { problems, owed, summary };
}

if (invokedAs(import.meta.url)) {
  const { problems, owed, summary } = checkDocs();
  if (problems.length || owed.size) {
    for (const p of problems) console.error(`::error::${p}`);
    // One line per site, in key order, each naming the file and the move: the
    // list an author works through, and the annotations a pull request shows.
    const unmet = [...owed.values()].flat();
    for (const [key, missing] of owed) {
      for (const m of missing) console.error(`::error::${m.site}: ${key} has ${m.missing}; ${m.remedy}`);
    }
    if (problems.length) console.error(`\n${problems.length} claim(s) in the documentation do not match the code.`);
    if (owed.size) console.error(`\n${owed.size} registry key(s) still owe ${unmet.length} of the sites a row has to reach.`);
    process.exit(1);
  }
  console.log(summary);
}
