import { test } from "node:test";
import assert from "node:assert/strict";

import { hostedBy, lexicalFactsOf } from "../plugins/anatomiya/lib/langs.mjs";
import { parseLexicalFile } from "../plugins/anatomiya/lib/lexical-file.mjs";
import { readDefinitions } from "../plugins/anatomiya/lib/lexical-read.mjs";
import { shapeOf } from "../plugins/anatomiya/lib/lexical-shapes.mjs";
import { doublingRatio, LINEAR } from "./growth.mjs";
import { LEXICAL_SAMPLES } from "./lexical-samples.mjs";

const SIGNS = [..."()[]{}<>,;:=.-*/\\|@#$'\"`_1"];
const BLANKS = [" ", "\t", "\n", "\r", "\r\n", "\n  "];
const NAMES = ["a", "a.b ", "f(a) ", "@a\n"];
// What other files are loaded and tests are found by, in patterns that are no part of a language's shape.
const LOADERS = ["import", "use", "test"];

// What a rule reads only below: the runner a file's tests are found by has to be loaded first.
const LOADED = { c: "#include <gtest/gtest.h>\n", cpp: "#include <gtest/gtest.h>\n", dart: "import 'package:test/test.dart';\n", swift: "import XCTest\n" };

/** The marks a language opens and closes its comments, its strings and the code in them with, as its facts write them. */
function marksOf(facts) {
  const marks = new Set();
  const from = (value) => {
    if (typeof value === "string") marks.add(value);
    else if (Array.isArray(value)) value.forEach(from);
  };
  for (const key of ["line", "block", "strings", "rawStrings", "escape"]) from(facts[key]);
  for (const [open, close] of Object.entries(facts.interpolation ?? {})) from([open, close]);
  if (facts.longBrackets) from(["[[", "]]"]);
  return [...marks].filter((mark) => mark !== "" && mark.length <= 8);
}

/** The words its rules look for, read off the patterns, so that a rule somebody adds is swept with its own. */
function wordsOf(shape) {
  const words = new Set(LOADERS);
  for (const [pattern] of shape.rules) {
    const literal = pattern.source.replace(/\\[pP]\{\w+\}|\\u[0-9A-F]{4}|\\[a-zA-Z]|\[(?:[^\]\\]|\\.)*\]/g, " ");
    for (const word of (literal.match(/[A-Za-z_][\w-]+/g) ?? []).slice(0, 5)) words.add(word);
  }
  return [...words].slice(0, 16);
}

/** One definition the language reads, for what is read only beside one: a doc, its lines, what it calls. */
function definitionOf(lang, facts) {
  const sample = LEXICAL_SAMPLES[lang]?.source ?? "function add(a, b) {\n  return trim(a);\n}\n";
  const lines = sample.split("\n");
  const holds = (text) => readDefinitions(text, lang, facts).definitions.length > 0;
  return readDefinitions(sample, lang, facts).definitions.map((def) => `\n${lines.slice(def.line - 1, def.line + 3).join("\n")}\n`).find(holds) ?? `\n${sample}`;
}

/** Each input as what stands ahead, what is written over and over, and what follows. */
function inputsOf(lang) {
  const facts = lexicalFactsOf(lang);
  const [marks, words, own] = [marksOf(facts), wordsOf(shapeOf(lang)), definitionOf(lang, facts)];
  const ahead = LOADED[lang] ?? "";
  const inputs = [];
  for (const unit of new Set([...marks, ...SIGNS, ...BLANKS, ...NAMES, ...words.map((word) => `${word} `)])) inputs.push([ahead, unit, own]);
  for (const unit of BLANKS) inputs.push([ahead, unit, `x${own}`]);
  for (const a of marks) for (const b of marks) if (a !== b) inputs.push([ahead, a + b, own]);
  for (const word of words) {
    for (const unit of [" ", "\n", "a"]) inputs.push([`${ahead}${word}${unit === "a" ? " " : ""}`, unit, `x${own}`]);
    inputs.push([`${ahead}${word}`, " ", own], [ahead, `${word}<`, own], [ahead, `${word}(`, own]);
  }
  return inputs;
}

const SIZE = 3000;
// The CPU time a read of SIZE characters is let take before it is looked at again, and how much more one of four times
// the size: a file read in its length takes four times as much, and one read again from each line sixteen.
const QUICK_MS = 2;
const FOURFOLD = 7;

const build = ([ahead, unit, after], size) => ahead + unit.repeat(Math.ceil(size / unit.length)) + after;

/** The least CPU time of up to three reads, stopping at the first under `enough`: a first read compiles, and is no measure. */
function fastest(work, enough) {
  let best = Infinity;
  for (let i = 0; i < 3 && best >= enough; i++) {
    const started = process.cpuUsage();
    work();
    const { user, system } = process.cpuUsage(started);
    best = Math.min(best, (user + system) / 1000);
  }
  return best;
}

/**
 * How many times as long a file twice as large takes, or 0 where a read of `size` and of four times it already show it
 * takes its length. What they do not clear is measured from `sure`, where the work that grows is most of what a read does.
 */
function growthOf(make, size, sure) {
  const quick = (QUICK_MS * size) / SIZE;
  const took = fastest(make(size), quick);
  if (took < quick || fastest(make(4 * size), FOURFOLD * took) < FOURFOLD * took) return 0;
  return doublingRatio(make, sure, { rounds: 1 });
}

const reading = (make, lang, rel) => (n) => {
  const source = make(n);
  return () => parseLexicalFile(source, rel, lang);
};

test("no language has a mark, a word or a blank that costs more than its length when a file repeats it", () => {
  const slow = [];
  for (const lang of hostedBy("lexical")) {
    for (const input of inputsOf(lang)) {
      const ratio = growthOf(reading((n) => build(input, n), lang, "src/a.x"), SIZE, 4 * SIZE);
      if (ratio < LINEAR) continue;
      slow.push(`${lang}, ${JSON.stringify(input.slice(0, 2))}: doubling it took ${ratio.toFixed(2)} times as long`);
      break;
    }
    // A pattern every language shares is slow in all of them, and each takes a second to be sure of.
    if (slow.length === 3) break;
  }
  assert.deepEqual(slow, []);
});

test("a file built to be slow in one step of the read costs its length and no more", () => {
  const over = (unit) => (n) => build(["", unit, ""], n);
  const between = (ahead, unit, after) => (n) => build([ahead, unit, after], n);
  for (const [name, lang, make, rel = "src/a.x"] of [
    ["a blank ahead of code", "scala", between("", "\t", "x\ndef f() = 1\n")],
    ["a string ahead of code", "ocaml", between("let a = {|\n", "a", "|}\nlet b x = 1\n")],
    ["a test with no name", "zig", between("test", "\n", "x")],
    ["type arguments nothing closes", "dart", between("import 'package:test/test.dart';\n", "test<", "\n")],
    ["a test and a blank", "dart", between("import 'package:test/test.dart';\ntest", " ", "x\n")],
    ["attributes on lines of their own", "swift", over("@objc\n")],
    ["a module and a blank", "fortranfree", between("use", " ", "\n")],
    ["a header named for one runner over and over", "c", between("#include <", "gtest", "\n")],
    ["a header named for another", "cpp", between('#include "', "catch", "\n")],
    ["a type with a long name", "ada", (n) => `type ${"a".repeat(n / 4)};\n`],
    ["blank lines past a doc's first tag", "cpp", between("/** @brief Adds one.\n", "\n", "x */\nint f() {}\n")],
    ["a long name given a short one", "lua", (n) => `local b = a${".a".repeat(n / 4)}\n${"b.c() ".repeat(n / 12)}`],
    ["a long name loaded as a short one", "lua", (n) => `local b = require("a${".a".repeat(n / 4)}")\n${"b.c() ".repeat(n / 12)}`],
    ["strings that close on nothing", "nix", between('Nix"/**/', '"}${nix', "")],
    ["code in strings in code", "shell", over('"$(')],
    ["the same with a backtick", "luau", over("`{")],
    ["the same the other way round", "v", over('${"')],
    ["a mark made of escapes", "zig", between("", "\\", "")],
    ["carriage returns after a recipe", "just", over("aB\r")],
    ["carriage returns after a bracket", "powershell", over("[\r")],
    ["carriage returns ahead of a module", "perl", over("\ruse a ")],
    ["carriage returns ahead of a type", "julia", over("\rf{")],
    ["carriage returns ahead of a signature", "purescript", over("\raB\taB")],
    ["templates nothing closes", "cpp", over("template<\n")],
    ["a function and a blank", "teal", between("function a", " ", "x\n")],
    ["a name of underscores", "shell", between("a", "_", "b() {\n  :\n}\n")],
    ["a header's guard with a long name", "c", between("#ifndef ", "a", "!\n"), "src/a.h"],
    ["a header's guard and a blank", "c", between("#if !defined", " ", "!\n"), "src/a.h"],
    ["a header's guard over many lines", "c", between("#if !defined(A", "\n", "x\n"), "src/a.h"],
  ]) {
    const ratio = growthOf(reading(make, lang, rel), 12000, 24000);
    assert.ok(ratio < LINEAR, `${name}: doubling the file took ${ratio.toFixed(2)} times as long`);
  }
  // What is read under a cap: the line grows and the file holds as many of them, since past the cap neither side does.
  for (const [name, lang, line, size, lines = 20] of [
    ["a blank in a list of imports", "scala", (n) => `import a.{b${"\t".repeat(n)}x}\n`, 950],
    ["a blank past a method's parameters", "powershell", (n) => `a()${"\t".repeat(n)}x\n}\n`, 950],
    ["an import and a blank", "verilog", (n) => `import${" ".repeat(n)}`, 950, 1],
    ["an end and a blank", "objectivec", (n) => `end${" ".repeat(n)}x\n`, 4500, 2],
  ]) {
    const ratio = doublingRatio(reading((n) => line(n).repeat(lines), lang, "src/a.x"), size, { rounds: 1 });
    assert.ok(ratio < LINEAR, `${name}: doubling the line took ${ratio.toFixed(2)} times as long`);
  }
  // A header is read under a cap too, and one name in it was begun again from each of its letters at each parenthesis:
  // the file took its length, thirty-five times over.
  const named = reading(() => `${"A".repeat(380)}${"()".repeat(190)}{}\n`.repeat(80), "cpp", "src/a.x");
  const took = fastest(named(), 2000);
  assert.ok(took < 2000, `a long name ahead of parentheses: ${Math.round(took)} ms`);
});
