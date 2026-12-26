/**
 * One file of a language no parser here reads, as the definitions it holds:
 * the lexical engine's own half, on text alone and loading no parser.
 *
 * What a tree says by nesting, this reads by indentation. A definition written
 * deeper than an open function sits inside it and is nobody else's to call, and
 * one written deeper than a class or a module is that one's member. Code that is
 * indented for people answers both, in every language, with no rule for its
 * blocks; the C family is read by its braces instead, since nothing on a line
 * says a C function starts there. It costs Zig the methods of a generic type,
 * which `fn List(comptime T: type) type` returns and other code does call: they
 * are left out.
 */
import { byBraces, closing, inBodies, PARENS, TYPES } from "./lexical-braces.mjs";
import { agreedDoc, declaredAs } from "./declared.mjs";
import { declarationDocs, docReader, spanFrom } from "./lexical-docs.mjs";
import { clockOf, mask } from "./lexical-mask.mjs";
import { GENERIC, GENERIC_BRACED, shapeOf } from "./lexical-shapes.mjs";
import { lineAt, lineStarts, paramsText } from "./symbols.mjs";

// Clojure writes it as a mark on the name: `^:private`, or `^{:doc "..." :private true}`.
const HIDDEN = /(?:^|[\s(])(?:private|fileprivate|local|defp|defmacrop|defguardp|defn-|internal)(?:[\s([]|$)|\^:private\b|:private\s+true\b/i;
// What no other file can reach. `internal` and Scala's `private[pkg]` are seen past the file.
const KEPT = /(?:^|[\s(])(?:private|fileprivate|local|defp|defmacrop|defguardp|defn-)(?=\s)|\^:private\b|:private\s+true\b/i;

// A type a brace language writes anywhere, its body right behind it. `struct stat st;` and `struct stat f() {` use one.
const TYPE_WITH_BODY = /(?<![\p{L}\p{N}_.])((?:class|struct|union|enum|interface)[ \t]+)(\p{L}[\p{L}\p{N}_]*)(?=\s*(?:\([^(){};]{0,200}\)\s*)?(?:final\s*)?(?:(?::(?!:)|<|extends\b|implements\b|with\b)[^;{}()=]{0,300})?\{)/gu;

const indentOf = (code, at) => {
  let width = 0;
  for (let i = at; i < code.length; i++) {
    if (code[i] === " ") width++;
    // A tab reaches the next stop of eight, so a file mixing the two still nests.
    else if (code[i] === "\t") width += 8 - (width % 8);
    else break;
  }
  return width;
};

// Swift's `#if`, F#'s and Verilog's `ifdef are written at the margin inside a type, and close nothing.
const DIRECTIVE = /^[ \t]*[#\x60][ \t]*(?:if|ifdef|ifndef|elif|elsif|elseif|else|end|endif|define|undef|region|endregion|pragma|line|nowarn|warning|error)\b/i;
// A line that goes on from the header above it, and so closes nothing at its own indent: OCaml's `end = struct` among
// them, and its `struct` on a line of its own.
const GOES_ON = /^\s*(?:end\b[)\s]*[=:]|(?:[=:][ \t]*)?(?:struct|sig)\s*$|[)\]{,|&]|->|=>|where\b|throws\b|with\b|extends\b|implements\b|["'`])/;

/** Each match of the shape's rules, one per offset, in source order. */
function matches(code, shape, tick) {
  const found = new Map();
  const promises = shape.declares?.rules ?? [];
  // Last, so a routine written out where it is declared is found as one written out.
  for (const [pattern, kind] of [...shape.rules, ...promises]) {
    const declared = promises.some(([own]) => own === pattern);
    pattern.lastIndex = 0;
    tick(true);
    for (let m; (m = pattern.exec(code)) !== null; ) {
      tick();
      if (m[0] === "") pattern.lastIndex++;
      const at = m.index + m[1].length;
      if (m[2] !== "" && !found.has(at)) found.set(at, { name: m[2], kind, at, head: m.index, before: m[1], ...(declared ? { declared } : {}) });
    }
  }
  const sorted = [...found.values()].sort((a, b) => a.at - b.at);
  // ML's `and` goes on with the `let` or the `type` above it that is no deeper than it is.
  if (shape.chains) {
    const open = [];
    for (const def of sorted) {
      const indent = indentOf(code, def.head);
      while (open.length && open.at(-1).indent > indent) open.pop();
      if (!/^\s*and\b/.test(def.before)) open.push({ indent, kind: def.kind });
      else if (open.at(-1)?.kind === "type") def.kind = "type";
    }
  }
  return sorted;
}

/**
 * The classes a function holds, each with the stretch its name means it in: the block it is written in, read by the indent
 * of its lines. One is listed nowhere, and is nobody else's of its name all the same.
 */
function scopesOf(code, starts, hidden) {
  const scopes = [];
  // The lines the one at hand sits in, outermost first, each with the types written right under it.
  const above = [];
  let next = 0;
  for (let line = 0; line < starts.length && (next < hidden.length || above.some(({ held }) => held.length > 0)); line++) {
    const from = starts[line];
    const to = line + 1 < starts.length ? starts[line + 1] : code.length;
    const text = code.slice(from, to);
    if (text.trim() === "" || DIRECTIVE.test(text)) continue;
    const indent = indentOf(code, from);
    while (above.length && above.at(-1).indent >= indent) for (const scope of above.pop().held) scope.to = from;
    above.push({ indent, from, held: [] });
    for (; next < hidden.length && hidden[next].at < to; next++) {
      const { name } = hidden[next];
      const block = above.at(-2) ?? above.at(-1);
      const scope = { name, from: block.from, to: code.length };
      block.held.push(scope);
      scopes.push(scope);
    }
  }
  return scopes;
}

/**
 * Whether a module holds what follows it at its own indent: Perl's `package A;` does to the end of its block, and one at
 * the margin to the end of the file, where `package A { ... }` holds what is inside it. A PL/SQL type's body does as its
 * package does. Raku says so by a word, `unit class A;`, F# by writing no `=` after it, and in Agda only the file's first
 * one does, whatever parameters it takes.
 */
function holdsOn(code, def, indent, { fileModule = false }, first) {
  const end = def.at + def.name.length;
  const after = code.slice(end, end + 80);
  if (typeof fileModule === "function") return fileModule({ ahead: code.slice(Math.max(0, def.head - 80), def.head), before: def.before, after });
  if (fileModule === false || (def.kind !== "module" && def.kind !== "scope") || (fileModule === "first" && !first)) return false;
  if (fileModule === "first") return indent === 0;
  const [, mark] = /^[ \t]*(?:v?\d[\w.]*[ \t]*)?([;{]?)/.exec(after);
  return mark === ";" || (indent === 0 && mark !== "{");
}

/** Where the word that opens a definition's body stands, in a language that has one: no line ahead of it ends the definition, whatever its indent. */
function headerEnd(code, def, { header }) {
  if (header === undefined) return 0;
  header.lastIndex = def.at + def.name.length;
  return header.test(code) ? header.lastIndex : 0;
}

/** Whether the form a line opens on at `at` is one its Lisp is told to skip, by the mark ahead of it. */
function isDiscarded(source, code, at, { discards }) {
  if (discards === undefined) return false;
  let end = at;
  while (end > 0 && /\s/.test(code[end - 1])) end--;
  return discards.test(source.slice(Math.max(0, end - 2), at));
}

/** The definitions no function holds, each with the class or module it sits in, by the indentation of the lines. */
function byIndent(source, code, starts, shape, found) {
  const kept = [];
  const open = [];
  let next = 0;
  const written = (def) => indentOf(code, starts[lineAt(starts, def.head) - 1]);
  // Where the outermost definitions stand: inside a library's own list, no deeper than its first.
  const tables = shape.tables === undefined ? null : new Set([...code.matchAll(shape.tables)].map(([, name]) => name));
  const margin = shape.library?.test(code) ? found.reduce((least, def) => Math.min(least, written(def)), Infinity) : 0;
  // The form at the margin that a line of a Lisp stands in.
  let form = "";
  let discarded = false;
  for (let line = 0; line < starts.length && next < found.length; line++) {
    const from = starts[line];
    const to = line + 1 < starts.length ? starts[line + 1] : code.length;
    const text = code.slice(from, to);
    if (/^\S/.test(text)) {
      form = text;
      discarded = isDiscarded(source, code, from, shape);
    }
    // Lean's `end App` closes the namespace whose own lines stand at its indent.
    const ended = shape.ends?.exec(text)?.[1];
    const last = ended === undefined ? -1 : open.findLastIndex((held) => held.statement && held.name === ended);
    if (last !== -1) open.length = last;
    if (text.trim() !== "" && !GOES_ON.test(text) && !DIRECTIVE.test(text) && !shape.parts?.test(text)) {
      const indent = indentOf(code, from);
      while (open.length && open.at(-1).indent >= indent && open.at(-1).opens <= from) open.pop();
      // The next routine is not in the one that has begun, a column deeper though it is written.
      if (shape.begins?.test(text) && open.at(-1)?.kind === "fn" && indent <= open.at(-1).indent + 1) open.pop();
    }
    for (; next < found.length && found[next].at < to; next++) {
      const def = found[next];
      if (discarded || isDiscarded(source, code, def.head, shape)) continue;
      const column = written(def);
      const statement = holdsOn(code, def, column, shape, kept.length === 0);
      const indent = statement ? column - 1 : column;
      if (shape.standsAlone?.test(def.before)) open.length = 0;
      // One that an `end` closes may open inside another at the same indent.
      while (open.length && open.at(-1).indent >= (statement && shape.ends ? column : indent)) open.pop();
      const others = /[.:]/.test(def.name) && tables?.has(/^[^.:]+/.exec(def.name)[0]) ? ["value"] : ["fn", "value"];
      if (shape.topOnly ? column > margin && !shape.within?.test(form) : open.some((held) => others.includes(held.kind))) continue;
      const holder = open.findLast((def) => TYPES.has(def.kind)) ?? null;
      // One package written after another's statement is no part of it: `package A; package B { }`.
      // What a Swift `private extension` holds is as private as it is.
      kept.push({ ...def, container: def.kind === "module" && holder?.statement ? null : (holder?.name ?? null), within: holder?.kind === "scope" ? holder.before : "" });
      if (def.declared) continue;
      const name = shape.quoted ? unquoted(source.slice(def.at, def.at + def.name.length), true) : def.name;
      open.push({ kind: def.kind, name, before: def.before, indent, statement, opens: headerEnd(code, def, shape) });
    }
  }
  return kept;
}

/** Where a declaration ends: at the mark that `ends` it outside every bracket, or with the last line set deeper under it. */
function pastOf(code, starts, def, { ends }) {
  if (ends) {
    const most = Math.min(code.length, def.at + 4000);
    for (let i = def.at + def.name.length; i < most; i++) {
      if (code[i] === ends) return i;
      if (code[i] === "(") i = Math.max(i, closing(code, i) - 1);
    }
    return def.at;
  }
  let line = lineAt(starts, def.at);
  const column = indentOf(code, starts[line - 1]);
  const textOf = (n) => code.slice(starts[n - 1], n < starts.length ? starts[n] - 1 : code.length);
  while (line < starts.length && textOf(line + 1).trim() !== "" && indentOf(code, starts[line]) > column) line++;
  return starts[line - 1] + textOf(line).trimEnd().length;
}

/** The base a class or a module declares, by its language's own way of writing one, or null. */
function baseOf(code, def, shape, until) {
  if (def.kind !== "class" && def.kind !== "module") return null;
  if (shape.uses) {
    const used = shape.uses.exec(code.slice(def.at, until));
    return used?.[1] ?? null;
  }
  const bases = /\benum[ \t]+$/.test(def.before) ? (shape.enumBases ?? shape.bases) : shape.bases;
  const written = bases?.exec(code.slice(def.at + def.name.length, def.at + def.name.length + 600));
  return written?.[1] ?? null;
}

// The function a name is bound to: R's `f <- function(x)`, Lua's `M.f = function(self)`.
const BOUND_TO = /^[ \t]*(?:<<?-|=)[ \t]*(?:\r?\n[ \t]*)?(?:function\b|\\)/;
// Type parameters, a space ahead of `<` alone: Clojure's `add [x]` and Tcl's `add {x}` are the parameters.
const TYPE_PARAMS = /^[ \t]*(?=<)|^(?=[[{])/;

/**
 * A function's parameters as written, its comments left out, or null where none stand in parentheses past `from`, the end
 * of its name. `def fold(z: B)(op: F)` takes them in groups, and where one group may stand in no parentheses, as in
 * `let area (w : float) h`, those that do are not the list.
 */
function paramsOf(source, code, spans, from, shape) {
  let at = from + (/[?!*]/.test(code[from] ?? "") ? 1 : 0);
  const next = code.slice(at, at + 200);
  const generic = TYPE_PARAMS.exec(next);
  const bound = (shape.bound ?? BOUND_TO).exec(next);
  if (bound) at += bound[0].length;
  else if (generic) at = closing(code, at + generic[0].length);
  const open = at === -1 ? null : (shape.braces ? /^\s*\(/ : /^[ \t]*\(/).exec(code.slice(at, at + 200));
  if (open === null) return null;
  const start = at + open[0].length;
  let past = closing(code, start - 1);
  if (shape.curried) {
    for (let more; past !== -1 && (more = /^[ \t]*(?:\r?\n[ \t]*)?\(/.exec(code.slice(past, past + 200))) !== null; ) past = closing(code, past + more[0].length - 1);
    if (!shape.curried.test(code.slice(past, past + 200))) return null;
  }
  if (past === -1) return null;
  const close = past - 1;
  const parts = [];
  let kept = start;
  for (let i = spanFrom(spans, start); spans[i]?.start < close; i++) {
    if (spans[i].kind !== "comment") continue;
    parts.push(source.slice(kept, spans[i].start));
    kept = spans[i].end;
  }
  const text = parts.join("") + source.slice(kept, close);
  const written = shape.joins ? text.replace(shape.joins, " ") : text;
  // A list over several lines breaks against its parentheses, in every group and in what a group holds.
  const joined = written.replace(/\s+/g, (gap, i) => (gap.includes("\n") && (written[i - 1] === "(" || written[i + gap.length] === ")") ? "" : gap));
  return paramsText(`(${joined.trim()})`);
}

/** Where a definition is what a call takes, `fun = function(x)` between its parentheses, by its offset. */
function handedOf(code, found) {
  const handed = new Set();
  const open = [];
  let i = 0;
  for (const def of found) {
    for (; i < def.at; i++) {
      if ("([{".includes(code[i])) open.push(code[i]);
      else if (")]}".includes(code[i])) open.pop();
    }
    const end = def.at + def.name.length;
    if (open.at(-1) === "(" && /^[ \t]*=/.test(code.slice(end, end + 80))) handed.add(def.at);
  }
  return handed;
}

/** A name with the marks it is quoted in off, and one written as two joined by a dot. A bracket is one of them only where the language quotes a name in it: R's `[.data` is a name. */
const unquoted = (name, brackets) => name.replace(/^@(?=")/, "").replace(/"[ \t]+"/, ".").replace(brackets ? /["`[\]]/g : /["`]/g, "").replace(/^'|'$/g, "");

/**
 * The definitions of one source, each `{ name, kind, line, start, end, container, params, doc, documented, base, hidden, kept }`,
 * and the blanked copy they were read off. `kind` is `fn`, `method`, `class`, `type` or `module`, and a name written
 * with its owner, `M.trim` or `Vec::len`, is listed by its last part under that owner.
 */
export function readDefinitions(source, lang, facts, { deadline = Infinity } = {}) {
  const tick = clockOf(deadline);
  let shape = shapeOf(lang);
  const { code, spans } = mask(source, facts, tick);
  const starts = lineStarts(source);
  const matched = matches(code, shape, tick);
  let found = matched;
  // The functions it declares and does not write out there.
  let promised = [];
  // The classes this file writes out, which declare their own methods.
  const written = new Set();
  // A language nobody described, whose functions no keyword names, may name them the way C does.
  if (shape === GENERIC && !found.some((def) => def.kind === "fn") && /\)[^;{}()]*\{/.test(code)) shape = GENERIC_BRACED;
  if (shape.braces) {
    const braced = byBraces(source, code, shape, tick);
    promised = braced.promised;
    const seen = new Set(braced.found.map((d) => d.at));
    for (const body of braced.bodies) if (body.kind === "class") written.add(body.name);
    found = [...braced.found, ...inBodies(found.filter((d) => !seen.has(d.at)), braced.bodies, shape)].sort((a, b) => a.at - b.at);
    if (shape.selectors) {
      // `@implementation Foo` opens no brace, so what follows it sits in it until `@end`.
      let section = null;
      for (const def of [...found, ...promised].sort((a, b) => a.at - b.at)) {
        if (def.past === undefined && /^@/.test(def.before)) section = def.name;
        else if (def.container === null && /[-+]/.test(source[def.head] ?? "")) def.container = section;
      }
    }
  } else if (shape.flat) found = found.map((d) => ({ ...d, container: null }));
  else found = byIndent(source, code, starts, shape, found);
  if (shape.declares?.rules) {
    promised = found.filter((def) => def.declared).map((def) => ({ ...def, past: pastOf(code, starts, def, shape.declares) }));
    found = found.filter((def) => !def.declared);
  }
  const script = shape.script && found.find((def) => shape.script.test(def.before));
  if (script) for (const def of found) if (def.container === null && /\bstatic\b/.test(def.before)) def.container = script.name;

  const out = [];
  const listed = new Set();
  // An Ada package's body holds what its `use` opens, called by the bare name, where a protected body's is called through it.
  const holders = new Set(found.filter((def) => def.kind === "class" || (def.kind === "scope" && !/\bpackage[ \t]+body\b/i.test(def.before))).map((def) => def.name));
  const handed = shape.hands ? handedOf(code, found) : null;
  const offered = shape.offers && new Set([...code.matchAll(shape.offers)].flatMap(([, names]) => names.split(/[\s,:]+/)));
  // Where the next class or module after each definition starts, which is as far as its own `use` is looked for.
  const nextType = new Array(found.length);
  const defined = new Set(found.map((def) => lineAt(starts, def.at)));
  const documents = docReader({ source, code, starts, spans, defined, shape, facts, tick });
  for (let i = found.length - 1, head = code.length; i >= 0; i--) {
    nextType[i] = head;
    if (found[i].kind === "class" || found[i].kind === "module") head = found[i].head;
  }
  /** A definition's name and what holds it, which it may be written with, `M.trim`; an empty name where it has none. */
  const nameOf = (def) => {
    // Off the source: a name written in quotes is blank in the copy.
    const spelled = source.slice(def.at, def.at + def.name.length);
    const written = shape.quoted || /^(?:['`]|@")/.test(spelled) ? unquoted(spelled, shape.quoted) : def.name;
    const parts = def.kind === "module" || shape.whole ? [written] : written.split(/::|[.:](?=[\p{L}_`"[~])/u).filter((part) => part !== "");
    // `TList<T>.Add` is a method of `TList`.
    return { name: parts.at(-1) ?? "", container: parts.length > 1 ? parts.slice(0, -1).join(".").replace(/<[^<>]*>/g, "") : (shape.under?.exec(def.before)?.[1] ?? def.container) };
  };
  /** What tells one of several of a name from the others: its parameters, or what follows the first part of an Objective-C selector. */
  const takes = (def, end, params = undefined) => {
    if (shape.declares?.typed) return "";
    if (!shape.selectors || !/[-+]/.test(source[def.head] ?? "")) return (params === undefined ? paramsOf(source, code, spans, end, shape) : params) ?? "";
    return (code.slice(end, end + 1000).replace(/[;{][\s\S]*/, "").replace(new RegExp(PARENS, "g"), " ").match(/\w*[ \t]*:/g) ?? []).join("");
  };
  /** What the declarations say: a name, what holds it, what it takes and its doc. One no other of its name documents is left out. */
  const promisedOf = () => {
    const docs = declarationDocs({ source, code, starts, spans, shape, facts }, promised, documents);
    if (docs.every((doc) => doc === null)) return [];
    const named = promised.map((def, i) => ({ ...nameOf(def), def, doc: docs[i] }));
    const documented = new Set(named.filter((d) => d.doc !== null).map((d) => declaredAs(d.name, d.container)));
    return named.filter((d) => documented.has(declaredAs(d.name, d.container))).map(({ name, container, def, doc }) => ({ name, container, params: takes(def, def.at + (def.written ?? def.name.length)), doc }));
  };
  for (const [i, def] of found.entries()) {
    tick();
    if (def.kind === "scope" || def.kind === "value") continue;
    const { name, container } = nameOf(def);
    if (name === "") continue;
    const method = def.kind === "fn" && container !== null && holders.has(container);
    const line = lineAt(starts, def.at);
    // One function written as several clauses or equations is listed once, at the first.
    const key = `${container ?? ""}\0${name}\0${def.kind}`;
    if (shape.once ? listed.has(key) : shape.clauses && def.kind === "fn" && listed.has(key)) continue;
    listed.add(key);
    const end = def.at + (def.written ?? def.name.length);
    const { doc, documented } = documents(def, end);
    const params = def.kind === "fn" && shape.params !== false ? paramsOf(source, code, spans, end, shape) : null;
    out.push({
      name,
      kind: method ? "method" : def.kind,
      line,
      start: def.at,
      end,
      container,
      params,
      doc,
      documented,
      // What tells it from another of its name where its declaration may stand apart from it. A macro stands in for
      // the function it is named as, and is declared nowhere.
      apart: shape.declares && def.kind === "fn" && doc === null && !/^\s*#/.test(def.before) ? takes(def, end, params) : undefined,
      base: baseOf(code, def, shape, nextType[i]),
      hidden: def.hidden === true || HIDDEN.test(def.before) || HIDDEN.test(def.within ?? "") || name.startsWith("_") || shape.hides?.test(code.slice(end, end + 600)) === true,
      kept: def.sealed === true || KEPT.test(def.before) || KEPT.test(def.within ?? "") || (shape.keeps?.test(def.before) === true && !method) || handed?.has(def.at) === true || (offered?.has(name) === false && !/macro/.test(def.before)),
    });
  }
  const listedAt = new Set(found.map((def) => def.at));
  const hidden = matched.filter((def) => def.kind === "class" && !listedAt.has(def.at));
  if (shape.braces) for (const m of code.matchAll(TYPE_WITH_BODY)) if (!listedAt.has(m.index + m[1].length)) hidden.push({ name: m[2], kind: "class", at: m.index + m[1].length });
  const inner = scopesOf(code, starts, hidden.sort((a, b) => a.at - b.at));
  const declared = promised.length ? promisedOf() : [];
  // A forward declaration, or a class whose methods are written out under it.
  const here = Map.groupBy(declared, (d) => declaredAs(d.name, d.container));
  for (const def of out) {
    if (def.apart === undefined) continue;
    const found = here.get(declaredAs(def.name, def.container));
    if (found) def.doc = agreedDoc(found, def.container, def.apart);
    // Another file's class of that name is another class.
    if (def.container !== null && written.has(def.container.split(".").at(-1))) def.apart = undefined;
  }
  return { code, spans, starts, definitions: out, declared, shape, inner };
}
