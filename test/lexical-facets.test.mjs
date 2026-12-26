import { test } from "node:test";
import assert from "node:assert/strict";

import { parseLexicalFile } from "../plugins/anatomiya/lib/lexical-file.mjs";

test("a runner is named by the line that brings it in and a case written for it, never by one alone", () => {
  const runner = (source, rel, lang) => parseLexicalFile(source, rel, lang).facets.testRunner;
  for (const [expected, source, rel, lang] of [
    ["XCTest", "import XCTest\nclass A: XCTestCase {\n  func testB() {}\n}\n", "Tests/A.swift", "swift"],
    ["Swift Testing", "import Testing\n@Test func b() {}\n", "Tests/A.swift", "swift"],
    ["GoogleTest", "#include <gtest/gtest.h>\nTEST(A, B) {}\n", "tests/a.cc", "cpp"],
    ["Catch2", "#include <catch2/catch_test_macros.hpp>\nTEST_CASE(\"a\") {}\n", "tests/a.cc", "cpp"],
    ["dart test", "import 'package:test/test.dart';\nvoid main() { test('a', () {}); }\n", "test/a_test.dart", "dart"],
    ["ExUnit", "defmodule A do\n  use ExUnit.Case\n  test \"a\" do\n  end\nend\n", "test/a_test.exs", "elixir"],
    ["busted", "describe(\"a\", function()\n  it(\"b\", function() end)\nend)\n", "spec/a_spec.lua", "lua"],
    ["Bats", "@test \"a\" {\n  true\n}\n", "test/a.bats", "shell"],
    ["Pester", "Describe 'a' {\n  It 'b' { }\n}\n", "tests/A.Tests.ps1", "powershell"],
    ["Test::More", "use Test::More;\nok 1;\n", "t/a.t", "perl"],
    ["testthat", "test_that(\"a\", { expect_true(TRUE) })\n", "tests/testthat/test-a.R", "r"],
    ["XCTest", "#import <XCTest/XCTest.h>\n@implementation ATests\n- (void)testB {}\n@end\n", "Tests/ATests.m", "objectivec"],
    ["ScalaTest", "import org.scalatest.funsuite.AnyFunSuite\nclass ASuite extends AnyFunSuite {}\n", "src/test/scala/ASuite.scala", "scala"],
    ["Spock", "import spock.lang.Specification\nclass ASpec extends Specification {}\n", "src/test/groovy/ASpec.groovy", "groovy"],
    ["Hspec", "import Test.Hspec\nspec = describe \"a\" $ it \"b\" $ True\n", "test/ASpec.hs", "haskell"],
    ["Alcotest", "let () = Alcotest.run \"a\" [ test_case \"b\" ]\n", "test/test_a.ml", "ocaml"],
    ["xunit", "open Xunit\n[<Fact>]\nlet a () = ()\n", "tests/ATests.fs", "fsharp"],
    ["Test", "using Test\n@testset \"a\" begin end\n", "test/runtests.jl", "julia"],
    ["clojure.test", "(ns a-test (:require [clojure.test :refer [deftest]]))\n(deftest b)\n", "test/a_test.clj", "clojure"],
    ["Foundry", "import \"forge-std/Test.sol\";\ncontract ATest { function testB() public {} }\n", "test/A.t.sol", "solidity"],
    ["unittest", "import strutils, unittest\ntest \"a\":\n  check true\n", "tests/ta.nim", "nim"],
    ["unittest", "import std/[os, unittest]\ntest \"a\":\n  check true\n", "tests/tb.nim", "nim"],
    ["Spec", "require \"spec\"\ndescribe \"a\" do\nend\n", "spec/a_spec.cr", "crystal"],
    ["GUT", "extends GutTest\nfunc test_a():\n\tpass\n", "test/test_a.gd", "gdscript"],
    ["elm-test", "import Test exposing (..)\nsuite = describe \"a\" []\n", "tests/ATest.elm", "elm"],
    ["gleeunit", "import gleeunit\npub fn a_test() { 1 }\n", "test/a_test.gleam", "gleam"],
    ["DUnit", "unit A;\nuses TestFramework;\ntype TA = class(TTestCase) end;\n", "Tests/A.pas", "pascal"],
    ["EUnit", "-module(a_tests).\n-include_lib(\"eunit/include/eunit.hrl\").\na_test() -> ok.\n", "test/a_tests.erl", "erlang"],
    ["Common Test", "-module(a_SUITE).\n-include_lib(\"common_test/include/ct.hrl\").\nall() -> [b].\n", "test/a_SUITE.erl", "erlang"],
    ["doctest", "#include <doctest/doctest.h>\nTEST_CASE(\"a\") {}\n", "tests/a.cc", "cpp"],
    ["Boost.Test", "#include <boost/test/unit_test.hpp>\nBOOST_AUTO_TEST_CASE(a) {}\n", "tests/a.cc", "cpp"],
    ["Unity", "#include \"unity.h\"\nint main(void) { RUN_TEST(a); }\n", "test/test_a.c", "c"],
    ["cmocka", "#include <cmocka.h>\nconst struct CMUnitTest t[] = { cmocka_unit_test(a) };\n", "test/test_a.c", "c"],
    ["Check", "#include <check.h>\nSTART_TEST(a)\n{\n}\nEND_TEST\n", "test/test_a.c", "c"],
    ["XCTest", "#import <XCTest/XCTest.h>\n@implementation ATests\n- (void)testB {}\n@end\n", "Tests/ATests.mm", "objectivecpp"],
    ["MUnit", "class ASuite extends munit.FunSuite {\n  test(\"a\") {}\n}\n", "src/test/scala/ASuite.scala", "scala"],
    ["specs2", "import org.specs2.mutable.Specification\nclass ASpec extends Specification {}\n", "src/test/scala/ASpec.scala", "scala"],
    ["uTest", "import utest._\nobject ATests extends TestSuite { val tests = Tests { } }\n", "src/test/scala/ATests.scala", "scala"],
    ["Weaver", "import weaver._\nobject ASuite extends SimpleIOSuite {}\n", "src/test/scala/ASuite.scala", "scala"],
    ["junit", "import org.junit.Test\nclass ATest { @Test def b(): Unit = {} }\n", "src/test/scala/ATest.scala", "scala"],
    ["junit", "import org.junit.Test\nclass ATest { @Test void b() {} }\n", "src/test/groovy/ATest.groovy", "groovy"],
    ["Tasty", "import Test.Tasty\ntests = testGroup \"a\" []\n", "test/ATest.hs", "haskell"],
    ["HUnit", "import Test.HUnit\ntests = TestList []\n", "test/ATest.hs", "haskell"],
    ["Hedgehog", "import Hedgehog\nprop_a = property $ pure ()\n", "test/ATest.hs", "haskell"],
    ["OUnit", "open OUnit2\nlet tests = \"a\" >:: fun _ -> ()\n", "test/test_a.ml", "ocaml"],
    ["nunit", "open NUnit.Framework\n[<Test>]\nlet a () = ()\n", "tests/ATests.fs", "fsharp"],
    ["Expecto", "open Expecto\nlet tests = testList \"a\" []\n", "tests/ATests.fs", "fsharp"],
    ["Midje", "(ns a-test (:use midje.sweet))\n(fact \"a\" 1 => 1)\n", "test/a_test.clj", "clojure"],
    ["ShellSpec", "Describe 'a'\n  It 'b'\n  End\nEnd\n", "spec/a_spec.sh", "shell"],
    ["shUnit2", "test_a() {\n  true\n}\n. shunit2\n", "tests/a_test.sh", "shell"],
    ["GdUnit4", "extends GdUnitTestSuite\nfunc test_a():\n\tpass\n", "test/a_test.gd", "gdscript"],
    ["Test::More", "use Test::More tests => 1;\nis(1, 1, 'a');\n", "t/a.t", "perl"],
    ["Test::More", "use Test::Mojo;\nuse Test::More;\nok 1;\n", "t/a.t", "perl"],
    ["Test::Class", "use Test::Class;\nis(1, 1);\n", "t/a.t", "perl"],
    ["unittest", "import\n  std/strutils,\n  std/unittest\ntest \"a\":\n  check true\n", "tests/tc.nim", "nim"],
    ["Pester", "Describe 'a' {\n  BeforeAll { }\n}\n", "tests/A.Tests.ps1", "powershell"],
    ["v test", "module main\n\nfn test_adds() {\n\tassert add(1, 2) == 3\n}\n", "ui/a_test.v", "v"],
    ["v test", "module main\n\n$if linux {\n\tfn test_adds() {\n\t}\n}\n", "ui/b_test.v", "v"],
  ]) {
    assert.equal(runner(source, rel, lang), expected, rel);
    // An editor's mark ahead of the first line hides nothing it says, nor does a file whose lines end in a carriage return.
    assert.equal(runner(`\ufeff${source}`, rel, lang), expected, `${rel} behind a byte order mark`);
    assert.equal(runner(source.replaceAll("\n", "\r"), rel, lang), expected, `${rel} in carriage returns`);
  }
  assert.equal(runner("import XCTest\nextension A {}\n", "Tests/Helpers.swift", "swift"), null, "a helper imports the runner and holds no case");
  assert.equal(runner("func testB() {}\n", "Sources/A.swift", "swift"), null);
  assert.equal(runner("module server\n\nfn test_config() bool {\n\treturn true\n}\n", "src/server.v", "v"), null, "V runs none outside a file named for tests");
});

test("a case shown in a comment, in documentation or in a template runs nothing", () => {
  for (const [source, rel, lang] of [
    ["<#\n.EXAMPLE\nDescribe 'a' {\n  It 'b' { }\n}\n#>\nfunction Get-Thing { 1 }\n", "src/Get-Thing.ps1", "powershell"],
    ["package A;\n\n=head1 SYNOPSIS\n\n  use Test::More;\n  is(1, 1);\n\n=cut\n\nsub is_a { 1 }\n1;\n", "lib/A.pm", "perl"],
    ["return [[\ndescribe(\"a\", function()\n  it(\"b\", function() end)\nend)\n]]\n", "cmd/template.lua", "lua"],
  ]) assert.equal(parseLexicalFile(source, rel, lang).facets.testRunner, null, rel);
});

test("a source file holding its own tests says so, and names no runner", () => {
  for (const [source, rel, lang] of [
    ["test \"adds\" {\n}\n", "src/a.zig", "zig"],
    ["@(test)\nadds :: proc(t: ^testing.T) {\n}\n", "a.odin", "odin"],
    ['let%test "adds" = add 1 2 = 3\n', "src/a.ml", "ocaml"],
    ['let%expect_test "adds" = print 1\n', "src/a.ml", "ocaml"],
    ["-module(a).\n-ifdef(TEST).\n-include_lib(\"eunit/include/eunit.hrl\").\nadds_test() -> ok.\n-endif.\n", "src/a.erl", "erlang"],
    ["proc add*() = discard\nwhen isMainModule:\n  import std/[os, unittest]\n  suite \"adds\":\n    discard\n", "src/a.nim", "nim"],
    ["@testset \"adds\" begin end\n", "test/a.jl", "julia"],
    ["@testitem \"adds\" begin end\n", "src/a.jl", "julia"],
    ...["unittest { assert(true); }", "@safe pure unittest\n{\n}", '@("adds") unittest {\n}'].map((s) => [`${s}\n`, "a.d", "d"]),
  ]) {
    const { testRunner, inlineTests } = parseLexicalFile(source, rel, lang).facets;
    assert.deepEqual([testRunner, inlineTests], [null, true], source);
  }
  assert.equal(parseLexicalFile("int unittest2;\n", "a.d", "d").facets.inlineTests, undefined);
});

test("a file of comments alone holds nothing, and says it", () => {
  assert.equal(parseLexicalFile("// Later.\n", "a.swift", "swift").facets.empty, true);
  assert.equal(parseLexicalFile("// Later.\nlet a = 1\n", "a.swift", "swift").facets.empty, undefined);
});

test("a Solidity file names the files it takes from by relative path, and no package's", () => {
  const { imports } = parseLexicalFile(
    'import {A} from "../src/A.sol";\nimport "../src/B.sol";\nimport "@openzeppelin/contracts/C.sol";\ncontract ATest {}\n', "test/A.t.sol", "solidity").facets;
  assert.deepEqual(imports, ["../src/A.sol", "../src/B.sol"].map((module) => ({ module, names: [], relative: true })));
});
