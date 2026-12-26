# Contributing

Everyone taking part here keeps to the [code of conduct](CODE_OF_CONDUCT.md). A security problem is
reported privately, the way [SECURITY.md](SECURITY.md#reporting-a-vulnerability) says, and never in
a public issue.

Read `DECISIONS.md` first. It is 403 numbered rows, each one a measurement or a review finding
reduced to the decision it forces on the code. It is the build contract, and most questions you will
have about why something is shaped the way it is are answered there. The file is the index: one short
line per row, with the decision, a one-word status and a link. The measurement behind a row and what
the code does about it today are in the row's own file, `docs/decisions/<id>.md`.

## Setup and tests

Node 22 or newer. ES modules, `.mjs` throughout. Three runtime dependencies: `oxc-parser`,
`flow-remove-types`, loaded the first time a `.js`-family file is rejected, and `web-tree-sitter`,
the runtime for the grammars under `plugins/anatomiya/grammars/`. Ruby
dimensions need `prism` 1.x, a default gem on Ruby 3.4 and up, so a system Ruby is
usually enough. If you do not have Ruby, the Ruby tests skip and the rest still run.
The dev dependency `ignore` is the package Claude Code matches a rule's `paths` with, so the
tests read a rendered `paths` list through it. `fast-check` drives the fuzz cases in `test/fuzz.js`
(B78). The other seven dev dependencies are the grammar packages the vendored `.wasm` files are
copied from.

```sh
npm install --ignore-scripts
node --test 'test/**/*.test.mjs'
```

Install with `--ignore-scripts`. No dependency needs an install script, and the seven grammar
packages each declare one that would load a native binary this project never uses. CI and the
release install the same way.

`npm test` runs the same thing. A single file while you are working on it:

```sh
node --test test/encode.test.mjs
```

Changing what `plugins/anatomiya/package.json` depends on takes one more step:

```sh
npm install --ignore-scripts   # the marketplace's own lockfile
npm run lock:plugin            # the plugin's, seeded from it
```

The plugin ships a lockfile of its own because Claude Code installs a plugin's dependencies from the
one beside its manifest, and the marketplace's is a directory up where the loader never looks. It is
seeded from the marketplace's resolutions rather than resolved afresh, so the two cannot answer
different versions for one range. `npm run validate` refuses a plugin whose lockfile is missing,
stale, or disagreeing. A Dependabot bump of a runtime dependency arrives with the plugin's lockfile
behind, so run `npm run lock:plugin` on it by hand. A workflow once did that and pushed the result,
but a commit pushed with a workflow's token gets no CodeQL or dependency review run, two of the
checks `main` requires, so its pull request could never merge.

Moving a grammar package to another version takes one more step too:

```sh
npm install --save-dev --save-exact --ignore-scripts tree-sitter-go@<version>
npm run grammars            # copies each .wasm into the plugin and rewrites grammars.json
```

The plugin ships each grammar's `.wasm` and not its package, which is mostly native prebuilds and C
source. `grammars.json` records the package, version and SHA-256 each copy came from, and
`npm run validate` refuses a copy whose hash is not its entry's or its installed package's file's,
an entry whose version is not the root lockfile's, and an installed package that is not at the
lockfile's version. It does not load a grammar; the test suite does, and reads the ABI there.
Dependabot is told to leave the grammar packages alone, because a bump is red until the step above
is run, so a new grammar release is something to look for by hand.

No test framework, no mocks, no fixtures generated at runtime. `node:test` and `node:assert` only.
Tests that need a repository build one in a temp directory with real `git init` and real commits,
because half the behaviour under test is git behaviour; most make it through `test/repository.mjs`, where
the branch, the identity, signing and the temp path are decided, and a few keep a git setup of their own (G22). A failure no real repository or disk can
produce, such as a git ended by a signal or refusing one question, is stood in for that one call, and
every other call still reaches the real thing: `test/git-script.mjs` scripts git's answer inside the
test's own process, `test/git-stub.mjs` puts a stub git ahead on `PATH` for a child process the test
starts and for the tests of how `git.mjs` runs git, and `test/fs-stub.mjs` replaces one `node:fs`
export for the length of one call.

Run the tool against a real repository before you send anything:

```sh
node plugins/anatomiya/bin/anatomiya.mjs scan /path/to/some/repo --dry-run
```

`--dry-run` prints the plan and writes nothing.

## Comments

Comments say why. Never what.

The code the plugin ships is dense with reasoning and thin on narration, and that is the target. A comment
earns its place when it carries a measurement, a gotcha that bit someone, an invariant a future
editor would otherwise break, or the reason an obvious approach was rejected. Look at
`plugins/anatomiya/lib/corpus.mjs` and `plugins/anatomiya/lib/pool.mjs` for the density to aim for.

Match the surrounding density. Some files here carry a long block at the top and almost nothing
after it. Do not sprinkle line comments through a file whose siblings have none.

Do not write:

- restatements of the line below
- section labels (`// Constants`, `// Helpers`, banner bars)
- ticket references, PR numbers, or "as discussed"
- narration of the change (`// changed from X`, `// new`)
- planning leftovers (`// TODO: confirm with someone`, `// for now`)

Do write the thing that stops the next person undoing the work:

```js
// Measured: oxc reports UTF-16 code units and prism reports UTF-8 bytes, and
// 5.4% of real files are non-ASCII. Slicing the disk buffer corrupts silently.
```

## Every non-obvious decision traces to a row in DECISIONS.md

This is the rule that keeps the repository from drifting back into guesses.

If you write code whose shape is not obvious from reading it, there must be a row in `DECISIONS.md`
whose file says why, and the code comment should be a short version of that row rather than a
pointer to it. A comment may end with the row's id in parentheses, `(F17)`, and the shipped code is
full of them: an id
here names this repository's own register rather than a ticket, and the row it points at is one file
away, at `docs/decisions/<id>.md`. A ticket number, a PR number or a link to a conversation is none
of that, and stays out. `npm run check:docs` reads every comment of a `.mjs` file under
`plugins/anatomiya/lib`, `plugins/anatomiya/bin` and `scripts` and fails on an id no row carries,
naming the file and the id, so the row is written in the change that cites it.

If there is no row yet, add one. A row is written in two places, and `npm run check:docs` fails when
they disagree.

The first is its own file, named by its id. This is `docs/decisions/E4.md`, whole:

```
# E4

Section: E. Baseline and drift

## Decision

An area whose candidates all postdate the baseline emits no directive

## Why

Greenfield directories are where agents write most

## Status

**done** `reduce.mjs` (`blockedFor`, ordered ahead of the gates by `verdictFor`), `baseline.mjs` (`areaBlock`)
```

The second is one line in `DECISIONS.md`, in the table of the section the file names:

```
| E4 | An area whose candidates all postdate the baseline emits no directive | done | [E4](docs/decisions/E4.md) |
```

To add a row:

1. Take the section's letter and the next number after its last row. An id is never reused, and a
   row is never renumbered, because the code cites rows by id.
2. Write `docs/decisions/<id>.md` in the shape above: `# <id>`, a `Section:` line that repeats the
   section's heading in `DECISIONS.md` without the `## `, then `## Decision`, `## Why` and
   `## Status` in that order. Write the Why and the Status one sentence per line, so a search of the
   directory answers with a sentence. A line may be long. `## Why` may have nothing under it, and
   the other two may not. Each heading is written once.
3. Add the row's line at the end of that section's table in `DECISIONS.md`: the id, the Decision,
   the short status, and a link to the file.
4. Raise the count of numbered rows by one in the three places that state it: the first paragraph
   of this file, `README.md` and `docs/why.md`. The gate holds each to the number of rows.

To change a row, edit its file. The line in `DECISIONS.md` moves only when the Decision or the short
status did.

Three things have to agree between the two, and the gate names the file and the row when one does
not:

- The Decision is one text. In the row file a `|` is written bare, and in the index it is written
  `\|`, since the index is a table.
- The short status is one of three words: `done` where the file's Status opens with `**done**`,
  `partial` where it opens with `partial`, and `todo` where it opens with `todo`. A Status that
  opens with none of the three fails the gate.
- The section is the one the row's line sits under.

Every row has a file and every file has a row. `node scripts/decisions.mjs` prints the record as one
table with a whole row on each line, for reading a section from top to bottom.

Nothing checks where the line breaks fall in a Why or a Status. The reader joins the lines under a
heading with a space, drops the blank ones and the whitespace at a line's end, so moving a break
never changes a row's text. One sentence per line is for the search, and it is yours to keep.

The Why is where the work is. "It seemed cleaner" is not a why. A measurement, a probe that
overturned an assumption, or a concrete failure you reproduced is a why. Numbers beat adjectives:
"271x faster, 0.84s against 103s" is a why; "much faster" is not.

The Status says what the code does today, not what it should do. It opens with `todo`, with
`partial` and the file name, or with `**done**` and the file name. Moving a row from `todo` to
`done` is part of the change that does it, in the row's file and in its line of the index.

Changing an existing row means saying what new evidence overturned the old one. Rows are not opinions
and they do not get edited because a new implementation would be tidier.

## The glossary says what a word means, and only a reader keeps it true

`CONTEXT.md` is the vocabulary: what each term is, and the words to avoid for it. It is a glossary
and holds no implementation detail. Use its terms in a claim, an issue title, a test name and a
comment, and never a word on a term's `_Avoid_` line. `check:docs` holds every entry of two or more
words, or hyphenated, that carries no note in parentheses, plural or not; a note such as `(for the
counted set)` marks a word with another sense here, and a single word is a reader's to judge.

A term the code has moved away from is worse than no term, because a reader trusts it. Eleven entries
had drifted before anybody set the file beside the code: `Conforming` said "a candidate matching the
positive pattern" while a counter-stated slot printed the candidates matching the counter-claim, so an
area file said "5589 of 5589 sites" where the glossary's word meant 0.

If your change moves what a word means, move the entry in the same change. If it adds a word a reader
will meet, add the entry. (G12)

`npm run check:docs` reads the file and holds two things: every entry is whole, and `Unexamined` still
names every outcome `parse.mjs` counts a file as. Shape, and one closed set the code owns. Whether an
entry is still true is not mechanically checkable, and is on you and on whoever reviews it.

## Adding a dimension

Start at `docs/dimension-intake.md`, not at the registry. A row goes in the table before it goes in
the code: which glossary entries the key answers, what it is renamed from if its own name would read
as a verdict beside a ratio, and whether it has a denominator at all. `npm run check:docs` fails if a
shipped key has no row there, and `plugins/anatomiya/lib/dimensions.mjs` refuses to load a claim that names a
principle. (G2, G3, G4)

A dimension is one counted claim about one area. It carries three numbers, never one:

- `applicability` files holding at least one candidate site. Not files that could hold one: a site
  the predicate cannot see is a file that does not count, which is why a narrow predicate has to be
  audited against the area's file count rather than trusted
- `candidates` sites inside those files where the construct appears
- `conforming` candidates matching the positive pattern

The ratio is `conforming / candidates`. Counting files instead of sites was measured flipping 10 of
39 verdicts, in both directions. It hides real conventions and it manufactures false ones.

A dimension whose claim belongs to a framework carries `framework: "rails"`, and is offered only
where the corpus shows that framework (C8). Mark one only where the predicate cannot see its own
context from a single file: `model_callbacks` and the migrations already gate on an `ActiveRecord`
superclass and need nothing, while `zone_aware_time` cannot tell Rails from plain Ruby by looking at
`Time.now`.

Where the code goes:

- `plugins/anatomiya/lib/registry.mjs` the registry: `REGISTRY`, `REGISTRY_KEYS`, `rowsOfKind`, `rowsForLangs`,
  `rowByKey`. Three lists are declared elsewhere and assembled here, and the load battery runs here
  once over the union. A row not reachable from here does not ship, whichever file declares it. Ask
  this module rather than spelling the union of the three lists yourself (C17)
- `plugins/anatomiya/lib/dimensions-base.mjs` the five core JS and TS rows. They sit apart from
  `dimensions.mjs` so a parse child loads its own engine's rows and no other's (B69)
- `plugins/anatomiya/lib/dimensions.mjs` the `ALL_DIMENSIONS` list the parent selects from, the load
  battery, and each row's walk (`WALKS`, `walkFor`)
- `plugins/anatomiya/lib/walk.mjs` `dimensionsFor()`, the selection: the tree rows of the list its
  caller names, by language, tier, framework and capability. A parse child names its own engine's
  tables: `ROWS` in `parse-file.mjs` for oxc, `TREE_DIMENSIONS` from `dimensions-tree.mjs` in
  `tree-sitter-file.mjs`, and the prism tables in `ruby-shard.mjs`
- `plugins/anatomiya/lib/dimensions-extra.mjs` the rest of the JS and TS set
- `plugins/anatomiya/lib/dimensions-jsx.mjs` the React surface, `langs: ["jsx"]` only
- `plugins/anatomiya/lib/dimensions-ruby.mjs` Ruby, walking prism nodes through `walkRuby`
- `plugins/anatomiya/lib/dimensions-rails.mjs` Rails schema and migrations, also prism
- `plugins/anatomiya/lib/dimensions-tree.mjs` the rows asked of Python, PHP, Go, Java, C#, Rust and Kotlin, in
  `TREE_DIMENSIONS`, walking a plain copy of a tree-sitter tree through `walkTree`
- `plugins/anatomiya/lib/dimensions-lexical.mjs` the rows asked of the languages read as text, in
  `LEXICAL_DIMENSIONS`, walking the definitions of one file through `walkLexical`
- `plugins/anatomiya/lib/lexical-shapes.mjs` how each of those languages writes a definition, and
  `lexical-languages.json` what its comments, strings and extensions are
- `plugins/anatomiya/lib/lexical-read.mjs` the definitions of one file: the language's shape over the text
  `lexical-mask.mjs` blanked, C-like languages by their braces (`lexical-braces.mjs`), what documents each
  (`lexical-docs.mjs`) and what the file calls (`lexical-calls.mjs`)
- `plugins/anatomiya/lib/declared.mjs` which declaration, a C prototype or an Ada specification's, documents a
  definition that has no doc of its own (H63)
- `plugins/anatomiya/lib/tree-shapes.mjs` what each grammar calls a function, a class, a comment, a handler and an
  import, and the imports, calls and definitions the code index and the reuse line read. One of the two files that spell a grammar's node type or field name: the other is the
  oracle in `scripts/measure-inert.mjs`, which reads the grammars apart from the rule it measures
  (B75), and a test holds each of the two to the grammars the plugin ships
- `plugins/anatomiya/lib/tree-facets.mjs` whether a file of those seven declares a test case, and for which runner
- `plugins/anatomiya/lib/pairing.mjs` file-to-file obligations and the `PAIRINGS` list. These are the one class the
  parse worker never runs, because it runs a program and an obligation has no program to run
  against. `reduceArea` composes both
- `plugins/anatomiya/lib/dimensions-naming.mjs` the learned rows, and `NAMING_CORPUS`, the filename row the reducer
  composes off the corpus rather than off a tree

Twenty-two modules hold no row and sit under the scan, the check, the hooks or several of them. A change to how a file is written, how a
lock is taken, what a transcript record says, when the echo delivers, which added lines the reuse check asks
about, which claims a changed file breaks or how a history walk is fed goes in the one that owns it:

- `plugins/anatomiya/lib/store.mjs` how a file this tool writes reaches the disk: the staged name
  and its reading, `writeTemp` and `atomic`, the 64 MiB bound on a read, `putBack`, and
  `replaceAll`, which replaces a set of files and puts every one back when one fails, and
  `isFileAt`, the one test of a regular file at a path. It imports
  only the path encoder, so the pin and the refresh state are written through it without importing
  the record's module to write (A115)
- `plugins/anatomiya/lib/contained.mjs` a path held inside the repository and a file read bounded by
  what this tool may hold: `resolveInside` (lexical containment, then realpath on both sides, failing
  closed), `readHead` and `readTail` through a typed handle under `HEAD_BYTES`, `namesIn`, `isLink` and
  `realpathOrNull`. It knows nothing of the map; `rules.mjs`, which does, reads it (F2, F17, F30)
- `plugins/anatomiya/lib/lock.mjs` the one lock the echo and the refresh worker take: an exclusive
  create, and a dead lock broken through a lock token. What makes a lock dead is a judge the caller
  passes, `mtimeAge` or `ownerAge`, and the store's two named locks sit in one table with their
  judges, `LOCKS`, read by `takeLock` and the sweep's `leftLockTokens` both (A118). An entry at a
  lock's name that is no lock is its to tell apart:
  an empty directory is removed, and anything else that will not go is thrown with `blocked` (A117)
- `plugins/anatomiya/lib/transcript.mjs` what Claude Code's transcript records say, by functions
  that take text, so a hook reads the transcript once for several answers, and the one table of
  what makes a record a compaction (A116)
- `plugins/anatomiya/lib/echo.mjs` whether the echo delivers on a call: `echoDue` over a digest, a
  transcript and the plugin's data directory, `heldIn`, the walk of the window that
  `scripts/measure-echo.mjs` replays through, and `echoContext`, the map under its stamp and its
  digest, which only the echo verb loads (A119, A92, A100)
- `plugins/anatomiya/lib/payload.mjs` the hook contract on the wire: the payload read off stdin,
  bounded and timed out, the one object written back, and which transcript is a call's window. A
  leaf, which is what lets the binary read a payload before it knows which verb's modules to load
  (A24, A45, A100)
- `plugins/anatomiya/lib/settings.mjs` the settings entry an older version arranged and its
  removal, which only a scan runs (A24, A25)
- `plugins/anatomiya/lib/find-command.mjs` the `find` command, apart from the other commands so
  its arm loads the index reader and the query side and none of the scan (H60, A124)
- `plugins/anatomiya/lib/judge.mjs` the one judge: the parses of each changed file at both ends, the
  sites the change introduced and the verdict on each, over the files, the base and the cap its caller
  hands it. `check` and the end-of-turn style check both go through `judgeSites`, so a session is never
  told to change a line the check passes (A131)
- `plugins/anatomiya/lib/session-change.mjs` what this session changed in one checkout, read once for
  every question a stop asks: the files its own calls wrote, the lines each gained and the path the base
  holds it at (A91, A129, A131)
- `plugins/anatomiya/lib/stop.mjs` the one answer to the `Stop` hook: when it may speak, the block that
  holds the reuse ask with the broken claims beneath it, the record of the next stop, and which marks the
  transcript already holds (A91, A131)
- `plugins/anatomiya/lib/style.mjs` the end-of-turn style check as the hook's process sees it: the judge's
  own process, its clock and its scratch directory, and the words that hand a broken claim back. It loads no
  dimension and no parser (A131)
- `plugins/anatomiya/lib/session-judge.mjs` the style check as the judge's process sees it: which findings
  a stop hands back, the map read, and the drift cap asked of the check's own function. `style-worker.mjs`
  is the fork shell around it (A131)
- `plugins/anatomiya/lib/moves.mjs` which file each new one was moved from, by text alone, for a plain `mv`
  git pairs nothing of (A131)
- `plugins/anatomiya/lib/inert.mjs` which of a file's lines define nothing callable, the one question
  the end-of-turn reuse check asks: `inertLinesOf`, the line rules of oxc and prism, and
  `REUSE_PARSE_MS`, the second every file of one stop shares: the line rules' reads, and the
  tree-sitter loads, parses and walks
  (A91, B73)
- `plugins/anatomiya/lib/inert-tree.mjs` the same answer for the seven tree-sitter languages, read
  off the file's tree with the kinds `tree-shapes.mjs` lists, in a walk that reads the stop's clock.
  Loaded on the first such file a stop reaches (B68, B74)
- `plugins/anatomiya/lib/tree-sitter-runtime.mjs` the tree-sitter runtime and one parser per grammar,
  loaded once per process for the scan's worker and for the reuse check. It imports no walker and no
  dimension, which is what lets the Stop hook parse (B73)
- `plugins/anatomiya/lib/symbols.mjs` the one shape every engine's facets give a definition the code
  index reads, and the text helpers that read its doc comment and parameters off the source (H60)
- `plugins/anatomiya/lib/code-index.mjs` the code index: who imports each definition and the file a scan
  keeps. Nothing on a hook's path loads it (H60)
- `plugins/anatomiya/lib/find.mjs` how `find` splits, weighs and ranks a question over the index, and
  the weights it ranks by (`RANKING`): the query side, which the Stop hook loads (H60, A126)
- `plugins/anatomiya/lib/index-home.mjs` the index read back and checked, which checkout's answers, a
  linked worktree's main checkout's included, and whether its last scan could not write one: what the
  Stop hook, `find` and the doctor ask of the index, without the scan's imports (H60, A124)
- `plugins/anatomiya/lib/history.mjs` the two history walks' feed: `historyFields`, which replays a
  history store's commits and asks git for the rest, the stamp a history store is used under, and
  `saveHistory`, which takes that stamp again before it writes (D15)

To change which lines the reuse check asks about in one of the seven languages, write the case in
`test/inert-tree.test.mjs` through its `asking` helper, which puts every line of the case to the
oracle of `scripts/measure-inert.mjs` as well: a line the rule leaves out and the oracle names fails,
and so does a line that asks and the oracle does not name, unless the case lists it as unproven. A
kind added to `tree-shapes.mjs` needs a sample holding it in `test/tree-samples.mjs`. Then run
`node scripts/measure-inert.mjs --commits 200 <repository> ...` over the 21 repositories of the seven
languages from a frozen copy of the tree: the oracle's count must stay at zero, and a hunk that
moved from asked to left out is read before the change is kept (B75).

The shape:

```js
{
  key: "swallowed_error",
  claim: "catch blocks use the error they caught",
  counterClaim: null, // discarding the error is an absence, not a style anyone picked
  precision: "precise",
  applicabilityPredicate: {
    sites: "a file holding at least one catch clause, whether or not it binds the error",
    blind: null,
  },
  langs: ["js", "jsx"],
  visitor(program, add) {
    return {
      node(n, ctx) {
        // one add() per candidate site, conforming decided per site
      },
    };
  },
}
```

A row that asks nothing of a test file declares `outsideTests: true`, and `outsideTestTrees: true` on
top where a whole test tree stands in for the code under test, as a route row's does; the walk then
hands it no node of such a file, by the one rule in `test-shape.mjs`, and the file stays eligible
(C73). A row that learns its class from a closed vocabulary declares `classes`, the values its sites
vote with, which the check enforces inside and a model default is held to (C74).

A row is a visitor of the one walk its engine takes over each file (B49): `walk` for JavaScript,
`walkRuby` for Ruby, `walkTree` for a tree-sitter tree, `walkLexical` for a language read as text. Its file declares `visitor` and nothing else: `dimensions.mjs` gives every
visitor row its `run` with `fromVisitor` on its engine's walk, so the check and the tests can still
ask one row at a time. Work that needs the whole file goes in an optional `done()` after the walk. A
row that never walks, because it reads `program.body` alone, declares `run` instead.

A type-checked row, one of `SEMANTIC_DIMENSIONS` in `dimensions-semantic.mjs`, also declares
`sited(ts, source)`, which says off the tree alone, with no type, whether the file holds a site of
the row. The checker's job asks it of every file before it walks a row (B72), and a row that
declares none is refused when the module loads, by name.

A file-to-file obligation is the same three numbers with the site defined differently: the site is
the file, so `candidates` equals `applicability` and `conforming` counts the producers whose companion
exists. It carries no `run`; the shape is a directory pair:

```js
{
  key: "model_spec",
  kind: "pairing",
  claim: "a model ships with a spec",
  counterClaim: null,
  precision: "precise",
  applicabilityPredicate: {
    sites: "a .rb file anywhere under app/models whose own name does not end in _spec.rb, once the repository is seen using that suffix at all",
    blind: null,
  },
  langs: ["ruby"],
  from: "app/models",
  to: "spec/models",
  ext: ".rb",
  companionSuffix: "_spec.rb",
}
```

Three rules are particular to this class. A repository is only asked the question for a companion
suffix it actually uses, because producers exist whatever the repository tests with and a row that
can only read zero is a false statement rather than a measurement. A companion is a file named like
one that the tests line would also count as a test (H29, H35): a RuboCop cop named `..._test.rb`
outside every test tree opens no minitest row, and a spec the parse found empty answers no producer,
in the scan and in the check alike.

`to` is the declared pair, and it is a prior rather than an answer. The root is learned from the
corpus by asking each producer which file ends with its own path tail, and the declared pair stands
where the evidence ties or finds nothing (C9). Measured on alphagov/whitehall, whose model tests sit
under `test/unit/app/models`: the app/models area read 0 of 160 against the declared `test/models`
and reads 117 of 160 against the root it actually uses. A tie learns nothing, or an obligation is
decided by whichever filename sorts first.

And every such row carries `companionsElsewhere`, the producers whose companion is missing where the
predicate looks but whose namesake exists elsewhere, matched on the same path tail the root is
learned from, so `users/create_spec.rb` is never the namesake of `orders/create.rb`. It is the number that separates "this
repository has no such habit" from "the predicate is looking in the wrong place", which is what made
the learned root worth building.

`counterClaim` is not optional. It is the sentence an area is handed when it consistently does the
opposite, and it is hand-written because a machine negation names nothing for the agent to write and
because writing the inverse out loud is where an inverse that is really a defect becomes visible.
Where the other side is a defect rather than a style, the value is an explicit `null` with the reason
beside it. An absent key is not a third state, and `npm run check:docs` fails on one.
Where the inverse is worth telling a session and a site that breaks it is no mistake, as a comment
somebody wrote in a directory that has none, the row says `counterUnjudged: true` as well: the area
file states the inverse and `check` holds nobody to it.

`claim` is rendered to the agent, so write it as a statement about the code, not a verdict about the
repository. A rendered `1.0` next to a principle's name reads as a philosophical endorsement instead
of a measurement.

`precision` is `precise` or `partial`. Mark it `partial` when the predicate under-counts applicability
in cases the parser cannot see, for example a `throw` inside a helper the caller wraps. That is the
dangerous direction, so a `partial` dimension can never reach top severity. Guessing `precise` to get
a stronger directive is the worst thing you can do here.

`run` calls `add({ node, conforming, where })` once per site. `where` names the site's place, used
to make an exception readable and to tell two alike sites apart in `check`. A JavaScript row takes
it from `whereOf` in `walk.mjs`: the declaration's name under the nearest named class around it,
`Class.method`, or under the name an object literal holding it is bound to, `api.run`, and for an
unnamed function the place of the nearest named declaration around it (F28). The tree rows give
`A.run` from `ownerOf` and the Ruby rows `A#run`. Never `declName` of the function alone. A file
that produces no hits is not applicable and drops out of `applicability` on its own, which is why
`run` must not `add` for files where the construct never appears.

Then register it so `dimensionsFor()` returns it for the languages it claims, and add tests. A new
oxc table is registered twice: in `ALL_DIMENSIONS` in `dimensions.mjs`, and in `ROWS` in
`parse-file.mjs`, in the registry's order, since a JavaScript child selects from `ROWS` alone;
`test/parse-file.test.mjs` refuses an oxc table missing from `ROWS`. Every
dimension needs at least a conforming case, a violating case, and one case that must not be counted
at all. That third one is where the bugs live: a property key that spells the same name as a
binding, a rethrow inside a catch, an inner arrow whose `try` sits inside the outer function's byte
range.

A dimension with no writable applicability predicate does not ship, and the predicate is a field
rather than advice. Every row carries:

```js
applicabilityPredicate: {
  sites: "a file holding at least one catch clause, whether or not it binds the error",
  blind: null,
},
```

`sites` says which files could participate at all. Write it from the `run` body, not from the claim:
the claim says what conforming means, this says what applicable means. `blind` is what the predicate
cannot see, and it is tied to `precision` so the marker and the reason cannot disagree. A `partial`
row needs a sentence there; a `precise` row spells `null`. An absent key is not a third state, and
`assertApplicability` refuses the whole registry at load over one.

Then add the witness pair in `test/applicability.test.mjs`: the sources your sentence says are
applicable, and the neighbouring construct that must not count. A row with no witness fails the
completeness test, and a sentence the code disagrees with fails the other two.

`applicable` is a list, and the length is the point. Where your sentence names several forms, write
one source per form the code treats differently: two call shapes, two node types, two spellings.

Where the predicate recognises its construct through a closed table of names, every member of that
table gets driven through it: in the witness list where the members are few, and in `TABLES` where
they are not. Either way the members are written out in the test rather than read from the table. A table is one shape, so the witness pairs never notice it shrinking: dropping
`next-intl` from the module list makes every file in such a repository inapplicable and changes no
shape at all. An expectation read from the table would agree with the table by construction and
could never disagree with it, which is why the list is spelled out. One source proves the sentence names something and nothing more:
narrowing `optional_chaining` from six receiver names to one under-counts its applicability sixfold
and a single `opts` witness stays green straight through it. Where the sentence promises a count,
say the count, since a non-zero assertion proves nothing about it:

```js
applicable: [{ source: `<Child {...p} {...q} />`, sites: 2 }],
```

`inapplicable` is a list too, and each exclusion your sentence names earns one, by the same rule. Writing the
applicable half and finding it hard is itself the answer: a predicate nobody can demonstrate is one
nobody can audit.

The share is auditable across repositories rather than by eye, one line at a time:

```sh
npm run audit:applicability -- /path/to/repo/.claude/anatomiya/facts.json ...
```

It flags any `precise` row whose median `applicability / langFileCount` sits under 0.25, falling back
to the area's own file count where a slot has none, which is what the gate divides by. A flag is a
prompt to open the row, never a verdict: measured across four repositories, all six flagged rows
named a construct that is simply rare. The share is not what finds an under-counting predicate. It
cannot separate one from a rare construct, and the one under-count found so far was caught by a
witness, on a row the share never flagged.

### A row over a tree-sitter tree, and a language on that engine

A row for one of the seven tree-sitter languages reads a plain copy of the tree: nodes of
`{ type, start, end, line, field, text, tokens, children }`, with offsets in UTF-16 units into the
source the row is handed. The copy keeps named nodes only. `tokens` is the one place a row sees an
anonymous token: it lists them for a node whose type its language names under `tokensOf` in
`plugins/anatomiya/lib/tree-shapes.mjs`. The root also carries `lang`. The wasm tree is deleted before the row runs (B62), so there is no other node to
reach for.

A row never spells a node type or a field name. Those go in `plugins/anatomiya/lib/tree-shapes.mjs`, one entry per
language, and the row reads them from `SHAPES`. `test/tree-shapes.test.mjs` loads each vendored
grammar and asks it for every name in the table, and it requires every name to appear in the tree
of that language's sample in `test/tree-samples.mjs`. So a grammar release that renames a node
fails a test. A name spelled inside a row is held by nothing, and after the rename it counts zero.
Add the construct to the sample when you add a name.

The row lists only the languages whose measured repositories differ on it, by the bar below, and
its DECISIONS row names each language that was measured and left out, with the numbers. An unread
file gives the row no site (B63), and a C# file read with one branch gives it the kept branch only
(B64).

Moving a grammar to another version is the two commands under [Setup and tests](#setup-and-tests),
then the suite: `node scripts/grammars.mjs --check` (part of `npm run validate`) holds the copy to
its package, and the shapes test says which names the new grammar dropped.

A grammar is built for one language version, its ABI, and a runtime reads a range of them:
`web-tree-sitter` 0.27.1 reads 13 through 15. `plugins/anatomiya/grammars/grammars.json` records
each grammar's. Java, Rust and Kotlin are at 14 and Python, PHP, Go and C# at 15, so those three are
the first a runtime that raises its floor turns away. The test that fails then is `every vendored
grammar loads, reports the manifest's ABI and reads a sample clean` in `test/grammars.test.mjs`.
On a user's machine `doctor` names the files with both numbers, `java.wasm and rust.wasm and
kotlin.wasm are language version 14 and this runtime reads 15 through 16`, and a scan reads no file
of those languages. Dependabot holds
back the grammar packages and not the runtime, so it offers a `web-tree-sitter` update like any
other: run the suite on it, and move the grammars it turns away before it merges.

A language new to the engine is these sites, in order:

1. `plugins/anatomiya/lib/langs.mjs`: a `grammar(id, exts)` declaration and its place in
   `LANGUAGES`, and its line out of `lexical-languages.json` where it is read as text today, since two
   declarations of one id refuse to load. `placeTests` goes on the declaration where the language's tool
   collects a test by where the file sits, as cargo does (B21). `grammar()` answers `null` for it and nothing fails
   on a language that needed one: its tests by place are read as source. `rootPackage: true`
   belongs there too where the language's build makes the repository root a package like any
   directory, as Go's does: `grammar()` answers `false`, and a root package then sits in no area
2. the grammar package as an exact dev dependency, its entry in `GRAMMARS` in
   `scripts/grammars.mjs`, then `npm run grammars`; and a line under `ignore` in
   `.github/dependabot.yml` where the package's name matches neither `tree-sitter-*` nor
   `@tree-sitter-grammars/*`
3. `plugins/anatomiya/lib/tree-shapes.mjs` and `plugins/anatomiya/lib/tree-facets.mjs`: its entries
4. `plugins/anatomiya/lib/render.mjs`: its extensions out of `OTHER_LANGUAGE_EXTS`, or the overview counts its
   files as a language the map does not read
5. `plugins/anatomiya/lib/test-shape.mjs`, each entry decided by counting real repositories.
   `FAMILY_TEST_NAMES` (H48) is the one table the module refuses to load without. The others take
   a language or leave it out and nothing fails either way, so decide each:
   - `FAMILY_TREES` (H48, H50): left out, only the six shared names (`test`, `tests`, `spec`,
     `__tests__`, `cypress`, `e2e`) are a test tree for it, and no word of its build's own is
     read out of a mirror
   - `PAIRINGS` (H50): left out, no test directory is paired with a source tree, so a test answers
     by the mirror and the stem alone
   - `PACKAGE_SHELL` and `PACKAGE_FILE` (H50): left out, no directory is read as the one a
     package sits under and no file stands for its directory. Python is the one entry in each
   - `FEATURE_TREES` (H50): left out, a test at any depth of a test tree answers a package at the
     top of the tree. Python is the one entry
   - `FIXED_PLACE` (H38): left out, the first test written in the one place the language's tool
     reads tests from draws the placement finding. An entry is for a tool that fixes that place, as
     `go test`, Maven, Gradle and .NET do
6. `test/tree-samples.mjs` and `test/tree-broken.mjs`: an ordinary source, one the grammar answers
   with an ERROR node and one with a MISSING token
7. `scripts/check-docs.mjs` (`PROSE_NAMES`): the name prose gives it, without which the script does
   not load, and `scripts/e2e-corpus.mjs`: its probe body
8. the sentences `npm run check:docs` holds to the registry: `SECURITY.md` names the grammar's
   `package@version`, every sentence that counts the grammars, in words or digits (`seven grammars`,
   `7 grammar files`), counts one more,
   and so does the count of declarations in `docs/decisions/B21.md` (`The registry holds 286
   declarations`)
9. by hand, every place that lists the languages by name. No gate reads these, so a list left at
   seven names passes:
   - `README.md`: the paragraph under What it reads
   - `docs/usage.md`: the opening paragraph, the paragraph on the grammars the plugin carries, the
     list under Staying current, the sentence that counts the rows for each, and under Limits
     the paragraph, its table and the share each language's grammar leaves unread
   - `CONTEXT.md`: Engine and Family
   - `SECURITY.md`: the names beside the grammar packages
   - `docs/decisions/B60.md`, which names the seven
   - this file: `The other seven dev dependencies`, the line for `dimensions-tree.mjs`, and the
     sentence above on which grammars sit at which ABI
   - `plugins/anatomiya/README.md`, and `doctor.md`, `scan.md` and `setup.md` under
     `plugins/anatomiya/commands/`
   - the help text in `plugins/anatomiya/bin/anatomiya.mjs`
   - `docs/how-it-works.md`: the paragraph on the runtime in section 3, the sentence that counts
     the rows for each, the paragraph under Facets, the Language bullet in section 9, the share
     each grammar leaves unread, the sentence on which languages the notice knows a test by, and
     the table of test paths

   The list is what `grep -n Kotlin` finds in those files today: run it again for the new name's
   neighbours before trusting it.

`test/langs.test.mjs` and `test/parse-contract.test.mjs` pin the list of ids and fail until the
new one is in it. Before anything ships, measure how much of three real repositories the grammar
leaves unread, and write the rate into `docs/decisions/B63.md` beside the others.

A language read as text is a smaller change, and needs no grammar:

1. `plugins/anatomiya/lib/lexical-languages.json`: one line, its id, name, extensions and whole filenames, its
   comment marks and its strings, those a backslash escapes in under `strings` and the others under `rawStrings`
2. `plugins/anatomiya/lib/lexical-shapes.mjs`: an entry in `OWN` only where the shared words miss its definitions,
   and then a sample in `test/lexical-samples.mjs`, which `test/lexical-shapes.test.mjs` asks for
3. `plugins/anatomiya/lib/test-shape.mjs`: its entry in `LEXICAL_TEST_NAMES` where its tools read a test by a name
   the shared ones miss
4. `node scripts/languages.mjs`, which writes `docs/languages.md`
5. the count of declarations in `docs/decisions/B21.md` and above in this file, and the count of languages wherever
   `npm run check:docs` then names it, `site/index.html` among them. By hand, since no gate reads them there: the
   count of languages in `docs/decisions/B21.md` and `docs/decisions/B84.md`

A row about style is asked of it only once its reader was scored against a real parser: `MEASURED` in
`plugins/anatomiya/lib/dimensions-lexical.mjs` holds those.

A component language, a third beside `.vue` and `.svelte` such as `.astro`, is no grammar of this
engine. Its script blocks are read on the `oxc` engine (B52), and it is these sites, in order:

1. `plugins/anatomiya/lib/langs.mjs`: a `component(id, markup)` declaration and its place in
   `LANGUAGES`, its id in `EXTRACTORS`, and one more answer in `MARKUP` where its markup changes
   the script in a way neither `propsByExportLet` nor `mountsByName` says
2. `plugins/anatomiya/lib/script-blocks.mjs`: its scanner and its entry in `SCANNERS`, which the
   module holds to `EXTRACTORS` where it loads
3. the `langs` of each row it is asked, in `dimensions-base.mjs`, `dimensions-extra.mjs`,
   `dimensions-naming.mjs` and `dimensions-capability.mjs`, all under `plugins/anatomiya/lib/`: a
   row whose answer is in the markup stays off it (B54)
4. `plugins/anatomiya/lib/render.mjs`: its extension out of `OTHER_LANGUAGE_EXTS`, where `.astro`
   sits today
5. `plugins/anatomiya/lib/siblings.mjs`: the framework's package in `RUNTIME_MODULES`, the
   packages the imports roster passes over
6. `test/component-fixtures.mjs`: its components in `COMPONENT_FIXTURES`, the rows that hold for it
   in `HOLDS`, and its id on each row of `EXCLUDED` that misreads it
7. `scripts/check-docs.mjs`: its name beside `Vue` and `Svelte` in two places, the table that
   counts the rows asked of each (`component`) and the pattern under it that reads `24 for Vue`
   out of a document. Named in the table alone, a count written for it is read by nothing

`test/langs.test.mjs` and `test/parse-contract.test.mjs` pin the list of ids here too. Before
anything ships, run the scanner against the framework's own compiler on real files, as
`docs/measurements/2026-10-08-script-blocks-against-compilers.md` records for the two there are.

### Every site the row has to reach

The row is one edit and the rest are scattered, two of them in files you have no reason to open. In
order:

1. `docs/dimension-intake.md` the intake row, before the code (G2, G3, G4). A review gate: nothing
   writes it for you. It starts as `planned` and has to read `shipped` by the time the code does: the
   checker reports a missing row and an unshipped row as two different things, and a key shipping
   under a `planned` row is a decision nobody recorded
2. `plugins/anatomiya/lib/dimensions-base.mjs`, or the file for the row's language, and the list
   that file exports. The key, the claim, the counter-claim or an explicit `null`, the precision,
   the applicability predicate. A new table goes into `ALL_DIMENSIONS` in `dimensions.mjs` and into
   its engine body's own list (`ROWS` in `parse-file.mjs` for oxc), in the same order
3. `test/applicability.test.mjs` the witness pair: the sources your `sites` sentence says are
   applicable, and the neighbouring construct that must not count
4. the test file that holds the cases of the row's file: `test/dimensions.test.mjs` for
   `dimensions-base.mjs`, `test/naming.test.mjs` for `dimensions-naming.mjs`, `test/ruby.test.mjs`
   for `dimensions-ruby.mjs`, and the namesake test for the others: a conforming case, a violating
   case, and one case that must not be counted at all. A row that throws there fails with what it
   threw. Four more tests read every row and can fail on a new one. A JavaScript row needs its
   entry in `EXPECTED` in `test/component-rows.test.mjs`, what a person reading each component would
   answer, and for Vue and for Svelte its key in `HOLDS` or its reason in `EXCLUDED` in
   `test/component-fixtures.mjs`; a site in the shared source of `test/dimensions-extra.test.mjs`
   where `dimensions-extra.mjs` holds it; and one in `ROWS_SOURCE` in `test/walk.test.mjs`, which
   lets three rows go without. A claim of any language that ends on a mark, such as `)`, needs its
   line in `SCOPED` in `test/render.test.mjs`
5. `npm run defaults:seed` writes the key's entry in `plugins/anatomiya/lib/model-defaults.json`, seeded unmeasured.
   It reads `none` and fails open, so the row keeps stating until somebody measures it
6. `test/fixtures/counter-pins.mjs` the counter pin: `ELIGIBLE` where the row carries a
   counter-claim, `REFUSED` where it refuses one, with the reason beside it. A review gate too (C6)
7. `CHANGELOG.md` a line under `## [Unreleased]`
8. `README.md`, `docs/usage.md` and section 4 of `docs/how-it-works.md`, which state how many rows
   ship and how many speak each language, and the row's own line in section 4's table

Then `node scripts/check-docs.mjs`. It reaches four of the eight in one run, with the move beside
each: the intake row, the model default, the counter pin, and the counts with the table line. Two of
those four it will only ever report rather than write: the intake row and the counter pin are
decisions, and a checker that wrote them would be deciding for you. The witness pair is held
elsewhere, by `test/applicability.test.mjs`, which fails on a shipped row that has none. The last
two are held by nothing at all: the test beside the row's own file, and the changelog line. Those
are on you and on whoever reviews it.

A row that asks another engine a question a shipped row already asks goes under its own key, and
into `SIBLINGS` in `test/registry.test.mjs` beside the rows that ask it: the test holds each
language to one row per question, the set to learned rows or fixed ones alike, and each sibling's
claim and counter-claim to the sentence written there with the reason it differs (C72).

Dropping a row runs the same list backwards, and one site fails harder than the rest. Delete the
`plugins/anatomiya/lib/model-defaults.json` entry in the same change: the table is validated at load against the
registry's keys, so an entry naming a key that no longer exists throws on every import of
`plugins/anatomiya/lib/model-defaults.mjs`, which is every command. The intake row is the one site that stays: mark it
`dropped` with the reason rather than deleting it, or the entry is proposed again next quarter (G4).
Take the counter pin out of `ELIGIBLE` or `REFUSED`, take the witness pair out of
`test/applicability.test.mjs`, and bring the counts in `README.md`, `docs/usage.md` and section 4 of
`docs/how-it-works.md` down, which the checker fails on until you do.

## The bar a new dimension has to clear

**A dimension is only worth shipping if repositories genuinely differ on it.**

This is the bar that gets missed, so here is the case that produced it. `module_state_const` shipped,
and on a real repository it scored 620 out of 620. Not because that repository has a strong
convention about module-level bindings, but because `const` at module level is what the language
pushes you towards. The dimension measured a language default. It stated a directive that cannot be
violated, taught the agent nothing, and spent always-loaded context doing it. Every generated file
stays under about 40 lines for measured reasons, so a wasted line is a real cost.

A directive an agent could not have broken is worse than no directive. It burns context and it
teaches the reader that the map states obvious things, which is how a map stops being read.

So before a dimension is accepted:

1. **Run it on at least two real repositories** other than this one. Real means not written for the
   test, with history and more than one author.
2. **Report the numbers per repository** in the pull request: `applicability`, `candidates`,
   `conforming`, `ratio`, and the area they came from. Not a summary, the actual counts.
3. **The ratios must spread.** At least one repository must land below the 0.90 gate, and the spread
   between the highest and lowest ratio must be at least 0.15. If every repository sits at or near
   1.0, the dimension is a language default and it does not ship, however sensible the claim sounds.
   The 0.15 is a working threshold set to make the test bite, not a measured constant; if you think
   it is wrong, argue it with numbers and move it in the decision row that holds it. A row that
   learns its class, where the claim is whichever form an area holds, clears this point when the
   class differs between repositories of one language, since then no language default predicts it
   (C67).
4. **Sanity check the applicability predicate.** A wrongly narrow predicate gives ratio 1.0 over a
   small candidate set and reads as a strong convention. Compare `applicability` against the area's
   file count and be suspicious of anything under a quarter.
5. **Check it is not the linter's job.** If ESLint or RuboCop already fails the build on it, the map
   restating it is noise. The map is for what the linter does not enforce.

A claim that reads well and scores 1.0 everywhere is the failure mode this bar exists to catch. Kill
it early. Rejecting a dimension is a good outcome and worth a row in `DECISIONS.md`, its file
explaining what the measurement showed, so nobody proposes it again.

## Pull requests

Keep the diff to one thing. Say what you measured and what the numbers were. If a change touches
anything in section F of `DECISIONS.md`, say how you tested that the property still holds, because
those are the rows where a plausible-looking refactor quietly removes a control.

No attribution boilerplate in commits, code, or documentation. No tool or vendor footers, no
generated-by banners, no co-author trailers.

Name no private repository, company or person, and copy nothing out of one: a fixture invents its
names, and a measurement on a private repository describes it (`a measured Rails API`) and renames
its paths (G16). Quote no code, prompt text or byte offset read out of a proprietary build, Claude
Code's included: describe what the build does, and quote only first-party documentation, open-source
source and the output a command prints (G17). `npm run check:docs` refuses this machine's home
directory in any tracked text file, and in any tracked document but the vendored grammar licenses a
byte offset into a build and any other home directory but the `/Users/me` placeholder.

## Releases

`docs/releasing.md` is the list. Work it top to bottom rather than from memory: a plugin carries its
own tag shape, its own manifests and its own changelog, and the tag is what actually releases. `v0.1.9` was released by hand four seconds before its own
workflow run started, and the run went red on a release that already existed.

## The website

`site/` is the page at <https://crisnahine.github.io/anatomiya/>, and `scripts/site.mjs` fills it in
from the repository: the README's examples and reuse tables, the registry's dimension count, the
number of rows in `DECISIONS.md`, and the code index a scan of the checkout writes for the live `find`
(G24). Change the words in `site/index.html` and the facts where they live. To see it before pushing:

```sh
node scripts/site.mjs _site
python3 -m http.server 8000 -d _site
```

Any static file server will do, and a server it has to be: a browser loads no module script from a
`file://` page. The script scans the checkout first, so it rewrites this checkout's map and code index
under `.claude/` as a scan would, and it writes the site only into a new directory or one it wrote
before. A heading the page quotes a block from, the README's reuse tables, or an import
`find.mjs` gains from outside its own directory stops the build, and `test/site.test.mjs` names which.
`.github/workflows/pages.yml` builds the site on a pull request that touches it and deploys it from
`main`, where the repository's Pages source has to be GitHub Actions.
