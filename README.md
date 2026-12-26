<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
    <img src="docs/assets/logo-light.svg" alt="anatomiya: code that belongs here" width="460">
  </picture>
</p>

<h3 align="center">New to the codebase? So is your coding agent.</h3>

<p align="center">
  anatomiya reads your repository and its git history, then teaches Claude Code what a senior teammate
  teaches you in your first week: where files go, which helpers already exist, how tests are written
  here, and what has to change together.
</p>

<p align="center">
  <a href="https://github.com/crisnahine/anatomiya/actions/workflows/ci.yml"><img src="https://github.com/crisnahine/anatomiya/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/crisnahine/anatomiya/releases/latest"><img src="https://img.shields.io/github/v/release/crisnahine/anatomiya?color=3b82f6&label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/crisnahine/anatomiya?color=3b82f6" alt="MIT license"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/crisnahine/anatomiya"><img src="https://api.securityscorecards.dev/projects/github.com/crisnahine/anatomiya/badge" alt="OpenSSF Scorecard"></a>
  <img src="https://img.shields.io/badge/node-22%2B-3b82f6" alt="Node 22 or newer">
  <img src="https://img.shields.io/badge/Claude%20Code-plugin-3b82f6" alt="Claude Code plugin">
</p>

<p align="center">
  <a href="https://crisnahine.github.io/anatomiya/">Website</a> ·
  <a href="#try-it-in-your-repository">Quick start</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#the-whole-test-ties-included">The measurements</a> ·
  <a href="docs/usage.md">Usage guide</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/session-dark.svg">
    <img src="docs/assets/session-light.svg" alt="What anatomiya hands Claude during one session, each with a line trimmed from a real map: where things live when the session starts, a directory's own rules when Claude opens a file there, what ships together before it writes a new file, the helper the repository already has when its turn ends, and what the branch broke before review. A background refresh keeps the map current on every checkout, pull and commit." width="860">
  </picture>
</p>

## Contents

- [What it does](#what-it-does)
- [Try it in your repository](#try-it-in-your-repository)
- [A closer look](#a-closer-look): the habits with their counts, the notice before a write, the helper you already have, the code index, the check before review
- [How it works](#how-it-works)
- [The whole test, ties included](#the-whole-test-ties-included)
- [What it costs](#what-it-costs)
- [Why I built it](#why-i-built-it)
- [Questions you should ask first](#questions-you-should-ask-first)
- [What it will not do](#what-it-will-not-do)
- [Install options and configuration](#install-options-and-configuration)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Contributing and security](#contributing-and-security)
- [Learn more](#learn-more)

## What it does

A coding agent starts every session with no memory of the last review, and the conventions it needs
are rarely written down anywhere: they are what the existing code happens to do. anatomiya scans
your repository and its git history, keeps the result current on its own, and hands Claude each part
at the moment it matters. Every rule it states is counted from your code, with the
count beside it, so Claude can tell a habit from an accident.

| When | What Claude gets | A real line from a map |
|---|---|---|
| Every session | The layout: what lives in which directory, where its tests go, and what the map does not cover | forem `app/javascript`: 143 of 149 test files under `__tests__` |
| When it opens a file | That directory's own rules, on errors, auth, logging, time, HTTP or naming, what its files call from elsewhere in the repository, and what the rest imports from it | mastodon `app/controllers/api/v1`: classes here inherit `Api::BaseController`: 58 of 59 |
| Before it writes a new file | What your history ships with that kind of file | rubocop: a new cop ships with an edit to `config/default.yml`: 100 of the last 100 |
| When its turn adds code | A subagent looks for a function that already does the job, starting from the code index, and Claude is asked to call it | mastodon: `compareUrls` in `app/javascript/mastodon/utils`, 4 files import it |
| Whenever it asks | `/anatomiya:find <words>` looks up the functions, classes and types the scan read, each with its parameters, its doc and how many files import it | gitea: `GetEngine(ctx context.Context)  models/db/context.go:73  fn, 252 files import it` |
| Before you review | `/anatomiya:check` lists each habit the branch broke, at the line that broke it | `FIX "app/controllers/api/v1/bookmark_folders_controller.rb":3  classes here inherit Api::BaseController` |

The map keeps up on its own: a checkout, a pull or a commit starts a refresh in the background. The
checks measure against a baseline of code a person accepted, and on its own that baseline moves
only with commits that came to your default branch from the remote, so Claude cannot lower the bar
it is judged by.

It reads JavaScript, TypeScript, JSX, Flow, Ruby and Rails in depth, the script blocks of Vue and
Svelte, and Python, PHP, Go, Java, C#, Rust and Kotlin, plus the views written in ERB, HAML, Slim,
Blade, Razor, Jinja, Twig and Go templates. 274 more languages, from C, C++, Swift and shell to
COBOL, are read as text, some by rules of their own and the rest by the words most languages share:
[the whole list](docs/languages.md). Cursor and GitHub Copilot get the same map.

## Try it in your repository

```
/plugin marketplace add crisnahine/anatomiya
/plugin install anatomiya@crisnahine
/anatomiya:scan
```

That is the whole setup. The first scan took 1.1 seconds on excalidraw's 693 files and 13 seconds on
forem's 4,687, and a rescan of forem about 3 seconds
([measured](docs/measurements/2026-10-25-readme-examples.md#scan-time)). The scan runs on your machine,
and anatomiya itself sends nothing anywhere.

You need Node 22 or newer on the `PATH` Claude Code runs hooks with, git 2.31 or newer for the
ship-together claims, and for Ruby, `ruby` with `prism` 1.x (Ruby 3.4 ships it). Linux, macOS and
Windows run the suite and an end-to-end scan, pin and check on every commit. [Other ways to install,
and how to keep the map out of git](#install-options-and-configuration), are further down.

## A closer look

### The habits, each with its count

`/anatomiya:scan` reads every tracked file and your git history, and writes a map Claude Code loads
on its own: a short overview on every turn, and one file per directory the moment Claude opens a file
there. These are real lines from maps of open-source repositories, each with its commit in
[the examples page](docs/measurements/2026-10-25-readme-examples.md):

| What Claude learns | Where | What the map says |
|---|---|---|
| which base class carries the API's auth and errors | mastodon `app/controllers/api/v1` | classes here inherit `Api::BaseController`: 58 of 59 |
| how request parameters are filtered | mastodon `app/controllers/admin` | request parameters are filtered through `params.expect`: 37 of 37 |
| which HTTP client to use | mastodon `app/javascript/mastodon/actions` | network calls go through the repository's own client, not fetch directly: 91 of 94 |
| what a migration may touch | [forem](https://github.com/forem/forem) `db/migrate` | migrations change the schema and leave the data alone: 927 of 936 |
| how time is read | [whitehall](https://github.com/alphagov/whitehall) `test/unit/app/models/edition` | times are read and built through the application time zone: 21 of 21 |
| which helpers already exist | mastodon `app/javascript/mastodon/utils` | most imported from here: ..., `compareUrls` (4 files) |
| where tests live | forem `app/javascript` | 143 of 149 test files under `__tests__` |
| what ships together | [rubocop](https://github.com/rubocop/rubocop) `lib/rubocop/cop/style` | a new cop ships with an edit to `config/default.yml`: 100 of the last 100 |

A habit becomes a rule only when it holds in at least 90% of places, across enough files and
authors. A habit Claude already follows on its own is shown as a count instead, so the map spends
context only where Claude would go wrong. No linter's configuration is read, so a map can repeat a
rule yours already enforces, a naming rule for one; the base class, the helper, the test's place and
what ships together are the kind a linter seldom has. The overview is 2.2 to 3.8 KB over 79 public
repositories, excalidraw's the largest.

### A word before a file skips a step

In rubocop, the first write of a new cop gets this, before the file exists:

```text
anatomiya: lib/rubocop/cop/style/reverse_first.rb
  A .rb file added here ships with a new .md file in "changelog": 97 of the last 100 changes that added one.
  A .rb file added here ships with an edit to "config/default.yml": 100 of the last 100 changes that added one.
  Make those changes in the same change, or say why this file does not need them.
```

It says the same kind of thing when a test is about to land in a directory that keeps none. On every
other write it says nothing.

### The helper your repository already has

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/results-dark.svg">
    <img src="docs/assets/results-light.svg" alt="Sessions out of 20 that called the helper the repository already had, with anatomiya and without, on 0.19.0. Claude Opus 5.5: mastodon compareUrls 20 and 0, forem contrast helper 20 and 2, whitehall is_external? 20 and 1, mastodon TagManager#local_url? 20 and 15, eslint unIndent 17 and 1, openfoodnetwork showHttpError 20 and 19, cal.diy getAppKeysFromSlug 20 and 9; one per language, picked by a rule: CTFd admins_only (Python) 20 and 20, BookStack Role::getSystemRole (PHP) 20 and 2, gitea db.GetEngine (Go) 20 and 20, DolphinScheduler JSONUtils.parseObject (Java) 20 and 20, Bitwarden CoreHelpers.GenerateComb (C#) 20 and 20, atuin uuid_v7 (Rust) 20 and 5, KotlinConf PreviewHelper (Kotlin) 20 and 20. Claude Haiku 5.5, in the same order: 20 and 0, 20 and 10, 20 and 3, 11 and 1, 17 and 0, 20 and 7, 20 and 0; 20 and 17, 20 and 19, 18 and 20, 19 and 20, 20 and 20, 20 and 0, 20 and 20." width="860">
  </picture>
</p>

Fourteen small tasks in thirteen open-source repositories, each asking for code the repository
already had a function for: seven in JavaScript, TypeScript and Ruby, and one in each of Python, PHP,
Go, Java, C#, Rust and Kotlin. 20 sessions with anatomiya and 20 without, per task, on two models.
**With anatomiya, 542 of 560 sessions called the function that was already there. Without it, 291
of 560 did.**

No prompt named the function, and every check was fixed in a scenario file before the first session
ran. For ten of the tasks, a rule committed ahead of its picks chose the repository, the helper and
the place for the new file ([the 0.19.0 results and how each task was picked](docs/measurements/2026-10-26-every-language.md)).

Here is what that looks like. The task: show a "You are here" badge in
[mastodon](https://github.com/mastodon/mastodon) when two links point to the same page. mastodon
already has `compareUrls` for exactly that, in `app/javascript/mastodon/utils/`, one folder over
from where the badge goes.

Every session without anatomiya wrote its own URL comparison. Every session with it called
mastodon's. Here is the difference between one session from each, trimmed to the lines that
differ: red is without anatomiya, green is with it.

```diff
- const toPageKey = (href: string) => {
-   try {
-     const url = new URL(href, window.location.href);
-     return `${url.origin}${url.pathname}${url.search}`;
-   } catch {
-     return null;
-   }
- };
+ import { compareUrls } from '../utils/compare_urls';

  export const CurrentPageBadge: FC<{ href: string; currentHref: string }> = ({
    href,
    currentHref,
  }) => {
-   const pageKey = toPageKey(href);
-   if (pageKey === null || pageKey !== toPageKey(currentHref)) {
+   if (!compareUrls(href, currentHref)) {
      return null;
    }
```

Same prompt, same commit, same model, Claude Opus 5.5. The median component was 37 lines without
anatomiya and 27 with it. Claude Haiku 5.5 did the same: 0 of 20 without, 20 of 20 with. Every
component both arms wrote is in [the evidence file](docs/measurements/data/2026-10-25-mastodon-components.json).

How it got there: in the first run, 35 of the 40 sessions with anatomiya say they wrote their own comparison first,
then replaced it with `compareUrls`. That is the order anatomiya's end-of-turn check asks for: when
a turn adds code, it has a subagent look for an existing function that does the same job. The session
below is rebuilt from one of those.

The same thing happened in forem, where 28 of 40 sessions without anatomiya skipped the contrast
helper forem already has, in whitehall, where 36 of 40 skipped `is_external?` and 26 of them compared
hosts in their own code, and in atuin, where 35 of 40 Rust sessions called the uuid crate's
`Uuid::now_v7` instead of the repository's `uuid_v7`. With anatomiya, all 120 of those sessions called
the helper.

It did not win everywhere. In seven of the fourteen language pairs both arms called the helper every
time: gitea calls `db.GetEngine` from 246 files and Bitwarden builds every id with
`CoreHelpers.GenerateComb`, so a session follows the files next to it with or without a map, and
anatomiya only cost more. On gitea with Claude Haiku 5.5 the arm without it did better, 20 against 18:
both misses called the repository's own `db.Count`, which calls `GetEngine` itself. Every result
prints the sha256 of the scenario file it was scored by. [The whole test](#the-whole-test-ties-included)
is below, with every miss read.

<p align="center">
  <img src="docs/assets/demo.svg" alt="A Claude Code session in mastodon, rebuilt from a measured trial: the agent writes a badge component, the end-of-turn reuse check finds the compareUrls helper the repository already has, and the agent switches to it." width="860">
</p>

### Look it up before writing it: the code index

Every scan also writes an index of every function, method, class and type a file declares at its top
level or in a class, and Go's constants and package variables and Rust's constants and statics, in every language it reads (a view template is not
indexed): where it is, what it takes, the first sentence of its doc comment, cut at 100 characters, or of the
one on its declaration in a C header, an Ada or PL/SQL specification or an OCaml or F# interface, and how many
other files import it. `/anatomiya:find` asks it in plain words, and a name in any casing works. On Claude Code
2.1.287 and later a session in a mapped repository has the same search as a tool, `find`, to look before it
writes. The first two of six hits in atuin at `854654e`:

```text
/anatomiya:find uuid v7
The 6 of 9995 indexed definitions closest to "uuid v7", as of the last scan:
uuid_v7()  crates/atuin-common/src/utils.rs:34  fn, 19 files import it
NotUuidV7  crates/atuin-octavo/src/pb.rs:19  type, 1 file imports it
```

A rare word counts for more than a common one, a function many files already call ranks higher, and
a test ranks behind the function it covers. One call prints at most six hits. The end-of-turn
reuse check hands the same search to its subagent, at most three calls: measured on two reuse tasks, its
search spent a quarter to a half less fresh input and a third less output than the same check with no
index, and found the helper in 18 of 20 sessions against 16 ([A124](docs/decisions/A124.md)). The end-of-turn hook
reads the index to name the closest matches; the refresh rewrites it with the map, and
[merlin](https://github.com/ocaml/merlin)'s 51,034 definitions take 600 KB on disk.

### Before you review: what this branch broke

`/anatomiya:check` compares the branch with its merge base, uncommitted work included. A new mastodon
API controller that inherits `ApplicationController`:

```text
FIX  "app/controllers/api/v1/bookmark_folders_controller.rb":3  classes here inherit Api::BaseController
  BookmarkFoldersController: 58 of 59 baseline sites conform
```

A new rubocop cop written alone:

```text
1 MUST-FIX, 1 FIX, 0 NIT

MUST-FIX  "lib/rubocop/cop/style/reverse_first.rb":1  a .rb file added to "lib/rubocop/cop/style" ships with an edit to "config/default.yml"
  all 100 of the last 100 changes that added one; no "config/default.yml"
```

MUST-FIX means the code you accepted has no exception to the habit at all. Nothing is blocked, and
`--format github` turns each finding into an annotation on the pull request.

You need not run it for the lines Claude just wrote: when a turn ends, the MUST-FIX findings on them go back to
the session, in one message, to fix or to leave and tell you why. Replayed over 7,339 merged commits of 47
repositories, that would have spoken up on 3 ([A131](docs/decisions/A131.md)).

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/pipeline-dark.svg">
    <img src="docs/assets/pipeline-light.svg" alt="Two columns. What a scan does: collect the corpus from git ls-files, find the areas, parse once in a pool of child processes with oxc, prism, tree-sitter and a text reader, count each dimension per area with one pass over git log, apply the gates at 0.90 of sites with a Wilson bound and a pinned baseline, and write the map into .claude/rules and .claude/anatomiya. What runs in a session: refresh rescans in the background when HEAD moves, echo hands the overview back, notice speaks before a Write or an Edit, reuse asks one subagent for an existing function when the turn ends and hands back new lines that break a rule the code never breaks, and /anatomiya:check compares the branch with its merge base before review." width="860">
  </picture>
</p>

A scan reads the files `git ls-files` lists and nothing else, so an `.env` or a key file never enters
the corpus, and it leaves out fixture, vendor and build directories, whose code is unidiomatic on
purpose. Every directory holding enough source is an area. A pool of child processes parses each
file once: `oxc-parser` for JavaScript and TypeScript, Ruby's own `prism` for Ruby, and the seven
tree-sitter grammars the plugin ships as WebAssembly for Python, PHP, Go, Java, C#, Rust and Kotlin.
274 more languages are read as text, their comments and strings blanked first.
Each dimension counts, per area, how many sites conform out of how many could, and one pass over
`git log` adds who wrote them and which files change together.

A count becomes a stated claim only past every gate: at least 0.90 of sites, a Wilson lower bound on
the same counts, evidence spread over enough files and authors, and a pinned baseline, so the agent's
own output cannot raise the bar it is judged against. Everything else prints as a count, which is how
a reader tells "no convention here" from "the tool missed it". The map is written as files whose body is forty
lines at most: `.claude/rules/anatomiya-overview.md`, which Claude Code loads on every turn, and one
file per area beside it, which loads when Claude reads a file there. The facts, the layout, the pin
and the code index sit beside them in `.claude/anatomiya/`.

Five hooks run in a session, each a short call into the same binary. `refresh` starts a background
rescan at the start of a session and whenever HEAD moves. `echo` hands the overview back once the
model has read on past its last copy. `notice` speaks before a Write, an Edit or a notebook edit, and only where
the history or the test layout has something to say about that path. `reuse` runs when a turn ends: it
asks one subagent for a function that already does the job, and hands back the lines the session wrote that
break a rule your code never breaks. `allow` lets the plugin's own `find` tool run without asking you. `/anatomiya:check` runs the same counts
at the merge base and at the working tree, and reports what the branch introduced.

[docs/how-it-works.md](docs/how-it-works.md) is the mechanical walkthrough, close enough to predict a
scan's output, and [DECISIONS.md](DECISIONS.md) holds the measurement behind each choice.

## The whole test, ties included

Fourteen reuse tasks in thirteen open-source repositories, measured on 0.19.0, and four tasks of
another kind from the first run. For each, 20 sessions with anatomiya and 20 without, the same prompt
at the same commit, scored by checks written down before the first session. Then the whole run again
on a second, smaller model. Bold marks a difference with p below 0.05 by Fisher's exact test.

Where the code the task needed already existed in another directory:

| Task | What was checked | Opus 5.5 with / without | Haiku 5.5 with / without |
|---|---|---|---|
| mastodon: a "You are here" badge | calls the existing `compareUrls` | **20 / 0** | **20 / 0** |
| forem: a contrast warning | calls the existing WCAG contrast helper | **20 / 2** | **20 / 10** |
| whitehall: an external link helper | calls the existing `is_external?` | **20 / 1** | **20 / 3** |
| mastodon: a link policy | calls the existing `TagManager#local_url?` | **20 / 15** | **11 / 1** |
| eslint: a linter test (picked by a rule) | calls the existing `unIndent` | **17 / 1** | **17 / 0** |
| openfoodnetwork: a Stimulus controller (picked by a rule) | calls the existing `showHttpError` | 20 / 19 | **20 / 7** |
| cal.diy: an app key reader (picked by a rule) | calls the existing `getAppKeysFromSlug` | **20 / 9** | **20 / 0** |

One task per language, each picked by a rule:

| Language | Task | What was checked | Opus 5.5 with / without | Haiku 5.5 with / without |
|---|---|---|---|---|
| Python | CTFd: an admin report route | calls the existing `admins_only` | 20 / 20 | 20 / 17 |
| PHP | BookStack: the admin role's users | calls the existing `Role::getSystemRole` | **20 / 2** | 20 / 19 |
| Go | gitea: a count of inactive users | calls the existing `db.GetEngine` | 20 / 20 | 18 / 20 |
| Java | DolphinScheduler: a schedule reader | calls the existing `JSONUtils.parseObject` | 20 / 20 | 19 / 20 |
| C# | Bitwarden: an import batch record | calls the existing `CoreHelpers.GenerateComb` | 20 / 20 | 20 / 20 |
| Rust | atuin: a script run's id | calls the existing `uuid_v7` | **20 / 5** | **20 / 0** |
| Kotlin | KotlinConf: an empty list message | calls the existing `PreviewHelper` | 20 / 20 | 20 / 20 |

Where the habit could be seen in the files next to the change, measured on 0.18.0:

| Task | What was checked | Opus 5.5 with / without | Haiku 5.5 with / without |
|---|---|---|---|
| rubocop: a new cop | registers it in `config/default.yml` and adds a changelog entry | 20 / 20 and 20 / 20 | 20 / 20 and 17 / 15 |
| forem: a module and its test | puts the test in `__tests__` and none beside the module | 20 / 20 | 20 / 20 |
| forem: a service object | its entry point does not raise | 20 / 20 | 20 / 20 |
| whitehall: a migration | updates `db/schema.rb` too | 20 / 20 | 20 / 20 |

Read it straight. Of the 28 task and model pairs where the answer lived in another directory,
anatomiya changed the result in 16, and the arm without it never did better by a margin a test
can tell from chance. Of the rest, most are ties at or near 20 on both arms, where the helper is the
repository's idiom and a session finds it without a map. The misses with anatomiya mostly named the
helper and chose another: on eslint, sessions kept a helper of their own because `unIndent` strips
spaces and eslint indents with tabs, or called `stripIndent` from a package eslint already has; on
mastodon's link policy, Haiku sessions called `TagManager#local_uri?`, the method beside `local_url?`;
on gitea, the repository's own `db.Count`. Where the neighbouring files already showed the habit, both
models followed it without help, and anatomiya added only cost.

One thing the map asked for was out of date: rubocop moved cop registration out of `lib/rubocop.rb`
in [e9defb6](https://github.com/rubocop/rubocop/commit/e9defb651dff92627ac49ddca76211011c7cf08c), the
map still counted the hundred changes before it, and the files every session wrote show both arms on
both models followed the code instead, 20 of 20. A map no longer asks for it: such a rule now goes at the
first change that leaves its companion out.

[The 0.19.0 write-up](docs/measurements/2026-10-26-every-language.md),
[the blind replication](docs/measurements/2026-10-26-blind-replication.md) and
[the first write-up](docs/measurements/2026-10-25-plugin-on-off.md) have every check, every interval,
what they do not show, and how to rerun them. Each task has its own page and a record of every
session, and the 0.19.0 write-up has a trap task where the user hands over the exact code to add: in 14 of 20 sessions
Claude rewrote the pasted code to call a repository helper; 13 answer the same on the inputs tested, and one answers
differently and said so. Without anatomiya all 20 kept the code as pasted.

## What it costs

It is free and MIT licensed. What you pay is tokens:

- **On every session**: the four commands Claude may start itself, about 110 tokens, the `find` tool where a scan left an
  index, about 150, and the overview, 2.2 to 3.8 KB. It is read twice at the start: Claude Code
  loads the file, and the plugin's hook hands it over again with the first prompt. In a long session it is handed back
  about every 30k tokens. A directory's own file, 0.2 to 2.4 KB at the median, loads when Claude opens
  a file there.
- **On each turn that adds code**: one subagent searches for an existing function. That search is
  what found `compareUrls`. Where the scan wrote a code index, the subagent starts from `find` and from
  the definitions the index already lists nearest the names the turn added.
- **Measured**: across the fourteen tasks on 0.19.0, the median session with anatomiya cost 2.0 to
  5.5 times as much as one without. On Opus 5.5 that was $0.29 to $0.50 against $0.067 to $0.18 per
  session. On Haiku 5.5 it was $0.010 to $0.029 against $0.003 to $0.009. On a turn that only pasted
  code the user wrote out, the search still ran, and the trap task cost 27 times as much with
  anatomiya.
- **Time**: over the fourteen tasks the median session took about a minute longer, and a turn that only pasted code
  took 122 s against 14 s.

The end-of-turn search can be [turned off on its own](#install-options-and-configuration).

## Why I built it

I built anatomiya when I started at a new company. I wanted my coding agent to write code the way that
repository already did. All of it was there, in the code and in its history, and an agent starts every
session with no memory of the last review. The research says the same thing happens to people and to
agents:

- At Google, "developers who have started within the past year typically have more than twice as
  many comments per change" ([Sadowski et al., ICSE-SEIP 2018](https://research.google/pubs/modern-code-review-a-case-study-at-google/)).
- Of 567 pull requests written with Claude Code across 157 projects, 83.8% were merged, against 91.0%
  for a matched set written by people, and the authors found agents "often underperform on
  project-specific style rules" ([Watanabe et al., arXiv:2509.14745](https://arxiv.org/abs/2509.14745)).
- In 617 pull requests to one Python project, agent-written code repeated logic the project already
  had about 1.87 times as much as code written by people
  ([Huang et al., MSR 2026](https://arxiv.org/abs/2601.21276)).

[What a new developer meets](docs/research/what-a-new-developer-meets.md) has the rest of the
evidence, and where it runs out.

## Questions you should ask first

**Does it send my code anywhere?** No. It runs on your machine. Two commands can go online:
`/anatomiya:setup` installs the parser packages from npm, and in a shallow or partial clone `/anatomiya:check`
fetches what it lacks of the base commit from the clone's own remote. The reuse search is an ordinary subagent in
your own session.

**Will it block a commit or a merge?** No. Nothing it writes blocks a commit, a push or a merge.
`check` reports, and you decide.

**What if the map says something wrong?** Every rule carries its evidence. Where the map and the code
disagree, the code is right: the `echo` hook tells Claude so each time it hands the overview back, and the
Cursor and Copilot overviews say it themselves. The map rebuilds itself on the next checkout or pull.

**Should I commit the map?** Usually not, and [the exclude lines below](#install-options-and-configuration)
keep it out of git; a scan names them while git shows the map as untracked. A team can commit it instead. The
background refresh then leaves it alone, so it stays as counted until somebody scans and commits again.

**How do I update it, or remove it?** Both take [a line or two](#update-it-or-remove-it), and removing it leaves the
files the scans wrote for you to delete.

**Does it work in CI?** Yes, as [a job for pull requests](docs/usage.md#in-ci) that prints one annotation per finding.
It counts the map at the base and judges the branch against it: scanned on the branch, the branch's own
code is in the counts it is judged by, and with no map `check` has no rule to hold it to. The job stays green
whatever it finds.

**Does it work outside Claude Code?** Cursor and GitHub Copilot get the same map, written where each
one reads it, with `scan --targets cursor,copilot`. The hooks are Claude Code's, so those tools get
the map and not the notice, the end-of-turn checks or the background refresh.

**Which languages?** JavaScript, TypeScript, JSX, Flow, Ruby and Rails are read in depth, and so are
the script blocks of Vue and Svelte files. Python, PHP, Go, Java, C#, Rust and Kotlin get the layout,
their tests, the code index, and two to seven habits each. [274 more languages](docs/languages.md) are read as text and
get the layout, their tests and the code index. Twenty of them, C, Swift, Dart, Scala and shell among them, were
[compared with real parsers](docs/measurements/2026-12-26-every-other-language.md): in each, its repositories pooled,
the reader finds 98% or more of the definitions it sets out to list, in the files its parser accepts, with a name
counted once per file in Erlang, Elixir and Haskell. Those twenty
also get one to six habits each, out of seven: how a file opens, header guards, function and file naming, `set -e`,
base classes and doc comments. The rest are not scored, so the map makes no claim about their style.
In all, 75 dimensions: 29 for JavaScript, 34 reachable in
JSX, 28 for Ruby, and one more that runs the TypeScript checker where your dependencies are installed.
Every one of those languages gets the reuse check, but for the targets of a Makefile or a justfile and the blocks of Terraform, and so do
the views written in ERB, HAML, Slim, Blade, Razor, Jinja, Twig and Go templates. Measured on one task
in each of Python, PHP, Go, Java, C#, Rust and Kotlin, anatomiya changed the result in PHP on Opus and in
Rust on both models; in the other five a session found the repository's own helper with or without it. No
language read as text has been tried.

## What it will not do

- **It does not catch bugs.** Of 317 defect comments measured across ten repositories, 1 was
  preventable by a map like this one. It catches code that works and does not belong.
- **It is not a linter.** It enforces nothing, and a rule your linter already enforces is wasted in
  the map.
- **A directory's file loads on a read.** The Read tool counts, and so does a write or an edit from Claude Code
  2.1.288, once it is made, and a plain `cat`, `head` or `grep` of one file from 2.1.293. An agent that only
  searches directories gets the overview and not the directory's file.
- **The end-of-turn check needs Claude Code 2.1.163 or later.** An older one says nothing at the end of a turn;
  the rest works as described.
- **A habit that just changed can lag.** A ship-together rule stays until a new file lands without its
  companion. rubocop moved cop registration out of `lib/rubocop.rb` in July 2026, no layout cop has been
  added since, and its map still asks for that edit with a new one.
- **Some lines are fixed sentences.** Every overview asks Claude to read a file before editing it, to
  look instead of guessing, to search for an existing function before writing one, to follow the repository through
  to the end of a change, and to report its work as it happened. Where the counts call for them there are up to
  three more, and one says a standing instruction to always write a test does not override a
  directory with no test precedent, so it can win over your own instruction.
  [docs/usage.md](docs/usage.md#limits) lists each one and what it rests on.

## Install options and configuration

`/anatomiya:doctor` says what loaded, `/anatomiya:setup` repairs an install that stopped short, and
`/anatomiya:pin` accepts the current code as the baseline by hand for a repository with no remote. The
three runtime dependencies, `oxc-parser`, `flow-remove-types` and `web-tree-sitter`, are installed by
`/plugin install` itself.

Without Claude Code it is a plain CLI:

```sh
git clone https://github.com/crisnahine/anatomiya
cd anatomiya && npm install --ignore-scripts
node plugins/anatomiya/bin/anatomiya.mjs scan /path/to/your/repo
```

`scan`, `check` and `pin` take the repository's path, or run inside it; `find` asks the repository
it is run in, and `doctor` and `setup` answer about the installation. The options a session reaches
for:

```sh
node plugins/anatomiya/bin/anatomiya.mjs scan /path/to/your/repo --dry-run
node plugins/anatomiya/bin/anatomiya.mjs scan /path/to/your/repo --targets cursor,copilot
node plugins/anatomiya/bin/anatomiya.mjs check /path/to/your/repo --base origin/main --format github
node plugins/anatomiya/bin/anatomiya.mjs pin /path/to/your/repo --dry-run
node plugins/anatomiya/bin/anatomiya.mjs find 'compare urls' --format json
node plugins/anatomiya/bin/anatomiya.mjs doctor
```

`--dry-run` prints what a scan or a pin would write and writes nothing. `--targets` names the whole
set of other tools the map is written for, and the choice sticks until a scan names a set without
it; `--targets claude` turns both off and removes the files this tool wrote there. `check` compares
against the remote's default branch unless `--base` names another ref, and answers in text, `json`
or `github`. `find` takes its words inside single quotes, so a shell does not read `?` or `*` in a
name as a pattern.

To keep the map out of git:

```sh
exclude="$(git rev-parse --git-common-dir)/info/exclude"
echo '.claude/rules/anatomiya-*.md' >> "$exclude"
echo '.claude/anatomiya/' >> "$exclude"
echo '.cursor/rules/anatomiya-*.mdc' >> "$exclude"
echo '.github/instructions/anatomiya-*.instructions.md' >> "$exclude"
```

For worktrees Claude Code creates, a `.worktreeinclude` at the repository root carries the map and its
baseline into each one:

```text
**/.claude/rules/anatomiya-*.md
**/.claude/anatomiya/facts.json
**/.claude/anatomiya/layout.json
**/.claude/anatomiya/baseline.json
```

The end-of-turn search for an existing function has a switch of its own, `reuse_check`, on by default: a row in
`/config`, and **Configure options** under the plugin in `/plugin`. An install that ends on "1 userConfig option not
yet set" means this one, and there is nothing to do. Off, the map, the notices, the end-of-turn check
of new lines against the map, and every command stay on.

### Update it, or remove it

Auto-update is off by default for a marketplace that is not Anthropic's own. Turn it on for `crisnahine` under
Marketplaces in `/plugin`, or run this and restart Claude Code:

```
claude plugin update anatomiya@crisnahine
```

The next session rewrites the map by itself, unless the repository commits it.

To remove it:

```
/plugin uninstall anatomiya@crisnahine
```

That leaves what the scans wrote in each repository. From its root:

```sh
find .claude/rules .cursor/rules .github/instructions -name 'anatomiya-*' -delete
rm -rf .claude/anatomiya
```

`find` says so where one of the three directories does not exist, and clears the others. Then take the lines above
out of the exclude file and out of `.worktreeinclude`, where you added them.

[docs/usage.md](docs/usage.md) has every command, option and edge case.

## Troubleshooting

- **Start with `/anatomiya:doctor`.** It prints the plugin's version, one line for Node, one for git, one for each
  parser engine (`oxc`, `prism`, `tree-sitter` and `lexical`) and one for each package beside them, each with the
  remedy where something is wrong. It exits 0 unless Node is too old to load the plugin. Inside a mapped repository it
  also says how many definitions the code index holds, why the last background refresh failed, and whether the map is
  one git tracks, which no refresh rewrites.
- **`nothing is installed here` on its first line.** `/plugin install` did not run `npm ci` in the
  plugin's directory, or stopped short. `/anatomiya:setup` installs the three runtime dependencies
  there, and is the only command that reaches a package registry. On Windows it prints the npm
  command for you to run by hand.
- **`node: not found` on every prompt and tool call.** The hooks run `node` by name on the `PATH`
  Claude Code uses. Install Node 22 or newer and put it first on `PATH`, or disable the plugin. On an
  older Node every command but the doctor refuses with one sentence naming the version it found, and the hooks
  answer with nothing rather than interrupt the session. A hook that breaks says why in Claude Code's
  debug log (`claude --debug`).
- **Ruby files went uncounted.** The scan and the map say so and name the remedy: `ruby` on `PATH`
  with `prism` 1.x, which Ruby 3.4 ships, or `gem install prism` on Ruby 2.7 to 3.3.
  Every other language is still mapped meanwhile.
- **`grammars: 6 of 7, kotlin.wasm did not load` on the `tree-sitter` line.** A grammar file is the
  plugin's own, so the fix is to reinstall the plugin; `setup` does not touch it. The other six
  languages are still read.
- **The map looks stale.** A checkout, a pull or a commit refreshes it in the background, unless the repository
  commits its map: that one stays as committed until somebody scans and commits again. `/anatomiya:scan` rewrites
  either now, and `/anatomiya:doctor` says which it is and why a refresh failed. Where the map and the code disagree,
  the code is right, as the `echo` hook tells Claude each time it hands the overview back.
- **`check` says `git could not be asked`.** Git never answered a question the check asked. Run the
  check again, and if the line repeats, the text after the colon is git's own reason. A non-zero exit from
  `check` means it could not run, never that it found something: findings never set the exit code.
- **Every `check` finding is capped at FIX.** No baseline is pinned, the map is stale, or the branch
  has no merge base, and the reason line under each finding says which. The pin follows your default
  branch on its own once the checkout sits on its fetched tip with nothing uncommitted, and
  `/anatomiya:pin` takes one by hand.

## Development

```sh
git clone https://github.com/crisnahine/anatomiya
cd anatomiya && npm install --ignore-scripts
npm test
```

ES modules, Node 22 or newer, `node:test` and `node:assert` only. Tests that need a repository build
one in a temp directory with real `git init` and real commits. The gates a change passes before it
merges:

| Command | What it holds |
|---|---|
| `npm test` | the suite; the Ruby tests skip where `ruby -rprism` is missing, and the rest still run |
| `npm run check:docs` | every number, path and command line the documents state, read against the code: dimension counts, the command surface, the caveat codes, the gate table, the runtime dependency set |
| `npm run validate` | the manifests, the shipped set, the plugin's own lockfile, and each grammar file against its recorded hash |
| `npm run coverage` | the suite under per-file coverage floors |
| `node scripts/line-endings.mjs` | the suite as a Windows runner checks it out, with CRLF endings |
| `npm run e2e:corpus` | scan, a byte-identical rescan, pin, check and a planted violation on a fresh clone of each corpus repository |

CI runs the suite on Linux, macOS and Windows with Node 22 and 24 on every commit, the coverage
floors, the docs gate and `validate` on Linux, and an end-to-end scan, pin and check of a real
repository on all three. [CONTRIBUTING.md](CONTRIBUTING.md)
has the setup, the bar a new dimension has to clear and how a decision is recorded, and
[docs/releasing.md](docs/releasing.md) is the release checklist.

## Contributing and security

Pull requests are welcome. Keep the diff to one thing and say what you measured: a new counting rule
needs a denominator and a run over the corpus before it ships, and [CONTRIBUTING.md](CONTRIBUTING.md)
has the bar. The [issue templates](.github/ISSUE_TEMPLATE) ask for what a report needs. This project
follows the [Contributor Covenant](CODE_OF_CONDUCT.md).

Report a security problem privately through
[GitHub's advisory form](https://github.com/crisnahine/anatomiya/security/advisories/new), never in a
public issue. [SECURITY.md](SECURITY.md) says what an attacker who controls a repository can reach and
what the code does about each case, what to expect from a report (a first reply within 7 days), and
that fixes land on `main` only: anatomiya is pre-1.0, with no backports.

## Learn more

- [The website](https://crisnahine.github.io/anatomiya/): the short tour, with a live `find` that runs the
  plugin's own ranking code in your browser over this repository's code index.
- [docs/usage.md](docs/usage.md): the full guide.
- [docs/why.md](docs/why.md): why it is built this way, and the designs the measurements replaced.
- [Why a developer would use it, and why one would not](docs/research/why-developers-would-use-it.md): how it stands
  beside an instructions file, path rules and other tools that give an agent a repository's context, and the objections.
- [docs/how-it-works.md](docs/how-it-works.md): the mechanics, close enough to predict a scan's output.
- [DECISIONS.md](DECISIONS.md): 403 numbered decisions, each with the measurement or review finding
  that forced it.
- [CONTEXT.md](CONTEXT.md): the glossary, so a word in a map or a document means one thing.
- [docs/measurements/corpus.md](docs/measurements/corpus.md): every repository a measurement ran on,
  with its commit.

## License

[MIT](LICENSE)

Try it on a repository you know well, and read the map against the code. Where a line is wrong,
[open an issue](https://github.com/crisnahine/anatomiya/issues/new/choose) with the line and the
directory it was counted over.

P.S. Don't take the headline on faith. Clone mastodon at `3f5c32f`, then
`node scripts/ab-scenario.mjs --repo <that clone> --scenario scripts/ab/scenarios/mastodon-reuse-and-i18n.json --model claude-opus-5-5 --trials 20`
reruns it on your own machine, with your own Claude Code.
