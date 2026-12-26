import { test } from "node:test";
import assert from "node:assert/strict";

import { formatHit } from "../plugins/anatomiya/lib/find.mjs";
import { hostedBy, lexicalFactsOf } from "../plugins/anatomiya/lib/langs.mjs";
import { byBraces } from "../plugins/anatomiya/lib/lexical-braces.mjs";
import { reachesFor } from "../plugins/anatomiya/lib/lexical-calls.mjs";
import { docReader } from "../plugins/anatomiya/lib/lexical-docs.mjs";
import { lexicalFacets } from "../plugins/anatomiya/lib/lexical-facets.mjs";
import { readDefinitions } from "../plugins/anatomiya/lib/lexical-read.mjs";
import { clockOf } from "../plugins/anatomiya/lib/lexical-mask.mjs";
import { doublingRatio, LINEAR } from "./growth.mjs";
import { LEXICAL_SAMPLES } from "./lexical-samples.mjs";

const read = (source, lang) => readDefinitions(source, lang, lexicalFactsOf(lang)).definitions;
const said = (defs) => defs.map((d) => `${d.kind} ${d.container === null ? "" : `${d.container}.`}${d.name}`);
const called = (source, lang) => read(source, lang).filter((d) => d.kind === "fn" || d.kind === "method").map((d) => `${d.name}${d.params ?? ""}`);
const docsOf = (source, lang) => read(source, lang).filter((d) => d.kind === "fn" || d.kind === "method").map((d) => [d.name, d.documented, d.doc]);
/** A read given 50 ms, which must say it is past them and not go on. */
const within = (work) => {
  const started = performance.now();
  assert.throws(() => work({ deadline: performance.now() + 50 }), /past the deadline/);
  assert.ok(performance.now() - started < 1000, `stopped after ${Math.round(performance.now() - started)} ms`);
};

test("a definition carries its line, its parameters and the first sentence of its comment", () => {
  const [def] = read(`import Foo\n\n/// Trims the name. And more.\n/// - Parameter s: it\npublic func trimName(_ s: String) -> String { s }\n`, "swift");
  assert.deepEqual([def.name, def.line, def.params, def.doc, def.documented, def.hidden], ["trimName", 5, "(_ s: String)", "Trims the name.", true, false]);
  assert.equal(read("private func a() {}", "swift")[0].hidden, true);
  assert.equal(read("// swiftlint:disable all\nfunc a() {}", "swift")[0].documented, false, "a directive to a tool documents nothing");
  assert.equal(read("// far above\n\nfunc a() {}", "swift")[0].documented, false);
});

test("parameters are printed in their parentheses, with no comment in them, whatever stands between them and the name", () => {
  for (const [lang, source, expected] of [
    ["c", "int add_three(int a, int b) { return a; }", ["add_three(int a, int b)"]],
    ["shell", "deploy() { :; }", ["deploy()"]],
    ["swift", "func c<T, U>(\n  // first\n  x: T,\n  y: U\n) {}\ninit?(a: Int) {}", ["c(x: T, y: U)", "init(a: Int)"]],
    ["scala", "def f[A](x: A): A = x\ndef g = 1", ["f(x: A)", "g"]],
    ["lua", "function f(\n  a, -- the first\n  b)\nend\nM.g = function(self) end", ["f(a, b)", "g(self)"]],
    // R's name is bound to its function, and `a > (b)` is no list of type parameters.
    ["r", "gt <- function(a, b) a > (b)\nh =\n  function(x) x\nk <- \\(y) y", ["gt(a, b)", "h(x)", "k(y)"]],
    ["dart", "class A {\n  bool operator ==(Object o) => true;\n}", ["operator==(Object o)"]],
    ["julia", "add!(x) = x", ["add!(x)"]],
    // Written in groups, all of them are the list, and none is printed where one stands in no parentheses.
    ["scala", "def fold[B](z: B)(f: A => B): B\ndef g(a: Int)\n  (implicit b: B) = 1", ["fold(z: B)(f: A => B)", "g(a: Int) (implicit b: B)"]],
    // One written over several lines breaks inside its parentheses, where a space of its author's stays.
    ["scala", "def f[A](\n  fa: List[A]\n)(\n  g: A => (\n    Int, B\n  )\n)(implicit s: String = \"( \"): Int = 1", ["f(fa: List[A])(g: A => (Int, B))(implicit s: String = \"( \")"]],
    ["d", "T maxOf(T)(T a, T b) { return a; }", ["maxOf(T)(T a, T b)"]],
    ["ocaml", "let area (w : float) (h : float) = w\nlet wide (w : float) h = w", ["area(w : float) (h : float)", "wide"]],
    ["fsharp", "let area (w: float) (h: float) = w\nlet wide (w: float) h = w", ["area(w: float) (h: float)", "wide"]],
    ["lean", "def area (w : Nat) (h : Nat) : Nat := w", ["area(w : Nat) (h : Nat)"]],
    ["rocq", "Definition area (w : nat) (h : nat) : nat := w.\nDefinition wide (w : nat) {m : nat} (h : nat) : nat := w.", ["area(w : nat) (h : nat)", "wide"]],
    ["coffeescript", "add = (a, b) -> a", ["add(a, b)"]],
    ["c", "static void\nfreed\n\t(int a, int b)\n{\n}", ["freed(int a, int b)"]],
    ["fortranfree", "subroutine a(x, & ! first\n    y)\nend subroutine", ["a(x, y)"]],
    // Parameters with no parentheses are not told from what follows them.
    ["clojure", "(defn f [x] (g x))", ["f"]],
    ["tcl", "proc add {a b} { }", ["add"]],
  ]) assert.deepEqual(called(source, lang), expected, lang);
  const [def] = read("int add_three(int a, int b) { return a; }", "c");
  assert.equal(formatHit({ ...def, rel: "a.c", importers: 0, test: false }), "add_three(int a, int b)  a.c:1  fn");
});

test("a language that documents a function inside its body is read there", () => {
  const doc = (source, lang) => read(source, lang).find((d) => d.kind === "fn").doc;
  assert.equal(doc(`(defn add\n  "Adds one. More."\n  [x] x)`, "clojure"), "Adds one.");
  assert.equal(doc(`(defun add (x)\n  "Add one."\n  x)`, "emacslisp"), "Add one.");
  assert.equal(doc(`function Get-A {\n<#\n.SYNOPSIS\n  Gets A.\n.PARAMETER X\n  x\n#>\n  1\n}`, "powershell"), "Gets A.");
  assert.equal(doc(`proc add(a: int): int =\n  ## Adds.\n  a`, "nim"), "Adds.");
  assert.equal(doc(`function y = f(x)\n% Computes y.\ny = x;\nend`, "matlab"), "Computes y.");
  assert.equal(doc(`def rule(ctx):\n    """Builds it."""\n    pass`, "starlark"), "Builds it.");
  // The first string of a body with no documentation is a value.
  assert.equal(doc(`(defn add [x] "value")`, "clojure"), null);
});

test("a comment written in tags documents, by the tag its summary is under, and one that only sets something does not", () => {
  // OpenZeppelin writes every summary under `@notice` or `@dev`, and an area of it was stated to carry no doc comments.
  assert.deepEqual(docsOf("contract A {\n  /// @notice Moves it.\n  /// @param a How much.\n  function move(uint a) external {}\n  /// @inheritdoc IERC20\n  function sum() external {}\n  /**\n   * @param a What.\n   * @dev Adds it.\n   */\n  function add(uint a) external {}\n  function bare() external {}\n}\n", "solidity"), [
    ["move", true, "Moves it."], ["sum", true, null], ["add", true, "Adds it."], ["bare", false, null],
  ]);
  assert.deepEqual(docsOf("#' @title Fits it\n#' @param x Data.\nfit <- function(x) x\n\n#' @export\nrun <- function() 1\n", "r"), [["fit", true, "Fits it"], ["run", false, null]]);
  for (const list of ["// Returns: the size.", "/* Args: a the size */", "/* Parameters read from the file. */"]) assert.deepEqual(docsOf(`${list}\nint size(int a) { return a; }`, "c"), [["size", true, null]], list);
});

test("a pragma, a shebang and the comment of the definition above document nothing", () => {
  assert.deepEqual(docsOf("module A where\n\n-- | Adds.\n{-# INLINE add #-}\nadd :: Int\nadd = 1\n\n{-# INLINE sub #-}\nsub :: Int\nsub = 2\n", "haskell"), [["add", true, "Adds."], ["sub", false, null]]);
  assert.deepEqual(docsOf("#!/bin/bash\n# Deploys.\ndeploy() {\n  :\n}\n", "shell"), [["deploy", true, "Deploys."]]);
  assert.deepEqual(docsOf("struct Q {\n  /// The first.\n  [[nodiscard]] int front() { return 1; }\n  [[nodiscard]] int back() { return 2; }\n};\n", "cpp"), [["front", true, "The first."], ["back", false, null]]);
  assert.deepEqual(docsOf("class A {\n  /// Opens.\n  @objc func open() {}\n  @objc func shut() {}\n}\n", "swift"), [["open", true, "Opens."], ["shut", false, null]]);
  // It is the first definition's of the line under it.
  assert.deepEqual(docsOf("/// The list.\nstruct List { int size() { return 1; } };", "cpp"), [["size", false, null]]);
});

test("a doc is the text its language means, with none of its marks", () => {
  assert.deepEqual(docsOf("<#\n.SYNOPSIS\n  Gets a thing\n.DESCRIPTION\n  At length.\n#>\nfunction Get-Thing { 1 }\n\nfunction Get-Name { \"bob\" }\n", "powershell"), [["Get-Thing", true, "Gets a thing"], ["Get-Name", false, null]]);
  assert.deepEqual(docsOf("defmodule A do\n  @doc \"Gets the user\"\n  def get(a), do: a\n\n  @doc \"Puts it\"\n  @doc since: \"1.2\"\n  def put(a), do: a\n\n  @doc false\n  def hid(a), do: a\nend\n", "elixir"), [["get", true, "Gets the user"], ["put", true, "Puts it"], ["hid", false, null]]);
  assert.deepEqual(docsOf("(defun name () \"bob\")\n(defun add (a) \"Adds one.\" (+ a 1))\n", "commonlisp"), [["name", false, null], ["add", true, "Adds one."]]);
  // Perl's block ends over a blank line, and documents the function its heading names.
  assert.deepEqual(docsOf("package A;\n\n=head2 fetch\n\nFetches it.\n\n=cut\n\nsub fetch { 1 }\n\n=head1 NAME\n\nA - things\n\n=cut\n\nsub other { 2 }\n", "perl"), [["fetch", true, "Fetches it."], ["other", false, null]]);
});

test("a doc comment is found above what stands between it and the name: a template's line, a wrapped attribute, a macro's", () => {
  for (const [lang, source] of [
    ["cpp", "/// Adds one.\ntemplate <typename T>\nT add(T a) { return a; }"],
    ["cpp", "/// Adds one.\n[[nodiscard]]\nint add(int a) { return a; }"],
    ["cpp", "/// Adds one.\nFMT_EXPORT template <typename T>\nT add(T a) { return a; }"],
    // A macro with no semicolon is another statement, as the line between them says.
    ["cpp", "Q_DECLARE_METATYPE(Foo)\n\n/// Adds one.\nint add(int a) { return a; }"],
    ["cpp", "Q_DECLARE_METATYPE(Foo)\n\n/// Adds one.\ntemplate <typename T>\nT add(T a) { return a; }"],
    ["elixir", "defmodule A do\n  @doc \"Adds one.\"\n  @spec add(integer,\n    integer) :: integer\n  def add(a), do: a\nend"],
    ["elixir", "defmodule A do\n  @doc \"Adds one.\"\n  @spec add(a) ::\n          {:ok, a}\n          | :error\n  def add(a), do: a\nend"],
    ["erlang", "%% Adds one.\n-spec add(integer()) ->\n    integer().\nadd(X) -> X."],
    ["swift", "/// Adds one.\n@available(iOS 13,\n           macOS 10, *)\nfunc add() {}"],
    ["scala", "/** Adds one. */\n@deprecated(\n  \"x\",\n  \"y\"\n)\ndef add(a: Int) = a"],
    ["swift", "/// Adds one.\n@available(*, deprecated, message: \"\"\"\n  Use it.\n\n  Or not.\n\"\"\")\nfunc add() {}"],
    ["cpp", "class A {\npublic:\n  /// Adds one.\n  int add(int a) { return a; }\n};"],
    ["cpp", "/// Adds one.\n[[deprecated(\"x\")]]\nint add(int a) { return a; }"],
  ]) assert.deepEqual(docsOf(source, lang), [["add", true, "Adds one."]], source);
  // One that only sets something for a tool hides none above it.
  assert.deepEqual(docsOf("class A {\n  /// Adds one.\n  @Foo(1)\n  // ignore: x\n  void add() { }\n}", "dart"), [["add", true, "Adds one."]]);
  assert.deepEqual(docsOf("/// The class.\ntemplate <class T>\nclass A {\n  /// Gets it.\n  template <class U>\n  int get() { return 1; }\n};", "cpp"), [["get", true, "Gets it."]]);
  assert.equal(read("/// The class.\ntemplate <class T>\nclass A { };", "cpp")[0].doc, "The class.");
  assert.equal(read("/// The class.\nNS_SWIFT_NAME(Named)\n@interface A : NSObject\n@end", "objectivec")[0].doc, "The class.");
  // The lines of the function above are no attribute's.
  assert.deepEqual(docsOf("// Opens.\nint open(int a,\n         int b) { return a; }\nint shut(void) { return 1; }", "c"), [["open", true, "Opens."], ["shut", false, null]]);
});

test("a docstring is what its language documents by, and a comment above it, or a line to a tool, is not", () => {
  for (const [lang, source, expected] of [
    ["emacslisp", ";;;###autoload\n(defun open-it (a)\n  \"Open A.\"\n  1)\n\n;;;###autoload\n(defun shut-it () 1)", [["open-it", true, "Open A."], ["shut-it", false, null]]],
    ["clojure", ";; Section\n(defn add \"Adds one.\" [x] x)", [["add", true, "Adds one."]]],
    ["starlark", "# buildifier: disable=x\ndef add(ctx):\n    \"\"\"Adds one.\"\"\"\n    pass", [["add", true, "Adds one."]]],
    ["elixir", "defmodule A do\n  @doc \"\"\"\n  Adds one.\n\n  More.\n  \"\"\"\n  def add(a), do: a\n  @doc ~s\"Cuts.\"\n  def cut(a), do: a\nend", [["add", true, "Adds one."], ["cut", true, "Cuts."]]],
    // A comment may stand between the two, and says something of the function where nothing else does.
    ["elixir", "defmodule A do\n  @doc \"Adds one.\"\n  # credo:disable-for-next-line\n  def add(a), do: a\n\n  # Not this.\n  @doc \"\"\"\n  Cuts.\n  \"\"\"\n  # TODO: Drop it.\n  @spec cut(a) :: a\n  # Nor this.\n  def cut(a), do: a\n\n  @doc false\n  # Shared by both.\n  def hid(a), do: a\n\n  # Far.\n  @spec near(a) :: a\n  # Near.\n  def near(a), do: a\nend", [["add", true, "Adds one."], ["cut", true, "Cuts."], ["hid", true, "Shared by both."], ["near", true, "Near."]]],
    ["elixir", "defmodule A do\n  @moduledoc \"The module.\"\n  # Adds one.\n  def add(a), do: a\nend", [["add", true, "Adds one."]]],
    // Its mark may be any a sigil takes, and what is joined to it may go on below.
    ["elixir", "defmodule A do\n  @doc ~s(Adds \"one\".)\n  def add(a), do: a\n\n  @doc ~S|Cuts.|\n  def cut(a), do: a\n\n  @doc \"Fits\" <> \" it.\"\n  def fit(a), do: a\n\n  @doc \"Runs\" <>\n         \" it.\"\n  def run(a), do: a\n\n  @doc \"\"\"\n  Ends.\n  \"\"\" <> @more\n  def stop(a), do: a\nend", [["add", true, "Adds \"one\"."], ["cut", true, "Cuts."], ["fit", true, "Fits"], ["run", true, "Runs"], ["stop", true, "Ends."]]],
    // One in a module inside another is set as deep as what it documents.
    ["elixir", "defmodule A do\n  defmodule B do\n    @doc \"\"\"\n        add(x)\n\n    Adds one.\n    \"\"\"\n    def add(x), do: x\n  end\nend", [["add", true, "Adds one."]]],
    ["janet", "(defn add\n  `Adds one.`\n  [x] x)", [["add", true, "Adds one."]]],
    // Julia's opens with the call, set as code.
    ["julia", "\"\"\"\n    add(x)\n\nAdds one.\n\"\"\"\nadd(x) = x", [["add", true, "Adds one."]]],
    ["julia", "\"Adds one.\"\nadd(x) = x\n\n\"\"\"Cuts.\"\"\"\ncut(x) = x\n\n@doc raw\"\"\"\n    fit(x)\n\nFits.\n\"\"\"\nfit(x) = x", [["add", true, "Adds one."], ["cut", true, "Cuts."], ["fit", true, "Fits."]]],
    // The end of an expression above a function is none.
    ["julia", "y = \"a\" *\n    \"b\"\nadd(x) = x\n\"a\" * \"b\"\ncut(x) = x", [["add", false, null], ["cut", false, null]]],
    // This one says which function it documents.
    ["julia", "@doc \"Adds one.\" add\ncut(x) = x", [["cut", false, null]]],
    ["erlang", "-doc \"Adds one.\".\nadd(X) -> X.\n\n-doc \"\"\"\nCuts.\n\"\"\".\n-spec cut(X) -> X.\ncut(X) -> X.\n\n-doc false.\nhid(X) -> X.", [["add", true, "Adds one."], ["cut", true, "Cuts."], ["hid", false, null]]],
    // Set on a function by an attribute that says something else of it, a comment above still documents it.
    ["erlang", "%% Adds one.\n-doc #{since => \"27\"}.\nadd(X) -> X.", [["add", true, "Adds one."]]],
    ["nim", "proc add(a: int): int =\n  ## Adds one\n  ## to it.\n  a", [["add", true, "Adds one to it."]]],
  ]) assert.deepEqual(docsOf(source, lang), expected, lang);
});

test("Perl's documentation is found by its heading, wherever in the file it stands", () => {
  const pod = "=head2 other\n\n  my $x = $a->other;\n\nDoes it. More.\n\n=item C<third($x)>\n\nThe third.\n\n=head2 A->get(b)\n\nGets.\n\n=head1 run\n\nA chapter.\n\n=cut\n";
  const subs = "sub other { 2 }\nsub third { 3 }\nsub get { 4 }\nsub run { 5 }\n";
  const expected = [["other", true, "Does it."], ["third", true, "The third."], ["get", true, "Gets."], ["run", false, null]];
  assert.deepEqual(docsOf(`package A;\n${subs}1;\n${pod}`, "perl"), expected);
  assert.deepEqual(docsOf(`package A;\n${subs}1;\n__END__\n\n${pod}`, "perl"), expected);
  // An option of the same name stands in a list, and is what documents one that has no heading of its own.
  assert.deepEqual(docsOf("package A;\nsub month { 1 }\nsub year { 2 }\n1;\n\n=head2 A->new\n\n=over\n\n=item * month\n\nFrom 1 to 12.\n\n=item * year\n\nOf four digits.\n\n=back\n\n=head2 $a->month\n\nReturns the month.\n\n=cut\n", "perl"), [["month", true, "Returns the month."], ["year", true, "Of four digits."]]);
  // The comment above the function is nearer to it, and a heading inside a string is none.
  assert.deepEqual(docsOf(`package A;\n# Mine.\nsub other { 2 }\n${pod}`, "perl"), [["other", true, "Mine."]]);
  for (const heading of ["=item load $self, $id", "=item load HANDLE, LENGTH", "=item load this, count", "=item load this", "=head2 load - does it", "=head2 load \u2014 does it", "=item C<load> - does it"]) {
    assert.deepEqual(docsOf(`package A;\nsub load { 1 }\n1;\n\n${heading}\n\nLoads it.\n\n=cut\n`, "perl"), [["load", true, "Loads it."]], heading);
  }
  assert.deepEqual(docsOf("package A;\nsub A::load { 1 }\n1;\n\n=head2 load\n\nLoads it.\n\n=cut\n", "perl"), [["load", true, "Loads it."]]);
  assert.deepEqual(docsOf("package A;\nsub load { 1 }\nsub save { 2 }\n1;\n\n=item load - Loads it.\n\n=head2 See save here\n\nNo.\n\n=cut\n", "perl"), [["load", true, "Loads it."], ["save", false, null]]);
  assert.deepEqual(docsOf("package A;\nmy $x = <<'A';\n=head2 other\n\nNo.\nA\nsub other { 2 }\n", "perl"), [["other", false, null]]);
  assert.deepEqual(docsOf("package A;\n\n=head2 fetch\n\nFetches it.\n\n=cut\nsub fetch { 1 }\n", "perl"), [["fetch", true, "Fetches it."]]);
});

test("a tag, a banner and a name written over again are not the sentence under them", () => {
  for (const [lang, source, doc] of [
    ["erlang", "%% @doc Adds one.\nadd(X) -> X.", "Adds one."],
    ["c", "/**\n * @brief Adds one.\n * @param a What.\n */\nint add(int a) { return a; }", "Adds one."],
    ["c", "/*\n * add()\n *\n * Adds one.\n */\nint add(int a) { return a; }", "Adds one."],
    ["c", "/* add() */\nint add(int a) { return a; }", "add()"],
    ["c", "/************\n * Adds one.\n ************/\nint add(int a) { return a; }", "Adds one."],
    ["shell", "#######\n# add #\n#######\n# Adds one.\nadd() { :; }", "Adds one."],
    ["shell", "# add #\nadd() { :; }", "add"],
    ["c", "/*\n * add(). Adds one.\n */\nint add(int a) { return a; }", "Adds one."],
    ["abap", "*&-------*\n*& Adds one\n*&-------*\n*& More.\nFORM add.\nENDFORM.", "Adds one"],
    ["cmake", "#[====[.rst:\n.. command:: add\n\n Adds one.\n]====]\nfunction(add a)\nendfunction()", "Adds one."],
    ["erlang", "%% -*- mode: erlang -*-\n%% ----------\n%% Adds one.\nadd(X) -> X.", "Adds one."],
    ["powershell", "<#\n.SYNOPSIS\n  Adds one.\n.EXAMPLE\n  add 1\n#>\nfunction add { 1 }", "Adds one."],
    // A sentence may open on `.NET`, and a section on a word its text follows.
    ["powershell", "<#\n.SYNOPSIS\n  .NET adds one\n  .NET itself has\n.NOTES By hand.\n#>\nfunction add { 1 }", ".NET adds one .NET itself has"],
    ["lua", "--[[-- Adds one --]]\nfunction add(a) end", "Adds one"],
    ["cpp", "// clang-format off\n// @brief Adds one.\nint add(int a) { return a; }", "Adds one."],
  ]) assert.deepEqual(docsOf(source, lang), [["add", true, doc]], source);
});

test("no mark a language writes a comment in is left in its doc", () => {
  const wrong = [];
  let tried = 0;
  for (const lang of hostedBy("lexical")) {
    const { line = [], block = [], where = {} } = lexicalFactsOf(lang);
    // A mark of fixed-form source stands in the seventh column.
    const column = (mark) => (where[mark]?.includes(".{6}") ? " ".repeat(6) : "");
    const sample = LEXICAL_SAMPLES[lang]?.source;
    // One that starts its own line: a comment under `template <...>` stands inside the definition.
    const above = (def) => sample.slice(0, sample.lastIndexOf("\n", def.start) + 1);
    const first = sample && read(sample, lang).find((d) => d.kind !== "module" && !/\n(?:template .*|static int)\n$/.test(above(d)));
    if (!first) continue;
    const ahead = above(first);
    const under = (comment) => read(`${ahead}\n${comment}\n${sample.slice(ahead.length)}`, lang).find((d) => d.name === first.name && d.line > first.line);
    for (const comment of [...line.map((mark) => `${column(mark)}${mark} Adds one`), ...block.flatMap(([open, close]) => [`${open} Adds one ${close}`, `${open}\n  Adds one\n${close}`])]) {
      const def = under(comment);
      tried++;
      if (def?.doc !== "Adds one") wrong.push(`${lang} ${JSON.stringify(comment)} ${def?.doc}`);
    }
    // One that is a rule and nothing else, however long, says nothing: `(*****)`.
    for (const [open, close] of block.filter(([open, close]) => close.length > 1 && close[0] === open.at(-1))) {
      for (const rule of [0, 1, 9].map((more) => open + close[0].repeat(more) + close)) {
        const def = under(rule);
        if (def?.documented !== false) wrong.push(`${lang} ${rule} ${def?.doc}`);
      }
    }
  }
  assert.ok(tried > 150, `${tried} comments tried`);
  // These document in the body, which here says something of its own.
  assert.deepEqual(wrong.filter((one) => !/^(?:emacslisp|sage|snakemake|starlark|vyper) /.test(one)), []);
  for (const [lang, comment] of [["lua", "--[==[ Adds one. ]==]"], ["lua", "--[[-- Adds one. --]]"], ["cmake", "#[==[ Adds one. ]==]"], ["lean", "/-- Adds one. -/"], ["vhdl", "--! Adds one."], ["haskell", "-- | Adds one."]]) {
    const source = { lua: "function add(a) end", cmake: "function(add a)\nendfunction()", lean: "def add (a : Nat) := a", vhdl: "function add(a : integer) return integer is", haskell: "add :: Int -> Int\nadd a = a" }[lang];
    assert.deepEqual(docsOf(`${comment}\n${source}`, lang), [["add", true, "Adds one."]], comment);
  }
});

test("branches of an #if that each open a brace are read as one, and those that close what they open as both", () => {
  assert.deepEqual(said(read("int a(int b) {\n#ifdef X\n  if (b) {\n#else\n  if (!b) {\n#endif\n    return 1;\n  }\n  return 0;\n}\n\nint kept(void) {\n  return 2;\n}\n", "c")), ["fn a", "fn kept"]);
  assert.deepEqual(said(read("#ifdef _WIN32\nint win(void) { return 1; }\n#else\nint unix_(void) { return 2; }\n#endif\n", "c")), ["fn win", "fn unix_"]);
  // What `#if 0` holds is never compiled, so the other branch is the one kept.
  assert.deepEqual(said(read("#if 0\nint old(int a) {\n#else\nint now(int a) {\n#endif\n  return a;\n}\n", "c")), ["fn now"]);
  // Each opens the list of parameters, and one line closes it for both.
  assert.deepEqual(said(read("#if A\nint u(int a\n#else\nint u(int c\n#endif\n  , int b) {\n  return b;\n}\nint after(void) {\n  return 2;\n}\n", "c")), ["fn u", "fn after"]);
  // An `#if` at the margin closes no type.
  assert.deepEqual(said(read("struct A {\n#if os(iOS)\n  func b() {}\n#endif\n  func c() {}\n}\n", "swift")), ["class A", "method A.b", "method A.c"]);
});

test("a brace language's types are read under macros, attributes, template arguments and nested parentheses", () => {
  for (const [lang, source, expected] of [
    ["c", "typedef struct { int x; } bar_t;\nenum color { RED };\nstruct __attribute__((packed)) a { int x; };\ntypedef enum __attribute__((packed)) { A } kind_t;", ["type bar_t", "type color", "class a", "type kind_t"]],
    ["c", "DEFINE_STACK_OF(EVP_PKEY)\nextern \"C\" {\nint a(int x) { return 1; }\n}", ["fn a"]],
    ["cpp", "QT_BEGIN_NAMESPACE\n\ntemplate <typename T>\nclass QList\n{\npublic:\n  int size() const { return 1; }\n};", ["class QList", "method QList.size"]],
    ["cpp", "export template <class T> struct X { int a() { return 1; } };\nclass API_EXPORT Y final : public X<int> { };", ["class X", "method X.a", "class Y"]],
    ["cpp", "class URL final { void a() { } };\nstruct __attribute__((aligned(16))) vec4 { float x; };\nstruct alignas(alignof(double)) ab { void b() { } };", ["class URL", "method URL.a", "class vec4", "class ab", "method ab.b"]],
    ["cpp", "template <int N, enable_if_t<(N <= 3), int> = 0>\nint f(int a) { return 1; }\ntemplate <int N, bool B = (N < 3)>\nclass C { };", ["fn f", "class C"]],
    ["cpp", "template <int N, bool Small = (N < 3)>\nstruct Buf { };\ntemplate <int N, bool Big = (N > 3)>\nint add(int a) { return a; }", ["class Buf", "fn add"]],
    ["cpp", `${"REGISTER_KERNEL(op, kernel_name)\n".repeat(300)}namespace app {\nint run(int a) { return a; }\n}`, ["module app", "fn app.run"]],
    ["cpp", "struct is_small : std::integral_constant<bool, sizeof(T) == 8> { int a() { return 1; } };\nstruct has_x : decltype(test(f(0))) { int b() { return 1; } };", ["class is_small", "method is_small.a", "class has_x", "method has_x.b"]],
    ["cpp", "template <typename T>\nstruct formatter<T, enable_if_t<is_foo<T>::value>> { int parse(int a) { return a; } };\nstruct Foo<int> : Bar<int>::Type { };\nstruct SkipList<K>::Node { };", ["class formatter", "method formatter.parse", "class Foo", "class SkipList.Node"]],
    ["objectivec", "NS_ASSUME_NONNULL_BEGIN\ntypedef NS_ENUM(NSInteger, Kind) {\n  A\n};\n@implementation Foo {\n  int y;\n}\n- (void)run {\n}\n@end", ["type Kind", "method Foo.run"]],
    ["groovy", "@interface Mark {\n  class Impl implements T {\n    void go() { }\n  }\n}", ["class Mark", "class Mark.Impl", "method Impl.go"]],
    ["d", "struct Vec(T)\n{\n  T length() { return 1; }\n}\nmixin template Log(T) {\n  void log(T a) { }\n}", ["class Vec", "method Vec.length", "module Log", "fn Log.log"]],
    ["dart", "extension type Id(int v) {\n  int twice() => v * 2;\n}\nextension type const Key._(int v) implements int {\n  int thrice() => 1;\n}", ["class Id", "method Id.twice", "class Key", "method Key.thrice"]],
    ["dart", "@Component(selector: 'x', template: '..')\nclass AppComponent { }", ["class AppComponent"]],
    ["apex", "trigger AccT on Account (before insert) { }", ["type AccT"]],
    ["apex", "public with sharing Class A {\n  void go() { }\n}\nTrigger AccT On Account (before insert) { }", ["class A", "method A.go", "type AccT"]],
    ["groovy", "record Point(int x, int y) {\n  int sum() { x + y }\n}\nrecord Task(int a) implements Runnable { }", ["class Point", "method Point.sum", "class Task"]],
    ["hlsl", "cbuffer CB : register(b0) {\n  float4 a;\n};\nSamplerState Smp : register(s0) {\n  Filter = MIN;\n};\nfloat4 PS(float4 i) : SV_Target { }", ["type CB", "fn PS"]],
  ]) assert.deepEqual(said(read(source, lang)), expected, source.slice(0, 200));
});

test("a brace language's function is told from a value, a call and a conversion by what stands ahead of its name", () => {
  for (const [lang, source, expected] of [
    ["dart", "String? a(int k) => null;\nclass A {\n  int? d() { return 1; }\n}", ["fn a", "class A", "method A.d"]],
    ["vala", "[CCode (cname = \"a_run\")]\npublic string? find (int a) { return null; }", ["fn find"]],
    ["apex", "public class A {\n  @AuraEnabled(cacheable=true)\n  public static String find(String q) { return q; }\n}", ["class A", "method A.find"]],
    ["cpp", "FMT_EXPORT\ntemplate <typename T, typename U = int>\nvoid f(T a) { }\nstruct M {\n  void lock() { }\n};", ["fn f", "class M", "method M.lock"]],
    ["cpp", "class P {\n  explicit operator bool() const { return true; }\n  operator std::string() const { return s; }\n  operator unsigned long() const { return 1; }\n  operator ::testing::Matcher<T(int)>() const { return s; }\n  operator Action<R(int)>() const { return s; }\n  void *operator new(size_t a) { return b; }\n  void operator  delete [] (void *a) { }\n  bool operator ==(int a) { return true; }\n};\nlong operator\"\"_kb(long a) { return a; }", ["class P", "method P.operator new", "method P.operator delete[]", "method P.operator=="]],
    ["cpp", "int x = f(1) { }\nauto y = [](int a) { return a; };\nint g(int a) { return a; }", ["fn g"]],
    ["dart", "Map m() => {'a': g(1)};\nclass A {\n  A(List x) : y = x.map((e) => e + 1) {\n    run();\n  }\n  @Foo(() => 1)\n  void one() { run(); }\n  A Function(int) two(int a) =>\n      (int b) => this;\n}", ["fn m", "class A", "method A.A", "method A.one", "method A.two"]],
    ["groovy", "def x = 1\nvoid one() { }", ["fn one"]],
    ["groovy", "final x = of(1).zip(of(2)) { a, b -> a }\nvoid one() { }", ["fn one"]],
    // What a closure follows is a call wherever the line has assigned, or an operator stands ahead of it.
    ["groovy", "class Build {\n  static final Map TABLE = (Map) loadTable('x.csv') { row -> row }\n  static final boolean ON = WIDTH && enabledFor('ci') { it.trim() }\n  static final int AREA = WIDTH * sides.inject(0) { a, b -> a + b }\n  def kind = other instanceof kindOf(1) { it }\n  int two(String s = \"x\") { 2 }\n  @Issue(why = (1)) Map<String, List<Integer>> three(a = null) { }\n}\nprintln WIDTH * sides.sum(0) { it }\nassert ON && checkIt(2) { it }", ["class Build", "method Build.two", "method Build.three"]],
    ["groovy", "class A {\n  void go() throws IOException { }\n}", ["class A", "method A.go"]],
    ["vala", "int add (int x) ensures (result > 0) {\n  return x;\n}", ["fn add"]],
    // In C it is no word of the language's, and returns somebody's type.
    ["c", "record make(int x) {\n  return x;\n}", ["fn make"]],
    // A macro's block under an attribute is still a macro's.
    ["cpp", "[[noreturn]]\nTEST_CASE(a) { }\n[[nodiscard]] int one() { }", ["fn one"]],
    ["cpp", "struct A {\n  const char* what() const throw() { return x; }\n  void swap(A& b) noexcept(noexcept(a.swap(b))) { }\n  void held(T t) requires std::integral<T> { }\n};", ["class A", "method A.what", "method A.swap", "method A.held"]],
    // One that returns a pointer to a function is named inside the parentheses, and a parameter that is one is not.
    ["c", "int (*pick(int id))(int) {\n  return 0;\n}\nint call(int (*each)(int)) {\n  return 0;\n}", ["fn pick", "fn call"]],
    ["autohotkey", "if WinExist(\"x\") {\n}\nIf (size > 5) {\n}\nfor k, v in ReadAll(\"x\") {\n}\nSave(a) {\n} else if IsOk() {\n}\nclass Tool {\n  static Make(a) {\n  }\n}", ["fn Save", "class Tool", "method Tool.Make"]],
    ["c", `FOO(x)\n${"// a comment of forty characters or more.\n".repeat(200)}struct app { int x; };`, ["class app"]],
  ]) assert.deepEqual(said(read(source, lang)), expected, source.slice(0, 200));
});

test("a member written outside its class is that class's, whatever its template arguments, and what a function holds is nobody's", () => {
  for (const [source, expected] of [
    ["namespace n {\ntemplate <typename M>\nvoid Sink<M>::log(int m) { }\nbool Slice::operator==(int b) { return true; }\n}\nclass Sink { };", ["module n", "method Sink.log", "fn Slice.operator==", "class Sink"]],
    ["SparseArray<V>& SparseArray<V>::operator=(int b) { return *this; }", ["fn SparseArray.operator="]],
    ["void a::SkipList<K, C<D>>::Iterator<E>::Next(int a) { }", ["fn Iterator.Next"]],
    ["namespace app {\nclass Vec {\n public:\n  using iterator = int*;\n};\nusing Id = int;\n}\nvoid f() {\n  using Local = int;\n}\nusing Out = int;", ["module app", "class app.Vec", "type Vec.iterator", "type app.Id", "fn f", "type Out"]],
    ["namespace app {\ntypedef struct { int a; } b_t;\n#define MAX(a) a\n}", ["module app", "type app.b_t", "fn MAX"]],
  ]) assert.deepEqual(said(read(source, "cpp")), expected, source);
  assert.deepEqual(called("template <typename M>\nvoid Sink<M>::log(int m) { }", "cpp"), ["log(int m)"]);
});

test("a preprocessor's line is read off the source, past a comment inside it and a byte order mark", () => {
  assert.deepEqual(said(read("#ifdef W\nint a(void) { return 1; }\n#else\n#define RUN(x) \\\n  do { \\\n    /* one \\\n     * two */ \\\n    x; \\\n  } while (0)\nint b(void) { return 2; }\n#endif", "c")), ["fn a", "fn RUN", "fn b"]);
  const [def] = read("\uFEFF#include \"a.h\"\n/// Runs it.\nint run(int a) { return a; }", "c");
  assert.deepEqual([def.name, def.kept, def.doc], ["run", false, "Runs it."]);
  // One branch leaves a parenthesis open, so both together would close nothing.
  assert.deepEqual(said(read("int a(int b) {\n#ifdef X\n  f((b);\n#else\n  f(b);\n#endif\n  return 1;\n}\nint c(void) { return 2; }", "c")), ["fn a", "fn c"]);
});

test("a definition is hidden where its language says it is private, before its name, after it or in a label above", () => {
  const hidden = (source, lang) => read(source, lang).filter((d) => d.hidden).map((d) => d.name);
  assert.deepEqual(hidden("class A {\n  int a() { return 1; }\npublic:\n  int b() { return 1; }\nprivate:\n  int c() { return 1; }\n};\nstruct B {\n  int d() { return 1; }\nprivate:\n  int e() { return 1; }\n};\nint f() { return 1; }", "cpp"), ["a", "c", "e"]);
  assert.deepEqual(hidden("contract A {\n  function a() private {}\n  function b() internal {}\n  function c(uint d) public { uint private_ = 1; }\n}", "solidity"), ["a"]);
  assert.deepEqual(hidden("Private Sub A()\nEnd Sub\nPublic Sub B()\nEnd Sub", "visualbasicnet"), ["A"]);
  assert.deepEqual(hidden("class A {\n  void a() { }\n  private void b() { }\n}", "groovy"), ["b"]);
  assert.deepEqual(hidden("(defn- a [x] x)\n(defn ^:private b [x] x)\n(defn ^{:doc \"x\" :private true} c [x] x)\n(defn d [x] x)", "clojure"), ["a", "b", "c"]);
  assert.deepEqual(hidden("private extension String {\n  func a() {}\n}\nextension Int {\n  func b() {}\n}", "swift"), ["a"]);
  const kept = (source, lang) => read(source, lang).filter((d) => d.kept).map((d) => d.name);
  assert.deepEqual(kept("fileprivate func a() {}\ninternal func b() {}", "swift"), ["a"]);
  assert.deepEqual(kept("private extension String {\n  func a() {}\n}\nextension Int {\n  func b() {}\n}", "swift"), ["a"]);
  assert.deepEqual(kept("(defn ^:private a [x] x)\n(defn b [x] x)", "clojure"), ["a"]);
  assert.deepEqual(kept("Private Sub A()\nEnd Sub\nPublic Sub B()\nEnd Sub", "visualbasicnet"), ["A"]);
  assert.deepEqual(kept("defmodule A do\n  defp a(x), do: x\n  def b(x), do: x\nend", "elixir"), ["a"]);
  assert.deepEqual(kept("static int a(void) { return 1; }\nint b(void) { return 1; }", "c"), ["a"]);
  // What a call takes is that call's, and what a file binds is every other's.
  assert.deepEqual(kept("merge <- new_generic(\n  fun = function(new, old) new\n)\nempty <- function(x) x\nshout = function(x) x", "r"), ["fun"]);
  // A class's static method is every other file's to call.
  assert.deepEqual(kept("class A {\npublic:\n  static int a() { return 1; }\n};", "cpp"), []);
});

test("what a class or a module holds is told by its lines, past the ones that only carry a header on", () => {
  for (const [lang, source, expected] of [
    ["ocaml", "module A : sig\n  val a : int\nend = struct\n  let f x = x\nend\nlet g x = x", ["module A", "fn A.f", "fn g"]],
    ["ocaml", "module Make (H : S) =\nstruct\n  let f x = x\nend\nmodule B : S\n= struct\n  let h x = x\nend\nlet g x = x", ["module Make", "fn Make.f", "module B", "fn B.h", "fn g"]],
    ["plsql", "create or replace package body \"HR\".\"TAX\" as\n  function rate(a number) return number is\n  begin\n    return 1;\n  end;\nend;\n/\ncreate or replace function net_pay(p number) return number is\nbegin\n  return 1;\nend;\n/", ["module HR.TAX", "fn HR.TAX.rate", "fn net_pay"]],
    // The word that opens a body stands under the name of what it opens, and so may anything ahead of it.
    ["ada", "package A\n  with Preelaborate\nis\n   type T is null record;\n   function P\n   (X : T)\n   return T\n   is\n      procedure Q is\n      begin\n         null;\n      end Q;\n   begin\n      return X;\n   end P;\n   procedure R is null;\nend A;", ["module A", "type A.T", "fn A.P", "fn A.R"]],
    ["vhdl", "package body p is\n  function outer(a : integer)\n    return integer\n  is\n    function near(b : integer) return integer is\n    begin\n      return b;\n    end function;\n  begin\n    return near(1);\n  end function;\n  procedure next_one is\n  begin\n  end procedure;\nend package body;", ["fn p.outer", "fn p.next_one"]],
    ["plsql", "create or replace function net_pay(p number)\nreturn number\nauthid definer\nis\n  function near(a number) return number is\n  begin\n    return a;\n  end;\nbegin\n  return near(p);\nend;\n/", ["fn net_pay"]],
    ["plsql", "create or replace type body money as\nmember function size_of return number is\nbegin\n  return 1;\nend;\nstatic procedure reset is\nbegin\n  null;\nend;\nend;\n/\ncreate or replace procedure run_it is\nbegin\n  null;\nend;\n/", ["method money.size_of", "method money.reset", "fn run_it"]],
    // `and` goes on with the `let` at its own indent, not with the type inside it.
    ["ocaml", "let rec f x =\n  let module M = struct\n    type t = int\n  end in\n  g x\nand g y = f y\ntype a = int\nand b = string", ["fn f", "fn g", "type a", "type b"]],
    // And before a name in capitals with the module above it.
    ["ocaml", "module rec Tree : S = struct\n  type t = Leaf\n  let size x = x\nend\nand Forest : S = struct\n  type t = int\n  and u = string\n  let trees x = x\nend\nand Make (H : S) = struct\n  let build x = x\nend", ["module Tree", "type Tree.t", "fn Tree.size", "module Forest", "type Forest.t", "type Forest.u", "fn Forest.trees", "module Make", "fn Make.build"]],
    ["perl", "package Foo;\n{\n  package Other;\n  sub two { 1 }\n}\nsub three { 1 }\npackage Block {\n  sub in { 1 }\n}\nsub four { 1 }", ["module Foo", "module Other", "fn Other.two", "fn Foo.three", "module Block", "fn Block.in", "fn Foo.four"]],
    ["swift", "class A\n{\n\tfunc a() {}\n        func b() {}\n}\nfunc c() {}", ["class A", "method A.a", "method A.b", "fn c"]],
  ]) assert.deepEqual(said(read(source, lang)), expected, source);
  // A module's base is its own, and not the next one's.
  assert.deepEqual(read("defmodule A do\nend\ndefmodule B do\n  use GenServer\nend", "elixir").map((d) => d.base), [null, "GenServer"]);
  // A bracket is part of R's name, and only a mark around SQL's.
  assert.deepEqual([read("`[.foo` <- function(x) x", "r")[0].name, read("create table [dbo].[a b] (id int);", "sql")[0].name], ["[.foo", "a b"]);
});

test("a form a Lisp is told to skip defines nothing, and one it is only told something about does", () => {
  for (const [lang, source, expected] of [
    ["clojure", "(ns app)\n\n#_\n(do\n  (defn one [x] x)\n  (defn two [x] x))\n\n#_\n;; Not yet.\n(defn three [x] x)\n\n(do\n  #_\n  (defn four [x] x)\n  (defn five [x] x))\n\n#_{:clj-kondo/ignore [:unused]}\n(defn six [x] x)\n\n#_:clj-kondo/ignore\n(defn seven [x] x)", ["module app", "fn app.five", "fn app.six", "fn app.seven"]],
    ["racket", "#;\n(define (one x)\n  x)\n(define (two x) x)\n\n#;(define (three x) x)\n(define (four x) x)", ["fn two", "fn four"]],
  ]) assert.deepEqual(said(read(source, lang)), expected, lang);
});

test("a language nobody described is read by the words most languages declare with, or by braces where none of them is there", () => {
  const facts = { line: ["//"], strings: [['"', '"']] };
  const generic = (source) => said(readDefinitions(source, "no-such-language", facts).definitions);
  assert.deepEqual(generic(`class A {\n  func b(x) {\n    func c() {}\n  }\n}\nfn d() {}`), ["class A", "method A.b", "fn d"]);
  assert.deepEqual(generic(`int add(int a) {\n  return sub(a);\n}\nstruct P {\n  int x;\n};`), ["fn add", "class P"]);
  // Nothing here declares anything, and a call or a block is not taken for one.
  for (const source of [`if (a) {\n}\nwhile (b) {\n}`, `run(a) {\n}`, `x = function(a) {\n}`, `class = 1`, `return call(a) {\n}`, `x when ready(a) {\n}`, `run [--file(a)] {\n}`, `run --file(-f) {\n}`, `static lambda(a) {\n}`]) assert.deepEqual(generic(source), [], source);
});

test("the shared shape names a function and not what it answers with, and a type by the word `type`", () => {
  for (const [lang, source, expected] of [
    ["scilab", "function total = add_item(total, price)\nendfunction\nfunction [a, b] = two(x)\nendfunction\nfunction y = pi_twice\nendfunction\nfunction r = %s_plus(a, b)\nendfunction\nfunction show()\nendfunction", ["fn add_item", "fn two", "fn pi_twice", "fn show"]],
    ["seed7", "const func integer: addItem (in integer: price) is func\nconst func array string: names is func\nconst func string: (in complex: n) sci (in integer: p) is func", ["fn addItem", "fn names"]],
    ["minizinc", "function int: twice(int: p) = 2 * p;\nfunction array [int] of var int: spread(array [int] of int: xs);", ["fn twice", "fn spread"]],
    // A type or a body after the name, or the name's own colon, leaves the name where it was.
    ["luau", "function Cart:add(x)\nend\nexport type Line<T> = { price: T }\nlocal t = type(x)\ntype = 1", ["fn Cart.add", "type Line"]],
    ["pan", "function size_of = {\n};", ["fn size_of"]],
    ["alloy", "fun items: Cart {\n}\nfun held[c: Cart]: Item {\n}", ["fn items", "fn held"]],
    ["ballerina", "public type Config record {|\n    string url;\n|};\ntype Handler Basic|Bearer;\npublic type Filter service object {\n    public function pass(int a) returns int;\n};\nfunction f(any a) {\n    type of(a);\n}", ["type Config", "type Handler", "type Filter", "fn Filter.pass", "fn f"]],
  ]) assert.deepEqual(said(read(source, lang)), expected, lang);
});

test("what a Lua module's builder hangs on the table it hands back is the module's, and its own helpers are not", () => {
  const built = "local function new(self)\n  local _REQUEST = {}\n  local function trim(s) end\n  function _REQUEST.get_scheme()\n  end\n  function _REQUEST:close()\n  end\n  return _REQUEST\nend\n";
  assert.deepEqual(said(read(built, "lua")), ["fn new", "fn _REQUEST.get_scheme", "fn _REQUEST.close"]);
  assert.deepEqual(said(read("describe('a', function()\n  function M.helper()\n  end\nend)\n", "lua")), [], "a callback's are its own");
  const patched = "local helpers = require('spec.helpers')\nlocal function prepare(self)\n  helpers.admin_client = function(timeout)\n  end\n  function os.execute(cmd)\n  end\nend\n";
  assert.deepEqual(said(read(patched, "lua")), ["fn prepare"], "what is written over another file's, or the language's");
});

test("a file reaches for what it calls and for the types it names, each with its owner, and for nothing of its own", () => {
  const reaches = (source, lang) => {
    const { code, definitions, shape } = readDefinitions(source, lang, lexicalFactsOf(lang));
    return reachesFor(code, definitions, shape, source, lang);
  };
  for (const [lang, source, expected] of [
    ["lua", "if (a) then\n  trim_it(a)\nend\nprintf(a)\nwhile (b) do end", ["trim_it"]],
    ["swift", "func own() {}\nfunc f() {\n  own()\n  self.near()\n  self.router.far()\n  list(1).next()\n}", ["?.far", "list", "?.next"]],
    // A word that calls nothing alone, or says too little, is a name under an owner.
    ["lua", "local log = require(\"app.log\")\nlog.debug(x)\nlog.id(x)\nid(x)\nx:new()", ["log.debug", "log.id", "x.new"]],
    ["lua", "local c = require(\"app.cmd\")\nlocal d = require(\"app.sql\").inner\nc.launch(x)\nd.start(x)", ["cmd.launch", "sql.inner.start"]],
    ["zig", "const fs = @import(\"lib/fs.zig\");\nfn f() void {\n  fs.start(1);\n  _ = @max(1, 2);\n}", ["fs.start"]],
    ["scala", "import cats.{Monad, Eq => Same}\nimport cats.data.Chain\ndef f = Monad.lift(1)\ndef g = Same.of(1)\ndef h = Chain.one(1)", ["cats.Monad.lift", "cats.Eq.of", "cats.data.Chain.one"]],
    ["elixir", "defmodule A do\n  alias Ecto.{Changeset}\n  import Kernel, except: [to_string: 1]\n  def f(x), do: Changeset.cast(x, valid?: true)\nend", ["Ecto.Changeset.cast"]],
    ["haskell", "import qualified Data.Map as M\nimport qualified Utils as U\nf x = M.lookup x (U.trimIt x)", ["Data.Map.lookup", "Utils.trimIt"]],
    ["clojure", "(ns app.core (:require [app.utils :as u]))\n(defn f [x] (u/squish x))", ["app.utils/squish"]],
    ["dart", "import 'src/text_util.dart' as t;\nvoid f() { t.squish(1); }", ["text_util.squish"]],
    ["elixir", "defmodule A do\n  def f(x) do\n    total = count_all(x)\n    total\n  end\nend", ["count_all"]],
    ["perl", "with 'App::Role::Logs';", ["App.Role.Logs"]],
    ["erlang", "-module(a).\n-compile(export_all).\nf() -> run_it(1).", ["run_it"]],
    ["shell", "log::own() { :; }\nlog::own x\nlog::info x", ["log::info", "log.info"]],
    // Each way a language calls with something between the name and its parentheses, or with no parentheses at all.
    ["cpp", "int f(int a) { return absl::bit_cast<int>(a) + make_thing<std::vector<int>>(a) + v.template get_as<int>() + (i<low && a>(b)); }", ["absl.bit_cast", "make_thing", "?.get_as"]],
    ["dart", "void f() { blocTest<A, B>('x'); }", ["blocTest"]],
    ["scala", "def f = makeThing[Int](x) + retryAll { 1 }", ["makeThing", "retryAll"]],
    ["swift", "func f() {\n  try await withApp { app in }\n  if ready_now { }\n  for one in all_of { }\n  var size: Int { get { 1 } }\n}", ["withApp"]],
    ["groovy", "def f() { runDataflow { 1 } }\ninterface Shape { }", ["runDataflow"]],
    ["julia", "f(xs) = shape_area.(xs)", ["shape_area"]],
    // A word handed to a command is none, nor is a value, a pattern or a list's.
    ["shell", "TERM=screen npm run build\nfor name in build; do deploy_it x; done\nout=\"$(fetch_it x)\"\ncase $1 in\n  build) A=1 trim_it;;\nesac\nplugins=(screen build)\nrun -0 check_it", ["deploy_it", "fetch_it", "trim_it", "check_it"]],
    ["elixir", "defmodule A do\n  def f(x), do: notify(x, :insert, Foo.bar(x))\nend", ["notify", "Foo.bar"]],
    ["clojure", "(defn f [r] (= 404 (:status r) (app/go r)))", ["app/go"]],
    ["lua", "table.concat(a)\nlocal isempty = require(\"table.isempty\")\nisempty(a)\nlocal trim = util.trim_it\ntrim(a)", ["util.trim_it", "isempty.isempty"]],
    ["lua", "local table = require(\"kong.tools.table\")\ntable.merge(a)", ["table.merge"]],
    // A type in lower case, after the word that declares it, and one C++ makes from another.
    ["c", "struct later;\nint f(struct window_pane *wp, enum color c) { return 1; }", ["#.window_pane", "#.color"]],
    ["cpp", "void f(memory_buf_t &a) { }", ["memory_buf_t"]],
    ["objectivec", "@implementation A\n- (void)go {\n  [[Cache sharedCache] clear];\n}\n@end", ["Cache.sharedCache"]],
    ["ocaml", "module U = Utils\nlet y = List.map ~f:Text.trim_it (U.squish l)\nlet z (runner:Runner.t) = 1", ["Text.trim_it", "Utils.squish", "Runner"]],
    ["ocaml", "open Io\nlet y = read_all 1", ["Io", "read_all"]],
    ["cpp", "using namespace ui;\nnamespace fs = util::files;\nusing V = util::Vec;\nint f() { return fs::load_it(1) + V::make_it(); }", ["ui", "util.files.load_it", "util.Vec.make_it"]],
    ["erlang", "-module(a).\n-import(db, [read_all/1]).\nf() -> read_all(1).", ["db", "read_all"]],
    ["fortranfree", "program p\n  use text_util, only: shout\n  use, intrinsic :: iso_c\n  call shout('x')\nend program", ["text_util"]],
    ["systemverilog", "module top;\n  import text_util::*;\nendmodule", ["text_util"]],
    ["pascal", "program P;\nuses text_util, SysUtils;\nbegin\nend.", ["text_util", "SysUtils"]],
    ["vimscript", "call plug#install('x')", ["plug#install"]],
    // One renamed or left out is said of its owner alone, and one brought in by name is used.
    ["scala", "import foo.Bar, shapeless.{Lazy => SLazy, Hidden => _}\ndef f = SLazy.mk(1)", ["foo.Bar", "shapeless.Lazy", "shapeless.Lazy.mk"]],
    ["groovy", "import static test.ScriptHelper.runFlow\ndef f() { 1 }", ["test.ScriptHelper.runFlow"]],
    ["haskell", "import qualified Data.Text\n  as T\nimport Text.Pandoc\nimport qualified Data.Text as Text\nf x = T.strip_it x", ["Data.Text.strip_it", "Text.Pandoc"]],
    // A function written inside another is the file's own.
    ["scala", "class Spec {\n  def run() = {\n    val f = new Filter { def near(x: Int) = x }\n  }\n}", ["Filter"]],
    ["ada", "procedure P is\n   Total : Integer;\n   procedure Near\n     (X : Integer) is\n   begin\n      null;\n   end Near;\n   procedure Own is\n   begin\n      null;\n   end Own;\nbegin\n   Near (1);\n   Own;\n   Put_It (Total);\nend P;", ["Put_It"]],
    ["plsql", "create or replace procedure p is\n  procedure near(a number) is\n  begin\n    null;\n  end;\n  procedure own is\n  begin\n    null;\n  end;\nbegin\n  near(1);\n  own;\n  put_it(1);\nend;\n/", ["put_it"]],
    ["vhdl", "package body p is\n  procedure outer(a : integer) is\n    procedure near(b : integer) is\n    begin\n    end procedure;\n  begin\n    near(1);\n    put_it(1);\n  end procedure;\nend package body;", ["put_it"]],
    // What a trigger of Postgres's runs is a call, though the same word declares one.
    ["plpgsql", "create trigger t before update on e for each row execute procedure notify_it();", ["notify_it"]],
    ["plpgsql", "create trigger t before update on e for each row execute function notify_it();", ["notify_it"]],
    ["plpgsql", "create function own() returns trigger as $$ begin end; $$;\ncreate trigger t before update on e for each row\n  execute function own();\nselect put_it(1);", ["put_it"]],
    ["perl", "extends 'Animal';", ["Animal"]],
    ["zig", "pub const cfg = @import(\"config.zig\");\nfn f() void {\n  cfg.loadIt();\n}", ["config.loadIt"]],
    ["elixir", "defmodule A do\n  require App.Log, as: L\n  def f(x), do: L.info(x)\nend", ["App.Log.info"]],
  ]) {
    const words = reaches(source, lang);
    for (const word of expected) assert.ok(words.includes(word), `${lang}: ${word} in ${words.join(" ")}`);
    for (const word of ["if", "while", "printf", "own", "near", "id", "max", "Monad.lift", "except", "valid", "total", "export_all", "u.squish", "log::own", "low", "ready_now", "all_of", "get", "Shape", "screen", "name", "build", "insert", "status", "table.concat", "isempty", "later", "f.Text.trim_it", "runner.Runner", "iso_c", "Lazy", "Hidden", "Total", "Near", "Own"]) assert.ok(!words.includes(word), `${lang}: ${word} in ${words.join(" ")}`);
  }
  // One generated table sends neither more names nor longer ones than a file a person wrote.
  for (const [lang, call] of [["lua", (i) => `x.y${i}(1)\n`], ["r", (i) => `foo.bar${i}(1)\n`], ["shell", (i) => `x.y${i}\n`]]) {
    assert.ok(reaches(Array.from({ length: 4000 }, (_, i) => call(i)).join(""), lang).length <= 1500, lang);
  }
  assert.deepEqual(reaches(`local X = require("${"a".repeat(1000)}")\nX.start(1)`, "lua"), []);
});

test("text built to be slow costs its length and no more, in a definition, its doc and its calls", () => {
  const cases = [
    ["template arguments", (n) => `${"A<a>::".repeat(n)}(`, "cpp", 8000],
    ["arguments that never close", (n) => `${"a<b<".repeat(n)}(`, "cpp", 8000],
    ["parameter lists", (n) => `${"a() ".repeat(n)}{`, "cpp", 8000],
    ["type words", (n) => `${"struct a(b(c(d)))".repeat(n)}{`, "cpp", 2000],
    ["macros ahead of a function", (n) => `${"AB(c)\n".repeat(n)}int f() {}`, "cpp", 8000],
    ["bodies in bodies", (n) => "namespace a { using b = c; ".repeat(n), "cpp", 2000],
    ["arrows", (n) => "=> {".repeat(n), "dart", 8000],
    ["headings", (n) => `${"sub a { 1 }\n".repeat(n)}=pod\n${"=item a\nx\n".repeat(n)}`, "perl", 3000],
    ["one heading", (n) => `=head2 ${"a:".repeat(n)}`, "perl", 20000],
    ["comments above a function", (n) => `${"// a\n".repeat(n)}int f() {}`, "cpp", 8000],
    ["spaces in a comment", (n) => `/** ${" ".repeat(n)}a */\nint f() {}`, "cpp", 40000],
    ["spaces past a docstring", (n) => `defmodule A do\n  @doc "a"${" ".repeat(n)}x\n  def a(b), do: b\nend`, "elixir", 40000],
    ["attributes that never close", (n) => "@a(\n".repeat(n), "swift", 4000],
    ["parameters with comments", (n) => `function f(${"a, -- b\n".repeat(n)})`, "lua", 4000],
    ["names joined by dashes", (n) => "a-".repeat(n), "elixir", 20000],
    ["spaces in a binding", (n) => `local a = b.c${" ".repeat(n)}x`, "lua", 40000],
    ["spaces in an import", (n) => `import a.b${" ".repeat(n)}x`, "scala", 40000],
    ["type arguments of a call", (n) => "a<b, ".repeat(n), "cpp", 8000],
    ["words on a line of a script", (n) => "a=b ".repeat(n), "shell", 8000],
    ["blocks handed to calls", (n) => "a { ".repeat(n), "swift", 8000],
    ["groups of an import", (n) => `import a${", b.c.{d".repeat(n)}`, "scala", 4000],
    ["spaces before what is loaded", (n) => `local a = require${" ".repeat(n)}x`, "lua", 40000],
  ];
  for (const [name, make, lang, size] of cases) {
    const facts = lexicalFactsOf(lang);
    const ratio = doublingRatio((n) => {
      const source = make(n);
      return () => {
        lexicalFacets(source, lang, readDefinitions(source, lang, facts));
      };
    }, size, { rounds: 1 });
    assert.ok(ratio < LINEAR, `${name}: doubling the file took ${ratio.toFixed(2)} times as long`);
  }
});

test("a read past its deadline stops there, in the mask, the rules, the braces and the comments", () => {
  const definitions = "int f(void) { return 1; }\n".repeat(150000);
  within((options) => readDefinitions(definitions, "c", lexicalFactsOf("c"), options));
  const comments = `${"// a\n".repeat(200000)}int f(void) { return 1; }`;
  within((options) => readDefinitions(comments, "c", lexicalFactsOf("c"), options));
  const passed = /past the deadline/;
  // Nothing here is a comment or a string, so the rules are the first to ask the clock.
  assert.throws(() => readDefinitions("function a() end", "lua", lexicalFactsOf("lua"), { deadline: -Infinity }), passed);
  const source = `${"// a\n".repeat(300)}int f(void) { return 1; }`;
  const { code, spans, starts, shape } = readDefinitions(source, "c", lexicalFactsOf("c"));
  assert.throws(() => byBraces(source, code, shape, clockOf(-Infinity)), passed);
  const doc = docReader({ source, code, starts, spans, defined: new Set([301]), shape, facts: lexicalFactsOf("c"), tick: clockOf(-Infinity) });
  const at = source.indexOf("f(void)");
  assert.throws(() => doc({ kind: "fn", name: "f", at, head: source.indexOf("int f"), before: "int " }, at + 1), passed);
});

test("a comment of any number of lines is read, whichever way it is written", () => {
  for (const comment of [`/*\n${"\n".repeat(200000)}Adds one.\n*/`, `${"//\n".repeat(200000)}// Adds one.`]) {
    assert.deepEqual(docsOf(`${comment}\nfunc a() {}`, "swift"), [["a", true, "Adds one."]]);
  }
});
