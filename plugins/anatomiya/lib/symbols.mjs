/**
 * What every engine's facets say a file defines, in one shape: the index's
 * rows, read by `code-index.mjs`. A leaf, since the parser children read it.
 *
 * A symbol is `[name, kind, line, container, params, doc]`. `kind` is one of
 * `SYMBOL_KINDS`, `container` the class, module or type a method sits in or null,
 * `params` the parameter list as written, and `doc` the first sentence of the
 * comment or docstring that documents it. The text pieces are read off the
 * source by line, the same way in every language.
 */

/** What a definition can be: `module` is Ruby's, and `const` is Go's and Rust's constants and statics. */
export const SYMBOL_KINDS = Object.freeze(["fn", "method", "class", "module", "type", "const"]);

// Long enough for a signature a reader decides on, short enough that a hit stays one line. A doc runs on to 100, since
// `find` searches what is kept of it (H60).
export const PARAMS_MOST = 80;
export const DOC_MOST = 100;

/**
 * The JavaScript calls that make no function of the one they are handed, as a pattern: its callback reads a list, checks
 * a value, stands in for a function in a test or starts something. `files.filter((f) => ...)`, `z.custom((v) => ...)`,
 * `vi.fn(() => ...)` and `createServer((req, res) => ...)` are values, where `forwardRef((props, ref) => ...)` is a function.
 */
export const GIVES_A_VALUE = [
  "map|flatMap|filter|reduce|reduceRight|find|findIndex|findLast|some|every|sort|toSorted|sortBy|forEach|from|fromEntries|mapValues|mapKeys|groupBy|keyBy|replace|replaceAll|then|catch|finally",
  "refine|superRefine|test|transform|preprocess|custom",
  "fn|spy|stub|hoisted",
  String.raw`on|use|listen|subscribe|setTimeout|setInterval|createServer|createContext|computed|derived|effect|(?:use|inject|setup)[A-Z]\w*`,
].join("|");

/** The offset each line starts at, so a line is found for an offset without a scan from the top. */
export function lineStarts(source) {
  const starts = [0];
  for (let at = source.indexOf("\n"); at !== -1; at = source.indexOf("\n", at + 1)) starts.push(at + 1);
  return starts;
}

/** The 1-based line holding an offset. */
export function lineAt(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const cut = (text, most) => (text.length > most ? `${text.slice(0, most - 3).trimEnd()}...` : text);

/** A parameter list on one line, capped, or null where it is empty. */
export function paramsText(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  return text === "" ? null : cut(text, PARAMS_MOST);
}

// An annotation, a decorator or an attribute stands between a declaration and its doc comment.
const ATTRIBUTE = /^\s*(?:@|#\[|#!\[|\[)/;
const COMMENT = /^\s*(?:\/\/|\/\*|\*)/;
const INNER = /^\s*(?:\/\/!|\/\*!)/;
// Only where `#` opens a comment: elsewhere it is a private field, a directive or an attribute.
const HASH_COMMENT = /^\s*#(?![[!])/;

/**
 * The comment lines that end right above `line`, past any attribute between,
 * joined as written; null where the line above is blank or code. `hash` says
 * the language comments with `#`.
 */
export function commentAbove(source, starts, line, hash = false) {
  const lines = [];
  for (let at = line - 1; at >= 1; at--) {
    const text = source.slice(starts[at - 1], at < starts.length ? starts[at] - 1 : source.length).replace(/\r$/, "");
    // `//!` and `/*!` document the module they open, or keep a license: never the item below.
    if (INNER.test(text)) break;
    if (COMMENT.test(text) || (hash && HASH_COMMENT.test(text))) lines.unshift(text);
    else if (ATTRIBUTE.test(text) && lines.length === 0) continue;
    else break;
  }
  return lines.length ? lines.join("\n") : null;
}

// A comment some tool reads. A name that is also a word opens a sentence as well, `Shellcheck every script`, so
// it counts only with what the tool is told after it.
const TO_TOOL = new RegExp(
  `^(?:${[
    String.raw`shellcheck (?:disable|enable|source|source-path|shell|external-sources|extended-analysis)=`,
    String.raw`clang-format (?:on|off)\b|hlint:? (?:ignore|error|warn|suggest)\b`,
    String.raw`(?:cspell|spell-?checker): ?(?:disable|enable|ignore|words?|locale)`,
    String.raw`swiftlint:|swiftformat:|swift-format-ignore|luacheck:|stylua:|credo:|scala(?:fmt|fix|style):|cppcheck-suppress|solhint-`,
    String.raw`eslint|@ts-|@(?:no)?flow\b|@format\b|@jsx\b|rubocop:|prettier-ignore|noqa|type: ?ignore|pylint:|nolint|go:`,
    String.raw`istanbul |c8 |LCOV_|GCOVR?_|coveralls-ignore`,
    String.raw`region\b|endregion\b|#region|#endregion|=begin\b|=end\b|<\/?summary>$`,
    // An editor, and the language itself: PowerShell's `#Requires -Version 7`, a Dockerfile's `# syntax=`.
    String.raw`-\*-|vim?:|ex: ?(?:set? |\w+=)|(?:en)?coding[:=] ?(?:utf|us-ascii|ascii|latin|iso-|cp\d|euc|gb|windows-)`,
    String.raw`frozen_string_literal|swift-tools-version|requires[ \t]+-\w|(?:syntax|escape|check)=`,
  ].join("|")})`,
  "i",
);
// Two that are written in one case only, and in another are prose: `Mark: moves the cursor`.
const MARKS = /^(?:MARK|ignore(?:_for_file)?):/;

/** Whether a line of a comment, its own marks taken off, is written to a tool, which documents nothing. */
export const toATool = (text) => TO_TOOL.test(text) || MARKS.test(text);

/** The first sentence a comment or docstring carries, without its markers or tags, capped; null where it says nothing. */
export function docLine(raw) {
  if (typeof raw !== "string") return null;
  const words = [];
  // A docstring's quotes and its prefix, as `"doc"`, `R"""doc"""` or `u'''doc'''` write them.
  const unquoted = raw.trim().replace(/^[rRuUbBfF]{0,2}("""|'''|"|')([\s\S]*?)\1$/, "$2");
  for (const line of unquoted.split("\n")) {
    let text = line
      .trim()
      .replace(/^(?:\/\*\*|\/\*!?|\*\/|\/\/[/!]?|#+|\*|"""|'''|r""")\s?/, "")
      .replace(/(?:\*\/|"""|''')$/, "")
      .replace(/<\/?(?:summary|remarks|para)>/g, "")
      .trim();
    if (text.startsWith("*")) text = text.slice(1).trim();
    if (text === "" || toATool(text)) {
      if (words.length) break;
      continue;
    }
    // A tag block (`@param`, `:param x:`, `# Arguments`) starts where the summary ended. A role is a word of it that
    // the line happens to open with: ":class:`Response` object".
    if (/^(?:@\w|:(?!(?:[\w+-]+:)+`)\w+[ :]|Args:|Arguments|Returns?:|Parameters)/.test(text)) break;
    words.push(text);
    if (/[.!?]$/.test(text)) break;
  }
  const joined = words.join(" ");
  const sentence = /^(.+?[.!?])(?:\s|$)/.exec(joined)?.[1] ?? joined;
  return sentence === "" ? null : cut(sentence, DOC_MOST);
}

/** One symbol, with the absent parts as null. */
export const symbol = (name, kind, line, container = null, params = null, doc = null) => [name, kind, line, container, params, doc];

/** What a name with its owners is told by: of more than four parts the first, which says whose it is, and the last three. */
export const endsOf = (parts) => (parts.length > 4 ? [parts[0], ...parts.slice(-3)] : parts);

/** The same as one word. */
export const wordOf = (parts) => endsOf(parts).join(".");
