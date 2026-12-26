/**
 * What documents a definition in a language read as text: the comment above it,
 * the string or the comment its body opens with, or Perl's documentation, which
 * may stand anywhere in the file, and the sentence each says.
 */
import { escapeRe } from "./paths.mjs";
import { docLine, lineAt, toATool } from "./symbols.mjs";

const ATTRIBUTE = /^\s*(?:@|#\[|\[\[?[\w:]+|\[<|%%?\w|--%|__attribute__)/;
// `{-# INLINE f #-}` tells Haskell's compiler something, `;;;###autoload` Emacs, and either the reader nothing.
const TO_A_TOOL = /^(?:\{-#|;;;###)/;
// What may stand on a line past the string a definition is documented by: Erlang's period, or what Elixir joins to it. In
// Julia `"a" * "b"` is a value, and `@doc "Adds one." add` documents another.
const PAST_DOC_STRING = /^\s*(?:$|\.\s*$|<>)/;
// The longest an attribute runs over before what it stands on.
const ATTRIBUTE_LINES = 60;

/** The index of the first span ending past an offset, by halving: `spans` are in source order and never overlap. */
export function spanFrom(spans, at) {
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid].end <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The span holding an offset, or null. */
const spanAt = (spans, at) => {
  const span = spans[spanFrom(spans, at)];
  return span !== undefined && span.start <= at ? span : null;
};

const COMPILED = new WeakMap();

/**
 * A language's own comment marks as they open a line, each with its last character repeated and the sign that makes
 * a comment a doc written against it, `///`, `--|`, `#'`, and what closes each one that is a block.
 */
function marksOf(facts) {
  const held = COMPILED.get(facts);
  if (held) return held;
  const blocks = [...(facts.block ?? [])].sort(([a], [b]) => b.length - a.length);
  // As often as it is repeated and no further into the closing mark: `(*****)` holds nothing.
  const repeated = (mark) => {
    const last = mark.at(-1);
    const close = blocks.find(([open]) => open === mark)?.[1] ?? "";
    const left = close[0] === last ? [...close.slice(1)].map((_, i) => escapeRe(close.slice(i + 1))) : [];
    return left.length ? `(?:${escapeRe(last)}+(?!${left.join("|")}))?` : `${escapeRe(last)}*`;
  };
  const spelled = [...blocks.map(([open]) => open), ...(facts.line ?? [])]
    .sort((a, b) => b.length - a.length)
    .map((mark) => (/\w$/.test(mark) ? `${escapeRe(mark)}\\b` : `${escapeRe(mark)}${repeated(mark)}`));
  // Lua's `--[==[` and CMake's `#[==[` are blocks by the bracket after the line's own mark, and `--[[--` is a doc's.
  if (facts.longBrackets) spelled.unshift(...facts.line.map((mark) => `${escapeRe(mark)}\\[=*\\[(?:--)?`));
  const opens = spelled.length ? new RegExp(`^\\s*(${spelled.join("|")})(?:[!|:'^>&]|(?<=-)\\s*[|^])?(?:<(?![\\w/]))?\\s?`, "i") : null;
  const marks = { opens, blocks };
  COMPILED.set(facts, marks);
  return marks;
}

/** A line with a block's closing mark off its end, however often its first character is repeated, `****` + `/`, or `--` ahead of it. */
function unclosed(line, mark) {
  if (!line.endsWith(mark)) return line;
  const close = line.endsWith(`--${mark}`) ? `--${mark}` : mark;
  let end = line.length - close.length;
  if (close.length > 1) while (line[end - 1] === close[0]) end--;
  return line.slice(0, end);
}

/** The words of a comment, or of several one under another, with the marks they are written in off. */
function unmarked(raw, facts) {
  const { opens, blocks } = marksOf(facts);
  let close = null;
  return raw.split("\n").map((line) => {
    let text = line.trimEnd();
    const within = close !== null;
    const end = () => {
      const words = unclosed(text, close);
      if (words !== text) close = null;
      text = words;
    };
    if (within) end();
    const opened = opens?.exec(text);
    if (!opened) return text.replace(/^\s*(?:\*+\/?|\++(?=\s|$))\s?/, "");
    text = text.slice(opened[0].length);
    const bracket = facts.longBrackets ? /\[(=*)\[/.exec(opened[1]) : null;
    if (!within) close = bracket ? `]${bracket[1]}]` : (blocks.find(([open]) => opened[1].startsWith(open))?.[1] ?? null);
    if (!within && close !== null) end();
    return text;
  }).join("\n");
}

/** Documentation that opens with the call it documents, set as code by its indent, from the first line that says something. */
const pastCode = (text, code) => {
  const lines = text.split("\n");
  const under = lines.slice(Math.max(0, lines.findIndex((line) => line.trim() !== "" && !code.test(line)))).join("\n");
  return docLine(under) === null ? text : under;
};

// The name a heading opens with ends it, or stands ahead of its arguments, bare in Perl's own library: `EXTEND this, count`.
const POD_ARGUMENTS = String.raw`[-–—$@%\\&<[]|\p{Lu}[\p{Lu}_]+\b|(?:this|self|class)\b|\w+,`;
const POD_HEADING = new RegExp(String.raw`^=(?:head[2-6]|item|method|func|attr)[ \t]+(?:\*[ \t]+)?(?:[A-Z]<+[ \t]*)?(?:(?:my[ \t]+)?[$@%(][^=\n]{0,200}=[ \t]*)?(?:[$\w:]+(?:->|::))?([\p{L}_]\w*)(?:[ \t]*(?:$|[(>,=])|[ \t]+(?:${POD_ARGUMENTS}))`, "gmu");
// Enough of what stands under a heading to hold its first sentence, so many headings cost no more than the file.
const POD_MOST = 2000;

/** Each name a heading of Perl's documentation opens with, to the text under it: `=head2 $app->fetch($key)` documents `fetch`. */
function podByName(source, spans) {
  const texts = new Map();
  const isItem = ([text]) => text.startsWith("=item");
  // An option in a list may share its name with a method, whose own heading then says what it does.
  for (const m of [...source.matchAll(POD_HEADING)].sort((a, b) => isItem(a) - isItem(b))) {
    if (texts.has(m[1]) || spanAt(spans, m.index)?.kind !== "comment") continue;
    const [heading, ...rest] = source.slice(m.index, m.index + POD_MOST).split("\n");
    const under = rest.join("\n");
    const next = under.search(/^=[a-z]/m);
    const text = pastCode(next === -1 ? under : under.slice(0, next), /^[ \t]/);
    texts.set(m[1], text.trim() === "" ? (/[ \t][-–—]+[ \t]+(\S.*)$/.exec(heading)?.[1] ?? text) : text);
  }
  return texts;
}

// A line that only rules a banner off, or that tells the tool reading CMake's documentation what the text under it is.
const RULED = /^[\s\-=*#/;%~_+.:]*(?:\.rst:|\.\. [\w:-]+::.*)?$/;
// What ends a name that is a banner's title, `add()` or the box `-- Add --`, or that the sentence stands after: `add(). Adds.`.
const TITLE_END = /^(\(\))?(?:\.[ \t]+(\S.*)|\.?(?:[ \t]+[-#*/;%!]+)?)$/;

// What opens a section of PowerShell's help: a word of its own on a line, or one it knows, whatever follows. A sentence
// may open on `.NET`.
const HELP_SECTION = /^\s*\.(?:[a-z]+\s*$|(?:synopsis|description|parameter|example|inputs|outputs|notes|link|component|role|functionality|forwardhelptargetname|forwardhelpcategory|remotehelprunspace|externalhelp)\b)/i;

// The tags a summary is written under, and those that tell a tool something and the reader nothing.
const SUMMARY = /^\s*[@\\](?:brief|short|notice|title|summary|description|desc|details|dev|doc)\b[: \t]*/i;
const SETTING = /^\s*[@\\](?:export|noRd|keywords|import\w*|usage|private|internal|ignore|nodoc|nocov|api|hidden)\b/i;

/** The lines from the first that is no rule of a banner, and no line to an editor above one. */
const pastRules = (lines) => {
  const first = lines.findIndex((line) => !RULED.test(line) && !toATool(line.trim()));
  return first === -1 ? [] : lines.slice(first);
};

// Where `docLine` stops, at a list that is no sentence.
const PARAMETER_LIST = /^[\s#*]*(?:Args:|Arguments\b|Returns?:|Parameters\b)/;

/**
 * What the text documenting `name` says: `doc`, its first sentence with the tag it is written under off, or null where
 * it has none, and whether it documents at all. `@inheritdoc IERC20` and a list of parameters do, and hold no sentence.
 */
function readDoc(text, name) {
  if (text === null) return { doc: null, documented: false };
  let words = pastRules(text.split("\n").map((line) => line.trimEnd()));
  // A banner may open with the name it stands over, which says nothing where more is said after it.
  const title = words[0]?.trim().startsWith(name) ? TITLE_END.exec(words[0].trim().slice(name.length)) : null;
  if (title) {
    const under = pastRules([title[2] ?? "", ...words.slice(1)]);
    words = under.length ? under : [name + (title[1] ?? "")];
  }
  // PowerShell's help is sections, each under a word of its own: `.SYNOPSIS`, or the first there is.
  const section = words.findIndex((line) => /^\s*\.synopsis$/i.test(line));
  if (section !== -1 || /^\s*\.[a-z]+$/i.test(words[0] ?? "")) {
    words = words.slice(Math.max(section, 0) + 1);
    const next = words.findIndex((line) => HELP_SECTION.test(line));
    if (next !== -1) words = words.slice(0, next);
  }
  const tagged = /^\s*[@\\]\w/.test(words.find((line) => line.trim() !== "") ?? "");
  if (!tagged) {
    const doc = docLine(words.map((line) => (RULED.test(line) ? "" : line)).join("\n"));
    return { doc, documented: doc !== null || words.some((line) => PARAMETER_LIST.test(line)) };
  }
  const summary = words.findIndex((line) => SUMMARY.test(line));
  const doc = summary === -1 ? null : docLine([words[summary].replace(SUMMARY, ""), ...words.slice(summary + 1)].join("\n").replace(/\n[ \t]*[@\\]\w[\s\S]*$/, ""));
  return { doc, documented: doc !== null || words.some((line) => /^\s*[@\\]\w/.test(line) && !SETTING.test(line)) };
}

/**
 * What documents each definition of one source, asked in the order they are written, as `{ doc, documented }`.
 * `defined` holds the lines that hold a definition: `[[nodiscard]] int back()` is one, and no attribute of the next.
 */
export function docReader({ source, code, starts, spans, defined, shape, facts, tick }) {
  const ends = (line) => (line < starts.length ? starts[line] - 1 : source.length);
  const lineOf = (text, line) => text.slice(starts[line - 1], ends(line));
  const isAttribute = (line) => ATTRIBUTE.test(line) || shape.attributes?.test(line) === true;

  /** The line a statement of several opens on, from its last: up past what is deeper than the definition under it, or closes a bracket. */
  const openerOf = (last, column) => {
    for (let line = last; line >= 1 && last - line < ATTRIBUTE_LINES; line--) {
      // A line inside a string that opens higher up is blank here, and no line of the statement's.
      const held = spanAt(spans, starts[line - 1]);
      if (held?.kind === "string" && held.start < starts[line - 1]) continue;
      const text = lineOf(code, line);
      if (text.trim() === "" || defined.has(line)) return null;
      if (text.search(/\S/) <= column && !/^\s*[)\]]/.test(text)) return line;
    }
    return null;
  };

  /** What the string a language keeps its docs in says, where `line` holds the first of it or the last and it stands as deep as what it documents. */
  const docString = (line, column) => {
    const span = shape.docs ? spans[spanFrom(spans, starts[line - 1])] : undefined;
    if (span?.kind !== "string" || span.start >= ends(line)) return null;
    const head = code.slice(starts[lineAt(starts, span.start) - 1], span.start + 1);
    if (head.search(/\S/) !== column || !shape.docs.test(head.trimStart()) || !PAST_DOC_STRING.test(code.slice(span.end, ends(lineAt(starts, span.end - 1))))) return null;
    const mark = /^(?:"""|''')/.exec(source.slice(span.start, span.end))?.[0].length ?? 1;
    const text = source.slice(span.start + mark, Math.max(span.start + mark, span.end - mark));
    return pastCode(text.replaceAll(`\n${" ".repeat(column)}`, "\n"), /^(?: {4}|\t)/);
  };

  /** The comment ending right above `line`, or the string a language keeps its docs in, which a comment may stand under. */
  const above = (line) => {
    const column = lineOf(code, line).search(/\S/);
    const comments = [];
    // Set past the comment nearest the definition, from where only the string that documents it is looked for.
    let past = false;
    for (let at = line - 1; at >= 1; at--) {
      tick();
      const written = lineOf(source, at).trim();
      const left = lineOf(code, at).trim();
      if (left === "") {
        const span = written === "" ? null : spanAt(spans, starts[at - 1] + lineOf(source, at).search(/\S/));
        // Perl's documentation is read by its headings.
        if (span?.kind !== "comment" || (at === 1 && written.startsWith("#!")) || (shape.pod && written.startsWith("=cut"))) break;
        const opened = lineAt(starts, span.start);
        if (past) {
          at = opened;
          continue;
        }
        if (!TO_A_TOOL.test(source.slice(span.start, span.start + 6))) comments.push(opened < at ? source.slice(span.start, ends(at)) : written);
        else if (comments.length) break;
        // A block is taken whole, from its first line.
        at = opened;
        continue;
      }
      if (defined.has(at) || (comments.length && !shape.docs)) break;
      past = comments.length > 0;
      const said = docString(at, column);
      if (said !== null) return said;
      // `@doc false` says it is not to be documented, though a comment under it may, and `@doc since: "1.2"` stands beside either.
      if (shape.docs && /^[@-](?:doc|moduledoc)[ \t]+(?:false|hidden)\b/.test(left)) break;
      const opener = isAttribute(lineOf(code, at)) ? at : openerOf(at, column);
      if (opener === null || !isAttribute(lineOf(code, opener))) break;
      // One of several lines is asked again at its first, where a string joined over them opens.
      at = opener < at ? opener + 1 : at;
    }
    return comments.length ? unmarked(comments.reverse().join("\n"), facts) : null;
  };

  /** The comment or the string a body opens with, whichever its language documents a function by; null where there is none. */
  const inside = (from) => {
    const before = shape.body?.exec(code.slice(from, from + 2000));
    if (!before) return null;
    const next = (at) => at + source.slice(at).search(/\S/);
    const at = next(from + before[0].length);
    const span = spanAt(spans, at);
    if (span?.start !== at || span.kind !== shape.documents) return null;
    const written = source.slice(span.start, span.end);
    // Lisp's `(defun name () "bob")` answers its one string, and documents nothing by it.
    if (span.kind === "string") return /^\s*\)/.test(code.slice(span.end, span.end + 200)) ? null : written.replace(/^(["']{1,3}|`+)([\s\S]*)\1$/, "$2");
    // One line comment after another is one comment, up to a blank line or the first line that is code.
    let end = span.end;
    while (!written.includes("\n")) {
      tick();
      const under = spanAt(spans, next(end));
      if (under?.kind !== "comment" || under.start <= end || /\n\s*\n/.test(source.slice(end, under.start))) break;
      end = under.end;
    }
    return unmarked(source.slice(span.start, end), facts);
  };

  const pod = shape.pod ? podByName(source, spans) : null;
  const asked = new Set();
  /** The comment above a declaration, or above the annotation or the macro ahead of it where the nearer one is to a tool. */
  const over = ({ name, at, head, before }) => {
    const lead = Math.max(0, before.search(/\S/));
    const line = lineAt(starts, head + lead);
    // What stands above a line documents the first definition on it.
    if (asked.has(line)) return null;
    asked.add(line);
    const near = above(line);
    const first = lineAt(starts, at - before.length + lead);
    return near === null || first >= line || readDoc(near, name).documented ? near : (above(first) ?? near);
  };

  return (def, end) => {
    const { kind, name } = def;
    const outside = over(def);
    const within = kind === "fn" ? inside(end) : null;
    // Where a language keeps its docs in the body, a comment above is a heading or a line to a tool as often.
    const said = readDoc(shape.documents === "string" ? (within ?? outside) : (outside ?? within), name);
    const under = kind === "fn" && !said.documented ? pod?.get(name.slice(name.lastIndexOf(":") + 1)) : undefined;
    return under === undefined ? said : { doc: readDoc(under, name).doc, documented: true };
  };
}

// What closes the run a declaration stands in, though it is code: the end of its class, a directive, who may call what follows.
const ENDS_RUN = /^\s*(?:\}|#|@end\b|end\b|(?:public|protected|private)\b[\w \t]*(?::|$))/i;
// Fewer words than these over a declaration are the heading of what follows it, `Pipes` or `platform specific`, as often as a sentence.
const SAYS_SOMETHING = 3;
// utPLSQL's `--%test(...)` tells the runner what the procedure under it is.
const speaks = (doc) => doc.split(/\s+/).length >= SAYS_SOMETHING && !doc.startsWith("%");

// The licence a file opens with, inside the package it declares.
const LICENCE = /\bcopyright\b|\blicen[cs]ed under\b/i;

/**
 * The doc of each declaration in `found`, in source order, or null, read by the file's own `documents` (`docReader`).
 * A header writes one comment over several declarations, and then it is none of theirs alone, so only one with no other
 * declaration against it takes the comment it touches, and overloads of one name share it. Where a language also
 * documents a declaration `under` it, a comment that touches two of them is the one's whose side every other comment of
 * the file is on.
 */
export function declarationDocs({ source, code, starts, spans, shape, facts }, found, documents) {
  const textOf = (text, line) => (line < 1 || line > starts.length ? "" : text.slice(starts[line - 1], line < starts.length ? starts[line] - 1 : text.length));
  const isCode = (line) => /\S/.test(textOf(code, line));
  const goesOn = (line) => isCode(line) && !ENDS_RUN.test(textOf(code, line));
  const isComment = (line) => !isCode(line) && /\S/.test(textOf(source, line));

  /** The last line above the comment that ends over `line`: a comment holds blank lines of its own, so it is passed by where it starts. */
  const past = (line) => {
    let top = line - 1;
    while (isComment(top)) top = Math.min(top, lineAt(starts, spanAt(spans, starts[top - 1] + textOf(source, top).trimEnd().length - 1)?.start ?? Infinity)) - 1;
    return top;
  };
  const read = found.map((def, i) => {
    const first = lineAt(starts, Math.min(def.at, def.head + Math.max(0, def.before.search(/\S/))));
    // A licence stands over the first of them alone.
    const over = i === 0 && LICENCE.test(source.slice(starts[past(first)], starts[first - 1])) ? null : documents(def, def.past).doc;
    return { name: def.name, first, last: lineAt(starts, def.past), doc: over };
  });

  if (shape.declares.under) {
    /** The comment under a line and the line after it, or null. */
    const under = ({ last, name }) => {
      const at = starts[last] + textOf(source, last + 1).search(/\S/);
      if (!isComment(last + 1) || !shape.declares.under.test(source.slice(at, at + 4))) return null;
      let end = spanAt(spans, at).end;
      let line = lineAt(starts, end - 1);
      // Marks that comment one line each make one comment of the lines under them.
      if (facts.line?.some((mark) => source.startsWith(mark, at))) for (; isComment(line + 1); line++) end = starts[line] + textOf(source, line + 1).length;
      return { doc: readDoc(unmarked(source.slice(at, end), facts), name).doc, next: line + 1 };
    };
    const ends = new Set(read.map((d) => d.last));
    const both = read.map((d) => {
      const below = under(d);
      return { over: d.doc, below, overFree: d.doc !== null && !ends.has(past(d.first)), belowFree: below !== null && below.doc !== null && !goesOn(below.next) };
    });
    const sides = new Set(both.flatMap((d) => [...(d.overFree && d.below === null ? ["over"] : []), ...(d.belowFree && d.over === null ? ["below"] : [])]));
    for (const [i, d] of both.entries()) {
      if (d.overFree) continue;
      if (d.belowFree) read[i].doc = d.below.doc;
      else if (!sides.has("over") || sides.size > 1) read[i].doc = sides.size === 1 ? (d.below?.doc ?? null) : null;
    }
  }

  const docs = [];
  for (let i = 0; i < read.length; ) {
    let last = i;
    while (read[last + 1]?.first === read[last].last + 1) last++;
    const run = read.slice(i, last + 1);
    const said = [...new Set(run.map((d) => d.doc).filter((doc) => doc !== null))];
    const alone = said.length === 1 && speaks(said[0]) && run.every((d) => d.name === run[0].name) && !goesOn(run.at(-1).last + 1);
    for (; i <= last; i++) docs.push(alone ? said[0] : null);
  }
  return docs;
}
