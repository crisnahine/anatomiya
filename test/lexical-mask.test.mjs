import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { collect } from "../plugins/anatomiya/lib/corpus.mjs";
import { newlyIntroduced } from "../plugins/anatomiya/lib/introduced.mjs";
import { hostedBy, lexicalFactsOf } from "../plugins/anatomiya/lib/langs.mjs";
import { readingOf } from "../plugins/anatomiya/lib/lexical-dialects.mjs";
import { parseLexicalFile } from "../plugins/anatomiya/lib/lexical-file.mjs";
import { clockOf, mask } from "../plugins/anatomiya/lib/lexical-mask.mjs";
import { readDefinitions } from "../plugins/anatomiya/lib/lexical-read.mjs";
import { treeOf } from "../plugins/anatomiya/lib/lexical-walk.mjs";
import { doublingRatio, LINEAR } from "./growth.mjs";
import { LEXICAL_SAMPLES } from "./lexical-samples.mjs";
import { repository } from "./repository.mjs";

const TEXT = readFileSync(new URL("../plugins/anatomiya/lib/lexical-languages.json", import.meta.url), "utf8");
const FACTS = JSON.parse(TEXT).languages;

const code = (source, lang) => mask(source, lexicalFactsOf(lang)).code;
const names = (source, lang) => readDefinitions(source, lang, lexicalFactsOf(lang)).definitions.map((d) => d.name);
const blank = (text) => text.replace(/[^\n\r]/g, " ");

test("the facts file holds each language once, on a line of its own, and every marker it names is one it can use", () => {
  assert.ok(FACTS.length >= 250, `${FACTS.length} languages`);
  assert.equal(new Set(FACTS.map((l) => l.id)).size, FACTS.length);
  assert.equal(TEXT.split("\n").filter((line) => line.startsWith('    {"id"')).length, FACTS.length);
  const FIELDS = new Set(["id", "name", "exts", "filenames", "line", "block", "nested", "strings", "rawStrings", "tagged", "delimited", "multiline", "interpolation", "escape", "where", "notEnd", "characterMark", "heredoc", "heredocIndented", "pod", "ends", "longBrackets", "operatorDashes", "sigils", "slashes"]);
  for (const l of FACTS) {
    assert.deepEqual(Object.keys(l).filter((k) => !FIELDS.has(k)), [], l.id);
    assert.ok(l.name && l.exts.length > 0, l.id);
    const strings = [...(l.strings ?? []), ...(l.rawStrings ?? [])].map(([open]) => open);
    const blocks = (l.block ?? []).map(([open]) => open);
    const closes = (l.block ?? []).map(([, close]) => close);
    for (const open of [...(l.multiline ?? []), ...Object.keys(l.interpolation ?? {}), ...Object.keys(l.notEnd ?? {})]) assert.ok(strings.includes(open), `${l.id}: ${open} opens no string`);
    // An escape is read in `strings` alone, so one beside raw strings only is a quote that swallows what follows it.
    if (l.escape !== undefined) assert.ok((l.strings ?? []).length > 0, `${l.id}: an escape and no string that reads one`);
    for (const open of Object.keys(l.where ?? {})) assert.ok([...(l.line ?? []), ...blocks, ...closes, ...strings].includes(open), `${l.id}: ${open} opens and closes nothing`);
    for (const open of Array.isArray(l.nested) ? l.nested : []) assert.ok(blocks.includes(open), `${l.id}: ${open} opens no block`);
    for (const pair of [...(l.block ?? []), ...(l.strings ?? []), ...(l.rawStrings ?? []), ...(l.tagged ?? [])]) assert.ok(pair.every((mark) => mark !== ""), l.id);
  }
});

test("each mark of each language blanks what it holds, and nothing on from where it closes", () => {
  for (const l of FACTS) {
    // A mark that counts in one column is tried there too.
    const blanks = (text, mark) => {
      const copies = ["", "      "].map((lead) => mask(`${lead}${text}`, l).code);
      assert.ok(copies.some((copy) => !copy.includes("hidden") && copy.includes("kept")), `${l.id}: ${mark}`);
    };
    for (const open of l.line ?? []) blanks(`${open} hidden\nkept`, open);
    for (const [open, close] of l.block ?? []) blanks(`${open} hidden ${close}\nkept`, open);
    for (const [open, close] of [...(l.strings ?? []), ...(l.rawStrings ?? [])]) blanks(`x = ${open}hidden${close} kept`, open);
    for (const [open, before, after, close] of l.tagged ?? []) for (const word of ["", "sql"]) blanks(`x = ${open}${word}${before}hidden${after}${word}${close} kept`, open);
    for (const open of l.delimited ?? []) for (const [from, to] of ["[]", "||"]) blanks(`x = ${open}${from}hidden${to}${open.at(-1)} kept`, open);
  }
});

test("a language's usual comment is one here, and the same sign elsewhere on a line is code", () => {
  // Written out, since a test that reads its marks from the facts cannot see one they leave out.
  const COMMENTS = {
    abap: ["* a", '  " a'],
    assembly: ["; a", "# a", "// a", "@ a", "/* a */", "\tret # a"],
    ballerina: ["# a", "// a"],
    c: ["// a", "/* a */"],
    clojure: [";; a"],
    cmake: ["# a", "#[[ a\nb ]]", "#[====[ a ]] b\n]====]"],
    cpp: ["// a", "/* a */"],
    cobol: ["      * a", "      / a", "000100* a", "*> a"],
    coffeescript: ["# a", "###\na\n###", "#########"],
    dart: ["// a", "/* a */"],
    dockerfile: ["# a", "  # a"],
    elixir: ["# a"],
    erlang: ["% a"],
    fantom: ["** a", "// a"],
    fortranfree: ["! a"],
    fortranfixed: ["C     a", "c a", "* a", "      ! a", "Copyright a"],
    groovy: ["// a", "/* a */"],
    haskell: ["-- a", "{- a -}"],
    idris: ["||| a", "-- a"],
    julia: ["# a", "#= a =#"],
    lua: ["-- a", "--[[ a\nb ]]", "--[==[ a ]] b ]==]"],
    luau: ["-- a", "--[[ a\nb ]]"],
    matlab: ["% a", "## a", "%{\na\n%}", "  %{\r\na\r\n%}", "%{'a', 'b'};", "#{ a"],
    objectivec: ["// a", "/* a */"],
    ocaml: ["(* a *)"],
    plsql: ["-- a", "/* a */", "REM a's", "prompt a's"],
    perl: ["# a", "=pod\n\na\n\n=cut"],
    powershell: ["# a", "<# a #>"],
    r: ["# a"],
    ragel: ["# a", "// a", "/* a */"],
    rpgle: ["     H* a", "// a"],
    sas: ["* a;", "%* a;", "/* a */"],
    scala: ["// a", "/* a */"],
    shell: ["# a"],
    solidity: ["// a", "/* a */"],
    sql: ["-- a", "/* a */", "# a's", "#", "Rem a's", "PROMPT a's"],
    stata: ["* a", "// a"],
    swift: ["// a", "/* a */"],
    tcl: ["# a", "  # a"],
    vimscript: ['" a', "# a"],
    zig: ["// a"],
  };
  // The languages described by their marks alone, whose files say nothing else of them.
  const SLASHES = "actionscript aidl al alloy antlr arkts aspectj asymptote bicep boogie c3 cadence chapel circom codeql cypher dafny gamemaker gdshader hack haxe hcl holyc jsonnet koka lex metal modelica mql5 noir openqasm openscad pony qml shaderlab sourcepawn squirrel stan supercollider swig typespec webidl wgsl xtend yacc yara zephir";
  const HASHES = "bitbake capnproto edgeql elvish gap gdb gnuplot goplus hcl jq jsonnet just livescript m4 makefile meson mojo nushell prql puppet pyret rego renpy roc sage snakemake squirrel tcsh vcl vyper zeek";
  for (const lang of SLASHES.split(" ")) COMMENTS[lang] = ["// a", "/* a */"];
  for (const lang of HASHES.split(" ")) (COMMENTS[lang] ??= []).push("# a");
  const LEFT = { assembly: /^\tret /, rpgle: /^ {5}H/, cobol: /^\d+/ };
  for (const [lang, comments] of Object.entries(COMMENTS)) {
    for (const comment of comments) {
      const led = LEFT[lang]?.exec(comment)?.[0] ?? "";
      assert.equal(code(`${comment}\nkept`, lang), `${led}${blank(comment.slice(led.length))}\nkept`, `${lang}: ${comment}`);
    }
  }
  const CODE = {
    abap: ["a = b * c."],
    assembly: ["#include <a.h>", "  mov r0, #5", ".type a, @function", "# define A 2", "# if B", "# endif"],
    cobol: ["           COMPUTE A = B", "           * C / D."],
    // `.F` may hold free form, whose statements stand where a comment's sign would.
    fortranfixed: ["      CALL FOO(C)", "      C = 5 * D", "CONTAINS", "CHARACTER(8) FUNCTION A(X)", "call b(x)"],
    fsharp: ["let c = List.reduce (*) a"],
    makefile: ["\tsed s#a#b# c"],
    plsql: ["remaining := f(1);", "remove_order(1);", "prompt_user(2);"],
    ragel: ["  c = [^/*]+;"],
    sas: ["a = b * c;"],
    shell: ["[[ $a == (#i)b ]]", "c $d/*(#qN.mh+24)"],
    sql: ["#temp a", "remark b", "  prompt text,"],
    stata: ["gen a = b * c"],
    tcl: ["set a #b"],
    vimscript: ["let a#b = c#d()"],
  };
  for (const [lang, lines] of Object.entries(CODE)) for (const line of lines) assert.equal(code(line, lang), line, lang);
});

test("a language's usual string is one here, with nothing in it left and nothing past it taken", () => {
  const [DOUBLE, SINGLE, TRIPLE] = [['"', '"'], ["'", "'"], ['"""', '"""']];
  const STRINGS = {
    c: [DOUBLE], clojure: [DOUBLE], cpp: [DOUBLE, ['R"(', ')"'], ['u8R"x(', ')x"'], ['LR"(', ')"']], dart: [DOUBLE, SINGLE, TRIPLE, ["r'", "'"]], elixir: [DOUBLE, SINGLE, TRIPLE],
    erlang: [DOUBLE, SINGLE], groovy: [DOUBLE, SINGLE, TRIPLE, ["$/", "/$"]], haskell: [DOUBLE], julia: [DOUBLE, TRIPLE], lua: [DOUBLE, SINGLE, ["[[", "]]"]], objectivec: [DOUBLE, ['@"', '"']],
    ocaml: [DOUBLE, ["{|", "|}"], ["{x|", "|x}"], ["{%sql|", "|}"], ["{%html x|", "|x}"]], perl: [DOUBLE, SINGLE], powershell: [DOUBLE, SINGLE], r: [DOUBLE, SINGLE, ["r'(", ")'"], ['R"---(', ')---"'], ['r"[', ']"']],
    scala: [DOUBLE, TRIPLE], shell: [DOUBLE, SINGLE, ["$'", "'"]], solidity: [DOUBLE, SINGLE], swift: [DOUBLE, TRIPLE], zig: [DOUBLE],
  };
  for (const [lang, strings] of Object.entries(STRINGS)) {
    for (const [open, close] of strings) {
      const [ahead, inside, ...behind] = code(`x = ${open}ab(c)${close} kept`, lang).split(/( {3,})/);
      assert.ok(ahead.startsWith("x = ") && inside && behind.join("").endsWith(" kept"), `${lang}: ${open}`);
    }
  }
});

test("the blanked copy keeps every offset and every line, in every language, of a sample and of noise", () => {
  const noise = [`"'\`/*(*{-#|<!--"""'''[[@"$( \${ \\" \\' // -- # ; % " ' REM x`, `<<EOT\nx\nEOT\n'a' 'ab' "unclosed\n/* open\n`, "\r\n\t'\\''\r\n\"\\\"\"\r\n", "=pod\n\n__END__\nx\n=cut\n"];
  for (const id of hostedBy("lexical")) {
    for (const source of [LEXICAL_SAMPLES[id]?.source ?? "", ...noise, noise.join("\n")]) {
      const { code: copy, spans } = mask(source, lexicalFactsOf(id));
      assert.equal(copy.length, source.length, id);
      assert.equal(copy.replace(/[^\n\r]/g, "."), source.replace(/[^\n\r]/g, "."), id);
      for (let i = 0; i < copy.length; i++) if (copy[i] !== source[i]) assert.equal(copy[i], " ", `${id} at ${i}`);
      for (const [i, s] of spans.entries()) assert.ok(s.start < s.end && (i === 0 || spans[i - 1].end <= s.start), `${id}: spans overlap`);
    }
  }
});

test("a comment nests only where its language nests one", () => {
  assert.equal(code("/* a /* b */ c */ d", "swift").trim(), "d");
  assert.match(code("/* a /* b */ c */ d", "c"), /c \*\/ d/);
  assert.equal(code("{- a {- b -} c -} d", "haskell").trim(), "d");
  // D nests one of its two.
  assert.equal(code("/+ a /+ b +/ c +/ d", "d").trim(), "d");
  assert.match(code("/* a /* b */ c */ d", "d"), /c \*\/ d/);
  // F#'s operator written alone neither opens a comment nor closes one.
  assert.equal(code("(* a (*) b *) c (*) d (* e *)", "fsharp"), "              c (*) d        ");
});

test("a comment nothing closes runs to the end of the file", () => {
  for (const [source, lang] of [["int a(void) { return 1; }\n/* b\nint c(void) { return 1; }\n", "c"], ["sub a { 1 }\n\n=pod\n\nsub c { 1 }\n", "perl"], ["function a() end\n--[[ b\nfunction c() end\n", "lua"]]) assert.deepEqual(names(source, lang), ["a"], lang);
});

test("a comment opened and closed in letters is read in any case, by either spelling of its end", () => {
  for (const [open, close] of [["Rem", "EndRem"], ["Rem", "End Rem"], ["rem", "end rem"]]) assert.equal(code(`${open}\na\n${close}\nkept`, "blitzmax").trim(), "kept", close);
  assert.equal(code("#Rem\na\n#End\nkept", "monkey").trim(), "kept");
  assert.equal(code("#CS\na\n#CE\nkept", "autoit").trim(), "kept");
  assert.equal(code("remark = 1", "blitzmax"), "remark = 1");
});

test("a quote nothing closes costs its own character, and a string of one line ends with it", () => {
  assert.equal(code(`x = "open\nfunction f() end`, "lua").split("\n")[1], "function f() end");
  assert.match(code(`let a' = a\nf x = x`, "haskell"), /f x = x/);
  assert.match(code(`fn f<'a>(x: &'a str) {}`, "zig"), /'a str/);
});

test("a string runs over lines where its language lets it, or where the line ends in its escape", () => {
  const over = [
    ["emacslisp", '"', '"'], ["fennel", '"', '"'], ["janet", '"', '"'], ["r", '"', '"'], ["r", "'", "'"], ["julia", '"', '"'], ["gleam", '"', '"'], ["fish", '"', '"'],
    ["plsql", "'", "'"], ["odin", "`", "`"], ["nushell", '"', '"'], ["nushell", '$"', '"'], ["nushell", "$'", "'"], ["v", "r'", "'"], ["hare", "`", "`"], ["goplus", "`", "`"], ["rego", "`", "`"], ["crystal", '"', '"'], ["zig", "\\\\", "\n"], ["moonbit", "#|", "\n"],
  ];
  for (const [lang, open, close] of over) {
    const [first, second] = close === "\n" ? [`${open}a`, `${open}b\n`] : [`${open}a`, `b${close}`];
    const copy = code(`x = ${first}\n${second}kept`, lang);
    assert.ok(!/[ab]/.test(copy) && copy.endsWith("kept"), `${lang}: ${copy}`);
  }
  for (const eol of ["\n", "\r\n"]) assert.equal(code(`a = "b \\${eol}  c"; d`, "c"), `a = "   ${eol}   "; d`);
  assert.equal(code('a = "b \\\n  \\c" d', "haskell"), 'a = "   \n    " d');
  // Perl's would invert every file that quotes one mark in a pattern.
  assert.equal(code('a "b\nc" d', "perl"), 'a "b\nc" d');
});

test("what reads like a string's closing mark and is not one leaves it open", () => {
  assert.equal(code("a = ''b ''${C} ''' ''\\n d''; e", "nix"), "a = ''                   ''; e");
  assert.equal(code("('it\\'s') a ('C:\\', 1) b", "sql"), "('     ') a ('   ', 1) b");
  for (const joined of ["+@x", "||x", "::text"]) assert.equal(code(`'C:\\'${joined}, 'a'`, "sql"), `'   '${joined}, ' '`, joined);
  // F# writes a quote in its verbatim strings twice, and an escape in none of them.
  assert.equal(code('a @"b""c\\" d "e"', "fsharp"), 'a @"     " d " "');
  // A longer row of a comment's sign is a rule across the page.
  assert.deepEqual(names("#########\nfoo = (x) -> x\n", "coffeescript"), ["foo"]);
});

test("one quote written as text turns nothing below it inside out", () => {
  for (const [lang, source, want] of [
    ["janet", "(defn a\n  ```\n  B's `c`.\n  ```\n  [d] d)\n(defn e\n  ```\n  F.\n  ```\n  [g] g)\n(defn h [i] i)\n", ["a", "e", "h"]],
    ["plsql", "create procedure a is begin b(q'|it's|'); end;\n/\ncreate procedure c is begin b(nq'[it's]'); end;\n/\ncreate procedure d is begin b(Q'/it's/'); end;\n/\ncreate procedure e is begin b('f'); end;\n/\n", ["a", "c", "d", "e"]],
    ["nix", "{\n  a = \"${b [ ''\"'' ]}\";\n  c = d: d;\n  e'' = 1;\n  f = g: g;\n  h = i: ''i'';\n}\n", ["c", "f", "h"]],
    ["coffeescript", "a = (b) -> b.replace /\"/g, '&quot;'\nc = (d) -> d\ne = -> \"f\"\n", ["a", "c", "e"]],
    ["v", "fn a() string {\n\treturn r'C:\\'\n}\nfn b() bool {\n\treturn c.contains(r'${')\n}\nfn d() {}\nfn e() string {\n\treturn 'f'\n}\n", ["a", "b", "d", "e"]],
    ["tcl", "proc a {b} { regsub -all {\"} $b {} b }\nproc c {d} { regexp {\":\\s*[\\{\\[]} $d }\nproc e {} { return \"f\" }\nproc g {} {}\n", ["a", "c", "e", "g"]],
    ["r", "a <- function(b) {# don't\n  b\n}\nc <- function(d) r'(it's)'\ne <- function(f) 'f'\n", ["a", "c", "e"]],
    ["puppet", "function a() { @(EOT)\n  it's\n  | EOT\n}\nfunction b() { 'c' }\n", ["a", "b"]],
    ["crystal", "def a\n  b %(\"c)\nend\ndef d\n  \"e\"\nend\n", ["a", "d"]],
    ["powershell", "function A { cd C:\\\"Program Files\" }\nfunction B { c `\"d }\nfunction E { \"f\" }\n", ["A", "B", "E"]],
    ["shell", "a() { echo C:\\\\'b c'; }\nd() { :; }\ne() { echo 'f'; }\n", ["a", "d", "e"]],
    ["sql", "CREATE TABLE a (b int);\n# Don't drop this\nCREATE TABLE c (d varchar(3) DEFAULT 'e');\nREM Don't run twice\nCREATE TABLE f (g int);\nCREATE TABLE h (i int DEFAULT 'j');\n", ["a", "c", "f", "h"]],
  ]) assert.deepEqual(names(source, lang), want, lang);
});

test("a string closed by a word of its writer's is one string, and leaves no word of it behind", () => {
  assert.equal(code('a = R"sql(b)" (c)sql"; d', "cpp"), 'a = R"              "; d');
  assert.equal(code('a = R"(b "c" )"; d', "cpp"), 'a = R"        "; d');
  for (const led of ["u8", "u", "U", "L"]) assert.equal(code(`a = ${led}R"(b "c" )"; d`, "cpp"), `a = ${led}R"        "; d`);
  assert.equal(code("let a = {b|c |} \" |b}\nlet d = 1", "ocaml"), "let a = {           }\nlet d = 1");
  assert.equal(code("let a = { b | c }", "ocaml"), "let a = { b | c }");
});

test("a marker counts only where its language reads one there", () => {
  // Shell reads no comment inside a word or an expansion, and none in `$#`.
  assert.equal(code("n=$# m=${x#y} a#b # c", "shell").trimEnd(), "n=$# m=${x#y} a#b");
  assert.equal(code("a=${b##*/} c=.#d; #e", "shell").trimEnd(), "a=${b##*/} c=.#d;");
  // Elsewhere it needs no space ahead of it.
  assert.equal(code("function a { 1 }#b", "powershell"), "function a { 1 }  ");
  // A word is a comment as a word, whatever its case.
  assert.equal(code("rem a\nREMOVE b", "visualbasic6"), "     \nREMOVE b");
  // Haskell's dashes are an operator beside another symbol.
  assert.equal(code("a --> b\nc -- d", "haskell"), "a --> b\nc     ");
  assert.equal(code('a |-- b "c"', "haskell"), 'a |-- b " "');
  // Vim's quote opens a comment at the start of a line and a string elsewhere.
  assert.equal(code(`" a\nlet x = "b"`, "vimscript"), `   \nlet x = " "`);
  // Tcl's comment stands where a command would, and its quote where a word begins.
  assert.equal(code('set a 1 ;# b "c\nset d {[<"]} "e"', "tcl"), 'set a 1 ;      \nset d {[<"]} " "');
  // MATLAB's quote after a value transposes it.
  assert.equal(code("a' * [1 2]' + b('50% c', d) % e", "matlab").trimEnd(), "a' * [1 2]' + b('     ', d)");
  assert.equal(code("a = 'it''s 50% b'; c", "matlab"), "a = '  ''       '; c");
  // A character that is a mark opens nothing: Clojure's `\\"`, Elixir's `?"` and `?#`, Erlang's `$"` and `$%`.
  for (const [source, lang] of [[`(f \\") (defn g [])`, "clojure"], [`x = ?" \nf()`, "elixir"], ["<<?#, f(b)>>", "elixir"], [`$" -> f().`, "erlang"], ["<<$%, (f(B))/binary>>", "erlang"], ['a := $". b := 1.', "smalltalk"]]) assert.equal(code(source, lang), source, lang);
  // The same sign at the end of a name is the name's own.
  assert.equal(code('a?"b" c', "elixir"), 'a?" " c');
  // Groovy's `$/` opens a string where one may stand, and `$` ends a name elsewhere.
  assert.equal(code('a = $/b "c/$ + d$/e/$ + "f"', "groovy"), 'a = $/    /$ + d$/e/$ + " "');
  // A web page's `&#39;` holds no Perl comment.
  assert.equal(code("s/a/&#39;/; b('c')", "perl"), "s/a/&#39;/; b(' ')");
  // An escaped one opens nothing either.
  for (const lang of ["shell", "perl", "cmake"]) assert.equal(code('a \\# "b"', lang), 'a \\# " "', lang);
  assert.equal(code(`\\$'a "b' "c"`, "shell"), `\\$'    ' " "`);
  // PowerShell escapes with a backtick, and a backslash there is a path.
  assert.equal(code('"a`"b" c "d\\" e', "powershell"), '"    " c "  " e');
});

test("a quote among digits or around one character is no string's", () => {
  assert.equal(code(`int a = 1'000; char c = 'x';`, "cpp"), `int a = 1'000; char c = ' ';`);
  assert.equal(code("int a = 0xFF'FF; int b = '1';", "cpp"), "int a = 0xFF'FF; int b = ' ';");
  assert.equal(code("char a = u8'a'; char b = 'b';", "cpp"), "char a = u8' '; char b = ' ';");
  assert.equal(code(`a '\\'' b '"' c`, "haskell"), `a '  ' b ' ' c`);
});

test("text a language keeps outside its quotes is blanked: heredocs, long brackets, documentation and what follows the end", () => {
  assert.equal(code("cat <<EOT > f\nno() {\nEOT\nyes() { :; }", "shell"), "cat <<EOT > f\n      \nEOT\nyes() { :; }");
  assert.match(code("x=$((1 << 2))\nf() { :; }", "shell"), /f\(\) \{ :; \}/);
  assert.equal(code("a = [==[ no ]] ]==] b", "lua"), "a = [==[       ]==] b");
  for (const eol of ["\n", "\r\n"]) assert.deepEqual(code(["sub a {}", "=pod", "sub b {}", "=cut", "sub c {}", "__END__  ", "sub d {}"].join(eol), "perl").split(eol).filter((l) => l.trim() !== ""), ["sub a {}", "sub c {}"]);
});

test("a heredoc runs from the line after it to the word it named, however the word is written", () => {
  const body = "it's\nno() { :; }\n";
  for (const [lang, open, close] of [
    ["shell", "cat <<\\EOF", "EOF"], ["shell", "cat <<'END-X'", "END-X"], ["shell", "cat <<-EOF", "\tEOF"], ["shell", "cat << EOF", "EOF"], ["shell", "cat << End-Of-Usage", "End-Of-Usage"],
    // Only `<<-` closes at an indented word.
    ["shell", "cat <<EOF", "  EOF\nno() { :; }\nEOF"],
    ["shell", "cat <<A <<B", `A\n${body}B`],
  ]) assert.deepEqual(names(`${open}\n${body}${close}\nyes() { echo 'x'; }\n`, lang), ["yes"], open);
  // Terraform's closes at an indented word however it was opened, and a word's method is no part of it.
  assert.equal(code("a = <<EOF\nrm b/*\n  EOF\nc = 1", "hcl"), "a = <<EOF\n      \n  EOF\nc = 1");
  assert.equal(code("a = <<-EOS.strip\nit's\nEOS\nb", "crystal"), "a = <<-EOS.strip\n    \nEOS\nb");
  assert.deepEqual(names('print <<"END OF TEXT";\nsub no { 1 }\nEND OF TEXT\nsub yes { 1 }\n', "perl"), ["yes"]);
  // Perl's end of file is a word a heredoc may close by.
  assert.deepEqual(names("print <<'__END__';\nfoo\n__END__\nsub yes { 1 }\n", "perl"), ["yes"]);
  // A here-string is a string on its own line.
  assert.equal(code('read a <<<"$b"\nc\n$b\n', "shell"), 'read a <<<"  "\nc\n$b\n');
});

test("a sigil and a pattern end at their own marks, whatever quotes they hold", () => {
  assert.equal(code('x = ~s(a " b) <> "c"', "elixir"), 'x = ~s(     ) <> " "');
  // Upper case takes its text as it is, with no code in it.
  assert.equal(code('~S"#{a(}" <> f()', "elixir"), '~S"     " <> f()');
  assert.equal(code("~s[#{ f(1) }] ~S[#{ f(1) }]", "elixir"), "~s[   f(1)  ] ~S[         ]");
  assert.equal(code('a.match(/[/"]/) + "b"', "crystal"), 'a.match(/    /) + " "');
  assert.equal(code('x = /a["/ + y[0] + "q"', "groovy"), 'x = /   / + y[0] + " "');
  // A call with no brackets takes a pattern, and a space on both sides of a `/`, or on neither, divides.
  assert.equal(code('a.hear /b "c/i, "d"', "coffeescript"), 'a.hear /    /i, " "');
  assert.equal(code("a / b + 'c' / d/e", "coffeescript"), "a / b + ' ' / d/e");
  assert.equal(code("a /= b + 'c' / d", "coffeescript"), "a /= b + ' ' / d");
});

test("code a string holds is read as code, and the string closes at its own quote", () => {
  assert.equal(code(`a="$(trim "$x") y" b`, "shell"), `a="  trim "  "   " b`);
  assert.match(code("let s = \"a \\(load(\"k\")) b\"; f()", "swift"), /load\(" "\)/);
  assert.equal(code('a="$(b \\) c)" d', "shell"), 'a="  b \\) c " d');
  // A comment in that code may hold a quote or a bracket.
  assert.equal(code(`a="$(\n  b # don't :)\n  c 'd'\n)" e`, "shell"), `a="  \n  b           \n  c ' '\n " e`);
  assert.equal(code('a="$(\n  b # :)\n  c "d"\n)" e', "shell"), 'a="  \n  b     \n  c " "\n " e');
  // So may a quote that opens nothing where it stands.
  assert.equal(code('a "[b {x"y}] c" d', "tcl"), 'a " b {x"y}   " d');
  // And one longer mark, with a shorter one in it.
  assert.equal(code('a = "#{b """c"d"""}" e', "coffeescript"), 'a = "  b """   """ " e');
  // An escaped one is text, in PowerShell's here-strings too.
  assert.equal(code('$a = @"\n`$(b 1) $(c 1)\n"@', "powershell"), '$a = @"\n          c 1 \n"@');
});

test("a documentation string over several lines documents its function, and defines nothing it quotes", () => {
  const defs = readDefinitions('(defun add (x)\n  "Add one.\nIt\'s like:\n(defun old ())"\n  x)\n', "emacslisp", lexicalFactsOf("emacslisp")).definitions;
  assert.deepEqual(defs.map((d) => [d.name, d.documented, d.doc]), [["add", true, "Add one."]]);
});

test("a file built to be slow to blank costs its length and no more", () => {
  const hostile = [
    ["brackets in a pattern nothing closes", (n) => `x = /${"[a]".repeat(n)}\n`, "groovy", 10000],
    ["open brackets in a pattern", (n) => `x = /${"[".repeat(n)}\n`, "groovy", 10000],
    ["comments closed in comments", (n) => "(*".repeat(n) + "*)".repeat(n), "ocaml", 10000],
    ["sigils nothing closes", (n) => "~s(".repeat(n) + "\\)", "elixir", 5000],
    ["heredocs on one line", (n) => "cat <<A ".repeat(n), "shell", 10000],
    ["heredocs on one line closed only indented", (n) => `${"cat <<A ".repeat(n)}\n${"  A\n".repeat(2 * n)}`, "shell", 5000],
    ["heredocs closed only indented", (n) => "cat <<A\n  A\n".repeat(n), "shell", 10000],
    ["strings opened in strings", (n) => `${'"#{'.repeat(n)}a${'}"'.repeat(n)}`, "elixir", 10000],
    ["backslashes ahead of quotes", (n) => `${"\\".repeat(n)}"`, "shell", 20000],
    ["quotes in braces nothing closes", (n) => '{"a'.repeat(n), "tcl", 10000],
    ["brackets ahead of a comment", (n) => `${"[a".repeat(n)}/* b */`, "ragel", 10000],
    ["patterns nothing closes", (n) => "a /[b".repeat(n), "coffeescript", 10000],
    ["texts closed by a sign each", (n) => "q'|".repeat(n), "plsql", 10000],
    ["strings that read as closed and are not", (n) => "''${".repeat(n), "nix", 10000],
    ["strings closed by a word each", (n) => Array.from({ length: n }, (_, i) => `{a${i.toString(36).replace(/\d/g, "z")}|`).join(" "), "ocaml", 20000],
    ["lines of space ahead of a comment", (n) => `${" ".repeat(n)}\n`.repeat(4), "vimscript", 10000],
    ["tabs ahead of a statement", (n) => `;${"\t".repeat(n)}#`, "tcl", 10000],
  ];
  for (const [name, make, lang, size] of hostile) {
    const facts = lexicalFactsOf(lang);
    const ratio = doublingRatio((n) => {
      const source = make(n);
      return () => mask(source, facts);
    }, size, { rounds: 1 });
    assert.ok(ratio < LINEAR, `${name}: doubling the file took ${ratio.toFixed(2)} times as long`);
  }
});

test("code held in strings is read on the same clock as the file", () => {
  const source = `${'"$('.repeat(600)}x${')"'.repeat(600)}\n`.repeat(40);
  const started = performance.now();
  assert.throws(() => mask(source, lexicalFactsOf("shell"), clockOf(started + 50)), /past the deadline/);
  assert.ok(performance.now() - started < 1000);
});

const opens = (source, lang) => treeOf({ source, lang, ...mask(source, lexicalFactsOf(lang)), definitions: [], lineOf: () => 1 }).children[0]?.style;

test("what a language or a tool obeys at the head of a file is not the comment it opens with", () => {
  assert.equal(opens("#Requires -Module Pester\nparam()\n", "powershell"), "code");
  assert.equal(opens("# Requires Pester 5 to run\nparam()\n", "powershell"), "comment");
  assert.equal(opens("# syntax=docker/dockerfile:1\n# escape=`\nFROM a\n", "dockerfile"), "code");
  assert.equal(opens("\ufeff#!/bin/sh\n:\n", "shell"), "code");
  // A license is read past a blank line and not past the first code.
  assert.equal(opens("/*\t$OpenBSD: a.c,v 1.1 2024/01/01 a Exp $ */\n\n/*\n * Copyright (c) 2024 A\n */\nint a;\n", "c"), "license");
  assert.equal(opens("# What it is.\n:\n# Copyright 2024 A\n", "shell"), "comment");
  // An editor's line is a tool's alone, and part of the license it opens.
  assert.equal(opens("/* vi:set ts=8: */\nint a;\n", "c"), "code");
  assert.equal(opens("/* vi:set ts=8:\n *\n * Copyright 2024 A\n */\nint a;\n", "c"), "license");
  assert.equal(opens("# What it is.\n# Copyright 2024 A\n:\n", "shell"), "license");
  const ratio = doublingRatio((n) => {
    const source = "#ex:\n".repeat(n);
    const read = { source, lang: "shell", ...mask(source, lexicalFactsOf("shell")), definitions: [], lineOf: () => 1 };
    return () => treeOf(read);
  }, 10000, { rounds: 1 });
  assert.ok(ratio < LINEAR, `doubling the lines written to a tool took ${ratio.toFixed(2)} times as long`);
});

test("a file opens as it did before however its first line is reworded", () => {
  const opened = (before, after) => {
    const [base, head] = [before, after].map((source) => ({ source, ...parseLexicalFile(source, "a.c", "c", { withProgram: true }) }));
    const area = { path: "src", globs: ["src/**"], dimensions: [{ key: "file_opening", directive: true, states: "claim", learned: "a comment other than a license" }] };
    return newlyIntroduced({ area, path: "src/a.c", lang: "c", head, base }).filter((f) => f.dimension === "file_opening").map((f) => [f.line, f.text]);
  };
  assert.deepEqual(opened("int part(int a);\n", "static int part(int a, int b);\n"), []);
  assert.deepEqual(opened("/* Copyright 2024 X. */\nint a;\n", "/* Copyright 2025 X. */\nint a;\n"), []);
  assert.deepEqual(opened("/* What it is. */\nint a;\n", "int a;\n"), [[1, ""]]);
});

test("a module whose ports start on the next line is Verilog, and a word in its comment makes it nothing else", () => {
  const as = (source) => readingOf(source, "verilog").as;
  assert.equal(as("module uart_tx\n(\n  input wire clk\n);\nendmodule\n"), "verilog");
  assert.equal(as("module uart_tx\n  #(parameter A = 1)\n  (input clk);\nendmodule\n"), "verilog");
  assert.equal(as("module uart_tx;\nendmodule\n"), "verilog");
  assert.equal(as("/*\n  Definitions for the bus.\n*/\nmodule a;\nendmodule\n"), "verilog");
  assert.equal(as("module main\n\ninput := os.input('')\n\nfn main() {}\n"), "v");
  assert.equal(as("module main\n\nimport os\n"), "v");
  assert.equal(as("module a\n"), "v");
  assert.equal(as("Module A.\nLemma a : True.\nEnd A.\n"), "rocq");
  assert.equal(as("(** A file on the\n    module of maps. *)\nLemma a : True.\n"), "rocq");
  assert.equal(as("// a\n//\n  Definitions for the bus.\nfunction integer clog2;\n"), "verilog");
  assert.equal(as("module top\n`ifdef X\n(input a);\n`else\n(input b);\n`endif\nendmodule\n"), "verilog");
  const tasks = readDefinitions("module uart_tx\n#(parameter A = 1)\n(input clk);\n  task send;\n  endtask\nendmodule\n", "verilog", lexicalFactsOf("verilog")).definitions;
  assert.deepEqual(tasks.map((d) => [d.container, d.name]), [[null, "uart_tx"], ["uart_tx", "send"]]);
});

test("a file written for MySQL is read with its marks: a backslash escapes, `#` opens a comment anywhere and `$$` is no quote", () => {
  const listed = (source) => {
    const { as, facts } = readingOf(source, "sql");
    return readDefinitions(source, as, facts).definitions.map((d) => d.name);
  };
  assert.deepEqual(listed("DELIMITER $$\nCREATE PROCEDURE a() SELECT 1$$\nDROP TABLE b $$\nCREATE PROCEDURE c() SELECT 1;\n$$\nDELIMITER ;\n"), ["a", "c"]);
  assert.deepEqual(listed("INSERT INTO `a` VALUES ('the dogs\\' bowl');\nCREATE TABLE b (c int DEFAULT 'd');\nCREATE TABLE e (f int); # g's\nCREATE TABLE h (i int DEFAULT 'j');\n"), ["b", "e", "h"]);
  // PostgreSQL's body between two of them is text, and its strings end at a backslash.
  assert.deepEqual(listed("CREATE FUNCTION a() RETURNS void AS $$\nCREATE TABLE b (c int);\n$$ LANGUAGE sql;\nSELECT 'd\\' AS e;\nCREATE TABLE f (g int DEFAULT 'h');\n"), ["a", "f"]);
});

test("a file under a language's extension that is another format's, or a tool's own, is not counted as source", async (t) => {
  const { dir, git, write } = repository(t, { prefix: "anatomiya-lexical-" });
  write("t/session.t", "Set up the\npackage first:\n\n  $ mkdir a\n  $ cat > a/b <<EOF\n  > package here\n  > EOF\n");
  write("t/list.t", "use Test::More;\nis(`a`, <<'EOF');\n  $ a\nEOF\n");
  write("doc/tool.1.scd", 'tool(1) "example.org"\n\n# NAME\n');
  write("synth.scd", "SynthDef(\\a, { Out.ar(0) }).add;\n");
  write("tone.scd", "SinOsc.ar(440).play;\n");
  write(".terraform.lock.hcl", '# This file is maintained automatically by "terraform init".\n');
  write("infra/.terraform.lock.hcl", '# This file is maintained automatically by "tofu init".\n');
  write("main.hcl", "locals {}\n");
  write("Makefile.in", "# Makefile.in generated by automake 1.16.5 from Makefile.am.\nall:\n");
  write("src/Makefile.in", "# Read by configure, and not generated by automake.\nall:\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  assert.deepEqual((await collect(dir)).files.map((f) => f.rel).sort(), ["main.hcl", "src/Makefile.in", "synth.scd", "t/list.t", "tone.scd"]);
});
