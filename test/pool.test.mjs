import { test } from "node:test";
import assert from "node:assert/strict";
import { needsPathControl, needsPosixPaths, needsShebang, needsTmpdirVariable, removeTree } from "./platform.mjs";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os, { tmpdir } from "node:os";
import { join } from "node:path";
import { createPool, defaultPoolSize, rssOf, GUARDS } from "../plugins/anatomiya/lib/pool.mjs";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";

function file(dir, name, body) {
  const abs = join(dir, name);
  writeFileSync(abs, body);
  return { rel: name, abs, lang: name.endsWith("tsx") ? "jsx" : "js" };
}

// A failed assertion must not leave forked workers behind: node --test waits on
// the child processes and the run hangs instead of reporting the failure.
async function withPool(opts, body) {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-pool-"));
  const pool = createPool(opts);
  try {
    await body(pool, dir);
  } finally {
    await pool.close();
    await removeTree(dir);
  }
}

test("a file that kills the parser costs one file, not the run", async () => {
  await withPool({ size: 2 }, async (pool, dir) => {
    const good1 = file(dir, "a.ts", "export const a = 1\n");
    // Deep nesting is what was measured taking oxc down with an uncatchable
    // SIGSEGV from inside parseSync.
    const bomb = file(dir, "bomb.ts", "const x = " + "[".repeat(60000) + "1" + "]".repeat(60000) + "\n");
    const good2 = file(dir, "b.ts", "export function b() { return 2 }\n");

    const [r1, rb, r2] = await Promise.all([pool.parse(good1), pool.parse(bomb), pool.parse(good2)]);

    assert.equal(r1.ok, true, "a healthy file before the bomb still parses");
    assert.equal(r2.ok, true, "a healthy file after the bomb still parses");
    assert.equal(rb.ok, false, "the bomb is charged as a failure");
    // Without this the test still passes if oxc merely throws, which would no
    // longer be a test of process containment.
    assert.equal(rb.crashed, true, "the bomb died uncatchably, the process boundary caught it");
    // On a fast machine the bomb dies by itself (one attempt, poison); on a
    // loaded runner the wall clock kills it first, and a timer kill beside
    // another parse is retried once by design. Which happened is in the error, so the pin follows it.
    if (rb.error.includes("timed out twice")) {
      assert.equal(rb.attempts, 2, "a wall-clock kill was retried once, then charged");
    } else {
      assert.equal(rb.attempts, 1, "a file that killed the worker itself is poison, and gets one attempt");
    }
    assert.equal(rb.rel, bomb.rel, "the failure is keyed by the file that caused it");

    // The pool must still be usable afterwards.
    const after = await pool.parse(file(dir, "c.ts", "export const c = 3\n"));
    assert.equal(after.ok, true, "the pool recovered");
  });
});

test("a parse the wall clock killed while it ran alone is charged without a retry", async () => {
  // The retry offers a parse with nothing beside it (B3). One that already had
  // that and was killed would only spend the clock again: retries run one at a
  // time, so each such file added its whole timeout to the scan. A 1ms guard
  // kills every parse of a file this large, and a tiny file here raced the timer
  // against a warm worker's sub-millisecond parse. The body stays under the
  // size cap.
  const big = Array.from({ length: 30000 }, (_, i) => `export const s${i} = ${i}`).join("\n") + "\n";

  await withPool({ size: 1, guards: { timeoutMs: 1 } }, async (pool, dir) => {
    const r = await pool.parse(file(dir, "slow.ts", big));

    assert.equal(r.ok, false);
    assert.equal(r.crashed, true, "a file the pool never read is charged, not dropped");
    assert.equal(r.attempts, 1, "a parse that ran alone is not run alone again");
    assert.match(r.error, /timed out/);
  });
});

function answered(log) {
  if (!existsSync(log)) return 0;
  return new Set(readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("end ")).map((l) => l.split(" ")[3])).size;
}

test("a parse the wall clock killed is retried alone, after the queue drains", async (t) => {
  // The batch a killed parse died in was competing for the machine (B3), so
  // its retry runs with no other parse in flight. Back on the end of the live
  // queue, six near-cap files killed in one burst were retried side by side
  // under load and all six were charged as crashed.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-retry-alone-"));
  t.after(() => removeTree(dir));
  const log = join(dir, "log");
  const preload = join(dir, "preload.mjs");
  // The first attempt at a `hang` file never returns, so the clock kills it;
  // every other parse holds its worker a moment, so overlap has room to show.
  writeFileSync(
    preload,
    `import { appendFileSync, existsSync, writeFileSync } from "node:fs";
const LOG = ${JSON.stringify(log)};
process.on("message", ({ rel }) => {
  appendFileSync(LOG, "start " + rel + " " + Date.now() + "\\n");
  if (rel.startsWith("hang") && !existsSync(LOG + "." + rel)) {
    writeFileSync(LOG + "." + rel, "");
    for (;;);
  }
  const end = Date.now() + 60;
  while (Date.now() < end);
});
const send = process.send.bind(process);
process.send = (msg, ...rest) => {
  if (msg && msg.rel) appendFileSync(LOG, "end " + msg.rel + " " + Date.now() + " " + process.pid + "\\n");
  return send(msg, ...rest);
};
`,
  );
  const files = ["hang1.ts", "hang2.ts", ...Array.from({ length: 6 }, (_, i) => `n${i}.ts`)].map((name) =>
    file(dir, name, "export const x = 1\n"),
  );

  await withPool({ size: 2, execArgv: ["--import", pathToFileURL(preload).href], guards: { timeoutMs: 1_000 } }, async (pool) => {
    // Both workers answer once first, so the two hang files start side by side:
    // a kill that ran alone is charged without a retry.
    for (let i = 0; answered(log) < 2 && i < 100; i++) {
      await Promise.all([0, 1].map((k) => pool.parse(file(dir, `w${i}-${k}.ts`, "export const w = 1\n"))));
    }
    const results = await Promise.all(files.map((f) => pool.parse(f)));
    for (const rel of ["hang1.ts", "hang2.ts"]) {
      const r = results.find((x) => x.rel === rel);
      assert.equal(r.ok, true, `${rel}: ${r.error}`);
      assert.equal(r.attempts, 2, `${rel} was killed once and answered on its retry`);
    }
  });

  // Each start paired with the end that follows it; a killed attempt has none. Placed by line, not by
  // stamp: every child appends to the one log, and two children's clocks can disagree on Windows.
  const spans = [];
  const open = new Map();
  readFileSync(log, "utf8").trim().split("\n").forEach((line, at) => {
    const [what, rel] = line.split(" ");
    if (what === "start") open.set(rel, { rel, from: at });
    else spans.push({ ...open.get(rel), to: at });
  });
  const retries = spans.filter((s) => s.rel.startsWith("hang"));
  assert.equal(retries.length, 2);
  for (const r of retries) {
    for (const s of spans) {
      if (s === r) continue;
      assert.ok(s.to < r.from || s.from > r.to, `${s.rel} ran beside the retry of ${r.rel}`);
    }
  }
});

test("a pool told not to retry charges each parse the clock killed once, beside other parses or not", async (t) => {
  // Where the time is the parser's own on that file, a second attempt alone
  // takes as long as the first, and retries run in series.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-no-retry-"));
  t.after(() => removeTree(dir));
  const log = join(dir, "log");
  const worker = join(dir, "slow-worker.mjs");
  writeFileSync(
    worker,
    `import { appendFileSync } from "node:fs";
process.on("message", ({ rel }) => {
  appendFileSync(${JSON.stringify(log)}, rel + "\\n");
  if (rel.startsWith("slow")) for (;;);
  process.send({ rel, ok: true });
});
process.send({ ready: true, engine: "stub", version: "1" });
`,
  );
  const slow = Array.from({ length: 6 }, (_, i) => `slow${i}.kt`);
  const files = [...slow, "quick0.kt", "quick1.kt"].map((name) => file(dir, name, "val x = 1\n"));
  const timeoutMs = 500;

  const pool = createPool({ size: 2, worker, engine: "stub", guards: { timeoutMs }, retryTimeouts: false });
  try {
    // Both workers answer first, so no slow file starts with the pool to itself.
    await Promise.all([0, 1].map((k) => pool.parse(file(dir, `warm${k}.kt`, "val w = 1\n"))));
    const started = Date.now();
    const results = await Promise.all(files.map((f) => pool.parse(f)));
    const elapsed = Date.now() - started;

    for (const r of results.slice(0, slow.length)) {
      assert.equal(r.crashed, true, r.rel);
      assert.equal(r.error, "parser timed out", r.rel);
      assert.equal(r.attempts, 1, `${r.rel} was run once`);
    }
    for (const r of results.slice(slow.length)) assert.equal(r.ok, true, `${r.rel}: ${r.error}`);

    const handed = readFileSync(log, "utf8").trim().split("\n");
    for (const rel of slow) assert.equal(handed.filter((x) => x === rel).length, 1, `${rel} reached a worker once`);
    // Six files over two workers is three clocks. One retry each, alone, would
    // add six more, so a run that made one takes nine clocks or longer. The six
    // between are for the three rounds of replacing killed workers, which a
    // loaded runner starts several times slower than the 34 to 53 ms measured.
    assert.ok(elapsed < (slow.length + 3) * timeoutMs, `${elapsed}ms for ${slow.length} files on a ${timeoutMs}ms clock`);
  } finally {
    await pool.close();
  }
});

test("a parse that answered is charged to one attempt", async () => {
  await withPool({ size: 1 }, async (pool, dir) => {
    const r = await pool.parse(file(dir, "fast.ts", "export const f = 1\n"));

    assert.equal(r.ok, true);
    assert.equal(r.attempts, 1);
  });
});

test("JSX in a .js file is parsed, not charged as a syntax error", async () => {
  // The worker named every file the extension did not call jsx `f.ts`, where
  // `<div` opens a type assertion. oxc recovers, the dimensions walk the
  // wreckage, and nothing reports it: 727 of react/react's 2,296 files and
  // 3,924 of next.js's 21,358 are counted this way.
  await withPool({ size: 1 }, async (pool, dir) => {
    const src = [
      "import React from 'react'",
      "",
      "export function Row({ label, onPick }) {",
      '  return <div className="wrap"><button onClick={onPick}>{label}</button></div>',
      "}",
      "",
    ].join("\n");

    const r = await pool.parse(file(dir, "Row.js", src));

    assert.equal(r.ok, true);
    assert.equal(r.errors, 0, "JSX is syntax here, not an error");
    assert.equal(r.hits.function_style.length, 1, "the declaration is counted, not lost with the tree");
  });
});

test("an angle-bracket assertion in a .ts file still parses", async () => {
  // The other half of the same choice. `<string>x` is legal TypeScript and a
  // syntax error under the JSX grammar, so the filename has to follow the
  // extension rather than always asking for the JSX-capable one.
  await withPool({ size: 1 }, async (pool, dir) => {
    const src = 'declare const raw: unknown\nexport const name = <string>raw\n';

    const r = await pool.parse(file(dir, "assert.ts", src));

    assert.equal(r.ok, true);
    assert.equal(r.errors, 0, "the assertion is syntax here, not an error");
  });
});

test("a file over the size cap is skipped without being read", async () => {
  await withPool({ size: 1 }, async (pool, dir) => {
    const big = file(dir, "big.ts", "//" + "x".repeat(5 * 1024 * 1024) + "\n");
    const r = await pool.parse(big);

    assert.equal(r.ok, false);
    assert.equal(r.skipped, true);
    assert.equal(r.program, undefined, "nothing was parsed");

    // A skip must not consume the only worker.
    const after = await pool.parse(file(dir, "small.ts", "export const s = 1\n"));
    assert.equal(after.ok, true);
  });
});

test("offsets index the same string the parser was given", async () => {
  // The tree only crosses the channel for a pool that asked for it: the scan
  // reads counts, and only the check needs nodes to report a line.
  await withPool({ size: 1, withProgram: true }, async (pool, dir) => {
    // Non-ASCII before the declaration is what makes a byte index drift: oxc
    // counts UTF-16 code units, a Buffer counts bytes.
    const src = 'const emoji = "🚀🚀🚀 héllo"\nexport function target() { return 1 }\n';
    const r = await pool.parse(file(dir, "u.ts", src));

    assert.equal(r.ok, true);
    const fn = r.program.body.find((n) => n.type === "ExportNamedDeclaration");
    assert.ok(fn, "found the export");
    const sliced = src.slice(fn.start, fn.end);
    assert.match(sliced, /^export function target/, "string slice lands on the declaration");
    assert.equal(r.length, src.length, "the reported length is the string's, not the file's bytes");
  });
});

test("a file that cannot be read resolves instead of throwing", async () => {
  await withPool({ size: 1 }, async (pool, dir) => {
    const gone = { rel: "gone.ts", abs: join(dir, "gone.ts"), lang: "js" };
    const r = await pool.parse(gone);

    assert.equal(r.ok, false);
    assert.equal(r.rel, "gone.ts");
    assert.equal(r.error, "unreadable");

    const after = await pool.parse(file(dir, "d.ts", "export const d = 4\n"));
    assert.equal(after.ok, true, "a missing file did not consume a worker");
  });
});

test("a hostile filename reaches the parser as a path, not as an argument", needsPosixPaths, async () => {
  await withPool({ size: 1 }, async (pool, dir) => {
    // The path travels over IPC, never through a shell or an argv, so a newline
    // and a leading dash are ordinary characters.
    const newline = file(dir, "a\nb.ts", "export const a = 1\n");
    const dash = file(dir, "-r.ts", "export const b = 2\n");

    const [rn, rd] = await Promise.all([pool.parse(newline), pool.parse(dash)]);

    assert.equal(rn.ok, true);
    assert.equal(rn.rel, "a\nb.ts", "the key survives the round trip intact");
    assert.equal(rd.ok, true);
    assert.equal(rd.rel, "-r.ts");
  });
});

test("a bigint literal survives the IPC channel", async () => {
  await withPool({ size: 1, withProgram: true }, async (pool, dir) => {
    // The AST holds a real BigInt for this, and the channel serialises with
    // JSON, which throws on one.
    const r = await pool.parse(file(dir, "n.ts", "const n = 9007199254740993n\n"));

    assert.equal(r.ok, true, "a bigint literal is not charged as a parse failure");
    assert.equal(r.program.body.length, 1);
  });
});

test("every file gets a result when there are more files than workers", async () => {
  await withPool({ size: 2 }, async (pool, dir) => {
    const files = Array.from({ length: 12 }, (_, i) => file(dir, `q${i}.ts`, `export const q${i} = ${i}\n`));
    const results = await Promise.all(files.map((f) => pool.parse(f)));

    assert.equal(results.length, 12);
    assert.deepEqual(
      results.map((r) => r.rel),
      files.map((f) => f.rel),
      "each result is the one its caller asked for",
    );
    assert.ok(
      results.every((r) => r.ok),
      "the queue drained without dropping or mixing up a job",
    );
  });
});

test("closing with work outstanding resolves every caller", async () => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-pool-"));
  const pool = createPool({ size: 1 });
  try {
    const files = Array.from({ length: 6 }, (_, i) => file(dir, `c${i}.ts`, `export const c${i} = ${i}\n`));
    const pending = files.map((f) => pool.parse(f));

    await pool.close();
    // A queued job that never resolves hangs the scan, so the assertion here is
    // that this settles at all.
    const results = await Promise.all(pending);

    assert.equal(results.length, 6);
    assert.deepEqual(
      results.map((r) => r.rel),
      files.map((f) => f.rel),
    );

    const after = await pool.parse(files[0]);
    assert.equal(after.ok, false);
    assert.equal(after.error, "pool closed");

    await pool.close();
  } finally {
    await removeTree(dir);
  }
});

test("a flag on the parent that a worker cannot take does not break the pool", async (t) => {
  // `fork` passes the parent's execArgv down. `--input-type=module` is legal on
  // a parent that ran `node -e` and illegal on a child that loads a file, so
  // every worker died before it answered and the whole scan reported
  // "parser worker will not start" with the real reason nowhere in sight.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-execargv-"));
  t.after(() => removeTree(dir));
  writeFileSync(join(dir, "a.ts"), "export const x = 1\n");

  const was = process.execArgv;
  process.execArgv = [...was, "--input-type=module"];
  try {
    const pool = createPool({ size: 1 });
    try {
      const r = await pool.parse({ rel: "a.ts", abs: join(dir, "a.ts"), lang: "js" });
      assert.equal(r.ok, true, r.error || "the worker started despite the parent's flag");
    } finally {
      await pool.close();
    }
  } finally {
    process.execArgv = was;
  }
});

test("a worker that dies before answering reports what it printed", async (t) => {
  // The pool pipes the worker's stderr and used to read none of it, so the one
  // place the real cause is written was discarded and every failure read the
  // same. `execArgv` is an option so the condition is reachable from a test.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-stderr-"));
  t.after(() => removeTree(dir));
  writeFileSync(join(dir, "a.ts"), "export const x = 1\n");

  const pool = createPool({ size: 1, execArgv: ["--nonsense-flag-that-does-not-exist"] });
  try {
    const r = await pool.parse({ rel: "a.ts", abs: join(dir, "a.ts"), lang: "js" });
    assert.equal(r.ok, false);
    assert.match(r.error, /parser worker will not start/);
    assert.match(r.error, /nonsense-flag/, "the worker's own words reach the caller");
  } finally {
    await pool.close();
  }
});

test("a worker that starts and never says ready is killed on a clock, and the pool fails rather than hangs", async (t) => {
  // A queued file is handed only to a worker that said ready, and nothing
  // timed the wait: a worker stalled in its own startup (a native binding
  // blocked on a network filesystem, a preload that never settles) left every
  // file queued and the scan waiting forever. The stall is reached through
  // `execArgv`: a preload whose top-level await never settles, with a timer
  // holding the process open, is a worker that started and never answers.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-noready-"));
  t.after(() => removeTree(dir));
  writeFileSync(join(dir, "a.ts"), "export const x = 1\n");
  const stall = "data:text/javascript,setInterval(()=>{},1e6);await new Promise(()=>{})";

  const pool = createPool({ size: 1, execArgv: ["--import", stall], guards: { readyTimeoutMs: 300 } });
  try {
    const started = Date.now();
    const r = await pool.parse({ rel: "a.ts", abs: join(dir, "a.ts"), lang: "js" });
    assert.equal(r.ok, false);
    assert.equal(r.crashed, true, "no parser answered, which is the crash A13 reads as a blind run");
    assert.match(r.error, /^parser worker will not start: no ready answer in 300ms/);
    assert.ok(Date.now() - started < 10_000, "bounded by the ready clock times the stillborn limit");
  } finally {
    await pool.close();
  }
});

test("a pool given another worker module forks that one and reports its engine", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-stub-worker-"));
  t.after(() => removeTree(dir));
  const worker = join(dir, "stub-worker.mjs");
  writeFileSync(
    worker,
    `process.on("message", ({ rel }) => {
  process.send({ rel, ok: true, hits: {}, facets: { testRunner: null, testCalls: false }, errors: 0 });
});
process.send({ ready: true, engine: "stub", version: "1" });
`,
  );
  // Not JavaScript, so an answer of ok came from the stub and not from oxc.
  const files = ["a.py", "b.py", "c.py"].map((name) => file(dir, name, "def f(:\n"));

  const pool = createPool({ size: 2, worker, engine: "stub" });
  try {
    const results = await Promise.all(files.map((f) => pool.parse(f)));

    assert.deepEqual(
      results.map(({ attempts, ...r }) => r),
      files.map((f) => ({ rel: f.rel, ok: true, hits: {}, facets: { testRunner: null, testCalls: false }, errors: 0 })),
    );
    assert.equal(pool.versions.stub, "1");
    assert.equal(pool.versions.oxc, undefined, "no oxc worker was forked");
  } finally {
    await pool.close();
  }
});

test("a worker reply that names no file is charged to the file it was handed", async (t) => {
  // Kept as sent, it landed in the caller's result map under the key `undefined`.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-malformed-worker-"));
  t.after(() => removeTree(dir));
  const worker = join(dir, "stub-worker.mjs");
  writeFileSync(worker, `process.on("message", () => process.send({ ok: true }));\nprocess.send({ ready: true, engine: "stub", version: "1" });\n`);
  const f = file(dir, "a.py", "x = 1\n");

  const pool = createPool({ size: 1, worker, engine: "stub" });
  try {
    const { attempts, ...r } = await pool.parse(f);
    assert.deepEqual(r, { rel: "a.py", ok: false, error: "malformed worker reply" });
    assert.equal(attempts, 1);
  } finally {
    await pool.close();
  }
});

test("a file a worker could not be sent is answered at once, not when the worker exits", { timeout: 30_000 }, async (t) => {
  // This worker lets go of its channel and lives on: charged only at its exit, the file waited on it.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-deaf-worker-"));
  t.after(() => removeTree(dir));
  const worker = join(dir, "stub-worker.mjs");
  // It says when it has let go, so the file is handed over only once no send can reach it.
  const gone = join(dir, "disconnected");
  writeFileSync(worker, `const { writeFileSync } = await import("node:fs");\nprocess.send({ ready: true, engine: "stub", version: "1" }, () => { process.disconnect(); writeFileSync(${JSON.stringify(gone)}, ""); });\nsetTimeout(() => {}, 60_000);\n`);

  const pool = createPool({ size: 1, worker, engine: "stub" });
  try {
    while (!existsSync(gone)) await new Promise((done) => setTimeout(done, 10));
    // The parent reads the closed channel on its next turn of the loop.
    await new Promise((done) => setTimeout(done, 50));
    const started = performance.now();
    const { attempts, ...r } = await pool.parse(file(dir, "a.py", "x = 1\n"));
    assert.deepEqual(r, { rel: "a.py", ok: false, error: "worker channel closed" });
    assert.ok(performance.now() - started < GUARDS.timeoutMs, "answered before the file's own clock ran out");
  } finally {
    await pool.close();
  }
});

test("files queued past what a worker takes are answered in the order they came, and a close answers the rest", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-order-worker-"));
  t.after(() => removeTree(dir));
  const worker = join(dir, "stub-worker.mjs");
  writeFileSync(worker, `process.on("message", ({ rel }) => process.send({ rel, ok: true }));\nprocess.send({ ready: true, engine: "stub", version: "1" });\n`);
  const f = file(dir, "a.py", "x = 1\n");
  const files = Array.from({ length: 50 }, (_, i) => ({ ...f, rel: `f${i}.py` }));

  const pool = createPool({ size: 1, worker, engine: "stub" });
  const order = [];
  try {
    await Promise.all(files.map((x) => pool.parse(x).then((r) => order.push(r.rel))));
    assert.deepEqual(order, files.map((x) => x.rel));
    const late = files.map((x) => pool.parse({ ...x, rel: `late-${x.rel}` }));
    await pool.close();
    const answered = await Promise.all(late);
    assert.ok(answered.every((r) => r.rel.startsWith("late-")), "every queued file is answered under its own name");
    assert.ok(answered.some((r) => r.error === "pool closed"), "and the ones still queued at the close say so");
  } finally {
    await pool.close();
  }
});

// Bounded, because a worker that is not replaced answers nothing and the files behind it wait for ever.
test("a worker that says it cannot go on finishes its file and is replaced before it is handed another", { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-retire-worker-"));
  t.after(() => removeTree(dir));
  const worker = join(dir, "retiring-worker.mjs");
  // After its trap this stub answers nothing, as a parser whose heap is gone would answer nothing true.
  writeFileSync(
    worker,
    `let spent = false;
process.on("message", ({ rel }) => {
  if (spent) return;
  if (rel !== "a.py") return process.send({ rel, ok: true, pid: process.pid });
  spent = true;
  process.send({ rel, ok: false, error: "wasm trap", retire: true, pid: process.pid });
});
process.send({ ready: true, engine: "stub", version: "1" });
`,
  );
  const files = ["a.py", "b.py", "c.py"].map((name) => file(dir, name, "x = 1\n"));

  const pool = createPool({ size: 1, worker, engine: "stub", guards: { timeoutMs: 3_000 } });
  // Closed by the test's end and not by a `finally`: at the timeout the parses below are still waiting.
  t.after(() => pool.close());
  const [a, b, c] = await Promise.all(files.map((f) => pool.parse(f)));

  assert.deepEqual([a.rel, b.rel, c.rel], ["a.py", "b.py", "c.py"]);
  assert.equal(a.ok, false);
  assert.equal(a.error, "wasm trap", "the file that trapped keeps its own answer");
  assert.equal(b.ok, true);
  assert.equal(c.ok, true);
  for (const r of [a, b, c]) assert.notEqual(r.crashed, true, `${r.rel} is charged to no crash`);
  assert.notEqual(b.pid, a.pid, "the file queued behind the trap went to another process");
  assert.notEqual(c.pid, a.pid);
});

// A worker that waits at `held` for the `go` file, then answers and says so at `sent`. The parent holds
// its own event loop until the answer is on the pipe and the clock has passed, so the kill and the late
// answer reach the pool in the same turn, which is how a reply already sent meets a clock that just fired.
function lateWorker(dir, when) {
  const at = (name) => JSON.stringify(join(dir, name));
  const worker = join(dir, "late-worker.mjs");
  writeFileSync(
    worker,
    `import { existsSync, writeFileSync } from "node:fs";
function late(msg) {
  writeFileSync(${at("held")}, "");
  while (!existsSync(${at("go")}));
  process.send(msg, () => writeFileSync(${at("sent")}, ""));
}
process.on("message", ({ rel }) => {
  if (${when === "parse"} && rel === "slow.py" && !existsSync(${at("go")})) return late({ rel, ok: true });
  process.send({ rel, ok: true });
});
if (${when === "ready"} && !existsSync(${at("go")})) late({ ready: true, engine: "stub", version: "1" });
else process.send({ ready: true, engine: "stub", version: "1" });
`,
  );
  return worker;
}

/** Hold the loop as above, and say whether the answer was sent: a worker the clock killed before it could answer sends none. */
async function holdPastClock(dir, clockMs) {
  const [from, most] = [Date.now(), clockMs * 2 + 5_000];
  while (!existsSync(join(dir, "held"))) {
    if (Date.now() - from > most) return false;
    await new Promise((r) => setTimeout(r, 5));
  }
  // Held from the check phase, so the next turn runs the expired clock before it polls for the answer.
  return new Promise((resolve) =>
    setImmediate(() => {
      const from = Date.now();
      writeFileSync(join(dir, "go"), "");
      while (!existsSync(join(dir, "sent")) || Date.now() - from < clockMs * 2) if (Date.now() - from > most) return resolve(false);
      resolve(true);
    }),
  );
}

/** The answers a pool gives for `names` where its clock and a late worker's answer meet, on the first clock this machine is fast enough for. */
async function lateAnswers(t, when, clock, names, clocks = [200, 1_000, 5_000]) {
  for (const clockMs of clocks) {
    const dir = mkdtempSync(join(tmpdir(), "anatomiya-late-worker-"));
    t.after(() => removeTree(dir));
    const pool = createPool({ size: 1, worker: lateWorker(dir, when), engine: "stub", guards: { [clock]: clockMs }, retryTimeouts: false });
    t.after(() => pool.close());
    const answers = Promise.all(names.map((name) => pool.parse(file(dir, name, "x = 1\n"))));
    answers.catch(() => {});
    if (await holdPastClock(dir, clockMs)) return answers;
    await pool.close();
  }
  return assert.fail("the clock killed every worker before it had answered");
}

test("a worker the clock killed with its answer already sent is handed no other file", { timeout: 120_000 }, async (t) => {
  const [slow, fast] = await lateAnswers(t, "parse", "timeoutMs", ["slow.py", "fast.py"]);

  assert.equal(slow.ok, true, "the answer sent before the kill is kept");
  assert.equal(fast.ok, true, `the next file went to a live worker: ${fast.error}`);
});

test("a worker the ready clock killed with its ready already sent is handed no file", { timeout: 120_000 }, async (t) => {
  const [r] = await lateAnswers(t, "ready", "readyTimeoutMs", ["a.py"]);

  assert.equal(r.ok, true, `the file went to a live worker: ${r.error}`);
});

test("a guard the pool does not carry is refused under the engine the pool was given", () => {
  assert.throws(() => createPool({ size: 1, engine: "stub", guards: { timeoutMS: 1 } }), /timeoutMS is not one of the stub guards/);
  assert.throws(() => createPool({ size: 1, guards: { timeoutMS: 1 } }), /timeoutMS is not one of the oxc guards/);
});

test("a worker module that does not exist fails the pool as a worker that will not start", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-no-worker-"));
  t.after(() => removeTree(dir));
  const files = ["a.ts", "b.ts", "c.ts"].map((name) => file(dir, name, "export const x = 1\n"));

  const pool = createPool({ size: 2, worker: join(dir, "gone-worker.mjs"), engine: "stub" });
  try {
    const results = await Promise.all(files.map((f) => pool.parse(f)));

    for (const r of results) {
      assert.equal(r.ok, false);
      assert.equal(r.crashed, true, "no parser answered, which is a crash on every file");
      assert.match(r.error, /^parser worker will not start: /);
    }
    assert.deepEqual(results.map((r) => r.rel), files.map((f) => f.rel));
    const later = await pool.parse(files[0]);
    assert.equal(later.crashed, true, "a file asked for after the pool broke is charged the same way");
  } finally {
    await pool.close();
  }
  assert.equal((await pool.parse(files[0])).error, "pool closed");
});

test("the ready clock is a guard with a default", () => {
  assert.equal(typeof GUARDS.readyTimeoutMs, "number");
  assert.ok(GUARDS.readyTimeoutMs >= 10_000, "a cold native binding on a slow disk is not a stalled worker");
});

test("a worker that cannot be forked fails the pool with its reason, not an unhandled error", needsTmpdirVariable, async (t) => {
  // A fork that never starts emits 'error' and never 'exit', and the pool
  // listened for 'exit' only: a per-session TMPDIR that had been cleaned up
  // took `scan` down with Node's own "Unhandled 'error' event" stack and exit
  // 1, where a worker dying before it answers was already the one-line
  // "parser worker will not start". EAGAIN at a process limit and EMFILE are
  // the same event with a different code; a missing cwd is the one a test
  // can reach.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-nofork-"));
  t.after(() => removeTree(dir));
  writeFileSync(join(dir, "a.ts"), "export const x = 1\n");

  const was = process.env.TMPDIR;
  process.env.TMPDIR = join(dir, "gone");
  try {
    const pool = createPool({ size: 2 });
    try {
      const r = await pool.parse({ rel: "a.ts", abs: join(dir, "a.ts"), lang: "js" });
      assert.equal(r.ok, false);
      assert.match(r.error, /^parser worker will not start: .*ENOENT/);
      // No parser ever answered, which is the crash A13 reads as a blind run.
      // Charged as unreadable instead, the scan went on to write an overview
      // of zero areas and remove every correct area file beside it.
      assert.equal(r.crashed, true);
      const later = await pool.parse({ rel: "a.ts", abs: join(dir, "a.ts"), lang: "js" });
      assert.equal(later.crashed, true, "a file asked for after the pool broke is charged the same way");
    } finally {
      await pool.close();
    }
  } finally {
    if (was === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = was;
  }
});

test("a ps that will not return costs the poll its timeout, not the run", needsShebang, async () => {
  // F5: every subprocess here carries a timeout. Without it the guard that
  // exists to stop a runaway parse becomes the hang. Handed through the seam
  // rather than PATH, which no longer decides which `ps` runs, and as a
  // platform that polls with one, since Linux reads /proc.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-ps-"));
  writeFileSync(join(dir, "ps"), "#!/bin/sh\nsleep 30\n", { mode: 0o755 });

  const started = Date.now();
  try {
    const out = await rssOf([process.pid], GUARDS, { platform: "darwin", ps: join(dir, "ps") });
    const elapsed = Date.now() - started;

    assert.equal(out.size, 0, "a ps that answered nothing reports nothing");
    assert.ok(elapsed < 10_000, `waited ${elapsed}ms on a ps that never returns`);
  } finally {
    await removeTree(dir);
  }
});

test("a parse over the memory ceiling is killed and charged, and the same file parses under the default ceiling", async (t) => {
  // Windows has no poll, so the five-second clock is the only guard there.
  if (process.platform === "win32") return t.skip("no resident-size poll on Windows");
  const body = "export const a = [" + Array.from({ length: 40000 }, (_, i) => `{ k${i}: ${i} }`).join(",") + "];\n";

  // The clock is lifted on both pools so it cannot fail either parse: under
  // coverage on a loaded runner the second one has run past 5s.
  await withPool({ size: 1, guards: { timeoutMs: 60_000, rssBytes: 1, rssGraceMs: 0, rssPollMs: 5 } }, async (pool, dir) => {
    const r = await pool.parse(file(dir, "big.js", body));
    assert.equal(r.ok, false, "every worker is over a one-byte ceiling");
    assert.equal(r.crashed, true);
    assert.equal(r.attempts, 1, "a kill for memory is charged, not retried");
  });
  await withPool({ size: 1, guards: { timeoutMs: 60_000 } }, async (pool, dir) => {
    assert.equal((await pool.parse(file(dir, "big.js", body))).ok, true, "so the ceiling is what failed it");
  });
});

test("the memory poll bounds what it will read back", () => {
  // The same battery every other subprocess carries: a timeout and a byte
  // bound, both named rather than left to the default.
  assert.ok(Number.isFinite(GUARDS.psTimeoutMs) && GUARDS.psTimeoutMs > 0);
  assert.ok(Number.isFinite(GUARDS.psMaxBytes) && GUARDS.psMaxBytes > 0);
});

test("the poll reads a live process's resident size", async () => {
  // The guard has to work, not only fail safely: a run whose ps is fine must
  // still get a number back, or the RSS ceiling never fires on anything.
  if (process.platform === "win32") return;

  const out = await rssOf([process.pid]);

  assert.ok(out.get(process.pid) > 0, "this process has a resident size");
});

test("the poll reads a resident size on a machine with no ps on PATH", needsPathControl, async () => {
  // Slim images (node:*-slim and most devcontainers) ship no procps, and the
  // guard shelled out to `ps` through PATH and swallowed the ENOENT: measured,
  // three files a forced 1 MB ceiling killed with `ps` present all parsed with
  // it absent, and nothing said the ceiling had stood down.
  if (process.platform === "win32") return;
  const path = process.env.PATH;
  process.env.PATH = "";
  try {
    const out = await rssOf([process.pid]);

    assert.ok(out.get(process.pid) > 0, "this process has a resident size with nothing on PATH");
  } finally {
    process.env.PATH = path;
  }
});

test("where the poll runs ps, it reads the same resident size", async (t) => {
  // macOS and the BSDs still take this path, and without this case it would
  // run only on the one CI job that is not Linux.
  if (process.platform === "win32" || !existsSync("/bin/ps")) return t.skip("no /bin/ps on this machine");

  const out = await rssOf([process.pid], GUARDS, { platform: "darwin" });

  assert.ok(out.get(process.pid) > 0, "this process has a resident size");
});

test("a ps in the directory the scan runs from is never the one the guard runs", { ...needsPathControl, ...needsShebang }, async (t) => {
  // `scan .` runs from the repository, and an empty PATH entry is the current
  // directory: measured, a `ps` committed to the scanned repository ran as the
  // user, handed the workers' pids, while the guard polled.
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-planted-ps-"));
  t.after(() => removeTree(dir));
  writeFileSync(join(dir, "ps"), `#!/bin/sh\necho ran > ${JSON.stringify(join(dir, "RAN"))}\n`, { mode: 0o755 });
  const path = process.env.PATH;
  const cwd = process.cwd();
  process.env.PATH = ":";
  process.chdir(dir);
  try {
    await rssOf([process.pid]);
  } finally {
    process.chdir(cwd);
    process.env.PATH = path;
  }

  assert.equal(existsSync(join(dir, "RAN")), false, "the repository's own ps ran");
});

test("the default pool is sized off the cores this process may use, not the host's", (t) => {
  // A container limited to two cores still reports every host core in cpus(),
  // and a pool sized off that ran eight workers on two cores.
  t.mock.method(os, "cpus", () => Array.from({ length: 16 }, () => ({})));
  const cores = t.mock.method(os, "availableParallelism", () => 3);
  assert.equal(defaultPoolSize(), 2);
  cores.mock.mockImplementation(() => 1);
  assert.equal(defaultPoolSize(), 1);
  cores.mock.mockImplementation(() => 32);
  assert.equal(defaultPoolSize(), 8);
});

test("a pool closed in the tick its workers failed to start signals nothing and answers", { ...needsShebang, timeout: 60_000 }, async () => {
  const lib = new URL("../plugins/anatomiya/lib/pool.mjs", import.meta.url).href;
  const script = `
    import { closeSync, openSync } from "node:fs";
    import { createPool } from ${JSON.stringify(lib)};
    const held = [];
    try {
      for (;;) held.push(openSync("/dev/null", "r"));
    } catch {
      // Every descriptor this process may hold is open.
    }
    const pool = createPool({ size: 2 });
    const closing = pool.close();
    for (const fd of held) closeSync(fd);
    await closing;
    process.stdout.write("closed");
  `;

  // The limit is lowered for this one process, and it runs in a process group
  // of its own: the kill under test is a kill of the sender's group where the
  // guard is gone.
  const starved = spawn("sh", ["-c", 'ulimit -n 64 && exec "$0" --input-type=module -e "$1"', process.execPath, script], {
    detached: true,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let stdout = "";
  starved.stdout.on("data", (chunk) => (stdout += chunk));
  const [code, signal] = await once(starved, "close");

  assert.deepEqual({ code, signal, stdout }, { code: 0, signal: null, stdout: "closed" });
});
