/**
 * The end-of-turn style check: which claims the map states the lines a session
 * just wrote break, and the words that hand them back (A131).
 *
 * The judge is `check`'s own (`judge.mjs`), run in a process of its own
 * (`style-worker.mjs`): it loads the parsers' hosts and every dimension, which
 * no hook does, and a clock that runs out ends it whatever it is in the middle
 * of. Whatever goes wrong there is no finding, and the stop goes on without.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { guardedChild } from "./child.mjs";
import { realpathOf } from "./contained.mjs";
import { isCorpusPath } from "./corpus.mjs";
import { encode, reasonPath } from "./encode.mjs";
import { FACTS_PATH } from "./facts.mjs";
import { isPathTaken } from "./hook.mjs";
import { MARKED_MOST } from "./reuse.mjs";

/** What names a broken claim a session was already told of, as the reuse check's mark names a file. */
export const STYLE_MARK = "anatomiya style check";

/** What the part of a block that holds broken claims opens with. */
export const STYLE_OPENING = "Lines this session just wrote break what this repository's map states";

/** How long the judge may take, inside what the stop has left. */
const STYLE_MS = 5_000;

// A turn that broke more has one habit to change, and the first ten show it.
const LISTED_MOST = 10;

const WORKER = fileURLToPath(new URL("./style-worker.mjs", import.meta.url));
const STDERR_BYTES = 1024;

const NOTHING = Object.freeze({ files: 0, broken: [] });

/**
 * How many of a change's files were judged, and the claims their new lines
 * break: `{ path, line, claim, count, mark }` each, in the check's own order.
 *
 * `since` leaves out a file last saved before it, the stop that read it: a turn
 * that wrote no source starts nothing. Nothing is judged either in a checkout
 * with no map of its own: a linked worktree is told its main checkout's map,
 * and `check` enforces nothing there.
 */
export async function brokenClaims(root, change, { since = null, by }) {
  const files = change.files.filter((f) => isCorpusPath(f.path) && (since === null || f.savedAt >= since)).map(({ path, from }) => ({ path, from }));
  if (files.length === 0 || !isPathTaken(join(root, FACTS_PATH))) return NOTHING;
  const answer = await askJudge({ root, base: change.base, gone: change.gone, files }, Math.min(STYLE_MS, by - performance.now()));
  if (answer === null) return NOTHING;
  const home = realpathOf(root);
  return { files: answer.files, broken: answer.broken.map((f) => ({ path: f.path, line: f.line, claim: f.claim, count: f.reason, mark: markOf(home, f) })) };
}

/**
 * A broken claim's mark, over the site rather than its line or its file's
 * content: a line the session was told of and left, saying why, is not handed
 * back when something else in its file changes.
 */
const markOf = (home, f) => createHash("sha256").update([home, f.path, f.dimension, f.where ?? "", f.snippet ?? ""].join("\0")).digest("hex").slice(0, 12);

/**
 * The judge's answer, or null where it gave none in `ms`.
 *
 * Its temporary files go in a directory made here and removed here, since a
 * judge the clock killed removes nothing, and they hold the repository's source.
 */
async function askJudge(job, ms) {
  if (ms <= 0) return null;
  let scratch = null;
  try {
    scratch = mkdtempSync(join(tmpdir(), "anatomiya-stop-"));
    return await answerOf(job, scratch, ms);
  } catch {
    return null;
  } finally {
    if (scratch !== null) discard(scratch);
  }
}

function answerOf(job, scratch, ms) {
  return new Promise((resolve) => {
    const sup = guardedChild({
      kind: "fork",
      modulePath: WORKER,
      env: { ...process.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch },
      stdio: ["ignore", "ignore", "pipe", "ipc"],
      stderrBytes: STDERR_BYTES,
      wallMs: Math.ceil(ms),
      family: true,
      onTimeout: () => resolve(null),
    });
    const end = (answer) => {
      sup.settle();
      sup.kill("answered");
      resolve(answer);
    };
    sup.child.once("message", (answer) => end(isAnswer(answer) ? answer : null));
    sup.child.once("exit", () => end(null));
    sup.child.once("error", () => end(null));
    sup.child.send(job, (err) => {
      if (err) end(null);
    });
  });
}

const isAnswer = (answer) => Number.isInteger(answer?.files) && Array.isArray(answer.broken);

function discard(dir) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // A parser the kill has not reached yet may hold a file open, and the temp directory is the system's to clear.
  }
}

const tag = (broken) => `(${STYLE_MARK} ${broken.slice(0, MARKED_MOST).map((b) => b.mark).join(" ")})`;

// The claim is this tool's own sentence, whatever repository text it holds encoded where it was worded.
const listed = (b) => `${reasonPath(b.path)}:${b.line}: ${b.claim} (${encode(b.count)})`;

/** The first ten of `broken`, one by one, and how many more there are. */
function shown(broken) {
  const more = broken.length - LISTED_MOST;
  return [...broken.slice(0, LISTED_MOST).map(listed), ...(more > 0 ? [`and ${more} more`] : [])];
}

/** What a block says of the claims a change broke. */
export function styleReason(broken) {
  return (
    `${STYLE_OPENING}:\n${shown(broken).map((line) => `- ${line}`).join("\n")}\n` +
    "Change each of these lines to follow its claim, and rename the file where the claim is about its name. Where the change truly needs the other way, leave it as it is and tell the user why. Touch nothing else for this.\n" +
    tag(broken)
  );
}

/** What the stop after a block tells the user: how much was judged, and what is still broken. */
export function styleRecord({ files, broken }) {
  const said = `anatomiya judged ${files} changed ${files === 1 ? "file" : "files"} against the map`;
  return broken.length === 0 ? `${said}, and no new line breaks it` : `${said}; breaking it now: ${shown(broken).join("; ")} ${tag(broken)}`;
}
