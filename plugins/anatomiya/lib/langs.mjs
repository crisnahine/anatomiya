/**
 * The language registry: every fact a language owns, declared once.
 *
 * A leaf on purpose. `corpus.mjs` used to own the extension table, and it
 * reaches git, so the parser child could not read it without dragging git into
 * all eight processes. The child answered by carrying its own copies, the
 * extension list first and the grammar choice after it, and each copy is the
 * drift this module exists to remove: an extension, a bare filename, a scratch
 * name, a grammar route and a dialect declared below are in scope for the
 * corpus, the delivery globs, the parser child and the retry at once.
 *
 * `engine` is a name, never an import. A declaration the child reads must not
 * reach the module that spawns processes, so which host runs a language is
 * data here and a table in `parse.mjs`, the one module that may import both.
 */

import { readFileSync } from "node:fs";

/**
 * The engines the declarations route to: what hosts each one, what it is
 * called, and what a person does when it is not there.
 *
 * Data, like the declarations below, and for the same reason: the forked child
 * reads this module, so which host runs an engine is a name here and a call in
 * `parse.mjs`. The remedy lives here rather than at the printer that needed
 * one, because there were three printers and two of them said npm, which
 * cannot install an interpreter.
 *
 * `rejects` is what it means when the engine rejects a file.
 * oxc and prism are their languages' own parsers, so it is the file's syntax.
 * A tree-sitter grammar covers less than its language: measured, it rejects a
 * correct Kotlin file with a `when` guard in it, so it is the grammar's reach.
 *
 * The lexical engine parses nothing: it is this plugin's own code, so there is
 * no install to be missing and its version is a number of its own. It rejects
 * only what is no text.
 *
 * `grammars` is every grammar name the engine reads, which is what a
 * declaration's `grammars` may name. Null for tree-sitter, whose grammars are
 * files, one named after each language it hosts, and for lexical, whose
 * languages each have an entry of facts under their own id.
 */
export const ENGINES = Object.freeze({
  oxc:   { id: "oxc",   host: "node",        module: "oxc-parser",     extras: [{ module: "flow-remove-types", role: "stripper" }], remedy: "node bin/anatomiya.mjs setup in the plugin directory", rejects: "syntax", grammars: ["js", "jsx", "ts", "tsx"] },
  prism: { id: "prism", host: "interpreter", command: "ruby",          floor: "1.0.0", remedy: "install Ruby 3.4 or newer, which ships prism 1.x, or, on Ruby 2.7 to 3.3, run gem install prism, and put ruby on PATH", rejects: "syntax", grammars: ["rb"] },
  "tree-sitter": { id: "tree-sitter", host: "node", module: "web-tree-sitter", remedy: "node bin/anatomiya.mjs setup in the plugin directory", rejects: "grammar", grammars: null },
  lexical: { id: "lexical", host: "plugin", version: "1", remedy: "reinstall this plugin, which holds the reader in its own directory", rejects: "text", grammars: null },
});

const STRIPPER = ENGINES.oxc.extras.find((e) => e.role === "stripper");

/**
 * The one sentence for a dialect stripper that is not installed.
 *
 * The scan summary and the check both print it, word for word, and copied
 * sentences in this repository have drifted before. The module is the
 * declaration's, so the sentence cannot name a dependency nothing loads.
 */
export const MISSING_STRIPPER = `${STRIPPER.module} is not installed, so a file written in Flow is rejected rather than read`;

const js = {
  id: "js",
  // The one declaration a source-shaped path falls back to when nothing claims
  // it, stated here so it is a decision rather than a dangling else.
  fallback: true,
  engine: "oxc",
  // What a test of this language may be written in. Finer than the engine,
  // which hosts a family only until it hosts two.
  family: "js",
  embedded: null,
  markup: null,
  exts: ["ts", "mts", "cts", "js", "mjs", "cjs"],
  filenames: [],
  scratchExt: "ts",
  // The grammar follows the file's real extension, never the language: JSX is
  // legal in a `.js` file, and `<string>x` is legal in `.ts` and not in `.tsx`.
  grammars: { byExtension: { ts: "ts", mts: "ts", cts: "ts" }, default: "tsx" },
  // Flow lives in the untyped half of the family: a rejected `.ts` file is
  // broken rather than written in a dialect, and blanking it would hide the error.
  dialect: { exts: ["js", "mjs", "cjs"] },
  // Only these ever run under Node's own CommonJS function wrapper, which is
  // what makes a top-level `return` legal there. `.mjs` is always ESM by
  // Node's own rule regardless of package.json, and TypeScript rejects a
  // top-level `return` as source before any module format is chosen, so
  // neither carries the dialect a rejected file here might really be.
  commonjs: { exts: ["js", "cjs"] },
  // The half of the family that can carry a type annotation at all. A `.js`
  // file parses under the tsx grammar here, so nothing downstream can tell the
  // two apart, and a row whose whole question is the annotation would count a
  // confident zero on every plain JavaScript file.
  typed: { exts: ["ts", "mts", "cts"] },
  directives: null,
  placeTests: null,
  rootPackage: false,
  reaches: null,
  declaresPackage: false,
  capabilities: { semantic: true, importGraph: true },
  positions: { offsets: "utf16", lines: false },
};

const jsx = {
  id: "jsx",
  fallback: false,
  engine: "oxc",
  family: "js",
  embedded: null,
  markup: null,
  exts: ["tsx", "jsx"],
  filenames: [],
  scratchExt: "tsx",
  grammars: { byExtension: {}, default: "tsx" },
  dialect: { exts: ["jsx"] },
  // Raw JSX cannot run under Node at all without a transform first, so it is
  // never the CommonJS wrapper's own dialect.
  commonjs: null,
  typed: { exts: ["tsx"] },
  directives: null,
  placeTests: null,
  rootPackage: false,
  reaches: null,
  declaresPackage: false,
  capabilities: { semantic: true, importGraph: true },
  positions: { offsets: "utf16", lines: false },
};

// A component file: markup holding at most two script blocks, which are all
// that is read. `embedded` names whose rules find them. The grammar is the
// block's own `lang` and the type syntax is the tag's to say, so no extension
// routes either, and the checker is handed paths it could not open. `markup`
// is what the part nobody reads changes about the script, one of `MARKUP`:
// `export let` declares a prop a parent passes in, or the template mounts a
// function under its own name.
const component = (id, markup) => ({
  id,
  fallback: false,
  engine: "oxc",
  family: "js",
  embedded: id,
  markup,
  exts: [id],
  filenames: [],
  scratchExt: id,
  grammars: { byExtension: {}, default: "tsx" },
  dialect: null,
  commonjs: null,
  typed: null,
  directives: null,
  placeTests: null,
  rootPackage: false,
  reaches: null,
  declaresPackage: false,
  capabilities: { semantic: false, importGraph: true },
  positions: { offsets: "utf16", lines: false },
});

const MARKUP = ["propsByExportLet", "mountsByName"];
const vue = component("vue", "mountsByName");
const svelte = component("svelte", "propsByExportLet");

const ruby = {
  id: "ruby",
  fallback: false,
  engine: "prism",
  family: "ruby",
  embedded: null,
  markup: null,
  exts: ["rb", "rake", "gemspec", "jbuilder"],
  // Ruby whose filename does not carry the language, matched whole so a
  // Gemfile.lock is not a Gemfile. `.rbi` is deliberately absent: a Sorbet
  // signature describes types rather than anything anyone wrote.
  filenames: ["Rakefile", "Gemfile", "config.ru"],
  scratchExt: "rb",
  grammars: { byExtension: {}, default: "rb" },
  dialect: null,
  commonjs: null,
  typed: null,
  directives: null,
  placeTests: null,
  rootPackage: false,
  reaches: null,
  declaresPackage: false,
  capabilities: { semantic: false, importGraph: false },
  positions: { offsets: null, lines: true },
};

// A language tree-sitter reads whole, through the one grammar file named after
// its id. The family is its own: a Go test is no test of a Python file.
// `reaches` is which families' files a reference in this language may name,
// its own where null (Kotlin and Java call each other's classes by import), and
// `declaresPackage` whether a file declares the package an import names whole,
// so a file matched by its path is checked against what it declares (H58).
const grammar = (id, exts) => ({
  id,
  fallback: false,
  engine: "tree-sitter",
  family: id,
  embedded: null,
  markup: null,
  exts,
  filenames: [],
  scratchExt: exts[0],
  grammars: { byExtension: {}, default: id },
  dialect: null,
  commonjs: null,
  typed: null,
  directives: null,
  placeTests: null,
  rootPackage: false,
  reaches: null,
  declaresPackage: false,
  capabilities: { semantic: false, importGraph: false },
  positions: { offsets: "utf16", lines: false },
});

// `.pyi` is deliberately absent, as `.rbi` is: a stub describes types rather
// than anything anyone wrote.
const python = grammar("python", ["py"]);
const php = { ...grammar("php", ["php"]), declaresPackage: true };
// The go tool builds every directory as one package and the module root as one like any other:
// gin holds 40 of its 98 files there and caddy 39.
const go = { ...grammar("go", ["go"]), rootPackage: true };
const java = { ...grammar("java", ["java"]), reaches: ["java", "kotlin"], declaresPackage: true };
// The grammar reads `#if` around whole statements and members only, so a file
// it rejects is read again with one branch of each conditional (`csharp-directives.mjs`).
const csharp = { ...grammar("csharp", ["cs"]), directives: { exts: ["cs"] } };
// cargo builds every file directly under a crate's `tests` as a test, whatever it holds, so the place alone names the runner.
// A crate is the directory holding the manifest or the source directory.
const rust = { ...grammar("rust", ["rs"]), placeTests: { dir: "tests", runner: "cargo test", manifest: "Cargo.toml", sources: "src" } };
const kotlin = { ...grammar("kotlin", ["kt", "kts"]), reaches: ["kotlin", "java"], declaresPackage: true };

/**
 * What each language read lexically writes a comment and a string with, and the
 * extensions it owns: `lexical-languages.json`, whose sources it names.
 */
const LEXICAL = JSON.parse(readFileSync(new URL("./lexical-languages.json", import.meta.url), "utf8"));

// Languages that call each other's definitions by name in one build, beside the family of their own.
/** Lua and the languages that compile to it, whose files are required from one another. */
export const LUA_FAMILY = Object.freeze(["lua", "teal", "moonscript", "yuescript", "fennel"]);
const LEXICAL_REACHES = {
  c: ["c", "cpp", "objectivec", "objectivecpp", "cuda"],
  cpp: ["cpp", "c", "cuda"],
  cuda: ["cuda", "cpp", "c"],
  arduino: ["arduino", "cpp", "c"],
  objectivec: ["objectivec", "c", "objectivecpp", "swift"],
  objectivecpp: ["objectivecpp", "objectivec", "cpp", "c", "swift"],
  swift: ["swift", "objectivec", "c"],
  scala: ["scala", "java", "kotlin"],
  groovy: ["groovy", "java", "kotlin"],
  verilog: ["verilog", "systemverilog"],
  systemverilog: ["systemverilog", "verilog"],
  fortranfree: ["fortranfree", "fortranfixed"],
  fortranfixed: ["fortranfixed", "fortranfree"],
  // What compiles to Lua is called from Lua, and calls it.
  ...Object.fromEntries(LUA_FAMILY.map((id) => [id, [id, ...LUA_FAMILY.filter((other) => other !== id)]])),
};

// The ones whose files each declare a package, as those of the Java and Kotlin they call do.
const LEXICAL_PACKAGES = ["groovy", "scala"];

// A language with no parser here: read as text by its own comment and string marks (B84).
const lexical = ({ id, exts, filenames = [] }) => ({
  ...grammar(id, exts),
  engine: "lexical",
  filenames,
  reaches: LEXICAL_REACHES[id] ?? null,
  declaresPackage: LEXICAL_PACKAGES.includes(id),
});

const freeze = (decl) => {
  Object.freeze(decl.exts);
  Object.freeze(decl.filenames);
  Object.freeze(decl.grammars.byExtension);
  Object.freeze(decl.grammars);
  if (decl.dialect) {
    Object.freeze(decl.dialect.exts);
    Object.freeze(decl.dialect);
  }
  if (decl.commonjs) {
    Object.freeze(decl.commonjs.exts);
    Object.freeze(decl.commonjs);
  }
  if (decl.typed) {
    Object.freeze(decl.typed.exts);
    Object.freeze(decl.typed);
  }
  if (decl.directives) {
    Object.freeze(decl.directives.exts);
    Object.freeze(decl.directives);
  }
  if (decl.placeTests) Object.freeze(decl.placeTests);
  if (decl.reaches) Object.freeze(decl.reaches);
  Object.freeze(decl.capabilities);
  Object.freeze(decl.positions);
  return Object.freeze(decl);
};

/** The script extractors there are, which is what `embedded` may name. `script-blocks.mjs` holds its scanners to this list at import. */
export const EXTRACTORS = Object.freeze(["vue", "svelte"]);

export const LANGUAGES = Object.freeze([js, jsx, vue, svelte, ruby, python, php, go, java, csharp, rust, kotlin, ...LEXICAL.languages.map(lexical)].map(freeze));

const BY_ID = new Map(LANGUAGES.map((l) => [l.id, l]));
const EXT_TO_ID = new Map(LANGUAGES.flatMap((l) => l.exts.map((e) => [e, l.id])));
const FILENAME_TO_ID = new Map(LANGUAGES.flatMap((l) => l.filenames.map((n) => [n, l.id])));
// Null with none declared, which `assertRegistry` refuses below in its own words.
const FALLBACK = LANGUAGES.find((l) => l.fallback)?.id ?? null;

/** The declaration behind an id. An unknown id past the corpus is a bug, so it throws by name. */
export function declOf(id) {
  const decl = BY_ID.get(id);
  if (!decl) throw new Error(`no language declaration for ${id}`);
  return decl;
}

/** The engine a language routes to. A name, never an import: the child reads this too. */
export function engineOf(id) {
  return declOf(id).engine;
}

const LEXICAL_FACTS = new Map(LEXICAL.languages.map((facts) => [facts.id, facts]));

/** The comment and string marks of a language read lexically. An id the engine does not host is a bug, so it throws by name. */
export function lexicalFactsOf(id) {
  const facts = LEXICAL_FACTS.get(id);
  if (!facts) throw new Error(`no lexical facts for ${id}`);
  return facts;
}

/** The family a language belongs to: what a test of it may be written in. */
export const familyOf = (id) => declOf(id).family;

/** Whose rules find a language's script blocks, or null where the file is the script. */
export const embeddedIn = (id) => declOf(id).embedded;

/** Whether a language is a component, markup holding script blocks, which no runner collects and no row reads whole. */
export const isComponent = (id) => Boolean(id) && embeddedIn(id) !== null;

/** The families a reference in this language may reach: its own, or the ones its declaration names (H58). */
export const reachesOf = (id) => declOf(id).reaches ?? [declOf(id).family];

/** Whether a file of this language declares the package an import names whole, so a path match is held to it (H58). */
export const declaresPackage = (id) => declOf(id).declaresPackage;

/**
 * The directory a language's tool collects every file of as a test, what that tool is called, and the manifest and source
 * directory that mark the directory holding it, or null where no tool collects by place.
 */
export const placeTestsOf = (id) => declOf(id).placeTests;

const ROOT_PACKAGES = new Set(LANGUAGES.filter((l) => l.rootPackage).map((l) => l.id));

/** Whether a language's build makes a directory a package and the repository root one like any other. */
export const rootIsPackage = (id) => ROOT_PACKAGES.has(id);

/** The ids of the languages one engine hosts, in the registry's order. */
export const hostedBy = (engineId) => LANGUAGES.filter((l) => l.engine === engineId).map((l) => l.id);

/**
 * Refuse a table keyed by language that has no entry for an id in `required`,
 * or holds a key outside `allowed`.
 *
 * Called where each such table loads. A missing entry otherwise throws a
 * TypeError on the first file of that language, in the middle of a scan, or
 * answers with another language's rule and says nothing.
 */
export function assertKeyed(name, table, required, allowed = required) {
  for (const id of required) if (!Object.hasOwn(table, id)) throw new Error(`${name} has no entry for ${id}`);
  for (const id of Object.keys(table)) if (!allowed.includes(id)) throw new Error(`${name} holds ${id}, which nothing asks it about`);
}

/** A set of language ids, held to `allowed` where it loads as `assertKeyed` holds a table: a misspelled one turned its rule off and said nothing. */
export function idSet(name, ids, allowed = hostedBy("lexical")) {
  const set = new Set(ids);
  assertKeyed(name, Object.fromEntries(ids.map((id) => [id, true])), [], allowed);
  return set;
}

/** Whether no parser here reads this language, so its files are read as text (B84). */
export const readAsText = (lang) => engineOf(lang) === ENGINES.lexical.id;

export const EXT_BY_LANG = Object.freeze(Object.fromEntries(LANGUAGES.map((l) => [l.id, l.exts])));

// Two readers of "the extension", deliberately: this one takes the whole
// path's last dot, which is what the old anchored regexes read for the grammar
// and dialect questions, while `language` reads the basename so a bare
// filename can win. The answers differ only on names neither question is
// asked about, and the split is stated here so it stays a decision.
const extIn = (path) => {
  const dot = path.lastIndexOf(".");
  return dot >= 0 ? path.slice(dot + 1) : "";
};

/** The language a path is counted under: whole filename first, then extension, then the fallback. */
export function language(path) {
  const base = path.slice(path.lastIndexOf("/") + 1);
  // The whole name first: `Makefile.frag` is a makefile, whatever else writes `.frag`.
  const byName = FILENAME_TO_ID.get(base);
  if (byName) return byName;
  // At zero the whole basename is the extension, and it still owns the file:
  // a tracked `.rb` was Ruby under the old anchored regex, and `isSource`
  // admits it through the same table, so refusing it here split one registry
  // into two answers and moved the file to the fallback engine.
  const dot = base.lastIndexOf(".");
  return (dot >= 0 ? EXT_TO_ID.get(base.slice(dot + 1)) : undefined) ?? FALLBACK;
}

/** The grammar the engine is asked for, decided by the file's real extension (B14). */
export function grammarFor(id, rel) {
  const decl = declOf(id);
  const ext = extIn(rel);
  const grammar = decl.grammars.byExtension[ext];
  // An ambient declaration needs its own grammar: plain TS rejects a bare
  // `export const x: string;` that only a `.d.ts` file is allowed to write.
  if (grammar && rel.endsWith(`.d.${ext}`)) return `d.${ext}`;
  return grammar ?? decl.grammars.default;
}

/** A declared capability, read where a caller would otherwise spell a language name. */
export const langHas = (id, capability) => declOf(id).capabilities[capability] === true;

const FLOW_EXT = LANGUAGES.filter((l) => l.dialect).flatMap((l) => l.dialect.exts);
const MAY_HOLD_FLOW = new RegExp(`\\.(${FLOW_EXT.join("|")})$`);

/**
 * Whether a rejected file is worth handing to the Flow stripper.
 *
 * A question about the path alone, derived from the declarations' dialect
 * lists: Flow lives in files by extension, and a `.jsx` rel handed in under
 * the `js` id is still a file the retry exists for.
 */
export const mayHoldFlow = (path) => MAY_HOLD_FLOW.test(path);

const COMMONJS_EXT = LANGUAGES.filter((l) => l.commonjs).flatMap((l) => l.commonjs.exts);
const MAY_BE_COMMONJS = new RegExp(`\\.(${COMMONJS_EXT.join("|")})$`);

/**
 * Whether a rejected file might really be running under Node's own CommonJS
 * wrapper rather than holding broken code, derived the same way `mayHoldFlow`
 * is: from the declarations' own `commonjs` lists, so the retry cannot drift
 * from the extensions the registry says the dialect applies to.
 */
export const mayBeCommonJS = (path) => MAY_BE_COMMONJS.test(path);

const DIRECTIVE_EXT = LANGUAGES.filter((l) => l.directives).flatMap((l) => l.directives.exts);
const MAY_HOLD_DIRECTIVES = new RegExp(`\\.(${DIRECTIVE_EXT.join("|")})$`);

/**
 * Whether a file its grammar rejected is worth reading again with one branch
 * of each conditional, derived from the declarations' own `directives` lists
 * the way `mayHoldFlow` is.
 */
export const mayHoldDirectives = (path) => MAY_HOLD_DIRECTIVES.test(path);

/** Whether `export let` at the top of this file declares a prop a parent passes in, where a module's is an export. */
export const exportLetIsProp = (path) => declOf(language(path)).markup === "propsByExportLet";

/** Whether a capitalised function in this file is a component its template mounts under that name. */
export const templateMountsByName = (path) => declOf(language(path)).markup === "mountsByName";

const TYPED_EXT = LANGUAGES.filter((l) => l.typed).flatMap((l) => l.typed.exts);
const CARRIES_TYPES = new RegExp(`\\.(${TYPED_EXT.join("|")})$`);

/**
 * Whether this file can carry a type annotation at all: its extension says so,
 * or its own tree already does.
 *
 * `export function f(): number` is a SyntaxError under Node, so a row whose
 * whole question is the annotation has nothing to ask a `.js` file. The
 * extensions come from the declarations' own `typed` lists, the way
 * `mayHoldFlow` and `mayBeCommonJS` are derived.
 *
 * The extension alone is a proxy and it is wrong on Flow. A `.js` file marked
 * `// @flow` declares return types the way a `.ts` file does, and it is parsed
 * here under the same grammar, so a row whose question is the annotation has to
 * ask it there. Measured: on react the extension rule alone took
 * `explicit_return_type` from 73 area slots to 18, and one 36-file directory
 * that is 100% Flow lost a claim it held at 68 of 69.
 */
export const holdsTypeSyntax = (path, facets = null) =>
  CARRIES_TYPES.test(path) || facets?.typed === true;

/**
 * The languages a file's rows are chosen for: its own, and `jsx` as well where
 * a `js` file's tree holds JSX.
 *
 * The same trade as `holdsTypeSyntax`, the other way round: the extension is
 * the proxy and the tree is the fact. JSX is legal in a `.js` file and the
 * grammar already reads it there, so the scan labelled such a file "(JSX)"
 * and no JSX row ever ran on it. CRA-era apps, React Native and many Next.js
 * projects keep every component in `.js`, and their maps stated none of the
 * five JSX conventions while the check enforced none. A `.js` file holding no
 * JSX stays out, which is what keeps the `.ts`-and-helpers dilution the JSX
 * rows declare `jsx` alone for out of their denominator. No facets is the
 * path's answer, the way it is for type syntax.
 */
export const spokenIn = (lang, facets = null) =>
  lang === "js" && facets?.jsx === true ? ["js", "jsx"] : [lang];

/**
 * A wrong declaration fails at import, never mid-scan. Each rule closes a way
 * a registry entry could silently mis-route files: two owners for one
 * extension, a scratch name another language claims, a grammar or dialect
 * route for an extension the declaration does not own.
 */
export function assertRegistry(langs) {
  const ids = new Set();
  const extOwner = new Map();
  const nameOwner = new Map();
  let fallbacks = 0;
  // Once and not per declaration: there are hundreds of them, and the notice loads this module for each new file and
  // the reuse check at every stop.
  const families = new Set(langs.map((l) => l.family));
  const hosted = new Map(Object.keys(ENGINES).map((id) => [id, langs.filter((l) => l.engine === id).map((l) => l.id)]));

  for (const decl of langs) {
    if (ids.has(decl.id)) throw new Error(`two declarations name ${decl.id}`);
    ids.add(decl.id);
    if (decl.fallback) fallbacks++;
    if (!ENGINES[decl.engine]) {
      throw new Error(`${decl.id} names no declared engine: ${decl.engine}`);
    }
    if (typeof decl.family !== "string" || !decl.family) throw new Error(`${decl.id} names no family`);
    if (decl.embedded !== null && !EXTRACTORS.includes(decl.embedded)) {
      throw new Error(`${decl.id} names no script extractor: ${decl.embedded}`);
    }
    if (decl.embedded && decl.engine !== ENGINES.oxc.id) {
      throw new Error(`${decl.id} embeds its script, which only oxc reads, and routes to ${decl.engine}`);
    }
    if (decl.embedded && !decl.markup) throw new Error(`${decl.id} embeds its script and does not say what its markup changes`);
    if (!decl.embedded && decl.markup !== null) throw new Error(`${decl.id} has no markup to change its script`);
    if (decl.embedded && !MARKUP.includes(decl.markup)) {
      throw new Error(`${decl.id} says its markup changes its script by ${decl.markup}, which is none of ${MARKUP.join(", ")}`);
    }
    const caps = Object.keys(decl.capabilities).sort().join(",");
    if (caps !== "importGraph,semantic") {
      throw new Error(`${decl.id} declares capabilities off the closed pair: ${caps}`);
    }
    for (const [name, has] of Object.entries(decl.capabilities)) {
      // Anything but `true` reads as no, so `"yes"` would switch a capability off and say nothing.
      if (typeof has !== "boolean") throw new Error(`${decl.id} declares the capability ${name} as ${JSON.stringify(has)}, which is no boolean`);
    }
    if (decl.embedded && decl.capabilities.semantic) {
      throw new Error(`${decl.id} embeds its script, which the checker cannot open, and declares itself semantic`);
    }
    // A name the engine does not read rejects every file routed to it, as a syntax error in each.
    const reads = ENGINES[decl.engine].grammars ?? hosted.get(decl.engine);
    for (const named of [decl.grammars.default, ...Object.values(decl.grammars.byExtension)]) {
      if (!reads.includes(named)) throw new Error(`${decl.id} names a grammar ${decl.engine} does not read: ${named}`);
    }
    for (const ext of decl.exts) {
      if (extOwner.has(ext)) throw new Error(`.${ext} is declared by ${extOwner.get(ext)} and ${decl.id}`);
      extOwner.set(ext, decl.id);
    }
    for (const name of decl.filenames) {
      if (nameOwner.has(name)) throw new Error(`${name} is declared by ${nameOwner.get(name)} and ${decl.id}`);
      nameOwner.set(name, decl.id);
    }
    for (const ext of Object.keys(decl.grammars.byExtension)) {
      if (!decl.exts.includes(ext)) throw new Error(`${decl.id} routes a grammar for .${ext}, which it does not own`);
    }
    if (decl.dialect) {
      for (const ext of decl.dialect.exts) {
        if (!decl.exts.includes(ext)) throw new Error(`${decl.id} retries a dialect for .${ext}, which it does not own`);
      }
    }
    if (decl.typed) {
      for (const ext of decl.typed.exts) {
        if (!decl.exts.includes(ext)) {
          throw new Error(`${decl.id} declares type syntax for .${ext}, which it does not own`);
        }
      }
    }
    if (decl.commonjs) {
      for (const ext of decl.commonjs.exts) {
        if (!decl.exts.includes(ext)) throw new Error(`${decl.id} retries a commonjs wrapper for .${ext}, which it does not own`);
      }
    }
    if (decl.directives) {
      if (decl.engine !== ENGINES["tree-sitter"].id) {
        throw new Error(`${decl.id} retries directives, which only tree-sitter does, and routes to ${decl.engine}`);
      }
      for (const ext of decl.directives.exts) {
        if (!decl.exts.includes(ext)) throw new Error(`${decl.id} retries directives for .${ext}, which it does not own`);
      }
    }
    if (decl.placeTests === undefined) throw new Error(`${decl.id} does not say whether a tool collects its tests by place`);
    if (decl.placeTests !== null) {
      for (const [key, what] of [["dir", "directory"], ["runner", "runner"], ["manifest", "manifest"], ["sources", "source directory"]]) {
        if (typeof decl.placeTests[key] !== "string" || !decl.placeTests[key]) throw new Error(`${decl.id} collects tests by place and names no ${what}`);
      }
    }
    // Anything but `true` reads as no, so `"yes"` would leave a root package in no area and say nothing.
    if (typeof decl.rootPackage !== "boolean") throw new Error(`${decl.id} does not say whether the repository root is a package of its own`);
    if (typeof decl.declaresPackage !== "boolean") throw new Error(`${decl.id} does not say whether its files declare the package an import names`);
    if (decl.reaches !== null) {
      if (!Array.isArray(decl.reaches) || decl.reaches.length === 0 || decl.reaches.some((f) => !families.has(f))) {
        throw new Error(`${decl.id} reaches ${JSON.stringify(decl.reaches)}, which names a family no declaration has`);
      }
    }
    if (decl.positions.offsets !== "utf16" && decl.positions.offsets !== null) {
      throw new Error(`${decl.id} declares offsets ${JSON.stringify(decl.positions.offsets)}, which no reader understands`);
    }
    if (typeof decl.positions.lines !== "boolean") {
      throw new Error(`${decl.id} declares no lines fact: say whether its nodes carry one`);
    }
  }

  if (fallbacks !== 1) throw new Error(`${fallbacks} declarations claim the fallback; exactly one may`);
  for (const decl of langs) {
    const back = language(`x.${decl.scratchExt}`);
    if (back !== decl.id) throw new Error(`${decl.id}'s scratch extension .${decl.scratchExt} routes to ${back}`);
  }
}

assertKeyed("LEXICAL_REACHES", LEXICAL_REACHES, [], hostedBy("lexical"));
idSet("LEXICAL_PACKAGES", LEXICAL_PACKAGES);
/** Where a name is the same name in any case, so `net_pay` calls the function declared `NET_PAY`. */
export const CASELESS = idSet("CASELESS", ["ada", "apex", "cmake", "fortranfixed", "fortranfree", "pascal", "plpgsql", "plsql", "powershell", "sql", "visualbasicnet"]);
/** A name as its language compares it. */
export const keyOf = (name, lang) => (CASELESS.has(lang) ? name.toLowerCase() : name);
assertRegistry(LANGUAGES);

// The formats a bundler or a runtime is handed by their full name. A closed
// list rather than "any dotted suffix", because a dotted suffix is just as
// often part of a source file's stem: Angular and NestJS name every file
// `user.service.ts` or `app.module.ts`, and `*.types.ts` and `*.config.ts` are
// everywhere. Read as an asset, `./user.service` left the row, and a directory
// writing 40 of its 120 relative imports with `.js` stated the claim at 40 of
// 40 while the check never flagged the `.js` node16 and nodenext require.
// Shared by every row that has to tell a source import from an asset one
// (`import_extension`, and the capability rows' wrapper bindings), so the two
// cannot drift apart again. The second line is formats a loader plugin hands
// over whole (documents, templates, message catalogues, 3D models, shaders,
// schemas): each read as a source import missing its `.js`, so a directory
// importing `./manual.pdf` beside `./a.js` was told it broke its own rule.
export const ASSET_IMPORT = new RegExp(
  "\\.(css|scss|sass|less|styl|pcss|svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|wav|ogg|json[5c]?|ya?ml|toml|csv|txt|xml|html|mdx?|vue|svelte|astro|graphql|gql|wasm|node|glsl|wgsl" +
    "|pdf|webmanifest|hbs|ejs|po|properties|glb|gltf|sql|frag|vert|mov|proto)$",
  "i"
);
