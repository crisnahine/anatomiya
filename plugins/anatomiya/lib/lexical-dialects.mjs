/**
 * Which language a file is read as, where several write one extension.
 *
 * An extension has one owner in the registry, since a map's globs and its counts
 * are kept by extension, and `.m` is Objective-C and MATLAB both. So the owner
 * keeps the file and the file's own text says whose comment marks and
 * definitions it is read with: read by the wrong ones, a MATLAB file is one long
 * line of code and defines nothing.
 */
import { assertKeyed, hostedBy, lexicalFactsOf } from "./langs.mjs";
import { headed } from "./lexical-mask.mjs";

const OBJECTIVE_C = /^[ \t]*(?:@(?:interface|implementation|protocol|class|import|end)\b|#[ \t]*import\b)/m;

// Per owner, what another writer of its extension opens a line with, and what the owner itself does.
export const WRITERS = {
  c: [
    { as: "objectivec", holds: OBJECTIVE_C },
    { as: "cpp", holds: /^[ \t]*(?:(?:class|namespace|template|using|public:|private:|protected:)(?![\w=])|#[ \t]*include[ \t]*<(?:string|vector|memory|map|utility|functional|type_traits|cstdint|cstddef|iostream)>)/m },
  ],
  objectivec: [{ as: "matlab", holds: /^[ \t]*(?:%|function\b|classdef\b|end[ \t]*(?:;[ \t]*)?$)/m, unless: /^[ \t]*(?:@(?:interface|implementation|protocol|class|import)\b|#[ \t]*(?:import|include|define|if)|\/\/|\/\*)/m }],
  perl: [{ as: "prolog", holds: /^(?::-[ \t]|\p{Ll}\w*(?:\([^)\n]*\))?[ \t]*(?::-|-->))/mu, unless: /^[ \t]*(?:use|package|my|sub|our)\b|^#!.*perl/m }],
  verilog: [
    { as: "rocq", holds: /^[ \t]*(?:Require|From[ \t]+\w+[ \t]+Require|(?:Theorem|Lemma|Definition|Inductive|Fixpoint|Proof|Section)\b|Module[ \t]+\w+\.)/m, unless: /^[ \t]*(?:endmodule\b|module[ \t]+\w+[ \t]*(?:[#(;]|$))/m },
    // Verilog may write a module's ports on the line below its name.
    { as: "v", holds: /^(?:pub[ \t]+)?fn[ \t]|^module[ \t]+\w+[ \t]*\r?$(?!\s*[(#;])|^import[ \t]+[\w.]+[ \t]*\r?$/m, unless: /^[ \t]*endmodule\b/m },
  ],
  apex: [{ as: "visualbasic6", holds: /^(?:VERSION[ \t]+1|Attribute[ \t]+VB_|Option[ \t]+Explicit)/m }],
  fsharp: [{ as: "glsl", holds: /^[ \t]*(?:#version\b|(?:precision|uniform|varying|attribute)[ \t]+\w+|void[ \t]+main[ \t]*\()/m }],
};

assertKeyed("WRITERS", WRITERS, [], hostedBy("lexical"));

/** The one extension of each owner's that the others write. */
export const SHARED = { c: "h", objectivec: "m", perl: "pl", verilog: "v", apex: "cls", fsharp: "fs" };

assertKeyed("SHARED", SHARED, Object.keys(WRITERS));

const SQL = lexicalFactsOf("sql");

// What a file holds that says its language is written with other marks there, and those marks.
const MARKS = {
  // A backslash escapes a quote wherever a name stands in backticks, and to MySQL's client `$$` ends a procedure.
  sql: {
    holds: /^[ \t]*(?:DELIMITER[ \t]+\S|`\w|(?:CREATE|DROP|INSERT|REPLACE|ALTER|USE|LOCK)\b[^\n'"`]*`)|\bENGINE[ \t]*=[ \t]*\w/im,
    facts: { ...SQL, line: ["--", "#"], strings: [["'", "'"], ['"', '"']], rawStrings: [], delimited: [], where: {}, notEnd: {} },
  },
};

assertKeyed("MARKS", MARKS, [], hostedBy("lexical"));

// A file says what it is near its top; a pattern over a megabyte of one language asks nothing more.
const HEAD = 20_000;

/** The id of the language a source under `lang`'s extension is read as, and the facts it is read with. */
export function readingOf(source, lang) {
  const writers = WRITERS[lang];
  const head = writers === undefined && MARKS[lang] === undefined ? "" : headed(source.slice(0, HEAD));
  const as = writers?.find(({ holds, unless }) => holds.test(head) && !unless?.test(head))?.as ?? lang;
  return { as, facts: MARKS[as]?.holds.test(head) ? MARKS[as].facts : lexicalFactsOf(as) };
}
