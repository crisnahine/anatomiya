# anatomiya

Counts what a repository's own code already does, directory by directory, and states only what the counts
support. The vocabulary below separates what is measured from what is said, because the whole design turns
on that line.

## Language

### What ships

The words above the tool: this repository is a marketplace holding one plugin, and every sentence
about that was written ad hoc until these entries existed.

**Marketplace**:
The listing at `.claude-plugin/marketplace.json`, and the repository it is the root of. It installs
nothing itself; it says where each plugin is.
_Avoid_: registry, catalogue, repo

**Plugin**:
One thing a person installs, with its own manifest, its own version, its own changelog and its own
tag. One lives here. A second would share the repository and nothing else: a plugin's hook may only
run a file inside its own root, so neither could import the other, and each is released by its own
tag alone.
_Avoid_: package, module, extension

**Plugin root**:
The directory a plugin's own paths are relative to, and the only place its hooks may name a file.
Each plugin's is its own directory under `plugins/`, and what installs is that directory whole, which
is why the shipped set has to be stated rather than seen.
_Avoid_: base, install directory

**Shipped set**:
The files that belong to a plugin rather than to how it is built, named by `package.json` `files`
and read back through `npm pack`. Every file the loader starts from, and everything those reach,
has to be in it.
_Avoid_: bundle, artifact, distribution

**Payload**:
The JSON object Claude Code writes to a hook's stdin. A hook answers one object on stdout, or
nothing, and exits 0 whatever happened: a hook that fails interrupts the run it exists to help. The
**event** is the field inside it naming why the hook fired, which is a different thing and keeps its
own name.
_Avoid_: input, message, calling the whole payload an event

**Context window**:
What one conversation holds right now: the session's own, or a subagent's, which starts empty. A
compaction starts a new one. Its transcript is the record of it, and the echo reads that record to
tell whether the map it would deliver is already in there, by the map's `digest`.
_Avoid_: session, calling a subagent's window the session's

**Shadow**:
A markdown agent file standing in for a built-in agent type, holding a copy of that type's system
prompt so a spawn of it can be given a setting the built-in has no way to take. Nothing in it says
which build the copy was taken from.
_Avoid_: override, custom agent, subagent definition (for a shadow)

### The corpus and its shape

**Corpus**:
Every tracked source file this repository will be counted over: what is left after the deny list, the
excluded directories, paths that escape the repository or are not a regular file in the working tree,
files a generator wrote, and a second index entry for a file already counted under a name that differs
only in case or Unicode form. The counts of where files live are taken over a wider set, every tracked file
whether source or not.
_Avoid_: codebase, file list (for the corpus), tree

**Area**:
A directory holding enough source files to be counted as a unit, together with the files beneath it that
no deeper area claimed. The repository root is one in a single case: the language of the files directly
in it builds the root as a package like any directory, which Go's does, and those files clear the floor
counted alone. That area owns the files directly at the root and none below, nothing folds into it, and
it prints as `the repository root`. In `check` it is still the furthest enclosing area of every other
one, so an area with no slot of its own for a dimension is held to its claim at FIX.
_Avoid_: module, package, folder, scope

**Root**:
A directory the "what lives where" counts give a line to, together with the files under it that no other
root took. A different unit from an area: it is counted over every tracked file rather than source alone,
and it says nothing about which area a file belongs to.
_Avoid_: top-level directory (for a root), folder, package, area

**Fold**:
What happens to files whose directory gets no unit of its own. A directory too small to be an area,
or pushed out at the **area ceiling**, folds into the nearest area above it, and its files are
counted there. A root the overview has no line left for folds into the roster's last line, which
counts the directories and files it took: `and 7 more directories holding 252 files`.
_Avoid_: merged, collapsed, hidden, dropped

**Area ceiling**:
The most areas one map may hold: a sixteenth of the source files, never under 120 and never over
500. Past it the smallest areas fold first, by file count alone, whatever language they hold and
whatever they state. An area that counts nothing holds no place, though a line on its helpers may keep
it a file: see **give-back**. Under a pin the ceiling is the **pinned ceiling**.
_Avoid_: area limit, area budget, cap

**Give-back**:
What happens at the **area ceiling** to the places of areas that count nothing: they
go back to the areas the fold took last, the last taken first, which is the largest first, in a scan
and in a pin alike, and never past twice the plain ceiling, the most a pin may name. An area holding
JavaScript is never one that counts nothing, since the type checker may count there, and a held area
keeps its place.
_Avoid_: refill, reclaim, unfold

**Pinned ceiling**:
The area ceiling a pin records where its give-back raised the ceiling past the plain one. A scan
under that pin folds to it and gives nothing back, so the partition holds still until the pin moves;
a pin that records none folds at the plain ceiling. A pin that records one above twice the plain
ceiling for its own corpus is refused.
_Avoid_: saved ceiling, frozen ceiling, area limit

**Engine**:
One of the four parser engines a language is routed to: `oxc` for JavaScript, TypeScript and a
component's script blocks, `prism` for Ruby, `tree-sitter` for Python, PHP, Go, Java, C#, Rust
and Kotlin, and `lexical` for the 274 languages read as text. A language names its engine in its declaration, and `doctor` prints a line for each.
The word has a second meaning: the model and effort a measurement trial ran at.
_Avoid_: parser (for the four as a set), backend, family

**Read as text**:
How the `lexical` engine reads a language: comments and strings blanked by the language's own marks, then
definitions found by the words that declare them. There is no tree and no syntax error, so a file it misreads
says nothing about it. In code and in decision rows the word is `lexical`.
_Avoid_: regex parser, generic mode

**Shape**:
What one language's definitions look like to the `lexical` engine: the words that open each kind, where a
base and a doc comment are written, and what brings another file in. A language with none of its own is read
by the shared one.
_Avoid_: grammar, ruleset

**Grammar**:
The `.wasm` file `tree-sitter` reads one language through: one per language, named after the
language's id, shipped in the plugin's `grammars/` directory. It reads less than the language's own
compiler does, so a file it cannot read is **unread** and not evidence of a syntax error. Under
`oxc` the word is the dialect a file's extension picks (`ts`, `tsx`, a declaration file), which
is a setting and no file.
_Avoid_: parser, language pack, syntax file

**Component**:
A `.vue` or `.svelte` file: markup holding at most two script blocks. Its script is counted, by the
dimensions that list its framework, and its template and style are not, though the reuse check reads
its markup for an expression that computes. It is never a test
file, wherever it sits. The word also names what a `.tsx` or `.jsx` file renders, as in `a prop
spread lands on a component`. Such a file is a JSX file to every count here, and nothing else in
this entry applies to it.
_Avoid_: single-file component, SFC, view

**View template**:
A file a framework renders a page from: markup holding another language's code, written as ERB, EJS,
HAML, Slim, Razor, Jinja, Twig, Nunjucks or a Go template. No scan counts one, and the reuse check
reads its code by a rule per kind. A Blade view is a PHP file to every count here, and a component's
markup is the component's.
_Avoid_: view file, server template

**Script block**:
The body of one `<script>` tag in a component, found by its framework's own rules. It is the only
part of a component that is parsed, and a component's two blocks are read as one program at the
file's own lines.
_Avoid_: script tag (for the block), script section, inline script

**Family**:
The languages a test may be written in and still answer a source file of another: JavaScript,
TypeScript, JSX, Vue and Svelte are one family, Ruby is another, and Python, PHP, Go, Java, C#,
Rust, Kotlin and every language read as text are each a family of one. A test answers no file of another
family, but for two groups whose languages answer one another: C, C++, Objective-C and Objective-C++, and
Lua with Teal, MoonScript, YueScript and Fennel.
_Avoid_: engine, ecosystem, stack

**Test tree**:
A directory whose name puts what is under it among the tests: `test`, `tests`, `spec`,
`__tests__`, `cypress` and `e2e` for every family, and what a family's own build names one,
which is a Gradle source set ending in `Test` or named `testFixtures`, a .NET project named `X.Tests` or `X.Test`, and
a `Test` or `Tests` directory in PHP. A language read as text takes names such as `Tests`, `AppTests` and
`unittests`, and its own beside them, Perl's `t` among them. Nothing under a JVM module's `src/main` is in
one by its package's name.
Sitting in one does not make a file a test: its name does,
or in Rust its place directly under a crate's `tests`, or a `#[test]` in it with a `tests`
directory anywhere above it. In JavaScript and Ruby a `__tests__` segment, or a path that mirrors
a source file from inside the tree, makes a test of a file nothing else names one only where the
parse read nothing that says otherwise; where it did, the file is a **support file**.
_Avoid_: test folder, test root (for a test tree), spec directory

**Support file**:
A file a test tree or a mirrored path would make a test, which the parse read and found to be
what the tests use instead: in JavaScript one that exports something, in Ruby one that declares no
case. Fixtures, helpers, mocks, page objects and configs. It is neither a test nor a **producer**
in any count. A file whose parse failed, or whose facets the parse could not finish, keeps the
path rule.
_Avoid_: fixture file (for a support file), test helper, non-test

**Producer**:
A file a test could be written for: source this tool reads that holds something and is no test,
no story, no declaration file and no build file, outside every test tree of its family, in a language a
test names: SQL, a Dockerfile and a grammar are named by none. The namesake count and
the sibling-module count are both taken over producers. The word has a second meaning in a
**co-change claim**: the class of file whose additions the claim speaks for.
_Avoid_: source file (for the counted set), trigger, cause

**Namesake test**:
A test file that answers one source file by carrying its stem. It says that file is tested, and nothing
about where its root keeps its tests. Always another file: a source file with cases in it, a Rust `#[test]`
function or a Zig `test` block, **holds its own tests**, has no namesake test, and is counted apart from the files asked for one.
A Python package's `__init__.py` is asked for a test of its directory's name, since the file is the package.
A root's count of them, `63 of 243 have a namesake test`, is taken over the files a test could be
written for, its **producers**.
_Avoid_: unit test (for a namesake), matching spec, paired test, sibling test (for a namesake)

**Holds its own tests**:
Said of a source file whose language lets it hold its own cases: a Rust `#[test]` function, in a `mod tests` or
beside the code, and the like in Zig, D, Odin, OCaml, Erlang, Nim and Julia. A `#[test]` in a file under a `tests` directory, or in one named `tests.rs`, makes that file
a test file, and it is not said to hold its own tests. A file that does stays a source file, is
asked for no namesake test, and is counted in a clause of its own: `34 hold their own tests`.
_Avoid_: inline test file, self-tested, unit-tested

**Paired test project**:
A test tree the language's build ties to one source tree by name and place: a .NET `X.Tests` or
`X.Test` project with `X`, a Maven or Gradle `src/test`, `<set>Test` or `testFixtures` source set with what sits
beside it, a PHP `tests` with the `src` or `app` beside it, Swift's or Objective-C's `AppTests` with `App`, and in
any other language read as text a test tree with what is no test beside it. A test there answers the one source
file of its stem at any depth of the paired tree. Where two source files there carry the stem it
answers neither, unless in a language read as text one's own path is the test's, and it answers no file of
that name outside the pair. A Python `tests`
directory beside a package is paired too, and a test in it answers only the path it mirrors. No
project file is read to find a pair.
_Avoid_: test module (for the project), companion project, sibling project

**Test by place**:
A file that is a test because of where it sits, whatever its name and whatever it holds: a `.rs`
file directly under a crate's `tests` directory, which cargo builds as an integration test. A crate
is a directory holding a `Cargo.toml` or a `src`. Rust is the one language with such a rule, and its
declaration states it as `placeTests`.
_Avoid_: positional test, implicit test, integration test file

**One branch**:
How a C# file is read when the grammar rejects it as written and takes it with every preprocessor
directive line blanked and only the first branch of each `#if` kept. The file is examined, its
counts are over the branch that was kept, and the scan and the check say so wherever a blanked
branch held anything.
_Avoid_: stripped, preprocessed, partial parse

**Uncovered**:
A source file that no area holds, either because discovery found nowhere to put it, or because the area
holding it counted nothing. The map prints the two apart, since the reader's next move differs.
_Avoid_: unmapped, skipped, excluded

**Unexamined**:
A corpus file that contributed no sites, and which of the four reasons it was: **crashed** the
parser, **rejected** as syntax the parser would not take, **oversize** past the per-file cap, or
**unreadable**, meaning this tool or the filesystem could not produce it. A file that was examined
is **ok**. The reader's next move differs for each, which is why one word will not do: a crash is
this tool's, and what rejected means is the engine's to say. From `oxc` or `prism` it is a syntax
error in the repository's own code. From a `tree-sitter` grammar the file is **unread**: a syntax
error, or syntax the grammar does not cover, printed on a line of its own as a file this tool's
grammar could not read. Unread is not unreadable.
_Avoid_: failed, skipped, error, broken

**Unread**:
Said of a file one of the seven `tree-sitter` grammars could not read: its tree holds an ERROR or a
MISSING node. The file gives no site and no facet, leaves every denominator, and is counted on a
line of its own; what definitions the tree still holds go to the code index. The word says nothing about the file, which may hold a syntax error or syntax the
grammar does not cover. It runs one way only: text the language rejects and the grammar reads clean
is counted like any other file.
_Avoid_: unreadable, unparsed, broken, invalid

### What is counted

**Dimension**:
One yes-or-no question asked of every site of a construct, carrying the sentence to state when the answer
is mostly yes and the sentence to state when it is mostly no.
_Avoid_: rule, check, lint rule (for a dimension), metric

**Claim**:
The sentence a dimension states when its sites conform.
_Avoid_: rule, convention, guideline

**Counter-claim**:
The hand-written inverse sentence, present only where the other side is a style someone chose rather than
a defect. Refusing one is part of the dimension, never an omission.
_Avoid_: negation, inverse rule, anti-pattern (for a counter-claim)

**Slot**:
One dimension applied to one area. The unit that either states a directive or prints as counts.
_Avoid_: entry, row, result, finding

**Candidate**:
One site where a dimension's construct appears. The denominator of every ratio. For a **co-change
claim**, one change that added a file of the producer class.
_Avoid_: match, occurrence, hit, instance

**Conforming**:
A candidate matching the sentence the slot states. Where the stated sentence is the counter-claim, that
is the candidates matching the counter-claim, not the claim.
_Avoid_: passing, valid, correct, compliant

**Declined**:
A site whose class the row could not read, so it holds no vote either way. It sits outside both the
candidates and the eligible files, which is why the counts line discloses it on its own.
_Avoid_: skipped, ignored, excluded

**Eligible files**:
The examined files a dimension could have spoken about at all: the ones written in its languages, less
any whose syntax it could not read. The denominator applicability is printed and gated against.
_Avoid_: candidates, area files (for the eligible set), corpus

**Applicability**:
How many files in an area hold at least one candidate. Fewer than the eligible files it prints against,
since a site the predicate cannot see is a file that does not count.
_Avoid_: coverage, reach, eligibility

**Precision**:
Whether a dimension's predicate sees every site it speaks about (precise), or under-counts in cases
nothing static can see (partial).
_Avoid_: accuracy, confidence, reliability

**Exception**:
A file holding sites that break the stated sentence, exempt because the sentence was told with its sites
already outside it. The line names up to three and counts the rest, and the check honours the ones the
baseline held as well, so being exempt is not the same as being named.
_Avoid_: violation, offender, failure

### What gets said

**Directive**:
The one sentence an area is told about a dimension, whichever of the two sides it states.
_Avoid_: rule, convention, instruction

**Principle**:
A sentence in the overview about how to read the counts rather than about any one file. No dimension
states it and no area owns it, which is what separates it from a directive.
_Avoid_: directive, rule, guideline, claim

**Stated**:
Which of a slot's two sentences the gates settled on, or neither. The map's own "N stated" is a smaller
number: it counts only the slots rendered as directives, leaving out those whose side the model already
writes unprompted, and adds each stated **co-change claim** an area file carries.
_Avoid_: passed, enabled, active

**Gate**:
A named condition a slot must clear before it may state anything. The first one to fail is the one
recorded and printed.
_Avoid_: threshold, check, filter, guard

**Section**:
The declaration a candidate sits in, on a row whose construct lives in one file by design: a route
in a route table, never a route, a namespace or a scope around it. In Python, Java, C# and Rust it
is the route call's or annotation's own argument list. Where a slot's candidates carry sections,
the gates that ask how many places the evidence comes from count sections in place of files (D16).
_Avoid_: group, bucket, chunk

**Scope clause**:
The words on a claim line that name the files it was counted over, `, in .rb files`. It prints
where the area holds three or more source files of languages the dimension is never asked of, and
it joins the line and adds none. One or two such files earn no clause.
_Avoid_: qualifier, language suffix, filter

**Co-change claim**:
What a change adding a file of one **class** also touches: one named file edited, or a file of
another class added, the **companion**. Counted over the default branch's newest 20,000
first-parent changes up to the pin, each producer class over its newest 100 candidates, and never
over the tree, so it needs no parser. A change here is one first-parent commit of the default
branch, not a **change set**. It passes the gates every claim faces and three of its own, prints
under its area's directives, is said by the **notice**, and `check` reports a branch that adds a
producer without its companion.
_Avoid_: dependency, coupling, co-occurrence rule

**Class**:
A directory and a file suffix, `lib/rubocop/cop/style/*.rb`, or the same suffix one directory up,
`lib/rubocop/cop/*/*.rb`, which speaks for a sibling directory only where its changes came from two
child directories, at least half of them from ones that still hold a producer. The suffix runs from
the first dot past any segment starting with a digit, Ruby's `_spec.rb` and `_test.rb`, Go's
`_test.go` and Python's `_test.py` kept whole,
and holds only ASCII letters, digits, `.`, `_` and `-`. A test's class is neither side of a
co-change claim.
_Avoid_: glob, pattern, file type (for a class)

**Companion**:
What a **co-change claim** says a producer class ships with: an edit to one named file, or a file
of another class added. A file this tool writes is never one.
_Avoid_: dependency, partner, sidecar

**Author**:
A person the history shows in an area's files, counted across the names those files used to carry. One
is a habit rather than a convention, so a slot clears a bar of them before it may state anything, and
the number prints on the sentence it let through.
_Avoid_: committer, contributor, owner

**Counts**:
The numbers a slot prints. A slot no gate let speak prints them with the name of the gate that stopped
it; a slot that stated a sentence prints them beside it.
_Avoid_: stats, metrics, summary

**Truncated**:
The state of a scan that answered for only part of the corpus. It suppresses every directive, because
counting over an arbitrary subset and rendering it as a complete scan is worse than reporting nothing.
_Avoid_: partial, incomplete, capped

### The accepted past

**Pin**:
The commit, and the file list each area held at it, that a human accepted as the thing claims are measured
against: by running `pin`, or by merging to the remote default branch, which the pin follows on its own.
_Avoid_: snapshot, lockfile, baseline

**Hold**:
A pin that has stopped following the remote default branch while the checkout sits on its tip, because
a commit on the way was made in this clone or carries its committer identity, the tip was not brought
by a fetch, or git could not say how the tip was brought or whether a commit on the way was made
here. A pinned commit, or an order of two pins, that git **could not be asked** about is no hold:
the refresh ends and nothing is recorded.
Said to the person in the terminal and never to the agent, and ended by a pin taken by hand or by a
refresh that finds nothing holding it any more. The word is also said of an area: an area holding a
file of a language no parser answered for is held, its file neither rewritten nor removed, until a
scan can read that language.
_Avoid_: block, freeze, lock

**Could not be asked**:
Said of a question put to git that git never answered: the call ended with no exit code, by a
signal or a start that failed, or was ended by its clock whatever code git left, or, for whether a
commit is there, which commit a ref names and the merge base of two commits git holds, with an exit
code other than 0 and 1, a 128 with nothing printed aside for a ref's name, and for whether a merge is
in progress or one commit is an ancestor of another, with any code but those two. It is no answer and
is never read as a no. A scan, a pin and a check stop on one that would decide what is written and
print the question, and a refresh ends and asks again later. A git that ran and said no has
answered.
_Avoid_: failed (alone: a git that ran and refused has answered), unread (for a call that stops a command; a hold's reason and a history keep the word), unanswerable

**Population**:
One area's slice of the pin: the files it held at the pinned commit, followed through renames to the names
they carry today.
_Avoid_: file set (for the population), scope, sample

**Baseline**:
The counts a dimension had over a population, read at the pinned commit and never from the working tree.
Every gate reads these. Today's counts print beside them and decide nothing.
_Avoid_: reference, previous run (for the baseline), snapshot

**Drift**:
How many files of the map the base has changed since the commit it shares with the pin, counting only
those whose contents differ from the pin as well: a file the pin holds, or a source file the base added
to a mapped area, with a rename counted once. A document, a fixture, a generated file or a file in a
language no claim is asked of, such as SQL, moves no claim, so it is no drift, and the share that caps
severity leaves such files out of the pinned ones too. Never measured to the branch tip, or a large
branch would silence its own findings.
_Avoid_: churn, delta, divergence

**Staleness**:
The verdict that this run cannot tell a new site from an old one well enough to be trusted at full
severity: drift past the threshold, or no map or one that could not be read, no pin, no reachable base,
an empty pinned population, or a truncated scan. It caps severity and never refuses to run.
_Avoid_: expiry, invalidation, rot

### What reaches the agent

**Map**:
Everything a scan writes for the agent to read: the overview, and one area file per area that counted
anything, whether or not it states a sentence.
_Avoid_: report, output, docs, rules

**Overview**:
The one map file with no path scope, so it loads on every turn. Byte-stable between scans of unchanged
source.
_Avoid_: index, summary, README

**Area file**:
A map file scoped to one area's glob, so it loads when a file in that area is read.
_Avoid_: rule file (for one of ours), doc, context file (for one of ours)

**Path marker**:
What the map and this tool's messages print in place of a path they cannot print as written:
`<path with mixed scripts, N chars>` for a word in two look-alike alphabets, and
`<path this map cannot print as written, N chars>` for one the encoder had to change. No printed
path holds a `<`, so no path can spell one.
_Avoid_: placeholder, redacted path, marker (alone: a batch claim is called that too)

**Target**:
One of the three places a scan can write the map, each for one reader: `claude` for Claude Code,
`cursor` for Cursor and `copilot` for GitHub Copilot. The first is always written. Each of the other
two is written while its own overview, carrying this tool's key, is in its directory, which
`scan --targets` puts there and a clone can bring with it.
_Avoid_: destination, backend, integration, export, format

**Refresh**:
The rescan a detached worker runs on its own when HEAD, the tracked files, the pin or the plugin's
version has moved since the last scan, in a checkout that already holds a map of its own. It follows the pin where it
is safe to, and keeps the previous map when the rescan fails.
_Avoid_: rebuild, sync, auto-scan

**Degraded**:
The verdict on a type checker run that finished and cannot be believed: under 0.80 of its type
lookups resolved, or its config was refused. The map then prints no count for a type-checked claim,
and the overview gives the share that resolved and the reason. The other verdict of a run that
finished is `ok`. A run that did not finish is a failed run.
_Avoid_: broken, partial, low confidence, failed (that word is the failed run's)

**Failed run**:
A type checker run that ended with no verdict of its own: its child did not start, went quiet past
its clock, or ended before it answered. A degraded run finished and measured too little; a failed
run measured nothing. The record holds it under the status `degraded` with the reason `tier-failed`,
no share, and `semantic.failures`, the failed runs in a row under one stamp. The map prints no count
for a type-checked claim, and the overview says `no type lookups resolved (tier-failed)`.
_Avoid_: crashed checker, checker error, aborted run, degraded run (for one that did not finish)

**Carried verdict**:
A type checker verdict that a refresh writes again without running the checker: a `degraded` one
from a run that finished, or a failed run's from the second in a row. Nothing its stamp holds has
moved since it was measured: this version, where `typescript`
resolves, the size and modification time of `node_modules` and of the install record in it, and the
name and bytes of the root config. The record marks
it `carried` with the moment it was measured, and the overview says the UTC day. An `ok` verdict is
never carried: it is measured on every refresh. After one failed run the next refresh runs the
checker again, and a scan run by hand always measures.
_Avoid_: cached verdict, stale verdict, skipped check

**Left alone**:
Said of a Cursor or Copilot copy of the map that a refresh neither writes, removes nor turns off,
because the repository tracks that target's overview file. The rest of the map is written, and the
record keeps the names it had for that copy. A scan run by hand leaves nothing alone.
_Avoid_: held, skipped, frozen, locked

**Stopped**:
Said of a Cursor or Copilot directory that one scan could not write and did not name with
`--targets`: the directory has no write permission, or a file there could not be replaced, removed
or created. Nothing there is written or removed by that scan, and the rest of the map is written.
The summary says so with a remedy, `--format json` carries `unwritable` on that target, and a
refresh lists the directory under `stopped` in `refresh.json` and comes due again on its retry clock
while it stays so. A scan that names the target refuses whole.
A second sense, in the code and the decision rows only: a stopped run is a checker run the scan
ended once its answer could only be a degraded verdict. It is never printed and does not reach the
record.
_Avoid_: left alone (for a stopped file), locked, skipped, failed

**Main checkout**:
The checkout a linked worktree was added from, the one whose `.git` directory holds the worktree's
registration. A worktree with no map of its own is answered from its main checkout's map and facts, and
the text that reaches the agent says so.
_Avoid_: parent repo, primary checkout, origin

**Notice**:
The one sentence handed to the agent before a file is written, saying where that kind of file's
tests already go, or, for a path a stated **co-change claim**'s producer class holds, what a change
adding that kind of file has shipped with, one line per claim. No scan wrote it: it is composed for
the path in hand, and no area file carries it.
_Avoid_: warning, hint, directive, message

**Style check**:
What the end of a turn asks of the lines the session just wrote: which of them break a **claim** the
map states, by the check's own judge and at its highest severity alone. It shares the `Stop` hook's one
ask with the reuse check, which asks for a function that already exists.
_Avoid_: lint, linter, review, end-of-turn check (alone: the hook makes two)

**Batch claim**:
What one call of a parallel batch leaves, per transcript and map, so that only it delivers the map:
how far into the transcript it had read, which the batch's other calls take as a delivery made
there, since none of their records is in the transcript yet. Where the plugin has no data directory
there is none, and each call answers alone.
_Avoid_: claim (alone: that is a dimension's sentence), marker, token

**Lock token**:
What gives one call the right to break a dead lock, for one generation of that lock: the lock file
found dead, told apart from a later lock at the same name. The echo's lock beside a **batch claim**,
and the refresh's lock and a scan's **commit lock** in the **store**, are each broken through one. A
lock token whose maker died is a dead lock too, broken through a lock token of its own, which is
written "a token's own token".
_Avoid_: token (alone, but for that one phrase), lock (alone: that is the file it breaks)

**Commit lock**:
`commit.lock` in the **store**. A scan takes it before it checks that no other scan has replaced the
record since its plan, and holds it to its last rename, so two scans that overlap cannot both write
the map.
_Avoid_: write lock, scan lock, refresh lock (that is the worker's, held for a whole scan)

**Store**:
The directory a scan keeps its own files in, `.claude/anatomiya`: the **facts**, the **layout
file**, the **pin**, the two **history stores**, the **code index**, and what the refresh leaves there. The **map** is
not in it.
_Avoid_: cache, data directory (that is the plugin's own, outside the repository)

**History store**:
What one history walk read of each commit, kept in the **store** so the next scan reads from git only
the commits it has not seen. There are two, one for the walk that counts **authors** and one for
the walk behind the **co-change claims**. It is a copy of what git printed, and one that cannot be
checked is not used.
_Avoid_: history cache, commit cache, log cache, store (alone, before the passage has named a history store: the **store** is the directory)

**Code index**:
Every function, method, class and type that no function holds, a module, a namespace or a class around it included, Go's constants and package variables and Rust's constants and statics, as the last scan read it, in every language, with its line, its
container, its parameters, its doc sentence and how many other files import it, kept in the
**store** and read by `find` and by the reuse check. It is **usable** where `find` can read it: inside the
checkout, not a link, the schema this build writes and no larger than a scan writes, the checkout's own or, for
a linked worktree whose own is not, its main checkout's. The reuse check names `find` only for a usable one that
holds a definition, and names the definitions it lists nearest what the turn added.
It is a lookup for a session about to write a helper, never a count anything is judged against.
_Avoid_: symbol table

**Facts**:
The machine record of every slot, gated or not, including which side was stated. The map is derivable from
it, and the check reads it rather than reading the map.
_Avoid_: cache, state, database, store (alone, for the facts: the **store** is the directory they sit in)

**Layout file**:
The facts' layout written again on its own beside them, stamped with the size and mtime of the facts
file it was taken from, so a hook can read the layout without parsing every count. A stamp that does
not match the facts on disk means it describes some other record, and the facts are read instead.
_Avoid_: index, cache, summary

### The check

**Finding**:
One site a branch introduced that the check reports, whether or not a directive was stated over it. The
severity says which. One rule answers for a path rather than for a site.
_Avoid_: violation, error, issue, offence

**Change set**:
What a branch changed: the committed diff from the merge base, the edits still pending in the working
tree, the renames, and the lines each file gained. The check reads it whole in one call; the
end-of-turn hook reads only the pending edits and the lines they gained, through the same readers,
since a third git read does not fit in its time.
_Avoid_: diff, changes, delta

**Newly introduced**:
Present at the branch tip and absent at the merge base, matched by content rather than by position, so a
rename or an added import forges nothing. With no merge base to compare against, the run falls back to
the lines added since the oldest commit the clone holds, which is positional, and says so.
_Avoid_: new, added, changed

**Severity**:
How far a finding is trusted, from a site nothing was counted about, up to a site whose area's baseline
was perfect.
_Avoid_: priority, level, confidence
