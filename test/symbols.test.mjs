import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { commentAbove, docLine, lineAt, lineStarts, paramsText, wordOf } from "../plugins/anatomiya/lib/symbols.mjs";
import { parseFile } from "../plugins/anatomiya/lib/parse-file.mjs";
import { parseTreeFile } from "../plugins/anatomiya/lib/tree-sitter-file.mjs";
import { parseRuby } from "../plugins/anatomiya/lib/ruby.mjs";
import { needsRuby } from "./ruby-available.mjs";

test("a line is found for an offset, the first and the last included", () => {
  const starts = lineStarts("ab\ncd\n\nef");
  assert.deepEqual(starts, [0, 3, 6, 7]);
  assert.deepEqual([0, 2, 3, 6, 7, 8].map((at) => lineAt(starts, at)), [1, 1, 2, 3, 4, 4]);
});

test("the comment right above a line is read past attributes, and a blank line or code ends it", () => {
  const source = "x = 1\n// one\n// two\n@Deco()\nfn()\n\n// far\n\nfn2()\n";
  const starts = lineStarts(source);
  assert.equal(commentAbove(source, starts, 5), "// one\n// two");
  assert.equal(commentAbove(source, starts, 9), null);
  assert.equal(commentAbove(source, starts, 1), null);
});

test("a hash opens a comment only where the language says so", () => {
  const source = "class A {\n  #count = 0;\n  inc() {}\n}\n";
  assert.equal(commentAbove(source, lineStarts(source), 3), null);
  const python = "# Counts.\ndef count():\n";
  assert.equal(commentAbove(python, lineStarts(python), 2, true), "# Counts.");
});

test("a doc comment is cut to its first sentence, without markers, tags or pragmas", () => {
  assert.equal(docLine("/**\n * Compare two URLs. Ignores the hash.\n * @param a first\n */"), "Compare two URLs.");
  assert.equal(docLine("/// <summary>\n/// Generates a comb guid.\n/// </summary>"), "Generates a comb guid.");
  assert.equal(docLine("// eslint-disable-next-line\n// Keyed by page"), "Keyed by page");
  assert.equal(docLine('"""Return the engine.\n\n    Args:\n        ctx: x\n    """'), "Return the engine.");
  assert.equal(docLine("# frozen_string_literal: true"), null);
  assert.equal(docLine("// @ts-ignore"), null);
  assert.equal(docLine(null), null);
  assert.equal(docLine(`// ${"word ".repeat(40)}`).length, 100);
  // A docstring in single quotes, and one with a prefix, are read without them.
  assert.equal(docLine('"Single quoted doc."'), "Single quoted doc.");
  assert.equal(docLine('R"""Raw doc. More."""'), "Raw doc.");
  assert.equal(docLine("u'''Unicode doc.'''"), "Unicode doc.");
});

test("a docstring line that opens with a Sphinx role goes on with the sentence, and a field list ends it", () => {
  assert.equal(docLine('"""Serialize the given arguments as JSON, and return a\n:class:`~flask.Response` object.\n"""'), "Serialize the given arguments as JSON, and return a :class:`~flask.Response` object.");
  assert.equal(docLine('"""Wrap\n:py:func:`open` for a path"""'), "Wrap :py:func:`open` for a path");
  for (const field of [":param x: the path", ":return: a file", ":raises OSError: when it is gone", ":type x: `str`"]) assert.equal(docLine(`"""Open a path\n${field}"""`), "Open a path", field);
});

test("a comment written to a tool documents nothing, and a sentence that opens with the tool's name does", () => {
  for (const line of [
    "# shellcheck disable=SC2034", "// clang-format off", "// NOLINT(readability)", "# hlint ignore", "// spellchecker:disable", "// spell-checker:ignore teh", "// cspell:words foo", "// swift-format-ignore: NoLeadingUnderscores", "// solhint-disable-next-line no-inline-assembly",
    "// MARK: - Views", "// ignore: unused_element", "# vim: ft=bash", "# coding: utf-8", "// swift-tools-version:5.9", "# requires -Version 7", "# syntax=docker/dockerfile:1",
  ]) assert.equal(docLine(line), null, line);
  for (const said of [
    "ShellCheck the script a job runs.", "clang-format the given file in place.", "Hlint runner used by CI.", "Spellchecker: finds typos in a document.",
    "Mark: moves the cursor to the saved spot.", "Ignore: files the index already holds.", "Encoding: the charset a page is sent in.", "Ex: one of many.",
  ]) assert.equal(docLine(`// ${said}`), said);
});

test("a name of more than four parts keeps the one that says whose it is and the last three", () => {
  assert.equal(wordOf(["App", "One", "Two", "Three"]), "App.One.Two.Three");
  assert.equal(wordOf(["App", "One", "Two", "Three", "Four"]), "App.Two.Three.Four");
});

test("an inner doc comment documents the module it sits in, not the item below it", () => {
  const rust = "//! Crate docs.\nfn main() {}\n";
  assert.equal(commentAbove(rust, lineStarts(rust), 2), null);
  const banner = "/*! Library v1 | MIT */\nexport function f() {}\n";
  assert.equal(commentAbove(banner, lineStarts(banner), 2), null);
  // The item's own doc below the module's is still the item's.
  const both = "//! Crate.\n/// Doc of f.\nfn f() {}\n";
  assert.equal(commentAbove(both, lineStarts(both), 3), "/// Doc of f.");
});

test("a Flow file's parameters are read as written, not as the stripper blanked them", async () => {
  const r = await parseFile("// @flow\n/** Adds. */\nexport function add(a: number, b: number): number { return a + b; }\n", "src/add.js", "js");
  assert.deepEqual(r.facets.symbols, [["add", "fn", 3, null, "(a: number, b: number)", "Adds."]]);
});

test("a parameter list is one line, capped, and null where nothing was written", () => {
  assert.equal(paramsText("(a,\n    b = 1)"), "(a, b = 1)");
  assert.equal(paramsText("   "), null);
  assert.equal(paramsText(null), null);
  assert.equal(paramsText(`(${"a, ".repeat(50)})`).length, 80);
});

test("JavaScript: module-level functions, classes and their methods, and types; nothing a function holds", async () => {
  const source = [
    "/** Compare two URLs. */",
    "export function compareUrls(a, b) {",
    "  function inner() {}",
    "  return a === b;",
    "}",
    "// Keyed by page.",
    "export const toKey = (href) => href;",
    "export class Store {",
    "  #count = 0;",
    "  /** Bumps it. */",
    "  inc(by = 1) { return by; }",
    "  get size() { return 1; }",
    "}",
    "export interface Props { a: string }",
  ].join("\n");
  const r = await parseFile(source, "src/a.ts", "js");
  assert.deepEqual(r.facets.symbols, [
    ["compareUrls", "fn", 2, null, "(a, b)", "Compare two URLs."],
    ["toKey", "fn", 7, null, "(href)", "Keyed by page."],
    ["Store", "class", 8, null, null, null],
    ["inc", "method", 11, "Store", "(by = 1)", "Bumps it."],
    ["Props", "type", 14, null, null, null],
  ]);
});

test("a function a class field holds is a method of the class, and a field holding a value is not", async () => {
  const source = "export class Panel {\n  count = 0;\n  /** Opens it. */\n  handleOpen = (event) => event;\n  static make = function (x) { return x; };\n  [key]() {}\n  #hidden(a) {}\n  #inner = () => 1;\n}\n";
  const r = await parseFile(source, "src/panel.ts", "js");
  assert.deepEqual(r.facets.symbols, [
    ["Panel", "class", 1, null, null, null],
    ["handleOpen", "method", 4, "Panel", "(event)", "Opens it."],
    ["make", "method", 5, "Panel", "(x)", null],
  ]);
});

const symbolsIn = async (source, rel, lang = "js") => (await parseFile(source, rel, lang)).facets.symbols ?? [];

test("a class's overload signatures are each listed, as the method they head is", async () => {
  const source = "export class Bus {\n  on(name: string): void;\n  on(name: string, then?: () => void) {}\n}\n";
  assert.deepEqual((await symbolsIn(source, "src/bus.ts")).map(([name, kind, line]) => [name, kind, line]), [["Bus", "class", 1], ["on", "method", 2], ["on", "method", 3]]);
});

test("a function assigned to exports is a definition, one assigned to an object is its method, and a module's whole export has no name", async () => {
  const source = [
    "// Strips it.",
    "exports.unIndent = function (s) {};",
    "module.exports.trim = (s) => s;",
    "/** Sends JSON. */",
    "res.json = function json(obj) {};",
    "View.prototype.lookup = function (name) {};",
    "$.fn.modal = (options) => options;",
    "/** Sets a header. */",
    "res.set =",
    "res.header = function (field, value) {};",
    "module.exports = function (app) {};",
    "module.exports = {};",
    "exports.limit = 3;",
    "res[key] = function () {};",
    "function wire() { res.later = function () {}; }",
  ].join("\n");
  assert.deepEqual(await symbolsIn(source, "lib/a.js"), [
    ["unIndent", "fn", 2, null, "(s)", "Strips it."],
    ["trim", "fn", 3, null, "(s)", null],
    ["json", "method", 5, "res", "(obj)", "Sends JSON."],
    ["lookup", "method", 6, "View", "(name)", null],
    ["modal", "method", 7, "$.fn", "(options)", null],
    ["set", "method", 9, "res", "(field, value)", "Sets a header."],
    ["header", "method", 10, "res", "(field, value)", "Sets a header."],
    ["wire", "fn", 15, null, "()", null],
  ]);
});

test("a function handed to the call that wraps it is a definition, with what it takes where it is the first argument", async () => {
  const source = [
    "// A button.",
    "export const IconButton = React.forwardRef(({ size }, ref) => null);",
    "export const Row = memo(RowInner, (prev, next) => prev === next);",
    "export const submitNote = createThunk('note/submit', async (note) => note);",
    "export const Menu = Object.assign(memo((props) => null), { Item });",
    "export const Page = lazy(() => import('./Page'));",
    "export const typed = debounce((text) => text, 300) as Typed;",
    "exports.onCall = wrap((data) => data);",
    "class Panel { onScroll = throttle((event) => event); size = compute(3); }",
  ].join("\n");
  assert.deepEqual(await symbolsIn(source, "src/a.tsx"), [
    ["IconButton", "fn", 2, null, "({ size }, ref)", "A button."],
    ["Row", "fn", 3, null, null, null],
    ["submitNote", "fn", 4, null, null, null],
    ["Menu", "fn", 5, null, "(props)", null],
    ["Page", "fn", 6, null, null, null],
    ["typed", "fn", 7, null, "(text)", null],
    ["onCall", "fn", 8, null, "(data)", null],
    ["Panel", "class", 9, null, null, null],
    ["onScroll", "method", 9, "Panel", "(event)", null],
  ]);
});

test("a call that hands back a value defines no function, whatever callback it is given", async () => {
  const values = [
    "files.filter((f) => f.ok)", "Object.fromEntries(rows.map((r) => [r.id, r]))", "z.string().refine((s) => s !== '')", "z.custom((v) => v)", "yup.mixed().test('id', (v) => v)",
    "vi.fn(() => 1)", "vi.hoisted(() => ({}))", "createServer((req, res) => res.end())", "createContext(() => {})", "new Option('-r').argParser((r) => r)", "useQuery(() => 1)", "load().then((r) => r)", "compute(3)", "Object.assign({}, (x) => x)",
  ];
  for (const value of values) assert.deepEqual(await symbolsIn(`export const held = ${value};\n`, "src/a.ts"), [], value);
});

test("in a component's script a call makes the state the markup reads, and a function written there is one", async () => {
  const source = "<script>\nconst todos = createQuery(() => ({ key: 1 }));\nconst total = sum(() => 1);\nconst save = (row) => row;\n</script>\n";
  assert.deepEqual(await symbolsIn(source, "src/A.svelte", "svelte"), [["save", "fn", 4, null, "(row)", null]]);
});

test("a component's script block is indexed at the lines of the file", async () => {
  const r = await parseFile('<template><div/></template>\n<script setup lang="ts">\n// Formats.\nfunction fmt(d) { return d }\n</script>\n', "src/A.vue", "vue");
  assert.deepEqual(r.facets.symbols, [["fmt", "fn", 4, null, "(d)", "Formats."]]);
});

const TREE = {
  python: [
    "a.py",
    '@decorate\ndef compare_urls(a: str, b: str) -> bool:\n    """Compare two URLs."""\n    def inner(): pass\n    return a == b\n\nclass Repo(Base):\n    # Finds one.\n    def find(self, id):\n        return id\n\n# Doubles it.\ndouble = lambda x, y=2: x * y\nlimit = 3\n',
    [
      ["compare_urls", "fn", 2, null, "(a: str, b: str)", "Compare two URLs."],
      ["Repo", "class", 7, null, null, null],
      ["find", "method", 9, "Repo", "(self, id)", "Finds one."],
      // A lambda bound to a name is a function by that name; any other value is not.
      ["double", "fn", 13, null, "(x, y=2)", "Doubles it."],
    ],
  ],
  go: [
    "a.go",
    "package db\n\n// GetEngine returns the session.\nfunc GetEngine(ctx context.Context) Engine {\n\treturn nil\n}\n\ntype Server struct{}\n\n// Run starts it.\nfunc (s *Server) Run(port int) error { return nil }\n\nconst Max = 3\n\n// EOF is the end of input.\nvar EOF = errors.New(\"EOF\")\n\nfunc (l *List[T]) Push(v T) { var held = v; _ = held }\n",
    [
      ["GetEngine", "fn", 4, null, "(ctx context.Context)", "GetEngine returns the session."],
      ["Server", "type", 8, null, null, null],
      ["Run", "method", 11, "Server", "(port int)", "Run starts it."],
      ["Max", "const", 13, null, null, null],
      // A package `var` is a value other files reuse, as a Rust static is; one inside a function is not listed.
      ["EOF", "const", 16, null, null, "EOF is the end of input."],
      // A generic receiver's type is the list's, not its parameter's.
      ["Push", "method", 18, "List", "(v T)", null],
    ],
  ],
  java: [
    "A.java",
    "package p;\n\n/** Utilities for JSON. */\npublic class JSONUtils {\n  /**\n   * Parse an object.\n   */\n  @Deprecated\n  public static <T> T parseObject(String s) { return null; }\n\n  /** Makes one. */\n  JSONUtils(int depth) {}\n\n  /** Gets it. */\n  @RequestMapping(\n    value = \"/x\")\n  public void get() {}\n}\n",
    [
      ["JSONUtils", "class", 4, null, null, "Utilities for JSON."],
      // The name's line, not the annotation's above it.
      ["parseObject", "method", 9, "JSONUtils", "(String s)", "Parse an object."],
      ["JSONUtils", "method", 12, "JSONUtils", "(int depth)", "Makes one."],
      // An annotation over several lines stands between the doc and the name too.
      ["get", "method", 17, "JSONUtils", "()", "Gets it."],
    ],
  ],
  csharp: [
    "A.cs",
    "namespace X;\npublic static class CoreHelpers {\n  /// <summary>\n  /// Generates a comb guid.\n  /// </summary>\n  [Obsolete]\n  public static Guid GenerateComb() { return Guid.Empty; }\n  public CoreHelpers(int seed) {}\n}\n/// <summary>Combines two.</summary>\npublic delegate int Combine(int a, int b);\n",
    [
      ["CoreHelpers", "class", 2, null, null, null],
      ["GenerateComb", "method", 7, "CoreHelpers", "()", "Generates a comb guid."],
      ["CoreHelpers", "method", 8, "CoreHelpers", "(int seed)", null],
      ["Combine", "type", 11, null, "(int a, int b)", "Combines two."],
    ],
  ],
  rust: [
    "a.rs",
    "/// Makes a v7 uuid.\n#[inline]\npub fn uuid_v7() -> Uuid { todo!() }\n\nstruct Db;\nimpl Db {\n    /// Opens it.\n    pub fn open(path: &Path) -> Self { Db }\n}\nimpl<T> Pool<T> {\n    pub fn new(t: T) -> Self { todo!() }\n}\nimpl crate::store::Bar {\n    fn b(&self) {}\n}\nimpl Foo for (A, B) {\n    fn f(&self) {}\n}\n/// Squares it.\nmacro_rules! square {\n    ($x:expr) => { $x * $x };\n}\n/// The most it holds.\nstatic LIMIT: u32 = 3;\n",
    [
      ["uuid_v7", "fn", 3, null, "()", "Makes a v7 uuid."],
      ["Db", "type", 5, null, null, null],
      ["open", "method", 8, "Db", "(path: &Path)", "Opens it."],
      ["new", "method", 11, "Pool", "(t: T)", null],
      ["b", "method", 14, "Bar", "(&self)", null],
      // A trait implemented for a tuple names no type of its own.
      ["f", "method", 17, null, "(&self)", null],
      ["square", "fn", 20, null, null, "Squares it."],
      ["LIMIT", "const", 24, null, null, "The most it holds."],
    ],
  ],
  kotlin: [
    "A.kt",
    "package p\n\n/** Preview helper. */\nobject PreviewHelper {\n  // Wraps content.\n  fun wrap(content: String): String = content\n}\n\nclass Box(val v: Int) {\n  /** From text. */\n  constructor(text: String) : this(text.length)\n}\n\n/** Ids of users. */\ntypealias Ids = List<Int>\n",
    [
      ["PreviewHelper", "class", 4, null, null, "Preview helper."],
      ["wrap", "method", 6, "PreviewHelper", "(content: String)", "Wraps content."],
      ["Box", "class", 9, null, null, null],
      ["constructor", "method", 11, "Box", "(text: String)", "From text."],
      ["Ids", "type", 15, null, null, "Ids of users."],
    ],
  ],
  php: [
    "A.php",
    "<?php\n\n# Picks one.\nfunction helper($a, $b = 2) { return $a; }\n\nclass Role {\n  /**\n   * Get the system role.\n   */\n  public static function getSystemRole(string $name): Role { return new Role(); }\n}\n",
    [
      ["helper", "fn", 4, null, "($a, $b = 2)", "Picks one."],
      ["Role", "class", 6, null, null, null],
      ["getSystemRole", "method", 10, "Role", "(string $name)", "Get the system role."],
    ],
  ],
};

for (const [lang, [rel, source, want]] of Object.entries(TREE)) {
  test(`${lang}: each definition no function holds, with its container, parameters and doc sentence`, async () => {
    const r = await parseTreeFile(source, rel, lang, {});
    assert.equal(r.ok, true);
    assert.deepEqual(r.facets.symbols, want);
  });
}

test("ruby: methods, classes and modules, a doc that a blank line cuts off left out", needsRuby, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-symbols-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "role.rb"),
    "# frozen_string_literal: true\n\n# License header.\n\nmodule Admin\n  # Finds the system role.\n  class Role < Base\n    # Gets it.\n    def self.get_system_role(name, strict: true)\n      def inner; end\n    end\n  end\nend\n\ndef top_helper(a)\nend\n"
  );
  const { results } = await parseRuby([{ rel: "app/models/role.rb", abs: join(dir, "role.rb") }]);
  assert.deepEqual(results[0].facets.symbols, [
    ["Admin", "module", 5, null, null, null],
    ["Role", "class", 7, "Admin", null, "Finds the system role."],
    ["get_system_role", "method", 9, "Role", "(name, strict: true)", "Gets it."],
    ["top_helper", "fn", 15, null, "(a)", null],
  ]);
});

test("ruby: a doc above `private def` is read, and a file of thousands of documented methods parses at its own pace", needsRuby, async (t) => {
  // Prism's attach_comments! walked every comment against every node: 9,000 documented methods went silent past the child's clock.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-symbols-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "a.rb"), "class A\n  # Hides it.\n  private def hidden(x) = x\nend\n");
  writeFileSync(join(dir, "big.rb"), Array.from({ length: 9000 }, (_, i) => `# doc ${i}\ndef m${i}(a) # t\nend\n`).join(""));
  const { results } = await parseRuby([
    { rel: "a.rb", abs: join(dir, "a.rb") },
    { rel: "big.rb", abs: join(dir, "big.rb") },
  ]);
  const byRel = new Map(results.map((r) => [r.rel, r]));
  assert.deepEqual(byRel.get("a.rb").facets.symbols, [["A", "class", 1, null, null, null], ["hidden", "method", 3, "A", "(x)", "Hides it."]]);
  const big = byRel.get("big.rb");
  assert.equal(big.ok, true, big.error);
  assert.deepEqual(big.facets.symbols.at(-1), ["m8999", "fn", 26999, null, "(a)", "doc 8999"]);
});

test("ruby: an =begin block documents the method right below it, and a file holding bytes that are no UTF-8 keeps its docs", needsRuby, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-symbols-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "embdoc.rb"), "=begin\nDoc of a.\n=end\ndef a; end\ndef b; end\n");
  writeFileSync(join(dir, "binary.rb"), Buffer.from('# encoding: ascii-8bit\ns = "\xff" # x\n# Doc of z.\ndef z; end\n', "latin1"));
  const { results } = await parseRuby([
    { rel: "embdoc.rb", abs: join(dir, "embdoc.rb") },
    { rel: "binary.rb", abs: join(dir, "binary.rb") },
  ]);
  const byRel = new Map(results.map((r) => [r.rel, r]));
  assert.deepEqual(byRel.get("embdoc.rb").facets.symbols, [["a", "fn", 4, null, "()", "Doc of a."], ["b", "fn", 5, null, "()", null]]);
  assert.deepEqual(byRel.get("binary.rb").facets.symbols, [["z", "fn", 4, null, "()", "Doc of z."]]);
});
