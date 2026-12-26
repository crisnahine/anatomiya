import { test } from "node:test";
import assert from "node:assert/strict";

import { pairedMoves } from "../plugins/anatomiya/lib/moves.mjs";

const text = (from, to) => Array.from({ length: to - from }, (_, i) => `const value${from + i} = ${from + i};\n`).join("");
const paired = (arrived, left) => [...pairedMoves(new Map(Object.entries(arrived)), new Map(Object.entries(left)))];

test("a new file that is mostly an old one's text came from it, and one that is not came from nowhere", () => {
  assert.deepEqual(paired({ "b.ts": text(0, 20) }, { "a.ts": text(0, 20) }), [["b.ts", "a.ts"]]);
  assert.deepEqual(paired({ "b.ts": text(0, 24) }, { "a.ts": text(0, 20) }), [["b.ts", "a.ts"]], "edited after the move");
  assert.deepEqual(paired({ "b.ts": text(12, 32) }, { "a.ts": text(0, 20) }), [], "less than half is shared");
  assert.deepEqual(paired({ "b.ts": "" }, { "a.ts": "" }), [], "two empty files say nothing");
});

test("each old file is moved once, to the new one most like it", () => {
  assert.deepEqual(
    paired({ "near.ts": text(0, 18), "same.ts": text(0, 20), "other.ts": text(50, 70) }, { "a.ts": text(0, 20), "b.ts": text(51, 70) }).sort(),
    [["other.ts", "b.ts"], ["same.ts", "a.ts"]]
  );
});
