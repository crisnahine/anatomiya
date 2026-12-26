import { test } from "node:test";
import assert from "node:assert/strict";

import { buildIndex } from "../plugins/anatomiya/lib/code-index.mjs";
import { findSymbols } from "../plugins/anatomiya/lib/find.mjs";
import { language } from "../plugins/anatomiya/lib/langs.mjs";
import { parseLexicalFile } from "../plugins/anatomiya/lib/lexical-file.mjs";

/** The index a scan of these files writes, each given as its path and its source. */
function indexOf(sources) {
  const files = Object.keys(sources).map((rel) => ({ rel, lang: language(rel) }));
  const records = new Map(files.map(({ rel, lang }) => [rel, parseLexicalFile(sources[rel], rel, lang)]));
  return buildIndex(files, records, new Set(Object.keys(sources)));
}

/** What the index says of each function of one file, by name, or `Class.name` where a class holds it. */
const docsIn = (sources, rel) =>
  indexOf(sources).files.find(([path]) => path === rel)[2].filter(([, kind]) => kind === "fn" || kind === "method").map(([name, , , container, , doc]) => [container ? `${container}.${name}` : name, doc]);

const COPY = "/* Copies up to n bytes, always ending in a zero. */\nssize_t uv__strscpy(char* d, const char* s, size_t n);\n";
const COPIED = "Copies up to n bytes, always ending in a zero.";

test("a function its header documents carries that doc, and find reaches it by the doc's words", () => {
  const sources = { "src/strscpy.h": COPY, "src/strscpy.c": "ssize_t uv__strscpy(char* d, const char* s, size_t n) {\n  return 0;\n}\n" };
  assert.deepEqual(docsIn(sources, "src/strscpy.c"), [["uv__strscpy", COPIED]]);
  assert.equal(findSymbols(indexOf(sources), ["bytes", "ending"])[0]?.name, "uv__strscpy");
});

test("a definition's own doc wins over its declaration's", () => {
  assert.deepEqual(docsIn({ "a.h": "/* What the header says. */\nint a(void);\n", "a.c": "/* What the body says. */\nint a(void) {\n  return 1;\n}\n" }, "a.c"), [["a", "What the body says."]]);
});

test("a function no other file can call takes no other file's doc, and neither does a macro", () => {
  const header = "/* Opens the one connection. */\nint start(int port);\n";
  assert.deepEqual(docsIn({ "net.h": header, "ui.c": "static int start(int port) {\n  return port;\n}\n" }, "ui.c"), [["start", null]]);
  const ready = "/* Whether the connection is open. */\nint ready(void);\n";
  assert.deepEqual(docsIn({ "net.h": ready, "off.h": `#ifdef ON\n${ready}#else\n#define ready() 0\n#endif\n` }, "off.h"), [["ready", null]]);
  assert.deepEqual(docsIn({ "net.h": ready, "net.c": "int ready() {\n  return 1;\n}\n" }, "net.c"), [["ready", "Whether the connection is open."]]);
});

test("declarations that say different things document nothing, and those that say one thing do", () => {
  const body = "int stop(int how) {\n  return how;\n}\n";
  const one = "/* Closes every open socket. */\nint stop(int how);\n";
  assert.deepEqual(docsIn({ "a.h": one, "b.h": "/* Ends the running timer. */\nint stop(int how);\n", "a.c": body }, "a.c"), [["stop", null]]);
  assert.deepEqual(docsIn({ "a.h": one, "copy/a.h": one, "a.c": body }, "a.c"), [["stop", "Closes every open socket."]]);
});

test("an overload is told by its parameters, whose names, defaults and namespace one side may leave out", () => {
  const header = "class Pool {\n public:\n  // Runs one job on this thread.\n  void run(const Job& job, int tries = 3);\n\n  // Runs every job there is.\n  void run(const Queue&);\n};\n";
  const body = "void Pool::run(const pool::Job& j, const int tries) {\n  go();\n}\nvoid Pool::run(const Queue& all) {\n  go();\n}\nvoid Pool::run(Job* one, int tries) {\n  go();\n}\n";
  assert.deepEqual(docsIn({ "pool.h": header, "pool.cc": body }, "pool.cc"), [["Pool.run", "Runs one job on this thread."], ["Pool.run", "Runs every job there is."], ["Pool.run", null]]);
});

test("a function of another type or another count of parameters is another function, though only one is documented", () => {
  const header = { "wide.h": "// Whether two wide numbers differ.\nbool differ(int128 lhs, int128 rhs);\n" };
  assert.deepEqual(docsIn({ ...header, "cord.cc": "bool differ(const Cord& x, const Cord& y) {\n  return x;\n}\n" }, "cord.cc"), [["differ", null]]);
  assert.deepEqual(docsIn({ ...header, "one.cc": "bool differ(int128 lhs) {\n  return lhs;\n}\n" }, "one.cc"), [["differ", null]]);
});

test("an Objective-C method is told by its whole selector", () => {
  const header = "@interface Cache : NSObject\n/// Stores an image under a key.\n- (void)store:(UIImage *)image forKey:(NSString *)key;\n/// Stores raw data under a key.\n- (void)store:(NSData *)data toDisk:(BOOL)disk;\n@end\n";
  const body = "@implementation Cache\n- (void)store:(UIImage *)image forKey:(NSString *)key {\n  a();\n}\n- (void)store:(NSData *)data toDisk:(BOOL)disk {\n  a();\n}\n- (void)store:(NSData *)data {\n  a();\n}\n@end\n";
  assert.deepEqual(docsIn({ "Cache.h": header, "Cache.m": body }, "Cache.m").map(([, doc]) => doc), ["Stores an image under a key.", "Stores raw data under a key.", null]);
});

test("a property with a macro after it leaves the methods under it to their class", () => {
  const header = "@interface Cache : NSObject\n/// Where it keeps them.\n@property (nonatomic) NSURL *place API_AVAILABLE(macos(10.12));\n/// Drops every image it holds.\n- (void)clear;\n@end\n";
  assert.deepEqual(docsIn({ "Cache.h": header, "Cache.m": "@implementation Cache\n- (void)clear {\n  [self drop];\n}\n@end\n" }, "Cache.m"), [["Cache.clear", "Drops every image it holds."]]);
});

test("a method takes the doc of its own class, and one whose class is in its file no other file's", () => {
  const header = "class Reader {\n  // Reads the next whole record.\n  bool next(Slice* out);\n};\n";
  const body = "bool Reader::next(Slice* out) {\n  return true;\n}\nbool Writer::next(Slice* out) {\n  return true;\n}\n";
  assert.deepEqual(docsIn({ "log.h": header, "log.cc": body }, "log.cc"), [["Reader.next", "Reads the next whole record."], ["Writer.next", null]]);
  const own = "class Reader {\n  bool next(Slice* out);\n};\nbool Reader::next(Slice* out) {\n  return true;\n}\n";
  assert.deepEqual(docsIn({ "log.h": header, "other.h": own }, "other.h"), [["Reader.next", null]]);
  const inside = "class Reader {\n  bool next(Slice* out) {\n    return true;\n  }\n};\n";
  assert.deepEqual(docsIn({ "log.h": header, "in.cc": inside }, "in.cc"), [["Reader.next", null]]);
});

test("two packages whose names end alike are two packages", () => {
  const spec = "package Releases.Diffs is\n   procedure Print (This : Diff);\n   --  Print a summary of what changed.\nend Releases.Diffs;\n";
  const body = (name) => `package body ${name} is\n   procedure Print (This : Diff) is\n   begin\n      null;\n   end Print;\nend ${name};\n`;
  const sources = { "releases-diffs.ads": spec, "releases-diffs.adb": body("Releases.Diffs"), "solutions-diffs.adb": body("Solutions.Diffs") };
  assert.deepEqual(docsIn(sources, "releases-diffs.adb"), [["Releases.Diffs.Print", "Print a summary of what changed."]]);
  assert.deepEqual(docsIn(sources, "solutions-diffs.adb"), [["Solutions.Diffs.Print", null]]);
});

test("a signature documents the module beside it, above a value or under it, and no other module", () => {
  const map = "let map f t =\n  List.map f t\n";
  assert.deepEqual(docsIn({ "bag.mli": "(** Applies a function to each member. *)\nval map : ('a -> 'b) -> 'a t -> 'b t\n", "bag.ml": map, "tree.ml": map }, "bag.ml"), [["map", "Applies a function to each member."]]);
  assert.deepEqual(docsIn({ "bag.mli": "(** Applies a function to each member. *)\nval map : ('a -> 'b) -> 'a t -> 'b t\n", "bag.ml": map, "tree.ml": map }, "tree.ml"), [["map", null]]);
  const under = "val size : 'a t -> int\n(** How many members there are. *)\n\nval map : ('a -> 'b) -> 'a t -> 'b t\n(** Applies a function to each member. *)\n";
  assert.deepEqual(docsIn({ "bag.mli": under, "bag.ml": "let size t =\n  List.length t\n\nlet map f t =\n  List.map f t\n" }, "bag.ml"), [["size", "How many members there are."], ["map", "Applies a function to each member."]]);
  assert.deepEqual(docsIn({ "Graph.fsi": "module Graph\n\n/// Prints the whole graph as text.\nval print: graph: Graph -> unit\n", "Graph.fs": "module Graph\n\nlet print graph =\n    go graph\n" }, "Graph.fs"), [["print", "Prints the whole graph as text."]]);
});

test("a PL/SQL package body takes what its specification says, and a mark to its test runner says nothing", () => {
  const spec = "create or replace package ut_meta as\n  /* Whether a package is there and valid. */\n  function has_package(a_name varchar2) return boolean;\n\n  --%test(Says no when there is none)\n  procedure none;\nend;\n";
  const body = "create or replace package body ut_meta as\n  function has_package(a_name in varchar2) return boolean is\n  begin\n    return true;\n  end;\n\n  procedure none is\n  begin\n    null;\n  end;\nend;\n";
  assert.deepEqual(docsIn({ "ut_meta.pks": spec, "ut_meta.pkb": body }, "ut_meta.pkb").map(([, doc]) => doc), ["Whether a package is there and valid.", null]);
});

const BODIES = "int one(void) {\n  return 1;\n}\nint two(void) {\n  return 2;\n}\n";
const headed = (header) => docsIn({ "n.h": header, "n.c": BODIES }, "n.c").map(([, doc]) => doc);

test("a comment over several declarations is none of theirs alone, though overloads of one name share it", () => {
  assert.deepEqual(headed("/* The numbers a caller may ask for. */\nint one(void);\nint two(void);\n"), [null, null]);
  assert.deepEqual(headed("/* The number a caller asks for. */\nint one(void);\n\nint two(void);\n"), ["The number a caller asks for.", null]);
  assert.deepEqual(headed("/* The numbers a caller may ask for. */\nint one(void);\nextern int limit;\n"), [null, null]);
  const both = "// Whether a value is there.\nbool has(int key);\nbool has(const char* key);\n";
  assert.deepEqual(docsIn({ "h.h": both, "h.cc": "bool has(int key) {\n  return 1;\n}\nbool has(const char* key) {\n  return 1;\n}\n" }, "h.cc").map(([, doc]) => doc), ["Whether a value is there.", "Whether a value is there."]);
});

test("a heading over a declaration and the licence of its file say nothing of it", () => {
  assert.deepEqual(headed("/* Pipes */\nint one(void);\n\n/* The second of them all. */\nint two(void);\n"), [null, "The second of them all."]);
  assert.deepEqual(headed("/* A library of numbers\n * Copyright 2016 Its Authors\n\n * Made with care for them all.\n */\nint one(void);\n"), [null, null]);
});

test("a comment between two declarations is the one's whose side the file's other comments are on", () => {
  const spec = "package P is\n   procedure One;\n   --  Does the first of three things.\n   procedure Two;\n\n   procedure Three;\n   --  Does the last of three things.\n\nend P;\n";
  const body = `package body P is\n${["One", "Two", "Three"].map((name) => `   procedure ${name} is\n   begin\n      null;\n   end ${name};\n`).join("")}end P;\n`;
  assert.deepEqual(docsIn({ "p.ads": spec, "p.adb": body }, "p.adb").map(([, doc]) => doc), ["Does the first of three things.", null, "Does the last of three things."]);
});

test("a declaration holds nothing, however what follows it is set", () => {
  const spec = "create or replace package p as\n  procedure one;\n    /* Does the second of two things. */\n    procedure two;\nend;\n";
  const body = "create or replace package body p as\n  procedure one is\n  begin\n    null;\n  end;\n\n  procedure two is\n  begin\n    null;\n  end;\nend;\n";
  assert.deepEqual(docsIn({ "p.pks": spec, "p.pkb": body }, "p.pkb"), [["p.one", null], ["p.two", "Does the second of two things."]]);
});

test("a call under a comment inside a function declares nothing", () => {
  const source = "void flush() {\n  go();\n}\nnamespace pages {\nvoid close() {\n  /* Gives every page back at once. */\n  pages::flush();\n}\nvoid flush() {\n  close();\n}\n}\n";
  assert.deepEqual(docsIn({ "p.cc": source }, "p.cc"), [["flush", null], ["pages.close", null], ["pages.flush", null]]);
});

test("a function a macro names is declared by nobody", () => {
  assert.deepEqual(docsIn({ "m.h": "// Reports a fatal error and stops.\nextern \"C\" void SYMBOL(Report)(int code);\n", "m.cc": "void SYMBOL(Report) {\n  go();\n}\n" }, "m.cc"), [["SYMBOL", null]]);
});

test("a function declared ahead in its own file takes the doc written there", () => {
  assert.deepEqual(docsIn({ "a.c": "/* Reads one line of input. */\nstatic int line(int fd);\n\nint all(int fd) {\n  return line(fd);\n}\n\nstatic int line(int fd) {\n  return fd;\n}\n" }, "a.c"), [["all", null], ["line", "Reads one line of input."]]);
});

test("only a file that declares for others documents them, and only in the languages that call into it", () => {
  const ahead = "/* Reads one line of input. */\nint line(int fd);\n";
  const body = "int line(int fd) {\n  return fd;\n}\n";
  assert.deepEqual(docsIn({ "a.c": ahead, "b.c": body }, "b.c"), [["line", null]]);
  assert.deepEqual(docsIn({ "a.h": ahead, "b.c": body }, "b.c"), [["line", "Reads one line of input."]]);
  assert.deepEqual(docsIn({ "start.ads": "procedure Start;\n--  Starts the whole machine.\n", "start.pkb": "create or replace procedure Start is\nbegin\n  null;\nend;\n" }, "start.pkb"), [["Start", null]]);
});

test("a declaration is no definition: it is not listed, and it leaves what is", () => {
  const index = indexOf({ "src/strscpy.h": COPY, "src/strscpy.c": "ssize_t uv__strscpy(char* d, const char* s, size_t n) {\n  return 0;\n}\n" });
  assert.deepEqual(index.files.map(([rel]) => rel), ["src/strscpy.c"]);
});

test("find reads the shorthand of C's own names as the words it stands for, in what is run together and apart", () => {
  const index = indexOf({ "s.c": "int uv__strscpy(int a) {\n  return a;\n}\nint jv_mem_alloc(int a) {\n  return a;\n}\nint key_table_cmp(int a) {\n  return a;\n}\nint mem(int a) {\n  return a;\n}\nint cpython(int a) {\n  return a;\n}\n" });
  const first = (...words) => findSymbols(index, words).map((h) => h.name);
  assert.deepEqual(first("copy", "string"), ["uv__strscpy"]);
  assert.deepEqual(first("allocate", "memory"), ["jv_mem_alloc"]);
  assert.deepEqual(first("compare", "tables"), ["key_table_cmp"]);
  // `mem` alone is how ML asks whether a set holds something.
  assert.deepEqual(first("memory"), ["jv_mem_alloc"]);
});
