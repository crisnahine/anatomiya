import { test } from "node:test";
import assert from "node:assert/strict";

import { namesakeCompanions, namesakeIndex } from "../plugins/anatomiya/lib/companions.mjs";
import { dirOf } from "../plugins/anatomiya/lib/paths.mjs";
import { doublingRatio, LINEAR } from "./growth.mjs";

const file = (rel) => ({ rel });
// A test file that names what it covers. The specifiers are what the parser
// records for a real file, relative to the test's own directory.
const imports = (rel, modules) => ({
  rel,
  facets: { imports: modules.map((module) => ({ module, names: [], relative: true })) },
});

test("a same-stem spec in an unrelated directory is not credited", () => {
  // puppet: lib/puppet/network.rb has no test anywhere. A decoy spec planted at
  // spec/unit/totally_unrelated/network_spec.rb, whose body describes something
  // with no relation to Puppet::Network, must not move the count.
  const source = [file("lib/puppet/network.rb")];
  const decoy = [file("spec/unit/totally_unrelated/network_spec.rb")];

  assert.deepEqual(namesakeCompanions(source, [], "lib/puppet"), { with: 0, of: 1, root: null });
  assert.deepEqual(namesakeCompanions(source, decoy, "lib/puppet"), { with: 0, of: 1, root: null });
});

test("many packages defining the same basename credit only the one with a real spec", () => {
  // openproject: 24 of 30 engines define Engine < Rails::Engine and exactly one,
  // backlogs, has a real engine_spec.rb. costs and github_integration must not
  // be credited via backlogs' spec merely for sharing the stem "engine".
  const backlogs = [
    file("modules/backlogs/lib/backlogs/engine.rb"),
    file("modules/backlogs/lib/backlogs/version.rb"),
  ];
  const tests = [
    file("modules/backlogs/spec/backlogs/engine_spec.rb"),
    file("modules/backlogs/spec/backlogs/version_spec.rb"),
  ];

  assert.deepEqual(namesakeCompanions(backlogs, tests, "modules/backlogs/lib/backlogs"), {
    with: 2,
    of: 2,
    root: "modules/backlogs/spec/backlogs",
  });

  const costsEngine = [file("modules/costs/lib/costs/engine.rb")];
  assert.deepEqual(namesakeCompanions(costsEngine, tests, "modules/costs/lib/costs"), {
    with: 0,
    of: 1,
    root: null,
  });
});

test("a same-stem file in another language is not credited", () => {
  // plots2 credits cable.js, a WebSocket consumer, with a server-side
  // cable_test.rb: the two share a stem and nothing else.
  const source = [file("app/assets/javascripts/channels/cable.js")];
  const tests = [file("test/models/cable_test.rb")];

  assert.deepEqual(namesakeCompanions(source, tests, "app/assets/javascripts/channels"), {
    with: 0,
    of: 1,
    root: null,
  });
});

test("a bare top-level test directory does not answer every root's producers", () => {
  // Before this fix an empty tail matched unconditionally, so any same-stem
  // file anywhere, including a bare test/ directory with no structural
  // relation to the root, was credited. A bare tree-word directory still has
  // to mirror the root it is credited to.
  const source = [file("apps/www/Page0.tsx"), file("apps/www/Page1.tsx")];
  const tests = [file("test/Page0.test.tsx"), file("test/Page1.test.tsx")];

  assert.deepEqual(namesakeCompanions(source, tests, "apps/www"), { with: 0, of: 2, root: null });
});

test("the overview and an area file agree about the same files", () => {
  // huginn: app/assets/javascripts/components stated "2 of 6", crediting
  // form_configurable.js and utils.js with unrelated RSpec files, while the
  // same files scoped under app/assets (non-empty tail) correctly read "0 of
  // 18". Both evaluations must agree.
  const files = [
    file("app/assets/javascripts/components/form_configurable.js"),
    file("app/assets/javascripts/components/utils.js"),
  ];
  const tests = [file("spec/concerns/form_configurable_spec.rb"), file("spec/lib/utils_spec.rb")];

  const coarse = namesakeCompanions(files, tests, "app/assets");
  const fine = namesakeCompanions(files, tests, "app/assets/javascripts/components");

  assert.deepEqual(coarse, { with: 0, of: 2, root: null });
  assert.deepEqual(fine, { with: 0, of: 2, root: null });
});

test("a nested corpus is unaffected: the same engine shape one level up stays byte-identical", () => {
  // The tail is non-empty here (`budgets/lib/budgets`), the path openproject
  // measured zero cross-engine leakage over 2,623 producers on. Pinned so the
  // empty-tail fix cannot be the thing that moves it.
  const source = [
    file("modules/budgets/lib/budgets/engine.rb"),
    file("modules/budgets/lib/budgets/railtie.rb"),
  ];
  const tests = [
    file("modules/budgets/spec/budgets/engine_spec.rb"),
    file("modules/budgets/spec/budgets/railtie_spec.rb"),
  ];

  assert.deepEqual(namesakeCompanions(source, tests, "modules"), {
    with: 2,
    of: 2,
    root: "modules/budgets/spec",
  });
});

test("an empty tail still finds its companion when the whole directory mirrors the root", () => {
  const source = [file("app/models/foo.rb"), file("app/models/bar.rb")];
  const tests = [file("spec/models/foo_spec.rb"), file("spec/models/bar_spec.rb")];

  assert.deepEqual(namesakeCompanions(source, tests, "app/models"), {
    with: 2,
    of: 2,
    root: "spec/models",
  });
});

test("a source root whose tree-less form outruns the spec tree still credits its own files", () => {
  // `app/widgets` is a Rails autoload root, so `app/widgets/widgets/context.rb` is
  // `Widgets::Context` and its spec is `spec/widgets/context_spec.rb`. Stripping the
  // tree words leaves `widgets/widgets` against `widgets`, and the mirror was asked in one
  // direction only, so every file sitting directly in that root read untested.
  const src = ["context", "rack_app", "tool_list"].map((n) => file(`app/widgets/widgets/${n}.rb`));
  const tst = ["context", "rack_app", "tool_list"].map((n) => file(`spec/widgets/${n}_spec.rb`));

  assert.deepEqual(namesakeCompanions(src, tst, "app/widgets/widgets", namesakeIndex(tst, src)), {
    with: 3,
    of: 3,
    root: "spec/widgets",
  });
});

test("one file answers the same at that root and at the area inside it", () => {
  // The same invariant the package case pins, on the other trigger:
  // `app/widgets/widgets/admin/context.rb` read 1 of 1 at `app/widgets/widgets` and 0 of
  // 1 at the directory it actually sits in.
  const src = [file("app/widgets/widgets/admin/context.rb")];
  const tst = [file("spec/widgets/admin/context_spec.rb")];
  const byStem = namesakeIndex(tst, src);

  assert.equal(
    namesakeCompanions(src, tst, "app/widgets/widgets/admin", byStem).with,
    namesakeCompanions(src, tst, "app/widgets/widgets", byStem).with
  );
});

test("the reversed mirror is asked of a test tree and of nothing else", () => {
  // H18 measured the unguarded match at 668 false matches on openproject, 43.5%
  // of everything it found, so the reversed direction is held to a directory
  // whose top segment is a tree the repository keeps tests in. Without that,
  // any deeper directory sharing a tail answers.
  const src = [file("app/vendor/stripe/client.rb")];

  assert.equal(
    namesakeCompanions(src, [file("spec/stripe/client_spec.rb")], "app/vendor/stripe").with,
    1,
    "a spec tree answers"
  );
  // The tree-less form of this one is `stripe`, which the root's own
  // `vendor/stripe` ends with, so the mirror answers and only the tree test
  // refuses it. A candidate the mirror would have refused anyway pins nothing.
  assert.equal(
    namesakeCompanions(src, [file("stripe/client_spec.rb")], "app/vendor/stripe").with,
    0,
    "and a directory that is nobody's test tree does not"
  );
});

test("neither direction of the empty-tail mirror crosses an engine", () => {
  // mastodon keeps `app/javascript/mastodon/models/account.ts` beside
  // `app/models/account.rb`, and holds both a `spec/models` and a
  // `spec/javascript`. Each direction credited the other language's file: the
  // TypeScript model took the Ruby spec, and the Ruby model took the
  // TypeScript test. The forward direction matched a shape and the reversed one
  // matches a name, and neither is evidence across an engine.
  const ts = [file("app/javascript/mastodon/models/account.ts")];
  const rb = [file("app/models/account.rb")];

  assert.equal(namesakeCompanions(ts, [file("spec/models/account_spec.rb")], "app/javascript/mastodon/models").with, 0);
  assert.equal(namesakeCompanions(rb, [file("spec/javascript/models/account.test.ts")], "app/models").with, 0);

  assert.equal(
    namesakeCompanions(rb, [file("spec/models/account_spec.rb")], "app/models").with,
    1,
    "and the same shape within one engine still answers"
  );
});

test("a component and the test file beside it are one engine, whatever the extension spells", () => {
  // `language` tells `.tsx` from `.ts`, which is the grammar the parser is
  // asked for and not what a test may cover: a component tested by a plain
  // `.ts` file is the ordinary shape in every React repository there is.
  const src = [file("packages/ui/src/components/Button.tsx")];

  assert.equal(namesakeCompanions(src, [file("spec/components/Button.test.ts")], "packages/ui/src/components").with, 1);
  assert.equal(namesakeCompanions(src, [file("spec/components/Button.spec.rb")], "packages/ui/src/components").with, 0);
});

test("a spec numbered to run in order covers the module named after its number, in a language read as text alone", () => {
  const answered = (source, spec, root) => {
    const src = [file(source)];
    const tst = [file(spec)];
    return namesakeCompanions(src, tst, root, namesakeIndex(tst, src)).with;
  };
  assert.equal(answered("kong/api/api_helpers.lua", "spec/01-unit/07-api_helpers_spec.lua", "kong"), 1);
  assert.equal(answered("kong/api/helpers.lua", "spec/01-unit/07-api_helpers_spec.lua", "kong"), 0, "the whole name after the number");
  assert.equal(answered("app/models/user.rb", "spec/models/07-user_spec.rb", "app"), 0);
  assert.equal(answered("scripts/10-setup.sh", "tests/10-setup.bats", "scripts"), 1, "a source with the number itself");
  const src = [file("scripts/10-setup.sh"), file("scripts/setup.sh")];
  const tst = [file("tests/10-setup.bats")];
  assert.deepEqual(src.map((f) => namesakeCompanions([f], tst, "scripts", namesakeIndex(tst, src)).with), [1, 0], "and not the one without it");
});

test("a TypeScript test mirrors a Vue component of the same stem", () => {
  // The family and not the language: a component's test is a plain `.ts` file
  // in every Vue and Svelte repository, and the two are different languages.
  const src = [file("packages/ui/src/components/Foo.vue")];

  assert.equal(namesakeCompanions(src, [file("spec/components/Foo.spec.ts")], "packages/ui/src/components").with, 1);
  assert.equal(namesakeCompanions(src, [file("spec/components/Foo.spec.rb")], "packages/ui/src/components").with, 0);
});

test("the reversed mirror is refused across an engine, whichever way it is asked", () => {
  // mastodon keeps `app/javascript/mastodon/models/account.ts` beside
  // `app/models/account.rb`, and `spec/models/account_spec.rb` covers the Ruby
  // one. Asked in reverse with no language test, the TypeScript model was
  // credited with the Ruby spec: 8 of its 17 files, on a corpus measurement.
  // The forward direction already matched a shape; this one matches a name.
  const src = [file("app/javascript/mastodon/models/account.ts")];
  const tst = [file("spec/models/account_spec.rb")];

  assert.deepEqual(namesakeCompanions(src, tst, "app/javascript/mastodon/models"), { with: 0, of: 1, root: null });

  const ruby = [file("app/widgets/widgets/context.rb")];
  assert.equal(
    namesakeCompanions(ruby, [file("spec/widgets/context_spec.rb")], "app/widgets/widgets").with,
    1,
    "and the same shape within one language still answers"
  );
});

test("a candidate whose directory is nothing but tree words is not asked in reverse", () => {
  // `withoutTree("spec")` is the empty string, and an empty candidate matched
  // against the root would answer whatever sits under it.
  const src = [file("app/vendor/stripe/client.rb")];
  const tst = [file("spec/client_spec.rb")];

  assert.deepEqual(namesakeCompanions(src, tst, "app/vendor/stripe"), { with: 0, of: 1, root: null });
});

test("the nested path is never asked the reversed question, which has nothing to ask it of", () => {
  // `rootBare` is null wherever the tail is not empty, and the reversed call
  // puts it in the receiver position, so an unguarded version throws on every
  // repository rather than counting one wrong.
  const src = [file("packages/foo/src/parser.ts")];
  const tst = [file("packages/foo/test/parser.test.ts")];

  assert.doesNotThrow(() => namesakeCompanions(src, tst, "packages", namesakeIndex(tst, src)));
});

test("a colocated namesake at an evaluated root is still credited", () => {
  const source = [file("src/components/Foo.tsx"), file("src/components/Bar.tsx")];
  const tests = [file("src/components/Foo.test.tsx"), file("src/components/Bar.test.tsx")];

  assert.deepEqual(namesakeCompanions(source, tests, "src/components"), {
    with: 2,
    of: 2,
    root: "src/components",
  });
});

test("a bare tree word at the repository root still answers its own files", () => {
  const source = [file("a.ts"), file("b.ts")];
  const tests = [file("a.test.ts"), file("b.test.ts")];

  assert.deepEqual(namesakeCompanions(source, tests, ""), { with: 2, of: 2, root: null });
});

test("a test directory beside the file at an evaluated root is still credited", () => {
  const source = [file("src/components/Foo.tsx"), file("src/components/Bar.tsx")];
  const tests = [
    file("src/components/__tests__/Foo.test.tsx"),
    file("src/components/__tests__/Bar.test.tsx"),
  ];

  assert.deepEqual(namesakeCompanions(source, tests, "src/components"), {
    with: 2,
    of: 2,
    root: "src/components/__tests__",
  });
});

test("a namesake root named by a majority says how many of the matches sit there", () => {
  // The half rule names the place on 3 of 4, and the line put all 4 under it.
  const source = ["alpha", "beta", "gamma", "delta", "eps"].map((n) => file(`src/utils/${n}.ts`));
  const tests = [
    ...["alpha", "beta", "gamma"].map((n) => file(`src/utils/__tests__/${n}.test.ts`)),
    file("src/utils/delta.test.ts"),
  ];

  assert.deepEqual(namesakeCompanions(source, tests, "src/utils"), {
    with: 4,
    of: 5,
    root: "src/utils/__tests__",
    under: 3,
  });
});

test("namesakeIndex builds the stem map namesakeCompanions is handed", () => {
  const index = namesakeIndex([file("spec/models/foo_spec.rb")]);

  assert.deepEqual(index.get("foo"), [
    { rel: "spec/models/foo_spec.rb", stem: "foo", dir: "spec/models", bare: "models", covers: new Set(), owner: null, componentOwner: null, paired: null },
  ]);
});

test("a flat repository still pairs its own top-level roots", () => {
  // This repository's own shape: scripts/measure-layout.mjs is tested by
  // test/measure-layout.test.mjs, and 8 of its 15 scripts pair that way. Both
  // sides sit at the top of the tree, which is what separates this from the
  // decoys above and from a package root answered by a repository-wide test/.
  const scripts = [
    file("scripts/measure-layout.mjs"),
    file("scripts/seed-defaults.mjs"),
    file("scripts/validate.mjs"),
  ];
  const tests = [file("test/measure-layout.test.mjs"), file("test/seed-defaults.test.mjs")];

  assert.deepEqual(namesakeCompanions(scripts, tests, "scripts", namesakeIndex(tests)), {
    with: 2,
    of: 3,
    root: "test",
  });
});

test("a top-level test tree pairs however it files its tests inside itself", () => {
  // Splitting tests by type under the test root is ordinary: test/unit,
  // test/integration. `unit` is nobody's tree word, so requiring the candidate's
  // own directory to reduce to nothing refused a real pair. What both sides
  // share is the top of the tree, not the shape below it.
  const source = [file("scripts/build.mjs"), file("scripts/deploy.mjs"), file("scripts/release.mjs")];
  const typed = [file("test/unit/build.test.mjs"), file("test/unit/deploy.test.mjs")];

  assert.equal(namesakeCompanions(source, typed, "scripts", namesakeIndex(typed)).with, 2);
});

test("a top-level pair still has to be written in the same language", () => {
  // plots2 credited a 17-line WebSocket consumer with a server-side Ruby spec.
  // The nested path never had to ask, since the directories part first; two
  // files at the top of the tree share a stem and nothing else.
  const source = [file("scripts/release.mjs")];
  const other = [file("test/release_spec.rb")];
  const same = [file("test/release.test.mjs")];

  assert.equal(namesakeCompanions(source, other, "scripts", namesakeIndex(other)).with, 0);
  assert.equal(namesakeCompanions(source, same, "scripts", namesakeIndex(same)).with, 1);
});

test("a test tree nested inside a package does not answer a top-level file", () => {
  // The producer is at the top of the tree, so the candidate has to be too: a
  // package's own test directory answers that package, not the repository root.
  const source = [file("scripts/runner.mjs")];
  const packaged = [file("packages/tool/test/runner.test.mjs")];

  assert.equal(namesakeCompanions(source, packaged, "scripts", namesakeIndex(packaged)).with, 0);
});

test("a nested producer is credited by the test of its own name that imports it", () => {
  // The shape this repository's second plugin had: its sources sat together in
  // a `hooks` directory and every test sat flat under `test/`. The tail
  // `hooks` mirrors nothing on the other side, so path shape alone reads 0 of 5
  // over five files that are each genuinely tested. The import edge is what
  // separates this from the decoys above, which name nothing they cover.
  const names = ["counters", "hook-io", "session-start", "sweep", "upstream"];
  const source = names.map((n) => file(`second/hooks/${n}.mjs`));
  const tests = names.map((n) =>
    imports(`test/${n}.test.mjs`, [`../second/hooks/${n}.mjs`]));

  assert.deepEqual(namesakeCompanions(source, tests, "second", namesakeIndex(tests)), {
    with: 5,
    of: 5,
    root: "test",
  });
});

test("a test that imports another file of the same stem does not credit this one", () => {
  // The import edge is only evidence for the file it actually names. Two
  // packages holding an index.mjs are answered by the test that imports each,
  // never by the other, which is the openproject engine_spec shape read through
  // the new branch rather than through the tail.
  const source = [file("packages/one/index.mjs"), file("packages/two/index.mjs")];
  const tests = [imports("test/index.test.mjs", ["../packages/one/index.mjs"])];

  assert.deepEqual(namesakeCompanions(source, tests, "packages", namesakeIndex(tests)), {
    with: 1,
    of: 2,
    root: null,
  });
});

test("a bare package specifier names no file in this repository", () => {
  // `import { counters } from "counters"` is a dependency, not the file beside
  // it, and resolving it as a path would credit any file that shares the name.
  const source = [file("second/hooks/counters.mjs")];
  const tests = [imports("test/counters.test.mjs", ["counters"])];

  assert.equal(namesakeCompanions(source, tests, "second", namesakeIndex(tests)).with, 0);
});

test("an import climbing above the repository root names nothing", () => {
  // Nested, so the top-level pair cannot be what answers it: only the import
  // edge could, and it names a file above the tree that this corpus never held.
  const source = [file("pkg/hooks/counters.mjs")];
  const tests = [imports("test/counters.test.mjs", ["../../outside/counters.mjs"])];

  assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 0);
});

test("an extension-less specifier answers the file it resolves to", () => {
  // TypeScript and bundler resolution both write the import without the
  // extension, so the two spellings have to reach the same file.
  const source = [file("src/deep/parser.ts")];
  const tests = [imports("test/parser.test.ts", ["../src/deep/parser"])];

  assert.equal(namesakeCompanions(source, tests, "src", namesakeIndex(tests)).with, 1);
});

test("a test naming nothing it covers is still refused by path shape alone", () => {
  // The pinned apps/www decoy, restated with facets present but empty: a parsed
  // file that imports nothing has said nothing, and the tail still governs.
  const source = [file("apps/www/Page0.tsx"), file("apps/www/Page1.tsx")];
  const tests = [imports("test/Page0.test.tsx", []), imports("test/Page1.test.tsx", [])];

  assert.deepEqual(namesakeCompanions(source, tests, "apps/www", namesakeIndex(tests)), {
    with: 0,
    of: 2,
    root: null,
  });
});

test("a data file of the same name is not the module beside it", () => {
  // Dropping the extension to let `./parser` answer `parser.ts` also let
  // `./defaults.json` answer `defaults.mjs`, crediting a module with a test
  // that only ever reads the table next to it.
  // Nested, so only the import edge could answer it, and the edge names the
  // table rather than the module.
  const source = [file("pkg/lib/defaults.mjs")];
  const tests = [imports("test/defaults.test.mjs", ["../pkg/lib/defaults.json"])];

  assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 0);
});

test("a structural root outvotes an import edge that sorted earlier", () => {
  // An integration test in another package imports these models and sorts
  // before the package's own spec tree. The import edge is evidence that the
  // file is tested; it is not evidence about where this package keeps tests,
  // and claiming the vote left the line naming a directory in a different
  // package.
  const names = ["queue", "worker", "mailer", "cache"];
  const source = names.map((n) => file(`packages/core/src/models/${n}.ts`));
  const tests = [
    ...names.map((n) => imports(`apps/admin/test/${n}.test.ts`, [`../../../packages/core/src/models/${n}`])),
    ...names.map((n) => file(`packages/core/spec/models/${n}.test.ts`)),
  ];

  assert.deepEqual(namesakeCompanions(source, tests, "packages/core", namesakeIndex(tests)), {
    with: 4,
    of: 4,
    root: "packages/core/spec",
  });
});

test("a directory import is not the file of the same name beside it", () => {
  // `../pkg/src/foo/` means `foo/index.js`. Nothing is resolved against the
  // filesystem here, so the directory answers nothing rather than answering the
  // unrelated sibling that shares its name.
  const source = [file("pkg/src/foo.js")];
  const tests = [imports("test/foo.test.js", ["../pkg/src/foo/"])];

  assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 0);
});

test("a .js specifier answers the .ts file it is written for", () => {
  // TypeScript under NodeNext requires the compiled extension in the specifier,
  // so `../src/parser.js` is how a spec names `src/parser.ts`. It is the
  // dominant modern spelling and it is not a different file.
  const source = [file("pkg/src/parser.ts")];
  const tests = [imports("test/parser.test.ts", ["../pkg/src/parser.js"])];

  assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 1);
});

test("a build-tool suffix on a specifier still names the file", () => {
  // Vite and webpack spell a loader with a query, and the file it names is the
  // file before the question mark.
  const source = [file("pkg/src/worker.ts")];
  const tests = [imports("test/worker.test.ts", ["../pkg/src/worker.ts?worker"])];

  assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 1);
});

test("a root that reduces to the repository itself is not a place, and does not outvote one", () => {
  // `wholeRoot` answers the empty string when the candidate's own directory is
  // the whole tail. The renderer already refuses to print that, so counting it
  // as a vote only let it beat a directory that is a real place.
  const source = ["a", "b", "c", "d"].map((n) => file(`app/models/${n}.mjs`));
  const tests = [
    file("models/a.test.mjs"),
    file("models/b.test.mjs"),
    imports("zz/spec/c.test.mjs", ["../../app/models/c.mjs"]),
    imports("zz/spec/d.test.mjs", ["../../app/models/d.mjs"]),
  ];

  assert.deepEqual(namesakeCompanions(source, tests, "app", namesakeIndex(tests)), {
    with: 4,
    of: 4,
    root: "zz/spec",
    under: 2,
  });
});

test("a compiled specifier answers the TypeScript file and nothing else of that name", () => {
  // `./foo.js` is how NodeNext spells `foo.ts`. It is not how anything
  // spells `lib/foo.json` or `lib/foo.css`, and stripping the extension outright
  // credited every file in the directory that shared the stem.
  const source = [file("pkg/lib/foo.ts"), file("pkg/lib/foo.json"), file("pkg/lib/foo.css")];
  const tests = [imports("test/foo.test.js", ["../pkg/lib/foo.js"])];

  assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 1);
});

test("a dot segment is a directory like any other and answers nothing", () => {
  // `../pkg/src/x/.` and `../pkg/src/x/..` name directories, the same shape the
  // trailing slash names, and resolving them left a directory standing for the
  // module beside it.
  const source = [file("pkg/src/x.mjs")];
  const here = [imports("test/x.test.mjs", ["../pkg/src/x/."])];
  const up = [imports("test/x.test.mjs", ["../pkg/src/x/.."])];

  assert.equal(namesakeCompanions(source, here, "pkg", namesakeIndex(here)).with, 0);
  assert.equal(namesakeCompanions(source, up, "pkg", namesakeIndex(up)).with, 0);
});

test("a colocated test answers for itself, and a second suite does not take the place", () => {
  // The tests sit beside the files. `wholeRoot` reduces that to the repository
  // itself, which is not a name worth printing, and the answer is to print no
  // place rather than to hand it to a cypress tree that merely imports them.
  const names = ["Button", "Card", "Modal", "Tabs"];
  const source = names.map((n) => file(`src/${n}.jsx`));
  const tests = [
    ...names.map((n) => file(`src/${n}.test.jsx`)),
    ...names.map((n) => imports(`cypress/${n}.test.jsx`, [`../src/${n}.jsx`])),
  ];

  assert.deepEqual(namesakeCompanions(source, tests, "", namesakeIndex(tests)), {
    with: 4,
    of: 4,
    root: null,
  });
});

test("a specifier with no extension reaches only what a resolver would reach", () => {
  // `../src/parser` resolves to the module, never to the stylesheet, the table
  // or the declaration file that share its name. Only the population filter one
  // caller applies was keeping those out.
  const source = ["ts", "d.ts", "py", "css", "json"].map((e) => file(`pkg/src/parser.${e}`));
  const tests = [imports("test/parser.test.ts", ["../pkg/src/parser"])];

  assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 1);
});

test("a package answers the same whichever root above it is evaluated", () => {
  // The overview counts a root and an area file counts a directory inside it,
  // and both ask this. `packages/foo` read 0 of 2 where `packages` and
  // `packages/foo/src` both read 2 of 2: the tail there is `src`, which is a
  // tree word, and nothing was left to match a candidate against.
  const src = [file("packages/foo/src/parser.ts"), file("packages/foo/src/lexer.ts")];
  const tst = [file("packages/foo/test/parser.test.ts"), file("packages/foo/test/lexer.test.ts")];
  const byStem = namesakeIndex(tst);

  for (const root of ["packages", "packages/foo", "packages/foo/src"]) {
    assert.deepEqual(
      namesakeCompanions(src, tst, root, byStem),
      { with: 2, of: 2, root: "packages/foo/test" },
      root
    );
  }
});

test("a spec in a sibling namespace does not answer this one's file", () => {
  // a measured Rails API: app/services/payments/reports/generate.rb has no spec.
  // Counted against the area's own tail, `reports`, every directory of specs
  // ending in `/reports` answered it, and the shipping spec was credited to
  // payments. The kinds line then said 15 where the pairing claim said 13.
  const payments = [
    file("app/services/payments/reports/generate.rb"),
    file("app/services/payments/reports/start.rb"),
    file("app/services/payments/charge.rb"),
  ];
  const shipping = [
    file("app/services/shipping/reports/generate.rb"),
    file("app/services/shipping/reports/start.rb"),
  ];
  const specs = [
    file("spec/services/shipping/reports/generate_spec.rb"),
    file("spec/services/shipping/reports/start_spec.rb"),
    file("spec/services/payments/charge_spec.rb"),
  ];
  // The whole corpus's sources, which is what decides contention: the index is
  // built once per scan over every file, and a root only ever holds one side.
  const byStem = namesakeIndex(specs, [...payments, ...shipping]);

  assert.deepEqual(namesakeCompanions(payments, specs, "app/services/payments", byStem), {
    with: 1,
    of: 3,
    root: null,
  });
  // Shipping keeps both: they are its specs, and refusing payments must not cost
  // the directory that actually owns them.
  assert.deepEqual(namesakeCompanions(shipping, specs, "app/services/shipping", byStem), {
    with: 2,
    of: 2,
    root: "spec/services/shipping",
  });
});

test("a directory that spells its specs with a longer suffix is counted on that spelling", () => {
  // a measured Rails API writes 52 of its 166 models as `<name>_model_spec.rb`
  // and 46 on the bare suffix. Read on the bare one alone the overview said
  // `46 of 166 have a namesake test`, which is a repository that specs its
  // models at 57% reading as one that does it at 28%.
  const models = Array.from({ length: 20 }, (_, i) => `app/models/m${i}.rb`).map(file);
  const specs = [
    ...models.slice(0, 6).map((f) => file(`spec/models/${f.rel.slice(11, -3)}_spec.rb`)),
    ...models.slice(6, 14).map((f) => file(`spec/models/${f.rel.slice(11, -3)}_model_spec.rb`)),
  ];

  assert.deepEqual(namesakeCompanions(models, specs, "app/models", namesakeIndex(specs, models)), {
    with: 14,
    of: 20,
    root: "spec/models",
  });
});

test("a suffix a handful of files carry names another file, and is not learned", () => {
  // `m30_membership_spec.rb` is M30Membership's spec. Learning it would credit
  // `m30.rb` with a test written for something else.
  const models = Array.from({ length: 40 }, (_, i) => `app/models/m${i}.rb`).map(file);
  const specs = [
    ...models.slice(0, 30).map((f) => file(`spec/models/${f.rel.slice(11, -3)}_spec.rb`)),
    file("spec/models/m30_membership_spec.rb"),
    file("spec/models/m31_membership_spec.rb"),
  ];

  assert.deepEqual(namesakeCompanions(models, specs, "app/models", namesakeIndex(specs, models)), {
    with: 30,
    of: 40,
    root: "spec/models",
  });
});

test("where only the import edge answers, a suite beside the code beats a distant one", () => {
  // Both directories hold a namesake test that imports the file, so the count
  // is right either way and only the place is in question. `e2e` won it by
  // sorting before `pkg`, and the repository keeps its unit specs beside the
  // code. Measured over the corpus: of 38 roots with two covering directories,
  // 34 had one beside the code and the printed root was that one in all 34, so
  // preferring it costs nothing measured and settles the rest.
  const names = ["a", "b", "c", "d", "e"];
  const src = names.map((x) => file(`pkg/hooks/${x}.ts`));
  const tests = [
    ...names.map((x) => imports(`e2e/${x}.test.ts`, [`../pkg/hooks/${x}.js`])),
    ...names.map((x) => imports(`pkg/hooks/__spec__/${x}.test.ts`, [`../${x}.js`])),
  ];

  assert.deepEqual(namesakeCompanions(src, tests, "pkg", namesakeIndex(tests)), {
    with: 5,
    of: 5,
    root: "pkg/hooks/__spec__",
  });
});

test("ownership is decided within one language, so a Ruby spec cannot be owned by a JS module", () => {
  // `learnStemExtras` already refuses to read `index_spec.rb` as `index.js`'s
  // test. Ownership asked the same question keyed on the stem alone, so a
  // module that merely shares a name and sits deeper could take a spec off the
  // Ruby file the spec is structurally written for, and the model then read as
  // untested.
  const models = [file("app/models/user.rb")];
  const sources = [...models, file("app/javascript/admin/models/user.mjs")];
  const specs = [file("spec/admin/models/user_spec.rb")];

  assert.deepEqual(namesakeCompanions(models, specs, "app/models", namesakeIndex(specs, sources)), {
    with: 1,
    of: 1,
    root: null,
  });
});

test("a test file answering two stems is owned once per stem, not once overall", () => {
  // `spec/models/badge_model_spec.rb` is the literal namesake of
  // `badge_model.rb` and the learned-spelling namesake of `badge.rb`.
  // Carried as one owner on one shared object, whichever stem was decided last
  // won, and the file whose own name the spec spells read untested.
  const models = [
    file("app/models/badge.rb"),
    file("app/models/badge_model.rb"),
    file("app/models/company.rb"),
    file("app/models/device.rb"),
    file("app/models/order.rb"),
  ];
  const sources = [...models, file("app/legacy/badge.rb")];
  const specs = ["badge", "company", "device", "order"].map((n) => file(`spec/models/${n}_model_spec.rb`));
  const byStem = namesakeIndex(specs, sources);

  assert.deepEqual(namesakeCompanions([file("app/models/badge_model.rb")], specs, "app/models", byStem), {
    with: 1,
    of: 1,
    root: null,
  });
});

test("a learned spelling begins where the covered name ends, at a separator", () => {
  // `m0.rb` beside `m0book_spec.rb` is not `m0`'s spec with a `book_spec`
  // spelling; it is `m0book`'s. Every real second spelling measured starts at
  // a separator, `_model_spec`, `.unittest`, `-test`, and on a small root the
  // floor and the share coincide, so the noise gate alone does not separate it.
  const models = Array.from({ length: 10 }, (_, i) => file(`app/models/m${i}.rb`));
  const specs = [0, 1, 2].map((i) => file(`spec/models/m${i}book_spec.rb`));

  assert.deepEqual(namesakeCompanions(models, specs, "app/models", namesakeIndex(specs, models)), {
    with: 0,
    of: 10,
    root: null,
  });
});

test("an incidental import does not take a test off the file it sits beside", () => {
  // A spec reaching its own subject through an index file, and naming a
  // same-stem module elsewhere as a stub, said outright that it covers the
  // stub. Taken as proof, it moved the test off the file in its own directory,
  // which already had it, onto one two directories away that has its own.
  const sources = [file("src/api/client.js"), file("src/db/client.js")];
  const tests = [
    imports("src/api/client.test.js", ["./index.js", "../db/client.js"]),
    imports("src/db/client.test.js", ["./client.js"]),
  ];
  const byStem = namesakeIndex(tests, sources);

  assert.deepEqual(namesakeCompanions([file("src/api/client.js")], tests, "src/api", byStem), {
    with: 1,
    of: 1,
    root: null,
  });
});

test("the share decides a spelling, not the floor alone", () => {
  // Four files carry `_helper`, which clears the floor of three and sits at a
  // twentieth of the directory, well under the measured fifth. Pinning the two
  // gates apart: with only the floor to answer to, this would be learned.
  const models = Array.from({ length: 80 }, (_, i) => file(`app/models/m${i}.rb`));
  const specs = [
    ...Array.from({ length: 76 }, (_, i) => file(`spec/models/m${i}_spec.rb`)),
    ...[76, 77, 78, 79].map((i) => file(`spec/models/m${i}_helper_spec.rb`)),
  ];

  assert.deepEqual(namesakeCompanions(models, specs, "app/models", namesakeIndex(specs, models)), {
    with: 76,
    of: 80,
    root: "spec/models",
  });
});

test("a test that imports one file and mirrors another decides neither", () => {
  // Two readings of the edge, each with a counter-example the other gets right,
  // and no repository in the corpus holds the shape to settle them. Where the
  // import and the structure disagree the candidate is left unowned, so it goes
  // on answering both: at worst a false positive, never a retired real test.
  const across = [file("src/foo/parse.js"), file("src/bar/parse.js")];
  const tests = [imports("test/foo/parse.test.js", ["../../src/bar/parse.js"])];
  const byStem = namesakeIndex(tests, across);

  assert.equal(byStem.get("parse")[0].owner, null, "neither signal wins");
  for (const rel of ["src/foo/parse.js", "src/bar/parse.js"]) {
    assert.deepEqual(namesakeCompanions([file(rel)], tests, dirOf(rel), byStem), {
      with: 1,
      of: 1,
      root: null,
    }, rel);
  }
});

test("an import agreeing with the structure settles a tie between two spellings", () => {
  // `src/a/parse.js` and `src/a/parse.mjs` sit in one directory, so structure
  // cannot separate them and the import names which one the spec covers.
  const both = [file("src/a/parse.js"), file("src/a/parse.mjs")];
  const tests = [imports("src/a/parse.test.js", ["./parse.js"])];
  const byStem = namesakeIndex(tests, both);

  assert.equal(byStem.get("parse")[0].owner, "src/a/parse.js");
  assert.deepEqual(namesakeCompanions([file("src/a/parse.mjs")], tests, "src/a", byStem), {
    with: 0,
    of: 1,
    root: null,
  });
});

test("one stem holding two languages decides each against its own sources", () => {
  // `foo_spec.rb` and `foo.test.js` share the stem `foo`, so they sit in one
  // bucket. Read against whichever language happened to sort first, the other
  // language's candidate was matched to the wrong source list.
  const sources = [
    file("app/models/foo.rb"),
    file("app/models/nested/foo.rb"),
    file("src/foo.js"),
    file("src/nested/foo.js"),
  ];
  const tests = [file("spec/models/nested/foo_spec.rb"), file("test/nested/foo.test.js")];
  const byStem = namesakeIndex(tests, sources);
  const owners = Object.fromEntries(byStem.get("foo").map((t) => [t.rel, t.owner]));

  assert.equal(owners["spec/models/nested/foo_spec.rb"], "app/models/nested/foo.rb");
  assert.equal(owners["test/nested/foo.test.js"], "src/nested/foo.js");
});

test("a spec importing a component by its full name covers it", () => {
  // Nested under a flat test tree, so no path shape answers and only the
  // import can.
  for (const ext of ["vue", "svelte"]) {
    const source = [file(`pkg/src/Foo.${ext}`)];
    const tests = [imports("test/Foo.spec.ts", [`../pkg/src/Foo.${ext}`])];

    assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 1, ext);
  }
});

test("a bare stem does not resolve to a component", () => {
  // A bundler needs the extension spelled, and `./Foo.vue.js` is another file.
  for (const ext of ["vue", "svelte"]) {
    const source = [file(`pkg/src/Foo.${ext}`)];
    for (const spec of ["../pkg/src/Foo", `../pkg/src/Foo.${ext}.js`, `../pkg/src/Foo.${ext}.ts`]) {
      const tests = [imports("test/Foo.spec.ts", [spec])];

      assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 0, spec);
    }
  }
});

test("a loader query on a component names the file it names on any other", () => {
  const source = [file("pkg/src/Foo.vue"), file("pkg/src/worker.ts")];
  const tests = [
    imports("test/Foo.spec.ts", ["../pkg/src/Foo.vue?raw"]),
    imports("test/worker.spec.ts", ["../pkg/src/worker.ts?raw"]),
  ];

  assert.equal(namesakeCompanions(source, tests, "pkg", namesakeIndex(tests)).with, 2);
});

test("a component with a test of its name beside it reads as a .tsx file there does", () => {
  // Neither test imports anything: the directory the two share is the evidence.
  const beside = (ext) => {
    const source = [file(`src/components/Bar.${ext}`), file(`src/components/Baz.${ext}`)];
    const tests = [imports("src/components/Bar.test.ts", [])];
    return namesakeCompanions(source, tests, "src/components", namesakeIndex(tests, source));
  };

  assert.deepEqual(beside("tsx"), { with: 1, of: 2, root: null });
  assert.deepEqual(beside("vue"), beside("tsx"));
  assert.deepEqual(beside("svelte"), beside("tsx"));
});

test("a component with a same-stem test in an unrelated directory reads as a .tsx file there does", () => {
  const apart = (ext) => {
    const source = [file(`apps/www/Page0.${ext}`)];
    const tests = [imports("test/Page0.test.ts", [])];
    return namesakeCompanions(source, tests, "apps/www", namesakeIndex(tests, source));
  };

  assert.deepEqual(apart("tsx"), { with: 0, of: 1, root: null });
  assert.deepEqual(apart("vue"), apart("tsx"));
});

test("each of the seven languages pairs a test with the file its own spelling names", () => {
  const pairs = [
    ["pkg/auth.go", "pkg/auth_test.go", "pkg"],
    ["fastapi/routing.py", "tests/test_routing.py", "fastapi"],
    ["app/models/user.py", "tests/models/test_user.py", "app/models"],
    ["Slim/Routing/Route.php", "tests/Routing/RouteTest.php", "Slim/Routing"],
    ["src/Composer/Util/Git.php", "tests/Composer/Test/Util/GitTest.php", "src/Composer/Util"],
    ["src/main/java/org/a/StringUtils.java", "src/test/java/org/a/StringUtilsTest.java", "src/main/java/org/a"],
    ["m/src/main/java/org/a/OrFilter.java", "m/src/test/java/org/a/OrFilterTests.java", "m/src/main/java/org/a"],
    ["m/src/main/java/org/a/Graal.java", "m/src/test/java/org/a/GraalIT.java", "m/src/main/java/org/a"],
    ["core/commonMain/src/k/Tuples.kt", "core/commonTest/src/k/TuplesTest.kt", "core/commonMain/src/k"],
    ["core/commonMain/src/k/Tuples.kt", "core/jvmTest/src/k/TuplesTest.kt", "core/commonMain/src/k"],
    ["okcurl/src/main/kotlin/okhttp3/curl/Main.kt", "okcurl/src/test/kotlin/okhttp3/curl/MainTest.kt", "okcurl/src/main/kotlin/okhttp3/curl"],
    ["src/Serilog/Core/Logger.cs", "test/Serilog.Tests/Core/LoggerTests.cs", "src/Serilog/Core"],
    ["Src/Newtonsoft.Json/Bson/BsonReader.cs", "Src/Newtonsoft.Json.Tests/Bson/BsonReaderTests.cs", "Src/Newtonsoft.Json/Bson"],
    ["Jellyfin.Api/Auth/Handler.cs", "tests/Jellyfin.Api.Tests/Auth/HandlerTest.cs", "Jellyfin.Api/Auth"],
    ["tokio-util/src/codec/framed.rs", "tokio-util/tests/codec/framed.rs", "tokio-util/src/codec"],
  ];
  for (const [source, spec, root] of pairs) {
    assert.equal(namesakeCompanions([file(source)], [file(spec)], root).with, 1, `${spec} covers ${source}`);
  }
});

test("a test in another directory shape, or wearing another family's spelling, covers nothing", () => {
  const strangers = [
    // The same stem in a package the test does not sit in.
    ["src/main/java/org/a/StringUtils.java", "src/test/java/org/b/StringUtilsTest.java", "src/main/java/org/a"],
    ["src/Serilog/Core/Logger.cs", "test/Serilog.Tests/Events/LoggerTests.cs", "src/Serilog/Core"],
    ["src/Composer/Util/Git.php", "tests/Composer/Test/Json/GitTest.php", "src/Composer/Util"],
    // A spelling the family does not have.
    ["pkg/auth.go", "pkg/test_auth.go", "pkg"],
    ["pkg/auth.go", "pkg/AuthTest.go", "pkg"],
    ["src/main/java/org/a/Foo.java", "src/test/java/org/a/FooSpec.java", "src/main/java/org/a"],
    ["src/main/java/org/a/Foo.java", "src/test/java/org/a/Foo_test.java", "src/main/java/org/a"],
    ["src/main/java/org/a/Con.java", "src/test/java/org/a/Contest.java", "src/main/java/org/a"],
    ["src/main/java/org/a/Aud.java", "src/test/java/org/a/Audit.java", "src/main/java/org/a"],
    ["src/Serilog/Core/Logger.cs", "test/Serilog.Tests/Core/LoggerIT.cs", "src/Serilog/Core"],
    ["fastapi/routing.py", "tests/RoutingTest.py", "fastapi"],
    // A Gradle source set is only a tree word for the JVM.
    ["core/commonMain/src/k/tuples.py", "core/commonTest/src/k/test_tuples.py", "core/commonMain/src/k"],
  ];
  for (const [source, spec, root] of strangers) {
    assert.equal(namesakeCompanions([file(source)], [file(spec)], root).with, 0, `${spec} does not cover ${source}`);
  }
});

test("a test of one of the seven languages is no namesake of a file in another", () => {
  const crossed = [
    ["pkg/auth.py", "pkg/auth_test.go"],
    ["pkg/auth.go", "pkg/test_auth.py"],
    ["pkg/auth.go", "pkg/auth_test.py"],
    ["pkg/Auth.java", "pkg/AuthTest.kt"],
    ["pkg/Auth.kt", "pkg/AuthTest.java"],
    ["pkg/Auth.cs", "pkg/AuthTest.java"],
    ["pkg/auth.rb", "pkg/auth_test.go"],
    ["pkg/auth.ts", "pkg/auth_test.go"],
    ["pkg/auth.go", "pkg/auth_test.rb"],
    ["pkg/auth.rs", "pkg/auth_test.go"],
  ];
  for (const [source, spec] of crossed) {
    assert.equal(namesakeCompanions([file(source)], [file(spec)], "pkg").with, 0, `${spec} and ${source}`);
  }
});

test("a family's own test tree names the tree a mirror crossed", () => {
  const sources = ["BsonReader", "BsonWriter"].map((s) => file(`Src/Newtonsoft.Json/Bson/${s}.cs`));
  const tests = ["BsonReader", "BsonWriter"].map((s) => file(`Src/Newtonsoft.Json.Tests/Bson/${s}Tests.cs`));
  assert.deepEqual(namesakeCompanions(sources, tests, "Src"), { with: 2, of: 2, root: "Src/Newtonsoft.Json.Tests" });
  // And a Gradle source set does, for the JVM.
  const common = ["Tuples", "Tagged"].map((s) => file(`core/commonMain/src/k/${s}.kt`));
  const jvm = ["Tuples", "Tagged"].map((s) => file(`core/jvmTest/src/k/${s}Test.kt`));
  assert.deepEqual(namesakeCompanions(common, jvm, "core"), { with: 2, of: 2, root: "core/jvmTest" });
});

test("a Python package under src is at the top of the tree its tests are at the top of", () => {
  // flask: `src/flask/cli.py` is `flask.cli` to every import, and `tests/test_cli.py` covers it.
  const sources = ["cli", "config", "helpers"].map((s) => file(`src/flask/${s}.py`));
  const tests = ["cli", "config"].map((s) => file(`tests/test_${s}.py`));
  assert.deepEqual(namesakeCompanions(sources, tests, "src/flask"), { with: 2, of: 3, root: "tests" });
  // One directory deeper is a subpackage, and a flat test of the same stem says nothing about it.
  assert.equal(namesakeCompanions([file("src/flask/json/cli.py")], tests, "src/flask/json").with, 0);
  // The shell is Python packaging's, and no other family's.
  assert.equal(namesakeCompanions([file("src/flask/cli.rb")], [file("tests/cli_test.rb")], "src/flask").with, 0);
  assert.equal(namesakeCompanions([file("src/flask/cli.ts")], [file("tests/cli.test.ts")], "src/flask").with, 0);
});

test("a Java or Kotlin test covers the class of its package, whatever the source set or module is called", () => {
  // okhttp names a source set `commonJvmAndroid`, and junit keeps a module's tests in the module beside it.
  const pairs = [
    ["okhttp/src/commonJvmAndroid/kotlin/okhttp3/Cache.kt", "okhttp/src/jvmTest/kotlin/okhttp3/CacheTest.kt", "okhttp/src/commonJvmAndroid/kotlin/okhttp3"],
    ["junit-jupiter-api/src/main/java/org/junit/jupiter/api/Assumptions.java", "jupiter-tests/src/test/java/org/junit/jupiter/api/AssumptionsTests.java", "junit-jupiter-api/src/main/java/org/junit/jupiter/api"],
    ["gson/src/main/java/com/google/gson/Gson.java", "gson/src/test/java/com/google/gson/GsonTest.java", "gson/src/main"],
    ["gson/src/main/java/com/google/gson/Gson.java", "gson/src/test/java/com/google/gson/GsonTest.java", "gson"],
    // fastlane writes a package as one dotted directory on one side and a directory per name on the other.
    ["lib/src/main/java/tools.fastlane.screengrab/locale/LocaleUtil.java", "lib/src/test/java/tools/fastlane/screengrab/locale/LocaleUtilTest.java", "lib"],
  ];
  for (const [source, spec, root] of pairs) {
    assert.equal(namesakeCompanions([file(source)], [file(spec)], root).with, 1, `${spec} covers ${source} at ${root}`);
  }
  // Another package is another class, in the same module or out of it.
  const other = file("jupiter-tests/src/test/java/org/junit/jupiter/engine/AssumptionsTests.java");
  assert.equal(namesakeCompanions([file(pairs[1][0])], [other], pairs[1][2]).with, 0);
  // The source root is the JVM's, and a Python file under a `java` directory is not in a package.
  assert.equal(namesakeCompanions([file("a/src/x/java/p/cart.py")], [file("b/src/y/java/p/test_cart.py")], "a/src/x/java/p").with, 0);
});

test("a Python test below the top of its test tree answers only the path it mirrors", () => {
  // fastapi: `tests/test_telemetry/test_exceptions.py` tests OpenTelemetry spans, not `fastapi/exceptions.py`.
  const source = [file("fastapi/exceptions.py")];
  const count = (spec) => namesakeCompanions(source, [file(spec)], "fastapi").with;
  assert.equal(count("tests/test_exceptions.py"), 1);
  assert.equal(count("tests/fastapi/test_exceptions.py"), 1);
  assert.equal(count("tests/test_telemetry/test_exceptions.py"), 0);
  // A JavaScript test tree that files by type still answers a flat script.
  assert.equal(namesakeCompanions([file("scripts/seed.mjs")], [file("test/unit/seed.test.mjs")], "scripts").with, 1);
});

test("a Python tests directory beside a package mirrors that package", () => {
  // flask: `examples/tutorial/tests/test_auth.py` covers `examples/tutorial/flaskr/auth.py`.
  const sources = ["__init__", "auth", "blog", "db"].map((s) => file(`examples/tutorial/flaskr/${s}.py`));
  const tests = ["auth", "blog", "db", "factory"].map((s) => file(`examples/tutorial/tests/test_${s}.py`));
  const count = (src, specs, root) => namesakeCompanions(src, specs, root, namesakeIndex(specs, src));
  assert.deepEqual(count(sources, tests, "examples"), { with: 3, of: 4, root: "examples/tutorial/tests" });
  // A subpackage is mirrored under the tests directory, and a flat test says nothing about it.
  const nested = [file("examples/tutorial/flaskr/api/tokens.py")];
  assert.equal(count(nested, [file("examples/tutorial/tests/api/test_tokens.py")], "examples").with, 1);
  assert.equal(count(nested, [file("examples/tutorial/tests/test_tokens.py")], "examples").with, 0);
  // The packaging shell is no package: `src/task_app` is the package beside `tests`.
  assert.equal(count([file("examples/celery/src/task_app/tasks.py")], [file("examples/celery/tests/test_tasks.py")], "examples").with, 1);
  // Another project's tests are not beside this package.
  assert.equal(count(sources, [file("examples/javascript/tests/test_auth.py")], "examples").with, 0);
  // Two packages beside one tests directory share the stem, and the stem cannot say which.
  const two = [file("site/shop/models.py"), file("site/blog/models.py")];
  assert.equal(count(two, [file("site/tests/test_models.py")], "site").with, 0);
  // Python's layout, and no other family's.
  assert.equal(count([file("examples/tutorial/flaskr/auth.go")], [file("examples/tutorial/tests/auth_test.go")], "examples").with, 0);
});

test("a test in a paired project covers the one source of its stem there, at any depth", () => {
  const count = (src, specs, root) => namesakeCompanions(src, specs, root, namesakeIndex(specs, src)).with;
  // serilog: `test/Serilog.Tests/Core/SafeAggregateSinkTests.cs` for a class two directories further down.
  const sink = file("src/Serilog/Core/Sinks/SafeAggregateSink.cs");
  const sinkTests = [file("test/Serilog.Tests/Core/SafeAggregateSinkTests.cs")];
  assert.equal(count([sink], sinkTests, "src/Serilog"), 1);
  // Another project is not the one `Serilog.Tests` is named for.
  assert.equal(count([file("src/Serilog.Sinks.File/Core/Sinks/SafeAggregateSink.cs")], sinkTests, "src"), 0);
  // Two classes of one stem in the project, and the stem cannot say which: only the mirrored one is answered.
  const two = [file("src/Serilog/Core/Logger.cs"), file("src/Serilog/Events/Logger.cs")];
  assert.equal(count(two, [file("test/Serilog.Tests/LoggerTests.cs")], "src/Serilog"), 0);
  assert.equal(count(two, [file("test/Serilog.Tests/Core/LoggerTests.cs")], "src/Serilog"), 1);

  // gson keeps the tests of `com.google.gson.JsonArray` in the `functional` package of the same module.
  const array = [file("gson/src/main/java/com/google/gson/JsonArray.java")];
  assert.equal(count(array, [file("gson/src/test/java/com/google/gson/functional/JsonArrayTest.java")], "gson/src/main/java/com/google/gson"), 1);
  assert.equal(count(array, [file("extras/src/test/java/com/google/gson/functional/JsonArrayTest.java")], "gson/src/main/java/com/google/gson"), 0);
  // A Gradle source set pairs with the sets beside it.
  assert.equal(count([file("core/commonMain/src/k/Json.kt")], [file("core/jvmTest/src/k/features/JsonTest.kt")], "core/commonMain/src/k"), 1);
  // ktor's flat `<module>/test` is no pairing, and about half its stem matches are another class's.
  assert.equal(count([file("ktor-utils/jvm/src/io/ktor/util/Pipeline.kt")], [file("ktor-utils/jvm/test/io/ktor/tests/PipelineTest.kt")], "ktor-utils"), 0);

  // Laravel's `tests` beside `src`, and an application's beside `app`.
  const seeder = [file("src/Illuminate/Database/Console/Seeds/SeederMakeCommand.php")];
  assert.equal(count(seeder, [file("tests/Integration/Generators/SeederMakeCommandTest.php")], "src/Illuminate"), 1);
  assert.equal(count([file("app/Models/User.php")], [file("tests/Unit/UserTest.php")], "app"), 1);
  // A test named `<Directory><Class>` covers a class of that directory, never one of the joined name elsewhere.
  const store = file("src/Illuminate/Session/Store.php");
  const cacheStore = [file("src/Illuminate/Cache/SessionStore.php"), store];
  assert.equal(count(cacheStore, [file("tests/Session/SessionStoreTest.php")], "src/Illuminate"), 0);
  assert.equal(count([file("src/Illuminate/Session/Stores/SessionStore.php")], [file("tests/Session/SessionStoreTest.php")], "src/Illuminate"), 1);
  // Two of the stem, one in the directory the test is named for: that one.
  const both = [...cacheStore, file("src/Illuminate/Session/Stores/SessionStore.php")];
  assert.equal(count(both, [file("tests/Session/SessionStoreTest.php")], "src/Illuminate"), 1);
  // Named for its directory and no more: Laravel's `tests/Cookie/CookieTest.php` tests `CookieJar`, not the facade.
  const facade = [file("src/Illuminate/Support/Facades/Cookie.php"), file("src/Illuminate/Cookie/CookieJar.php")];
  assert.equal(count(facade, [file("tests/Cookie/CookieTest.php")], "src/Illuminate"), 0);
  // The hold mirrors at any depth of the test tree: `tests/Integration/Database` is `src/Illuminate/Database`.
  const lock = [file("src/Illuminate/Cache/DatabaseLock.php"), file("src/Illuminate/Database/Connection.php")];
  assert.equal(count(lock, [file("tests/Integration/Database/DatabaseLockTest.php")], "src/Illuminate"), 0);
  // `tests/Unit`, `tests/Feature` and `tests/Integration` mirror no source directory, so the name holds a test to nothing.
  assert.equal(count([file("app/Services/UnitConverter.php")], [file("tests/Unit/UnitConverterTest.php")], "app"), 1);
  assert.equal(count([file("app/Models/FeatureFlag.php")], [file("tests/Feature/FeatureFlagTest.php")], "app"), 1);
  assert.equal(count([file("src/Acme/IntegrationManager.php")], [file("tests/Integration/IntegrationManagerTest.php")], "src/Acme"), 1);
  // Slim keeps its classes in `Slim`, which is no half of a pair.
  assert.equal(count([file("Slim/Routing/Route.php")], [file("tests/Deep/RouteTest.php")], "Slim"), 0);

  // A Swift target's tests are flat beside its folders, and so is a Solidity test tree.
  assert.equal(count([file("Sources/Kingfisher/Cache/ImageCache.swift")], [file("Tests/KingfisherTests/ImageCacheTests.swift")], "Sources/Kingfisher"), 1);
  assert.equal(count([file("Sources/Cache/ImageCache.swift")], [file("Tests/KingfisherTests/ImageCacheTests.swift")], "Sources"), 1);
  assert.equal(count([file("src/tokens/ERC20.sol")], [file("src/test/ERC20.t.sol")], "src/tokens"), 1);
  const strings = [file("src/utils/LibString.sol"), file("src/utils/g/LibString.sol")];
  assert.equal(count(strings, [file("test/LibString.t.sol")], "src/utils"), 0);
  assert.equal(count(strings, [imports("test/LibString.t.sol", ["../src/utils/LibString.sol"])], "src/utils"), 1);

  // Every other language read lexically has such a tree, whatever it is called.
  for (const [source, spec, root] of [
    ["src/Shop/Core/Cart.fs", "tests/Shop.Tests/CartTests.fs", "src/Shop"],
    ["src/Shop/Core/Cart.vb", "tests/Shop.Tests/CartTests.vb", "src/Shop"],
    ["App/Models/Cart.m", "AppTests/CartTests.m", "App/Models"],
    ["Source/Core/Cart.swift", "Tests/CartTests.swift", "Source"],
    ["src/app/fun.lua", "spec/unit/fun_spec.lua", "src/app"],
    // A test in Lua answers what compiles to Lua.
    ["src/app/fetch.tl", "spec/unit/fetch_spec.lua", "src/app"],
    ["src/base/vhdl/fifo.vhd", "test/base/fifo/fifo_tb.vhd", "src/base/vhdl"],
    ["base/net/cart.cc", "base/testing/cart_test.cc", "base/net"],
  ]) {
    assert.equal(count([file(source)], [file(spec)], root), 1, `${spec} covers ${source}`);
    const twin = source.replace(/([^/]+)$/, "Twin/$1");
    assert.equal(count([file(source), file(twin)], [file(spec)], root), 0, `${spec} cannot say which`);
  }

  // A name in lower case says nothing of case, so it is about whichever source its own path repeats, or about none.
  const mojo = ["Routes", "Command/routes", "Command/cgi", "Server/CGI", "Types"].map((s) => file(`lib/Mojolicious/${s}.pm`));
  const answered = (spec) => mojo.filter((f) => namesakeCompanions([f], [file(spec)], "lib/Mojolicious", namesakeIndex([file(spec)], mojo)).with).map((f) => f.rel.slice("lib/Mojolicious/".length));
  assert.deepEqual(answered("t/mojolicious/routes.t"), ["Routes.pm"]);
  assert.deepEqual(answered("t/mojolicious/command/routes.t"), ["Command/routes.pm"]);
  assert.deepEqual(answered("t/mojolicious/cgi.t"), []);
  assert.deepEqual(answered("t/types.t"), ["Types.pm"]);
  assert.deepEqual(answered("t/TYPES.t"), []);

  // The place is the one the mirrored tests name, where the test of a paired test project sits inside it.
  const sources = [file("src/Serilog/Core/Pipeline.cs"), file("src/Serilog/Events/LogEvent.cs"), sink];
  const specs = [file("test/Serilog.Tests/Core/PipelineTests.cs"), file("test/Serilog.Tests/Events/LogEventTests.cs"), ...sinkTests];
  assert.deepEqual(namesakeCompanions(sources, specs, "src/Serilog", namesakeIndex(specs, sources)), { with: 3, of: 3, root: "test/Serilog.Tests" });
});

test("a TypeScript test is owned by the component it imports, so a component elsewhere of the same stem is not credited", () => {
  // element-plus: `packages/components/autocomplete/__tests__/autocomplete.test.tsx`
  // imports `../src/autocomplete.vue`, and `docs/examples/autocomplete/autocomplete.vue`
  // read as tested by it.
  for (const [ext, test] of [["svelte", "widget.test.ts"], ["vue", "widget.test.tsx"], ["ts", "widget.test.ts"]]) {
    const own = file(`packages/core/widget/src/widget.${ext}`);
    const docs = [file(`docs/ui/widget/widget.${ext}`), file(`docs/ui/badge.${ext}`)];
    const tests = [imports(`packages/core/widget/__tests__/${test}`, [`../src/widget.${ext}`])];
    const byStem = namesakeIndex(tests, [own, ...docs]);

    assert.equal(byStem.get("widget")[0][ext === "ts" ? "owner" : "componentOwner"], own.rel, ext);
    assert.deepEqual(namesakeCompanions(docs, tests, "docs/ui", byStem), { with: 0, of: 2, root: null }, ext);
    assert.equal(namesakeCompanions([own], tests, "packages/core/widget", byStem).with, 1, ext);
  }
});

test("a test covers a component and the module of its name beside it, and each is asked on its own", () => {
  // element-plus keeps `button.vue` beside `button.ts`, and one `button.test.tsx` covers the pair.
  const pair = [file("packages/button/src/button.vue"), file("packages/button/src/button.ts")];
  const docs = [file("docs/examples/button/button.vue"), file("docs/examples/button/other.vue")];
  const tests = [imports("packages/button/__tests__/button.test.ts", ["../src/button.vue", "../src/button"])];
  const byStem = namesakeIndex(tests, [...pair, ...docs]);

  assert.equal(namesakeCompanions(pair, tests, "packages/button", byStem).with, 2);
  assert.equal(namesakeCompanions(docs, tests, "docs/examples", byStem).with, 0);
});

test("a test covers a file and the interface that declares it, whichever of C's languages each is read as", () => {
  const count = (src, spec, root) => namesakeCompanions(src, [file(spec)], root, namesakeIndex([file(spec)], src)).with;
  for (const [sources, spec, root] of [
    [["base/hash.h", "base/hash.cc"], "base/hash_test.cc", "base"],
    [["include/lib/hash.h", "src/hash.cpp"], "tests/test_hash.cpp", ""],
    [["App/Cart.h", "App/Cart.m"], "AppTests/CartTests.m", "App"],
    [["src/rules/which.ml", "src/rules/which.mli"], "test/unit/which_tests.ml", "src/rules"],
  ]) assert.equal(count(sources.map((rel) => file(rel)), spec, root), 2, spec);
  // Two sources of one stem are still two, where neither only declares.
  for (const other of ["src/b/hash.cc", "src/b/hash.c"]) assert.equal(count([file("src/a/hash.cc"), file(other)], "test/hash_test.cc", "src"), 0, other);
  // Each is asked on its own, so the header beside the test does not lend it to a file elsewhere.
  const beside = ["a/net/hash.h", "a/net/hash.cc", "b/net/hash.cc"].map((rel) => file(rel));
  const spec = [file("a/net/hash_test.cc")];
  assert.equal(namesakeCompanions(beside.slice(2), spec, "b", namesakeIndex(spec, beside)).with, 0);
  // C's languages answer for each other, and no others do.
  assert.equal(count([file("src/hash.zig")], "src/hash_test.cc", "src"), 0);
});

test("a component under the test's own directory owns it where nothing is imported by name", () => {
  // shadcn-svelte: `message-scroller.test.ts` imports its fixtures and sits one
  // directory above the component, and two docs copies share its last segment.
  const own = file("packages/primitives/src/lib/scroller/components/scroller.svelte");
  const docs = [file("docs/src/lib/registry/ui/scroller/scroller.svelte"), file("docs/src/lib/registry/examples/scroller/scroller.svelte")];
  for (const dir of ["packages/primitives/src/lib/scroller", "packages/primitives/src/lib/scroller/__tests__"]) {
    const tests = [imports(`${dir}/scroller.test.ts`, ["./fixtures/host.svelte"])];
    const byStem = namesakeIndex(tests, [own, ...docs]);

    assert.equal(byStem.get("scroller")[0].componentOwner, own.rel, dir);
    assert.equal(namesakeCompanions(docs, tests, "docs/src/lib/registry", byStem).with, 0, dir);
    assert.equal(namesakeCompanions([docs[0]], tests, "docs/src/lib/registry/ui", byStem).with, 0, dir);
  }
});

test("a Python package's own file answers as the module its directory is", () => {
  const count = (src, specs, root) => namesakeCompanions(src, specs, root, namesakeIndex(specs, src)).with;
  // flask: `src/flask/json/__init__.py` is `flask.json`, and `tests/test_json.py` covers it.
  const json = [file("src/flask/json/__init__.py"), file("src/flask/json/tag.py"), file("src/flask/json/provider.py")];
  const tests = [file("tests/test_json.py"), file("tests/test_cli.py")];
  assert.equal(count(json, tests, "src/flask"), 1);
  // Counted as its own root, the package is still the one file a flat test names.
  assert.equal(count(json, tests, "src/flask/json"), 1);
  // Nobody writes `test___init__.py`, and a file of that name credits nothing it did not before.
  assert.equal(count([file("src/flask/__init__.py")], [file("tests/test___init__.py")], "src/flask"), 0);
  // A package at the top of the tree has no directory above it to be a module of.
  assert.equal(count([file("__init__.py")], [file("tests/test___init__.py")], ""), 1);
  // The name is Python's: a JavaScript `__init__.js` is a file like any other.
  assert.equal(count([file("src/app/json/__init__.js")], [file("tests/json.test.js")], "src/app"), 0);
});

test("a JavaScript index answers as itself and as the directory it is loaded by", () => {
  const count = (src, specs, root) => namesakeCompanions(src, specs, root, namesakeIndex(specs, src));
  // express: `test/acceptance/auth.js` requires `../../examples/auth`, which is `examples/auth/index.js`.
  const examples = [file("examples/auth/index.js"), file("examples/mvc/index.js"), file("examples/mvc/db.js")];
  const acceptance = [file("test/acceptance/auth.js"), file("test/acceptance/mvc.js")];
  assert.deepEqual(count(examples, acceptance, "examples"), { with: 2, of: 3, root: "test/acceptance" });
  // Where the path cannot answer, a test that imports the directory has named it.
  const deep = [file("packages/core/src/devtools/index.ts"), file("packages/core/src/plugins/index.ts")];
  const byImport = [imports("packages/core/spec/unit/devtools.test.ts", ["../../src/devtools"]), file("packages/core/spec/unit/plugins.test.ts")];
  assert.equal(count(deep, byImport, "packages/core/src").with, 1);
  // Its own name still counts, and one file is counted once however many of its names are tested.
  const both = [file("src/menu/index.ts")];
  assert.equal(count(both, [file("src/menu/index.test.ts")], "src").with, 1);
  assert.equal(count(both, [file("src/menu/index.test.ts"), file("src/menu.test.ts")], "src").with, 1);
  // A file beside it that only shares the directory's name is not what the directory loads.
  assert.equal(count([file("src/menu/list.ts")], [file("src/menu.test.ts")], "src").with, 0);
});

test("a Python test directory is named for the directory it covers, and each directory counts its own", () => {
  const sources = ["request_files", "body", "security"].flatMap((d) => ["tutorial001", "tutorial002"].map((s) => file(`docs_src/${d}/${s}.py`)));
  const tests = ["request_files", "body"].flatMap((d) => ["tutorial001", "tutorial002"].map((s) => file(`tests/test_tutorial/test_${d}/test_${s}.py`)));
  const byStem = namesakeIndex(tests, sources);
  assert.deepEqual(namesakeCompanions(sources, tests, "docs_src", byStem), { with: 4, of: 6, root: "tests" });
  const inside = (dir) => namesakeCompanions(sources.filter((f) => f.rel.startsWith(`${dir}/`)), tests, dir, byStem);
  assert.deepEqual(inside("docs_src/request_files"), { with: 2, of: 2, root: "tests/test_tutorial/test_request_files" });
  assert.equal(inside("docs_src/security").with, 0);
});

test("a test its build pairs with one source answers no other source of that name", () => {
  const count = (src, specs, root) => namesakeCompanions(src, specs, root, namesakeIndex(specs, [...a, ...b])).with;
  // Two Maven modules keep one package and each a `Foo`: the test in the first was written for the first.
  const a = ["Foo", "A"].map((s) => file(`mod-a/src/main/java/com/x/${s}.java`));
  const b = ["Foo", "C"].map((s) => file(`mod-b/src/main/java/com/x/${s}.java`));
  const tests = [file("mod-a/src/test/java/com/x/FooTest.java")];
  assert.equal(count(a, tests, "mod-a/src/main/java/com/x"), 1);
  assert.equal(count(b, tests, "mod-b/src/main/java/com/x"), 0);
  // Read as text, one whose own project holds no source of its name was written for none of several elsewhere.
  const sample = (s) => file(`samples/${s}/src/main/scala/controllers/Home.scala`);
  const samples = ["one", "two"].map(sample);
  const spec = (s) => file(`samples/${s}/src/test/scala/controllers/HomeSpec.scala`);
  const home = (specs) => namesakeCompanions(samples, specs, "samples", namesakeIndex(specs, samples)).with;
  assert.equal(home([spec("three")]), 0);
  assert.equal(home([spec("one"), spec("three")]), 1);
  // With no source list the build pairs nothing, and the mirror answers as it always did.
  assert.equal(namesakeCompanions(b, tests, "mod-b/src/main/java/com/x").with, 1);
});

// Each is a repository of many packages, where a test asked about every source, or a source list walked for every test
// directory, took seconds: two thousand packages with an `index` and its test took 4.7.
for (const [shape, size, source, spec] of [
  ["one name in every package", 250, (i) => `packages/p${i}/lib/index.rb`, (i) => `packages/p${i}/spec/index_spec.rb`],
  ["one name in every package, read as text", 250, (i) => `packages/p${i}/lib/index.lua`, (i) => `packages/p${i}/spec/index_spec.lua`],
  ["a spelling each directory teaches", 8000, (i) => `packages/p${i >> 2}/lib/m${i}.rb`, (i) => `packages/p${i >> 2}/spec/m${i}_model_spec.rb`],
  ["a test target for each package", 4000, (i) => `Sources/M${i}/F${i}.swift`, (i) => `Tests/M${i}Tests/F${i}Tests.swift`],
  ["a PHP test named for its directory", 1000, (i) => `src/M${i}/M${i}Store.php`, (i) => `tests/M${i}/M${i}StoreTest.php`],
]) {
  test(`matching tests grows with the repository and not with its square: ${shape}`, () => {
    const ratio = doublingRatio((n) => {
      const packages = Array.from({ length: n }, (_, i) => i);
      const [sources, tests] = [source, spec].map((at) => packages.map((i) => file(at(i))));
      return () => namesakeIndex(tests, sources);
    }, size);
    assert.ok(ratio < LINEAR, `twice the packages took ${ratio.toFixed(2)} times as long`);
  });
}
