import { test } from "node:test";
import assert from "node:assert/strict";

import { RUNTIME_MODULES, commonImports, mostCalled, mostImported, specifierToFile } from "../plugins/anatomiya/lib/siblings.mjs";
import { goModules, workspacePackages } from "../plugins/anatomiya/lib/own-packages.mjs";
import { buildIndex } from "../plugins/anatomiya/lib/code-index.mjs";
import { doublingRatio, LINEAR } from "./growth.mjs";

const isRelative = (m) => m.startsWith("./") || m.startsWith("../") || m === "." || m === "..";

/** A parse record as the worker writes it, carrying only what these read. */
const record = (rel, modules) => ({
  rel,
  ok: true,
  facets: {
    imports: modules.map((m) =>
      typeof m === "string"
        ? { module: m, names: ["default"], relative: isRelative(m) }
        : { module: m.module, names: m.names, relative: isRelative(m.module) }
    ),
  },
});

const files = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const corpus = (...rels) => new Set(rels);

test("a module clears the share floor over the files that import anything", () => {
  const records = [
    ...files(4, (i) => record(`src/a${i}.tsx`, ["styled-components", "./local"])),
    ...files(2, (i) => record(`src/b${i}.tsx`, ["formik"])),
  ];

  assert.deepEqual(commonImports(records), [{ module: "styled-components", files: 4, of: 6 }]);
});

test("a relative specifier is a sibling import, not a convention", () => {
  const records = files(6, (i) => record(`src/a${i}.ts`, ["./neighbour", "../shared/x", "lodash"]));

  assert.deepEqual(
    commonImports(records).map((c) => c.module),
    ["lodash"]
  );
});

test("the runtime a JSX area cannot be written without is not a habit anyone chose", () => {
  // Spelled out rather than spread from the table: a list read off the thing
  // under test agrees with it whatever it holds.
  const runtime = ["react", "react-dom", "react/jsx-runtime", "vue", "@angular/core", "svelte", "next"];
  const records = files(6, (i) => record(`src/a${i}.tsx`, [...runtime, "styled-components"]));

  assert.deepEqual([...RUNTIME_MODULES].sort(), [...runtime].sort(), "and the table holds those seven");
  assert.deepEqual(commonImports(records), [{ module: "styled-components", files: 6, of: 6 }]);
});

test("fewer than five importing files says nothing, whatever the share", () => {
  const records = files(4, (i) => record(`src/a${i}.ts`, ["lodash"]));

  assert.deepEqual(commonImports(records), [], "four files agreeing is four files");
});

test("a file that imports nothing is out of the denominator, not a zero in it", () => {
  const records = [
    ...files(5, (i) => record(`src/a${i}.ts`, ["lodash"])),
    ...files(5, (i) => record(`src/b${i}.ts`, [])),
  ];

  assert.deepEqual(commonImports(records), [{ module: "lodash", files: 5, of: 5 }]);
});

test("the roster is the top three by share and stops there", () => {
  const records = [
    ...files(10, (i) => record(`src/a${i}.ts`, ["one", "two", "three", "four"])),
    ...files(2, (i) => record(`src/b${i}.ts`, ["one", "two", "three"])),
    ...files(1, () => record("src/c.ts", ["one", "two"])),
    ...files(1, () => record("src/d.ts", ["one"])),
  ];

  assert.deepEqual(commonImports(records), [
    { module: "one", files: 14, of: 14 },
    { module: "two", files: 13, of: 14 },
    { module: "three", files: 12, of: 14 },
  ]);
});

test("a module under the 0.60 share is not what most files here import", () => {
  const records = [
    ...files(5, (i) => record(`src/a${i}.ts`, ["axios"])),
    ...files(5, (i) => record(`src/b${i}.ts`, ["ky"])),
  ];

  assert.deepEqual(commonImports(records), []);
});

test("a record the parse never answered for counts on neither side", () => {
  const records = [
    ...files(5, (i) => record(`src/a${i}.ts`, ["lodash"])),
    { rel: "src/broken.ts", ok: false, error: "1 syntax error(s)" },
    { rel: "src/thing.rb", ok: true, facets: { testRunner: null, testCalls: false } },
  ];

  assert.deepEqual(commonImports(records), [{ module: "lodash", files: 5, of: 5 }]);
});

test("a relative specifier resolves against the importer's directory", () => {
  const rels = corpus("src/components/Avatar.tsx", "src/utils/user.ts", "src/utils/index.js", "src/legacy.mjs");

  assert.equal(specifierToFile("../utils/user", "src/components/Avatar.tsx", rels), "src/utils/user.ts");
  assert.equal(specifierToFile("./Avatar", "src/components/List.tsx", rels), "src/components/Avatar.tsx");
  assert.equal(specifierToFile("../utils", "src/components/List.tsx", rels), "src/utils/index.js");
  assert.equal(specifierToFile("./legacy.mjs", "src/app.ts", rels), "src/legacy.mjs", "an extension already written");
  assert.equal(specifierToFile("./missing", "src/app.ts", rels), null);
});

test("a specifier ending in a slash names the directory's index", () => {
  // Node and TypeScript read `./base/` as the directory `./base`, never as a
  // file `base.ts`, and `./` and `../` as `.` and `..`.
  const rels = corpus("src/components/base/index.ts", "src/components/base.ts", "src/index.ts", "src/components/index.ts");

  assert.equal(specifierToFile("./base/", "src/components/A.tsx", rels), "src/components/base/index.ts");
  assert.equal(specifierToFile("./base", "src/components/A.tsx", rels), "src/components/base.ts");
  assert.equal(specifierToFile("./", "src/components/A.tsx", rels), "src/components/index.ts");
  assert.equal(specifierToFile("../", "src/components/A.tsx", rels), "src/index.ts");
  assert.equal(specifierToFile("../../components/", "src/components/base/Icon.tsx", rels), "src/components/index.ts");
  assert.equal(specifierToFile("@/components/base/", "src/app.ts", rels), "src/components/base/index.ts", "through an alias too");
  assert.equal(specifierToFile("./nothing/", "src/components/A.tsx", rels), null);
});

test("a compiled specifier resolves to the TypeScript source it is emitted from", () => {
  // TypeScript under Node16 and NodeNext requires the emitted extension on every
  // relative import, so `../utils/format.js` is how a service names
  // `src/utils/format.ts`. Measured: a repository written that way lost its
  // "Most imported from here" line in every area, 1 with reuse against 0.
  const rels = corpus("src/utils/format.ts", "src/ui/Button.tsx", "src/lib/esm.mts", "src/lib/cjs.cts", "src/app/main.ts");

  assert.equal(specifierToFile("../utils/format.js", "src/app/main.ts", rels), "src/utils/format.ts");
  assert.equal(specifierToFile("../ui/Button.js", "src/app/main.ts", rels), "src/ui/Button.tsx");
  assert.equal(specifierToFile("../ui/Button.jsx", "src/app/main.ts", rels), "src/ui/Button.tsx");
  assert.equal(specifierToFile("../lib/esm.mjs", "src/app/main.ts", rels), "src/lib/esm.mts");
  assert.equal(specifierToFile("../lib/cjs.cjs", "src/app/main.ts", rels), "src/lib/cjs.cts");
  assert.equal(specifierToFile("@/utils/format.js", "src/app/main.ts", rels), "src/utils/format.ts", "through an alias too");
});

test("a specifier with an extension names only the file it spells or the source that emits it", () => {
  // The written file wins where it exists, and a `.js` is never emitted from an
  // `.mts`, so dropping the extension outright would credit the wrong module
  // with its importers.
  const both = corpus("src/utils/format.ts", "src/utils/format.js");
  assert.equal(specifierToFile("./format.js", "src/utils/x.ts", both), "src/utils/format.js");

  const other = corpus("src/utils/format.mts", "src/utils/parse.rb");
  assert.equal(specifierToFile("./format.js", "src/utils/x.ts", other), null);
  assert.equal(specifierToFile("@/utils/format.js", "src/app.ts", other), null);
  assert.equal(specifierToFile("@/utils/parse.js", "src/app.ts", other), null, "a tail is not any file sharing its stem");
});

test("an alias tail matches the file it names, and an ambiguous one matches nothing", () => {
  const rels = corpus("src/utils/user.ts", "src/components/Avatar.tsx");

  for (const spec of ["~/utils/user", "@/utils/user", "#/utils/user", "src/utils/user"]) {
    assert.equal(specifierToFile(spec, "src/app.ts", rels), "src/utils/user.ts", spec);
  }

  const twice = corpus("src/utils/user.ts", "packages/web/utils/user.ts");
  assert.equal(specifierToFile("~/utils/user", "src/app.ts", twice), null, "two files answer, so none does");

  const beside = corpus("src/utils/user.ts", "scripts/utils/user.sh", "db/utils/user.sql");
  assert.equal(specifierToFile("@/utils/user", "src/app.ts", beside), "src/utils/user.ts", "an import names no shell or SQL file");
});

test("a bare package name is not a file in this repository", () => {
  const rels = corpus("src/react.ts", "src/utils/user.ts");

  assert.equal(specifierToFile("react", "src/app.ts", rels), null);
  assert.equal(specifierToFile("@scope/pkg", "src/app.ts", rels), null);
  assert.equal(specifierToFile("node:path", "src/app.ts", rels), null);
});

test("a tail that names a directory resolves through its index", () => {
  const rels = corpus("src/utils/index.ts", "app/utils/user.ts");

  assert.equal(specifierToFile("~/utils", "src/app.ts", rels), null, "one segment is not a tail");
  assert.equal(specifierToFile("@/src/utils", "src/app.ts", rels), "src/utils/index.ts");
  assert.equal(
    specifierToFile("#/app/utils/user", "src/app.ts", rels),
    "app/utils/user.ts",
    "a path from the repository root is a tail of itself"
  );
});

test("the names other files import from here are ranked by how many import them", () => {
  const rels = corpus("src/utils/user.ts", "src/app.ts");
  const records = new Map();
  for (let i = 0; i < 4; i++) {
    records.set(`src/pages/p${i}.tsx`, record(`src/pages/p${i}.tsx`, [{ module: "~/utils/user", names: ["getFullName"] }]));
  }
  for (let i = 0; i < 3; i++) {
    records.set(`src/other/o${i}.tsx`, record(`src/other/o${i}.tsx`, [{ module: "../utils/user", names: ["initials"] }]));
  }
  records.set("src/one.ts", record("src/one.ts", [{ module: "~/utils/user", names: ["rare"] }]));

  assert.deepEqual(mostImported(new Set(["src/utils/user.ts"]), records, rels), [
    { name: "getFullName", file: "src/utils/user.ts", importers: 4 },
    { name: "initials", file: "src/utils/user.ts", importers: 3 },
  ]);
});

test("a default import is named for its module and a namespace import is no name at all", () => {
  // Ranked as export names, these printed "most imported from here:  (5
  // files), default (5)" on an area file: `*` encodes to nothing a reader can
  // look for, and `default` says nothing about which module it came out of.
  const rels = corpus("src/utils/user.ts", "src/ui/Button/index.tsx");
  const records = new Map();
  for (let i = 0; i < 3; i++) {
    records.set(`src/a${i}.ts`, record(`src/a${i}.ts`, [{ module: "~/utils/user", names: ["default"] }]));
  }
  for (let i = 0; i < 3; i++) {
    records.set(`src/b${i}.ts`, record(`src/b${i}.ts`, [{ module: "~/utils/user", names: ["*"] }]));
  }
  for (let i = 0; i < 4; i++) {
    records.set(`src/c${i}.ts`, record(`src/c${i}.ts`, [{ module: "~/ui/Button", names: ["default"] }]));
  }

  assert.deepEqual(mostImported(new Set(["src/utils/user.ts", "src/ui/Button/index.tsx"]), records, rels), [
    // An index file is imported by its directory's name, so that is its name.
    { name: "Button (default)", file: "src/ui/Button/index.tsx", importers: 4 },
    { name: "user (default)", file: "src/utils/user.ts", importers: 3 },
  ]);
});

test("two importers is not a habit worth naming", () => {
  const rels = corpus("src/utils/user.ts");
  const records = new Map(
    files(2, (i) => [`src/a${i}.ts`, record(`src/a${i}.ts`, [{ module: "~/utils/user", names: ["x"] }])])
  );

  assert.deepEqual(mostImported(new Set(["src/utils/user.ts"]), records, rels), []);
});

test("the reuse roster is the top five and never a list of every name", () => {
  const rels = corpus("src/lib/a.ts");
  const records = new Map();
  const names = ["n1", "n2", "n3", "n4", "n5", "n6"];
  names.forEach((name, rank) => {
    for (let i = 0; i <= 10 - rank; i++) {
      const rel = `src/${name}-${i}.ts`;
      records.set(rel, record(rel, [{ module: "~/lib/a", names: [name] }]));
    }
  });

  const top = mostImported(new Set(["src/lib/a.ts"]), records, rels);
  assert.deepEqual(
    top.map((r) => r.name),
    ["n1", "n2", "n3", "n4", "n5"]
  );
  assert.deepEqual(top[0], { name: "n1", file: "src/lib/a.ts", importers: 11 });
});

test("a name imported from outside the area is somebody else's roster", () => {
  const rels = corpus("src/lib/a.ts", "vendor/b.ts");
  const records = new Map(
    files(4, (i) => [`src/p${i}.ts`, record(`src/p${i}.ts`, [{ module: "~/vendor/b", names: ["helper"] }])])
  );

  assert.deepEqual(mostImported(new Set(["src/lib/a.ts"]), records, rels), []);
});

test("one importer naming a file twice is one importer", () => {
  const rels = corpus("src/lib/a.ts");
  const records = new Map();
  for (let i = 0; i < 3; i++) {
    const rel = `src/pages/p${i}.ts`;
    records.set(
      rel,
      record(rel, [
        { module: "~/lib/a", names: ["helper"] },
        { module: "../lib/a", names: ["helper"] },
      ])
    );
  }

  assert.deepEqual(mostImported(new Set(["src/lib/a.ts"]), records, rels), [
    { name: "helper", file: "src/lib/a.ts", importers: 3 },
  ]);
});

/** A corpus of files with what each imports and defines, `[rel, imports, symbols]`, a test one where its name says so. */
const called = (area, ...rows) => {
  const records = new Map(rows.map(([rel, modules, defined = []]) => {
    const r = record(rel, modules);
    r.facets.symbols = defined.map(([name, kind]) => [name, kind, 1, null, "", null]);
    return [rel, r];
  }));
  return mostCalled(new Set([...records.keys()].filter((rel) => rel.startsWith(area))), records, new Set(records.keys()));
};

test("the functions an area calls from elsewhere are named with their file, most callers first, and nothing else it takes in is", () => {
  const http = { module: "~/lib/http", names: ["request"] };
  const both = { module: "~/lib/http", names: ["request", "retry", "Client", "LIMIT"] };
  const rows = called(
    "src/pages/",
    ["src/lib/http.ts", [], [["request", "fn"], ["retry", "fn"], ["rare", "fn"], ["Client", "class"], ["LIMIT", "const"]]],
    ["src/pages/shared.ts", [], [["title", "fn"]]],
    ...files(3, (i) => [`src/pages/p${i}.ts`, [both, { module: "./shared", names: ["title"] }]]),
    ["src/pages/q.ts", [http, { module: "~/lib/http", names: ["rare"] }]],
    ["src/other/r.ts", [{ module: "~/lib/http", names: ["rare"] }]],
  );
  assert.deepEqual(rows, [
    { name: "request", file: "src/lib/http.ts", callers: 4 },
    { name: "retry", file: "src/lib/http.ts", callers: 3 },
  ]);
});

test("a default export is a function an area calls where the function the file is named for is one", () => {
  const callers = (module) => files(3, (i) => [`src/pages/p${i}.ts`, [{ module, names: ["default"] }]]);
  assert.deepEqual(called("src/pages/", ["src/lib/ready.ts", [], [["ready", "fn"]]], ...callers("~/lib/ready")), [{ name: "ready (default)", file: "src/lib/ready.ts", callers: 3 }]);
  assert.deepEqual(called("src/pages/", ["src/lib/settings.ts", [], [["parse", "fn"]]], ...callers("~/lib/settings")), []);
});

test("a test's helper is named to an area of tests alone, and what the tests beside source call is not the source's", () => {
  const helper = ["test/support.ts", [], [["makeUser", "fn"]]];
  const lib = ["src/lib/http.ts", [], [["request", "fn"]]];
  const uses = [{ module: "~/lib/http", names: ["request"] }, { module: "~/test/support", names: ["makeUser"] }];
  assert.deepEqual(called("src/pages/", helper, lib, ["src/pages/a.ts", []], ...files(3, (i) => [`src/pages/p${i}.test.ts`, uses])), []);
  assert.deepEqual(called("src/pages/", helper, ...files(3, (i) => [`src/pages/p${i}.ts`, [uses[1]]])), []);
  assert.deepEqual(called("test/pages/", helper, lib, ...files(3, (i) => [`test/pages/p${i}.test.ts`, uses])), [
    { name: "makeUser", file: "test/support.ts", callers: 3 },
    { name: "request", file: "src/lib/http.ts", callers: 3 },
  ]);
});

test("an area names eight of the functions it calls and no more", () => {
  const names = files(9, (i) => `call${i}`);
  const rows = called("src/pages/", ["src/lib/http.ts", [], names.map((name) => [name, "fn"])], ...files(3, (i) => [`src/pages/p${i}.ts`, [{ module: "~/lib/http", names }]]));
  assert.deepEqual(rows.map((row) => row.name), names.slice(0, 8));
});

test("the same records read against another corpus resolve against that corpus", () => {
  // The reuse index is built once per corpus and kept, so a second corpus has
  // to rebuild it rather than answer with where the files used to be.
  const records = new Map(
    files(3, (i) => [`src/p${i}.ts`, record(`src/p${i}.ts`, [{ module: "~/lib/a", names: ["helper"] }])])
  );

  assert.deepEqual(mostImported(new Set(["src/lib/a.ts"]), records, corpus("src/lib/a.ts")), [
    { name: "helper", file: "src/lib/a.ts", importers: 3 },
  ]);
  assert.deepEqual(mostImported(new Set(["packages/lib/a.ts"]), records, corpus("packages/lib/a.ts")), [
    { name: "helper", file: "packages/lib/a.ts", importers: 3 },
  ]);
});

test("a case tie in either roster orders by code unit, not by the host's locale", () => {
  // Both rosters print, and `localeCompare` orders case by whatever ICU tables
  // the host was built with.
  const records = files(5, (i) => record(`src/a${i}.ts`, ["foo/x", "Foo/x"]));

  assert.deepEqual(
    commonImports(records).map((c) => c.module),
    ["Foo/x", "foo/x"]
  );

  const rels = corpus("src/lib/a.ts");
  const importers = new Map(
    files(3, (i) => [`src/p${i}.ts`, record(`src/p${i}.ts`, [{ module: "~/lib/a", names: ["foo", "Foo"] }])])
  );

  assert.deepEqual(
    mostImported(new Set(["src/lib/a.ts"]), importers, rels).map((r) => r.name),
    ["Foo", "foo"]
  );
});

test("a file under a directory named index is one file, not an ambiguous tail", () => {
  const rels = corpus("src/index/index.ts", "src/utils/user.ts");

  assert.equal(specifierToFile("~/src/index", "src/app.ts", rels), "src/index/index.ts");
});

test("a runtime package is runtime on every subpath, and a package with the same prefix is not", () => {
  const records = files(6, (i) =>
    record(`src/a${i}.tsx`, ["next/link", "next/router", "react-dom/client", "next-auth", "@scope/pkg/sub"])
  );

  assert.deepEqual(
    commonImports(records).map((c) => c.module),
    ["@scope/pkg/sub", "next-auth"]
  );
});

test("reuse counts the files outside the area, not the siblings inside it", () => {
  // "what do other parts of the repository import from here" is the question.
  // A directory importing its own files is how it is written, not who depends
  // on it.
  const area = new Set(["src/utils/user.ts", "src/utils/a.ts", "src/utils/b.ts", "src/utils/c.ts"]);
  const rels = corpus(...area, "src/pages/p0.ts", "src/pages/p1.ts");
  const records = new Map();
  for (const rel of ["src/utils/a.ts", "src/utils/b.ts", "src/utils/c.ts"]) {
    records.set(rel, record(rel, [{ module: "./user", names: ["fullName"] }]));
  }
  for (const rel of ["src/pages/p0.ts", "src/pages/p1.ts"]) {
    records.set(rel, record(rel, [{ module: "~/src/utils/user", names: ["fullName"] }]));
  }

  assert.deepEqual(mostImported(area, records, rels), [], "three siblings and two outsiders is two importers");
});

test("five files outside the area is five importers", () => {
  const area = new Set(["src/utils/user.ts", "src/utils/a.ts"]);
  const outside = files(5, (i) => `src/pages/p${i}.ts`);
  const rels = corpus(...area, ...outside);
  const records = new Map([
    ["src/utils/a.ts", record("src/utils/a.ts", [{ module: "./user", names: ["fullName"] }])],
    ...outside.map((rel) => [rel, record(rel, [{ module: "~/src/utils/user", names: ["fullName"] }])]),
  ]);

  assert.deepEqual(mostImported(area, records, rels), [
    { name: "fullName", file: "src/utils/user.ts", importers: 5 },
  ]);
});

test("a specifier spelling a component's extension names that file", () => {
  const rels = corpus("src/components/Foo.vue", "src/lib/Bar.svelte", "src/app.ts");

  assert.equal(specifierToFile("./Foo.vue", "src/components/List.vue", rels), "src/components/Foo.vue");
  assert.equal(specifierToFile("../lib/Bar.svelte", "src/components/List.vue", rels), "src/lib/Bar.svelte");
  assert.equal(specifierToFile("@/components/Foo.vue", "src/app.ts", rels), "src/components/Foo.vue");
  assert.equal(specifierToFile("~/lib/Bar.svelte", "src/app.ts", rels), "src/lib/Bar.svelte");
});

test("a bare stem does not resolve to a component", () => {
  const rels = corpus("src/components/Foo.vue", "src/lib/Bar.svelte", "src/widgets/index.vue", "src/app.ts");

  assert.equal(specifierToFile("./Foo", "src/components/List.vue", rels), null);
  assert.equal(specifierToFile("../lib/Bar", "src/components/List.vue", rels), null);
  assert.equal(specifierToFile("@/components/Foo", "src/app.ts", rels), null, "through an alias too");
  assert.equal(specifierToFile("~/lib/Bar", "src/app.ts", rels), null);
  assert.equal(specifierToFile("./widgets", "src/app.ts", rels), null, "a directory is not its index component");
  assert.equal(specifierToFile("./widgets/", "src/app.ts", rels), null);
  assert.equal(specifierToFile("@/src/widgets", "src/app.ts", rels), null);
  assert.equal(specifierToFile("@/src/widgets/", "src/app.ts", rels), null);
});

test("a compiled spelling of a component's name is another file", () => {
  const rels = corpus("src/components/Foo.vue", "src/app.ts");

  assert.equal(specifierToFile("./Foo.vue.js", "src/components/List.vue", rels), null);
  assert.equal(specifierToFile("@/components/Foo.vue.js", "src/app.ts", rels), null);
  assert.equal(specifierToFile("./Foo.vue?raw", "src/components/List.vue", rels), null, "a query names no file here, on any extension");

  const both = corpus("src/components/Foo.vue", "src/components/Foo.vue.ts", "src/app.ts");
  assert.equal(specifierToFile("@/components/Foo.vue", "src/app.ts", both), "src/components/Foo.vue", "the file spelled wins");
  assert.equal(specifierToFile("@/components/Foo.vue.js", "src/app.ts", both), "src/components/Foo.vue.ts");
});

test("a component beside a module of its name takes nothing from the module", () => {
  // Sharing a tail made the two ambiguous, and the module stopped resolving.
  const rels = corpus("src/components/Foo.vue", "src/components/Foo.ts", "src/app.ts");

  assert.equal(specifierToFile("@/components/Foo", "src/app.ts", rels), "src/components/Foo.ts");
  assert.equal(specifierToFile("./Foo", "src/components/List.vue", rels), "src/components/Foo.ts");
  assert.equal(specifierToFile("@/components/Foo.vue", "src/app.ts", rels), "src/components/Foo.vue");
});

test("a component's importers are counted where they spell its name", () => {
  const rels = corpus("src/components/Foo.vue", "src/app.ts");
  const records = new Map();
  for (let i = 0; i < 3; i++) {
    records.set(`src/pages/p${i}.vue`, record(`src/pages/p${i}.vue`, ["../components/Foo.vue"]));
  }
  for (let i = 0; i < 3; i++) {
    records.set(`src/other/o${i}.ts`, record(`src/other/o${i}.ts`, ["../components/Foo"]));
  }

  assert.deepEqual(mostImported(new Set(["src/components/Foo.vue"]), records, rels), [
    { name: "Foo (default)", file: "src/components/Foo.vue", importers: 3 },
  ]);
});

test("SvelteKit's $lib names a file under src/lib, as the other root prefixes name theirs", () => {
  const rels = corpus("src/lib/utils.ts", "src/lib/components/ui/button/index.ts", "src/lib/Card.svelte", "src/routes/+page.svelte");

  assert.equal(specifierToFile("$lib/utils", "src/routes/+page.svelte", rels), "src/lib/utils.ts");
  assert.equal(specifierToFile("$lib/utils.js", "src/routes/+page.svelte", rels), "src/lib/utils.ts");
  assert.equal(specifierToFile("$lib/components/ui/button", "src/routes/+page.svelte", rels), "src/lib/components/ui/button/index.ts");
  assert.equal(specifierToFile("$lib/components/ui/button/", "src/routes/+page.svelte", rels), "src/lib/components/ui/button/index.ts");
  assert.equal(specifierToFile("$lib/Card.svelte", "src/routes/+page.svelte", rels), "src/lib/Card.svelte");
  assert.equal(specifierToFile("$lib/Card", "src/routes/+page.svelte", rels), null, "a bare stem is no component here either");
});

test("$lib is the importer's own project's src/lib, in a repository holding two", () => {
  const rels = corpus(
    "apps/a/src/lib/utils.ts",
    "apps/a/src/lib/ui/button/index.ts",
    "apps/a/src/lib/Card.svelte",
    "apps/a/src/lib/count.svelte.ts",
    "apps/b/src/lib/utils.ts",
    "apps/b/src/lib/only-b.ts"
  );
  const fromA = (spec, importer = "apps/a/src/routes/+page.svelte") => specifierToFile(spec, importer, rels);

  assert.equal(fromA("$lib/utils"), "apps/a/src/lib/utils.ts");
  assert.equal(fromA("$lib/utils.js"), "apps/a/src/lib/utils.ts");
  assert.equal(specifierToFile("$lib/utils", "apps/b/src/routes/blog/+page.ts", rels), "apps/b/src/lib/utils.ts");
  assert.equal(fromA("$lib/utils", "apps/a/src/lib/ui/button/button.svelte"), "apps/a/src/lib/utils.ts", "from inside src/lib too");
  assert.equal(fromA("$lib/ui/button"), "apps/a/src/lib/ui/button/index.ts");
  assert.equal(fromA("$lib/ui/button/index.js"), "apps/a/src/lib/ui/button/index.ts");
  assert.equal(fromA("$lib/ui/button/"), "apps/a/src/lib/ui/button/index.ts");
  assert.equal(fromA("$lib/Card.svelte"), "apps/a/src/lib/Card.svelte");
  assert.equal(fromA("$lib/count.svelte"), "apps/a/src/lib/count.svelte.ts");
  assert.equal(fromA("$lib/count.svelte.js"), "apps/a/src/lib/count.svelte.ts");
  assert.equal(fromA("$lib/only-b"), null, "another app's file is not this one's");
});

test("$lib names nothing outside a src/lib above the importer", () => {
  const page = "app/src/routes/+page.svelte";

  assert.equal(specifierToFile("$lib/x", page, corpus("tools/lib/x.ts")), null, "a lib with no src");
  assert.equal(specifierToFile("$lib/x", page, corpus("app/src/lib/sub/lib/x.ts")), null, "a lib nested in the real one");
  assert.equal(specifierToFile("$lib/x", page, corpus("app/src/components/x.ts")), null);
  assert.equal(specifierToFile("$lib/x", "scripts/build.ts", corpus("site/src/lib/x.ts")), null, "no src/lib above the importer");
  assert.equal(specifierToFile("$lib/x", "site/src/routes/+page.svelte", corpus("site/src/lib/x.ts", "tools/lib/x.ts")), "site/src/lib/x.ts");
  assert.equal(specifierToFile("@/components/x", page, corpus("app/src/components/x.ts")), "app/src/components/x.ts", "the root prefixes read as they did");
});

test("an alias a component writes names a file of its own project, and no other package's", () => {
  const rels = corpus(
    "apps/lib/components/ui/button.tsx",
    "blocks/vue/components/ui/Button.vue",
    "blocks/vue/components/ui/card/index.ts",
    "blocks/vue/src/composables/use-user.ts",
    "blocks/vue/lib/utils.ts"
  );
  const form = "blocks/vue/forms/nuxtjs/app/form.vue";

  assert.equal(specifierToFile("@/components/ui/button", form, rels), null, "the React file in the other package");
  assert.equal(specifierToFile("~/components/ui/button", form, rels), null);
  assert.equal(specifierToFile("@/components/ui/Button.vue", form, rels), "blocks/vue/components/ui/Button.vue");
  assert.equal(specifierToFile("@/components/ui/card", form, rels), "blocks/vue/components/ui/card/index.ts");
  assert.equal(specifierToFile("@/components/ui/card/", form, rels), "blocks/vue/components/ui/card/index.ts");
  assert.equal(specifierToFile("~/lib/utils.js", form, rels), "blocks/vue/lib/utils.ts");
  assert.equal(specifierToFile("@/composables/use-user", form, rels), "blocks/vue/src/composables/use-user.ts", "a root under src");
  assert.equal(specifierToFile("@/ui/button", "apps/lib/pages/page.svelte", rels), null, "a tail is not a place in the project");
  assert.equal(specifierToFile("@/components/ui/button", "apps/lib/pages/page.tsx", rels), "apps/lib/components/ui/button.tsx");
});

test("the nearest project above a component answers its alias", () => {
  const rels = corpus("apps/a/src/lib/utils.ts", "apps/b/src/lib/utils.ts", "apps/b/src/lib/only-b.ts");

  assert.equal(specifierToFile("@/lib/utils", "apps/a/src/pages/Home.vue", rels), "apps/a/src/lib/utils.ts");
  assert.equal(specifierToFile("@/lib/utils", "apps/b/src/pages/Home.vue", rels), "apps/b/src/lib/utils.ts");
  assert.equal(specifierToFile("@/lib/only-b", "apps/a/src/pages/Home.vue", rels), null, "another app's file is not this one's");
  assert.equal(specifierToFile("@/lib/utils", "apps/a/src/pages/home.ts", rels), null, "a module's alias is matched as a tail, which two files answer");
});

test("an alias two directories above a component both answer names neither file", () => {
  // The root the alias means is one of them and no path says which: a feature's own directory is not it.
  const button = corpus("src/features/cart/CartPage.vue", "src/features/cart/components/Button.vue", "src/components/Button.vue");
  assert.equal(specifierToFile("@/components/Button.vue", "src/features/cart/CartPage.vue", button), null);
  const format = corpus("src/features/cart/Cart.vue", "src/features/cart/utils/format.ts", "src/utils/format.ts");
  assert.equal(specifierToFile("@/utils/format", "src/features/cart/Cart.vue", format), null);
  assert.equal(specifierToFile("$lib/utils", "apps/a/src/routes/+page.svelte", corpus("apps/a/src/lib/utils.ts", "src/lib/utils.ts")), null);

  // One file reached from two directories, as `src/components` and as `components` under `src`, is one answer.
  assert.equal(specifierToFile("@/components/Button.vue", "src/pages/Home.vue", corpus("src/components/Button.vue")), "src/components/Button.vue");
  assert.equal(specifierToFile("@/components/Button.vue", "src/features/cart/CartPage.vue", corpus("src/components/Button.vue")), "src/components/Button.vue");
});

test("a component's alias import credits no file of another package", () => {
  const rels = corpus("apps/lib/components/ui/button.tsx", "blocks/vue/components/ui/Button.vue");
  const records = new Map();
  for (let i = 0; i < 6; i++) records.set(`apps/lib/pages/p${i}.tsx`, record(`apps/lib/pages/p${i}.tsx`, [{ module: "@/components/ui/button", names: ["Button"] }]));
  for (let i = 0; i < 5; i++) records.set(`blocks/vue/forms/f${i}.vue`, record(`blocks/vue/forms/f${i}.vue`, [{ module: "@/components/ui/button", names: ["Button"] }]));

  assert.deepEqual(mostImported(new Set(["apps/lib/components/ui/button.tsx"]), records, rels), [
    { name: "Button", file: "apps/lib/components/ui/button.tsx", importers: 6 },
  ]);
});

test("SvelteKit's virtual modules name no file", () => {
  // Every place a prefix read as an alias could land.
  const rels = corpus(
    "src/app/navigation.ts",
    "src/lib/app/navigation.ts",
    "src/lib/navigation.ts",
    "src/lib/state.ts",
    "src/env/static/public.ts",
    "src/lib/env/static/public.ts",
    "src/lib/static/public.ts",
    "src/lib/dynamic/private.ts",
    "src/service-worker.ts",
    "src/lib/service-worker/index.ts"
  );

  for (const spec of ["$app/navigation", "$app/state", "$env/static/public", "$env/dynamic/private", "$service-worker"]) {
    assert.equal(specifierToFile(spec, "src/routes/+page.svelte", rels), null, spec);
  }
});

// The clock bound is sized against a walk that builds every candidate path under
// every directory above the importer for every import, which takes over 30,000 ms
// on these inputs; a lookup that does not grow with the path takes under 100 ms.
test("an alias import from a deep directory resolves in time that does not grow with the path", () => {
  const dir = "a/".repeat(400);
  const half = "a/".repeat(200);
  const rels = corpus(`${dir}X.svelte`, `${half}src/lib/p/q0.ts`, `${half}src/lib/p/dir/index.ts`, `${half}p/v0.ts`);

  const before = performance.now();
  for (let i = 1; i <= 4000; i++) assert.equal(specifierToFile(`$lib/p/q${i}`, `${dir}X.svelte`, rels), null);
  for (let i = 1; i <= 4000; i++) assert.equal(specifierToFile(`@/p/v${i}`, `${dir}X.svelte`, rels), null);
  for (let i = 1; i <= 4000; i++) assert.equal(specifierToFile(`$lib/${"../".repeat(i % 400)}..`, `${dir}X.svelte`, rels), null);
  const took = performance.now() - before;

  assert.equal(specifierToFile("$lib/p/q0", `${dir}X.svelte`, rels), `${half}src/lib/p/q0.ts`);
  assert.equal(specifierToFile("$lib/p/dir/", `${dir}X.svelte`, rels), `${half}src/lib/p/dir/index.ts`);
  assert.equal(specifierToFile("@/p/v0", `${dir}X.svelte`, rels), `${half}p/v0.ts`);
  assert.ok(took < 5000, `12,000 alias imports took ${Math.round(took)} ms`);
});

// A specifier is the repository's text, and a pattern that strips its trailing
// slashes tries every start in a run of them that is not at the end: twice the
// run then costs four times as long, 213 ms at 20,000 and 3,375 ms at 80,000.
test("a specifier holding a long run of slashes resolves in time linear in the run", () => {
  const rels = corpus("a/b/Page.ts", "x/y.ts");
  const resolve = (run) => {
    const spec = `x${"/".repeat(run)}y`;
    return () => assert.equal(specifierToFile(spec, "a/b/Page.ts", rels), null);
  };

  const ratio = doublingRatio(resolve, 20_000);

  assert.ok(ratio < LINEAR, `twice the slashes took ${ratio.toFixed(2)} times as long`);
  assert.equal(specifierToFile("x/y///", "a/b/Page.ts", rels), null, "a trailing run still asks for an index alone");
  assert.equal(specifierToFile("@/x/y///", "a/b/Page.vue", corpus("x/y/index.ts")), "x/y/index.ts");
});

// The other half of the walk the deep-importer test holds: a walk over every
// directory a tail sits under takes over 14,000 ms on these inputs, and one over
// the importer's own three takes under 300 ms.
test("an alias import of a tail tens of thousands of files share resolves in time that does not grow with them", () => {
  const shared = Array.from({ length: 50_000 }, (_, i) => `d${i}/src/lib/p/q.ts`);
  const rels = corpus(...shared, "a/src/lib/p/q.ts", "a/b/X.svelte");

  const before = performance.now();
  for (let i = 0; i < 8000; i++) assert.equal(specifierToFile("$lib/p/q", "a/b/X.svelte", rels), "a/src/lib/p/q.ts");
  const took = performance.now() - before;

  assert.ok(took < 5000, `8,000 alias imports took ${Math.round(took)} ms`);
});

test("a file thousands of directories deep registers only its last 32 tails", () => {
  const deep = `${"d/".repeat(2000)}p/q.ts`;
  const rels = corpus(deep);
  const set = Map.prototype.set;
  let registered = 0;
  Map.prototype.set = function (key, value) {
    if (typeof key === "string" && key.startsWith("/")) registered++;
    return set.call(this, key, value);
  };
  try {
    assert.equal(specifierToFile("p/q", "src/x.ts", rels), deep);
  } finally {
    Map.prototype.set = set;
  }

  assert.equal(registered, 32);
  assert.equal(specifierToFile(`${"d/".repeat(30)}p/q`, "src/x.ts", rels), deep);
  assert.equal(specifierToFile(`${"d/".repeat(31)}p/q`, "src/x.ts", rels), null, "a longer tail has no key");
});

test("an alias over a file thousands of directories deep indexes only its last 32 tails", () => {
  const deep = `${"d/".repeat(2000)}p/q.ts`;
  const rels = corpus(deep, "a/b/X.vue");
  const set = Map.prototype.set;
  let indexed = 0;
  Map.prototype.set = function (key, value) {
    if (typeof key === "string" && key.endsWith("q.ts")) indexed++;
    return set.call(this, key, value);
  };
  try {
    assert.equal(specifierToFile("@/p/q", "a/b/X.vue", rels), null, "a tail no directory above the importer holds");
  } finally {
    Map.prototype.set = set;
  }
  assert.equal(indexed, 32);
});

test("an alias that climbs out of its root names what the path names from each directory above the importer", () => {
  const page = "apps/web/src/routes/+page.svelte";

  assert.equal(specifierToFile("$lib/../util", page, corpus("apps/web/src/util.ts")), "apps/web/src/util.ts");
  assert.equal(specifierToFile("$lib/../../../shared/x", page, corpus("apps/shared/x.ts")), "apps/shared/x.ts", "from two directories up");
  assert.equal(specifierToFile("$lib/../../../shared/x", page, corpus("apps/web/src/routes/shared/x.ts")), null, "never under the importer's own directory");
  assert.equal(specifierToFile("$lib/../../../../../../x/y", page, corpus("x/y.ts")), "x/y.ts", "from the repository's top");
  assert.equal(specifierToFile("$lib/../../../../../../../x/y", page, corpus("x/y.ts")), null, "past the repository's top");
  assert.equal(specifierToFile("$lib/../..", page, corpus("apps/web.ts")), "apps/web.ts", "a path that is a directory above the importer");
  assert.equal(specifierToFile("$lib/../..", page, corpus("apps/web/src/index.ts")), "apps/web/src/index.ts");
  assert.equal(specifierToFile("$lib/../../", page, corpus("apps/web.ts", "apps/web/index.ts")), "apps/web/index.ts", "a trailing slash asks for the index alone");
  assert.equal(specifierToFile("$lib/../..", page, corpus("apps/web.ts", "apps/index.ts")), null, "two directories answer");
  assert.equal(specifierToFile("$lib/../../..", page, corpus("apps/web/src/routes.ts")), null, "the walk starts above the importer's directory");
  assert.equal(specifierToFile("$lib/../../..", page, corpus("apps/web/src/routes.ts", "apps/web/src.ts")), "apps/web/src.ts");
  assert.equal(specifierToFile("$lib/../..", "a/X.svelte", corpus(".ts", "index.ts")), null, "the repository's top is no file's name");
  assert.equal(specifierToFile("@//components/./Button.vue", "src/pages/Home.vue", corpus("src/components/Button.vue")), "src/components/Button.vue");
});

test("an alias names the first spelling each directory holds, however many directories end in the path", () => {
  const apps = ["a", "b", "c", "d", "e"].flatMap((app) => [`apps/${app}/src/lib/utils.ts`, `apps/${app}/src/lib/utils/index.ts`]);

  assert.equal(specifierToFile("$lib/utils", "apps/c/x.svelte", corpus(...apps)), "apps/c/src/lib/utils.ts");
  assert.equal(specifierToFile("$lib/utils", "x.svelte", corpus(...apps)), null);
  assert.equal(specifierToFile("$lib/utils", "apps/c/x.svelte", corpus(...apps, "apps/src/lib/utils.js")), null);
});

/** A Ruby parse record carrying the constants it reaches for, as `rubyFacets` writes them. */
const rubyRecord = (rel, refs) => ({ rel, ok: true, facets: { testRunner: null, testCalls: false, refs } });

test("a Ruby constant reaches the file its name is autoloaded from, and the method called on it is the name", () => {
  const rels = corpus("app/lib/tag_manager.rb", "app/lib/activitypub/tag_manager.rb", "app/models/status.rb", "app/services/a.rb", "app/services/b.rb", "app/services/c.rb");
  const root = { const: "TagManager", nesting: [], name: "TagManager#local_url?" };
  // Inside `ActivityPub` the bare name is that module's own class, as Ruby's lookup reads it.
  const nested = { const: "TagManager", nesting: ["ActivityPub::Thing", "ActivityPub"], name: "TagManager#local_uri?" };
  const records = new Map([
    ["app/services/a.rb", rubyRecord("app/services/a.rb", [root, nested])],
    ["app/services/b.rb", rubyRecord("app/services/b.rb", [root, nested])],
    ["app/services/c.rb", rubyRecord("app/services/c.rb", [root])],
    ["app/models/status.rb", rubyRecord("app/models/status.rb", [nested])],
  ]);

  assert.deepEqual(mostImported(new Set(["app/lib/tag_manager.rb"]), records, rels), [
    { name: "TagManager#local_url?", file: "app/lib/tag_manager.rb", importers: 3 },
  ]);
  assert.deepEqual(mostImported(new Set(["app/lib/activitypub/tag_manager.rb"]), records, rels), [
    { name: "TagManager#local_uri?", file: "app/lib/activitypub/tag_manager.rb", importers: 3 },
  ]);
});

test("a Ruby constant reaches a concern, a gem's lib file and an acronym however its file spells it, and a rooted one skips the nesting", () => {
  const rels = corpus("app/models/concerns/geo.rb", "lib/rubocop/cop/util.rb", "app/lib/http_client.rb", "app/lib/m/http_client.rb");
  const records = new Map();
  for (let i = 0; i < 3; i++) {
    const rel = `app/workers/w${i}.rb`;
    records.set(rel, rubyRecord(rel, [
      { const: "Geo", nesting: [], name: "Geo" },
      { const: "RuboCop::Cop::Util", nesting: [], name: "RuboCop::Cop::Util.parse" },
      { const: "::HTTPClient", nesting: ["M::Worker", "M"], name: "HTTPClient.get" },
    ]));
  }

  assert.deepEqual(mostImported(new Set(["app/models/concerns/geo.rb"]), records, rels), [{ name: "Geo", file: "app/models/concerns/geo.rb", importers: 3 }]);
  assert.deepEqual(mostImported(new Set(["lib/rubocop/cop/util.rb"]), records, rels), [{ name: "RuboCop::Cop::Util.parse", file: "lib/rubocop/cop/util.rb", importers: 3 }]);
  assert.deepEqual(mostImported(new Set(["app/lib/http_client.rb"]), records, rels), [{ name: "HTTPClient.get", file: "app/lib/http_client.rb", importers: 3 }]);
  assert.deepEqual(mostImported(new Set(["app/lib/m/http_client.rb"]), records, rels), []);
});

test("the area line and the code index count one helper's importers by one rule, the area's own left out", () => {
  // A call on the module, `RuboCop::Cop::Util.parse`, credits the method and the module around it; a
  // plain read of the module credits the module; a file inside the area is no importer on its line.
  const util = "lib/rubocop/cop/util.rb";
  const sibling = "lib/rubocop/cop/other.rb";
  const call = { const: "RuboCop::Cop::Util", nesting: [], name: "RuboCop::Cop::Util.parse" };
  const read = { const: "RuboCop::Cop::Util", nesting: [], name: "RuboCop::Cop::Util" };
  const records = new Map([
    [util, { rel: util, ok: true, facets: { testRunner: null, testCalls: false, refs: [], defines: ["Util", "parse"], symbols: [["Util", "module", 1, null, null, null], ["parse", "method", 2, "Util", "(text)", null]] } }],
    [sibling, rubyRecord(sibling, [call])],
    ["app/w0.rb", rubyRecord("app/w0.rb", [call])],
    ["app/w1.rb", rubyRecord("app/w1.rb", [call])],
    ["app/w2.rb", rubyRecord("app/w2.rb", [call])],
    ["app/w3.rb", rubyRecord("app/w3.rb", [read])],
  ]);
  const rels = new Set(records.keys());
  const index = buildIndex([...rels].map((rel) => ({ rel, lang: "ruby" })), records, rels);
  const counted = Object.fromEntries(index.files.find(([rel]) => rel === util)[2].map((s) => [s[0], s[6]]));
  assert.deepEqual(counted, { Util: 5, parse: 4 });

  assert.deepEqual(mostImported(new Set([util, sibling]), records, rels), [
    { name: "RuboCop::Cop::Util", file: util, importers: 4 },
    { name: "RuboCop::Cop::Util.parse", file: util, importers: 3 },
  ]);
});

test("one definition takes one row of the area line, under the name most files write it by", () => {
  // Written `Query.from` where the module is aliased and `from` where it is imported. `Multiple.at` is a second
  // definition, and neither row counts the other's files.
  const util = "lib/query.kt";
  const records = new Map([[util, { rel: util, lang: "kotlin", ok: true, facets: { testRunner: null, symbols: [["from", "fn", 1, null, "()", null], ["at", "fn", 2, null, "()", null], ["Multiple", "class", 4, null, null, null], ["at", "method", 5, "Multiple", "()", null]] } }]]);
  const rels = new Set([util]);
  const reaches = (n, name) => {
    for (let i = 0; i < n; i++) {
      const rel = `app/${name}${i}.ts`;
      records.set(rel, { rel, lang: "js", ok: true, facets: { imports: [{ module: "../lib/query.kt", names: [name], relative: true }] } });
      rels.add(rel);
    }
  };
  reaches(4, "from");
  reaches(3, "query.from");
  reaches(5, "at");
  reaches(3, "Multiple.at");
  assert.deepEqual(mostImported(new Set([util]), records, rels).map((r) => [r.name, r.importers]), [["from", 7], ["at", 5], ["Multiple.at", 3]]);
});

test("a Ruby constant two files are autoloaded as, or one no file is, reaches nothing", () => {
  const rels = corpus("app/models/user.rb", "lib/user.rb", "app/lib/x.rb");
  const records = new Map();
  for (let i = 0; i < 3; i++) {
    const rel = `app/jobs/j${i}.rb`;
    records.set(rel, rubyRecord(rel, [{ const: "User", nesting: [], name: "User" }, { const: "Rails", nesting: [], name: "Rails.logger" }]));
  }
  assert.deepEqual(mostImported(new Set(["app/models/user.rb", "lib/user.rb", "app/lib/x.rb"]), records, rels), []);
});

test("a Ruby method is named only where the file the constant reaches defines it, and the constant alone where nothing it defines is called", () => {
  // `Account.find` is ActiveRecord's, and `Presenter.new` builds one: neither is a helper the file holds.
  const rels = corpus("app/models/account.rb", "app/lib/tag_manager.rb");
  const records = new Map([
    ["app/models/account.rb", { rel: "app/models/account.rb", ok: true, facets: { testRunner: null, testCalls: false, defines: ["full_name"] } }],
    ["app/lib/tag_manager.rb", { rel: "app/lib/tag_manager.rb", ok: true, facets: { testRunner: null, testCalls: false, defines: ["local_url?"] } }],
  ]);
  for (let i = 0; i < 3; i++) {
    const rel = `app/services/s${i}.rb`;
    // The constant beside a method it defines is the method's: the constant alone would take a second slot.
    records.set(rel, rubyRecord(rel, [
      { const: "Account", nesting: [], name: "Account.find" },
      { const: "Account", nesting: [], name: "Account#full_name" },
      { const: "TagManager", nesting: [], name: "TagManager#local_url?" },
    ]));
    records.set(`app/jobs/j${i}.rb`, rubyRecord(`app/jobs/j${i}.rb`, [{ const: "Account", nesting: [], name: i === 0 ? "Account.find" : "Account.where" }]));
  }

  assert.deepEqual(mostImported(new Set(["app/models/account.rb"]), records, rels), [
    { name: "Account", file: "app/models/account.rb", importers: 3 },
    { name: "Account#full_name", file: "app/models/account.rb", importers: 3 },
  ]);
  assert.deepEqual(mostImported(new Set(["app/lib/tag_manager.rb"]), records, rels), [{ name: "TagManager#local_url?", file: "app/lib/tag_manager.rb", importers: 3 }]);
});

/** A tree-sitter parse record carrying what it reaches for and defines, as `treeFacets` writes them. */
const treeRecord = (rel, refs = [], defines = [], scope = {}) => ({ rel, ok: true, facets: { testRunner: null, testCalls: false, refs, defines, ...scope } });

/** Three importers of one reference in another area, and the defining files, as one record map. */
function reaching(refFor, ext, defined) {
  const records = new Map(Object.entries(defined).map(([rel, [defines, scope]]) => [rel, treeRecord(rel, [], defines, scope)]));
  for (let i = 0; i < 3; i++) {
    const rel = `callers/c${i}.${ext}`;
    records.set(rel, treeRecord(rel, [].concat(refFor(rel))));
  }
  return records;
}

test("a Python import reaches a module by its dotted path as a tail, and a name in it where the last segment is no module, and the module itself names no helper", () => {
  const rels = corpus("src/shop/utils/money.py", "src/shop/utils/__init__.py", "callers/c0.py", "callers/c1.py", "callers/c2.py");
  const records = reaching(() => [
    { name: "format_price", stems: ["shop/utils/money/format_price", "shop/utils/money/format_price/__init__", "shop/utils/money", "shop/utils/money/__init__"] },
    { name: "money", stems: ["shop/utils/money", "shop/utils/money/__init__", "shop/utils", "shop/utils/__init__"] },
  ], "py", { "src/shop/utils/money.py": [["format_price"]] });

  assert.deepEqual(mostImported(new Set(["src/shop/utils/money.py", "src/shop/utils/__init__.py"]), records, rels), [{ name: "format_price", file: "src/shop/utils/money.py", importers: 3 }]);
});

test("a relative import is matched whole, so a file of the same tail elsewhere is not the one meant", () => {
  const rels = corpus("lib/helpers.py", "other/lib/helpers.py", "away/c0.py", "away/c1.py", "away/c2.py");
  const callers = reaching(() => [{ name: "helpers", stems: ["lib/helpers"], exact: true }], "py", {});
  const records = new Map([...callers].map(([rel, r]) => [rel.replace("callers/", "away/"), { ...r, rel: rel.replace("callers/", "away/") }]));
  assert.deepEqual(mostImported(new Set(["lib/helpers.py"]), records, rels), [{ name: "helpers", file: "lib/helpers.py", importers: 3 }]);
  assert.deepEqual(mostImported(new Set(["other/lib/helpers.py"]), records, rels), []);
});

test("a Go call reaches the file in the imported package's directory that defines the name, the module's own path left off", () => {
  const rels = corpus("internal/bytesconv/bytesconv.go", "internal/bytesconv/other.go", "callers/c0.go", "callers/c1.go", "callers/c2.go");
  const records = reaching(() => [{ name: "bytesconv.StringToBytes", dir: "github.com/gin-gonic/gin/internal/bytesconv", lookup: "StringToBytes" }], "go", {
    "internal/bytesconv/bytesconv.go": [["BytesToString", "StringToBytes"]],
    "internal/bytesconv/other.go": [["Other"]],
  });
  const modules = new Map([["github.com/gin-gonic/gin", ""]]);
  assert.deepEqual(mostImported(new Set(["internal/bytesconv/bytesconv.go", "internal/bytesconv/other.go"]), records, rels, { modules }), [
    { name: "bytesconv.StringToBytes", file: "internal/bytesconv/bytesconv.go", importers: 3 },
  ]);
});

test("a Java or Kotlin import reaches the class file by its package path, either language's, and a method is named only where that file defines it", () => {
  const rels = corpus("src/main/java/com/acme/util/Strings.java", "callers/c0.kt", "callers/c1.kt", "callers/c2.kt");
  const records = reaching(() => [
    { name: "Strings.isBlank", bare: "Strings", member: "isBlank", stems: ["com/acme/util/Strings"], dir: "com/acme/util", lookup: "Strings" },
    { name: "Strings.of", bare: "Strings", member: "of", stems: ["com/acme/util/Strings"], dir: "com/acme/util", lookup: "Strings" },
  ], "kt", { "src/main/java/com/acme/util/Strings.java": [["Strings", "isBlank"], { namespace: "com.acme.util" }] });
  assert.deepEqual(mostImported(new Set(["src/main/java/com/acme/util/Strings.java"]), records, rels), [{ name: "Strings.isBlank", file: "src/main/java/com/acme/util/Strings.java", importers: 3 }]);
});

test("a Kotlin function imported by its package reaches the one file there that defines it, in a tree that leaves out the package's first names", () => {
  const rels = corpus("server/util/Text.kt", "server/util/Other.kt", "callers/c0.kt", "callers/c1.kt", "callers/c2.kt");
  const records = reaching(() => [{ name: "slugify", stems: ["io/ktor/server/util/slugify"], dir: "io/ktor/server/util", lookup: "slugify" }], "kt", {
    "server/util/Text.kt": [["slugify"], { namespace: "io.ktor.server.util" }],
    "server/util/Other.kt": [["other"], { namespace: "io.ktor.server.util" }],
  });
  assert.deepEqual(mostImported(new Set(["server/util/Text.kt", "server/util/Other.kt"]), records, rels), [{ name: "slugify", file: "server/util/Text.kt", importers: 3 }]);
});

test("a Rust use anchored at the crate reaches the module's file or the file holding the item, matched whole", () => {
  const rels = corpus("crates/core/src/text/escape.rs", "crates/core/src/lib.rs", "crates/core/src/callers/c0.rs", "crates/core/src/callers/c1.rs", "crates/core/src/callers/c2.rs");
  const records = new Map([["crates/core/src/text/escape.rs", treeRecord("crates/core/src/text/escape.rs", [], ["escape"])]]);
  for (let i = 0; i < 3; i++) {
    const rel = `crates/core/src/callers/c${i}.rs`;
    records.set(rel, treeRecord(rel, [{ name: "escape", stems: ["crates/core/src/text/escape/escape", "crates/core/src/text/escape/escape/mod", "crates/core/src/text/escape", "crates/core/src/text/escape/mod"], exact: true }]));
  }
  assert.deepEqual(mostImported(new Set(["crates/core/src/text/escape.rs"]), records, rels), [{ name: "escape", file: "crates/core/src/text/escape.rs", importers: 3 }]);
});

test("a PHP use reaches the class file past the namespace prefix composer maps elsewhere", () => {
  const rels = corpus("app/Support/Money.php", "callers/c0.php", "callers/c1.php", "callers/c2.php");
  const records = reaching(() => [
    { name: "Money", stems: ["App/Support/Money", "Support/Money"] },
    { name: "Money::format", bare: "Money", member: "format", stems: ["App/Support/Money", "Support/Money"] },
  ], "php", { "app/Support/Money.php": [["Money", "format"], { namespace: "App.Support" }] });
  assert.deepEqual(mostImported(new Set(["app/Support/Money.php"]), records, rels), [{ name: "Money::format", file: "app/Support/Money.php", importers: 3 }]);
});

test("a C# type reaches the file named after it that declares it, and of two such files the one in a namespace the caller opens", () => {
  const rels = corpus("src/Core/Text/StringUtils.cs", "src/Legacy/StringUtils.cs", "callers/c0.cs", "callers/c1.cs", "callers/c2.cs");
  const defined = {
    "src/Core/Text/StringUtils.cs": [["StringUtils", "Truncate"], { namespace: "Acme.Core.Text" }],
    "src/Legacy/StringUtils.cs": [["StringUtils"], { namespace: "Acme.Legacy" }],
  };
  const records = reaching(() => [{ name: "StringUtils.Truncate", bare: "StringUtils", member: "Truncate", type: "StringUtils" }], "cs", defined);
  for (let i = 0; i < 3; i++) records.get(`callers/c${i}.cs`).facets.usings = ["Acme.Core.Text"];
  assert.deepEqual(mostImported(new Set(["src/Core/Text/StringUtils.cs"]), records, rels), [
    { name: "StringUtils.Truncate", file: "src/Core/Text/StringUtils.cs", importers: 3 },
  ]);
  assert.deepEqual(mostImported(new Set(["src/Legacy/StringUtils.cs"]), records, rels), []);
});

test("a Python absolute import starts at a top-level package, so a module inside a package is not reached by its last name alone", () => {
  // `import typing` is the standard library's, never flask's own `src/flask/typing.py`, which is `flask.typing`.
  const rels = corpus("src/flask/__init__.py", "src/flask/typing.py", "callers/c0.py", "callers/c1.py", "callers/c2.py");
  const records = reaching(() => [
    { name: "typing", stems: ["typing", "typing/__init__"] },
    { name: "typing", stems: ["flask/typing", "flask/typing/__init__", "flask", "flask/__init__"] },
  ], "py", {});
  assert.deepEqual(mostImported(new Set(["src/flask/typing.py", "src/flask/__init__.py"]), records, rels), [
    { name: "typing", file: "src/flask/typing.py", importers: 3 },
  ]);
  const bare = reaching(() => [{ name: "typing", stems: ["typing", "typing/__init__"] }], "py", {});
  assert.deepEqual(mostImported(new Set(["src/flask/typing.py", "src/flask/__init__.py"]), bare, rels), []);
});

test("a Python module at the top of the repository is reached by its own name", () => {
  const rels = corpus("utils.py", "callers/c0.py", "callers/c1.py", "callers/c2.py");
  const records = reaching(() => [{ name: "slug", stems: ["utils/slug", "utils/slug/__init__", "utils", "utils/__init__"] }], "py", { "utils.py": [["slug"]] });
  assert.deepEqual(mostImported(new Set(["utils.py"]), records, rels), [{ name: "slug", file: "utils.py", importers: 3 }]);
});

/** A JavaScript record that defines `exports` and hands on `reexports`, as `jsFacets` writes them. */
const barrel = (rel, exports, reexports = []) => ({ rel, ok: true, facets: { imports: [], exports, ...(reexports.length ? { reexports } : {}) } });

test("a workspace package's name reaches its source, and a name its index re-exports reaches the file that defines it", () => {
  const rels = corpus("packages/common/src/index.ts", "packages/common/src/utils.ts", "packages/common/debug.ts", "app/a0.ts", "app/a1.ts", "app/a2.ts");
  const packages = new Map([["@excalidraw/common", { dir: "packages/common", entries: [] }]]);
  const records = new Map([
    ["packages/common/src/index.ts", barrel("packages/common/src/index.ts", ["Debug", "z"], [{ module: "./utils", names: "*" }, { module: "../debug", names: [["Debug", "Debug"]] }])],
    ["packages/common/src/utils.ts", barrel("packages/common/src/utils.ts", ["capitalize"])],
    ["packages/common/debug.ts", barrel("packages/common/debug.ts", ["Debug"])],
  ]);
  for (let i = 0; i < 3; i++) {
    records.set(`app/a${i}.ts`, record(`app/a${i}.ts`, [{ module: "@excalidraw/common", names: ["capitalize", "Debug", "z"] }, { module: "@excalidraw/common/utils", names: ["capitalize"] }]));
  }

  assert.deepEqual(mostImported(new Set(["packages/common/src/index.ts", "packages/common/src/utils.ts"]), records, rels, { packages }), [
    { name: "capitalize", file: "packages/common/src/utils.ts", importers: 3 },
    { name: "z", file: "packages/common/src/index.ts", importers: 3 },
  ]);
  assert.deepEqual(mostImported(new Set(["packages/common/debug.ts"]), records, rels, { packages }), [{ name: "Debug", file: "packages/common/debug.ts", importers: 3 }]);
  // Without the workspace's names nothing here says which directory the package is.
  assert.deepEqual(mostImported(new Set(["packages/common/src/utils.ts"]), records, rels), []);
});

test("a name a barrel hands on through export * is credited to the first file down the list that defines it, however deep", () => {
  const rels = corpus("lib/index.ts", "lib/none.ts", "lib/inner.ts", "lib/deep.ts", "lib/late.ts", "app/a0.ts", "app/a1.ts", "app/a2.ts");
  const records = new Map([
    ["lib/index.ts", barrel("lib/index.ts", [], [{ module: "./none", names: "*" }, { module: "./inner", names: "*" }, { module: "./late", names: "*" }])],
    ["lib/none.ts", barrel("lib/none.ts", ["other"])],
    ["lib/inner.ts", barrel("lib/inner.ts", [], [{ module: "./deep", names: "*" }])],
    ["lib/deep.ts", barrel("lib/deep.ts", ["slug"])],
    ["lib/late.ts", barrel("lib/late.ts", ["slug", "late"])],
  ]);
  for (let i = 0; i < 3; i++) records.set(`app/a${i}.ts`, record(`app/a${i}.ts`, [{ module: "../lib/index", names: ["slug", "late"] }]));
  assert.deepEqual(mostImported(new Set(["lib/deep.ts", "lib/late.ts"]), records, rels), [
    { name: "late", file: "lib/late.ts", importers: 3 },
    { name: "slug", file: "lib/deep.ts", importers: 3 },
  ]);
});

test("a name handed round a cycle of barrels is credited to the file that defines it, whichever import is read first", () => {
  const star = (module) => ({ module, names: "*" });
  const rows = (warm) => {
    const records = new Map([
      ["lib/a.ts", barrel("lib/a.ts", [], [star("./b")])],
      ["lib/b.ts", barrel("lib/b.ts", ["bName"], [star("./c")])],
      ["lib/c.ts", barrel("lib/c.ts", ["cName"], [star("./a")])],
      ["lib/x.ts", barrel("lib/x.ts", [], [star("./a")])],
    ]);
    // An import read before the others, which walks into the cycle at another file.
    if (warm) records.set("app/w.ts", record("app/w.ts", [{ module: "../lib/a", names: ["bName"] }]));
    for (let i = 0; i < 3; i++) records.set(`app/z${i}.ts`, record(`app/z${i}.ts`, [{ module: "../lib/x", names: ["cName"] }]));
    return mostImported(new Set(["lib/c.ts", "lib/x.ts"]), records, new Set(records.keys()));
  };
  assert.deepEqual(rows(false), [{ name: "cName", file: "lib/c.ts", importers: 3 }]);
  assert.deepEqual(rows(true), [{ name: "cName", file: "lib/c.ts", importers: 3 }]);
});

test("a re-export cycle ends, and a name no file down the chain defines stays with the barrel", () => {
  const rels = corpus("lib/a.ts", "lib/b.ts", "app/a0.ts", "app/a1.ts", "app/a2.ts");
  const records = new Map([
    ["lib/a.ts", barrel("lib/a.ts", [], [{ module: "./b", names: "*" }])],
    ["lib/b.ts", barrel("lib/b.ts", [], [{ module: "./a", names: "*" }])],
  ]);
  for (let i = 0; i < 3; i++) records.set(`app/a${i}.ts`, record(`app/a${i}.ts`, [{ module: "../lib/a", names: ["ghost"] }]));
  assert.deepEqual(mostImported(new Set(["lib/a.ts", "lib/b.ts"]), records, rels), [{ name: "ghost", file: "lib/a.ts", importers: 3 }]);
});

test("a Go import of the module's own path, or of a package under it, reaches that directory whole, the root included", () => {
  const rels = corpus("util.go", "internal/text/slug.go", "cmd/c0.go", "cmd/c1.go", "cmd/c2.go");
  const modules = new Map([["github.com/acme/shop", ""]]);
  const records = new Map([
    ["util.go", treeRecord("util.go", [], ["Money"])],
    ["internal/text/slug.go", treeRecord("internal/text/slug.go", [], ["Slug"])],
  ]);
  for (let i = 0; i < 3; i++) {
    const rel = `cmd/c${i}.go`;
    records.set(rel, treeRecord(rel, [{ name: "shop.Money", dir: "github.com/acme/shop", lookup: "Money" }, { name: "text.Slug", dir: "github.com/acme/shop/internal/text", lookup: "Slug" }]));
  }
  assert.deepEqual(mostImported(new Set(["util.go"]), records, rels, { modules }), [{ name: "shop.Money", file: "util.go", importers: 3 }]);
  assert.deepEqual(mostImported(new Set(["internal/text/slug.go"]), records, rels, { modules }), [{ name: "text.Slug", file: "internal/text/slug.go", importers: 3 }]);
  // Another module's package of the same last name is not this one.
  const away = new Map(records);
  for (let i = 0; i < 3; i++) away.set(`cmd/c${i}.go`, treeRecord(`cmd/c${i}.go`, [{ name: "text.Slug", dir: "github.com/other/lib/internal/text", lookup: "Slug" }]));
  assert.deepEqual(mostImported(new Set(["internal/text/slug.go"]), away, rels, { modules }), []);
});

test("a PHP function called by name reaches the one file that defines it outside a class, and a built-in reaches nothing", () => {
  const rels = corpus("app/helpers.php", "app/other.php", "callers/c0.php", "callers/c1.php", "callers/c2.php");
  const records = reaching(() => [{ name: "money", global: "money" }, { name: "dup", global: "dup" }, { name: "strlen", global: "strlen" }], "php", {
    "app/helpers.php": [["money", "dup"], { globals: ["money", "dup"] }],
    "app/other.php": [["dup"], { globals: ["dup"] }],
  });
  assert.deepEqual(mostImported(new Set(["app/helpers.php", "app/other.php"]), records, rels), [{ name: "money", file: "app/helpers.php", importers: 3 }]);
});

test("a PHP function is one of the caller's namespace, one of none, or the one the call or the import spells", () => {
  const FN = "app/fn.php";
  const callers = [0, 1, 2].map((i) => `src/c${i}.php`);
  const importers = (ref, { declared = null, from = null, at = FN, callersAt = callers, as = "money" } = {}) => {
    const rels = corpus(at, ...callersAt);
    const ns = (namespace) => (namespace === null ? {} : { namespace });
    const records = new Map([[at, treeRecord(at, [], ["money"], { globals: [as], ...ns(declared) })]]);
    for (const rel of callersAt) records.set(rel, treeRecord(rel, [{ name: "money", global: "money", ...ref }], [], ns(from)));
    return mostImported(new Set([at]), records, rels).map((row) => row.importers);
  };
  assert.deepEqual(importers({}, { from: "App.Web" }), [3], "a function in no namespace is seen from any");
  assert.deepEqual(importers({}, { declared: "App.Web", from: "App.Web" }), [3]);
  assert.deepEqual(importers({}, { declared: "App.Support", from: "App.Web" }), [], "a bare call never leaves its namespace for another");
  assert.deepEqual(importers({ in: "App.Support" }, { declared: "App.Support", from: "App.Web" }), [3]);
  assert.deepEqual(importers({ in: "Support" }, { declared: "App.Support", from: "App" }), [3]);
  assert.deepEqual(importers({ in: "" }, { declared: "App.Web", from: "App.Web" }), [], "`\\money()` is the function in no namespace");
  assert.deepEqual(importers({}, { declared: "App.Support", from: "App.Web", as: "\\money" }), [3], "in the second of its file's namespaces, which is none");
  assert.deepEqual(importers({ in: "App.Text" }, { declared: "App.Support", as: "App.Text\\money" }), [3]);
  assert.deepEqual(importers({ in: "App.Support" }, { declared: "App.Support", as: "App.Text\\money" }), []);
  // symfony's console declares `shell_exec` in a fixture, in the namespace of the code it tests.
  const stub = { at: "Tests/Fixtures/stub.php", declared: "App.Web", from: "App.Web" };
  assert.deepEqual(importers({}, stub), []);
  assert.deepEqual(importers({}, { ...stub, callersAt: callers.map((rel) => `Tests/${rel}`) }), [3], "the tests' own calls reach it");
});

test("a C# extension method reaches the file declaring it where the caller opens its namespace", () => {
  const rels = corpus("src/Text/StringExt.cs", "callers/c0.cs", "callers/c1.cs", "callers/c2.cs", "callers/d0.cs");
  const records = reaching(() => [{ name: "Slug", extension: "Slug", args: 0 }], "cs", { "src/Text/StringExt.cs": [["Slug", "StringExt"], { namespace: "Acme.Text", extensions: { Slug: [[0, 0]] } }] });
  for (let i = 0; i < 3; i++) records.get(`callers/c${i}.cs`).facets.usings = ["Acme.Text"];
  // A call from a file that cannot see the namespace is some other type's method of that name.
  records.set("callers/d0.cs", treeRecord("callers/d0.cs", [{ name: "Slug", extension: "Slug", args: 0 }], [], { namespace: "Other" }));
  assert.deepEqual(mostImported(new Set(["src/Text/StringExt.cs"]), records, rels), [{ name: "Slug", file: "src/Text/StringExt.cs", importers: 3 }]);
});

test("a C# call on a value is no extension's where a type the caller sees has a method of that name, or the extension takes other arguments", () => {
  // serilog: `log.ForContext(...)` is `ILogger`'s own method, and `text.Contains("x")` the framework's, though the
  // repository declares an extension of each name.
  const EXT = "src/LoggerExt.cs";
  const rels = corpus(EXT, "src/ILogger.cs", "callers/c0.cs", "callers/c1.cs", "callers/c2.cs");
  const rowsOf = (args, takes, own = null) => {
    const records = reaching(() => [{ name: "ForContext", extension: "ForContext", args }], "cs", { [EXT]: [["ForContext", "LoggerExt"], { namespace: "Acme", extensions: { ForContext: takes } }] });
    if (own) records.set("src/ILogger.cs", treeRecord("src/ILogger.cs", [], ["ForContext", "ILogger"], { namespace: own }));
    for (let i = 0; i < 3; i++) records.get(`callers/c${i}.cs`).facets.usings = ["Acme"];
    return mostImported(new Set([EXT]), records, rels).map((row) => row.importers);
  };
  assert.deepEqual(rowsOf(2, [[2, 2]]), [3]);
  assert.deepEqual(rowsOf(2, [[2, 2]], "Acme"), []);
  assert.deepEqual(rowsOf(2, [[2, 2]], "Other.Library"), [3], "a method of a type the caller cannot see is not the one it calls");
  assert.deepEqual(rowsOf(1, [[2, 2]]), []);
  assert.deepEqual(rowsOf(4, [[0, 0], [2, null]]), [3], "one overload taking them is enough");
});

test("a workspace package's own entry, from its manifest, answers an import of the package's name", () => {
  const packages = workspacePackages([{ rel: "packages/ui/package.json", text: '{ "name": "@acme/ui", "main": "./lib/index.ts", "module": "./dist/index.mjs" }' }], ["packages/*"]);
  // In the order a bundler reading the source takes them: `source`, `module`, `main`, then `exports`.
  assert.deepEqual(packages.get("@acme/ui"), { dir: "packages/ui", entries: ["dist/index", "lib/index"] });
  const rels = corpus("packages/ui/lib/index.ts", "app/a.ts");
  assert.equal(specifierToFile("@acme/ui", "app/a.ts", rels, packages), "packages/ui/lib/index.ts");
  assert.equal(specifierToFile("@acme/ui/lib/index", "app/a.ts", rels, packages), "packages/ui/lib/index.ts");
});

test("a Python module beside nothing the importer runs from is not the standard library's or a package's of the same name", () => {
  // `import json` in `app/` means the standard library, never `scripts/json.py`.
  const rels = corpus("scripts/json.py", "app/c0.py", "app/c1.py", "app/c2.py");
  const records = new Map(["app/c0.py", "app/c1.py", "app/c2.py"].map((rel) => [rel, treeRecord(rel, [{ name: "json", stems: ["json", "json/__init__"] }])]));
  assert.deepEqual(mostImported(new Set(["scripts/json.py"]), records, rels), []);
  // From inside `scripts/`, run as a script, it is that file.
  const inside = new Map(["scripts/c0.py", "scripts/c1.py", "scripts/c2.py"].map((rel) => [rel, treeRecord(rel, [{ name: "json", stems: ["json", "json/__init__"] }])]));
  assert.deepEqual(mostImported(new Set(["scripts/json.py"]), inside, corpus("scripts/json.py", "scripts/c0.py", "scripts/c1.py", "scripts/c2.py")), [
    { name: "json", file: "scripts/json.py", importers: 3 },
  ]);
});

test("a C# type a caller cannot see is not reached, though one file alone declares it, and a global using opens it to every file", () => {
  // `Task.Run` from a file that opens `System.Threading.Tasks` is the framework's, not `App.Models.Task`.
  const rels = corpus("Models/Task.cs", "Services/w0.cs", "Services/w1.cs", "Services/w2.cs", "GlobalUsings.cs");
  const records = new Map([["Models/Task.cs", treeRecord("Models/Task.cs", [], ["Task"], { namespace: "App.Models" })]]);
  for (let i = 0; i < 3; i++) records.set(`Services/w${i}.cs`, treeRecord(`Services/w${i}.cs`, [{ name: "Task.Run", bare: "Task", member: "Run", type: "Task" }], [], { namespace: "App.Services", usings: ["System.Threading.Tasks"] }));
  assert.deepEqual(mostImported(new Set(["Models/Task.cs"]), records, rels), []);
  const opened = new Map(records);
  opened.set("GlobalUsings.cs", treeRecord("GlobalUsings.cs", [], [], { globalUsings: ["App.Models"] }));
  assert.deepEqual(mostImported(new Set(["Models/Task.cs"]), opened, rels), [{ name: "Task", file: "Models/Task.cs", importers: 3 }]);
});

test("two go.mod files that declare one module path, as examples and testdata often do, resolve nothing under it and stop nothing", () => {
  const modules = goModules([
    { rel: "go.mod", text: "module example.com/app\n" },
    { rel: "_examples/go.mod", text: "module example.com/app\n" },
  ]);
  assert.deepEqual([...modules], [["example.com/app", null]]);
  const rels = corpus("util/util.go", "cmd/c0.go", "cmd/c1.go", "cmd/c2.go");
  const records = new Map([["util/util.go", treeRecord("util/util.go", [], ["Do"])]]);
  for (let i = 0; i < 3; i++) records.set(`cmd/c${i}.go`, treeRecord(`cmd/c${i}.go`, [{ name: "util.Do", dir: "example.com/app/util", lookup: "Do" }]));
  assert.deepEqual(mostImported(new Set(["util/util.go"]), records, rels, { modules }), []);
});

test("a method a file calls on a value is its own where the file defines one of that name, never an extension's", () => {
  const rels = corpus("Lib/Money.cs", "App/a0.cs", "App/a1.cs", "App/a2.cs");
  const records = new Map([["Lib/Money.cs", treeRecord("Lib/Money.cs", [], ["Format", "Money"], { namespace: "Shop.Lib", extensions: { Format: [[0, 0]] } })]]);
  for (let i = 0; i < 3; i++) {
    records.set(`App/a${i}.cs`, treeRecord(`App/a${i}.cs`, [{ name: "Format", extension: "Format", args: 0 }], ["Format"], { namespace: "App", usings: ["Shop.Lib"] }));
  }
  assert.deepEqual(mostImported(new Set(["Lib/Money.cs"]), records, rels), []);
});

test("a Python tail two files end in is the one an import from here can start in", () => {
  // `import text` from `app/main.py` is `app/text.py`, never `scripts/text.py`.
  const rels = corpus("app/text.py", "scripts/text.py", "app/c0.py", "app/c1.py", "app/c2.py");
  const records = new Map(["app/c0.py", "app/c1.py", "app/c2.py"].map((rel) => [rel, treeRecord(rel, [{ name: "text", stems: ["text", "text/__init__"] }])]));
  assert.deepEqual(mostImported(new Set(["app/text.py"]), records, rels), [{ name: "text", file: "app/text.py", importers: 3 }]);
});
