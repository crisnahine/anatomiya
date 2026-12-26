/**
 * The end-of-turn reuse check: which of the lines a session added may define
 * something callable, and the reason that asks for them to be checked against
 * what the repository already has (A91).
 *
 * Its shape, one subagent handed the diff, is the one that passed 24 of 24 hard
 * cases where every wording the model answered inline passed 9 or 10 of 12
 * (`docs/research/one-line-that-finds-the-existing-function.md`). What it asks
 * of a function that does part of the job or falls short came from the misses of
 * the reuse tasks (A123); the repository's own before a package's, and the
 * search a session with no subagent tool runs itself, were never measured apart.
 */
import { fileURLToPath } from "node:url";

import { printableOnly, reasonPath } from "./encode.mjs";
import { findSymbols, formatHit, queryWords, RANKING, withoutTags } from "./find.mjs";
import { callableIn, INERT_ENGINES, inertLinesOf, REUSE_PARSE_MS } from "./inert.mjs";
import { assertKeyed, embeddedIn, engineOf, familyOf, hostedBy, idSet, language, reachesOf } from "./langs.mjs";
import { LINE_READ, NAME_MOST } from "./limits.mjs";
import { FIND_TOOL } from "./rules.mjs";
import { blankOutside, scriptBlocks } from "./script-blocks.mjs";
import { GIVES_A_VALUE } from "./symbols.mjs";
import { markupCodeLines, templateInertLines, templateOf } from "./templates.mjs";
import { lineCount } from "./session-change.mjs";

/** What an ask or a record carries, so a later stop can tell which files it covered. */
export const REUSE_MARK = "anatomiya reuse check";

/** What the ask opens with, which is how a later stop knows a block held it. */
export const REUSE_OPENING = "Before you finish, give one subagent this change's diff";

// The reason points at the change and the subagent reads the diff itself, so a
// long list buys nothing but tokens on every block.
const LISTED_MOST = 20;

/** How many marks one tag carries: enough for any turn a person would call one change, and a bound on the tag. */
export const MARKED_MOST = 200;

// What these name is a command a person runs from one file, `build` or `lint`, and no code calls it.
const TASK_FILES = idSet("TASK_FILES", ["makefile", "just"]);

/**
 * The code a component file holds: the lines its script blocks cover and the
 * markup lines whose expression computes inline (`markupCodeLines`), and which
 * of all its lines define nothing callable. No lines where a script never ends.
 *
 * Each block is read with the file blanked around it, since markup that opens
 * a comment would carry it into the script below.
 */
async function componentScript(engine, lang, source, kind, deadline) {
  const { blocks, unterminated } = scriptBlocks(source, kind);
  if (unterminated) return { spans: [], inert: [] };
  const lineAt = (offset) => source.slice(0, offset).split("\n").length;
  const spans = blocks.flatMap((b) => {
    const body = source.slice(b.start, b.end);
    if (body.trim() === "") return [];
    return [{ from: lineAt(b.end - body.trimStart().length), to: lineAt(b.start + body.trimEnd().length) }];
  });
  const views = await Promise.all(blocks.map((b) => inertLinesOf({ engine, lang, source: blankOutside(source, b.start, b.end), deadline })));
  const markup = markupCodeLines(kind, source, deadline);
  const inert = markup.map((asks, i) => !asks && views.every((view) => view[i] !== false));
  const computed = markup.flatMap((asks, i) => (asks ? [{ from: i + 1, to: i + 1 }] : []));
  return { spans: [...spans, ...computed], inert };
}

/** The parts of `hunks` that `spans` cover, one hunk per run of lines however many spans meet in it. */
function clipped(hunks, spans) {
  const parts = hunks
    .flatMap((h) => spans.flatMap((s) => (h.from > s.to || h.to < s.from ? [] : [{ ...h, from: Math.max(h.from, s.from), to: Math.min(h.to, s.to) }])))
    .sort((a, b) => a.from - b.from);
  const runs = [];
  for (const part of parts) {
    const last = runs.at(-1);
    if (last !== undefined && part.from <= last.to + 1) last.to = Math.max(last.to, part.to);
    else runs.push({ ...part });
  }
  return runs;
}

// Repository text inside the reason, held in a quote it cannot close. A backtick can stand inside a tag, so the tag is
// looked for once those are out.
const quoted = (text) => `\`${withoutTags(text.replaceAll("`", ""))}\``;
const listed = (hit) => quoted(formatHit({ ...hit, rel: reasonPath(hit.rel) }));

const tag = (files) => `(${REUSE_MARK} ${files.slice(0, MARKED_MOST).map((f) => f.mark).join(" ")})`;

// The bin this hook runs from, which is the copy whose `find` reads the index this scan's build wrote.
const BIN = fileURLToPath(new URL("../bin/anatomiya.mjs", import.meta.url));
// A UNC path's leading `\\` is one backslash to a shell, so it is not.
const QUOTABLE = /^(?!\\\\)[\w ./@+:\\-]+$/;

/** Whether a shell reads a path inside double quotes back as itself. */
export const quotable = (path) => QUOTABLE.test(path);

/**
 * The command that asks this checkout's code index, or null where there is no
 * index `find` can read and answer from (`usable` is `usableIndex`'s answer) or
 * the path to the bin could not be quoted safely.
 */
export function finderFor(usable) {
  // An index of no definitions, a repository in no language it lists, would answer every search with nothing.
  if (!quotable(BIN) || usable === null || usable.count === 0) return null;
  // One single-quoted argument, so a shell globs none of the words: `local_url?` is a pattern to zsh.
  return `node "${BIN}" find '<words>'`;
}

/**
 * The measured wording, with the lines these files added and the tag that covers them.
 * Lines that name no function are not called one: a session told of `functions` in a one-line edit argued with the ask.
 * `finder` is the command that asks the code index, which takes the grep's place where there is one,
 * and `closest` what the index already lists nearest the names the change declared (`closestTo`).
 */
export function reuseReason(files, { finder = null, closest = null } = {}) {
  const lines = files.flatMap((f) => {
    return f.hunks.map((h) => `${reasonPath(f.path)}:${h.from}-${h.to}${h.created ? " (new file)" : ""}`);
  });
  const more = lines.length - LISTED_MOST;
  const list = `${lines.slice(0, LISTED_MOST).join("; ")}${more > 0 ? `; and ${more} more` : ""}`;
  return (
    `${REUSE_OPENING} and ${files.some((f) => f.names?.length) ? "these added functions" : "this added code"}: ${list}. ` +
    // Where the scan indexed the repository, the index is the search and grep is left the calls it cannot name:
    // told to do both, a subagent did both, and the turn cost more for the same hits.
    (finder === null
      ? "Have it grep shared and utility modules, files near the change, and code making the same calls, "
      : `Have it call the \`${FIND_TOOL}\` tool, or where it has none run \`${finder}\` in the repository, two or three words with no quote mark for what each added function does, at most three calls, which lists the closest functions by name, doc and path with how many files import each; have it grep only for code making the same calls, `) +
    "then name every existing function that does the same job or part of it. " +
    (closest === null ? "" : `As of the last scan, the code index lists these closest to the added ${closest.names.map((name) => quoted(printableOnly(name))).join(", ")}: ${closest.hits.map(listed).join("; ")}. `) +
    "For each added function, call the closest one it names, the repository's own before a package's, and delete the copy it replaces. Where one does part of the job, call it for that part. " +
    // A session that named the helper kept a copy where it fell short on one case (A123).
    "Where one falls short on a case this change needs, make the new code fit it, or extend it without changing what it returns to its current callers, and call it. " +
    // One sentence, which stands or falls alone: a function dictated whole is the user's to keep, and the ask would delete it.
    "Code the user wrote out word for word stays as it is: name the existing function to them and leave the choice to them. " +
    "If it names none, finish without changing anything. " +
    // After the measured wording, which is unchanged up to here but for the user's own code (A123, A124).
    // Last, so a session without the tool reads the ask whole first.
    "If this session has no subagent tool, run that search yourself.\n" +
    tag(files)
  );
}

// What an added line names when it defines something callable, by engine for the two line rules and by
// language for the tree-sitter ones: the words a search for an existing helper is asked with, never a
// judgement. A line ending in `;` is a statement, and a parenthesis holding another is a call's arguments.
const STATEMENT = /^(?!.*;\s*$)/.source;
// A C# member whose body is one expression, `int Sum(int a, int b) => a + b;`, is a definition though it ends in `;`.
const STATEMENT_OR_ARROW = /^(?!(?!.*=>).*;\s*$)/.source;
// A type as a signature writes it: generic arguments one level deep, `Map<String, List<Integer>>`, and arrays.
const TYPE = String.raw`[\w.?]+(?:<(?:[^<>]|<[^<>]*>)*>)?(?:\[\])*`;
const TYPE_PARAMS = String.raw`(?:<(?:=>|[^<>]|<[^<>]*>)*>\s*)?`;
const ANNOTATED = String.raw`(?:@\w+(?:\([^)]*\))?\s+)*`;
const ATTRIBUTED = String.raw`(?:\[[^\]]*\]\s*)*`;
const KEYWORD = String.raw`(?!(?:if|for|while|switch|catch|with|function|return|new|throw|else|case|await|yield)\b)`;
// A parameter list, which may hold one more level: a callback's type, a default that is a call.
const PARAMS = String.raw`\((?:[^()]|\([^()]*\))*\)`;
const ARROW = String.raw`${TYPE_PARAMS}${PARAMS}\s*(?::[^=]*)?=>`;
const FUNCTION_VALUE = String.raw`=\s*(?:async\s+)?(?:function\b|${ARROW}|[A-Za-z_$][\w$]*\s*=>)`;
// A binding's own type, `Handler<Event>` or `(event: Event) => void`.
const BOUND_TYPE = String.raw`(?::(?:[^=]|=>)*)?`;
const MAKES_A_VALUE = new RegExp(`^(?:${GIVES_A_VALUE})$`);
const BRACKETS = new RegExp(String.raw`([\w$]*)\s*${TYPE_PARAMS}([()])|[[\]]`, "g");
/**
 * Whether a call, read as far as the first function in it, was handed that function itself, or through calls that wrap
 * it too. `sum(xs.map((x) => x.n))` is a number, and `z.object({}).refine((v) => v.a)` what `z.object` made, as the
 * tree says of both (`functionOf` in `facets.mjs`): a session told of a function where there is none argues with the ask.
 */
function wrapsFunction(call) {
  const open = [];
  for (const [mark, name = "", paren = mark] of call.matchAll(BRACKETS)) {
    if (paren === "(") open.push(name);
    else if (paren === "[") open.push(null);
    else if (open.pop() !== undefined && open.length === 0) return false;
  }
  return open.every((name) => name !== null && !MAKES_A_VALUE.test(name));
}
// Each language's last heads a class or a type, and the others a function.
const LINE_DECLARES = {
  oxc: [
    /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[<(]/,
    new RegExp(String.raw`^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*${BOUND_TYPE}${FUNCTION_VALUE}`),
    // An accessor is a property, which nobody reuses as a helper, so `get` and `set` head no definition here.
    new RegExp(String.raw`^\s*(?:(?:public|private|protected|static|async|override)\s+)*\*?\s*${KEYWORD}([A-Za-z_$][\w$]*)\s*${TYPE_PARAMS}${PARAMS}\s*(?::\s*[^{=]+)?\{\s*$`),
    // A class field bound to one: `handleClick = () => {`.
    new RegExp(String.raw`^\s*(?:(?:public|private|protected|static|readonly)\s+)*([A-Za-z_$][\w$]*)\s*${BOUND_TYPE}${FUNCTION_VALUE}`),
    // A function an object is given, `res.json = function (body) {`; a module's whole export has no name of its own.
    new RegExp(String.raw`^\s*(?!module\.exports\s*=)[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.([A-Za-z_$][\w$]*)\s*${FUNCTION_VALUE}`),
    // A module's function made by the call it is handed to, `const Row = memo((props) => ...)`: at the margin, since a local bound to a call is a result.
    new RegExp(String.raw`^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*${BOUND_TYPE}=\s*(?!(?:await|new|require)\b)((?:[\w$]+\.)*(?!(?:${GIVES_A_VALUE})\b)[\w$]+\s*${TYPE_PARAMS}\((?:[^{}]|\{[^{}]*\})*?(?:=>|\bfunction\b))`),
    /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  ],
  prism: [/^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/, /^\s*(?:class|module)\s+([A-Z]\w*(?:::[A-Z]\w*)*)/],
};
// A Ruby module is most often the namespace around a file, which every file beside it opens too: searched first, it
// took the few places the search has from the functions in it.
const NAMESPACE = /^\s*module\s/;
const TREE_DECLARES = {
  python: [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, /^\s*class\s+([A-Za-z_]\w*)/],
  php: [
    /^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?\s*([A-Za-z_]\w*)\s*\(/,
    /^\s*(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/,
  ],
  go: [/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, /^\s*type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/],
  java: [
    new RegExp(String.raw`${STATEMENT}^\s*${ANNOTATED}(?:(?:public|private|protected|static|final|abstract|synchronized|default)\s+)*${TYPE_PARAMS}${KEYWORD}${TYPE}\s+([A-Za-z_]\w*)\s*\(`),
    new RegExp(String.raw`^\s*${ANNOTATED}(?:(?:public|private|protected|static|final|abstract|sealed|non-sealed)\s+)*(?:class|interface|record|enum)\s+([A-Za-z_]\w*)`),
  ],
  csharp: [
    new RegExp(String.raw`${STATEMENT_OR_ARROW}^\s*${ATTRIBUTED}(?:(?:public|private|protected|internal|static|async|override|virtual|abstract|sealed|partial)\s+)+${KEYWORD}${TYPE}\s+([A-Za-z_]\w*)\s*[<(]`),
    new RegExp(String.raw`^\s*${ATTRIBUTED}(?:(?:public|private|protected|internal|file|static|abstract|sealed|partial|readonly|ref)\s+)*(?:class|interface|record(?:\s+(?:struct|class))?|struct|enum)\s+([A-Za-z_]\w*)`),
  ],
  rust: [
    /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:const|async|unsafe|extern(?:\s+"[^"]*")?)\s+)*fn\s+([A-Za-z_]\w*)/,
    /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)/,
  ],
  kotlin: [
    new RegExp(String.raw`^\s*${ANNOTATED}(?:(?:public|private|protected|internal|override|open|abstract|final|suspend|inline|operator|infix|tailrec|external|actual|expect)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w<>?,. ]+\.)?([A-Za-z_]\w*)\s*\(`),
    new RegExp(String.raw`^\s*${ANNOTATED}(?:(?:public|private|protected|internal|abstract|open|data|sealed|enum|inner|value|annotation|external|actual|expect|fun)\s+)*(?:class|interface|object)\s+([A-Za-z_]\w*)`),
  ],
};

assertKeyed("TREE_DECLARES", TREE_DECLARES, hostedBy("tree-sitter"));

// Names every class or framework writes, which would search for every other class's copy of themselves.
// Held lower-case, as each language capitalises them its own way: `toString`, `ToString`.
const ANY_CLASS = new Set(["constructor", "initialize", "__init__", "init", "new", "call", "run", "main", "render", "tostring", "to_s", "equals", "hashcode", "gethashcode", "dispose", "__str__", "__repr__", "__eq__", "__hash__", "meta", "setup", "teardown", "up", "down", "change", "perform", "execute", "handle"]);

// A turn that added more than this is asked by its first names, which bounds the searches.
const NAMED_MOST = 8;

// How far down one JavaScript head is followed.
const HEAD_LINES = 40;
// What a line leaves open for the next: a parenthesis, or a type's `<`, told from a comparison by the space after it.
const opened = (text) => (text.match(/\(|<(?![\s=])|<$/g)?.length ?? 0) - (text.match(/\)|(?<![\s=])>|^\s*>/g)?.length ?? 0);
const BINDS = /^(?:export\s+)?(?:const|let|var)\s/;

/**
 * The line at `at` with those after it down to where its head closes, since a formatter gives each parameter of a long
 * one its own line. One that never closes heads no definition, a test's `it("...", () => {`, but for a module's own
 * binding, whose function a call may hold to its end. `counted` keeps what each line opens, so none is counted twice.
 */
function headAt(lines, at, counted) {
  const openedAt = (n) => {
    if (!counted.has(n)) counted.set(n, opened(lines[n].trimEnd()));
    return counted.get(n);
  };
  let open = openedAt(at);
  let last = at;
  const runsOn = () => open > 0 || /[^=!<>]=\s*$/.test(lines[last]);
  while (runsOn() && last + 1 < Math.min(lines.length, at + HEAD_LINES) && lines[last + 1].length <= LINE_READ) open += openedAt(++last);
  if (last === at || (open > 0 && !BINDS.test(lines[at]))) return lines[at];
  return lines.slice(at, last + 1).map((line, i) => (i === 0 ? line.trimEnd() : line.trim())).join(" ");
}

/**
 * The names the defining lines of `hunks` declare, in the order they appear, a Ruby module's after the rest, and as
 * `types` those a class or a type goes by: `family` is the engine for JavaScript and Ruby, whose rules read lines, and
 * the language for the tree-sitter ones.
 */
export function declaredIn(family, source, hunks, inert) {
  const rules = LINE_DECLARES[family] ?? TREE_DECLARES[family];
  if (!rules) return { names: [], types: [] };
  const lines = source.split("\n");
  const names = new Set();
  const modules = new Set();
  const types = new Set();
  const counted = new Map();
  for (const h of hunks) {
    for (let n = h.from; n <= Math.min(h.to, lines.length) && names.size < NAMED_MOST; n++) {
      if (inert[n - 1] === true || lines[n - 1].length > LINE_READ) continue;
      const head = family === "oxc" ? headAt(lines, n - 1, counted) : lines[n - 1];
      for (const rule of rules) {
        const m = rule.exec(head);
        if (!m || ANY_CLASS.has(m[1].toLowerCase()) || (m[2] !== undefined && !wrapsFunction(m[2]))) continue;
        (family === "prism" && NAMESPACE.test(lines[n - 1]) ? modules : names).add(m[1]);
        if (rule === rules.at(-1)) types.add(m[1]);
      }
    }
  }
  return { names: [...new Set([...names, ...modules])].slice(0, NAMED_MOST), types: [...types] };
}

/** The same names for a language read lexically: those of `callable`, what its own reader found, on those lines, or none where it ran out of time. */
function definedIn(callable, hunks) {
  const names = new Set();
  const types = new Set();
  for (const { name, line, kind } of callable ?? []) {
    if (names.size >= NAMED_MOST) break;
    if (name.length > NAME_MOST || ANY_CLASS.has(name.toLowerCase()) || !hunks.some((h) => h.from <= line && line <= h.to)) continue;
    names.add(name);
    if (kind !== "fn" && kind !== "method") types.add(name);
  }
  return { names: [...names], types: [...types] };
}

/** How long one stop may search the code index, all of a change's names together. */
const REUSE_FIND_MS = 500;
// Per name, and over the whole change: enough to point at a helper, short enough to read in the reason.
const CLOSEST_EACH = 3;
const CLOSEST_MOST = 5;
// django's 39,257 definitions zip to 634 KB and read in about 15 ms; a larger index is left to `find`, which no hook clock bounds.
export const REUSE_INDEX_BYTES = 2 * 1024 * 1024;
// The verbs a function of any subject opens with, as a search reads them: `get_db` is no nearer to `get_flashed_count`
// than any other function is.
const ANY_VERB = new Set(queryWords(["get set has add create make update remove delete find check handle run init new"]));

/**
 * The definitions the code index already lists nearest the names a change
 * declared, and the names that found them, or null where it lists none: the
 * best few for each name among the code the file declaring it can call (`reachesOf`),
 * the rows of the changed files left out, since they are the last scan's copy
 * of what the turn rewrote. A function is no copy of a type, which it cannot
 * call, nor of what shares a verb with it and nothing else. Past `deadline` no further name is asked, and a
 * search it overtakes gives up.
 */
export function closestTo(index, files, { deadline = performance.now() + REUSE_FIND_MS } = {}) {
  const changed = new Set(files.map((f) => f.path));
  const asked = new Set();
  const found = [];
  const hits = new Map();
  for (const file of files) {
    const callable = reachesOf(language(file.path));
    const where = (rel) => !changed.has(rel) && callable.includes(familyOf(language(rel)));
    for (const name of file.names ?? []) {
      const type = file.types?.includes(name) === true;
      const fits = (kind, held) => (type || kind !== "type") && !(held.length === 1 && ANY_VERB.has(held[0]));
      if (hits.size >= CLOSEST_MOST || performance.now() > deadline) break;
      // A name two languages declare is asked of each, since each can call only its own.
      if (asked.has(`${callable}\0${name}`)) continue;
      asked.add(`${callable}\0${name}`);
      const before = hits.size;
      for (const hit of findSymbols(index, [name], { ...RANKING, shown: CLOSEST_EACH }, { deadline, where, fits })) {
        const at = `${hit.rel}:${hit.line}`;
        if (!hits.has(at) && hits.size < CLOSEST_MOST) hits.set(at, hit);
      }
      if (hits.size > before && !found.includes(name)) found.push(name);
    }
  }
  return hits.size ? { names: found, hits: [...hits.values()] } : null;
}

/** What the stop after a check says, which is also what keeps those files from being asked about again. */
export function reuseRecord(files) {
  return `anatomiya checked ${files.length} changed ${files.length === 1 ? "file" : "files"} for existing functions ${tag(files)}`;
}

/**
 * What a path's kind lets it ask: its template, or its language and the engine
 * that reads it where that engine has an inert-line rule; null where its files
 * ask nothing. An engine with no rule cannot tell a function from a comment.
 */
function kindOf(path) {
  const template = templateOf(path);
  const lang = template === null ? language(path) : null;
  const engine = lang === null ? null : engineOf(lang);
  if (template === null && (!INERT_ENGINES.includes(engine) || TASK_FILES.has(lang))) return null;
  return { template, lang, engine };
}

/**
 * What the check asks of a session's change (`sessionChange`): each file that
 * may define something callable, with its mark, those hunks and their names.
 *
 * `parsing` holds the deadline every file a rule reads in the stop shares, set
 * at the first one: the hook reads every checkout of a stop against one budget.
 */
export async function reusableIn(change, parsing = { deadline: null }) {
  const files = [];
  for (const { path, mark, source, added } of change?.files ?? []) {
    const asking = await askingHunks(path, source, added, parsing);
    if (asking !== null) files.push({ path, mark, hunks: asking.hunks, ...(asking.names.length ? { names: asking.names } : {}), ...(asking.types?.length ? { types: asking.types } : {}) });
  }
  return files;
}

/**
 * What one changed file asks, read off its text alone: the hunks among `added`
 * that define something callable, with the names they declare (A126), or null
 * where every added line provably defines nothing (B68, B73). A view template
 * asks by its kind's rule and declares no name. `parsing` holds the deadline
 * every file of one stop shares, set at the first.
 */
export async function askingHunks(path, source, added, parsing = { deadline: null }, kind = kindOf(path)) {
  if (kind === null) return null;
  const { template, lang, engine } = kind;
  const embedded = lang === null ? null : embeddedIn(lang);
  parsing.deadline ??= performance.now() + REUSE_PARSE_MS;
  const script = embedded === null ? null : await componentScript(engine, lang, source, embedded, parsing.deadline);
  const hunks = script === null ? added : clipped(added, script.spans);
  // Read once, for its quiet lines and for its names.
  const callable = engine === "lexical" ? await callableIn(source, lang, parsing.deadline) : undefined;
  const inert =
    template !== null
      ? templateInertLines(template, source, parsing.deadline)
      : script === null
        ? await inertLinesOf({ engine, lang, source, deadline: parsing.deadline, path, callable })
        : script.inert;
  // A line past the end of what was read is one nobody read, so its hunk asks.
  const read = lineCount(source);
  const defining = hunks.filter((h) => h.to > read || !inert.slice(h.from - 1, h.to).every(Boolean));
  if (defining.length === 0) return null;
  const { names, types } = template !== null ? { names: [], types: [] } : engine === "lexical" ? definedIn(callable, defining) : declaredIn(engine === "tree-sitter" ? lang : engine, source, defining, inert);
  return { hunks: defining, names, ...(types.length ? { types } : {}) };
}
