---
description: Check this branch against what the repository already does, before anyone reviews it
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/anatomiya.mjs" check *)
---

Run the check and report what it found.

1. Run the checker. Use Bash, and use the plugin's own copy:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/bin/anatomiya.mjs" check .
   ```

   Add `--base <ref>` when the branch targets something other than the remote's default branch.
   Left alone it tries `origin/HEAD`, then `origin/main`, `origin/master`, `main`, `master`. A
   `--base` you named and that resolves to no commit is refused by name rather than fallen back
   from, because a whole-branch review at exit 0 reads as a clean one. So is one naming this
   branch's own tip, such as `HEAD~0` or the branch's own name: there is nothing to compare against.
   The tip's own commit id is still a base, so `--base <that sha>` checks only uncommitted work and
   its "0 changed files" means the branch's commits were not looked at. A name both a tag and a
   branch hold is refused; spell out `refs/heads/<name>` or `refs/tags/<name>`.

   Leave the format alone: `--format json` prints the same run as a record for a machine reader,
   and this report is read off the text.

2. Report what came back, in this order:
   - the base ref it resolved, and how many files this branch changed against it, deletions
     included (the header says how many it removed)
   - every MUST-FIX, then every FIX: path, line, and the claim the site broke. A co-change finding
     names the companion the branch did not touch: an edit to a named file, or a new file of a kind
   - the NIT count, listed one by one only if the user asks. A NIT on a slot the map left unstated
     prints that area's count line, which is a count and not a rule the site broke
   - every `note:` line it printed, and the capped-severity line above them: no map on disk, nothing
     compared because HEAD is the commit the base names (so the zeros are no clean bill, and `--base` with
     an earlier commit checks what is committed), no merge base, a shallow clone, files read from the working tree rather than from a commit,
     files it could not read or parse
   - any file in `.claude/rules/` this tool did not write, and any carrying our frontmatter that
     the map on disk does not name, since both reach the agent on every turn, and which of those the
     next scan removes, where the report says so

3. MUST-FIX means the baseline population held zero violations of that claim, so this branch is the
   first. Nothing is blocked by it: fix the site, or say which exception it falls under. For a
   co-change finding, MUST-FIX means every one of the last changes that added that kind of file
   also made the companion change: make that edit or add that file in this branch, or say why this
   file does not need it. Severity
   caps at FIX whenever the map is stale, the predicate is partial, or there was no merge base, so a
   run with no MUST-FIX under a cap is a weaker signal rather than a clean bill. A repository with
   no baseline pinned caps every finding at FIX for the same reason: there is no accepted population
   that says this site is the first of its kind. One finding is also capped when its area file did
   not deliver the claim in full: the block was dropped for room, or the area's globs do not reach
   the file. A co-change finding is also capped when the map's history ran from a base branch or
   HEAD rather than a pin, when no one area file carries the claim, or when the branch touches more
   than 40 files. Each finding's reason line says which cap applied.

4. **Do not open the generated files with the Read tool, or with a bare `cat` or `head`.** Claude Code
   counts each as a read of that file, and one it has read it no longer loads by itself, which turns the
   map off for the session that is using it. To show one, pipe it: `cat <file> | head -400`.

5. Report what the check found as it found it: do not leave a finding out, and do not change a site
   to get past a rule; fix it or say why you left it. If a finding is wrong about the code, a predicate
   that misread a construct or a claim the map should not have stated, say so and ask the user whether
   to file it at github.com/crisnahine/anatomiya/issues with the finding's reason line and the site.

6. If the map is stale, report the reason alongside the findings. Staleness caps severity, it does
   not stop the run, so the findings still stand as FIX. Do not suggest re-pinning the baseline: the
   moment a branch is under review is the moment a re-pin launders it, and that call is a human's to
   make unprompted.

Findings never set the exit code. A non-zero exit means the check could not run: show its output and
stop, and do not guess at what it found. A line that opens `git could not be asked` means git never
answered a question the check put to it. Run the check again, and where it says the same, the text
after the colon is git's own reason.

If it says a parser engine is not installed, run the readiness probe:

```
node "${CLAUDE_PLUGIN_ROOT}/bin/anatomiya.mjs" doctor
```

For a node-hosted engine (`oxc`, or `tree-sitter` reported absent), tell the user to type
`/anatomiya:setup`, which only they can start: it runs npm in the plugin's own directory, and is the only
command here that installs anything. Any other engine carries its own remedy on its doctor line, and npm
cannot install an interpreter. A grammar file that did not load is the plugin's own file, so its
remedy is to reinstall the plugin and setup does not help. Then run the check again.

### Type-checked claims

The check never runs the type checker: it is whole-program, so answering a branch with it would
mean building the whole corpus at two revisions, which is a scan's cost. Type-checked claims are
measured by `anatomiya scan` and printed on the map.

If the map holds one, the report says so on its own line. A report with no findings does not mean
that claim was clean on this branch, because it was not asked.
