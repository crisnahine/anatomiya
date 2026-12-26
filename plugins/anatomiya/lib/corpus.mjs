import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

import { ask, blobReader, caseMagic, filesAt, gitStreamed, topLevel, Unasked } from "./git.mjs";
import { EXT_BY_LANG, LANGUAGES, language, readAsText } from "./langs.mjs";
import { readingOf } from "./lexical-dialects.mjs";
import { mask } from "./lexical-mask.mjs";
import { placedTests } from "./layout.mjs";
import { CAPABILITY_WORDS, fileStem, stemWords } from "./stems.mjs";
import { FRAMEWORKS } from "./frameworks.mjs";
import { baseOf, dirOf, escapeRe, folded } from "./paths.mjs";
import { isMapName, OVERVIEW_FILE, STORE_DIR, trackedRulesDir } from "./rules.mjs";
import { readHead } from "./contained.mjs";
import { TARGETS, isClaude } from "./targets.mjs";

// Tracked files only. A working tree holds .env, master.key, an .npmrc with a
// token and a .git/config with credentials in the remote URL; a filesystem walk
// picks all of them up and a sample path or a quoted line then leaves the machine.
const DENY = [
  /(^|\/)\.git(\/|$)/,
  /(^|\/)\.env(rc)?($|\.)/,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
  /(^|\/)\.claude\/settings\.local\.json$/,
  /(^|\/)(id_rsa|id_ed25519|\.netrc|\.npmrc)$/,
];

// What the corpus takes, derived from the registry so the filter, the
// language of a path and the delivery glob cannot drift apart: adding an
// extension to one and not the others is silent, and the file is then counted
// and never delivered.
const extsOf = (lang) => EXT_BY_LANG[lang].map(escapeRe).join("|");
const SOURCE = new RegExp(`\\.(${Object.keys(EXT_BY_LANG).map(extsOf).join("|")})$`);

// Source whose filename carries no extension, anchored whole so a Gemfile.lock
// is not a Gemfile and a Rakefile.md is not a Rakefile. Every regex character
// is escaped, not only the dot: the registry holds filenames to no alphabet,
// and a name carrying a bracket would otherwise mis-match silently.
const BARE_FILENAME = new RegExp(
  `(^|/)(${LANGUAGES.flatMap((l) => l.filenames)
    .map(escapeRe)
    .join("|")})$`
);

// Fixture and vendor code is deliberately unidiomatic. Eighteen of eighty-five
// areas in one measured repository were fixture directories, and a map that
// teaches a parser test's intentional anti-patterns as house style is worse
// than no map.
//
// Four of these match a word boundary rather than a whole segment, because a
// repository often compounds its own fixture word instead of writing it bare:
// webpack's `configCases`, angular's `golden-test`, prisma's `_fixture`,
// diaspora's `jasmine_fixtures`. The boundary is a literal `-` or `_`, or the
// capital letter webpack's own `Cases` compounds join on, never a bare
// substring: `use-cases` and `showcases` are real directory names and neither
// carries one of those boundaries. `spec/data` and `tests/execution` still
// leak, because `data` and `execution` are too common a word to exclude bare.
const EXCLUDE_DIR = [
  /(^|\/)node_modules(\/|$)/,
  /(^|\/)vendor(\/|$)/,
  // The other names that say the code came from elsewhere. A name that only suggests it, `external` or `deps`,
  // is asked for evidence beside it (`bundledAt`).
  /(^|\/)(third[-_]?party|3rd[-_]?party|vendored)(\/|$)/,
  /(^|\/)Carthage\/(Checkouts|Build)(\/|$)/,
  // Yarn's own vendor directory: 14 files across the 35-repository corpus,
  // every one a machine-generated bundle, and the 2 MB releases sit at the
  // parse timeout boundary, flipping between crashed and rejected across runs,
  // which moves the always-loaded overview (A5).
  /(^|\/)\.yarn(\/|$)/,
  /(^|\/)__fixtures__(\/|$)/,
  /(^|\/)(\w*_)?fixtures?(\/|$)/,
  /(^|\/)__snapshots__(\/|$)/,
  /(^|\/)snapshots?(\/|$)/,
  // The same code under the other names it goes by: 2,218 collected files
  // across a 35-repository corpus, of which angular's 2,010 under `test_cases`
  // were 55 of its 339 areas. `examples` is deliberately absent: 8,967 paths
  // match it and a good share are code someone maintains.
  /(^|\/)test_cases(\/|$)/,
  /(^|\/)testdata(\/|$)/,
  /(^|\/)test-data(\/|$)/,
  // Only the test compound, never any word after the hyphen: "golden record"
  // is master-data vocabulary, GoldenGate is an Oracle product and the golden
  // ratio is a number, and angular's `golden-test` is the one leak measured.
  /(^|\/)goldens?([-_]tests?)?(\/|$)/,
  /(^|\/)__mocks__(\/|$)/,
  /(^|\/)mocks(\/|$)/,
  // webpack's own compounds: bare `cases`, and a camelCase word ending in a
  // capital `Cases` (`configCases`, `statsCases`...). Lowercase throughout, as
  // `use-cases` and `showcases` are, never matches: 347 of 393 areas and 3 of
  // 14 stated directives, two contradicting each other on one dimension.
  /(^|\/)(cases|[a-zA-Z]*[a-z]Cases)(\/|$)/,
  /(^|\/)dist(\/|$)/,
  /(^|\/)\.next(\/|$)/,
];

/**
 * The corpus is not capped by file count or by total size.
 *
 * It was, at 50,000 files, and the cap did not merely trim the tail: a corpus
 * that hit it set `truncated`, which suppresses every directive in the whole
 * map. A repository one file over the line got counts and no conventions at
 * all. The cap was there because the scanner held every syntax tree in the
 * parent at once; the trees now stay in the workers that produced them and only
 * per-dimension counts come back, so the reason is gone with it.
 *
 * What remains is per file and guards a parser rather than a repository, and
 * lives in `limits.mjs` because every reader of a file has to agree on it.
 */

export function isDenied(path) {
  return DENY.some((re) => re.test(path));
}

// What a tool writes never nests under a directory holding hand-written source: a
// `build` or `coverage` segment reached by descending through `src` is a module
// named for its subject. turbopack-cli's `src/build/mod.rs` is real Rust and
// utPLSQL's `source/core/coverage` real PL/SQL, dropped by the bare word, while
// a report keeps its `src` below: `coverage/lcov-report/src`.
const TOOL_OUTPUT = { build: ["src"], coverage: ["src", "source"] };

function isToolOutput(path) {
  const parts = path.split("/");
  return Object.entries(TOOL_OUTPUT).some(([name, shells]) => {
    const at = parts.indexOf(name);
    return at !== -1 && !parts.slice(0, at).some((part) => shells.includes(part));
  });
}

export function isExcludedDir(path) {
  return EXCLUDE_DIR.some((re) => re.test(path)) || isToolOutput(path);
}

/** The shallowest directory on a path that the excluded-directory rules refuse, or null. */
function excludedAt(path) {
  const parts = path.split("/");
  for (let i = 1; i < parts.length; i++) {
    const dir = parts.slice(0, i).join("/");
    if (isExcludedDir(dir)) return dir;
  }
  return null;
}

// By name, with no head read: a hand-written file under one of these exact names is left out with the map.
// Git lists a map written through a `.claude/rules` link under the link's target, so that is the directory asked.
// `inAnyCase` asks with the directory in whatever case git lists it, which is this tool's own only where
// the repository folds case: the writer follows the one the volume answers with. The name is held to its
// own spelling, since no scan writes another.
/** Whether a repository path is one this tool writes, asked as written and in any case. */
export function ownOutput(root) {
  const dirs = Object.values(TARGETS).map((t) => [isClaude(t) ? trackedRulesDir(root) : t.dir, t]);
  const asked = (fold) => {
    const under = (path, dir) => fold(path.slice(0, dir.length + 1)) === fold(`${dir}/`);
    return (path) => under(path, STORE_DIR) || dirs.some(([dir, t]) => under(path, dir) && isMapName(path.slice(dir.length + 1), t));
  };
  return { asWritten: asked((text) => text), inAnyCase: asked(folded) };
}

/** Whether the repository commits the map or anything of its store, which no refresh then rewrites; null where git gave no listing. */
export async function mapTracked(root) {
  const magic = (await caseMagic(root)) ? ":(icase)" : "";
  const r = await ask(root, ["ls-files", "-z", "--", `${magic}${trackedRulesDir(root)}/${OVERVIEW_FILE}`, `${magic}${STORE_DIR}`], "whether this repository commits its map");
  return r.code === 0 ? r.stdout.length > 0 : null;
}

export function isSource(path) {
  return SOURCE.test(path) || BARE_FILENAME.test(path);
}

// Claude Code's `paths` matcher folds case as a non-unicode /i regex does, so
// `*.rb` reaches `Legacy.RB`. oxc picks its grammar from the extension as
// written, so such a file is left out rather than counted.
const SOURCE_ANY_CASE = new RegExp(SOURCE.source, "i");
const BARE_ANY_CASE = new RegExp(BARE_FILENAME.source, "i");

/** The language a path is counted under, asked with its name's case folded. */
function languageInAnyCase(path) {
  if (isSource(path)) return language(path);
  const ext = SOURCE_ANY_CASE.exec(path)?.[1];
  if (ext) return language(`f.${ext.toLowerCase()}`);
  const bare = BARE_ANY_CASE.exec(path)?.[2]?.toLowerCase();
  const name = bare && LANGUAGES.flatMap((l) => l.filenames).find((n) => n.toLowerCase() === bare);
  return name ? language(name) : null;
}

/**
 * Which path-only rule refuses a path, or null where none does. The generated-
 * file head read and the realpath check are not path-only questions and stay
 * with `classify`: a caller asking about a diff path, or asking inside a
 * pre-write hook, has no file to open.
 */
function pathDrop(path) {
  if (isDenied(path)) return "denied";
  if (isExcludedDir(path)) return "excluded";
  if (!isSource(path)) return "notSource";
  return null;
}

/**
 * Whether a path is one the corpus counts, asked of the path alone: source, not
 * denied and not under an excluded directory. What needs the file open stays
 * with `classify`.
 */
export function isCorpusPath(path) {
  return pathDrop(path) === null;
}

// Generated and vendored code is ordinary-looking: it carries real git-blame
// authors and none of the old-syntax or low-author-diversity shape the
// fixture gates above catch. Only its own header tells it apart, so this is a
// second, orthogonal filter rather than another name to add to EXCLUDE_DIR.
// Meta's tooling writes the first, which is also an import alias, `'@generated'` or `@generated/types`; Go's
// convention writes the second beside a DO NOT EDIT, Microsoft's generators write it alone, and people write it to
// credit an assistant for a file they keep by hand. The rest open what `pg_dump` and either `mysqldump` write, the one
// file SQLite and both Catch2s join their sources into, which defines everything a second time, and what the
// generators write that ask nobody not to edit.
const GENERATED_MARKER = new RegExp(
  [
    String.raw`@generated(?![/\w'"-])`,
    String.raw`Code generated by(?!.{0,80}\b(?:Copilot|Claude|ChatGPT|Codex|Gemini|Cursor)\b)`,
    "This file is an amalgamation of",
    "This file has been merged from multiple headers",
    "^-- PostgreSQL database dump",
    String.raw`^-- (?:MySQL|MariaDB) dump \d`,
    "A Bison parser, made by GNU Bison",
    "A lexical scanner generated by flex",
    "code produced by gperf version",
    String.raw`Generated by Cython \d`,
    "Generated using SwiftGen",
    "Generated by the gRPC",
    "automatically generated by SWIG",
    String.raw`^[^\w\n]*(?:NOTE: This class is auto g|G)enerated by (?:OpenAPI Generator|the swagger code generator)`,
    String.raw`Meta object code from reading C\+\+ file`,
    '^# This file is maintained automatically by "(?:terraform|tofu) init"',
    String.raw`^# (?:Makefile\.in )?generated (?:automatically )?by (?:automake|aclocal) \d`,
  ].join("|"),
  "m"
);

// `DO NOT EDIT` on its own is an ordinary operational warning, and a file
// carrying one was dropped from the corpus with no trace: `collect` drops
// before any accounting, so nothing in the map said the file existed. It
// counts only beside a word about generation, which is how prisma
// (`GENERATED FILE - DO NOT EDIT`) and Go's convention both write it. In any other
// spelling it has to be the file that is not to be touched, as `DO NOT MODIFY BY HAND`
// says: "do NOT modify the `_data` directly" is advice to a caller, and so is "do not modify this function". A line that
// ends on the verb may name its object on the next. Two patterns, since only the second is asked in any case.
const THE_FILE = String.raw`this (?:[\w-]+ ){0,4}(?:file|code)\b|(?:this )?(?:by hand|manually|directly)\b|this(?:[^\w\s]|\s*$)|this module(?:[.!]|\s*$)`;
const OBJECT_BELOW = String.raw`\r?\n[^\w\n]*(?:the|this|these|those|any|its|their) (?!(?:[\w-]+ ){0,4}(?:files?|code)\b)`;
const NOT_EDITABLE = [
  /DO NOT EDIT/,
  new RegExp(String.raw`\bdo not (?:manually )?(?:edit|modify)(?= (?:${THE_FILE})|[^\w\s]|[ \t]*$(?!${OBJECT_BELOW}))`, "im"),
];
const GENERATION_WORD = /generated|generator/i;

// Formats that are no source here and share an extension with one that is, told apart by their head: the shell
// sessions cram checks sit in Perl's `.t`, and scdoc's manual pages in SuperCollider's `.scd`.
const OTHER_FORMATS = [
  { path: /\.t$/, holds: /^ {2}[$>] /m, unless: /^[ \t]*(?:(?:use|package)[ \t]+\w[^\n;]*;|my[ \t]*[$@%(]|sub[ \t]*\w*[ \t]*\{)/m },
  // Its whole first line, `foo(1) "2024-01-01" "Foo Manual"`: a SuperCollider file may open with a call, `s.boot(1);`.
  { path: /\.scd$/, holds: /^[\w.-]+\(\d\w*\)(?:[ \t]+"[^"\n]*"){0,2}[ \t]*\r?(?:\n|$)/ },
];
const isOtherFormat = (rel, head) => OTHER_FORMATS.some(({ path, holds, unless }) => path.test(rel) && holds.test(head) && !unless?.test(head));

// Bounded rather than whole-file: "the first lines" is what a generator
// stamps, and a fixed byte cap also protects against a single-line minified
// bundle the way the parser's own size cap does.
const MARKER_HEAD_BYTES = 4096;
const ATTR_FILE_BYTES = 65536;

// Lines rather than bytes, so a module that documents these markers is safe by
// where a generator stamps rather than by how much comment happens to sit above
// its own constants: this tool's own `corpus.mjs` cleared the byte cap by 1,756
// of them, which is not a property anyone was maintaining. Twelve reaches the
// stamp under Catch2's licence header, and stops short of the text a generator
// kept in the repository holds to write into its own output.
const MARKER_HEAD_LINES = 12;

/** Whether a file's own head carries a generated-file marker. */
function isGeneratedHead(prefix) {
  const head = prefix.split("\n").slice(0, MARKER_HEAD_LINES).join("\n");
  if (GENERATED_MARKER.test(head)) return true;
  return NOT_EDITABLE.some((said) => said.test(head)) && GENERATION_WORD.test(head);
}

// The code before a string that speaks of its own file: none, a Clojure namespace's name, or an Elixir module's opening.
// Any looser and `echo "// Code generated by gen. DO NOT EDIT." > out.go` makes the script that writes it generated.
const OF_THE_FILE = /^\s*(?:\(ns\s+[^\s()"]+\s*|defmodule\s+[\w.]+\s+do\s+@moduledoc\s*(?:~[sS])?)?$/;

/**
 * The part of a head a generator stamps: its comments, and the string that says what the file is (`OF_THE_FILE`).
 * In any other string the stamp is one this file writes into another, a template or a generator kept by hand, and in
 * code Julia's `@generated` is a macro. A language with a parser keeps its whole head, as its map always had it.
 */
function stampable(rel, prefix) {
  const lang = language(rel);
  if (!readAsText(lang)) return prefix;
  let kept = "";
  let code = "";
  let at = 0;
  for (const { kind, start, end } of mask(prefix, readingOf(prefix, lang).facts).spans) {
    // The line ends stay, since a stamp is looked for in the first lines alone.
    kept += prefix.slice(at, start).replace(/[^\n]+/g, "");
    code += prefix.slice(at, start);
    const said = kind === "comment" || OF_THE_FILE.test(code);
    kept += said ? prefix.slice(start, end) : prefix.slice(start, end).replace(/[^\n]+/g, "");
    if (kind !== "comment") code += '""';
    at = end;
  }
  return kept;
}

/** The rule a file's own head refuses it by, a generator's stamp or another format under a source extension, or null. */
function headDrop(rel, head) {
  // Told apart only once a stamp is there: almost no head holds one.
  if (isGeneratedHead(head) && isGeneratedHead(stampable(rel, head))) return "generated";
  return isOtherFormat(rel, head) ? "notSource" : null;
}

// What each documentation generator writes beside the `index.html` of what it builds: jazzy, Sphinx and mdBook, whose
// newer builds put a hash in the name, Doxygen, javadoc, rustdoc before and after its index became a directory, YARD
// and TypeDoc. A name a site's own author would pick, `searchindex.js`, counts only beside another of the same
// generator's.
const DOCS_INDEX = [
  ["undocumented.json"],
  ["searchindex.js", "objects.inv"],
  ["searchindex.js", "elasticlunr.min.js"],
  [/^searchindex-[0-9a-f]{8}\.js$/],
  ["doxygen.css"],
  ["element-list"],
  ["package-list"],
  ["search-index.js", "crates.js"],
  ["search.index/root.js", "crates.js"],
  ["method_list.html", "class_list.html"],
  ["assets/search.js", "assets/highlight.css"],
];
const DOCSET = /(^|\/)[^/]+\.docset\//;

// A directory that may hold somebody else's project: one named for a release, `googletest-1.16.0`, and one of these
// or a directory in it. A project's own packages carry a licence each and its own directories take these names, so
// neither says it alone.
const RELEASE = /[-_]v?\d+\.\d[\w.]*$/;
const BUNDLES = new Set(["deps", "extern", "external", "externals", "bundled"]);
// Shouted, or written as text: `license.py`, `copyright.ts` and `license.json` are a project's own files.
const LICENCE = /^(?:.*[-_.])?(?:(?:LICEN[CS]E|COPYING|COPYRIGHT)(?:[-_.].*)?|(?:[Ll]icen[cs]e|[Cc]opying|[Cc]opyright)\.(?:txt|md|rst|html?))$/;

/** Whether a directory is a copy of somebody else's project: CocoaPods' own, or an unpacked one with its licence in it. */
function bundledAt(dir, { holds, names }) {
  const name = baseOf(dir);
  // By its lock file, since a `Pods` directory is also where a Kubernetes client keeps its pages.
  if (name === "Pods") return holds(`${dir}/Manifest.lock`);
  const above = dirOf(dir);
  // At the root a directory per release is the project's own code, `fabric-1.20.1` beside `forge-1.19.2`.
  const released = above !== "" && RELEASE.test(name);
  if (!released && !BUNDLES.has(name) && !BUNDLES.has(baseOf(above))) return false;
  return names(dir).some((held) => LICENCE.test(held) && holds(`${dir}/${held}`));
}

/** Whether a directory is the top of documentation a tool built, by the index files its generator writes. */
function builtDocsAt(dir, { holds, names }) {
  if (!holds(`${dir}/index.html`)) return false;
  const written = (file) => (file instanceof RegExp ? names(dir).some((name) => file.test(name)) : holds(`${dir}/${file}`));
  return DOCS_INDEX.some((files) => files.every(written));
}

// What compiles to Lua. MoonScript's compiler and Teal's stamp nothing on what they write, and a project that tracks it
// keeps it beside the source. Teal's `x.d.tl` declares the types of an `x.lua` somebody wrote, and is no `x.tl`.
const LUA_SOURCES = [".moon", ".tl", ".yue", ".fnl"];
const compiledLua = (rel, { holds }) => rel.endsWith(".lua") && LUA_SOURCES.some((ext) => holds(`${rel.slice(0, -".lua".length)}${ext}`));

/**
 * What the directories above a file say of it, as `(rel) => { drop, at }`, with `at` the directory that says it, or
 * null: that a tool built the documentation it is part of, that it is a copy of somebody else's project, or that it was
 * compiled from the source beside it. A Swift library that tracks its built site was mapped as two areas, both of them
 * the theme's JavaScript, and a C++ one that tracks GoogleTest had 14 of its 23 map files about GoogleTest. Each
 * directory is asked once. `tree` answers whether it holds a file and the names in a directory, off the working tree or
 * a commit's listing.
 */
function directoryRule(tree) {
  const held = new Map();
  const at = (dir) => {
    if (dir === "") return null;
    if (!held.has(dir)) held.set(dir, at(dirOf(dir)) ?? ruleOf(dir));
    return held.get(dir);
  };
  const ruleOf = (dir) => {
    if (builtDocsAt(dir, tree)) return { drop: "generated", at: dir };
    return bundledAt(dir, tree) ? { drop: "excluded", at: dir } : null;
  };
  const generated = { drop: "generated", at: null };
  return (rel) => (DOCSET.test(rel) ? generated : (at(dirOf(rel)) ?? (compiledLua(rel, tree) ? generated : null)));
}

/** The working tree, as `directoryRule` asks it. */
const treeOnDisk = (root) => ({
  // A file, as a commit lists one: a component's `package-list` directory is no javadoc index. `statSync` alone throws
  // on a link that points at itself.
  holds: (rel) => existsSync(join(root, rel)) && statSync(join(root, rel)).isFile(),
  names: (dir) => {
    try {
      return readdirSync(join(root, dir));
    } catch {
      return [];
    }
  },
});

/** The paths of a commit, as `directoryRule` asks them. */
const treeOf = (paths) => ({
  holds: (rel) => paths.has(rel),
  names: (dir) => [...paths].filter((path) => dirOf(path) === dir).map(baseOf),
});

/**
 * The `linguist-generated` declarations a root `.gitattributes` makes, or an
 * empty list where there is none to read.
 *
 * Read once per corpus rather than once per file: the file deciding this is
 * small and the corpus asking it is not. Three pattern shapes, the ones a
 * `linguist-generated` line actually uses: `dir/**` for a subtree, `*.ext` for
 * an extension, and a bare path for one file, each placed where git places it
 * (see `attrPatternToRegExp`). Not gitignore's full grammar,
 * and only the root file: a pattern outside those three, or one declared by a
 * nested `.gitattributes`, is not read rather than guessed at.
 */
async function generatedAttrRules(root, { timeout } = {}) {
  const rules = [];
  for (const line of (await rootAttributes(root, timeout)).split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const [pattern, ...attrs] = trimmed.split(/\s+/);
    const set = attrs.includes("linguist-generated") || attrs.includes("linguist-generated=true");
    const unset = attrs.includes("-linguist-generated") || attrs.includes("linguist-generated=false");
    if (!set && !unset) continue;
    const re = attrPatternToRegExp(pattern);
    if (re) rules.push({ re, value: set });
  }
  return rules;
}

/**
 * The root `.gitattributes`, from the index where the index marks it
 * skip-worktree or assume-unchanged: git then counts whatever the tree holds
 * there, a sparse checkout's absence included, as no change. Both reads start
 * together, so asking costs one git read in a row, not two.
 */
async function rootAttributes(root, timeout) {
  // Unasked is not an index that marks nothing: the working tree's file would then decide what counts as source (F29).
  // Past the bound git did answer, with more than is read: the working tree's file decides.
  const read = (args, question) => ask(root, args, question, { timeout }).catch((err) => {
    if (err instanceof Unasked && err.oversize) return null;
    throw err;
  });
  // Both are awaited to their end before a throw is passed on, so no git is left running behind it.
  const settled = await Promise.allSettled([
    read(["ls-files", "-v", "-z", "--", ".gitattributes"], "how the index marks .gitattributes"),
    read(["cat-file", "blob", ":.gitattributes"], "for the index's .gitattributes"),
  ]);
  const rejected = settled.find((r) => r.status === "rejected");
  if (rejected) throw rejected.reason;
  const [listed, blob] = settled.map((r) => r.value);
  if (listed?.code === 0 && blob?.code === 0 && /^[a-zS] /.test(listed.stdout)) return blob.stdout.slice(0, ATTR_FILE_BYTES);
  const abs = safeResolve(root, ".gitattributes");
  const file = abs ? readHead(abs, ATTR_FILE_BYTES) : null;
  return file?.kind === "file" ? file.head : "";
}

// Git's own placement rules, which are gitignore's: a leading `/` anchors the
// pattern at the root and is not part of any path, a pattern holding a slash
// anywhere else is anchored too, and a slashless one matches the basename at
// any depth. Measured against `git check-attr`, the reader before this matched
// `/gen/**` against nothing (no listed path starts with a slash) and matched
// `schema.ts` only at the root, where git sets it on `src/db/schema.ts` too.
//
// A pattern naming a directory sets nothing on the files under it: attributes
// are not inherited the way ignores are, so `out linguist-generated` leaves
// `out/deep.ts` alone and only `out/**` reaches into it.
function attrPatternToRegExp(pattern) {
  const wild = /[*?[\]]/;
  const rooted = pattern.startsWith("/");
  const body = rooted ? pattern.slice(1) : pattern;
  // A trailing slash matches only a directory, and no listed path is one.
  if (!body || body.endsWith("/")) return null;
  if (body.endsWith("/**") && !wild.test(body.slice(0, -3))) {
    return new RegExp(`^${escapeRe(body.slice(0, -3))}/`);
  }
  const floats = !rooted && !body.includes("/");
  const start = floats ? "(^|/)" : "^";
  if (body.startsWith("*.") && !wild.test(body.slice(2)) && !body.includes("/")) {
    return new RegExp(`${start}[^/]*${escapeRe(body.slice(1))}$`);
  }
  if (wild.test(body)) return null;
  return new RegExp(`${start}${escapeRe(body)}$`);
}

// Later lines win, the same resolution git itself applies: a directory rule
// followed by one file's own negation is the shape the tests below exercise.
function isAttrGenerated(rules, rel) {
  let value = false;
  for (const rule of rules) if (rule.re.test(rel)) value = rule.value;
  return value;
}

// The profiles and their measured signals live with the frameworks; what is
// here is the fold over this corpus.

/**
 * The languages a file set holds, through the registry's `language` so a
 * corpus record carrying its language and a pinned one carrying only its path
 * cannot answer differently.
 */
export const langsIn = (files) => [...new Set(files.map((f) => f.lang ?? language(f.rel)))];

/**
 * The frameworks this corpus shows evidence of, one profile at a time.
 *
 * Folded as a set the way capabilities are: every profile is asked until it
 * answers, so a corpus holding two frameworks reports both. `profiles` is a
 * defined-only test override.
 */
export function frameworksIn(files, profiles = FRAMEWORKS) {
  const out = new Set();
  const missing = new Set(profiles);
  for (const f of files) {
    for (const fw of missing) {
      if ((!fw.lang || f.lang === fw.lang) && fw.shape.test(f.rel)) {
        out.add(fw.name);
        missing.delete(fw);
      }
    }
    if (!missing.size) break;
  }
  return out;
}

/**
 * Which capability wrappers this corpus shows, by filename vocabulary.
 *
 * The candidate half of the offering (C14): the vocabulary names which
 * categories a repository could be asked about, and the adoption bar in
 * `adoptedCapabilities` decides whether it is. A routing claim asked of a
 * repository with no wrapper can only ever read zero.
 */
export function capabilitiesIn(files) {
  const out = new Set();
  const missing = new Set(Object.keys(CAPABILITY_WORDS));
  for (const f of files) {
    // Directory names vote too: a wrapper written as src/logging/index.ts is
    // imported by its directory name, which is the only vocabulary it carries.
    const words = f.rel.split("/").slice(0, -1).concat(fileStem(f.rel)).flatMap(stemWords);
    for (const cap of missing) {
      if (words.some((w) => CAPABILITY_WORDS[cap].has(w))) {
        out.add(cap);
        missing.delete(cap);
      }
    }
    if (!missing.size) break;
  }
  return out;
}

/**
 * Confine a repository-relative path to the repository, following the same
 * shape that survived review elsewhere: lexical containment first because it
 * costs nothing, then realpath on both sides because resolve() normalises ".."
 * but never follows a symlink, and readFile does. Returns the resolved path so
 * the caller reads what was actually checked rather than the unresolved one.
 */
export function safeResolve(root, relPath) {
  return confine(root, relPath).abs ?? null;
}

/**
 * `safeResolve`, saying why it refused: `outside` for a path that leaves the
 * repository, `unreadable` for one the filesystem would not resolve at all.
 * `link` is whether the path itself is one, resolved or not.
 *
 * The corpus needs the two apart. A file under a directory it may not enter,
 * a tracked file deleted from the working tree, and a name that is not UTF-8
 * (decoded to U+FFFD, it no longer names the file on disk) all failed realpath
 * and were charged as escaped, the bucket nothing prints, so they left the
 * scan without a word said.
 *
 * `dirs` is what each directory resolved to, held for one listing and no
 * longer: a listing names thousands of files under a few directories, and
 * resolving every path whole asked each directory above a file again for it.
 */
function confine(root, relPath, dirs = new Map()) {
  const absRoot = resolve(root);
  const full = resolve(absRoot, relPath);
  if (full !== absRoot && !full.startsWith(absRoot + sep)) return { why: "outside" };

  const realDir = (dir) => {
    if (!dirs.has(dir)) dirs.set(dir, realpathSync(dir));
    return dirs.get(dir);
  };
  let realRoot, realFull;
  let link = false;
  try {
    realRoot = realDir(absRoot);
    link = lstatSync(full).isSymbolicLink();
    // Under a directory already resolved, only a link is anywhere but where its name says.
    realFull = link ? realpathSync(full) : join(realDir(dirname(full)), basename(full));
  } catch {
    return { why: "unreadable", link };
  }
  if (realFull !== realRoot && !realFull.startsWith(realRoot + sep)) return { why: "outside", link };
  return { abs: realFull, link };
}

export async function gitRoot(cwd) {
  // Every failure used to read `not a git repository`, which names `git init`
  // as the fix for a typo, a file, a missing git and a repository git refused.
  // Each has a different fix, so each is told apart before or after the call.
  //
  // Asked first because a spawn in a directory that is not there fails with
  // the same ENOENT as a git that is not there.
  let dir = cwd;
  let stat;
  try {
    stat = statSync(cwd);
  } catch {
    throw new Error(`no such directory: ${cwd}`);
  }
  // The usage promises that a path picks the repository it is in, and a file
  // is in the repository its directory is in.
  if (!stat.isDirectory()) dir = dirname(cwd);

  // Named whole: `.` says which repository was meant to nobody reading the refusal.
  const root = await topLevel(dir, resolve(cwd));
  // git prints forward slashes even on Windows, and may print a short 8.3 form
  // where the filesystem holds a long one. Every path downstream is joined
  // against this and compared with it, so it is made native and real once here
  // rather than in each caller.
  try {
    return realpathSync(root);
  } catch {
    return resolve(root);
  }
}

/** The mode the index gives a submodule. */
const GITLINK = "160000";

/**
 * The corpus: tracked source files, deny-listed paths removed. A symlink, a
 * path escaping the repository and one that is not a regular file are dropped
 * together, as `escaped`. One the filesystem will not resolve (gone from the
 * working tree, under a directory this may not enter, or a name that is not
 * UTF-8) is `unreadable`, which the summary states as a count, and so is a
 * second index entry for a file already read under a name that folds to it.
 * `submodules` is where each other repository sits, none of whose files is here.
 *
 * `git ls-files -z` is NUL-delimited because git permits newlines in paths, and
 * a newline-split here would turn one hostile filename into two corpus entries.
 *
 * The listing is parsed off the stream rather than buffered: a repository large
 * enough to matter is also large enough for the collected output to reach V8's
 * string length limit, which `execFile` reports as a `RangeError` from inside
 * Node's own exit handler where no caller can catch it.
 */
export async function collect(root) {
  const dropped = { denied: 0, excluded: 0, escaped: 0, notSource: 0, generated: 0, unreadable: 0 };
  const files = [];
  const others = [];
  const uncounted = [];
  const submodules = [];
  const classify = await classifier(root);
  // Where each folded name sits in `files`. Only a fold that collides is asked
  // for file identity, so a stat per file is not the price of the rare case.
  const byFold = new Map();
  const listings = new Map();
  const own = ownOutput(root);
  // Git is asked whether it folds case only when a path is the map's own on no
  // other ground: the question is a child process, measured at 25 to 30 ms a scan.
  const ownIfFolded = new Set();

  await lsFiles(root, (rel, mode) => {
    // A commit of another repository, and no file of this one, whatever its path is spelled like.
    if (mode === GITLINK) return void submodules.push(rel);
    const { drop, abs, at: leftOutAt } = classify(rel);
    // Non-source tracked files feed the roster this scan builds over every
    // tracked path, not just the parsed ones.
    const anyCase = drop === "notSource" || drop === "excluded" ? languageInAnyCase(rel) : null;
    if (drop === "notSource") {
      dropped.notSource++;
      if (own.asWritten(rel)) return;
      if (own.inAnyCase(rel)) ownIfFolded.add(rel);
      others.push({ rel });
      if (anyCase) uncounted.push({ rel, lang: anyCase });
      return;
    }
    // Left out as unidiomatic on purpose, so an area's glob has to cut it out.
    if (drop === "excluded" && anyCase) uncounted.push({ rel, lang: anyCase, excludedAt: leftOutAt ?? excludedAt(rel) });
    if (drop === "generated") uncounted.push({ rel, lang: language(rel) });
    if (drop) { dropped[drop]++; return; }
    const file = { rel, abs, lang: language(rel) };
    // Two index entries that differ only in case or Unicode form are one file
    // on a filesystem that folds them, and both names read it: its sites counted
    // twice and the other entry's blob, which the tree does not hold, not at all.
    // The spelling on disk, directories included, is kept and the other is unread.
    const fold = folded(rel);
    const at = byFold.get(fold);
    if (at !== undefined && sameFile(files[at].abs, abs)) {
      dropped.unreadable++;
      if (listedAs(root, rel, listings) > listedAs(root, files[at].rel, listings)) files[at] = file;
      return;
    }
    if (at === undefined) byFold.set(fold, files.length);
    files.push(file);
  }, ["-s"]);

  // Whether a tool collects a file by where it sits is a fact about the whole
  // listing, a manifest among the files nobody parses, so it rides on the file.
  const mine = ownIfFolded.size > 0 && (await caseMagic(root)) ? ownIfFolded : null;
  const theirs = (listed) => (mine ? listed.filter(({ rel }) => !mine.has(rel)) : listed);
  const placed = placedTests([...files, ...theirs(others).map(({ rel }) => ({ rel, lang: null }))]);
  for (const f of files) if (placed.has(f.rel)) f.placed = true;

  // Kept in the shape callers already read: listing the files never truncates
  // the corpus. A parse that hits the Ruby per-line guard sets its own flag.
  return { files, others: theirs(others), uncounted: theirs(uncounted), submodules, truncated: false, dropped };
}

/** Whether two paths open one file. BigInt, since an NTFS file id passes 2^53. */
function sameFile(a, b) {
  try {
    const x = statSync(a, { bigint: true });
    const y = statSync(b, { bigint: true });
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

/**
 * How closely the directories on the way list this name: 2 byte for byte, 1 only
 * up to Unicode form (macOS lists a decomposed name under git's composed one), 0 not at all.
 */
function listedAs(root, rel, listings) {
  let dir = root;
  let rank = 2;
  try {
    for (const part of rel.split("/")) {
      // Read once a scan: a directory of case pairs re-read per pair costs its size squared.
      let listing = listings.get(dir);
      if (!listing) {
        const names = readdirSync(dir);
        const byNfc = new Map();
        for (const n of names) if (!byNfc.has(n.normalize("NFC"))) byNfc.set(n.normalize("NFC"), n);
        listings.set(dir, (listing = { names: new Set(names), byNfc }));
      }
      if (listing.names.has(part)) {
        dir = join(dir, part);
        continue;
      }
      const found = listing.byNfc.get(part.normalize("NFC"));
      if (found === undefined) return 0;
      rank = 1;
      dir = join(dir, found);
    }
    return rank;
  } catch {
    return 0;
  }
}

/**
 * How many source files the working tree holds that no scan can count, because
 * the corpus is tracked files only.
 *
 * Asked only when the corpus came back empty, which is one more git process in
 * the one state where the answer changes what the output means: a repository
 * whose first commit has not landed otherwise reports an empty map, exit 0 and
 * nothing uncovered, and reads as a tool that found nothing to say.
 *
 * Every filter `collect` applies, since the number is shown beside an
 * instruction to commit these files and scan again. A count including files a
 * later scan would drop is a promise that scan cannot keep.
 */
export async function countUntrackedSource(root) {
  let n = 0;
  const classify = await classifier(root);
  await lsFiles(root, (rel) => {
    if (!classify(rel).drop) n++;
  }, ["--others", "--exclude-standard"]);
  return n;
}

/**
 * Which rule refuses one path, asked of the working tree the way `collect`
 * asks it, or null where the corpus would count it.
 *
 * For a caller holding a few paths rather than a listing: the check judges the
 * files a branch changed, and one the corpus leaves out is one the map never
 * counted. `.gitattributes` is read once, when the question is built. A path
 * `readAlso` holds is put through the file checks a source file is, though no
 * source.
 */
export async function corpusDrop(root, { timeout, readAlso = null } = {}) {
  const classify = await classifier(root, { timeout, readAlso });
  return (rel) => classify(rel).drop ?? null;
}

/**
 * Which of `paths`, as commit `sha` holds them, the corpus would drop though
 * their names are source: by a `linguist-generated` line in this checkout's
 * root `.gitattributes`, which the next scan reads, by what the directories
 * above them hold at `sha`, their own included, or by what the file's own head
 * says there (`headDrop`). For files the working tree may not hold, such as the
 * ones a base added; a blob git could not be asked for throws (F29).
 */
export async function generatedAt(root, sha, paths) {
  const dropped = new Set();
  if (paths.length === 0) return dropped;
  const generatedRules = await generatedAttrRules(root);
  const byDirectory = directoryRule(treeOf((await filesAt(root, sha)) ?? new Set()));
  const reader = blobReader(root, sha);
  try {
    for (const rel of paths) {
      if (isAttrGenerated(generatedRules, rel) || byDirectory(rel) !== null) {
        dropped.add(rel);
        continue;
      }
      const blob = await reader.read(rel);
      if (blob.reason === "unasked") throw new Unasked(blob.error);
      if (blob.ok && headDrop(rel, blob.content.subarray(0, MARKER_HEAD_BYTES).toString("utf8")) !== null) dropped.add(rel);
    }
  } finally {
    await reader.close();
  }
  return dropped;
}

/**
 * Whether a path is one the corpus would count, asked of its name and the root
 * `.gitattributes` without opening it: for a path the tree does not hold.
 */
export async function corpusByName(root) {
  const generatedRules = await generatedAttrRules(root);
  return (rel) => isCorpusPath(rel) && !isAttrGenerated(generatedRules, rel);
}

/**
 * Whether a listed path is corpus, as `(rel) => { abs }`, or `{ drop }` naming
 * the rule that refused it, with `at` where one directory above it is why.
 *
 * One classifier for both listings: the corpus and the untracked count are the
 * same question asked of two `ls-files` runs, and a second copy of the rules is
 * a copy that drifts. The `.gitattributes` and each directory are read once a
 * listing rather than once per path.
 */
async function classifier(root, { timeout, readAlso = null } = {}) {
  const generatedRules = await generatedAttrRules(root, { timeout });
  const dirs = new Map();
  const byDirectory = directoryRule(treeOnDisk(root));
  return (rel) => {
    const drop = pathDrop(rel);
    if (drop && !(drop === "notSource" && readAlso?.(rel))) return { drop };
    const { abs, link, why } = confine(root, rel, dirs);
    // A link is not source even where it stays inside the repository. What git
    // tracks for one is its target's name, so reading through it counted every
    // site of the target twice, and the baseline reused that parse for a path
    // whose link had not changed since the pin: an edit to the target moved the
    // pinned counts (E2). The target is counted where it is tracked, so a link
    // is `escaped` wherever it points, out of the repository and at nothing included.
    if (link || why === "outside") return { drop: "escaped" };
    if (!abs) return { drop: "unreadable" };
    // A file that is generated must not contribute evidence to a stated
    // directive, whichever directory it sits in: the marker is read only once
    // the cheaper string checks above have already let the path through.
    if (isAttrGenerated(generatedRules, rel)) return { drop: "generated" };
    const above = byDirectory(rel);
    if (above !== null) return above;
    const entry = readHead(abs, MARKER_HEAD_BYTES);
    // Not a regular file has no source to read, the same as a path that resolves
    // nowhere: a fifo here held a parse worker until its watchdog fired.
    if (entry.kind === "other") return { drop: "escaped" };
    const said = entry.kind === "file" ? headDrop(rel, entry.head) : null;
    return said === null ? { abs } : { drop: said };
  };
}

/**
 * Feed each NUL-delimited entry to `onEntry`.
 *
 * No pathspec follows `--`; it is there because the rule for every git call in
 * this codebase is that nothing after it can be read as an option.
 *
 * `ls-files -z` terminates every entry, so the runner's default holds: anything
 * left in the buffer at exit is half a path and not a name that happens to lack
 * a delimiter. `bounds` are the caller's clock and field cap, as `gitStreamed` takes them.
 *
 * Asked with `-s`, `onEntry` is handed the entry's mode after its path.
 */
export function lsFiles(root, onEntry, extra = [], bounds = {}) {
  // During an unresolved merge git lists a conflicted path once per stage it
  // holds, two or three times over, and every caller counted each line: a scan
  // run mid-merge tripled that file's sites. A set rather than `--deduplicate`,
  // which older gits lack, and rather than comparing neighbours, which leans on
  // an ordering nothing here asks git for.
  const seen = new Set();
  const staged = extra.includes("-s");
  // An empty field is a delimiter run rather than a listed path, and the caller
  // classifies paths.
  return gitStreamed(root, ["ls-files", "-z", ...extra, "--"], (entry) => {
    // Each stage of a conflicted path names another blob, so it is the path that was seen and not the entry.
    const rel = staged ? entry.slice(entry.indexOf("\t") + 1) : entry;
    if (rel && !seen.has(rel)) {
      seen.add(rel);
      onEntry(rel, staged ? entry.slice(0, entry.indexOf(" ")) : null);
    }
    return true;
  }, bounds);
}
