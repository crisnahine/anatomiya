/**
 * A source with its comments and the insides of its strings blanked, for a
 * language no parser here reads.
 *
 * Everything the lexical engine says is read off this copy, so a word in a
 * comment or a string defines nothing and calls nothing. Blanked with spaces
 * and never removed: every offset and every line of the copy is the file's own,
 * which is what lets a definition found in it be quoted from the source.
 *
 * What opens a comment or a string is the language's declared facts
 * (`lexical-languages.json`). Where they fall short of the language, a quote
 * nothing closes is read as an ordinary character: one stray quote costs its
 * own character, where a string run on to the next quote would invert
 * everything below it.
 */

import { blank } from "./blank.mjs";
import { escapeRe } from "./paths.mjs";

const WORD = /^\w/;
const WORD_END = /\w$/;
// A mark written in letters, `REM`, `end rem` or `#cs`, which is read in any case.
const WORDED = /^#?[a-z][a-z -]*$/i;

// `'x'` is one character in most languages that quote strings with `"` alone, and it may hold that very quote.
const CHARACTER = /'(?:\\[^\n]{1,10}?|[^\\'\n])'/y;
// `<<EOT`, `<<\EOT`, `<<End-Of-Usage`, or any text at all between quotes.
const HEREDOC = /<{2,3}([-~]?)[ \t]*(?:(["'])([^"'\n]+)\2|\\?([A-Za-z_]\w*(?:-\w+)*))/y;
// Elixir's `~r"..."`: a sigil's letters and the mark its text runs to.
const SIGIL = /~(?:[a-z]|[A-Z]+)("""|'''|[/|"'([{<])/y;
const SIGIL_CLOSE = { "(": ")", "[": "]", "{": "}", "<": ">" };
// What an expression starts after, so a `/` there opens a pattern and divides nothing.
const EXPECTS = /(?:^|[(,=:[!&|?{};~<>+*%^]|\b(?:return|and|or|not|if|unless|when|in|match|case|while|until|then|else|is|isnt))[ \t]*$/;
// One bracket nothing closes may stand after the closed ones: each read both ways, a line of them took twice as long per bracket.
// A class is a few characters, and one looked for to the end of its line was looked for again from every `/`.
const SLASHED = /\/(?![/*\s])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.){0,400}\])*(?:\[(?:[^\]/\\\n]|\\.)*)?\//y;
const LONG_BRACKET = /\[(=*)\[/y;
// Perl's documentation, which runs from a line opening with `=word` to `=cut`.
const POD = /^=[a-zA-Z]\w*[^\n]*$/my;

// The word a string's writer closes it by, between its two opening marks: `R"sql(`, `{html|`.
const TAG = String.raw`[^\s()[\]{}<>\\"|]{0,16}`;
// Past this many marks a file never closes, it is written in none of them, and each was looked for to its end.
const UNCLOSED_MOST = 64;

const COMPILED = new WeakMap();

const keyOf = (mark) => (WORDED.test(mark) ? mark.toLowerCase() : mark);

/** A mark as a pattern: `REM` and `dnl` are comments as whole words only, unless the language says where one counts. */
function spellingOf(mark, placed = false) {
  if (!WORDED.test(mark)) return `${!placed && WORD.test(mark) ? "(?<!\\w)" : ""}${escapeRe(mark)}${!placed && WORD_END.test(mark) ? "(?!\\w)" : ""}`;
  const letters = [...mark].map((c) => (c === " " ? "[ \\t]+" : /[a-z]/i.test(c) ? `[${c.toUpperCase()}${c.toLowerCase()}]` : c)).join("");
  return placed ? letters : `(?<!\\w)${letters}(?!\\w)`;
}

/** A block comment's mark: one sign repeated is that many of it, since a longer row of them rules a page off. */
const blockSpelling = (mark, placed) => (/^(.)\1+$/.test(mark) ? `(?<!${escapeRe(mark[0])})${escapeRe(mark)}(?!${escapeRe(mark[0])})` : spellingOf(mark, placed));

/** One language's facts as the pattern that finds the next opener, and what each opener opens. */
function compile(facts) {
  const held = COMPILED.get(facts);
  if (held) return held;
  const openers = new Map();
  const spelled = new Map();
  const put = (mark, opener, spelling = spellingOf) => {
    const key = keyOf(mark);
    const where = facts.where?.[mark];
    // A mark two lists name is a comment where one may open, and the string elsewhere: Vim script's `"`.
    const otherwise = openers.has(key) ? { ...openers.get(key), where: null } : undefined;
    openers.set(key, { ...opener, where: where === undefined ? null : new RegExp(where, "my"), otherwise });
    spelled.set(key, spelling(mark, where !== undefined));
  };
  const text = (open) => ({ holes: facts.interpolation?.[open], notEnd: facts.notEnd?.[open] === undefined ? null : new RegExp(facts.notEnd[open], "y") });
  for (const [open, close] of facts.strings ?? []) put(open, { kind: "string", close, raw: false, ...text(open) });
  for (const [open, close] of facts.rawStrings ?? []) put(open, { kind: "string", close, raw: true, ...text(open) });
  const blocks = new Map();
  // Inside a comment a mark counts where it does outside one: F#'s `(*)` neither opens nor closes there.
  const within = (mark) => `${facts.where?.[mark] ?? ""}${blockSpelling(mark)}`;
  for (const [open, close] of facts.block ?? []) blocks.set(open, [...(blocks.get(open) ?? []), within(close)]);
  for (const [open, closes] of blocks) {
    const nests = facts.nested === true || facts.nested?.includes(open) === true;
    put(open, { kind: "block", marks: new RegExp(`(${closes.join("|")})${nests ? `|${within(open)}` : ""}`, "g") }, blockSpelling);
  }
  for (const open of facts.line ?? []) put(open, { kind: "line" });
  const quotesCharacters = !openers.has("'");
  const next = [...spelled].sort(([a], [b]) => b.length - a.length).map(([, spelling]) => spelling);
  if (quotesCharacters) next.push("'");
  // `<<<"$x"` is a here-string in shell, and opens no heredoc at its second sign.
  if (facts.heredoc) next.push(`(?<!<)${facts.heredoc}(?=[-~]?[ \\t]*(?:["'][^"'\\n]+["']|\\\\?[A-Za-z_]))`);
  if (facts.longBrackets) next.unshift("\\[=*\\[");
  if (facts.pod) next.push("^=(?=[a-zA-Z])");
  if (facts.sigils) next.unshift("~(?=(?:[a-z]|[A-Z]+)[/|\"'(\\[{<])");
  if (facts.slashes) next.push("/");
  if (facts.ends) next.unshift(`^(?:${facts.ends.map(escapeRe).join("|")})(?=[ \\t]*$)`);
  const tagged = new Map();
  // OCaml may name an extension ahead of the word: `{%sql x|`.
  for (const [open, before, after, close, led = ""] of facts.tagged ?? []) {
    tagged.set(open, { tag: new RegExp(`${escapeRe(open)}${led}(${TAG})${escapeRe(before)}`, "y"), after, close });
    next.unshift(`${WORD.test(open) ? "(?<!\\w)" : ""}${escapeRe(open)}(?=${led}${TAG}${escapeRe(before)})`);
  }
  // `q'[it's]'`: whatever stands behind the mark closes the text, with the mark's own quote behind it.
  for (const open of facts.delimited ?? []) {
    tagged.set(open, { tag: new RegExp(`${escapeRe(open)}(\\S)`, "y"), after: "", close: open.at(-1) });
    next.unshift(`(?<!\\w)${escapeRe(open)}(?=\\S)`);
  }
  const compiled = { openers, tagged, next: next.length ? new RegExp(next.join("|"), "gm") : null };
  COMPILED.set(facts, compiled);
  return compiled;
}

/**
 * A source with each carriage return that stands alone as a line feed, every offset its own. A pattern's `^` takes one
 * for the end of a line and its `[^\n]*` does not, so in a file of them a rule read on to the end from every line.
 */
const lined = (source) => source.replace(/\r(?!\n)/g, "\n");

/** The same as what a file says of itself is read off it: past a byte order mark, its first line starts as any other does. */
export const headed = (source) => lined(source).replace(/^\uFEFF/, "\n");

/** Where `mark` is next written at or after `from`, looked for once however many ask from before it. */
function nextOf(source, mark, from, held) {
  const last = held.get(mark);
  if (last !== undefined && last.asked <= from && from <= last.at) return last.at;
  const at = source.indexOf(mark, from);
  held.set(mark, { asked: from, at: at === -1 ? Infinity : at });
  return held.get(mark).at;
}

const NOTHING = Object.freeze({ end: -1, holes: Object.freeze([]) });
// What was read for a mark nothing closed, in all. A file built of them is read again from each, and past
// UNCLOSED_MOST times its length its strings and the code in them are looked for no more.
const VAIN = Symbol("read in vain");
const inVain = (held, read) => held.set(VAIN, (held.get(VAIN) ?? 0) + read);
const isSpent = (source, held) => (held.get(VAIN) ?? 0) > UNCLOSED_MOST * source.length;
const BRACKET_OF = { "(": ")", "{": "}", "[": "]" };

/** Whether the line ending at `eol` ends in an escape, so a string of one line goes on to the next. */
const continued = (source, eol, escape) => escape !== null && source.startsWith(escape, eol - (source[eol - 1] === "\r" ? 2 : 1));

/**
 * Where a string opened before `from` closes, past its closing mark, or -1, and the code it holds as
 * `[from, to]` pairs: `"$(trim "$x")"` closes at its last quote, not at the one before `$x`. A string of one
 * line ends with it.
 */
function closeOf(source, from, { close, raw, holes: written, notEnd = null }, facts, multiline, held, depth = 0, until = source.length) {
  // A longer mark (`"""`) is there to hold line breaks; a single quote holds them where the language says so.
  const runsOn = multiline || close.length > 1;
  const escape = raw ? null : (facts.escape ?? "\\");
  // No closing mark ahead, or none on this line: each opener was read to the end of one or the other to learn that.
  if (depth === 0) {
    if (isSpent(source, held)) return NOTHING;
    const closes = nextOf(source, close, from, held);
    const eol = nextOf(source, "\n", from, held);
    if (closes === Infinity || (!runsOn && closes > eol && !continued(source, eol, escape))) return NOTHING;
  }
  const holes = [];
  let i = from;
  for (; i < until; i++) {
    const c = source[i];
    if (c === "\n" && !runsOn && close !== "\n") break;
    const hole = depth > 8 ? undefined : written?.find((open) => source.startsWith(open, i));
    const to = hole === undefined ? -1 : holeEnd(source, i + hole.length, hole.at(-1), facts, held, depth + 1);
    if (to !== -1) {
      holes.push([i + hole.length, to]);
      i = to;
    } else if (c === escape) i += source.startsWith("\r\n", i + 1) ? 2 : 1;
    else if (c === close[0] && source.startsWith(close, i)) {
      if (notEnd !== null) notEnd.lastIndex = i;
      if (notEnd === null || !notEnd.test(source)) return { end: i + close.length, holes };
      i = notEnd.lastIndex - 1;
    }
  }
  inVain(held, i - from);
  return { end: -1, holes };
}

// The most code read inside one string before its bracket is taken for text.
const HOLE_MOST = 4000;

/**
 * The offset of the bracket closing the code opened before `from`, each string in it skipped whole, or -1.
 * `held` keeps each answer by where it was asked: strings opened in code opened in strings are asked of the same
 * offsets from every level above them, and a file of nothing else never ended.
 */
function holeEnd(source, from, bracket, facts, held, depth) {
  if (!held.has(from)) held.set(from, isSpent(source, held) ? -1 : readHole(source, from, bracket, facts, held, depth));
  return held.get(from);
}

function readHole(source, from, bracket, facts, held, depth) {
  const { openers } = compile(facts);
  const hash = openers.get("#");
  const until = Math.min(source.length, from + HOLE_MOST);
  // A mark nothing closes from here on is closed by nothing further on either, and each was looked for again.
  const unclosed = new Set();
  let level = 1;
  for (let i = from; i < until; i++) {
    const c = source[i];
    if (c === (facts.escape ?? "\\")) i++;
    else if (c === bracket) level++;
    else if (c === BRACKET_OF[bracket] && --level === 0) return i;
    else if (c === '"' || c === "'" || c === "`") {
      const longer = source[i + 1] === c && [c.repeat(3), c.repeat(2)].find((run) => openers.has(run) && source.startsWith(run, i));
      const mark = longer || c;
      const opened = openers.get(mark);
      if (unclosed.has(mark) || opened?.kind !== "string" || (opened.where !== null && !opens(source, i, mark, opened, facts))) continue;
      const { end } = closeOf(source, i + mark.length, opened, facts, true, held, depth, until);
      if (end !== -1) i = end - 1;
      else unclosed.add(mark);
      // A script written inside a `$(` has comments of its own, and an apostrophe in one opens nothing.
    } else if (c === "#" && hash?.kind === "line" && opens(source, i, c, hash, facts)) i = lineEnd(source, i);
  }
  inVain(held, until - from);
  return -1;
}

/** Where a block comment opened before `from` closes, one inside it counted where the language nests them; the end where nothing closes it. */
function blockEnd(source, from, marks) {
  marks.lastIndex = from;
  for (let depth = 1, m; (m = marks.exec(source)) !== null; ) {
    depth += m[1] === undefined ? 1 : -1;
    if (depth === 0) return marks.lastIndex;
  }
  return source.length;
}

const lineEnd = (source, from) => {
  const at = source.indexOf("\n", from);
  return at === -1 ? source.length : at;
};

// The longest run of escapes counted ahead of a mark: Zig's own mark is two of them, and a file of nothing else was
// counted from its top at each.
const ESCAPES_MOST = 200;

/** Whether an escape stands ahead of `at` that no other escapes: the quote in shell's `C:\\"a"` opens a string. */
function isEscaped(source, at, escape) {
  let from = at;
  while (source[from - 1] === escape && at - from < ESCAPES_MOST) from--;
  return (at - from) % 2 === 1;
}

/** Whether a mark found at `at` is written as a character: `?"` is one in Elixir, `$"` and `$%` in Erlang. */
const isCharacter = (source, at, facts) => facts.characterMark !== undefined && source[at - 1] === facts.characterMark && !/[\w)\]]/.test(source[at - 2] ?? "");

/**
 * Whether a quote found at `at` opens a string. `\\"` is a character in Clojure and an escaped quote everywhere else,
 * and the quotes in `1'000'000` part a number's digits.
 */
const opensString = (source, at, open, facts) =>
  !isEscaped(source, at, facts.escape ?? "\\") &&
  !isCharacter(source, at, facts) &&
  !(open === "'" && /[\da-fA-F]/.test(source[at - 1] ?? "") && /[\da-fA-F]/.test(source[at + 1] ?? "") && /(?<![\w'])\d[\w']*$/.test(source.slice(Math.max(0, at - 40), at)));

/** Whether a marker found at `at` opens a comment, where its language names no place of its own for one. */
function opensComment(source, at, open, facts) {
  const before = source[at - 1] ?? "";
  if (isEscaped(source, at, facts.escape ?? "\\") || isCharacter(source, at, facts)) return false;
  // `-->` and `|--` are operators a Haskell file may define; dashes alone are a comment.
  if (facts.operatorDashes && open === "--") return !/[!#$%&*+./<=>?@\\^|~:]/.test(before) && !/^-+[!#$%&*+./<=>?@\\^|~:]/.test(source.slice(at, at + 40));
  return true;
}

/** Whether a mark found at `at` opens what it stands for: where its language says it counts, or by the rules most share. */
function opens(source, at, open, { kind, where }, facts) {
  if (where === null) return kind === "string" ? opensString(source, at, open, facts) : opensComment(source, at, open, facts);
  where.lastIndex = at;
  return where.test(source);
}

/** Each line by its text with the space around it off, all of them and those no space leads: where each starts and ends, and the first not yet passed. */
function linesByText(source) {
  const byText = new Map();
  let start = 0;
  for (const line of source.split("\n")) {
    const text = line.trim();
    if (!byText.has(text)) byText.set(text, { any: { at: [], next: 0 }, margin: { at: [], next: 0 } });
    const placed = { start, end: start + line.length };
    byText.get(text).any.at.push(placed);
    if (!/^[ \t]/.test(line)) byText.get(text).margin.at.push(placed);
    start += line.length + 1;
  }
  return byText;
}

/**
 * A call that throws once `deadline`, on `performance.now()`'s clock, is past: the end-of-turn hook reads files in its
 * own process, and shares one second among them. It reads the clock once in 256 calls, or at once where `now` is true.
 */
export function clockOf(deadline = Infinity) {
  let left = 256;
  return (now = false) => {
    if (!now && --left > 0) return;
    left = 256;
    if (performance.now() > deadline) throw new Error("past the deadline");
  };
}

/**
 * `{ code, spans }`: the source blanked, and each comment and string it held as
 * `{ kind, start, end }`, `kind` being `comment` or `string`. A string keeps its
 * marks in `code`, so what reads it can tell a literal from nothing at all.
 */
export function mask(written, facts, tick = clockOf()) {
  const source = lined(written);
  const { openers, tagged, next } = compile(facts);
  const spans = [];
  if (next === null) return { code: source, spans };
  const parts = [];
  const held = new Map();
  let kept = 0;
  // Bodies of heredocs opened on the line being read, which start on the line after it.
  let waiting = [];

  const cut = (kind, start, end, keepFrom = 0, keepTo = 0, holes = []) => {
    parts.push(source.slice(kept, start + keepFrom));
    let from = start + keepFrom;
    // The code a string holds is code: `"$(trim "$x")"` calls `trim`.
    for (const [open, close] of holes) {
      parts.push(blank(source.slice(from, open)), mask(source.slice(open, close), facts, tick).code);
      from = close;
    }
    parts.push(blank(source.slice(from, end - keepTo)), source.slice(end - keepTo, end));
    kept = end;
    spans.push({ kind, start, end });
  };

  // Each asked once of the whole file: a heredoc or a mark nothing closes was looked for to the end every time.
  let lines = null;
  const unclosed = new Set();
  const untried = (mark) => !unclosed.has(mark) && unclosed.size < UNCLOSED_MOST;
  /** The offset past the next `mark`, or -1. */
  const past = (mark, from) => {
    const at = untried(mark) ? source.indexOf(mark, from) : -1;
    if (at === -1) unclosed.add(mark);
    return at === -1 ? -1 : at + mark.length;
  };
  let at = 0;
  while (at <= source.length) {
    tick();
    next.lastIndex = at;
    const m = next.exec(source);
    const found = m === null ? source.length : m.index;
    if (waiting.length) {
      const eol = Math.min(nextOf(source, "\n", at, held), source.length);
      if (found >= eol) {
        // Each body in the order it was opened; one never closed was a shift operator.
        let from = eol + 1;
        for (const { word, indented } of waiting) {
          lines ??= linesByText(source);
          const same = lines.get(word)?.[indented ? "any" : "margin"];
          // `from` only moves on, so a line behind it is behind every later heredoc too.
          while (same !== undefined && same.at[same.next]?.start < from) same.next++;
          const closed = same?.at[same.next];
          if (closed === undefined) continue;
          if (closed.start > from) cut("string", from, closed.start);
          from = closed.end;
        }
        waiting = [];
        at = Math.max(eol + 1, from);
        continue;
      }
    }
    if (m === null) break;
    const open = m[0];
    const from = found + open.length;

    if (facts.ends?.includes(open)) {
      // Perl reads nothing past `__END__`: what follows is data, or another file's text.
      cut("comment", found, source.length);
      break;
    }
    if (facts.longBrackets && open[0] === "[") {
      const close = `]${open.slice(1, -1)}]`;
      const end = past(close, from);
      at = end === -1 ? from : end;
      if (end !== -1) cut("string", found, end, open.length, close.length);
      continue;
    }
    if (tagged.has(open)) {
      const { tag, after, close } = tagged.get(open);
      tag.lastIndex = found;
      const [head, word] = tag.exec(source);
      const end = past(after + (SIGIL_CLOSE[word] ?? word) + close, found + head.length);
      at = end === -1 ? from : end;
      // Its word left in the copy would read as a name, and `sql(` as a call.
      if (end !== -1) cut("string", found, end, open.length, close.length);
      continue;
    }
    if (facts.heredoc === open) {
      HEREDOC.lastIndex = found;
      const doc = HEREDOC.exec(source);
      // `1 <<x` looks the same, and is told apart above: no later line holds its word.
      if (doc) waiting.push({ word: (doc[3] ?? doc[4]).trim(), indented: doc[1] !== "" || facts.heredocIndented === true });
      at = doc ? found + doc[0].length : from;
      continue;
    }
    if (facts.pod && open === "=") {
      POD.lastIndex = found;
      const end = POD.test(source) ? /^=cut\b[^\n]*$/m.exec(source.slice(from)) : null;
      at = end === null ? source.length : from + end.index + end[0].length;
      cut("comment", found, at);
      continue;
    }

    if (facts.sigils && open === "~") {
      SIGIL.lastIndex = found;
      const mark = SIGIL.exec(source);
      const start = found + mark[0].length - mark[1].length;
      const closing = SIGIL_CLOSE[mark[1]] ?? mark[1];
      const { end, holes } = untried(closing) ? closeOf(source, found + mark[0].length, { close: closing, raw: false, holes: /[a-z]/.test(source[found + 1]) ? ["#{"] : undefined }, facts, true, held) : NOTHING;
      at = end === -1 ? found + mark[0].length : end;
      // From its mark on, as any other string: the letters ahead of it are code.
      if (end !== -1) cut("string", start, end, mark[1].length, closing.length, holes);
      else unclosed.add(closing);
      continue;
    }
    if (facts.slashes && open === "/") {
      SLASHED.lastIndex = found;
      const lead = source.slice(Math.max(0, found - 40), found).split("\n").at(-1);
      // `s.replace /"/g, ''` calls with no brackets, and a `/` with a space ahead of it and none behind divides nothing.
      const bare = facts.slashes === "bare" && source[from] !== "=" && /[\w$)\]][ \t]+$/.test(lead);
      const pattern = bare || EXPECTS.test(lead) ? SLASHED.exec(source) : null;
      at = pattern === null ? from : found + pattern[0].length;
      if (pattern !== null) cut("string", found, at, 1, 1);
      continue;
    }

    let opened = openers.get(keyOf(open));
    if (opened === undefined) {
      // A lone `'`: a character where one closes right after, else a prime, a label or an apostrophe.
      CHARACTER.lastIndex = found;
      const character = /\w/.test(source[found - 1] ?? "") ? null : CHARACTER.exec(source);
      at = character === null ? from : found + character[0].length;
      if (character !== null) cut("string", found, at, 1, 1);
      continue;
    }
    while (opened !== undefined && !opens(source, found, open, opened, facts)) opened = opened.otherwise;
    if (opened === undefined) {
      // Of `\$'`, the backslash took the dollar and the quote opens a string of its own.
      at = open.length > 1 && open[0] === "$" ? found + 1 : from;
      continue;
    }
    if (opened.kind === "string") {
      const { end, holes } = opened.notEnd === null || untried(open) ? closeOf(source, from, opened, facts, facts.multiline?.includes(open) === true, held) : NOTHING;
      at = end === -1 ? from : end;
      if (end !== -1) cut("string", found, end, open.length, opened.close.length, holes);
      else if (opened.notEnd !== null) unclosed.add(open);
      continue;
    }
    if (opened.kind === "line") {
      // Lua's `--[[` is a block written with the line marker, closed by the bracket of its own level.
      const long = facts.longBrackets && source[from] === "[" ? ((LONG_BRACKET.lastIndex = from), LONG_BRACKET.exec(source)) : null;
      const end = long ? source.indexOf(`]${long[1]}]`, from) : -1;
      at = long ? (end === -1 ? source.length : end + long[1].length + 2) : lineEnd(source, from);
    } else at = blockEnd(source, from, opened.marks);
    cut("comment", found, at);
  }
  parts.push(source.slice(kept));
  return { code: parts.join(""), spans };
}
