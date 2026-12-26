/**
 * Which file a use of a name in another file reaches, for the languages whose
 * import names no path a bundler would resolve: what `mostImported` counts
 * beside JavaScript's imports.
 *
 * Each language's facets carry what the file reaches for as it is written, and
 * each resolver here answers with the one corpus file that holds it or with
 * nothing. An answer two files could give is no answer, as an ambiguous tail is
 * none in `siblings.mjs`: a wrong one would credit one file with another's
 * readers.
 */
import { posix } from "node:path";

import { CASELESS, declaresPackage, familyOf, hostedBy, idSet, keyOf, language, LUA_FAMILY, reachesOf } from "./langs.mjs";
import { claim, declares, dirOf, isSignature, tailsOf, withoutExtension } from "./paths.mjs";
import { wordOf } from "./symbols.mjs";
import { isTestFile, underTestTree } from "./test-shape.mjs";

/** A module's own name: its file's, or for the file a Python package or a Rust module is read from, its directory's. */
function moduleName(file) {
  const stem = withoutExtension(file);
  const base = posix.basename(stem);
  return base === "__init__" || base === "mod" ? posix.basename(posix.dirname(stem)) : base;
}

/** What a file defines, as its facets say, or an empty list for a file nobody read. */
const definesOf = (records, rel) => records.get(rel)?.facets?.defines ?? [];

/**
 * A call is named for the method it calls where the file it reaches defines that method, and for
 * the class or constant alone where it does not: `Account.find` is ActiveRecord's, and
 * `Presenter.new` builds one. A file nobody read keeps the name as written, since nothing says
 * otherwise.
 */
function calledName(ref, target) {
  if (ref.member === undefined || !target?.ok || !target.facets) return ref.name;
  return (target.facets.defines ?? []).includes(ref.member) ? ref.name : ref.bare;
}

/** What `build` makes of a scan's records or its corpus, made once per such object: both are built once and never changed. */
function memo(cache, key, build) {
  let held = cache.get(key);
  if (!held) cache.set(key, (held = build()));
  return held;
}

const RUBY_ROOT = /(?:^|\/)(?:app\/[^/]+\/concerns|app\/[^/]+|lib)\/(.+)\.rb$/;
// A test tree's mirror of `lib` loads nothing by name, and a file in it named as the code it tests made that name two files'.
// Only above the root: a gem's own `lib/rack/test/` is loaded by its name.
const RUBY_TESTS = /(?:^|\/)(?:spec|test)\//;

// Compared folded, so `http_client.rb` answers `HTTPClient` and `rubocop/` answers `RuboCop` without
// the inflections a repository configures and this does not read.
const fold = (segments) => segments.map((s) => s.replaceAll("_", "").toLowerCase()).join("::");

/**
 * The constant a Ruby file is loaded as, folded, by Zeitwerk's rule: its path under an autoload
 * root, each segment one constant. Every directory under `app` is a root, and so is its `concerns`;
 * a gem's root is `lib`. A file under none, a spec or a config file, is loaded by nobody's name.
 */
function rubyConstantOf(rel) {
  const root = RUBY_ROOT.exec(rel);
  return root === null || RUBY_TESTS.test(rel.slice(0, root.index + 1)) ? null : fold(root[1].split("/"));
}

const RUBY_INDEX = new WeakMap();

const rubyIndex = (corpusRels) =>
  memo(RUBY_INDEX, corpusRels, () => {
    const index = new Map();
    for (const rel of corpusRels) {
      const constant = rubyConstantOf(rel);
      if (constant !== null) claim(index, constant, rel);
    }
    return index;
  });

/**
 * The file a Ruby constant names, looked up as Ruby looks it up: in each module the reference sits
 * in, innermost first, then at the top, and a rooted `::A` at the top alone.
 */
function rubyTarget(ref, corpusRels) {
  const index = rubyIndex(corpusRels);
  const rooted = ref.const.startsWith("::");
  const written = (rooted ? ref.const.slice(2) : ref.const).split("::");
  for (const scope of rooted ? [""] : [...ref.nesting, ""]) {
    const hit = index.get(fold(scope === "" ? written : [...scope.split("::"), ...written]));
    // Two files loaded as the one constant: Ruby takes one of them and nothing here says which.
    if (hit !== undefined) return hit;
  }
  return null;
}

/** A Ruby constant's call is named for the method where the file it reaches defines it. */
function rubyName(ref, target) {
  const constant = ref.const.replace(/^::/, "");
  const method = ref.name.slice(constant.length + 1);
  return calledName(method === "" ? ref : { ...ref, member: method, bare: constant }, target);
}

const TREE_INDEX = new WeakMap();

/**
 * Per family, the corpus's files by path without an extension, whole, by every tail and by their
 * own name, and its directories by every tail with the files each holds. A tail two files or two
 * directories end in names neither.
 */
const treeIndex = (corpusRels) => memo(TREE_INDEX, corpusRels, () => familyIndexes(corpusRels));

function familyIndexes(corpusRels) {
  const byFamily = new Map();
  for (const rel of corpusRels) {
    const family = familyOf(language(rel));
    let index = byFamily.get(family);
    if (!index) byFamily.set(family, (index = { family, whole: new Map(), tails: new Map(), candidates: new Map(), dirs: new Map(), dirTails: new Map(), named: new Map() }));
    const stem = withoutExtension(rel);
    claim(index.whole, stem, rel);
    for (const tail of tailsOf(stem)) {
      claim(index.tails, tail, rel);
      // A Python tail keeps every file it names: which one an import means depends on where the import is.
      if (family === "python") {
        if (!index.candidates.has(tail)) index.candidates.set(tail, []);
        index.candidates.get(tail).push(rel);
      }
    }
    const base = posix.basename(stem);
    if (!index.named.has(base)) index.named.set(base, []);
    index.named.get(base).push(rel);
    const dir = dirOf(rel);
    if (!index.dirs.has(dir)) {
      index.dirs.set(dir, []);
      if (dir !== "") for (const tail of tailsOf(dir)) claim(index.dirTails, tail, dir);
    }
    index.dirs.get(dir).push(rel);
  }
  return byFamily;
}

/**
 * Whether a Python file reached by a tail of its path is where an absolute import from `importer`
 * looks: the directory the tail starts in is the top of the tree, a `src`, or one the importer sits
 * under, and is no package itself. `import json` is never `scripts/json.py` read from `app/`, and
 * flask's own `src/flask/typing.py` is `flask.typing`, never the `typing` an importer means.
 */
function pythonRoot(file, tail, importer, corpusRels) {
  const stem = withoutExtension(file);
  const root = stem.length === tail.length ? "" : stem.slice(0, stem.length - tail.length - 1);
  if (corpusRels.has(posix.join(root, "__init__.py"))) return false;
  return root === "" || posix.basename(root) === "src" || importer.startsWith(`${root}/`);
}

/** The one file a stem names in these families, or null: a whole path where `exact`, a tail elsewhere. */
function byStem(stem, exact, indexes, importer, corpusRels) {
  const found = new Set();
  for (const index of indexes) {
    if (!exact && index.family === "python") {
      for (const file of index.candidates.get(stem) ?? []) if (pythonRoot(file, stem, importer, corpusRels)) found.add(file);
      continue;
    }
    const hit = exact ? index.whole.get(stem) : index.tails.get(stem);
    if (hit === null) return null;
    if (hit !== undefined) found.add(hit);
  }
  return found.size === 1 ? [...found][0] : null;
}

/**
 * The directory a package path names. A Go path resolves only under a module path the repository's
 * `go.mod` files declare, whole, so a package of another module that ends in the same names is not
 * this one, and with no `go.mod` nothing is the repository's own. A Kotlin path is matched from its
 * longest tail that is a directory here, as a source tree that leaves out its package's first names needs.
 */
function packageDir(path, index, modules) {
  if (index.family === "go") {
    if (!modules?.size) return null;
    let best = null;
    for (const [module, dir] of modules) {
      if ((path === module || path.startsWith(`${module}/`)) && (best === null || module.length > best[0].length)) best = [module, dir];
    }
    // No module of this repository's, or one two `go.mod` files declare: nothing says which directory.
    if (best === null || best[1] === null) return null;
    const dir = posix.join(best[1], path.slice(best[0].length + 1));
    return index.dirs.has(dir === "." ? "" : dir) ? (dir === "." ? "" : dir) : null;
  }
  const hit = tailsOf(path).map((tail) => index.dirTails.get(tail)).find((h) => h !== undefined);
  return hit ?? null;
}

const BY_DIR = new WeakMap();

/** The one file in the directory a package path names that defines `lookup`, or null. */
function byDir(ref, indexes, records, modules) {
  const known = memo(BY_DIR, records, () => new Map());
  const key = `${indexes.map((i) => i.family).join(",")}\0${ref.dir}\0${ref.lookup}`;
  if (known.has(key)) return known.get(key);
  const found = new Set();
  for (const index of indexes) {
    const dir = packageDir(ref.dir, index, modules);
    if (dir === null) continue;
    for (const rel of index.dirs.get(dir)) if (definesOf(records, rel).includes(ref.lookup)) found.add(rel);
  }
  const file = found.size === 1 ? [...found][0] : null;
  known.set(key, file);
  return file;
}

const held = (index, name, rel) => (index.has(name) ? index.get(name).push(rel) : index.set(name, [rel]));

const CSHARP = new WeakMap();

/**
 * The repository's C# facts every lookup shares: its global usings, each extension method to the files declaring it,
 * and the files where a method of the same name is a type's own, both by the namespace those files are in: thousands
 * of files may have an `Add`, and a caller sees the namespaces it names.
 */
const csharpFacts = (records) =>
  memo(CSHARP, records, () => {
    const globalUsings = new Set();
    const extensions = new Map();
    const owned = new Map();
    const declared = (index, name, rel) => {
      if (!index.has(name)) index.set(name, new Map());
      held(index.get(name), records.get(rel).facets.namespace, rel);
    };
    for (const [rel, r] of records) {
      for (const ns of r.facets?.globalUsings ?? []) globalUsings.add(ns);
      for (const name of Object.keys(r.facets?.extensions ?? {})) declared(extensions, name, rel);
    }
    for (const [rel, r] of extensions.size === 0 ? [] : records) {
      if (language(rel) !== "csharp") continue;
      for (const name of r.facets?.defines ?? []) if (extensions.has(name) && !Object.hasOwn(r.facets.extensions ?? {}, name)) declared(owned, name, rel);
    }
    return { globalUsings, extensions, owned };
  });

/** The namespaces a C# file can name a type of with no qualifier: its own and those above it, the ones it opens, and the project's global ones. */
function visibleFrom(from, records, also = []) {
  const visible = new Set([...also, ...(from.facets?.usings ?? []), ...csharpFacts(records).globalUsings]);
  for (let ns = from.facets?.namespace ?? ""; ns !== ""; ns = ns.includes(".") ? ns.slice(0, ns.lastIndexOf(".")) : "") visible.add(ns);
  return visible;
}

/** Of the files declaring a name, those in a namespace the caller can see; a file in no namespace is seen by all. */
function seenFrom(declaring, from, records, also = []) {
  const visible = visibleFrom(from, records, also);
  return declaring.filter((rel) => {
    const ns = records.get(rel)?.facets?.namespace;
    return ns === undefined || visible.has(ns);
  });
}

const only = (files) => (files.length === 1 ? files[0] : null);

/**
 * The file declaring the extension method a call on a value means, or null. C# takes a method of the value's own type
 * first, and nothing here knows that type: where one the caller can see has a method of the name, the call may be
 * that one, as every `logger.ForContext(...)` in serilog is. And an extension that takes other arguments is not it.
 */
function byExtension(ref, from, records) {
  const { extensions, owned } = csharpFacts(records);
  const declaring = extensions.get(ref.extension);
  if (declaring === undefined) return null;
  // A file in no namespace is seen by all.
  const visible = [undefined, ...visibleFrom(from, records)];
  const own = owned.get(ref.extension);
  if (own !== undefined && visible.some((ns) => own.has(ns))) return null;
  const taking = ([least, most]) => ref.args >= least && (most === null || ref.args <= most);
  return only(visible.flatMap((ns) => declaring.get(ns) ?? []).filter((rel) => records.get(rel).facets.extensions[ref.extension].some(taking)));
}

/** The file declaring a C# type, by the convention that names a file after the type it declares. */
function byType(ref, from, indexes, records) {
  const declaring = indexes.flatMap((index) => index.named.get(ref.type) ?? []).filter((rel) => definesOf(records, rel).includes(ref.type));
  return only(seenFrom(declaring, from, records, ref.in ? [ref.in] : []));
}

const PHP = new WeakMap();

/**
 * Each PHP function the repository declares, to the files that do, by its namespace and by every tail of it. Whole
 * suites declare the one `foo` thousands of times over, each in a namespace of its own, and walking those at every
 * call of a `foo` costs their number squared. `code` leaves out what tests declare.
 */
const phpGlobals = (records) =>
  memo(PHP, records, () => {
    const index = { all: new Map(), code: new Map() };
    for (const [rel, r] of records) {
      const into = underTestTree(dirOf(rel), "php") ? [index.all] : [index.all, index.code];
      for (const declared of r.facets?.globals ?? []) {
        // One in another of its file's namespaces is recorded with that: `App\money`, or `\money` in none.
        const [, within, name] = /^(?:(.*)\\)?(.*)$/.exec(declared);
        const namespace = within ?? r.facets.namespace ?? "";
        const tails = namespace.split(".").slice(1).map((_, i, parts) => `.${parts.slice(i).join(".")}`);
        for (const files of into) for (const at of [namespace, ...tails]) held(files, `${at}\0${name}`, rel);
      }
    }
    return index;
  });

/**
 * The file declaring the PHP function a call means, or null. PHP looks a bare name up in the caller's own namespace,
 * then among the functions in none, then in its own library, and a name written with its namespace in that one alone.
 * A test declares a built-in again to stand in for it, as symfony's console does `shell_exec` in the namespace of the
 * code it tests: that is the function of the tests, and what the code calls is still PHP's.
 */
function byFunction(ref, from, rel, records) {
  const { all, code } = phpGlobals(records);
  const declaring = underTestTree(dirOf(rel), "php") ? all : code;
  const holding = (namespace) => declaring.get(`${namespace}\0${ref.global}`) ?? [];
  if (ref.in === undefined) {
    const own = holding(from.facets.namespace ?? "");
    return only(own.length > 0 ? own : holding(""));
  }
  // `Support\money()` starts at the caller's namespace or at an alias, so it is a tail of the whole name.
  const written = holding(ref.in);
  return only(written.length > 0 || ref.in === "" ? written : holding(`.${ref.in}`));
}

/**
 * Whether a file a reference was matched to by its path is in a package the reference names: a
 * Java wildcard's class may be in the importer's own package or the wildcard's. A path says where a
 * file sits and not what it declares: `android.util.Log` is no `com/acme/util/Log.kt`, and
 * `Illuminate\Support\Str` no `app/Support/Str.php`. A file nobody read is taken as matched.
 */
function inPackage(file, ref, records) {
  const target = records.get(file);
  if (!target?.ok) return true;
  const declared = target.facets?.namespace ?? "";
  return ref.stems.some((stem) => dirOf(stem).replaceAll("/", ".") === declared);
}

/** The file a tree-sitter reference names, or null. */
function treeTarget(ref, from, rel, corpusRels, records, modules) {
  const file = matched(ref, from, rel, corpusRels, records, modules);
  return file !== null && ref.stems?.length && declaresPackage(language(rel)) && !inPackage(file, ref, records) ? null : file;
}

/** The file a tree-sitter reference's path, name or type matches, or null. */
function matched(ref, from, rel, corpusRels, records, modules) {
  if (ref.global !== undefined) return byFunction(ref, from, rel, records);
  if (ref.extension !== undefined) return byExtension(ref, from, records);
  const byFamily = treeIndex(corpusRels);
  const lang = language(rel);
  const indexes = reachesOf(lang).map((family) => byFamily.get(family)).filter(Boolean);
  if (ref.type !== undefined) return byType(ref, from, indexes, records);
  for (const stem of ref.stems ?? []) {
    const file = byStem(stem, ref.exact === true, indexes, rel, corpusRels);
    if (file !== null) return file;
  }
  return ref.dir !== undefined ? byDir(ref, indexes, records, modules) : null;
}

const WORDS = new WeakMap();
// Every family a file read as text can name a definition of. A name of any other is one nothing looks up.
const REACHED_LEXICALLY = new Set(hostedBy("lexical").flatMap((id) => reachesOf(id)));
// Where a file is a module by its own name, capital first: `Utils` for `utils.ml`.
const FILE_IS_MODULE = idSet("FILE_IS_MODULE", ["ocaml", "reason"]);
// Where a file writes a module's whole name before it calls into it, in an alias or a `:require` if nowhere else, and
// no module hands out another's functions, as Haskell's do.
const SPELLED_WHOLE = idSet("SPELLED_WHOLE", ["clojure", "elixir"]);
// Where what holds a function is a variable of the file's own, `M` in half the plugins there are, and says nothing of
// another file's.
const HELD_BY_VARIABLE = idSet("HELD_BY_VARIABLE", [...LUA_FAMILY, "luau"]);
// Where a function that takes nothing is called by its name alone, so `Get_Config.Name` is a call and a member of what it gives.
const CALLED_ALONE = idSet("CALLED_ALONE", ["ada", "pascal", "visualbasicnet"]);
// Where a file gives its name to nothing: `context.web_module` in Elixir is a field of a value, whatever `context.ex` holds.
const FILE_NAMES_NOTHING = idSet("FILE_NAMES_NOTHING", ["elixir"]);
// Julia gives a function of its own library one more method, and a call of it on anything else is the library's.
const LIBRARY_METHOD = /^(?:Base|Core)(?:\.|$)/;
// A file that writes one of Clojure's own namespaces stands in for it, and a bare `cond` is Clojure's all the same.
const CLOJURE_CORE = /^clj(?:ure|s)\.core$/;
// Names are looked up by `keyOf`. The names an owner here can have, `known`, stay as written: a vendored `deps/aaa` would
// make this repository's own of the library `AAA`.
const partsOf = (name) => name.split(/::|\./);
// The package a file declares and the ones it opens inside it, `package object text` among them.
const packagesIn = (facets) => (facets?.namespace === undefined ? [] : [facets.namespace, ...(facets.nested?.split(" ") ?? [])]);
const lastPart = (name) => partsOf(name).at(-1);

// A helper beside the tests is theirs, though no runner collects it. Under `src/main` it is what a build ships, though
// a package there is called `spec` and a class in it is one tests extend.
export const besideTests = (rel, lang, facets) =>
  !/(?:^|\/)src\/main\//.test(rel) && (isTestFile({ rel, lang, facets }) || underTestTree(dirOf(rel), familyOf(lang)));

// Where a repository keeps the programs that show or time its code, whose helpers no other code calls. Under `src` a
// `benchmark` is a part of what it ships.
const SHOWN = /^(?:(?!(?:src|libs?|include|sources?)\/)[^/]+\/)*(?:examples?|samples?|demos?|docs?|bench(?:es|marks?)?)\//i;

/**
 * Per family read lexically, what a name alone reaches: each type and each function by its own name, and
 * each function by its owner's last part and by the file's own name, `utils.trim` for the `trim` of
 * `utils.lua`. A name two files define reaches neither. A test's definitions stand apart, and answer another
 * test alone, for a name no source file defines: the source's `trim` is what a caller means, whatever a test
 * calls its own, and what a source file calls that no source defines is a library's, which the test stands in for.
 * An example's and a benchmark's stand with the tests'.
 *
 * What a module or a class holds is written bare only where its owner is named, so its entry carries the
 * owners it `needs`: Elixir's `list(term)` in a type is no call into the one module that defines a `list`,
 * and Swift's own `Result` is not the `Result` nested in somebody's type. A file that is a module by its own
 * name owns what it holds, and what a module inside it holds needs both. A module whose name has several
 * parts is reached by the last two under its own first, `root`. What a file keeps to itself is reached by no
 * bare name, and through an owner it still is: Lua's `return { trim = trim }` hands out a local.
 *
 * `known` is every name an owner here can have: the parts of each module's and type's name, each file's, each
 * directory's, and the package's own, which no file need spell. That is a name most of what is reached through it
 * is known by here: `zls.offsets` and `zls.Uri` are files of this repository, and `std.mem` and `std.fs` are not.
 * `types` is the ones that are a type's, which a value can be of and a namespace cannot, and `holders` the types
 * a header writes a method inside of, by its name: one a source file declares is seen by no other file.
 */
const wordIndex = (records) =>
  memo(WORDS, records, () => {
    const byFamily = new Map();
    // What Julia writes ahead of a method's name, `Random.rand(…) = …`, is a package's where nothing here is called that.
    const juliaHolds = new Set([...records].flatMap(([file, r]) => (language(file) === "julia" ? (r.facets?.symbols ?? []).filter(([, kind]) => kind !== "fn" && kind !== "method").map(([name]) => lastPart(name)) : [])));
    // One file may define a name in several places. The one its owner holds comes before one the file's own name is
    // written ahead of, and one that needs less named, as at the file's top, before one that needs more.
    const nearer = (at, held) => (at.loose === held.loose ? at.needs.length < held.needs.length : held.loose);
    const put = (index, word, at) => {
      const held = index.get(word);
      if (held === undefined) index.set(word, at);
      else if (held !== null && held.file !== at.file) index.set(word, null);
      else if (held !== null && nearer(at, held)) index.set(word, at);
    };
    for (const [file, r] of records) {
      if (!r.facets?.symbols?.length) continue;
      const lang = language(file);
      const family = familyOf(lang);
      // A signature repeats the types its own module defines.
      if (!REACHED_LEXICALLY.has(family) || (isSignature(file) && records.has(file.slice(0, -1)))) continue;
      if (!byFamily.has(family)) byFamily.set(family, { source: new Map(), tests: new Map(), known: new Set(), types: new Set(), holders: new Map() });
      const { known, types, holders } = byFamily.get(family);
      const kept = new Set(declares(file) && !isSignature(file) ? [] : r.facets.kept);
      const written = posix.basename(withoutExtension(file));
      const module = FILE_IS_MODULE.has(lang) ? `${written.charAt(0).toUpperCase()}${written.slice(1)}` : null;
      const stem = module ?? written;
      for (const name of [...dirOf(file).split("/"), stem]) known.add(name);
      const tests = besideTests(file, lang, r.facets);
      const index = byFamily.get(family)[tests || SHOWN.test(file) ? "tests" : "source"];
      const modules = new Set(r.facets.symbols.filter(([, kind]) => kind === "module").map(([name]) => name));
      for (const [name, kind, , container] of r.facets.symbols) {
        // Cython declares in `shape.pxd` the class `shape.pyx` writes out.
        if (kind === "class" && file.endsWith(".pxd") && records.has(`${file.slice(0, -3)}pyx`)) continue;
        // A test's one-word function stands in for a program, `sudo`, or is a runner's hook, `setup`.
        if (tests && /^\p{Ll}+$/u.test(name)) continue;
        const callable = kind === "fn" || kind === "method";
        // A script that opens no namespace hands its functions to nobody: `(println out)` elsewhere is a local.
        if (lang === "clojure" && callable && (container === null || CLOJURE_CORE.test(container))) continue;
        // Kept as a name that reaches nothing, since the library's is one definition of it more.
        if (lang === "julia" && callable && LIBRARY_METHOD.test(container)) {
          index.set(name, null);
          continue;
        }
        if (lang === "julia" && callable && container !== null && !juliaHolds.has(lastPart(container))) continue;
        const within = [...(module === null ? [] : [module]), ...(container === null ? [] : partsOf(container))];
        // A module is declared by its whole name, and everything else by its last part under what holds it.
        const parts = callable || module !== null ? [...within, name] : partsOf(name);
        const last = parts.at(-1);
        for (const part of callable ? within : [...within, ...parts]) known.add(part);
        if (kind === "class" || kind === "type") types.add(keyOf(last, lang));
        const owner = parts.at(-2) ?? within.at(-1) ?? null;
        // What a module inside a file's own module holds is reached where the file is named too.
        const above = module !== null && owner !== module ? [module] : [];
        // The type most ML modules hold is `t`, which says nothing without its module.
        const owned = owner !== null && (callable || (module !== null && kind === "type"));
        const at = { file, name: owned ? `${owner}.${name}` : name, needs: above, callable, module: kind === "module", loose: false };
        if (parts.length > (callable || module !== null ? 2 : 1)) at.root = parts[0];
        if (at.module || at.root !== undefined) at.full = wordOf(parts);
        if (callable && within.length > 0 && SPELLED_WHOLE.has(lang)) at.spelled = [wordOf(within), wordOf(parts)];
        if (kind === "method" && owner !== null && !tests && declares(file)) {
          const key = keyOf(name, lang);
          if (!holders.has(key)) holders.set(key, new Set());
          holders.get(key).add(keyOf(owner, lang));
        }
        const bare = { ...at, name: callable ? name : at.name, needs: owner === null ? [] : [...above, owner] };
        // `Widget::Widget` written outside its class is the class's constructor, and no second thing of its name.
        const constructor = callable && name === owner && !modules.has(container);
        if (kind !== "method" && (callable || partsOf(name).length === 1) && !kept.has(name) && !constructor) put(index, keyOf(name, lang), bare);
        if (owner !== null) put(index, keyOf(`${owner}.${last}`, lang), at);
        if (lang === "clojure" && callable && within.length > 0) put(index, `=${wordOf([...within, name]).replace(/\.(?=[^.]*$)/, "/")}`, at);
        // By its whole name too, apart from the names that only end so: `toucan.models` is not `macros.toucan.models`.
        if (parts.length > 1 && at.full !== undefined) put(index, keyOf(`=${at.full}`, lang), at);
        // A package's own path ahead of a name says which of several files' it is.
        for (const declared of packagesIn(r.facets)) put(index, `=${wordOf([...declared.split("."), ...parts])}`, { ...at, root: undefined, needs: [] });
        // A module or a type its file is named for is not in itself.
        // Zig's `offsets.multiple.trim` is not the `offsets.trim` beside it.
        const throughFile = !FILE_NAMES_NOTHING.has(lang) && !(lang === "zig" && container !== null);
        if (throughFile && owner !== stem && (callable || last !== stem)) put(index, keyOf(`${stem}.${last}`, lang), { ...at, name: owned && !callable ? `${stem}.${last}` : name, needs: [], loose: true });
      }
    }
    const through = new Map();
    for (const [file, r] of records) {
      for (const word of r.facets?.words?.split(" ") ?? []) {
        const [root, ...rest] = word.split(/[./]/);
        const family = byFamily.get(familyOf(language(file)));
        if (rest.length === 0 || root === "?" || root === "#" || !family || family.known.has(root)) continue;
        if (!through.has(family)) through.set(family, new Map());
        const roots = through.get(family);
        if (!roots.has(root)) roots.set(root, new Set());
        // The part reached first: of four, the second may have been left out.
        roots.get(root).add(rest[0]);
      }
    }
    for (const [family, roots] of through) {
      const own = [...roots].filter(([, reached]) => reached.size > 2 && [...reached].filter((name) => family.known.has(name)).length * 2 > reached.size);
      for (const [root] of own) family.known.add(root);
    }
    return byFamily;
  });

const TAKEN = new WeakMap();

// The file a directory is taken in as. Its own name takes it in too, `(require "main.rkt")` beside `(require shop)`.
const OPENS_WITH = { janet: "init", nushell: "mod", racket: "main" };
const takenAs = (file) => {
  const stem = withoutExtension(file);
  return posix.basename(stem) === OPENS_WITH[language(file)] ? [stem, dirOf(stem) || "."] : [stem];
};
const endsIn = (stem, path) => stem === path || stem.endsWith(`/${path}`);

// Racket's files reach one another through units and through languages of their own too, so all that is told there is a
// file no other takes in at all: a test's own program.
const TAKEN_BY_ANY = new Set(["racket"]);

/** The corpus's files by their path, by every tail of it and by each class they declare at the top, and what any file takes. */
const takenIndex = (records) =>
  memo(TAKEN, records, () => {
    const index = { whole: new Map(), tails: new Map(), classes: new Map(), any: new Set(), reached: new Map() };
    const paths = new Set();
    for (const [file, { facets }] of records) {
      if (facets?.takes === undefined) continue;
      for (const stem of takenAs(file)) {
        held(index.whole, stem, file);
        for (const tail of tailsOf(stem)) held(index.tails, tail, file);
      }
      for (const [name, kind, , container] of facets.symbols ?? []) if (kind === "class" && container === null) held(index.classes, name, file);
      if (TAKEN_BY_ANY.has(language(file))) for (const path of facets.takes.split(" ")) paths.add(path);
    }
    for (const path of paths) for (const file of index.tails.get(path) ?? []) index.any.add(file);
    return index;
  });

/** The files a path one file writes names: from its own directory first, then from the top of a tree, or a class by its name. */
function filesNamed(path, rel, { whole, tails, classes }) {
  const beside = (whole.get(posix.join(dirOf(rel) || ".", path)) ?? []).filter((file) => file !== rel);
  if (beside.length > 0 || path.startsWith(".")) return beside;
  if (path.includes("/")) return tails.get(path) ?? [];
  // One word is the language's own module as soon as no file stands where the language would look for it.
  return [whole, tails, classes].flatMap((index) => index.get(index === tails ? `src/${path}` : path) ?? []);
}

/** Whether a module is named for the path its file has, `Batteries.Linter` in `src/Batteries/Linter.lean`. */
function namesItsFile({ file, name }) {
  const [stem, path] = [withoutExtension(file), name.replaceAll(".", "/")];
  return endsIn(stem, path) && !/\p{Lu}/u.test(stem.slice(0, -path.length));
}

/** Every file whose names a file writes bare: those it takes in, and those each of them hands on. */
function filesTakenBy(rel, records) {
  const index = takenIndex(records);
  const { any, reached } = index;
  if (TAKEN_BY_ANY.has(language(rel))) return any;
  if (reached.has(rel)) return reached.get(rel);
  const files = new Set();
  const follow = (from, paths) => {
    // Empty where a file takes nothing in, which is a path to nowhere and not to the directory it is in.
    for (const path of paths?.split(" ").filter(Boolean) ?? []) {
      for (const file of filesNamed(path, from, index)) {
        if (files.has(file) || file === from) continue;
        files.add(file);
        follow(file, records.get(file).facets.hands);
      }
    }
  };
  follow(rel, records.get(rel)?.facets?.takes);
  reached.set(rel, files);
  return files;
}

/** What a lexically read file's `words` reach, each held to one file, as `reachedFrom` answers. */
function wordsReached(rel, facets, records) {
  const byFamily = wordIndex(records);
  const lang = language(rel);
  const indexes = reachesOf(lang).map((family) => byFamily.get(family)).filter(Boolean);
  // `#.stat` is named by a word that says it is no function, and `shop/cart` by a mark that says it is no namespace.
  const said = facets.words.split(" ");
  const words = said.map((word) => word.replace(/^#\./, "").replace("/", "."));
  // What a file declares in a package is written bare inside it and where the package is imported, and elsewhere with
  // its path ahead, from the first name of all or from the package's own.
  const packages = facets.packages === undefined ? null : new Set(facets.packages.split(" "));
  const written = new Set(words);
  const within = (facets.namespace ?? "").split(".").map((_, n, all) => `${all.slice(0, n + 1).join(".")}.`);
  let parted = null;
  const names = (type) => (parted ??= new Set(words.flatMap((word) => keyOf(word, lang).split(".")))).has(type);
  // What this file has open, whose names it writes bare: each module it opens where its language says so, and elsewhere
  // each thing it names for itself and not only on the way to a name; each it writes a part of, and each package.
  const opened = new Set(facets.opens?.split(" ") ?? words.map((word) => word.slice(word.lastIndexOf(".") + 1)));
  for (const name of facets.shut?.split(" ") ?? []) opened.delete(name);
  for (const [name, kind, , container] of facets.symbols ?? []) {
    if (kind === "module") opened.add(lastPart(name));
    if (container !== null && !HELD_BY_VARIABLE.has(lang)) opened.add(lastPart(container));
  }
  for (const name of packages ?? []) opened.add(lastPart(name));
  if (CASELESS.has(lang)) for (const name of [...opened]) opened.add(keyOf(name, lang));
  const loads = new Set(facets.loads?.split(" "));
  // Clojure's `user` is a parameter in most files, and the namespace of that name where one is opened or written ahead of a name.
  const spaces = lang === "clojure" ? new Set([...(facets.opens?.split(" ") ?? []), ...said.filter((word) => word.includes("/")).map((word) => word.split("/")[0])]) : null;
  // A type this file declares is what it means by that name, though another file has one it hands out.
  const own = new Set((facets.symbols ?? []).filter(([, kind]) => kind === "class" || kind === "type").map(([name]) => keyOf(name, lang)));
  const is = (a, b) => keyOf(a, lang) === keyOf(b, lang);
  const beside = SHOWN.test(rel) || besideTests(rel, lang, facets);
  const holding = (word, whole = false) => {
    const key = keyOf(word, lang);
    for (const side of ["source", "tests"]) {
      const found = indexes.map((index) => (whole ? index[side].get(`=${key}`) : undefined) ?? index[side].get(key)).filter((at) => at !== undefined);
      if (found.length === 0) continue;
      const at = found.every((at) => at !== null && at.file === found[0]?.file) ? found[0] : null;
      // Written with everything ahead of it, a name is that one wherever it is kept.
      return side === "source" || beside || (whole && at?.full === word.replace("/", ".")) ? at : null;
    }
    return null;
  };
  const known = (name) => indexes.some((index) => index.known.has(name));
  // The package a path spells is the definition's, one around it that hands it on, or one with an object in it that holds
  // it. Scala writes a path from any package the file is in, and of a long one only the first part and the last were kept.
  const spells = (path, declared, cut) =>
    ["", ...within].some((outer) => {
      const whole = `${outer}${path.join(".")}.`;
      return declared.startsWith(`${outer}${path[0]}.`) && (declared.startsWith(whole) || whole.startsWith(declared));
    }) || (cut && declared.startsWith(`${path[0]}.`) && (path.length === 1 || declared.includes(`.${path[1]}.`)));
  const visible = (at, parts) => {
    if (packages === null) return true;
    const all = packagesIn(records.get(at.file)?.facets);
    const typed = parts.findIndex((part) => /^\p{Lu}/u.test(part));
    const path = parts.slice(0, typed === -1 ? -1 : Math.min(typed, parts.length - 1));
    const pathed = path.length > 1 || (path.length === 1 && packages.has(path[0]));
    // The object it is written in is no package: `import arbitrary.forList`.
    if (path.at(-1) === partsOf(at.name).at(-2)) path.pop();
    if (pathed && path.length > 0) return all.some((declared) => spells(path, `${declared}.`, parts.length > 3));
    // What stands in no package is seen from no package alone.
    if (all.length === 0) return facets.namespace === undefined;
    if (all.some((declared) => packages.has(declared))) return true;
    return parts.length > 1 && all.some((declared) => parts[0] === declared.split(".")[0] || parts.includes(lastPart(declared)));
  };
  const reached = new Map();
  for (const [i, word] of words.entries()) {
    const parts = word.split(".");
    const noCall = said[i].startsWith("#.");
    const isVar = said[i].includes("/");
    // A module is reached from its own first part on, and so is a function where the word goes back that far. What
    // this file defines itself is no reach: `Bitmap256::Next` in `bitmap256.cc` still names the class its header holds.
    const find = (name, whole = false) => {
      const at = holding(name, whole);
      if (at === null || at.file === rel || (noCall && at.callable) || (isVar && at.module)) return null;
      return at.root === undefined || (at.callable && parts.length < 3) || is(at.root, parts[0]) ? at : null;
    };
    let at = parts[0] === "?" ? null : ((isVar ? find(said[i], true) : null) ?? find(word, true));
    const [above, owner, name] = [parts.at(-3), parts.at(-2), parts.at(-1)];
    // Haskell writes one module ahead of a name, which the file imports by its whole name: `Data.Map.Map` is no type of
    // this repository's `App.Map`, and `Data.ByteString.Lazy.readFile` nothing of its `App.ByteString.Lazy`.
    if (at === null && lang === "haskell" && parts.length > 2) {
      const ahead = holding(wordOf(parts.slice(0, -1)), true) ?? holding(`${above}.${owner}`, true);
      if (ahead?.module !== true || !written.has(ahead.full ?? owner)) continue;
    }
    // `std.testing.expect` starts at nothing this repository has, whatever its last two parts match here.
    if (at === null && parts.length > 1 && parts[0] !== "?" && (parts.length === 2 || known(parts[0]))) {
      if (parts.length > 2) at = find(`${owner}.${name}`);
      // Written with everything ahead of it, a module is that one and no other that ends alike: `Data.ByteString.Lazy`.
      if (at?.module && at.root !== undefined && at.full !== wordOf(parts)) at = null;
      // A type in a namespace that opens no block of its own, or a method nobody can place, which still names its type.
      if (at === null && (parts.length > 2 || known(owner)) && /^\p{Lu}/u.test(name)) at = find(name);
      // Ada's `Files.Include` is not the function a package of another name holds.
      if (parts.length === 2 && at?.callable && at.needs.length > 0 && !at.needs.some((name) => is(name, owner))) at = null;
      if (at === null && /^\p{Lu}/u.test(owner)) {
        const held = (above === undefined ? null : find(`${above}.${owner}`)) ?? (own.has(keyOf(owner, lang)) ? null : find(owner));
        // `Mojo::Headers` is a module of its own and says nothing of the module `Mojo`. A function holds nothing:
        // Pester's setting `Should.ErrorAction` is no call of `Should`.
        if ((held?.callable !== true || CALLED_ALONE.has(lang)) && (held?.module !== true || !/^\p{Lu}/u.test(name))) at = held;
      }
    }
    // Called on a value, `reader.ReadRecord()`: this file names the one type here that has it, which wrote it outside
    // its class as C++ does. A method written inside one is reached through its type alone, and where another type
    // holds one of the name, `out.size()` may be that one's.
    if (at === null && parts.length > 1 && !isVar && !/^\p{Lu}/u.test(owner)) {
      const held = holding(name);
      const type = held?.callable && held.needs.length > 0 ? keyOf(held.needs.at(-1), lang) : undefined;
      const shared = indexes.some((index) => [...(index.holders.get(keyOf(name, lang)) ?? [])].some((holder) => holder !== type));
      if (!shared && indexes.some((index) => index.types.has(type)) && names(type)) at = { ...held, needs: [] };
    }
    // A value named as some file is, `span:finish()`, where two files define a `finish` and this one takes neither in.
    if (at?.loose && parts.length === 2 && HELD_BY_VARIABLE.has(lang) && !loads.has(owner) && indexes.some((index) => index.source.get(name) === null)) continue;
    if (at === null || at.file === rel || !at.needs.every((name) => opened.has(keyOf(name, lang)) || parts.slice(0, -2).some((part) => is(part, name))) || !visible(at, parts)) continue;
    // `Supervisor.start_link` is Elixir's own unless `Ecto.Repo.Supervisor` is written out, and so is a bare `deftest`.
    if (at.spelled !== undefined && !at.spelled.some((name) => written.has(name))) continue;
    if (at.module && parts.length === 1 && spaces?.has(word) === false) continue;
    // The language's own `writeFile`, unless a file that defines one is taken in.
    if (at.callable && parts.length === 1 && facets.takes !== undefined && !filesTakenBy(rel, records).has(at.file)) continue;
    // `namespace Option` writes into Lean's own as freely as into the repository's: only the file's path says whose it is.
    if (at.module && lang === "lean" && !namesItsFile(at)) continue;
    // `int trim(char *);` in a header says who defines it. A call an inline function or a macro there makes reads the
    // same, and goes with it.
    if (at.callable && parts.length === 1 && declares(rel) && !declares(at.file)) continue;
    // Two words may reach one thing: Objective-C's `Policy *` and `[Policy new]`.
    reached.set(`${at.file} ${at.name}`, { file: at.file, names: [at.name] });
  }
  return [...reached.values()];
}

/**
 * What one record reaches for outside JavaScript's imports, as `{ file, names }`, its own file left
 * out. `records` holds every file's record by path, which says what each file defines, and `modules`
 * the module path each `go.mod` declares, to its directory (`goModules` in `own-packages.mjs`).
 */
export function reachedFrom(rel, record, corpusRels, records, modules = null) {
  if (record.facets?.words) return wordsReached(rel, record.facets, records);
  const refs = record.facets?.refs;
  if (!refs?.length) return [];
  // A method the file calls on a value is its own where it defines one of that name.
  const own = new Set(record.facets?.defines ?? []);
  const reached = [];
  for (const ref of refs) {
    if (own.has(ref.extension)) continue;
    // The ref says what kind it is: a Ruby constant carries `const`, and every other ref a path, a type or a global.
    const ruby = ref.const !== undefined;
    const file = ruby ? rubyTarget(ref, corpusRels) : treeTarget(ref, record, rel, corpusRels, records, modules);
    if (file === null || file === rel) continue;
    const target = records.get(file);
    // An import of a module, Python's or Rust's, names no helper: what the file calls on it does.
    if (!ruby && ref.member === undefined && target?.ok && ref.name === moduleName(file) && !definesOf(records, file).includes(ref.name)) continue;
    const name = ruby ? rubyName(ref, target) : calledName(ref, target);
    reached.push({ file, name, bare: ruby ? ref.const.replace(/^::/, "") : (ref.bare ?? ref.name) });
  }
  // A class whose method the file calls is named for the method: its name alone took a second slot.
  const called = new Set(reached.filter((r) => r.name !== r.bare).map((r) => `${r.file}\0${r.bare}`));
  return reached.filter((r) => r.name !== r.bare || !called.has(`${r.file}\0${r.name}`)).map(({ file, name }) => ({ file, names: [name] }));
}
