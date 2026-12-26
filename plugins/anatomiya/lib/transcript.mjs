/**
 * What Claude Code's session transcript records say, read in one place: the
 * echo's deliveries and compactions, the bytes the model reads, and the
 * moments the reuse check charges a change to (A91, A92).
 *
 * The readers take text, so a hook that needs several answers off one
 * transcript reads it once. `readTail`, `readTailOf` and `readHead` in
 * `contained.mjs` stay the bounded reads under them.
 */
import { readTailOf } from "./contained.mjs";

/** The last `most` bytes of a transcript, the offsets they start and end at (a start of 0 is the whole transcript), and their lines; null where it will not read. */
export function transcriptTail(path, most) {
  const tail = readTailOf(path, most);
  if (tail === null) return null;
  let lines = null;
  return { text: tail.text, start: tail.start, end: tail.end, lines: () => (lines ??= tail.text.split("\n")) };
}

/** A JSON text as its value, a transcript line as its record, or null for text that is not JSON, a half-written last line among them. */
export function parsed(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** The record the echo starts a new window at. */
export const isCompactBoundary = (entry) => entry?.type === "system" && entry.subtype === "compact_boundary";

/**
 * Each record a compaction writes, the boundary and the summary after it: what its raw line holds, and
 * the test of the record once parsed. One row carries both, so a reader that filters lines before it
 * parses them never drops a shape the parsed test accepts.
 */
const COMPACTION_SHAPES = [
  { holds: "compact_boundary", is: (entry) => entry?.subtype === "compact_boundary" },
  { holds: '"isCompactSummary":true', is: (entry) => entry?.isCompactSummary === true },
];

/** Either record a compaction writes, which the delivery measurement counts as one event whatever the record type (A17). */
export const isCompaction = (entry) => COMPACTION_SHAPES.some((shape) => shape.is(entry));

/** Whether a line can hold a record `isCompaction` accepts, asked before the line is parsed. */
export const mayBeCompaction = (line) => COMPACTION_SHAPES.some((shape) => line.includes(shape.holds));

/**
 * What one record says about the echo: "compact" for a compaction boundary,
 * the texts of a hook's `additionalContext` for a delivery, or null.
 */
export function echoEventOf(entry) {
  if (isCompactBoundary(entry)) return "compact";
  if (entry?.type !== "attachment" || entry.attachment?.type !== "hook_additional_context") return null;
  return [].concat(entry.attachment.content ?? []).filter((text) => typeof text === "string");
}

/** The instruction files a record says Claude Code itself put in the context, each file's text without its frontmatter. */
export function instructionsIn(entry) {
  if (entry?.type !== "attachment" || entry.attachment?.type !== "instructions" || !Array.isArray(entry.attachment.files)) return [];
  return entry.attachment.files.map((file) => file?.content).filter((text) => typeof text === "string");
}

/**
 * `echoEventOf` for one transcript line. Parsed rather than searched, so a
 * tool result quoting a map is not a delivery.
 */
export function echoEvent(line) {
  if (!line.includes("compact_boundary") && !line.includes("hook_additional_context")) return null;
  return echoEventOf(parsed(line));
}

/**
 * Whether the model reads this record.
 *
 * A user or assistant message is read, and an attachment is read where it
 * carries `rendered`, which the build sets only on one that converts into a
 * message. A prompt snapshot, a hook's stdout and every bookkeeping line carry
 * none, and counted they pushed a delivery out within one tool call. The
 * CLAUDE.md files carry it, but the build places them at the head of the
 * context, ahead of the delivery they follow in the transcript.
 */
export const readByModel = (entry) =>
  entry?.type === "user" || entry?.type === "assistant" || (entry?.type === "attachment" && Array.isArray(entry.rendered) && entry.attachment?.type !== "instructions");

/**
 * The bytes one transcript line adds to the window: the whole line and its
 * newline where the model reads it, none where the build wrote it for itself.
 * A caller that has parsed the line already hands its record in.
 */
export function windowBytes(line, entry = parsed(line)) {
  return readByModel(entry) ? Buffer.byteLength(line) + 1 : 0;
}

/**
 * The moment a session's transcript began, off its head, or null where it
 * names none.
 *
 * Its first entry carrying a timestamp, which 2.1.272 writes before the first
 * prompt is answered.
 */
export function sessionStartIn(head) {
  if (typeof head !== "string") return null;
  for (const line of head.split("\n")) {
    const at = /"timestamp":"([^"]+)"/.exec(line);
    const ms = at ? Date.parse(at[1]) : NaN;
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

/** A user entry a person wrote: a tool's result, a hook's block reason and a compaction's summary are written as user entries too. */
const isPersonEntry = (entry) =>
  entry?.type === "user" && entry.isMeta !== true && entry.isCompactSummary !== true && !(Array.isArray(entry.message?.content) && entry.message.content.some((part) => part?.type === "tool_result"));

/**
 * The last record ahead of `end` that `is` accepts, and where its line starts,
 * or null. `holds` is text every such line has. Found from the end, so a long
 * session parses only the lines after the answer.
 */
function lastRecord(text, holds, is, end = text.length) {
  let at = end;
  while (at > 0 && (at = text.lastIndexOf(holds, at - 1)) !== -1) {
    const start = text.lastIndexOf("\n", at) + 1;
    const stop = text.indexOf("\n", at);
    const entry = parsed(text.slice(start, stop === -1 ? text.length : stop));
    if (is(entry)) return { entry, start };
    at = start;
  }
  return null;
}

// The entry that opened the turn: the last user entry that a person wrote, since any other would move
// the turn's start past the commits it made.
const openingOf = (tail) => (typeof tail === "string" ? lastRecord(tail, "\"user\"", isPersonEntry) : null);

const momentOf = (record) => {
  const ms = Date.parse(record?.entry.timestamp);
  return Number.isFinite(ms) ? ms : null;
};

/** The moment this turn's prompt arrived, or null where the tail names none. */
export const turnStartIn = (tail) => momentOf(openingOf(tail));

const endsTurn = (entry) => entry?.type === "assistant" && entry.isSidechain !== true && entry.message?.stop_reason === "end_turn";

/**
 * The moment an earlier turn last came to its end, or null where the tail
 * names none: what was saved since is what no stop has read yet.
 *
 * Not the turn's own start. A turn somebody interrupted never reached a stop,
 * and a subagent in the background saves its files before the notification
 * that opens the turn, so read from the start neither's work is ever judged.
 */
export function lastStopIn(tail) {
  const opening = openingOf(tail);
  return opening === null ? null : momentOf(lastRecord(tail, "\"end_turn\"", endsTurn, opening.start));
}

// The completion of a call run in the background opens with this tag, and the first id it names is the call it ends.
const NOTIFICATION = "<task-notification>";
const FINISHED_CALL = /<tool-use-id>([^<\s]+)<\/tool-use-id>/;

/** The call a task notification reports finished, where `text` opens with one, or null. */
function finishedCallOf(text) {
  return typeof text === "string" && text.trimStart().startsWith(NOTIFICATION) ? (text.match(FINISHED_CALL)?.[1] ?? null) : null;
}

/**
 * The turns these records open and the subagents they launch: for each entry
 * that opens a turn, the call a task notification reports finished, or null for
 * a person's prompt.
 */
export function turnOpenersIn(records) {
  const opened = [];
  const launched = new Set();
  if (typeof records !== "string") return { opened, launched };
  for (const line of records.split("\n")) {
    if (!line.includes("\"user\"") && !line.includes("tool_use") && !line.includes("queued_command")) continue;
    const entry = parsed(line);
    const content = entry?.message?.content;
    if (entry?.type === "assistant") {
      // The subagent tool was `Task` before `Agent`.
      for (const part of Array.isArray(content) ? content : []) if (part?.type === "tool_use" && (part.name === "Agent" || part.name === "Task")) launched.add(part.id);
      continue;
    }
    // A message that arrives while the session works is queued, not a user entry: a prompt asks again, and a
    // subagent's result answers it; any other call's result opens nothing.
    if (entry?.type === "attachment" && entry.attachment?.type === "queued_command") {
      const prompt = typeof entry.attachment.prompt === "string" ? entry.attachment.prompt : "";
      const id = finishedCallOf(prompt);
      // A notification that names no call, a forked skill's or a resumed agent's, is no person speaking.
      if (id === null ? !prompt.trimStart().startsWith(NOTIFICATION) : launched.has(id)) opened.push(id);
      continue;
    }
    if (!isPersonEntry(entry)) continue;
    const text =typeof content === "string" ? content : (Array.isArray(content) ? content : []).map((part) => part?.text ?? "").join("\n");
    opened.push(finishedCallOf(text));
  }
  return { opened, launched };
}

// The tools that write the one file they are handed, and the input that names it.
const WRITES_ONE = { Write: "file_path", Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };

/**
 * The session's tool calls in this tail, each from the moment its call was
 * written to the moment it returned, or empty where the tail stamps none.
 * `file` is the one file a call could write, on the tools that name theirs,
 * and one of those that failed or was refused wrote nothing and is left out. A
 * command that failed may have written first.
 *
 * A call run in the background returns as it starts, so it runs on to the
 * first record of its completion: the queue entry made as it ended, or the
 * notification where there is no such entry. One with no completion recorded
 * ends at its result, which misses its later writes rather than charging the
 * session with somebody else's.
 */
export function toolCallsIn(tail) {
  if (typeof tail !== "string") return [];
  const started = new Map();
  const returned = new Map();
  const finished = new Map();
  for (const line of tail.split("\n")) {
    if (!line.includes("tool_use") && !line.includes("<tool-use-id>")) continue;
    const entry = parsed(line);
    const ms = Date.parse(entry?.timestamp);
    if (!Number.isFinite(ms)) continue;
    const content = entry.message?.content;
    for (const part of Array.isArray(content) ? content : []) {
      if (part?.type === "tool_use" && typeof part.id === "string") started.set(part.id, { from: ms, file: part.input?.[WRITES_ONE[part.name]] });
      if (part?.type === "tool_result" && typeof part.tool_use_id === "string") returned.set(part.tool_use_id, { at: ms, failed: part.is_error === true });
    }
    const notice =
      entry.type === "queue-operation" ? entry.content : entry.attachment?.type === "queued_command" ? entry.attachment.prompt : entry.type === "user" ? content : null;
    // A prompt typed or pasted is queued and recorded the same way, and may quote any call's id.
    const id = finishedCallOf(notice);
    if (id !== null) finished.set(id, Math.min(finished.get(id) ?? ms, ms));
  }
  return [...started].flatMap(([id, { from, file }]) => {
    const names = typeof file === "string";
    const end = returned.get(id);
    if (end === undefined || (names && end.failed)) return [];
    return [{ from, to: Math.max(end.at, finished.get(id) ?? 0), ...(names ? { file } : {}) }];
  });
}
