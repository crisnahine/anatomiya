---
description: Scan this repository and write down what each directory already does
---

Run the scan and report what it found.

Each scan also writes the code index that `/anatomiya:find` and the end-of-turn reuse check read:
every function, method, class and type the scan read, with its line, its doc sentence and how many
files import it. After the first scan in a checkout the map and the index keep themselves current: a
background refresh rescans at the start of each session and whenever HEAD moves. Run this when the user asks for it, or to see the report.

1. Run the scanner. Use Bash, and use the plugin's own copy:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/bin/anatomiya.mjs" scan .
   ```

   Add `--dry-run` if the user wants to see what would change before anything is written. Nothing
   is written under that flag, so the map on disk is still the previous one.

   If the user asks for the map in Cursor or GitHub Copilot as well, name them once:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/bin/anatomiya.mjs" scan . --targets cursor,copilot
   ```

   The same map is then also written under `.cursor/rules/` and `.github/instructions/`, and every
   later scan keeps writing a target that is on, which it is while its `anatomiya-overview` file
   is there, so do not pass the flag again. `--targets` names the whole set: `--targets cursor`
   leaves Copilot out, and `--targets claude` turns both off and removes the files this tool wrote
   there. Pass it only when the user asks for a target to be added or dropped. If the scan refuses
   over a file or a link in one of those directories, show the sentence and stop: it wrote nothing
   anywhere. The same holds for a file past 64 MiB at a name the map writes or removes in
   `.claude/rules` or in a directory the scan named: the scan will not read it whole to put it
   back, so it refuses until the file is moved or deleted.

2. Report what came back, in this order:
   - how many files and areas, and how long it took
   - how many claims were stated, and how many printed as counts only
   - how much of the layout printed: the root directories that got a line versus the ones that
     folded away, the test groups counted, and how many areas' roster lines state imports, reuse or
     calls elsewhere
   - which population the gates read: the baseline line names the pinned commit, or says no
     baseline is pinned. Unpinned means the claims are measured against the current working tree
     and no later check finding can exceed FIX
   - whether only part of the corpus was read. That line means every directive was suppressed, so
     the run is counts over an arbitrary subset, not a scan of the repository. No repository size
     causes it
   - what it could not cover: files in no area, files that crashed the parser, files that failed to
     parse, files over the per-file size cap, files that are not text, files in a directory nothing
     was counted in, which is every file where all are in languages that are not scored, and history
     git could not read, which fails the author
     gate on every claim
   - files this tool's grammar could not read, in Python, PHP, Go, Java, C#, Rust or Kotlin. The
     line says that is a syntax error or syntax the grammar does not cover, so do not tell the user
     those files are broken. And C# files read with one branch of each `#if`
   - a language it read no file of, with the reason and the remedy on the line after it. The rest
     of the map is still written, and the areas holding that language keep what the last scan that
     could read it wrote
   - a record past 64 MiB that it replaced without reading, which it says once
   - how many files it wrote, or would write, and how many area files it removed
   - one group of lines per other directory, where one is involved: how many files it wrote under
     `.cursor/rules` or `.github/instructions`, how many it removed there, that the directory is
     off now, how many areas have no file there because no pattern of theirs can be given to that
     tool, how many entries named `anatomiya-*` there it neither wrote nor removed, and a
     directory it could not read, with the reason and what to do about it
   - that `.claude/anatomiya/refresh.lock`, a lock token beside it or `refresh.json` is a directory
     holding entries, so no refresh of the map can run in this checkout while it stays. Relay each
     line, and leave the directory for the user to remove
   - that git shows the map as untracked, with what to add to which exclude file, and that a committed map
     is no longer refreshed. Relay the line whole: it is the user's choice, so add nothing to that file and commit
     nothing of the map unless they ask
   - every file in `.claude/rules/` this tool did not write, since those also reach the agent on
     every turn. The scanner names them one per line, and names separately any file carrying our
     frontmatter that no map lists, which it leaves alone rather than removing

   Report only the lines it printed. A line the scanner left out is zero, not a number to guess at.

3. **Do not open the generated files with the Read tool, or with a bare `cat` or `head`.** Claude Code
   counts each as a read of that file, and one it has read it no longer loads by itself, which turns the
   map off for the very session that just built it. To show one, pipe it: `cat <file> | head -400`.

4. Tell the user what reaches a session already running: it gets the new overview on its next
   prompt or tool call. An area file it has already read keeps its old counts until the window is
   rebuilt: a new session, a compaction or `/clear` loads the whole map.

If the scanner exits non-zero, show its output and stop. Do not guess at what it found. A line that
opens `git could not be asked` means git never answered a question the scan put to it:
nothing was written. Run the scan again, and where it says the same, the text after the colon is
git's own reason.

If the reason line says an engine was stopped by its own clock before it answered, the install is
not the cause, so do not run setup. Say that the parser stalled on this machine and that a scan on a
quieter machine, or with whatever blocked its startup removed, is the next move.

If it says a parser engine is not installed, run the readiness probe:

```
node "${CLAUDE_PLUGIN_ROOT}/bin/anatomiya.mjs" doctor
```

For a node-hosted engine (`oxc`, or `tree-sitter` reported absent), tell the user to type
`/anatomiya:setup`, which only they can start: it runs npm in the plugin's own directory, and is the only
command here that installs anything. Any other engine carries its own remedy on its doctor line, and npm
cannot install an interpreter. A grammar file that did not load is the plugin's own file, so its
remedy is to reinstall the plugin and setup does not help. Then run the scan again.

### The type checker

The scan runs the TypeScript checker on its own when the optional `typescript` 5.x dependency is
installed, the repository's own dependencies are on disk inside it, and it has a root
`tsconfig.json`, a root `tsconfig.base.json` where there is none, or a TypeScript source file that
is not a declaration file. A `node_modules` linked
in from outside the repository is not read, so it counts as no dependencies, and a `jsconfig.json`
does not count as a config. Missing any of these, the scan leaves the checker off and records why in
`semantic.reason`; plain JavaScript reads `plain-javascript`. With it, a scan of typeorm, which reads
3,347 files, took 5.6 to 5.7 seconds against 1.3 without it, about 4.5 times, and it cannot be narrowed to
the files that changed. A scan you run always runs it. A background refresh does not where the
last run measured the checker as degraded and the plugin version, the root config, and the size and
modification time of `node_modules` and of the install record in it are unchanged: it carries that verdict, and an edit to a config the root config extends or references does not end a carried verdict. After a failed run (`semantic.reason` reads `tier-failed`) the next refresh runs the checker again, and carries the verdict from the second failed run in a row; `semantic.failures` holds the count. The record says so in `semantic.carried` with
`semantic.measuredAt`, and the overview adds the UTC day it was measured. A degraded checker's claims
are not counted either way, so the area files are the ones your scan wrote. An install starts no
refresh by itself: after one, the checker is measured by the next refresh a commit, a checkout or a
pull starts, or by a scan you run. On a pinned repository a type-checked claim is measured against its area's
pinned files, and stays closed in an area where a checked file changed since the pin. The share of
type lookups that resolved is taken over files in the areas the map describes, so a vendored bundle
outside them does not lower it.
