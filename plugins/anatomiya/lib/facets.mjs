/**
 * What one file says about itself: what it pulls in, what it hands out, and
 * which vocabulary it is written in.
 *
 * Not a dimension. A dimension asks whether a site conforms to what the rest of
 * the repository does, and every answer here is about this file alone, so
 * nothing is compared, gated or counted against a denominator. A directory's
 * purpose is a claim about what its files import and export together, and that
 * question needs the raw answers before any of them are pooled.
 *
 * Asked where each tree already is, for the same reason the dimensions are: the
 * JavaScript tree never crosses the process boundary and the Ruby bridge drops
 * its own the moment it has answered, so there is no second pass to run this
 * in. What is kept is this object, a few strings per file.
 */
import { walk, isFunctionLike, value } from "./walk.mjs";
import { commentAbove, docLine, GIVES_A_VALUE, lineAt, lineStarts, paramsText, symbol, wordOf } from "./symbols.mjs";
import { constName, args } from "./ruby-walk.mjs";
import { MINITEST_NAME } from "./test-shape.mjs";

/**
 * The module that names a test runner, and the runner it names.
 *
 * The import is the evidence, not the path: a repository can put its tests in
 * `test/`, beside the source, or in neither, and a `*.spec.tsx` under `src/` is
 * ordinary in one repository and unheard of in the next. What a test file
 * always does is import the thing that runs it.
 */
export const TEST_RUNNER_MODULES = new Map([
  ["vitest", "vitest"],
  ["jest", "jest"],
  ["@jest/globals", "jest"],
  ["mocha", "mocha"],
  ["chai", "chai"],
  ["ava", "ava"],
  ["tap", "tap"],
  ["node:test", "node:test"],
  ["cypress", "cypress"],
  ["qunit", "qunit"],
  ["@playwright/test", "playwright"],
  ["playwright", "playwright"],
]);

// The globals a runner injects, for the file that imports nothing because its
// runner puts these in scope: mocha and jest both do, and cypress only does.
const TEST_CALLS = new Set(["describe", "it", "test", "cy"]);

const isRelative = (m) => m.startsWith("./") || m.startsWith("../") || m === "." || m === "..";

// oxc spells a string literal `Literal`, and the other spelling is what every
// Babel-shaped tree calls the same node.
const stringValue = (n) =>
  n && (n.type === "Literal" || n.type === "StringLiteral") && typeof n.value === "string"
    ? n.value
    : null;

/**
 * The identifier a call chain starts from, or null where it starts anywhere
 * else.
 *
 * A table-driven case calls what a call returned: `test.each([...])("x", fn)`
 * has a CallExpression for its callee, `it.only.each` a MemberExpression on a
 * MemberExpression, and the tagged-template form a TaggedTemplateExpression.
 * Reading one level deep saw no name in any of them, so a file of nothing but
 * `describe.each` cases lost its runner label while importing vitest.
 */
function calleeRoot(node) {
  let n = node;
  for (;;) {
    if (n?.type === "Identifier") return n.name;
    if (n?.type === "CallExpression") n = n.callee;
    else if (n?.type === "MemberExpression") n = n.object;
    else if (n?.type === "TaggedTemplateExpression") n = n.tag;
    else return null;
  }
}

/**
 * The left-hand side of a CommonJS export, or null for any other assignment.
 *
 * `module.exports` answers the empty string, because what it publishes is
 * decided by the right-hand side rather than by the name; `exports.foo` and
 * `module.exports.foo` answer `foo`. A computed member spells an expression and
 * names nothing this can read.
 */
function cjsTarget(node) {
  if (!node || node.type !== "MemberExpression" || node.computed) return null;
  const name = node.property?.name ?? null;
  const o = node.object;
  if (o?.type === "Identifier" && o.name === "module" && name === "exports") return "";
  if (o?.type === "Identifier" && o.name === "exports" && name) return name;
  if (cjsTarget(o) === "" && name) return name;
  return null;
}

const ANONYMOUS_VALUE = new Set(["FunctionExpression", "ArrowFunctionExpression", "ClassExpression"]);

/**
 * The names one CommonJS assignment publishes, and the locals it publishes them
 * from.
 *
 * The two are different questions here for the reason they are in ESM:
 * `module.exports = { public: helper }` hands out `public` and spends the local
 * `helper`, which is the name an unexported helper has to be told apart from.
 * A right-hand side this cannot name, `module.exports = require("./x")` or a
 * call, publishes nothing rather than a guess.
 */
function takeCjsExport(node, exports, exportedLocals) {
  if (node.operator !== "=") return;
  const target = cjsTarget(node.left);
  if (target === null) return;
  // `module.exports = exports = {...}` points both names at one object, and
  // what it publishes is at the end of the chain rather than beside the first.
  let right = node.right;
  while (right?.type === "AssignmentExpression" && right.operator === "=") right = right.right;

  if (target !== "") {
    exports.push(target);
    if (right?.type === "Identifier") exportedLocals.add(right.name);
    return;
  }

  if (right?.type === "ObjectExpression") {
    for (const p of right.properties ?? []) {
      if (p.computed || (p.type !== "Property" && p.type !== "ObjectProperty")) continue;
      // An accessor is read through the object rather than defined under that
      // name here, and the usual shape is a lazy `require` whose export belongs
      // to the module it names.
      if (p.kind === "get" || p.kind === "set") continue;
      const key = p.key?.name ?? (typeof p.key?.value === "string" ? p.key.value : null);
      if (key === null) continue;
      exports.push(key);
      if (p.value?.type === "Identifier") exportedLocals.add(p.value.name);
    }
    return;
  }

  // Whatever a file assigns whole is what importing it gives you, which is what
  // `default` names on the other side of the same question.
  if (right?.type === "Identifier") {
    exports.push("default");
    exportedLocals.add(right.name);
  } else if (right && ANONYMOUS_VALUE.has(right.type)) {
    exports.push("default");
  }
}

// Every node the parser only ever emits for a type. `TS` is the prefix oxc uses
// for Flow's shapes too, since the TypeScript grammar is what reads them.
const TYPE_SYNTAX = /^TS[A-Z]/;

/**
 * The Ruby facets as a visitor riding `collectHits`'s walk. A throw on a node,
 * or from the walk, is left in `error`, and `done` answers with it rather than
 * with facets read off part of a tree.
 */
function visitorOf(node, done) {
  const visitor = {
    node,
    done: () => {
      if (visitor.error) throw visitor.error;
      return done();
    },
  };
  return visitor;
}

const MAKES_A_VALUE = new RegExp(`^(?:${GIVES_A_VALUE})$`);
const WRAPPERS_MOST = 4;

/** Whether `callee` is a method of what another call made, `z.string().refine`, which goes on building that value. */
function buildsOn(callee) {
  let at = callee.type === "MemberExpression" ? value(callee.object) : null;
  while (at?.type === "MemberExpression") at = value(at.object);
  return at?.type === "CallExpression" || at?.type === "NewExpression";
}

/**
 * The function a binding holds, as `{ fn, takes }`, or null where this can tell of none: one written in place, or one
 * handed to a call that wraps it, `memo(forwardRef((props, ref) => ...))`. `takes` says whether its parameters are the
 * wrapper's too, which holds of a first argument alone: `memo(Row, (prev, next) => ...)` takes no `prev`, and the
 * empty list of `lazy(() => import("./Page"))` says nothing of the page.
 */
function functionOf(node, wrappers = WRAPPERS_MOST, wrapped = false) {
  const made = value(node);
  if (!made) return null;
  if (isFunctionLike(made)) return { fn: made, takes: !wrapped || made.params.length > 0 };
  if (made.type !== "CallExpression" || wrappers === 0 || buildsOn(made.callee)) return null;
  const called = made.callee.property?.name ?? made.callee.name;
  if (MAKES_A_VALUE.test(called)) return null;
  // `Object.assign(fn, { Item })` is its first argument, whatever else it is given.
  for (const [i, arg] of (called === "assign" ? made.arguments.slice(0, 1) : made.arguments).entries()) {
    const held = functionOf(arg, wrappers - 1, true);
    if (held !== null) return { fn: held.fn, takes: held.takes && i === 0 };
  }
  return null;
}

/** What `res.json`, `View.prototype.lookup` or `$.fn.modal` is written on, as its parts, or null where any part is computed. */
function ownerOf(member) {
  const parts = [];
  let at = member.object;
  for (; at?.type === "MemberExpression" && !at.computed && at.property.type === "Identifier"; at = at.object) parts.unshift(at.property.name);
  if (at?.type !== "Identifier") return null;
  if (parts.at(-1) === "prototype") parts.pop();
  return [at.name, ...parts];
}

/**
 * `program` for the walk, `module` for the parser's own record of the imports
 * and exports it saw. The record is already built and was being discarded.
 * `source`, the text the tree was read off, asks for the file's `symbols`; in a `component`'s script a call is read as
 * the state it makes, `createQuery(() => ...)` or `computed(() => ...)`, and as no function.
 *
 * Its own walk, ahead of the rows', because the facets choose which rows the
 * file gets. It costs 502ms of `parseFile` beside the rows' 4,269ms on
 * a measured React front end's 2,486 files. A build that rode the rows' walk had
 * every row the file could get walk before the facets ruled any out, 32 where
 * a file on this repository walks 25, and its workers' CPU rose 9% there with
 * the scan's wall flat.
 */
export function jsFacets({ program, module: mod, source = null, component = false }) {
  const imports = [];
  // Which of the entries above still run: a statement where every specifier is
  // `isType` (an `import type`, or every named specifier carrying `type`)
  // never reaches the runtime, so it can never be what runs the file, even
  // though it still belongs on the imports list a reader sees.
  const valueImports = new Set();
  for (const s of mod?.staticImports ?? []) {
    const names = s.entries.map((e) =>
      e.importName.kind === "Default"
        ? "default"
        : e.importName.kind === "NamespaceObject"
          ? "*"
          : e.importName.name
    );
    const entry = { module: s.moduleRequest.value, names, relative: isRelative(s.moduleRequest.value) };
    imports.push(entry);
    if (s.entries.length === 0 || s.entries.some((e) => !e.isType)) valueImports.add(entry);
  }

  const exports = [];
  // What a name is exported as, and what it is called here, are different
  // questions: `export { a as b }` publishes `b` and shadows the local `a`,
  // which is the name an unexported helper has to be told apart from.
  const exportedLocals = new Set();
  // What a barrel hands on from another module: `*` for `export * from`, or the names as
  // `[imported, exported]`. `export * as ns` is a namespace object, which names no helper.
  const reexports = [];
  for (const s of mod?.staticExports ?? []) {
    const named = new Map();
    for (const e of s.entries) {
      if (e.exportName.kind === "Default") exports.push("default");
      else if (e.exportName.kind === "Name" && e.exportName.name) exports.push(e.exportName.name);
      if (e.localName?.name) exportedLocals.add(e.localName.name);
      const from = e.moduleRequest?.value;
      if (typeof from !== "string") continue;
      if (e.importName.kind === "AllButDefault") reexports.push({ module: from, names: "*" });
      else if (e.importName.kind === "Name" && e.exportName.kind === "Name") {
        if (!named.has(from)) named.set(from, []);
        named.get(from).push([e.importName.name, e.exportName.name]);
      }
    }
    for (const [module, names] of named) reexports.push({ module, names });
  }

  let jsx = false;
  // Whether this file carries type syntax of its own. The extension is a proxy
  // and it is wrong on Flow: a `.js` file annotated `// @flow` declares return
  // types the same way a `.ts` file does, and a row whose question is the
  // annotation has to ask it there too. Asked of the tree, which knows.
  let typed = false;
  let testCalls = false;
  // Whether a runner's own word is called anywhere, not just at the top level:
  // Ember nests `test(...)` one level inside `acceptance(...)`, and that still
  // declares a case. `testCalls` below stays top-level-only, the claim it has
  // always been; this is the looser question the runner label now needs
  // answered before an import edge alone can set it.
  let declaresTest = false;
  // Names, not a count: a `module.exports = { helper }` sits at the foot of the
  // file and the function it publishes was walked past long before it.
  const helpers = [];
  const symbols = [];
  const starts = source === null ? null : lineStarts(source);
  const functionIn = (node) => functionOf(node, component ? 0 : WRAPPERS_MOST);
  const define = (id, kind, at, fn = null, container = null, documented = at) => {
    if (starts === null || typeof id?.name !== "string") return;
    const line = lineAt(starts, at.start);
    const params = fn?.params ? `(${fn.params.length ? source.slice(fn.params[0].start, fn.params.at(-1).end) : ""})` : null;
    symbols.push(symbol(id.name, kind, line, container, paramsText(params), docLine(commentAbove(source, starts, lineAt(starts, documented.start)))));
  };
  // `res.json = function (obj) {}` gives an object a method, and `exports.f = () => {}` defines `f` as surely as a
  // declaration does. A module's whole export has no name of its own.
  const defineAssigned = (statement) => {
    const lefts = [];
    let right = statement.expression;
    for (; right.type === "AssignmentExpression" && right.operator === "="; right = right.right) lefts.push(right.left);
    const made = lefts.length ? functionIn(right) : null;
    if (made === null) return;
    for (const left of lefts) {
      if (left.type !== "MemberExpression" || left.computed) continue;
      const exported = cjsTarget(left);
      const owner = exported === null ? ownerOf(left) : null;
      if (exported) define(left.property, "fn", left, made.takes ? made.fn : null, null, statement);
      else if (owner !== null) define(left.property, "method", left, made.takes ? made.fn : null, wordOf(owner), statement);
    }
  };

  const node = (n, ctx) => {
    if (n.type === "JSXElement" || n.type === "JSXFragment") jsx = true;
    if (!typed && TYPE_SYNTAX.test(n.type)) typed = true;

    if (n.type === "ExpressionStatement" && n.expression?.type === "CallExpression") {
      const name = calleeRoot(n.expression.callee);
      if (TEST_CALLS.has(name)) {
        declaresTest = true;
        if (ctx.enclosing === null) testCalls = true;
      }
    }

    // A method of a class the module itself declares, by a name a caller can write: not `[key]` or `#hidden`.
    // `handleOpen = (event) => {}` is how a class written for React declares one, and `onScroll = debounce(() => {})` another.
    if (((n.type === "MethodDefinition" && n.kind === "method") || n.type === "PropertyDefinition") && !n.computed && n.key?.type !== "PrivateIdentifier" && ctx.stack.length === 1 && ctx.cls?.id) {
      const made = n.type === "MethodDefinition" ? { fn: n.value, takes: true } : functionIn(n.value);
      if (made !== null) define(n.key, "method", n, made.takes ? made.fn : null, ctx.cls.id.name);
    }

    // Everything below is a claim about the module's own top level, and
    // `enclosing` is null there and nowhere else.
    if (ctx.enclosing !== null) return;

    if (n.type === "ExpressionStatement") defineAssigned(n);
    if (n.type === "FunctionDeclaration") define(n.id, "fn", n, n);
    else if (n.type === "ClassDeclaration") define(n.id, "class", n);
    else if (n.type === "TSInterfaceDeclaration" || n.type === "TSTypeAliasDeclaration" || n.type === "TSEnumDeclaration") define(n.id, "type", n);
    else if (n.type === "VariableDeclarator" && n.id?.type === "Identifier") {
      const made = functionIn(n.init);
      if (made !== null) define(n.id, "fn", n, made.takes ? made.fn : null);
    }

    if (n.type === "VariableDeclarator" && n.init?.type === "CallExpression" && n.init.callee?.name === "require") {
      const m = stringValue(n.init.arguments?.[0]);
      if (m !== null) {
        const names =
          n.id.type === "ObjectPattern" ? n.id.properties.map((p) => p.key?.name).filter(Boolean) : ["default"];
        const entry = { module: m, names, relative: isRelative(m) };
        imports.push(entry);
        valueImports.add(entry);
      }
    }

    if (n.type === "ExpressionStatement" && n.expression?.type === "AssignmentExpression") {
      takeCjsExport(n.expression, exports, exportedLocals);
    }

    if (n.type === "FunctionDeclaration" && n.id) helpers.push(n.id.name);
    if (n.type === "VariableDeclarator" && n.id?.type === "Identifier" && n.init && isFunctionLike(n.init)) {
      helpers.push(n.id.name);
    }
  };

  const done = () => {
    const inlineHelpers = helpers.filter((name) => !exportedLocals.has(name)).length;

    // An import edge alone used to be enough: a config file importing
    // `defineConfig`, or a page object importing only a type, took the runner's
    // label with no case anywhere in the file. Requiring `declaresTest` costs
    // nothing a real spec had, since every runner's own words are exactly what
    // `TEST_CALLS` already looks for.
    let testRunner = null;
    if (declaresTest) {
      for (const i of imports) {
        if (!valueImports.has(i) || !TEST_RUNNER_MODULES.has(i.module)) continue;
        testRunner = TEST_RUNNER_MODULES.get(i.module);
        break;
      }
    }

    return {
      jsx,
      typed,
      imports,
      exports,
      testRunner,
      testCalls,
      inlineHelpers,
      // Absent unless true: it crosses the process boundary once per file and
      // almost every file holds something.
      ...(program.body?.length ? {} : { empty: true }),
      ...(reexports.length ? { reexports } : {}),
      ...(symbols.length ? { symbols } : {}),
    };
  };

  walk(program, node);
  return done();
}

/**
 * The Ruby test DSLs, which is what a `.rb` file carries instead of an import.
 *
 * Ruby names its runner in the Gemfile and reaches it through `spec_helper`,
 * so there is no per-file import to read the way there is in JavaScript. What
 * every test file does carry is the vocabulary it declares its cases in.
 */
const RSPEC_CALLS = new Set(["describe", "context", "feature", "shared_examples", "it"]);

// `test "x" do` is how Rails and minitest declare a case without a `def`, and
// `test_name "x" do` is Beaker's own spelling of the same shape for a Puppet
// acceptance scenario.
const RUBY_TEST_CALLS = new Set([...RSPEC_CALLS, "test", "test_name"]);

/**
 * The base classes a minitest file inherits, matched on the tail so a
 * `Rails::` or an application prefix still lands. Beside `Minitest::Test` and
 * `ActiveSupport::TestCase`, an integration, controller, job, mailer, view and
 * system test each name their own, and so do ActionCable's three and
 * ActionMailbox's.
 *
 * The list is what a repository has been seen to inherit, not a count of what
 * Rails ships. It said six and called that Rails's own number, and whitehall
 * inherits a seventh in 16 declarations. A missing entry reads a minitest file
 * as RSpec, so add to it on evidence rather than defending a total.
 */
export const MINITEST_SUPERCLASSES = [
  "Minitest::Test",
  "ActiveSupport::TestCase",
  "ActionDispatch::IntegrationTest",
  "ActionController::TestCase",
  "ActiveJob::TestCase",
  "ActionMailer::TestCase",
  "ActionView::TestCase",
  "ActionDispatch::SystemTestCase",
  "ActionCable::TestCase",
  "ActionCable::Channel::TestCase",
  "ActionCable::Connection::TestCase",
  "ActionMailbox::TestCase",
];

const isMinitestClass = (node) =>
  node?.t === "class" && MINITEST_SUPERCLASSES.some((s) => (constName(node.superclass) ?? "").endsWith(s));

// The name minitest gives its own classes, for the file that inherits from a
// base this list does not carry and sits outside any test directory.
const namedAsTest = (node) => /Test$/.test(constName(node?.name) ?? node?.name ?? "");

/**
 * Whether the file's own path claims it is a minitest file.
 *
 * The second half of the `def test_*` rule, and the reason it needs one:
 * `def test_connection` is ordinary Ruby, and a service that exposes one is not
 * a test. Measured, it put `6 minitest specs` on a measured Rails API's
 * `app/services` and `3` on discourse's `lib`. Minitest's own convention is the
 * `_test.rb` suffix under `test/`, so a file wearing either is taken at its
 * word. The directory half only trusts the tree's own top: Homebrew keeps its
 * whole app under `Library/Homebrew`, and a `def test_each` three directories
 * under ITS `test/` was an RSpec helper, not a minitest one.
 */
const minitestByPath = (rel) => {
  const path = String(rel ?? "");
  if (MINITEST_NAME.test(path)) return true;
  return path.split("/")[0] === "test";
};

// minitest/spec writes its cases in `describe` and `it` too, so those two
// words alone do not name RSpec. The words RSpec has and minitest/spec does
// not still do.
const SPEC_DSL_SHARED = new Set(["describe", "it"]);

// A `require` of minitest itself, `minitest/autorun` and `minitest/spec` among
// them: what a spec-DSL file outside the test tree carries instead of a path.
const requiresMinitest = (n) =>
  n.t === "call" &&
  !n.receiver &&
  n.name === "require" &&
  /^minitest(\/|$)/.test(args(n)[0]?.t === "string" ? (args(n)[0].unescaped ?? "") : "");

const isConst = (n) => n?.t === "constant_read" || n?.t === "constant_path";

/** A constant as written, `::` kept where it is rooted, or null where any part of it is computed. */
function writtenConst(n) {
  if (n.t === "constant_read") return n.name ?? null;
  if (!n.parent) return `::${n.name}`;
  const parent = isConst(n.parent) ? writtenConst(n.parent) : null;
  return parent === null ? null : `${parent}::${n.name}`;
}

// The calls that hand back an instance of the class they are made on, so a call on what they return is an instance method's.
const INSTANCE_OF = new Set(["new", "instance"]);

/**
 * The modules a reference sits in, innermost first, as Ruby's own `Module.nesting` lists them: a
 * class written `A::B` inside `M` adds `M::A::B` and no `M::A`.
 */
function nestingOf(stack) {
  const fulls = [];
  for (const decl of stack) {
    if ((decl.t !== "class" && decl.t !== "module") || !isConst(decl.constant_path)) continue;
    const written = writtenConst(decl.constant_path);
    if (written === null) continue;
    const outer = fulls.at(-1);
    fulls.push(written.startsWith("::") ? written.slice(2) : outer ? `${outer}::${written}` : written);
  }
  return fulls.reverse();
}

/**
 * What a Ruby file reaches for by name, which is how Ruby imports: one `{ const, nesting, name }`
 * per constant written, where `name` adds the method called on it, `.call` on the class itself and
 * `#local_url?` on what its `new` or `instance` hands back. A class's own name is no reference to
 * it, and a constant reached through anything computed names nothing. A method called with no
 * receiver is left out: a Rails helper module's are called from views, which no scan reads, and
 * from other helpers, which sit in its own directory.
 */
function rubyRefs() {
  const refs = [];
  const seen = new Set();
  const consumed = new WeakSet();
  const consume = (n) => {
    for (let at = n; isConst(at); at = at.parent) consumed.add(at);
  };
  const add = (constNode, nesting, member) => {
    consume(constNode);
    const written = writtenConst(constNode);
    if (written === null) return;
    const name = `${written.replace(/^::/, "")}${member}`;
    const key = `${written}\0${nesting.join(",")}\0${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ const: written, nesting, name });
  };
  const defines = new Set();
  const symbols = [];
  const node = (n, ctx) => {
    if (n.t === "def" && typeof n.name === "string") defines.add(n.name);
    if (ctx.fn === null && (n.t === "def" || n.t === "class" || n.t === "module")) {
      const lastOf = (path) => constName(path)?.split("::").at(-1) ?? null;
      const name = n.t === "def" ? n.name : lastOf(n.constant_path);
      const container = ctx.cls ? lastOf(ctx.cls.constant_path) : null;
      const kind = n.t === "module" ? "module" : n.t === "class" ? "class" : container ? "method" : "fn";
      if (typeof name === "string") symbols.push(symbol(name, kind, n.line, container, n.t === "def" ? paramsText(`(${n.sig ?? ""})`) : null, docLine(n.doc)));
    }
    if (consumed.has(n)) return;
    if (n.t === "class" || n.t === "module") {
      if (isConst(n.constant_path)) consume(n.constant_path);
      // Read in the scope around the class, which the walk has not entered yet: `< Base` and `< Struct.new(...)`.
      const outer = nestingOf(ctx.stack);
      if (isConst(n.superclass)) add(n.superclass, outer, "");
      else if (n.superclass?.t === "call" && isConst(n.superclass.receiver)) {
        consumed.add(n.superclass);
        add(n.superclass.receiver, outer, `.${n.superclass.name}`);
      }
    } else if (n.t === "call") {
      const r = n.receiver;
      if (isConst(r)) add(r, nestingOf(ctx.stack), `.${n.name}`);
      else if (r?.t === "call" && INSTANCE_OF.has(r.name) && isConst(r.receiver)) {
        consumed.add(r);
        add(r.receiver, nestingOf(ctx.stack), `#${n.name}`);
      }
    } else if (isConst(n)) add(n, nestingOf(ctx.stack), "");
  };
  return { node, refs, defines, symbols };
}

/** What `jsFacets` is for a Ruby tree: a visitor for the Ruby walk. */
export function rubyFacets(program, rel = "") {
  const reached = rubyRefs();
  let rspec = false;
  // RSpec's words other than the two minitest/spec shares, or a call made on
  // `RSpec` itself: either names RSpec whatever the path says.
  let rspecOnly = false;
  let specDsl = false;
  let minitestRequired = false;
  let minitest = false;
  let beaker = false;
  let testCalls = false;

  const node = (n, ctx) => {
    reached.node(n, ctx);
    // Inside a `def` the call runs when that method does and declares no case:
    // errbit writes its spec macros as plain methods holding `context ... do`.
    // A class or module body is where RSpec's own describes sit and stays a site.
    if (n.t === "call" && n.block && n.arguments && ctx.fn === null && RUBY_TEST_CALLS.has(n.name)) {
      // The block is what separates the DSL from a method sharing its name (an
      // Interactor reads `context.amount`), and the argument is what separates
      // it from a bare block (a FactoryBot attribute reads `context { "tags" }`,
      // no description). A receiver other than `RSpec` is somebody else's
      // method for the same reason.
      const bare = !n.receiver || constName(n.receiver) === "RSpec";
      if (bare && n.name === "test") {
        // `ActiveSupport::Testing::Declarative` only runs mixed into a class
        // or module; a bare top-level `test` call is not Rails's macro. A class
        // body alone is not enough either: `test` is an ordinary word, and an
        // in-house rules engine naming its conditions with the same shape read
        // three authorization classes as minitest specs. So the macro asks for
        // the evidence `def test_*` already asks for, plus the name minitest
        // gives its own classes.
        if (ctx.cls && (isMinitestClass(ctx.cls) || minitestByPath(rel) || namedAsTest(ctx.cls))) {
          minitest = true;
          testCalls = true;
        }
      } else if (bare && n.name === "test_name") {
        beaker = true;
        testCalls = true;
      } else if (bare) {
        testCalls = true;
        if (RSPEC_CALLS.has(n.name)) {
          rspec = true;
          if (n.receiver || !SPEC_DSL_SHARED.has(n.name)) rspecOnly = true;
          else specDsl = true;
        }
      }
    }
    if (requiresMinitest(n)) minitestRequired = true;
    if (isMinitestClass(n)) minitest = true;
    // The method name alone says nothing, so the class it is in or the file it
    // is in has to say the rest.
    if (n.t === "def" && n.name?.startsWith("test_") && ctx.cls) {
      if (isMinitestClass(ctx.cls) || minitestByPath(rel)) {
        minitest = true;
        testCalls = true;
      }
    }
  };

  const done = () => {
    // Bare `describe` and `it` with nothing RSpec-only beside them are
    // minitest/spec where the file says minitest some other way: by its path, as
    // `test/models/user_test.rb` does, or by requiring minitest. Asked after the
    // walk, since the require can sit anywhere above the first case.
    if (specDsl && !rspecOnly && (minitestRequired || minitestByPath(rel))) {
      minitest = true;
    }

    // The superclass wins over the calls, because shoulda-context writes
    // `context` blocks inside an `ActiveSupport::TestCase` and that file is
    // minitest whatever vocabulary its bodies are in. Beaker last: `test_name`
    // never co-occurs with either of the other two.
    return {
      testRunner: minitest ? "minitest" : rspec ? "rspec" : beaker ? "beaker" : null,
      testCalls,
      // Absent unless true, for the reason the JavaScript side spells out.
      ...(program.statements?.body?.length ? {} : { empty: true }),
      ...(reached.refs.length ? { refs: reached.refs } : {}),
      // The methods a file defines, which is what a reference calling one of them is named by.
      ...(reached.defines.size ? { defines: [...reached.defines].sort() } : {}),
      ...(reached.symbols.length ? { symbols: reached.symbols } : {}),
    };
  };

  return visitorOf(node, done);
}
