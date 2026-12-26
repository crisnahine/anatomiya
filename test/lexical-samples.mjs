/**
 * One file per language the lexical engine has a shape of its own for, and what a reader of it names, in source order:
 * `kind owner.name`, then ` < base` in a language whose bases are read, then ` // ` and the first sentence of its
 * comment. Each holds a comment and a string that spell a definition of `fake`, which define nothing.
 */
export const LEXICAL_SAMPLES = {
  c: {
    source: `/* int fake(void) { return 0; } */
#include <stdio.h>
#define MAX(a, b) ((a) > (b) ? (a) : (b))

struct node;
int add_node(struct node *n, int value);

struct node {
  int value;
  struct node *next;
};

/* Adds one node. */
static int
add_node(struct node *n, int value)
{
  printf("int fake(void) {");
  if (n) { return value; }
  return 0;
}

int main(int argc, char **argv) {
  return add_node(NULL, argc);
}
`,
    defs: ["fn MAX", "class node", "fn add_node // Adds one node.", "fn main"],
  },
  cpp: {
    source: `// void fake() {}
#include <string>
using Id = int;
namespace app {

/// What a stack stands on.
class Base {
 public:
  virtual ~Base() = default;
};

template <typename T, typename Alloc = std::allocator<T>>
class Stack final : public Base {
 public:
  Stack() : size_{0} {}
  void push(const T& value) override { items_.push_back(value); }
 private:
  int size_;
};

class Queue
    : public ::app::Base {
 public:
  void drain();
};

void Queue::drain() {
  int limit = 1'000;
  log("void fake() {");
}
}  // namespace app
`,
    defs: ["type Id", "module app", "class app.Base // What a stack stands on.", "class app.Stack < Base", "method Stack.Stack", "method Stack.push", "class app.Queue < app::Base", "method Queue.drain"],
  },
  objectivec: {
    source: `// - (void)fake { }
#import <Foundation/Foundation.h>
@class Store;
@protocol Source;
@protocol Sink, Store;

@protocol Source <NSObject>
- (void)open;
@end

/// Keeps what was read.
@interface Cache<Key, Value> : NSObject <Source>
- (void)clear;
@end

@interface Cache ()
@property (nonatomic) NSInteger size;
@end

@interface Cache (Private) <NSCopying>
- (void)trim;
@end

@implementation Cache
- (NSString *)nameFor:(NSString *)key with:(int)n {
  return @"- (void)fake {";
}
static int helper(int a) { return a; }
@end

@implementation Cache (Private)
- (void)trim {
}
@end

@implementation Store
- (void)open {
}
@end
`,
    defs: ["class Source", "class Cache < NSObject // Keeps what was read.", "method Cache.nameFor", "fn helper", "method Cache.trim", "method Store.open"],
  },
  objectivecpp: {
    source: `/* - (void)fake { } */
#include <vector>
@interface Bridge : NSObject
@end

@implementation Bridge
- (void)start {
  NSLog(@"- (void)fake {");
}
@end

namespace app {
class Engine : public Base {
  void run() { }
};
}
`,
    defs: ["class Bridge < NSObject", "method Bridge.start", "module app", "class app.Engine < Base", "method Engine.run"],
  },
  cuda: {
    source: `// void fake() {}
#include <cuda_runtime.h>
struct Grid {
  int width;
};
struct Mesh : Grid {
};

// Scales and adds.
__global__ void saxpy(float a, const float *x, float *y) {
  int i = blockIdx.x * blockDim.x + threadIdx.x;
  y[i] += a * x[i];
}

template <typename T>
__host__ __device__ inline T square(T v) {
  return v * v;
}

int main() {
  printf("void fake() {");
}
`,
    defs: ["class Grid", "class Mesh < Grid", "fn saxpy // Scales and adds.", "fn square", "fn main"],
  },
  opencl: {
    source: `/* fake() { } */

#define WIDTH(x) ((x) * 2)
typedef struct {
  float a;
} pair_t;

// Doubles each one.
__kernel void scale(__global float *a, __constant int *n) {
  printf("void fake() {");
  a[get_global_id(0)] *= 2;
}
`,
    defs: ["fn WIDTH", "type pair_t", "fn scale // Doubles each one."],
  },
  glsl: {
    source: `// vec3 fake() {}
#version 450
#include "fake() {"
layout(location = 0) in vec3 normal;
struct Light {
  vec3 color;
};

// Lights one point.
vec3 shade(vec3 n, Light light) {
  return n * light.color;
}

void main() {
}
`,
    defs: ["class Light", "fn shade // Lights one point.", "fn main"],
  },
  hlsl: {
    source: `// float4 fake() {}
#include "float4 fake() {"
Texture2D albedo : register(t0);

struct VSOut {
  float4 pos : SV_Position;
};
struct LitOut : VSOut {
  float3 light : TEXCOORD0;
};

// Colors one pixel.
float4 PSMain(VSOut i) : SV_Target {
  return i.pos;
}

[numthreads(8, 8, 1)]
void CSMain(uint3 id : SV_DispatchThreadID) {
}
`,
    defs: ["class VSOut", "class LitOut < VSOut", "fn PSMain // Colors one pixel.", "fn CSMain"],
  },
  arduino: {
    source: `// void fake() {}
#include <Servo.h>
const int LED = 13;

class Timer {
};
class Motor : public Servo {
 public:
  void stop() { write(0); }
};

void setup() {
  Serial.begin(9600);
  Serial.println("void fake() {");
}

void loop() {
  blink(100);
}

// Blinks once.
void blink(int wait) {
  digitalWrite(LED, HIGH);
  delay(wait);
}
`,
    defs: ["class Timer", "class Motor < Servo", "method Motor.stop", "fn setup", "fn loop", "fn blink // Blinks once."],
  },
  processing: {
    source: `// void fake() {}
import processing.sound.*;
int x = 0;

class Ball extends Shape {
  float r = 2;
  Ball(float r) {
    this.r = r;
  }
  void move() { x++; }
}

void setup() {
  size(200, 200);
  println("void fake() {");
}

// Runs once a frame.
void draw() {
}
`,
    defs: ["class Ball", "method Ball.Ball", "method Ball.move", "fn setup", "fn draw // Runs once a frame."],
  },
  dart: {
    source: `// void fake() {}
import 'package:flutter/material.dart';
part 'cache.g.dart';

typedef Handler = void Function(int);
typedef Callback<T> = T Function();

class Box<T extends Comparable> {
  T? value;
}

/// Keeps what was read.
class Cache<T extends Object> extends Base<T> with Sizes implements Store {
  Cache(this.size);
  final int size;
  int get length => 1;
  Future<void> clear({int n = 0}) async {
    print('void fake() {');
  }
}

@riverpod
class Counter extends _$Counter {
  @override
  int build() => 0;
}

mixin Sizes {}
enum Mode { read, write }
extension Names on String {
  String get short => substring(1);
}

int sum(int a, int b) => a + b;
`,
    defs: ["type Handler", "type Callback", "class Box", "class Cache < Base // Keeps what was read.", "method Cache.length", "method Cache.clear", "class Counter < _$Counter", "method Counter.build", "class Sizes", "type Mode", "type Names", "fn Names.short", "fn sum"],
  },
  d: {
    source: `/+ void fake() {} +/
module app.cache;
import std.stdio : writeln;

struct Point {
  int x;
  int norm() const { return x; }
}

class Cache : Store {
  private {
    void trim() { }
  }
}

/// Adds two.
int add(int a, int b) { return a + b; }

T twice(T)(T value) if (isNumeric!T) {
  return value * 2;
}

version (Windows) {
  void openWindow() { }
} else {
  void openWindow() { }
}

extern (C) {
  int callback(int x) { return x; }
}

unittest { assert(add(1, 2) == 3); }

void main() {
  writeln("void fake() {");
}
`,
    defs: ["class Point", "method Point.norm", "class Cache", "method Cache.trim", "fn add // Adds two.", "fn twice", "fn openWindow", "fn openWindow", "fn callback", "fn main"],
  },
  groovy: {
    source: `// def fake() {}
package app
import groovy.transform.CompileStatic

class Box<T extends Comparable> {
  T value
}

/** Runs one job. */
@CompileStatic
class Job<T extends Item> extends Base<T> implements Runnable {
  def limit = 10
  def run(String name) {
    println "def fake() {"
  }
  private static int size() { 1 }
}

trait Named { }

def total = 1
def add(int a, int b) {
  a + b
}
`,
    defs: ["class Box", "class Job < Base // Runs one job.", "method Job.run", "method Job.size", "class Named", "fn add"],
  },
  vala: {
    source: `/* void fake() {} */
using Gtk;

namespace App {
  /** The window. */
  public class Window : Gtk.ApplicationWindow {
    public signal void closed (int code);
    public int size { get; set; default = 1; }
    public Window (Gtk.Application app) {
      Object (application: app);
    }
    public override void activate () {
      print ("void fake() {");
    }
  }
}

public int half (int a) requires (a > 0) ensures (result >= 0) {
  return a / 2;
}

public static int main (string[] args) {
  return 0;
}
`,
    defs: ["module App", "class App.Window // The window.", "method Window.Window", "method Window.activate", "fn half", "fn main"],
  },
  apex: {
    source: `// void fake() {}

/**
 * Loads accounts.
 */
public with sharing class AccountService extends Base implements Queueable {
  public static final String KIND = 'void fake() {';
  public Integer size { get; set; }
  public AccountService() {
  }
  @AuraEnabled
  public static List<Account> load(Set<Id> ids) {
    return [SELECT Id FROM Account WHERE Id IN :ids];
  }
  private Class Row {
  }
}

Trigger Touched On Account (before insert) {
}
`,
    defs: ["class AccountService // Loads accounts.", "method AccountService.AccountService", "method AccountService.load", "class AccountService.Row", "type Touched"],
  },
  swift: {
    source: `/* func fake() {} /* nested */ */
import Foundation

public protocol Store {
  func load() -> Int
}

/// Keeps what was read.
final class Cache<Key: Hashable>: Store {
  init(size: Int) {}
  func load() -> Int {
    func inner() {}
    return "func fake() {}".count
  }
  private func \`default\`() {}
  static func == (a: Cache, b: Cache) -> Bool { true }
}

struct Body
  : Sendable {
  public consuming func close() {}
  borrowing func peek() {}
  static prefix func ! (a: Body) -> Body { a }
}

@Suite(
  .serialized
) struct CacheTests {
  @Test func loads() async throws {}
  @Test(.tags(.slow(1))) func waits() {}
  @Test("each", arguments: [
    1, 2
  ]) func counts(n: Int) {}
}
@Suite("Sizes", .tags(.slow)) struct SizeTests {
  @Test func sizes() {}
}

extension Cache {
  static func make() -> Cache { Cache(size: 1) }
  class func build() {}
}
@objc protocol Delegate {
  @objc optional func didEnd(_ code: Int)
}
enum Mode { case read }
enum Suit: String, Codable { case clubs }
class Hero: Character {}
typealias Id = Int
`,
    defs: ["class Store", "method Store.load", "class Cache < Store // Keeps what was read.", "method Cache.init", "method Cache.load", "method Cache.default", "method Cache.==", "class Body < Sendable", "method Body.close", "method Body.peek", "method Body.!", "class CacheTests", "method CacheTests.loads", "method CacheTests.waits", "method CacheTests.counts", "class SizeTests", "method SizeTests.sizes", "method Cache.make", "method Cache.build", "class Delegate", "method Delegate.didEnd", "class Mode", "class Suit < Codable", "class Hero < Character", "type Id"],
  },
  scala: {
    source: `/* def fake = 1 */
package app
import scala.concurrent.Future

sealed trait Store {
  def load: Int
}

/** Keeps what was read. */
case class Cache[T <: Item](size: Int, private val limit: Int = 1) extends Store {
  override def load: Int = {
    def inner = 2
    inner
  }
  def limit_=(n: Int): Unit = {}
  def unary_- : Cache = this
  def +(other: Cache): Cache = other
  private[app] def \`type\`: String = "def fake = 1"
  val listener = new Listener {
    def onEnd(): Unit = {}
  }
}

object Cache {
  def make(): Cache = new Cache(1)
}
enum Mode {
  case Read, Write
}
type Id = Int

@main def run(): Unit =
  println(1)
`,
    defs: ["class Store", "method Store.load", "class Cache < Store // Keeps what was read.", "method Cache.load", "method Cache.limit_=", "method Cache.unary_-", "method Cache.+", "method Cache.type", "class Cache", "method Cache.make", "class Mode", "type Id", "fn run"],
  },
  elixir: {
    source: `# def fake, do: 1

defmodule App.Cache do
  use GenServer
  alias App.Store

  @doc """
  Reads one.

      def fake do
  """
  @spec get(atom) :: atom
  def get(key) when is_atom(key), do: key
  def get(key), do: key

  def left == right, do: left
  def left and right, do: left
  def unquote(name)(), do: 1
  def add a, b do
    a + b
  end
  def empty?, do: true

  defp hidden(x) do
    x
  end

  defmacro wrap(x), do: x
  defguard is_small(x) when x < 10
  defdelegate size(cache), to: Store
end

defprotocol App.Size do
  def of(value)
end

defimpl App.Size, for: Map do
  def of(map), do: map_size(map)
end

defmodule App.CacheTest do
  use ExUnit.Case

  test "def fake do" do
    defmodule Inner do
      def built, do: 1
    end
  end
end
`,
    defs: ["module App.Cache < GenServer", "fn App.Cache.get // Reads one.", "fn App.Cache.add", "fn App.Cache.empty?", "fn App.Cache.hidden", "fn App.Cache.wrap", "fn App.Cache.is_small", "fn App.Cache.size", "module App.Size", "method App.Size.of", "module App.CacheTest < ExUnit.Case"],
  },
  erlang: {
    source: `% fake() -> ok.

-module(cache).
-behaviour(gen_server).
-export([get/1]).
-include("cache.hrl").
-record(state, {size}).
-type id() :: integer().
-opaque key() :: atom().
-define(LIMIT, 10).
-define(LOG(X), io:format("~p", [X])).

%% Reads one.
-spec get(id()) -> id().
get(0) -> $";
get(N) ->
    "fake() -> ",
    N.
put(K, V) when is_atom(K) -> {K, V};
put(K,
    V) ->
    {K, V}.
'EXIT'(Reason) -> Reason.
`,
    defs: ["module cache", "type cache.state", "type cache.id", "type cache.key", "fn cache.LOG", "fn cache.get // Reads one.", "fn cache.put", "fn cache.EXIT"],
  },
  haskell: {
    source: `{- fake :: Int {- nested -} -}

{-# LANGUAGE PatternSynonyms #-}
module App.Cache (get, Store (..)) where

import qualified Data.Map as Map

-- | What was read.
data Cache = Cache { size :: Int }
newtype Id = Id Int
type Key = String
type family Elem a
class (Eq a, Show a) => Store a where
  load :: a -> Int
instance Store Cache where
  load = size

pattern Pair a b = (a, b)

-- | Reads one.
get :: Cache -> Int
get c = size c
  where helper = 1

open', close :: Int
open' = 1
close = 2

longer
  :: Int
  -> Int
longer x = x

width, height :: Int
later
  :: Int

put k v = "fake :: Int"
-- | The first one.
headOr _ (x:_) = x
headOr d _ = d
sign n | n < 0 = -1
       | otherwise = 1
a <+> b = beside a b
x \`plus\` y = x

main :: IO ()
main = pure ()
`,
    defs: ["module App.Cache", "type App.Cache.Cache // What was read.", "type App.Cache.Id", "type App.Cache.Key", "type App.Cache.Elem", "class App.Cache.Store", "fn App.Cache.get // Reads one.", "fn App.Cache.open'", "fn App.Cache.close", "fn App.Cache.longer", "fn App.Cache.width", "fn App.Cache.later", "fn App.Cache.put", "fn App.Cache.headOr // The first one.", "fn App.Cache.sign", "fn App.Cache.main"],
  },
  purescript: {
    source: `-- fake :: Int

module Main where

import Effect (Effect)

newtype Id = Id Int
data Mode = Read | Write
class Store a where
  load :: a -> Int

foreign import now :: Effect Number

-- | Says it.
main :: Effect Unit
main = log "fake :: Int"

main' :: Int
main' = 1

half n = n / 2.0
`,
    defs: ["module Main", "type Main.Id", "type Main.Mode", "class Main.Store", "fn Main.now", "fn Main.main // Says it.", "fn Main.main'", "fn Main.half"],
  },
  elm: {
    source: `port module Main exposing (main)

{- fake : Int -}

import Html exposing (Html)

type alias Model =
    { count : Int }

type Msg
    = Increment
    | Decrement

port save : String -> Cmd msg

main : Program () Model Msg
main =
    Browser.sandbox { init = init, update = update, view = view }

{-| Views it.
-}
view : Model -> Html Msg
view model =
    Html.text "fake : Int"

update msg model =
    let
        step n =
            n + 1
    in
    { model | count = step model.count }
`,
    defs: ["module Main", "type Main.Model", "type Main.Msg", "fn Main.save", "fn Main.main", "fn Main.view // Views it.", "fn Main.update"],
  },
  idris: {
    source: `-- fake : Int

module Data.Cache

import Data.Vect

data Tree : Type -> Type where
  Leaf : Tree a

public export
record Point where
  constructor MkPoint
  x : Int

interface Store a where
  load : a -> Int

||| What can be put in order.
public export
interface Eq a => Ordered a where
  compare : a -> a -> Int
interface (Eq a, Show a) =>
    Both a where

0 joinLemma : Int
%inline
export %inline twice : Int -> Int

||| Joins two.
||| Keeps the order.
export
total
append : Vect n a -> Vect m a -> Vect (n + m) a
append [] ys = ys
append (x :: xs) ys = x :: append xs ys

main : IO ()
main = putStrLn "fake : Int"
`,
    defs: ["module Data.Cache", "type Data.Cache.Tree", "type Data.Cache.Point", "class Data.Cache.Store", "class Data.Cache.Ordered // What can be put in order.", "class Data.Cache.Both", "fn Data.Cache.joinLemma", "fn Data.Cache.twice", "fn Data.Cache.append // Joins two.", "fn Data.Cache.main"],
  },
  agda: {
    source: `-- fake : Set

module Data.Nat.Extra where

open import Agda.Builtin.String

data Nat : Set where
  zero : Nat
  suc  : Nat → Nat

record Pair (A B : Set) : Set where
  field
    fst : A

-- Adds two.
_+_ : Nat → Nat → Nat
zero  + n = n
suc m + n = suc (m + n)

+-comm : (m n : Nat) → m + n ≡ n + m
+-comm m n = refl

module Inner where
  size : Nat → Nat
  size n = n

greeting : String
greeting = "fake : Set"
`,
    defs: ["module Data.Nat.Extra", "type Data.Nat.Extra.Nat", "type Data.Nat.Extra.Pair", "fn Data.Nat.Extra._+_ // Adds two.", "fn Data.Nat.Extra.+-comm", "module Inner", "fn Data.Nat.Extra.greeting"],
  },
  ocaml: {
    source: `(* let fake x = 1 (* nested *) *)
open Printf
type t = { size : int }
and id = int
type 'a tree = Leaf | Node of 'a tree
type _ term = Int : int -> int term
and _ other = O : int other

module type S = sig
  type t
  val load : t -> int
end

module Make
    (A : S)
    (B : S with type t = int
        and type key = string) = struct
  let load x = x
end

(** Reads one. *)
let rec get k =
  let inner y = y in
  inner k
and put k v = k

let limit = 10
and table =
  let build n = n in
  build limit
let%test "adds" = true
let%expect_test "shows" =
  let label x = x in
  print_endline (label "")
let (low, high) =
  let half n = n / 2 in
  half 1, 2
let ( >>= ) m f =
  let bind x = f x in
  bind m
let show = function _ -> "let fake x ="
let add : int -> int -> int = fun a b -> a + b
let () = print_endline "done"
`,
    defs: ["type t", "type id", "type tree", "type term", "type other", "module S", "type S.t", "module Make", "fn Make.load", "fn get // Reads one.", "fn put", "fn show", "fn add"],
  },
  reason: {
    source: `/* let fake = x => 1; */
open Belt;
type id = int
and key = string;

module Store = {
  let load = (~key: string, ~size=1, ()): string => key;
};

/** Adds two. */
let add = (a, b) => a + b;
let short = x => x;
let rec even = n => n == 0 || odd(n - 1)
and odd = n => n != 0;
let twice: int => int = x => x * 2;
let limit = 10;
let table = {
  let build = n => n;
  build(limit);
};
let pairs = List.map(x => x, [1]);
let old = fun x => "let fake = x =>";

[@react.component]
let make = (~name, ~onClick: int => unit=_ => (), ()) => {
  let inner = y => y;
  <div onClick> {React.string(name)} </div>;
};
`,
    defs: ["type id", "type key", "module Store", "fn Store.load", "fn add // Adds two.", "fn short", "fn even", "fn odd", "fn twice", "fn old", "fn make"],
  },
  standardml: {
    source: `(* fun fake x = 1 (* nested *) *)

signature STORE = sig
  type key
  val load : key -> int
end

structure Store :> STORE = struct
  type key = string
  fun load x = size x
  val limit = 10
end

functor Make (S : STORE where type key = int
                    and type value = string) = struct
end

datatype 'a tree = Leaf | Node of 'a tree
and color = Red | Blue

(* Adds two. *)
fun add a b = a + b
and sub (a, b) = a - b
fun a ++ b = add a b
fun op+++ (a, b) = a
val twice = fn x => x * 2
val table =
  let
    fun build n = n
  in
    build 10
  end
val text = "fun fake x = 1"
`,
    defs: ["module STORE", "type STORE.key", "module Store", "type Store.key", "fn Store.load", "module Make", "type tree", "type color", "fn add // Adds two.", "fn sub", "fn twice"],
  },
  fsharp: {
    source: `(* let fake x = 1 *)

module App.Cache

open System

type Id = int
and [<AllowNullLiteral>] Key<'T> = 'T
type [<Measure>] px
type Mode =
    | Read
    | Write

/// Keeps what was read.
type Cache(size: int) =
    let mutable count = 0
    member this.Load(key) = key
    member private _.Size = size
    member _.Count
        with get () = count
        and set (value) = count <- value
    member _.Room with get () = size
    and set value = count <- value
    static member Create() = Cache(1)
    static member inline (+) (a: Cache, b: Cache) = a
    override this.ToString() = "let fake x = 1"

let limit = 10
let table =
    let build n = n
    build limit
let first, second =
    let split n = n
    split 1, 2
let private timeout = 30
let internal retries = 3
let inline add a b = a + b
let rec private walk n = walk (n - 1)
let load = fun key -> key
let create() = Cache(1)
let sort<'T when 'T: comparison> (items: 'T list) = items
let empty<'T> : 'T list = []
let private (|Even|_|) n =
    let check m = m
    check n
and [<TailCall>] ReadAll key =
    let inner = key
    inner

[<EntryPoint>]
let main argv = 0
`,
    defs: ["module App.Cache", "type App.Cache.Id", "type App.Cache.Key", "type App.Cache.px", "type App.Cache.Mode", "type App.Cache.Cache // Keeps what was read.", "fn Cache.Load", "fn Cache.Size", "fn Cache.Count", "fn Cache.Room", "fn Cache.Create", "fn Cache.ToString", "fn App.Cache.add", "fn App.Cache.walk", "fn App.Cache.load", "fn App.Cache.create", "fn App.Cache.sort", "fn App.Cache.ReadAll", "fn App.Cache.main"],
  },
  lua: {
    source: `--[==[ function fake() end ]==]
local json = require("json")
local M = {}

--- Trims a name.
function M.trim(s)
  local text = [[function fake() end]]
  return s
end

local function helper(a) return a end
M.split = function(s) return s end
function M:close() end

describe("a cache", function()
  local function build() end
  it("closes", function()
    build()
  end)
end)

return M
`,
    defs: ["fn M.trim // Trims a name.", "fn helper", "fn M.split", "fn M.close"],
  },
  teal: {
    source: `--[==[ function fake() end ]==]
local json = require("json")

local record cache
  load: function(string): string
  enum Mode
    "read"
  end
  record Entry<T>
    value: T
  end
end
global interface Closer end
local type Entry = cache.Entry

--- Trims a name.
function cache.trim(s: string, keep?: boolean): string
  local text = [[function fake() end]]
  return s
end

local function first<T>(list: {T}): T return list[1] end
local macroexp is_empty(s: string): boolean return s == "" end
cache.split = function(s: string): {string} return { s } end
local later: function(string): string = function<T>(s: T): T return s end
function cache:close() end

describe("a cache", function()
  local function build() end
end)

return cache
`,
    defs: ["class cache", "type cache.Mode", "class cache.Entry", "class Closer", "type Entry", "method cache.trim // Trims a name.", "fn first", "fn is_empty", "method cache.split", "fn later", "method cache.close"],
  },
  shell: {
    source: `#!/usr/bin/env bash
# fake() { :; }
set -euo pipefail
source ./lib.sh
cat <<'EOT'
fake() {
EOT

# Says one line.
log-info() {
  echo "\${1#x} $(printf "%s" "fake() {")"
}

function build::all {
  local n=$#
}
function usage() {
  exit 1
}
_clean () (
  rm -rf out
)
main "$@"
`,
    defs: ["fn log-info // Says one line.", "fn build::all", "fn usage", "fn _clean"],
  },
  fish: {
    source: `# function fake
source ~/.config/fish/aliases.fish

# Greets.
function fish_greeting --description 'function fake'
  echo hi
end

function git-main -a branch
  git switch $branch
end
`,
    defs: ["fn fish_greeting // Greets.", "fn git-main"],
  },
  powershell: {
    source: `<# function Fake-It { } #>
#Requires -Version 7
using namespace System.Text

function Get-Item2 {
  param([string]$Name)
  $s = @"
function fake {
"@
  "a\`"b"
}

function Set-Thing
{
  <#
  .SYNOPSIS
  Sets the thing.
  #>
}

# Keeps what was read.
class Cache {
  [int]$Size
  Cache() { }
  hidden [string] ToText([int]$n) {
    if ($n) { }
    return ""
  }
  static [Cache] Make()
  {
    return [Cache]::new()
  }
}
enum Mode { Read }
filter Script:Only-Odd { $_ }
`,
    defs: ["fn Get-Item2", "fn Set-Thing // Sets the thing.", "class Cache // Keeps what was read.", "method Cache.Cache", "method Cache.ToText", "method Cache.Make", "class Mode", "fn Only-Odd"],
  },
  perl: {
    source: `package App::Cache;
use strict;
use parent 'App::Base';

=pod

sub fake { }

=cut

# Reads one.
sub get {
  my $s = "sub fake {";
  return $#_;
}

=head2 clear

Empties it.

=cut

sub clear { 1 }

sub _build_size { 1 }
sub limit($self, $n = 1) { $n }
sub later;

package App::Cache::Item {
  sub new { bless {}, shift }
}
1;
__END__
sub after { }
`,
    defs: ["module App::Cache", "fn App::Cache.get // Reads one.", "fn App::Cache.clear // Empties it.", "fn App::Cache._build_size", "fn App::Cache.limit", "module App::Cache::Item", "fn App::Cache::Item.new"],
  },
  raku: {
    source: `# sub fake { }
use Test;
unit module App;

role Named { has $.name }

#| Keeps what was read.
class Cache::Store does Named {
  method get-item($k) { $k }
  multi method area(Int $x) { $x }
  submethod BUILD { }
}

grammar Config {
  token word { \\w+ }
  rule pair { <word> '=' <word> }
}

multi sub sub-total(Int $a) { $a }
multi plain($x) { $x }
proto pick(|) {*}
module Outer:ver<0.1> {
  sub inner() { }
}
our sub add-two(Int $a) { say "sub fake { }"; $a + 2 }
`,
    defs: ["module App", "class App.Named", "class Cache.Store // Keeps what was read.", "method Cache::Store.get-item", "method Cache::Store.area", "method Cache::Store.BUILD", "class App.Config", "method Config.word", "method Config.pair", "fn App.sub-total", "fn App.plain", "fn App.pick", "module Outer", "fn Outer.inner", "fn App.add-two"],
  },
  r: {
    source: `# fake <- function(x) x
library(R6)

#' Summarise a cache
#'
#' @param object A cache.
summary.cache <- function(object, ...) {
  inner <- function(y) y
  "fake <- function(x)"
}
add = \\(a, b) a + b
\`%||%\` <- function(a, b) if (is.null(a)) b else a
long_name <-
  function(x) x
limit <- 10
Cache <- R6Class("Cache",
  public = list(
    get = function(key) key
  )
)
Person <- setRefClass("Person")
`,
    defs: ["fn summary.cache // Summarise a cache", "fn add", "fn %||%", "fn long_name", "class Cache", "method Cache.get", "class Person"],
  },
  julia: {
    source: `#= function fake() end #= nested =# =#

module App
using Dates: now
export norm

abstract type Shape end
struct Point{T} <: Shape
  x::T
end
Base.@kwdef mutable struct Cache
  size::Int = 1
end

"""
Measures one.
"""
function norm(p::Point)
  inner(y) = y
  "function fake() end"
end
function Base.show(io::IO, p::Point)
end
Base.length(c::Cache) = c.size
add(a::T, b::T) where {T<:Number} = a + b
@inline half(x)::Float64 = x / 2
push_all!(xs, ys) = append!(xs, ys)
macro twice(ex)
  ex
end
const NAMES = Dict(
  UInt16(0x5) => 1,
)
total = sum(xs)

for f in (:sin, :cos)
  @eval function Base.$f(x::Point) end
end

function @main(args)
  0
end
end
`,
    defs: ["module App", "type App.Shape", "type App.Point", "type App.Cache", "fn App.norm // Measures one.", "fn Base.show", "fn Base.length", "fn App.add", "fn App.half", "fn App.push_all!", "fn App.twice", "fn App.main"],
  },
  zig: {
    source: `// fn fake() void {}
const std = @import("std");

/// Keeps what was read.
pub const Cache = struct {
    size: usize,
    pub fn get(self: *Cache) usize {
        return self.size;
    }
    const Entry = packed struct { key: u32 };
};
pub const Mode = enum(u8) { read, write };
const LoadError = error{ Missing, Broken };
const limit: usize = 10;

pub fn List(comptime T: type) type {
    return struct { items: []T };
}
export fn @"end run"() void {}
extern "c" fn puts(s: [*:0]const u8) c_int;
pub fn main() !void {
    std.debug.print("fn fake() void {}", .{});
}

test "adds" {
    const T = struct {
        fn inner() void {}
    };
}
`,
    defs: ["class Cache // Keeps what was read.", "method Cache.get", "class Cache.Entry", "class Mode", "class LoadError", "fn List", "fn end run", "fn main"],
  },
  nim: {
    source: `# proc fake() = discard
import std/tables
type
  Cache* = object
    size: int
  CacheRef* = ref object of RootObj
  Mode {.pure.} = enum
    Read, Write
  Id = distinct int
type Pair*[A, B] = tuple[a: A, b: B]

proc connect*(host: string, port = 80): Cache =
  ## Opens a connection.
  echo "proc fake() = discard"

proc one(a = 1): int = a
func size*[T](c: T): int =
  ## The size.
  c.size
method run(c: CacheRef) {.base.} = discard
iterator items*(c: Cache): int =
  yield 1
proc \`$\`*(c: Cache): string = ""
template twice(x: untyped) = x
macro build(x: untyped): untyped = x
converter toInt(i: Id): int = int(i)
`,
    defs: ["type Cache", "type CacheRef", "type Mode", "type Id", "type Pair", "fn connect // Opens a connection.", "fn one", "fn size // The size.", "fn run", "fn items", "fn $", "fn twice", "fn build", "fn toInt"],
  },
  crystal: {
    source: `# def fake; end
require "json"

module App
  # Keeps what was read.
  class Cache < Base
    include Enumerable(Int32)

    def get(key : String) : Int32
      "def fake"
    end

    def self.make
    end

    def empty?
      true
    end

    def ==(other)
      true
    end

    private def trim
    end

    abstract def close
  end

  struct Point
  end

  enum Mode
    Read
  end
end

lib LibC
  fun getch : Int32
end

macro twice(x)
end

{% for verb in %w(get post) %}
  def before_{{ verb }}(path)
  end
{% end %}
`,
    defs: ["module App", "class App.Cache // Keeps what was read.", "method Cache.get", "method Cache.make", "method Cache.empty?", "method Cache.==", "method Cache.trim", "method Cache.close", "class App.Point", "class App.Mode", "class LibC", "method LibC.getch", "fn twice"],
  },
  clojure: {
    source: `;; (defn fake [] 1)

(ns app.cache
  (:require [clojure.string :as str]))

(defrecord Cache [size])
(defprotocol Store
  (load-one [this k]))

(def limit 10)
(defn get-item
  "Reads (defn fake []) one."
  [k] \\" k)
(defn some' "The first one." [x] x)
(defn- hidden [x] x)
(defn ^:private ^{:tag Long} size [x] x)
(defmacro twice [x] x)
(defmulti area :shape)
(defmethod area :circle [c] 1)

#?(:clj (defn read-file [f] (slurp f))
   :cljs (defn read-text [f] f))
(let [cache (atom {})]
  (defn cached [k] (@cache k)))
(defn ^{:arglists '([x]) :lint {:a {:b {:c 1}}}} go "Goes." [x] x)

(comment
  (defn tried [] 1))
`,
    defs: ["module app.cache", "type app.cache.Cache", "type app.cache.Store", "fn app.cache.get-item // Reads (defn fake []) one.", "fn app.cache.some' // The first one.", "fn app.cache.hidden", "fn app.cache.size", "fn app.cache.twice", "fn app.cache.area", "fn app.cache.read-file", "fn app.cache.read-text", "fn app.cache.cached", "fn app.cache.go // Goes."],
  },
  commonlisp: {
    source: `#| (defun fake () 1) |#
(defpackage :app (:use :cl))
(in-package :app)

(defclass shape () ())
(defstruct (point (:conc-name p-)) x y)
(define-condition missing (error) ())
(deftype small () '(integer 0 9))

(defun get-item (k)
  "Reads one."
  (print "(defun fake ())")
  k)
(defgeneric area (shape)
  (:documentation "How large it is."))
(defmethod area ((s shape)) 0)
(defmethod area ((p point)) 1)
(defmethod initialize-instance :after ((s shape) &key) s)
(defun (setf size) (v s) v)
(defmacro twice (x) x)
`,
    defs: ["type shape", "type point", "type missing", "type small", "fn get-item // Reads one.", "fn area", "fn initialize-instance", "fn size", "fn twice"],
  },
  emacslisp: {
    source: `;;; my.el --- Mine  -*- lexical-binding: t; -*-
;; (defun fake ())
(require 'cl-lib)
(defvar my-limit 10 "How many.")
(cl-defstruct my-note text)

(defun my-get (k)
  "Read K."
  (interactive)
  (message "(defun fake ())"))
(defsubst my-size (x) x)
(defmacro my-twice (x) x)
(cl-defun my-make (&key name) name)
(cl-defgeneric my-render (n))
(cl-defmethod my-render ((n my-note)) n)
(define-minor-mode my-mode
  "Mode."
  :lighter " My")
(define-derived-mode my-text-mode text-mode "My")
`,
    defs: ["type my-note", "fn my-get // Read K.", "fn my-size", "fn my-twice", "fn my-make", "fn my-render", "fn my-mode // Mode.", "fn my-text-mode"],
  },
  scheme: {
    source: `; (define (fake) 1)
(import (scheme base))
(define-record-type point (make-point x) point?)
(define limit 10)
(define table (make-hash-table))

; Measures one.
(define (norm p)
  (define (inner y) y)
  (display "(define (fake) 1)")
  p)
(define twice (lambda (x) (* 2 x)))
(define (string:trim s . rest)
  "Trims one."
  s)
(define ((curried a) b) a)
(define-syntax swap!
  (syntax-rules () ((_ a b) a)))
`,
    defs: ["type point", "fn norm // Measures one.", "fn twice", "fn string:trim // Trims one.", "fn curried", "fn swap!"],
  },
  racket: {
    source: `#lang racket
#| (define (fake) 1) |#
(require racket/list)
(struct point (x y))
(define limit 10)

;; Measures one.
(define (norm p) "(define (fake) 1)")
(define/contract (half n) (-> number? number?) (/ n 2))
(define twice (λ (x) (* 2 x)))
(define-syntax-rule (swap! a b) a)
(define/match (sign n) [(0) 0])
(define-for-syntax (later stx) stx)
(define count
  (let ([n 0])
    (λ () (set! n (add1 n)) n)))
(define width (match-lambda [(point x _) x]))
(define height
  (let ([n 0]) n))
`,
    defs: ["type point", "fn norm // Measures one.", "fn half", "fn twice", "fn swap!", "fn sign", "fn later", "fn count", "fn width"],
  },
  fennel: {
    source: `;; (fn fake [] 1)
(local json (require :json))
(λ half [x] (/ x 2))
(fn add [a b]
  "Adds two."
  (print "(fn fake [] 1)")
  (+ a b))
(lambda third [x] (/ x 3))
(local M {})
(fn M.trim [s] s)
(macro twice [x] x)
`,
    defs: ["fn half", "fn add // Adds two.", "fn third", "fn M.trim", "fn twice"],
  },
  solidity: {
    source: `// function fake() public {}
pragma solidity ^0.8.0;
import "./Ownable.sol";

interface IVault {
  function deposit(uint amount) external returns (uint);
}

/// @title Holds what was paid in.
abstract contract Vault is IVault, Ownable {
  struct Info { uint a; }
  enum Mode { Open, Closed }
  event Moved(address who);
  error Denied();
  constructor() {}
  /// @notice Takes one payment.
  function deposit(uint amount) external onlyOwner returns (uint) {
    require(amount > 0, "function fake() public {}");
    return amount;
  }
  modifier live() { _; }
  receive() external payable {}
}

library Math {
  function max(uint a, uint b) internal pure returns (uint) { return a; }
}
`,
    defs: ["class IVault", "method IVault.deposit", "class Vault < IVault // Holds what was paid in.", "type Vault.Info", "type Vault.Mode", "type Vault.Moved", "type Vault.Denied", "method Vault.constructor", "method Vault.deposit // Takes one payment.", "method Vault.live", "class Math", "method Math.max"],
  },
  gdscript: {
    source: `# func fake():

class_name Player
extends Node2D

enum State { IDLE }
@export var speed := 10
const Shot = preload("res://shot.tscn")

## Starts it.
func _ready() -> void:
	print("func fake():")

static func make(n: int):
	return n
remote func moved(to):
	pass

class Item extends Node:
	func size():
		return 1
`,
    defs: ["class Player", "type State", "fn _ready // Starts it.", "method Player.make", "fn moved", "class Item", "method Item.size"],
  },
  sql: {
    source: `-- create table fake (id int);

CREATE TABLE IF NOT EXISTS app.users (id int, name text default 'create table fake (');
create temporary table totals (n int);
create type mode as enum ('read');
create view "Active" as select 1;

-- Marks it as touched.
create or replace function app.touch() returns trigger as $$
begin
  return new;
end;
$$ language plpgsql;
ALTER FUNCTION app.touch() OWNER TO postgres;
alter function app.touch() set search_path = app;
create trigger touched before update on users execute function app.touch();
create procedure [dbo].[Load] @id int as select 1;
alter procedure dbo.Save @id int as select 1;
ALTER TRIGGER dbo.Touched ON dbo.users AFTER INSERT AS select 1;
alter trigger touched on users rename to moved;
`,
    defs: ["type app.users", "type totals", "type mode", "type Active", "fn app.touch // Marks it as touched.", "fn touched", "fn dbo.Load", "fn dbo.Save", "fn dbo.Touched"],
  },
  plpgsql: {
    source: `-- create function fake()

create table app.items (id int);

-- Reads one.
create function app.get(k int) returns int as $$
begin
  raise notice 'create function fake()';
  return k;
end
$$ language plpgsql;
`,
    defs: ["type app.items", "fn app.get // Reads one."],
  },
  plsql: {
    source: `-- procedure fake is

create or replace package pkg as
  procedure get(p in number);
  function add(a number) return number;
end pkg;
/
create or replace package body pkg as

-- Reads one.
procedure get(p in number) is
begin
  dbms_output.put_line('procedure fake is');
end;

function add(a number)
  return number
  /*
  What it was asked for and who changed it since. What it was asked for and who changed it since. What it was asked for and who changed it since. What it was asked for and who changed it since. What it was asked for and who changed it since. What it was asked for and who changed it since. What it was asked for and who changed it since. What it was asked for and who changed it since. What it was asked for and who changed it since. What it was asked for and who changed it since.
  */
is
begin
  return 1;
end;
end pkg;
/
create or replace package body app.items as
  procedure later(p in number);
 procedure put(p in number) is
  begin
    null;
  end;
  procedure drop_it is
  begin
    null;
  end;
end items;
/
create or replace noneditionable type app.money as object (
  amount number,
  member function size return number,
  constructor function money(a number) return self as result
);
/
create or replace type body app.money as
  member function size return number is
    function rounded(a number) return number is
    begin
      return a;
    end;
  begin
    return rounded(1);
  end;
  constructor function money(a number) return self as result is
  begin
    return;
  end;
end;
/
create or replace force editionable view app.sums as select 1 one from dual;
create or replace noforce editioning view app.kept as select 1 one from dual;
create or replace editionable function app.tax(p number) return number is
begin
  return 1;
end;
/
create or replace procedure app.run is
begin
  pkg.get(1);
end;
`,
    defs: ["module pkg", "module pkg", "fn pkg.get // Reads one.", "fn pkg.add", "module app.items", "fn app.items.put", "fn app.items.drop_it", "type app.money", "method app.money.size", "method app.money.money", "type app.sums", "type app.kept", "fn app.tax", "fn app.run"],
  },
  fortranfree: {
    source: `! subroutine fake()

module solver
  use iso_fortran_env
  implicit none
  private
  type, public :: grid
    integer :: n
  end type grid
  type point
    real :: x
  end type point
  interface
    module subroutine later(g)
    end subroutine later
  end interface
contains
  ! Moves it on by one.
  subroutine step(g)
    type(grid) :: g
    print *, "subroutine fake()"
  end subroutine step
  pure real(8) function norm(x)
    real(8), intent(in) :: x
  end function norm
  recursive function walk(n) result(m)
    integer :: n, m
  end function walk
end module solver

program main
  use solver
end program main
`,
    defs: ["module solver", "type solver.grid", "type solver.point", "fn solver.step // Moves it on by one.", "fn solver.norm", "fn solver.walk", "module main"],
  },
  fortranfixed: {
    source: `!     SUBROUTINE FAKE()

!     Adds a multiple of one vector to another.
      SUBROUTINE DAXPY(N, DA)
      INTEGER N
      WRITE (*,*) 'SUBROUTINE FAKE()'
      END
      REAL FUNCTION SNRM2(N)
      END
      PROGRAM MAIN
      CALL DAXPY(1, 2)
      END
      CHARACTER*8 FUNCTION NAME(I)
      END
`,
    defs: ["fn DAXPY // Adds a multiple of one vector to another.", "fn SNRM2", "module MAIN", "fn NAME"],
  },
  ada: {
    source: `-- procedure Fake is
with Ada.Text_IO; use Ada.Text_IO;

package App.Stacks is
   type Item is record
      N : Integer;
   end record;
   subtype Small is Integer range 0 .. 9;
   procedure Push (X : Integer);
   function Size return Integer;
   function Count return Integer renames Size;
   procedure Beep
     with Import, Convention => C;
   protected type Counter is
      procedure Reset;
   private
      N : Integer := 0;
   end Counter;
   task type Worker;
private
   type Node is null record;
end App.Stacks;

package body App.Stacks is

   -- Puts one on top.
   procedure Push (X : Integer) is
      procedure Check is
      begin
         null;
      end Check;
   begin
      Put_Line ("procedure Fake is");
   end Push;

   overriding function Size
     (S : Item)
      return Integer is (1);

   protected body Counter is
      procedure Reset is
      begin
         N := 0;
      end Reset;
   end Counter;

   task body Worker is
   begin
      null;
   end Worker;
end App.Stacks;
`,
    defs: ["module App.Stacks", "type App.Stacks.Item", "type App.Stacks.Small", "fn App.Stacks.Count", "fn App.Stacks.Beep", "module App.Stacks.Counter", "module App.Stacks.Worker", "type App.Stacks.Node", "fn App.Stacks.Push // Puts one on top.", "fn App.Stacks.Size", "method Counter.Reset"],
  },
  pascal: {
    source: `unit App.Cache;
{ procedure Fake; }
interface
uses SysUtils;
type
  TItem = class;
  TItemClass = class of TItem;
  TPoint = record
    X: Integer;
  end;

  // Keeps what was read.
  TCache = class(TObject)
  private
    FSize: Integer;
  public
    constructor Create(ASize: Integer);
    // Empties it.
    procedure Clear;
    class function Make: TCache;
  end;
  TPair = class
  type
    TSide = Integer;
  const
    Limit = 2;
    procedure Swap;
  end;
  TList<T> = class
    procedure Push(const Item: T);
  end;
  generic TBox<T> = class
    procedure Put(const Item: T);
  end;
generic function Larger<T>(A, B: T): T;

// Adds two.
function Add(A, B: Integer): Integer;

implementation

constructor TCache.Create(ASize: Integer);
begin
  FSize := ASize;
end;

procedure TCache.Clear;
  procedure Check;
  begin
  end;
begin
  WriteLn('procedure Fake;');
end;

class function TCache.Make: TCache;
begin
end;

procedure TPair.Swap;
begin
end;

procedure TList<T>.Push(const Item: T);
begin
end;

procedure TBox.Put(const Item: T);
begin
end;

function Add(A, B: Integer): Integer;
begin
end;

procedure Hidden;
begin
end;

end.
`,
    defs: ["module App.Cache", "class App.Cache.TPoint", "class App.Cache.TCache // Keeps what was read.", "method TCache.Create", "method TCache.Clear // Empties it.", "method TCache.Make", "class App.Cache.TPair", "method TPair.Swap", "class App.Cache.TList", "method TList.Push", "class App.Cache.TBox", "method TBox.Put", "fn App.Cache.Larger", "fn App.Cache.Add // Adds two.", "fn App.Cache.Hidden"],
  },
  visualbasicnet: {
    source: `' Sub Fake()
Imports System

Public Enum Mode As Integer
    Read
End Enum

''' <summary>Keeps what was read.</summary>
<Serializable> Public Class Cache
    Inherits Base
    Public Sub New(size As Integer)
    End Sub
    Public Overrides Function Load(key As String) As Integer
        Console.WriteLine("Sub Fake()")
        Return 1
    End Function
    Private Async Function Fetch() As Task
    End Function
    Public Property Get As String
End Class

Public Structure Point
End Structure

Module Program
    Sub Main()
    End Sub
End Module
`,
    defs: ["type Mode", "class Cache // Keeps what was read.", "method Cache.New", "method Cache.Load", "method Cache.Fetch", "class Point", "class Program", "method Program.Main"],
  },
  visualbasic6: {
    source: `Attribute VB_Name = "Sub Fake()"
Option Explicit
REM Sub Fake()
rem Sub Fake2()

Private Declare PtrSafe Function GetTick Lib "kernel32" () As Long
Private Type Point
    X As Long
End Type
Public Enum Mode
    Reading
End Enum

' Reads one.
Public Function Load(ByVal k As String) As Long
End Function
Private Sub Form_Load()
End Sub
Public Property Get Size() As Long
End Property
Public Property Let Size(ByVal n As Long)
End Property
`,
    defs: ["fn GetTick", "type Point", "type Mode", "fn Load // Reads one.", "fn Form_Load", "fn Size", "fn Size"],
  },
  tcl: {
    source: `# proc fake {} {}
package require Tcl 8.6
namespace eval ::cache {
    variable size 0

    # Reads one.
    proc get {key} {
        puts "proc fake {} {}"
        return $key
    }
}
proc ::cache::put {key value} {}
proc add {a b} { expr {$a + $b} }
oo::class create Queue {
    method push {x} {}
}
`,
    defs: ["module cache", "fn cache.get // Reads one.", "fn cache.put", "fn add", "module Queue", "fn Queue.push"],
  },
  prolog: {
    source: `% fake(X) :- true.

:- module(cache, [get/2]).
:- use_module(library(lists)).
:- initialization(
    start(1)).

%! get(+K, -V) is det.
get(K, V) :-
    entry(K, V),
    writeln("fake(X) :- true.").
get(_, none).
entry(a, 1).
long(A,
     B) :-
    entry(A, B).
ready.
greeting --> [hello].
`,
    defs: ["module cache", "fn cache.get // get(+K, -V) is det.", "fn cache.entry", "fn cache.long", "fn cache.ready", "fn cache.greeting"],
  },
  starlark: {
    source: `# def fake():
load(":x.bzl", "x")

def cc_rule(name, srcs = []):
    """Builds one library.

    def fake():
    """
    native.cc_library(name = name)

def _impl(ctx):
    pass

rule_of = rule(implementation = _impl)
`,
    defs: ["fn cc_rule // Builds one library.", "fn _impl"],
  },
  mojo: {
    source: `# fn fake():

struct Matrix:
    var rows: Int

    fn rows_of(self, count: Int) -> Int:
        """Counts the rows. fn fake():"""
        return self.rows

fn add(a: Int, b: Int) -> Int:
    """
    Adds two numbers.
    """
    return a + b

def main():
    print(add(1, 2))
`,
    defs: ["class Matrix", "method Matrix.rows_of // Counts the rows.", "fn add // Adds two numbers.", "fn main"],
  },
  sage: {
    source: `# def fake(): pass
R.<x> = QQ[]

def order_of(p, n=2):
    r"""
    Returns the order of a point.

    def fake():
    """
    return p^n

class Curve(SageObject):
    def genus(self):
        return 1
`,
    defs: ["fn order_of // Returns the order of a point.", "class Curve", "method Curve.genus"],
  },
  snakemake: {
    source: `# def fake(): pass
configfile: "config.yaml"

def fastq_of(wildcards):
    """Finds the reads of one sample.

    def fake():
    """
    return config["samples"][wildcards.sample]

rule align:
    input: fastq_of
    shell: "bwa mem {input} > {output}"
`,
    defs: ["fn fastq_of // Finds the reads of one sample.", "type align"],
  },
  vyper: {
    source: `# def fake(): pass
owner: public(address)

event Transfer:
    sender: indexed(address)

@external
@view
def balance_of(who: address) -> uint256:
    """
    @notice Reads one balance.
def fake(): pass
    """
    return self.balances[who]
`,
    defs: ["fn balance_of // Reads one balance."],
  },
  cython: {
    source: `# def fake(): pass
cimport numpy as np
cdef extern from "math.h":
    double sqrt(double x)
cdef int later(int n) except -1

cdef class Cache(Base):
    """Keeps what was read."""
    cdef int size
    cpdef int get(self):
        """Reads one."""
        return 1
    def __init__(self):
        pass

cdef inline double* scale(double* a) nogil:
    return a
cdef np.ndarray[double, ndim=1] ones(int n):
    pass
cdef int half(int n) except -1:
    return n
def add(a, b):
    return "def fake(): pass"
async def fetch(url):
    pass
class Plain:
    pass
`,
    defs: ["class Cache", "method Cache.get // Reads one.", "method Cache.__init__", "fn scale", "fn ones", "fn half", "fn add", "fn fetch", "class Plain"],
  },
  matlab: {
    source: `% function fake()

classdef (Sealed) Cache < handle
  properties
    size = 1
  end
  methods
    function obj = Cache(size)
      obj.size = size;
    end
    function v = get(obj, key)
      % Reads one.
      v = "function fake()";
    end
    function set.size(obj, v)
      obj.size = v;
    end
  end
end
function [a, b] = split(x)
end
function reset
end
`,
    defs: ["class Cache", "method Cache.Cache", "method Cache.get // Reads one.", "method Cache.size", "fn split", "fn reset"],
  },
  coffeescript: {
    source: `### class Fake ###
Base = require './base'

# Keeps what was read.
class App.Cache extends Base
  constructor: (@size) ->
  get: (key) ->
    "fake = ->"
  empty: => true

add = (a, b) -> a + b
later = ->
  1
exports.trim = (s) -> s
_.each = (obj, iterator) -> obj
Cache::size = -> 1
limit = 10
found = list.filter (x) -> x

class @Report extends Base
  total: -> 1

module.exports = (robot) -> robot
module.exports = class extends Base
  close: -> 1
`,
    defs: ["class App.Cache // Keeps what was read.", "method App.Cache.constructor", "method App.Cache.get", "method App.Cache.empty", "fn add", "fn later", "fn trim", "fn _.each", "fn Cache.size", "class Report", "method Report.total", "fn close"],
  },
  moonscript: {
    source: `-- class Fake
json = require "json"

-- Keeps what was read.
class Cache extends Base
  new: (@size) =>
  get: (k) => "fake = ->"

add = (a, b) -> a + b
export trim = (s) -> s
limit = 10

class extends Base
  close: => 1
`,
    defs: ["class Cache // Keeps what was read.", "method Cache.new", "method Cache.get", "fn add", "fn trim", "fn close"],
  },
  yuescript: {
    source: `-- class Fake
import "json"

-- Keeps what was read.
export class Cache extends Base
  new: (@size) =>
  get: (k) => "fake = ->"

macro twice = (x) -> "#{x} + #{x}"
export trim = (s) -> s
add = (a, b) -> a + b
limit = 10
`,
    defs: ["class Cache // Keeps what was read.", "method Cache.new", "method Cache.get", "fn twice", "fn trim", "fn add"],
  },
  vimscript: {
    source: `" function! Fake()
source ~/.vim/more.vim

" Reads one.
function! cache#get(key) abort
  return "function Fake()"
endfunction
function s:hidden()
endfunction
function! g:Cache.size() dict
endfunction
fu! <SID>Short()
endfu
command! Go call cache#get(1)

export def Greet(name: string): string
  return name
enddef
def Local()
enddef
static def Once()
enddef
`,
    defs: ["fn cache#get // Reads one.", "fn s:hidden", "fn g:Cache.size", "fn <SID>Short", "fn Greet", "fn Local", "fn Once"],
  },
  cmake: {
    source: `# function(fake)
#[[ macro(fake2) ]]
cmake_minimum_required(VERSION 3.20)
include(CTest)

# Adds one test.
function(add_unit name)
  message("function(fake)")
endfunction()
MACRO(set_flags)
ENDMACRO()
function(add-suite name)
endfunction()
add_unit(cache)
`,
    defs: ["fn add_unit // Adds one test.", "fn set_flags", "fn add-suite"],
  },
  assembly: {
    source: `; fake:
global _start
section .data
msg: db "fake:", 10
section .text

; Says it.
_start:
    mov eax, 1
.L1:
    jmp .L1
L2:
%macro push2 2
%endmacro
AddTwo PROC
AddTwo ENDP
`,
    defs: ["fn msg", "fn _start // Says it.", "fn push2", "fn AddTwo"],
  },
  verilog: {
    source: `// module fake;
\`include "module fake;"
\`define WIDTH 8

// Counts up.
module counter #(parameter W = 8) (input clk, output reg [W-1:0] q);
  fifo #(.DEPTH(8)) u_fifo (.clk(clk));
  function automatic [7:0] next(input [7:0] v);
    next = v + 1;
  endfunction
  task reset;
    q = 0;
  endtask
endmodule
`,
    defs: ["module counter // Counts up.", "fn counter.next", "fn counter.reset"],
  },
  systemverilog: {
    source: `/* class Fake; */
import uvm_pkg::*;

package automatic pkg;
  typedef class Driver;
  typedef logic [31:0] word_t;
  // What is asked for.
  typedef struct packed {
    logic [7:0] size;
  } req_t;
  typedef enum logic { IDLE, RUN } state_e;

  interface class Shape;
    pure virtual function int area();
  endclass

  // Drives the bus.
  virtual class Driver extends Base;
    extern function void later();
    function new(string name = "class Fake;");
    endfunction
    virtual task run();
    endtask
    function packet make_packet(int id);
    endfunction
    static function my_pkg::cfg_t get_cfg();
    endfunction
    function byte checksum(byte data[]);
    endfunction
    function longint unsigned big(int a);
    endfunction
    static function my_pkg::reg_t#(int)::type_id get_type();
    endfunction
  endclass
endpackage

interface bus_if (input clk);
endinterface

module automatic top;
  counter u_counter (.clk(clk));
endmodule

program automatic test_top (bus_if bif);
endprogram

function void pkg::Driver::later();
endfunction
`,
    defs: ["module pkg", "type pkg.word_t", "type pkg.req_t // What is asked for.", "type pkg.state_e", "class pkg.Shape", "method Shape.area", "class pkg.Driver // Drives the bus.", "method Driver.new", "method Driver.run", "method Driver.make_packet", "method Driver.get_cfg", "method Driver.checksum", "method Driver.big", "method Driver.get_type", "module bus_if", "module top", "module test_top", "fn pkg.Driver.later"],
  },
  vhdl: {
    source: `-- entity fake is
library ieee;
use ieee.std_logic_1164.all;

package counting is
  type state_t is (idle, run);
  function nxt(v : integer) return integer;
end package;

package body counting is
  -- Counts one up.
  function nxt(v : integer) return integer is
  begin
    report "entity fake is";
    return v + 1;
  end function;
end package body;

entity counter is
  port (clk : in std_logic);
end counter;

architecture rtl of counter is
  component fifo is
    port (clk : in std_logic);
  end component;
  pure function half(v : integer) return integer is
  begin
    return v / 2;
  end function;
begin
  process (clk)
    procedure go is
    begin
    end procedure;
  begin
  end process;
end rtl;
`,
    defs: ["module counting", "type counting.state_t", "fn counting.nxt // Counts one up.", "module counter", "method rtl.half", "method rtl.go"],
  },
  odin: {
    source: `// fake :: proc() {}
package main
import "core:fmt"

// Keeps what was read.
Cache :: struct {
  size: int,
}
Mode :: enum { Read, Write }
Id :: distinct int
Callback :: #type proc(a: int)
LIMIT :: 10

// Reads one.
get :: proc(c: ^Cache) -> int {
  fmt.println("fake :: proc() {}")
  return c.size
}
half :: #force_inline proc "contextless" (x: int) -> int { return x / 2 }
`,
    defs: ["type Cache // Keeps what was read.", "type Mode", "type Callback", "fn get // Reads one.", "fn half"],
  },
  jai: {
    source: `// fake :: () {}
#import "Basic";
SIZE :: (3 * 4);
Point :: struct { x: int; }
Mode :: enum { READ; }
Callback :: #type (a: int) -> int;

// Adds two.
add :: (a: int, b: int = 1) -> int {
  return a + b;
}
half :: inline (x: float) -> float { return x / 2; }
puts :: (s: *u8) -> s32 #foreign libc;

main :: () {
  print("fake :: () {}");
}
`,
    defs: ["type Point", "type Mode", "type Callback", "fn add // Adds two.", "fn half", "fn puts", "fn main"],
  },
  awk: {
    source: `# function fake() {}
@include "lib.awk"

# Trims one.
function trim(s) {
  return "function fake() {"
}
func half(n) { return n / 2 }
BEGIN { print trim(" a ") }
/^function/ { print }
`,
    defs: ["fn trim // Trims one.", "fn half"],
  },
  gleam: {
    source: `// pub fn fake() {}
import gleam/io

/// What was read.
pub type Cache {
  Cache(size: Int)
}
pub opaque type Id {
  Id(Int)
}
type Items = List(Int)

/// Reads one.
pub fn get(c: Cache) -> Int {
  io.println("pub fn fake() {}")
  c.size
}
fn hidden() { 1 }
`,
    defs: ["type Cache // What was read.", "type Id", "type Items", "fn get // Reads one.", "fn hidden"],
  },
  v: {
    source: `// fn fake() {}

module main
import os

struct Cache {
  role string
  function u32
  size int
}
interface Store {
  get() int
}
struct Disk implements Store {
  object bool
}
enum Mode { read }

// get reads one.
fn (c Cache) get() int {
  println('fn fake() {}')
  return c.size
}
pub fn (mut c Cache) clear() {}
pub fn add(a int, b int) int {
  return a + b
}
fn main() {}
`,
    defs: ["module main", "class Cache", "class Store", "class Disk", "type Mode", "fn get // get reads one.", "fn clear", "fn add", "fn main"],
  },
  cairo: {
    source: `// fn fake() {}
use starknet::ContractAddress;

#[starknet::interface]
trait IVault<T> {
    fn get(self: @T) -> u8;
}

/// Holds what was paid in.
#[starknet::contract]
mod Vault {
    #[storage]
    struct Storage {
        size: u8
    }
    #[abi(embed_v0)]
    impl VaultImpl of super::IVault<ContractState> {
        fn get(self: @ContractState) -> u8 {
            assert(true, 'fn fake() {}');
            1
        }
    }
}
fn main() {}
`,
    defs: ["class IVault", "method IVault.get", "module Vault // Holds what was paid in.", "class Vault.Storage", "fn Vault.get", "fn main"],
  },
  move: {
    source: `// fun fake() {}

module 0x1::coin {
    use std::signer;

    struct Coin has key { value: u64 }
    /// Reads one.
    public fun value(c: &Coin): u64 { c.value }
    public(friend) entry fun mint(to: &signer) {
        assert!(true, b"fun fake() {}");
    }
    #[test]
    fun mints() {}
    native fun hash(x: u64): u64;
}

module app::cache {
    public struct Cache has key { size: u64 }
    inline fun size(c: &Cache): u64 { c.size }
}

module app::shop;

public fun buy(n: u64) {}
`,
    defs: ["module 0x1::coin", "class 0x1::coin.Coin", "fn 0x1::coin.value // Reads one.", "fn 0x1::coin.mint", "fn 0x1::coin.mints", "fn 0x1::coin.hash", "module app::cache", "class app::cache.Cache", "fn app::cache.size", "module app::shop", "fn app::shop.buy"],
  },
  lean: {
    source: `/- def fake := 1 /- nested -/ -/
import Mathlib.Data.Nat.Basic
namespace App
namespace Inner
def deep := 1
end Inner

/-- Keeps what was read. -/
structure Cache where
  size : Nat
  deriving Repr

inductive Tree (α : Type) where
  | leaf : Tree α
class Store (α : Type) where
  load : α → Nat

/-- Reads one. -/
private def get (c : Cache) : Nat := c.size
@[simp] theorem get_pos (c : Cache) : 0 = 0 := rfl
noncomputable def Cache.half (c : Cache) : Nat := c.size
abbrev Id := Nat
section Sizes
public def mapAll.{u} (α : Type u) : α → α := fun x => x
end Sizes
nonrec theorem size_eq : 0 = 0 := rfl
instance (priority := high) instCache : Inhabited Cache where
  default := ⟨0⟩
instance : Repr Cache := ⟨fun _ _ => ""⟩
def text := "def fake := 1"
end App
def after := 1
`,
    defs: ["module App", "module Inner", "fn Inner.deep", "type App.Cache // Keeps what was read.", "type App.Tree", "type App.Store", "fn App.get // Reads one.", "fn App.get_pos", "fn Cache.half", "fn App.Id", "fn App.mapAll", "fn App.size_eq", "fn App.instCache", "fn App.text", "fn after"],
  },
  rocq: {
    source: `(* Definition fake := 1. (* nested *) *)
From Stdlib Require Import List.
Open Scope string_scope.

Module Store.
  Definition load := 1.
End Store.

(** The numbers. *)
Inductive nat2 : Type := O2.
Record point := { x : nat }.
Class Shape (A : Type) := area : A -> nat.
Fixpoint add (n m : nat) : nat := n.
#[local] Instance two_shape : Shape nat := fun n => n.
Lemma add_ok : 1 = 1.
Proof. reflexivity. Qed.
Local Definition two := "Definition fake := 1.".
Ltac solve := auto.
`,
    defs: ["module Store", "fn Store.load", "type nat2 // The numbers.", "type point", "type Shape", "fn add", "fn two_shape", "fn add_ok", "fn two", "fn solve"],
  },
  cobol: {
    source: `      *> FAKE-PARA.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. PAYROLL.
       AUTHOR.
           SOMEBODY.
       DATE-COMPILED.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT RATES ASSIGN TO "RATES".
       DATA DIVISION.
       FILE SECTION.
       WORKING-STORAGE SECTION.
       01  WS-TOTAL PIC 9(5).
       LINKAGE SECTION.
       PROCEDURE DIVISION.
       MAIN-PARA.
           DISPLAY "FAKE-PARA.".
           PERFORM FILE-LOAD.
           IF WS-TOTAL > 9
             DISPLAY WS-TOTAL
           END-IF.
           MOVE 1 TO
             WS-TOTAL.
           STOP RUN.
      *> Reads the rates.
       FILE-LOAD.
       END-EXEC.
           COPY RATES.
       READ-FILE SECTION.
000100 LAST-PARA.
           EXIT.
`,
    defs: ["module PAYROLL", "fn MAIN-PARA", "fn FILE-LOAD // Reads the rates.", "fn READ-FILE", "fn LAST-PARA"],
  },
  abap: {
    source: `" METHOD fake.
REPORT zcache.
INTERFACE zif_store.
ENDINTERFACE.
CLASS zcl_cache DEFINITION PUBLIC INHERITING FROM zcl_base.
  PUBLIC SECTION.
    METHODS get.
ENDCLASS.
CLASS zcl_cache IMPLEMENTATION.
  METHOD get.
    WRITE 'METHOD fake.'.
  ENDMETHOD.
  METHOD zif_store~load.
  ENDMETHOD.
ENDCLASS.
" Does it.
FORM do_it.
ENDFORM.
FUNCTION z_read.
ENDFUNCTION.
`,
    defs: ["class zif_store", "class zcl_cache", "method zcl_cache.get", "method zcl_cache.zif_store~load", "fn do_it // Does it.", "fn z_read"],
  },
  autohotkey: {
    source: `; Fake() {
#Requires AutoHotkey v2.0
name := "Fake() {"
size := 10

; Adds two.
Add(a, b) {
  return a + b
}
count := 0
Load(b)
{
  if (b) {
    count := 1
  }
}
if WinExist("x") {
  WinActivate
} else if IsLate() {
  count := 2
}
class Cache extends Base {
  Get() {
    return this.size
  }
  static Make() {
  }
}
`,
    defs: ["fn Add // Adds two.", "fn Load", "class Cache", "method Cache.Get", "method Cache.Make"],
  },
  hcl: {
    source: `# resource "fake" "x" {}
terraform {
  required_version = ">= 1.0"
}

# Where the logs go.
resource "aws_s3_bucket" "logs" {
  bucket = "resource fake"
  lifecycle {
    prevent_destroy = true
  }
}
data "aws_region" "current" {}
variable "region" {
  default = "us"
}
output "bucket" {
  value = aws_s3_bucket.logs.arn
}
module "vpc" {
  source = "./vpc"
}
provider "aws" {}
locals {
  name = "x"
}
`,
    defs: ["type aws_s3_bucket.logs // Where the logs go.", "type data.aws_region.current", "type variable.region", "type output.bucket", "type module.vpc", "type provider.aws"],
  },
  makefile: {
    source: `# fake:
CC := gcc
FLAGS = -O2
include rules.mk

# Builds it all.
all: build test
	$(CC) x
fmt lint: build
build:
	echo fake:
clean::
	rm -rf out
clean::
	rm -rf tmp
test:build
OUT:=out
out/app.o: app.c
	$(CC) -c app.c
%.o: %.c
	$(CC) -c $<
.PHONY: all
define recipe
endef
`,
    defs: ["fn all // Builds it all.", "fn fmt", "fn lint", "fn build", "fn clean", "fn test", "fn out/app.o", "fn recipe"],
  },
  just: {
    source: `# fake:
set shell := ["bash", "-c"]
import 'more.just'
name := "fake:"
alias b := build
export LEVEL := 'debug'
kind := if name == "x" { "a" } else { "b" }

# Builds one.
build target="x:y":
  cargo build
@test: build
  cargo test
run mode='a' to=target *args:
  ./run {{mode}}
_check-all value=(name / "b") shell=\`uname\`: test
`,
    defs: ["fn build // Builds one.", "fn test", "fn run", "fn _check-all"],
  },
  nix: {
    source: `# fake = x: x;
{ pkgs, lib ? import ./lib.nix, ... }:
let
  # Adds two.
  add = a: b: a + b;
  mkApp = { name, env ? { }, ... }: name;
  mkShell = args@{ name, ... }: name;
  lib.trim = s:
    s;
  long =
    { name
    , deps ? [ ]
    }:
    name;
  url = "fake = x: x";
  home = https://example.org;
  flake.url = github:owner/repo;
  limit = 10;
in { inherit add; }
`,
    defs: ["fn add // Adds two.", "fn mkApp", "fn mkShell", "fn lib.trim", "fn long"],
  },
  thrift: {
    source: `// struct Fake {}
namespace java app
include "shared.thrift"

/** One person. */
struct User {
  1: string name = "struct Fake {}"
}
union Id { 1: i64 number }
exception Missing { 1: string why }
enum Mode { READ = 1 }

service Users extends shared.Base {
  User get(1: string id) throws (1: Missing gone)
}
`,
    defs: ["type User // One person.", "type Id", "type Missing", "type Mode", "class Users"],
  },
  smithy: {
    source: `// structure Fake {}
$version: "2"
namespace app
use aws.protocols#restJson1

/// One person.
structure User {
  name: String = "structure Fake {}"
}
union Id { number: Long }
enum Mode { READ }
list Names { member: String }
@readonly
operation GetUser {
  input: User
}
service Users {
  operations: [GetUser]
}
resource Person { read: GetUser }
`,
    defs: ["type User // One person.", "type Id", "type Mode", "type Names", "class GetUser", "class Users", "type Person"],
  },
  stata: {
    source: `// program fake
capture program drop addone

// Adds one.
program define addone
  display "program fake"
  gen x = 1
end
program twice
end
`,
    defs: ["fn addone // Adds one.", "fn twice"],
  },
  sas: {
    source: `/* %macro fake; */
%include "lib.sas";

/* Adds two. */
%macro add(a, b);
  %put "%macro fake;";
%mend;
data out;
run;
`,
    defs: ["fn add // Adds two."],
  },
  janet: {
    source: `# (defn fake [])
(import json)
(defn- hidden [x] x)
(defn add
  "Adds two."
  [a b]
  (print "(defn fake [])")
  (+ a b))
(def limit 10)
(varfn later [] 1)
(defmacro twice [x] x)
`,
    defs: ["fn hidden", "fn add // Adds two.", "fn later", "fn twice"],
  },
  hy: {
    source: `; (defn fake [])
(import json)
(defn :async fetch [url] url)
(defn add [a b]
  "Adds two."
  (print "(defn fake [])")
  (+ a b))
(defn [staticmethod] make [] 1)
(defn :async :tp [T] #^ (get list T) rows [] 1)
(defn :async [retry]
  #^ int later [] 1)
(defmacro twice [x] x)
(defclass [dataclass] :tp [T] Cache []
  (defn get [self] 1))
`,
    defs: ["fn fetch", "fn add // Adds two.", "fn make", "fn rows", "fn later", "fn twice", "type Cache"],
  },
  nextflow: {
    source: `// process FAKE {
nextflow.enable.dsl = 2
include { ALIGN } from './align'

// Trims one sample.
process TRIM {
  input:
  path reads
  script:
  """
  process FAKE {
  """
}
workflow READS {
  take: samples
  main:
  TRIM(samples)
}
workflow {
  READS(channel.fromPath("*.fq"))
}
def Map<String, Object> opts = [:]
def add(a) { a }
def List<String> names(x) { x }
`,
    defs: ["fn TRIM // Trims one sample.", "fn READS", "fn add", "fn names"],
  },
  batchfile: {
    source: `@echo off
REM :fake
set "text=:fake"
call :build
goto :eof

:: Builds it.
:build
echo hi
exit /b
:clean.all
del out
`,
    defs: ["fn build // Builds it.", "fn clean.all"],
  },
};
