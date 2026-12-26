/**
 * How each language read without a parser writes a definition and a base, over a
 * source `lexical-mask.mjs` has blanked.
 *
 * A rule is `[pattern, kind]`: its first group is everything on the line before
 * the name and its second is the name, so the name's offset is known without
 * asking the engine for indices. `kind` is one the code index lists; `scope` for
 * what holds definitions and is none itself, as a Swift extension is; or `value`
 * for a binding or a block whose insides are nobody else's to call. Where two
 * rules name the same place, the first of them wins.
 *
 * `GENERIC` is what a language with no entry is read by: the words nearly every
 * language that declares by keyword declares with. It is written to leave a
 * definition out before it takes a line that is none, since a missing name costs
 * one search and a false one sends a session to call something that is not there.
 */
import { assertKeyed, hostedBy } from "./langs.mjs";

const ID = String.raw`[\p{L}_][\p{L}\p{N}_]*`;
const DOTTED = String.raw`${ID}(?:\.${ID})*`;
// Where a name ends, so a pattern that fails past it cannot settle for the start of it.
const END = String.raw`(?![\p{L}\p{N}_])`;

/** One pair of brackets and what stands in it, brackets of its own to a depth included, as a pattern: no more than two thousand pieces, so one nothing closes costs that and no more. */
const held = (open, close, deep = 3) => {
  const text = `[^${open}${close}]`;
  let inner = `${open}${text}*${close}`;
  for (let level = 2; level < deep; level++) inner = `${open}(?:${text}|${inner})*${close}`;
  return `${open}(?:${text}|${inner}){0,2000}${close}`;
};
const PARENS = held("\\(", "\\)");
const SQUARES = held("\\[", "\\]");
const ANGLES = held("<", ">");

const MODIFIERS = [
  "pub", "public", "private", "protected", "internal", "fileprivate", "package", "open", "export", "exported", "default", "local", "global", "static", "final", "abstract", "sealed",
  "override", "overriding", "virtual", "async", "suspend", "inline", "noinline", "extern", "external", "foreign", "const", "constexpr", "comptime", "unsafe", "safe", "partial", "implicit", "explicit",
  "lazy", "data", "mutating", "nonmutating", "consuming", "borrowing", "nonisolated", "isolated", "distributed", "indirect", "pure", "impure", "elemental", "recursive", "shared", "native", "synchronized", "factory",
  "covariant", "required", "convenience", "optional", "dynamic", "weak", "opaque", "transparent", "erased", "macro", "generic", "threadsafe", "noncomputable", "tailrec", "infix", "prefix", "postfix", "operator", "case",
  "mutable", "readonly", "ref", "unique", "base", "interface", "mixin",
].join("|");
const MODS = String.raw`(?:(?:${MODIFIERS})(?:\([\w ]*\))?[ \t]+)*`;
const ANNOTATIONS = String.raw`(?:@[\w.]+(?:\([^()\n]*\))?[ \t]+)*`;

// Built where its language is first read: a process reads a few of these languages, and building the patterns of all of them cost each one 30 ms.
const rule = (before, name, after, kind, flags = "") => {
  let pattern;
  const get = () => (pattern ??= new RegExp(String.raw`^(\uFEFF?[ \t]*${before})(${name})${after}`, `gmu${flags}`));
  return Object.defineProperty([null, kind], 0, { get, enumerable: true });
};

/** Keyword declarations: `before` words, the words that declare, and what a name may hold. */
const declares = (words, kind, { name = ID, after = END, before = ANNOTATIONS + MODS, flags = "" } = {}) =>
  rule(String.raw`${before}(?:${words})[ \t]+`, name, after, kind, flags);

const TYPE_WORDS = "class|struct|interface|trait|protocol|actor|record|contract|library|mixin|role|entity";
// What may follow a generic function's name: its parameters, a type, a body, or the end of the line.
const OPENS = String.raw`(?=[ \t]*(?:[(<\[{:=;,|-]|$|\r|do\b|is\b|return|returns\b))`;
// A dash or a mark inside a name the word before it already declares is the name's own: `Get-Item`, `push!`.
const DECLARED = String.raw`${ID}(?:[-.:]{1,2}${ID})*[!?]?${END}`;
// A type's name alone on its line is a declaration where its body follows, and a C function's return type where it does not.
const BODY = String.raw`(?=[ \t]*(?:[(<\[{:;=]|do\b|is\b|\r?\n(?:[ \t]*\{|[ \t]+\S)))`;
// What some languages write ahead of the name: the variables a function answers with, `function [a, b] = two(x)`, or its
// type, `function var int: twice(int: p)`. After a name, `: Boolean;` is a type and `= {` a body.
const ANSWERS = String.raw`(?![ \t])(?:(?:${ID}|\[[^\[\]\n]{0,400}\])[ \t]*=[ \t]*(?=${ID}(?:[ \t]*\(|[ \t]*\r?$))|(?:[\p{L}\p{N}_$ \t]|\[[^\[\]\n]{0,400}\]){1,400}:[ \t]+(?=${ID}(?:[ \t]*\(|[ \t]+is\b)))`;
const NOT_ANSWER = String.raw`(?![ \t]*(?:=[ \t]*[%\p{L}_]|:[ \t]+\())`;
// `def` binds a value too, in the languages that have both.
const GENERIC_DEF = declares("def", "fn", { name: DECLARED, after: String.raw`(?=[ \t]*(?:[(<\[{:]|$|\r|do\b))` });

export const GENERIC = {
  rules: [
    rule(String.raw`${ANNOTATIONS}${MODS}(?:func|fun|fn|function|defp|sub|subroutine|proc|procedure|method|defn|defun|macro)[ \t]+(?:${ANSWERS})?`, DECLARED, NOT_ANSWER + OPENS, "fn"),
    GENERIC_DEF,
    declares(TYPE_WORDS, "class", { after: String.raw`${END}(?=[ \t]*(?:,|extends\b|implements\b|with\b|inherits\b|where\b)|${BODY})` }),
    declares("enum|union", "type", { after: END + BODY }),
    // `type(x)` is a call in some of them, so what the name stands for has to follow it.
    declares("type", "type", { after: String.raw`${END}(?=(?:[ \t]*${ANGLES})?[ \t]*(?:=(?!=)|\{)|[ \t]+(?:is|record|distinct|object|struct|interface|enum|table|map|function|readonly|error|service|client|isolated|\p{Lu}[\p{L}\p{N}_]*)${END})` }),
    declares("module|namespace|object", "module", { name: String.raw`${ID}(?:[.:]{1,2}${ID})*`, after: String.raw`(?=[ \t]*(?:[({:;=]|$|\r|where\b|extends\b|is\b|do\b))` }),
  ],
};

/* What a type builds on, read from the end of its name. */

// Only its type parameters, a constructor's own and who may call it stand between a type and its base. Anything else ends
// the search, or a type with no base takes the next one's, and `Box<T extends Item>` its parameter's.
const TO_BASE = String.raw`(?:[ \t\r\n]|${ANGLES}|${SQUARES}|${PARENS}|(?:private|protected)\b|@[\w.]+)*`;
const EXTENDS = new RegExp(String.raw`^${TO_BASE}\bextends[ \t\r\n]+([\p{L}_$][\p{L}\p{N}_$.]*)`, "u");
const colonBase = (past = "") => new RegExp(String.raw`^(?:[ \t\r\n]*${ANGLES})?[ \t\r\n]*(?:final[ \t\r\n]*)?:(?:[ \t\r\n]|(?:public|protected|private|virtual)\b)*(?:::)?${past}([\p{L}_][\p{L}\p{N}_.:]*)`, "u");
const COLON_BASE = colonBase();
// What a Swift enum's cases are written as, `enum Suit: String {`, is no base, and `Codable` behind it is.
const RAW_VALUE = String.raw`(?:String|Character|Float|Double|U?Int\d*)\b[ \t\r\n]*`;
const ENUM_BASE = colonBase(String.raw`(?!${RAW_VALUE}\{)(?:${RAW_VALUE},[ \t\r\n]*)?`);

/* The C family, whose functions are named by their place before a parenthesis and a brace, and by no keyword. */

const braced = (extra = {}) => ({ braces: true, rules: [], ...extra });

/** What a language nobody described is read by where no keyword of `GENERIC` names a function: a type, a name, a parameter list and a brace. */
export const GENERIC_BRACED = braced({ preprocessor: true, guess: true });

const C_MACRO = [/^([ \t]*#[ \t]*define[ \t]+)([A-Za-z_]\w*)\(/gm, "fn"];
// Outside a class, C's `static` keeps a function to its file, and a macro is seen by nothing past it. A header's are
// written to be reached, which its path says (`refs.mjs`).
const STATIC = /(?:^|\s)static\s|^[ \t]*#/;
// C names no base, but a C++ header is a `.h` too, and is asked what C is asked.
const C = braced({ rules: [C_MACRO], preprocessor: true, declares: {}, bases: COLON_BASE, keeps: STATIC });
const CPP = { ...C, rules: [C_MACRO, rule(String.raw`(?:template[ \t]*<[^;{}]{0,2000}>[ \t\r\n]*)?using[ \t]+`, "[A-Za-z_]\\w*", String.raw`(?=[ \t]*=)`, "type")] };
const OBJC = {
  ...C,
  rules: [
    C_MACRO,
    // `@protocol A;` declares nothing, and `@interface A (B)` or `@interface A ()` adds to a class another line defines.
    [/^(@(?:interface|protocol)[ \t]+)([A-Za-z_]\w*)\b(?![\w \t,]*;)(?![ \t]*(?:<[^>\n]*>[ \t]*)?\()/gm, "class"],
    [/^(@(?:interface|implementation)[ \t]+)([A-Za-z_]\w*)/gm, "scope"],
  ],
  selectors: true,
  attributes: /^\s*(?:NS|UI|CF|API|SWIFT|OBJC)_[A-Z_]+\b(?:[ \t]*\(.*\))?\s*$/,
};

// What follows a function's last group of parameters where one may stand in no parentheses.
const SPACED = /^\s*[=:|]/;

/* Haskell and what is written like it: a signature names what it types, and an equation what has none. */

const HS_NAME = String.raw`[\p{Ll}_][\p{L}\p{N}_']*`;
const HS_TYPE = String.raw`\p{Lu}[\p{L}\p{N}_']*`;
const HS_WORDS = String.raw`(?!(?:data|type|newtype|class|instance|module|import|infix|infixl|infixr|deriving|foreign|default|where|let|in|if|then|else|case|of|do)\b|pattern[ \t]+\p{Lu})`;
// Written between its operands, an operator is what the line defines, and not the first of them: `a <+> b =`.
const NOT_INFIX = String.raw`(?![ \t]+(?:\x60|(?![=|][ \t])[-!#$%&*+./<>?@^~:\\|=]+[ \t]))`;
const signature = (mark, before = "", name = HS_NAME) => rule(before, name, String.raw`(?=(?:[ \t]*,[ \t]*${name})*[ \t]*(?:\r?\n[ \t]+)?${mark})`, "fn");
const EQUATION = rule("", HS_WORDS + HS_NAME, String.raw`(?![\p{L}\p{N}_'])${NOT_INFIX}(?=(?:[ \t]+(?:[^\s=|:]|:(?!:))(?:[^=|\n:]|:(?!:))*|[ \t]*)(?:=(?![=>])|\|(?!\|)))`, "fn");
const haskell = (...functions) => ({
  rules: [
    ...functions,
    declares("data|newtype|type(?:[ \\t]+(?:family|alias))?", "type", { before: "", name: HS_TYPE, after: "" }),
    rule(String.raw`class[ \t](?:[^=\n]*(?:=>|<=))?[ \t]*`, HS_TYPE, "", "class"),
    declares("module", "module", { before: String.raw`(?:(?:port|effect)[ \t]+)?`, name: String.raw`\p{Lu}[\p{L}\p{N}_.']*`, after: "" }),
  ],
  topOnly: true,
  once: true,
  fileModule: true,
  calls: "bare",
  curried: SPACED,
});
const ONE_COLON = ":(?![:=])";
// `%inline` and a multiplicity, `0 lemma : ...`, stand ahead of a signature too.
const IDRIS_WHO = String.raw`(?:(?:public|export|private|total|partial|covering|%\w+|[01])[ \t]+)*`;
const AGDA_NAME = String.raw`(?!_\s)[^\s(){};.@"]+`;

/* ML and what is written like it: only a binding that takes a parameter, or is bound to a function, is one a caller calls. */

const ML_WORD = String.raw`[\p{L}_][\p{L}\p{N}_']*`;
const ML_END = String.raw`(?![\p{L}\p{N}_'])`;
const ml = ({ mods = "rec", refused = "in", written = HS_NAME, types = "" } = {}) => {
  const led = (words) => String.raw`(?:${words})(?:\[@[^\]\n]*\]|%\w+)*[ \t]+(?:(?:${mods})[ \t]+)*`;
  const lead = led("let|and");
  const bound = String.raw`(?=[^=:\n]{0,300}(?::[^=]{0,300})?=)`;
  const word = String.raw`(?!(?:open|exception|module|rec|nonrec|class|type|method|lazy|${refused})${ML_END})`;
  const name = String.raw`${word}(?!_${ML_END})${written}`;
  const arrow = String.raw`(?:async[ \t]*)?(?:${PARENS}(?:[ \t]*:[^=\n]+)?|\w+)[ \t]*=>`;
  return {
    // Reason: `(a, b) => a + b`, on its own or after the type of the binding.
    arrow: rule(lead, name, String.raw`(?=[ \t]*(?::(?:[^=\n]|=>){0,300}?)?=[ \t\r\n]*${arrow})`, "fn"),
    lets: [
      rule(lead, name, String.raw`(?=${types}\s+(?!in\b|:=)[^=:\s]|[ \t]*(?:\r?\n[ \t]*)?:[^=]{1,300}->[^=]{1,300}=|[ \t]*(?::[^=\n]+)?=[ \t]*(?:\r?\n[ \t]*)?(?:fun|function)\b)`, "fn"),
      // What any other binding opens on the way to its value is its own, whatever stands in the name's place: `let () =`,
      // `let a, b =`, `let ( >>= ) m f =`, `let%test "adds" =`.
      rule(lead, name + ML_END, bound, "value"),
      rule(led("let"), String.raw`${word}(?:${ML_WORD}${ML_END}|[^\s=:\p{L}])`, bound, "value"),
    ],
  };
};
// F#'s `[<Literal>]` and `[<AllowNullLiteral>]`, which may stand between the word and the name.
const FS_ATTRIBUTE = String.raw`\[<(?:[^>\n]|>(?!\]))*>\]`;
const ML_TYPES = [
  rule(String.raw`(?:type|and)[ \t]+(?:(?:${FS_ATTRIBUTE}|rec|nonrec|private|public|internal)[ \t]+)*(?:(?:\([^)\n]*\)|[+-]?(?:'\w+|_))[ \t]+)?`, ML_WORD, String.raw`(?=(?:<[^>\n]*>)?[ \t]*(?:\([^)\n]*\)[ \t]*)?(?:=|$|\r))`, "type"),
  declares("module(?:[ \\t]+(?:rec|type|internal|private|public))*|namespace(?:[ \\t]+rec)?", "module", { before: "", name: String.raw`\p{Lu}[\p{L}\p{N}_.']*` }),
];
const FS_WHO = "rec|inline|mutable|private|public|internal";
// A function's name may open on a capital here, and its type parameters stand against it, as its parameters may: `load<'T>(key)`.
const FS = ml({ mods: `${FS_ATTRIBUTE}|${FS_WHO}`, refused: `in|${FS_WHO}`, written: ML_WORD, types: String.raw`(?:<(?:->|[^<>\n]|<[^<>\n]*>)*>)?(?:\(|\s+(?!in\b|:=)[^=:\s])|` });
const OCAML = {
  rules: [
    ...ml().lets,
    // No type is named by a capital here, so `and Tree : S = struct` goes on with a `module rec`.
    rule("and[ \\t]+", String.raw`\p{Lu}[\p{L}\p{N}_']*`, String.raw`(?=[ \t]*[:=(])`, "module"),
    ...ML_TYPES,
  ],
  // Its signatures write what a value does above it or under it, as each author likes.
  declares: { rules: [rule("val[ \\t]+", HS_NAME, String.raw`(?=[ \t\r\n]*:)`, "fn")], typed: true, under: /^\(\*\*(?![*/])/ },
  chains: true,
  calls: "bare",
  curried: SPACED,
};
// Its interfaces bind what JavaScript defines, and none read here says what one does.
const REASON = { ...OCAML, rules: [ml().arrow, ...OCAML.rules], declares: undefined };

/* Lisps: a list that opens on a word that declares, at the margin. */

const LISP_NAME = String.raw`(?![#'^])[^\s()\[\]{}";,\x60]+`;
// Clojure's `^:private` and `^{:doc "..."}` stand between the word and the name, and a linter's settings nest four deep in one.
const LISP_META = String.raw`(?:\^(?:${held("\\{", "\\}", 4)}|[^\s{]\S*)[ \t\r\n]+)*`;
// What stands between a name and the string that documents it: nothing in Clojure and Janet, the parameters elsewhere.
const DOC_NEXT = /^[ \t\r\n]*/;
const DOC_PAST_PARAMS = new RegExp(String.raw`^[ \t\r\n]*(?:${PARENS}|${SQUARES}|nil\b)?`);
const lisp = ({ fns, types = null, modules = null, more = [], ahead = "", ...rest }) => ({
  rules: [
    ...more,
    ...(modules === null ? [] : [rule(String.raw`\((?:${modules})[ \t\r\n]+${LISP_META}`, LISP_NAME, "", "module")]),
    rule(String.raw`${ahead}\((?:${fns})[ \t\r\n]+${LISP_META}\(?(?:setf[ \t]+)?`, LISP_NAME, "", "fn"),
    ...(types === null ? [] : [rule(String.raw`${ahead}\((?:${types})[ \t\r\n]+${LISP_META}\(?`, LISP_NAME, "", "type")]),
  ],
  body: DOC_PAST_PARAMS,
  documents: "string",
  topOnly: true,
  // Clojure's `#_` skips the form under it, and so does Racket's `#;` alone on its line, blank in the copy from its semicolon on.
  discards: /^(?:#_|[^]?#;[ \t\r]*\n)/,
  whole: true,
  fileModule: modules !== null,
  calls: "bare",
  ...rest,
});
// `(define limit 10)` binds a value: a function's name opens a list of its own, or is bound to a lambda, at once or under a `let`.
const SCHEME_DEFINE = String.raw`\(define(?:\*|:|-public|-for-syntax|/[\w-]+)?[ \t\r\n]+`;
const SCHEME_LAMBDA = String.raw`\((?:lambda\*?|λ|case-lambda|match-lambda\*?|named-lambda|opt-lambda)[\s(]`;
const SCHEME = lisp({
  fns: "define-syntax|define-syntax-rule",
  types: "define-record-type|define-structure|define-struct|struct",
  more: [rule(String.raw`${SCHEME_DEFINE}\(+`, LISP_NAME, "", "fn"), rule(SCHEME_DEFINE, LISP_NAME, String.raw`(?=[ \t\r\n]+(?:\(let\*?[ \t\r\n]+${PARENS}[ \t\r\n]*)?${SCHEME_LAMBDA})`, "fn")],
  // A library's definitions stand inside its own list, and are indented for it.
  library: /^\((?:define-library|library|module)[ \t\r\n]/m,
  // What follows the name is the rest of its own list, or the value bound to it.
  params: false,
  body: /^(?:[^()]|\([^()]*\)){0,400}\)/,
});

const HY_WHO = String.raw`(?:[ \t\r\n]+(?::async|:tp|\[[^\]\n]*\]|#\^[ \t]*(?:${PARENS}|[^\s(]\S*)))*`;

/* Languages that declare a routine in one place and write it in another. */

// How far a header runs: to `is` before the semicolon that would end it, or to what says that the routine is another
// one, or a foreign one, and so is written out nowhere. A comment on the way is one blank, however long, and the
// `return self as result` of a constructor opens no body.
const HEADER = String.raw`(?:\s+(?!\s)|[^\s;()]|${PARENS}){0,400}?\b(?:is|(?<!\bself\s+)as|renames|import)\b`;
// The routine written out and not only declared.
const WRITTEN = `(?=${HEADER})`;

// Quoted, a name is blank in the copy the rules read, and its marks are what is left of it.
const SQL_PART = String.raw`(?:["\[\x60][^"\]\x60\n]*["\]\x60]|[\p{L}_][\p{L}\p{N}_$]*)`;
const SQL_NAME = `${SQL_PART}(?:\\.${SQL_PART})*`;
// Oracle writes one or the other itself on what it exports from a schema.
const EDITION = String.raw`(?:(?:non)?editionable[ \t]+)?`;
const SQL = {
  rules: [
    rule(String.raw`create[ \t]+(?:or[ \t]+(?:replace|alter)[ \t]+)?${EDITION}(?:definer[ \t]*=[ \t]*\S+[ \t]+)?(?:function|procedure|proc|trigger|aggregate)[ \t]+(?:if[ \t]+not[ \t]+exists[ \t]+)?`, SQL_NAME, "", "fn", "i"),
    // Transact-SQL writes a routine out again under ALTER. Postgres only sets something on one, as `OWNER TO` does.
    rule(String.raw`alter[ \t]+(?:function|procedure|proc|trigger)[ \t]+`, SQL_NAME, String.raw`(?![\p{L}\p{N}_$.])(?=\s*(?:@|\(\s*(?:@|\)\s*returns\b)|as\b|with\b|on\s+${SQL_NAME}\s+(?:with|for|after|instead)\b))`, "fn", "i"),
    rule(String.raw`create[ \t]+(?:or[ \t]+replace[ \t]+)?(?:(?:global|local|temporary|temp|unlogged|materialized|external|virtual|(?:no[ \t]*)?force|editioning|(?:non)?editionable)[ \t]+)*(?:table|view|type(?![ \t]+body\b)|domain|schema)[ \t]+(?:if[ \t]+not[ \t]+exists[ \t]+)?`, SQL_NAME, "", "type", "i"),
  ],
  flat: true,
  quoted: true,
  calls: "bare",
};

// An attribute may run over several lines, `@Test("each", arguments: [`, and its last goes on to what it is written for.
const SWIFT_LEAD = String.raw`(?:@[\w.]+(?:${PARENS})?[ \t]+)*${MODS}`;
// Each word spelled once: one that two alternatives both take is read in twice the ways.
const SCALA_MODS = String.raw`(?:(?:${MODIFIERS})(?:\[\w+\])?[ \t]+)*`;
const SHELL_NAME = String.raw`[\p{L}_.:@+-][\p{L}\p{N}_.:@+/-]*`;
const LEAN_LEAD = String.raw`(?:@\[[^\]\n]*\][ \t]*)?(?:(?:public|private|protected|noncomputable|nonrec|meta|partial|unsafe|scoped|local)[ \t]+)*`;
// The dot of `mapAll.{u}` opens its universes and is no part of the name.
const LEAN_NAME = String.raw`[\p{L}_](?:[\p{L}\p{N}_'!?]|\.(?!\{))*`;
const ROCQ_LEAD = String.raw`(?:#\[[^\]\n]*\][ \t]*)?(?:(?:Local|Global|Program|Polymorphic|Monomorphic|Private)[ \t]+)*`;
const ROCQ_NAME = String.raw`[\p{L}_][\p{L}\p{N}_']*`;
const JULIA_MACROS = String.raw`(?:(?:\w+\.)*@[\w.]+(?:\([^)\n]*\))?[ \t]+)*`;
const JULIA_NAME = String.raw`[\p{L}_][\p{L}\p{N}_!]*`;
const VISUAL_BASIC_WHO = String.raw`(?:<[^>\n]*>[ \t]*)?(?:(?:public|private|protected|friend|shared|shadows|partial|overrides|overridable|overloads|mustoverride|notoverridable|mustinherit|notinheritable|static|default|async|iterator|declare|ptrsafe)[ \t]+)*`;
const VISUAL_BASIC = {
  rules: [
    // A property is a routine for each of `Get`, `Let` and `Set` in the older language, and may be named by one of them in the newer.
    rule(String.raw`${VISUAL_BASIC_WHO}(?:sub|function|operator|property[ \t]+(?:get|let|set)(?=[ \t]+[\p{L}_]\w*[ \t]*\())[ \t]+`, ID, "", "fn", "i"),
    rule(String.raw`${VISUAL_BASIC_WHO}(?:class|structure|interface|module)[ \t]+`, ID, "", "class", "i"),
    rule(String.raw`${VISUAL_BASIC_WHO}(?:enum|type)[ \t]+`, ID, String.raw`(?=[ \t]*(?:$|\r|As\b))`, "type", "i"),
  ],
};
const FORTRAN = {
  // What carries a line on to the next, in a list of parameters over several.
  joins: /&[ \t]*\r?\n\s*&?/g,
  parts: /^\s*(?:contains|private|public|implicit)\b/i,
  rules: [
    // What an interface block holds is written out somewhere else.
    rule(String.raw`(?:abstract[ \t]+)?`, "interface", String.raw`(?=[ \t]*(?:$|\r|[\w(]))`, "value", "i"),
    rule(String.raw`(?!end\b)(?:(?:pure|elemental|recursive|impure|module|integer|real|logical|complex|character|double[ \t]+precision|type|class)(?:[ \t]*\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)|[ \t]*\*[ \t]*\d+)?[ \t]+)*(?:function|subroutine)[ \t]+`, ID, "", "fn", "i"),
    rule(String.raw`(?:module|program|submodule[ \t]*\([^)\n]*\))[ \t]+`, String.raw`(?!procedure\b|function\b|subroutine\b)${ID}`, String.raw`(?=[ \t]*(?:$|\r))`, "module", "i"),
    rule(String.raw`type(?:(?:[ \t]*,[^:\n]*|[ \t]*)::[ \t]*|[ \t]+)`, String.raw`(?!is\b)${ID}`, String.raw`(?=[ \t]*(?:$|\r))`, "type", "i"),
  ],
};
const VERILOG_TYPE = String.raw`${ID}(?:[ \t]*#[ \t]*${PARENS})?(?:::${ID}(?:[ \t]*#[ \t]*${PARENS})?)*`;
const VERILOG = {
  // A module's ports may start on the line below its name, at the margin.
  parts: /^\s*[(#]/,
  rules: [
    [/^([ \t]*typedef[ \t]+(?!class\b)(?:[^;{}]|\{[^{}]*\}){0,400}?[\s}\]])([A-Za-z_]\w*)(?=[ \t]*;)/gm, "type"],
    declares("(?:interface[ \\t]+)?class(?:[ \\t]+(?:automatic|static))?", "class", { before: String.raw`(?:virtual[ \t]+)?` }),
    declares("(?:module|interface|package|program)(?:[ \\t]+(?:automatic|static))?", "module", { before: "", name: String.raw`(?!class\b)${ID}` }),
    // What it returns is one of the language's own types or somebody's: `my_pkg::cfg_t`. An `extern` one is written further down.
    rule(String.raw`(?:(?:virtual|static|protected|local|pure)[ \t]+)*(?:function|task)[ \t]+(?:(?:automatic|static|void|signed|unsigned|integer|int|bit|logic|reg|real|string)[ \t]+|\[[^\]\n]*\][ \t]*)*(?:${VERILOG_TYPE}(?:[ \t]+(?:un)?signed)?(?:[ \t]*\[[^\]\n]*\])*[ \t]+)?`, String.raw`${ID}(?:::${ID})*`, String.raw`(?=[ \t]*[(;])`, "fn"),
  ],
  // `fifo #(.DEPTH(8)) u_fifo (` uses the module `fifo`, and only the instance's name stands before a parenthesis.
  reaches: new RegExp(String.raw`^[ \t]*(${ID})(?:\s*#\s*${PARENS}\s*|[ \t]+)${ID}\s*(?:\[[^\]\n]*\]\s*)?\(`, "gmu"),
};
const LUA_NAME = String.raw`${ID}(?:[.:]${ID})*`;
// A module written as the function that builds it hangs its members on the table it hands back: `function _REQUEST.get_scheme()`.
// One hung on anything else is written over another's: `helpers.admin_client = function` on a module just required.
const OWN_TABLES = new RegExp(String.raw`(?<![\w.:])(${ID})[ \t]*(?::[^=\n]{0,200})?=[ \t]*(?:setmetatable\b|(?:[\w.]+[ \t]+or[ \t]+)?\{)`, "gu");
// What a callback, a test or a table's own function holds is theirs.
const LUA_CALLBACK = [/^([^\r\n]*?\b)(function)(?=[ \t]*\([^)\r\n]{0,400}\)[ \t]*\r?$)/gmu, "value"];
const TEAL_SCOPE = String.raw`(?:(?:local|global)[ \t]+)?`;

const COFFEE_NAME = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const COFFEE = {
  rules: [
    // `module.exports = class extends Base` names nothing.
    declares("class", "class", { before: String.raw`(?:export[ \t]+(?:default[ \t]+)?)?(?:[\w$.@]+[ \t]*=[ \t]*)?`, name: String.raw`(?!extends\b)${DOTTED}` }),
    // `class @Report` is one every file sees.
    rule(String.raw`class[ \t]+@`, DOTTED, END, "class"),
    rule(String.raw`(?:export[ \t]+)?(?:(?:module\.)?exports\.|@)?`, String.raw`(?!(?:module\.)?exports[ \t]*=)${COFFEE_NAME}(?:(?:\.|::)${COFFEE_NAME})*`, String.raw`(?=[ \t]*[=:][ \t]*(?:\([^\n]*\)[ \t]*)?[-=]>)`, "fn"),
  ],
  bound: /^[ \t]*[=:][ \t]*(?=\()/,
  calls: "bare",
};
const ODIN_TYPES = rule("", ID, String.raw`(?=[ \t]*::[ \t]*(?:distinct[ \t]+)?(?:(?:struct|enum|enum_flags|union|bit_set)\b|#type\b))`, "type");
// What a division or a statement puts alone before a period, and no paragraph anybody performs is named by.
const COBOL_WORDS = "author|installation|date-written|security|remarks|end-(?:accept|add|call|compute|delete|display|divide|evaluate|exec|if|multiply|perform|read|return|rewrite|search|start|string|subtract|unstring|write)|exit|end|goback|stop|continue|declaratives|date-compiled|configuration|input-output|file|working-storage|local-storage|linkage|screen|report|communication|file-control|i-o-control|source-computer|object-computer|special-names|repository";
const RAKU_NAME = String.raw`[\p{L}_][\p{L}\p{N}_'-]*`;
const RAKU_PACKAGE = { before: String.raw`(?:(?:unit|my|our)[ \t]+)*`, name: String.raw`${RAKU_NAME}(?:::${RAKU_NAME})*`, after: "" };
const NIX_NAME = String.raw`[\p{L}_][\p{L}\p{N}_'-]*`;
const NIX_SET = String.raw`\{(?:[^{}=]|\{[^{}]*\}){0,400}\}`;
// A docstring under a `def`, past its parameters and its colon.
const DEF_DOC = { body: /^[ \t]*\([^)]*\)[^:\n]*:/, documents: "string" };

/** The languages measured, or whose declarations the generic words do not spell. */
const OWN = {
  c: C,
  cpp: CPP,
  objectivec: OBJC,
  objectivecpp: OBJC,
  cuda: CPP,
  opencl: C,
  glsl: C,
  hlsl: C,
  arduino: CPP,
  processing: braced(),
  dart: braced({
    rules: [rule("typedef[ \\t]+", ID, String.raw`(?=(?:[ \t]*<[^=\n]*>)?[ \t]*=)`, "type")],
    arrows: true,
    bases: EXTENDS,
  }),
  d: braced({
    // `version (Windows) {`, `extern (C) {` and `private {` set something on the declarations they hold.
    wraps: new RegExp(String.raw`^(?:(?:private|protected|public|package|export|static|final|nothrow|pure|override|abstract|deprecated|extern|version|debug|align|else|if|@\w+)\b\s*(?:${PARENS}\s*)?)+$`),
    curried: /^/,
  }),
  groovy: braced({ newlines: true, bases: EXTENDS }),
  vala: braced(),
  apex: braced({ caseless: true }),
  swift: {
    rules: [
      declares("func", "fn", { before: SWIFT_LEAD + String.raw`(?:class[ \t]+)?(?:(?:${MODIFIERS})[ \t]+)?`, name: String.raw`(?:${ID}|\x60${ID}\x60|[-+*/%=<>!&|^~?]+)`, after: String.raw`(?=[ \t]*[<(])` }),
      rule(SWIFT_LEAD, "init", String.raw`(?=[?!]?[ \t]*[<(])`, "fn"),
      declares("class|struct|enum|protocol|actor", "class", { before: SWIFT_LEAD, name: String.raw`(?!(?:func|var|let|subscript|override|private|public|internal|static|final)\b)${ID}` }),
      declares("extension", "scope", { name: DOTTED }),
      declares("typealias", "type"),
    ],
    bases: COLON_BASE,
    enumBases: ENUM_BASE,
  },
  scala: {
    rules: [
      declares("def", "fn", { before: ANNOTATIONS + SCALA_MODS, name: String.raw`(?:${ID}(?:(?<=_)[-+*/%=<>!&|^~?:#@\\]+)?|[-+*/%=<>!&|^~?:#@\\]+|\x60[^\x60\n]+\x60)`, after: "" }),
      declares("class|trait|object|enum", "class", { before: ANNOTATIONS + SCALA_MODS + String.raw`(?:package[ \t]+)?` }),
      declares("type", "type", { before: ANNOTATIONS + SCALA_MODS, after: String.raw`${END}(?=[^\n]*=)` }),
      // An instance written in place holds methods only its own type is called through.
      declares("val|var", "value", { before: ANNOTATIONS + SCALA_MODS, after: String.raw`(?=[^=;{}]{0,400}=[ \t]*(?:\r?\n[ \t]*)?new\b)` }),
    ],
    bases: EXTENDS,
    curried: /^/,
  },
  elixir: {
    rules: [
      // A module written inside a test is that test's own.
      rule("", "(?:test|setup|setup_all|property)", String.raw`(?=[^\n]*\bdo[ \t]*\r?$)`, "value"),
      // `def left == right` defines the operator between them, `and` and `in` among those.
      declares("def|defp|defmacro|defmacrop|defguard|defguardp|defdelegate", "fn", { before: "", name: String.raw`(?!unquote\b)[\p{Ll}_][\p{L}\p{N}_]*[?!]?`, after: String.raw`${END}(?=[ \t]*(?:[(,]|$|\r|(?!(?:and|or|in|not)\b)\p{L}))` }),
      declares("defmodule|defprotocol", "module", { before: "", name: String.raw`\p{Lu}[\p{L}\p{N}_.]*` }),
      declares("defimpl", "scope", { before: "", name: String.raw`\p{Lu}[\p{L}\p{N}_.]*` }),
    ],
    clauses: true,
    // Up to the mark its string opens on, which after a sigil may be any.
    docs: /^@doc[ \t]+(?:["']|~[sS].)$/,
    // `use MyAppWeb, :controller` is what an Elixir module takes its shape from.
    uses: /^[ \t]*use[ \t]+(\p{Lu}[\p{L}\p{N}_.]*)/mu,
    calls: "bare",
  },
  erlang: {
    rules: [
      rule("", String.raw`(?!(?:if|case|receive|fun|when|of|end)\b)(?:\p{Ll}[\p{L}\p{N}_@]*|'[^'\n]+')`, String.raw`(?=\((?:[^.]|\.(?=\S))*?(?:->|$))`, "fn"),
      rule(String.raw`-(?:type|opaque)[ \t]+`, ID, String.raw`(?=\()`, "type"),
      rule(String.raw`-record\([ \t]*`, ID, "", "type"),
      rule(String.raw`-module\([ \t]*`, ID, "", "module"),
      rule(String.raw`-define\([ \t]*`, ID, String.raw`(?=\()`, "fn"),
    ],
    topOnly: true,
    once: true,
    fileModule: true,
    attributes: /^-(?:spec|doc)\b/,
    docs: /^-doc[ \t]+"$/,
    // Shared from a `.hrl`, and nobody else's in a module.
    keeps: /^-(?:record|define)\(/,
    // `-compile(export_all)` instructs the compiler and calls no function of that name.
    directives: /^-(?!spec|type|opaque|record|define|callback)\w+[^\n]*/gm,
  },
  haskell: haskell(signature("::"), EQUATION),
  purescript: haskell(signature("::", String.raw`(?:foreign[ \t]+import[ \t]+)?`), EQUATION),
  elm: haskell(signature(ONE_COLON, String.raw`(?:port[ \t]+)?`), EQUATION),
  // Idris and Agda have no function without a signature.
  idris: {
    ...haskell(signature(ONE_COLON, IDRIS_WHO), declares("data|record", "type", { before: IDRIS_WHO, name: HS_TYPE, after: "" }), rule(IDRIS_WHO + String.raw`interface[ \t]+(?![ \t])(?:[^=\n]*=>[ \t\r\n]*)?`, HS_TYPE, "", "class")),
    // `public export` and `total` stand on a line of their own, between a function and its documentation.
    attributes: /^(?:(?:public|export|private|total|partial|covering)[ \t\r]*)+$/,
  },
  agda: {
    ...haskell(),
    rules: [
      // A name is anything but a space and a bracket: `_≤_`, `+-comm`.
      rule("", AGDA_NAME, String.raw`(?=(?:[ \t]|\r?\n[ \t])[ \t]*:\s)`, "fn"),
      rule(String.raw`(?:data|record)[ \t]+`, AGDA_NAME, "", "type"),
      rule(String.raw`module[ \t]+`, String.raw`${AGDA_NAME}(?:\.${AGDA_NAME})*`, "", "module"),
    ],
    // One written further down holds what is indented under it.
    fileModule: "first",
    whole: true,
  },
  ocaml: OCAML,
  reason: REASON,
  standardml: {
    rules: [
      rule(String.raw`(?:fun|and)[ \t]+(?:(?:'\w+|\([^)\n]*\))[ \t]+)?`, String.raw`(?!(?:op|type)\b)${ML_WORD}`, String.raw`${ML_END}${NOT_INFIX}(?=[ \t]*[^\s=:|][^=\n]*=)`, "fn"),
      rule(String.raw`(?:val|and)[ \t]+(?:rec[ \t]+)?`, ML_WORD, String.raw`(?=[ \t]*(?::[^=\n]+)?=[ \t]*(?:\r?\n[ \t]*)?fn\b)`, "fn"),
      rule(String.raw`val[ \t]+(?:rec[ \t]+)?`, ML_WORD, "", "value"),
      rule(String.raw`(?:type|eqtype|datatype|abstype|and)[ \t]+(?:(?:'\w+|\([^)\n]*\))[ \t]+)?`, ML_WORD, String.raw`(?=[ \t]*(?:=|$|\r))`, "type"),
      declares("structure|signature|functor", "module", { before: "", name: ML_WORD }),
    ],
    calls: "bare",
    curried: SPACED,
  },
  fsharp: {
    ...OCAML,
    // `module App.Text` with no `=` holds its file. One marked `AutoOpen` hands out what it holds to whoever opens what it is in.
    fileModule: ({ ahead, before, after }) => /\bmodule\b/.test(before) && !/^[ \t]*=/.test(after) && !/\bAutoOpen\b[^\]]*\]\s*$/.test(ahead),
    // A test is named in words, ``reads the value``, and calls none of them.
    directives: /``[^`\n]+``/g,
    declares: { rules: [rule(String.raw`val[ \t]+(?:(?:${FS_WHO})[ \t]+)*`, ML_WORD, String.raw`(?=(?:<[^>\n]*>)?[ \t\r\n]*:)`, "fn")], typed: true },
    rules: [
      // A property's second half, on a line of its own under its `with get () =`.
      rule("and[ \\t]+", "[gs]et", ML_END, "value"),
      // OCaml's `private` and `inline` are names like any other, and F#'s stand ahead of one.
      ...FS.lets,
      ...ML_TYPES,
      rule(String.raw`(?:(?:static|abstract|override|default|inline|private|internal|public)[ \t]+)*(?:member|override|default|abstract)[ \t]+(?:(?:inline|private|internal|public|val)[ \t]+)*(?:[\p{L}_]\w*\.)?`, String.raw`(?!(?:${FS_WHO})${END})${ID}`, String.raw`(?=[ \t]*(?:[(<:=]|\r?$)|[ \t]+[\p{L}(])`, "fn"),
    ],
  },
  lua: {
    tables: OWN_TABLES,
    rules: [
      declares("function", "fn", { before: String.raw`(?:local[ \t]+)?`, name: LUA_NAME, after: String.raw`(?=[ \t]*\()` }),
      rule(String.raw`(?:local[ \t]+)?`, LUA_NAME, String.raw`(?=[ \t]*=[ \t]*function[ \t]*\()`, "fn"),
      LUA_CALLBACK,
    ],
  },
  teal: {
    tables: OWN_TABLES,
    rules: [
      declares("function|macroexp", "fn", { before: TEAL_SCOPE, name: LUA_NAME, after: String.raw`(?=[ \t]*(?:${ANGLES}[ \t]*)?\()` }),
      // A record's field `load: function(string): string` says what is written out below it, and gives no value.
      rule(TEAL_SCOPE, LUA_NAME, String.raw`(?=[ \t]*(?::[^=\n]{0,400})?=[ \t]*function[ \t]*(?:${ANGLES}[ \t]*)?\()`, "fn"),
      declares("record|interface", "class", { before: TEAL_SCOPE }),
      declares("enum|type", "type", { before: TEAL_SCOPE }),
      LUA_CALLBACK,
    ],
  },
  shell: {
    whole: true,
    rules: [
      rule("function[ \\t]+", SHELL_NAME, String.raw`(?=[ \t]*(?:\([ \t]*\)|\{|$|\r))`, "fn"),
      rule("", SHELL_NAME, String.raw`(?=[ \t]*\([ \t]*\))`, "fn"),
    ],
    calls: "bare",
  },
  fish: {
    rules: [declares("function", "fn", { before: "", name: String.raw`[\w.-]+`, after: "" })],
    calls: "bare",
  },
  powershell: {
    // Its help is a comment, above the function or first in its body.
    body: new RegExp(String.raw`^[^\s{(]*(?:[ \t]*${PARENS})?[ \t\r\n]*\{`),
    documents: "comment",
    rules: [
      rule(String.raw`(?:function|filter|workflow)[ \t]+(?:(?:global|script|local|private):)?`, String.raw`[\p{L}_][\p{L}\p{N}_-]*`, "", "fn", "i"),
      declares("class|enum", "class", { before: "", flags: "i" }),
      // A class's method has no keyword: a type or none, a name, and parameters that open on a type, a variable or nothing.
      rule(String.raw`(?:(?:hidden|static)[ \t]+)*(?:\[[^\n(){}]*\][ \t]*)?`, String.raw`(?!(?:if|elseif|foreach|for|while|switch|catch|param|until|trap|function|filter)\b)${ID}`, String.raw`(?=[ \t]*\([ \t\r\n]*(?:\)|[[$])[^{}]{0,2000}\{)`, "fn", "i"),
    ],
    calls: "bare",
  },
  perl: {
    rules: [
      // `sub later;` only says that one is coming.
      declares("sub|method", "fn", { before: "", name: String.raw`${ID}(?:(?:::|')${ID})*`, after: String.raw`${END}(?![ \t]*(?:\([^()\n]*\)[ \t]*)?;)` }),
      declares("package|class|role", "module", { before: "", name: String.raw`${ID}(?:::${ID})*` }),
    ],
    fileModule: true,
    pod: true,
    quotedModules: true,
  },
  raku: {
    rules: [
      rule(String.raw`(?:(?:multi|proto|only|my|our)[ \t]+)*(?:sub|method|submethod|token|rule|regex)[ \t]+`, RAKU_NAME, "", "fn"),
      // `multi area($x)` declares one by that word alone.
      rule(String.raw`(?:multi|proto|only)[ \t]+`, String.raw`(?!(?:sub|method|submethod|token|rule|regex)(?![\w-]))${RAKU_NAME}`, "", "fn"),
      declares("class|role|grammar", "class", RAKU_PACKAGE),
      declares("module|package", "module", RAKU_PACKAGE),
    ],
    fileModule: ({ before }) => /\bunit\b/.test(before),
  },
  r: {
    // `summary.lm` is one name, and the dot in it is no owner's.
    whole: true,
    // `tryCatch(..., error = function(e) ...)` names what the call takes, which no other file reaches by that name.
    hands: true,
    rules: [
      rule("", String.raw`(?:[\p{L}.][\p{L}\p{N}_.]*|\x60[^\x60\n]+\x60)`, String.raw`(?=[ \t]*(?:<<?-|=)[ \t]*(?:\r?\n[ \t]*)?(?:function\b|\\\())`, "fn"),
      rule("", String.raw`[\p{L}.][\p{L}\p{N}_.]*`, String.raw`(?=[ \t]*(?:<<?-|=)[ \t]*(?:R6::)?(?:R6Class|setRefClass|setClass)[ \t]*\()`, "class"),
    ],
  },
  julia: {
    rules: [
      // The program's own entry is the one function named by a macro: `function @main(args)`, or `(@main)`.
      rule(String.raw`function[ \t]+\(?@`, "main", String.raw`(?=\)?\()`, "fn"),
      // `function Base.$f(x)` is written by a macro for a name nothing here spells.
      declares("function|macro", "fn", { before: JULIA_MACROS, name: String.raw`(?:${JULIA_NAME}\.)*(?:${JULIA_NAME}|:?\(?[-+*/%=<>!&|^~÷\\]+\)?)`, after: String.raw`(?![\p{L}\p{N}_!]|\.\$)` }),
      rule(JULIA_MACROS, String.raw`(?!(?:if|elseif|while|for|let|return|using|import|export|const|global|local)\b)(?:${JULIA_NAME}\.)*${JULIA_NAME}`, String.raw`(?=(?:\{[^}\n]*\})?\((?:[^()]|\([^()]*\)){0,600}\)(?:(?:::|[ \t]*where\b)[^=\n]*|[ \t]*)=(?![=>]))`, "fn"),
      declares("struct|mutable[ \\t]+struct|abstract[ \\t]+type|primitive[ \\t]+type", "type", { before: JULIA_MACROS }),
      declares("module|baremodule", "module", { before: "" }),
    ],
    // A docstring stands alone above what it documents, `raw` where it holds formulas.
    docs: /^(?:@doc[ \t]*)?(?:raw)?"$/,
    fileModule: true,
  },
  zig: {
    rules: [
      declares("fn", "fn", { before: String.raw`(?:(?:pub|export|extern|inline|noinline|threadlocal)[ \t]+)*`, name: String.raw`(?:${ID}|@"[^"\n]*")`, after: String.raw`(?=[ \t]*\()` }),
      rule("", "test", String.raw`(?=[ \t]*(?:(?:"[^"\n]*"|${ID})[ \t]*)?\{)`, "value"),
      rule(String.raw`(?:pub[ \t]+)?const[ \t]+`, ID, String.raw`(?=[ \t]*(?::[^=\n]+)?=[ \t]*(?:(?:extern|packed)[ \t]+)?(?:struct|enum|union|opaque|error)[ \t]*[({])`, "class"),
    ],
    // `@max(a, b)` is the compiler's own, whatever this repository names `max`.
    directives: /@\p{L}\w*/gu,
  },
  nim: {
    // The comment is under the signature, whose parameters may hold a default's own `=`.
    body: new RegExp(String.raw`^\*?(?:\[[^\]\n]*\])?(?:[ \t]*${PARENS})?[^\n=]*=(?=[ \t]*\r?\n)`),
    documents: "comment",
    rules: [
      declares("proc|func|method|iterator|macro|template|converter", "fn", { before: "", name: String.raw`(?:${ID}|\x60[^\x60\n]+\x60)`, after: "" }),
      rule(String.raw`(?:type[ \t]+)?`, ID, String.raw`(?=\*?(?:\[[^\]\n]*\])?[ \t]*(?:\{\.[^\n]*\.\}[ \t]*)?=[ \t]*(?:(?:ref|ptr)[ \t]+)?(?:object|enum|distinct|concept|tuple)\b)`, "type"),
    ],
  },
  crystal: {
    rules: [
      // `def before_{{ verb }}(path)` is written by a macro for names nothing here spells.
      rule(String.raw`(?:(?:private|protected|abstract)[ \t]+)*(?:def|macro|fun)[ \t]+(?:self\.)?`, String.raw`(?:${ID}[?!=]?|[-+*/%=<>!&|^~\[\]?]+)`, String.raw`(?![\p{L}\p{N}_]|\{\{)`, "fn"),
      declares("class|struct|enum|lib|annotation", "class", { name: String.raw`\p{Lu}[\p{L}\p{N}_:]*`, after: "" }),
      declares("module", "module", { name: String.raw`\p{Lu}[\p{L}\p{N}_:]*`, after: "" }),
    ],
  },
  clojure: lisp({
    fns: "defn-?|defmacro|defmulti|definline|defn\\+",
    types: "defprotocol|defrecord|deftype|definterface",
    modules: "ns",
    body: DOC_NEXT,
    // `#?(:clj (defn read-file ...))` is written for one platform, and a `let` at the margin holds what its functions share.
    ahead: String.raw`(?:#\?@?\([ \t]*)?(?::[\w-]+[ \t]+)?`,
    within: /^(?:#\?@?\(|\((?:let|do|when|when-not|if)[\s[])/,
  }),
  // One generic function written as several methods is listed once, at the first, and a file that only adds a method to it is not where it is defined.
  commonlisp: lisp({ fns: "defun|defmacro|defgeneric|defmethod|define-compiler-macro|defsetf", types: "defclass|defstruct|deftype|define-condition", clauses: true, keeps: /\(defmethod\b/ }),
  emacslisp: lisp({ fns: "defun|defmacro|defsubst|cl-defun|cl-defmacro|cl-defgeneric|cl-defmethod|define-derived-mode|define-minor-mode", types: "cl-defstruct|defclass", clauses: true, keeps: /\(cl-defmethod\b/ }),
  scheme: SCHEME,
  racket: SCHEME,
  // `M.trim` is a table's member here, where a Lisp's dot is part of the name.
  fennel: lisp({ fns: "fn|lambda|λ|macro", whole: false }),
  janet: lisp({ fns: "defn-?|defmacro-?|varfn", body: DOC_NEXT }),
  // `(defn :async [decorator] :tp [T] #^ int name [args])`: what is said of a function stands ahead of its name.
  hy: lisp({ fns: `(?:defn(?:/a)?|defmacro)${HY_WHO}`, types: `defclass${HY_WHO}` }),
  solidity: {
    rules: [
      declares("function|modifier", "fn", { before: "" }),
      declares("event|error", "type", { before: "", after: String.raw`(?=[ \t]*\()` }),
      rule("", "constructor", String.raw`(?=[ \t]*\()`, "fn"),
      declares("contract|library|interface", "class", { before: String.raw`(?:abstract[ \t]+)?` }),
      declares("struct|enum", "type", { before: "" }),
    ],
    bases: /^[ \t\r\n]*is[ \t\r\n]+([\p{L}_][\p{L}\p{N}_.]*)/u,
    // Who may call a function is written after its parameters.
    hides: /^[^{;]*\)[^{;]*\bprivate\b/,
  },
  gdscript: {
    rules: [
      declares("func", "fn", { before: ANNOTATIONS + String.raw`(?:(?:static|(?:remote|master|puppet)(?:sync)?|slave|sync)[ \t]+)?` }),
      declares("class|class_name", "class", { before: ANNOTATIONS }),
      declares("enum", "type", { before: "" }),
    ],
    // `class_name Player` names the whole file, and what is `static` in it is called through that name.
    script: /\bclass_name\b/,
  },
  sql: SQL,
  plpgsql: SQL,
  plsql: {
    ...SQL,
    // A package's own routines are declared by the word alone, and called through the package.
    declares: { rules: [rule(String.raw`(?:function|procedure)[ \t]+`, SQL_NAME, "", "fn", "i")], ends: ";" },
    rules: [
      ...SQL.rules,
      rule(String.raw`create[ \t]+(?:or[ \t]+replace[ \t]+)?${EDITION}package[ \t]+(?:body[ \t]+)?`, SQL_NAME, "", "module", "i"),
      // As in Ada: what the body writes out, the object type of the same name declares.
      rule(String.raw`create[ \t]+(?:or[ \t]+replace[ \t]+)?${EDITION}type[ \t]+body[ \t]+`, SQL_NAME, "", "scope", "i"),
      rule(String.raw`(?:(?:not|overriding|final|instantiable|member|static|constructor|map|order)[ \t]+)*(?:function|procedure)[ \t]+`, SQL_NAME, String.raw`(?![\p{L}\p{N}_$.])${WRITTEN}`, "fn", "i"),
    ],
    flat: false,
    fileModule: true,
    // What `create` makes is the schema's, whatever package the file wrote above it.
    standsAlone: /\bcreate\b/i,
    header: new RegExp(HEADER, "iuy"),
    // A routine declares the ones it holds ahead of its `begin`, and none after it.
    begins: /^[ \t]*begin\b/i,
  },
  fortranfree: FORTRAN,
  fortranfixed: FORTRAN,
  ada: {
    parts: /^\s*(?:private|begin)\b/i,
    header: new RegExp(HEADER, "iuy"),
    declares: { rules: [declares("procedure|function", "fn", { before: String.raw`(?:(?:not[ \t]+)?overriding[ \t]+)?`, flags: "i" })], ends: ";", under: /^--/ },
    rules: [
      declares("procedure|function|entry", "fn", { before: String.raw`(?:(?:not[ \t]+)?overriding[ \t]+)?`, after: END + WRITTEN, flags: "i" }),
      // The body writes out what the specification of the same name defines.
      declares("(?:package|protected|task)[ \\t]+body", "scope", { before: "", name: DOTTED, flags: "i" }),
      declares("package|protected(?:[ \\t]+type)?|task(?:[ \\t]+type)?", "module", { before: "", name: String.raw`(?!(?:body|type)\b)${DOTTED}`, flags: "i" }),
      declares("type|subtype", "type", { before: "", after: String.raw`${END}(?=[^\n]*\bis\b)`, flags: "i" }),
    ],
  },
  pascal: {
    parts: /^\s*(?:strict|private|protected|public|published|type|const|(?:class[ \t]+)?var)\b/i,
    rules: [
      rule(String.raw`(?:(?:class|generic)[ \t]+)*(?:procedure|function|constructor|destructor|operator)[ \t]+`, String.raw`${ID}(?:(?:<[^>\n]*>)?\.${ID})*`, "", "fn", "i"),
      // Free Pascal puts `generic` ahead of what takes a type, where Delphi writes the type's name alone.
      rule(String.raw`(?:generic[ \t]+)?`, ID, String.raw`(?=(?:<[^>\n]*>)?[ \t]*=[ \t]*(?:packed[ \t]+)?(?:class|record|interface|object)\b(?![ \t]*(?:;|of\b)))`, "class", "i"),
      declares("unit|program|library|package", "module", { before: "", name: DOTTED, flags: "i" }),
    ],
    // A routine is declared under `interface` or in its class, where its comment is, and written further down.
    once: true,
    fileModule: true,
  },
  visualbasicnet: VISUAL_BASIC,
  visualbasic6: VISUAL_BASIC,
  tcl: {
    rules: [
      rule(String.raw`(?:proc|method|typemethod)[ \t]+\{?`, String.raw`[^\s{}]+`, "", "fn"),
      rule(String.raw`(?:oo::class[ \t]+create|itcl::class|snit::type|namespace[ \t]+eval)[ \t]+(?:::)?`, String.raw`[^\s{}]+`, "", "module"),
    ],
    calls: "bare",
  },
  prolog: {
    rules: [
      rule(String.raw`:-[ \t]*module\([ \t]*`, String.raw`\p{Ll}[\p{L}\p{N}_]*`, "", "module"),
      rule("", String.raw`\p{Ll}[\p{L}\p{N}_]*${END}`, String.raw`(?=(?:\([^\n]{0,400}?)?[ \t]*(?::-|-->|\)\.|\.[ \t]*$|\([^\n]{0,400},[ \t]*$))`, "fn"),
    ],
    topOnly: true,
    once: true,
    fileModule: true,
  },
  // Python's own syntax grown further: the words most languages share find what they declare, and a string documents it.
  ...Object.fromEntries(["starlark", "mojo", "sage", "vyper"].map((lang) => [lang, { ...GENERIC, ...DEF_DOC }])),
  // A rule is run by the files it writes, so like a Terraform block it is a type and no function a call names.
  snakemake: { ...DEF_DOC, rules: [...GENERIC.rules, rule(String.raw`(?:rule|checkpoint)[ \t]+`, ID, String.raw`(?=[ \t]*:)`, "type")] },
  cython: {
    ...DEF_DOC,
    rules: [
      // A `.pxd` declares with no colon what a `.pyx` writes out.
      rule(String.raw`(?:async[ \t]+def|def|cpdef|cdef)[ \t]+(?![ \t]|(?:class|extern|struct|enum|packed|public|from)\b)(?:inline[ \t]+(?![ \t]))?(?:(?:[\w.*:, ]|\[[^\]\n]*\])*[ \t*])?`, ID, String.raw`(?=[ \t]*${PARENS}[^\n:]*:)`, "fn"),
      rule(String.raw`(?:cdef[ \t]+(?:public[ \t]+|extern[ \t]+)?)?class[ \t]+`, ID, "", "class"),
    ],
  },
  matlab: {
    body: /^[^\n]*/,
    documents: "comment",
    rules: [
      // `function set.size(obj, v)` is what runs when `size` is set.
      rule(String.raw`function[ \t]+(?:(?:\[[^\]\n]*\]|\w+)[ \t]*=[ \t]*)?(?:[gs]et\.)?`, ID, "", "fn"),
      rule(String.raw`classdef(?:[ \t]*\([^)\n]*\))?[ \t]+`, ID, "", "class"),
    ],
  },
  coffeescript: COFFEE,
  moonscript: COFFEE,
  yuescript: { ...COFFEE, rules: [...COFFEE.rules, rule(String.raw`(?:export[ \t]+)?macro[ \t]+`, COFFEE_NAME, String.raw`(?=[ \t]*=)`, "fn")] },
  vimscript: {
    whole: true,
    rules: [rule(String.raw`(?:export[ \t]+)?(?:static[ \t]+)?(?:fu|fun|func|funct|functi|functio|function|def)!?[ \t]+`, String.raw`(?:[sglb]:|<SID>)?[\p{L}_][\p{L}\p{N}_#.]*`, String.raw`(?=[ \t]*\()`, "fn")],
    // An autoload function is named whole, by the file that has it and by those that call it.
    reaches: /(?<![\w#])(\w+(?:#\w+)+)(?=[ \t]*\()/g,
  },
  cmake: {
    rules: [rule(String.raw`(?:function|macro)[ \t]*\([ \t]*`, String.raw`[\w.+:-]+`, String.raw`(?=[\s)])`, "fn", "i")],
  },
  assembly: {
    rules: [
      rule("", String.raw`(?!\.?L\d)[A-Za-z_][\w$.@]*`, String.raw`(?=:(?!:))`, "fn"),
      rule(String.raw`(?:\.macro|%macro|macro)[ \t]+`, ID, "", "fn"),
      // Microsoft's assembler puts the word after the name.
      rule("", String.raw`[A-Za-z_@$?][\w$@?]*`, String.raw`(?=[ \t]+(?:proc|macro)\b)`, "fn", "i"),
    ],
    topOnly: true,
    calls: "bare",
    // A label is another file's to use where a line of its own says so: `.globl memcpy`.
    offers: /^[ \t]*(?:\.?globa?l|\.weak|public|export)[ \t]+([^\n]+)/gim,
  },
  verilog: VERILOG,
  systemverilog: VERILOG,
  vhdl: {
    parts: /^\s*begin\b/i,
    header: new RegExp(HEADER, "iuy"),
    declares: { rules: [declares("(?:(?:pure|impure)[ \\t]+)?function|procedure", "fn", { before: "", flags: "i" })], ends: ";" },
    rules: [
      declares("(?:(?:pure|impure)[ \\t]+)?function|procedure", "fn", { before: "", after: END + WRITTEN, flags: "i" }),
      // As in Ada, and an architecture is an entity's body: nearly every one is called `rtl`, which no code names.
      declares("package[ \\t]+body|architecture", "scope", { before: "", flags: "i" }),
      // A `component` repeats another file's entity, and is left out as a C prototype is.
      declares("entity|package|configuration", "module", { before: "", name: String.raw`(?!body\b)${ID}`, flags: "i" }),
      declares("type|subtype", "type", { before: "", after: String.raw`${END}(?=[^\n]*\bis\b)`, flags: "i" }),
    ],
    // `use work.math_pkg.all` and `entity work.fifo(rtl)` name what they take behind its library, which no file here
    // defines, and `u1: fifo port map (` names the entity `fifo` alone.
    reaches: new RegExp(String.raw`(?:^[ \t]*use[ \t]+${ID}\.|\bentity[ \t]+${ID}\.|^[ \t]*${ID}[ \t]*:[ \t]*(?:component[ \t]+)?(?=${ID}[ \t\r\n]+(?:generic|port)[ \t]+map\b))(${ID})`, "gimu"),
  },
  odin: {
    rules: [
      // `#type proc(...)` is the type of a procedure and none itself.
      rule("", ID, String.raw`(?=[ \t]*::[ \t]*(?:#(?!type\b)\w+[ \t]+)*proc\b)`, "fn"),
      ODIN_TYPES,
    ],
  },
  jai: {
    rules: [
      rule("", ID, String.raw`(?=[ \t]*::[ \t]*(?:(?:inline|no_inline)[ \t]+)?${PARENS}[^;{}]{0,400}(?:\{|#(?:foreign|compiler|intrinsic)\b))`, "fn"),
      ODIN_TYPES,
    ],
  },
  awk: { rules: [declares("function|func", "fn", { before: "" })] },
  gleam: { ...GENERIC, rules: [...GENERIC.rules, rule(String.raw`(?:pub(?:\(\w+\))?[ \t]+)?(?:opaque[ \t]+)?type[ \t]+`, String.raw`\p{Lu}[\p{L}\p{N}_]*`, "", "type")] },
  // A struct's field stands as a declaration does, its name and then its type: `role string`. So only V's own words are asked.
  v: {
    rules: [
      // `fn (c Cache) get() int`: what the method is called on stands ahead of its name.
      rule(String.raw`(?:pub[ \t]+)?fn[ \t]+\([^)\n]*\)[ \t]*`, ID, String.raw`(?=[ \t]*\()`, "fn"),
      declares("fn", "fn", { name: DECLARED, after: OPENS }),
      declares("struct|interface", "class", { after: String.raw`${END}(?=[ \t]*implements\b|${BODY})` }),
      declares("enum|union", "type", { after: END + BODY }),
      declares("module", "module", { before: "" }),
    ],
  },
  cairo: { ...GENERIC, rules: [...GENERIC.rules, rule(String.raw`(?:pub[ \t]+)?mod[ \t]+`, ID, String.raw`(?=[ \t]*\{)`, "module")] },
  move: {
    ...GENERIC,
    rules: [
      // `module 0x1::coin`: the address a module is published at opens on a digit.
      rule(String.raw`module[ \t]+`, String.raw`\w+(?:::\w+)*`, "", "module"),
      rule(String.raw`(?:public[ \t]+)?(?:struct|enum)[ \t]+`, ID, "", "class"),
      rule(String.raw`(?:(?:public(?:\([^)\n]*\))?|entry|native|inline|macro)[ \t]+)*fun[ \t]+`, ID, "", "fn"),
    ],
    fileModule: true,
  },
  lean: {
    rules: [
      rule(LEAN_LEAD + String.raw`(?:def|abbrev|theorem|lemma|axiom|opaque)[ \t]+`, LEAN_NAME, "", "fn"),
      rule(LEAN_LEAD + String.raw`instance[ \t]+(?:\([^)\n]*\)[ \t]*)?`, LEAN_NAME, String.raw`(?=[ \t]*[:({\[])`, "fn"),
      rule(LEAN_LEAD + String.raw`(?:structure|inductive|class)[ \t]+(?:inductive[ \t]+)?`, LEAN_NAME, "", "type"),
      declares("namespace", "module", { before: "", name: DOTTED }),
    ],
    fileModule: true,
    ends: /^[ \t]*end[ \t]+([\p{L}_][\p{L}\p{N}_.'!?]*)/u,
    calls: "bare",
    curried: SPACED,
  },
  rocq: {
    rules: [
      rule(ROCQ_LEAD + String.raw`(?:Definition|Fixpoint|CoFixpoint|Function|Lemma|Theorem|Corollary|Proposition|Fact|Remark|Example|Instance|Ltac)[ \t]+`, ROCQ_NAME, "", "fn"),
      rule(ROCQ_LEAD + String.raw`(?:Inductive|CoInductive|Variant|Record|Structure|Class)[ \t]+`, ROCQ_NAME, "", "type"),
      rule(String.raw`Module[ \t]+(?:Type[ \t]+|Import[ \t]+|Export[ \t]+)?`, ROCQ_NAME, "", "module"),
    ],
    calls: "bare",
    curried: SPACED,
  },
  cobol: {
    rules: [
      rule(String.raw`(?:\d{6}[ \t]*)?(?:program-id|function-id)\.[ \t]*`, String.raw`[\w-]+`, "", "module", "i"),
      // A paragraph or a section: a name from the eighth column to the eleventh, alone before its period. A statement starts past those.
      [new RegExp(String.raw`^((?:\d{6}| {6}) {1,4})((?!(?:${COBOL_WORDS})(?![\w-]))[A-Za-z0-9][\w-]*)(?=(?:[ \t]+section)?\.[ \t]*\r?$)`, "gimu"), "fn"],
    ],
    flat: true,
    calls: "bare",
  },
  abap: {
    rules: [
      rule(String.raw`(?:method|form|function|module)[ \t]+`, String.raw`[\w~/]+`, "", "fn", "i"),
      rule(String.raw`(?:class|interface)[ \t]+`, String.raw`[\w/]+`, "", "class", "i"),
    ],
    once: true,
  },
  autohotkey: { braces: true, rules: [], newlines: true, bare: true },
  // A resource is listed by the address the rest of the code gives it, `aws_s3_bucket.logs`, since half of them are named
  // `this`, and any other block by its label under the word that says what it is.
  hcl: {
    rules: [
      rule(String.raw`(?:resource|data)[ \t]+`, String.raw`"[^"\n]*"[ \t]+"[^"\n]*"`, "", "type"),
      rule(String.raw`(?:module|variable|output|provider)[ \t]+`, String.raw`"[^"\n]*"`, "", "type"),
    ],
    quoted: true,
    whole: true,
    flat: true,
    under: /(data|module|variable|output|provider)[ \t]+$/,
  },
  makefile: {
    rules: [
      // Several targets may share a line, and `clean::` is one with more than one recipe. `NAME := x` is none.
      [/(?=[\w./-])(?<=^(?:[\w./-]+[ \t]+){0,20})()(?!\.)([\w./-]+)(?=(?:[ \t]+[\w./-]+){0,20}[ \t]*::?(?:\s|$))/gm, "fn"],
      // One target alone may touch what it needs: `all:build`.
      [/^()(?!\.)([\w./-]+)(?=:(?![:=]))/gm, "fn"],
      rule(String.raw`define[ \t]+`, String.raw`[\w.-]+`, "", "fn"),
    ],
    whole: true,
    once: true,
  },
  just: {
    // A parameter's default holds no colon that is code, so the first one ends the recipe's line.
    rules: [rule("@?", String.raw`(?!(?:alias|set|export|import|mod)(?![\w-]))[\p{L}_][\p{L}\p{N}_-]*(?![\p{L}\p{N}_-])`, String.raw`(?=[^:\n]*:(?!=))`, "fn")],
  },
  nix: {
    // A binding whose value takes an argument: `x:`, `{ name, ... }:`, or either beside `@ args`. `github:owner/repo` is a URL.
    rules: [rule("", String.raw`${NIX_NAME}(?:\.${NIX_NAME})*`, String.raw`(?=[ \t]*=[ \t]*(?:\r?\n[ \t]*)?(?:${NIX_NAME}[ \t]*(?:@[ \t]*${NIX_SET}[ \t]*)?:(?![:=/\w])|${NIX_SET}[ \t]*(?:@[ \t]*\w+[ \t]*)?:))`, "fn")],
    calls: "bare",
  },
  thrift: {
    ...GENERIC,
    rules: [rule(String.raw`(?:struct|union|exception|enum)[ \t]+`, ID, "", "type"), rule(String.raw`service[ \t]+`, ID, "", "class")],
  },
  smithy: {
    rules: [rule(String.raw`(?:structure|union|enum|intEnum|list|map|string|resource)[ \t]+`, ID, "", "type"), rule(String.raw`(?:service|operation)[ \t]+`, ID, "", "class")],
  },
  stata: { rules: [rule(String.raw`(?:cap(?:ture)?[ \t]+)?(?:program[ \t]+(?:define[ \t]+|def[ \t]+)?)`, String.raw`(?!(?:drop|list|dir)\b)${ID}`, "", "fn")], calls: "bare" },
  sas: { rules: [rule(String.raw`%macro[ \t]+`, ID, "", "fn", "i")] },
  nextflow: {
    ...GENERIC,
    rules: [
      rule(String.raw`(?:process|workflow)[ \t]+`, ID, String.raw`(?=[ \t]*\{)`, "fn"),
      // Its `def` puts the type ahead of the name, where the shared one would take the type for it.
      rule(String.raw`(?:(?:static|private)[ \t]+)*def[ \t]+(?:\p{Lu}[\w<>\[\], \t]*[ \t])?`, ID, String.raw`(?=[ \t]*\()`, "fn"),
      ...GENERIC.rules.filter((shared) => shared !== GENERIC_DEF),
    ],
  },
  batchfile: { rules: [rule(":", String.raw`[A-Za-z_][\w.-]*`, "", "fn")], whole: true, calls: "bare" },
};

/**
 * A language's shape. A language in the registry with no entry is read by the generic one, and an entry
 * for a language the registry does not route here is a name spelled two ways, refused where this loads.
 */
export const shapeOf = (lang) => (Object.hasOwn(OWN, lang) ? OWN[lang] : GENERIC);

/** Whether a language's definitions are found by rules of its own: what the language page lists apart, and what a sample is required for. */
export const hasOwnShape = (lang) => shapeOf(lang).rules !== GENERIC.rules;

/** Whether a language's shape says how a class or a module names what it builds on. */
export const hasBases = (lang) => Boolean(shapeOf(lang).bases ?? shapeOf(lang).uses);

assertKeyed("lexical shapes", OWN, [], hostedBy("lexical"));
