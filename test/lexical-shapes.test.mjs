/** What each language's shape finds in ordinary code of that language, and what it costs on a file built to be slow. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

import { hostedBy, lexicalFactsOf } from "../plugins/anatomiya/lib/langs.mjs";
import { mask } from "../plugins/anatomiya/lib/lexical-mask.mjs";
import { readDefinitions } from "../plugins/anatomiya/lib/lexical-read.mjs";
import { hasBases, hasOwnShape, shapeOf } from "../plugins/anatomiya/lib/lexical-shapes.mjs";
import { parseLexicalFile } from "../plugins/anatomiya/lib/lexical-file.mjs";
import { reachedFrom } from "../plugins/anatomiya/lib/refs.mjs";
import { doublingRatio, LINEAR } from "./growth.mjs";
import { LEXICAL_SAMPLES } from "./lexical-samples.mjs";

const read = (source, lang) => readDefinitions(source, lang, lexicalFactsOf(lang)).definitions;
const SAMPLES = Object.entries(LEXICAL_SAMPLES);

test("each language with a shape of its own names what its sample defines, what that builds on and what it says of itself", () => {
  assert.deepEqual(hostedBy("lexical").filter((id) => hasOwnShape(id) && !LEXICAL_SAMPLES[id]), [], "a shape with no sample is read by nobody's proof");
  for (const [id, { source, defs }] of SAMPLES) {
    const said = read(source, id).map((d) => {
      const owner = d.container === null ? "" : `${d.container}.`;
      const base = hasBases(id) && d.base !== null ? ` < ${d.base}` : "";
      const doc = d.doc === null ? "" : ` // ${d.doc}`;
      return `${d.kind} ${owner}${d.name}${base}${doc}`;
    });
    assert.deepEqual(said, defs, id);
  }
});

/** Every rule of a shape, those of the names its other file promises with them. */
const rulesOf = (id) => [...shapeOf(id).rules, ...(shapeOf(id).declares?.rules ?? [])];

test("every pattern of every shape builds, each once", () => {
  // Built where it is first read, one that will not build says nothing until a file of its language is.
  for (const id of hostedBy("lexical")) {
    for (const [i, rule] of rulesOf(id).entries()) {
      const [pattern, kind] = rule;
      assert.ok(pattern instanceof RegExp && pattern.global && typeof kind === "string", `${id}, rule ${i}`);
      assert.equal(rule[0], pattern, `${id}, rule ${i} was built again`);
    }
  }
});

test("every key of every shape is one a reader asks for", () => {
  // Spelled any other way it is read by nobody, and the language loses the rule without a word.
  const lib = new URL("../plugins/anatomiya/lib/", import.meta.url);
  const read = readdirSync(lib).filter((name) => /^(?:lexical-(?!shapes)|refs|langs|inert).*\.mjs$/.test(name)).map((name) => readFileSync(new URL(name, lib), "utf8")).join("\n");
  const here = readFileSync(new URL("lexical-shapes.mjs", lib), "utf8");
  for (const id of hostedBy("lexical")) {
    for (const key of Object.keys(shapeOf(id))) {
      assert.ok(new RegExp(String.raw`(?:\.|[{,] )${key}\b`).test(read) || here.includes(`.${key}`), `${id}: nothing reads \`${key}\``);
    }
  }
});

test("a language's patterns are built when it is read, and no other's are", () => {
  // Every scan, every check and every worker that reads text loads this module. In a child, so the count starts before the one import.
  const url = new URL("../plugins/anatomiya/lib/lexical-shapes.mjs", import.meta.url).href;
  const script = `
    const Real = RegExp;
    let built = [];
    globalThis.RegExp = new Proxy(Real, { construct: (of, args) => { const pattern = new of(...args); built.push(pattern); return pattern; } });
    const { shapeOf } = await import(${JSON.stringify(url)});
    const loaded = built;
    const read = (id) => {
      built = [];
      const patterns = shapeOf(id).rules.map(([pattern]) => pattern);
      return { patterns: patterns.length, early: patterns.filter((p) => loaded.includes(p)).length, built: built.filter((p) => patterns.includes(p)).length, others: built.filter((p) => !patterns.includes(p)).length };
    };
    process.stdout.write(JSON.stringify({ swift: read("swift"), again: read("swift"), haskell: read("haskell") }));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 8000 });
  assert.equal(run.status, 0, run.stderr);
  const { swift, again, haskell } = JSON.parse(run.stdout);
  for (const [name, said] of Object.entries({ swift, haskell })) {
    assert.equal(said.early, 0, `${name}: a pattern was built with the module`);
    assert.ok(said.built > 0, `${name}: no pattern of its own was built`);
    assert.equal(said.others, 0, `${name}: another language's patterns were built with its own`);
  }
  assert.equal(again.built + again.others, 0, "read again, a language builds nothing");
});

test("each sample spells a definition in a comment and in a string, and its language reads both as neither", () => {
  for (const [id, { source }] of SAMPLES) {
    const facts = lexicalFactsOf(id);
    const { spans } = mask(source, facts);
    const holds = (kind) => spans.some((span) => span.kind === kind && /fake/i.test(source.slice(span.start, span.end)));
    assert.ok(holds("comment"), `${id}: no comment spells one`);
    // Asked by name, so a language that loses what says how it writes a string fails here.
    if (id !== "makefile") assert.ok(holds("string"), `${id}: no string spells one`);
  }
});

test("each sample of a language whose bases are read has a type with none ahead of one with its own", () => {
  // These have C's shape, which reads a base for the C++ headers that end as C's do.
  const none = ["c", "opencl", "glsl"];
  for (const [id, { source }] of SAMPLES.filter(([id]) => hasBases(id) && !none.includes(id))) {
    const types = read(source, id).filter((d) => d.kind === "class" || d.kind === "module");
    const bare = types.findIndex((d) => d.base === null);
    assert.ok(bare !== -1 && types.slice(bare).some((d) => d.base !== null), id);
  }
  const header = parseLexicalFile("#pragma once\nnamespace app {\nclass Base {\n};\nclass Stack : public Base {\n};\n}\n", "src/stack.h", "c");
  assert.deepEqual(header.hits.type_base.map((hit) => [hit.where, hit.class]), [["Stack", "Base"]]);
});

test("what a Scheme name is bound to is its value, and no list of parameters", () => {
  for (const source of ["(define twice (lambda (x) (* 2 x)))", "(define-syntax swap! (syntax-rules () ((_ a b) a)))", "(define (norm p) p)"]) {
    for (const lang of ["scheme", "racket"]) assert.deepEqual(read(source, lang).map((d) => d.params), [null], `${lang}: ${source}`);
  }
});

test("what a definition's own words keep to its file is marked as kept, and what is written beside it is not", () => {
  for (const [lang, source, kept] of [
    ["c", "#define MAX(a) (a)\nstatic int one(void) {\n}\nint two(void) {\n}\n", ["MAX", "one"]],
    ["erlang", "-record(state, {size}).\n-define(LOG(X), X).\n-type id() :: integer().\nget(X) -> X.\n", ["state", "LOG"]],
    ["commonlisp", "(defgeneric area (shape))\n(defmethod size ((s shape)) 0)\n", ["size"]],
  ]) assert.deepEqual(read(source, lang).filter((d) => d.kept).map((d) => d.name), kept, lang);
});

const reached = (files, rel) => {
  const records = new Map(files.map(([path, lang, source]) => [path, { rel: path, lang, ok: true, kind: "ok", ...parseLexicalFile(source, path, lang) }]));
  return reachedFrom(rel, records.get(rel), new Set(records.keys()), records).flatMap((r) => r.names.map((name) => `${r.file} ${name}`)).sort();
};

test("what a language writes in two files is defined in one of them, so a third still reaches it", () => {
  for (const [rel, files, expected] of [
    ["Client.m", [
      ["Policy.h", "objectivec", "@interface Policy : NSObject\n@end\n"],
      ["Policy.m", "objectivec", "@interface Policy ()\n@property int size;\n@end\n@implementation Policy\n- (void)run {\n}\n@end\n"],
      ["Client.m", "objectivec", "@implementation Client\n- (void)go {\n  Policy *p = [Policy new];\n}\n@end\n"],
    ], ["Policy.h Policy"]],
    ["View.m", [
      ["Table.h", "objectivec", "@interface Table : NSObject\n@end\n"],
      ["Table.m", "objectivec", "@interface Table () <Source,\n                    Delegate> {\n  int size;\n}\n@end\n@implementation Table\n@end\n"],
      ["View.m", "objectivec", "@implementation View\n- (void)go {\n  Table *t = [Table new];\n}\n@end\n"],
    ], ["Table.h Table"]],
    ["main.adb", [
      ["stacks.ads", "ada", "package Stacks is\n   procedure Push_It (X : Integer);\nend Stacks;\n"],
      ["stacks.adb", "ada", "package body Stacks is\n   procedure Push_It (X : Integer) is\n   begin\n      null;\n   end Push_It;\nend Stacks;\n"],
      ["main.adb", "ada", "with Stacks;\nprocedure Main is\nbegin\n   Stacks.Push_It (1);\nend Main;\n"],
    ], ["stacks.adb Stacks.Push_It", "stacks.ads Stacks"]],
    ["opens.adb", [
      ["stacks.ads", "ada", "package Stacks is\n   procedure Push_It (X : Integer);\nend Stacks;\n"],
      ["stacks.adb", "ada", "package body Stacks is\n   procedure Push_It (X : Integer) is\n   begin\n      null;\n   end Push_It;\nend Stacks;\n"],
      ["opens.adb", "ada", "with Stacks; use Stacks;\nprocedure Opens is\nbegin\n   Push_It (1);\nend Opens;\n"],
    ], ["stacks.adb Push_It", "stacks.ads Stacks"]],
    // The specification declares the routine, and calls nothing.
    ["stacks.ads", [
      ["stacks.ads", "ada", "package Stacks is\n   procedure Push_It (X : Integer);\nend Stacks;\n"],
      ["stacks.adb", "ada", "package body Stacks is\n   procedure Push_It (X : Integer) is\n   begin\n      null;\n   end Push_It;\nend Stacks;\n"],
    ], []],
    ["foo.pxd", [
      ["foo.pxd", "cython", "cdef int add_all(int a, int b)\ncdef class Shape:\n    cdef int area(self)\n"],
      ["foo.pyx", "cython", "cdef int add_all(int a, int b):\n    return a + b\ncdef class Shape:\n    cdef int area(self):\n        return 1\n"],
    ], []],
    ["bar.pyx", [
      ["foo.pxd", "cython", "cdef int add_all(int a, int b)\ncdef class Shape:\n    cdef int area(self)\n"],
      ["foo.pyx", "cython", "cdef int add_all(int a, int b):\n    return a + b\ncdef class Shape:\n    cdef int area(self):\n        return 1\n"],
      ["bar.pyx", "cython", "from foo cimport add_all, Shape\ndef run():\n    s = Shape()\n    return add_all(1, 2)\n"],
    ], ["foo.pyx Shape", "foo.pyx add_all"]],
    ["use.lisp", [
      ["protocol.lisp", "commonlisp", "(defgeneric shape-area (shape))\n"],
      ["circle.lisp", "commonlisp", "(defmethod shape-area ((s circle)) 1)\n"],
      ["use.lisp", "commonlisp", "(defun total (x) (shape-area x))\n"],
    ], ["protocol.lisp shape-area"]],
    ["my-use.el", [
      ["my-core.el", "emacslisp", "(cl-defgeneric my-render (n))\n"],
      ["my-note.el", "emacslisp", "(cl-defmethod my-render ((n my-note)) n)\n"],
      ["my-use.el", "emacslisp", "(defun my-show (x) (my-render x))\n"],
    ], ["my-core.el my-render"]],
    ["net.prc", [
      ["all.pls", "plsql", "create or replace package body tax as\n  function rate return number is\n  begin\n    return 1;\n  end;\nend tax;\n/\ncreate or replace function net_pay(p number) return number is\nbegin\n  return p;\nend;\n/\n"],
      ["net.prc", "plsql", "create or replace procedure run_it is\nbegin\n  x := net_pay(1);\nend;\n"],
    ], ["all.pls net_pay"]],
    ["main.scm", [
      ["str.scm", "scheme", "(define-library (app str)\n  (export trim-all)\n  (begin\n    (define (trim-all s)\n      (define (inner x) x)\n      s)\n    (define-record-type point (make-point x) point?)))\n"],
      ["main.scm", "scheme", "(import (app str))\n(display (trim-all \"x\"))\n"],
    ], ["str.scm trim-all"]],
    ["use.pls", [
      ["emp.pks", "plsql", "create or replace package emp_pkg as\n  function get_salary(p number) return number;\nend;\n"],
      ["emp.pkb", "plsql", "create or replace package body emp_pkg as\n  function get_salary(p number) return number is\n  begin\n    return 1;\n  end;\nend;\n"],
      ["use.pls", "plsql", "create or replace procedure run_it is\nbegin\n  x := emp_pkg.get_salary(1);\nend;\n"],
    ], ["emp.pkb emp_pkg.get_salary"]],
    ["top.v", [
      ["fifo.v", "verilog", "module fifo #(parameter D = 1) (input clk);\nendmodule\n"],
      ["ram.v", "verilog", "module ram (input clk);\nendmodule\n"],
      ["top.v", "verilog", "module top (input clk);\n  fifo #(.D(1)) u_fifo (.clk(clk));\n  ram u_ram (.clk(clk));\n  if (clk) begin\n  end\nendmodule\n"],
    ], ["fifo.v fifo", "ram.v ram"]],
    ["wide.v", [
      ["fifo.v", "verilog", "module fifo #(parameter D = 1) (input clk);\nendmodule\n"],
      ["ram.v", "verilog", "module ram (input clk);\nendmodule\n"],
      ["wide.v", "verilog", "module wide (input clk);\n  fifo\n  #(.D(1))\n  u_fifo\n  (.clk(clk));\n  ram u_ram [3:0]\n  (.clk(clk));\nendmodule\n"],
    ], ["fifo.v fifo", "ram.v ram"]],
    // Assembly offers another file its macros, and of its labels the ones a line of their own says it does.
    ["jump.S", [
      ["strlen.S", "assembly", ".globl strlen_fast\nstrlen_fast:\n  jmp done\ndone:\n  ret\n"],
      ["regs.inc.S", "assembly", ".macro save_all\n  push r1\n.endm\n"],
      ["jump.S", "assembly", "start:\n  save_all\n  call strlen_fast\n  jmp done\n"],
    ], ["regs.inc.S save_all", "strlen.S strlen_fast"]],
    ["top.vhd", [
      ["fifo.vhd", "vhdl", "entity fifo is\nend fifo;\narchitecture rtl of fifo is\nbegin\nend rtl;\n"],
      ["ram.vhd", "vhdl", "entity ram is\nend ram;\narchitecture rtl of ram is\nbegin\nend rtl;\n"],
      ["clocks.vhd", "vhdl", "entity clocks is\nend clocks;\n"],
      ["sizes.vhd", "vhdl", "package sizes is\n  constant WIDE : integer := 8;\nend sizes;\n"],
      ["top.vhd", "vhdl", "use work.sizes.all;\nentity top is\nend top;\narchitecture rtl of top is\nbegin\n  u1: fifo port map (clk => clk);\n  u2: entity work.ram(rtl) generic map (W => 8);\n  u3: component clocks port map (clk => clk);\nend rtl;\n"],
    ], ["clocks.vhd clocks", "fifo.vhd fifo", "ram.vhd ram", "sizes.vhd sizes"]],
    ["shop.move", [
      ["coin.move", "move", "module pkg::coin;\n\npublic fun mint_it(n: u64) {}\n"],
      ["shop.move", "move", "module pkg::shop;\n\nuse pkg::coin;\npublic fun buy() { coin::mint_it(1); }\n"],
    ], ["coin.move coin.mint_it", "coin.move pkg::coin"]],
  ]) assert.deepEqual(reached(files, rel), expected, rel);
});

test("a line no shape can read costs its length and no more", () => {
  for (const [name, make, lang, size] of [
    ["a name and a long blank", (n) => `run${" ".repeat(n)}x\n`, "haskell", 8000],
    ["a list of names", (n) => `x${", y".repeat(n)}\n`, "elm", 8000],
    ["a clause's parentheses", (n) => `a${"(".repeat(n)}!`, "prolog", 16000],
    ["callbacks", (n) => "function(".repeat(n), "lua", 8000],
    ["carriage returns", (n) => "\r".repeat(n), "lua", 32000],
    ["bindings nothing closes", (n) => "let f = (a, \n".repeat(n), "reason", 1000],
    ["type parameters nothing closes", (n) => "class A<T extends B<\n".repeat(n), "dart", 1000],
    ["targets on one line", (n) => `${"a ".repeat(n)}\n`, "makefile", 8000],
    ["a routine's declarations", (n) => "procedure a (b : c;\n".repeat(n), "ada", 1000],
    ["headers nothing closes", (n) => "package a (b : c\n".repeat(n), "ada", 1000],
    ["instances nothing closes", (n) => "fifo #(.a(1), \n".repeat(n), "verilog", 1000],
    ["a blank past `where`", (n) => `f(x) where ${" ".repeat(n)}x\n`, "julia", 4000],
    ["a blank past a return type", (n) => `f(x)::${" ".repeat(n)}\n`, "julia", 16000],
    ["a test and a long blank", (n) => `test${" ".repeat(n)}\n`, "zig", 16000],
    ["an inline and a long blank", (n) => `cdef inline${" ".repeat(n)}\n`, "cython", 16000],
    ["a name and a long tab", (n) => `a b${"\t".repeat(n)}\n`, "verilog", 16000],
    ["sets nothing closes", (n) => "f = { a ? { }, \n".repeat(n), "nix", 1000],
  ]) {
    const facts = lexicalFactsOf(lang);
    const ratio = doublingRatio((n) => {
      const source = make(n);
      return () => readDefinitions(source, lang, facts);
    }, size, { rounds: 1 });
    assert.ok(ratio < LINEAR, `${name}: doubling the file took ${ratio.toFixed(2)} times as long`);
  }
});
