/**
 * What this session changed in one checkout: the files its own calls wrote,
 * the lines each gained over the commit the turn began on, and where that
 * commit holds the version before (A91).
 *
 * Every question the end of a turn asks reads this one change, read once: the
 * search for an existing function (`reuse.mjs`) and the claims the new lines
 * break (`style.mjs`).
 */
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { gainedByFile, pendingPaths } from "./changeset.mjs";
import { corpusDrop, isCorpusPath } from "./corpus.mjs";
import { ask, operationUnfinished, unaskedAs, Unasked } from "./git.mjs";
import { isPathTaken } from "./hook.mjs";
import { MAX_FILE_BYTES } from "./limits.mjs";
import { byCode } from "./paths.mjs";
import { readHead, readTail, realpathOf } from "./contained.mjs";
import { templateOf } from "./templates.mjs";
import { sessionStartIn } from "./transcript.mjs";

/** How long one stop's git reads may take together, inside the timeout the hook declares. */
export const STOP_GIT_MS = 10_000;

// What is left of the stop's git time; a read is asked only while some is, since a timeout of 0 is none.
const leftOf = (gitBy) => Math.ceil(gitBy - performance.now());

// This session's own asks sit at the end of its transcript, and its first
// entry at the start.
export const TRANSCRIPT_MOST = 64 * 1024 * 1024;
const TRANSCRIPT_HEAD = 64 * 1024;

// A turn's commits are the last lines of the reflog, and one kept for years
// runs to megabytes.
const REFLOG_TAIL = 256 * 1024;

// `<old> <new> <name> <email> <seconds> <zone>\t<message>`.
const REFLOG_ENTRY = /^([0-9a-f]+) ([0-9a-f]+) .*> (\d+) [+-]\d{4}\t(.*)$/;

// What `git commit` writes, and `--amend`, whose parent is the commit it
// replaced. `commit (initial)` and `commit (merge)` are left out on purpose.
const OWN_COMMIT = /^commit(?: \(amend\))?: /;

// A migration is a numbered one-off that restates the framework's calls by
// design and that nothing calls, and a schema dump is written by the migrations.
// Only the file right under the directory: measured on the corpus, code nested
// deeper under a `migrations` segment (angular's schematics, prisma's
// `core/migrations`, openproject's `db/migrate/tables`) is ordinary library code.
// SQL alone is also a migration in a numbered directory of its own, Prisma's and Diesel's, or under Flyway's
// numbered name.
export const ONE_OFF = /(^|\/)(\w+_)?(migrate|migrations)\/\d+[_-][^/]*$|(^|\/)db\/(\w+_)?(schema\.rb|structure\.sql)$|(^|\/)migrations\/\d[^/]*\/[^/]+\.sql$|(^|\/)[VUB]\d(?=[^/]*\.sql$)[\d._]*__/;

/** Whether a changed path is one a stop reads: source the corpus counts, or a view template. */
const asked = (path) => isCorpusPath(path) || templateOf(path) !== null;

/**
 * What the session changed, or null where that is nothing or git would not say.
 *
 *   base   the commit the change is read against: the parent of the turn's
 *          first commit, or HEAD
 *   gone   the paths that commit's checkout held and the tree no longer does,
 *          one of which a file moved with a plain `mv` came from
 *   files  each file, by path: its text (`source`), when it was saved
 *          (`savedAt`), its mark, the hunks it gained (`added`), and `from`, the
 *          path `base` holds it at, null for a file `base` does not hold
 *
 * A file's mark is taken over its content rather than its line numbers, since
 * two different edits can land on the same lines, and per file, so an edit to
 * one file does not make every other one look new. `since` leaves out a file
 * last written before that moment, and `calls` one none of the session's tool
 * calls wrote (`writtenBy`): either is work the session did not do.
 * Nothing is read while a merge or the like is unfinished, which is another
 * branch's. A migration, a schema dump and a file the corpus refuses
 * (generated, or a link) hold no function anybody would reuse and follow
 * claims nobody chose for them, and are left out.
 *
 * `turnStart` adds what this turn committed: a turn told to write and commit
 * leaves the tree clean, and read against HEAD alone its work was never asked
 * about. The commits are found in the reflog rather than in state this writes,
 * since a marker file would be one more change `git status` reports (A91).
 */
export async function sessionChange(root, { since = null, turnStart = null, calls = null, gitBy = performance.now() + STOP_GIT_MS } = {}) {
  // git names every path from the top of the checkout, which is where a scan
  // writes its record. A record further down came with a copy of another
  // project, and joined against it git's paths name files nobody changed.
  if (!isPathTaken(join(root, ".git"))) return null;
  const read = await gitChange(root, { turnStart, calls, gitBy });
  if (read === null) return null;
  const { base, pending, gained, dropOf } = read;

  const home = realpathOf(root);
  // A committed file is in the diff and nowhere in the status, and reads as an
  // edit: its hunks are the lines it added over the turn's base.
  const listed = new Set(pending.present.map((p) => p.path));
  const committed = [...gained.keys()].filter((path) => !listed.has(path) && asked(path));
  const changed = [...pending.present, ...committed.map((path) => ({ path, status: "M" }))];
  const wrote = calls === null ? null : writtenBy(calls, { since, turnStart }, home, changed.filter(({ path }) => dropOf(path) === null).map(({ path }) => path));
  const gone = new Set(pending.deleted);
  const files = [];
  for (const { path, status, from = null } of changed.sort((a, b) => byCode(a.path, b.path))) {
    if (ONE_OFF.test(path) || dropOf(path) !== null) continue;
    const entry = readHead(join(root, path), MAX_FILE_BYTES + 1);
    // Past the size the parser skips, or not a file: nothing this reads either.
    if (entry.kind !== "file" || entry.size > MAX_FILE_BYTES) continue;
    if (since !== null && entry.mtimeMs < since) continue;
    if (wrote !== null && !wrote(path, entry.mtimeMs)) continue;
    const lines = gained.get(path);
    const added =
      status === "A"
        ? [{ from: 1, to: lineCount(entry.head), created: true }].filter((h) => h.to > 0)
        : (lines?.ranges ?? []).map(([first, last]) => ({ from: first, to: last, created: false }));
    // Over the checkout too: a sibling repository's copy of a file is another file.
    const mark = createHash("sha256").update(`${home}\0${path}\0`).update(entry.head).digest("hex").slice(0, 12);
    // The diff names the path at the base itself. A file it does not list is new, unless the index alone let go of it.
    files.push({ path, from: lines ? lines.from : (from ?? (gone.has(path) ? path : null)), source: entry.head, savedAt: entry.mtimeMs, mark, added });
  }
  return files.length > 0 ? { base: base ?? "HEAD", gone: pending.deleted, files } : null;
}

/**
 * What git says of a turn's change, or null where it says there is none, will
 * not say, or a merge or the like is unfinished: the base of the turn's own
 * commits (null where it made none), the work still pending, the lines each
 * file gained and the corpus's own refusals.
 */
async function gitChange(root, { turnStart, calls, gitBy }) {
  // Asked beside the status read rather than after it, so fewer reads run in a
  // row against the stop's one deadline. The corpus's own refusals past the
  // path are asked the way `check` asks them: a generated file or a link holds
  // nothing anybody wrote here by hand.
  const timeout = leftOf(gitBy);
  if (timeout <= 0) return null;
  const [pending, gitdir, dropOf] = await Promise.all([
    pendingPaths(root, { timeout, keep: asked }),
    gitDir(root, timeout),
    // The hook reads every checkout of a stop together: one whose attributes git could not be asked for
    // asks nothing, as one whose status git would not give does, and the others are still read.
    corpusDrop(root, { timeout, readAlso: (path) => templateOf(path) !== null }).catch((err) => {
      if (err instanceof Unasked) return null;
      throw err;
    }),
  ]);
  if (gitdir === null || operationUnfinished(gitdir) || pending === null || dropOf === null) return null;
  // One diff from before the turn's first commit to the tree reads what it
  // committed and what it left uncommitted together, so the reads in a row
  // stay two however many commits the turn made.
  const base = turnStart === null ? null : await committedSince(root, gitdir, turnStart, calls, gitBy);
  if (pending.present.length === 0 && base === null) return null;
  const edited = base !== null || pending.present.some((p) => p.status === "M");
  if (!edited) return { base, pending, gained: new Map(), dropOf };
  const left = leftOf(gitBy);
  if (left <= 0) return null;
  const gained = await gainedByFile(root, base ?? "HEAD", null, { timeout: left });
  return gained === null ? null : { base, pending, gained, dropOf };
}

/**
 * This checkout's git directory, or null where git will not name one.
 *
 * It says whether a merge, a pick, a revert or a rebase is waiting to be
 * finished, and it holds the reflog. A git directory nobody can name asks
 * nothing: the status read beside this one fails the same way.
 */
async function gitDir(root, timeout) {
  const r = await ask(root, ["rev-parse", "--absolute-git-dir"], "where this checkout's git directory is", { timeout }).catch(unaskedAs(null));
  const dir = r?.code === 0 ? r.stdout.trim() : "";
  return dir === "" ? null : dir;
}

/**
 * The commit this turn's own commits were made on top of, or null where the
 * turn committed nothing it can be charged with.
 *
 * `logs/HEAD` records every move of HEAD with the second it happened. Only the
 * commits made after the turn's last checkout, pull, reset, merge or rebase
 * are its own, since each of those brings in work nobody in this session
 * wrote. A first commit has no parent to diff from and a merge commit holds
 * the other side's work, so either ends the run the way a move does, and so
 * does a commit made outside every tool call of the session's, which the
 * reflog cannot tell from one another session made. One inside a call that
 * writes a single file is a hook's that commits each edit; whose files such a
 * commit holds is `writtenBy`'s to say.
 *
 * Read off the file where there is one, which costs no git read. The reftable
 * backend keeps no `logs/`, and there the same entries are asked of git: read
 * off the file alone, a turn that committed everything it wrote was never
 * asked about on reftable.
 */
async function committedSince(root, gitdir, turnStart, calls, gitBy) {
  const entries = headMoves(gitdir) ?? (await headMovesFromGit(root, gitBy));
  if (entries === null) return null;
  let run = null;
  for (const { from, to, seconds, message } of entries) {
    // A second the reflog recorded is the turn's if any part of it is.
    if ((seconds + 1) * 1000 <= turnStart) continue;
    if (!OWN_COMMIT.test(message) || (calls !== null && !calls.some((c) => spans(c, seconds * 1000)))) run = null;
    else if (from === null || run === null || run.to !== from) run = from === null ? null : { from, to };
    else run.to = to;
  }
  return run === null ? null : run.from;
}

/** HEAD's moves, oldest first, off `logs/HEAD`; null where there is no such file. */
function headMoves(gitdir) {
  const log = readTail(join(gitdir, "logs", "HEAD"), REFLOG_TAIL);
  if (log === null) return null;
  const moves = [];
  for (const line of log.split("\n")) {
    const entry = REFLOG_ENTRY.exec(line);
    if (entry !== null) moves.push({ from: entry[1], to: entry[2], seconds: Number(entry[3]), message: entry[4] });
  }
  return moves;
}

// How far back git is asked, where there is no file to read the tail of. A
// turn's commits are the newest entries.
const REFLOG_ASKED = 256;

/**
 * The same moves asked of git, oldest first. Git names each entry's new commit
 * and not the one it moved from, which is the entry before it; the oldest one
 * asked has no such entry and cannot start a run.
 */
async function headMovesFromGit(root, gitBy) {
  // No moves read, so no commit is charged to the turn.
  const timeout = leftOf(gitBy);
  if (timeout <= 0) return null;
  const r = await ask(
    root,
    ["log", "-g", `--max-count=${REFLOG_ASKED}`, "--date=unix", "--format=%H %gd %gs", "HEAD"],
    "how HEAD moved lately",
    { timeout }
  ).catch(unaskedAs(null));
  if (r?.code !== 0) return null;
  const moves = [];
  for (const line of r.stdout.split("\n").reverse()) {
    const entry = /^([0-9a-f]+) [^@]*@\{(\d+)\} (.*)$/.exec(line);
    if (entry === null) continue;
    moves.push({ from: moves.at(-1)?.to ?? null, to: entry[1], seconds: Number(entry[2]), message: entry[3] });
  }
  return moves;
}

/** How many lines a text holds, its last one counted with or without a newline. */
export const lineCount = (text) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

/**
 * When this session's transcript began, off its head (`sessionStartIn`), or null where it cannot be read.
 *
 * The head grows until it holds a stamp: the first stamped record can be an instructions attachment
 * holding every CLAUDE.md and rules file, measured at 167,656 bytes, with its stamp past the first 64 KiB.
 */
export function sessionStart(transcriptPath) {
  if (typeof transcriptPath !== "string" || transcriptPath === "") return null;
  for (let bytes = TRANSCRIPT_HEAD; ; bytes *= 4) {
    const entry = readHead(transcriptPath, bytes);
    if (entry.kind !== "file") return null;
    const at = sessionStartIn(entry.head);
    if (at !== null || entry.size <= bytes || bytes >= TRANSCRIPT_MOST) return at;
  }
}

/** Whether a moment falls inside a call, widened a second each side: some filesystems and the reflog keep whole seconds. */
const spans = (call, ms) => call.from - 1000 <= ms && ms <= call.to + 1000;

/**
 * Which of a checkout's saves are this session's, as `(path, savedAt) => boolean`.
 *
 * A call that names the file it writes answers for that file alone. Any other
 * may have written whatever was saved while it ran, which holds only while
 * nobody else is writing here: a save no call spans is a second writer's, and
 * a span then proves nothing about what that turn or one before it saved. Of
 * the turns after, it says nothing, or one file saved in an editor this morning
 * would silence the rest of the session. A file a call here names proves no
 * second writer, since a watcher that formats it saves it again later. And `mv`
 * keeps the moment a file was saved, so a call whose file is gone, with a
 * command run since, answers for what was saved while it ran.
 * Measured, a turn of short Bash calls was charged 8 files another session
 * saved in that checkout while they ran.
 */
function writtenBy(calls, { since, turnStart }, home, paths) {
  const named = new Map();
  for (const call of calls) {
    if (call.file === undefined) continue;
    const file = realpathOf(call.file);
    if (!named.has(file)) named.set(file, []);
    named.get(file).push(call);
  }
  const windows = calls.filter((c) => c.file === undefined);
  const moved = [...named].filter(([file]) => !existsSync(file)).flatMap(([, own]) => own).filter((c) => windows.some((w) => w.to >= c.from));
  // Resolved as a call's own path is: git may list a name in another case or Unicode form than the disk holds.
  const callsNaming = (path) => named.get(realpathOf(join(home, path)));
  const others = paths.flatMap((path) => {
    const ms = statSync(join(home, path), { throwIfNoEntry: false })?.mtimeMs;
    return ms === undefined || ms < since || callsNaming(path) !== undefined || calls.some((c) => spans(c, ms)) ? [] : [ms];
  });
  const sharedNow = others.some((ms) => ms >= turnStart);
  const shared = (ms) => turnStart !== null && (ms < turnStart ? others.length > 0 : sharedNow);
  return (path, ms) => (callsNaming(path) ?? moved).some((c) => spans(c, ms)) || (!shared(ms) && windows.some((c) => spans(c, ms)));
}
