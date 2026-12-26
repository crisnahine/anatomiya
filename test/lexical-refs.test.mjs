import { test } from "node:test";
import assert from "node:assert/strict";
import { CASELESS, language } from "../plugins/anatomiya/lib/langs.mjs";
import { parseLexicalFile } from "../plugins/anatomiya/lib/lexical-file.mjs";
import { reachedFrom } from "../plugins/anatomiya/lib/refs.mjs";
import { buildIndex } from "../plugins/anatomiya/lib/code-index.mjs";
import { mostImported } from "../plugins/anatomiya/lib/siblings.mjs";
import { doublingRatio, LINEAR } from "./growth.mjs";

// Which file a call or a type name in a language read as text is credited to.

const record = (rel, lang, source) => [rel, { rel, lang, ok: true, kind: "ok", ...parseLexicalFile(source, rel, lang) }];
const reached = (files, rel) => {
  const records = new Map(files.map(([path, lang, source]) => record(path, lang, source)));
  const found = reachedFrom(rel, records.get(rel), new Set(records.keys()), records);
  return found.flatMap((r) => r.names.map((n) => `${r.file} ${n}`)).sort();
};

test("a name one other file defines is a call into it, and one two files define, or this one does, is not", () => {
  const files = [
    ["src/util.c", "c", "int trim_name(char *s) { return 0; }\nint shared(void) { return 1; }\n"],
    ["src/other.c", "c", "int shared(void) { return 2; }\n"],
    ["src/main.c", "c", "static int own(void) { return 0; }\nint main(void) { trim_name(0); shared(); own(); printf(\"x\"); return 0; }\n"],
  ];
  assert.deepEqual(reached(files, "src/main.c"), ["src/util.c trim_name"]);
});

test("what a module holds is called through it, and a bare name reaches it only where the module is named", () => {
  const cache = ["lib/cache.ex", "elixir", "defmodule App.Cache do\n  def fetch(k), do: k\n  def list(x), do: x\nend\n"];
  assert.deepEqual(reached([cache, ["lib/a.ex", "elixir", "defmodule App.A do\n  alias App.Cache\n  def run(k), do: Cache.fetch(k)\nend\n"]], "lib/a.ex"), ["lib/cache.ex App.Cache", "lib/cache.ex Cache.fetch"]);
  // Elixir's own `list(term)` in a type is no call into the one module that defines a `list`.
  assert.deepEqual(reached([cache, ["lib/b.ex", "elixir", "defmodule App.B do\n  @spec run(list(term)) :: term\n  def run(k), do: k\nend\n"]], "lib/b.ex"), []);
});

test("a language that reads a name alike in any case is credited for a call written in another one", () => {
  // Each: the file that defines, the file that calls, the call as its definition spells it and as another case does.
  const fortran = (indent) => ["module util\ncontains\nsubroutine Add_All(x)\n  integer :: x\nend subroutine\nend module\n", (use) => `program p\n  use util\n  call ${use}(1)\nend program\n`].map((text) => (typeof text === "string" ? text.replace(/^/gm, indent) : (use) => text(use).replace(/^/gm, indent)));
  const cases = {
    ada: ["stacks.adb", "main.adb", "package body Stacks is\n   procedure Push_It (X : Integer) is\n   begin\n      null;\n   end Push_It;\nend Stacks;\n", (use) => `with Stacks; use Stacks;\nprocedure Main is\nbegin\n   ${use} (1);\nend Main;\n`, "Push_It", "push_it"],
    apex: ["Util.cls", "Main.cls", "public class Util {\n  public static void trimAll(String s) {\n  }\n}\n", (use) => `public class Main {\n  public void run() {\n    ${use}('x');\n  }\n}\n`, "Util.trimAll", "Util.trimall"],
    cmake: ["util.cmake", "main.cmake", "function(add_all_things x)\nendfunction()\n", (use) => `${use}(x)\n`, "add_all_things", "ADD_ALL_THINGS"],
    fortranfixed: ["util.f", "main.f", ...fortran("      "), "Add_All", "ADD_ALL"],
    fortranfree: ["util.f90", "main.f90", ...fortran(""), "Add_All", "add_all"],
    pascal: ["util.pas", "main.pas", "unit Util;\ninterface\nfunction TrimAll(s: string): string;\nimplementation\nfunction TrimAll(s: string): string;\nbegin\nend;\nend.\n", (use) => `program Main;\nuses Util;\nbegin\n  ${use}('x');\nend.\n`, "TrimAll", "trimall"],
    plpgsql: ["net.pgsql", "run.pgsql", "create function net_pay(p int) returns int as $$\nbegin\n  return p;\nend;\n$$ language plpgsql;\n", (use) => `select ${use}(1);\n`, "net_pay", "NET_PAY"],
    plsql: ["net.fnc", "run.prc", "create or replace function net_pay(p number) return number is\nbegin\n  return p;\nend;\n", (use) => `create or replace procedure run_it is\nbegin\n  x := ${use}(1);\nend;\n`, "net_pay", "NET_PAY"],
    powershell: ["util.ps1", "main.ps1", "function Get-AllItems($x) {\n}\n", (use) => `${use} 1\n`, "Get-AllItems", "get-allitems"],
    sql: ["net.sql", "run.sql", "create function net_pay(p int) returns int as $$ select 1 $$ language sql;\n", (use) => `select ${use}(1);\n`, "net_pay", "NET_PAY"],
    visualbasicnet: ["Util.vb", "Main.vb", "Module Util\n  Public Function TrimAll(s As String) As String\n  End Function\nEnd Module\n", (use) => `Module Main\n  Sub Run()\n    ${use}("x")\n  End Sub\nEnd Module\n`, "Util.TrimAll", "util.trimall"],
  };
  assert.deepEqual(Object.keys(cases), [...CASELESS], "each such language has a case here");
  for (const [lang, [defines, calls, held, call, declared, other]] of Object.entries(cases)) {
    const of = (use) => reached([[`src/${defines}`, lang, held], [`src/${calls}`, lang, call(use)]], `src/${calls}`);
    assert.ok(of(declared).includes(`src/${defines} ${declared}`), `${lang}: ${of(declared)}`);
    assert.deepEqual(of(other), of(declared), lang);
  }
  // C tells `trim` from `Trim`, and a vendored directory is no owner of a name written in another case.
  assert.deepEqual(reached([["src/a.c", "c", "int trim(int a) { return a; }\n"], ["src/b.c", "c", "int b(void) { return Trim(1); }\n"]], "src/b.c"), []);
  const vendored = [
    ["deps/aaa/text.adb", "ada", "procedure Text is\nbegin\n   null;\nend Text;\n"],
    ["src/optional.ads", "ada", "package Optional is\n   package Strings is new Values (String);\nend Optional;\n"],
    ["src/main.adb", "ada", "with AAA.Strings;\nprocedure Main is\n   use AAA.Strings;\n   -- Optional\n   X : AAA.Strings.Vector; Optional : Integer;\nbegin\n   null;\nend Main;\n"],
  ];
  assert.deepEqual(reached(vendored, "src/main.adb"), []);
});

test("a test's helper answers only a name no source file defines, and never one a program wears", () => {
  const files = [
    ["lib/log.sh", "shell", "log_info() { :; }\n"],
    ["test/helper.bash", "shell", "log_info() { :; }\nsetup_repo() { :; }\nsudo() { :; }\n"],
    ["test/a.bats", "shell", "@test \"a\" {\n  log_info x\n  setup_repo\n  sudo ls\n}\n"],
  ];
  assert.deepEqual(reached(files, "test/a.bats"), ["lib/log.sh log_info", "test/helper.bash setup_repo"]);
});

test("an instruction to a compiler, a name written in words, and a type of a library's, reach nothing here", () => {
  assert.deepEqual(reached([["src/print.fs", "fsharp", "module Print\nlet the x = x\n"], ["tests/a.fs", "fsharp", "module A\nlet ``test reads the value`` () = ()\n"]], "tests/a.fs"), []);
  assert.deepEqual(reached([["src/router.erl", "erlang", "-module(router).\ncompile(X) -> X.\n"], ["src/a.erl", "erlang", "-module(a).\n-compile(export_all).\nf() -> ok.\n"]], "src/a.erl"), []);
  const tracy = ["src/tracy.zig", "zig", "pub const Allocator = struct {};\n"];
  assert.deepEqual(reached([tracy, ["src/a.zig", "zig", "fn f(a: std.mem.Allocator) void {}\n"]], "src/a.zig"), []);
  assert.deepEqual(reached([tracy, ["src/b.zig", "zig", "fn f(a: tracy.Allocator) void {}\n"]], "src/b.zig"), ["src/tracy.zig Allocator"]);
});

test("a function its language keeps to its file is no other file's to call, and one handed out by name still is", () => {
  assert.deepEqual(reached([["lib/easy.c", "c", "static int global_init(int a) { return a; }\nint open_it(void) { return 0; }\n"], ["tests/a.c", "c", "int main(void) { global_init(1); open_it(); return 0; }\n"]], "tests/a.c"), ["lib/easy.c open_it"]);
  // In a header it is written to be reached.
  assert.deepEqual(reached([["lib/easy.h", "c", "static inline int clamp_it(int a) { return a; }\n"], ["src/a.c", "c", "int main(void) { return clamp_it(1); }\n"]], "src/a.c"), ["lib/easy.h clamp_it"]);
  const lua = ["lua/list.lua", "lua", "local function insert(t) end\nreturn { insert = insert }\n"];
  assert.deepEqual(reached([lua, ["lua/a.lua", "lua", "local insert = table.insert\ninsert(t, 1)\n"]], "lua/a.lua"), []);
  assert.deepEqual(reached([lua, ["lua/b.lua", "lua", "local items = require(\"app.list\")\nitems.insert(t)\n"]], "lua/b.lua"), ["lua/list.lua insert"]);
});

test("a name reached through owners is this repository's only where the first of them is", () => {
  const testing = ["src/testing.zig", "zig", "pub fn expectEqual(a: u8) void {}\n"];
  const zig = (body) => ["src/a.zig", "zig", `${body}\n`];
  assert.deepEqual(reached([testing, zig("const std = @import(\"std\");\ntest \"a\" {\n  std.testing.expectEqual(1);\n}")], "src/a.zig"), []);
  assert.deepEqual(reached([testing, zig("const std = @import(\"std\");\nconst testing = std.testing;\ntest \"a\" {\n  testing.expectEqual(1);\n}")], "src/a.zig"), []);
  assert.deepEqual(reached([testing, zig("const t = @import(\"testing.zig\");\ntest \"a\" {\n  t.expectEqual(1);\n}")], "src/a.zig"), ["src/testing.zig expectEqual"]);
  // A package's own name is spelled by no file: most of what is reached through it is a file here.
  const files = [testing, ["src/offsets.zig", "zig", "pub fn atLine(a: u8) void {}\n"], ["src/uri.zig", "zig", "pub fn parse(a: u8) void {}\n"]];
  assert.deepEqual(reached([...files, ["tests/b.zig", "zig", "const pkg = @import(\"pkg\");\nfn f() void {\n  pkg.offsets.atLine(1);\n  pkg.uri.parse(1);\n  pkg.testing.expectEqual(1);\n}\n"]], "tests/b.zig"), ["src/offsets.zig atLine", "src/testing.zig expectEqual", "src/uri.zig parse"]);
  // A module is reached by its whole name: `Data.Text` is not this repository's own `App.Lua.Text`.
  const text = ["src/App/Lua/Text.hs", "haskell", "module App.Lua.Text where\n\ntrimIt :: Int\ntrimIt = 1\n"];
  assert.deepEqual(reached([text, ["src/App/A.hs", "haskell", "module App.A where\n\nimport Data.Text (Text)\n\nrun :: Text\nrun = 1\n"]], "src/App/A.hs"), []);
  assert.deepEqual(reached([text, ["src/App/B.hs", "haskell", "module App.B where\n\nimport App.Lua.Text\n\nrun :: Int\nrun = 1\n"]], "src/App/B.hs"), ["src/App/Lua/Text.hs App.Lua.Text"]);
  // Ada writes every name with a capital, and `Files.Include` is not the function a package of another name holds.
  const holding = (name, held) => [`src/${name.toLowerCase()}.adb`, "ada", `package body ${name} is\n   procedure ${held} (A : Integer) is\n   begin\n      null;\n   end ${held};\nend ${name};\n`];
  const run = ["src/run.adb", "ada", "with Sets;\nprocedure Run is\n   Held : Sets.Set;\nbegin\n   Files.Include (1);\nend Run;\n"];
  assert.deepEqual(reached([holding("Sets", "Include"), holding("Files", "Open"), run], "src/run.adb"), []);
});

test("a method written outside its class, called on a value, is credited where the file names the one type that has it", () => {
  const header = ["db/log_reader.h", "c", "class Reader {\n public:\n  bool ReadRecord(int a);\n};\n"];
  const reader = ["db/log_reader.cc", "cpp", "bool Reader::ReadRecord(int a) { return true; }\n"];
  assert.deepEqual(reached([header, reader, ["db/dump.cc", "cpp", "void f() {\n  Reader reader(1);\n  reader.ReadRecord(2);\n}\n"]], "db/dump.cc"), ["db/log_reader.cc ReadRecord", "db/log_reader.h Reader"]);
  assert.deepEqual(reached([header, reader, ["db/other.cc", "cpp", "void f(Cursor cursor) {\n  cursor.ReadRecord(2);\n}\n"]], "db/other.cc"), []);
  // A namespace is no type, so no value is of it.
  const size = ["src/list.cc", "cpp", "namespace app {\nint size(int a) { return a; }\n}\n"];
  assert.deepEqual(reached([size, ["src/a.cc", "cpp", "namespace app {\nint f(Items v) { return v.size(app::one(1)); }\n}\n"]], "src/a.cc"), []);
});

test("a method of a name another type writes inside itself is credited to neither, called on a value", () => {
  const os = ["src/os.cc", "cpp", "long file::size() const { return 1; }\n"];
  const header = ["include/os.h", "cpp", "class file {\n public:\n  long size() const;\n};\n"];
  const caller = ["src/dump.cc", "cpp", "void f(buffer& out) {\n  file::open(1);\n  out.size();\n}\n"];
  const buffer = (type) => ["include/base.h", "cpp", `class ${type} {\n public:\n  long size() const { return 0; }\n};\n`];
  assert.equal(reached([os, header, caller], "src/dump.cc").filter((r) => r.includes("size")).length, 1, "one type has it");
  assert.deepEqual(reached([os, header, caller, buffer("buffer")], "src/dump.cc").filter((r) => r.includes("size")), []);
  assert.equal(reached([os, header, caller, buffer("file")], "src/dump.cc").filter((r) => r.includes("size")).length, 1, "the same type holds both");
  const inside = ["src/other.cc", "cpp", "class buffer {\n public:\n  long size() const { return 0; }\n};\n"];
  assert.equal(reached([os, header, caller, inside], "src/dump.cc").filter((r) => r.includes("size")).length, 1, "a type a source file keeps to itself");
  const fake = ["test/fake.h", "cpp", "class fake {\n public:\n  long size() const { return 0; }\n};\n"];
  assert.equal(reached([os, header, caller, fake], "src/dump.cc").filter((r) => r.includes("size")).length, 1, "a test's own type is not what the source calls");
});

test("a Clojure function in a file with no namespace is reached by no other file's bare name", () => {
  const defines = "(defn deploy [x] x)\n";
  const caller = ["src/app/core.clj", "clojure", "(ns app.core)\n(defn run [deploy] (println deploy) (deploy 1))\n"];
  assert.deepEqual(reached([["script/release.clj", "clojure", defines], caller], "src/app/core.clj"), []);
  const stub = ["stubs/core.clj", "clojure", "(ns clojure.core)\n(defmacro deploy [x] x)\n"];
  assert.deepEqual(reached([stub, ["src/app/lint.clj", "clojure", "(ns app.lint)\n(def core 'clojure.core/deploy)\n(deploy 1)\n"]], "src/app/lint.clj"), []);
});

test("a Clojure namespace of one word is reached where a file opens it or writes it ahead of a name, and by no local of that name", () => {
  const user = ["dev/user.clj", "clojure", "(ns user)\n(defn start-it [] 1)\n"];
  const from = (source) => reached([user, ["src/app/core.clj", "clojure", source]], "src/app/core.clj");
  assert.deepEqual(from("(ns app.core)\n(defn greet [user] (str user))\n"), []);
  assert.ok(from("(ns app.core (:require [user :as u]))\n(u/start-it)\n").includes("dev/user.clj user.start-it"));
  assert.ok(from("(ns app.core (:require [user :refer [start-it]]))\n(start-it)\n").includes("dev/user.clj user.start-it"));
  assert.ok(from("(ns app.core (:require [user :refer :all]))\n(start-it)\n").some((r) => r.startsWith("dev/user.clj")));
});

test("a name a function binds for itself is no call into the file that defines one like it", () => {
  const fsharp = ["src/Walk.fs", "fsharp", "module App.Walk\n\nlet loop xs = xs\nlet rest xs = xs\nlet target xs = xs\nlet config xs = xs\n"];
  const ml = (body) => reached([fsharp, ["src/Use.fs", "fsharp", `module App.Use\n\nopen App.Walk\n\n${body}\n`]], "src/Use.fs").filter((r) => r !== "src/Walk.fs App.Walk");
  assert.deepEqual(ml("let run xs =\n    let rec loop a b = loop b a\n    loop xs 1"), []);
  assert.deepEqual(ml("let run xs =\n    match xs with\n    | x :: rest -> go rest\n    | [] -> 1"), []);
  assert.deepEqual(ml("let run (target: int) = go target"), []);
  assert.deepEqual(ml("let run = List.map (fun rest -> go rest)"), []);
  assert.deepEqual(ml("let run xs = loop xs"), ["src/Walk.fs loop"]);
  assert.deepEqual(ml("let run xs =\n    match xs with\n    | x when loop x -> 1\n    | _ -> 2"), ["src/Walk.fs loop"], "a guard calls");
  assert.deepEqual(reached([fsharp, ["src/Far.fs", "fsharp", "module App.Far\n\nlet run xs = loop xs\n"]], "src/Far.fs"), [], "a module nobody opened");

  const haskell = ["src/App/Walk.hs", "haskell", "module App.Walk where\n\nloop :: Int -> Int\nloop x = x\n\nrest :: Int -> Int\nrest x = x\n"];
  const hs = (body) => reached([haskell, ["src/App/Use.hs", "haskell", `module App.Use where\n\nimport App.Walk\n\n${body}\n`]], "src/App/Use.hs").filter((r) => r !== "src/App/Walk.hs App.Walk");
  assert.deepEqual(hs("run xs = loop xs\n  where\n    loop a b = b"), []);
  assert.deepEqual(hs("run rest = go rest"), []);
  assert.deepEqual(hs("run xs = case xs of\n  (x:rest) -> go rest\n  [] -> 1"), []);
  assert.deepEqual(hs("run = map (\\rest -> go rest)"), []);
  assert.deepEqual(hs("run xs = do\n  (a, rest) <- go xs\n  pure rest"), []);
  assert.deepEqual(hs("run xs = loop xs"), ["src/App/Walk.hs loop"]);
  assert.deepEqual(hs("run xs = case loop xs of\n  1 -> 2\n  _ -> 3"), ["src/App/Walk.hs loop"]);
  assert.deepEqual(hs("run xs = if loop xs == 1 then 2 else 3"), ["src/App/Walk.hs loop"]);
  assert.deepEqual(hs("run xs = map (\\x -> loop x) xs"), ["src/App/Walk.hs loop"]);
  assert.deepEqual(hs("run a b\n  | a > 1 &&\n    loop a b = 1\n  | otherwise = 2"), ["src/App/Walk.hs loop"], "a guard that goes on below");
  assert.deepEqual(hs("run a = case a of\n  1 | a > 2 &&\n      loop a -> 1\n  _ -> 2"), ["src/App/Walk.hs loop"]);
  assert.deepEqual(hs("run xs = go\n  where\n    go = concat\n      [loop x | x <- xs]"), ["src/App/Walk.hs loop"], "a list");
});

test("a Coq tactic is no call of a definition named as it is", () => {
  const defines = ["theories/Fix.v", "rocq", "Fixpoint apply (x : nat) : nat := x.\nDefinition twice (x : nat) : nat := x.\n"];
  assert.deepEqual(reached([defines, ["theories/Use.v", "rocq", "Lemma one : True.\nProof. apply I. Qed.\nDefinition four := twice 2.\n"]], "theories/Use.v"), ["theories/Fix.v twice"]);
});

test("what a C++ namespace with no name holds is reached by no other file, unless a header holds it", () => {
  const body = "namespace {\nint output() {\n  return 1;\n}\n}  // namespace\n";
  const caller = ["src/run.cc", "cpp", "int run() {\n  return output();\n}\n"];
  assert.deepEqual(reached([["src/bench.cc", "cpp", body], caller], "src/run.cc"), []);
  assert.deepEqual(reached([["src/bench.cc", "cpp", body.replace("namespace {", "namespace app {")], caller], "src/run.cc").length, 0, "a namespace nobody opened");
  assert.deepEqual(reached([["src/bench.h", "cpp", body], caller], "src/run.cc"), ["src/bench.h output"]);
});

test("a name that holds a dash is read whole, and a function owns nothing", () => {
  const should = ["src/Should.ps1", "powershell", "function Should {\n  1\n}\n"];
  const invoke = ["src/Invoke.ps1", "powershell", "function Invoke {\n  1\n}\n"];
  const from = (body) => reached([should, invoke, ["src/Use.ps1", "powershell", `function Test-It {\n  ${body}\n}\n`]], "src/Use.ps1");
  assert.equal(from("1 | Should -Be 1").length, 1);
  assert.deepEqual(from("1 | Should-Be 1"), []);
  assert.deepEqual(from("Get-Thing -Invoke 1"), []);
  assert.deepEqual(from("$x = Should.ErrorAction"), []);
  // Ada calls one that takes nothing by its name alone.
  const config = ["src/config.adb", "ada", "package body Config is\n   function Get_Config return Item is\n   begin\n      return X;\n   end Get_Config;\nend Config;\n"];
  const run = ["src/run.adb", "ada", "with Config; use Config;\nprocedure Run is\nbegin\n   Put (Get_Config.Name);\nend Run;\n"];
  assert.ok(reached([config, run], "src/run.adb").includes("src/config.adb Config.Get_Config") || reached([config, run], "src/run.adb").includes("src/config.adb Get_Config"));
});

/** Each case: what it says, the files by path, and what the last of them reaches. */
const eachReaches = (cases) => {
  for (const [says, files, expected] of cases) {
    const rel = Object.keys(files).at(-1);
    assert.deepEqual(reached(Object.entries(files).map(([path, source]) => [path, language(path), source]), rel), expected, says);
  }
};

test("a file that is a module by its own name is called through that name, capital first", () => {
  const utils = "let trim_it s = String.trim s\ntype settings = { a : int }\nmodule Inner = struct\n  let go x = x\nend\n";
  const path = "module Build = struct\n  let to_abs x = x\nend\nlet to_abs x = x\n";
  eachReaches([
    ["a call through the module", { "src/utils.ml": utils, "src/a.ml": "let () = print_endline (Utils.trim_it \" x\")\n" }, ["src/utils.ml Utils.trim_it"]],
    ["a bare call after an open", { "src/utils.ml": utils, "src/a.ml": "open Utils\nlet y = trim_it \" x\"\n" }, ["src/utils.ml trim_it"]],
    ["a bare call with nothing opened", { "src/utils.ml": utils, "src/a.ml": "let y = trim_it \" x\"\n" }, []],
    ["a module inside the file's own", { "src/utils.ml": utils, "src/a.ml": "let y = Utils.Inner.go 1\n" }, ["src/utils.ml Inner", "src/utils.ml Inner.go"]],
    ["Reason, in a file named in lower case", { "src/utils.re": "let trimIt = (s) => s;\n", "src/a.re": "let y = Utils.trimIt(\" x\");\n" }, ["src/utils.re Utils.trimIt"]],
    ["a signature is no second definition, and no user, of what its module defines", { "src/utils.ml": utils, "src/utils.mli": "type settings = { a : int }\nval trim_it : string -> string\n" }, []],
    ["a type both files write is the module's", { "src/utils.mli": "type settings = { a : int }\n", "src/utils.ml": utils, "src/a.ml": "let f (x : Utils.settings) = Utils.trim_it x\n" }, ["src/utils.ml Utils.settings", "src/utils.ml Utils.trim_it"]],
    ["a type the file only takes in, beside one of its name inside", { "src/memo.ml": "include Base\nmodule Lazy = struct\n  type t = int\nend\n", "src/a.ml": "let f (x : Memo.t) = x\n" }, ["src/memo.ml Memo.t"]],
    ["a signature with no module beside it", { "src/kinds.mli": "type settings = { a : int }\n", "src/a.ml": "let f (x : Kinds.settings) = x\n" }, ["src/kinds.mli Kinds.settings"]],
    ["the library's module of a name the file holds inside", { "src/utils.ml": "module Map = struct\n  let find_it x = x\nend\n", "src/a.ml": "let y = Map.find_it 1\n" }, []],
    ["its own function, after one of that name inside it", { "src/path.ml": path, "src/a.ml": "let f x = Path.to_abs x\n" }, ["src/path.ml Path.to_abs"]],
    ["the same, opened", { "src/path.ml": path, "src/a.ml": "open Path\nlet f x = to_abs x\n" }, ["src/path.ml to_abs"]],
    ["a module inside it, under a name of its own", { "src/utils.ml": utils, "src/a.ml": "module Inner = Utils.Inner\nlet y = Inner.go 1\n" }, ["src/utils.ml Inner", "src/utils.ml Inner.go"]],
  ]);
});

test("a name written bare is a module's only where the file opens it", () => {
  const cache = { "lib/cache.ex": "defmodule App.Cache do\n  def list(x), do: x\nend\n" };
  const elixir = (line) => ({ ...cache, "lib/a.ex": `defmodule App.A do\n  ${line}\n  def run(x), do: list(x)\nend\n` });
  const text = { "src/My/App/Text.hs": "module My.App.Text where\n\nfilter :: Int\nfilter = 1\n" };
  const haskell = (lines) => ({ ...text, "app/A.hs": `module A where\n\n${lines}\n\ngo = filter 1\n` });
  const utils = { "src/app/utils.clj": "(ns app.utils)\n(defn trim-it [x] x)\n(defrecord Token [a])\n" };
  const clojure = (line) => ({ ...utils, "src/app/a.clj": `(ns app.a ${line})\n(trim-it 1)\n` });
  const [module, both] = [["lib/cache.ex App.Cache"], ["lib/cache.ex App.Cache", "lib/cache.ex list"]];
  const [haskellModule, haskellBoth] = [["src/My/App/Text.hs My.App.Text"], ["src/My/App/Text.hs My.App.Text", "src/My/App/Text.hs filter"]];
  const clojureModule = ["src/app/utils.clj app.utils"];
  eachReaches([
    ["Elixir's alias", elixir("alias App.Cache"), module],
    ["Elixir's import", elixir("import App.Cache"), both],
    ["Haskell's import", haskell("import My.App.Text"), haskellBoth],
    ["a qualified one", haskell("import qualified My.App.Text as T"), haskellModule],
    ["a qualified one beside a plain one", haskell("import qualified My.App.Text as T\nimport My.App.Text (filter)"), haskellBoth],
    ["Clojure's :as", clojure("(:require [app.utils :as u])"), clojureModule],
    ["Clojure's :refer", clojure("(:require [app.utils :as u :refer [trim-it]])"), [...clojureModule, "src/app/utils.clj utils.trim-it"]],
    ["one that brings in another name", clojure("(:require [app.utils :refer [other-it]])"), clojureModule],
    ["one that brings in all", clojure("(:require [app.utils :refer :all])"), [...clojureModule, "src/app/utils.clj trim-it"]],
    ["Clojure's :use", clojure("(:use app.utils)"), [...clojureModule, "src/app/utils.clj trim-it"]],
    ["one of some names alone", clojure("(:use [app.utils :only [trim-it]])"), [...clojureModule, "src/app/utils.clj utils.trim-it"]],
    ["a type of a namespace with a dash, as Java spells it", { "src/app/node_types.clj": "(ns app.node-types)\n(defrecord Token [a])\n", "src/app/a.clj": "(ns app.a (:import [app.node_types Token]))\n(Token. 1)\n" }, ["src/app/node_types.clj Token"]],
    ["a type Clojure imports", { ...utils, "src/app/a.clj": "(ns app.a (:import [app.utils Token]))\n(Token. 1)\n" }, ["src/app/utils.clj Token", "src/app/utils.clj app.utils"]],
    ["OCaml, called through the module", { "src/tbl.ml": "let add x = x\nlet remove x = x\n", "src/a.ml": "let f remove = Tbl.add (remove 1)\n" }, ["src/tbl.ml Tbl.add"]],
    ["OCaml, opened for one expression", { "src/tbl.ml": "let add x = x\nlet remove x = x\n", "src/a.ml": "let f x = Tbl.(remove x)\n" }, ["src/tbl.ml remove"]],
    ["Lua, where each file calls its own table M", { "lua/log.lua": "local M = {}\nfunction M.error(m) end\nreturn M\n", "lua/a.lua": "local M = {}\nfunction M.setup(o)\n  error(\"no\")\nend\nreturn M\n" }, []],
  ]);
});

test("a language's own library is nobody's here, though a file has its name", () => {
  const table = { "tools/table.lua": "local M = {}\nfunction M.concat(a, b) end\nreturn M\n" };
  const frame = { "src/frame.jl": "Base.isempty(f::Frame) = true\n" };
  eachReaches([
    ["Lua's table", { ...table, "src/a.lua": "local s = table.concat(t, \",\")\n" }, []],
    ["the same under a short name", { ...table, "src/a.lua": "local concat = table.concat\nconcat(t, \",\")\n" }, []],
    ["the file, taken in under that name", { ...table, "src/a.lua": "local table = require(\"app.tools.table\")\ntable.concat(t, u)\n" }, ["tools/table.lua concat"]],
    ["the file's function, taken in alone", { ...table, "src/a.lua": "local join = require \"app.tools.table\".concat\njoin(t, u)\n" }, ["tools/table.lua concat"]],
    ["a method more for a function of Julia's Base", { ...frame, "src/show.jl": "Base.show(io::IO, x) = isempty(x.parts)\n" }, []],
    ["which leaves the name nobody's, whoever else defines it", { ...frame, "src/list.jl": "function isempty(l)\n  true\nend\n", "src/a.jl": "f(x) = isempty(x)\n" }, []],
    ["Haskell's", { "src/App/ByteString/Lazy.hs": "module Data.App.ByteString.Lazy where\n\nreadIt :: Int\nreadIt = 1\n", "app/A.hs": "module A where\n\nimport qualified Data.ByteString.Lazy as L\n\ngo = L.readFile 1\n" }, []],
    ["a type of Haskell's", { "src/App/Map.hs": "module App.Map where\n\ndata Map = Map Int\n", "app/A.hs": "module A where\n\nimport qualified Data.Map as M\n\ngo :: M.Map Int Int\ngo = 1\n" }, []],
    ["a stub of Clojure's", { "corpus/core.clj": "(ns clojure.core)\n(defn get [x] x)\n", "src/a.clj": "(ns app.a (:require [clojure.core :as c]))\n(c/get 1)\n" }, []],
  ]);
});

test("a header says who defines a name and calls nothing, and a constructor is its class's", () => {
  const widget = { "lib/widget.h": "class Widget {\n public:\n  Widget(int a);\n};\n", "lib/widget.cc": "#include \"widget.h\"\nWidget::Widget(int a) {}\n" };
  eachReaches([
    ["a class whose constructor another file writes", { ...widget, "src/a.cc": "void f() {\n  Widget w(1);\n}\n" }, ["lib/widget.h Widget"]],
    ["a prototype", { "src/util.c": "int trim_name(char *s) { return 0; }\n", "src/util.h": "int trim_name(char *s);\n" }, []],
    ["an inline body in a header still calls another header", { "src/clamp.h": "static inline int clamp_it(int a) { return a; }\n", "src/b.h": "static inline int twice(int a) { return clamp_it(a); }\n" }, ["src/clamp.h clamp_it"]],
    ["a PL/SQL package's specification", { "db/emp.pkb": "CREATE OR REPLACE PACKAGE BODY emp AS\n  FUNCTION get_salary(id NUMBER) RETURN NUMBER IS\n  BEGIN\n    RETURN 1;\n  END;\nEND emp;\n/\n", "db/emp.pks": "CREATE OR REPLACE PACKAGE emp AS\n  FUNCTION get_salary(id NUMBER) RETURN NUMBER;\nEND emp;\n/\n" }, []],
    ["a static of a C++ header is written to be reached", { "src/clamp.hpp": "static int clamp_it(int a) { return a; }\n", "src/a.cc": "int f() { return clamp_it(1); }\n" }, ["src/clamp.hpp clamp_it"]],
  ]);
});

test("a stub in a test stands for a library's name in the tests alone, and one inside a case in that case alone", () => {
  const stub = { "tests/stub.c": "int sqlite3_open(int a) { return a; }\n" };
  eachReaches([
    ["a source file means the library", { ...stub, "src/db.c": "int f(void) { return sqlite3_open(0); }\n" }, []],
    ["another test means the stub", { ...stub, "tests/a.c": "int main(void) { return sqlite3_open(0); }\n" }, ["tests/stub.c sqlite3_open"]],
    ["a script that writes a test module's whole name", { "t/Util.pm": "package Util;\nsub run_it { 1 }\n1;\n", "dev/a.pl": "use Util;\n1;\n" }, ["t/Util.pm Util"]],
    ["GoogleTest's own class leaves the source's its name", { "src/cmp.h": "class Cmp {\n};\n", "src/list_test.cc": "#include <gtest/gtest.h>\nclass Cmp {\n};\nTEST(A, B) {}\n", "src/m.cc": "void f() {\n  Cmp c;\n}\n" }, ["src/cmp.h Cmp"]],
    [
      "a cmdlet replaced in one case",
      { "tests/a.Tests.ps1": "Describe 'a' {\n  It 'b' {\n    function Get-Date {\n      1\n    }\n    Get-Date\n  }\n}\nfunction Get-Fixture {\n  2\n}\n", "tests/b.Tests.ps1": "Describe 'b' {\n  It 'c' {\n    Get-Date\n    Get-Fixture\n  }\n}\n" },
      ["tests/a.Tests.ps1 Get-Fixture"],
    ],
    ["what a build ships from a package called test", { "src/main/groovy/geb/test/Manager.groovy": "package geb.test\nclass GebTestManager {\n}\n", "src/main/groovy/geb/A.groovy": "package geb\nimport geb.test.GebTestManager\nclass A {\n  GebTestManager m\n}\n" }, ["src/main/groovy/geb/test/Manager.groovy GebTestManager"]],
  ]);
});

test("a type is this repository's only in a package the file is in, imports or writes out", () => {
  const shim = { "lang/src/main/java/app/shim/Path.java": "package app.shim;\npublic class Path {\n}\n" };
  const path = "lang/src/main/java/app/shim/Path.java Path";
  const records = (files) => {
    // Java has a parser of its own, whose record holds the package.
    const out = new Map(Object.entries(files).map(([rel, source]) => record(rel, language(rel), source)));
    for (const [rel, source] of Object.entries(shim)) out.set(rel, { rel, lang: "java", ok: true, facets: { namespace: /package (\S+);/.exec(source)[1], symbols: [["Path", "class", 2, null, null, null]] } });
    return out;
  };
  for (const [says, source, expected] of [
    ["the JDK's, imported", "package app\nimport java.nio.file.Path\nclass A {\n  Path at\n}\n", []],
    ["one nothing imports", "package app\nclass A {\n  Path at\n}\n", []],
    ["its own package", "package app.shim\nclass A {\n  Path at\n}\n", [path]],
    ["an import that spells it", "package app\nimport app.shim.Path\nclass A {\n  Path at\n}\n", [path]],
    ["an import of all of it", "package app\nimport app.shim.*\nclass A {\n  Path at\n}\n", [path]],
    ["one written out", "package app\nclass A {\n  app.shim.Path at\n}\n", [path]],
    ["the JDK's, written out", "package app\nclass A {\n  java.nio.file.Path at\n}\n", []],
  ]) {
    const held = records({ "src/main/groovy/app/A.groovy": source });
    const found = reachedFrom("src/main/groovy/app/A.groovy", held.get("src/main/groovy/app/A.groovy"), new Set(held.keys()), held);
    assert.deepEqual(found.flatMap((r) => r.names.map((n) => `${r.file} ${n}`)), expected, says);
  }
  eachReaches([
    [
      "two of a name are told apart by the package an import spells, one called spec among them",
      { "src/main/groovy/app/schema/Scope.groovy": "package app.schema\nclass Scope {\n}\n", "src/main/groovy/app/spec/Scope.groovy": "package app.spec\nclass Scope {\n}\n", "src/main/groovy/app/A.groovy": "package app\nimport app.spec.Scope\nclass A {\n  Scope s\n}\n" },
      ["src/main/groovy/app/spec/Scope.groovy Scope"],
    ],
    ["Scala, with its package over two lines", { "src/main/scala/a/b/C.scala": "package a\npackage b\nclass Queue {\n}\n", "src/main/scala/a/b/D.scala": "package a.b\nclass D {\n  val q = new Queue(1)\n}\n" }, ["src/main/scala/a/b/C.scala Queue"]],
  ]);
});

test("a module is told from another that ends alike by the name the file writes", () => {
  const elixir = (name, body) => `defmodule ${name} do\n${body}end\n`;
  const text = { "src/My/App/Text.hs": "module My.App.Text where\n\ntrimIt :: Int\ntrimIt = 1\n", "src/Data/Mine.hs": "module Data.Mine where\n\nmine :: Int\nmine = 1\n" };
  eachReaches([
    ["the module around it is not called", { "lib/ecto.ex": elixir("Ecto", ""), "lib/a.ex": elixir("App.A", "  alias Ecto.Query\n  def run(x), do: Query.from(x)\n") }, []],
    ["the longer of two", { "lib/app.pm": "package App;\nsub run { 1 }\n1;\n", "lib/App/Headers.pm": "package App::Headers;\nsub parse_it { 1 }\n1;\n", "lib/a.pm": "package Other;\nuse App::Headers;\nsub go { App::Headers->new }\n1;\n" }, ["lib/App/Headers.pm App::Headers"]],
    ["two that end alike", { "lib/a.ex": elixir("App.A.Config", "  def load(x), do: x\n"), "lib/b.ex": elixir("App.B.Config", "  def load(x), do: x\n"), "lib/u.ex": elixir("App.U", "  def run(x), do: App.A.Config.load(x)\n") }, ["lib/a.ex App.A.Config", "lib/a.ex Config.load"]],
    ["one named in five parts", { "lib/a.ex": elixir("App.One.Two.Three.Four", "  def load(x), do: x\n"), "lib/u.ex": elixir("App.U", "  alias App.One.Two.Three.Four\n  def run(x), do: x\n") }, ["lib/a.ex App.One.Two.Three.Four"]],
    ["a library's module of the same last part", { ...text, "app/A.hs": "module A where\n\nimport qualified Data.Text as T\n\ngo :: T.Text -> T.Text\ngo x = x\n" }, []],
    ["a library's two last parts", { "src/Data/Mine/ByteString/Lazy.hs": "module Data.Mine.ByteString.Lazy where\n\nreadIt :: Int\nreadIt = 1\n", "app/A.hs": "module A where\n\nimport Data.ByteString.Lazy\n\ngo :: Int\ngo = 1\n" }, []],
    ["one whose whole name another's ends in", { "src/macros/app/models.clj": "(ns macros.app.models)\n", "src/app/models.clj": "(ns app.models)\n", "src/a.clj": "(ns app.a (:require [app.models :as m]))\n" }, ["src/app/models.clj app.models"]],
    ["one imported beside a short name for something else", { "src/Text/App/Lua.hs": "module Text.App.Lua where\n\ngoIt :: Int\ngoIt = 1\n", "app/A.hs": "module A where\n\nimport qualified Data.Text as Text\nimport Text.App.Lua (goIt)\n" }, ["src/Text/App/Lua.hs Text.App.Lua", "src/Text/App/Lua.hs goIt"]],
    ["Elixir's own Supervisor", { "lib/app/repo/supervisor.ex": elixir("App.Repo.Supervisor", "  def start_link(x), do: x\n"), "lib/a.ex": elixir("App.A", "  def run(x), do: Supervisor.start_link(x)\n") }, []],
    ["the one an alias spells", { "lib/app/repo/supervisor.ex": elixir("App.Repo.Supervisor", "  def start_link(x), do: x\n"), "lib/a.ex": elixir("App.A", "  alias App.Repo.Supervisor\n  def run(x), do: Supervisor.start_link(x)\n") }, ["lib/app/repo/supervisor.ex App.Repo.Supervisor", "lib/app/repo/supervisor.ex Supervisor.start_link"]],
    ["clojure.test's deftest", { "hooks/clojure/test.clj": "(ns hooks.clojure.test)\n(defn deftest [x] x)\n", "src/a.clj": "(ns app.a (:require [clojure.test :refer [deftest]]))\n(deftest one)\n" }, []],
    ["a type named as its module is, and another module of that name", { "src/App/Writers/Org.hs": "module App.Writers.Org where\n\ndata Org = Org Int\n", "src/App/Readers/Org/Meta.hs": "module App.Readers.Org.Meta where\n\nmetaIt :: Int\nmetaIt = 1\n", "src/App/B.hs": "module App.B where\n\nimport App.Readers.Org.Meta\n\ngo :: Int\ngo = 1\n" }, ["src/App/Readers/Org/Meta.hs App.Readers.Org.Meta"]],
    ["a base named in quotes, of one part", { "lib/Mojolicious.pm": "package Mojolicious;\nsub handler { 1 }\n1;\n", "t/a.pl": "use Mojo::Base 'Mojolicious';\nsay 'Mojolicious';\n" }, ["lib/Mojolicious.pm Mojolicious"]],
    ["the same word in a string", { "lib/Mojolicious.pm": "package Mojolicious;\nsub handler { 1 }\n1;\n", "t/a.pl": "print 'Mojolicious';\n" }, []],
    ["a module's name given to a setting", { "lib/App/Poll.pm": "package App::Poll;\nsub run { 1 }\n1;\n", "t/a.pl": "BEGIN { $ENV{APP_LOOP} = 'App::Poll' }\n" }, []],
    ["the same name handed to a call", { "lib/App/Poll.pm": "package App::Poll;\nsub run { 1 }\n1;\n", "t/a.pl": "load_class('App::Poll');\n" }, ["lib/App/Poll.pm App::Poll"]],
  ]);
});

test("what a type or a namespace holds is reached where that is named or open, and by the definition nothing holds first", () => {
  const nested = "struct Outer {\n  struct Result {\n  }\n}\n";
  const util = { "src/util.h": "namespace util {\nint parse_it(int a) { return a; }\n}\n" };
  const deep = "namespace util::inner {\nstruct Result {\n  int a;\n};\nint parse_it(int a) { return a; }\n}\n";
  eachReaches([
    ["through its owner", { "src/queue.swift": "enum Queue {\n  static func make() -> Int { 1 }\n}\n", "src/a.swift": "func f() { Queue.make() }\n" }, ["src/queue.swift Queue", "src/queue.swift Queue.make"]],
    ["a method called bare", { "src/queue.swift": "enum Queue {\n  static func makeIt() -> Int { 1 }\n}\n", "src/a.swift": "func f(q: Queue) { makeIt() }\n" }, ["src/queue.swift Queue"]],
    ["Swift's own Result", { "src/outer.swift": nested, "src/a.swift": "func f() -> Result { Result() }\n" }, []],
    ["one at the top after one inside", { "src/outer.swift": `${nested}struct Result {\n}\n`, "src/a.swift": "func f() -> Result { Result() }\n" }, ["src/outer.swift Result"]],
    ["one at the top ahead of one inside", { "src/outer.swift": `struct Result {\n}\n${nested}`, "src/a.swift": "func f() -> Result { Result() }\n" }, ["src/outer.swift Result"]],
    ["its own type's, after another's in its file", { "src/Cache.swift": "extension Key {\n  static func make() -> Int { 1 }\n}\nclass Cache {\n  static func make() -> Int { 1 }\n}\n", "src/a.swift": "func f() { Cache.make() }\n" }, ["src/Cache.swift Cache", "src/Cache.swift Cache.make"]],
    ["one kept to its file", { "src/p.swift": "private struct Payload {\n}\n", "src/a.swift": "func f(p: Payload) {}\n" }, []],
    ["a type under a name from the file", { "src/offsets.zig": "pub const Position = struct {};\n", "src/a.zig": "fn f(a: offsets.Position) void {}\n" }, ["src/offsets.zig Position"]],
    ["a namespace opened by using it", { ...util, "src/a.cc": "using namespace util;\nint f() { return parse_it(1); }\n" }, ["src/util.h parse_it", "src/util.h util"]],
    ["a namespace nothing opens", { ...util, "src/a.cc": "int f() { return parse_it(1); }\n" }, []],
    ["the caller's own namespace, over two files", { "src/a.h": "namespace util {\nint twice(int a);\n}\n", "src/util.h": util["src/util.h"], "src/b.cc": "namespace util {\nint f() { return parse_it(1); }\n}\n" }, ["src/util.h parse_it"]],
    ["the same from a definition written outside it", { ...util, "src/b.cc": "int util::twice(int a) { return parse_it(a); }\n" }, ["src/util.h parse_it"]],
    ["the same from a namespace that defines nothing", { ...util, "src/b.cc": "namespace util {\nstatic const int two = parse_it(2);\n}\n" }, ["src/util.h parse_it"]],
    ["a namespace of two names, from a definition written outside it", { "src/deep.h": deep, "src/b.cc": "int util::inner::twice(int a) { return parse_it(a); }\n" }, ["src/deep.h parse_it"]],
    ["the same from one that defines nothing", { "src/deep.h": deep, "src/b.cc": "namespace util::inner {\nstatic const int two = parse_it(2);\n}\n" }, ["src/deep.h parse_it"]],
    ["a type of it, written out", { "src/deep.h": deep, "src/a.cc": "void f() {\n  util::inner::Result r;\n}\n" }, ["src/deep.h Result"]],
    ["the class a file's own constructor is written outside of", { "src/bitmap.h": "class Bitmap {\n};\n", "src/bitmap.cc": "Bitmap::Bitmap(int a) {\n}\n" }, ["src/bitmap.h Bitmap"]],
    ["a package object, from its package", { "src/main/scala/a/text/package.scala": "package a\npackage object text {\n  type Label = Int\n}\n", "src/main/scala/a/text/B.scala": "package a.text\nclass B {\n  val q: Label = 1\n}\n" }, ["src/main/scala/a/text/package.scala Label"]],
    ["one of two inner types of a name", { "src/a.swift": "enum HTTP {\n  struct Fields {\n  }\n}\n", "src/b.swift": "enum FTP {\n  struct Fields {\n  }\n}\n", "src/c.swift": "let host = HTTP.Fields.Host\n" }, ["src/a.swift Fields"]],
    ["Erlang's import", { "src/util.erl": "-module(util).\n-export([trim_it/1]).\ntrim_it(X) -> X.\n", "src/a.erl": "-module(a).\n-import(util, [trim_it/1]).\nf(X) -> trim_it(X).\n" }, ["src/util.erl trim_it", "src/util.erl util"]],
    ["C++'s own library", { "src/buf.h": "class Buffer {\n};\n", "src/buf.cc": "void Buffer::swap(Buffer& o) {}\n", "src/a.cc": "void f() {\n  Buffer x;\n  std::swap(a, b);\n}\n" }, ["src/buf.h Buffer"]],
    ["another library's class", { "src/regex.h": "class Regex {\n};\n", "src/regex.cc": "bool Regex::FullMatch(int a) { return true; }\n", "src/a.cc": "void f(Regex r) {\n  Vendor::FullMatch(1);\n}\n" }, ["src/regex.h Regex"]],
    ["a package most of whose names are nobody's here", { "src/testing.zig": "pub fn expectIt(a: u8) void {}\n", "src/a.zig": "const pkg = @import(\"pkg\");\nfn f() void {\n  pkg.testing.expectIt(1);\n  pkg.fmt.printIt(1);\n  pkg.mem.copyIt(1);\n  pkg.heap.allocIt(1);\n}\n" }, []],
  ]);
});

test("the area line counts a module and the type of its name apart, and prints a name as the code writes it", () => {
  const times = (n, dir, ext, source) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${dir}/a${i}.${ext}`, source.replaceAll("#", String(i))]));
  for (const [says, area, files, expected] of [
    [
      "a type its module is named after",
      ["src/App/Filter/Environment.hs"],
      {
        "src/App/Filter/Environment.hs": "module App.Filter.Environment where\n\ndata Environment = Environment Int\n",
        "src/App/Types.hs": "module App.Types (Environment) where\n\nimport App.Filter.Environment\n\ngo :: Environment\ngo = 1\n",
        ...times(4, "app", "hs", "module A# where\n\nimport App.Types\n\ngo :: Environment\ngo = 1\n"),
      },
      ["Environment 5"],
    ],
    [
      "two files' functions of one name",
      ["src/pool.lua", "src/ring.lua"],
      {
        "src/pool.lua": "local M = {}\nfunction M.init(a) end\nreturn M\n",
        "src/ring.lua": "local M = {}\nfunction M.init(a) end\nreturn M\n",
        ...times(3, "app", "lua", "local pool = require \"src.pool\"\nlocal ring = require \"src.ring\"\npool.init(1)\nring.init(1)\n"),
      },
      ["pool.init 3", "ring.init 3"],
    ],
    [
      "a function of a C++ namespace",
      ["src/clock.cc"],
      { "src/clock.cc": "namespace app {\nint TimeNow(int a) { return a; }\n}\n", ...times(3, "app", "cc", "int f#() { return app::TimeNow(1); }\n") },
      ["app::TimeNow 3"],
    ],
    [
      "a type an OCaml file holds, and one of that name in a module inside it",
      ["src/memo.ml"],
      { "src/memo.ml": "module Lazy = struct\n  type t = int\nend\ntype t = int\n", ...times(3, "app", "ml", "let f# (x : Memo.t) = x\n") },
      ["Memo.t 3"],
    ],
  ]) {
    const records = new Map(Object.entries(files).map(([rel, source]) => record(rel, language(rel), source)));
    assert.deepEqual(mostImported(new Set(area), records, new Set(records.keys())).map((row) => `${row.name} ${row.importers}`), expected, says);
  }
});

test("a type a module inside a file holds is not credited with the one the file does", () => {
  const files = { "src/memo.ml": "module Lazy = struct\n  type t = int\nend\ntype t = int\n", "src/a.ml": "let f (x : Memo.t) = x\n" };
  const records = new Map(Object.entries(files).map(([rel, source]) => record(rel, "ocaml", source)));
  const index = buildIndex([...records.keys()].map((rel) => ({ rel, lang: "ocaml" })), records, new Set(records.keys()));
  const [, , symbols] = index.files.find(([rel]) => rel === "src/memo.ml");
  assert.deepEqual(symbols.map(([name, , , container, , , importers]) => [name, container, importers]), [["Lazy", null, 0], ["t", "Lazy", 0], ["t", null, 1]]);
});

test("a name crosses only into the languages its own is built with", () => {
  eachReaches([
    ["Swift calls C", { "src/shim.c": "int shim_open(int a) { return a; }\n", "src/a.swift": "func f() { shim_open(1) }\n" }, ["src/shim.c shim_open"]],
    ["fixed Fortran and free", { "src/solve.f": "      subroutine solve_it(n)\n      end\n", "src/main.f90": "program main\n  call solve_it(3)\nend program\n" }, ["src/solve.f solve_it"]],
    ["free Fortran and fixed", { "src/solve.f90": "subroutine solve_it(n)\nend subroutine\n", "src/main.f": "      program main\n      call solve_it(3)\n      end\n" }, ["src/solve.f90 solve_it"]],
    ["a sketch calls C", { "src/led.c": "void blink_led(int n) {}\n", "src/sketch.ino": "void loop() {\n  blink_led(1);\n}\n" }, ["src/led.c blink_led"]],
    ["CUDA calls C++", { "src/k.cpp": "int clamp_it(int a) { return a; }\n", "src/k.cu": "void run_it(int a) { clamp_it(a); }\n" }, ["src/k.cpp clamp_it"]],
    ["Objective-C calls C", { "src/shim.c": "int shim_open(int a) { return a; }\n", "src/a.m": "void f(void) { shim_open(1); }\n" }, ["src/shim.c shim_open"]],
    ["Objective-C calls Swift", { "App/Badge.swift": "@objc class BadgeView: NSObject {\n}\n", "App/Home.m": "void f(void) {\n  BadgeView *b = [BadgeView new];\n}\n" }, ["App/Badge.swift BadgeView"]],
    ["SystemVerilog and Verilog", { "rtl/add.sv": "function automatic int add_it(int a);\n  return a;\nendfunction\n", "rtl/top.v": "module top;\n  assign x = add_it(1);\nendmodule\n" }, ["rtl/add.sv add_it"]],
    ["PowerShell, in any casing", { "src/Get-Foo.ps1": "function Get-Foo {\n  1\n}\n", "src/a.ps1": "$x = get-foo -Name x\n" }, ["src/Get-Foo.ps1 Get-Foo"]],
    ["VHDL, behind the library's name", { "rtl/text.vhd": "package text_util is\nend package;\n", "rtl/a.vhd": "library work;\nuse work.text_util.all;\n" }, ["rtl/text.vhd text_util"]],
    ["VHDL, an entity in its place", { "rtl/fifo.vhd": "entity fifo is\nend entity;\n", "rtl/a.vhd": "architecture rtl of top is\nbegin\n  u0 : entity work.fifo port map (a => b);\nend architecture;\n" }, ["rtl/fifo.vhd fifo"]],
    ["a sketch calls C++", { "src/led.cpp": "void blink_led(int n) {}\n", "src/sketch.ino": "void loop() {\n  blink_led(1);\n}\n" }, ["src/led.cpp blink_led"]],
    ["CUDA calls a C header, and C++ calls CUDA", { "src/k.h": "inline int clamp_it(int a) { return a; }\n", "src/k.cu": "void run_it(int a) { clamp_it(a); }\n" }, ["src/k.h clamp_it"]],
    ["C++ calls CUDA", { "src/k.cu": "void run_it(int a) { }\n", "src/m.cpp": "int main() { run_it(1); }\n" }, ["src/k.cu run_it"]],
    ["Verilog and SystemVerilog", { "rtl/add.v": "function [7:0] add_it;\n  input a;\nendfunction\n", "rtl/top.sv": "module top;\n  assign x = add_it(1);\nendmodule\n" }, ["rtl/add.v add_it"]],
    ["Lua calls Teal", { "src/app/text.tl": "local record text\nend\nfunction text.trim_it(s: string): string\n  return s\nend\nreturn text\n", "src/a.lua": "local text = require(\"app.text\")\ntext.trim_it(1)\n" }, ["src/app/text.tl text.trim_it"]],
    ["YueScript calls MoonScript", { "src/app/text.moon": "trim_it = (s) -> s\n{ :trim_it }\n", "src/a.yue": "import \"app.text\"\ntext.trim_it 1\n" }, ["src/app/text.moon trim_it"]],
    ["Lua does not call shell", { "src/log.sh": "log_info() { :; }\n", "src/a.lua": "log_info(1)\n" }, []],
    ["a type C and C++ both define is neither's", { "src/a.c": "struct Item {\n  int a;\n};\n", "src/b.cpp": "struct Item {\n  int a;\n};\n", "src/c.cpp": "void f() {\n  Item i;\n}\n" }, []],
  ]);
});

test("a Scala import says whose a name is by the whole package it spells", () => {
  const at = (path, pack, body) => ({ [`src/${path}.scala`]: `${pack === "" ? "" : `package ${pack}\n`}${body}\n` });
  const seq = at("scopt/Seq", "scopt", "trait Seq[A]");
  const results = at("play/api/mvc/Results", "play.api.mvc", "trait Results {\n}");
  const user = (pack, line, use = "") => at("user/A", pack, `${line}\nclass A {\n  ${use}\n}`);
  eachReaches([
    ["another library's, taken under a new name", { ...seq, ...user("scopt", "import scala.collection.{ Seq => CSeq }", "def f(a: CSeq[Int]) = a") }, []],
    ["a sibling package's of one name", { ...results, ...user("play.api.mvc", "import play.mvc.Results", "def f(a: Results) = a") }, []],
    ["the package's own", { ...results, ...user("user", "import play.api.mvc.Results", "def f(a: Results) = a") }, ["src/play/api/mvc/Results.scala Results"]],
    ["the one of two an import spells", { ...results, ...at("play/mvc/Results", "play.mvc", "trait Results {\n}"), ...user("user", "import play.api.mvc.Results", "def f(a: Results) = a") }, ["src/play/api/mvc/Results.scala Results"]],
    ["one written from a package the file is in", { ...at("cats/arbitrary", "cats.tests", "object arbitrary {\n  def forList = 1\n}"), ...user("cats.tests", "import arbitrary.forList", "def f = forList(1)") }, ["src/cats/arbitrary.scala arbitrary.forList"]],
    ["one written from the top", { ...results, ...user("user", "import _root_.play.api.mvc.Results", "def f(a: Results) = a") }, ["src/play/api/mvc/Results.scala Results"]],
    ["the package's own, beside a wildcard under its name", { ...results, ...user("play.api.mvc", "import other.Results.*", "def f(a: Results) = a") }, ["src/play/api/mvc/Results.scala Results"]],
    ["one held by a package object", { ...at("app/text/package", "app", "package object text {\n  def trimIt(s: String) = s\n}"), ...user("user", "import app.text.trimIt", "def f = trimIt(1)") }, ["src/app/text/package.scala text.trimIt"]],
    ["one a package object's wildcard brings in", { ...at("app/text/package", "app", "package object text {\n  class Trimmed\n}"), ...user("user", "import app.text.*", "def f(a: Trimmed) = a") }, ["src/app/text/package.scala Trimmed", "src/app/text/package.scala text"]],
    ["one a package object holds, written from the package it is in", { ...at("app/text/package", "app", "package object text {\n  object trimmed {\n  }\n}"), ...user("app", "import text.trimmed.*", "def f = 1") }, ["src/app/text/package.scala trimmed"]],
    ["a package written from one the file is in", { ...at("app/data/core/Item", "app.data.core", "class Item {\n}"), ...user("app", "import data.core.Item", "def f(a: Item) = a") }, ["src/app/data/core/Item.scala Item"]],
    ["a stub in no package", { ...at("stub", "", "class LoggerContext {\n}"), ...user("sbt", "import sbt.util.LoggerContext", "def f(a: LoggerContext) = a") }, []],
    ["the same stub, with nothing imported", { ...at("stub", "", "class LoggerContext {\n}"), ...user("app", "", "def f(a: LoggerContext) = a") }, []],
    ["the same stub, from no package", { ...at("stub", "", "class LoggerContext {\n}"), ...user("", "", "def f(a: LoggerContext) = a") }, ["src/stub.scala LoggerContext"]],
  ]);
});

test("a name another library is asked for by, or that is no call, is not the one this repository has", () => {
  const errors = "package body Errs is\n   procedure Program_Error (Message : String) is\n   begin\n      null;\n   end Program_Error;\nend Errs;\n";
  const ada = (lines) => ({ "src/errs.adb": errors, "src/a.adb": `with Errs; use Errs;\nprocedure A is\nbegin\n${lines}\nend A;\n` });
  const stat = { "src/files.c": "int stat(const char *p) { return 0; }\nstruct pane { int a; };\n" };
  const config = { "scripts/gen.d": "struct Config\n{\n    int a;\n}\n" };
  const shop = { "src/shop/cart.clj": "(ns shop.cart)\n(defn add [x] x)\n", "src/shop.clj": "(ns shop)\n(defn cart [] 1)\n" };
  eachReaches([
    ["Ada raises an exception", ada("   raise Program_Error with \"no\";"), []],
    ["and handles one", ada("   null;\nexception\n   when Storage_Error | Program_Error =>\n      null;"), []],
    ["and calls a procedure", ada("   Program_Error (\"no\");"), ["src/errs.adb Program_Error"]],
    ["C's struct of a function's name", { ...stat, "src/a.c": "int f(struct stat *r) { return 1; }\n" }, []],
    ["C's struct of its own", { ...stat, "src/a.c": "int f(struct pane *r) { return stat(1); }\n" }, ["src/files.c pane", "src/files.c stat"]],
    ["D's import of one name of a library's module", { ...config, "src/a.d": "import std.process : Config, spawnProcess;\nvoid f(Config c) {}\n" }, []],
    ["the same name with nothing said", { ...config, "src/a.d": "void f(Config c) {}\n" }, ["scripts/gen.d Config"]],
    ["what Python knows in every file", { "tests/errors.pyx": "class ValueError(Exception):\n    pass\nclass TooFar(Exception):\n    pass\n", "tests/a.pyx": "def f():\n    raise ValueError(1)\ndef g():\n    raise TooFar(1)\n" }, ["tests/errors.pyx TooFar"]],
    ["a var of Clojure's beside a namespace that reads the same", { ...shop, "src/a.clj": "(ns a (:require [shop]))\n(defn f [] (shop/cart))\n" }, ["src/shop.clj shop", "src/shop.clj shop.cart"]],
    ["Haskell's short name of two parts", { "src/App/Text.hs": "module App.Text where\n\ntrimIt :: Int\ntrimIt = 1\n", "src/B.hs": "module B where\n\nimport qualified App.Text as My.Text\n\ngo = My.Text.trimIt 1\n" }, ["src/App/Text.hs App.Text", "src/App/Text.hs Text.trimIt"]],
    ["what a fish completion asks, in no quotes", { "functions/helper_ready.fish": "function helper_ready\n  true\nend\n", "completions/x.fish": "complete -c x -n helper_ready -a go\n" }, ["functions/helper_ready.fish helper_ready"]],
    ["what a fish completion asks", { "functions/helper_ready.fish": "function helper_ready\n  true\nend\n", "completions/x.fish": "complete -c x -n 'not helper_ready; and true' -a go\n" }, ["functions/helper_ready.fish helper_ready"]],
  ]);
});

test("a name a file gives a meaning of its own is not another file's", () => {
  const user = { "Sources/App/routes.swift": "struct User {\n}\nfunc configure(_ app: Int) {\n}\n" };
  const swift = (source) => ({ ...user, "Tests/AppTests/a.swift": `${source}\n` });
  eachReaches([
    ["a class inside a function", swift("func testIt() {\n  struct User {\n  }\n  let a = User()\n}"), []],
    ["the other file's, outside the function that has one", swift("func testIt() {\n  struct User {\n  }\n  let a = User()\n}\nfunc testMore() {\n  let a = User()\n}"), ["Sources/App/routes.swift User"]],
    ["another name for one, inside a function", swift("func testIt() {\n  typealias User = Void\n}\nfunc testMore() -> User {\n}"), ["Sources/App/routes.swift User"]],
    ["a type a protocol leaves open", swift("protocol Held {\n  associatedtype User\n  func get() -> User\n}"), []],
    ["a parameter that is a closure", swift("func run(\n  _ path: String,\n  configure: @Sendable (Int) async throws -> Void\n) {\n  configure(1)\n}"), []],
    ["the function, called beside a parameter that is none", swift("func run(app: Int) {\n  configure(app)\n}"), ["Sources/App/routes.swift configure"]],
    ["a type both files declare, reached through", { "src/a.dart": "class Shape {\n  static int make() => 1;\n}\n", "test/b_test.dart": "class Shape {\n}\nfinal a = Shape.build();\n" }, []],
    ["a class in a D unittest", { "src/a.d": "struct Holder\n{\n    int a;\n}\n", "src/b.d": "unittest\n{\n    struct Holder\n    {\n        int b;\n    }\n    auto a = Holder(1);\n}\n" }, []],
  ]);
});

test("a value of Lua's named as a file is that file's only where the file is taken in or alone defines the name", () => {
  const span = { "kong/zipkin/span.lua": "local M = {}\nlocal methods = {}\nfunction methods:finish(t) end\nfunction methods:each_tag(t) end\nreturn M\n" };
  const files = { ...span, "kong/pdk/tracing.lua": "local M = {}\nlocal meta = {}\nfunction meta:finish(t) end\nreturn M\n" };
  eachReaches([
    ["two files' name", { ...files, "kong/init.lua": "local span = make()\nspan:finish(1)\n" }, []],
    ["one file's name", { ...files, "kong/init.lua": "local span = make()\nspan:each_tag(1)\n" }, ["kong/zipkin/span.lua each_tag"]],
    ["the file taken in", { ...files, "kong/init.lua": "local span = require(\"kong.zipkin.span\")\nspan:finish(1)\n" }, ["kong/zipkin/span.lua finish"]],
    ["the file taken in by a helper that spells its path", { ...files, "kong/init.lua": "local span = reload_module(\"kong.zipkin.span\")\nspan:finish(1)\n" }, ["kong/zipkin/span.lua finish"]],
  ]);
});

test("a name written bare is another file's only where the file that defines it is taken in, in the languages that say so", () => {
  const paths = { "src/app/paths.nim": "proc writeFile*(p: Path, s: string) = discard\nproc relPath*(p: Path): Path = p\n" };
  const nim = (takes, more = {}) => ({ ...paths, ...more, "src/app/use.nim": `${takes}\nproc run() =\n  writeFile(a, "x")\n` });
  const hit = ["src/app/paths.nim writeFile"];
  const save = { "game/save.gd": "class_name Save\nextends Node\nfunc load(slot):\n\tpass\nfunc keep(slot):\n\tpass\n" };
  const list = { "spork/generators.janet": "(defn map [f xs] xs)\n" };
  const util = { "scripts/util.nu": "export def append [x] { $x }\n" };
  const schemer = { "tests/schemer.rkt": "#lang racket\n(define (first l) (car l))\n", "lib/base.rkt": "#lang racket\n(define (second l) (cadr l))\n", "lib/main.rkt": "#lang racket\n(require \"base.rkt\")\n" };
  eachReaches([
    ["Nim's own beside a file with one", nim("import std/os"), []],
    ["the file, imported", nim("import ./paths"), hit],
    ["imported from the top of the tree, in a list", nim("import std/[os, strutils], app/[paths, tools]"), hit],
    ["imported over several lines", nim("import\n  std/os,\n  paths"), hit],
    ["one name of it", nim("from paths import writeFile"), hit],
    ["handed on by a file that is imported", nim("import tools", { "src/app/tools.nim": "import paths\nexport paths\n" }), hit],
    ["taken in there and not handed on", nim("import tools", { "src/app/tools.nim": "import paths\n" }), []],
    ["Nim's own module of the name of one kept elsewhere", { "src/app/compat/os.nim": paths["src/app/paths.nim"], "src/app/use.nim": "import os\nproc run() =\n  writeFile(a, 1)\n" }, []],
    ["the class's, whose file has its name and is kept elsewhere", { "core/Save.gd": save["game/save.gd"], "mods/Save.gd": "extends Save\nfunc go():\n\tkeep(1)\n" }, ["core/Save.gd Save", "core/Save.gd keep"]],
    ["GDScript's own load", { ...save, "game/menu.gd": "extends Control\nfunc go():\n\tload(1)\n" }, []],
    ["the class's, inherited by its name", { ...save, "game/slot.gd": "extends Save\nfunc go():\n\tkeep(1)\n" }, ["game/save.gd Save", "game/save.gd keep"]],
    ["the class's, inherited by its path", { ...save, "game/slot.gd": "extends \"res://game/save.gd\"\nfunc go():\n\tkeep(1)\n" }, ["game/save.gd keep"]],
    ["Janet's own map", { ...list, "spork/a.janet": "(import ./generators)\n(defn go [] (map inc xs))\n" }, []],
    ["a file's own names used", { ...list, "spork/a.janet": "(use ./generators)\n(defn go [] (map inc xs))\n" }, ["spork/generators.janet map"]],
    ["Nushell's own append", { ...util, "scripts/a.nu": "def go [] { $in | append (1) }\n" }, []],
    ["a file's, used whole", { ...util, "scripts/a.nu": "use util.nu *\ndef go [] { $in | append (1) }\n" }, ["scripts/util.nu append"]],
    ["Racket's own first beside a program no file takes in", { ...schemer, "lib/a.rkt": "#lang racket\n(define (go l) (first l))\n" }, []],
    ["a name of a file another takes in", { ...schemer, "lib/a.rkt": "#lang racket\n(define (go l) (second l))\n" }, ["lib/base.rkt second"]],
  ]);
});

test("the file a directory is taken in as is taken in by its own name too, and by no file that takes nothing in", () => {
  const janet = "(defn trim [s] s)\n";
  const racket = "#lang racket\n(define (third l) (caddr l))\n";
  const use = (path) => `(use ${path})\n(defn go [] (trim 1))\n`;
  const need = (form) => `#lang racket\n(require ${form})\n(define (go l) (third l))\n`;
  eachReaches([
    ["Janet's by the directory", { "lib/init.janet": janet, "test/a.janet": use("../lib") }, ["lib/init.janet trim"]],
    ["by its name", { "lib/init.janet": janet, "test/a.janet": use("../lib/init") }, ["lib/init.janet trim"]],
    ["beside it", { "lib/init.janet": janet, "lib/a.janet": use("./init") }, ["lib/init.janet trim"]],
    ["at the top, with nothing taken in", { "init.janet": janet, "src/a.janet": "(defn go [] (trim 1))\n" }, []],
    ["Racket's by the directory", { "shop/main.rkt": racket, "tests/a.rkt": need("shop") }, ["shop/main.rkt third"]],
    ["by its name", { "shop/main.rkt": racket, "shop/tests/a.rkt": need('"../main.rkt"') }, ["shop/main.rkt third"]],
    ["at the top, with nothing taken in", { "main.rkt": racket, "src/a.rkt": "#lang racket\n(define (go l) (third l))\n" }, []],
    ["a part of another file that has its name", { "shop/main.rkt": racket, "tests/a.rkt": need('(submod ".." main)') }, []],
  ]);
});

test("a name a file defines itself is its own in any case, where its language reads names so", () => {
  const net = { "src/net.fnc": "create or replace function Net_Pay(p number) return number is\nbegin\n  return p;\nend;\n" };
  const run = (own) => `create or replace procedure run_it is\n${own}begin\n  x := net_pay(1);\nend;\n`;
  eachReaches([
    ["its own", { ...net, "src/run.prc": run("  function Net_Pay(p number) return number is\n  begin\n    return p;\n  end;\n") }, []],
    ["another file's", { ...net, "src/run.prc": run("") }, ["src/net.fnc Net_Pay"]],
  ]);
});

test("finding the file a bare name was taken in from costs no more in a repository with many files of its name", () => {
  const ratio = doublingRatio((n) => {
    const records = new Map();
    const add = (rel, facets) => records.set(rel, { rel, lang: "nim", ok: true, kind: "ok", facets: { asText: "nim", testRunner: null, ...facets } });
    for (let i = 0; i < n; i++) {
      add(`pkgs/p${i}/util.nim`, { takes: "", defines: [`trim${i}`], symbols: [[`trim${i}`, "fn", 1, null, null, null]] });
      add(`pkgs/p${i}/a.nim`, { takes: "./util", words: `trim${i}` });
    }
    // A fresh map each time: what a map of records says is kept for as long as the map is.
    return () => {
      const fresh = new Map(records);
      const rels = new Set(fresh.keys());
      for (const [rel, r] of fresh) if (r.facets.words) assert.equal(reachedFrom(rel, r, rels, fresh).length, 1, rel);
    };
  }, 1000);
  assert.ok(ratio < LINEAR, `twice the files took ${ratio.toFixed(2)} times as long`);
});

test("a namespace of Lean's that a file writes into is that file's only where the path spells it", () => {
  const uses = "import Shop.Cart\nopen Option\ndef go := Option.map\nopen Shop.Cart\n";
  eachReaches([
    ["Lean's own", { "Shop/Extra.lean": "namespace Option\ndef pad (x : Nat) := x\nend Option\n", "Shop/Use.lean": uses }, []],
    ["the file's", { "Shop/Cart.lean": "namespace Shop.Cart\ndef pad (x : Nat) := x\nend Shop.Cart\n", "Shop/Use.lean": uses }, ["Shop/Cart.lean Shop.Cart"]],
  ]);
});

test("a name that only looks like another file's is no call of it", () => {
  const cases = [
    ["a prototype", ["src/log.c", "c", "void fatalx(const char *m, ...) {\n  exit(1);\n}\n"], (body) => ["compat/pty.c", "c", body], {
      "void fatalx(const char *, ...);\nvoid *open_it(int);\nint run(void) {\n  return 0;\n}\n": [],
      "void fatalx(const char *, ...);\nint run(void) {\n  fatalx(\"no\");\n  return 0;\n}\n": ["src/log.c fatalx"],
      "int run(void) {\n  if (1)\nreturn fatalx(\"no\");\n}\n": ["src/log.c fatalx"],
    }],
    ["a field of a value named as a file is", ["lib/tasks/context.ex", "elixir", "defmodule App.Tasks.Context do\n  defp web_module, do: 1\n  def build(x), do: x\nend\n"], (body) => ["lib/tasks/html.ex", "elixir", `defmodule App.Tasks.Html do\n${body}end\n`], {
      "  def run(context), do: context.web_module\n": [],
      "  alias App.Tasks.Context\n  def run(x), do: Context.build(x)\n": ["lib/tasks/context.ex App.Tasks.Context", "lib/tasks/context.ex Context.build"],
    }],
    ["a function in a struct of the file's", ["src/offsets.zig", "zig", "pub const multiple = struct {\n    pub fn toPosition(a: u8, b: u8) u8 {\n        return a + b;\n    }\n};\npub fn toLine(a: u8) u8 {\n    return a;\n}\n"], (body) => ["src/hover.zig", "zig", `const offsets = @import("offsets.zig");\n${body}`], {
      "pub fn run() u8 {\n    return offsets.toPosition(1);\n}\n": [],
      "pub fn run() u8 {\n    return offsets.multiple.toPosition(1, 2);\n}\n": ["src/offsets.zig multiple.toPosition"],
      "pub fn run() u8 {\n    return offsets.toLine(1);\n}\n": ["src/offsets.zig toLine"],
    }],
    ["a package's function with one method more", ["src/size.jl", "julia", "struct Nil end\nRandom.rand(rng, ::Nil) = 1\nmodule Shapes\nend\nShapes.area_of(x) = x\n"], (body) => ["src/run.jl", "julia", body], { "run(x) = rand(x)\n": [], "run(x) = Shapes.area_of(x)\n": ["src/size.jl Shapes", "src/size.jl Shapes.area_of"], "const S = Shapes\nrun(x) = S.area_of(x)\n": ["src/size.jl Shapes", "src/size.jl Shapes.area_of"], "run(x) = Random.Nil(x)\n": [] }],
    ["a name defined inside a function", ["src/envs.rkt", "racket", "#lang racket\n(provide recur)\n(define (recur x) x)\n"], (body) => ["src/run.rkt", "racket", `#lang racket\n(require "envs.rkt")\n${body}`], {
      "(define (go x)\n  (define recur (lambda (p) p))\n  (recur x))\n": [],
      "(define (go x)\n  (define (recur p) p)\n  (recur x))\n": [],
      "(define (go x)\n  (recur x))\n": ["src/envs.rkt recur"],
    }],
  ];
  for (const [what, held, calls, bodies] of cases) for (const [body, want] of Object.entries(bodies)) assert.deepEqual(reached([held, calls(body)], calls(body)[0]), want, `${what}: ${body}`);
});

test("a helper of an example or a benchmark is no source file's, and one under src is", () => {
  const helper = (dir) => [`${dir}/util.cpp`, "cpp", "int count_lines(int a) {\n  return a;\n}\n"];
  const calls = (rel) => [rel, "cpp", "int run() {\n  return count_lines(1);\n}\n"];
  for (const dir of ["bench", "docs/examples", "samples/App", "Demos"]) {
    assert.deepEqual(reached([helper(dir), calls("src/run.cpp")], "src/run.cpp"), [], dir);
    assert.deepEqual(reached([helper(dir), helper("src/core"), calls("src/run.cpp")], "src/run.cpp"), ["src/core/util.cpp count_lines"], `${dir} makes no second one`);
    assert.deepEqual(reached([helper(dir), ["tests/own.cpp", "cpp", helper(dir)[2]], calls("tests/run.cpp")], "tests/run.cpp"), [], `${dir} beside the tests' own`);
    assert.deepEqual(reached([helper(dir), calls(`${dir}/run.cpp`)], `${dir}/run.cpp`), [`${dir}/util.cpp count_lines`], `${dir} calls its own`);
  }
  assert.deepEqual(reached([helper("src/kit/benchmark"), calls("src/run.cpp")], "src/run.cpp"), ["src/kit/benchmark/util.cpp count_lines"]);
});
