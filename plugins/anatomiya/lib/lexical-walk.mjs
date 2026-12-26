/**
 * The tree a lexically read file is handed to its rows as, and the one walk over it.
 *
 * A flat one: the file, the line it opens with, and each definition in source
 * order. The other engines' walks carry the declarations enclosing a node; here
 * each definition names its own container, so there is nothing to carry.
 */
import { toATool } from "./symbols.mjs";

const ALONE = Object.freeze({ stack: Object.freeze([]), enclosing: null, fn: null, cls: null });

const LICENSED = /\b(?:copyright|licen[cs]ed?|spdx-license-identifier|all rights reserved)\b|\(c\)\s*\d{4}/i;
// The marks a comment's first line opens with, up to an editor's `-*-`, which is one of what a tool reads.
const MARKS = /^(?:(?!-\*-)[^\w\n])*/;
// A license can open with an editor's line, and is no comment to a tool for it.
const writtenToATool = (comment) => comment.startsWith("{-#") || (toATool(comment.split("\n", 1)[0].replace(MARKS, "")) && !/\n[^\w\n]*\w/.test(comment));
// How far into a file its license is looked for: a banner can open with a rule and the project's name.
const OPENING_MOST = 1500;

/**
 * How a file opens, in this tool's own words: a license or copyright comment, another comment, or code.
 * A shebang, a pragma and a line written to a tool come before any of them and say nothing about it.
 */
function openingOf(source, spans) {
  let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (source.startsWith("#!", at)) at = /\n|$/.exec(source).index;
  let i = 0;
  for (;;) {
    const first = source.slice(at).search(/\S/);
    if (first === -1) return null;
    at += first;
    while (spans[i]?.end <= at) i++;
    const span = spans[i];
    if (span?.start !== at || span.kind !== "comment" || !writtenToATool(source.slice(at, Math.min(span.end, at + 200)))) break;
    at = span.end;
  }
  const ahead = [];
  // A license is looked for past a blank line, up to the first code: BSD's C files put a line naming the file ahead of theirs.
  let past = at;
  for (const span of spans.slice(i)) {
    if (span.kind !== "comment" || /\S/.test(source.slice(past, span.start)) || span.start > at + OPENING_MOST) break;
    ahead.push(source.slice(span.start, Math.min(span.end, at + OPENING_MOST)));
    past = span.end;
  }
  const style = ahead.length === 0 ? "code" : LICENSED.test(ahead.join("\n")) ? "license" : "comment";
  return { type: "opening", style, start: at, end: at + 1, children: [] };
}

/**
 * The plain tree of one file: `{ type: "file", lang, code, children }`, offsets in UTF-16
 * units into `source`, and `code` the copy with its comments and strings blanked.
 */
export function treeOf({ source, code, spans, lang, definitions, lineOf }) {
  const opening = openingOf(source, spans);
  const children = definitions.map((d) => ({ type: "definition", ...d, children: [] }));
  if (opening) children.unshift({ ...opening, line: lineOf(opening.start) });
  return { type: "file", lang, code, start: 0, end: source.length, line: 1, children };
}

/** One walk over that tree, `visit(node, ctx)` in the shape every engine's visitor takes. */
export function walkLexical(program, visit) {
  visit(program, { ...ALONE, ancestors: [] });
  const ancestors = [program];
  for (const node of program.children) visit(node, { ...ALONE, ancestors });
}
