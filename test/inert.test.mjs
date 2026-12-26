import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { callableIn, INERT_ENGINES, inertLinesOf, REUSE_PARSE_MS } from "../plugins/anatomiya/lib/inert.mjs";
import { engineOf, LANGUAGES, lexicalFactsOf } from "../plugins/anatomiya/lib/langs.mjs";
import { readDefinitions } from "../plugins/anatomiya/lib/lexical-read.mjs";
import { removeTree } from "./platform.mjs";

/** The lines of a file that may define something callable, numbered from one. */
async function asking(lang, source, options = {}) {
  const inert = await inertLinesOf({ engine: engineOf(lang), lang, source, deadline: Infinity, ...options });
  assert.ok(Array.isArray(inert), `${lang}: no rule answered`);
  return inert.flatMap((quiet, i) => (quiet ? [] : [i + 1]));
}

// Per language: what asks nothing, and what asks on which lines. A line that
// opens a class or a function asks wherever it stands, since the line rule
// reads the file and not the hunk.
const CASES = {
  python: {
    quiet: {
      comment: "# Totals.\n",
      import: "import os\nfrom typing import List as L\n",
      constant: 'LIMIT = 3\nNAMES = ["a", ("b", None)]\nRATE: float = -0.5\nTABLE = {\n    "a": 1,\n    "b": [True, False],\n}\n',
      docstring: '"""Totals.\n\nMore of them.\n"""\n',
    },
    asked: {
      function: ["def total(xs):\n    return sum(xs)\n", [1, 2]],
      method: ["class A:\n    def m(self):\n        return 1\n", [1, 2, 3]],
      lambda: ["double = lambda x: x * 2\n", [1]],
      call: ["LIMIT = compute()\n", [1]],
      interpolated: ['NAME = f"{user}"\n', [1]],
      unvalued: ["LIMIT: int\n", [1]],
      negated: ["LIMIT = -other\n", [1]],
      "call in a subscript target": ["cache[compute()] = 1\n", [1]],
      "call in an attribute target": ["f().attr = 1\n", [1]],
    },
  },
  php: {
    quiet: {
      comment: "<?php\n// Totals.\n/* More. */\n",
      import: "<?php\nuse App\\Models\\Order;\nuse App\\Models\\Invoice as Bill;\n",
      constant: "<?php\nconst LIMIT = 3;\n$names = ['a', 'b' => -1, \"c\"];\n",
    },
    asked: {
      function: ["<?php\nfunction total($xs) {\n    return array_sum($xs);\n}\n", [2, 3]],
      method: ["<?php\nclass A {\n    public function m() {\n        return 1;\n    }\n}\n", [2, 3, 4]],
      lambda: ["<?php\n$double = fn($x) => $x * 2;\n", [2]],
      call: ["<?php\n$limit = compute();\n", [2]],
      interpolated: ['<?php\n$name = "hi $user";\n', [2]],
      annotated: ["<?php\nclass A {\n    #[Inject]\n    private $x = null;\n}\n", [2, 3, 4]],
      "call in a subscript target": ["<?php\n$a[foo()] = 1;\n", [2]],
      "property hook": ["<?php\nclass A {\n    public string $x = 'a' {\n        get => strtoupper($this->x);\n    }\n}\n", [2, 3, 4]],
    },
  },
  go: {
    quiet: {
      comment: "// Totals.\n/* More. */\n",
      import: 'import (\n\t"fmt"\n\t"os"\n)\n',
      constant: 'const Limit = 3\nconst (\n\tA = "a"\n\tB = -1\n)\nvar names = []string{"a", "b"}\n',
      package: "package billing\n",
    },
    asked: {
      function: ["func Total() int {\n\treturn 0\n}\n", [1, 2]],
      method: ["func (o Order) Total() int {\n\treturn 0\n}\n", [1, 2]],
      lambda: ["var double = func(x int) int { return x * 2 }\n", [1]],
      call: ["var limit = compute()\n", [1]],
    },
  },
  java: {
    quiet: {
      comment: "// Totals.\n/* More. */\n",
      import: "import java.util.List;\nimport java.io.*;\n",
      constant: 'class A {\n    private static final String USAGE = "u";\n    static final int[] SIZES = {1, -2};\n}\n',
      package: "package com.example.billing;\n",
    },
    asked: {
      method: ["class A {\n    int total() {\n        return 0;\n    }\n}\n", [1, 2, 3]],
      lambda: ["class A {\n    Runnable r = () -> {};\n}\n", [1, 2]],
      call: ["class A {\n    int limit = compute();\n}\n", [1, 2]],
      annotated: ["class A {\n    @Inject\n    private Foo foo = null;\n}\n", [1, 2, 3]],
      "annotated package": ["@NullMarked\npackage com.example;\n", [1, 2]],
    },
  },
  csharp: {
    quiet: {
      comment: "// Totals.\n/* More. */\n",
      import: "using System;\nusing Text = System.Text;\n",
      constant: 'class A\n{\n    private const string Usage = "u";\n    static readonly int[] Sizes = {1, -2};\n}\n',
    },
    asked: {
      method: ["class A\n{\n    int Total()\n    {\n        return 0;\n    }\n}\n", [1, 2, 3, 4, 5]],
      lambda: ["class A\n{\n    Func<int, int> Double = x => x * 2;\n}\n", [1, 2, 3]],
      call: ["class A\n{\n    int Limit = Compute();\n}\n", [1, 2, 3]],
      interpolated: ['class A\n{\n    string Name = $"hi {user}";\n}\n', [1, 2, 3]],
      annotated: ["class A\n{\n    [Obsolete]\n    public int X = 1;\n}\n", [1, 2, 3, 4]],
    },
  },
  rust: {
    quiet: {
      comment: "// Totals.\n/* More. */\n",
      import: "use std::fmt;\nuse std::io as stdio;\n",
      constant: 'const LIMIT: i64 = -3;\npub static NAME: &str = "n";\nconst SIZES: [i32; 2] = [1, 2];\n',
    },
    asked: {
      function: ["fn total() -> i64 {\n    0\n}\n", [1, 2]],
      method: ["impl Order {\n    fn total(&self) -> i64 {\n        0\n    }\n}\n", [1, 2, 3]],
      lambda: ["const DOUBLE: fn(i32) -> i32 = |x| x * 2;\n", [1]],
      call: ["const LIMIT: usize = compute();\n", [1]],
      annotated: ["#[allow(dead_code)]\nconst X: i32 = 1;\n", [1]],
      "let-else": ["fn f() {\n    let y = 1 else { panic!() };\n}\n", [1, 2]],
    },
  },
  kotlin: {
    quiet: {
      comment: "// Totals.\n/* More. */\n",
      import: "import java.io.IOException\nimport kotlin.math.max as larger\n",
      constant: 'const val LIMIT = 3\nval FLAG = true\nval NONE: String? = null\nval NAME = "n"\n',
      package: "package com.example.billing\n",
    },
    asked: {
      function: ["fun total(): Int {\n    return 0\n}\n", [1, 2]],
      method: ["class A {\n    fun m(): Int {\n        return 1\n    }\n}\n", [1, 2, 3]],
      lambda: ["val double = { x: Int -> x * 2 }\n", [1]],
      call: ["val limit = compute()\n", [1]],
      interpolated: ['val a = "hi ${user}"\n', [1]],
      // The grammar reads `$user` in a one-line string as plain text.
      bare: ['val a = "hi $user"\n', [1]],
      named: ["val a = other\n", [1]],
      annotated: ["@JvmField val x = 1\n", [1]],
    },
  },
};

test("every engine a language routes to has a rule", () => {
  assert.deepEqual(INERT_ENGINES.toSorted(), ["lexical", "oxc", "prism", "tree-sitter"]);
  for (const lang of LANGUAGES) assert.ok(INERT_ENGINES.includes(lang.engine), lang.id);
});

test("the parse budget is one second for the whole stop", () => {
  assert.equal(REUSE_PARSE_MS, 1000);
});

for (const [lang, { quiet, asked }] of Object.entries(CASES)) {
  test(`${lang}: a comment, an import, a constant or a package line added asks nothing`, async () => {
    for (const [what, source] of Object.entries(quiet)) {
      const lines = await asking(lang, source);
      // A class around a constant asks on the lines that open it, a brace on a line of its own among
      // them: a brace may open a lambda, and only a closing one is known to open nothing.
      const opener = what === "constant" && /^class /.test(source) ? (source.split("\n")[1] === "{" ? [1, 2] : [1]) : [];
      assert.deepEqual(lines, opener, `${lang} ${what}`);
    }
  });

  test(`${lang}: a function, a method, a lambda bound to a name, a value bound to a call, an interpolated string or an annotated field is asked`, async () => {
    for (const [what, [source, lines]] of Object.entries(asked)) {
      assert.deepEqual(await asking(lang, source), lines, `${lang} ${what}`);
    }
  });
}

test("in a language read as text a constant, a manifest's line, a seed row and a table ask nothing", async () => {
  const quiet = {
    c: ["static const int n = 5;", "#define N 5", 'const char *NAME = "x";', "enum { N = 5 };", "extern int n;"],
    cpp: ["constexpr int n = 5;", "namespace app {\ninline constexpr int n = 5;\n}", "using Id = int;"],
    dart: ["final int n = 5;", "static const String name = 'x';"],
    groovy: ["static final int N = 5", "implementation 'com.squareup.okhttp3:okhttp:4.12.0'"],
    d: ["enum int n = 5;", 'immutable string s = "x";'],
    solidity: ["uint256 constant N = 5;", "uint256 public constant N = 5;"],
    swift: ["static let n: Int = 5", '.package(url: "https://github.com/vapor/vapor.git", from: "4.1.0"),'],
    scala: ["final val n: Int = 5", 'libraryDependencies += "org.typelevel" %% "cats-core" % "2.10.0"'],
    haskell: ["limit :: Int\nlimit = 5", 'name = "x"', 'colors :: [String]\ncolors = ["red", "green"]', "steps = [1, 2.5,\n  -3]"],
    elm: ["limit : Int\nlimit =\n    5", 'colors : List String\ncolors =\n    [ "red", "green" ]'],
    scheme: ["(define limit 5)"],
    clojure: ['[ring "1.10.0"]', "(def limit 5)"],
    elixir: ["@timeout 5", '{:jason, "~> 1.4"}'],
    shell: ["export NAME=x", "npm ci"],
    dockerfile: ["FROM node:22 AS build", "RUN npm ci"],
    cmake: ["project(app VERSION 1.1)", "find_package(Boost 1.80 REQUIRED)"],
    meson: ["project('a', 'c', version: '2')"],
    hcl: ['resource "aws_instance" "web" {\n  ami = "ami-2"\n}'],
    sql: ["INSERT INTO roles (name) VALUES ('owner');", "CREATE TABLE a (id int);", "ALTER TABLE a ADD COLUMN b int;"],
  };
  for (const [lang, sources] of Object.entries(quiet)) for (const source of sources) assert.deepEqual(await asking(lang, `${source}\n`), [], `${lang}: ${source}`);
});

test("in a language read as text the line a function, a method, a class or a hardware module starts on asks, and no other", async () => {
  const asked = {
    c: ["#include <stdio.h>\n#define MAX(a, b) ((a) > (b) ? (a) : (b))\nstatic int\nadd(int a)\n{\n  return a;\n}\n", [2, 4]],
    swift: ["import Foo\nlet limit = 10\nfunc f() {\n  run()\n}\nstruct A {\n  func g() {}\n}\n", [3, 6, 7]],
    elixir: ["defmodule App.Money do\n  @cents 100\n  def round(x), do: x\nend\n", [3]],
    haskell: ["module App where\nlimit = 5\ntwice :: Int -> Int\ntwice x = x + x\n", [3]],
    // A first clause takes a literal where a constant is bound to one, and what it answers is on the next line.
    purescript: ["module App where\nrenderAll :: Array Doc -> String\nrenderAll []\n  = \"\"\nrenderAll ds\n  = go ds\n", [2]],
    idris: ["module App\nfact : Nat -> Nat\nfact 0\n  = 1\nfact n\n  = n\n\nshown : String -> Nat\nshown \"\"\n  | True = 1\n", [2, 8]],
    sql: ["CREATE TABLE a (id int);\nCREATE FUNCTION total(o int) RETURNS int AS $$\n  SELECT 1;\n$$ LANGUAGE sql;\n", [2]],
    verilog: ["module full_adder (input a, output s);\nassign s = a;\nendmodule\n", [1]],
    openscad: ["function half(w) = w / 2;\nmodule box(size, r = 2) {\n  cube(size);\n}\n", [1, 2]],
    // A string after the name documents the function.
    clojure: ['(def limit 5)\n(defn slug "Makes a slug."\n  [s]\n  (trim s))\n', [2]],
  };
  for (const [lang, [source, lines]] of Object.entries(asked)) assert.deepEqual(await asking(lang, source), lines, lang);
});

test("Swift's computed property and subscript ask as a function does, and what holds no code of its own asks nothing", async () => {
  const within = (source) => `extension String {\n${source}\n}\n`;
  const asks = {
    "a property": "  var slug: String {\n    lowercased()\n  }",
    "on one line, with what stands ahead of it": "  @inlinable public static var slug: [String: Int] { make() }",
    "with its own get and set": "  private(set) var slug: String {\n    get { make() }\n    set { keep(newValue) }\n  }",
    "one that waits": "  var slug: String {\n    get async throws { try await make() }\n  }",
    "a subscript": "  subscript(safe i: Int) -> Character? {\n    make(i)\n  }",
    "a generic one": "  static subscript<T>(_ i: T) -> Int\n  where T: Hashable {\n    make(i)\n  }",
    "a body that is no view's": "  var body: Data { make() }",
  };
  for (const [what, source] of Object.entries(asks)) assert.deepEqual(await asking("swift", within(source)), [2], what);
  const quiet = {
    "what a protocol requires": "  var slug: String { get }\n  var size: Int { get set }\n  var late: Int { get async throws }\n  subscript(i: Int) -> Int { get }",
    "a stored value": "  var slug: String\n  var size: Int = 5",
    "one that is watched": "  var slug: String {\n    didSet { keep() }\n  }\n  var size: Int = 5 { willSet { keep() } }",
    "a view's body and its previews": "  var body: some View {\n    Text(slug)\n  }\n  static var previews: some View { A() }",
    "one in a comment": "  // var slug: String { make() }",
  };
  for (const [what, source] of Object.entries(quiet)) assert.deepEqual(await asking("swift", within(source)), [], what);
});

test("a name bound to a literal asks nothing and a write through an attribute chain asks, in Python and PHP", async () => {
  assert.deepEqual(await asking("python", "a = 1\na.b.c = 1\n"), [2]);
  assert.deepEqual(await asking("php", "<?php\n$b = 1;\n$b->c = 1;\n"), [3]);
});

test("a declaration with modifiers and a type around a literal binding asks nothing", async () => {
  const php = "<?php\nclass A {\n    public static ?int $y = 1;\n    final public const int Z = 1;\n    var $v = 2;\n}\n";
  assert.deepEqual(await asking("php", php), [2]);
});

test("a throw out of the parse asks about every non-blank line of that file", async () => {
  // Thrown past here it would reach the hook's boundary, which answers {} for the whole stop. The walk's
  // own throw is pinned in the adapter's tests.
  const deadline = { valueOf() { throw new RangeError("trap"); } };
  assert.deepEqual(await asking("python", "# note\n\nX = 1\n", { deadline }), [1, 3]);
});

test("a Python docstring asks nothing, and a string that interpolates does", async () => {
  assert.deepEqual(await asking("python", 'def f():\n    """Say what f does."""\n'), [1]);
  assert.deepEqual(await asking("python", 'def f():\n    f"{x}"\n'), [1, 2]);
});

test("a file the grammar rejects asks about every added line", async () => {
  assert.deepEqual(await asking("python", "# fine\nLIMIT = 3\ndef (:\n"), [1, 2, 3]);
  assert.deepEqual(await asking("go", "package m\nconst A = \n"), [1, 2]);
});

test("a line past the length the rule reads asks", async () => {
  const long = `NAMES = [${Array.from({ length: 100 }, (_, i) => `"n${i}"`).join(", ")}]\n`;
  assert.ok(long.length > 400);
  assert.deepEqual(await asking("python", `LIMIT = 3\n${long}`), [2]);
});

test("a string spread over lines in a call asks on every line it covers", async () => {
  assert.deepEqual(await asking("python", 'X = run("""\na\n""")\n'), [1, 2, 3]);
});

test("a missing grammar or runtime asks about every non-blank line, since nothing proves one inert", async (t) => {
  // Skipped instead, a broken install turned the check off for every tree-sitter language and said nothing.
  const empty = mkdtempSync(join(tmpdir(), "anatomiya-inert-"));
  t.after(() => removeTree(empty));
  const source = "# a comment\n\ndef twice(x):\n    return x * 2\n";
  assert.deepEqual(await inertLinesOf({ engine: "tree-sitter", lang: "python", source, deadline: Infinity, grammars: empty }), [false, true, false, false, true]);
});

test("an engine with no rule skips the file", async () => {
  assert.equal(await inertLinesOf({ engine: "none", lang: "python", source: "X = 1\n", deadline: Infinity }), null);
});

test("a parse past REUSE_PARSE_MS asks", async () => {
  // The deadline is the whole stop's, so a file reached after it is not read at all.
  assert.deepEqual(await asking("python", "# note\nX = 1\n", { deadline: performance.now() - 1 }), [1, 2]);
});

test("the line rules of oxc and prism answer through the same seam", async () => {
  assert.deepEqual(await asking("js", "// note\nexport const A = 1;\nexport function f() {}\n"), [3]);
  assert.deepEqual(await asking("ruby", "# note\nA = 1\ndef f; end\n"), [3]);
});

test("a member of a literal list opened inside a call asks nothing, and the line that calls asks", async () => {
  const set = 'const OVERRIDES = new Set([\n  "A",\n  // comment\n  "CLAUDE_CODE_CLIENT_DATA_URL",\n  "CLAUDE_CODE_ALLOW_OTHER_MODELS",\n]);\n';
  assert.deepEqual(await asking("js", set), [1]);
  assert.deepEqual(await asking("js", 'export const NAMES = Object.freeze([\n  "a",\n  -1,\n]);\n'), [1]);
  assert.deepEqual(await asking("js", 'run("x", [\n  1,\n]);\n'), [1]);
  // An assignment that binds no name is no argument list, so its members still ask.
  assert.deepEqual(await asking("js", 'x = {\n  a: 1,\n};\n'), [1, 2]);
  // `as const` closes the list and the call's parenthesis closes after it.
  assert.deepEqual(await asking("js", 'const KEYS = Object.freeze([\n  "a",\n] as const);\n'), [1]);
});

test("nested objects and lists in a call argument ask nothing through their closers", async () => {
  const each = 'describe.each([\n  { name: "a", value: 1 },\n  {\n    name: "b",\n    nested: [1, 2],\n    deeper: {\n      flag: true,\n    },\n  },\n])("case %s", () => {});\n';
  assert.deepEqual(await asking("js", each), [1, 10]);
  assert.deepEqual(await asking("js", "foo({\n  a: 1,\n  b: [\n    \"x\",\n  ],\n}, {\n  c: null,\n});\n"), [1]);
  assert.deepEqual(await asking("js", "Object.freeze([{\n  a: 1,\n}, {\n  b: 2,\n}]);\n"), [1]);
  // Both brackets the line opens stay open past the first object's closer.
  assert.deepEqual(await asking("js", "Object.freeze([{\n  a: 1,\n},\n{\n  b: 2,\n}]);\n"), [1]);
  assert.deepEqual(await asking("js", "x(f([\n  1,\n]))\n"), [1]);
  // The closer ends the list, so a member-shaped line after it is no member.
  assert.deepEqual(await asking("js", "foo([\n  1,\n]);\nb: 1,\n"), [1, 4]);
});

test("a call-opened list holds no function body or template, and a braced import and Ruby read as before", async () => {
  // A brace after an arrow opens a body, not a literal.
  assert.deepEqual(await asking("js", "run(() => {\n  x: [\n  ],\n});\n"), [1, 2]);
  // A template may be tagged by the line above it, here an import's value.
  assert.deepEqual(await asking("js", 'foo([\n  require("tag")\n  `x`,\n]);\n'), [1, 3]);
  assert.deepEqual(await asking("js", "foo([\n  tag\n  `x`,\n]);\n"), [1, 2, 3]);
  assert.deepEqual(await asking("js", "foo([\n  `x`,\n]);\n"), [1, 2]);
  // A braced import is read to its `from`, and leaves nothing open.
  assert.deepEqual(await asking("js", 'import a, {\n  b,\n} from "x";\n"c",\n'), [4]);
  // Ruby calls with no parentheses and opens blocks with a brace, so its rule is unchanged.
  assert.deepEqual(await asking("ruby", 'foo([\n  "a",\n])\n'), [1, 2]);
});

test("a regex literal holding /* opens no comment, so the lines after it ask", async () => {
  assert.deepEqual(await asking("js", "const trailing = /\\/*$/;\nexport function duplicate(a, b) {\n  return a + b;\n}\n/** doc */\nfunction after() {}\n"), [1, 2, 3, 6]);
  assert.deepEqual(await asking("js", 'p.replace(/^\\/*/, "");\nfunction f() {}\n'), [1, 2]);
});

test("a block comment opens only at the start of its line, and one opened after code asks on every line it runs over", async () => {
  assert.deepEqual(await asking("js", "  /* note\nfunction old() {}\n*/\nconst A = 1; /* closed */\n/* a */ /* b\nfunction older() {}\n*/\n"), []);
  // Nothing tells a comment opened after code from a regex, so its later lines are read as code.
  assert.deepEqual(await asking("js", "const a = 1; /* note\nfunction f() {}\n*/\nfunction g() {}\n"), [1, 2, 3, 4]);
});

test("a JSX comment spread over lines asks nothing through its end, and the line after it asks", async () => {
  assert.deepEqual(await asking("js", "<div>\n  {/* note\n  function old() {}\n  */}\n  <span />\n</div>\n"), [1, 5, 6]);
  assert.deepEqual(await asking("js", " { /* a\nb\n*/ }\nfunction g() {}\n"), [4]);
  // Code after the brace that ends it asks, and so does a second brace before it.
  assert.deepEqual(await asking("js", "{/* a\n*/} run();\n"), [2]);
  assert.deepEqual(await asking("js", "{{/* a\nfunction f() {}\n*/}}\n"), [1, 2, 3]);
  // The closing brace ends the literal it stands in, so the line after is no member of it.
  assert.deepEqual(await asking("js", "const A = {\n  a: 1,\n  /* note\n  */ }\nb: 1,\n"), [5]);
});

test("in a file that holds JSX, a line that opens like a comment and holds an expression in braces asks, since JSX text may be what it is", async () => {
  // Inside JSX children `//` and `/*` are text, and the braces after them run.
  assert.deepEqual(await asking("jsx", "const T = ({ items }) => (\n  <p>\n    // {items.reduce((s, i) => s + i.price, 0)}\n  </p>\n);\n"), [1, 2, 3, 4]);
  assert.deepEqual(await asking("js", "const T = () => <p>\n  /* {total(items)} */\n</p>;\n"), [1, 2, 3]);
  // Spaces inside the braces are still an expression.
  assert.deepEqual(await asking("jsx", "<p>\n  // { formatPrice(x) }\n</p>\n"), [1, 2, 3]);
  // A comment with empty braces, a doc comment, and any comment in a file that holds no JSX still ask nothing.
  assert.deepEqual(await asking("jsx", "// function old() {}\n/** @param {string} a */\n// plain\n"), []);
  assert.deepEqual(await asking("js", "// returns {a, b}\nconst A = 1;\n"), []);
  // A TypeScript or an ES module file holds no JSX, whatever its strings spell.
  assert.deepEqual(await asking("js", "const s = '</a>';\n// see {x}\n", { path: "src/a.ts" }), []);
  assert.deepEqual(await asking("js", "const s = '</a>';\n// see {x}\n", { path: "src/a.js" }), [2]);
  // A line of braces that never close is read in time, so it spends none of the budget the other files share.
  const unclosed = `<p />\n${Array.from({ length: 2500 }, () => `// {${"a{".repeat(190)}`).join("\n")}\n`;
  const started = performance.now();
  await asking("jsx", unclosed);
  assert.ok(performance.now() - started < 300, `took ${Math.round(performance.now() - started)} ms`);
});

test("a regex holding /* after a brace opens no comment", async () => {
  assert.deepEqual(await asking("js", "{ /\\/*$/.test(x) }\nfunction f() {}\n/** doc */\nfunction g() {}\n"), [1, 2, 4]);
});

test("a line comment that holds the end of a block comment asks", async () => {
  // The comment opened after code carries no state, so the code after its end stands on a line read as a comment.
  assert.deepEqual(await asking("js", "foo(); /* a\n// b */ function f() {}\n// plain\n"), [1, 2]);
  assert.deepEqual(await asking("js", "foo(); /* a\nconst B = 1; // b */ function f() {}\nconst C = 1; // plain\n"), [1, 2]);
});

test("a `//` inside a regex does not hide a template literal opened after it on the line", async () => {
  // Read as a line comment, the rest of the line is lost, and a `/*` on the template's next line opens a comment over the code below.
  const source = 'const banner = url.replace(/^https?:\\/\\//, "") + `\n/*! ${name}\n`;\nexport function realDuplicate(a, b) {\n  return a + b;\n}\n/** doc */\nconst A = 1;\n';
  const asked = await asking("js", source);
  for (const line of [1, 2, 4, 5]) assert.ok(asked.includes(line), `line ${line} asks: ${asked}`);
  // A comment after code that quotes a backtick asks too, which is the price; one on a line of its own does not.
  assert.deepEqual(await asking("js", "const A = 1; // see `x`\n// see `x`\nconst B = 2;\n"), [1]);
});

test("a Ruby string in single quotes that holds an interpolation asks, since a literal spread over lines may hold the line", async () => {
  assert.deepEqual(await asking("ruby", "sql = %(\n  name = '#{user_input}'\n)\n"), [1, 2]);
  assert.deepEqual(await asking("ruby", "A = 'plain'\nB = 'a#b'\n"), []);
});

test("a Ruby comment line that holds an interpolation asks, since a literal spread over lines may hold it", async () => {
  // Inside a heredoc, an extended regex and a percent list the line is no comment and the interpolation runs.
  assert.deepEqual(await asking("ruby", "# note\nA = <<~SQL\n#{run}\n# text #{run}\nSQL\n# after\n"), [2, 3, 4, 5]);
  assert.deepEqual(await asking("ruby", "# note\nH = /a\n#{run}\n# text #{run}\n# plain\nb/x\n"), [2, 3, 4, 6]);
  assert.deepEqual(await asking("ruby", "# note\nW = %W[\n#{run}\n# text #{run}\nplain\n]\n# after\n"), [2, 3, 4, 5]);
  assert.deepEqual(await asking("ruby", "A = 1 # the #{name} form\nB = 2 # plain\n"), [1]);
});

test("a run of spaces costs a line rule no more than one space does", async () => {
  // 300 lines of each: the import, the re-export and the typed binding, cut short after a run as long as a line may be.
  const run = " ".repeat(392);
  for (const [lang, line] of [["js", `import${run}b`], ["js", `export${run}b`], ["js", `const a:${run}b`], ["ruby", `require${run}b`]]) {
    const started = performance.now();
    assert.equal((await asking(lang, `${line}\n`.repeat(300))).length, 300, line.slice(0, 8));
    const took = performance.now() - started;
    assert.ok(took < 1000, `${line.slice(0, 8)}: ${Math.round(took)} ms for 300 lines`);
  }
});

test("in a language read as text, what follows a name costs its length once, however many names a line holds", async () => {
  // Read again from each name, or for each shorter form of a number, these took six seconds and more.
  for (const [lang, what, source] of [
    ["cpp", "classes on one line", "class A : B {}; ".repeat(25000)],
    ["haskell", "a number nothing ends", `f :: a\n${"1".repeat(40000)}!`],
    ["haskell", "a number and its dots", `f = 1${".".repeat(60000)}!`],
  ]) {
    const started = process.cpuUsage();
    assert.notEqual(await callableIn(source, lang, Infinity), null, what);
    const { user, system } = process.cpuUsage(started);
    assert.ok(user + system < 2e6, `${what}: ${Math.round((user + system) / 1000)} ms`);
  }
});

test("in a language read as text, what follows each name is read on the stop's clock too", async () => {
  const source = "class A {};\n".repeat(5000);
  const [read, whole] = [dueAfter(Infinity), dueAfter(Infinity)];
  readDefinitions(source, "cpp", lexicalFactsOf("cpp"), { deadline: read });
  assert.equal((await callableIn(source, "cpp", whole)).length, 5000);
  assert.ok(whole.read >= read.read + 10, `${whole.read} reads of the clock, ${read.read} of them for the definitions`);
  assert.equal(await callableIn(source, "cpp", dueAfter(whole.read - 1)), null);
});

test("a run of spaces or tabs reads as the one it stands for", async () => {
  assert.deepEqual(await asking("js", 'import   a,  { b }    from   "m";\nexport  *   from  "m";\nconst  A  :  Map<string,   number>   =   1;\nexport\tconst\tB\t=\t[1,\t2];\n'), []);
  // A tab inside a type is none of the characters a type is read from.
  assert.deepEqual(await asking("js", "const A: Map<string,\tnumber> = 1;\nconst B: Map<string, \t number> = 1;\n"), [1, 2]);
  assert.deepEqual(await asking("js", 'const s = "a    b";\nconst t = f("a    b");\n'), [2]);
  assert.deepEqual(await asking("ruby", "require    'm'\nA   =   [1,    2].freeze\nB =\t{ a:   1 }\n"), []);
});

/** A deadline that comes due after it was read `reads` times, and counts its reads. */
function dueAfter(reads) {
  const clock = { read: 0, valueOf: () => (clock.read++ < reads ? Infinity : -Infinity) };
  return clock;
}

test("a line rule reached after the stop's deadline asks about every non-blank line", async () => {
  assert.deepEqual(await asking("js", "// note\n\nconst A = 1;\n", { deadline: -Infinity }), [1, 3]);
  assert.deepEqual(await asking("ruby", "# note\n\nA = 1\n", { deadline: -Infinity }), [1, 3]);
  assert.deepEqual(await asking("js", "// note\n\nconst A = 1;\n", { deadline: dueAfter(1) }), [], "a file read before the clock is read again is read in time");
});

test("a line rule reads the clock as it goes, and a file it runs out on asks about every non-blank line", async () => {
  for (const [lang, note] of [["js", "// note"], ["ruby", "# note"]]) {
    const source = `${note}\n\n`.repeat(5000);
    const all = Array.from({ length: 5000 }, (_, i) => 2 * i + 1);
    const never = dueAfter(Infinity);
    assert.deepEqual(await asking(lang, source, { deadline: never }), [], "read in time, every line is inert");
    assert.ok(never.read >= 10 && never.read <= 1000, `${never.read} reads of the clock over 10,001 lines`);
    for (const reads of [1, never.read - 1]) assert.deepEqual(await asking(lang, source, { deadline: dueAfter(reads) }), all, `due after ${reads} reads`);
  }
});

test("a braced import the rule reads ahead over does not carry it past the clock", async () => {
  const block = `import {\n${"  a,\n".repeat(200)}} from "m";\n`;
  const clock = dueAfter(Infinity);
  assert.deepEqual(await asking("js", block.repeat(20), { deadline: clock }), []);
  assert.ok(clock.read >= 10, `${clock.read} reads of the clock over 4,040 lines`);
});

test("a block comment that never closes was none, so every line from its opening asks", async () => {
  assert.deepEqual(await asking("js", "// ok\nconst A = 1;\n/* note\nfunction old() {}\n*/\nconst B = 2;\n"), [], "closed, it asks nothing through its end");
  assert.deepEqual(await asking("js", "// ok\nconst A = 1;\n/* note\nfunction real() {}\n\nconst B = 2;\n"), [3, 4, 6]);
  assert.deepEqual(await asking("js", "/* a */\n{/* note\nconst B = 2;\n"), [2, 3]);
  // JSX text that starts a line with the opening: nothing under it closes one.
  assert.deepEqual(await asking("js", "const C = () => (\n  <p>\n    /* note\n    {items.map((i) => <b>{i}</b>)}\n  </p>\n);\nfunction real() {}\n"), [1, 2, 3, 4, 5, 6, 7]);
  // No line rule tells that text from a comment, so the lines down to the next end of one are given up.
  assert.deepEqual(await asking("js", "<p>\n  /* note\n</p>\nfunction lost() {}\n/** doc */\nfunction after() {}\n"), [1, 6]);
});

test("a Ruby =begin block that never ends was none, so every line from it asks", async () => {
  assert.deepEqual(await asking("ruby", "A = 1\n=begin\nnote\ndef old; end\n=end\nB = 2\n"), [], "ended, it asks nothing through its end");
  assert.deepEqual(await asking("ruby", "A = 1\n=begin\nnote\n\ndef real; end\n"), [2, 3, 5]);
});

test("a JavaScript string carried over a line by a backslash is read to its end, and a /* in it opens nothing", async () => {
  assert.deepEqual(await asking("js", 'const s = "a \\\n/* b";\nexport function real(a, b) {\n  return a + b;\n}\n/** doc */\nconst A = 1;\n'), [1, 2, 3, 4]);
  assert.deepEqual(await asking("js", "const s = 'x \\\n  y \\\n  /* glob';\nfunction real() {}\n/** doc */\n"), [1, 2, 3, 4]);
  assert.deepEqual(await asking("js", 'const s = "a \\\r\n/* b";\r\nfunction real() {}\r\n/** doc */\r\n'), [1, 2, 3], "a line that ends in a carriage return");
  assert.deepEqual(await asking("js", 'const s = "a \\" b \\\n/* c";\nfunction real() {}\n/** doc */\n'), [1, 2, 3], "an escaped quote before the backslash");
  // A quote left open with no backslash carries nothing: the line is broken, and the next ones are read as code.
  assert.deepEqual(await asking("js", 'const s = "a\nconst B = 2;\nfunction f() {}\n'), [1, 3]);
});

test("a template literal and a Ruby string run on over lines with no backslash, and a comment marker in one is text", async () => {
  assert.deepEqual(await asking("js", "const s = `a\n// note\n`;\n// after\n"), [1, 2, 3]);
  assert.deepEqual(await asking("ruby", 'A = "a\n# note\nb"\n# after\n'), [1, 2, 3]);
});

test("after a line the JavaScript rule did not read, a /* on the next line asks and opens nothing", async () => {
  // Too long to read, and it leaves a template literal open.
  const long = `const s = ${"x + ".repeat(110)}\``;
  assert.ok(long.length > 400);
  assert.deepEqual(await asking("js", `${long}\n/* text\n\`;\nfunction real() {}\n/** doc */\n`), [1, 2, 3, 4, 5]);
  // One it could not reduce: a template opened inside another's expression.
  assert.deepEqual(await asking("js", "const s = `a ${`b\n/* text\n`} c`;\nfunction real() {}\n/** doc */\n"), [1, 2, 4]);
  // The line that asked was not read either.
  assert.deepEqual(await asking("js", "x(`${a}`);\n/* a\n/* b\nfunction real() {}\n*/\n/** doc */\n"), [1, 2, 3, 4, 5]);
  // The line that ends a string spread over lines is not read past its end.
  assert.deepEqual(await asking("js", "const s = `a\n` + `b\n/* text\n`;\nfunction real() {}\n/** doc */\n"), [1, 2, 3, 4, 5, 6]);
  // Nor is the code after the end of a comment.
  assert.deepEqual(await asking("js", "/* a\n*/ const s = `x\n/* text\n`;\nfunction real() {}\n/** doc */\n"), [2, 3, 4, 5, 6]);
  // A comment that closes on its line, and one a blank line stands before, read as they do anywhere.
  assert.deepEqual(await asking("js", "x(`${a}`);\n/* closed */\nconst A = 1;\n"), [1]);
  assert.deepEqual(await asking("js", "x(`${a}`);\n\n/* note\nfunction old() {}\n*/\nconst A = 1;\n"), [1]);
  assert.deepEqual(await asking("js", "x(`${a}`);\nconst A = 1;\n/* note\nfunction old() {}\n*/\n"), [1]);
});

test("a template literal left open runs to its closing backtick, and a /* among its lines opens nothing", async () => {
  assert.deepEqual(await asking("js", "const s = `a\nplain\n/* text\n${run()}\n`;\nfunction real() {}\n/** doc */\n"), [1, 2, 3, 4, 5, 6]);
  // Closed on its line, an escaped backtick in it leaves nothing open.
  assert.deepEqual(await asking("js", "const s = `a \\` b`;\n/** doc */\nconst A = 1;\n"), []);
});
