/**
 * Every spelling of "how a test file is named", in one place.
 *
 * Four modules each carried their own: the roster's basename regexes, the
 * namesake suffix list, minitest's path rule, and the runner labels. All of
 * them are suffix-shaped, so a fifth spelling meant four edits with nothing
 * failing at three, and a prefix convention was not expressible anywhere. The
 * spellings deliberately differ per question, is-test against namesake against
 * mirror-tree, and sitting side by side is what makes each difference a stated
 * fact rather than a scattered surprise; `test/test-shape.test.mjs` pins them.
 *
 * It imports the registry and the path slices, two leaves, and nothing else,
 * because `facets.mjs` reads it and the parser child reads the facets.
 */
import { assertKeyed, familyOf, hostedBy, idSet, isComponent, langHas, LUA_FAMILY, reachesOf } from "./langs.mjs";
import { baseOf, dirOf, stemOf } from "./paths.mjs";

// `_spec.rb` and `_test.rb` are how Ruby spells the same thing the dotted forms
// spell, and the hyphen is how Ember spells it: discourse writes 4,000 tests as
// `login-test.js` and no other signal in them says so. Only Cypress's `.cy.` is
// dotted-only, because `-cy.` is the tail of an ordinary word.
// Two expressions rather than one alternation, because only the Ruby form is
// anchored and a `$` that binds one branch of three reads as if it bound all.
//
// The closed list is every kind of test a repository spells as a dotted segment
// of its own across 60 repositories, 226 files of webpack's jest `testMatch` and
// vscode's suites. A wider shape takes `eslint.config.vitest.js`, a config.
export const TEST_NAME = /[.-](?:test|spec)\.|\.cy\.|\.(?:unit|basic|long|spec|s)test\.|\.(?:integration|release)Test\./;
export const RUBY_TEST_NAME = /_(?:spec|test)\.rb$/;

// The `_test` half of the Ruby form alone, over the whole path: minitest's own
// convention, read where a base class has not already answered the question.
export const MINITEST_NAME = /(^|\/)[^/]*_test\.rb$/;

// The five ways a test file spells the name of the file it covers. No hyphen
// form, deliberately: `login-test.js` is a test by the regex above, and whether
// it should also answer `login.js` as a namesake is a corpus question.
export const NAMESAKE_SUFFIXES = ["_spec", "_test", ".test", ".spec", ".cy"];

/**
 * How much of a directory has to agree before a second spelling for the name a
 * test covers is one, and the floor below which no share is evidence.
 *
 * Two readings ask it, the roster's namesake count and the file-to-file
 * obligation, and they must not drift: one is what an area's `kinds` line
 * prints and the other is the claim under it, about the same files. Each takes
 * the share over the population it has, the obligation over the producers under
 * one companion root and the roster over the test files in one directory, so
 * the bar is one number and not one denominator.
 *
 * Measured over the 35-repository corpus, per companion root. Five spellings
 * clear the floor of three: openfoodnetwork's `_rake_spec` at 5 of 15 and
 * a measured Rails API's `_model_spec` at 52 of 166, both real, and three
 * readings of openproject's `_integration_spec`, the largest 28 of 479. A fifth
 * admits the two and the nearest thing it refuses sits under a sixteenth, and
 * that one is a different file's spec caught by its own name, `user.rb` beside
 * `user_membership_spec.rb`.
 */
export const LEARNED_SUFFIX_SHARE = 0.2;
export const LEARNED_SUFFIX_FLOOR = 3;

/**
 * Where a learned spelling may begin: at a separator, never inside a name.
 *
 * `m0.rb` beside `m0book_spec.rb` is not `m0`'s spec written with a `book_spec`
 * spelling, it is `m0book`'s. Every second spelling the corpus actually holds
 * starts at one of these, `_model_spec`, `.unittest`, `-test`, and on a small
 * root the floor and the share coincide, so the noise gate alone cannot tell
 * the two apart.
 */
export const startsAtSeparator = (extra) => /^[._-]/.test(extra);

/**
 * The one directory name that is a claim about the file rather than about where
 * a repository keeps things. Whole segments, or `src/latest` is one.
 *
 * Nearly everything put in a `__tests__` is a test, and every module there is
 * counted as one: 20 of the 73 files vitepress keeps under the name hold no
 * case, its e2e site's configs, data loaders and helpers, and 3 of
 * element-plus's 167. A `spec` or `cypress` tree holds the factories, fixtures,
 * page objects and support code beside its specs, and charging those to the
 * runner is the roster's own denominator going wrong: `136 test files under
 * spec/factories` on a measured Rails API, `spec/support: 22 test files` on
 * rubocop, 1,979 fixture modules under webpack's `test/cases`.
 */
export const TEST_DIRS = new Set(["__tests__"]);

/**
 * The top-level directories a mirror is looked for under.
 *
 * Read for the mirror and nothing else. Sitting in one of them is not what
 * makes a file a test, or every factory and page object filed beside the specs
 * is charged to the runner.
 */
export const TEST_ROOTS = new Set(["test", "tests", "spec"]);

/**
 * The top-level directory names that make everything under them part of the
 * test tree, whether or not each file parses as a test.
 *
 * `TEST_ROOTS` plus the three a repository puts end-to-end specs in. Sitting in
 * one of them is still not what makes a file a test.
 */
export const TEST_TREES = new Set([...TEST_ROOTS, "cypress", "e2e", "__tests__"]);

/**
 * The seven directory names that say which half of a split a path is on rather
 * than what sits in it. Dropping them leaves the shape the two halves share:
 * `budgets/app/models` and `modules/budgets/spec/models` both come down to
 * `budgets/models`.
 *
 * A closed list of tree words, not a rule about test directories: `support` is
 * left in place, so `spec/support/user.rb` still answers no `app/models/user.rb`.
 */
export const TREE = new Set(["app", "lib", "src", "spec", "test", "tests", "__tests__"]);

// The two runners a reader spells differently from the module a spec imports.
// Everything else prints as the closed table in `facets.mjs` named it.
export const RUNNER_LABELS = { cypress: "Cypress", rspec: "RSpec" };

// The runner nothing named. "4 test files specs" is not a phrase, so this one
// carries its own noun and never the word specs.
export const UNNAMED_RUNNER = "test files";

// Maven's failsafe suffix is capitals alone, so the word before it has to end
// in lower case for it to be a suffix at all: `FooIT`, never `EXIT`.
const JVM_NAMES = { camel: ["Tests", "Test", "IT"] };

/**
 * How each language tree-sitter reads names a test file, and what the name
 * says it covers. One entry per family and read inside it only: a Go test is
 * no test of a Python file that shares its stem.
 *
 * Measured over three repositories per language. `alone` is a name the
 * language's own tool collects by. Go builds a `_test.go` file under `go test`
 * and nowhere else: 578 files, 567 holding a case and the other 11 helpers no
 * build ships. pytest collects `test_*.py`: 1,180 files, 1,168 holding a case.
 * `_test.py` is the other half of pytest's default and no measured repository
 * writes one, so it is here on pytest's word.
 *
 * A CamelCase suffix is a word a producer wears in earnest, junit's own
 * `RepeatedTest.java` and Laravel's `UnitTest.php` among them, so it names a
 * test only under a test tree, the way `_spec.rb` does: of 3,691 files so
 * named, 17 sit outside every test tree and 9 of those are no test. `Spec` is
 * absent: two files in the 21 repositories end in it and neither is a test.
 * `TestCase` is what a base class is called, 69 files and 24 with no case.
 *
 * Rust has no name. cargo collects by place by default, a file directly in a
 * crate's `tests`, and a file's own unit tests sit inside it.
 */
export const FAMILY_TEST_NAMES = {
  python: { prefixes: ["test_"], suffixes: ["_test"], alone: true },
  php: { camel: ["Test"] },
  go: { suffixes: ["_test"], alone: true },
  java: JVM_NAMES,
  csharp: { camel: ["Tests", "Test"] },
  rust: {},
  kotlin: JVM_NAMES,
};

// What a language read lexically calls a test where nothing below says otherwise. Each is a word a producer wears
// too, so it names a test only under a test tree.
const ANY_NAMES = {
  prefixes: ["test_", "test-"],
  suffixes: ["_test", "_tests", "_spec", "-test", "-tests", "-spec"],
  camel: ["Tests", "Test"],
};
// JavaScript's own spelling, which the languages beside it and zsh's tests take up. Not everyone's: `seed.test.sql` is what a test loads.
const DOTTED_NAMES = { ...ANY_NAMES, suffixes: [".test", ".spec", ...ANY_NAMES.suffixes] };
// Quick, Kiwi and Specta call a file of cases a spec.
const SPEC_NAMES = { ...ANY_NAMES, camel: ["Spec", ...ANY_NAMES.camel] };
// A testbench is a module that drives another, wherever it is kept, and nothing else is so named.
const BENCH_NAMES = { ...ANY_NAMES, prefixes: ["tb_", ...ANY_NAMES.prefixes], suffixes: ["_tb", ...ANY_NAMES.suffixes], alone: /^tb_|_tb$/ };

// mini.test and luaunit collect `test_*.lua`, a name plenary ships a module of its own under. busted runs a MoonScript spec beside a Lua one.
const LUA_NAMES = { suffixes: ["_spec", "_test"], prefixes: ["test_"], alone: /_(?:spec|test)$/ };

// Where the language's own tool collects by the name, or its libraries agree on one.
const LEXICAL_TEST_NAMES = {
  dart: { suffixes: ["_test"], alone: true },
  // ExUnit collects a script. Phoenix ships the module its users' tests are written with as `conn_test.ex`.
  elixir: { suffixes: ["_test"], alone: true, collects: /\.exs$/ },
  erlang: { suffixes: ["_SUITE", "_tests"], alone: true },
  lua: LUA_NAMES,
  teal: LUA_NAMES,
  moonscript: LUA_NAMES,
  yuescript: LUA_NAMES,
  luau: { ...DOTTED_NAMES, alone: /[._](?:spec|test)$/ },
  coffeescript: DOTTED_NAMES,
  arkts: DOTTED_NAMES,
  glimmerjs: DOTTED_NAMES,
  glimmerts: DOTTED_NAMES,
  shell: DOTTED_NAMES,
  clojure: { suffixes: ["_test"], alone: true },
  powershell: { suffixes: [".Tests", ".tests"], alone: true },
  solidity: { suffixes: [".t"], camel: ["Test"], alone: true },
  scala: { camel: ["Specification", "Suite", "Spec", "Tests", "Test"] },
  haskell: { camel: ["Spec", "Tests", "Test"] },
  purescript: { camel: ["Spec", "Tests", "Test"] },
  groovy: { camel: ["Spec", "Specification", "Tests", "Test"] },
  // Qt's own tests are `tst_parser.cpp`.
  cpp: { ...ANY_NAMES, prefixes: ["tst_", "Test", ...ANY_NAMES.prefixes], suffixes: ["_unittest", "_unittests", ...ANY_NAMES.suffixes] },
  swift: SPEC_NAMES,
  objectivec: SPEC_NAMES,
  objectivecpp: SPEC_NAMES,
  // nimble runs each file in `tests` whose name starts so.
  nim: { ...ANY_NAMES, prefixes: [...ANY_NAMES.prefixes, "t"] },
  // Salesforce keeps every class in one directory, and OPA a policy's tests beside it.
  apex: { suffixes: ["_Test", "_Tests"], camel: ["Tests", "Test"], alone: true },
  rego: { suffixes: ["_test"], alone: true },
  vhdl: BENCH_NAMES,
  verilog: BENCH_NAMES,
  systemverilog: BENCH_NAMES,
};
const LEXICAL = hostedBy("lexical");
assertKeyed("LEXICAL_TEST_NAMES", LEXICAL_TEST_NAMES, [], LEXICAL);
for (const id of LEXICAL) FAMILY_TEST_NAMES[id] = LEXICAL_TEST_NAMES[id] ?? ANY_NAMES;

// An extension only a runner reads: every file wearing it is a test.
const TEST_EXTS = { perl: /\.t$/, raku: /\.rakutest$/, shell: /\.bats$/ };
assertKeyed("TEST_EXTS", TEST_EXTS, [], LEXICAL);

// Built together and tested from one another, and a `.h` never says which of them it is written in.
const C_FAMILY = [...idSet("C_FAMILY", ["c", "cpp", "objectivec", "objectivecpp"])];

/** The families whose files a test of this one can answer: its own, every one of C's, or every one that compiles to Lua. */
export const answersFor = (family) => [C_FAMILY, LUA_FAMILY].find((together) => together.includes(family)) ?? [family];

// Where a test is written in another language than what it tests, beside those that name the definitions they call.
// Cmdlets are C# tested from Pester, and Hardhat's contracts are tested from JavaScript.
const TESTED_FROM = { csharp: ["powershell", "fsharp"], solidity: ["js"] };
assertKeyed("TESTED_FROM", TESTED_FROM, [], [...hostedBy("tree-sitter"), ...LEXICAL]);

/**
 * Whether a test in this language can be about files of a family it is never matched to. Asked where either is read
 * as text: a Kotlin test of a Java class is none of its namesakes, and Java's count stays what it was.
 */
export const testsUnmatched = (lang, family) =>
  (LEXICAL.includes(lang) || LEXICAL.includes(family)) &&
  !answersFor(familyOf(lang)).includes(family) &&
  (reachesOf(lang).includes(family) || TESTED_FROM[family]?.includes(familyOf(lang)) === true);

// Read, and never named by a test: a query or a schema, what a build or a deployment is told, and a grammar whose
// parser is generated. Thirty migrations read `0 of 30 have a namesake test` over the source that has them.
export const NAMED_BY_NO_TEST = idSet("NAMED_BY_NO_TEST", [
  ...["sql", "plsql", "plpgsql", "cypher", "edgeql", "prql", "aidl", "capnproto", "smithy", "thrift", "typespec", "webidl"],
  ...["dockerfile", "makefile", "cmake", "meson", "just", "bitbake", "linkerscript", "hcl", "bicep", "nix", "jsonnet", "dhall", "cue"],
  ...["antlr", "lex", "ragel", "yacc"],
]);

/** What a build is told in a language that also holds source: sbt's own is Scala, LuaRocks' is Lua. */
export const isBuildFile = (rel) => /\.(?:sbt|rockspec|nimble|gradle|gradle\.kts)$/.test(rel);

/** A file that declares what the one beside it defines. No runner collects one: `tests/test_util.h` is what the tests there include. */
export const isInterface = (rel) => /\.(?:h|hh|hpp|hxx|mli|fsi|ads|pxd)$/.test(rel);

// Every language tree-sitter reads, each a family of one: a family left out is read by the JavaScript rule.
assertKeyed("FAMILY_TEST_NAMES", FAMILY_TEST_NAMES, [...hostedBy("tree-sitter"), ...LEXICAL]);

// A suffix holding a lower-case letter starts a word with its own capital.
const endsAWord = (before, suffix) => before !== "" && (/\p{Ll}/u.test(suffix) || /[\p{Ll}\d]$/u.test(before));

// A prefix that is a word of its own ends before the next one's capital: `TestParser`, and not `Testing`.
const startsAWord = (prefix, rest) => !/^\p{Lu}.*\p{L}$/u.test(prefix) || /^\p{Lu}/u.test(rest);

/**
 * The stem a test file's name says it covers, or null where the name is not a
 * test's in this family: `FooTest` covers `Foo` in Java and nothing in Python.
 */
export function coveredStem(stem, family) {
  const names = FAMILY_TEST_NAMES[family];
  if (!names) return null;
  for (const prefix of names.prefixes ?? []) {
    if (stem.length > prefix.length && stem.startsWith(prefix) && startsAWord(prefix, stem.slice(prefix.length))) return stem.slice(prefix.length);
  }
  for (const suffix of names.suffixes ?? []) {
    if (stem.length > suffix.length && stem.endsWith(suffix)) return stem.slice(0, -suffix.length);
  }
  for (const suffix of names.camel ?? []) {
    if (stem.endsWith(suffix) && endsAWord(stem.slice(0, -suffix.length), suffix)) return stem.slice(0, -suffix.length);
  }
  return null;
}

// The names a build gives the test half where nothing below says otherwise.
const ANY_TREES = { test: /^(?:Tests?|[A-Za-z0-9]+Tests|unit_?tests?|testsuite)$/ };

// Google's C++ keeps `re2/testing` beside the code it tests.
const C_TREES = { test: new RegExp(`${ANY_TREES.test.source}|^testing$`) };

// A .NET test project carries the name of the project it covers and a dotted word more, `Serilog.Tests` beside `Serilog`.
const NET_PROJECT = /\.[A-Za-z]*Tests?$/;
const NET_TREES = { test: new RegExp(`${ANY_TREES.test.source}|${NET_PROJECT.source}`) };

// Xcode names a test target for the app, `AppTests` beside `App`, and SwiftPM keeps its own in `Tests`.
const XCODE_TREES = { test: /Tests?$/, source: /^Sources$/ };

// A Gradle source set, `commonTest` beside `commonMain` and the `testFixtures` its tests share, and the directory Maven and Gradle root a package at.
// What is under `src/main` ships, whatever its package is called: nextflow keeps three plugin specifications in `nextflow/plugin/spec` there.
const JVM_TREES = { test: /^(?:[a-z][A-Za-z]*Test|testFixtures)$/, source: /^[a-z][A-Za-z]*Main$/, packagesUnder: new Set(["java", "kotlin"]), ships: /(?:^|\/)src\/main(?:\/.*)?$/ };

/**
 * What a family calls the two halves of its own split, beside the names every
 * family shares. `test` marks the test half and `source` the other; a whole
 * segment either matches drops out of a mirror, and a suffix is cut off it.
 * `packagesUnder` names the directory a package path starts below: what
 * follows `src/main/java` is the same on both halves and in every module, so
 * a mirror compares that and nothing above it. `ships` marks the directory
 * under which no name makes a test tree.
 *
 * Measured. okhttp and kotlinx.serialization keep 500 files under a
 * `<set>Test` directory, 402 of them holding cases. All 22 .NET test projects in three repositories are named for
 * the project they cover with a dotted word ending in `Tests`, `Serilog.Tests`
 * beside `Serilog`, and Autofac names its own in the singular, `Autofac.Test`:
 * read with the plural alone, 61 of its files with a test of their name read
 * as having none. composer files its tests under the `Test` namespace its
 * classes declare, `tests/Composer/Test/Util` for `src/Composer/Util`, and
 * symfony keeps a `Tests` directory inside each component,
 * `Component/Cache/Tests/Adapter` for `Component/Cache/Adapter`: 2,575 of its
 * files gain a test of their name by that word, and 15 lose one that another
 * component's test of the same class name had lent them.
 *
 * sbt names a directory of sources for the Scala it is built with,
 * `src/main/scala-2.13+`: nine of circe's files gain a test of their name by
 * it. A Groovy package can start right under `src/main`: 135 of the 215 files
 * in nextflow's plugins gain a test of their name by that word. SwiftPM keeps
 * `Tests/VaporTests` beside `Sources/Vapor`.
 */
export const FAMILY_TREES = {
  java: JVM_TREES,
  kotlin: JVM_TREES,
  csharp: { test: NET_PROJECT },
  php: { test: /^Tests?$/ },
  scala: { ...JVM_TREES, packagesUnder: { has: (segment) => /^(?:java|scala(?:-\d.*)?)$/.test(segment) } },
  groovy: { ...JVM_TREES, source: /^(?:main|[a-z][A-Za-z]*Main)$/, packagesUnder: new Set(["groovy", "java"]) },
  swift: XCODE_TREES,
  objectivec: XCODE_TREES,
  objectivecpp: XCODE_TREES,
  fsharp: NET_TREES,
  visualbasicnet: NET_TREES,
  c: C_TREES,
  cpp: C_TREES,
  perl: { test: /^x?t$/ },
};

for (const id of LEXICAL) FAMILY_TREES[id] ??= ANY_TREES;

assertKeyed("FAMILY_TREES", FAMILY_TREES, [], [...hostedBy("tree-sitter"), ...LEXICAL]);

// What a family's collector asks of a test file's name and its directories of tests carry too, before the name of the
// directory they cover: fastapi's `test_tutorial/test_request_files` for `docs_src/request_files`.
const TEST_DIR_PREFIX = { python: /^test_(?=.)/ };
assertKeyed("TEST_DIR_PREFIX", TEST_DIR_PREFIX, [], hostedBy("tree-sitter"));

/**
 * A directory with the words for its tree dropped: the ones every family
 * shares, and the ones this family's own build adds. A Gradle source set
 * drops out, `Serilog.Tests` is `Serilog`, and a Java path is its package,
 * which is what follows the last `java` directory.
 *
 * Asked by the namesake match, and by the placement finding of the source
 * directory a test's own directory is about.
 */
export const withoutTree = (dir, family) => {
  const own = FAMILY_TREES[family];
  let kept = [];
  for (const seg of dir.split("/")) {
    if (own?.packagesUnder?.has(seg)) kept = [];
    if (TREE.has(seg) || own?.source?.test(seg) || own?.packagesUnder?.has(seg)) continue;
    const cut = seg.replace(own?.test ?? TEST_DIR_PREFIX[family] ?? "", "");
    // A package is one dotted directory in one tree and a directory per name in the next.
    if (own?.packagesUnder) kept.push(...cut.split(".").filter(Boolean));
    else if (cut !== "") kept.push(cut);
  }
  return kept.join("/");
};

/** Whether a directory name puts what is under it in a test tree, for a file of this family. */
export const isTestTree = (segment, family = null) =>
  TEST_TREES.has(segment) || FAMILY_TREES[family]?.test.test(segment) === true;

/**
 * Whether a path's own name says its family's tool collects it: the name
 * alone where the tool reads nothing else, and under a test tree where the
 * name is a word a producer wears in earnest. False for a family with no
 * name, and for a language read by the JavaScript rule.
 *
 * Asked by the layout of a file it holds and by the placement finding of a
 * path it was handed, so the two cannot differ on what a test is called.
 */
export function namesATest(rel, family) {
  const names = FAMILY_TEST_NAMES[family];
  if (TEST_EXTS[family]?.test(rel)) return true;
  const stem = stemOf(rel);
  if (!names || isInterface(rel) || coveredStem(stem, family) === null || names.collects?.test(rel) === false) return false;
  return names.alone === true || names.alone?.test(stem) === true || underTestTree(dirOf(rel), family);
}

/**
 * Whether this directory is, or is under, a test tree, at any depth.
 *
 * Its files that are not tests are what the tests run on, so a namesake count over them
 * is true and about nobody's question: webpack's `test` is 12,645 files of
 * which 2,607 are tests, and it read `1 of 7858 has a namesake test under test`
 * over the fixture modules the 2,607 exercise.
 *
 * Every segment, not only the first: a monorepo nests each package's own tree
 * one level under the package name, so a check that only reads the first
 * segment never engages there at all. fastlane's `gym/spec` stated "1 of 1
 * has a namesake test" over a single empty `spec_helper.rb`, and decidim's
 * `decidim-dev/lib/decidim/dev/test` scanned 46 files of shared RSpec tooling
 * as application code, both by this exact route.
 *
 * `family` adds the names one language's own build gives a test tree, for a
 * file or a root of that language and no other: `commonTest` is a Gradle
 * source set and an ordinary directory name in a JavaScript repository.
 *
 * Asked of a root by the roster, and of a file's directory by the Ruby name
 * rule in `namesATestFile`.
 */
export const underTestTree = (dir, family = null) => {
  const asked = FAMILY_TREES[family]?.ships ? dir.replace(FAMILY_TREES[family].ships, "") : dir;
  return asked !== "" && asked.split("/").some((seg) => isTestTree(seg, family));
};

/**
 * Whether a path's name says it is a test file: its family's own name where it
 * has one, else a dotted or hyphen form on the basename, else the Ruby form.
 * A directory named like a test is no test, `a.test.d/x.js` nor anything under
 * `__tests__`, which is an address and not a name.
 *
 * `parseAsked` says the caller's own reading of the file has been asked already and
 * did not call it a test, whether or not it parsed. The Ruby form is the one a
 * producer wears in earnest, `software_spec.rb` is Homebrew's `SoftwareSpec`
 * class, so such a caller asks a test tree to corroborate it (H35). A caller
 * holding only the path keeps the name alone: the tree rule there would be
 * wrong for 43 of the 51 corpus paths it moves, canvas-lms's 39
 * `gems/plugins/<plugin>/spec_canvas` specs among them, each of which its parse
 * reads as a test before its name is asked.
 *
 * The dotted and hyphen forms answer on the name alone for either reader:
 * discourse writes 4,000 tests as `login-test.js` and no other signal in them
 * says so.
 */
export function namesATestFile(rel, family, { parseAsked = false } = {}) {
  if (FAMILY_TEST_NAMES[family]) return namesATest(rel, family);
  const base = baseOf(rel);
  return TEST_NAME.test(base) || (RUBY_TEST_NAME.test(base) && (!parseAsked || underTestTree(dirOf(rel))));
}

/**
 * The directory a family's packaging puts its top-level package under, which
 * no import spells: `src/flask/cli.py` is `flask.cli`. Read where a flat test
 * directory answers a package at the top of the tree, and nowhere else.
 *
 * Python only, on one repository of the three measured: flask keeps its
 * package there and read 0 of 24 with 9 of its files answered by name.
 */
export const PACKAGE_SHELL = { python: "src" };

/**
 * The file that is its own directory under another name, per family, so a
 * test is written for the directory: Python's `flask/json/__init__.py` is the
 * module `flask.json`, and `tests/test_json.py` is its test. JavaScript's
 * `examples/auth/index.js` is what `require("../../examples/auth")` loads.
 */
export const PACKAGE_FILE = { python: "__init__", js: "index" };

assertKeyed("PACKAGE_SHELL", PACKAGE_SHELL, [], hostedBy("tree-sitter"));
assertKeyed("PACKAGE_FILE", PACKAGE_FILE, [], ["js", ...hostedBy("tree-sitter")]);

/**
 * The families whose test tree files a test by feature below its top level, so
 * a test there answers a package at the top of the tree only from the tree's
 * own top level, or from the path that mirrors the source's.
 *
 * Python only. fastapi keeps `tests/test_telemetry/test_exceptions.py`, a test
 * of OpenTelemetry spans, and at any depth it answered `fastapi/exceptions.py`:
 * 3 of the 6 files credited under `fastapi` were credited to another feature.
 */
export const FEATURE_TREES = idSet("FEATURE_TREES", ["python"], hostedBy("tree-sitter"));

const below = (dir, above) => {
  if (dir === above) return [];
  if (above === "") return dir.split("/");
  return dir.startsWith(`${above}/`) ? dir.slice(above.length + 1).split("/") : null;
};

// The directories of one project that `takes` accepts by their path below it. The project is kept beside the predicate,
// so a caller holding thousands of sources asks only those under it.
const within = (segments, takes) => {
  const project = segments.join("/");
  const inProject = (dir) => {
    const own = below(dir, project);
    return own !== null && takes(own, dir);
  };
  return Object.assign(inProject, { project });
};

const jvmPairing = (family) => (segments) => {
  const at = segments.findIndex((segment, i) => JVM_TREES.test.test(segment) || (segment === "test" && segments[i - 1] === "src"));
  if (at === -1) return null;
  return within(segments.slice(0, at), (own) => own.length > 0 && !isTestTree(own[0], family));
};

const netPairing = (segments) => {
  const project = segments.find((segment) => NET_PROJECT.test(segment));
  if (project === undefined) return null;
  const covered = project.replace(NET_PROJECT, "");
  return (dir) => dir.split("/").includes(covered);
};

const besidePairing = (family) => (segments) => {
  const at = segments.findIndex((segment) => isTestTree(segment, family));
  if (at === -1) return null;
  return within(segments.slice(0, at), (own, dir) => !underTestTree(dir, family));
};

// What a pairing asks of the whole list of source directories, read off the list once and not once a test.
const onceOf = (read) => {
  const held = new WeakMap();
  return (sourceDirs) => held.get(sourceDirs) ?? held.set(sourceDirs, new Set(sourceDirs.flatMap(read))).get(sourceDirs);
};
const segmentsIn = onceOf((dir) => dir.split("/"));

const xcodePairing = (family) => (segments, covered, sourceDirs) => {
  const target = segments.find((segment) => /\wTests$/.test(segment))?.slice(0, -"Tests".length);
  return segmentsIn(sourceDirs).has(target) ? (dir) => dir.split("/").includes(target) : besidePairing(family)(segments);
};

const PHP_SOURCE = new Set(["src", "app"]);
// Each project's directory with every name a source directory below its `src` or `app` holds.
const phpNames = onceOf((dir) => {
  const segments = dir.split("/");
  return segments.flatMap((segment, i) => (PHP_SOURCE.has(segment) ? segments.slice(i).map((name) => `${segments.slice(0, i).join("/")}\u0000${name}`) : []));
});

/**
 * Per family, the source directories a test directory is paired with by the
 * family's own project layout, as a predicate over a source directory, or null
 * where the test directory is in no pairing.
 *
 * Python: a `tests` directory beside a package mirrors that package, so
 * `tutorial/tests/api` is paired with `tutorial/flaskr/api` and with
 * `tutorial/src/flaskr/api`. flask's `examples` read 0 of 12 with three such
 * pairs in it.
 *
 * The others pair a whole project, at any depth: a .NET test project with
 * the project its name carries, `Serilog.Tests` with `Serilog`; a Maven or
 * Gradle `src/test`, or a `<set>Test` source set, with what sits beside it;
 * a PHP `tests` with the `src` or `app` beside it. A `test` directory under no
 * `src` is ktor's flat `<module>/test` and pairs with nothing.
 *
 * A PHP test whose name is its directory's, alone or with a class after it,
 * is held to sources under a directory of that name: Laravel's
 * `tests/Session/SessionStoreTest.php` tests `Session\Store`, not
 * `Cache/SessionStore.php`. Of the 61 Laravel credits that cross a component
 * 10 are so named, 7 of them wrong. Only where a source directory of the
 * paired tree carries the name: `tests/Unit` mirrors none.
 *
 * Xcode's `KingfisherTests` answers the directory named for the target it
 * tests. Every other language read as text has a test tree paired with all
 * that is no test beside it, since few of their tools ask for a mirror:
 * `src/test/ERC20.t.sol` for `src/tokens/ERC20.sol`, `spec/unit/fun_spec.lua`
 * for `src/luarocks/fun.lua`. The stem then has to name one source there, or
 * one of several has to sit at the test's own path. Of 787 pairs made on the
 * stem alone in 59 repositories, 33 are of a test whose text holds neither the
 * stem nor a name its source defines, and 16 of those are kong's migrations,
 * each tested by the spec of its own number.
 */
const PAIRINGS = {
  csharp: netPairing,
  java: jvmPairing("java"),
  kotlin: jvmPairing("kotlin"),
  php: (segments, covered, sourceDirs) => {
    const at = segments.indexOf("tests");
    if (at === -1) return null;
    const project = segments.slice(0, at);
    const own = segments.at(-1);
    const named = covered.startsWith(own) && /^(?:\p{Lu}|$)/u.test(covered.slice(own.length));
    const held = named && phpNames(sourceDirs).has(`${project.join("/")}\u0000${own}`);
    return within(project, (source) => PHP_SOURCE.has(source[0]) && (!held || source.includes(own)));
  },
  python: (segments) => {
    const at = segments.findIndex((segment) => TEST_ROOTS.has(segment));
    if (at === -1) return null;
    const rest = segments.slice(at + 1).join("/");
    return within(segments.slice(0, at), (own) => {
      const packaged = own[0] === PACKAGE_SHELL.python ? own.slice(1) : own;
      return packaged.length > 0 && packaged.slice(1).join("/") === rest;
    });
  },
};
for (const id of ["swift", "objectivec", "objectivecpp"]) PAIRINGS[id] = xcodePairing(id);
for (const id of ["fsharp", "visualbasicnet"]) PAIRINGS[id] = (segments) => netPairing(segments) ?? besidePairing(id)(segments);
for (const id of LEXICAL) PAIRINGS[id] ??= besidePairing(id);

assertKeyed("PAIRINGS", PAIRINGS, [], [...hostedBy("tree-sitter"), ...LEXICAL]);

/** `covered` is the stem the test's name says it covers and `sourceDirs` the family's source directories, which PHP's pairing and Swift's read. */
export const pairedWith = (testDir, family, covered = "", sourceDirs = []) =>
  PAIRINGS[family]?.(testDir.split("/"), covered, sourceDirs) ?? null;

const inItsProject = (testDir, family) => pairedWith(testDir, family) !== null;

/**
 * The families whose own tool fixes the one place a test sits, each with how a
 * test's directory shows it sits there. `go test` builds a `_test.go` with the
 * package of its directory and with no other, so a Go test is there wherever it
 * is. Maven and Gradle compile a module's tests from its own `src/test` or
 * `<set>Test`, a .NET test is compiled by the test project it sits in, and a
 * Swift one by its test target, which are the pairings above.
 *
 * Python and PHP are absent: pytest and PHPUnit collect from wherever they are
 * pointed, so a place there is a choice a repository makes. Rust names no test.
 */
const FIXED_PLACE = { go: () => true };
for (const id of ["java", "kotlin", "csharp", "fsharp", "visualbasicnet", "swift", "objectivec", "objectivecpp"]) FIXED_PLACE[id] = inItsProject;

assertKeyed("FIXED_PLACE", FIXED_PLACE, [], [...hostedBy("tree-sitter"), ...LEXICAL]);

/** Whether a test in `testDir` sits where its family's tool reads it from, with nowhere else it could go. */
export const sitsWhereItsToolReads = (testDir, family) => FIXED_PLACE[family]?.(testDir, family) === true;

/**
 * A test file is one the parse saw import a runner or call `describe`, one
 * whose own name says so, or, unless the parse read it as support, one
 * sitting in a `__tests__` directory or mirroring a source file from inside a
 * test tree. Four claims about the file;
 * where a repository files it is not one of them. A file the parse read and
 * found empty is none of them, whatever it is called.
 *
 * The last three carry the repositories whose runner this tool has never heard
 * of, so the roster prints `test files` rather than counting a spec as source.
 * They are the fallback, and a plain `under a spec directory` was too wide: a
 * `spec/` tree holds the factories and the support code beside the specs, and
 * charging those to the runner is the roster's own denominator going wrong.
 *
 * `mirrored` is the set `mirroredTests` built over the whole corpus, absent
 * where the caller has no corpus to build it from.
 *
 * A file in no language this tool parses is never one of them. Twenty
 * screenshots under `cypress/` are not twenty specs, and counting them made the
 * tests line the roster exists to be a denominator read 24 over 4.
 *
 * Neither is a component, which no runner collects: vitepress keeps its e2e
 * site's 5 theme components under `__tests__`.
 */
export function isTestFile({ rel, lang, facets }, mirrored = null) {
  if (!lang || isComponent(lang)) return false;
  if (facets?.testRunner || facets?.testCalls) return true;
  // A file the parse read and found no statement in declares nothing at all, so
  // there is nothing in it for a runner to collect and the three claims below
  // are about its name or its address rather than about the file.
  // a measured Rails API commented one spec out top to bottom and it still made
  // the service beside it read as covered.
  //
  // The empty program is the whole test, not the absence of a case: a spec that
  // holds code declares its cases in whatever vocabulary its runner spells them,
  // and reading that absence as "not a test" costs vscode 1,864 of its 2,366
  // (`test` nested inside `suite`) and this client's whole Cypress suite.
  if (facets?.empty === true) return false;
  // The name answers first, read as a reader holding the parse reads it. A
  // language with a test name of its own answers by it or by the mirror, and
  // by nothing written for another: no dotted form, no `__tests__`.
  const family = familyOf(lang);
  const named = namesATestFile(rel, family, { parseAsked: true });
  // Cases written in a file belong to the code beside them, and under a test tree there is none: Zig's `tests/lsp.zig`.
  if (facets?.inlineTests === true && LEXICAL.includes(family) && underTestTree(dirOf(rel), family)) return true;
  if (named || FAMILY_TEST_NAMES[family]) return named || mirrored?.has(rel) === true;
  const dir = dirOf(rel);
  // Past its name, a read file is a test by its address only where nothing in
  // it says otherwise. One that exports is what the tests import: 328 of the
  // 645 files the two claims below took across 60 repositories, every one a
  // fixture, helper, mock or config, and none of eslint's 294 mirrored rule
  // tests. A language with no import graph has no export to show, and where its
  // parse names every runner, a file it read with no case is support: 11 of 11,
  // page objects, factories and helpers.
  if (facets && !facets.unread && (!langHas(lang, "importGraph") || facets.exports?.length > 0)) return false;
  if (mirrored?.has(rel)) return true;
  return dir !== "" && dir.split("/").some((seg) => TEST_DIRS.has(seg));
}

/**
 * Whether a row declaring `outsideTests` is handed no node of this file: a
 * test file by what was read of it, or, where the row declares
 * `outsideTestTrees` too, a file under a test tree of its family, whatever it
 * holds. A test's routes, and a mock server's or a fixture's beside it, stand in
 * for what the code under test names, which is the second rule's reason; the
 * first keeps a runner's cases out of a count of habits. One answer for every
 * engine, where each row file once spelled its own (H57).
 */
export function outsideTests(row, context) {
  return outsideTestsFor(context)(row);
}

/**
 * The same question for every row asked of one file: whether the file is a
 * test, and whether it sits under a test tree, each answered once however many
 * rows ask, since both are facts of the file and not of the row.
 */
export function outsideTestsFor({ rel, lang, facets = null }) {
  if (!lang) return () => false;
  let test = null;
  let tree = null;
  return (row) => {
    test ??= isTestFile({ rel, lang, facets });
    if (test) return true;
    if (row.outsideTestTrees !== true) return false;
    tree ??= underTestTree(dirOf(rel ?? ""), familyOf(lang));
    return tree;
  };
}
