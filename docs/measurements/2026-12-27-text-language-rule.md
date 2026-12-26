# How the text language replication picks its tasks

Date: 2026-12-27. Written before any repository below was scanned for it, so the tasks it yields are not
chosen by somebody who has seen how the plugin did on them.

The first ten tasks for languages read as text ([the note](2026-12-27-text-language-trials.md)) were
picked by hand, and the plugin was changed after a first round on them. They show what the build does
on tasks it was built with. This rule picks one task in each of the scored languages those ten did not
cover, and every result is published.

## The rule

1. **Languages.** The twenty scored languages, less the seven the ten tasks cover (C, Dart, Elixir, Lua,
   Scala, Shell, Swift): C++, Clojure, Erlang, Groovy, Haskell, Julia, Objective-C, OCaml, Perl, PowerShell,
   R, Solidity and Zig.
2. **Repositories.** For each language, go down its line in section 6 of
   [the language note](2026-12-26-every-other-language.md), in its order, at the commit it names. Skip a
   repository of the ten tasks, and one that holds 10,000 tracked files or more. Take the first that
   passes step 3.
3. **Helpers.** Run `scan`. From every area file, collect each name in a "functions files here call from
   elsewhere" line and in a "most imported from here" line, with its file count. Keep a name that is a function or a method
   written in that language. Drop types, classes, macros, constants, a name under a test or an example
   directory, and a name fewer than three files call. Take the name with the most files; break a tie by the
   name's alphabetical order. A repository with no such name fails this step.
4. **The task.** Ask for one small new file in a source directory, not a test one, that holds no file
   calling the helper, where the language lets the new file call it. Describe the behaviour the helper's own code implements, as one part
   of a feature, in plain words, and never name the helper, its file or its directory. Keep the
   prompt to the shape of the earlier ones: the path of the new file, what it defines, the behaviour, and
   "Keep it small."
5. **The checks.** `did`: the new file exists. Check: the new file calls the helper, as a pattern over the
   file, a call through an alias or an import included. Nothing else is scored in advance.
6. **The runs.** The scenario files are fixed before the first session. 10 sessions per arm on
   `claude-haiku-5-5` and 5 on `claude-opus-5-6`, both at medium effort, with the plugin and with nothing, in the harness the ten
   tasks ran in.

## Where the rule leaves judgement

Step 4 is written by somebody who has seen the helper, so the wording and the new file's directory are
choices, within the limits above. The prompts are published with the scenarios, so a reader can judge
whether one gives the answer away.

## What it picked

Written before the first session of these thirteen.

| language | repository | helper | files that call it, as the map counts | the new file |
|---|---|---|---|---|
| C++ | catchorg/Catch2 | `make_unique` | 16 | `src/catch2/matchers/` |
| Clojure | clj-kondo/clj-kondo | `run!` | 17 | `script/` |
| Erlang | ninenines/cowboy | `cowboy_router:compile` | 47 | `src/` |
| Groovy | apache/groovy-geb | `clearCacheAndQuitDriver` | 5 | `module/geb-spock/src/main/groovy/geb/spock/` |
| Haskell | haskell/aeson | `genericParseJSON` | 12 | `src/Data/Aeson/` |
| Julia | JuliaData/DataFrames.jl | `groupby` | 20 | `src/join/` |
| Objective-C | SDWebImage/SDWebImage | `sd_imageWithData:` | 6 | `SDWebImage/Private/` |
| OCaml | ocaml/dune | `User_error.raise` | 232 | `src/ocaml/` |
| Perl | PerlDancer/Dancer2 | `Dancer2::Core::Request->new` | 14 | `lib/Dancer2/Logger/` |
| PowerShell | pester/Pester | `Should` | 152, then 54 | `src/functions/assert/Common/` |
| R | tidyverse/ggplot2 | `ggplot` | 108 | `data-raw/` |
| Solidity | Vectorized/solady | `LibClone.clone` | 8 | `src/tokens/` |
| Zig | mitchellh/libxev | `ThreadPool.init` | 9 | `src/linux/` |

Where the rule had to be read:

- **A count the code does not bear out.** fmt's `size` and clj-kondo's `out` stood on the lines with three files or
  more, and the code shows fewer than three that call them, so both were dropped. Writing the tasks is how those two
  and Pester's 152 were found: the plugin credited callers that call something else, and that was fixed before the
  first session (B84). No task was changed for it. With the count right, Pester's `Describe` and `Context` stand
  above `Should`, and no source file has a use for either, since they open a test.
- **A repository of the first ten.** OpenZeppelin's contracts, first on Solidity's line, held one of those tasks.
- **No directory left.** fmt fails step 4, because both its source directories already call its first name, and so does
  dplyr. AFNetworking is left for SDWebImage since the one directory with no caller is the helper's own, which the new
  file's path would name.
- **What a type is.** http.zig's first names are functions that return a type, and were dropped as types.
- **What an answer is.** The new file can be written well without the helper in several of these, by
  `Plack::Request` in Dancer2, a hand-written instance in aeson or Pester's own internals. The check counts each as a
  miss in both arms. Any session is likely to call `ggplot` for a plot.
