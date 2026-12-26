/**
 * What the end of a turn is answered: one block per change, or the record of
 * what the last block left (A91).
 *
 * Two checks read the one change the session made (`session-change.mjs`): the
 * search for an existing function (`reuse.mjs`) and the claims of the map the
 * new lines break (`style.mjs`, A131). What each asks and how it says it are its
 * own; when the hook may speak, and what this session has already been told,
 * are decided here for both.
 */
import { reasonPath } from "./encode.mjs";
import { closestTo, finderFor, reusableIn, reuseReason, reuseRecord, REUSE_INDEX_BYTES, REUSE_MARK, REUSE_OPENING } from "./reuse.mjs";
import { sessionChange, sessionStart, STOP_GIT_MS, TRANSCRIPT_MOST } from "./session-change.mjs";
import { brokenClaims, styleReason, styleRecord, STYLE_MARK, STYLE_OPENING } from "./style.mjs";
import { lastStopIn, sessionStartIn, toolCallsIn, transcriptTail, turnOpenersIn, turnStartIn } from "./transcript.mjs";

// How the transcript records what a Stop hook asked: a block's reason as a message of its own, and an
// `additionalContext` as an attachment, which hooks of every other event leave too.
const FEEDBACK = "Stop hook feedback:";
const CONTEXT = '"type":"hook_additional_context"';
const ASSISTANT = '"type":"assistant"';

const MARKS_READ = new RegExp(`(?:${REUSE_MARK}|${STYLE_MARK}) ((?:[0-9a-f]{12} ?)+)\\)`, "g");

/** How long one stop may take in all, short of the 15 seconds the hook declares: past that Claude Code drops the answer with the process. */
export const STOP_MS = 12_000;

/**
 * The marks a transcript's tail already holds, from an ask or a record.
 *
 * Anything but text, which is what an unreadable transcript's tail is, holds
 * none: the worst that costs is one more ask, where a mark read that was
 * never there would skip work nobody checked.
 */
export function askedMarksIn(tail) {
  const marks = new Set();
  if (typeof tail !== "string") return marks;
  for (const [, list] of tail.matchAll(MARKS_READ)) {
    for (const mark of list.trim().split(" ")) marks.add(mark);
  }
  return marks;
}

/** What a Stop hook asked, by the one line of a transcript that records it, or null where the line is no such record. */
function askIn(line) {
  // The transcript also holds each request as it was sent, with every hook's words in it and after the last of them.
  if (!line.includes('"isMeta":true') && !line.includes('"hookEvent":"Stop"')) return null;
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  const { type, attachment, message } = entry ?? {};
  if (type === "attachment") return attachment?.type === "hook_additional_context" && attachment.hookEvent === "Stop" ? [attachment.content].flat().join("\n") : null;
  const said = type === "user" && entry.isMeta === true ? message?.content : null;
  const text = Array.isArray(said) ? said.map((block) => block?.text ?? "").join("\n") : said;
  return typeof text === "string" && text.startsWith(FEEDBACK) ? text : null;
}

/**
 * What Stop hooks asked by a transcript's tail, each with where its record
 * starts, the last one first.
 *
 * Found from the end, each spelling by a cursor of its own: the tail runs to
 * 64 MiB, and one nowhere in it is searched for once.
 */
function* asksIn(tail) {
  const before = (text, at) => (at === 0 ? -1 : tail.lastIndexOf(text, at - 1));
  let block = tail.lastIndexOf(FEEDBACK);
  let context = tail.lastIndexOf(CONTEXT);
  while (block !== -1 || context !== -1) {
    const at = Math.max(block, context);
    const start = tail.lastIndexOf("\n", at) + 1;
    const end = tail.indexOf("\n", at);
    const text = askIn(tail.slice(start, end === -1 ? tail.length : end));
    if (text !== null) yield { start, text };
    // Past the whole record, which can hold the words more than once.
    if (block >= start) block = before(FEEDBACK, start);
    if (context >= start) context = before(CONTEXT, start);
  }
}

/**
 * What this hook asked at the last stop some hook continued, by a transcript's
 * tail: the text of its ask, which of the two checks it held, and whether
 * another hook asked at that stop too. Null where this hook asked nothing there.
 *
 * `stop_hook_active` says some hook continued the turn, not which one, and
 * recording after another hook's ask would mark a file checked that no search
 * read. A `/goal` is such a hook, and one that asks at every stop.
 */
export function lastAskIn(tail) {
  if (typeof tail !== "string") return null;
  let ours = null;
  let others = false;
  let later = null;
  for (const { start, text } of asksIn(tail)) {
    // The model answered between the two, so the earlier one was asked at an earlier stop.
    if (later !== null && tail.slice(start, later).includes(ASSISTANT)) break;
    later = start;
    const [reuse, style] = [REUSE_OPENING, STYLE_OPENING].map((opening) => text.includes(opening));
    if (!reuse && !style) others = true;
    else ours ??= { text, reuse, style };
  }
  return ours && { ...ours, others };
}

/**
 * Whether the turn a stop ends was opened by the result of a subagent launched
 * after this hook's last ask: a search run in the background returns as a task
 * notification, a turn of its own, and what that turn writes is the check's own
 * fix, which the stop records as the stop right after a block does.
 */
export function resumedByReuseIn(tail) {
  if (typeof tail !== "string") return false;
  const ask = asksIn(tail).find((one) => one.text.includes(REUSE_OPENING));
  if (ask === undefined) return false;
  const after = tail.indexOf("\n", ask.start);
  const { opened, launched } = turnOpenersIn(after === -1 ? "" : tail.slice(after + 1));
  const last = opened.at(-1) ?? null;
  return last !== null && launched.has(last) && !opened.includes(null);
}

/**
 * What the transcript says of this session before its change is read: when it
 * began, when this turn and the last stop before it were, and the calls it
 * made. Null where it cannot be read.
 *
 * Both halves of "once per change, and only this session's work" are read off
 * the transcript: this, and what the session was already asked. One that cannot
 * be read says neither, so nothing is asked. Asking anyway blocked every turn,
 * a question included, over a tree left dirty before the session, since no ask
 * it made was ever recorded anywhere it could read back.
 */
function sessionIn(path) {
  let tail = transcriptTail(path, TRANSCRIPT_MOST);
  const text = tail?.text ?? null;
  const said = { turnStart: turnStartIn(text), calls: toolCallsIn(text), lastStop: lastStopIn(text) };
  // Under the bound the tail is the whole transcript and the start is read off it; past it the head
  // is read apart, after the tail is let go, so two 64 MiB buffers are never held at once, and
  // nothing holds the tail across the git reads.
  let since = tail?.start === 0 ? sessionStartIn(tail.text) : undefined;
  tail = null;
  if (since === undefined) since = sessionStart(path);
  return since === null ? null : { ...said, since };
}

/**
 * What the end of a turn is answered about the source it added, or nothing
 * (A91): one block per change, naming each file as it stands, with what the
 * code index already holds nearest the names it declares (A126), and beneath
 * it the claims the new lines break (A131).
 *
 * `checkouts` are the mapped checkouts the stop reads, each with the prefix its
 * files are named under, `own` the one the session sits in, whose index
 * `find` run from the session's directory reads, or null, and `search` whether
 * the user left the search on: off, the claims are judged and handed back alone.
 *
 * The transcript is read as a tail, twice: before the git reads, for the
 * session's start and its tool calls, and after them, for what another stop
 * asked or recorded meanwhile (A116). Under `TRANSCRIPT_MOST` the tail is the
 * whole transcript, so the session's start is read off it and the head is not
 * opened again; only a larger transcript reads its head apart.
 */
export async function stopAnswer(checkouts, payload, { own = null, search = true } = {}) {
  const started = performance.now();
  const session = sessionIn(payload.transcript_path);
  // With no call that could have written, nothing in the tree is this session's, and git has nothing to be asked.
  if (session === null || session.calls.length === 0) return {};
  // One git deadline for the whole stop, however many checkouts it reads.
  const gitBy = started + STOP_GIT_MS;
  const read = await Promise.all(checkouts.map(async (c) => ({ ...c, change: await sessionChange(c.root, { ...session, gitBy }) })));
  const changed = read.filter((c) => c.change !== null);
  if (changed.length === 0) return {};
  // Read again past the git reads, which take seconds: an ask or a record
  // another stop wrote meanwhile covers this change.
  const after = transcriptTail(payload.transcript_path, TRANSCRIPT_MOST)?.text ?? null;
  const ask = payload.stop_hook_active === true ? lastAskIn(after) : resumedByReuseIn(after) ? { reuse: true, style: false, others: false } : null;

  const asked = askedMarksIn(after);
  // Started before this process reads a line, since the judge works in one of its own meanwhile.
  const judging = judged(changed, { since: session.lastStop, by: started + STOP_MS });
  const fresh = search ? (await reusable(changed)).filter((file) => !asked.has(file.mark)) : [];
  const style = await judging;
  if (ask === null) return asking(fresh, style, asked, own);
  // Where another hook asked too, a file this one's ask did not name was written for that hook, and no search has read it.
  const left = ask.others ? fresh.filter((file) => !searchedFor(ask, file)) : [];
  return { ...settled(fresh.filter((file) => !left.includes(file)), style, ask), ...(await asking(left, { broken: [] }, asked, own)) };
}

/** Whether an ask had this file searched. The broken claims beneath it name files too, and no search reads those. */
const searchedFor = (ask, file) => ask.reuse && ask.text.split(STYLE_OPENING)[0].includes(` ${reasonPath(file.path)}:`);

/** The files of every checkout the reuse check asks about, each named from the session's directory. */
async function reusable(checkouts) {
  // One parse budget for the whole stop.
  const parsing = { deadline: null };
  const files = [];
  for (const { change, prefix } of checkouts) files.push(...(await reusableIn(change, parsing)).map((file) => ({ ...file, path: prefix + file.path })));
  return files;
}

/** How many files were judged against their own checkout's map, and the claims their new lines break. */
async function judged(checkouts, { since, by }) {
  const answers = await Promise.all(checkouts.map(async ({ root, prefix, change }) => {
    const { files, broken } = await brokenClaims(root, change, { since, by });
    return { files, broken: broken.map((claim) => ({ ...claim, path: prefix + claim.path })) };
  }));
  return { files: answers.reduce((n, a) => n + a.files, 0), broken: answers.flatMap((a) => a.broken) };
}

/**
 * How the turn is to end. Left out, the last message a person read was about
 * the search and what each query returned, and not about what they had asked for.
 */
const CLOSING =
  "When that is done, close with your answer to what the user asked for, as you would have given it without this check, and at most one sentence on the check: what it changed, or that nothing needed to. Never report a search that did not run.";

/** The one block a change draws: the reuse ask, with the broken claims beneath it, or whichever of the two has something to say. */
async function asking(fresh, { broken }, asked, own) {
  const untold = broken.filter((claim) => !asked.has(claim.mark));
  const parts = [];
  if (fresh.length > 0) parts.push(await reuseAsk(fresh, own));
  if (untold.length > 0) parts.push(styleReason(untold));
  // Not `decision: "block"`: that shows a person a red "Stop hook error" for a turn nothing failed in, and is sent to the model twice.
  return parts.length === 0 ? {} : { hookSpecificOutput: { hookEventName: "Stop", additionalContext: [...parts, CLOSING].join("\n\n") } };
}

async function reuseAsk(fresh, own) {
  // Only for the one checkout the session sits in, where `find` run from its directory reads that checkout's index.
  const { usableIndex } = await import("./index-home.mjs");
  const usable = own !== null ? usableIndex(own, { readMost: REUSE_INDEX_BYTES }) : null;
  const finder = finderFor(usable);
  // Where the reason cannot name `find`, it is A123's word for word (A124), so it names no candidate either.
  const closest = finder === null || usable.index === null ? null : closestTo(usable.index, fresh);
  return reuseReason(fresh, { finder, closest });
}

/**
 * The record of what an ask left, which also keeps it from being asked about
 * again. A check speaks where the ask held it: a search that never ran
 * found nothing. Except of a claim the fix itself broke, which nobody would
 * otherwise be told of.
 */
function settled(fresh, style, ask) {
  const parts = [];
  if (ask.reuse && fresh.length > 0) parts.push(reuseRecord(fresh));
  if (style.files > 0 && (ask.style || style.broken.length > 0)) parts.push(styleRecord(style));
  return parts.length === 0 ? {} : { systemMessage: parts.join("; ") };
}
