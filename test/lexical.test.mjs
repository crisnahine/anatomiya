import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { ENGINES, hostedBy, LANGUAGES, lexicalFactsOf } from "../plugins/anatomiya/lib/langs.mjs";
import { mask } from "../plugins/anatomiya/lib/lexical-mask.mjs";
import { readDefinitions } from "../plugins/anatomiya/lib/lexical-read.mjs";
import { lexicalFacets } from "../plugins/anatomiya/lib/lexical-facets.mjs";
import { readingOf } from "../plugins/anatomiya/lib/lexical-dialects.mjs";
import { ENGINE, ENGINE_VERSION, parseLexicalFile } from "../plugins/anatomiya/lib/lexical-file.mjs";
import { treeOf } from "../plugins/anatomiya/lib/lexical-walk.mjs";
import { LANGUAGES_DOC, languagesDoc } from "../scripts/languages.mjs";
import { REL } from "../scripts/plugins.mjs";
import { doublingRatio, LINEAR } from "./growth.mjs";

const FACTS = JSON.parse(readFileSync(new URL("../plugins/anatomiya/lib/lexical-languages.json", import.meta.url), "utf8")).languages;
const LEXICAL = hostedBy("lexical");

const code = (source, lang) => mask(source, lexicalFactsOf(lang)).code;
const read = (source, lang) => readDefinitions(source, lang, lexicalFactsOf(lang)).definitions;
const said = (defs) => defs.map((d) => `${d.kind} ${d.container === null ? "" : `${d.container}.`}${d.name}`);

test("the page listing every language is the one the registry writes", () => {
  const page = readFileSync(new URL(`../${LANGUAGES_DOC}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.equal(page, languagesDoc(), "run node scripts/languages.mjs");
  // The documents that count them in prose.
  const read = LANGUAGES.filter((l) => l.engine === "lexical").length;
  for (const doc of ["README.md", "docs/how-it-works.md", "CHANGELOG.md", `${REL.anatomiya}/README.md`, "site/index.html", "docs/decisions/B84.md", "docs/decisions/B21.md"]) {
    assert.ok(readFileSync(new URL(`../${doc}`, import.meta.url), "utf8").includes(String(read)), `${doc} does not say ${read}`);
  }
});

test("no extension a parser reads is claimed by a language read as text", () => {
  const parsed = new Set(LANGUAGES.filter((l) => l.engine !== "lexical").flatMap((l) => l.exts));
  for (const l of FACTS) for (const ext of l.exts) assert.ok(!parsed.has(ext), `${l.id} claims .${ext}`);
  // In most repositories a `.mo` is a compiled catalogue of translations and no Modelica, a `.pkl` a pickle and no Pkl,
  // a `.res` a compiled resource and no ReScript, a `.sld` a map's style and no Scheme, a `.yy` a GameMaker manifest and
  // no grammar; an `.envrc` holds tokens, and the wrappers a build tool writes are nobody's own code.
  for (const name of ["mo", "pkl", "res", "sld", "yy", ".envrc", "gradlew", "mvnw"]) assert.ok(!FACTS.some((l) => l.exts.includes(name) || l.filenames?.includes(name)), name);
  // Prose, data and markup hold no definitions, whatever a counting tool calls them.
  for (const ext of ["md", "txt", "json", "yml", "yaml", "toml", "xml", "html", "css", "svg", "lock"]) assert.ok(!FACTS.some((l) => l.exts.includes(ext)), `.${ext}`);
});

test("a quote inside a pattern, a sigil or a dollar quote opens no string of its own", () => {
  assert.deepEqual(said(read("def a(s) { s ==~ /^\\d+$/ }\ndef b() { 1 }\ndef c() { \"$a/$b\" }\n", "groovy")), ["fn a", "fn b", "fn c"]);
  assert.deepEqual(said(read("defmodule A do\n  def a(s), do: s =~ ~r/\"/\n  def b, do: 1\n  def c, do: \"x\"\nend\n", "elixir")), ["module A", "fn A.a", "fn A.b", "fn A.c"]);
  assert.deepEqual(said(read("a() {\n  echo $'it\\'s'\n}\nb() {\n  echo 'x'\n}\n", "shell")), ["fn a", "fn b"]);
  assert.deepEqual(said(read("a = (s) -> s.match /\"/\nb = (s) -> 1\nc = -> \"x\"\n", "coffeescript")), ["fn a", "fn b", "fn c"]);
  // A slash after a value divides.
  assert.equal(code("def a = b / c / \"d\"\n", "groovy"), "def a = b / c / \" \"\n");
});

test("a file built to be slow costs its length and no more", () => {
  // Each repeats what one step has to look past, sized so the caps the reader holds itself to are behind it.
  const hostile = [
    ["arrows", (n) => `f ${"-> a ".repeat(n)}{\n`, "no-such-language", 4000],
    ["open parentheses", (n) => `int f${"(a ".repeat(n)}`, "c", 5000],
    ["a line of names", (n) => `${"a.".repeat(n)} (`, "cpp", 20000],
    ["templates", (n) => "template <class T, ".repeat(n), "cpp", 2000],
    ["open braces", (n) => "{".repeat(n), "dart", 4000],
    ["strings opened in strings", (n) => `"$(`.repeat(n), "shell", 5000],
    ["heredocs", (n) => "cat <<A\n".repeat(n), "shell", 3000],
    ["closed heredocs", (n) => "cat <<A\nx\nA\n".repeat(n), "shell", 20000],
    ["long brackets", (n) => "[[ ".repeat(n), "lua", 20000],
    ["comments", (n) => "/* ".repeat(n), "swift", 20000],
    ["commas and colons", (n) => `x${", y :: Int".repeat(n)}`, "haskell", 4000],
    ["modifiers", (n) => `${"public static ".repeat(n)}x`, "scala", 4000],
    ["spaces", (n) => `def ${" ".repeat(n)}x`, "no-such-language", 60000],
    ["equations", (n) => `f${" a".repeat(n)}\n`, "haskell", 20000],
    ["calls", (n) => `f(${"(a)".repeat(n)}) = 1`, "julia", 8000],
    ["definitions", (n) => "int f(void) { return 1; }\n".repeat(n), "c", 4000],
    ["modules' definitions", (n) => "defmodule A do\n  def f(x), do: x\nend\n".repeat(n), "elixir", 2000],
    ["a banner", (n) => `${"// ====\n".repeat(n)}func a() {}\n`, "swift", 4000],
    ["an implementation's methods", (n) => "@implementation A\n- (void)b {\n}\n@end\n".repeat(n), "objectivec", 2000],
    ["modules one after another", (n) => "module A\n".repeat(n), "crystal", 4000],
    ["nested blocks", (n) => "namespace a {\n".repeat(n), "cpp", 4000],
    ["words ahead of a declaration", (n) => "private ".repeat(n), "scala", 12],
    ["the same in a language nobody described", (n) => "native ".repeat(n), "ballerina", 12],
    ["attributes written on the line", (n) => `class A {\n${"  @objc func a() {}\n".repeat(n)}}\n`, "swift", 2000],
    ["one long line of comment", (n) => `-- ${"a ".repeat(n)}\n`, "lua", 8000],
    ["slashes", (n) => "/".repeat(n), "crystal", 8000],
    ["blank lines", (n) => "\n".repeat(n), "c", 8000],
    ["blank lines ahead of a runner", (n) => "\n".repeat(n), "scala", 8000],
    ["strings of several lines nothing closes", (n) => "\"\"\"a b".repeat(n), "elixir", 4000],
    ["marks that open and never close", (n) => "`".repeat(n), "m4", 8000],
    ["a line of nothing but space", (n) => " ".repeat(n), "cobol", 16000],
    ["branches in branches", (n) => `${"#if A\nif (a) {\n#else\nif (b) {\n".repeat(n)}${"#endif\n".repeat(n)}`, "c", 1000],
    ["a method's parameters", (n) => `class A {\n${"  Run([int]$a\n".repeat(n)}`, "powershell", 2000],
  ];
  for (const [name, make, lang, size] of hostile) {
    const facts = LEXICAL.includes(lang) ? lexicalFactsOf(lang) : { line: ["//"], strings: [['"', '"']] };
    const ratio = doublingRatio((n) => {
      const source = make(n);
      return () => {
        const out = readDefinitions(source, lang, facts);
        lexicalFacets(source, lang, out);
      };
      // One round each: there are many cases, and a read past the bound is taken again.
    }, size, { rounds: 1 });
    assert.ok(ratio < LINEAR, `${name}: doubling the file took ${ratio.toFixed(2)} times as long`);
  }
});

test("a file read in the hook's own process stops at the second it shares, and asks about every line it holds", async () => {
  const { inertLinesOf } = await import("../plugins/anatomiya/lib/inert.mjs");
  const source = "// a\n\n}\n".repeat(2000);
  const read = await inertLinesOf({ engine: "lexical", lang: "c", source, deadline: Infinity });
  const past = await inertLinesOf({ engine: "lexical", lang: "c", source, deadline: performance.now() - 1 });
  assert.deepEqual(read.slice(0, 3), [true, true, true]);
  assert.deepEqual(past.slice(0, 3), [false, true, false]);
  assert.throws(() => readDefinitions(source, "c", lexicalFactsOf("c"), { deadline: performance.now() - 1 }), /past the deadline/);
});

test("an extension several languages write is read as the one the text is in", () => {
  const as = (source, lang) => readingOf(source, lang).as;
  assert.equal(as("#import <Foundation/Foundation.h>\n@interface A\n@end\n", "c"), "objectivec");
  assert.equal(as("#pragma once\nnamespace a {\nclass B;\n}\n", "c"), "cpp");
  assert.equal(as("#include <stdio.h>\nstruct class_info { int namespace_id; };\n", "c"), "c");
  assert.equal(as("% help\nfunction y = f(x)\ny = x;\nend\n", "objectivec"), "matlab");
  assert.equal(as("#import \"A.h\"\n@implementation A\n@end\n", "objectivec"), "objectivec");
  assert.equal(as("Require Import List.\nLemma a : 1 = 1.\n", "verilog"), "rocq");
  assert.equal(as("module main\n\nfn main() {}\n", "verilog"), "v");
  // An editor's mark ahead of the first line hides nothing that line says.
  assert.equal(as("\ufeffmodule main\n", "verilog"), "v");
  assert.equal(as("\ufeff#import <Foundation/Foundation.h>\n", "c"), "objectivec");
  assert.equal(as("module top (input a);\nendmodule\n", "verilog"), "verilog");
  assert.equal(as(":- module(a, [b/1]).\nb(1).\n", "perl"), "prolog");
  assert.equal(as("use strict;\nsub a { }\n", "perl"), "perl");
  assert.equal(as("Attribute VB_Name = \"A\"\nOption Explicit\n", "apex"), "visualbasic6");
  assert.equal(as("#version 330\nvoid main() {}\n", "fsharp"), "glsl");
  assert.equal(as("module A\nlet f x = x\n", "fsharp"), "fsharp");
  assert.equal(as("anything", "swift"), "swift");
  // What only one of them writes keeps a file with it, whatever else it holds.
  assert.equal(as("package A;\nsub b {}\nfoo :- 1;\n", "perl"), "perl");
  assert.equal(as("#include <stdio.h>\nstatic int a;\nend\n", "objectivec"), "objectivec");
  assert.equal(as("#include <string>\nint f();\n", "c"), "cpp");
});

test("a file opens with what a person wrote: a pragma or a line to a tool ahead of it is neither comment nor code", () => {
  const opens = (source, lang) => treeOf({ source, lang, ...mask(source, lexicalFactsOf(lang)), definitions: [], lineOf: () => 1 }).children[0]?.style;
  assert.equal(opens("{-# LANGUAGE CPP #-}\n{-# LANGUAGE GADTs #-}\nmodule A where\n", "haskell"), "code");
  assert.equal(opens("{-# LANGUAGE CPP #-}\n-- | What it is.\nmodule A where\n", "haskell"), "comment");
  assert.equal(opens("// swift-tools-version:5.9\nimport PackageDescription\n", "swift"), "code");
  assert.equal(opens("#!/bin/sh\n# shellcheck disable=SC1091\n# Copyright 2024 A\n:\n", "shell"), "license");
  assert.equal(opens("// (c) 2024 A\nint a;\n", "c"), "license");
});

test("the engine names itself, and a file holding a NUL is no text", () => {
  assert.equal(ENGINE, "lexical");
  assert.equal(ENGINE_VERSION, ENGINES.lexical.version);
  const bad = parseLexicalFile("a\0b", "a.swift", "swift");
  assert.deepEqual([bad.ok, bad.errors], [false, 1]);
});
