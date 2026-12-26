/**
 * The names a file read as text reaches for: what it calls, and the types it
 * names, each with the owners written ahead of it.
 */
import { blank } from "./blank.mjs";
import { assertKeyed, EXT_BY_LANG, hostedBy, idSet, keyOf, LUA_FAMILY } from "./langs.mjs";
import { closing, RESERVED } from "./lexical-braces.mjs";
import { endsOf, wordOf } from "./symbols.mjs";

// Words that stand before a parenthesis in one language or another and call nothing.
const NOT_CALLED = new Set([
  ...RESERVED, "elsif", "elseif", "unless", "until", "guard", "let", "var", "val", "function", "func", "fn", "def", "sub", "proc", "end", "then", "begin", "print", "echo", "printf", "format", "len", "length",
  "string", "int", "float", "double", "bool", "char", "void", "self", "true", "false", "nil", "null", "none", "type", "class", "struct", "enum", "macro", "import", "include", "require", "local", "export", "public", "private",
]);
const NAME = String.raw`[\p{L}_][\p{L}\p{N}_]*`;
const OPENS_NAME = String.raw`(?<![\p{L}\p{N}_$])`;
// What a language writes after a name it calls, besides a parenthesis and type arguments in angle brackets: Scala's
// `f[Int](x)`, Julia's `f.(xs)`, and the block that is a call's one argument, `retry {`.
const CALLED_WITH = {
  scala: String.raw`|\[|[ \t]*\{`,
  swift: String.raw`|[ \t]*\{`,
  groovy: String.raw`|[ \t]*\{`,
  julia: String.raw`|\.\(`,
};
// Up to six owners ahead of a name, `std.testing.` or `MyApp::Accounts::`.
const callsWith = (more) => new RegExp(String.raw`${OPENS_NAME}((?:${NAME}[!?]?(?:::|[.:]|->)){0,6})(${NAME}[!?]?)(?=[ \t]?\(|<${more})`, "gu");
const CALLS = callsWith("");
const CALLS_OF = Object.fromEntries(Object.entries(CALLED_WITH).map(([lang, more]) => [lang, callsWith(more)]));
const typed = (name) => new RegExp(String.raw`${OPENS_NAME}((?:${NAME}(?:::|\.)){0,6})(${name})`, "gu");
const TYPED = typed(String.raw`\p{Lu}[\p{L}\p{N}_]*`);
// Where a name may hold a dash, `Should` is no part of `Should-Be`, nor `Invoke` of the parameter `-Invoke`.
const DASHED_TYPED = new RegExp(String.raw`(?<![\p{L}\p{N}_$-])((?:${NAME}(?:::|\.)){0,6})(\p{Lu}[\p{L}\p{N}_]*)(?![\p{L}\p{N}_]|-\p{L})`, "gu");
// C++ ends the name of a type it makes from another in `_t`. C does too, and there one written `typedef a_t b_t;` is listed nowhere.
const CPP_TYPED = typed(String.raw`\p{Lu}[\p{L}\p{N}_]*|[\p{Ll}_][\p{L}\p{N}_]*_t(?![\p{L}\p{N}_])`);
// C names a type in lower case, after the word that declares one: `struct pane *`. `struct pane;` and `typedef struct pane
// pane;` say that there is one, and use nothing of it.
const C_TYPED = new RegExp(String.raw`(?<!\btypedef[ \t]+)${OPENS_NAME}(?:enum[ \t]+(?:class|struct)|struct|union|enum|class)[ \t]+((?:${NAME}::){0,6})(${NAME})(?![\p{L}\p{N}_]|[ \t]*;)`, "gu");
// Objective-C's `[Cache sharedCache]`. What a message to a value reaches, nothing on the line says.
const SENT = /\[[ \t]*(\p{Lu}\w*)[ \t\r\n]+([A-Za-z_]\w*)/gu;
// `except: [to_string: 1]` and `valid?: true` are keys, which call nothing.
const BARE = /(?<![\p{L}\p{N}_$'-])((?:[\p{L}_][\p{L}\p{N}_-]*(?:::|[./:])){0,6})([\p{L}_][\p{L}\p{N}_'-]*[!?]?)(?![\p{L}\p{N}_'-]|[!?]?:\s)/gu;
// Where `:insert` is a value of its own, and calls nothing.
const ATOMS = idSet("ATOMS", ["elixir", "clojure", "commonlisp", "emacslisp", "scheme", "racket", "fennel", "janet", "hy"]);
// ML's label or parameter ahead of what it is given or typed by: `~f:Utils.trim`, `runner:Runner.t`.
const LABEL = /^[\p{Ll}_][\p{L}\p{N}_']*:(?=\p{Lu})/u;
const LABELLED = /^[\p{L}\p{N}_']+:(?!:)/u;
// What ends right before a name reached through a value: `f(x).`, `list[0]->`, `Vec<int>::`, `v.template`. `1..n` and `...args` do not.
const ON_VALUE = /(?:^|[^.])\.$|->$|[)\]>\w]::$|[)\]]:$|(?:\.|->|::)template[ \t]+$/;
const LINKS = /::|[.:/]|->/;
const CHAIN = String.raw`${NAME}(?:(?:::|\.)${NAME})+`;
// `const testing = std.testing;` and `local insert = table.insert`: a short name for something with an owner. ML's
// `module U = Utils` may be for one with none.
const RENAMED = new RegExp(String.raw`^[ \t]*(?:(?:pub|export|public|private|static|inline)[ \t]+)*(const|let|local|val|var|using|namespace|module|alias|typealias)[ \t]+(${NAME})[ \t]*=[ \t]*(${NAME}(?:(?:::|\.)${NAME})*)[ \t]*(?:;[ \t]*)?\r?$`, "gmu");
// `import a.b.C`, `alias A.B, as: C`, `import qualified A.B as C`, and `import a.b.{C, D => E}`, alone or after another
// on its line. A module of one part gives a short name where `as` or a group follows it.
const GROUPED = String.raw`(?:\.|::)\{`;
const IMPORTED = new RegExp(String.raw`(?:^[ \t]*(import|alias|use|using|require)[ \t]+(?:qualified[ \t]+|(static)[ \t]+)?|,[ \t]*(?=${NAME}(?:(?:::|\.)${NAME})*${GROUPED}))(${CHAIN}|${NAME}(?=${GROUPED}|\s+(?:qualified[ \t]+)?as[ \t]))(?:(?:\.|::)?\{([^{}]{0,2000})\}|(?:[ \t]+qualified)?(?:[ \t]*,)?\s*(?:as:?|=>)[ \t]+(${NAME}(?:\.${NAME})*))?`, "gmu");
// Clojure's `(:require [app.utils :as u])`.
const REQUIRED = /\[([\w.*+!?<>=-]+)\s+:as(?:-alias)?\s+([\w.*+!?<>=-]+)/g;
// And `[app.utils :refer [trim pad]]`, which brings in those names of it and no other.
export const REFERRED = /\[([\w.*+!?<>=-]+)\s[^[\]]{0,200}?:(?:refer|refer-macros|only)\s*[[(]([^\])]{0,2000})[\])]/g;
// D's `import std.process : Config, run = execute;`.
const SELECTED = new RegExp(String.raw`^[ \t]*(?:(?:public|private|static)[ \t]+)*import[ \t]+(?:${NAME}[ \t]*=[ \t]*)?(${NAME}(?:\.${NAME})*)\s*:([^;]{1,2000});`, "gmu");
// Perl's `with 'App::Role::Logs'` and `use parent 'App'` name a module in quotes, and one of a single part only there.
// Assigned, `$ENV{REACTOR} = 'App::Poll'`, it is a setting and reaches for nothing.
const QUOTED = /(?:(?<!=[ \t]{0,20})["'](?=\p{Lu}\w*::)|^[ \t]*(?:use|extends|with)\b[^"'\n;]*["'])(\p{Lu}\w*(?:::\w+)*)["']/gmu;
// `using namespace util;`, `open Io` and `-import(util, [trim/1]).`, after which what the module holds is written bare.
const OPENED = new RegExp(String.raw`^[ \t]*(?:using[ \t]+namespace[ \t]+|open!?[ \t]+(?=\p{Lu})|-import\([ \t]*)(${NAME}(?:(?:::|\.)${NAME})*)`, "gmu");
// The same where a language has a line of its own for it, of one module or a list.
const FORTRAN_USE = /^[ \t]*use\b(?:[ \t]*,[ \t]*non_intrinsic)?(?:[ \t]*::)?[ \t]*(\w+)/gim;
const VERILOG_IMPORT = /^[ \t]*import[ \t]([^;]{1,2000});/gm;
const OPENS = { fortranfree: FORTRAN_USE, fortranfixed: FORTRAN_USE, verilog: VERILOG_IMPORT, systemverilog: VERILOG_IMPORT, pascal: /^[ \t]*uses\b([^;]{1,2000});/gim };
const BOUND = /(?<![\p{L}\p{N}_.'-])([\p{L}_][\p{L}\p{N}_'-]*)[ \t]*(?:=(?![=>])|<-|:=)/gu;
// A function written inside another is listed nowhere, and is the file's own all the same.
// Postgres's trigger runs one by the same word, `execute function notify()`, and declares none.
const DECLARED = new RegExp(String.raw`${OPENS_NAME}(?<!\b[Ee][Xx][Ee][Cc][Uu][Tt][Ee]\s{1,20})(?:def|defp|func|function|fun|fn|sub|proc)[ \t]+(${NAME})(?=[ \t]*[(\[<])`, "gu");

// Where a call is a bare name, so is a parameter, what a pattern takes apart and a function written inside another: `rest`
// in `| x :: rest -> rest`. Each gives the text that holds such names, less a pattern's guard, which calls as any code does.
const ML_BINDS = [
  /(?<![\p{L}\p{N}_'.])(?:let|and|use|fun|function|with|val)!?(?=[\s(])([^=\n]{0,300}?)(?:->|=)/gu,
  /(?<![|>])\|(?![|>\]])([^=\n]{0,300}?)->/g,
  /(?<![\p{L}\p{N}_'.])for\s([^=\n]{0,200}?)\s(?:in|=)(?=\s)/gu,
];
// A line that goes on from a guard or a list above it holds calls: `isEnabled Ext_smart opts ->` under a `&&`.
const FRESH = String.raw`(?<!(?:&&|\|\||[,(\[|])[ \t]*\r?\n)`;
const HASKELL_BINDS = [
  new RegExp(String.raw`${FRESH}^[ \t]*(?:(?:let|where)[ \t]+)?([\p{Ll}_][^=|\n]{0,300})(?<![-!#$%&*+./<>?@\\^~:])=(?![=>])`, "gmu"),
  new RegExp(String.raw`${FRESH}^[ \t]*(?:(?:let|where)[ \t]+)?([\p{Ll}_][^=|<\n\[]{0,300})\|(?![|>\]])`, "gmu"),
  /\\(?=[\s(_\p{L}!~[])(?!case\b)([^=\n\\]{0,300}?)->/gu,
  // A pattern opens on no name with an argument after it, as a call does.
  new RegExp(String.raw`${FRESH}^[ \t]+(?:[^\n=\\]{0,300}?\bof[ \t]+)?(?![\p{Ll}_][\p{L}\p{N}_']*[ \t]+[\p{L}\p{N}_"'(\[])((?:(?!::|\bof\b)[^=\n|\\]){0,300}?)(?:\|[^\n=]{0,300}?)?->`, "gmu"),
  /(\([^()\n]{0,300}\))[ \t]*<-/g,
];
const BINDS = {
  ...Object.fromEntries(["ocaml", "reason", "fsharp", "standardml"].map((id) => [id, ML_BINDS])),
  ...Object.fromEntries(["haskell", "purescript", "elm"].map((id) => [id, HASKELL_BINDS])),
};
// A type ML gives a parameter, `(target: config)`, is no name of its own. One colon is Haskell's cons.
const ANNOTATED = /(?<!:):(?![:=])[^,)}\]]*/g;
const BINDER = /(?<![\p{L}\p{N}_'.])[\p{Ll}_][\p{L}\p{N}_']*(?![\p{L}\p{N}_'.])/gu;

/** The names a file binds for itself inside its functions, in the languages where a bare one reads as a call. */
function boundIn(code, lang) {
  if (!Object.hasOwn(BINDS, lang)) return [];
  return BINDS[lang].flatMap((pattern) => [...code.matchAll(pattern)]).flatMap(([, text]) => (BINDS[lang] === ML_BINDS ? text.replace(/\bwhen\b[^]*/, "").replace(ANNOTATED, "") : text).match(BINDER) ?? []);
}

// Coq's proofs are written in tactics, and `apply` in one is no call of a definition so named.
const TACTICS = new Set(["apply", "assert", "assumption", "auto", "case", "change", "clear", "compute", "congruence", "constructor", "context", "contradiction", "cut", "destruct", "discriminate", "eapply", "eauto", "elim", "exact", "exists", "fold", "generalize", "idtac", "induction", "injection", "intro", "intros", "inversion", "lazymatch", "left", "lia", "match", "move", "omega", "pose", "red", "refine", "reflexivity", "remember", "rename", "replace", "revert", "rewrite", "right", "ring", "set", "simpl", "solve", "specialize", "split", "subst", "symmetry", "transitivity", "trivial", "try", "unfold"]);

// Ada raises and handles an exception, and calls neither: `raise Program_Error with "x"`, `when E : Program_Error =>`.
const RAISED = /\braise\s+$/i;
const HANDLED = /\bwhen\s+(?:\w+\s*:\s*)?(?:[\w.]+\s*\|\s*){0,20}$/i;
const isException = (code, start, end) => {
  const ahead = code.slice(Math.max(0, start - AHEAD_MOST), start);
  return RAISED.test(ahead) || (HANDLED.test(ahead) && /^\s*(?:\||=>)/.test(code.slice(end, end + AHEAD_MOST)));
};

// The same where a routine takes nothing, `procedure Check is`, or takes it on the next line. SQL is not asked: a trigger
// there writes `execute procedure notify()`, which is a call.
const ROUTINE = /\b(?:procedure|function)\s+([A-Za-z]\w*)/gi;
const DECLARES = {
  // Every name of Ada's opens on a capital, and what a file declares for itself, `Filename : String`, is no type it reaches for.
  ada: [ROUTINE, /(?<![\w.])([A-Za-z]\w*)(?=(?:[ \t]*,[ \t]*\w+){0,20}[ \t]*:(?!=))/g],
  plsql: [ROUTINE],
  // `associatedtype User`, which each type that takes the protocol up names for itself, and a parameter that is a
  // closure, `configure: (App) throws -> Void`, which its function calls by that name.
  swift: [
    /\bassociatedtype[ \t]+(\w+)/g,
    /(?<![\p{L}\p{N}_.])([\p{L}_][\p{L}\p{N}_]*)[ \t]*:\s*(?:@\w+\s+|\(\s*){0,4}\((?:[^(){};]|\([^(){};]{0,200}\)){0,300}\)\s*(?:async\s+)?(?:(?:re)?throws(?:\([\w.]{1,80}\))?\s+)?->/gu,
  ],
  vhdl: [ROUTINE],
  // `(define recur …)` and `(define (walk x) …)` inside another.
  ...Object.fromEntries(["racket", "scheme"].map((id) => [id, [/\(define[ \t]+\(*([^\s()[\]"']+)/g]])),
};
// C's `void fatalx(const char *, ...);` at a line's start says there is one, and calls nothing.
const PROTOTYPE = /^(?!(?:return|else|goto|case|throw|co_return|co_yield|co_await|delete|new)\b)[A-Za-z_][\w \t*&:]*[ \t*&]$/;

// What a language calls its own library, which is nobody's here though a file has the name: `table.concat` is Lua's
// beside a `tools/table.lua`, unless the file took that in under it.
const LUA = /^(?:table|string|math|io|os|coroutine|debug|package|utf8|bit|jit)\./;
const STD = /^std\./;
// Python knows these in every file, whoever names one of its own like them.
const PYTHON = new RegExp(`^(?:${[
  "(?:Base)?Exception(?:Group)?|(?:Arithmetic|Assertion|Attribute|BlockingIO|BrokenPipe|Buffer|ChildProcess|Connection(?:Aborted|Refused|Reset)?|EOF|Environment|FileExists|FileNotFound|FloatingPoint|IO)Error",
  "(?:Import|Indentation|Index|Interrupted|IsADirectory|Key|Lookup|Memory|ModuleNotFound|Name|NotADirectory|NotImplemented|OS|Overflow|Permission|ProcessLookup|Recursion|Reference|Runtime|Syntax|System)Error",
  "(?:Tab|Timeout|Type|UnboundLocal|Unicode(?:Decode|Encode|Translate)?|Value|ZeroDivision)Error|(?:Bytes|Deprecation|Encoding|Future|Import|PendingDeprecation|Resource|Runtime|Syntax|Unicode|User)?Warning",
  "GeneratorExit|KeyboardInterrupt|Stop(?:Async)?Iteration|SystemExit",
].join("|")})$`);
const LIBRARY = { cython: PYTHON, rocq: { test: (word) => TACTICS.has(word) }, ...Object.fromEntries([...LUA_FAMILY, "luau"].map((id) => [id, LUA])), clojure: /^clojure\.core(?:\.|$)/ };

for (const [name, table] of Object.entries({ CALLED_WITH, OPENS, DECLARES, BINDS, LIBRARY })) assertKeyed(name, table, [], hostedBy("lexical"));

// The most names one file is read as reaching for, and the longest of them, so one generated table cannot carry a
// megabyte to the parent.
const WORDS_MOST = 1500;
const WORD_MOST = 400;

// `const Analyser = @import("../analysis.zig");` and `local cfg = require("app.config")`, read off the source, since the
// copy holds no string.
const LOADED = new RegExp(String.raw`^[ \t]*(?:(?:pub|export|local|const|var|let|val)[ \t]+)*(${NAME})[ \t]*:?=[ \t]*@?(?:import|require|preload|load|include)[ \t]*(?:\([ \t]*)?["']([^"'\n]+)["'](?:[ \t]*\))?((?:\.${NAME})*)[ \t]*(?:[;,][ \t]*)?\r?$`, "gmu");
// Dart's `import 'src/text_util.dart' as t;`.
const LOADED_AS = new RegExp(String.raw`^[ \t]*import[ \t]+["']([^"'\n]+)["'](?:[ \t]+deferred)?\s+as[ \t]+(${NAME})`, "gmu");

/** A file by its own name, which is what it is reached by: `../analysis.zig`, or `app.config`, which names no extension. */
function stemOf(path, lang) {
  const file = path.split("/").at(-1);
  const last = file.split(".").at(-1);
  return last !== file && EXT_BY_LANG[lang]?.includes(last) ? file.slice(0, -last.length - 1) : last;
}

// Lua's variable `span` is as like to be a value as the file `span.lua`, and only a file that spells that module's path
// says which: `require("app.span")`, `reload("app.span")`.
const SPELLED = /["']((?:[\w-]+[./])+[\w-]+)["']|\b(?:require|dofile|loadfile)\b[ \t(]*(?:["']([^"'\n]+)["']|:([\w.-]+))/g;
const LUAS = idSet("LUAS", ["lua", "luau", "moonscript", "fennel"]);

/** The modules a Lua file spells the path of, each by the name it is reached by. */
export function loadedStems(source, lang) {
  if (!LUAS.has(lang)) return {};
  const stems = new Set([...source.matchAll(SPELLED)].map((m) => stemOf(m[1] ?? m[2] ?? m[3], lang)));
  return stems.size ? { loads: [...stems].join(" ") } : {};
}

// Where a name written bare is another file's only by way of a line that takes that file in, which is all there is to
// tell the language's own `writeFile` or `load` from one this repository defines. Nim's `std/` and `pkg/` are nobody's here.
const NIM_TAKES = /^[ \t]*(import|include|export|from)\b((?:[^\n]*[,[][ \t]*\r?\n|[ \t]*\r?\n)*[^\n]*)/gm;
const NIM_ITEM = /(?<![\w./])((?:[\w.]+\/)*)(?:\[([^[\]]*)\]|(\w+))/g;
const FORM_MOST = 4000;
const GDSCRIPT_BASE = /\bextends[ \t]+(?:["'](?:res:\/\/)?([^"'\n]+)["']|(\w+))/g;
const RACKET_TAKES = /\((require(?:\/[\w/]+)?|lazy-require|include|reprovide)(?=[\s(])/g;
// What follows the file in `(submod "a.rkt" main)` is a part of it, and no `main.rkt`.
const RACKET_SUBMODULE = /\(submod\s+("[^"\n]*"|[^\s()"]+)[^()]*\)/g;
const NUSHELL_TAKES = /^[ \t]*(export[ \t]+)?(?:use|source(?:-env)?|overlay[ \t]+use)[ \t]+(?:-\S+[ \t]+)*["'`]?([^\s"'`;#]+)/gm;
const JANET_TAKES = /\((use|import\*?)(?=\s)/g;

/** The word and the text of each form that opens at a match, read off the source, whose strings the copy has blank. One inside another is that one's text. */
function* formsOf(pattern, code, source) {
  let to = 0;
  for (const m of code.matchAll(pattern)) {
    if (m.index < to) continue;
    let depth = 0;
    to = m.index;
    for (const most = Math.min(code.length, m.index + FORM_MOST); to < most; to++) {
      if (code[to] === "(" || code[to] === "[") depth++;
      else if ((code[to] === ")" || code[to] === "]") && --depth === 0) break;
    }
    yield { word: m[1], text: source.slice(m.index + m[0].length, to) };
  }
}

const TAKERS = {
  // A script's functions are its class's, so another calls one bare only as its own, inherited however far up.
  gdscript: (code, source) => [...source.matchAll(GDSCRIPT_BASE)].map(([, path, name]) => ({ path: path?.replace(/\.gd$/, "") ?? name, on: true })),
  nim: (code) => {
    const taken = [];
    const handed = new Set();
    for (const [, word, list] of code.matchAll(NIM_TAKES)) {
      const said = word === "from" ? list.replace(/\simport\b[^]*/, "") : list.replace(/\sexcept\b[^]*/, "").replace(/\sas\s+\w+/g, "");
      for (const [, ahead, group, name] of said.matchAll(NIM_ITEM)) {
        for (const one of name === undefined ? (group.match(/[\w./]+/g) ?? []) : [name]) {
          if (word === "export") handed.add(one.split("/").at(-1));
          else if (!/^(?:std|pkg)\//.test(ahead)) taken.push(ahead + one);
        }
      }
    }
    return taken.map((path) => ({ path, on: handed.has(path.split("/").at(-1)) }));
  },
  // A string is a path from a directory a form of the repository's own may choose, and a word one from a collection's top.
  racket: (code, source) =>
    [...formsOf(RACKET_TAKES, code, source), { text: /#lang[ \t]+(\S+)/.exec(source)?.[1] ?? "" }].flatMap(({ text }) =>
      [...text.replace(RACKET_SUBMODULE, "$1").matchAll(/"([^"\n]+)\.rkt"|(?<![\w"./+-])([\w+-][\w./+-]*)/g)].map(([, file, module]) => ({
        path: module ?? file.replace(/^(?:\.\.?\/)+/, ""),
        on: false,
      }))),
  nushell: (code, source) => [...source.matchAll(NUSHELL_TAKES)].map(([, on, path]) => ({ path: path.replace(/^~\/|\.nu$|\/$/g, ""), on: on !== undefined })),
  // `(import ./sh)` leaves its names under `sh/`, and only a prefix of nothing makes them the file's own.
  janet: (code, source) =>
    [...formsOf(JANET_TAKES, code, source)]
      .filter(({ word, text }) => word === "use" || /:prefix\s+""/.test(text))
      .flatMap(({ text }) => (text.replace(/:[\w-]+\s+\S+/g, "").match(/[\w./@-]+/g) ?? []).map((path) => ({ path, on: /:export\s+true/.test(text) }))),
};

assertKeyed("TAKERS", TAKERS, [], hostedBy("lexical"));

/** The paths of the files this one takes in, and those of them it hands on to whoever takes it, in the languages that say. */
export function takenIn(code, source, lang) {
  if (!Object.hasOwn(TAKERS, lang)) return {};
  const all = TAKERS[lang](code, source);
  const paths = (list) => [...new Set(list.map(({ path }) => path).filter((path) => path.length <= WORD_MOST && !/\s/.test(path)))].slice(0, WORDS_MOST).join(" ");
  const hands = paths(all.filter(({ on }) => on));
  return { takes: paths(all), ...(hands !== "" ? { hands } : {}) };
}

/**
 * What a file gives a name of its own. `names` is each short name, by an import or a binding, to the whole of it in
 * parts, no more of them than a word is told by, since each call of the short one writes them out, and `loaded` the ones
 * a file was loaded into. `modules` is ML's, whose own name is as often the module's here as the longer one is:
 * `module Digest = Dune_digest`. `members` is what an import names one by one, in parts, and `groups` where in the code
 * it does: a name there is said of its owner, and not of this repository. `referred` is what Clojure's `:refer` lists,
 * each a name a namespace holds and none of them a namespace.
 */
function shortNames(code, source, lang) {
  const names = new Map();
  const loaded = new Set();
  const modules = new Map();
  const members = [];
  const groups = [];
  const referred = new Set();
  for (const [, short, path, under] of source.matchAll(LOADED)) {
    const stem = stemOf(path, lang);
    if (stem === "") continue;
    names.set(short, endsOf([stem, ...under.split(".").filter((part) => part !== "")]));
    loaded.add(short);
  }
  for (const [, path, short] of source.matchAll(LOADED_AS)) names.set(short, [stemOf(path, lang)]);
  for (const [, whole, short] of code.matchAll(REQUIRED)) names.set(short, endsOf(whole.split(".")));
  if (lang === "clojure") for (const [, whole, list] of code.matchAll(REFERRED)) {
    const owners = endsOf(whole.split("."));
    for (const name of list.match(/[^\s,]+/g) ?? []) {
      names.set(name, [...owners, name]);
      members.push([...owners, name]);
      referred.add(name);
    }
  }
  if (lang === "d") for (const [, whole, list] of code.matchAll(SELECTED)) {
    const owners = endsOf(whole.split("."));
    for (const one of list.split(",")) {
      const [, short, name = short] = /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*(?:=\s*([\p{L}_][\p{L}\p{N}_]*)\s*)?$/u.exec(one) ?? [];
      if (short) names.set(short, [...owners, name]);
    }
  }
  for (const [, word, short, whole] of code.matchAll(RENAMED)) {
    if (word === "module") {
      if (/^\p{Lu}[^.:]*$/u.test(whole)) modules.set(short, whole);
      // Julia's `const HT = HTTP` is a module of one part.
    } else if (LINKS.test(whole) || word === "namespace" || (lang === "julia" && word === "const" && /^\p{Lu}/u.test(whole))) names.set(short, endsOf(whole.split(LINKS)));
  }
  for (const m of code.matchAll(IMPORTED)) {
    const [text, word, isStatic, whole, list, short] = m;
    const parts = endsOf(whole.split(LINKS));
    // `import java.util.List` brings `List` in, and Haskell's `import Data.Text` or Perl's `use Sub::Util` no short name.
    if (list === undefined) {
      // Written whole, whatever short name another import gives its first part: `import Text.Pandoc` beside
      // `import qualified Data.Text as Text`. D's `import dub.project` is a file, and no `project` that `dub.d` holds.
      if (isStatic || (lang !== "d" && parts.length > 1)) members.push(parts);
      // `import a.b.*` opens `b` and gives no name to it.
      if (code.startsWith(".*", m.index + text.length)) continue;
      if (short !== undefined || word === "alias" || /^\p{Ll}/u.test(whole)) names.set(short ?? parts.at(-1), parts);
      continue;
    }
    groups.push({ from: m.index + text.lastIndexOf("{"), to: m.index + text.length });
    for (const one of list.split(",")) {
      const [, name, as] = /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*(?:(?:=>|as)\s*([\p{L}_][\p{L}\p{N}_]*)\s*)?$/u.exec(one) ?? [];
      // `{Lazy => _}` leaves one out.
      if (!name || name === "_" || as === "_") continue;
      names.set(as ?? name, [...parts, name]);
      members.push([...parts, name]);
    }
  }
  return { names, loaded, modules, members, groups, referred };
}

/** A copy with each stretch of `cuts`, in source order, blanked. */
function without(code, cuts) {
  const parts = [];
  let at = 0;
  for (const { from, to } of cuts) {
    parts.push(code.slice(at, from), blank(code.slice(from, to)));
    at = to;
  }
  return parts.join("") + code.slice(at);
}

// The longest type arguments run, and as far ahead of a name as what it stands in is looked for.
const ARGUMENTS_MOST = 200;
const AHEAD_MOST = 200;
const DECLARES_MOST = 1000;
// Not type arguments: `i<n && j>(k)`.
const COMPARED = /[;{}]|\|\||&&\s*[\p{L}\p{N}_!(]/u;
// Where a call that is handed a block starts. After any other word the name is what that word declares, as `package app {` does.
const HANDS_A_BLOCK = /(?:^|[\n=({\[.,;:&|?!+>-]|(?<![\p{L}\p{N}_$.])(?:return|try|await|yield|else|in|throw|and|or|not))[ \t]*$/u;
// Swift's `if ready {` and `for one in all {` go on to their own block. A label of a call may be one of these words.
const HEADED = /(?<![\p{L}\p{N}_.])(?:if|guard|while|for|switch)(?![\p{L}\p{N}_:])[^{}]*$/u;
// What opens a block of its own in a type or a function, and is handed none.
const BLOCKS = new Set(["get", "set", "willSet", "didSet", "init", "deinit", "defer", "repeat", "static"]);

/** Whether the name from `start` to `end` is called, by what follows it: parentheses, there or past its type arguments, or a block. */
function isCalled(code, start, end, lang) {
  let at = end;
  while (code[at] === " " || code[at] === "\t") at++;
  if (code[at] === "(" || code[at] === ".") return true;
  if (code[at] === "{") {
    const ahead = code.slice(Math.max(0, start - AHEAD_MOST), start);
    return !BLOCKS.has(code.slice(start, end)) && HANDS_A_BLOCK.test(ahead) && !(lang === "swift" && HEADED.test(ahead));
  }
  const past = closing(code, at, ARGUMENTS_MOST);
  return past !== -1 && /^[ \t]?\(/.test(code.slice(past, past + 2)) && !COMPARED.test(code.slice(at, past));
}

// Where a shell runs a word and does not hand it to another: first in a line or in a list, past a word that opens a
// block or runs its argument, past Bats' `run`, and past what is set for that one command.
const RUNS = /(?:^|[;|&!`)]|(?<![=(])\(|(?<!\$)\{(?=[ \t])|(?<![\w-])(?:then|do|else|elif|if|while|until|command|eval|exec|time|trap|builtin|sudo|xargs|and|or|not|begin)[ \t])[ \t]*(?:\w*run[ \t]+(?:-\S+[ \t]+)*)?(?:[A-Za-z_]\w*\+?=(?:[^\s;|&()`"']|"[^"]*"|'[^']*')*[ \t]+)*$/;
const COMMANDS = idSet("COMMANDS", ["shell", "fish"]);
// What a completion of fish's is told to run, `complete -c git -n __is_ready`: a command, and as often a string of them,
// `-n 'not __is_ready; and __has_one'`.
const COMPLETES = /(?<![\w-])complete[ \t][^;|&(]*[ \t](?:-n|--condition)(?:[ \t]+|=)$/;
const CONDITIONS = /^[ \t]*complete[ \t][^\n]{0,1000}?[ \t](?:-n|--condition)(?:[ \t]+|=)(?:"([^"\n]*)"|'([^'\n]*)')/gm;
const CONDITION = /(?:^|[;(|&])[ \t]*(?:(?:and|or|not|begin)[ \t]+)*([A-Za-z_][\w-]*)/g;

/** Whether the word from `start` to `end` is a command, read off the source: the copy has no `$(` a string holds. */
function isCommand(source, start, end, lang) {
  const from = Math.max(0, start - AHEAD_MOST);
  // A line ending in a backslash goes on. One cut short opens on nothing that is known.
  const ahead = (from === 0 ? "" : "_") + source.slice(from, start).replace(/\\\r?\n/g, "  ");
  const cut = ahead.lastIndexOf("\n");
  // What a pair of parentheses holds is over.
  const line = ahead.slice(cut + 1).replace(/\$?\([^()]*\)/g, "_");
  if (!RUNS.test(line) && !(lang === "fish" && COMPLETES.test(line))) return false;
  // One that nothing on the line opened, nor the end of the line above, closes a pattern: `build) build;;`.
  const within = line.includes("(") || /[|&(][ \t\r]*$/.test(ahead.slice(0, Math.max(0, cut)));
  return within || !/^[ \t]*(?:\|[^()\n]*)?\)/.test(source.slice(end, end + AHEAD_MOST));
}
// `plugins=(git build)` holds words and runs none.
const SHELL_LIST = /(?<=\w\+?=)\([^()]*\)/g;

const ITSELF = new Set(["self", "this", "super", "Self", "cls", "__MODULE__"]);

/** Whether the name from `start` to `end` stands in a line that only declares it. */
function isPrototype(code, start, end) {
  const ahead = code.slice(Math.max(0, start - AHEAD_MOST), start);
  const cut = ahead.lastIndexOf("\n");
  if ((cut === -1 && start > AHEAD_MOST) || !PROTOTYPE.test(ahead.slice(cut + 1))) return false;
  const past = closing(code, code.indexOf("(", end), DECLARES_MOST);
  return past !== -1 && /^\s*;/.test(code.slice(past, past + 4));
}

/**
 * The names a file reaches for that it does not define itself, as written: `name` for one with nothing ahead of it,
 * `Owner.name` for one reached through an owner, its own owners ahead of it where it has any, since
 * `std.testing.expect` is not the `expect` of this repository's own `testing`, and `?.name` for one called on a
 * value. A name the file imported or bound short is written out. Of more than four parts the first is kept, which
 * says whose the name is, and the last three. Which of them another file defines is the corpus's to say (`refs.mjs`).
 */
export function reachesFor(written, definitions, shape, source = written, lang = null, inner = []) {
  const told = shape.directives ? written.replace(shape.directives, blank) : written;
  const { names: short, loaded, modules, members, groups, referred } = shortNames(told, source, lang);
  const runs = COMMANDS.has(lang);
  // A list with a call in it is left, though the call stands in a string and its parentheses are blank here.
  const listed = (list, at) => (/[()]/.test(source.slice(at + 1, at + list.length - 1)) ? list : blank(list));
  const code = without(runs ? told.replace(SHELL_LIST, listed) : told, groups);
  const own = new Set(definitions.map((d) => keyOf(d.name, lang)));
  for (const pattern of [DECLARED, ...(DECLARES[lang] ?? [])]) for (const [, name] of code.matchAll(pattern)) own.add(keyOf(name, lang));
  for (const name of boundIn(code, lang)) own.add(name);
  const library = LIBRARY[lang] ?? (shape.preprocessor ? STD : null);
  // A class a function holds is what its name means in that block, and a short name an import gave is that everywhere.
  const scopes = Map.groupBy(inner.filter(({ name }) => !short.has(name)), ({ name }) => name);
  const heldAt = (name, at) => scopes.get(name)?.some(({ from, to }) => from <= at && at < to) === true;
  const words = new Set();
  const add = (word) => {
    if (words.size < WORDS_MOST && word.length <= WORD_MOST) words.add(word);
  };
  // Clojure's `shop/cart` is what `shop` holds, and never the namespace `shop.cart`.
  const asHeld = (parts) => add(wordOf(parts).replace(/\.(?=[^.]*$)/, "/"));
  // What the word ahead says is no function: `struct stat *`, `raise Program_Error`.
  const asNoCall = (parts) => add(wordOf(["#", ...parts]));
  const take = (owners, name, at = -1, say = (parts) => add(wordOf(parts))) => {
    const [first] = owners;
    if (ITSELF.has(first)) {
      // `self.name()` is its own or its parent's, and `self.router.name()` is called on what it holds.
      if (owners.length > 1) take(["?"], name);
      return;
    }
    if (heldAt(first ?? name, at)) return;
    // Alone, a short name says too little and a word like `new` calls nothing. Under an owner both are names: `Data.Aeson.TH`, `Cache.delete`.
    if ((first === undefined || first === "?") && (name.length < 3 || NOT_CALLED.has(name))) return;
    if (first === undefined && own.has(keyOf(name, lang))) return;
    // Haskell's `as Text.Lazy` gives a short name of more than one part.
    let many = Math.max(1, owners.length);
    while (many > 1 && !short.has(owners.slice(0, many).join("."))) many--;
    const given = short.get(first === undefined ? name : owners.slice(0, many).join("."));
    const [root] = given ?? owners;
    if (library?.test(wordOf(first === undefined ? (given ?? [name]) : [root, ...(given ?? []).slice(1), name])) && !loaded.has(first ?? name) && !loaded.has(root)) return;
    // What a file was loaded into and is called itself is that file's: `local isempty = require("table.isempty")`.
    if (first === undefined && given?.length === 1 && loaded.has(name)) say([root, root]);
    else if (first === undefined) say(given ?? [name]);
    else say([...(given ?? [first]), ...owners.slice(many), name]);
    if (modules.has(first)) say([modules.get(first), ...owners.slice(1), name]);
  };
  // Scala writes `_root_.` ahead of a path from the top.
  const through = (chain) => chain.split(LINKS).filter((part) => part !== "" && part !== "_root_").map((part) => part.replace(/[!?]$/, ""));
  const clojure = lang === "clojure";
  for (const parts of members) if (!library?.test(wordOf(parts))) (clojure ? asHeld(parts) : add(wordOf(parts)));
  const bare = shape.calls === "bare";
  const bound = bare ? new Set([...code.matchAll(BOUND)].map((m) => m[1])) : null;
  for (const { 0: text, 1: ahead, 2: name, index } of code.matchAll(bare ? BARE : (CALLS_OF[lang] ?? CALLS))) {
    if (!bare && !isCalled(code, index, index + text.length, lang)) continue;
    const chain = bare ? ahead.replace(/[~?]/.test(code[index - 1] ?? "") ? LABELLED : LABEL, "") : ahead;
    if (chain === "" && bound?.has(name)) continue;
    if (chain === "" && code[index - 1] === ":" && ATOMS.has(lang)) continue;
    if (shape.preprocessor && chain === "" && isPrototype(code, index, index + name.length)) continue;
    if (runs && !isCommand(source, index, index + text.length, lang)) continue;
    if (ON_VALUE.test(code.slice(Math.max(0, index - 12), index))) {
      take(["?"], name);
      continue;
    }
    // Shell's `log::info` is one name, marks and all.
    if (shape.whole && chain !== "" && !chain.includes("/") && !own.has(chain + name) && !library?.test(chain + name)) add(chain + name);
    take(through(chain), name, index, clojure && (chain === "" ? referred.has(name) : chain.endsWith("/")) ? asHeld : undefined);
  }
  // `Conn.Unfetched` names the type and what it lives in, each of which another file may define. A shell has none.
  if (!runs) for (const { 1: chain, 2: name, index } of code.matchAll(bare ? DASHED_TYPED : lang === "cpp" ? CPP_TYPED : TYPED)) {
    if (ON_VALUE.test(code.slice(Math.max(0, index - 3), index))) continue;
    take(through(chain), name, index, lang === "ada" && isException(code, index, index + chain.length + name.length) ? asNoCall : undefined);
  }
  if (shape.preprocessor) for (const { 1: chain, 2: name, index } of code.matchAll(C_TYPED)) take(through(chain), name, index, asNoCall);
  if (shape.selectors) for (const [, owner, name] of code.matchAll(SENT)) take([owner], name);
  if (shape.reaches) for (const [, name] of code.matchAll(shape.reaches)) take([], name);
  if (lang === "fish") for (const [, double, single] of source.matchAll(CONDITIONS)) for (const [, name] of (double ?? single).matchAll(CONDITION)) take([], name);
  if (shape.quotedModules) for (const [, module] of source.matchAll(QUOTED)) take(through(module).slice(0, -1), through(module).at(-1));
  // Off the copy as it was read: Erlang's `-import` is an instruction too, and `code` has those taken out. What is opened
  // is named by it however short the name, and though the file defines one like it.
  const open = (module) => {
    const [first, ...rest] = through(module);
    add(wordOf([...(short.get(first) ?? [first]), ...rest]));
  };
  for (const [, module] of written.matchAll(OPENED)) open(module);
  if (OPENS[lang]) for (const [, list] of written.matchAll(OPENS[lang])) {
    for (const one of list.split(",")) {
      const [module] = /[\p{L}_][\p{L}\p{N}_.]*/u.exec(one) ?? [];
      if (module) open(module);
    }
  }
  return [...words];
}
