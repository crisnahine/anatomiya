# Every other language, read as text

Date: 2026-12-26, every table counted again on 2026-12-27 with the reader as released. How well the `lexical`
engine (B84) finds definitions, and which rows its languages are asked (C75, C76).

## 1. How the reader was scored

Twenty languages, 76 public repositories, cloned at the default branch's head that day (section 6). For each, a
tree-sitter grammar for the language, and Apache Groovy's own parser for Groovy, listed every function, method,
class and module with its file and line. The lists were checked by eye, 20 definitions and five files of 30 to 130
lines per language, and against a second parser for Lua, Scala and Solidity, for C over two of its repositories,
and for Swift by name alone. The reader's own list was then compared to them, by file, line and name. A
language's repositories are pooled into one score.

Precision counts a definition the reader names that the grammar does not, and one it takes from inside a
function's body, as wrong; a line may differ by one. A name it gives that is no plain definition is neither
required nor wrong: a prototype, a typedef, an abstract signature, a macro or a namespace, a Haskell signature
or value, a Lua table field, a Solidity event or error, and in R a function given as an argument or written
inside a call. Recall is over the definitions the grammar requires, less the ones the reader does not set out to
list: operators, destructors, tests named by a string, the methods of a Haskell instance or a Clojure protocol,
type specifications with no function beside them, and an Objective-C `@implementation` beside its `@interface`.
What recall leaves out that way is 10,088 of 27,906 in Groovy, 1,708 of 8,743 in Haskell, 269 of 3,382 in
Clojure, 192 of 68,610 in OCaml, and 183 or fewer in any other language.

Erlang, Elixir and Haskell list a name once, so a definition there is found where its name was read anywhere in the
file: `foo/2` is credited by `foo/1`. Counted one by one, recall is 0.928 in Erlang, 0.965 in Elixir and 0.844 in Haskell.

**What this does not show.** A file its grammar answered with an error was left out of the list, so these scores
cover the easier files: that is 40% of the C++ files, 29% of C, 25% of Objective-C, 22% of shell and 13% of
PowerShell. Pooling hides a low repository: PSScriptAnalyzer (PowerShell) reads 0.947 and 0.947, lwt (OCaml)
reads 0.997 and 0.949, scopt (Scala) reads 0.949 and 1.000, libxev (Zig) reads 1.000 and 0.950. OCaml's count is
mostly one repository's vendored copies of the compiler. Lua's 21 wrong are functions a module's builder hangs
on the table it hands back, which this list calls held inside a function and the index names on purpose (H60).
The shapes were written while looking at these repositories, so a repository nobody looked at can read worse.
The other 254 languages have no score at all: 75 of them have a shape and one sample each, and 179 are read by
the shared words. For 57 of the 274, the comment and string marks were checked against the language's own
reference; the others rest on tokei, Linguist, scc and Pygments.

## 2. The scores

The last two columns read the same files with the language's own shape taken away, which is what a language with
no shape gets.

| language | definitions | precision | recall | shared words alone: precision | recall |
|---|---|---|---|---|---|
| C | 5,492 | 0.998 | 1.000 | 1.000 | 0.995 |
| C++ | 5,537 | 1.000 | 1.000 | 0.994 | 0.924 |
| Clojure | 3,113 | 1.000 | 0.997 | none found | 0.000 |
| Dart | 18,736 | 1.000 | 0.999 | 0.998 | 0.659 |
| Elixir | 4,746 | 1.000 | 1.000 | 0.952 | 0.786 |
| Erlang | 20,882 | 1.000 | 0.999 | 0.981 | 0.056 |
| Groovy | 17,818 | 0.999 | 1.000 | 0.984 | 0.803 |
| Haskell | 7,035 | 1.000 | 0.994 | 0.779 | 0.097 |
| Julia | 3,736 | 0.998 | 0.996 | 0.997 | 0.592 |
| Lua | 2,583 | 0.992 | 1.000 | 0.967 | 0.620 |
| Objective-C | 2,202 | 1.000 | 1.000 | 1.000 | 0.920 |
| OCaml | 68,418 | 0.996 | 0.994 | 0.941 | 0.207 |
| Perl | 2,849 | 0.983 | 0.994 | 0.989 | 0.794 |
| PowerShell | 1,496 | 0.995 | 0.996 | 0.992 | 0.961 |
| R | 2,592 | 0.993 | 1.000 | none found | 0.000 |
| Scala | 12,861 | 0.969 | 0.999 | 0.899 | 0.900 |
| Shell | 3,051 | 1.000 | 0.999 | 0.998 | 0.357 |
| Solidity | 12,861 | 1.000 | 0.995 | 1.000 | 0.972 |
| Swift | 8,633 | 1.000 | 0.995 | 0.999 | 0.906 |
| Zig | 2,429 | 1.000 | 0.984 | 0.939 | 0.762 |

The shared words find 0.90 or more of C, C++, Objective-C, PowerShell, Scala, Solidity and Swift, 0.59 to 0.80
of Dart, Elixir, Groovy, Julia, Lua, Perl and Zig, and 0.36 or less of Clojure, Erlang, Haskell, OCaml, R and
Shell. That is the reason for a shape per language.

## 3. Which rows are asked of which language

The share of a repository's sites its commonest answer covers, over whole repositories, counting only those with 15
sites or more. For `script_stops_on_error` and `function_doc_comment`, which have two sides and learn none, it is
the share that holds to the claim. A repository counts in every language it holds, and
the tables keep the twenty and CMake. A `file_naming_case` share is over the names that spell one of the four
classes: in dbatools those are few, since most of its files are Verb-Noun. The bar is the one of
`2026-10-07-refused-rows.md`, one repository under 0.90 and 0.15 or more between two, or, for a row that learns its
class, two repositories whose commonest class differs (C67). C67 also asks that each hold its class at 0.90, which
some languages here do not. A language marked no was read by a copy of this build that
asks every row of every language.

A language here is the one that owns the extension, so a `.h` file of an Objective-C repository counts under c.

### `file_opening`

| language | repositories | lowest | highest | commonest answers | asked |
|---|---|---|---|---|---|
| c | 18 | 0.49 | 1.00 | a license or copyright comment, code, with no comment to a reader ahead of it | yes |
| clojure | 3 | 0.94 | 1.00 | code, with no comment to a reader ahead of it | no |
| cmake | 4 | 0.57 | 1.00 | a license or copyright comment, code, with no comment to a reader ahead of it, a comment other than a license | no |
| cpp | 8 | 0.50 | 1.00 | a license or copyright comment, code, with no comment to a reader ahead of it | yes |
| dart | 4 | 0.50 | 0.96 | code, with no comment to a reader ahead of it, a comment other than a license, a license or copyright comment | yes |
| elixir | 4 | 0.97 | 1.00 | code, with no comment to a reader ahead of it | no |
| erlang | 3 | 0.62 | 0.78 | a comment other than a license, a license or copyright comment, code, with no comment to a reader ahead of it | yes |
| groovy | 3 | 0.75 | 1.00 | a license or copyright comment | yes |
| haskell | 3 | 0.68 | 0.87 | a license or copyright comment, code, with no comment to a reader ahead of it | yes |
| julia | 3 | 0.61 | 0.74 | code, with no comment to a reader ahead of it | no |
| lua | 5 | 0.68 | 1.00 | code, with no comment to a reader ahead of it | yes |
| objectivec | 3 | 0.47 | 1.00 | a license or copyright comment, code, with no comment to a reader ahead of it | yes |
| ocaml | 4 | 0.76 | 0.87 | code, with no comment to a reader ahead of it, a license or copyright comment | yes |
| perl | 6 | 0.85 | 1.00 | code, with no comment to a reader ahead of it, a license or copyright comment | yes |
| powershell | 4 | 0.44 | 0.96 | code, with no comment to a reader ahead of it | yes |
| r | 3 | 0.54 | 0.57 | a comment other than a license, code, with no comment to a reader ahead of it | yes |
| scala | 4 | 0.89 | 1.00 | code, with no comment to a reader ahead of it, a license or copyright comment | yes |
| shell | 12 | 0.56 | 1.00 | code, with no comment to a reader ahead of it, a comment other than a license, a license or copyright comment | yes |
| solidity | 3 | 1.00 | 1.00 | a license or copyright comment | no |
| swift | 4 | 0.82 | 1.00 | a license or copyright comment, code, with no comment to a reader ahead of it | yes |
| zig | 4 | 0.53 | 0.91 | code, with no comment to a reader ahead of it, a comment other than a license | yes |

### `header_guard`

| language | repositories | lowest | highest | commonest answers | asked |
|---|---|---|---|---|---|
| c | 10 | 0.53 | 1.00 | an #ifndef guard, #pragma once | yes |
| cpp | 2 | 0.92 | 1.00 | an #ifndef guard, #pragma once | yes |

### `definition_naming_case`

| language | repositories | lowest | highest | commonest answers | asked |
|---|---|---|---|---|---|
| c | 17 | 0.55 | 1.00 | snake_case, PascalCase, camelCase | yes |
| clojure | 4 | 1.00 | 1.00 | kebab-case | no |
| cmake | 2 | 0.86 | 1.00 | snake_case | no |
| cpp | 9 | 0.75 | 1.00 | PascalCase, snake_case, camelCase | yes |
| dart | 4 | 1.00 | 1.00 | camelCase | no |
| elixir | 4 | 1.00 | 1.00 | snake_case | no |
| erlang | 4 | 1.00 | 1.00 | snake_case | no |
| groovy | 3 | 1.00 | 1.00 | camelCase | no |
| haskell | 3 | 0.97 | 1.00 | camelCase | no |
| julia | 3 | 0.77 | 0.91 | snake_case | no |
| lua | 5 | 0.79 | 1.00 | snake_case, PascalCase | yes |
| objectivec | 3 | 0.84 | 0.90 | camelCase | no |
| ocaml | 4 | 1.00 | 1.00 | snake_case | no |
| perl | 5 | 0.77 | 1.00 | snake_case | no |
| powershell | 3 | 0.52 | 0.94 | PascalCase, camelCase | no |
| r | 3 | 0.85 | 1.00 | snake_case, camelCase | yes |
| scala | 4 | 0.91 | 1.00 | camelCase | no |
| shell | 12 | 0.74 | 1.00 | snake_case | yes |
| solidity | 3 | 0.89 | 1.00 | camelCase | no |
| swift | 4 | 0.95 | 1.00 | camelCase | no |
| zig | 4 | 0.45 | 0.96 | camelCase, snake_case | yes |

### `file_naming_case`

| language | repositories | lowest | highest | commonest answers | asked |
|---|---|---|---|---|---|
| c | 14 | 0.62 | 1.00 | snake_case, kebab-case, PascalCase | yes |
| clojure | 2 | 0.92 | 1.00 | snake_case | no |
| cmake | 1 | 0.87 | 0.87 | PascalCase | no |
| cpp | 4 | 0.71 | 1.00 | snake_case, kebab-case | yes |
| dart | 4 | 1.00 | 1.00 | snake_case | no |
| elixir | 1 | 1.00 | 1.00 | snake_case | no |
| erlang | 3 | 0.99 | 1.00 | snake_case | no |
| groovy | 3 | 0.99 | 1.00 | PascalCase | no |
| haskell | 3 | 0.96 | 1.00 | PascalCase | no |
| julia | 2 | 0.67 | 1.00 | PascalCase, snake_case | yes |
| lua | 3 | 0.61 | 0.94 | snake_case, kebab-case | yes |
| objectivec | 3 | 1.00 | 1.00 | PascalCase | no |
| ocaml | 3 | 0.99 | 1.00 | snake_case | no |
| perl | 3 | 0.74 | 0.97 | PascalCase | yes |
| powershell | 4 | 0.68 | 0.98 | PascalCase, kebab-case | no |
| r | 3 | 0.74 | 0.99 | kebab-case | yes |
| scala | 4 | 0.93 | 1.00 | PascalCase | no |
| shell | 6 | 0.78 | 1.00 | kebab-case, snake_case | yes |
| solidity | 3 | 1.00 | 1.00 | PascalCase | no |
| swift | 4 | 0.99 | 1.00 | PascalCase | no |
| zig | 1 | 0.71 | 0.71 | snake_case | no |

### `script_stops_on_error`

| language | repositories | least | most | asked |
|---|---|---|---|---|
| shell | 10 | 0.00 | 1.00 | yes |

### `type_base`

| language | repositories | lowest | highest | commonest answers | asked |
|---|---|---|---|---|---|
| c | 7 | 0.14 | 0.76 | `std::true_type`, `NSObject`, `flag_formatter` | yes |
| cpp | 5 | 0.11 | 0.80 | `TestPartResultReporterInterface`, `MatcherBase`, `Iterator` | yes |
| dart | 3 | 0.17 | 0.24 | `StatelessWidget`, `_i1.Fake`, `$FunctionalProvider` | yes |
| elixir | 2 | 0.40 | 0.51 | `Ecto.Integration.Schema`, `Mix.Task` | yes |
| groovy | 3 | 0.08 | 0.32 | `GebException`, `CmdBase`, `EmbeddedSpecification` | yes |
| scala | 4 | 0.06 | 0.28 | `Function1`, `AnyVal`, `Decoder` | yes |
| solidity | 2 | 0.11 | 0.45 | `Context`, `ERC20` | yes |
| swift | 4 | 0.21 | 0.40 | `Sendable`, `MDocMacroProtocol` | yes |

### `function_doc_comment`

| language | repositories | least | most | asked |
|---|---|---|---|---|
| c | 18 | 0.01 | 0.55 | yes |
| clojure | 4 | 0.31 | 0.95 | yes |
| cmake | 2 | 0.82 | 1.00 | no |
| cpp | 9 | 0.04 | 0.62 | yes |
| dart | 4 | 0.16 | 0.65 | yes |
| elixir | 4 | 0.40 | 0.68 | yes |
| erlang | 4 | 0.09 | 0.24 | no |
| groovy | 3 | 0.02 | 0.28 | yes |
| haskell | 3 | 0.08 | 0.38 | yes |
| julia | 3 | 0.21 | 0.30 | no |
| lua | 5 | 0.00 | 0.54 | yes |
| objectivec | 3 | 0.01 | 0.03 | no |
| ocaml | 4 | 0.04 | 0.08 | no |
| perl | 5 | 0.08 | 0.89 | yes |
| powershell | 4 | 0.31 | 0.81 | yes |
| r | 3 | 0.34 | 0.54 | yes |
| scala | 4 | 0.20 | 0.44 | yes |
| shell | 12 | 0.00 | 0.72 | yes |
| solidity | 3 | 0.16 | 0.92 | yes |
| swift | 5 | 0.00 | 0.47 | yes |
| zig | 4 | 0.11 | 0.40 | yes |

Perl's low reading for `definition_naming_case` is 22 functions in the helper scripts of an Erlang repository; its
own three read 0.99 to 1.00, so it is not asked. PowerShell's functions are Verb-Noun, which spells none of the
classes, so its shares speak for the few that are not and the row is not asked. CMake is not one of the twenty and
fixes the names of most of its files. No row is asked of a language not measured here (C75).

## 4. Which file a call reaches

A call is credited to the one file here that defines the name (B84). Haskell, Perl, Clojure and Elixir spell a
module's whole name where they use it, so for them the answer can be read off the text: a file uses another where
it writes that file's module name, or in Elixir an alias of it. Over file pairs, with that as the truth:

| repository | pairs | precision | recall |
|---|---|---|---|
| clj-kondo | 579 | 0.90 | 0.89 |
| compojure | 13 | 1.00 | 1.00 |
| ring | 98 | 1.00 | 0.95 |
| toucan2 | 594 | 1.00 | 0.90 |
| ecto | 534 | 0.94 | 0.93 |
| phoenix | 523 | 0.98 | 0.90 |
| aeson | 366 | 0.80 | 1.00 |
| pandoc | 1,917 | 0.92 | 1.00 |
| shellcheck | 139 | 1.00 | 1.00 |
| Dancer2 | 619 | 0.97 | 0.92 |
| ack3 | 131 | 0.99 | 1.00 |
| mojo | 1,220 | 1.00 | 0.90 |

Precision is a floor. A function reached through a module that hands it on is credited to the file that defines it,
which is right and counts as wrong here, as aeson's instances do. So does a Clojure namespace of one word or one
taken in by a prefix list, 28 of clj-kondo's 60 wrong pairs. What is missed is mostly a
module whose name is one word, 41 of 51 in Phoenix and 34 of 48 in Dancer2, or one whose name ends as another's does,
29 of 59 in toucan2 and 79 of 125 in mojo.

## 5. What the change does to a map that already existed

express, flask, gin, sinatra, pinia and ripgrep were scanned by 0.22.0 and by this build. No claim a gate states
came or went in any of them. Every overview gained the sentence that asks for a search before new code is written
(A128). flask and pinia gained two areas each and ripgrep one, each a directory that holds shell, SQL, batch or make
files beside the code, and gin one, `codec/json`, where nothing is counted and the file names its most imported type
(H65). Three more things move: 18 of express's 42 example files are found tested, by a test named for the directory of
an `index.js` (H50), pinia finds one more test the same way, and sinatra's `rack-protection` counts one base class where
it counted two spellings of it, 17 of 17 for 15 of 18, which still states nothing (C30).

## 6. The repositories

- C: redis/hiredis `19a4db2a35f5`, curl/curl `456d285aae60`, jqlang/jq `8e5fe4a2dcb7`, libuv/libuv `44a28327d156`, tmux/tmux `0731f0dc0d71`
- C++: fmtlib/fmt `ec3aa082b5df`, catchorg/Catch2 `0b6d5ed30b2e`, google/leveldb `29465588d3df`, nlohmann/json `f19ae72ba9be`, google/re2 `f8d59480c652`, gabime/spdlog `c8143c8df9ba`, jbeder/yaml-cpp `fce6a3c2ead8`
- Clojure: clj-kondo/clj-kondo `eb9c66c349ce`, weavejester/compojure `fe33b3c7e8a1`, ring-clojure/ring `5f745bbc7dae`, camsaul/toucan2 `0588839c8423`
- Dart: felangel/bloc `57a02264a155`, cfug/dio `4158b919231e`, rrousselGit/riverpod `d3eaedb5f220`, dart-lang/shelf `ec6c15dcad7b`
- Elixir: elixir-plug/plug `41d2f0f9b4e7`, elixir-ecto/ecto `da0ad4b0d897`, phoenixframework/phoenix `5d4037f2bcef`
- Erlang: ninenines/cowboy `58363252df39`, processone/ejabberd `10d2b01f9a1b`, erlang/rebar3 `db3bb9f63e67`
- Groovy: apache/groovy-geb `d5e20405e965`, nextflow-io/nextflow `6d576f358165`, spockframework/spock `16fda0ec990a`
- Haskell: haskell/aeson `f8e9b7a11a00`, jgm/pandoc `94dc4a9f4f27`, koalaman/shellcheck `d41442190ed3`
- Julia: JuliaData/DataFrames.jl `f995e957e0b9`, FluxML/Flux.jl `1b9b949de224`, JuliaWeb/HTTP.jl `de351a9285aa`
- Lua: nvim-telescope/telescope.nvim `1e1bab730218`, leafo/lapis `f1574b3474c0`, luarocks/luarocks `85bfe36c8124`, nvim-lua/plenary.nvim `74b06c6c75e4`
- Objective-C: AFNetworking/AFNetworking `d9f589cc2c1f`, SnapKit/Masonry `8bd77ea92bbe`, SDWebImage/SDWebImage `c3ad5e1a9bf5`
- OCaml: ocaml/dune `3adc575c9ef6`, ocsigen/lwt `6c169de1b204`, ocaml/merlin `e71a7730a6f1`, ocaml-community/yojson `df9e87cdef7c`
- Perl: PerlDancer/Dancer2 `95cb32172bbb`, beyondgrep/ack3 `369f60785a80`, mojolicious/mojo `0e851343444f`
- PowerShell: PowerShell/PSScriptAnalyzer `0151b9dafd1a`, pester/Pester `3c2bdb56b5f2`, dataplat/dbatools `8069dac1d20d`, dahlbyk/posh-git `bbc5ac380018`
- R: tidyverse/dplyr `819c99f7284b`, tidyverse/ggplot2 `58993d85fff0`, rstudio/shiny `676ac33c4348`
- Scala: com-lihaoyi/os-lib `8871ab0bda9b`, typelevel/cats `f5b36d257b2e`, circe/circe `7fa7a3711a2a`, scopt/scopt `1a5d8e24e728`
- Shell: ohmyzsh/ohmyzsh `85eb471f6088`, acmesh-official/acme.sh `f5e0d74f8472`, Bash-it/bash-it `45c1e76bb259`, bats-core/bats-core `76427d918113`, nvm-sh/nvm `c8b5c2ece5bd`
- Solidity: OpenZeppelin/openzeppelin-contracts `2b7bc6f0a0e9`, Vectorized/solady `213c210e269b`, transmissions11/solmate `89365b880c4f`
- Swift: Alamofire/Alamofire `e2b7fd322870`, onevcat/Kingfisher `27b6d12b0992`, apple/swift-argument-parser `56a2bc5f22e0`, vapor/vapor `7bb6ad2c83fd`
- Zig: karlseguin/http.zig `f9ee9988b066`, mitchellh/libxev `451a2bc03644`, zigzap/zap `b12c07dd8cbb`, zigtools/zls `ceb8d3f6a070`
