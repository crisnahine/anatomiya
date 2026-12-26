// test/mod.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { FIND_TOOL as FIND } from "../plugins/anatomiya/lib/rules.mjs";

const DECLARED = fileURLToPath(new URL("../plugins/anatomiya/hooks/hooks.json", import.meta.url));

/** Stands for Claude Code: the hooks the module adds, over a checkout with or without an index and a CLI that answers. */
async function engine({ indexed = ["/work"], copy = { root: "/work", mainRoot: "/work" }, ran = { exitCode: 0, stdout: "trimText(s)  src/a.js:1\n" } } = {}) {
  const { modules } = JSON.parse(readFileSync(DECLARED, "utf8"));
  const { register } = await import(resolve(dirname(DECLARED), modules[0]));
  const hooks = [];
  register((event, ...rest) => hooks.push({ event, hook: rest.at(-1), matcher: rest.length > 1 ? rest[0] : null }));
  const seen = { tools: [], runs: [], stats: [] };
  const $ = {
    plugin: { root: "/plugin" },
    vcs: { detect: async () => { if (copy === null) throw new Error("not a repository"); return copy; } },
    fs: { stat: async (path) => { seen.stats.push(path); if (!indexed.some((root) => path === `${root}/.claude/anatomiya/index.json.gz`)) throw new Error("ENOENT"); return { kind: "file" }; } },
    tool: { register: async (tool) => { seen.tools.push(tool); } },
    process: { run: async (argv, options) => { seen.runs.push({ argv, options }); if (ran === null) throw new Error("timed out"); return ran; } },
  };
  const fire = (event, e, result) => hooks.find((one) => one.event === event).hook($, e, async () => result);
  return { hooks, seen, start: () => fire("session.start", { cwd: "/work/src" }, { cwd: "/work/src" }), find: (words) => fire("tool.run", { tool: FIND, words }) };
}

test("where a scan left an index, find is a tool that only reads, listed from the start of the session", async () => {
  const { seen, start } = await engine();
  assert.deepEqual(await start(), { cwd: "/work/src" }, "the session starts as it would have");
  assert.deepEqual(seen.tools.map(({ name, isReadOnly, isDeferred }) => [name, isReadOnly, isDeferred]), [["find", true, false]]);
});

test("a linked worktree with no index of its own is answered from its main checkout's", async () => {
  const { seen, start } = await engine({ copy: { root: "/work-tree", mainRoot: "/work" } });
  await start();
  assert.deepEqual([seen.stats.length, seen.tools.length], [2, 1]);
});

test("with no index, or outside a repository, there is no tool and the session starts", async () => {
  for (const options of [{ indexed: [] }, { copy: null }]) {
    const { seen, start } = await engine(options);
    assert.deepEqual(await start(), { cwd: "/work/src" });
    assert.deepEqual(seen.tools, []);
  }
});

test("the words reach the CLI as arguments no shell reads, none of them as a flag", async () => {
  const { seen, find } = await engine();
  assert.deepEqual(await find("parse --base host; rm -rf '$HOME' a b c d"), { result: "trimText(s)  src/a.js:1" });
  assert.deepEqual(seen.runs[0].argv, ["node", "/plugin/bin/anatomiya.mjs", "find", "parse", "base", "host;", "rm", "rf", "'$HOME'", "a", "b"]);
  assert.ok(seen.runs[0].options.timeoutMs > 0);
});

test("no words, a failed search and one past its clock each say what to do instead", async () => {
  for (const [options, words] of [[{}, " -- "], [{ ran: { exitCode: 1, stdout: "" } }, "trim"], [{ ran: null }, "trim"]]) {
    const { find } = await engine(options);
    const { deny, result } = await find(words);
    assert.equal(result, undefined);
    assert.match(deny, /words|grep/);
  }
});

test("the module hooks the start of a session and its own tool, and nothing a person or another tool does", async () => {
  const { hooks } = await engine();
  assert.deepEqual(hooks.map(({ event, matcher }) => [event, matcher]), [["session.start", null], ["tool.run", { tool: FIND }]]);
});
