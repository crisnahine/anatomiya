import { createRequire } from "node:module";

import { exportLetIsProp, holdsTypeSyntax, spokenIn } from "./langs.mjs";
import { outsideTestsFor } from "./test-shape.mjs";

/**
 * One walk over an oxc program that yields, for every node, the chain of
 * declarations enclosing it.
 *
 * Scope attribution is the reason the engine is a real parser rather than a
 * syntax matcher: a pattern matcher returns matches with no field naming the
 * containing function, so every per-method claim needs a second pass and a
 * byte-offset interval join. Here the walk maintains it.
 *
 * Walking outermost-first also gives containment collapse for free: a nested
 * match is visited after the node that contains it, so the outer one wins
 * without a separate dedup pass.
 */

const DECL = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ClassDeclaration",
  "ClassExpression",
  "MethodDefinition",
  "PropertyDefinition",
  "AccessorProperty",
]);

const SKIP = new Set(["start", "end", "type", "loc", "range", "parent"]);

/**
 * Which properties of each node type hold children, published by the parser
 * for all 165 types it emits.
 *
 * Required rather than imported, inside a try: this module is loaded by the
 * worker before the parser is, and an absent `oxc-parser` has to reach the
 * caller as the install error it is rather than as a worker that will not
 * start. Without the table every node falls back to `Object.keys`, which is
 * what the walk did before and is correct, only slower.
 *
 * Read on the first walk: a worker of another engine imports this module, walks
 * no oxc program, and has no use for the native binding the table comes with.
 */
let published = null;
const childKeysOf = () => {
  if (published === null) {
    try {
      published = createRequire(import.meta.url)("oxc-parser").visitorKeys ?? {};
    } catch {
      published = {};
    }
  }
  return published;
};

// A function carries no name of its own in `class C { m() {} }`, `{ m() {} }`
// or `const m = () => {}`: the name sits on the member or the declarator above
// it. The walk records that binding as it passes so every site inside the body
// still reports a name, rather than each dimension re-deriving it from the
// stack and three of them forgetting to.
const BINDS = new Set([
  "MethodDefinition",
  "PropertyDefinition",
  "AccessorProperty",
  "Property",
  "ObjectProperty",
  "VariableDeclarator",
]);
const NAMED = new WeakMap();

export function declName(node) {
  if (!node) return null;
  if (node.id && node.id.name) return node.id.name;
  // A computed key spells an expression, not a name: in `{ [status]: fn }` the
  // identifier `status` is the variable read, never what the member is called.
  if (node.computed) return NAMED.get(node) ?? null;
  if (node.key && node.key.name) return node.key.name;
  if (node.key && node.key.value != null) return String(node.key.value);
  return NAMED.get(node) ?? null;
}

/**
 * The name a site inside `decl` reports: `Class.method` under the innermost
 * named class around the declaration, the shape the tree rows give, `api.run`
 * for a method of an object literal bound to `api`, and the bare name
 * otherwise. Two classes each holding a `run` are two places. An unnamed
 * function, such as a callback, reports the nearest named declaration around it.
 */
export function whereOf(decl, ctx) {
  if (!decl) return null;
  const name = declName(decl);
  if (name === null) return AROUND.get(decl) ?? null;
  const holder = HOLDER.get(decl);
  if (holder) return `${holder}.${name}`;
  const owner = OWNER.get(decl);
  return owner ? `${owner}.${name}` : name;
}

// Kept per node as the walk passes: a site rescanning its ancestors is
// quadratic in a callback nested a thousand deep. OWNER is the innermost named
// class strictly around a declaration, so a site whose declaration is the class
// reports the class alone.
const AROUND = new WeakMap();
const HOLDER = new WeakMap();
const OWNER = new WeakMap();

// What an object literal passes through on its way to a binding: `{ methods: { run } }`,
// `defineComponent({ ... })` and `base || { ... }` all hold `run` under the binding, not under `methods`.
const THROUGH = new Set([
  "ObjectExpression",
  "ConditionalExpression",
  "LogicalExpression",
  "Property",
  "CallExpression",
  "NewExpression",
  "AwaitExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "ParenthesizedExpression",
]);

/** The name a variable binds the object literal a node sits in to, or null; `above` is the parent's own answer. */
const objectBinding = (parent, above) => {
  if (THROUGH.has(parent.type)) return above;
  return parent.type === "VariableDeclarator" ? (parent.id.name ?? null) : null;
};

function bind(node, holder) {
  const child = node.value ?? node.init;
  if (!child || typeof child !== "object") return;
  const name = declName(node);
  // `const X = class { m() {} }` is the class `X` its twin `class X { m() {} }` names.
  if (child.type === "ClassExpression") {
    if (name) NAMED.set(child, name);
    return;
  }
  if (!isFn(child)) return;
  if (name) NAMED.set(child, name);
  if (holder) HOLDER.set(child, holder);
}

/**
 * Depth-first walk. `visit(node, ctx)` receives:
 *   ctx.stack     enclosing declaration nodes, outermost first
 *   ctx.ancestors every node above this one, outermost first, blocks included
 *   ctx.enclosing innermost enclosing declaration, or null at module level
 *   ctx.fn        innermost enclosing function-like, or null
 *   ctx.cls       innermost enclosing class, or null
 *   ctx.within    whether any ancestor's type is in the given set
 *
 * A null `enclosing` is how module-level state is identified, so it is a
 * meaningful value rather than a missing one.
 *
 * Both arrays are live and are unwound as the walk leaves a node, so a visitor
 * may read them but must copy anything it keeps past its own call.
 */
export function walk(program, visit) {
  const stack = [];
  const ancestors = [];
  // objectBinding per ancestor, indexed as `ancestors` is, so a member finds its
  // literal's binding without climbing the chain. Set only where it is read.
  const holders = [];
  // Kept on enter and leave so no visitor rescans the ancestors per node: that
  // made a 30,000-operand chain take 12 seconds.
  const fns = [];
  const classes = [];
  // Counted from the first `within` on, so a walk that never asks pays nothing.
  let open = null;
  const within = (types) => {
    if (open === null) {
      open = new Map();
      for (const a of ancestors) open.set(a.type, (open.get(a.type) ?? 0) + 1);
    }
    for (const t of types) if (open.get(t) > 0) return true;
    return false;
  };
  // Explicit work stack, not recursion: an expression chain nests one AST level
  // per operand and measured overflowing the JS stack between 3,000 and 4,000
  // of them. A generated file reaches that, and the RangeError lands in the
  // reducer, where one file would abort the scan of every other. It is also
  // 1.6x faster than the recursive form on a real file.
  const work = [program];
  const childKeys = childKeysOf();

  while (work.length) {
    const node = work.pop();

    if (node === LEAVE) {
      const left = ancestors.pop();
      if (open !== null) open.set(left.type, open.get(left.type) - 1);
      continue;
    }
    if (node === LEAVE_DECL) {
      const left = ancestors.pop();
      if (open !== null) open.set(left.type, open.get(left.type) - 1);
      stack.pop();
      if (isFn(left)) fns.pop();
      else if (isClass(left)) classes.pop();
      continue;
    }
    if (!node || typeof node !== "object") continue;

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) work.push(node[i]);
      continue;
    }
    if (typeof node.type !== "string") continue;

    const isDecl = DECL.has(node.type);
    const depth = ancestors.length;
    const binds = BINDS.has(node.type);
    const reads = depth > 0 && (binds || THROUGH.has(node.type));
    holders[depth] = reads ? objectBinding(ancestors[depth - 1], holders[depth - 1]) : null;
    if (binds) bind(node, holders[depth]);
    const ctx = {
      stack,
      ancestors,
      enclosing: stack.length ? stack[stack.length - 1] : null,
      fn: fns.length ? fns[fns.length - 1] : null,
      cls: classes.length ? classes[classes.length - 1] : null,
      within,
    };

    if (isDecl) {
      const up = ctx.enclosing;
      // Only a class's own members carry its name: a function declared inside a method is its own.
      const own = up !== null && (isClass(up) ? MEMBERS.has(node.type) : MEMBERS.has(up.type) && up.value === node);
      OWNER.set(node, !own ? null : isClass(up) ? declName(up) ?? OWNER.get(up) : OWNER.get(up));
      if (declName(node) === null) {
        AROUND.set(node, up === null ? null : whereOf(up, ctx));
      }
    }

    visit(node, ctx);

    if (isDecl) {
      stack.push(node);
      if (isFn(node)) fns.push(node);
      else if (isClass(node)) classes.push(node);
    }
    ancestors.push(node);
    if (open !== null) open.set(node.type, (open.get(node.type) ?? 0) + 1);
    work.push(isDecl ? LEAVE_DECL : LEAVE);

    // The parser publishes, per node type, exactly which properties hold
    // children. Enumerating the object instead pushed every scalar too: on a
    // measured corpus 63% of the work stack was strings and numbers pushed and
    // discarded one iteration later, and using the published keys visits the
    // same 630,000 nodes 2.5x faster. `Object.keys` stays as the fallback for a
    // node type the table does not know, which no measured file produced.
    const keys = childKeys[node.type];
    if (keys === undefined) {
      const all = Object.keys(node);
      for (let i = all.length - 1; i >= 0; i--) {
        if (SKIP.has(all[i])) continue;
        work.push(node[all[i]]);
      }
      continue;
    }
    for (let i = keys.length - 1; i >= 0; i--) {
      const child = node[keys[i]];
      if (child) work.push(child);
    }
  }
}

/**
 * Visits `root` and the nodes under it that belong to it, in walk order: each
 * declaration nested inside is visited but not entered, so asking this of every
 * function costs one pass over the file however deep they nest.
 */
export function ownNodes(root, visit) {
  const work = [root];
  const childKeys = childKeysOf();
  while (work.length) {
    const node = work.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) work.push(node[i]);
      continue;
    }
    if (typeof node.type !== "string") continue;
    visit(node);
    if (DECL.has(node.type)) continue;
    const keys = childKeys[node.type] ?? Object.keys(node).filter((k) => !SKIP.has(k));
    for (let i = keys.length - 1; i >= 0; i--) work.push(node[keys[i]]);
  }
}

// Popped after a node's children, to undo what entering it pushed.
const LEAVE = Symbol("leave");
const LEAVE_DECL = Symbol("leave-decl");

const isFn = (n) =>
  n.type === "FunctionDeclaration" ||
  n.type === "FunctionExpression" ||
  n.type === "ArrowFunctionExpression";

export const isClass = (n) => n.type === "ClassDeclaration" || n.type === "ClassExpression";

const MEMBERS = new Set(["MethodDefinition", "PropertyDefinition", "AccessorProperty"]);

export const isFunctionLike = isFn;

/**
 * The fields a site carries across the worker boundary, each with the reading
 * that takes it off a hit: a reading that answers undefined leaves the field
 * off the site.
 *
 * One owner for a shape that had three writers. A field a row added to a hit
 * crossed only if the copy in `collectHits` happened to name it, the semantic
 * worker kept its own two-field copy, and nothing held either to what the
 * reducer reads: `nesting` was dropped once, and the base-class row stated
 * nothing. A guard in the tests now reads every field the reducer takes off a
 * site against this table.
 *
 * The node never crosses. The reducer counts sites and names files, never
 * positions, and on the JavaScript side an AST serialises to about 16x the
 * source it came from.
 */
export const HIT_FIELDS = [
  ["conforming", (hit) => !!hit.conforming],
  ["where", (hit) => hit.where ?? null],
  // A learned-class dimension votes with its class; the reducer decides the
  // majority, so conforming is settled there, not here. Truthy: an empty
  // class is no vote.
  ["class", (hit) => (hit.class ? hit.class : undefined)],
  // What this site itself is called, on the rows where a site can be the very
  // thing the area learned: `class X < X` is a NameError, and only the fold
  // knows the learned class.
  ["self", (hit) => (hit.self ? hit.self : undefined)],
  // The scopes a bare constant in this site resolves against, on the rows that
  // learn a class. An empty list is a real answer, the top level, so the key
  // rides on being an array rather than on being truthy: dropped, the
  // base-class row counts `BaseController` inside `module Api::V1` as a second
  // class and states nothing.
  ["nesting", (hit) => (Array.isArray(hit.nesting) ? hit.nesting : undefined)],
  // Which enclosing body a site belongs to, on the rows whose site is the body
  // rather than the construct. Stable within this parse and meaningless
  // outside it, which is all the reducer asks of it.
  ["group", (hit) => hit.group ?? undefined],
  // Which declaration a site belongs to, on the rows whose construct lives in
  // one file by design: a route in a route table.
  ["section", (hit) => (typeof hit.section === "string" ? hit.section : undefined)],
];

/**
 * What a row is handed beside the tree, the file's own side channel, in one
 * shape for every bridge and for the check: `rel`, the path the file was read
 * from; `lang`, its language; `source`, the exact string the tree was parsed
 * from, never the disk buffer (B5), or null where the bridge holds no text (the
 * prism child keeps the file); `comments`, the parser's; `facets`, what the
 * bridge read off the tree before the rows, or null where they ride the rows'
 * own walk (prism). Every field is present, null where a bridge has none, so a
 * row reads the same field in every engine's scan and in the check: one that
 * reads `facets` counts the same sites on both sides.
 */
export const FILE_FIELDS = ["rel", "lang", "source", "comments", "facets"];

export function fileContext({ rel, lang, source = null, comments = [], facets = null }) {
  return { rel, lang, source, comments, facets };
}

/** The site a hit becomes on the far side of the worker boundary. */
function crossing(hit) {
  const site = {};
  for (const [name, read] of HIT_FIELDS) {
    const value = read(hit);
    if (value !== undefined) site[name] = value;
  }
  return site;
}

/**
 * Every dimension's sites for one tree, keyed for the reducer.
 *
 * Here rather than beside the registry it walks, because `dimensions-ruby.mjs`
 * takes the Ruby AST helpers from `ruby.mjs`, so a Ruby bridge that imported
 * the registry back would close a cycle. This module imports only leaves of ours,
 * which is what lets both bridges reach it.
 *
 * One copy, because both parser bridges ran this loop and its one guarantee has
 * to hold in both: a dimension that throws on one odd tree costs that
 * dimension's count for this file, not the file and not the other twenty.
 *
 * A row declaring `visitor` is handed each node of one shared walk instead of
 * walking for itself: about fifty walks a file became one (B49). A throw while
 * making it, on any node, or in its `done` drops that row's sites, the same
 * guarantee a throwing `run` has, and so does a throw from the walk itself: a
 * recursive walker overflows on a deep tree. `walker` is the bridge's own walk.
 *
 * `keepNode` keeps each hit's node beside its crossing fields, for the check,
 * which runs in the parent and places a site by its node.
 *
 * `also` rides the same walk without being a row: a bridge's facets, which it
 * needs whether or not any row was asked for. Each is fed until it throws, or
 * the walk does, and is then left holding that error in `error`, which its own
 * `done` answers with, so it never costs a row its sites.
 *
 * `threw` is handed `[key, message]` for each row a throw cost its sites here:
 * a row that threw and a row with nothing to count answer alike otherwise.
 */
export function collectHits(program, dimensions, extra = {}, { walker = walk, also = [], keepNode = false, threw = null } = {}) {
  const lost = (i, err) => threw?.push([dimensions[i].key, String(err?.message ?? err)]);
  const found = new Array(dimensions.length);
  const visiting = [];
  const site = keepNode ? (hit) => (hit.node === undefined ? crossing(hit) : { ...crossing(hit), node: hit.node }) : crossing;
  // A row that asks nothing of a test file is handed none of its nodes, by the one rule in `test-shape.mjs`,
  // answered once for the file; a rule that throws costs the row asking, as every other throw here does.
  const outsideTests = outsideTestsFor(extra);
  for (let i = 0; i < dimensions.length; i++) {
    const dim = dimensions[i];
    const sites = [];
    const add = (hit) => sites.push(site(hit));
    try {
      if (dim.outsideTests && outsideTests(dim)) continue;
      // The tree's own side channel: the comments the parser reported, the
      // exact string it parsed, and the path it was read from, for the rows
      // whose question the tree alone cannot answer. Same string, never the
      // disk buffer (B5). The path is what a row asking whether this file is
      // the module it is about has to read, and it is the one field neither
      // bridge could derive from the tree.
      if (dim.visitor) visiting.push({ i, sites, v: dim.visitor(program, add, extra) });
      else {
        dim.run(program, add, extra);
        found[i] = sites;
      }
    } catch (err) {
      lost(i, err);
      continue;
    }
  }
  for (const v of also) visiting.push({ v, riding: true });
  if (visiting.length) {
    let live = visiting;
    try {
      walker(program, (node, ctx) => {
        for (let k = 0; k < live.length; k++) {
          try {
            live[k].v.node(node, ctx);
          } catch (err) {
            const row = live[k];
            if (row.riding) row.v.error = err;
            else lost(row.i, err);
            live = live.filter((other) => other !== row);
            k--;
          }
        }
      });
    } catch (err) {
      for (const row of live) {
        if (row.riding) row.v.error = err;
        else lost(row.i, err);
      }
      live = [];
    }
    for (const row of live) {
      if (row.riding) continue;
      try {
        row.v.done?.();
        found[row.i] = row.sites;
      } catch (err) {
        lost(row.i, err);
        continue;
      }
    }
  }
  const hits = {};
  for (let i = 0; i < dimensions.length; i++) {
    if (found[i]?.length) hits[dimensions[i].key] = found[i];
  }
  return hits;
}

/**
 * A visitor row's `run`: its own walk, for the callers that ask one row at a
 * time, such as the check and the tests. `walker` is its bridge's walk, as in
 * `collectHits`.
 */
export function fromVisitor(visitor, walker = walk) {
  return (program, add, extra = {}) => {
    const v = visitor(program, add, extra);
    walker(program, (node, ctx) => v.node(node, ctx));
    v.done?.();
  };
}

/**
 * Every name a binding pattern binds: `catch ({ code })` binds `code`, and
 * `({ children, ...rest })` binds both.
 *
 * Here rather than beside one of its readers because three of them are in
 * modules that cannot import each other: `dimensions.mjs` imports
 * `dimensions-jsx.mjs`, so the shared rule has to sit under both. A member
 * expression binds nothing on purpose, which is what makes `obj.x = 1` not an
 * assignment to `x`.
 */
export function boundNames(pattern, out = []) {
  if (!pattern) return out;
  switch (pattern.type) {
    case "Identifier":
      out.push(pattern.name);
      break;
    case "ObjectPattern":
      for (const p of pattern.properties || []) {
        boundNames(p.type === "RestElement" ? p.argument : p.value, out);
      }
      break;
    case "ArrayPattern":
      for (const el of pattern.elements || []) boundNames(el, out);
      break;
    case "AssignmentPattern":
      boundNames(pattern.left, out);
      break;
    case "RestElement":
      boundNames(pattern.argument, out);
      break;
  }
  return out;
}

/**
 * The outermost node of the member or call chain this one heads, whether the
 * grammar lets that chain carry `?.` where it stands, and whether it stands as
 * a key (`isKey`).
 *
 * Four positions refuse an optional chain by grammar rather than by type: an
 * assignment or destructuring target, a `new` callee, and a tagged template's
 * tag. oxc's own words are "Cannot assign to this expression" and "Invalid
 * optional chain from new expression"; TypeScript answers TS2779 for the first.
 * A row asking for `?.` in one of them asks for a file that does not parse, so
 * both rows whose remedy is `?.` ask here first.
 *
 * Here rather than beside one of them for the same reason `value` is: two
 * dimension modules need it and neither can import the other.
 */
export function optionalChain(node, ancestors) {
  const climbed = [];
  let outer = node;
  let answer;
  for (let i = ancestors.length - 1; answer === undefined; i--) {
    climbed.push(outer);
    const p = i >= 0 ? ancestors[i] : null;
    // A type wrapper is not the end of the chain. `o!.a!.b = 1` parses as
    // Assignment > Member > TSNonNull > Member, so a walk that stopped at the
    // `!` never reached the assignment and every refused position read as
    // allowed again. Same set `value` peels, for the same reason.
    if (
      p !== null &&
      ((p.type === "MemberExpression" && p.object === outer) ||
        (p.type === "CallExpression" && p.callee === outer) ||
        (WRAPS.has(p.type) && (p.expression === outer || p.typeAnnotation === outer)))
    ) {
      outer = p;
      answer = CHAINS.get(outer);
      continue;
    }
    answer = { outer, allowed: p === null || !refusesOptional(p, outer, ancestors[i - 1]), key: p !== null && isKey(p, outer, ancestors[i - 1]) };
  }
  for (const link of climbed) CHAINS.set(link, answer);
  return answer;
}

// Every climbed link keeps the answer, so a chain is climbed once whatever order its links are asked in.
const CHAINS = new WeakMap();

// The type and paren wrappers around a value. They sit inside a member or call
// chain without ending it.
const WRAPS = new Set([
  "TSNonNullExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
  "ParenthesizedExpression",
]);

function refusesOptional(parent, node, grand) {
  switch (parent.type) {
    case "AssignmentExpression": return parent.left === node;
    case "UpdateExpression": return parent.argument === node;
    case "NewExpression": return parent.callee === node;
    case "TaggedTemplateExpression": return parent.tag === node;
    case "ForOfStatement":
    case "ForInStatement": return parent.left === node;
    case "ArrayPattern": return true;
    case "AssignmentPattern": return parent.left === node;
    case "RestElement": return parent.argument === node;
    // A Property belongs to an object literal in a read and to an ObjectPattern
    // in a target, and only the second refuses the chain.
    case "Property":
    case "ObjectProperty": return parent.value === node && grand?.type === "ObjectPattern";
    default: return false;
  }
}

/**
 * Whether a node is an index or a computed key. Neither takes `undefined`, which
 * is what `?.` hands it: TypeScript answers TS2538 for `ids[a?.b]` and TS2464
 * for `{ [a?.b]: 1 }`, so nobody chose between `?.` and `!` there.
 */
function isKey(parent, node, grand) {
  if (parent.type === "ChainExpression") return Boolean(grand) && isKey(grand, parent, null);
  return parent.computed === true && (parent.property === node || parent.key === node);
}

/**
 * The value inside its type wrappers.
 *
 * `null as any`, `null satisfies any`, `null!` and `<any>null` are all null,
 * and a walker matching on an expression's node type sees the wrapper instead.
 * Here rather than beside one dimension, because three files read values and
 * the first version of this lived in one of them: `error_shape` kept matching
 * the raw argument and stopped counting `return { ok: true } as Result`, which
 * is the ordinary way to write it in a typed repository.
 *
 * Only for reading a value's shape. A dimension whose site is the wrapper
 * itself, like `non_null_assertion`, reads the node before this.
 */
export const value = (n) => {
  let out = n;
  while (out && WRAPS.has(out.type)) out = out.expression;
  return out;
};

/**
 * The declarators of a Svelte component's props.
 *
 * `export let` in a `.svelte` file declares what a parent passes in. It is
 * neither a module export nor a function anyone chose a form for: its name is
 * the component's public interface, and `export let onSelect = () => {}` is a
 * default, which has no `function` spelling and takes no doc comment or return
 * type of its own. `export const` and `export function` there are real exports
 * and stay. Read off the path, because a prop in a module script is not
 * something anyone writes.
 */
export function componentProps(program, rel) {
  const props = new Set();
  if (!exportLetIsProp(rel ?? "")) return props;
  for (const n of program.body || []) {
    const exported = n.type === "ExportNamedDeclaration" ? n.declaration : null;
    if (exported?.type !== "VariableDeclaration" || !["let", "var"].includes(exported.kind)) continue;
    for (const v of exported.declarations || []) props.add(v);
  }
  return props;
}

/**
 * The dimensions that speak these languages, and where the caller knows which
 * frameworks the repository uses, only those the repository could satisfy.
 *
 * A dimension carries `framework` when its claim is a framework's and it cannot
 * see from one file which framework it is standing in. `zone_aware_time` is the
 * case: `Time.now` is a drifting timestamp under Rails and correct without it,
 * and with no counterClaim it can never state either side off-Rails, so
 * it emits a line that can only ever read zero. `model_callbacks` and the
 * migrations are not marked, because they already gate on an ActiveRecord
 * superclass and find nothing off-Rails on their own.
 *
 * Naming no frameworks is not the same as naming none. A caller that cannot
 * know, such as the parse worker, is offered everything and its extra hits go
 * unread: the reducer and the check are the arbiters, both selecting here with
 * the frameworks the corpus shows, so a hit no slot and no finding reads is a
 * hit nobody counted. A framework row may therefore live on any language,
 * whichever engine parses it.
 *
 * `adoptedCapabilities` is the one reader that takes hits without selecting
 * here, and it is framework-blind. It stays safe because a row may not carry
 * `framework` and `capability` at once, which `assertDeclaredFields` refuses:
 * otherwise off-framework hits would vote for a capability's adoption.
 *
 * `rows` is the list the selection runs over, and the caller names it: the
 * registry's tree rows in the parent, one engine's own tables in a parse child,
 * so a child loads no other engine's rows. A reader that wants an obligation
 * or a filename row asks the registry for it, because neither is a question
 * asked of a walked tree.
 */
export function dimensionsFor(langs, { frameworks, tier = "syntactic", capabilities, rows }) {
  const known = frameworks ? new Set(frameworks) : null;
  // The same shape as frameworks: a routing claim is offered only where the
  // corpus shows a wrapper for it, and a caller that cannot know is offered
  // everything, whose extra hits go unread.
  const caps = capabilities ?? null;
  return rows.filter(
    (d) =>
      d.langs.some((l) => langs.includes(l)) &&
      // A caller that does not ask for the semantic tier must never be handed
      // a claim that needs a checker nobody ran.
      (tier === "all" || d.tier === tier) &&
      (!known || !d.framework || known.has(d.framework)) &&
      (!caps || !d.capability || caps.has(d.capability))
  );
}

/**
 * Whether `row` is asked of one file. A file outside the row's languages, one
 * whose Flow annotations were blanked for a row that reads them, and a plain
 * JavaScript file for a row about a type annotation are files nobody asked,
 * not files that declined. The scan, the fold and the check all ask here, so
 * the map and the check agree about the same file.
 */
export function asks(row, { lang, facets = null, stripped = false, rel }) {
  return (
    spokenIn(lang, facets).some((l) => row.langs.includes(l)) &&
    !(stripped && row.blindWhenStripped) &&
    !(row.needsTypeSyntax && !holdsTypeSyntax(rel, facets))
  );
}
