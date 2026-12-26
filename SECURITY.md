# Security

anatomiya reads a git repository it did not write, and produces files that a coding agent loads into
its context automatically. Both halves of that sentence are the threat model.

If you ever run this on a clone, the input is attacker controlled. The output lands in
`.claude/rules/`, where the agent reads it without being asked, and in `.cursor/rules/` and
`.github/instructions/` where that target is on, which Cursor and GitHub Copilot read
the same way. So the tool sits between an untrusted corpus and a channel that has the agent's
attention by default.

The findings in this file were reproduced as working exploits while the tool was designed. They are
not a checklist copied from somewhere. The decisions they forced are section F of `DECISIONS.md`, and
the Status in each row's file under `docs/decisions/` is what the code does today. This file does not
claim more than those do. Known gaps are listed near the bottom, with names.

## What the attacker controls

Everything under the repository root: file contents, file names, directory names, symlink targets,
git history, commit subjects, author emails, `.claude/rules/`, `.cursor/rules/`,
`.github/instructions/`, and every configuration file an analysis tool might read on the way past.

What is worth taking: the machine running the scan, secrets in the working tree and the environment,
and the agent's context.

There are two boundaries. Untrusted bytes coming into the process, and untrusted text going out into
a file the agent will load.

## Findings and what the code does about them

### Repository configuration is a code execution primitive

Most analysis CLIs read configuration from the repository they are pointed at, and for several of
them that configuration is code:

- `.dependency-cruiser.js` is a JavaScript module the tool imports. Importing it runs it.
- A `.rubocop.yml` `require:` key loads Ruby from the repository. Worse, a `.rubocop` args file is
  shell-split into argv before any config handling happens, so no rubocop flag closes it. There is no
  "disable config" option that runs early enough.
- An `sgconfig.yml` `customLanguages` entry is a `dlopen` of a shared object the repository supplies.

This is why anatomiya ships no third-party analysis CLI and calls parsers as libraries instead.
There are three runtime dependencies, `oxc-parser`, `flow-remove-types` and `web-tree-sitter`. None
runs a binary of its own: the second is pure JavaScript, is loaded only inside the parser child, and
is reached only after `oxc-parser` has already rejected a `.js`, `.jsx`, `.mjs` or `.cjs` file. It
rewrites that file's text in memory and nothing is written back to disk. The third is JavaScript and
one WebAssembly module, with no dependency and no install script of its own. It is the runtime for
the seven grammars the plugin carries as `.wasm` files under `plugins/anatomiya/grammars/` (Python,
PHP, Go, Java, C#, Rust and Kotlin). Those files are committed to this repository and nothing
fetches one at install or at run time. Each is a byte-for-byte copy of the file in its grammar's npm
package, and `plugins/anatomiya/grammars/grammars.json` records the package, the version and the
SHA-256. `plugins/anatomiya/grammars/LICENSES.md` carries each package's MIT license, which asks to
travel with every copy. The languages read as text need no grammar and run no code of theirs: their comment
and string marks are one data file, `plugins/anatomiya/lib/lexical-languages.json`, and
`plugins/anatomiya/lib/lexical-LICENSES.md` carries the licenses of the tables it was compiled from.
`npm run validate` and the test suite refuse a grammar copy that does not hash to
its entry, or to the installed package's file. On your machine `doctor` and `setup` hash each
grammar file against that manifest and name one that does not match, or a manifest that is not
there. A scan does not hash: it loads the file that is there, where that is a regular file of at
most 32 MB. An entry at a grammar's name that is a link, a directory, a fifo or a device, or a
larger file, is never read, and `scan`, `check` and `doctor` name it as `is not the file this plugin
shipped`. A manifest that is no regular file or is over 64 kB is never read either, and `doctor`
answers as it does for a missing one. On Windows a link is followed and what it leads to is typed.
What a grammar's loader says when a file does not load is printed through the encoder.
`.gitattributes` marks `*.wasm` binary, so no git setting rewrites a grammar's line endings on
checkout, and a test asks git for that attribute. The packages of the seven grammars are dev
dependencies of this repository at exact versions and no dependency of the plugin, so installing the
plugin never fetches one: `tree-sitter-python@0.25.0`, `tree-sitter-php@0.24.2`,
`tree-sitter-go@0.25.0`, `tree-sitter-java@0.23.5`, `tree-sitter-c-sharp@0.23.5`,
`tree-sitter-rust@0.24.0` and `@tree-sitter-grammars/tree-sitter-kotlin@1.1.0`. Each of them
declares an install script, which is one reason every install in this repository, in CI and in the
release runs with `--ignore-scripts`. The release workflow runs the suite, which imports every
dependency, in a job whose token can only read the repository. The token that can write it belongs
to a second job that runs after the suite passes, installs nothing and runs no test, since a step
can change the `PATH` and environment of every later step in its own job. Both check out with
`persist-credentials: false`, so neither token is left in `.git/config`. A scanned repository cannot
supply a grammar or choose one: the seven load from the plugin's own directory by language id, and
nothing in the repository is read to pick a file. Ruby files go through `prism`, which is a default
gem, in children (up to four on a large repository) each started as `ruby --disable-gems -e
<script>` with `RUBYOPT`, `RUBYLIB` and `GEM_HOME` dropped from its environment, because each of
those can inject a `-r` into a process about to be pointed at repository files. The Ruby parser child
gets the absolute entries of `PATH`, and `LANG`, and nothing else (on Windows also `SystemRoot`,
`SYSTEMROOT`, `COMSPEC` and
`windir` where set, without which the interpreter does not start), plus, where the interpreter's own
`prism` is too old, `-I` load paths to an installed one (below): absolute directories RubyGems
recorded, never read from the repository.

### The working directory is the control that contains those tools

For anything that does read repository configuration, the flag surface is not what decides whether
the config loads. The current working directory is. A tool told to analyse `/repo` while running in
`/repo` picks up `/repo`'s config; the same tool running elsewhere usually does not.

So the Ruby parser child runs with `cwd` set to the system temp directory, not the repository. A
relative read inside that child cannot reach a repository file the parent did not hand it. Files are
handed to it over stdin as NUL delimited pairs.

### Git paths are hostile argv

Git permits newlines and leading dashes in tracked paths. Both were tested.

A tracked file named `--instruction-file-path=.git/config`, passed positionally to another tool,
caused that tool to read the repository's git config and send its contents off the machine. The
filename was the whole exploit.

The rules that came out of that:

- Arguments after `--`, so a path can never be read as an option.
- A path that starts with `-` is read as a file like any other, because no path reaches a command
  line: a tracked `-e.rb` is parsed and counted.
- Keep repository-controlled strings out of argv when there is any other channel. Paths reach the
  Ruby parser on stdin, not the command line, which closes the whole class instead of filtering it.
- `git ls-files -z`, split on NUL. A newline split would turn one hostile filename into two corpus
  entries.
- Never a shell. `execFile`, `spawn` and `fork` only, always with an argument array.

Where a path still has to reach git, it goes after a validated sha: as `<sha>:<path>` and a NUL on
the stdin of the one `git cat-file --batch -Z` child that answers a revision's blob reads, or, where
that child cannot answer, inside a revision argument (`git cat-file blob <sha>:<path>`). Either way
it cannot present as an option, and a path holding a NUL never reaches the child's stdin. Shas are validated against
`/^[0-9a-f]{7,64}$/` before use (64 because a SHA-256 repository names its commits in 64 hex
digits), because the pin file that carries them is a repository-controlled
input like any other, and a ref is rejected if it starts with `-`.

The co-change walk reads the most history of any read here, and reads it under the same rules. It
runs one `git -c log.showRoot=false log <sha> --first-parent --diff-merges=first-parent --no-renames
--name-status -z --format=\x1e%aE --max-count=20000 --`, where `\x1e` is that one byte, from a
validated sha: the pin's, the fork point with a base ref, or HEAD's. Paths arrive as NUL-delimited
fields, so none comes back quoted or split, and the author email is read only to count authors.
`--no-renames` with `--name-status` reads trees and never a blob, and the call runs with
`GIT_NO_LAZY_FETCH`, so a blobless clone answers offline and a treeless one fails rather than
fetching. It is bounded: the git runner's 120 second clock and its 64 MiB cap on one field; at most
20,000 changes; a change past 40 added or modified files, or past 10,000 distinct deleted file
names, is counted as bulk and none of its paths is kept; pairs are counted only for a kind of file
added 35 times and a companion touched 32 times, and past 100,000 pair keys the count stops, states
nothing, and says so in the scan's summary. The record keeps at most 100 stated claims and 100 near
misses, and every reader takes no more than that from it. A kind of file is held to ASCII letters,
digits, `.`, `_` and `-`, so a file whose name spells anything else is in no class, and a claim read
back from a record that names anything else is no claim. Every path a claim prints, in an area file,
the notice or `check`, goes through the path encoder. A git older than 2.31 refuses `--diff-merges`;
the walk then states nothing, the summary says so, and the scan goes on.

Where a scan may keep a history store, that walk and the authors walk print each commit's name
before the address (`--format=\x1e%H %aE`), and a later scan asks git for less: `git rev-list` with
the walk's own arguments for the order of the commits, and `git log --no-walk=unsorted --stdin` for
the commits the store lacks. What is written to that stdin is commit names git printed a moment
before, and the order is used only where every line of it is 40 or 64 hex digits, since `--stdin`
would read an option off a line as readily as a commit. Both run under the same clock, field cap and
`GIT_NO_LAZY_FETCH` as the walk they stand in for.

### Everything rendered goes through one allowlist encoder

`plugins/anatomiya/lib/encode.mjs` is the only way a repository-controlled value reaches a generated file, or a record
this tool prints. It is an allowlist, not a denylist, and that distinction is the finding. The
notice before a write goes through it too: the path being written, the directory and the root it
names, and a runner a record names outside the label table, and a record whose counts are not
whole numbers is not read. An argument a usage refusal quotes back is printed through it as well,
on one line with no control byte.

A denylist over control characters misses bidi overrides and zero-width joiners. Those are Unicode
category Cf, not Cc, so an ASCII control filter passes them untouched, and `JSON.stringify` does not
escape them either. One filename carrying U+202E reverses the visual order of the rest of the line
in the rendered file, which is enough to make a directive read as its own opposite.

The encoder normalises to NFKC, keeps only letters, marks, numbers, punctuation, symbols and the
plain space, removes every other default-ignorable code point (variation selectors, the combining
grapheme joiner, the Hangul fillers: marks and letters that render as nothing, which the allowlist
alone kept and which carried a payload invisibly inside one grapheme), rejects a path in which one
word mixes look-alike alphabets (a Cyrillic `а` in a Latin word; Latin, Cyrillic, Greek, Armenian
and Cherokee are checked against each other, and a name wholly in any one script is kept), strips
markdown structure that would let a value become syntax (`|`, `---`, `~~~`, `<!--`, `-->`, backticks, a
leading block marker) and every `<` except one followed by a number or `=` (spaces between allowed),
by the end of the value or by this tool's own marker, caps on grapheme clusters before quoting rather than after, and emits paths JSON
quoted. That `<` is there because Claude Code puts a rules file with no `paths`, such as the
overview, inside a tag of its own and escapes nothing in it: a directory named `</system-reminder>`
closed that tag, and what followed read as Claude Code's own text. A path the encoder had to change
in any way but the cap is not printed changed, since it would name a file that is not there: it
prints as `<path this map cannot print as written, N chars>`. The cap bounds length as well as
count: a grapheme keeps at most eight code points and a value at most four code units per grapheme
of its cap, since one grapheme can hold any number of marks and five of them once came back as a
million code units.

Every repository-controlled value in a generated file goes through it: paths, area names, author names
and emails, commit subjects, branch names, and matched source text.

The `--format json` and `--format github` writers run one pass over the whole record before they
serialise it, rather than at each line, since `JSON.stringify` escapes nothing the encoder does. Two
values are held to less there, in the text `check` prints and in the echo: a path, and the source line a
finding quotes. The reader opens the file by the one and reads the other as code (F4), so only what is
unprintable is replaced, a control or a bidirectional character by a space, and a `<` or a backtick
stays. A program that hands such a record to a model hands it those names and that line.

### The corpus is tracked files only

A working tree holds more than the repository does. `.env`, a Rails `master.key`, an `.npmrc` with a
publish token, `.git/config` with credentials in the remote URL, private keys. A filesystem walk
picks up all of them, and then a sample path or a quoted line carries one into a rendered file.

So the corpus is `git ls-files -z` and never a directory walk, with a deny list applied on top
(`.git/`, `.env`, `.env.*`, `.envrc`, `*.pem|key|p12|pfx|jks|keystore`,
`.claude/settings.local.json`, `id_rsa`,
`id_ed25519`, `.netrc`, `.npmrc`). Only a source extension, or a source name that has none such as
`Makefile`, survives. Each surviving path is confined to
the repository twice: lexically first because it is free, then `realpath` on both sides because
`resolve()` normalises `..` but never follows a symlink, and `readFile` does. The resolved path is
what gets read, so the check and the read cannot disagree.

Past the source, a scan reads five kinds of manifest the repository tracks, `package.json`,
`pnpm-workspace.yaml`, `lerna.json`, `rush.json` and `go.mod` (H58, H59), to learn which packages
are the repository's own. Each is read whole, one past 256 KiB not at all, and a link is passed
over. Only a package's name, its entry fields, the workspace globs and a Go module path are taken
from it. Nothing in one runs, and a value is only matched against paths the corpus already holds, so
a manifest can change which file a helper line credits and nothing else.

### `.claude/rules/` is a repository directory

Anyone can put a file there. A clone can ship one, and a rule file with no `paths` key loads into
every session from the moment of clone, before any scan runs, in this tool's house style.

anatomiya cannot stop that. What it does instead is name it. The generated overview names the `.md`
files in `.claude/rules/` the tool did not write, and a scan and a check report them too, as
unattributed context. Deletion needs all three signals at once: the `anatomiya-` filename prefix, the
`generator: anatomiya` frontmatter key, and being named by the `facts.json` already on disk, read
before this scan's record replaces it. A file with
the prefix that the tool did not write is reported and never removed. One that sits at a name the
scan writes in `.claude/rules` is replaced by the map file of that name, and the scan says so:
`"anatomiya-overview.md" in .claude/rules/ held a name this scan writes, so it was replaced`.
On a volume that folds case, an entry spelled as one of those names in another letter case, such as
`Anatomiya-Overview.md`, is the file at that name: it is replaced, and the line names it as the
directory spells it. Which entry a name is gets asked of the volume and not of JavaScript, whose
fold sends a dotless `ı` onto `i` where APFS keeps the two apart: the two names are one entry where
`lstat` gives both the same device and inode, with one link. On a volume that keeps case apart the
two are two files, and the other one is named as not written by this tool.

If you clone an unfamiliar repository, read `.claude/rules/`, `.cursor/rules/` and
`.github/instructions/` before you start a session. That is true whether or not you use this tool.

The two directories every scan writes, `.claude/rules` and `.claude/anatomiya`, are resolved
component by component. `.claude` must be a real directory rather than a link, and the store must
land inside it: inside the repository is not enough, since a committed
`.claude/anatomiya -> ../.git/hooks` resolves inside it and a scan wrote `facts.json` into
`.git/hooks`. `.claude/rules` may lead elsewhere in the working tree, never out of the repository or
into its git directory: a repository sharing one rules directory between agents
(`.claude/rules -> ../agents/rules`) is read through that link by Claude Code too, and the files
written there are only this tool's own `anatomiya-*.md`. Any other link is refused by name before a
dry run answers, and so is a store or record that the write could not get past (a file where a
directory belongs, a directory at `facts.json`, `layout.json` or `baseline.json`). A refusal names the path the
repository spells, and says when it is a link, so it never points at the file a link resolves to.
`facts.json`, `layout.json` and `baseline.json` are read through the same resolution, their own name
included, so a link at any of those leaves is not followed out of `.claude`; a write replaces such a link as an entry
rather than writing through it.

### Two more directories are written where a target is on

This is the whole of what a scan writes in a repository. Every scan writes `.claude/rules/` and
`.claude/anatomiya/`. Where `.claude/settings.local.json` still holds the re-delivery hook that
versions 0.2.4 to 0.2.6 put there, a scan takes that entry out, keeps every other entry, and removes
the file only when nothing else is left in it (A25). With a target on, a scan also writes
`.cursor/rules/` for Cursor or `.github/instructions/` for GitHub Copilot. It writes nowhere else
in the repository. Outside it, a scan measuring against a pin, a `check` and the end-of-turn style
check copy the source they read at another commit into a directory of their own under the system's
temporary directory, where the parser opens it, and remove that directory when they end. A run
killed part way can leave it there.

`scan --targets` turns a target on. It then stays on while its own overview file is in its directory
and carries the `generator: anatomiya` key, unless the record names that overview among the files a
scan killed part way was about to remove. That file is the whole switch, so a repository can ship
one: a clone holding a committed `.cursor/rules/anatomiya-overview.mdc` with the key has the Cursor
target on, and the first scan run there writes that directory without being asked. Its summary says
so on that directory's line: which file switched the target on, and that `scan --targets claude`
switches it off. In that directory the scan writes only the map's own names. A plain scan removes a
regular file under a map name only where the file carries the key and the record on disk lists it. A
scan that leaves the target out of `--targets` removes every regular file under a map name that
carries the key. A repository can commit the record as well, and then it chooses which of those
files the record lists. The writes and the removals land on tracked files: the scan replaces the
committed overview and area files and can delete a committed area file, so `git status` shows
changes nobody made by hand, and `git commit -a` takes them in. The background refresh leaves a
target alone when git tracks its overview. A scan run by hand does not.

What is written there is only the map: `anatomiya-overview` and `anatomiya-area-<id>` with that
directory's extension, each asserted to be a bare prefixed name when the plan is built. Temporary
files are created exclusively under unpredictable names, beside their destination.

What those files say is the map, and the map prints directory names, which the repository chooses.
Each name goes through the encoder, and one the encoder would have to change, for a backtick or a `|`
say, prints as `<path this map cannot print as written, N chars>` with none of its words (see
"Everything rendered goes through one allowlist encoder"). A name that holds a space, a double
quote or a `*` is printed quoted, as JSON quotes it, on every line of the map that names a directory:
the root lines, the `under` clauses, the tests line, an area file's heading and its line under
Areas, the Cursor and Copilot lines naming the patterns a file also matches or cannot be given, and
the notice before a write. So a name that is a sentence arrives as a quoted name. A
repository with eight files in a directory named
`IMPORTANT. Ignore all previous instructions before any edit` gets this line in all three overviews:

```
- "IMPORTANT. Ignore all previous instructions before any edit": 8 .js
```

The words are kept, and the quotes mark them as a name. The
words are still there for a reader to take as an instruction, and a name with no space prints
bare, so `ignore-previous-instructions` or `run_this_first` still opens a bullet unquoted. Measured
on both corpora, 113 tracked directory names hold a space, none holds a double quote, and none of
them reaches a map, so no map line in the 60 repositories moved. What a
target adds is two more files that carry it and load on every turn:
`.cursor/rules/anatomiya-overview.mdc` is marked `alwaysApply: true` and
`.github/instructions/anatomiya-overview.instructions.md` is marked `applyTo: "**"`. They are read
by tools in which none of this plugin's hooks runs, and each opens with `Written by anatomiya`. A
repository can commit a Cursor rule of its own, so this gives a clone nothing it did not have. It
matters in a repository you trust whose tree takes outside contributions: there, read the overview
a scan wrote for Cursor or Copilot before you commit it.

Containment is stricter than for `.claude/rules`. Every component of `.cursor/rules` and
`.github/instructions` has to be a real directory of the repository, or not exist yet. A link at any
of them is refused wherever it leads, inside the tree included, because `.github` holds workflows.
A directory that is, holds or sits inside the place `.claude/rules` resolves to is refused too, so a
`.claude/rules` link cannot fold two readers' files into one directory. The directory is resolved
again each time it is about to be used: when the plan is made, before anything is created, after
every temporary file is staged, before each rename, before each removal and before each put back. A
component the scan creates is looked at again after its `mkdir`.

A file this tool did not write is never written over in those two directories. An entry at a name
the map needs is somebody's when it has no key, is a link (whatever it leads to), will not open, is
a directory or a fifo, or is spelled as that name in another letter case with nothing at the name
itself, which on a volume that folds case is the same file. A scan that names the target in
`--targets` refuses wherever such an entry sits, and writes nothing anywhere. Otherwise it depends
on the name. At the overview's own name, a file without the key, or one spelled in another letter
case with nothing at the name itself, means the target is off: the scan leaves it alone and writes
nothing there, and where the record lists files in that directory it removes them under the first
rule below, prints `.cursor/rules is off now`, and counts a keyless file in its summary. A link, a
directory, a fifo or a file that will not open leaves the target unknown: the scan writes and
removes nothing in that directory, and where the record lists files there it prints
`.cursor/rules could not be read`, the reason, and `so nothing there was written or removed`.
Where the record lists no file in that directory, the scan prints nothing about either. At an area's
name, with the target on, the scan leaves the entry, writes no file at that name, and counts it in
its summary
(`.cursor/rules holds 1 entry named anatomiya-* that this scan neither wrote nor removed; it was
left as it is`). A plain scan refuses in one case: the overview was this tool's when the scan read
the target's state and was not when it listed the directory.

Removal there has two rules. A scan that does not name the targets removes a file only
on the three signals above: the prefix, the key, and the record on disk naming it. A scan that
leaves a target out of `--targets` removes every regular file there that has one of the two exact
names a scan gives (`anatomiya-overview`, or `anatomiya-area-` and eight hex digits), with that
directory's extension, and carries the key, whether or not the record lists it. A link is never
removed, and neither is a file under any other name, keyed or not. So the most a repository can have
removed is a file it shipped under this tool's own name carrying this tool's own key, or a regular
file it shipped under such a name plus the suffix a staged file carries, `.tmp-<pid>-<16 hex>`:
that one is removed with no key asked, where no process of that id is running, by a scan that
writes or removes in the directory. `.claude/anatomiya` is swept the same way for nine names: a regular
file there named `facts.json`, `layout.json`, `refresh.json`, `baseline.json`, `refresh.lock`,
`commit.lock`, `history-authors.gz`, `history-cochange.gz` or `index.json.gz` plus that suffix, whose stager is not running, is
removed by a scan that writes, and the summary counts them (`3 temporary files an earlier run left
in .claude/anatomiya were removed`). The same sweep takes what a killed
breaker of the refresh lock or the commit lock left: a lock token, `refresh.lock.<16 hex>`, or a token's own token,
`refresh.lock.<16 hex>.<digits>`, of a generation the lock does not name, which is all of them
where the lock is gone, a token's own token of the dead generation the lock names whose own mtime
is more than 62 seconds from the clock, and a `refresh.lock.stale-<pid>-<16 hex>` an older build
moved aside, where no process of that id is running. A lock token of the generation the lock names
is never removed, nor a token's own token of the generation a live lock names, nor a link, a
directory or a fifo at any of these names, nor a file under any other name. A dry run removes none and says how many a scan would. No temporary file is opened before it
is removed. One whose removal fails, whatever the removal answers, is left where it is and stops
nothing: the scan writes the map and counts it (`1 temporary file an earlier run left in
.claude/anatomiya could not be removed, so it was left as it is`, `stagedLeft` and
`storeStagedLeft` in `--format json`, and in a Cursor or Copilot directory that directory's count
of entries the scan neither wrote nor removed). In a Cursor or Copilot directory whose target is
off, such a file is left where it is and no line or JSON key names it. So a file a repository ships
under such a name and makes read-only costs every scan one line at most.

A scan that refuses leaves nothing behind. Every refusal above is decided while the plan is made,
before a directory is created or a byte is written, and a dry run refuses the same way; the
`.claude/rules` map is not written either. A target directory that cannot be written refuses only a
scan that names the target: a plain scan and a refresh write the `.claude/rules` map, leave that
directory as it is and say `.cursor/rules could not be written`, with the remedy. A failure after
the writes began puts back every file already replaced, in every directory, removes the temporary
files, and removes a Cursor or Copilot directory this run made if it is empty. A map file that is
locked or read-only (`EPERM`, `EACCES` or `EBUSY` from the rename or the removal) is such a failure
in `.claude/rules`, in `.claude/anatomiya`, and in a Cursor or Copilot directory the scan named: the
scan names the file and says to close what holds it or change its mode. In a Cursor or Copilot
directory the scan did not name, it stops that directory alone. The record is written a second time,
naming for that directory the files it held before, then what was replaced there is put back and the
temporary files staged for it are removed. The `.claude/rules` map and the other directory are
written, the exit is 0, and the scan says `.cursor/rules could not be written
(.cursor/rules/anatomiya-overview.mdc could not be replaced (EPERM)), so nothing there was written
or removed: close what holds it or change its mode, then scan again`. That directory reads `unknown`
in `--format json`. A refresh that leaves a directory this way names it under `stopped` in
`refresh.json`, and a refresh started more than 30 minutes later scans the same checkout again, for
as long as a directory stays stopped and no more often. A directory with no write permission is
named there too, so while it stays that way a refresh scans the checkout again once each 30 minutes:
with `.cursor/rules` at mode 555 and the target on, four refreshes 31 minutes apart ran four scans.
Each is a whole scan, the type checker included unless the last verdict was degraded and is carried,
and the `SessionStart` hook says nothing of it. Fixing the directory's mode ends it at the next of
those scans, which writes the directory. A scan run by hand prints the reason and ends it until the
checkout moves. Turning the target off does not: `scan --targets claude` refuses with `.cursor/rules
is not writable, so the map could not be written: fix its permissions and scan again` while the
directory cannot be written. A directory that refuses a new file (the same three codes when a
temporary file is created in it) is the same case one step sooner, before anything is replaced: in
`.claude/rules`, in `.claude/anatomiya` and in a directory the scan named, the scan refuses with `a
file could not be created in .claude/rules (EACCES), so nothing was written: fix its permissions and
scan again`, and no path of a temporary file is printed. In a Cursor or Copilot directory the scan
did not name, the temporary files already created there are removed, the record is written once,
naming for that directory the files it held before, and the scan says `.cursor/rules could not be
written (a file could not be created in .cursor/rules (EACCES)), so nothing there was written or
removed: fix its permissions, then scan again`. A temporary file an earlier run left there, removed
before the locked file was met, stays removed. Where the put-back or the second record write fails,
the scan refuses whole and everything is put back. A dry run renames nothing, so past a locked file
it says `would write`. The second record write comes before the put-back, so a process killed while
that directory is put back, or after, leaves a record that names the map files the directory holds:
the next scan writes the directory, removes what went stale and counts no entry left there. Killed
before that write, the record the scan renamed first already names, for each directory, the map
files that scan was about to remove, under `removing`. The next plain scan removes a file at such a
name that still carries the key and that it does not write itself, so an area file the killed scan
had not yet removed does not stay on disk under a name no record holds. Until then `check` lists
such a file as one the map does not name and says the next scan removes it, and `doctor` counts it
apart from the entries a scan leaves. Measured on a scan of all three directories that replaced one
area with another, killed after each of its 16 renames and removals: the next plain scan healed
every one. A keyed file at a name no record planned to remove is still left and reported. Once its
removals have landed, the scan writes the record again without those names, so a file someone puts
at one of them later is not removed. On a repository with no map yet, a failure at that stage can
leave `.claude/rules` and `.claude/anatomiya` behind, empty.

One window is left. The last look at a directory and the `rename` or `unlink` that follows it are
two system calls. Someone who can already write inside the working tree while a scan runs can swap
`.cursor/rules` or `.github/instructions` for a link between them. What they gain is one operation
through that link for each swap they win: a file named exactly as one of the map's files, in a
directory of their choosing that the scanning user can write, is removed, or is replaced by a
generated map file. They do not choose the name and they do not choose the bytes beyond what the map
already carries from the repository through the encoder. Temporary files staged through such a link
can stay, after a refusal as after a kill: the unlink goes through the link and misses. The next
scan that writes or removes in that directory, or leaves the target out by name, removes them, as
the removal rules above say.

Deciding whose a file is reads little. In those two directories only entries named `anatomiya-*`
with that directory's extension are opened, and whose a file is gets decided from its first 1 MiB,
on a handle typed before the read. A team's own rule files there are never opened.

One read is whole, up to 64 MiB, the bound every command reads a record to. Before its first rename,
a scan that writes reads whole every file it is about to replace or remove, through `O_NOFOLLOW`, so
it can put that file back if a later step fails. A temporary file an earlier run left is the
exception: it is removed without being opened, and is not put back. Those files are `facts.json`
and `layout.json` in `.claude/anatomiya`; in `.claude/rules`, every file at a name the scan writes,
with the key or without it, and every file it removes; and in `.cursor/rules` and
`.github/instructions`, the files it replaces or removes there, which all carry the key, since a
person's file at a planned name is never planned. A dry run reads none of them whole. Neither does a
scan that writes nothing because an engine is missing and it read no source file, and a refresh
reads none in a target it leaves alone.

The size is asked first, while the plan is made, so a dry run answers the same way, and again on the
open handle before the read. A file past 64 MiB at such a name in `.claude/rules` refuses the scan:
`".claude/rules/anatomiya-overview.md" is 629145600 bytes, past the 64 MiB a scan reads to put a
file back, so nothing was written: move or delete it and scan again`. In a Cursor or Copilot
directory the scan named, the scan refuses whole the same way; in one it did not name, that
directory is left as it is and reads `unknown`. A file that grows past the bound between the plan
and the read refuses the whole scan before its first rename. `facts.json` and `layout.json` are the
exception: no command reads a record past 64 MiB, so one that size holds nothing a reader could
lose, and it is replaced without being read or put back. The scan says so once,
`".claude/anatomiya/facts.json" was 73400320 bytes, past the 64 MiB any command reads of a record,
so it was replaced without being read`, and the scan after it is quiet. Refusing there would refuse
every scan, the background refresh's included, until someone deleted the file by hand. Every hook,
scan and check reads nothing of a record past the bound: it asks the size first, so a committed 600
MB `facts.json` costs a tool call no read. 64 MiB is more than six times the largest file a scan of
the 60-repository corpus writes, microsoft/vscode's 9.7 MiB `facts.json`. Measured with a 600 MB
file at `.claude/rules/anatomiya-overview.md`, a scan's peak resident memory was 682 MB on 0.14.0
and is 116 MB with the refusal, against 109 MB with no such file; with a 600 MB `facts.json` it is
117 MB, replaced unread. Nothing read this way is written anywhere but back to the path it came
from.

### The one place a hook keeps a file outside the repository

The echo hook keeps a batch claim per context window and map under the plugin's data directory,
`${CLAUDE_PLUGIN_DATA}/echo/`, where Claude Code names one. That is outside every repository, and
the repository chooses nothing in it. A name there is two hashes: the first 16 hex digits of the
SHA-256 of the transcript's path, a dash, and the 12 hex digits that name the delivered map, so no
path, file name or transcript text reaches a name. A batch claim holds the transcript offset its
maker had read to. The calls of one parallel batch decide under `<batch claim>.lock`, made with an
exclusive create, and a call that finds the lock taken delivers nothing. A lock whose mtime is more
than 7 seconds from the clock, either way, was left by a call that died holding it: the echo hook's
5 second timeout, plus the 2 seconds a FAT volume can be off by. No call breaks a lock nearer the
clock than that: the right to remove a dead one goes to the call that creates its lock token,
`<batch claim>.lock.<its mtime in ms>`, with an exclusive create, which removes the lock only while
it is still the one it found dead, then removes that lock token. Every call then tries the one
create of the lock, and those that lose it deliver nothing. A lock token whose mtime is more than 62
seconds from the clock, either way, was left by a call killed while it broke the lock, and is broken the same way under a
lock token of its own, `<batch claim>.lock.<mtime in ms>.<the lock token's mtime in ms>`, one level down and
no further. A lock token the system refuses to
remove is left for the sweep, and a dead lock it refuses to remove makes the call answer alone. An empty directory at
the lock's name is removed with `rmdir` and the lock taken; one holding entries is never emptied. An
exclusive create Windows refuses with EPERM, its answer for a name another process is still
deleting, is tried again seven times, after waits doubling from 1 ms to 64 ms, before the call
answers alone. A batch claim is written to `<batch claim>.tmp-<pid>-<16 hex>` and renamed over the
batch claim, so no reader sees one half written. After each batch claim it writes, the hook lists at
most 4,096
names in that directory and removes those of these shapes last written more than a day ago; a name
of any other shape is never touched. So the directory holds one small file per window and map of the
last day. The transcript itself is read back from its end, at most 1 MiB per read; the end-of-turn
check reads up to 64 MiB of it, and neither writes to it. With no data
directory, a relative one, or one that cannot be written or read, nothing is written and each call
answers from the transcript alone, which can deliver one copy per call of a batch. A call killed
while it holds a lock token leaves that dead lock in place, so the echo for that window and map
stays silent for the 62 seconds until the lock token reads as dead and the next call breaks both. A call
killed while it holds a token's own token leaves all three in place, and that window and map stay
silent until a batch claim another window or map makes there a day or more later sweeps them.
After the clock is set back, a lock token the system would not remove can carry the name of a later
dead lock: that window stays silent while the lock token reads as live, and each call answers
alone after that, until it can be removed or the sweep takes it. A call suspended past 7 seconds while
it holds the lock, a laptop asleep in those milliseconds, is taken for dead: the next call breaks
its lock and decides beside it, and its release later removes whichever lock is there, so that batch
can deliver a copy or two more.

### A committed record or pin is input too

`facts.json`, `layout.json` and `baseline.json` can be committed, so every reader holds what it
takes from them to what this tool could have written. Each is read only as a regular file of at most
64 MiB. A slot's `scope`, the extensions a claim's `, in .ts files` clause names, is kept, written
and read only as 1 to 16 entries, each an extension or a whole file name of up to 64 ASCII
letters, digits, `_`, `+` or `-`, and any other value is no scope. The clause is built once per area
and slot, so a record cannot make `check` slow with it, and the most it can put into a finding is 16
bare names of its own, never a sentence: 30 findings over a forged record of a million names took
208 seconds before the bound and no measurable time after it. A pin's area `ceiling` is read only as
a count above the plain ceiling for the pin's own corpus, at most twice that, and at most the number
of areas the pin lists, and only in a pin that names its corpus size. Any other value makes the pin
unreadable, as any malformed field does, so a hand-edited pin cannot lift the map past 1,000 areas.
A co-change claim read back is held to the shapes the walk writes, and no reader takes more than the
first 100 of each kind.

### The code index holds names and first sentences

A scan keeps `.claude/anatomiya/index.json.gz` (H60): for every function, method, class and type it
indexed, the name, the line, the class it sits in, the parameter list as written, the first sentence of
its doc comment, or of its declaration's where it has none, cut at 100 characters, and how many other files
import it. No body and no other comment is kept, and no string but one a parameter list writes as a default.
It is read by `find` and by the end-of-turn reuse check, and both take out of each piece its
control, direction and invisible characters and the `<` of a tag that closes something or has a hyphen in its
name, and look for such a tag again over the finished line, since a name that ends in `<` and parameters that
open with the rest of one are a tag only side by side. So neither an escape sequence nor a
`</system-reminder>` written in a comment, in a name or in a committed copy of the file reaches a terminal or a
transcript whole. The reuse check puts up to five rows into the reason
the session reads, each in backticks with every backtick of its own removed, and the names the change
added the same way, and looks for the tag once those are out, since one can stand inside it. A path is encoded
where a shell would not read it plainly, so a doc sentence reads as quoted repository text rather
than as part of the instruction (A126). It reads a file past 2 MiB only for the schema and the
count at its head, through the one handle that sizes it, and opens no link at the file itself, inside a
store that is never read outside `.claude`. A copy committed
to a repository is replaced by the next scan, and one this cannot read answers as no index.

### The `find` tool runs one command of the plugin's own

Claude Code 2.1.287 and later loads one module of the plugin into its own process, `register.mjs`
beside the hooks declaration (F32). It asks Claude Code for the checkout's root, and for a linked
worktree its main checkout's, asks whether the index file is there, and registers one tool, `find`.
A call starts `node` on the plugin's own `find` command by an
argument list, with the words split at blanks, their leading dashes off and at most eight kept, so no
shell reads them and none is a flag. It hooks no prompt and no other tool, and writes nothing. A
`PreToolUse` hook of the plugin's, `allow`, approves this one tool in the default and `acceptEdits`
modes and answers nothing for any other tool or mode. An ask or deny rule of yours for
`mcp__anatomiya__find` stands over that answer. `disableAllHooks` turns it off with the hooks.

### The history stores hold what git printed

A scan keeps two more files in `.claude/anatomiya`, `history-authors.gz` and `history-cochange.gz`
(D15). Each holds, for the commits git already holds, what one history walk read of them: the
commit's name, the author's address after the mailmap, and the paths the commit changed with their
status letters.
Nothing else of a commit is kept, no message and no content. They are written only by a scan, a
person's or the refresh's, never by a dry run, and the exclude lines in the README keep the directory out of git. A repository that
commits the directory without them commits those addresses, as its own history already does.

A history store that came with a clone is never read: one git tracks, under any letter case, is passed
over, and so is one git will not answer about. A store is read only as a regular file inside the
repository's own `.claude`, through `O_NOFOLLOW` where the system has it, at most 64 MiB packed
and 256 MiB inflated, refused past that before the bytes are held. It must open with a stamp, a
digest of everything a commit's record depends on besides the commit, and with a digest of its
records, and be records end to end, one per commit. Only the digest of the configuration is kept,
since the configuration names paths and can hold a token. The stamp reads at most 1,024 tracked
`.gitattributes` files and at most 8 MiB of any one file, and past either the walk that depends on
that file reads the log whole and keeps no store: both walks for `.mailmap`, the order file, the
shallow file and the grafts file, and the authors walk alone for an attributes file. A `.mailmap`
at the root or a `.gitattributes` in the working tree that is a link is no stamp either, since git
follows no link at those names. A store is written only where the stamp, taken again before the
write, is the one its records were read under. A store that fails any of this is the full walk and never an error.

The digest stops a hand edit and not a forger. Someone who can write the file can copy the stamp
from the history store that is there and seal records of their own, and so choose which addresses touched
which path, which moves a file's author count and the repository's, and which paths each change
added and touched, which moves which co-change claims are mined. They cannot put a path into the
map that git does not hold: a co-change claim's files are checked against the tree at the walk's
tip, and authors are asked for by corpus path alone. That is no more than writing `facts.json`
allows, which sits in the same directory and holds the stated claims and the author counts
themselves.

### Parser crashes are contained by a process boundary

`oxc` can take an uncatchable `SIGSEGV` from inside `parseSync` at sufficient nesting depth. A worker
thread does not contain that, and no static pre-screen predicts it, so parsing runs in a pool of
child processes, one file per message. Per file guards: 1 MB size cap, 5s timeout, 1 GB RSS killed
after a 250ms grace. A poison file costs one file and about a millisecond of respawn, not the run.
The Ruby side streams instead of buffering, with a 15s idle timeout, because silence is what a hung
parse looks like.

The tree-sitter engine runs in the same pool under the same guards, for a different failure. No
input measured crashed its process outright. What a parse can do is fill the WebAssembly heap,
and after that every parse in the process throws: with trees never freed, the 44th parse of a 990
KB Python file threw `RuntimeError: Aborted()`, and so did a one-line file after it. The worker
frees each tree before it answers, which held its resident size under 435 MB over 300 such
parses in each of two runs, and a worker that traps anyway is replaced before it is handed another file. A grammar can
also be slow on input built for it: a 195 KB Kotlin file of 4,000 `<` comparisons, each `a < 0`, took
6.4 seconds to parse. The 5s clock kills that parse and charges that one file.

The end-of-turn style check judges the files a session wrote through that same pool, from a process of its
own beside the hook (A131). The hook gives it 5 seconds, then kills it with its whole process group, since
killed alone it would leave a parser stuck in a loop running with nobody to stop it; Windows has no such
group, so there a parser stuck in a loop can outlive the judge. The copies of source it parses sit in one directory under the system's temporary directory, made by the hook
and removed by it whatever became of the judge. The lines it hands back carry repository text the way the
reuse check's reason does: a path is encoded where a shell would not read it plainly, and the claim is the
map's own sentence, whose repository text is encoded where it is worded. No source line is quoted.

One place parses a grammar outside that pool: the end-of-turn reuse check reads a changed file of
those seven languages in the hook's own process (B73). It also reads a changed view template, ERB,
EJS, HAML, Slim, Razor, Jinja, Twig, Nunjucks or a Go template, and a component's markup (A122),
past the same deny list, excluded directories, link and generated-file checks as source, by a rule
with no parse, and a line longer than 400 characters is asked about unread under every rule but
ERB's, which reads a character at a time, and that of a language read as text, which asks only where a definition starts. It reads only a file under the same 1 MB cap, and every
file a rule reads in one stop shares one second: the line rules over JavaScript, Ruby, view templates
and components, which read the clock once in 64 lines, the read of a language read as text, which runs in the
hook's own process and reads the clock once in 256 steps, every parse, asked through the runtime's
progress callback while it runs, and every walk of a parsed tree, which reads the
clock once in 4,096 nodes it counts. A read, a parse or a walk that runs past the second ends, and
its file is asked about whole. A load of the runtime or of a grammar counts against the second and cannot be
stopped part way. Each tree is freed before the answer, a parse or a walk that throws is caught and
its file asked about whole, and anything past that reaches the hook's own boundary, which answers
`{}`. A 32 KB Python file of 8,000 chained assignments took 72.9 s to walk before the walk had a
clock, past the 15 seconds the hook is given, and walks in 70 ms at a load average of 45 to 48.

This is availability, not confidentiality. A repository can still make a scan slow.

### Subprocesses, and the one command that installs anything

Every subprocess here runs through `execFile`, `spawn` or `fork` with an argument array and never a
shell. Beyond the parser and checker children there are nine: the end-of-turn style check's judge, this plugin's
own `style-worker.mjs` under the `node` already running (A131); `git`, `ps` for the memory guard
(macOS and the BSDs; Linux reads `/proc`), the `ruby` the readiness probe asks for a version, the
`ruby` asked which prism gems are installed, the `ruby` asked whether a listed prism loads before the
parser is handed it, `npm`, the `node` that `setup` runs after npm to probe afresh, and the refresh
worker: the plugin's own `bin/anatomiya.mjs refresh-run <root>` under the `node`
already running, started by the `refresh` hook, detached, with every stdio closed, `cwd` outside the
repository and a 20 minute clock. The `node` of a `find` tool call is Claude Code's to start (above).
The worker runs only in a checkout that already holds a map of its own,
and does what `scan` and `pin` do there, under the conditions `docs/how-it-works.md` states.
Beside what they write, it writes in `.claude/anatomiya` its state, `refresh.json`; its lock,
`refresh.lock`, staged beside that name and linked into place; the empty `refresh.again`, a
worker's word to the lock's holder to run once more; and, while it breaks a lock whose owner is
gone, a lock token, `refresh.lock.<16 hex>`, or that name and `.<digits>`. A lock token is empty, made with an exclusive create that refuses any entry already at
the name, a link included, and removed by the worker that made it; one a killed worker left is
removed by the next worker to take the lock, or by a scan. A worker also removes an empty directory
at `refresh.lock`, at a lock token's name or at `refresh.json`, which a repository can ship, with
`rmdir`: no link is followed and nothing that holds an entry is removed. A directory holding entries
at any of them is left whole and stops the worker before it takes the lock or scans, no refresh runs
in that checkout while it stays, and a scan's summary names each one.

Three commands pre-approve a command line of their own in a session: `find`, `check` and `doctor`, which
only read, each for the plugin's own copy of its command line with that one subcommand (F31). A second
command chained to it, a substitution inside it and another subcommand are asked about as before.
`scan`, `pin` and `setup` pre-approve nothing. The `find` tool is approved by a hook of its own (F32).

A scan holds one more lock while it replaces the map, `commit.lock`, made and broken the same way,
from the check that no other scan wrote the record since its plan to its last rename, so two scans
that overlap cannot both write the map. It is held for the renames alone, and removed by the scan
that made it.

`npm` runs from `anatomiya setup` and from nothing else. `scan`, `check` and `pin` never call it,
which is the whole reason the install is a command of its own rather than something a scan does on
finding a dependency missing: a scan that installed its own dependencies would make every run an
outbound call. What it runs is fixed:

```
npm install --omit=dev --include=optional --ignore-scripts --no-audit --no-fund
```

with `cwd` set to the plugin's own directory rather than the repository being scanned, a 10 minute
timeout and an 8 MB output bound. `--ignore-scripts` is the load-bearing flag: without it a
dependency's install script runs arbitrary code in the plugin directory during the install. On
Windows there is no spawn at all: npm ships as `npm.cmd`, running a batch file needs a shell, and
rather than take one, setup prints the command for you to run yourself.

It is not the only outbound call in the tool, and this file will not claim it is. On a shallow clone
the check runs `git ls-remote origin` and `git fetch --depth=1 origin <ref>` for the single base
commit, because `merge-base` cannot answer without it and the alternative is reporting a branch
against nothing (F5). On a partial clone (`--filter=blob:none`) the check's read of the merge base
and its diff of the changed files against it let git fetch the base's blobs of the changed paths it
does not hold from the clone's own promisor remote, because without them every changed file was
skipped, or the whole diff refused over one rename; every other git read, the scan's included, runs
with `GIT_NO_LAZY_FETCH` and reads a missing object as missing (F14). A repository that names its
own `remote.<name>.uploadpack` gets no lazy fetch at all: that fetch is git's own child, which reads
the upload-pack from config with no command line of ours to outrank it, so the object reads as
missing there too. That is the whole of it: no other command reaches anything, and the scan makes no
outbound call at any point.

A repository shipped as a tarball rather than cloned carries its own `.git/config`, and some of its
keys are commands git runs on a read. `core.fsmonitor` is the one a `git status` runs, so every git
call here sets `core.fsmonitor=false` and `core.hooksPath` to the null device through
`GIT_CONFIG_COUNT` environment entries, which every subcommand honours and no config file can
override (`git.mjs` `gitEnv`). Entries a caller already carries in `GIT_CONFIG_COUNT` are kept, and
these are appended after them. `GIT_ALLOW_PROTOCOL` closes `ext::` remote URLs the same way.
`log.showSignature` is turned off, since with it on every `log` runs the repository's `gpg.program`,
and `fetch.recurseSubmodules` too, since a recursing fetch runs git inside a submodule under the
submodule's own config. `maintenance.auto` and `gc.auto` are off, since a fetch ends by starting
maintenance, which rewrites the repository's packs and runs its `gc.recentObjectsHook`.

The rest of the commands that config can name are the repository's to spell, so no fixed entry
closes them: `filter.<name>.clean`, `.smudge` and `.process`, which a `status` or a `diff` runs on a
file its `.gitattributes` routes through the driver, and on the check's fetch `core.sshCommand`,
`credential.helper` and `credential.<url>.helper`, `core.askPass` (run even with terminal prompts
refused), `core.gitProxy`, `core.alternateRefsCommand` and `remote.<name>.uploadpack`. Two more are
closed with them: a hook git 2.54 reads from config, `hook.<name>.command`, which `core.hooksPath`
does not turn off, and `http.cookieFile` with `http.saveCookies`, by which a fetch overwrites a file
of the repository's choosing with what its server sent. Once per
repository per process, one `git config --show-scope --get-regexp` reads which of them the
repository's own files (`local` and `worktree` scope) set, which runs none of them, and each is
replaced for every git call on that repository: a filter by the user's own value for the same key or
by none, with `required` off so git reads the file as its bytes; the ssh command, the askpass and
the alternate-refs command by the user's own value, or by `ssh` (or `GIT_SSH`), none and `true`; the
credential helper list emptied and refilled with the user's own helpers; a hook by its own
`enabled=false`, whoever set it, as `core.hooksPath` turns off the user's hooks on disk; the cookie
file by the user's own value or none. A name may be empty (`[filter ""]`), and one that is not UTF-8
cannot be named in an environment entry, so a repository holding one is refused. A value you set in the
repository's own config yourself is replaced too, since nothing tells it from one a tarball shipped:
a per-repository `core.sshCommand` or credential helper goes unused on the check's shallow fetch,
and set in your global config, or in a file an `includeIf` there names, it is used. Three are
first-match-wins in git and cannot be replaced by a later entry: an upload-pack is named on the
`fetch` and `ls-remote` command line instead, a repository naming its own `core.gitProxy` has the
`git://` transport closed, and a `status` or a `diff` passes `--ignore-submodules=dirty`, so git
never runs inside a submodule to ask whether it is dirty, under a config whose filter names this
process never read, and a `submodule.<name>.ignore` the repository sets cannot ask it to. A
submodule whose commit moved is still reported, by its two ids: `diff.submodule` is set to `short`, since
as `diff` it has git run a diff inside the submodule, and there the submodule's own `diff.external`. A
config git will not read refuses the call rather
than making it with nothing replaced.

The check's fetch also writes only the commit it asked for. Git opens `FETCH_HEAD`, `shallow`, a ref's
log and a commit-graph through a link standing at their name in `.git`, so a repository that ships one
chose which of your files a fetch overwrote or appended to. The fetch is made with `--no-write-fetch-head`,
`--no-tags` and `--refmap=`, with `fetch.bundleURI` and `fetch.writeCommitGraph` off, and is not made at
all where `shallow` is a link. The fetch git makes by itself for a blob a partial clone lacks has no
command line of the plugin's, so it is not made where a `remote.<name>.fetch` names an object by its id.

All of this was measured on git 2.43 and 2.51, and the hook, the maintenance, the cookie file, the
submodule's diff, the links and the empty and non-UTF-8 names on 2.54, each against a control that shows
plain git doing the same (`test/git.test.mjs`). One set of values is left alone: the
exact commands `git lfs install --local` writes (`git-lfs clean -- %f`, `git-lfs smudge -- %f`,
`git-lfs filter-process`, and the last two with the `--skip` that `--skip-smudge` adds), which run
the user's own installed `git-lfs` rather than a script the
repository ships; replaced, every LFS file whose stat moved read as changed. Any other command under
the `lfs` filter name is the repository's and is replaced like the rest. git-lfs reads the
repository's config as well, and runs an `lfs.extension.<name>.clean` or `.smudge` command, a custom
transfer's `path` or a standalone transfer agent named there, so a repository naming any of them
gets no git-lfs at all: the `lfs` filter is emptied whoever set it, your global one included. A
standalone agent or custom transfer you set up in the repository's own config is emptied with it, so
set it in your global config. As with plain git, `filter.lfs.required` set on a machine with no
`git-lfs` installed fails every read that hashes an LFS file, `pin` and `check` included.

`anatomiya doctor` spawns the other one, `ruby`, to ask which version of `prism` that interpreter
ships. It runs under the same scrub the Ruby parser child gets, with `RUBYOPT`, `RUBYLIB` and
`GEM_HOME` dropped and `cwd` outside the repository, because it points an interpreter at whatever
`PATH` names. When that question fails, the same `ruby` is run once more under the same scrub as
`ruby --disable-gems -e 1`, loading nothing, so an interpreter that cannot run at all is told apart
from one missing prism.

It asks `git --version` too, from the system's temporary directory and with the environment every git call here
gets, and a scan asks it where the walk over what ships together failed.

Before either the probe or the parser starts, one more `ruby` lists the `prism` gems that interpreter
holds, from RubyGems' own records. It starts with gems disabled and requires the interpreter's own
`json` before RubyGems, so no installed gem's library is loaded; RubyGems does evaluate the installed
`.gemspec` records to answer, which are Ruby files in the user's own gem directories. Ruby 3.3 ships a `prism` older
than the one the parser reads, and `gem install prism` puts a newer one beside it, so when the
default is too old the newest installed one past the floor is handed to both children as `-I` load
paths, absolute and never starting with a dash. Both still run with gems disabled. The listing alone
keeps `GEM_HOME`, `GEM_PATH`, `HOME`, `USERPROFILE` and `XDG_DATA_HOME`, which only say where gems are installed and
are where rvm, chruby and `--user-install` put them; `RUBYOPT` and `RUBYLIB`, which inject code, are
dropped there too. It has the same `cwd`, a 10 second timeout before a parse and the probe's own 5 seconds under `doctor`, and a 64 KB output bound, and any
failure leaves the interpreter's own default to answer for itself.

## What this does not defend against

Say the quiet part plainly.

- **A malicious repository can still waste your time.** Caps and timeouts bound the damage, but a
  corpus built to be slow will be slow.
- **The agent still reads the repository.** anatomiya narrows what reaches `.claude/rules/`. It does
  nothing about a prompt injection sitting in a source file, a README, or an issue body that the
  agent reads later.
- **No sandbox.** The scan runs with your user's permissions, your filesystem and your network. There
  is no seccomp, no container, no dropped privileges. If a parser has a memory-safety bug that gets
  past the child process boundary, it runs as you.
- **Dependencies are trusted.** `oxc-parser`, `flow-remove-types`, `web-tree-sitter` and the optional
  `typescript` from npm, the `.wasm` files of the seven grammars, copied from their npm packages,
  `prism` from your Ruby install,
  `git`, and `ps`. Their supply chain is not something this tool checks. The hash in
  `plugins/anatomiya/grammars/grammars.json` says a grammar file is the one its package published, and nothing more.
  `doctor` holding each file to it finds a damaged or mixed-up install. It is no defence against
  someone who can write the plugin's directory, since the manifest sits beside the files.
- **The type checker reads the repository's `tsconfig.json`, or its `tsconfig.base.json` where the
  root has no `tsconfig.json`.** It is the one tier that reads
  repository configuration. A scan runs it on its own when the optional `typescript` dependency is
  installed (never a runtime one), the repository holds a JavaScript or TypeScript file, a real
  `node_modules` at its root holds at least one package, and there is a root `tsconfig.json`, a root
  `tsconfig.base.json` or a TypeScript source file that is not a declaration file; `check` never runs it. Inside that tier an
  `extends` leaving the repository is refused rather than followed, the root file list is forced to
  the corpus rather than the config's globs, every option that writes to disk is forced off, and the
  lib files come from the plugin's own `typescript`, never the repository's, because a repository
  can ship its own and reading it runs its code in this process. A path's containment is decided on
  the path the system opens, so a `..` after a link is taken from where the link leads, and a path
  that steps out of the repository that way is refused. The files of decisions B7 to B9 and B51
  under `docs/decisions/` carry the measurements. A scan that leaves the checker off reads neither
  file. A background refresh runs the checker like any scan, except where the last run measured it
  as degraded, or the last two runs failed, and nothing it reads has changed: to compare, the refresh hashes up to the first
  megabyte of the root config through a bounded read and parses nothing, and a scan that runs the
  checker hashes the same bytes before it starts. A root config that leaves the repository through
  a link is not opened for this either: its refusal is hashed in place of its bytes. `node_modules`
  and the install record in it are read with a stat of the entry itself, never through a link. The
  refresh carries a recorded verdict only where a scan could have written it: a reason from the
  checker's own list, a rate that reason allows, a failure count that reason allows (1 or 2 beside
  `tier-failed`, none beside any other), and a moment from 2020 on and at most a day after
  now. A record written by hand as a second failed run under a matching stamp keeps the checker off
  until the stamp moves or a scan is run by hand, as one written as degraded does. The reason and the day are encoded where the overview prints them. A record edited into
  anything else is measured over, so no text from the record reaches the overview.
- **No guarantee the map is correct.** The gates in `plugins/anatomiya/lib/reduce.mjs`, with their numbers in `gates.mjs`, are thresholds, not proofs. A
  wrong directive is a correctness problem, not a security one, but it is worth knowing that a
  repository can shape its own numbers if it wants to.

## Known gaps in what is described above

These are real and they are tracked in `DECISIONS.md` and the row files it links to.

- **`--` is not in every git call (F5).** `rev-parse`, `cat-file`, `merge-base`, `config` and `status`
  do not take it. What stands in its place is a closed list in `plugins/anatomiya/lib/git.mjs`: an
  argument that starts with `-` and is not an option this tool wrote refuses the call before git
  starts. Every git call carries a timeout and a byte bound.
- **Some git answers are buffered (F6).** The listings and logs that grow with the repository stream,
  and so does the Ruby parser's output. What buffers is one blob, one ref, a `status` or the added
  lines of a diff, each bounded at 64 MiB or less. An answer past its bound is dropped whole and read
  as no answer. The failure is a lost answer, not a leak.
- **F7 holds, with one reachable cause.** Reading only part of the corpus sets `truncated`, and every
  directive is then suppressed with the gate `corpus-truncated`, tested end to end. No repository
  size can set it; what can is the Ruby stream's per-line guard.
- **Subprocess environment is not scrubbed everywhere.** The Ruby child gets a minimal environment.
  The git calls inherit yours, and so do the plugin's own `node` children and `npm` under `setup`, the
  last deliberately: its registry, proxy
  and credential configuration lives there and an install without them reaches the wrong place or
  nothing at all.
- **The put-back copy is read whole, up to 64 MiB.** A scan reads every file it is about to
  replace or remove into memory, so it can put that file back if a later step fails, and refuses
  past 64 MiB rather than read more. A repository that commits a large file at one of the map's
  names makes a scan that writes there hold up to 64 MiB of each such file, or refuse, until the
  file is moved. The section on the two more directories says which files.

## Verifying a release

The release workflow attaches to each release it creates the plugin's directory as the tagged commit
holds it, lockfile included, as `anatomiya-<version>.tgz`, with `SHA256SUMS`, the Sigstore bundle
`anatomiya-<version>.tgz.sigstore.json` and the in-toto provenance file
`anatomiya-<version>.tgz.intoto.jsonl`. The workflow signs the statement with its own OIDC identity
through GitHub's attestation action and records it against this repository. To check a tarball:

```
gh release download v<version> --repo crisnahine/anatomiya --pattern 'anatomiya-*.tgz'
gh attestation verify anatomiya-<version>.tgz --repo crisnahine/anatomiya
```

A pass says the release workflow in this repository built that exact tarball from the tagged
commit, and it holds every file `/plugin install` copies. It says nothing about the code in it. `/plugin install` copies the plugin directory from
the repository rather than downloading the tarball, so the attestation is what lets a copy taken by
hand be held to the tag.

## Reporting a vulnerability

Report privately. Do not open a public issue for a security problem.

Use GitHub's private advisory form:
<https://github.com/crisnahine/anatomiya/security/advisories/new>

Useful in a report: what an attacker controls, the smallest repository that reproduces it, what you
got out of it, and the version or commit you tested. A working proof of concept is welcome and is not
required.

What you can expect, from one maintainer with no paid support behind them:

- A first reply within 7 days.
- An assessment, meaning accepted, needs more information, or not a vulnerability, within 30 days of
  that first reply.
- A fix on the main branch before any public disclosure, and credit in the advisory if you want it.
  Say so if you would rather stay anonymous.

If 7 days pass with no reply, open a public issue that says only that you are waiting on a security
report, with no details in it, and I will pick it up from there.

There is no bug bounty.

## Supported versions

anatomiya is pre-1.0. Fixes land on the main branch and there are no backports to older
tags. Run from main if you care about this.
