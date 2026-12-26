/**
 * The refresh worker: the scan and the pin a moved HEAD calls for, run detached
 * by the `refresh` hook. Apart from the hook so a session start does not load
 * the scan to answer with a watch list.
 */
import { createHash } from "node:crypto";
import { lstatSync, rmdirSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";

import { loadPin } from "./baseline.mjs";
import { gitRoot, mapTracked } from "./corpus.mjs";
import { overviewMark, readFacts, readRecord } from "./facts.mjs";
import { createdAlone, refreshBlockers, release, takeLock } from "./lock.mjs";
import { atomic, quietUnlink, READ_MOST } from "./store.mjs";
import { ask, askWhether, BASE_REFS, Unasked, caseMagic, commitAt, gitStreamed, headSha, operationUnfinished, shaReachable, unaskedAs } from "./git.mjs";
import { buildVersion } from "./readiness.mjs";
import { movedByRemote } from "./refresh.mjs";
import { carriedVerdict, checkerStamp, verdictStamp } from "./semantic.mjs";
import { INDEX_FILE, OVERVIEW_FILE, REFRESH_STATE, RULES_DIR, STORE_DIR, targetState } from "./rules.mjs";
import { readHead, realpathOf, resolveInside } from "./contained.mjs";
import { isPathTaken } from "./hook.mjs";
import { isClaude, overviewName, TARGETS } from "./targets.mjs";
import { commonDirOf, gitDirOf } from "./worktree.mjs";

// Left by a worker that found the lock taken, for the holder to read after it
// lets go.
const AGAIN_FILE = "refresh.again";

// How long a failed rescan of an unchanged checkout waits before it is tried
// again. A failure can be the machine's rather than the checkout's (a temp
// directory removed under a worker, a fork refused under load), and held for
// ever it stopped every refresh until the next commit; tried on every trigger
// it paid a whole failing scan each time a watched file changed.
const RETRY_MS = 30 * 60 * 1000;

const retryDue = (state) => {
  const at = Date.parse(state?.at ?? "");
  return !Number.isFinite(at) || Date.now() - at > RETRY_MS;
};

// A scan that wrote Claude Code's map and left another tool's directory stopped is no failure, and is not the last
// word either: what held a file there is often an editor, for a moment. It waits on the failure's clock, so a
// directory stopped for good costs one scan each interval. Read as nothing stopped by a build that does not know it.
const settled = (state) => (state.ok && !(state.stopped?.length > 0)) || !retryDue(state);

/** The directories a scan's plan left stopped, in the plan's order. */
const stoppedIn = (answer) => Object.values(answer?.plan?.targets ?? {}).filter((target) => target.unwritable).map((target) => target.dir);

/**
 * What a scan that ended leaves on record: `head` where the map on disk was counted there, which one that read no
 * file of any language wrote none of, and `map` the mark of the overview it wrote.
 */
const wroteOf = (root, answer, head) => ({
  ok: true,
  error: null,
  ...(answer?.plan?.blind ? {} : { head, map: writtenMark(root) }),
  stopped: stoppedIn(answer),
  indexed: answer?.indexed ?? null,
});

function writtenMark(root) {
  const path = resolveInside(root, `${RULES_DIR}/${OVERVIEW_FILE}`);
  const entry = path === null ? null : readHead(path, READ_MOST);
  return entry?.kind === "file" ? overviewMark(entry.head) : null;
}

// Rescans in one worker when HEAD keeps moving under it. A rebase landing
// commit by commit is the case; the next change after that starts another.
const PASSES = 3;

// The only remote-tracking refs a pin may follow. A local `main` can hold
// commits nobody else has seen, which is exactly what a pin must not accept.
const REMOTE_BASES = BASE_REFS.filter((r) => r.startsWith("origin/"));

// Loaded where a scan or a pin runs: most refreshes find the map current, and the two are most of what this module loads.
const runScan = async (...args) => (await import("./commands.mjs")).runScan(...args);
const runPin = async (...args) => (await import("./commands.mjs")).runPin(...args);

/**
 * The worker: bring the map, and where it is safe the pin, up to date with the
 * checkout, and say what it did.
 *
 * `reason` is one of: scanned, current, failed, failed-before, busy, git-busy,
 * tracked, no-map, outside, no-head, lock-blocked, state-blocked. The last
 * two come with `blocked`, the entry that has to be removed by hand, and are
 * answered before the lock is taken where `refreshBlockers` names one: a
 * directory holding entries, or one that cannot be listed, at the lock's name
 * or a lock token's, or at the state's, where a refresh that cannot record
 * what it did does not run.
 *
 * A question git could not be asked before the stamp is read throws out of
 * here, with the lock let go, the pin and the map as they were and nothing
 * recorded, so the next trigger tries again. Those are: whether the map is
 * committed and how the repository folds case for that, HEAD, the remote's
 * tip, whether the pinned commit is still here, whether the pin is newer than
 * HEAD, and any read the pin itself makes. How the remote's branch last moved
 * and who this clone commits as are held as `unread` instead. A failure after
 * the stamp is read, a could-not-ask included, is a failed refresh of that
 * stamp: it is recorded with its text and waits out the retry clock.
 */
export async function refreshRepository(root, { scan = runScan, pin = runPin } = {}) {
  const store = resolveInside(root, STORE_DIR);
  if (store === null) return { reason: "outside", pinned: false };
  // Only a checkout's own root: a scan resolves the root from wherever it is
  // started and writes there, so a worker handed a directory below one scanned
  // the enclosing checkout, which never opted in (A24).
  // A top git could not be asked for reads as somewhere else, and the worker leaves.
  const top = await ask(root, ["rev-parse", "--show-toplevel"], "where this checkout's top is").catch(unaskedAs(null));
  if (top?.code !== 0 || realpathOf(top.stdout.trim()) !== realpathOf(root)) return { reason: "outside", pinned: false };
  const facts = readFacts(root).facts;
  if (!facts) return { reason: "no-map", pinned: false };
  // A committed map travels with every branch already, a committed pin can never name the commit that holds it, and the
  // lock and the word are removed after use, so following any of them would leave a change in `git status` nobody made.
  const tracked = await mapTracked(root);
  // Read as an empty listing, it would have the worker write over a committed map.
  if (tracked === null) throw new Error("git would not say whether this repository commits its map");
  if (tracked) return { reason: "tracked", pinned: false };
  if (await gitBusy(root)) return { reason: "git-busy", pinned: false };

  // Before the lock and the scan: a scan nothing could record ran again on every trigger.
  const [blocked] = refreshBlockers(store);
  if (blocked !== undefined) return { reason: blocked === basename(REFRESH_STATE) ? "state-blocked" : "lock-blocked", blocked: join(store, blocked), pinned: false };

  const again = join(store, AGAIN_FILE);
  let lock = takeLock(store, "refresh");
  if (!lock) {
    // The holder may be past its last look at HEAD. It reads this after letting
    // go and runs again, so the move that started this worker is not lost.
    // Exclusive, so a link planted at the path is never followed; one already there says the same thing.
    try {
      createdAlone(again);
    } catch {
      // Not left, and this worker still answers busy below; the next move of HEAD starts another.
    }
    lock = takeLock(store, "refresh");
    if (!lock) return { reason: "busy", pinned: false };
  }
  if (lock.blocked) return { reason: "lock-blocked", blocked: lock.blocked, pinned: false };
  let result = null;
  let pinned = false;
  for (;;) {
    let round;
    let more;
    try {
      round = await passes(root, store, { scan, pin });
    } finally {
      release(lock);
      // Taken where the round threw too: left, it costs a later worker a pass nobody asked for.
      more = takeWord(again);
    }
    result = result !== null && round.reason === "current" ? { ...round, reason: result.reason } : round;
    pinned ||= round.pinned;
    if (!more) return { ...result, pinned };
    lock = takeLock(store, "refresh");
    if (!lock || lock.blocked) return { ...result, pinned };
  }
}

/** Follow the pin, then rescan until HEAD holds still or the passes run out. */
async function passes(root, store, { scan, pin }) {
  const { accepted, held } = await followPin(root, pin);
  const pinned = accepted !== null;
  for (let pass = 0; pass < PASSES; pass++) {
    const stamped = await stampOf(root);
    if (stamped === null) return { reason: "no-head", pinned, held };
    const { stamp, head } = stamped;
    const state = readRecord(join(store, basename(REFRESH_STATE))).record;
    // A map with no code index is written again, unless its scan could not write one or failed. Asked
    // beside the stamp, not in it: the scan that writes the index would move its own stamp.
    const indexSettled = state?.indexed === false || state?.ok === false || isPathTaken(join(store, INDEX_FILE));
    const current = state?.stamp === stamp && settled(state) && indexSettled;
    if (current && sameHold(state.held, held)) {
      return { reason: state.ok ? (pass === 0 ? "current" : "scanned") : "failed-before", pinned, held };
    }
    if (current) {
      // Nothing to rescan; only what the pin decided is new.
      // The retry clock is the failure's, so it keeps its moment.
      writeState(store, { ...state, pinned: state.pinned ?? null, held });
      return { reason: state.ok ? "current" : "failed-before", pinned, held };
    }
    let answer;
    try {
      const leaveAlone = await committedTargets(root);
      // A checker the last run measured as degraded, with nothing it reads
      // moved since, comes out the same and costs most of the scan. So does one
      // that failed twice in a row; the scan runs one that failed once. A scan run
      // by hand is handed no verdict and measures.
      const recorded = readFacts(root).facts?.semantic ?? null;
      const carried = carriedVerdict(recorded, () => verdictStamp(root, buildVersion()));
      const options = { ...(leaveAlone.length > 0 ? { leaveAlone } : {}), ...(carried !== null ? { carried } : {}) };
      answer = await (Object.keys(options).length > 0 ? scan(root, options) : scan(root));
    } catch (err) {
      // Another scan wrote the map while this one planned: its map and its record stand, and the next pass asks again.
      if (err?.stale) continue;
      // The previous map stays: a scan that throws has written nothing or
      // put back what it replaced, and one that would not run now will not
      // run on the next trigger either, until something about the checkout
      // changes.
      writeState(store, { stamp, ok: false, error: String(err?.message ?? err), pinned: accepted, held });
      return { reason: "failed", pinned, held };
    }
    writeState(store, { stamp, ...wroteOf(root, answer, head), pinned: accepted, held });
  }
  return { reason: "scanned", pinned, held };
}

/**
 * A scan run by hand, which is the refresh's answer too: it clears a failed
 * refresh the echo is reporting, and the next refresh has nothing to redo. A
 * dry run writes nothing, so it records nothing either (A95).
 */
export async function scanByHand(cwd, { dryRun = false, targets = null } = {}) {
  const before = dryRun ? null : await scanStamp(cwd);
  const scanned = await runScan(cwd, { dryRun, targets });
  if (!dryRun) await noteScan(scanned.result.root, before, scanned);
  return scanned;
}

/**
 * Record a scan somebody ran by hand as the refresh's own. The echo sends a
 * session to `/anatomiya:scan` when a refresh failed, and without this the
 * warning outlived the scan that answered it, and the next refresh rescanned a
 * checkout that had not moved. What the last automatic pin accepted is kept.
 * `before` is the stamp taken before the scan started: where the checkout moved
 * since, the map is older than the stamp and nothing is recorded, so the next
 * refresh rescans. `scanned` is the scan's answer, whose plan names the
 * directories it left stopped, which the refresh retries as it does its own.
 * Never throws: the scan it follows has already succeeded.
 */
export async function noteScan(root, before, scanned) {
  try {
    const store = resolveInside(root, STORE_DIR);
    if (store === null) return;
    // Not this scan's to remove: an empty directory that cannot be listed goes with `rmdir` all the same.
    if (refreshBlockers(store).includes(basename(REFRESH_STATE))) return;
    const now = await stampOf(root);
    if (now === null || now.stamp !== before?.stamp) return;
    const previous = readRecord(join(store, basename(REFRESH_STATE))).record;
    writeState(store, { stamp: now.stamp, ...wroteOf(root, scanned, now.head), pinned: previous?.pinned ?? null, held: previous?.held ?? null });
  } catch {
    // Nothing to record; the next refresh rescans, which is the old behaviour.
  }
}

/** The stamp of the repository a path is in, taken before a hand scan so `noteScan` can tell the scan saw it; null where there is none. */
export async function scanStamp(cwd) {
  try {
    return await stampOf(await gitRoot(cwd));
  } catch {
    return null;
  }
}

/**
 * The commit checked out, and a digest of everything a scan's answer depends on that can change without the scan
 * knowing: the commit, the index (which paths are tracked, and what is staged),
 * the pin, this build, whether the repository holds packages, which of the two
 * config names the root is read through (`tsconfig.json`, `tsconfig.base.json`
 * or neither) and where typescript resolves, so installing the repository's
 * dependencies or adding a config after the first scan turns the checker on, and whether the clone is shallow. Other working-tree edits are left out on purpose: they move with
 * every keystroke, and what a refresh follows is HEAD.
 */
async function stampOf(root) {
  const head = await headSha(root);
  if (!head) return null;
  // Streamed into the hash: the index grows with the repository, and a buffered
  // read gave up past its byte cap, which left the stamp null and the map never
  // refreshed on the largest repositories (F6).
  const hash = createHash("sha256").update(head).update("\0");
  try {
    await gitStreamed(root, ["ls-files", "-s", "-z"], (field) => {
      hash.update(field);
      hash.update("\0");
    });
  } catch {
    return null;
  }
  // The pin that was read, not the file beside this checkout: a linked worktree
  // reads its main checkout's, and a pin moving there changes this map too.
  const pinBytes = JSON.stringify(loadPin(root));
  const stamp = hash
    .update("\0")
    .update(pinBytes)
    .update("\0")
    .update(buildVersion() ?? "")
    .update("\0")
    .update(checkerStamp(root))
    // Fetched whole, a shallow clone holds the history its map says it lacks, and nothing above moved. Never the
    // file's bytes: the check's own fetch of one commit rewrites them.
    .update(shallowHere(root) ? "\0shallow" : "")
    .digest("hex");
  return { head, stamp };
}

/** Whether git keeps this clone's history cut short, in the directory every worktree of it shares. */
function shallowHere(root) {
  const gitdir = gitDirOf(root);
  return gitdir !== null && isPathTaken(join(commonDirOf(gitdir), "shallow"));
}

/**
 * Pin the checkout, but only onto what the remote default branch already holds.
 *
 * The pin is the population a human accepted (E5). Where the checkout sits
 * exactly on the tip of `origin`'s default branch with nothing uncommitted, that
 * acceptance has already happened: every commit there was merged or pushed to
 * the branch the team shares, so none of it is the work under review. A
 * feature branch, a local commit the remote has not seen, a staged or edited
 * file, or a repository with no remote at all never pins, and the pin never
 * moves back onto an older commit. What is pinned is the index at HEAD, which
 * a clean tree makes byte-for-byte the commit.
 */
async function followPin(root, pin) {
  const none = { accepted: null, held: null };
  const head = await headSha(root);
  if (!head) return none;
  const tip = await remoteTip(root);
  if (tip === null || tip.sha !== head) return none;
  // Pushed is not reviewed, and a ref written by hand is not the remote's: a
  // session can `git push` or `git update-ref` itself. Only a fetch or a pull
  // moves the tracking ref for the remote. From here the checkout sits on the
  // tip, and a refusal is a hold the person hears about, never the model.
  const current = loadPin(root);
  // A staged or edited tracked file is refused by `pin` itself, the one rule for
  // what a pin may record, and so is HEAD having moved since it was judged here.
  // A refusal is simply no pin: the tree is mid-edit, not held.
  const take = async () => {
    try {
      const { delta } = await pin(root, { expect: head });
      // What was accepted, kept where a person can read it: the pin is taken with
      // nobody watching, so this is the one place its population delta is said.
      return {
        accepted: { from: current?.sha ?? null, to: head, addedFiles: delta.addedFiles, removedFiles: delta.removedFiles },
        held: null,
      };
    } catch (err) {
      // A pin that could not ask git refused nothing: the worker ends, and the scan after it is not run on a guess.
      if (err instanceof Unasked) throw err;
      return none;
    }
  };
  // The commit is accepted already, and only the list can be out of date: another version of the plugin made it over
  // the languages it read, and a file it could not read is no newer than the commit that holds it.
  if (current?.sha === head) return (current.build ?? null) === buildVersion() ? none : take();
  // Each hold names the pin it held, so a pin taken by hand since ends it.
  const hold = (reason, commit, by = null) => ({ accepted: null, held: { reason, commit, pin: current?.sha ?? null, ...(by ? { by } : {}) } });
  let moved;
  try {
    moved = await fetchedHere(root, tip.ref, tip.sha);
  } catch (err) {
    // No exit code is neither a push nor a missing reflog: the pin is held, and the hold says git could not say.
    if (!(err instanceof Unasked)) throw err;
    return hold("unread", head);
  }
  if (moved !== "fetched") return hold(moved === "no-record" ? "no-record" : "not-fetched", head);
  // A pinned commit git no longer holds (its branch merged, deleted and
  // collected) bounds nothing, and the line is read as for a first pin.
  const from = current !== null && (await shaReachable(root, current.sha)) ? current.sha : null;
  if (from !== null) {
    // Newer than this checkout: the remote was rewound, or this clone is
    // behind the one that pinned. Either way the pin does not move backwards.
    // Exit code 1 is git saying it is not. Unasked, the pin stays where it is.
    if (await askWhether(root, ["merge-base", "--is-ancestor", head, from], `whether the pin at ${from} is newer than ${head}`)) return none;
  }
  const made = await madeHereOnLine(root, from, head);
  if (made === "") return hold("unread", head);
  return made === null ? take() : hold("made-here", made.commit, made.by);
}

// Reflog entries that create no commit; every other entry is a commit made
// here, since a list of what creates commits missed each spelling git gives a
// rebase's steps (`pull -q --rebase (pick)`). Both ends are anchored: a pick
// subject "Fast-forward the lockfile" and a merge of `wip(start)` are commits.
const COMMAND = "(?:(?!: ).)*";
const CREATES_NOTHING = new RegExp(
  "^(clone|checkout|reset|branch|fetch|initial pull|update by push|remote set-head|remote: renamed)\\b" +
    `|^(pull|merge)\\b${COMMAND}: (fast-forward|storing head|forced-update)$` +
    "|^cherry-pick: fast-forward$" +
    `|^(rebase|pull)\\b${COMMAND} \\((start|finish|abort|reset|label|update-refs)\\): `,
  "i"
);

/**
 * Whether a commit this clone created sits on the first-parent line the pin
 * would move along. A fetched tip is not enough: a push from another clone, or
 * one by URL before git 2.56, moves no tracking ref here, so the fetch after it
 * is ordinary, and brings this clone's own commit back as if the team had. The line is first-parent only because that is
 * what a direct push writes; a branch merged on the remote with a merge commit
 * sits behind its second parent, the merge being its review, and counting it
 * stalled the pin for every merge-commit workflow. Branch reflogs are shared by
 * every worktree, and a commit made on a detached HEAD in a linked worktree is
 * the one this does not see. A walk git could not answer is left open, never
 * read as a teammate's.
 *
 * The commit found and what matched it (`reflog` or `identity`), so the hold
 * can say which; `""` where git could not answer, and null where nothing on
 * the line was made here.
 */
async function madeHereOnLine(root, from, to) {
  // Both walks grow with the repository, a first pin's with its whole history,
  // so they stream (F6). `-z` separates records with a NUL, and whether git
  // also ends the last one is left open (`terminated: false`).
  const made = new Set();
  let found = null;
  try {
    const me = await committerEmail(root);
    // Past a pin, the pin bounds the line. A first pin reads the whole of it.
    const since = from === null ? await clonedAt(root) : null;
    // Each entry with the ref it belongs to. A remote-tracking ref's entries are
    // never where a commit is created (a fetch, a push, a clone or a hand
    // write moves it); read as one, the entry a reftable clone writes there
    // with an empty message held the pin on every reftable clone (git 2.51).
    await gitStreamed(root, ["log", "-g", "--all", "-z", "--format=%H %gD %gs"], (entry) => {
      const [sha, selector = ""] = entry.split(" ", 2);
      if (!sha || selector.startsWith("refs/remotes/")) return;
      const message = entry.slice(sha.length + selector.length + 2);
      // `git worktree add` logs the new HEAD with no message at all, and from
      // inside that worktree its HEAD is spelled plain `HEAD`.
      if (message === "" && /^(?:worktrees\/[^/]+\/|main-worktree\/)?HEAD@\{/.test(selector)) return;
      if (!CREATES_NOTHING.test(message)) made.add(sha);
    }, { terminated: false });
    if (made.size === 0 && me === null) return null;
    await gitStreamed(root, ["log", "--first-parent", "-z", "--format=%H %ct %ce", from ? `${from}..${to}` : to], (record) => {
      const [sha, time, email = ""] = record.trim().split(" ");
      const mine = me !== null && email.toLowerCase() === me && (since === null || Number(time) >= since);
      if (!made.has(sha) && !mine) return true;
      found = { commit: sha, by: made.has(sha) ? "reflog" : "identity" };
      return false;
    }, { terminated: false });
  } catch {
    return "";
  }
  return found;
}

/**
 * The address this clone commits as, lowercased, or null where git names none:
 * git makes no commit without one, so there is nothing for this half to find.
 *
 * The reflog forgets: removing a linked worktree drops its HEAD's log,
 * deleting a branch drops the branch's, and `gc` expires every entry after 90
 * days, and each of those let this clone's own commit pass as a teammate's
 * once a fetch brought it back. The committer on the commit itself does not
 * forget. A merge or a squash made on the remote carries the host's committer
 * and still pins; a fast-forward merge on a host that keeps the author as
 * committer holds, the safe direction.
 */
async function committerEmail(root) {
  // Unasked is not a clone with no identity: the walk that called is then unread, and the pin held.
  const r = await ask(root, ["var", "GIT_COMMITTER_IDENT"], "who this clone commits as");
  const email = r.code === 0 ? /<([^>]*)>/.exec(r.stdout)?.[1]?.trim().toLowerCase() : "";
  return email ? email : null;
}

/**
 * The earliest moment this clone is known to exist, in seconds, or null where
 * nothing says. The committer names who made a commit, not where: read over a
 * first pin's whole line, one commit this person pushed from another machine
 * years before held it for good. `description` is written when a clone is made
 * and never again. The oldest reflog entry stands in where it is gone, and
 * alone it let a commit through once `gc` expired every entry older than it.
 */
async function clonedAt(root) {
  const times = [];
  const gitdir = gitDirOf(root);
  try {
    if (gitdir !== null) times.push(Math.floor(lstatSync(join(commonDirOf(gitdir), "description")).mtimeMs / 1000));
  } catch {
    // No such file, which a clone made without templates leaves.
  }
  // Unasked, the walk that called is unread, as for the identity.
  const log = await ask(root, ["reflog", "show", "--date=unix", "--format=%gd", "main-worktree/HEAD"], "when this clone's oldest reflog entry was written");
  const oldest = log.code === 0 ? (log.stdout.trimEnd().split("\n").pop() ?? "") : "";
  const at = /@\{(\d+)\}$/.exec(oldest)?.[1];
  if (at !== undefined) times.push(Number(at));
  return times.length > 0 ? Math.min(...times) : null;
}

/**
 * The remote default branch's tip and the ref it was read from: the first of
 * `origin/HEAD`, `origin/main`, `origin/master` that resolves, or, in a clone
 * whose only remote has another name, that remote's HEAD.
 */
async function remoteTip(root) {
  const candidates = [...REMOTE_BASES];
  // A remote git could not be asked for names no candidate, and there is then no pin.
  const remotes = await ask(root, ["remote"], "which remotes this clone has").catch(unaskedAs(null));
  const names = remotes?.code === 0 ? remotes.stdout.split("\n").map((s) => s.trim()).filter(Boolean) : [];
  if (names.length === 1 && names[0] !== "origin" && /^[A-Za-z0-9._-]+$/.test(names[0])) candidates.push(`${names[0]}/HEAD`);
  for (const ref of candidates) {
    const sha = await commitAt(root, ref);
    if (sha) return { sha, ref };
  }
  return null;
}

/**
 * How the remote-tracking ref last moved: `fetched` by a fetch or a pull,
 * `moved-here` by this clone (a push, a ref written by hand, a fetch naming its
 * own source), or `no-record` where git kept none to tell by. It throws where
 * git could not be asked: no exit code is neither a push nor a missing reflog.
 *
 * Asked through `git reflog`, which reads every ref backend: the files backend
 * keeps `logs/refs/...`, reftable keeps none, and reading the file had a
 * reftable clone, or one with `core.logAllRefUpdates=false`, follow its own
 * push. A clone writes no entry for the branch it brought, so an empty reflog
 * is the remote's only where the main checkout's first move was that clone,
 * onto this same commit; anything else with no record is refused.
 */
async function fetchedHere(root, ref, sha) {
  const full = await ask(root, ["rev-parse", "--symbolic-full-name", ref], `which ref ${ref} names`);
  const name = full.code === 0 ? full.stdout.trim() : "";
  if (!name.startsWith("refs/remotes/")) return "moved-here";
  const last = await ask(root, ["reflog", "show", "-n1", "--format=%gs", name], `how ${name} last moved`);
  if (last.code !== 0) return "no-record";
  const message = last.stdout.trim();
  if (message !== "") return movedByRemote(message) ? "fetched" : "moved-here";
  return (await clonedOnto(root, sha)) ? "fetched" : "no-record";
}

/** Whether the main checkout's oldest reflog entry is the clone that checked out `sha`. It throws where git could not be asked. */
async function clonedOnto(root, sha) {
  const log = await ask(root, ["reflog", "show", "--format=%H %gs", "main-worktree/HEAD"], "how this clone was made");
  if (log.code !== 0) return false;
  const first = log.stdout.trimEnd().split("\n").pop() ?? "";
  return first.startsWith(`${sha} clone: `);
}

/**
 * The other targets that are on and whose overview the repository commits, by
 * id. A scan here leaves those files as the commit has them, for the reason
 * above, and still writes the map nobody commits: a repository that commits
 * only the copy another tool reads from the remote has no other way to keep
 * the local one current. A listing git would not give leaves the target alone.
 * How the repository folds case is asked first and throws where it could not
 * be: that is after the stamp, so it is a failed refresh of that stamp.
 */
async function committedTargets(root) {
  const magic = (await caseMagic(root)) ? ":(icase)" : "";
  const committed = [];
  for (const t of Object.values(TARGETS)) {
    if (isClaude(t) || targetState(root, t) !== "on") continue;
    const path = `${t.dir}/${overviewName(t)}`;
    const r = await ask(root, ["ls-files", "-z", "--", `${magic}${path}`], `whether this repository commits ${path}`).catch(unaskedAs(null));
    if (r?.code !== 0 || r.stdout.length > 0) committed.push(t.id);
  }
  return committed;
}

async function gitBusy(root) {
  // A git directory git could not be asked for reads as busy, and the worker leaves.
  const r = await ask(root, ["rev-parse", "--absolute-git-dir"], "where this checkout's git directory is").catch(unaskedAs(null));
  return r?.code !== 0 || operationUnfinished(r.stdout.trim());
}

function writeState(store, { stamp, head = null, map = null, ok, error, pinned = null, held = null, stopped = [], indexed = null, at = new Date().toISOString() }) {
  // `head` only beside a map counted there: after a failure the map on disk is an older commit's.
  // `indexed` only where the scan could not write the code index, so a record without it asks for one.
  const record = { stamp, ...(head && map ? { head, map } : {}), ok, error, at, ...(pinned ? { pinned } : {}), ...(held ? { held } : {}), ...(stopped?.length > 0 ? { stopped } : {}), ...(indexed === false ? { indexed } : {}) };
  const path = join(store, basename(REFRESH_STATE));
  try {
    // A rename replaces a file or a link at the name, never a directory. Refuses a link and a directory holding entries.
    rmdirSync(path);
  } catch {
    // No directory there, or one holding entries, which the rename then names.
  }
  atomic(path, JSON.stringify(record, null, 2) + "\n");
}

const sameHold = (a, b) => ["reason", "commit", "pin", "by"].every((key) => (a?.[key] ?? null) === (b?.[key] ?? null));

function takeWord(path) {
  try {
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
}
