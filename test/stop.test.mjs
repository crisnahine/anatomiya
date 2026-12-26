import { test } from "node:test";
import assert from "node:assert/strict";
import childProcess, { spawnSync } from "node:child_process";
import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";

import { clean, dim, facts, swallow } from "./map-fixture.mjs";
import { scriptGit } from "./git-script.mjs";
import { repository } from "./repository.mjs";
import { ended, notification, prompted, toolCall, transcript } from "./transcript.mjs";
import { FACTS_PATH } from "../plugins/anatomiya/lib/facts.mjs";
import { runReuse } from "../plugins/anatomiya/lib/hook-verbs.mjs";
import { REUSE_MARK, REUSE_OPENING } from "../plugins/anatomiya/lib/reuse.mjs";
import { askedMarksIn } from "../plugins/anatomiya/lib/stop.mjs";
import { STYLE_MARK, STYLE_OPENING } from "../plugins/anatomiya/lib/style.mjs";
import { ANATOMIYA } from "../scripts/plugins.mjs";

const STATE = "module-level bindings are const";
const CATCHES = "catch blocks use the error they caught";
const PERFECT = "(all 60 baseline sites conform)";

// A line that breaks a claim and defines nothing callable, so only the style check has something to say of it.
const LET = "export let total = 0;\n";
const CONST = "export const total = 0;\n";

/** A repository whose map states two claims on a perfect baseline, and a session a minute old whose one call runs throughout. */
function session(t) {
  const made = repository(t, { prefix: "anatomiya-stop-" });
  made.write("src/a.ts", clean(2));
  const sha = made.commit("init");
  facts(made.dir, { sha, dimensions: [dim(), dim({ key: "module_state_const" })], layout: { tests: [], roots: [] } });
  const path = transcript(t, [prompted(new Date(Date.now() - 60_000)), ...toolCall("toolu_w0", Date.now() - 59_000, Date.now() + 600_000)]);
  const append = (...entries) => writeFileSync(path, readFileSync(path, "utf8") + entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
  const answer = (extra = {}) => runReuse(made.dir, { hook_event_name: "Stop", cwd: made.dir, stop_hook_active: false, transcript_path: path, ...extra });
  return { ...made, path, append, answer };
}

/** What a stop hands the session. */
const said = (answer) => answer.hookSpecificOutput?.additionalContext;

// What Claude Code writes of a stop: a block's reason as a meta user message, the context one adds and its `systemMessage` as attachments.
const blocked = (reason) => ({ type: "user", isMeta: true, message: { role: "user", content: `Stop hook feedback:\n${reason}` } });
const asked = (text) => ({ type: "attachment", attachment: { type: "hook_additional_context", content: [text], hookName: "Stop", toolUseID: "s", hookEvent: "Stop" } });
const recorded = (systemMessage) => ({ type: "attachment", attachment: { type: "hook_system_message", content: systemMessage, hookEvent: "Stop" } });

/** How many processes `call` forks. */
async function forksOf(call) {
  const real = childProcess.fork;
  let forks = 0;
  childProcess.fork = (...args) => {
    forks++;
    return real(...args);
  };
  syncBuiltinESMExports();
  try {
    await call();
    return forks;
  } finally {
    childProcess.fork = real;
    syncBuiltinESMExports();
  }
}

test("where both checks have something to say there is one reason, the search first and the broken claims beneath it", async (t) => {
  const { write, answer } = session(t);
  write("src/new.ts", swallow(1));
  const whole = await answer();

  // Neither a `decision` nor a `reason`, which would show a person an error.
  assert.deepEqual(Object.keys(whole), ["hookSpecificOutput"]);
  const { hookEventName, additionalContext: reason, ...rest } = whole.hookSpecificOutput;
  assert.equal(hookEventName, "Stop");
  assert.deepEqual(rest, {});
  assert.ok(reason.startsWith(REUSE_OPENING), reason);
  const [search, style, closing, ...more] = reason.split("\n\n");
  assert.deepEqual(more, []);
  assert.match(closing, /^When that is done, close with your answer to what the user asked for, .*at most one sentence on the check/, "once, beneath both");
  assert.match(search, new RegExp(`\\(${REUSE_MARK} [0-9a-f]{12}\\)$`));
  assert.ok(style.startsWith(`${STYLE_OPENING}:\n- src/new.ts:1: ${CATCHES} ${PERFECT}\nChange each`), style);
  assert.match(style, new RegExp(`\\(${STYLE_MARK} [0-9a-f]{12}\\)$`));
});

test("where only a claim is broken the block holds only that, and starts no subagent", async (t) => {
  const { write, answer } = session(t);
  write("src/total.ts", LET);
  const reason = said(await answer());

  assert.ok(reason.startsWith(`${STYLE_OPENING}:\n- src/total.ts:1: ${STATE} ${PERFECT}\n`), reason);
  assert.doesNotMatch(reason, /subagent|reuse check/);
});

/** What a stop answers with the plugin's `reuse_check` option handed to the hook as `value`. */
async function withOption(value, answer) {
  const before = process.env.CLAUDE_PLUGIN_OPTION_REUSE_CHECK;
  process.env.CLAUDE_PLUGIN_OPTION_REUSE_CHECK = value;
  try {
    return await answer();
  } finally {
    if (before === undefined) delete process.env.CLAUDE_PLUGIN_OPTION_REUSE_CHECK;
    else process.env.CLAUDE_PLUGIN_OPTION_REUSE_CHECK = before;
  }
}

test("with the reuse check turned off no search is asked for, and a broken claim is handed back all the same", async (t) => {
  const { write, append, answer } = session(t);
  write("src/new.ts", clean(1));
  assert.ok(said(await answer()).startsWith(REUSE_OPENING), "the control: on is what no option means");
  for (const on of ["true", "", "maybe"]) assert.ok(said(await withOption(on, answer)).startsWith(REUSE_OPENING), on);
  for (const off of ["false", "False", "0", "no", "off"]) assert.deepEqual(await withOption(off, answer), {}, off);

  write("src/new.ts", clean(1) + swallow(1));
  const reason = said(await withOption("false", answer));
  assert.ok(reason.startsWith(`${STYLE_OPENING}:\n- src/new.ts:2: `), reason);
  assert.doesNotMatch(reason, /subagent|reuse check/);

  append(asked(reason));
  write("src/new.ts", clean(2));
  const { systemMessage } = await withOption("false", () => answer({ stop_hook_active: true }));
  assert.equal(systemMessage, "anatomiya judged 1 changed file against the map, and no new line breaks it");
});

test("where no claim is broken the reason is the search's alone", async (t) => {
  const { write, answer } = session(t);
  write("src/new.ts", clean(1));
  const reason = said(await answer());
  assert.ok(reason.startsWith(REUSE_OPENING));
  assert.doesNotMatch(reason, new RegExp(STYLE_MARK));
});

test("the stop after a block records what was judged, and that nothing is broken once it is fixed", async (t) => {
  const { write, append, answer } = session(t);
  write("src/total.ts", LET);
  append(asked(said(await answer())));
  write("src/total.ts", CONST);
  assert.deepEqual(await answer({ stop_hook_active: true }), { systemMessage: "anatomiya judged 1 changed file against the map, and no new line breaks it" });
});

test("a line left with a reason is named in the record, and not handed back again whatever else its file gains", async (t) => {
  const { write, append, answer } = session(t);
  write("src/total.ts", LET);
  const reason = said(await answer());
  append(asked(reason));
  const { systemMessage } = await answer({ stop_hook_active: true });
  assert.match(systemMessage, new RegExp(`^anatomiya judged 1 changed file against the map; breaking it now: src/total\\.ts:1: ${STATE} \\(all 60 baseline sites conform\\) \\(${STYLE_MARK} [0-9a-f]{12}\\)$`));
  assert.deepEqual([...askedMarksIn(systemMessage)], [...askedMarksIn(reason)]);

  append(recorded(systemMessage), ended(), prompted());
  write("src/total.ts", `// A note above it.\n${LET}`);
  assert.deepEqual(await answer(), {}, "the same line, one further down");

  write("src/total.ts", `${LET}export let seen = 0;\n`);
  const again = await answer();
  assert.match(said(again), /- src\/total\.ts:2: /);
  assert.doesNotMatch(said(again), /- src\/total\.ts:1: /, "only the new one is handed back");
});

test("the record speaks of the check the block asked for, and of a claim the fix itself broke", async (t) => {
  const { write, append, answer } = session(t);
  write("src/new.ts", clean(1));
  append(asked(said(await answer())));
  write("src/new.ts", clean(2));
  const settled = await answer({ stop_hook_active: true });
  assert.match(settled.systemMessage, /^anatomiya checked 1 changed file for existing functions \(anatomiya reuse check [0-9a-f]{12}\)$/);

  write("src/new.ts", clean(2) + swallow(1));
  const { systemMessage } = await answer({ stop_hook_active: true });
  assert.match(systemMessage, /^anatomiya checked 1 changed file for existing functions .*; anatomiya judged 1 changed file against the map; breaking it now: src\/new\.ts:3: /);
});

test("the stop after a block of broken claims alone marks no file as searched", async (t) => {
  const { write, append, answer } = session(t);
  write("src/total.ts", LET);
  append(asked(said(await answer())));
  write("src/total.ts", `${CONST}${clean(1)}`);
  const { systemMessage } = await answer({ stop_hook_active: true });
  assert.doesNotMatch(systemMessage, new RegExp(REUSE_MARK), "no search ran, so none is recorded");

  append(recorded(systemMessage), ended(), prompted());
  assert.ok(said(await answer()).startsWith(REUSE_OPENING), "and the function the fix added is asked about at the next stop");
});

test("a stop another hook continued still hands back a broken claim, once", async (t) => {
  const { write, append, answer } = session(t);
  write("src/total.ts", LET);
  append(blocked("the linter failed"));
  const asking = await answer({ stop_hook_active: true });
  assert.match(said(asking), /- src\/total\.ts:1: /);
  append(asked(said(asking)), blocked("the linter failed"));
  assert.equal(said(await answer({ stop_hook_active: true })), undefined);
});

test("a file the ask named only for a broken claim is asked about when another hook has a function written in it", async (t) => {
  const { write, append, answer } = session(t);
  write("src/new.ts", clean(1));
  write("src/total.ts", LET);
  const first = said(await answer());
  assert.match(first, /added functions: src\/new\.ts:1/);
  assert.match(first, /- src\/total\.ts:1: /);
  append(asked(first), blocked("the goal is not met: write the total"));
  write("src/total.ts", CONST + clean(1));

  const second = await answer({ stop_hook_active: true });
  assert.match(said(second) ?? "", /added functions: src\/total\.ts:1-2/);
  assert.doesNotMatch(second.systemMessage, /for existing functions/);
});

test("the turn a background search's result opens is recorded, broken claims with it", async (t) => {
  const { write, append, answer } = session(t);
  write("src/new.ts", swallow(1));
  append(asked(said(await answer())), ...toolCall("toolu_search", Date.now(), Date.now() + 1, { name: "Agent" }), ended());
  write("src/new.ts", swallow(2));
  append({ ...notification("toolu_search", Date.now(), "user"), isMeta: undefined });
  const { decision, systemMessage } = await answer();
  assert.equal(decision, undefined);
  assert.match(systemMessage, /^anatomiya checked 1 changed file for existing functions .*; anatomiya judged 1 changed file against the map; breaking it now: src\/new\.ts:1: .*; src\/new\.ts:2: /);
});

test("a turn that saved no source file starts no judge, and one that did is judged on what it saved", async (t) => {
  const { dir, write, append, answer } = session(t);
  write("src/total.ts", LET);
  // Saved, and read by the stop that ended its turn, before the person spoke again.
  const past = new Date(Date.now() - 30_000);
  utimesSync(join(dir, "src/total.ts"), past, past);
  append(ended(new Date(Date.now() - 20_000)), prompted(new Date(Date.now() - 10_000)));
  assert.equal(await forksOf(async () => assert.deepEqual(await answer(), {})), 0);

  write("src/item.ts", "export let seen = 0;\n");
  const reason = said(await answer());
  assert.match(reason, /- src\/item\.ts:1: /);
  assert.doesNotMatch(reason, /src\/total\.ts/);
});

test("a session with no call that could have written is answered with git asked nothing", async (t) => {
  // git's walk for untracked files is most of a stop on a large tree, and a question answered in words paid for it too.
  const { dir, write, answer } = session(t);
  write("src/total.ts", LET);
  const reads = scriptGit(t);
  const began = prompted(new Date(Date.now() - 60_000));
  const [call, result] = toolCall("toolu_e0", Date.now() - 59_000, Date.now() + 600_000, { name: "Edit" });
  call.message.content[0].input.file_path = join(dir, "src/total.ts");
  result.message.content[0].is_error = true;

  for (const [what, entries] of [["no call", [began, ended()]], ["one refused edit", [began, call, result, ended()]]]) {
    assert.deepEqual(await answer({ transcript_path: transcript(t, entries) }), {}, what);
    assert.deepEqual(reads(), [], what);
  }
  assert.match(said(await answer()), /- src\/total\.ts:1: /, "the control: a call was open while the file was saved");
  assert.notDeepEqual(reads(), []);
});

test("what an interrupted turn wrote, and a subagent saved between two turns, is judged at the next stop", async (t) => {
  const { dir, write, append, answer } = session(t);
  append(ended(new Date(Date.now() - 40_000)), prompted(new Date(Date.now() - 35_000)));
  write("src/total.ts", LET);
  const during = new Date(Date.now() - 30_000);
  utimesSync(join(dir, "src/total.ts"), during, during);
  // No "end_turn" between the two prompts: the first turn never reached a stop.
  append(prompted(new Date(Date.now() - 10_000)));
  assert.match(said(await answer()), /- src\/total\.ts:1: /);
});

test("what the turn committed is judged against the commit it began on", async (t) => {
  const { write, commit, answer } = session(t);
  write("src/a.ts", clean(2) + LET);
  commit("the turn's own");
  const reason = said(await answer());
  assert.match(reason, /- src\/a\.ts:3: /);
});

test("a generated file, a migration and another person's save are not judged", async (t) => {
  const { dir, write, append, answer } = session(t);
  write("src/gen.ts", `// @generated\n${LET}`);
  write("src/migrations/0001_totals.ts", LET);
  write("src/theirs.ts", LET);
  const before = new Date(Date.now() - 3_600_000);
  utimesSync(join(dir, "src/theirs.ts"), before, before);
  assert.deepEqual(await answer(), {});

  write("src/mine.ts", LET);
  assert.match(said(await answer()), /^[^\n]*\n- src\/mine\.ts:1: .*\nChange/, "the control: that one alone");
  append(ended());
});

test("a map that cannot be read, or a merge left unfinished, leaves the stop as it was", async (t) => {
  const { dir, git, write, answer } = session(t);
  write("src/total.ts", LET);
  const map = readFileSync(join(dir, FACTS_PATH), "utf8");
  writeFileSync(join(dir, FACTS_PATH), map.replace('"areas"', '"arears"'));
  assert.deepEqual(await answer(), {});
  writeFileSync(join(dir, FACTS_PATH), map);
  assert.match(said(await answer()), /total\.ts/, "the control");

  writeFileSync(join(dir, ".git", "MERGE_HEAD"), git("rev-parse", "HEAD"));
  assert.deepEqual(await answer(), {});
});

test("the declared hook hands back a broken claim once, records it, and is quiet after", (t) => {
  const { dir, write, path, append } = session(t);
  write("src/total.ts", LET);
  const stop = (active = false) => {
    const input = JSON.stringify({ hook_event_name: "Stop", cwd: dir, stop_hook_active: active, transcript_path: path });
    const run = spawnSync(process.execPath, [join(ANATOMIYA, "bin", "anatomiya.mjs"), "reuse"], { cwd: dir, input, encoding: "utf8", timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout);
  };
  const first = stop();
  assert.deepEqual(Object.keys(first), ["hookSpecificOutput"]);
  append(asked(said(first)));
  const second = stop(true);
  assert.match(second.systemMessage, /breaking it now: src\/total\.ts:1: /);
  append(recorded(second.systemMessage), ended(), prompted());
  assert.deepEqual(stop(), {});
});
