// Rows over a lexically read file. Each names the languages it is asked of (C75).
import { closing } from "./lexical-braces.mjs";
import { hasBases } from "./lexical-shapes.mjs";
import { isHeader } from "./paths.mjs";
import { CLASSES, classifyWord } from "./stems.mjs";

/**
 * The languages whose reader was held against a real parser. A row states how a repository writes its code, and a
 * reader that misses a comment states the opposite, so no other language is asked one.
 */
const MEASURED = ["c", "clojure", "cpp", "dart", "elixir", "erlang", "groovy", "haskell", "julia", "lua", "objectivec", "ocaml", "perl", "powershell", "r", "scala", "shell", "solidity", "swift", "zig"];
const without = (...ids) => MEASURED.filter((id) => !ids.includes(id));

/**
 * The ones where a repository picks a function's casing: the commonest class differs between two repositories, or
 * covers under 0.90 of one and 0.15 more of another. In the rest one casing is the language's own, and a row would
 * state it as though this repository had chosen it. PowerShell's Verb-Noun spells none of the classes.
 */
const CASED = ["c", "cpp", "lua", "r", "shell", "zig"];
const site = ({ type, name = null, line, start, end }) => ({ type, name, line, start, end });
const OPENINGS = { license: "a license or copyright comment", comment: "a comment other than a license", code: "code, with no comment to a reader ahead of it" };
// What a platform or a fuzzer calls by this name and no other.
const CALLED_BY_NAME = new Set(["DllMain", "WinMain", "wWinMain", "LLVMFuzzerTestOneInput", "LLVMFuzzerInitialize", "LLVMFuzzerCustomMutator", "LLVMFuzzerCustomCrossOver"]);
// What a C++ compiler looks for by name in a coroutine's promise and in what it awaits.
const COROUTINE = new Set(["get_return_object", "get_return_object_on_allocation_failure", "initial_suspend", "final_suspend", "return_void", "return_value", "yield_value", "unhandled_exception", "await_transform", "await_ready", "await_suspend", "await_resume"]);
const isNamedForIt = (name, lang) => CALLED_BY_NAME.has(name) || (lang === "cpp" && COROUTINE.has(name));
/** Whether a Zig function returns a type, which the language's own style names as one: `fn RingBuffer(comptime T: type) type`. */
const returnsAType = (code, { end }) => {
  const open = code.indexOf("(", end);
  const past = open === -1 ? -1 : closing(code, open);
  return past !== -1 && /^\s*type\b/.test(code.slice(past, past + 40));
};
const within = (container, name) => (container ? `${container}.${name}` : name);
// What a language calls the constructor of every type, or null where it is named after the type. A `new` in Perl or an
// `init` in Zig is a function like any other that repositories agree on. C holds the headers C++ is written in.
const CONSTRUCTOR = { c: null, cpp: null, dart: null, groovy: null, powershell: null, scala: "this", solidity: "constructor", swift: "init" };
/** Whether a definition builds the type it is written in, or takes it down as C++'s `~A` does, which leaves its name to nobody. */
const isConstructor = ({ name, container, start }, { lang, code }) => {
  if (!container || !(lang in CONSTRUCTOR)) return false;
  if (CONSTRUCTOR[lang] !== null) return name === CONSTRUCTOR[lang];
  const type = container.split(/::|\./).at(-1);
  // Dart writes a second one as `A.named(..)` in the body of `A`.
  return name === type || name === `~${type}` || (lang === "dart" && code.startsWith(`${type}.`, start));
};

export const LEXICAL_DIMENSIONS = [
  {
    key: "file_opening",
    tier: "syntactic",
    learnedClasses: true,
    classes: Object.values(OPENINGS),
    claim: "files here open with <style>",
    counterClaim: null, // the other side is another opening, which the learning already picks
    precision: "precise",
    applicabilityPredicate: {
      sites: "a file with anything in it, read past a shebang: the comment ahead of its first line of code, or that line where there is none",
      blind: null,
    },
    // Elixir, Clojure and Solidity open one way in every repository measured: with the module, the namespace, and a
    // license identifier. Julia's differ by 0.13, short of the bar.
    langs: without("clojure", "elixir", "julia", "solidity"),
    visitor(program, add) {
      return {
        node(node) {
          // A line and no text: a file opens one way however its first line is worded, and one letter of it shows nobody anything.
          if (node.type === "opening") add({ node: { type: node.type, line: node.line }, conforming: false, where: null, class: OPENINGS[node.style] });
        },
      };
    },
  },
  {
    key: "header_guard",
    tier: "syntactic",
    learnedClasses: true,
    classes: ["#pragma once", "an #ifndef guard"],
    claim: "headers are guarded by <style>",
    counterClaim: null, // the other side is the other guard, which the learning already picks
    precision: "precise",
    applicabilityPredicate: {
      sites: "a C or C++ header holding `#pragma once`, or whose first directives are an `#ifndef` and a `#define` of one name",
      blind: null,
    },
    langs: ["c", "cpp"],
    visitor(program, add, { rel } = {}) {
      return {
        node(node) {
          if (node.type !== "file" || !isHeader(rel ?? "")) return;
          const once = /^\uFEFF?[ \t]*#[ \t]*pragma[ \t]+once\b/m.exec(node.code);
          const guard = /^\s*#[ \t]*(?:ifndef[ \t]+(\w+)|if[ \t]+!\s*defined\s*(?:\(\s*)?(\w+))\b[^\n]*\n\s*#[ \t]*define[ \t]+(\w+)/.exec(node.code);
          const held = once ?? (guard && (guard[1] ?? guard[2]) === guard[3] ? guard : null);
          if (held === null) return;
          const start = held.index + held[0].search(/\S/);
          add({ node: { type: "guard", name: null, line: node.code.slice(0, start).split("\n").length, start, end: held.index + held[0].length }, conforming: false, where: null, class: once ? "#pragma once" : "an #ifndef guard" });
        },
      };
    },
  },
  {
    key: "definition_naming_case",
    tier: "syntactic",
    learnedClasses: true,
    classes: CLASSES,
    claim: "functions are named <style>",
    counterClaim: null, // the other side is another class, which the learning already picks
    precision: "precise",
    applicabilityPredicate: {
      sites: "a function or method outside a test file that no other function holds, whose name, its leading underscores off, spells one naming class; a single lowercase word matches them all and is no site, and neither is a constructor, an operator, a name of capitals alone, a Zig function returning a type, or a function its platform or its compiler calls by name (`DllMain`, a C++ coroutine's `await_ready`)",
      blind: null,
    },
    langs: CASED,
    outsideTests: true,
    visitor(program, add) {
      return {
        node(node) {
          if (node.type !== "definition" || (node.kind !== "fn" && node.kind !== "method")) return;
          if (isConstructor(node, program) || isNamedForIt(node.name, program.lang) || (program.lang === "zig" && returnsAType(program.code, node))) return;
          const cls = classifyWord(node.name.replace(/^_+|(?<![_!?'])[_!?']+$/g, ""));
          if (cls) add({ node: site(node), conforming: false, where: within(node.container, node.name), class: cls });
        },
      };
    },
  },
  {
    key: "script_stops_on_error",
    tier: "syntactic",
    claim: "scripts stop at the first command that fails (set -e)",
    counterClaim: null, // the inverse asks for a script that runs on past a failure, which nobody chose
    precision: "partial",
    applicabilityPredicate: {
      sites: "a shell file that opens with a shebang naming a shell, which is one a person or another program runs",
      blind: "a script that calls `set -e` in a file it sources is read as one that does not",
    },
    langs: ["shell"],
    visitor(program, add, { source } = {}) {
      return {
        node(node) {
          const shebang = node.type === "file" ? /^#![^\n]*\b(?:sh|bash|zsh|dash|ksh)\b([^\n]*)/.exec(source ?? "") : null;
          if (shebang === null) return;
          const stops = /^\s+-\w*e/.test(shebang[1]) || /(?:^|;)[ \t]*set[ \t]+(?:-\w*o[ \t]+\w+[ \t]+|-\w+[ \t]+)*(?:-\w*e\w*\b|-\w*o[ \t]+errexit\b)/m.test(node.code);
          add({ node: { type: "script", name: null, line: 1, start: 0, end: shebang[0].length }, conforming: stops, where: null });
        },
      };
    },
  },
  {
    key: "type_base",
    tier: "syntactic",
    learnedClasses: true,
    learnedFromSource: true,
    claim: "types here build on <style>",
    counterClaim: null, // the other side is another base, which the learning already picks
    precision: "partial",
    applicabilityPredicate: {
      sites: "a class or a module outside a test file that names a base, by its language's own way of writing one: `extends`, `is`, `: Base` but for the type a Swift enum's cases are written as, or an Elixir module's first `use`",
      blind: "the file is read as text, so a base brought in by a macro, or renamed where it is imported, is read under the name written here, and a Swift type naming only a protocol reads as building on it",
    },
    // An Objective-C `.m` names too few bases to compare. Its headers count under C.
    langs: without("objectivec").filter(hasBases),
    outsideTests: true,
    visitor(program, add) {
      return {
        node(node) {
          if (node.type === "definition" && node.base) add({ node: site(node), conforming: false, where: node.name, class: node.base });
        },
      };
    },
  },
  {
    key: "function_doc_comment",
    tier: "syntactic",
    claim: "functions carry a doc comment",
    counterClaim: "functions carry no doc comment",
    counterUnjudged: true, // a comment somebody wrote for one function is no mistake
    precision: "partial",
    applicabilityPredicate: {
      sites: "a function or method outside a test file that no other function holds, but not one marked private or named with a leading underscore, nor a constructor: one named after its type, a Dart `A.named`, a Swift `init`, a Scala `this`, a Solidity `constructor`, or C++'s `~A` that takes one down",
      blind: "the file is read as text, so a function a macro writes is not a site, and what a language exports by a list elsewhere is not read: a function left out of an export list counts, and so does a C or C++ one documented on its declaration in a header, or a C++ method a class declares private and another file defines",
    },
    // Objective-C and OCaml document the declaration, in another file from the definition this reads, and Erlang
    // holds one side in every repository measured, as Julia's do within 0.07.
    langs: without("erlang", "julia", "objectivec", "ocaml"),
    outsideTests: true,
    visitor(program, add) {
      return {
        node(node) {
          if (node.type !== "definition" || (node.kind !== "fn" && node.kind !== "method") || node.hidden || isConstructor(node, program)) return;
          add({ node: site(node), conforming: node.documented, where: within(node.container, node.name) });
        },
      };
    },
  },
];
