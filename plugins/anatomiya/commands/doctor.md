---
description: Say which version this is, whether git and each parser engine can run, and what to do about one that cannot
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/anatomiya.mjs" doctor)
---

Run the readiness probe and report what it said.

1. Run it. Use Bash, and use the plugin's own copy:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/bin/anatomiya.mjs" doctor
   ```

2. Report every line it printed, as it printed them. A line that is not `ok` carries what was wrong
   and what to do about it, and the remedy differs per engine: npm cannot install an interpreter,
   and installing Ruby does not install a node module. Report only the lines it printed. It takes no
   path. Its first lines are the plugin's version, Node and git, and those and its engine lines are about this
   installation. Run inside a repository, it also prints one
   line for each Cursor or Copilot target that is on there, `.cursor/rules: on, 5 files`, or
   `.cursor/rules: off at the next scan` where a killed scan was turning it off, which the next scan
   without `--targets` finishes, or `.cursor/rules: could not be read (<reason>)` for a target the
   record names whose overview or directory it cannot read, and a second where that directory holds
   other entries named `anatomiya-*` (`.cursor/rules holds 1 entry named anatomiya-* that a scan
   neither writes nor removes`), and a third for entries a killed scan was about to remove, which
   the next scan removes. It prints that third line for `.claude/rules` too, the only one about that
   directory. Run anywhere else it prints none. Inside a mapped repository it also prints how many
   definitions the code index holds, `code index: 14554 definitions, as of the last scan`, or
   `code index: none; the next scan or refresh writes one`. Above it stands a line that opens `map:` where
   something keeps the map from being refreshed: `git tracks it`, so somebody scans and commits, or the last
   background refresh failed, with when and why. In a clone that holds a target's files and no record
   yet, the count is of the files named as a scan names them that carry its key, so it can differ
   from what the first scan there prints, and it moves once, after that scan.

3. A first line reading `nothing is installed here: ...`, above the version, is one fault, not one per engine below it:
   Claude Code installs this plugin's dependencies on `/plugin install`, and that install did not
   run or did not finish. Tell the user to type `/anatomiya:setup`, which only they can start, and say
   nothing about the engine lines it explains.

4. Otherwise, if a node-hosted line says something is not installed, tell the
   user to type `/anatomiya:setup`, which runs npm in the plugin's own directory. For any other engine,
   report the remedy its line carries and stop there: installing an interpreter is the user's call.

5. The `tree-sitter` line is the engine that reads Python, PHP, Go, Java, C#, Rust and Kotlin, and
   it counts the grammar files that load and are the ones the plugin shipped, each held to the
   SHA-256 in `grammars.json` beside them: `tree-sitter 0.27.1 ok (grammars: 7 of 7)`. A line that
   names a file is not something setup fixes, whichever of the four it is: `grammars: 6 of 7,
   kotlin.wasm did not load`, `grammars: 6 of 7, kotlin.wasm is not the file this plugin shipped`,
   `grammars: 6 of 7, java.wasm is language version 14 and this runtime reads 15 through 16`,
   or `grammars: 0 of 7, grammars.json is missing or is not the file this plugin shipped`. The
   second is also what a grammar entry reads as when it is a link, a directory or anything else
   that is no regular file, or is over 32 MB: such an entry is never read. The grammars ship in the plugin's own directory and no package install writes one. Report the remedy
   the line carries, which is to reinstall the plugin, and do not send them to `/anatomiya:setup` for it.
   A scan still reads every other language meanwhile. The `lexical` line is the reader for the 274
   languages read as text. It ships inside the plugin, so it is always ready. `tree-sitter absent` is the package missing,
   and that one setup does install.

6. **Do not open the generated files with the Read tool, or with a bare `cat` or `head`.** Claude Code
   counts each as a read of that file, and one it has read it no longer loads by itself. To show one,
   pipe it: `cat <file> | head -400`.

The probe exits 0 whether or not everything is ready, unless Node is too old to load the plugin. What it
found is on the lines, so a zero exit is not a clean bill.

One line comes from here and not from the probe. The end-of-turn search for an existing function is an
option of this plugin, and Claude Code has written its value into this file, so there is nothing to look
up: `reuse_check` is `${user_config.reuse_check}`. If that value is `false`, add `reuse check: off, by the
reuse_check option; everything else is on`, and that `/config` turns it on again. If it is anything else,
say nothing of it.
