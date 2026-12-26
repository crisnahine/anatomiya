import { test } from "node:test";
import assert from "node:assert/strict";

import { ALL_DIMENSIONS } from "../plugins/anatomiya/lib/dimensions.mjs";
import { PAIRINGS, applyPairings } from "../plugins/anatomiya/lib/pairing.mjs";
import { parseAll } from "../plugins/anatomiya/lib/parse.mjs";
import { declOf, engineOf } from "../plugins/anatomiya/lib/langs.mjs";
import { parseLexicalFile } from "../plugins/anatomiya/lib/lexical-file.mjs";
import { needsRuby } from "./ruby-available.mjs";
import { REACT_HOOKS } from "../plugins/anatomiya/lib/dimensions-jsx.mjs";
import { COLUMN_TYPE, DATA_CALLS, FRAMEWORK } from "../plugins/anatomiya/lib/dimensions-rails.mjs";
import { EFFECT_HOOKS } from "../plugins/anatomiya/lib/dimensions-extra.mjs";
import { RUBY_ERROR } from "../plugins/anatomiya/lib/dimensions-ruby.mjs";
import { ROUTER_MODULES } from "../plugins/anatomiya/lib/dimensions-naming.mjs";

/**
 * One witness pair per dimension: the sources the declared predicate says are
 * applicable, and one holding the neighbouring construct that must not count.
 *
 * `applicability` is whatever `run` emitted, so the declared sentence is a
 * claim about the code and this is where the code has to agree with it. A
 * predicate that under-counts gives a ratio of 1.0 over a narrow set and reads
 * as a strong convention, which is the dangerous direction and the whole reason
 * the sentence is written down (C2).
 *
 * `applicable` is a list, and its length is the point. One source proves the
 * sentence names something and nothing more: narrowing `optional_chaining` from
 * six receiver names to one is a six-fold under-count of the row this contract
 * already names as the measured false-convention case, and a single `opts`
 * witness stays green straight through it. Where a sentence enumerates a set,
 * every member it names gets a source, or the sentence is only as true as the
 * one member somebody happened to write down.
 *
 * The inapplicable half is where the bugs live. It is the neighbouring
 * construct, not an empty file: a property key spelling a binding's name, a
 * rethrow inside a catch, an inner arrow whose try sits in the outer function's
 * byte range.
 *
 * Driven through `parseAll`, which is the seam the scan and the check both use.
 * Going at `dim.run` directly would test a function no caller calls that way.
 */
const WITNESSES = {
  // --- dimensions-base.mjs ---
  swallowed_error: {
    lang: "js",
    applicable: [`try { a() } catch (e) { }`, `try { a() } catch { }`],
    inapplicable: `export function f() { return 1 }`,
  },
  error_shape: {
    lang: "js",
    applicable: [
      `export function f() { throw new Error("x") }`,
      `export function g() { return { ok: true } }`,
      `export function h() { return Result.ok(1) }`,
      `export function i() { return err("x") }`,
      `export function j() { return Ok(1) }`,
      `export function k() { return { data: null, error: "x" } }`,
    ],
    inapplicable: [
      // A throw inside a catch is a rethrow, which is deliberate rather than a
      // policy violation, so it is not a site.
      `try { a() } catch (e) { throw e }`,
      // An error field beside a key no result carries is a message to display,
      // and React merges what getDerivedStateFromError returns into state.
      `export function useField(form) { return { label: "x", error: form.error } }`,
      `export class B { static getDerivedStateFromError(error) { return { error } } }`,
    ],
  },
  module_state_const: {
    lang: "js",
    applicable: [`let a = 1`, `const b = 2`],
    inapplicable: [
      // A binding in a loop head sits at module level by position and is not
      // module state.
      `for (let i = 0; i < 3; i++) { g(i) }`,
      // A `let` the file reassigns and one with no initialiser are both
      // bindings `const` cannot hold, so nobody chose the `let`.
      `let cache = null
export function warm() { cache = load() }`,
      `let container: HTMLDivElement
container = document.createElement("div")`,
    ],
  },
  async_error_handling: {
    lang: "js",
    // Every shape an async function comes in. Measured on this repository:
    // 202 of 250 async sites are arrows, so a predicate narrowed to the
    // declaration drops four fifths of them and states over the remainder.
    applicable: [
      `export async function f() { await g() }`,
      `export const f = async () => { await g() }`,
      `export class C { async m() { await g() } }`,
      `export const f = async function () { await g() }`,
      `export const o = { async m() { await g() } }`,
    ],
    inapplicable: `export function f() { return g() }`,
  },
  optional_chaining: {
    lang: "js",
    applicable: [
      `export const a = opts.value`,
      `export const a = options.value`,
      `export const a = params.value`,
      `export const a = props.value`,
      `export const a = config.value`,
      `export const a = input.value`,
    ],
    inapplicable: [
      // The declared blind spot, written as a test rather than as a comment: a
      // destructured optional carries none of the receiver names.
      `export function f({ value }) { return value }`,
      // `options?.retries = 3` is TS2779, so the conforming form does not exist.
      `function f(options) { options.retries = 3 }`,
    ],
  },

  // --- dimensions-extra.mjs ---
  function_style: {
    lang: "js",
    applicable: [`export function f() { return 1 }`, `export const g = () => 1`],
    // A method is a function that is not module state, and a file holding only
    // methods has made no module-level choice. Not a function nested in another
    // function: that file's outer function is itself a site, so it counts one
    // and the nesting is invisible in the total.
    inapplicable: [
      `export class C { m() { return 1 } }`,
      // An overload set has no arrow form: the signatures attach only to a
      // declaration, so the implementation carrying them made no choice.
      `export function f(x: string): string;\nexport function f(x: any): any { return x }`,
    ],
  },
  explicit_return_type: {
    lang: "js",
    applicable: [`export function f(): number { return 1 }`, `export const g = (): number => 1`],
    inapplicable: `function f(): number { return 1 }`,
  },
  type_only_import: {
    lang: "js",
    applicable: [
      `import { A } from "./a.ts"\nlet x: A`,
      `import A from "./a.ts"\nlet x: A`,
      `import * as A from "./a.ts"\nlet x: A.T`,
    ],
    inapplicable: [
      // Read as a value as well as a type, so which it is cannot be decided here.
      `import { A } from "./a.ts"\nlet x: A\nexport const y = A`,
    ],
  },
  import_extension: {
    lang: "js",
    applicable: [`import { a } from "./a.ts"`, `export { a } from "./a.ts"`],
    // A bare package specifier is not relative and names no file of ours.
    inapplicable: `import { a } from "node:fs"`,
  },
  hook_per_module: {
    lang: "js",
    // Each shape a hook is declared in, and the count the sentence promises:
    // the module is one site whether it exports one hook or four.
    applicable: [
      { source: `export const useOne = () => 1`, sites: 1 },
      { source: `export function useTwo() { return 2 }`, sites: 1 },
      { source: `export const useA = () => 1\nexport const useB = () => 2`, sites: 1 },
    ],
    inapplicable: [
      // Not a hook, and not exported.
      `export const listings = () => 1`,
      `const useLocal = () => 1`,
    ],
  },
  nullish_default: {
    lang: "js",
    applicable: [
      `export const a = b ?? 1`,
      `export const a = b || 1`,
      `export const a = b ?? []`,
      `export const a = b ?? {}`,
    ],
    inapplicable: [
      // A call on the right is a fallback branch, where the two operators are
      // not interchangeable.
      `export const a = b || c()`,
      // Nor are they in a mixed chain: `b || c ?? {}` is TS5076.
      `export const a = b || c || {}`,
    ],
  },
  non_null_assertion: {
    lang: "js",
    applicable: [`export const a = b!.c`, `export const a = b?.c`, `export const a = b?.()`],
    inapplicable: [
      `export const a = b.c`,
      // No `?.` form exists in a write position or for a bare assertion.
      `function g(o) { o!.r = 3 }`,
      `function f(x) { return x! }`,
      // Nor does one compile as an index or a computed key.
      `const a = ids[b!.c]`,
      `const a = { [b!.c]: 1 }`,
    ],
  },
  absent_is_null: {
    lang: "js",
    applicable: [
      `export function f() { return null }`,
      `export function f() { return undefined }`,
      `export const g = () => null`,
      `export const h = () => undefined`,
    ],
    // A bare return is a guard clause saying "stop here", not a spelling of an
    // absent value, and React refuses either spelling from an effect callback.
    inapplicable: [
      `export function f() { if (a) return\n  g() }`,
      `const C = () => { useEffect(() => { return null }, []) }`,
      `const D = () => { useLayoutEffect(() => { return undefined }, []) }`,
      `const E = () => { React.useInsertionEffect(() => null, []) }`,
    ],
  },
  iterate_with_for_of: {
    lang: "js",
    applicable: [`for (const x of xs) { g(x) }`, `xs.forEach((x) => g(x))`],
    // An indexed for loop is the third form the claim does not name.
    inapplicable: `for (let i = 0; i < xs.length; i++) { g(xs[i]) }`,
  },
  test_call_style: {
    lang: "js",
    applicable: [`test("a", () => {})`, `it("a", () => {})`, `test.each([1])("a", () => {})`],
    // A regex `.test()` is an ordinary value that happens to share the name.
    inapplicable: `export const ok = /x/.test("x")`,
  },
  assertion_style: {
    lang: "js",
    applicable: [`expect(a).toBe(1)`, `assert(a)`, `assert.strict.equal(a, 1)`],
    inapplicable: `export function f() { return 1 }`,
  },

  doc_comment_style: {
    lang: "js",
    // Every exported form the walker treats apart. The comment is deliberately
    // absent from most: applicability is about being a site, not conforming.
    applicable: [
      `export function fooBar() {}`,
      `export class OrderList {}`,
      `export const fetchAll = () => {}`,
      `export default function () {}`,
      `/** documented */\nexport function documented() {}`,
    ],
    inapplicable: `function local() {}\nexport const limit = 3;`,
  },

  // --- dimensions-capability.mjs ---
  route_logging: {
    lang: "js",
    // Each direct form, and each import shape a wrapper binding arrives in.
    applicable: [
      `console.log("x")`,
      `console.error("x")`,
      `import logger from "./logger.js"; logger.info("x")`,
      `import { log } from "./logging.ts"; log("x")`,
      `import * as log from "../shared/Logger.ts"; log.warn("x")`,
    ],
    inapplicable: `import winston from "winston"; winston.info("x")`,
  },
  route_network: {
    lang: "js",
    applicable: [
      `const a = await fetch("/x")`,
      `import axios from "axios"; await axios.get("/y")`,
      `import { api } from "./api-client.ts"; await api.get("/z")`,
      `import { request } from "./http.ts"; await request("/z")`,
    ],
    inapplicable: `import got from "got"; await got("/x")`,
  },
  route_env: {
    lang: "js",
    applicable: [
      `const a = process.env.PORT`,
      `const b = process.env["PORT"]`,
      `import { config } from "./config.ts"; const c = config.port`,
      `import settings from "./settings.js"; const d = settings.db.host`,
    ],
    inapplicable: `const e = process.argv[2]`,
  },

  // --- dimensions-naming.mjs ---
  function_naming_case: {
    // Read as JSX, because two of the exclusions the sentence names are about
    // elements and the `.ts` grammar reads `<div />` as a type assertion.
    lang: "jsx",
    // Every form the walker treats apart: a declaration, an arrow bound to a
    // const, a function expression bound to a const, in each spellable class.
    applicable: [
      `function fooBar() {}`,
      `function foo_bar() {}`,
      `const FooBar = () => {}`,
      `const fetchAll = function () {}`,
    ],
    // A single lowercase word matches every class and votes for none, and a
    // nested function is not module level. The last two are components, whose
    // names JSX decides: one hands out an element, one this file renders.
    inapplicable: [
      `function outer() { function innerName() {} }`,
      `function CardBox() { return on ? <div /> : null }`,
      `function SideBar() { return null }\nconst page = <SideBar />`,
    ],
  },
  exported_symbol_case: {
    lang: "jsx",
    applicable: [
      `export function fooBar() {}`,
      `export const my_thing = 1`,
      `export const doThing = () => {}`,
      `export default function fooBar() {}`,
    ],
    // A class and a type declaration are the other two rows' sites; an
    // anonymous default export and a renaming specifier are nobody's; and a
    // component's name is JSX's to decide, the same exclusion its sibling row
    // reads.
    inapplicable: [
      `export class OrderList {}`,
      `export type UserShape = { id: string }`,
      `export default function () {}`,
      `const plain = 1; export { plain as renamedThing }`,
      `export const UserCard = ({ n }) => (n ? <div>{n}</div> : null)`,
    ],
  },
  exported_class_case: {
    lang: "js",
    applicable: [`export class OrderList {}`, `export const Foo = class {}`, `export default class Foo {}`],
    inapplicable: [`export function fooBar() {}`, `export default class {}`],
  },
  exported_type_case: {
    lang: "js",
    applicable: [`export interface IFoo { a: string }`, `export type UserShape = { id: string }`, `export enum Color { Red, Green }`],
    inapplicable: `export class OrderList {}`,
  },
  extends_base: {
    lang: "js",
    // Both spellings of a superclass the sentence names, on both class forms.
    applicable: [
      `export class A extends B {}`,
      `export class C extends React.Component {}`,
      `export const D = class extends Foo.Bar.Baz {}`,
    ],
    // A class naming no superclass has nothing to vote with.
    inapplicable: `export class E {}`,
  },
  interface_prefix: {
    lang: "js",
    applicable: [`export interface IFoo { a: string }`, `export interface Comment { a: string }`],
    // A type alias is the other row's construct, and a name opening on three
    // capitals votes for neither a prefix letter nor for carrying none.
    inapplicable: [`export type TBar = 1`, `export interface IOStream { a: string }`],
  },
  type_alias_prefix: {
    lang: "js",
    applicable: [`export type TBar = 1`, `export type Plain = 2`],
    inapplicable: [`export interface IFoo { a: string }`, `export type TQRScannerStep = 1`],
  },

  url_segment_case: {
    lang: "jsx",
    // Each form the walker reads apart: a route object's path in a file that
    // imports a router or is named for its routes, and a Route element's path.
    applicable: [
      `import { Route } from "react-router-dom"\nexport const routes = [{ path: "/support-tickets/:id?", element: null }]`,
      `import { Route } from "react-router-dom"\nexport const routes = [{ path: \`/saved_cards\`, component: Page }]`,
      { source: `export const routes = [{ path: "/user-dashboard", children: [] }]`, rel: "src/routes.tsx" },
      `export const page = <PrivateRoute path="/contact-us/:slug" />`,
    ],
    // A path key outside a router file, a link, a parameter, a single word, a
    // path built at run time, and a path on a non-route element.
    inapplicable: [
      `export const files = [{ path: "/user-data/x" }]`,
      `import { Route } from "react-router-dom"\nexport const upload = { path: "/upload-dir", cookie: { path: "/session-scope" } }`,
      `export const c = <Link to="/user-dashboard" />`,
      `export const d = <a href="/my-account">x</a>`,
      `import { Route } from "react-router-dom"\nexport const r = [{ path: "/:user_id/*" }]`,
      `import { Route } from "react-router-dom"\nexport const r = [{ path: "/members/roster" }]`,
      `import { Route } from "react-router-dom"\nconst id = 1\nexport const r = [{ path: \`/item-list/\${id}\` }]`,
      `export const e = <Tab path="/some-tab" />`,
    ],
  },

  // --- dimensions-jsx.mjs ---
  hook_call_style: {
    lang: "jsx",
    applicable: [
      `import { useState } from "react"\nexport function C() { const [a] = useState(1); return <p>{a}</p> }`,
      `export function C() { const [a] = React.useState(1); return <p>{a}</p> }`,
    ],
    // Another library's method that happens to share a hook's name.
    inapplicable: `export function C() { const a = store.useState(1); return <p>{a}</p> }`,
  },
  handler_is_named: {
    lang: "jsx",
    applicable: [
      `export function C() { return <button onClick={() => g()} /> }`,
      `export function C() { return <button onClick={g} /> }`,
      `export function C() { return <button onClick={this.g} /> }`,
    ],
    // A bind call is the third form the claim does not name.
    inapplicable: `export function C() { return <button onClick={g.bind(null, 1)} /> }`,
  },
  spread_on_component: {
    lang: "jsx",
    // "once per spread attribute rather than once per element" is a count, and
    // a non-zero assertion proves nothing about it.
    applicable: [{ source: `export function C(p) { return <Child {...p} {...q} /> }`, sites: 2 }],
    inapplicable: [
      `export function C(p) { return <Child a={p.a} /> }`,
      // Something has to reach the DOM, and a rest element is by definition the
      // props nobody named, so there is no list to write out instead.
      `export function C({ children, ...rest }) { return <button {...rest}>{children}</button> }`,
    ],
  },
  text_translated: {
    lang: "jsx",
    applicable: `import { useTranslation } from "react-i18next"\nexport function C() { const { t } = useTranslation(); return <p>Hello {t("x")}</p> }`,
    // No translation layer in the file, so a repository without one produces no
    // sites rather than a directory of zeros.
    inapplicable: `export function C() { return <p>Hello</p> }`,
  },
  handler_memoised: {
    lang: "jsx",
    applicable: `export function C() { const h = () => g(); return <Child onX={h} /> }`,
    // Received rather than created here, so it was decided where the value was
    // made.
    inapplicable: `export function C({ h }) { return <Child onX={h} /> }`,
  },

  // --- dimensions-ruby.mjs ---
  rescue_uses_error: {
    lang: "ruby",
    applicable: [
      `begin\n  a\nrescue => e\nend`,
      { source: `begin\n  a\nrescue A => e\n  b\nrescue B => e\n  c\nend`, sites: 2 },
    ],
    inapplicable: `def f\n  1\nend`,
  },
  record_lookup: {
    lang: "ruby",
    applicable: [`User.find_by(id: 1)`, `User.find(1)`, `User.find_by!(id: 1)`],
    inapplicable: [
      // Enumerable#find takes a block and is a different method despite the name.
      `xs.find { |x| x.ok? }`,
      // `find!` is not an ActiveRecord method at all.
      `User.find!(1)`,
    ],
  },
  model_callbacks: {
    lang: "ruby",
    applicable: `class User < ApplicationRecord\nend`,
    inapplicable: `class Plain\nend`,
  },
  service_result_shape: {
    lang: "ruby",
    applicable: [
      `class S\n  def call\n    1\n  end\nend`,
      `class S\n  def self.call\n    1\n  end\nend`,
      `class S\n  def call\n    user.update!(a: 1)\n  end\nend`,
      `class S\n  def perform\n    1\n  end\nend`,
      `class S\n  def execute\n    1\n  end\nend`,
      `class S\n  def run\n    1\n  end\nend`,
      `module S\n  def self.call\n    1\n  end\nend`,
    ],
    inapplicable: [
      // A helper method is not an entry point, so counting it would charge every
      // raise in the repository.
      `class S\n  def helper\n    raise "x"\n  end\nend`,
      // A def on any other receiver belongs to that object, not to this class.
      // Widening the guard rather than narrowing it leaves every applicable
      // witness passing, so the other direction needs its own source.
      `class S\n  def other.call\n    1\n  end\nend`,
      // A Sidekiq job that returns instead of raising is acked as successful.
      `class W\n  include Sidekiq::Worker\n  def perform(id)\n    raise Retryable\n  end\nend`,
    ],
  },
  keyword_params: {
    lang: "ruby",
    applicable: [
      `def f(a:, b:, c:)\nend`,
      `def f(a, b, c)\nend`,
      `def f(a, b, c:)\nend`,
      `def f(a = 1, b = 2, c = 3)\nend`,
      `def f(a, *rest, b, c)\nend`,
    ],
    inapplicable: [
      // Two arguments read fine positionally; the convention starts at three.
      `def f(a, b)\nend`,
      // Three methods their own callers reach positionally.
      `class W\n  include Sidekiq::Worker\n  def perform(a, b, c)\n  end\nend`,
      `class V < ActiveModel::EachValidator\n  def validate_each(record, attribute, value)\n  end\nend`,
      `class S\n  def []=(a, b, c)\n  end\nend`,
    ],
  },
  zone_aware_time: {
    lang: "ruby",
    applicable: [
      `Time.now`, `DateTime.now`, `Date.today`,
      `Time.new(2026, 8, 20, 9, 0, 0, '-08:00')`, `DateTime.new(2026, 8, 20, 9, 0, 0, 'PST')`,
      `Time.current`, `Date.current`, `DateTime.current`,
      `Time.zone.now`, `Time.zone.today`,
      `Time.zone.local(2026, 8, 20)`, `Time.zone.parse("2026-08-20")`, `Time.zone.at(0)`,
      `Time.local(2026, 8, 20)`, `Time.parse("2026-08-20")`, `Time.at(0)`,
    ],
    inapplicable: `def f\n  1\nend`,
  },

  logger_over_puts: {
    lang: "ruby",
    applicable: [
      `puts "x"`,
      `pp result`,
      `warn "careful"`,
      `logger.info("x")`,
      `Rails.logger.warn("x")`,
      `@logger.debug("x")`,
      `logger.error("x")`,
      `logger.fatal("x")`,
      `logger.unknown("x")`,
      `logger.add(1, "x")`,
      `logger.log(1, "x")`,
      `logger.tagged("a") { 1 }`,
      `logger << "x"`,
    ],
    inapplicable: [
      `compute(1)`,
      // Configuring the logger writes nothing through it.
      `Rails.logger.level = :info`,
      `config.logger.formatter = ::Logger::Formatter.new`,
    ],
  },
  http_through_client: {
    lang: "ruby",
    applicable: [
      `Net::HTTP.get(uri)`,
      `URI.open("https://x")`,
      `ApiClient.get("/x")`,
      `client.post("/y")`,
      `@client.post("/y")`,
      `Net::HTTP::Get.new(uri)`,
      `RestClient::Request.execute(method: :get, url: u)`,
      `HttpClientV2.get("/x")`,
    ],
    inapplicable: [
      `record.save`,
      // An error or cookie class under a library's namespace sends nothing.
      `raise HTTParty::Error.new("x")`,
      `HTTParty::CookieHash.new`,
      `Faraday::TimeoutError.new("x")`,
      `OauthClientStore.fetch(id)`,
      `request_params.delete(:id)`,
      `Faraday::ConnectionFailed.new("x")`,
      `RestClient::Exceptions::Timeout.new`,
      `redis_client.get(id)`,
      `pg_client.execute(sql)`,
    ],
  },
  strong_params_style: {
    lang: "ruby",
    // The three calls a filter starts from, bare or off a local named params.
    applicable: [
      `class C\n  def a\n    params.require(:x).permit(:y)\n  end\nend`,
      `class C\n  def a\n    params.permit(:y)\n  end\nend`,
      `class C\n  def a\n    params.expect(x: [:y])\n  end\nend`,
      `def a(params)\n  params.permit(:y)\nend`,
    ],
    // A read filters nothing, and permit off another receiver is not params.
    inapplicable: [
      `class C\n  def a\n    params[:id]\n    params.fetch(:page, 1)\n  end\nend`,
      `class C\n  def a\n    other.permit(:y)\n    Gem.require(:z)\n  end\nend`,
    ],
  },
  spec_type_declared: {
    lang: "ruby",
    applicable: [
      { source: `RSpec.describe Article, type: :model do\nend`, rel: "spec/models/article_spec.rb" },
      { source: `describe ArticlesController do\nend`, rel: "spec/controllers/articles_spec.rb" },
      // A describe inside another is part of the outer one's site.
      { source: `RSpec.describe Article, type: :model do\n  describe "#a" do\n  end\nend`, rel: "spec/models/a_spec.rb", sites: 1 },
    ],
    // One with no block, and a describe outside a spec file.
    inapplicable: [
      { source: `describe "x"`, rel: "spec/models/b_spec.rb" },
      { source: `RSpec.describe Article do\nend`, rel: "app/models/article.rb" },
    ],
  },
  route_segment_case: {
    lang: "ruby",
    applicable: [
      `Rails.application.routes.draw do\n  get "saved-searches/:id" => "s#show"\nend`,
      `Rails.application.routes.draw do\n  get "user-dashboard", to: "d#show"\nend`,
      `Rails.application.routes.draw do\n  namespace :team_tools\nend`,
      `Rails.application.routes.draw do\n  scope "staff-tools" do\n  end\nend`,
      `Rails.application.routes.draw do\n  resources :audit_logs\nend`,
      `Rails.application.routes.draw do\n  resource :credit_card, path: "credit-card"\nend`,
    ],
    // A route call outside a draw block, a scope naming a module, and a
    // parameter or a single word, none of which is a segment anybody named.
    inapplicable: [
      `class C\n  def x\n    get "user-list"\n  end\nend`,
      `Rails.application.routes.draw do\n  scope module: "admin_tools" do\n  end\nend`,
      `Rails.application.routes.draw do\n  get ":user_id/*rest"\n  resources :users\nend`,
    ],
  },
  class_base: {
    lang: "ruby",
    applicable: [
      `class A < ApplicationController\nend`,
      `class B < ActionController::Base\nend`,
      // The omission: a top-level class naming no superclass at all.
      `class C\nend`,
    ],
    inapplicable: [
      // A superclass naming no constant is still a superclass somebody chose,
      // and `ActiveRecord::Migration[7.2]` is the commonest of them.
      `class M < ActiveRecord::Migration[7.2]\nend`,
      // Ruby refuses to raise a class that is not an Exception, so an error
      // class cannot inherit whatever the area learned.
      `class E < StandardError\nend`,
      `class F < Errno::ENOENT\nend`,
    ],
  },
  module_include: {
    lang: "ruby",
    applicable: [
      `class W\n  include Sidekiq::Worker\nend`,
      `module M\n  include Enumerable\nend`,
      // The sentence says once per constant, and `include A, B` is where that
      // is either true or a half count.
      { source: `class W\n  include A, B\nend`, sites: 2 },
      // The class body is the site, so one declaring no mixin is a site too. An
      // include inside a method runs when the method does and declares nothing,
      // which leaves the body bare rather than outside the count.
      `class Forgot\nend`,
      `class Late\n  def go\n    include Foo\n  end\nend`,
      // A class written in two parts is one class, and the part carrying the
      // mixins is where it declared them: one site, not a second bare one.
      { source: `class BWorker\n  include Sidekiq::Worker\nend\n\nclass BWorker\n  def perform\n  end\nend`, sites: 1 },
    ],
    inapplicable: [
      // A module declaring nothing is namespacing, which is what modules are
      // for. One declaring an include composed a mixin and is in the applicable
      // half above.
      `module Namespace\nend`,
      // A subclass can be handed the mixin by its base, so its bare body is not
      // the forgotten include.
      `class BustCacheWorker < BustCacheBaseWorker\n  def perform\n  end\nend`,
      // A class inside a class is that class's helper, not a peer of the ones
      // the claim is about.
      `class Policy < Service::PolicyBase\n  class Strategy\n  end\nend`,
      // `prepend` puts the module ahead of the class rather than behind it, so
      // the body declared a mixin and has forgotten nothing.
      `class PWorker\n  prepend Sidekiq::Worker\nend`,
      // Not a body at all, so there is nothing for the sentence to be about.
      `include TopLevel`,
    ],
  },

  // --- dimensions-rails.mjs ---
  migration_reversible: {
    lang: "ruby",
    applicable: [
      `class M < ActiveRecord::Migration[7.0]\n  def change\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def up\n  end\n  def down\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def down\n  end\nend`,
      // A constant named for its table or as an option value reads no row.
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    add_column ActiveStorage::Blob.table_name, :a, :string\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    add_column :t, :a, :string, default: Kind::Basic\n  end\nend`,
    ],
    inapplicable: [
      // A helper-only migration class has made no choice about reversibility.
      `class M < ActiveRecord::Migration[7.0]\n  def helper\n  end\nend`,
      // A migration that rewrites rows cannot answer this claim however it is
      // written: `change` auto-inverts only a closed set of schema commands.
      `class M < ActiveRecord::Migration[7.0]\n  def up\n    Prompt.find_by(key: 'x').update!(body: 'y')\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def up\n    ActiveStorage::Blob.update_all(x: 1)\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def up\n    ActiveRecord::SchemaMigration.delete_all\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def up\n    stale(User).update_all(x: 1)\n  end\n  def stale(m) = m.where(a: 1)\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def up\n    stale(model: User).update_all(x: 1)\n  end\n  def stale(model:) = model.where(a: 1)\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def up\n    exec_update "UPDATE t SET a = 1"\n  end\n  def down\n  end\nend`,
      // A command outside the set change inverts has no conforming form.
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    change_column :t, :a, :text\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def up\n    execute "CREATE INDEX i ON t (a)"\n  end\n  def down\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    remove_check_constraint :t, name: "chk"\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    retype\n  end\n  def retype\n    change_column :t, :a, :text\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    exec_query "CREATE INDEX i ON t (a)"\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    send(:change_column, :t, :a, :text)\n  end\nend`,
    ],
  },
  migration_schema_only: {
    lang: "ruby",
    applicable: `class M < ActiveRecord::Migration[7.0]\n  def change\n    User.update_all(x: 1)\n  end\nend`,
    inapplicable: `class Plain\n  def change\n  end\nend`,
  },
  column_null_declared: {
    lang: "ruby",
    applicable: [
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    create_table :users do |t|\n      t.string :name, null: false\n    end\n  end\nend`,
    ],
    // Each exclusion the sentence names: two that alter a column which already
    // exists, two whose nullability the writer did not choose, and two that add
    // a column to a table the migration did not create, where `null: false`
    // without a default raises PG::NotNullViolation on a populated table.
    inapplicable: [
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    add_column :users, :name, :string, null: false\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    change_table :users do |t|\n      t.string :name, null: false\n    end\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    change_column :users, :name, :text\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    change_column_null :users, :name, false\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    create_table :users do |t|\n      t.timestamps\n    end\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    create_table :users do |t|\n      t.references :org\n    end\n  end\nend`,
    ],
  },
  table_primary_key_declared: {
    lang: "ruby",
    applicable: `class M < ActiveRecord::Migration[7.0]\n  def change\n    create_table :users, id: :uuid do |t|\n    end\n  end\nend`,
    inapplicable: `class M < ActiveRecord::Migration[7.0]\n  def change\n    drop_table :users\n  end\nend`,
  },
  reference_foreign_key: {
    lang: "ruby",
    applicable: [
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    add_reference :posts, :user, foreign_key: true\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    create_table :posts do |t|\n      t.references :user, foreign_key: true\n    end\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    add_belongs_to :posts, :user, foreign_key: true\n  end\nend`,
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    create_table :posts do |t|\n      t.belongs_to :user, foreign_key: true\n    end\n  end\nend`,
    ],
    inapplicable: [
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    add_column :posts, :title, :string\n  end\nend`,
      // ActiveRecord refuses a foreign key on a polymorphic relation.
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    add_reference :comments, :owner, polymorphic: true\n  end\nend`,
    ],
  },

  // --- dimensions-tree.mjs ---
  // One row speaks several languages, so a witness names its own where it is not the row's first.
  caught_error_used: {
    lang: "php",
    applicable: [
      { source: `<?php\ntry { a(); } catch (E $e) { } catch (F $f) { log($f); }\n`, sites: 2 },
      { lang: "java", source: `class A {\n    void m() {\n        try { a(); } catch (E e) { } catch (F e) { b(); }\n    }\n}\n`, sites: 2 },
      { lang: "python", source: `try:\n    a()\nexcept E as e:\n    pass\n` },
      { lang: "csharp", source: `class A {\n    void M() {\n        try { B(); } catch (E e) { }\n    }\n}\n` },
      { lang: "kotlin", source: `fun m() {\n    try { a() } catch (e: E) { }\n}\n` },
    ],
    inapplicable: [
      // A try that only cleans up catches nothing.
      `<?php\ntry { a(); } finally { b(); }\n`,
      // A type and no name: the handler used what it was given.
      `<?php\ntry { a(); } catch (E) { } catch (A | B) { return null; }\n`,
      { lang: "java", source: `class A {\n    void m() {\n        try { a(); } finally { b(); }\n    }\n}\n` },
      { lang: "python", source: `try:\n    a()\nexcept E:\n    pass\nexcept F as _:\n    pass\n` },
      { lang: "csharp", source: `class A {\n    void M() {\n        try { B(); } catch (E) { }\n    }\n}\n` },
      { lang: "kotlin", source: `fun m() {\n    try { a() } catch (_: E) { }\n}\n` },
    ],
  },
  callable_naming_case: {
    lang: "python",
    applicable: [
      `def total_price():
    pass
`,
      { source: `class A:
    def keyPress(self):
        def _to_text():
            pass
`, sites: 2 },
      { lang: "php", source: `<?php
class A
{
    function get_name() {}
}
` },
    ],
    inapplicable: [
      `class A:
    def __init_subclass__(cls):
        pass

    def run(self):
        pass
`,
      { lang: "php", source: `<?php
function array_first() {}
` },
      { lang: "php", source: `<?php
class A
{
    function __callStatic($n, $a) {}
}
` },
    ],
  },
  class_inherits: {
    lang: "python",
    applicable: [
      `class A(models.Model):\n    pass\n`,
      { lang: "php", source: `<?php\nclass A extends Base {}\n` },
      { lang: "java", source: `class A extends Base {}\n` },
      { lang: "csharp", source: `class A : Base, IThing {}\n` },
      { lang: "kotlin", source: `class A : Base(), Thing\n` },
    ],
    inapplicable: [
      // A class naming no base, or naming only what is no class it inherits.
      `class A:\n    pass\n\n\nclass B(object):\n    pass\n`,
      { lang: "php", source: `<?php\ninterface J extends K {}\n` },
      { lang: "java", source: `class A implements I {}\n` },
      { lang: "csharp", source: `class A : IThing {}\n` },
      { lang: "kotlin", source: `class A : Thing\n` },
    ],
  },
  logger_over_print: {
    lang: "python",
    applicable: [
      { source: `def f():\n    print("x")\n    logger.info("y")\n`, sites: 2 },
      { lang: "php", source: `<?php\necho "x";\n` },
      { lang: "java", source: `class A { void f() { System.out.println(1); } }\n` },
      { lang: "csharp", source: `class A { void F() { _logger.LogWarning("x"); } }\n` },
      { lang: "rust", source: `fn f() { println!("x"); }\n` },
      { lang: "kotlin", source: `fun f() {\n    println(1)\n}\n` },
      { lang: "go", source: `package a\n\nfunc f() {\n\tfmt.Println(1)\n}\n` },
    ],
    inapplicable: [
      // Setting a logger up writes nothing.
      `def f():\n    logging.basicConfig(level=1)\n`,
      { lang: "rust", source: `fn f() { vec![1]; }\n` },
      { lang: "java", source: `class A { void f() { out.println(1); } }\n` },
      { lang: "go", source: `package a\n\nfunc f() string {\n\treturn fmt.Sprintf("x")\n}\n` },
    ],
  },
  public_doc_comment: {
    lang: "python",
    applicable: [
      `def run():\n    pass\n`,
      `class A:\n    def run(self):\n        pass\n`,
      { lang: "go", source: `package a\n\nfunc Run() {}\n` },
      { lang: "go", source: `package a\n\nfunc (t T) Run() {}\n` },
      { lang: "rust", source: `pub fn run() {}\n` },
      { lang: "php", source: `<?php\nfunction run() {}\n` },
      { lang: "php", source: `<?php\nclass A\n{\n    function run() {}\n\n    public function walk() {}\n}\n`, sites: 2 },
      { lang: "kotlin", source: `fun run() {}\n\nclass A {\n    public fun walk() {}\n}\n`, sites: 2 },
      { lang: "java", source: `class A {\n    public void run() {}\n}\n` },
      { lang: "java", source: `interface A {\n    void run();\n}\n` },
      { lang: "csharp", source: `class A\n{\n    public void Run() { }\n}\n` },
      { lang: "csharp", source: `interface IA\n{\n    void Run();\n}\n` },
    ],
    inapplicable: [
      `def _run():\n    pass\n`,
      // A function inside a function is nobody's to call.
      `def _run():\n    def inner():\n        pass\n`,
      { lang: "go", source: `package a\n\nfunc run() {}\n` },
      { lang: "go", source: `package a\n\nfunc (b *binding) Bind() {}\n` },
      // The stubs of an overload set, and a property's setter and deleter.
      `from typing import overload\n\n\n@overload\ndef run(a: int) -> int: ...\n@overload\ndef run(a: str) -> str: ...\n`,
      `class A:\n    @_size.setter\n    def size(self, value):\n        pass\n\n    @_size.deleter\n    def size(self):\n        pass\n`,
      { lang: "rust", source: `fn run() {}\n\npub(crate) fn walk() {}\n\npub(super) fn crawl() {}\n` },
      { lang: "rust", source: `#[cfg(test)]\nmod tests {\n    pub fn helper() {}\n}\n` },
      { lang: "rust", source: `#[doc(hidden)]\npub fn run() {}\n\n#[test]\npub fn works() {}\n` },
      { lang: "rust", source: `pub trait T {\n    fn required(&self);\n\n    fn provided(&self) {}\n}\n` },
      { lang: "kotlin", source: `actual fun run() {}\n` },
      { lang: "php", source: `<?php\nclass A\n{\n    private function run() {}\n\n    protected function walk() {}\n}\n` },
      { lang: "php", source: `<?php\n$a = new class {\n    public function run() {}\n};\n` },
      { lang: "kotlin", source: `private fun run() {}\n\ninternal fun walk() {}\n\nclass A {\n    protected fun crawl() {}\n\n    override fun toString(): String = ""\n}\n` },
      { lang: "kotlin", source: `val r = object : Runnable {\n    fun extra() {}\n}\n` },
      { lang: "java", source: `class A {\n    void run() {}\n\n    private void walk() {}\n\n    protected void crawl() {}\n\n    @Override\n    public String toString() { return ""; }\n}\n` },
      { lang: "java", source: `interface A {\n    private void run() {}\n}\n` },
      { lang: "java", source: `class A {\n    Runnable r = new Runnable() {\n        public void run() {}\n    };\n}\n` },
      { lang: "csharp", source: `class A\n{\n    void Run() { }\n\n    internal void Walk() { }\n\n    protected void Crawl() { }\n\n    public override string ToString() { return ""; }\n}\n` },
    ],
  },
  declared_return_type: {
    lang: "python",
    applicable: [
      `def f():\n    pass\n`,
      { source: `class A:\n    def f(self):\n        def g() -> int:\n            return 1\n        return g\n`, sites: 2 },
      { lang: "php", source: `<?php\nfunction f() {}\n` },
      { lang: "php", source: `<?php\ninterface A\n{\n    public function f();\n\n    public function __toString();\n}\n`, sites: 2 },
    ],
    inapplicable: [
      `class A:\n    def __init__(self):\n        pass\n\n    def __eq__(self, other):\n        return True\n`,
      `f = lambda: 1\n`,
      { lang: "php", source: `<?php\nclass A\n{\n    public function __construct() {}\n\n    public function __destruct() {}\n}\n` },
      { lang: "php", source: `<?php\n$f = function () { return 1; };\n$g = fn () => 1;\n` },
    ],
  },
  endpoint_segment_case: {
    lang: "python",
    // Each form apart: a decorator, Django's path, a prefix, a Spring mapping, an ASP.NET attribute and a minimal API, a Rust attribute and a router call.
    applicable: [
      `@router.get("/saved-items/{id}")\ndef a():\n    pass\n`,
      { source: `from django.urls import path\n\nurlpatterns = [path("audit_logs/<int:pk>/", v)]\n` },
      { source: `bp = Blueprint("admin", __name__, url_prefix="/team-members")\n` },
      { lang: "java", source: `class A {\n    @GetMapping({"/saved-items", "/audit-logs"})\n    void a() {}\n}\n`, sites: 2 },
      { lang: "csharp", source: `class A\n{\n    [HttpGet("saved-items/{id:int}")]\n    public void B() { }\n}\n` },
      { lang: "csharp", source: `class P\n{\n    void M()\n    {\n        app.MapGet("/saved-items", h);\n    }\n}\n` },
      { lang: "rust", source: `#[get("/saved-items/<id>")]\nfn a() {}\n` },
      { lang: "rust", source: `fn r() -> Router {\n    Router::new().route("/saved-items", get(h))\n}\n` },
    ],
    // A path with no word of two words, a regular expression, a path built at run time, a client's call, and a test tree.
    inapplicable: [
      `@router.get("/users/{id}")\ndef a():\n    pass\n`,
      `from django.urls import re_path\n\nurlpatterns = [re_path(r"^audit_logs/$", v)]\n`,
      `@router.get(f"/saved-items/{x}")\ndef a():\n    pass\n`,
      `requests.get("/saved-items")\n`,
      { source: `@router.get("/saved-items")\ndef a():\n    pass\n`, rel: "tests/support/views.py" },
      { lang: "java", source: `class A {\n    @GetMapping(BASE + "/saved-items")\n    void a() {}\n}\n` },
      { lang: "csharp", source: `class P\n{\n    void M()\n    {\n        app.MapGet($"/saved-items/{a}", h);\n    }\n}\n` },
      { lang: "rust", source: `fn b() {\n    map.get("/saved-items");\n}\n` },
    ],
  },

  // --- dimensions-lexical.mjs ---
  file_opening: {
    lang: "swift",
    applicable: [
      { source: `// Copyright 2026 A\nimport B\n`, sites: 1 },
      `// Reads the cache.\nimport B\n`,
      `import B\n`,
      { lang: "shell", source: `#!/bin/sh\n# Builds it.\nmake\n`, sites: 1 },
      { lang: "c", source: `/* SPDX-License-Identifier: MIT */\nint a;\n` },
    ],
    inapplicable: [`\n\n`, { lang: "shell", source: `#!/bin/sh\n` }],
  },
  header_guard: {
    lang: "c",
    applicable: [
      { rel: "src/a.h", source: `/* A. */\n#pragma once\nint a(void);\n`, sites: 1 },
      { rel: "src/b.h", source: `#ifndef B_H\n#define B_H\nint b(void);\n#endif\n`, sites: 1 },
      { rel: "src/c.hpp", lang: "cpp", source: `#if !defined(C_H)\n#define C_H\n#endif\n` },
      { rel: "src/h.hh", lang: "cpp", source: `#pragma once\nint h(int a);\n` },
      { rel: "src/i.tcc", lang: "cpp", source: `\ufeff#pragma once\nint i(int a);\n`, sites: 1 },
    ],
    inapplicable: [
      { rel: "src/d.h", source: `int d(void);\n` },
      // Two names: a feature test, and no guard.
      { rel: "src/e.h", source: `#ifndef HAVE_E\n#define E 1\n#endif\n` },
      { rel: "src/f.c", source: `#pragma once\nint f;\n` },
      { rel: "src/g.h", source: `/*\n#pragma once\n*/\nint g;\n` },
    ],
  },
  definition_naming_case: {
    lang: "c",
    applicable: [
      { source: `int read_name(void) { return 0; }\nint _readName(void) { return 0; }\n`, sites: 2 },
      { lang: "shell", source: `read_name() { :; }\n` },
      { lang: "cpp", source: `class A {\n  void readName() { }\n};\n`, sites: 1 },
      { source: `int return_value(void) { return 0; }\n`, sites: 1 },
      { lang: "zig", source: `fn readName(a: u8) u8 {\n    return a;\n}\n`, sites: 1 },
    ],
    inapplicable: [
      `int read(void) { return 0; }\n`,
      `int READ_NAME(void) { return 0; }\n`,
      { lang: "cpp", source: `class ReadName {\n  ReadName() { }\n};\n` },
      { lang: "cpp", source: `Outer::ReadName::ReadName(int a) : a_(a) {\n}\n` },
      { lang: "cpp", source: `class Outer::ReadName {\n  ReadName(int a) : a_(a) {}\n};\n` },
      { lang: "cpp", source: `struct promise_type {\n  Task get_return_object() { return {}; }\n  void unhandled_exception() {}\n};\n` },
      { lang: "zig", source: `pub fn RingBuffer(comptime T: type, comptime size: usize) type {\n    return struct { a: [size]T };\n}\n` },
      `int DllMain(void) { return 1; }\n`,
      { lang: "cpp", source: `extern "C" int LLVMFuzzerTestOneInput(const uint8_t *data, size_t size) {\n  return 0;\n}\n` },
      { rel: "tests/test_read_name.c", source: `int read_name(void) { return 0; }\n` },
    ],
  },
  script_stops_on_error: {
    lang: "shell",
    applicable: [`#!/bin/sh\nmake\n`, `#!/usr/bin/env bash\nset -euo pipefail\n`, `#!/bin/bash -e\nmake\n`, `#!/bin/bash\nset -o errexit\nmake\n`, `#!/bin/zsh\nmake\n`],
    inapplicable: [`# sourced\nread_name() { :; }\n`, `#!/usr/bin/env python3\n`],
  },
  type_base: {
    lang: "swift",
    applicable: [
      `class A: Base {}\n`,
      { source: `enum A: Int, Codable {\n  case b\n}\n`, sites: 1 },
      { lang: "dart", source: `class A extends Base {}\n` },
      { lang: "elixir", source: `defmodule A do\n  use GenServer\nend\n` },
    ],
    inapplicable: [`class A {}\n`, `func a() {}\n`, `enum A: String {\n  case b\n}\n`, { rel: "Tests/ATests.swift", source: `import XCTest\nclass ATests: XCTestCase {\n  func testA() {}\n}\n` }],
  },
  function_doc_comment: {
    lang: "swift",
    applicable: [
      { source: `func a() {}\n\nclass B {\n  /// Runs.\n  func c() {}\n}\n`, sites: 2 },
      { lang: "shell", source: `# Builds.\nbuild() { :; }\n` },
      { lang: "clojure", source: `(defn add\n  "Adds."\n  [a] a)\n` },
      // A name repositories agree on for a constructor is a function's all the same.
      { lang: "perl", source: `package A;\nsub new { return bless {}, shift; }\n` },
      { lang: "zig", source: `const A = struct {\n    pub fn init() A {\n        return .{};\n    }\n};\n` },
      { lang: "lua", source: `local zip = {}\nfunction zip.zip(a)\n  return a\nend\n` },
      { lang: "dart", source: `class A {\n  int of(A a) { return a.b; }\n}\n` },
    ],
    inapplicable: [
      `private func a() {}\n`,
      `class A {}\n`,
      { lang: "shell", source: `_build() { :; }\n` },
      // A constructor, by each language's own spelling, and C++'s destructor.
      { source: `class A {\n  init() {}\n  convenience init(b: Int) { self.init() }\n}\n` },
      { lang: "cpp", source: `struct A {\n  A() {}\n  explicit A(int b) : c(b) {}\n  ~A() {}\n};\nshop::B::B() {}\nB::~B() {}\n` },
      { lang: "c", rel: "src/k.h", source: `class A {\n  A() {}\n};\n` },
      { lang: "dart", source: `class A {\n  A(int b) { c = b; }\n  A.of(int b) { c = b; }\n  factory A.empty() { return A(0); }\n}\n` },
      { lang: "groovy", source: `class A {\n  A(int b) { c = b }\n}\n` },
      { lang: "powershell", source: `class A {\n  A() { $this.b = 1 }\n}\n` },
      { lang: "scala", source: `class A(b: Int) {\n  def this() = { this(1) }\n}\n` },
      { lang: "solidity", source: `contract A {\n  constructor(uint b) {\n    c = b;\n  }\n}\n` },
      { rel: "Tests/ATests.swift", source: `import XCTest\nclass ATests: XCTestCase {\n  func testA() {}\n}\n` },
    ],
  },
};

/**
 * An obligation's site is the file, so its witness is a layout rather than a
 * source: the producer that must count, and a tree that must not be asked the
 * question at all.
 */
const PAIRING_WITNESSES = Object.fromEntries(
  PAIRINGS.map((p) => [
    p.key,
    {
      // A producer and one companion of this shape, which is the evidence the
      // repository uses this suffix at all.
      applicable: [`${p.from}/thing${p.ext}`, `${p.to}/thing${p.companionSuffix}`],
      // Three ways the sentence says a file is not a producer, and the first is
      // the one that matters: producers exist whatever a repository tests with,
      // so a row asked there could only ever read zero.
      inapplicable: [
        [`${p.from}/thing${p.ext}`],
        [`${p.from}/thing${p.ext === ".rb" ? ".rake" : ".rb"}`, `${p.to}/thing${p.companionSuffix}`],
        [`somewhere/else/thing${p.ext}`, `${p.to}/thing${p.companionSuffix}`],
        // A producer whose own name ends in the companion suffix is not one.
        // Unreachable for the .rake row, where the two suffixes are disjoint by
        // construction and the extension test drops the file first.
        [`${p.from}/thing${p.companionSuffix}`, `${p.to}/other${p.companionSuffix}`],
      ],
    },
  ])
);

// By the engine that reads the row's language: one of the four needs a Ruby on the machine.
const keysFor = (engine) => Object.keys(WITNESSES).filter((k) => engineOf(WITNESSES[k].lang) === engine);
const jsKeys = keysFor("oxc");
const rubyKeys = keysFor("prism");
const treeKeys = keysFor("tree-sitter");
const lexicalKeys = keysFor("lexical");

// The extension `materialise` will actually give this source, not a second copy
// of the table. The parse worker picks its grammar from the name, so a private
// mapping that drifted would hand every JSX witness to the TypeScript grammar,
// read `<button` as a type assertion, and report five broken predicates.
const listed = (v) => (Array.isArray(v) ? v : [v]);
const langOf = (key, w) => (typeof w === "object" && w.lang) || WITNESSES[key].lang;
// A witness whose row reads the path names its own; every other is named for its slot.
const rel = (key, half, i = 0) => {
  const w = listed(WITNESSES[key][half])[i];
  return (typeof w === "object" && w.rel) || `${key}.${half}.${i}.${declOf(langOf(key, w)).scratchExt}`;
};

async function hitsFor(keys) {
  const files = keys.flatMap((key) => {
    const w = WITNESSES[key];
    return [
      ...listed(w.applicable).map((x, i) => ({ rel: rel(key, "applicable", i), source: sourceOf(x), lang: langOf(key, x) })),
      ...listed(w.inapplicable).map((x, i) => ({ rel: rel(key, "inapplicable", i), source: sourceOf(x), lang: langOf(key, x) })),
    ];
  });
  // One pass for every witness rather than one per dimension: `parseAll` forks
  // a pool, and a pool per source is a minute of fork cost for nothing.
  const { records } = await parseAll(files, { frameworks: ["rails"] });
  return records;
}

const sourceOf = (w) => (typeof w === "string" ? w : w.source);
const expected = (w) => (typeof w === "string" ? null : (w.sites ?? null));

/**
 * How many sites the predicate found, or why the witness itself is the problem.
 *
 * A witness that does not parse comes back `ok: false` with no `hits` at all,
 * which read as zero sites and passed the whole inapplicable half on a typo. A
 * fixture nobody can parse proves nothing in either direction, so it is its own
 * answer rather than a count.
 */
function sitesIn(records, key, half, i) {
  const record = records.get(rel(key, half, i));
  if (!record) return { error: "was never parsed" };
  if (record.ok !== true) return { error: `did not parse (${record.kind}${record.error ? `: ${record.error}` : ""})` };
  return { sites: (record.hits?.[key] ?? []).length };
}

test("every shipped dimension has a witness pair", () => {
  // The witnesses here are driven through `parseAll`, which is the syntactic
  // engine. A semantic row's predicate takes a checker instead and cannot be
  // proved by a parse, so its witnesses live in `dimensions-semantic.test.mjs`
  // and that file holds the same completeness assertion over its own registry.
  const shipped = [
    ...ALL_DIMENSIONS.filter((d) => d.tier !== "semantic").map((d) => d.key),
    ...PAIRINGS.map((p) => p.key),
  ].sort();
  const witnessed = [...Object.keys(WITNESSES), ...Object.keys(PAIRING_WITNESSES)].sort();

  assert.deepEqual(witnessed, shipped, "a dimension without a witness ships a predicate nobody proved");
});

/**
 * Every engine answers the same question, so they get one body. Split by
 * engine because only one of them needs a Ruby on the machine, and skipping
 * that part must not take the others with it.
 */
async function witnessProblems(keys) {
  const records = await hitsFor(keys);
  const problems = [];

  for (const key of keys) {
    const w = WITNESSES[key];
    const sites = ALL_DIMENSIONS.find((d) => d.key === key).applicabilityPredicate.sites;

    // Every member the sentence names, not the first one that happens to match.
    listed(w.applicable).forEach((witness, i) => {
      const src = JSON.stringify(sourceOf(witness));
      const got = sitesIn(records, key, "applicable", i);
      if (got.error) return problems.push(`${key}'s applicable witness ${src} ${got.error}`);
      if (got.sites === 0) return problems.push(`${key} says it applies to "${sites}" and found no site in ${src}`);
      // Where the sentence promises a count, the count is the claim. "once per
      // spread attribute rather than once per element" and "each link of a
      // multi-rescue chain" are both cardinality, and non-zero proves neither.
      const want = expected(witness);
      if (want !== null && got.sites !== want) {
        problems.push(`${key} promises ${want} site(s) in ${src} and found ${got.sites}`);
      }
    });

    listed(w.inapplicable).forEach((witness, i) => {
      const src = JSON.stringify(sourceOf(witness));
      const got = sitesIn(records, key, "inapplicable", i);
      if (got.error) return problems.push(`${key}'s inapplicable witness ${src} ${got.error}`);
      if (got.sites !== 0) {
        problems.push(`${key} counted ${got.sites} site(s) in ${src}, which its sentence does not claim`);
      }
    });
  }

  return problems;
}

test("every JavaScript predicate sees the file its sentence claims, and only that one", async () => {
  assert.deepEqual(await witnessProblems(jsKeys), []);
});

test("every Ruby predicate sees the file its sentence claims, and only that one", needsRuby, async () => {
  assert.deepEqual(await witnessProblems(rubyKeys), []);
});

test("every tree-sitter predicate sees the file its sentence claims, and only that one", async () => {
  assert.deepEqual(await witnessProblems(treeKeys), []);
});

test("every lexical predicate sees the file its sentence claims, and only that one", async () => {
  assert.deepEqual(await witnessProblems(lexicalKeys), []);
});

test("each lexical row answers its site with the side its sentence states", () => {
  const answer = (key, rel, source, lang) => {
    const hits = parseLexicalFile(source, rel, lang).hits[key] ?? [];
    assert.equal(hits.length, 1, `${key} in ${JSON.stringify(source)}`);
    return hits[0].class ?? hits[0].conforming;
  };
  const script = (line, stops) => ["script_stops_on_error", "bin/a.sh", "shell", `#!/bin/bash\n${line}\nmake\n`, stops];
  for (const [key, rel, lang, source, want] of [
    ["file_opening", "src/a.c", "c", "/* SPDX-License-Identifier: MIT */\nint a;\n", "a license or copyright comment"],
    ["file_opening", "src/a.c", "c", "// Reads the cache.\nint a;\n", "a comment other than a license"],
    ["file_opening", "src/a.c", "c", "int a;\n", "code, with no comment to a reader ahead of it"],
    ["header_guard", "src/a.h", "c", "#pragma once\nint a(void);\n", "#pragma once"],
    ["header_guard", "src/a.h", "c", "#ifndef A_H\n#define A_H\nint a(void);\n#endif\n", "an #ifndef guard"],
    ["definition_naming_case", "src/a.c", "c", "int read_name(void) { return 0; }\n", "snake_case"],
    ["definition_naming_case", "src/a.c", "c", "int readName(void) { return 0; }\n", "camelCase"],
    ["definition_naming_case", "src/a.c", "c", "int ReadName(void) { return 0; }\n", "PascalCase"],
    ["type_base", "a/A.swift", "swift", "class A: Base {}\n", "Base"],
    ["type_base", "lib/a.ex", "elixir", "defmodule A do\n  use GenServer\nend\n", "GenServer"],
    ["function_doc_comment", "a/A.swift", "swift", "/// Runs.\nfunc run() {}\n", true],
    ["function_doc_comment", "a/A.swift", "swift", "func run() {}\n", false],
    ["script_stops_on_error", "bin/a.sh", "shell", "#!/bin/sh -e\nmake\n", true],
    ...["set -e", "set -euo pipefail", "set -o errexit", "set -o nounset -o errexit", "set -uo pipefail -e", "set -x; set -e"].map((line) => script(line, true)),
    // The last sets it only where the test ahead of it passes.
    ...["make", "set +e", "set -- -e", "set -o noclobber", "# set -e", '[ -n "$CI" ] && set -e'].map((line) => script(line, false)),
  ]) {
    assert.equal(answer(key, rel, source, lang), want, `${key} in ${JSON.stringify(source)}`);
  }
});

test("a lexical row is asked of no language whose reader was never held against a parser", () => {
  const scored = ["c", "clojure", "cpp", "dart", "elixir", "erlang", "groovy", "haskell", "julia", "lua", "objectivec", "ocaml", "perl", "powershell", "r", "scala", "shell", "solidity", "swift", "zig"];
  const langsOf = (key) => ALL_DIMENSIONS.find((d) => d.key === key).langs;
  const leftOut = (key) => scored.filter((id) => !langsOf(key).includes(id));
  for (const key of lexicalKeys) assert.deepEqual(langsOf(key).filter((id) => !scored.includes(id)), [], key);
  assert.deepEqual(langsOf("definition_naming_case"), ["c", "cpp", "lua", "r", "shell", "zig"]);
  assert.deepEqual(langsOf("header_guard"), ["c", "cpp"]);
  assert.deepEqual(langsOf("script_stops_on_error"), ["shell"]);
  assert.deepEqual(langsOf("type_base"), ["c", "cpp", "dart", "elixir", "groovy", "scala", "solidity", "swift"]);
  assert.deepEqual(leftOut("file_opening"), ["clojure", "elixir", "julia", "solidity"]);
  assert.deepEqual(leftOut("function_doc_comment"), ["erlang", "julia", "objectivec", "ocaml"]);
});

test("every obligation counts its producer, and asks nothing of a repository with no companion of that shape", () => {
  const problems = [];

  // Through `applyPairings`, which is what the scan calls. `pairingHits` alone
  // answers the same number for both halves, because the gate that decides
  // whether a repository is asked the question at all lives one level up: the
  // witness has to cross it or it distinguishes nothing.
  const applyTo = (corpus, key) => {
    const parsed = new Map(corpus.map((rel) => [rel, { rel, ok: true, hits: {} }]));
    applyPairings(parsed, new Set(corpus), ["ruby"]);
    return [...parsed.values()].filter((r) => r.hits[key]).length;
  };

  for (const pairing of PAIRINGS) {
    const w = PAIRING_WITNESSES[pairing.key];
    const sites = pairing.applicabilityPredicate.sites;
    if (applyTo(w.applicable, pairing.key) === 0) {
      problems.push(`${pairing.key} says it applies to "${sites}" and counted no producer in its own witness`);
    }
    for (const corpus of w.inapplicable) {
      const n = applyTo(corpus, pairing.key);
      if (n !== 0) problems.push(`${pairing.key} counted ${n} producer(s) in ${JSON.stringify(corpus)}, which its sentence does not claim`);
    }
  }

  assert.deepEqual(problems, []);
});

/**
 * A predicate that recognises its construct through a closed table of names.
 *
 * The witness pairs above prove a predicate sees each shape the code treats
 * differently, and a table is one shape however many names it holds: dropping
 * `next-intl` from the module list, or two hooks from the hook set, changes no
 * shape and survives every test above. What it changes is which repositories
 * the dimension can speak about at all, silently, which is the under-counted
 * applicability C2 exists to refuse.
 *
 * So each member is driven through the real predicate, and the list here is
 * written out rather than read from the table: an expectation computed the way
 * the code computes it agrees with the code by construction and can never
 * disagree with it. Shrink the table and the members it dropped fail here.
 *
 * The comparison runs both ways: a member added to the table and not to this
 * list fails too, which is the point at which somebody decides whether it
 * belongs. One direction alone lets a table grow with nobody looking.
 */
const TABLES = [
  {
    what: "the router modules a route object's path is read in",
    key: "url_segment_case",
    lang: "jsx",
    members: [
      "react-router", "react-router-dom", "react-router-native", "vue-router", "@angular/router",
      "@tanstack/react-router", "@tanstack/vue-router", "@tanstack/solid-router", "@reach/router",
      "wouter", "preact-router", "svelte-spa-router", "@solidjs/router",
    ],
    source: (m) => `import { x } from "${m}"\nexport const routes = [{ path: "/some-page", element: null }]`,
  },
  {
    what: "the test-runner modifiers",
    key: "test_call_style",
    lang: "js",
    members: ["each", "only", "skip", "todo", "failing", "concurrent", "skipIf", "runIf", "if", "for"],
    source: (m) => `test.${m}([1])("a", () => {})`,
  },
  {
    what: "React's own hooks",
    key: "hook_call_style",
    lang: "jsx",
    members: [
      "useState", "useEffect", "useContext", "useReducer", "useCallback", "useMemo",
      "useRef", "useImperativeHandle", "useLayoutEffect", "useInsertionEffect",
      "useDebugValue", "useId", "useDeferredValue", "useTransition",
      "useSyncExternalStore", "useOptimistic", "useActionState",
    ],
    source: (m) => `export function C() { const a = ${m}(1); return <p>{a}</p> }`,
  },
  {
    what: "the translation modules a file may reach its layer through",
    key: "text_translated",
    lang: "jsx",
    members: ["react-intl", "react-i18next", "i18next", "next-intl", "react-intl-universal", "@lingui/react", "@formatjs/intl"],
    source: (m) => `import { t } from "${m}"\nexport function C() { return <p>Hello</p> }`,
  },
  {
    what: "the translation calls",
    key: "text_translated",
    lang: "jsx",
    members: ["t", "translate", "formatMessage", "__", "gettext"],
    source: (m) => `import { x } from "i18next"\nexport function C() { return <p>{${m}("k")}</p> }`,
  },
  {
    what: "the extensions a relative import may name a source file with",
    key: "import_extension",
    lang: "js",
    members: ["js", "jsx", "mjs", "cjs", "ts", "tsx"],
    // Dropping one does not merely narrow applicability: the same table decides
    // conforming, so a repository importing through that extension reads as
    // breaking the claim everywhere rather than as not being asked.
    source: (m) => `import { a } from "./a.${m}"`,
  },
  {
    what: "the elements a file may reach its translation layer through",
    key: "text_translated",
    lang: "jsx",
    members: ["FormattedMessage", "FormattedHTMLMessage", "Trans", "Translate"],
    // The element is what makes the file applicable; the visible text beside it
    // is the site, so the source carries both.
    source: (m) => `export function C() { return <div><${m} id="k" />Hello</div> }`,
  },
  {
    what: "the model base classes",
    key: "model_callbacks",
    lang: "ruby",
    members: ["ApplicationRecord", "ActiveRecord::Base", "ApplicationRecord::Base"],
    source: (m) => `class User < ${m}
end`,
  },
  {
    what: "the column types a migration may declare",
    key: "column_null_declared",
    lang: "ruby",
    members: [
      "string", "text", "integer", "bigint", "float", "decimal", "numeric", "datetime",
      "timestamp", "time", "date", "binary", "boolean", "json", "jsonb", "uuid", "inet",
      "cidr", "macaddr", "citext", "interval", "money", "hstore", "vector", "daterange",
      "tsvector", "xml", "column", "primary_key", "enum",
    ],
    source: (m) =>
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    create_table :t do |t|\n      t.${m} :c, null: false\n    end\n  end\nend`,
  },
  {
    what: "the reference-column calls",
    key: "reference_foreign_key",
    lang: "ruby",
    members: ["add_reference", "add_belongs_to"],
    source: (m) => `class M < ActiveRecord::Migration[7.0]\n  def change\n    ${m} :posts, :user, foreign_key: true\n  end\nend`,
  },
  {
    what: "the reference-column calls inside a block",
    key: "reference_foreign_key",
    lang: "ruby",
    members: ["references", "belongs_to"],
    source: (m) =>
      `class M < ActiveRecord::Migration[7.0]\n  def change\n    create_table :posts do |t|\n      t.${m} :user, foreign_key: true\n    end\n  end\nend`,
  },
  {
    // Ruby refuses to raise a class that is not an Exception, so a class with
    // one of these as its base is not a site of the learned-base row.
    what: "the language's own exception classes",
    key: "class_base",
    lang: "ruby",
    expect: "absent",
    members: [
      "Exception", "StandardError", "RuntimeError", "ArgumentError", "TypeError",
      "NameError", "NoMethodError", "IndexError", "KeyError", "RangeError",
      "FloatDomainError", "ZeroDivisionError", "IOError", "EOFError", "RegexpError",
      "ThreadError", "FiberError", "LocalJumpError", "FrozenError", "StopIteration",
      "ClosedQueueError", "UncaughtThrowError", "NoMatchingPatternError",
      "NoMatchingPatternKeyError", "EncodingError", "SecurityError", "NotImplementedError",
      "SystemCallError", "SystemExit", "SystemStackError", "NoMemoryError",
      "ScriptError", "LoadError", "SyntaxError", "SignalException", "Interrupt",
      "Encoding::CompatibilityError", "Encoding::ConverterNotFoundError",
      "Encoding::InvalidByteSequenceError", "Encoding::UndefinedConversionError",
      "Math::DomainError", "Regexp::TimeoutError", "IO::TimeoutError",
      "Ractor::Error", "Ractor::ClosedError", "Ractor::IsolationError",
      "Ractor::MovedError", "Ractor::RemoteError", "Ractor::UnsafeError",
    ],
    source: (m) => `class E < ${m}\nend`,
    control: `class E < ApplicationRecord\nend`,
  },
  {
    what: "the system-call errors, by prefix",
    key: "class_base",
    lang: "ruby",
    expect: "absent",
    members: ["Errno::ENOENT", "Errno::EACCES"],
    source: (m) => `class E < ${m}\nend`,
    control: `class E < ApplicationRecord\nend`,
  },
  {
    // A migration naming one of these touches no data, so its site conforms.
    what: "the constants a migration may name without touching data",
    key: "migration_schema_only",
    lang: "ruby",
    expect: "conforming",
    members: [
      "ActiveRecord", "ActiveStorage", "ActionText", "ActiveSupport", "Arel", "Rails",
      "Time", "Date", "DateTime", "SecureRandom", "JSON", "YAML", "File", "Dir",
      "String", "Integer", "Float", "Numeric", "BigDecimal", "Array", "Hash", "Set",
      "Symbol", "Range", "Regexp", "Struct", "Math", "Kernel", "Object", "Comparable",
      "Enumerable", "URI", "Digest", "Base64", "Logger", "Marshal", "Process", "IO",
      "StringIO", "Pathname", "Tempfile", "OpenStruct", "Random", "Encoding",
    ],
    source: (m) => `class M < ActiveRecord::Migration[7.0]\n  def change\n    ${m}.now\n  end\nend`,
    control: `class M < ActiveRecord::Migration[7.0]\n  def change\n    User.update_all(x: 1)\n  end\nend`,
  },
  {
    // A scoped ActiveRecord constant receiving one of these is a model, so the
    // migration rewrites or reads rows and has no reversibility question.
    what: "the calls that make a scoped ActiveRecord constant a model",
    key: "migration_reversible",
    lang: "ruby",
    expect: "absent",
    members: [
      "find", "find_by", "find_by!", "take", "take!", "sole", "find_sole_by", "first", "first!", "last",
      "last!", "second", "second!", "third", "third!", "fourth", "fourth!", "fifth", "fifth!",
      "forty_two", "forty_two!", "third_to_last", "third_to_last!", "second_to_last", "second_to_last!",
      "exists?", "any?", "many?", "none?", "one?",
      "first_or_create", "first_or_create!", "first_or_initialize",
      "find_or_create_by", "find_or_create_by!", "find_or_initialize_by",
      "create_or_find_by", "create_or_find_by!",
      "destroy", "destroy_all", "delete", "delete_all", "update_all", "touch_all", "destroy_by", "delete_by",
      "find_each", "find_in_batches", "in_batches",
      "select", "reselect", "order", "regroup", "in_order_of", "reorder", "group", "limit", "offset",
      "joins", "left_joins", "left_outer_joins", "where", "rewhere", "invert_where", "preload",
      "extract_associated", "eager_load", "includes", "from", "lock", "readonly", "and", "or",
      "annotate", "optimizer_hints", "extending", "having", "create_with", "distinct", "references",
      "none", "unscope", "merge", "except", "only",
      "count", "average", "minimum", "maximum", "sum", "calculate",
      "pluck", "pick", "ids", "async_ids", "strict_loading", "excluding", "without", "with_recursive",
      "async_count", "async_average", "async_minimum", "async_maximum", "async_sum", "async_pluck", "async_pick",
      "insert", "insert_all", "insert!", "insert_all!", "upsert", "upsert_all",
      "with", "find_by_sql", "async_find_by_sql", "count_by_sql", "async_count_by_sql",
      "all", "unscoped",
      "create", "create!", "update", "update!",
      "increment_counter", "decrement_counter", "update_counters", "reset_counters",
      "save", "save!", "destroy!", "update_attribute", "update_attribute!", "update_column",
      "update_columns", "increment!", "decrement!", "toggle!", "reload", "touch",
    ],
    source: (m) => `class M < ActiveRecord::Migration[7.0]\n  def up\n    ActiveRecord::SchemaMigration.${m}\n  end\nend`,
    control: `class M < ActiveRecord::Migration[7.0]\n  def up\n    ActiveRecord::Base.connection\n  end\nend`,
  },
  {
    // React refuses null from an effect, so a null returned inside one is not
    // this repository choosing how it spells an absent value.
    what: "the effect hooks whose callback is not a site",
    key: "absent_is_null",
    lang: "jsx",
    expect: "absent",
    members: ["useEffect", "useLayoutEffect", "useInsertionEffect"],
    source: (m) => `export function C() { ${m}(() => { return null; }, []); return <p />; }`,
    control: `export function C() { useCallback(() => { return undefined; }, []); return <p />; }`,
  },
];

/**
 * What a member's witness has to produce on the row: a hit (the default), no
 * hit at all, or a conforming hit. A row of the last two kinds carries a
 * `control`, a witness off the table that has to answer the other way, or a
 * predicate that answers nothing to everything would pass.
 */
function witnessProblem(t, m, hits) {
  const expect = t.expect ?? "present";
  if (expect === "absent") return hits.length === 0 ? null : `${t.key} counts ${JSON.stringify(m)}, one of ${t.what}, as a site`;
  if (hits.length === 0) return `${t.key} does not recognise ${JSON.stringify(m)}, one of ${t.what}`;
  if (expect === "conforming" && !hits.every((h) => h.conforming)) return `${t.key} counts ${JSON.stringify(m)}, one of ${t.what}, against`;
  return null;
}

function controlProblem(t, hits) {
  if (t.expect === "absent") return hits.length > 0 ? null : `${t.key}'s control off ${t.what} produced no site either`;
  return hits.some((h) => !h.conforming) ? null : `${t.key}'s control off ${t.what} did not count against`;
}

async function tableProblems(tables) {
  const ext = (t) => declOf(t.lang).scratchExt;
  const files = tables.flatMap((t, ti) => [
    ...t.members.map((m, mi) => ({ rel: `table${ti}.${mi}.${ext(t)}`, source: t.source(m), lang: t.lang })),
    ...(t.control ? [{ rel: `table${ti}.control.${ext(t)}`, source: t.control, lang: t.lang }] : []),
  ]);
  const { records } = await parseAll(files, { frameworks: ["rails"] });
  const problems = [];

  const hitsOf = (rel, key) => {
    const record = records.get(rel);
    if (!record || record.ok !== true) return null;
    return record.hits?.[key] ?? [];
  };
  for (const [ti, t] of tables.entries()) {
    for (const [mi, m] of t.members.entries()) {
      const hits = hitsOf(`table${ti}.${mi}.${ext(t)}`, t.key);
      if (hits === null) {
        problems.push(`${t.key}'s witness for ${JSON.stringify(m)} did not parse`);
        continue;
      }
      const problem = witnessProblem(t, m, hits);
      if (problem) problems.push(problem);
    }
    if (!t.control) {
      // A row that expects no site, or a conforming one, is proven by nothing
      // without a witness that answers the other way.
      if ((t.expect ?? "present") !== "present") problems.push(`${t.key}'s ${t.expect} row carries no control`);
      continue;
    }
    const hits = hitsOf(`table${ti}.control.${ext(t)}`, t.key);
    if (hits === null) {
      problems.push(`${t.key}'s control did not parse`);
      continue;
    }
    const problem = controlProblem(t, hits);
    if (problem) problems.push(problem);
  }

  return problems;
}

test("a row expecting no site, or a conforming one, has to carry a control", async () => {
  // Without one, a predicate that answers nothing to everything passes the
  // row: the witnesses produce no site, which is what the row asked for.
  const row = {
    what: "a table with no control",
    key: "absent_is_null",
    lang: "jsx",
    expect: "absent",
    members: ["useEffect"],
    source: (m) => `export function C() { ${m}(() => { return null; }, []); return <p />; }`,
  };

  assert.deepEqual(await tableProblems([row]), ["absent_is_null's absent row carries no control"]);
});

test("no table grew a member this list has not seen", () => {
  // The other direction. Driving each listed member through the predicate shows
  // the table did not shrink; only comparing the two lists shows it did not
  // grow, and a name added with nobody looking is a claim nobody decided to
  // make.
  const shipped = {
    hook_call_style: REACT_HOOKS,
    column_null_declared: COLUMN_TYPE,
    class_base: RUBY_ERROR,
    migration_schema_only: FRAMEWORK,
    migration_reversible: DATA_CALLS,
    absent_is_null: EFFECT_HOOKS,
    url_segment_case: ROUTER_MODULES,
  };
  for (const [key, table] of Object.entries(shipped)) {
    const listed = TABLES.filter((t) => t.key === key && t.members.length === table.size);
    assert.equal(listed.length, 1, `${key}: no TABLES row matches the shipped table's size`);
    assert.deepEqual([...listed[0].members].sort(), [...table].sort(), `${key} grew or lost a member`);
  }
});

test("every JavaScript name a predicate recognises through a table is recognised", async () => {
  assert.deepEqual(await tableProblems(TABLES.filter((t) => t.lang !== "ruby")), []);
});

test("every Ruby name a predicate recognises through a table is recognised", needsRuby, async () => {
  assert.deepEqual(await tableProblems(TABLES.filter((t) => t.lang === "ruby")), []);
});
