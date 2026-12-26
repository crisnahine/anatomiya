# Releasing

This marketplace holds one plugin. It carries its own version, its own changelog and its own tag,
and a change that puts a body under `## [Unreleased]` is a release.

| plugin | tag | manifests | changelog |
| --- | --- | --- | --- |
| `anatomiya` | `vx.y.z` | `plugins/anatomiya/.claude-plugin/plugin.json`, `plugins/anatomiya/package.json`, `package-lock.json`, `plugins/anatomiya/package-lock.json` | `CHANGELOG.md` |

The table lives in `scripts/release.mjs` and a test holds this copy of it to that one. The workflow
fires on the tag shape and refuses a tag whose manifests disagree with it or whose changelog has no
section of its own, naming which. Its test job runs `check:docs` and `npm run validate` before the
suite, so a tag on a commit whose documents or manifests fail is refused before anything is released.
Its release job then archives the plugin's directory out of git, lockfile included, and attaches the
archive, its SHA-256, the Sigstore bundle and an in-toto provenance file to the release it creates,
so a release carries what the tagged commit shipped and which run built it (G23).
What it cannot tell you is what to do about it, which is what the rest of this page is for.

`v0.1.9` was released by hand four seconds before its own workflow run started, so the run went red
on a release that already existed. Push the tag and let the workflow make the release.

## Before the version moves

- [ ] `npm test` passes locally.
- [ ] `npm run check:docs` passes. It is the mechanical half of this list: for every plugin, the
  version agreement across its manifests and a changelog section for the version it carries, plus an
  `## [Unreleased]` heading in each changelog and a link definition for it and for the version the
  manifests carry. For anatomiya it also reads the dimension counts in `README.md`, `docs/usage.md` and
  `docs/how-it-works.md`, the decision-row counts in `README.md`, `docs/why.md` and `CONTRIBUTING.md`, the runtime dependency set in `README.md` and `SECURITY.md`,
  the gate table, the command list, every command line that runs
  `plugins/anatomiya/bin/anatomiya.mjs` in `README.md`, `CONTRIBUTING.md`, the top-level `docs/*.md`
  files and the command files, parsed as the binary parses it, the severity table quoting every
  reason `check` prints, and every shipped key having an intake row. `RULES` in `scripts/check-docs.mjs`
  is the whole list, the caveat codes, the language, engine and grammar counts, the glossary's words and
  the paths a document names among them. Run it in a checkout: it asks
  git for the tracked files, and where git cannot list them, as in a `git archive` copy, it says so
  and exits 1 with that refusal counted as a claim, having checked only what needs no such list.
- [ ] `npm run validate` passes. Four checks, in the order `package.json` runs them: the manifests
      (`scripts/validate.mjs`), the shipped set (`scripts/shipped.mjs`), the plugin's own lockfile
      (`scripts/plugin-lock.mjs --check`), and the grammar files (`scripts/grammars.mjs --check`).
      The second reads `package.json` `files` through `npm pack --dry-run` and holds it
      against every file the hooks and command files actually reach. The third rebuilds
      `plugins/anatomiya/package-lock.json` from the marketplace's resolutions and refuses one that
      differs, since Claude Code installs a plugin's dependencies from the lockfile beside its
      manifest and a plugin with none installs nothing at all. `npm run lock:plugin` writes it. On
      Windows it says why it did not run and passes, the way the shipped-set check does and for the
      same reason: both spawn npm, which is a batch file there. The Linux job is where either one
      actually gates. The fourth holds each `.wasm` file under `plugins/anatomiya/grammars/` to the
      SHA-256 in `grammars.json` and to the installed package's file, and each grammar's version to
      the root lockfile's.
- [ ] `npm run coverage` passes its floors. It reads them off an lcov record rather than off the
  total, so the files in a scope are each held to one: an aggregate over a scope says nothing about
  one file inside it, whichever scope it is drawn around. A library file no test loads has no row in
  that record, so the gate lists `plugins/anatomiya/lib` and names such a file as under every floor;
  the four worker shells, which run only in forked children, are named as such.
- [ ] The line-ending pass is green: `node scripts/line-endings.mjs`. CI's two Windows legs are this
      pass, since a Windows runner checks out with `core.autocrlf=true`; the script is how to run it
      before pushing. It runs the suite as a Windows runner checks it out:
      clone the checkout with `git -c core.autocrlf=true clone`, copy `node_modules` into the clone,
      write a file holding `[core]` and `autocrlf = true`, and run every test file in the clone one
      at a time with `GIT_CONFIG_SYSTEM` pointing at that file, so every `git init` a test makes
      converts line endings too. `git ls-files --eol` there lists the tracked text as `w/crlf` and
      the seven grammars and the two PNG images as `w/-text`. It catches a test that reads a tracked file as text and
      compares bytes, offsets or a multi-line match. Why the clone stands in for the runner, and
      what Windows does with a held file, a process id and a name in another case, is read from the
      owners' pages and source in `docs/research/what-windows-does-with-a-name-a-lock-and-a-pid.md`.
- [ ] CI is green on the branch. Check it, do not assume: a suite that passes here can fail there
      over `init.defaultBranch`, path separators, or 8.3 short names, and all three have.
- [ ] Where the corpus holds private repositories,
      `node scripts/private-names.mjs <corpusDir> <private>... --accept <list>` exits 0. It names every
      name, copied line and path this repository shares with them and with no public repository, and
      the files that carry each. Rename what it finds, or add a name judged ordinary to the list, which
      lives beside the corpus and never in this repository: the script refuses one inside it (G16). It
      reads the working tree and refuses a shallow clone, so run it in a full clone whose working tree
      holds what will be committed.
- [ ] The corpus run reports no findings, for a change that touches counting. Give it
      `--frozen <sha>` and it runs the binary built at that commit (`scripts/frozen-build.mjs`), so the
      checkout may change while it runs and a rerun names the build by its commit. Without the flag it
      shells out to the binary in the working tree per repository, so a file edited mid-run puts two
      builds in one report and the failures it invents cannot be reproduced: leave the checkout alone.
      `scripts/ab.mjs` and `scripts/ab-scenario.mjs` take the same flag, and the scenario result records
      the frozen version in place of the working tree's.
- [ ] For a change to the co-change walk or its gates, `node scripts/measure-cochange.mjs` over the
      44 repositories `docs/measurements/2026-10-11-cochange.md` names gives the numbers the documents
      cite, and they still match.
- [ ] For a change to `find`'s ranking or to the index rows it reads, `node scripts/find-replay.mjs`
      over indexes of atuin, gitea, mastodon and eslint scanned at the commits their A/B scenarios name, and django at the one H60 names,
      gives a score no lower than H60 records, and `--sweep` finds no weight set scoring higher.
- [ ] A real session runs the plugin from the checkout: `claude -p "<a task that adds a file>"
      --plugin-dir plugins/anatomiya --setting-sources project,local` in a corpus copy, and its
      transcript under `~/.claude/projects/` holds the map's one delivery, the area file for a file it
      read and the notice before it wrote a new producer. 0.15.0's run found rubocop's `lib/rubocop.rb`
      claims stale after 4,403 tests and both corpora had passed.

## The version

Move only the manifests of the plugin you are releasing. The marketplace has no version of its own.

- [ ] The manifests in the table above. `package-lock.json` carries the plugin's version under its own
      workspace path (`npm install --package-lock-only` writes it), and that entry is the one read:
      the two at the top of the lockfile are the marketplace root's and decide nothing here.
- [ ] For anatomiya, `npm run lock:plugin` after the version moves. The plugin's own lockfile carries
      that version twice, and `npm run validate` refuses a stale one, so this is caught rather than
      shipped; running it here saves the round trip.
- [ ] That plugin's changelog: rename `## [Unreleased]` to `## [x.y.z] - YYYY-MM-DD`, **and put an
      empty `## [Unreleased]` back above it**. `check:docs` reads that heading and fails without it.
- [ ] The link refs at the bottom of that changelog: keep `[Unreleased]` and retarget it to
      `.../compare/<this tag>...HEAD`, then add `[x.y.z]: .../compare/<previous tag>...<this tag>`
      under it. `check:docs` refuses a changelog missing either one.
- [ ] A summary paragraph under the new heading. The release body is that section, unedited.
- [ ] `node scripts/release.mjs <tag>` answers with the plugin, the version and a line count. That is
      the same call the workflow makes, so a tag it accepts here is a tag that will release.

## Prose the code has outgrown

`check:docs` catches the counted numbers. It does not read English, so these are by hand:

- [ ] `README.md`, `docs/usage.md` and `docs/how-it-works.md` describe every flag the CLI now takes, and none it does
      not. A flag documented and then refused is worse than one never mentioned.
- [ ] `commands/*.md` match the CLI. The agent reads these, not `--help`.
- [ ] `SECURITY.md` names the current dependency set and says nothing about a tier that now ships.
- [ ] `DECISIONS.md` has no `todo` row that this release actually closed, and every `**done**` note
      in a row's file under `docs/decisions/` names the symbols that exist today.
- [ ] Merge to `main` and pull it.
- [ ] `main`'s own CI on the merge commit is green. The tree the pull request tested can still fail
      there: 0.15.0's merge commit failed a memory test the pull request had passed twice.
- [ ] `git tag -a <tag> -m "<version>"` then `git push origin <tag>`, with the tag from the table.
      The tag is what releases; a merge alone does not, and a release made by hand turns the run red.
- [ ] The release workflow went green.
- [ ] `gh release view <tag>` shows a published, non-draft release with the changelog section as its
      body and the plugin name in its title.
- [ ] The release carries `<plugin>-<version>.tgz`, `SHA256SUMS`, `<plugin>-<version>.tgz.sigstore.json`
      and `<plugin>-<version>.tgz.intoto.jsonl`, and after
      `gh release download <tag> --repo crisnahine/anatomiya --pattern '*.tgz'`,
      `gh attestation verify <the tarball> --repo crisnahine/anatomiya` passes.
- [ ] Close the issues the release closed. A comma list of `Closes #1, #2` only closes the first;
      GitHub needs the keyword per issue.

## When a job is added

Branch protection lists the CI contexts a pull request has to clear, by name. A new job produces a
new context, and until it is added to that list it runs without being able to block a merge. Adding
one is a repository setting, not a file in here.

The two supply-chain jobs in `.github/workflows/supply-chain.yml` are a deliberate split.
`dependency review` is required: it compares against the base, so it fails only on what the pull
request adds. `audit the installed tree` stays advisory: it audits the whole tree, so a new upstream
advisory against a dependency already here would fail every pull request after it, including ones
that touch no dependency. It still runs on every push to `main` and weekly, which is where a red
audit gets seen. `openssf scorecard` never runs on a pull request, so it has no context to require.

`.github/workflows/pages.yml` is not required either. On a pull request its `build the site` job runs
only where the pull request touches the site, so requiring it would leave every other pull request
waiting on a check that never starts, and `deploy` runs from `main` alone.
