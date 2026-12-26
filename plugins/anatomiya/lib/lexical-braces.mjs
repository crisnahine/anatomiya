/**
 * The definitions of a language that names a function by its place, ahead of a
 * parenthesis and a brace, and by no keyword: C and what is written like it.
 *
 * Each brace is asked what the text since the last statement declares. What a
 * function's own brace holds is nobody else's, and what a class's holds is that
 * class's member.
 */
import { blank } from "./blank.mjs";

/** What holds definitions other code can name. */
export const TYPES = new Set(["class", "type", "module", "scope"]);

/** The offset past the bracket that closes the one at `at`, or -1 past `most` characters. */
export function closing(code, at, most = 4000) {
  const close = { "(": ")", "[": "]", "{": "}", "<": ">" }[code[at]];
  const end = Math.min(code.length, at + most);
  let depth = 0;
  for (let i = at; i < end; i++) {
    if (code[i] === code[at]) depth++;
    else if (code[i] === close && --depth === 0) return i + 1;
    else if (code[at] === "<" && code[i] === "(") {
      // `<` in parentheses compares: `template <int N, bool Small = (N < 3)>`.
      const past = closing(code, i, end - i);
      if (past === -1) return -1;
      i = past - 1;
    }
  }
  return -1;
}

// What stands in parentheses, four levels of them deep, as a pattern.
export const PARENS = [1, 2, 3].reduce((inner) => String.raw`\((?:[^()]|${inner})*\)`, String.raw`\([^()]*\)`);

// Words that open a block after a parenthesis wherever they are written, and those one language keeps and another names a function by.
const CONTROL = new Set(["if", "for", "while", "switch", "catch", "return", "sizeof", "do", "else", "foreach", "using", "synchronized", "decltype", "alignas", "alignof", "noexcept", "throw", "static_assert", "typeof", "__attribute__", "__declspec", "foreach_reverse", "unittest", "try", "finally", "elif", "operator"]);
export const RESERVED = new Set([...CONTROL, "lock", "when", "assert", "defined", "new", "delete", "and", "or", "not", "in", "is", "case", "with", "scope", "version", "debug", "requires", "await", "yield", "super", "this", "mixin", "invariant", "pragma", "extern"]);
// Its words hold brackets, as `struct __attribute__((packed)) a` and a base's `decltype(f(g(0)))` need, but close none
// they did not open, and no `=` that assigns.
const TYPE_HEADER = new RegExp(String.raw`(?:^|[\s;>)\]])((?:(?:mixin|interface)[ \t]+)?class|struct|union|enum(?:[ \t]+(?:class|struct))?|@?interface|trait|(?:mixin[ \t]+)?template(?=\s+\w)|mixin|extension(?:[ \t]+type(?:[ \t]+const)?)?|namespace)\b((?:[^=()]|[=<>!]=|${PARENS})*)$`);
// What a C++ namespace with no name holds is its file's alone.
const NAMELESS = /(?:^|[\s;}])namespace\s*$/;
// Attributes and export macros sit between the keyword and the name, so the name is the last word ahead of a base list.
// A name past template arguments is the type's own only at the end or ahead of its bases: `formatter<T, if_t<is_a<T>::value>>` is `formatter`.
const TYPE_NAME = new RegExp(String.raw`^((?:\s*(?:\[\[[^\]]*\]\]|(?:__\w+|alignas)\b(?:[ \t]*${PARENS})?|[A-Z][A-Z0-9_]+(?:\([^()]*\))?(?=\s+(?!final\b)[\p{L}_])))*\s*)((?!(?:on|extends|with|implements|alignas|__attribute__|__declspec)\b)[\p{L}_$][\p{L}\p{N}_$]*(?:::[\p{L}_$][\p{L}\p{N}_$]*)*)((?:<(?:[^{}:]|::)*?>::[\p{L}_]\w*(?=\s*(?::(?!:)|final\b|$)))?)`, "u");
const WORD = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const ARGUMENTS = String.raw`<[^<>;{}()]*(?:<[^<>;{}()]*>[^<>;{}()]*)*>`;
// Not inside a word or past an owner, where a name that ends in the same place has begun already: asked again from each of
// its letters at each parenthesis after it, one long name took as long as the file.
const NAME_STARTS = String.raw`(?:(?<![\p{L}_$]\p{N}*(?:[ \t]*(?:::|\.)[ \t]*)?)|(?=~|operator))`;
// The owners a name is written with, and the name: `Vec::`, `SkipList<K>::`, then `len` or `operator==`.
const NAME_BEFORE = new RegExp(String.raw`${NAME_STARTS}((?:${WORD}(?:${ARGUMENTS})?[ \t]*(?:::|\.)[ \t]*)*)(~?${WORD}|operator[ \t]*(?:[^\s\w(]+|\(\)|\[\]|new|delete)(?:[ \t]*(?:\[\]))?)[ \t\r\n]*(?:<[^<>;{}]*(?:<[^<>]*>[^<>;{}]*)*>[ \t\r\n]*)?$`, "u");
const LAST_OWNER = new RegExp(String.raw`(${WORD})(?:${ARGUMENTS})?[ \t]*(?:::|\.)[ \t]*$`, "u");
// What may stand between a parameter list and the body it opens: qualifiers, then one tail that runs to the brace.
// One tail and no more, since two that each take anything read a line of arrows in every way there is.
const AFTER_PARAMS = new RegExp(String.raw`^(?:[\s&*]|\b(?:const|volatile|noexcept|override|final|async|sync|mutable|try|pure|nothrow|throw|immutable|inout|shared|return|scope|requires|where|in|out|ensures|do|body|abstract|native|[A-Z][A-Z0-9_]*|__\w+)\b|@\w+|${PARENS})*(?:(?:->|\b(?:throws|requires|implements)\b|\bif[ \t]*\()[^{;]*|:(?!:)[\s\S]*)?$`);

// In a language nobody described, what opens a function with no name, and what stands before a call where a type would.
const ANONYMOUS = new Set(["function", "func", "fun", "fn", "lambda", "proc", "test", "match", "let"]);
const NO_TYPE = /(?:^|[^\p{L}\p{N}_])(?:when|and|or|not|in|if|let|match|andalso|orelse|then|of|with|unless|until|elsif|print|echo|fun|function|lambda)\s*$/u;

// The longest a declaration runs before the brace that opens its body.
const HEADER_MOST = 6000;

// A template's own parameters, and the macros written ahead of them.
const TEMPLATE = /^(?:(?:export|[A-Z][A-Z0-9_]*(?:[ \t]*\([^()]*\))?)\s+)*template\s*</;
// What ends the text ahead of a name that is no declaration's: an operator, the dash of an option, `--file(-f)`, the dot of
// `of(1).zip(`, a word a value follows, a colon, as HLSL's `Smp : register(s0)` has, and a `?` no type ends in.
const TAKES_VALUE = /(?:[=!|+(,.-]|(?<!:):|(?<![\w>\])])\?|(?:^|\s)(?:return|else|new|throw|case|goto|do))$/;
// The same where a line ends a statement, and so may open on a call: an `=` outside parentheses has assigned what stands
// behind it, `Map t = (Map) load(x) { }`, and no type ends in an operator, as C's `T *` and `T &` do.
const OPENS_VALUE = /(?:^|[^=!<>])=(?!=)|[*/%&<^~]$/;
const IN_PARENS = new RegExp(PARENS, "g");
// What a name stands at the end of where it is none: a conversion to a type, `operator unsigned long`, `operator ::a::B<T>`,
// and `operator""_kb` are called by no name, and `requires requires (T t)` declares none.
const NAMES_NOTHING = new RegExp(String.raw`(?:^|[^\p{L}\p{N}_])(?:operator(?:\s*"\s*"|\s*::|\s+(?!(?:new|delete)\b)[\p{L}_])(?:[^()]|${PARENS})*|requires\s+requires\s*)$`, "u");
// `int (*pick(int k))(int)`, which returns a pointer to a function, is `pick`.
const POINTED = /^\(\s*(?:\w+::)*[*^&]+\s*((?:[A-Za-z_]\w*::)*[A-Za-z_]\w*)\s*(?=\()/;
// The word right before a type that takes parameters: D's `struct Stack(T)`, Dart's `extension type Id(int v)`, Groovy's
// `record Point(int x)`, which in C returns somebody's `record`.
const TAKES_PARAMS = /(?:^|[\s>)\]])(class|struct|union|interface|template|record|extension[ \t]+type(?:[ \t]+const)?)$/;
// The types two languages declare by a word of their own, each ahead of a parenthesis a function's would be: Apex and HLSL.
const TRIGGER = /^(?:[Tt]rigger\s+(\w+)\s+[Oo]n\b|[ct]buffer\s+(\w+)\s*(?::|$))/;
// AutoHotkey's statements, in any case, and with no parentheses round what they ask: `If WinExist("x") {`.
const STATEMENT = /^(?:if|while|for|loop|switch|catch|until|return)$/i;
const NS_ENUM = /\btypedef\s+\w*_(?:ENUM|OPTIONS)\w*\s*\([^()]*,\s*(\w+)\s*\)$/;

/** What a header, the text from the last statement to the brace it opens, declares: `{ name, kind, at, head }`, or null for a block. */
function headerOf(code, from, to, { inType, arrows, guess, bare, selectors, wraps, preprocessor, newlines }) {
  let at = from;
  while (at < to && /\s/.test(code[at])) at++;
  // Past this no declaration is written, and a language whose lines end in nothing would have every one of them asked again.
  // A comment that long is written, and is blank here, and so is a run of macros, which is read from its next line.
  if (to - at > HEADER_MOST) {
    at = to - HEADER_MOST;
    if (/\S/.test(code[at])) while (at < to && code[at] !== "\n") at++;
    while (at < to && /\s/.test(code[at])) at++;
  }
  let head = at;
  // An attribute and a template's parameters stand ahead of the declaration, and are where it starts.
  for (;;) {
    while (at < to && /\s/.test(code[at])) at++;
    const template = TEMPLATE.exec(code.slice(at, Math.min(to, at + 200)));
    if (template) at = Math.max(at + template[0].length, closing(code, at + template[0].length - 1));
    else if (code.startsWith("[[", at)) at = Math.max(at + 2, closing(code, at));
    else break;
  }
  // Nothing closes `@implementation Foo` or a property before the method after it.
  const after = code[at] !== "@" ? null : /(?:^|\n)[ \t]*(?=[-+][ \t]*\([^\n]*$|[-+][ \t]*\((?![\s\S]*\n[ \t]*[-+][ \t]*\())/.exec(code.slice(at, to));
  if (after) head = at += after.index + after[0].length;
  const header = code.slice(at, to).trimEnd();
  if (header === "") return null;
  if (wraps?.test(header)) return { name: null, kind: "scope", at, head };

  const method = /^[-+][ \t]*\(/.test(header) ? /^[-+][ \t]*\((?:[^()]|\([^()]*\))*\)[ \t\r\n]*([A-Za-z_]\w*)/.exec(header) : null;
  if (method) return { name: method[1], kind: "fn", at: at + method[0].length - method[1].length, head };
  // The braces of `@interface Foo () {` hold its variables, and its own rule lists it.
  if (selectors && /(?:^|\s)@(?:interface|protocol|implementation)\b(?:[^\n<]|<[^<>]*>)*$/.test(header)) return null;
  const listed = NS_ENUM.exec(header) ?? TRIGGER.exec(header);
  if (listed) {
    const name = listed[1] ?? listed[2];
    return { name, kind: "type", at: at + listed.index + listed[0].lastIndexOf(name), head: at + listed.index };
  }

  // The parameter list is the last bracketed group a name stands before and only qualifiers follow.
  for (let open = header.indexOf("("); open !== -1; ) {
    const end = closing(header, open);
    if (end === -1) break;
    // A name is written in fewer characters than this, whatever it is qualified with.
    const cut = Math.max(0, open - 400);
    const named = NAME_BEFORE.exec(header.slice(cut, open));
    const pointed = /^\s*[([]/.test(header.slice(end, end + 80)) ? POINTED.exec(header.slice(open, open + 400)) : null;
    if (pointed) return { name: pointed[1], kind: "fn", at: at + open + pointed[0].lastIndexOf(pointed[1]), head };
    if (named && !CONTROL.has(named[2]) && AFTER_PARAMS.test(header.slice(end))) {
      const [, owners, last] = named;
      const lead = header.slice(0, cut + named.index).trimEnd();
      if (NAMES_NOTHING.test(header.slice(cut, open))) return null;
      const start = at + cut + named.index;
      const [, word] = TAKES_PARAMS.exec(lead) ?? [];
      if (word && !(word === "record" && preprocessor)) return { name: /^[\p{L}\p{N}_$]+/u.exec(owners + last)?.[0] ?? last, kind: word === "template" ? "module" : word === "union" ? "type" : "class", at: start, head };
      // `x = f(` assigns and `return f(` calls; a name with nothing ahead of it is a constructor, or a macro's block.
      // AutoHotkey writes no type, and `if WinExist("x") {` is a condition.
      const typed = bare ? /^static$/i.test(lead) : lead !== "" && !TAKES_VALUE.test(lead) && !(newlines && OPENS_VALUE.test(lead.replace(IN_PARENS, "")));
      if (bare && !inType && STATEMENT.test(last)) return null;
      if (guess && (!typed || NO_TYPE.test(lead) || !/^[\p{L}_]/u.test(last) || RESERVED.has(last) || ANONYMOUS.has(last))) return null;
      if (typed || (!RESERVED.has(last) && lead === "" && (inType || bare || owners.includes("::") || last.startsWith("~")))) {
        // `operator new` is two words, and `operator ==` one name however it is spaced.
        const name = last.replace(/\s+(?!\w)/g, "").replace(/\s+/g, " ");
        // `void SkipList<K>::Insert(` is the list's, whatever it is a list of.
        if (owners.includes("<")) return { name, kind: "fn", at: start + owners.length, written: last.length, head, owner: LAST_OWNER.exec(owners)[1] };
        return { name: owners.replace(/\s+/g, "") + name, kind: "fn", at: start, written: owners.length + last.length, head };
      }
    }
    const next = header.indexOf("(", end);
    if (/^\s*:(?!:)/.test(header.slice(end))) break;
    open = next;
  }

  const typed = TYPE_HEADER.exec(header);
  if (typed) {
    const words = typed[2];
    const tail = at + typed.index + typed[0].length - words.length;
    const own = TYPE_NAME.exec(words);
    const word = typed[1].split(/\s/)[0];
    const kind = word === "namespace" || typed[1].endsWith("template") ? "module" : word === "enum" || word === "union" ? "type" : typed[1] === "extension" ? (arrows ? "type" : "scope") : "class";
    const typedef = /(?:^|\s)typedef\s/.test(header.slice(0, typed.index + 1));
    // What a class holds is private until a label says otherwise, and what a struct holds is not.
    const access = word === "class" ? "private" : null;
    // `struct SkipList<Key>::Node` defines the node, and the list is where it lives.
    const inner = own?.[3] ? own[3].lastIndexOf("::") + 2 : 0;
    if (inner) return { name: own[3].slice(inner), kind, at: tail + own[1].length + own[2].length + inner, head, owner: own[2], access };
    if (own) return { name: own[2], kind, at: tail + own[1].length, head, typedef, access };
    return { name: null, kind: "scope", at, head, typedef, access };
  }
  if (/(?:^|\s)extern\s*"\s*"$/.test(header)) return { name: null, kind: "scope", at, head };
  const accessor = arrows ? /\bget[ \t]+([\p{L}_][\p{L}\p{N}_]*)[ \t]*(?:async\*?|sync\*)?$/u.exec(header) : null;
  if (accessor) return { name: accessor[1], kind: "fn", at: at + accessor.index + accessor[0].indexOf(accessor[1], 3), head };
  return null;
}

/**
 * Where a declaration starts, for the comment above it. `Q_DECLARE_METATYPE(A)` ends in no semicolon and so is read into
 * the header under it, and a blank line, or a comment, between the two says it is not part of it.
 */
function startOf(text, { head, at }) {
  const before = text.slice(head, at);
  const template = before.search(/\btemplate\s*</);
  const above = /^[\s\S]*(?:\)|\b[A-Z][A-Z0-9_]*)[ \t\r]*\n[ \t\r]*\n\s*/.exec(template === -1 ? before : before.slice(0, template));
  return head + (above?.[0].length ?? 0);
}

// What a line opens with where the header above it is not over, in a brace language that ends a statement by its line.
const GOES_ON_BELOW = /^\s*(?:[{.?:&|+,)=]|->|extends\b|implements\b|throws\b)/;

/**
 * A copy with the preprocessor's lines blanked, continuations included, so an `#if` opens no block.
 *
 * The branches of an `#if` are alternatives. Each is kept where every one closes what it opens, since each may hold
 * definitions of its own. Where one does not, `if (b) {` against `if (c) {`, both together open a brace nothing
 * closes and the rest of the file is lost inside it, so the first the compiler can take is kept alone.
 *
 * The lines are found in the source, since a comment inside a macro hides the backslashes that carry it on, and each is
 * one only where its `#` is still in the blanked copy.
 */
function withoutDirectives(source, code) {
  const drop = [];
  const open = [];
  let at = 0;
  // What the text up to an offset opens and does not close, counted into the innermost branch.
  const count = (to) => {
    const branch = open.at(-1)?.at(-1);
    if (branch) {
      for (let i = at; i < to; i++) {
        const c = code[i];
        if (c === "{") branch.braces++;
        else if (c === "}") branch.braces--;
        else if (c === "(") branch.parens++;
        else if (c === ")") branch.parens--;
      }
    }
    at = to;
  };
  const directives = [...source.matchAll(/^\uFEFF?[ \t]*#[ \t]*(\w*)(?:[^\n\\]|\\(?:\r?\n|.))*/gm)].filter((m) => code[m.index + m[0].indexOf("#")] === "#");
  for (const m of directives) {
    count(m.index);
    at = m.index + m[0].length;
    const [, word] = m;
    const branch = { from: at, to: at, braces: 0, parens: 0, never: /^\s*#[ \t]*(?:el)?if[ \t]+0\s*$/.test(m[0]) };
    if (open.length && /^(?:el|endif$)/.test(word)) open.at(-1).at(-1).to = m.index;
    if (/^if/.test(word)) open.push([branch]);
    else if (/^el/.test(word) && open.length) open.at(-1).push(branch);
    else if (word === "endif" && open.length) {
      const branches = open.pop();
      const uneven = branches.length > 1 && branches.some((b) => b.braces !== 0 || b.parens !== 0);
      const kept = uneven ? (branches.find((b) => !b.never) ?? branches[0]) : null;
      if (uneven) drop.push(...branches.filter((b) => b !== kept));
      const outer = open.at(-1)?.at(-1);
      if (outer) for (const b of uneven ? [kept] : branches) (outer.braces += b.braces), (outer.parens += b.parens);
    }
  }
  if (directives.length === 0) return code;
  const parts = [];
  let done = 0;
  const cuts = [...directives.map((m) => ({ from: m.index, to: m.index + m[0].length })), ...drop].sort((a, b) => a.from - b.from);
  for (const { from, to } of cuts) {
    // One inside a branch already dropped.
    if (to <= done) continue;
    parts.push(code.slice(done, Math.max(done, from)), blank(code.slice(Math.max(done, from), to)));
    done = to;
  }
  return parts.join("") + code.slice(done);
}

const ACCESS = /(?:^|[\s;{}])(public|private|protected|signals|Q_SIGNALS)(?:[ \t]+(?:slots|Q_SLOTS))?\s*$/;

/** The functions `ended` declares. Only one under a comment, or against one that is, can be documented, and the rest are most of a header. */
function promisedIn(source, text, ended) {
  const promised = [];
  for (const { from, to, within, shape } of ended) {
    if (promised.at(-1)?.past !== from - 1 && !/\/[/*]/.test(source.slice(from, to))) continue;
    const def = headerOf(text, from, to, shape);
    // `extern "C" void SYMBOL(name)(int)` is named by a macro, and so is every other it writes.
    if (!def?.name || def.kind !== "fn" || /^\s*\(/.test(text.slice(closing(text, text.indexOf("(", def.at)), to))) continue;
    promised.push({ ...def, head: startOf(text, def), before: text.slice(def.head, def.at), container: def.owner ?? within, past: to });
  }
  return promised;
}

/**
 * The definitions of a brace language that no function holds, each found by the header its body opens after, and every
 * body there is, for what a rule finds in them. Where the shape `declares`, a function whose header ends in a semicolon
 * and that a comment may document is `promised`, ending at `past`: it is written out somewhere else.
 */
export function byBraces(source, code, shape, tick) {
  // Apex takes `Class` for `class`, and a name is read off this copy, so the words that declare are all that change in it.
  const plain = shape.caseless ? code.replace(/\b(?:class|interface|enum)(?=\s+\w)/gi, (word) => word.toLowerCase()) : code;
  const text = shape.preprocessor ? withoutDirectives(source, plain) : plain;
  const found = [];
  // The statements outside every function that a semicolon ends and that hold a parenthesis.
  const ended = [];
  const bodies = [];
  const open = [];
  const labels = shape.preprocessor && !shape.guess;
  const inType = { ...shape, inType: true };
  const outOfType = { ...shape, inType: false };
  const add = (def, container) => found.push({ ...def, head: startOf(text, def), before: text.slice(def.head, def.at), container, hidden: labels && open.at(-1)?.access === "private", ...(open.some((d) => d.nameless) ? { sealed: true } : {}) });
  const holder = () => open.findLast((d) => d.name)?.name ?? null;
  const close = (body, to) => bodies.push({ from: body.at, to, kind: body.kind, name: body.name });
  let from = 0;
  let depth = 0;
  // The first `=>` of the statement outside every bracket: what follows it is a value.
  let arrow = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    tick();
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth = Math.max(0, depth - 1);
    else if (c === "=" && shape.arrows && depth === 0 && arrow < from && text[i + 1] === ">") arrow = i;
    else if (c === "{" && (depth > 0 || arrow >= from)) {
      // Dart's named parameters, a value in an argument list, or the map a `=>` answers: the header goes on past it.
      open.push({ kind: "block", name: null, at: i, depth, from, arrow });
      depth = 0;
    } else if (c === "{") {
      const top = open.at(-1);
      // Inside a function, an initializer or a block nothing is anybody else's.
      const outer = top === undefined || TYPES.has(top.kind);
      const def = outer ? headerOf(text, from, i, top !== undefined && top.kind !== "module" && top.name !== null ? inType : outOfType) : null;
      if (def?.name) add({ ...def, body: i }, def.owner ?? holder());
      open.push({ kind: def?.kind ?? "block", name: def?.name ?? null, typedef: def?.typedef === true, head: def?.head, access: def?.access, at: i, depth, nameless: shape.preprocessor === true && outer && !def?.name && NAMELESS.test(text.slice(Math.max(from, i - 100), i)) });
      depth = 0;
      from = i + 1;
    } else if (c === "}") {
      const closed = open.pop();
      if (closed) close(closed, i);
      depth = closed?.depth ?? 0;
      from = closed?.from ?? i + 1;
      arrow = closed?.arrow ?? -1;
      if (closed?.typedef) {
        const named = /^[\s*]*(?:__attribute__\s*\(\(.*?\)\)\s*)?([A-Za-z_]\w*)\s*[;,]/.exec(text.slice(from, from + 200));
        if (named && named[1] !== closed.name) found.push({ name: named[1], kind: "type", at: from + named[0].lastIndexOf(named[1]), head: closed.head, before: "", container: holder() });
      }
    } else if (c === ":" && depth === 0 && text[i + 1] !== ":" && text[i - 1] !== ":") {
      const label = ACCESS.exec(text.slice(Math.max(from, i - 60), i));
      if (label && open.length) open.at(-1).access = label[1];
      if (label) from = i + 1;
    } else if (c === "\n" && shape.newlines && depth === 0) {
      if (!GOES_ON_BELOW.test(text.slice(i + 1, i + 200)) && !/[=,&|+(]\s*$/.test(text.slice(Math.max(from, i - 200), i))) from = i + 1;
    } else if (c === ";" && depth === 0) {
      const top = open.at(-1);
      if (shape.declares && (top === undefined || TYPES.has(top.kind)) && text.slice(from, i).includes("(")) ended.push({ from, to: i, within: holder(), shape: top !== undefined && top.kind !== "module" && top.name !== null ? inType : outOfType });
      if (shape.arrows && (top === undefined || TYPES.has(top.kind))) {
        // `int sum(int a, int b) => a + b;` is a definition whose body is an expression.
        // Its `class A extends B;` is a whole class too.
        const answers = arrow >= from;
        const def = headerOf(text, from, answers ? arrow : i, top !== undefined && top.name !== null ? inType : outOfType);
        if (def?.name && (answers ? def.kind === "fn" : def.kind === "class")) add(def, holder());
      }
      from = i + 1;
    }
  }
  for (const body of open) close(body, text.length);
  return { found, bodies, promised: promisedIn(source, text, ended) };
}

/**
 * What a rule found, each in the innermost named body around it. One a function or a block holds is left out, and a macro
 * is the file's. In a language nobody described only a function is known to hide what is in it: yacc's `%{` opens the file's own code.
 */
export function inBodies(flat, bodies, { guess }) {
  bodies.sort((a, b) => a.from - b.from);
  const open = [];
  let next = 0;
  const kept = [];
  for (const def of flat) {
    for (; bodies[next]?.from < def.at; next++) {
      const { from, to, kind, name } = bodies[next];
      while (open.length && open.at(-1).to < from) open.pop();
      const around = open.at(-1);
      open.push({ to, name: name ?? around?.name ?? null, hides: around?.hides || (guess ? kind === "fn" : !TYPES.has(kind)) });
    }
    while (open.length && open.at(-1).to < def.at) open.pop();
    if (/^\s*#/.test(def.before)) kept.push({ ...def, container: null });
    else if (!open.at(-1)?.hides) kept.push({ ...def, container: open.at(-1)?.name ?? null });
  }
  return kept;
}
