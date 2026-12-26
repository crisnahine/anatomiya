/** Where a linked git worktree came from, and where a checkout keeps its git files. */
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { readHead, readTail, realpathOrNull } from "./contained.mjs";

/** How much of a pointer file is read: the longest path a filesystem opens. */
const POINTER_MOST = 4096;

/** How much of the reflog is read for its last line: an entry is one line, its message a command and a commit's subject. */
const REFLOG_LAST = 64 * 1024;

/** The path a `.git` file points at, as spelled. Git reads the first line and nothing after it. */
const pointed = (head) => /^gitdir: (.+)/.exec(head.split("\n")[0])?.[1]?.trim() || null;

/** This checkout's own git directory, read off `.git` rather than asked of git. */
export function gitDirOf(root) {
  const marker = join(root, ".git");
  const entry = readHead(marker, POINTER_MOST);
  if (entry.kind === "other") return existsSync(join(marker, "HEAD")) ? marker : null;
  const named = entry.kind === "file" ? pointed(entry.head) : null;
  return named ? resolve(root, named) : null;
}

/** The repository's shared git directory: a linked worktree's names it in `commondir`. */
export function commonDirOf(gitdir) {
  const entry = readHead(join(gitdir, "commondir"), POINTER_MOST);
  const named = entry.kind === "file" ? entry.head.split("\n")[0].trim() : "";
  return named ? resolve(gitdir, named) : gitdir;
}

/**
 * The commit checked out here, by the last line of this checkout's own reflog, or null where it has none to read: a
 * repository created without one, the reftable backend, or a log whose every entry `gc` let expire.
 *
 * Read off the file rather than asked of git, for the reason `mainCheckoutOf` is. Every move of HEAD appends to this
 * one file, where the branch HEAD names may be a loose ref, a line of `packed-refs` or neither.
 */
export function checkedOutAt(root) {
  const gitdir = gitDirOf(root);
  const log = gitdir === null ? null : readTail(join(gitdir, "logs", "HEAD"), REFLOG_LAST);
  return /^[0-9a-f]{40,64} ([0-9a-f]{40,64}) /.exec(log?.trimEnd().split("\n").pop() ?? "")?.[1] ?? null;
}

/**
 * The main checkout of the linked worktree rooted here, or null for anything else.
 *
 * A worktree carries only what is tracked, so where `.claude/` is ignored every
 * worktree of a scanned checkout has no map, and the hooks fell silent in the
 * place a session branches off to do its work. Its main checkout is the same
 * repository with the same history, so its counts are the nearest ones there
 * are, and they are handed over under their own name rather than as this
 * checkout's.
 *
 * Read off the files `git worktree add` writes rather than asked of git, for
 * the reason the walk is: a subprocess per tool call. The registration has to
 * sit in the main repository's own `worktrees/` and point back at this marker,
 * so neither a copied `.git` file nor one shipped beside a forged registration
 * reaches another repository's record. A submodule's git directory has no
 * `commondir`, and a git directory not named `.git` (a bare repository, or one
 * moved out with `--separate-git-dir`) names no checkout, so all three keep the
 * boundary's silence. A `core.worktree` redirect is not read either, so the
 * checkout named is the one `git worktree list` prints.
 */
export function mainCheckoutOf(at) {
  const marker = join(at, ".git");
  const link = readHead(marker, POINTER_MOST);
  const gitdir = link.kind === "file" ? pointed(link.head) : null;
  if (!gitdir) return null;
  // Both files inside are read against the registration as it was spelled,
  // which is what git does: through a link, `../..` lands somewhere else.
  const own = resolve(at, gitdir);
  const common = readHead(join(own, "commondir"), POINTER_MOST);
  const back = readHead(join(own, "gitdir"), POINTER_MOST);
  if (common.kind !== "file" || back.kind !== "file") return null;
  const here = realpathOrNull(marker);
  if (here === null || realpathOrNull(resolve(own, back.head.trim())) !== here) return null;
  const commonDir = realpathOrNull(resolve(own, common.head.trim()));
  if (commonDir === null) return null;
  const registered = realpathOrNull(own);
  if (registered === null || dirname(registered) !== realpathOrNull(join(commonDir, "worktrees"))) return null;
  return basename(commonDir) === ".git" ? dirname(commonDir) : null;
}
