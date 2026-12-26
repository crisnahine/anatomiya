/**
 * What a lexically read file says about itself: which runner collects it, what
 * it defines, and which names it reaches for, in the facets every engine sends.
 */
import { assertKeyed, declaresPackage, hostedBy } from "./langs.mjs";
import { loadedStems, reachesFor, REFERRED, takenIn } from "./lexical-calls.mjs";
import { headed } from "./lexical-mask.mjs";
import { symbol } from "./symbols.mjs";

/**
 * Per language, the line that brings a runner in, the runner it names, and how
 * a case is written. Both have to be there: a helper beside the tests imports
 * the runner and holds no case. A null runner is named by the line's first group. A line's lead is spaces and
 * tabs alone: one that took line breaks too read a file of blank lines from each of them.
 */
const XCTEST = [[/^[ \t]*(?:@\w+[ \t]+)*import\s+Testing\b/m, "Swift Testing", /^[ \t]*@Test\b/m], [/^[ \t]*(?:@\w+[ \t]+)*import\s+XCTest\b/m, "XCTest", /\bfunc\s+test\w*\s*\(/]];
const C_RUNNERS = [
  [/^[ \t]*#\s*include\s*[<"]g(?:test|mock)\/|^[ \t]*#\s*include\s*[<"](?=[^>"\n]*gtest)[^>"\n]*[>"]/m, "GoogleTest", /^[ \t]*(?:TYPED_|TEST_)?TEST(?:_[FP])?\s*\(/m],
  [/^[ \t]*#\s*include\s*[<"](?=[^>"\n]*catch)[^>"\n]*[>"]/m, "Catch2", /^[ \t]*(?:TEMPLATE_)?(?:TEST_CASE|SCENARIO)\w*\s*\(/m],
  [/^[ \t]*#\s*include\s*[<"](?=[^>"\n]*doctest)[^>"\n]*[>"]/m, "doctest", /^[ \t]*TEST_CASE\w*\s*\(/m],
  [/^[ \t]*#\s*include\s*[<"]boost\/(?:test|ut)/m, "Boost.Test", /\bBOOST_(?:AUTO|FIXTURE|DATA)_TEST_CASE\s*\(|_test\s*=/],
  [/^[ \t]*#\s*include\s*[<"][^>"\n]*unity(?:_fixture)?\.h[>"]/m, "Unity", /\bRUN_TEST\s*\(|^[ \t]*TEST\s*\(/m],
  [/^[ \t]*#\s*include\s*[<"][^>"\n]*cmocka\.h[>"]/m, "cmocka", /\bcmocka_unit_test\w*\s*\(/],
  [/^[ \t]*#\s*include\s*[<"]check\.h[>"]/m, "Check", /\bSTART_TEST\s*\(/],
];
const OBJC_XCTEST = [[/^[ \t]*(?:#\s*import\s*<XCTest\/|@import\s+XCTest\b)/m, "XCTest", /^[ \t]*-\s*\(void\)\s*test\w*/m]];
const PERL_CASE = /\b(?:ok|is|is_deeply|like|subtest|done_testing|cmp_ok|isa_ok|can_ok)\b/;
// What an import can hold before the module asked for: a line, a bracket over several, or a list with a module to a line.
const NIM_LIST = String.raw`(?:[^\n]*|[^\n[]*\[[^\]]{0,1000}|(?:\s+[\w./]+,){0,60}\s+(?:\w+/){0,8})`;
const RUNNERS = {
  swift: XCTEST,
  objectivec: OBJC_XCTEST,
  objectivecpp: OBJC_XCTEST,
  c: C_RUNNERS,
  cpp: C_RUNNERS,
  dart: [[/^[ \t]*import\s+['"]package:(?:flutter_test|test|test_api|bloc_test|patrol)\//m, "dart test", /\b(?:test|testWidgets|group|blocTest|testGoldens|patrolTest)(?:\s*<[^>\n]{0,400}>)?\s*\(/]],
  elixir: [[/^[ \t]*use\s+(?:ExUnit\.Case|[\w.]*Case)\b/m, "ExUnit", /^[ \t]*(?:test|describe|property|doctest)\b/m]],
  // A module that is all tests is named for the one it tests: any other with cases in it is source that holds its own.
  erlang: [[/^-module\(\s*\w+_tests?\s*\)/m, "EUnit", /^\w+_test_?\(\)/m], [/^-include_lib\(\s*"common_test\//m, "Common Test", /^all\(\)/m]],
  scala: [
    [/^[ \t]*import\s+org\.scalatest\b/m, "ScalaTest", /\bextends\b/],
    [/^[ \t]*import\s+(?:munit|cats\.effect\.testing\.munit)\b|\bextends\s+(?:munit\.)?\w*(?:FunSuite|CatsEffectSuite)\b/m, "MUnit", /\btest\s*\(/],
    [/^[ \t]*import\s+org\.specs2\b/m, "specs2", /\bextends\b/],
    [/^[ \t]*import\s+utest\b/m, "uTest", /\bTests\s*[{(]/],
    [/^[ \t]*import\s+weaver\b/m, "Weaver", /\bextends\b/],
    [/^[ \t]*import\s+org\.junit\b/m, "junit", /@Test\b/],
  ],
  groovy: [[/^[ \t]*import\s+spock\.lang\b/m, "Spock", /\bextends\s+\w*Specification\b/], [/^[ \t]*import\s+org\.junit\b/m, "junit", /@Test\b/]],
  lua: [[/^[ \t]*(?:describe|insulate|expose)\s*\(/m, "busted", /^[ \t]*it\s*\(/m]],
  haskell: [[/^import\s+(?:qualified\s+)?Test\.Hspec\b/m, "Hspec", /\b(?:describe|it|prop|specify)\b/], [/^import\s+(?:qualified\s+)?Test\.Tasty\b/m, "Tasty", /\btest(?:Group|Case|Property)\b/], [/^import\s+(?:qualified\s+)?Test\.HUnit\b/m, "HUnit", /\bTest(?:Case|List)\b|~:/], [/^import\s+(?:qualified\s+)?Hedgehog\b/m, "Hedgehog", /\bproperty\b/]],
  ocaml: [[/\bAlcotest\./, "Alcotest", /\btest_case\b/], [/\bOUnit2?\b/, "OUnit", />::?:?/]],
  fsharp: [[/^[ \t]*open\s+Xunit\b/m, "xunit", /\[<\s*(?:Fact|Theory|Property)\b/], [/^[ \t]*open\s+NUnit\b/m, "nunit", /\[<\s*Test/], [/^[ \t]*open\s+Expecto\b/m, "Expecto", /\btest(?:Case|List|Property)\b|\btest\s+"/]],
  julia: [[/^[ \t]*using\s+(?:[\w.]+\s*,\s*)*Test\b/m, "Test", /@testset?\b/]],
  // A file is known by the runner it brings and not by a helper written on top of one, as `Test::Mojo` is.
  perl: [[/^[ \t]*use\s+(Test::More|Test2::[\w:]+)/m, null, PERL_CASE], [/^[ \t]*use\s+(Test::[\w:]+)/m, null, PERL_CASE]],
  r: [[/\btest_that\s*\(|^[ \t]*library\(testthat\)/m, "testthat", /\btest_that\s*\(|\bit\s*\(/]],
  clojure: [[/\bclojure\.test\b|\bcljs\.test\b/, "clojure.test", /\(deftest\b/], [/\bmidje\.sweet\b/, "Midje", /\(facts?\b/]],
  powershell: [[/^[ \t]*Describe\s/im, "Pester", /^[ \t]*(?:It|BeforeAll)\s/im]],
  shell: [[/^[ \t]*@test\s/m, "Bats", /^[ \t]*@test\s/m], [/^[ \t]*Describe\s+['"]/m, "ShellSpec", /^[ \t]*It\s+['"]/m], [/\bshunit2\b/, "shUnit2", /^[ \t]*test\w*\s*\(\s*\)/m]],
  solidity: [[/^[ \t]*import\s[^;]{0,1000}\bforge-std\//m, "Foundry", /\bfunction\s+(?:test|invariant)\w*\s*\(/]],
  nim: [[new RegExp(String.raw`^import\b${NIM_LIST}\bunittest\b`, "m"), "unittest", /^[ \t]*(?:test|suite)\b/m]],
  crystal: [[/^[ \t]*(?:require\s+"(?:\.\.?\/)*(?:spec|spec_helper)"|describe\s)/m, "Spec", /^[ \t]*(?:it|describe)\s/m]],
  gdscript: [[/^extends\s+(?:GutTest|"res:\/\/addons\/gut\/test\.gd")/m, "GUT", /^func\s+test/m], [/^extends\s+GdUnitTestSuite\b/m, "GdUnit4", /^func\s+test/m]],
  // V runs a `test_` function from a file named `_test.v` alone, indented under a `$if` or not: a server's own `test_config()` is no case.
  v: [[/^[ \t]*fn[ \t]+test_\w+[ \t]*\([ \t]*\)/m, "v test", /^/, /_test\.v$/]],
  elm: [[/^import\s+Test\b/m, "elm-test", /\b(?:describe|test|fuzz)\b/]],
  gleam: [[/^import\s+(?:gleeunit|startest)\b/m, "gleeunit", /_test\s*\(\s*\)/]],
  pascal: [[/\b(?:DUnitX?|TestFramework|fpcunit)\b/i, "DUnit", /\bTTestCase\b|\[Test\]/i]],
};

assertKeyed("lexical RUNNERS", RUNNERS, [], hostedBy("lexical"));

// A file whose own cases sit beside its code, as Zig's `test "..." {`, D's `unittest {`, OCaml's `let%test` and the ones
// Nim runs `when isMainModule` do. Julia's `runtests.jl` brings `Test` in for the files it includes, so those are known by their cases.
const INLINE = {
  ocaml: /^[ \t]*let%(?:expect_)?test\w*\b/m,
  zig: /^[ \t]*test(?:\s*(?:"[^"\n]*"|\w+))?\s*\{/m,
  d: /^[ \t]*(?:(?:@[\w.]*(?:\([^()\n]*\))?|pure|nothrow|private|public|static|version[ \t]*\(\w+\))[ \t]+)*unittest\b\s*(?:\{|$)/m,
  odin: /^@\(test\)/m,
  erlang: /^\w+_test_?\(\)\s*->/m,
  nim: new RegExp(String.raw`^[ \t]+import\b${NIM_LIST}\bunittest\b`, "m"),
  julia: /^[ \t]*@test(?:set|item)?\b/m,
};

assertKeyed("INLINE", INLINE, [], hostedBy("lexical"));

const PACKAGED = new Set(hostedBy("lexical").filter(declaresPackage));

/** The runner whose import and whose case a text holds, in a file it would run, or null. */
function runnerOf(text, lang, rel) {
  for (const [brought, runner, holds, runs = /^/] of RUNNERS[lang] ?? []) {
    const line = brought.exec(text);
    if (line !== null && holds.test(text) && runs.test(rel)) return runner ?? line[1];
  }
  return null;
}

/**
 * The source without its comments and its strings of several lines: help, POD and a template show a test and run
 * none. A string on one line stays, since a module's name is often one.
 */
function runText(source, code, spans) {
  const parts = [];
  let at = 0;
  for (const { kind, start, end } of spans) {
    if (kind === "string" && !source.slice(start, end).includes("\n")) continue;
    parts.push(source.slice(at, start), code.slice(start, end));
    at = end;
  }
  return parts.join("") + source.slice(at);
}

// The deepest a package is named and the most a file is read as opening, so a generated one cannot carry a megabyte.
const PACKAGE_PARTS = 16;
const PACKAGES_MOST = 500;

// Scala writes its package over several lines, each inside the last, and what comes further down or is an object's is
// one more inside it.
const PACKAGE = /^[ \t]*package[ \t]+(object[ \t]+)?([\w.]+)/gm;

/**
 * The package a file declares, those it opens inside that one, and every package its names can come from: its own and
 * each its imports spell, with the ones those sit in.
 */
function packagesOf(code) {
  const split = (written) => written.split(".").filter((part) => part !== "");
  const own = [];
  const inside = [];
  let past = 0;
  for (const m of code.matchAll(PACKAGE)) {
    const parts = split(m[2]);
    if (own.length === 0 || (m[1] === undefined && inside.length === 0 && code.slice(past, m.index).trim().replace(";", "") === "")) own.push(...parts);
    else if (inside.length < PACKAGES_MOST) inside.push([...own, ...parts].slice(0, PACKAGE_PARTS));
    past = m.index + m[0].length;
  }
  own.length = Math.min(own.length, PACKAGE_PARTS);
  const seen = new Set();
  for (const parts of [own, ...inside, ...[...code.matchAll(/^[ \t]*import[ \t]+(?:static[ \t]+)?([\w.]+)/gm)].map((m) => split(m[1]))]) {
    if (seen.size >= PACKAGES_MOST) break;
    for (let n = 1; n <= Math.min(parts.length, PACKAGE_PARTS); n++) seen.add(parts.slice(0, n).join("."));
  }
  const nested = [...new Set(inside.map((parts) => parts.join(".")))].join(" ");
  return { ...(own.length ? { namespace: own.join(".") } : {}), ...(nested !== "" ? { nested } : {}), packages: [...seen].join(" ") };
}

// What brings a module's names in bare, in the languages that say so: an alias, a `:require` with no `:refer :all` and a
// call written `Cache.fetch` do not. A name `:refer [trim]` takes in alone is written out where it is called.
const ML_OPENS = [/\b(?:open!?|include|module\s+[\w']+\s*=)\s*([A-Z][\w'.]*)/g, /(?<![\w'.])([A-Z][\w']*(?:\.[A-Z][\w']*)*)\.(?=[(\[{])/g];
const OPENS = {
  elixir: [/^[ \t]*(?:import|use)[ \t]+([\w.]+)/gm],
  // `[app.utils :refer :all]`, `[app.node Token]` as `:import` and `import-vars` write it, and `(:use app.utils)`.
  clojure: [/\[([\w.*+!?<>=-]+)(?=\s[^[\]]{0,200}:refer\s+:all)/g, /[[(]([\w*+!?<>=-]+(?:\.[\w*+!?<>=-]+)+)(?=\s+[\w*])/g, /\(:?use\s([^()]*)/g],
  ocaml: ML_OPENS,
  reason: ML_OPENS,
};
assertKeyed("OPENS", OPENS, [], hostedBy("lexical"));

// Haskell hands a module's names out through others, so what it opens is not all written; what stays shut is.
const QUALIFIED = /^import[ \t]+(?:safe[ \t]+)?(?:qualified[ \t]+([\w.']+)|([\w.']+)[ \t]+qualified\b)/gm;
const PLAIN = /^import[ \t]+(?:safe[ \t]+)?(?!qualified\b)([\w.']+)(?![\w.']|[ \t]+qualified\b)/gm;

/** The names a file opens, or leaves shut, by the last part an owner is known by; every part in ML, whose files nest. */
function openedIn(code, lang) {
  if (lang === "haskell") {
    const last = (pattern) => [...code.matchAll(pattern)].map((m) => (m[1] ?? m[2]).split(".").at(-1));
    const plain = new Set(last(PLAIN));
    const shut = [...new Set(last(QUALIFIED))].filter((name) => !plain.has(name));
    return shut.length ? { shut: shut.join(" ") } : {};
  }
  if (!Object.hasOwn(OPENS, lang)) return {};
  // Java's side of a namespace is spelled with `_`, `(:import [app.node_types Token])`, and `:refer [...]` opens nothing.
  const told = lang === "clojure" ? code.replace(REFERRED, "").replaceAll("_", "-") : code;
  const parts = OPENS[lang].flatMap((pattern) => [...told.matchAll(pattern)]).flatMap((m) => m[1].match(/[^\s[\]']+/g) ?? []).map((name) => name.split(".").filter((part) => part !== ""));
  return { opens: [...new Set(OPENS[lang] === ML_OPENS ? parts.flat() : parts.map((name) => name.at(-1) ?? ""))].join(" ") };
}

// Solidity names the file it takes from, extension and all, as a JavaScript import does: `from "../src/ERC20.sol"`.
const RELATIVE = /^[ \t]*import\b[^"';]{0,1000}["'](\.\.?\/[^"'\n]{1,500})["']/gm;
const importsOf = (source) => [...new Set([...source.matchAll(RELATIVE)].map((m) => m[1]))].map((module) => ({ module, names: [], relative: true }));

/**
 * `apart`, the definitions a declaration in another file may still document: each its place in `symbols`, beside what
 * it takes where that is not its parameters. `declared`, what this file declares for others, as `[name, what holds it,
 * what it takes, its doc]`: every declaration of a name one of them documents.
 */
function apartFacets(definitions, declared, kept) {
  const apart = definitions.flatMap((def, i) => (def.apart !== undefined && def.doc === null && !kept.has(def.name) ? [def.apart === (def.params ?? "") ? i : [i, def.apart]] : []));
  const said = declared.map((d) => [d.name, d.container, d.params, d.doc]);
  return { ...(apart.length ? { apart } : {}), ...(said.length ? { declared: said } : {}) };
}

/** The facets of one file from its source and what `readDefinitions` read in it. */
export function lexicalFacets(written, lang, { code: blanked, spans, starts, definitions, declared, shape, inner }, rel) {
  const [source, code] = [headed(written), headed(blanked)];
  const text = RUNNERS[lang] || INLINE[lang] ? runText(source, code, spans) : "";
  const testRunner = runnerOf(text, lang, rel);
  const inline = testRunner === null && INLINE[lang]?.test(text) === true;
  const words = reachesFor(code, definitions, shape, source, lang, inner);
  // What is written inside a case is that case's own, PowerShell's `function Get-Date {` in an `It` standing for the
  // cmdlet there and nowhere else. A package is everybody's, wherever Perl opens it.
  const inCase = (def) => testRunner !== null && def.container === null && def.kind !== "module" && /[ \t]/.test(source[starts[def.line - 1]]);
  // What no other file can call, whatever it is named: a definition the language keeps to its file, or a case does.
  const reachable = new Set(definitions.filter((def) => !def.kept && !inCase(def)).map((def) => def.name));
  const kept = [...new Set(definitions.map((def) => def.name))].filter((name) => !reachable.has(name));
  const imports = lang === "solidity" ? importsOf(source) : [];
  const symbols = definitions.map((def) => symbol(def.name, def.kind, def.line, def.container, def.params, def.doc));
  return {
    asText: lang,
    testRunner,
    testCalls: testRunner !== null,
    ...(inline ? { inlineTests: true } : {}),
    ...(code.trim() === "" ? { empty: true } : {}),
    // One string and not a list: a corpus of tens of thousands of files is held at once, and most names answer nothing.
    ...(words.length ? { words: words.join(" ") } : {}),
    ...(kept.length ? { kept } : {}),
    ...(imports.length ? { imports } : {}),
    ...(PACKAGED.has(lang) ? packagesOf(code) : {}),
    ...openedIn(code, lang),
    ...loadedStems(source, lang),
    ...takenIn(code, source, lang),
    ...apartFacets(definitions, declared, new Set(kept)),
    ...(definitions.length ? { defines: [...new Set(definitions.map((d) => d.name))], symbols } : {}),
  };
}
