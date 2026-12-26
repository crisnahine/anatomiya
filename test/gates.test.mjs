import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as reduce from "../plugins/anatomiya/lib/reduce.mjs";
import { GATES, wilsonLower, wilsonUpper } from "../plugins/anatomiya/lib/gates.mjs";
import { assertRegistryRows } from "../plugins/anatomiya/lib/dimensions.mjs";
import { REGISTRY } from "../plugins/anatomiya/lib/registry.mjs";
import { ELIGIBLE, REFUSED } from "./fixtures/counter-pins.mjs";

const { applyGates, verdictFor, blockedFor } = reduce;

/**
 * A dimension's per-file shape as the reducer leaves it, built from per-file
 * candidate counts so a fixture states the distribution it means rather than a
 * derived number.
 */
function spread(candidatesPerFile, conformingPerFile = candidatesPerFile) {
  const candidates = candidatesPerFile.reduce((a, b) => a + b, 0);
  let sumSq = 0;
  let top = { candidates: 0, conforming: 0, leastConforming: 0 };
  candidatesPerFile.forEach((n, i) => {
    sumSq += (n / candidates) ** 2;
    const k = conformingPerFile[i];
    if (n > top.candidates) top = { candidates: n, conforming: k, leastConforming: k };
    else if (n === top.candidates) {
      top.conforming = Math.max(top.conforming, k);
      top.leastConforming = Math.min(top.leastConforming, k);
    }
  });
  return {
    candidates,
    conforming: conformingPerFile.reduce((a, b) => a + b, 0),
    effectiveFiles: candidates ? 1 / sumSq : 0,
    top,
  };
}

const dim = (o) => ({
  key: "k", claim: "c", precision: "precise",
  applicability: 10,
  files: ["a/1.ts", "a/2.ts", "b/3.ts"],
  ...spread([12, 12, 12, 12, 12]),
  exceptions: [], moreExceptions: 0, ...o,
});
const ctx = (o) => ({ authors: 3, areaFileCount: 12, areaDirCount: 2, ...o });

const paths = (n) => Array.from({ length: n }, (_, i) => (i % 2 ? `a/${i}.ts` : `b/${i}.ts`));

test("a clean dimension states a directive", () => {
  const r = applyGates(dim(), ctx());
  assert.equal(r.directive, true);
  assert.equal(r.gate, null);
});

/* --- the evidence gate --- */

test("a perfect record needs thirty-five sites before it may be stated", () => {
  // The whole behavioural claim of the bound: 34 of 34 is below 0.90 and 35 of
  // 35 is above it. Moving z moves this floor (1.645 puts it at 25 sites,
  // 2.576 at 60), and re-adding a candidate floor hides it.
  //
  // By hand, not from the module: with every site conforming the Wilson lower
  // bound is n / (n + z^2), and z^2 = 1.96^2 = 3.8416, so 34 / 37.8416 = 0.8985
  // and 35 / 38.8416 = 0.9011, either side of 0.90.
  assert.equal(Number(wilsonLower(34, 34).toFixed(4)), 0.8985);
  assert.equal(Number(wilsonLower(35, 35).toFixed(4)), 0.9011);
  assert.ok(wilsonLower(34, 34) < 0.9);
  assert.ok(wilsonLower(35, 35) >= 0.9);
  // And the gate itself, which reads the table's own ratio and z.
  assert.equal(applyGates(dim(spread([7, 7, 7, 7, 6])), ctx()).gate, "evidence", "34 of 34");
  assert.equal(applyGates(dim(spread([7, 7, 7, 7, 7])), ctx()).directive, true, "35 of 35");
  assert.equal(GATES.z, 1.96);
  assert.equal(GATES.minCandidates, undefined, "no floor below 35 can ever fire");
});

test("no dimension clears the evidence gate while failing the ninety percent definition", () => {
  // A sign flip, a dropped margin term or an epsilon of slack would state
  // conventions the repository provably does not have. The k = 0 early return
  // is pinned here too: the general form leaves 2e-17 there, a hair above the
  // ratio the bound may never exceed.
  let lowestStated = 1;
  for (let n = 1; n <= 300; n++) {
    for (let k = 0; k <= n; k++) {
      const bound = wilsonLower(k, n);
      assert.ok(bound <= k / n, `${k}/${n} bound ${bound} above its own ratio`);
      if (bound >= 0.9) {
        assert.ok(k / n >= 0.9, `${k}/${n} cleared the bound below 0.90`);
        lowestStated = Math.min(lowestStated, k / n);
      }
    }
  }
  assert.ok(lowestStated > 0.9, "the boundary itself is never reachable");
  assert.equal(wilsonLower(0, 11), 0);
});

test("a repository at exactly ninety percent conformance never states a convention, at any size", () => {
  // The bound converges to 0.90 from below forever, so volume cannot buy a
  // sloppy repository in. This is the invariant that must not move.
  const wide = applyGates(dim({ ...spread([3000, 3000, 3000, 1000], [2700, 2700, 2700, 900]) }), ctx());
  assert.equal(wide.ratio, 0.9);
  assert.equal(wide.directive, false);
  assert.equal(wide.gate, "evidence");

  const wider = applyGates(
    dim({ ...spread([300000, 300000, 300000, 100000], [270000, 270000, 270000, 90000]) }),
    ctx()
  );
  assert.equal(wider.ratio, 0.9);
  assert.equal(wider.directive, false);
  assert.equal(wider.gate, "evidence");
});

test("six perfect sites are counts, not a convention", () => {
  // The case the change exists to fix: 6 of 6 passed the old candidate floor at
  // ratio 1.00 while the true rate could plausibly be 0.61.
  const r = applyGates(dim({ ...spread([2, 2, 2]) }), ctx());
  assert.equal(r.ratio, 1);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "evidence");
  assert.equal(Number(r.bound.toFixed(4)), 0.6097);
});

test("the same conformance rate states at two hundred sites and is suppressed at twenty", () => {
  // Two identical ratios with opposite verdicts is the whole behaviour bought
  // here. A gate reading only the point ratio passes both or fails both.
  const many = applyGates(
    dim({ ...spread([40, 40, 40, 40, 40], [38, 38, 38, 38, 38]) }),
    ctx()
  );
  const few = applyGates(dim({ ...spread([4, 4, 4, 4, 4], [4, 4, 4, 4, 3]) }), ctx());

  assert.equal(many.ratio, 0.95);
  assert.equal(few.ratio, 0.95);
  assert.equal(many.directive, true);
  assert.equal(many.gate, null);
  assert.equal(few.directive, false);
  assert.equal(few.gate, "evidence");
  assert.equal(Number(many.bound.toFixed(4)), 0.9104);
  assert.equal(Number(few.bound.toFixed(4)), 0.7639);
});

test("the ratio gate reports the repository's habit and the evidence gate reports the sample", () => {
  // Two opposite diagnoses that must never print the same word: "your code is
  // inconsistent" against "your code is consistent but there is not much of
  // it". The ratio gate is arithmetically dominated by the bound, so this is
  // the only test that can prove it is still there, and that it reports first.
  const habit = applyGates(dim({ ...spread([50, 50, 50, 50], [43, 43, 42, 42]) }), ctx());
  assert.equal(habit.ratio, 0.85);
  assert.equal(habit.directive, false);
  assert.equal(habit.gate, "ratio");

  const sample = applyGates(dim({ ...spread([50, 50, 50, 50], [45, 45, 45, 45]) }), ctx());
  assert.equal(sample.ratio, 0.9);
  assert.equal(sample.directive, false);
  assert.equal(sample.gate, "evidence");
  assert.equal(Number(sample.bound.toFixed(4)), 0.8506);
});

test("no candidates at all states nothing, and divides by nothing", () => {
  // Reachable through a baseline that measured no sites. A NaN bound would
  // still suppress the directive, but it serialises to null in facts.json.
  assert.equal(wilsonLower(0, 0), 0);
  assert.equal(Number.isFinite(wilsonLower(0, 0)), true);

  const r = applyGates(dim({ candidates: 0, conforming: 0 }), ctx());
  assert.equal(r.ratio, 0);
  assert.equal(r.bound, 0);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "ratio", "the definition reports before the evidence does");
});

test("one site is not a convention", () => {
  // Several smoothing alternatives special-case small n toward optimism. A
  // single conforming site reading as a repository-wide convention is the most
  // embarrassing output available.
  assert.equal(Number(wilsonLower(1, 1).toFixed(4)), 0.2065);

  const r = applyGates(dim({ ...spread([1]) }), ctx());
  assert.equal(r.directive, false);
  assert.equal(r.gate, "evidence");
});

test("a conforming count above the candidate count fails closed with a finite number", () => {
  // Without the clamp on p, the variance term goes negative, sqrt returns NaN
  // and facts.json stores null for a field the check reads. The directive still
  // fails closed, which is why the bug would survive review.
  assert.equal(Number(wilsonLower(21, 20).toFixed(4)), 0.8389);
  assert.equal(Number.isFinite(wilsonLower(21, 20)), true);

  const r = applyGates(dim({ candidates: 20, conforming: 21 }), ctx());
  assert.equal(Number.isFinite(r.bound), true);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "evidence");
});

test("the evidence gate reads the baseline population and not today's counts", () => {
  // An agent that just wrote thirty conforming sites would otherwise push its
  // own work over the evidence line and then be judged against it (D6).
  const r = applyGates(dim(), ctx({ baseline: { candidates: 30, conforming: 30 } }));
  assert.equal(r.directive, false);
  assert.equal(r.gate, "evidence");
  assert.equal(Number(r.bound.toFixed(4)), 0.8865, "the pinned pair, not today's 60 of 60");
});

/* --- the concentration gate --- */

test("the reducer counts how many files the evidence is worth, not which file is largest", () => {
  const rels = ["a/0.ts", "a/1.ts", "a/2.ts", "a/3.ts"];
  const counts = [24, 12, 10, 2];
  const area = { langs: ["js"], files: rels.map((rel) => ({ rel, lang: "js" })) };
  const parsed = rels.map((rel, i) => ({
    rel,
    ok: true,
    hits: { swallowed_error: Array.from({ length: counts[i] }, () => ({ conforming: true })) },
  }));

  const d = reduce.reduceArea(area, parsed).find((x) => x.key === "swallowed_error");

  assert.equal(d.candidates, 48);
  assert.equal(Number(d.effectiveFiles.toFixed(4)), 2.7961);
  assert.deepEqual(d.top, { candidates: 24, conforming: 24, leastConforming: 24 });
  assert.equal(d.largestFileShare, undefined, "the share the count replaces");
});

// Ten files of one site each, one of them the odd one out, in the order given.
// Folded by the reducer itself, so the file it leaves out is the one it picks.
function tiedArea(rels, oddOne, conformingOdd) {
  const area = { langs: ["js"], files: rels.map((rel) => ({ rel, lang: "js" })) };
  const parsed = rels.map((rel) => ({
    rel,
    ok: true,
    hits: { swallowed_error: [{ conforming: rel === oddOne ? conformingOdd : !conformingOdd }] },
  }));
  return reduce.reduceArea(area, parsed).find((x) => x.key === "swallowed_error");
}

const TIED = ["a/b.ts", "a/c.ts", "a/d.ts", "a/e.ts", "a/f.ts", "b/g.ts", "b/h.ts", "b/i.ts", "b/j.ts", "b/k.ts"];

test("when files tie for the most sites, the file left out does not depend on which sorts first", () => {
  // Nine of ten single-site files conform. Leaving out a conforming one reads
  // 8 of 9 and fails; leaving out the violator reads 9 of 9 and passes. A
  // rename that moved the violator to the front stated the claim.
  const first = tiedArea(["a/a_bad.ts", ...TIED.slice(1)], "a/a_bad.ts", false);
  const last = tiedArea([...TIED.slice(1), "b/z_bad.ts"], "b/z_bad.ts", false);
  // A repository behind the area that lends it the evidence gate, so the
  // leave-one-out is the only gate left to decide.
  const pooled = { candidates: 110, conforming: 106 };

  const a = applyGates(first, ctx({ areaFileCount: 10, pooled }));
  const b = applyGates(last, ctx({ areaFileCount: 10, pooled }));

  assert.equal(Math.round(first.effectiveFiles), 10);
  assert.equal(a.gate, "concentration");
  assert.deepEqual(a, b);
});

test("the counter side leaves out the tied file worst for the counter, whatever order the files sort in", () => {
  const first = tiedArea(["a/a_ok.ts", ...TIED.slice(1)], "a/a_ok.ts", true);
  const last = tiedArea([...TIED.slice(1), "b/z_ok.ts"], "b/z_ok.ts", true);
  const pooled = { candidates: 110, conforming: 4 };
  const twoSided = (d) => ({ ...d, counterClaim: "errors are rethrown" });

  const a = applyGates(twoSided(first), ctx({ areaFileCount: 10, pooled }));
  const b = applyGates(twoSided(last), ctx({ areaFileCount: 10, pooled }));

  assert.equal(a.counterGate, "concentration");
  assert.deepEqual(a, b);
});

test("the concentration gate blocks one file's habit", () => {
  // D3: 200 sites in one file plus one each in 13 others. 14 files, ratio 1.0,
  // 213 sites clears the bound at 0.9823, and a leave-one-out clause on its own
  // passes it because the remaining 13 sites all conform.
  const d = dim({ ...spread([200, ...Array(13).fill(1)]), applicability: 14, files: paths(14) });
  const r = applyGates(d, ctx({ areaFileCount: 14 }));
  assert.equal(Number(d.effectiveFiles.toFixed(4)), 1.1339);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "concentration");
});

test("one file supplying half the sites is not a convention, however many sites it supplies", () => {
  // A fixed share cap passes this on the boundary, exactly 24 of 48. Four files
  // splitting 24/12/10/2 are worth fewer than three files of evidence.
  const d = dim({ ...spread([24, 12, 10, 2]), applicability: 4, langFileCount: 12, files: paths(4) });
  const r = applyGates(d, ctx({ authors: 7, areaFileCount: 12, areaDirCount: 3 }));
  assert.equal(Number(d.effectiveFiles.toFixed(4)), 2.7961);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "concentration");
});

test("thirteen files agreeing state a convention even though the largest holds more than half", () => {
  // What decides is how many files the evidence is worth, not how big the
  // largest one is: the share of 0.536 carried here is what the old cap read,
  // and thirteen files agreeing printed as counts because of it.
  const d = dim({
    ...spread([30, 8, 4, 3, 2, 2, 1, 1, 1, 1, 1, 1, 1]),
    largestFileShare: 30 / 56,
    applicability: 13, langFileCount: 13, files: paths(13),
  });
  const r = applyGates(d, ctx({ authors: 7, areaFileCount: 13, areaDirCount: 5 }));
  assert.equal(Number(d.effectiveFiles.toFixed(4)), 3.1235);
  assert.equal(r.directive, true);
  assert.equal(r.gate, null);
});

test("two files never state a convention, however evenly they split their sites", () => {
  // At two files the largest share is at least 0.5 by arithmetic, so the old
  // cap admitted exactly the ties and rejected everything else. 50 of 110
  // two-file slots on the measured repository sat on that knife edge.
  const d = dim({ ...spread([40, 40]), applicability: 2, langFileCount: 4, files: ["a/1.ts", "a/2.ts"] });
  const r = applyGates(d, ctx({ areaFileCount: 4, areaDirCount: 1 }));
  assert.equal(d.effectiveFiles, 2);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "concentration");
});

test("the largest file may not hold the area over the ratio bar by itself", () => {
  // Overall ratio 0.945 and every count gate passes. The effective-file count
  // reads 3.64 and clears on its own, so the leave-one-out clause is the only
  // thing that sees the other ten files sitting at 0.89.
  const d = dim({
    ...spread([100, ...Array(10).fill(10)], [100, ...Array(9).fill(9), 8]),
    applicability: 11, langFileCount: 14, files: paths(11),
  });
  const r = applyGates(d, ctx({ areaFileCount: 14, areaDirCount: 6 }));
  assert.equal(Number(d.effectiveFiles.toFixed(4)), 3.6364);
  assert.ok(r.ratio > GATES.minRatio);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "concentration");
});

/* --- a registry's sections --- */

// One route table among seven files that hold no route, the shape of a
// React Router `src/router`: every definition sits in `routes.tsx` by design.
function routeArea(sections, { withSections = true, odd = 0 } = {}) {
  const rels = ["src/router/routes.tsx", "src/router/Router.tsx", "src/router/index.tsx", "src/router/keys.tsx",
    "src/router/permissions.tsx", "src/router/PrivateRoute/index.tsx", "src/router/PrivateRoute/guard.tsx", "src/router/scroll.tsx"];
  const area = { langs: ["jsx"], files: rels.map((rel) => ({ rel, lang: "jsx" })) };
  const hits = [];
  for (const [s, n] of sections.entries()) {
    for (let i = 0; i < n; i++) {
      const cls = hits.length < odd ? "snake_case" : "kebab-case";
      hits.push({ conforming: false, where: `seg${hits.length}`, class: cls, ...(withSections ? { section: `s${s}` } : {}) });
    }
  }
  const parsed = rels.map((rel, i) => ({ rel, ok: true, facets: { jsx: true }, hits: i === 0 ? { url_segment_case: hits } : {} }));
  return reduce.reduceArea(area, parsed).find((d) => d.key === "url_segment_case");
}

test("a route table's sections are what its evidence is spread over, not its one file", () => {
  // 40 kebab-case segments under ten top-level paths, all in one file. Read as
  // one file it is one file's habit; read by section it is ten parts of the app
  // that each chose kebab-case, which is what a route table is.
  const slot = routeArea(Array(10).fill(4));
  assert.equal(slot.applicability, 1, "the printed count is still files");
  assert.equal(slot.sections, 10);
  assert.equal(Number(slot.effectiveFiles.toFixed(4)), 10);
  const r = applyGates(slot, ctx({ authors: 3, areaFileCount: 8, areaDirCount: 2 }));
  assert.equal(r.gate, null);
  assert.equal(r.directive, true);
});

test("the same sites with no sections are one file's habit", () => {
  const slot = routeArea(Array(10).fill(4), { withSections: false });
  assert.equal(slot.sections, undefined);
  const r = applyGates(slot, ctx({ authors: 3, areaFileCount: 8, areaDirCount: 2 }));
  assert.equal(r.gate, "concentration");
});

test("a route table whose sites sit under one or two sections is still one place's habit", () => {
  // Two sections of twenty are worth two places, under the three the gate asks.
  const r = applyGates(routeArea([20, 20]), ctx({ authors: 3, areaFileCount: 8, areaDirCount: 2 }));
  assert.equal(r.gate, "concentration");
});

test("a section reaches the applicability floor as a file would", () => {
  // Floor 3 over eight files: ten sections reach it and two do not, whatever
  // else would pass. Two even sections fail concentration first, so the floor
  // is read off the record directly.
  assert.equal(reduce.applicabilityFloor(8), 3);
  assert.equal(routeArea(Array(10).fill(4)).sections >= 3, true);
  const two = { ...routeArea(Array(10).fill(4)), sections: 2, effectiveFiles: 10 };
  assert.equal(applyGates(two, ctx({ authors: 3, areaFileCount: 8, areaDirCount: 2 })).gate, "applicability");
});

test("one snake_case segment among forty kebab-case ones is the exception, not a second class", () => {
  const slot = routeArea(Array(10).fill(4), { odd: 1 });
  assert.equal(slot.learned, "kebab-case");
  assert.equal(slot.candidates, 40);
  assert.equal(slot.conforming, 39);
});

/* --- the applicability gate --- */

test("the applicability floor is the stricter of a root and a quarter share", () => {
  // Each floor is wrong alone. A root asks more than a quarter below sixteen
  // files, where a quarter is one or two files. Above it the root collapses: on
  // its own it asked 11 files of 120, and a measured 120-file area where 11
  // files used `?.` while 109 read absent values without it stated "optional
  // values are read with ?." over the whole directory.
  const floor = reduce.applicabilityFloor;
  assert.equal(floor(10), 4, "a root is stricter than a quarter on a small area");
  assert.equal(floor(16), 4, "the two meet at sixteen files");
  assert.equal(floor(120), 30, "the share holds where the root would ask for 11");

  const narrow = dim({
    ...spread([10, 10, 10, 10, ...Array(31).fill(5)],
              [10, 10, 10, 10, ...Array(21).fill(5), ...Array(10).fill(4)]),
    applicability: 35, langFileCount: 147, files: paths(35),
  });
  const r = applyGates(narrow, ctx({ authors: 10, areaFileCount: 147, areaDirCount: 16 }));
  assert.equal(r.directive, false, "35 of 147 files is 23.8% and the floor asks 37");
  assert.equal(r.gate, "applicability");
});

test("three of ten files is too narrow even though it is more than a quarter", () => {
  // The 0.25 share asks for 2.5 files here, so it never fires on a small area,
  // which is exactly where a ratio of 1.0 is cheapest to reach.
  const d = dim({ ...spread([20, 20, 20]), applicability: 3, langFileCount: 10, files: paths(3) });
  const r = applyGates(d, ctx({ authors: 4, areaFileCount: 10, areaDirCount: 2 }));
  assert.equal(d.effectiveFiles, 3);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "applicability");
});

test("the applicability floor never loosens as the area grows", () => {
  // Sixteen is where the two floors meet. Below it the root binds, above it the
  // share does, and the floor is monotone in the area size either way. A floor
  // that fell as the area grew is what let 9% of a directory state a rule the
  // agent then obeys over all of it.
  assert.equal(Math.ceil(Math.sqrt(16)), 0.25 * 16);

  const four = dim({ ...spread([15, 15, 15, 15]), applicability: 4, langFileCount: 16, files: paths(4) });
  assert.equal(applyGates(four, ctx({ areaFileCount: 16 })).directive, true);

  const three = dim({ ...spread([20, 20, 20]), applicability: 3, langFileCount: 16, files: paths(3) });
  const r = applyGates(three, ctx({ areaFileCount: 16 }));
  assert.equal(r.directive, false);
  assert.equal(r.gate, "applicability");

  const floor = reduce.applicabilityFloor;
  for (let n = 2; n < 4000; n++) {
    assert.ok(floor(n) >= floor(n - 1), `floor fell between ${n - 1} and ${n}`);
  }
});

test("a narrow applicability predicate is suppressed", () => {
  // 6 of 40 files applicable, all conforming. Ratio 1.0 reads as a strong
  // convention over the 34 files the predicate could not see.
  const r = applyGates(dim({ applicability: 6 }), ctx({ areaFileCount: 40 }));
  assert.equal(r.directive, false);
  assert.equal(r.gate, "applicability");
});

test("a dimension whose language has no files in the area states nothing rather than dividing by nothing", () => {
  // The floor of an empty area is 0, and 0 >= 0 is true, so without the
  // explicit denominator guard the empty case becomes a stated directive. The
  // old share rule failed closed here by accident of dividing by zero.
  const d = dim({ ...spread([20, 20, 20]), applicability: 0, langFileCount: 0, files: paths(3) });
  const r = applyGates(d, ctx({ areaFileCount: 0 }));
  assert.equal(r.directive, false);
  assert.equal(r.gate, "applicability");
});

test("a mixed area measures applicability over the files the dimension can read", () => {
  // 7 of the area's 8 Ruby files, in an area of 40. Against the area count this
  // reads as a narrow predicate and is suppressed; against the language's files
  // it is the convention it looks like.
  const r = applyGates(dim({ applicability: 7, langFileCount: 8 }), ctx({ areaFileCount: 40 }));
  assert.equal(r.directive, true);
  assert.equal(r.gate, null);
});

/* --- the author gate --- */

test("a one-author repository states its only author's practice as its convention", () => {
  // A fixed 2 asks a repository for something it cannot supply. Measured on
  // repolex: 224 source files, 13 qualifying directories, one author, every
  // dimension of every area suppressed.
  const r = applyGates(dim(), ctx({ authors: 1, repoAuthors: 1 }));
  assert.equal(r.authorsRequired, 1);
  assert.equal(r.directive, true);
  assert.equal(r.gate, null);
});

test("one author cannot make a convention", () => {
  // A second person in the repository restores the requirement. Any rule that
  // reads the area's own author count instead passes every single-author area,
  // which is the one case the gate was written for.
  const r = applyGates(dim(), ctx({ authors: 1, repoAuthors: 2 }));
  assert.equal(r.authorsRequired, 2);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "authors");
});

test("the requirement is the same two hands at seven hundred authors as at three", () => {
  // Every growth term dies here. One step per decade demands 3 at 13 authors,
  // which blocks 16 of the 114 qualifying directories that clear 2 on the
  // measured 2,468-file repository, and all of them have two or three authors.
  assert.equal(reduce.authorsRequired(0), 1);
  assert.equal(reduce.authorsRequired(1), 1);
  assert.equal(reduce.authorsRequired(2), 2);
  assert.equal(reduce.authorsRequired(3), 2);
  assert.equal(reduce.authorsRequired(6), 2);
  assert.equal(reduce.authorsRequired(13), 2);
  assert.equal(reduce.authorsRequired(131), 2);
  assert.equal(reduce.authorsRequired(739), 2);
  assert.equal(reduce.authorsRequired(20000), 2);
});

test("history git could not read is not an author count", () => {
  // An unread log gives every file zero authors, so a broken git prints as a
  // repository whose team is too small, across every area file. The guard is
  // load-bearing on its own: 0 >= null is true.
  const r = applyGates(dim(), ctx({ authors: 0, repoAuthors: null, historyRead: false }));
  assert.equal(r.authorsRequired, null);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "history-unread");
});

test("a repository with no commits is a measured zero, not an unread history", () => {
  // Not hypothetical: files staged with no commit make git log exit 128 while
  // the author reader correctly reports no error.
  const r = applyGates(dim(), ctx({ authors: 0, repoAuthors: 0, historyRead: true }));
  assert.equal(r.authorsRequired, 1);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "authors");
});

test("lowering the bar for a solo repository is not an amnesty for the other gates", () => {
  // The other gates are what stand in for the missing second pair of hands.
  const d = dim({ ...spread([200, ...Array(13).fill(1)]), applicability: 14, files: paths(14) });
  const r = applyGates(d, ctx({ authors: 1, repoAuthors: 1, areaFileCount: 14, areaDirCount: 1 }));
  assert.equal(r.directive, false);
  assert.equal(r.gate, "concentration");
});

test("the requirement comes from today's history while the evidence comes from the pinned population", () => {
  // Taking the population from the pin for symmetry with D6 would keep the solo
  // bar and the solo wording long after there was a team to disagree.
  const r = applyGates(dim(), ctx({
    authors: 1,
    repoAuthors: 13,
    baseline: { candidates: 60, conforming: 60 },
  }));
  assert.equal(r.authorsRequired, 2);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "authors");
});

/* --- the remaining gates and the baseline --- */

test("a flat area is not blocked by the directory gate", () => {
  // The gate blocked 124 of 170 measured slots when applied unconditionally.
  const flat = dim({ files: ["a/1.ts", "a/2.ts", "a/3.ts"] });
  const r = applyGates(flat, ctx({ areaDirCount: 1 }));
  assert.equal(r.directive, true, "a leaf directory must still be able to state a convention");
});

test("a multi-directory area still needs two directories of evidence", () => {
  const oneDir = dim({ files: ["a/1.ts", "a/2.ts", "a/3.ts"] });
  const r = applyGates(oneDir, ctx({ areaDirCount: 3 }));
  assert.equal(r.directive, false);
  assert.equal(r.gate, "directories");
});

test("below the ratio, counts only", () => {
  const r = applyGates(dim({ ...spread([20, 20, 20], [20, 14, 8]) }), ctx());
  assert.equal(r.directive, false);
  assert.equal(r.gate, "ratio");
  assert.equal(r.ratio, 0.7);
});

test("a missing context fails closed rather than throwing", () => {
  const r = applyGates(dim());
  assert.equal(r.directive, false);
  assert.equal(typeof r.gate, "string");
});

test("the gates read the baseline population, not the current one", () => {
  // Clean today, half-conforming at the pin. Gating on today would let an agent
  // that just wrote conforming sites quote itself back as the convention (D6).
  const r = applyGates(dim(), ctx({ baseline: { candidates: 60, conforming: 30 } }));
  assert.equal(r.ratio, 0.5);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "ratio");
});

test("today's exceptions do not suppress a directive the baseline earns", () => {
  const r = applyGates(dim({ ...spread([20, 20, 20], [20, 14, 8]) }),
                       ctx({ baseline: { candidates: 60, conforming: 60 } }));
  assert.equal(r.directive, true);
  assert.equal(r.gate, null);
});

test("a baseline carried on the dimension is read without being passed in", () => {
  // What `facts.json` stores: the baseline rides on the dimension itself.
  const r = applyGates(dim({ baseline: { candidates: 60, conforming: 30 } }), ctx());
  assert.equal(r.gate, "ratio");
});

test("a baseline of counts alone borrows the population-shaped fields", () => {
  // Stored baselines carry two counts and no file list. The applicability gate
  // must still run, off the current pass, rather than seeing zero and blocking
  // every dimension in the repository.
  const r = applyGates(dim({ applicability: 6 }),
                       ctx({ areaFileCount: 40, baseline: { candidates: 60, conforming: 60 } }));
  assert.equal(r.directive, false);
  assert.equal(r.gate, "applicability");
});

test("a baseline of counts alone still answers the concentration gate", () => {
  // The missing-data default inverted with the effective-file count: a share of
  // 0 passed the old cap where a count of 0 blocks. A stored baseline carries
  // two counts, so the shape comes from the current pass or the gate is blind
  // to the one file supplying 200 of the 213 sites.
  const d = dim({ ...spread([200, ...Array(13).fill(1)]), applicability: 14, files: paths(14) });
  const r = applyGates(d, ctx({ areaFileCount: 14, baseline: { candidates: 213, conforming: 213 } }));
  assert.equal(r.directive, false);
  assert.equal(r.gate, "concentration");
});

test("the directory gate reads a baseline file list of records", () => {
  // The current pass lists paths, a baseline population lists file records.
  const r = applyGates(dim(), ctx({
    areaDirCount: 3,
    baseline: { candidates: 60, conforming: 60, files: [{ rel: "a/1.ts" }, { rel: "b/2.ts" }] },
  }));
  assert.equal(r.dirs, 2);
  assert.equal(r.directive, true);
});

test("files at the repository root share one directory", () => {
  const r = applyGates(dim({ files: ["x.ts", "y.ts"] }), ctx({ areaDirCount: 2 }));
  assert.equal(r.dirs, 1);
  assert.equal(r.gate, "directories");
});

test("the gate table holds one definition of a convention and no arbitrary floors", () => {
  assert.equal(GATES.minRatio, 0.9);
  assert.equal(GATES.z, 1.96);
  assert.equal(GATES.authorEvidence, 2);
  assert.equal(GATES.minEffectiveFiles, 3);
  // Each of these was a fixed number that did not know how big the repository
  // was. Re-adding one puts a second definition of "convention" in the table.
  assert.equal(GATES.minCandidates, undefined);
  assert.equal(GATES.minAuthors, undefined);
  assert.equal(GATES.maxSingleFileShare, undefined);
  // A share is not a fixed floor: it is already a function of the area's size.
  // What it guards is how much of the area a predicate speaks for, which is a
  // different axis from what fraction of its sites conform.
  assert.equal(GATES.minApplicabilityShare, 0.25);
});

/* --- the inverse --- */

const TEST_CALL = {
  key: "test_call_style",
  claim: "test cases are declared with test(), not it()",
  counterClaim: "test cases are declared with it(), not test()",
};

/* --- the whole verdict, gates and population together --- */

// The inverse-stating fixture above, which is the one that shows a block
// closing the side the gates would otherwise have opened.
const onlyIt = () =>
  dim({
    ...TEST_CALL,
    ...spread([22, 15, 13, 9, 6, 6, 5, 5, 4, 3, 2, 2, 1, 1], Array(14).fill(0)),
    applicability: 14, langFileCount: 14, files: paths(14),
  });

const shape = { fileCount: 14, dirCount: 1 };

test("a blocked slot states neither of its two sentences", () => {
  // Closing `directive` alone left a greenfield or unreachable-baseline area
  // stating its inverse, which is the same directive read off a population
  // nobody accepted (D6, E3, E4). Only the whole verdict can hold this: the
  // gate battery is polarity-free and does not know a population was refused.
  const r = verdictFor(onlyIt(), {
    measured: { gate: null, pinned: shape, dims: [] },
    current: shape,
    authors: 1,
    repoAuthors: 1,
  });

  assert.equal(r.states, null, "the counter would otherwise state here");
  assert.equal(r.directive, false);
  assert.equal(r.gate, "postdates-baseline");
  assert.equal(r.counterGate, "postdates-baseline", "and the inverse is closed by the same condition");
});

test("the gates read the pinned counts and never today's", () => {
  // D6. An agent that adds conforming sites would otherwise raise the bar it is
  // judged against, so a perfect working tree cannot open a gate the pinned
  // population fails.
  const today = dim({ ...spread([12, 12, 12, 12, 12]), applicability: 10, files: paths(5) });
  const pinned = {
    ...spread([12, 12, 12, 12, 12], [6, 6, 6, 6, 6]),
    applicability: 10,
    files: paths(5),
    exceptions: [],
  };

  const r = verdictFor(today, { baselineDim: pinned, current: { fileCount: 12, dirCount: 2 }, authors: 3 });

  assert.equal(r.states, null);
  assert.equal(r.gate, "ratio");
  assert.equal(r.baseline.candidates, 60, "and the pinned counts travel with the verdict");
  assert.equal(r.baseline.conforming, 30);
});

test("with no pin the verdict reads the current population and records no baseline", () => {
  const r = verdictFor(dim({ applicability: 10 }), { current: { fileCount: 12, dirCount: 2 }, authors: 3 });

  assert.equal(r.states, "claim");
  assert.equal(r.baseline, null, "which is what caps the check at FIX");
});

test("a directory that only ever writes it() states the inverse of the test-call convention", () => {
  // repolex tests/synthesizers: 14 files, 94 it() calls, not one test() call.
  // Without the inverse this prints "no convention. 0 of 94 sites (ratio)",
  // which is the tool reporting no habit in the strongest one it will ever see.
  const d = dim({
    ...TEST_CALL,
    ...spread([22, 15, 13, 9, 6, 6, 5, 5, 4, 3, 2, 2, 1, 1], Array(14).fill(0)),
    applicability: 14, langFileCount: 14, files: paths(14),
  });
  const r = applyGates(d, ctx({ authors: 1, repoAuthors: 1, areaFileCount: 14, areaDirCount: 1 }));

  assert.equal(r.states, "counter");
  assert.equal(r.counterGate, null);
  assert.equal(r.gate, "ratio", "the positive's failure is still recorded (D7)");
  assert.equal(r.directive, false);
  assert.equal(r.counterRatio, 1);
  assert.equal(Number(r.counterBound.toFixed(4)), 0.9607);
  assert.equal(Number(d.effectiveFiles.toFixed(4)), 7.9176);
});

test("the inverse is held to the hands that wrote the inverse", () => {
  // D4, on the counter side. Three people wrote this directory, and one of
  // them wrote every it() call: the claim side's author count cannot vouch
  // for a habit only the counter side's author holds.
  const d = dim({
    ...TEST_CALL,
    ...spread([22, 15, 13, 9, 6, 6, 5, 5, 4, 3, 2, 2, 1, 1], Array(14).fill(0)),
    applicability: 14, langFileCount: 14, files: paths(14),
  });
  const base = { repoAuthors: 3, areaFileCount: 14, areaDirCount: 1 };

  const one = applyGates(d, ctx({ ...base, authors: 3, counterAuthors: 1 }));
  assert.equal(one.states, null);
  assert.equal(one.counterGate, "authors");

  const two = applyGates(d, ctx({ ...base, authors: 0, counterAuthors: 2 }));
  assert.equal(two.states, "counter", "and the claim side's missing hands do not close it");
});

test("the two sides can never both state, at any split of any sample size", () => {
  // There is no precedence rule to get wrong, and this proves the evaluation
  // order was never load-bearing. It also catches a counter ratio derived as
  // 1 - ratio drifting from (candidates - conforming) / candidates.
  const flat = (n, k) => dim({
    ...TEST_CALL,
    candidates: n, conforming: k,
    // A spread whose largest file decides nothing, so the leave-one-out on
    // either side is the whole sample and only the ratios move.
    effectiveFiles: 14, top: { candidates: 0, conforming: 0 },
    applicability: 14, langFileCount: 14, files: paths(14),
  });

  let claims = 0;
  let counters = 0;
  for (let n = 1; n <= 300; n++) {
    for (let k = 0; k <= n; k++) {
      const r = applyGates(flat(n, k), ctx({ areaFileCount: 14, areaDirCount: 1 }));
      assert.equal(r.counterRatio, (n - k) / n, `${k}/${n} counter ratio`);
      assert.equal(r.ratio + r.counterRatio, 1, `${k}/${n} ratios do not partition the sites`);
      assert.ok(!(r.gate === null && r.counterGate === null), `${k}/${n} stated both sides`);
      assert.equal(r.directive, r.states === "claim", `${k}/${n} directive left the claim side`);
      if (r.counterRatio >= GATES.minRatio) assert.equal(r.gate, "ratio", `${k}/${n}`);
      if (r.states === "claim") {
        claims++;
        assert.equal(r.gate, null);
        assert.equal(r.counterGate, "ratio");
      }
      if (r.states === "counter") {
        counters++;
        assert.equal(r.counterGate, null);
        assert.equal(r.gate, "ratio");
      }
    }
  }
  assert.ok(claims > 0 && counters > 0, "the sweep states both sides somewhere, or it proves nothing");

  const empty = applyGates(flat(0, 0), ctx({ areaFileCount: 14, areaDirCount: 1 }));
  assert.equal(empty.ratio, 0);
  assert.equal(empty.counterRatio, 0);
  assert.equal(empty.states, null);
  assert.equal(empty.gate, "ratio");
  assert.equal(empty.counterGate, "ratio");
});

test("a directory that reads wall-clock time everywhere states nothing, and the ban is the only thing stopping it", () => {
  // Eight workers, 60 Time.now calls, no Time.current anywhere. Every counter
  // gate passes on these counts, so if the permission is ever derived from the
  // numbers the map tells the agent to read wall-clock time on purpose.
  const counts = spread([12, 10, 9, 8, 7, 6, 5, 3], Array(8).fill(0));
  const shape = { ...counts, applicability: 8, langFileCount: 8, files: paths(8) };
  const at = ctx({ authors: 2, repoAuthors: 4, areaFileCount: 8, areaDirCount: 1 });

  const banned = applyGates(dim({
    key: "zone_aware_time",
    claim: "the current time is read through the application time zone",
    ...shape,
  }), at);

  assert.equal(banned.states, null);
  assert.equal(banned.gate, "ratio");
  assert.equal(banned.counterGate, "one-sided");

  // The same counts under a dimension that carries the string. Only the
  // hand-written sentence separates the two verdicts.
  const allowed = applyGates(dim({ ...TEST_CALL, ...shape }), at);
  assert.equal(allowed.states, "counter");
  assert.equal(allowed.counterGate, null);
  assert.equal(Number(allowed.counterBound.toFixed(4)), 0.9398);
  assert.equal(Number(counts.effectiveFiles.toFixed(4)), 7.0866);
  assert.equal(Math.max(Math.ceil(Math.sqrt(8)), Math.ceil(0.25 * 8)), 3, "against an applicability of 8");
});

test("one file may not hold the inverse over the bar by itself", () => {
  // The exact mirror of the positive side's leave-one-out case, at the same
  // 3.6364 effective files: 189 of 200 sites clears the bound at 0.9042 and the
  // effective-file clause passes on its own, so the leave-one-out is the only
  // thing that sees the other ten files sitting at 0.89.
  const d = dim({
    ...TEST_CALL,
    ...spread([100, ...Array(10).fill(10)], [0, ...Array(9).fill(1), 2]),
    applicability: 11, langFileCount: 14, files: paths(11),
  });
  const r = applyGates(d, ctx({ areaFileCount: 14, areaDirCount: 6 }));

  assert.equal(r.counterRatio, 0.945);
  assert.equal(Number(r.counterBound.toFixed(4)), 0.9042, "the evidence gate passes");
  assert.equal(Number(d.effectiveFiles.toFixed(4)), 3.6364, "the effective-file clause passes");
  assert.equal(r.counterGate, "concentration");
  assert.equal(r.states, null);
});

test("the counter-eligible set is pinned by name and every counter names what to write", () => {
  // The ban list is a safety decision, not a detection detail. Pinning the set
  // makes a dimension arriving with a counter, or a refused one gaining it in a
  // refactor, cost a reviewed diff instead of being inherited. The pin lives in
  // `test/fixtures/counter-pins.mjs`, because `check-docs` reads the same two
  // lists to tell an author which of them a new row still owes.
  //
  // Refusal is `null`, never an absent key: a dimension that simply never got
  // the field reads as refused, and the registry cannot tell the two apart.
  const carrying = REGISTRY.filter((d) => typeof d.counterClaim === "string").map((d) => d.key);
  assert.deepEqual(carrying.slice().sort(), ELIGIBLE.slice().sort());
  assert.equal(ELIGIBLE.length + REFUSED.length, REGISTRY.length, "a key escaped the classification");

  for (const key of REFUSED) {
    const d = REGISTRY.find((x) => x.key === key);
    assert.ok(d, `${key} left the registry`);
    assert.equal(d.counterClaim, null, `${key} may never state its inverse`);
  }

  for (const d of REGISTRY.filter((x) => typeof x.counterClaim === "string")) {
    assert.equal(typeof d.counterClaim, "string", d.key);
    assert.ok(d.counterClaim.trim().length > 0, d.key);
    assert.notEqual(d.counterClaim, d.claim, d.key);
    // A machine negation names nothing to write. The sentence has to say what
    // the area does, or the agent reads a prohibition and picks a third thing.
    assert.ok(!/^no[t]?\s/i.test(d.counterClaim), `${d.key} states a prohibition, not a directive`);
  }
});

/* --- the verdict, assembled in one place --- */

test("a population nobody accepted closes the slot before a gate is asked", () => {
  // The ordering is the point. The gate battery would pass this dimension on
  // its counts alone, and a directive derived from a population a human never
  // accepted is a convention nobody agreed to (E1, D6).
  const perfect = dim({ ...spread([4, 4, 4, 4]), applicability: 4 });

  const r = verdictFor(perfect, {
    measured: { gate: "population-change", pinned: null, dims: [] },
    current: { fileCount: 4, dirCount: 2 },
    authors: 3,
  });

  assert.equal(r.states, null);
  assert.equal(r.directive, false);
  assert.equal(r.gate, "population-change");
});

test("a block closes both sides, not just the claim", () => {
  // Forcing `directive` alone leaves the area stating its inverse, which is
  // the same directive from the same unaccepted population (D6, E3, E4).
  const mostlyCounter = dim({ ...spread([4, 4, 4, 4], [0, 0, 0, 0]), applicability: 4, counterClaim: "the other way" });

  const r = verdictFor(mostlyCounter, {
    measured: { gate: "unreachable", pinned: null, dims: [] },
    current: { fileCount: 4, dirCount: 2 },
    authors: 3,
  });

  assert.equal(r.states, null);
  assert.equal(r.counterGate, "unreachable");
});

test("a dimension whose sites all postdate the pin is closed by the verdict itself", () => {
  // The scan used to reach into the baseline for this and hand the answer in.
  // Only a whole repository could reach the branch.
  const today = dim({ ...spread([4, 4, 4, 4]), applicability: 4 });

  const r = verdictFor(today, {
    measured: { gate: null, pinned: { fileCount: 4, dirCount: 2 }, dims: [] },
    current: { fileCount: 4, dirCount: 2 },
    authors: 3,
  });

  assert.equal(r.gate, "postdates-baseline");
  assert.equal(r.directive, false);
});

test("a corpus answered for in part states nothing, whatever any slot counted", () => {
  // F7. Counting over an arbitrary subset and rendering it like a complete scan
  // is worse than reporting nothing, and the whole-map suppression outranks
  // every other condition.
  const perfect = dim({ ...spread([4, 4, 4, 4]), applicability: 4 });

  const r = verdictFor(perfect, {
    truncated: true,
    current: { fileCount: 4, dirCount: 2 },
    authors: 3,
  });

  assert.equal(r.gate, "corpus-truncated");
  assert.equal(r.counterGate, "corpus-truncated");
  assert.equal(r.states, null);
});

test("a repository with no pin lets the gates decide, and names no baseline", () => {
  // Counts-only. Charging `postdates-baseline` here would name a pin that does
  // not exist as the reason a slot said nothing.
  const perfect = dim({ ...spread([12, 12, 12, 12, 12]), applicability: 10, files: paths(5) });

  const r = verdictFor(perfect, {
    measured: { gate: null, pinned: null, dims: [] },
    current: { fileCount: 12, dirCount: 2 },
    authors: 3,
  });

  assert.equal(r.gate, null);
  assert.equal(r.states, "claim");
});

test("a verdict handed the wrong record shape refuses it rather than opening every gate", () => {
  // The population record and the measure record are different objects, and one
  // is a field of the other. Passed the inner one, the old reader found no
  // `gate` and no `pinned`, returned null, and let a slot state a directive from
  // a population nobody accepted. Every sibling seam here throws instead.
  const perfect = dim({ ...spread([12, 12, 12, 12, 12]), applicability: 10, files: paths(5) });
  const population = { status: "population-change", directive: false, files: [], missing: [] };

  assert.throws(
    () => verdictFor(perfect, { measured: population, current: { fileCount: 12, dirCount: 2 }, authors: 3 }),
    /measure/
  );
});

test("a dimension whose sites all arrived after the pin states nothing", () => {
  // E4: a ratio over zero baseline sites is the agent's own output measured
  // against itself, so the slot closes before any gate is asked.
  const counted = { gate: null, pinned: { fileCount: 1, dirCount: 1 }, dims: [], population: {} };

  assert.equal(blockedFor(counted, { candidates: 0, conforming: 0 }), "postdates-baseline");
  assert.equal(blockedFor(counted, { candidates: 8, conforming: 8 }), null);
});

test("an area the whole population closed stays closed whatever the dimension counted", () => {
  const changed = { gate: "population-change", pinned: null, dims: [], population: {} };

  assert.equal(blockedFor(changed, { candidates: 8, conforming: 8 }), "population-change");
});

test("a language that lost a pinned file closes the rows asked of it and no other", () => {
  const lost = (...langs) => ({ gate: null, pinned: { fileCount: 60, dirCount: 1 }, dims: [], population: {}, lost: new Set(langs) });
  const blocked = (measured, key, learnedKind) => blockedFor(measured, { candidates: 8, conforming: 8 }, { key, learnedKind });
  const ofModules = REGISTRY.find((row) => row.langs.includes("js") && !row.langs.includes("shell")).key;

  assert.equal(blocked(lost("shell"), ofModules), null);
  assert.equal(blocked(lost("shell"), "script_stops_on_error"), "population-change");
  // The filename row names the script's language, and learned its class over one kind of file alone.
  assert.equal(blocked(lost("shell"), "file_naming_case", "module"), null);
  assert.equal(blocked(lost("shell"), "file_naming_case", "text c"), null);
  assert.equal(blocked(lost("shell"), "file_naming_case", "text shell"), "population-change");
  // A `.h` is C's by its name and C++'s by what is beside it, so the two are one kind.
  assert.equal(blocked(lost("cpp"), "file_naming_case", "text c"), "population-change");
  assert.equal(blocked(lost(), "script_stops_on_error"), null);
});

test("a repository with no pin has no baseline to postdate", () => {
  // Counts-only, not greenfield. Charging every dimension `postdates-baseline`
  // here would name a pin that does not exist as the reason.
  const unpinned = { gate: null, pinned: null, dims: [], population: {} };

  assert.equal(blockedFor(unpinned, null), null);
});

test("a file the parser could not read is not a file the dimension could speak about", () => {
  // `applicability` counts files that produced a site, and only an examined file
  // can produce one. Counting every file of the language as the denominator
  // divides a numerator over parsed files by a population that includes files
  // nothing was read from, and the applicability gate then reads a predicate as
  // narrow because the repository holds syntax this tool does not take.
  // Measured: 55 of react's 122 areas hold at least one such file, one of them
  // every file it has.
  const area = {
    path: "src",
    langs: ["js"],
    fileCount: 4,
    files: [
      { rel: "src/a.ts", lang: "js" },
      { rel: "src/b.ts", lang: "js" },
      { rel: "src/c.ts", lang: "js" },
      { rel: "src/d.ts", lang: "js" },
    ],
  };
  const hit = [{ conforming: true, where: null }];
  const parsed = [
    { rel: "src/a.ts", ok: true, hits: { swallowed_error: hit } },
    { rel: "src/b.ts", ok: true, hits: { swallowed_error: hit } },
    // Flow in a .js file, or any syntax the parser rejects: examined, and it
    // answered that it could not read this.
    { rel: "src/c.ts", ok: false, kind: "rejected" },
    { rel: "src/d.ts", ok: false, kind: "crashed" },
  ];

  const [dim] = reduce.reduceArea(area, parsed).filter((d) => d.key === "swallowed_error");

  assert.equal(dim.applicability, 2, "two files produced a site");
  assert.equal(dim.langFileCount, 2, "and two are all this dimension could have spoken about");
});

test("the denominator counts the records handed in, not today's file list", () => {
  // The baseline pass reduces records keyed by the PINNED paths against an area
  // holding today's. Reading the denominator off `area.files` drops every file
  // renamed since the pin, the applicability floor falls with it, and a `git mv`
  // with no content change turns a suppressed claim into a directive the check
  // then enforces. Reproduced end to end: 12 renames took a slot from
  // gate "applicability" to states "claim".
  const area = {
    path: "src",
    langs: ["js"],
    fileCount: 20,
    files: Array.from({ length: 20 }, (_, i) => ({ rel: `src/today${i}.ts`, lang: "js" })),
  };
  const hit = [{ conforming: true, where: null }];
  // What the pinned pass hands in: the same twenty files under their old names.
  const parsed = Array.from({ length: 20 }, (_, i) => ({
    rel: `src/pinned${i}.ts`,
    ok: true,
    hits: i < 4 ? { module_state_const: hit } : {},
  }));

  const [dim] = reduce.reduceArea(area, parsed).filter((d) => d.key === "module_state_const");

  assert.equal(dim.applicability, 4);
  assert.equal(dim.langFileCount, 20, "twenty records were read, whatever they are called today");
});

test("an obligation's denominator is examined files too, because an unread producer answers nothing", () => {
  // `applyPairings` skips a record that is not ok, so an unparsed producer
  // contributes to no pairing site. Keeping it in the denominator is the same
  // split between populations the syntax dimensions were just fixed for.
  const area = {
    path: "app/models",
    langs: ["ruby"],
    fileCount: 4,
    files: ["a", "b", "c", "d"].map((n) => ({ rel: `app/models/${n}.rb`, lang: "ruby" })),
  };
  const hit = [{ conforming: true, elsewhere: false }];
  const parsed = [
    { rel: "app/models/a.rb", ok: true, hits: { model_spec: hit } },
    { rel: "app/models/b.rb", ok: true, hits: { model_spec: hit } },
    { rel: "app/models/c.rb", ok: false, kind: "rejected" },
    { rel: "app/models/d.rb", ok: false, kind: "crashed" },
  ];

  const [dim] = reduce.reduceArea(area, parsed).filter((d) => d.key === "model_spec");

  assert.equal(dim.applicability, 2);
  assert.equal(dim.langFileCount, 2, "two producers were read, and two is what the ratio is over");
});

test("the denominator counts only the languages the dimension speaks, in a mixed area", () => {
  // The whole reason `langFileCount` exists. The five JSX dimensions declare
  // ["jsx"] and never ["js","jsx"] so they are judged against the .tsx files
  // rather than against a directory of .ts, and nothing tested that: replacing
  // the language test with `examined.length` passed the entire suite.
  const area = {
    path: "src",
    langs: ["js", "jsx"],
    fileCount: 10,
    files: [
      ...Array.from({ length: 8 }, (_, i) => ({ rel: `src/plain${i}.ts`, lang: "js" })),
      ...Array.from({ length: 2 }, (_, i) => ({ rel: `src/view${i}.tsx`, lang: "jsx" })),
    ],
  };
  const hit = [{ conforming: true, where: null }];
  const parsed = area.files.map((f) => ({
    rel: f.rel,
    ok: true,
    hits: f.lang === "jsx" ? { hook_call_style: hit, swallowed_error: hit } : { swallowed_error: hit },
  }));

  const dims = reduce.reduceArea(area, parsed);
  const jsx = dims.find((d) => d.key === "hook_call_style");
  const js = dims.find((d) => d.key === "swallowed_error");

  assert.equal(jsx.langFileCount, 2, "a JSX claim speaks for the two .tsx files, not for all ten");
  assert.equal(js.langFileCount, 10, "a js dimension reaches .tsx too, so it speaks for all ten");
});

test("a file whose types were stripped leaves the denominator of the dimensions it was never asked", () => {
  // The retry blanks the annotations, so the type-reading dimensions are
  // dropped for that file: it holds no answer either way. Counting it in their
  // denominator anyway renders "10 of 10 sites across 10 of 20 files", which
  // tells the agent half the directory declines a convention nobody measured
  // there. Every other dimension did run on it and keeps it.
  const plain = Array.from({ length: 10 }, (_, i) => `a/plain${i}.js`);
  const flowed = Array.from({ length: 10 }, (_, i) => `a/flow${i}.js`);
  const area = { langs: ["js"], files: [...plain, ...flowed].map((rel) => ({ rel, lang: "js" })) };
  const parsed = [
    ...plain.map((rel) => ({
      rel,
      ok: true,
      hits: {
        doc_comment_style: [{ conforming: true }],
        function_style: [{ conforming: true }],
      },
    })),
    ...flowed.map((rel) => ({
      rel,
      ok: true,
      stripped: true,
      hits: { function_style: [{ conforming: true }] },
    })),
  ];

  const dims = reduce.reduceArea(area, parsed);
  const blinded = dims.find((d) => d.key === "doc_comment_style");
  const untyped = dims.find((d) => d.key === "function_style");

  assert.equal(blinded.langFileCount, 10, "a stripped file is not a file this dimension declined");
  assert.equal(untyped.langFileCount, 20, "every other dimension did run on it");
});
test("a semantic dimension states nothing when the tier ran degraded", () => {
  const d = dim({ tier: "semantic" });
  const r = verdictFor(d, {
    current: { fileCount: 12, dirCount: 2 },
    authors: 3,
    repoAuthors: 3,
    semantic: { status: "degraded", reason: "low-resolution" },
  });
  assert.equal(r.directive, false);
  assert.equal(r.states, null);
  assert.equal(r.gate, "degraded-semantic");
  assert.equal(r.counterGate, "degraded-semantic", "a block closes both sides");
});

test("a degraded tier does not touch the syntactic dimensions beside it", () => {
  const d = dim({ tier: "syntactic" });
  const r = verdictFor(d, {
    current: { fileCount: 12, dirCount: 2 },
    authors: 3,
    repoAuthors: 3,
    semantic: { status: "degraded", reason: "low-resolution" },
  });
  assert.equal(r.directive, true);
  assert.equal(r.gate, null);
});

test("a truncated corpus still outranks a degraded tier", () => {
  const d = dim({ tier: "semantic" });
  const r = verdictFor(d, {
    current: { fileCount: 12, dirCount: 2 },
    authors: 3,
    repoAuthors: 3,
    truncated: true,
    semantic: { status: "degraded", reason: "low-resolution" },
  });
  assert.equal(r.gate, "corpus-truncated");
});

test("the reducer offers the semantic rows only when it is asked for them", () => {
  // The scan passes a tier down and the reducer dropped it on the floor, so the
  // checker's hits arrived on the records and no slot was ever built from them:
  // typeorm ran the tier, produced 299 chains, and reported nothing.
  const rels = ["a/0.ts", "a/1.ts"];
  const area = { langs: ["js"], files: rels.map((rel) => ({ rel, lang: "js" })) };
  const parsed = rels.map((rel) => ({
    rel,
    ok: true,
    hits: { law_of_demeter: [{ conforming: false }, { conforming: true }] },
  }));

  assert.equal(
    reduce.reduceArea(area, parsed).some((d) => d.key === "law_of_demeter"),
    false,
    "the default caller must not be handed a claim the checker never ran for"
  );
  const deep = reduce.reduceArea(area, parsed, { tier: "all" }).find((d) => d.key === "law_of_demeter");
  assert.ok(deep, "asking for the tier has to reach dimensionsFor");
  assert.equal(deep.candidates, 4);
  assert.equal(deep.conforming, 2);
});

test("a framework row on a JS language gets a slot only where the corpus shows the framework", () => {
  // The oxc worker is offered every row and emits hits for all of them. This is
  // where that is decided: the hits for a framework the corpus does not show
  // reach no slot.
  const row = assertRegistryRows([
    {
      key: "probe_js_framework",
      tier: "syntactic",
      precision: "precise",
      langs: ["js"],
      framework: "rails",
      claim: "probe sites conform",
      counterClaim: null,
      applicabilityPredicate: { sites: "files holding a probe call site", blind: null },
      run: () => {},
    },
  ])[0];
  assert.equal(row.kind, "tree");

  const area = { path: "src", langs: ["js"], fileCount: 1, files: [{ rel: "src/a.ts", lang: "js" }] };
  const parsed = [{ rel: "src/a.ts", ok: true, hits: { probe_js_framework: [{ conforming: true, where: null }] } }];
  const slots = (frameworks) =>
    reduce.reduceArea(area, parsed, { frameworks, rows: [row] }).filter((d) => d.key === row.key);

  assert.equal(slots([]).length, 0, "a corpus showing no Rails reads none of the worker's hits");
  assert.equal(slots(["rails"]).length, 1, "and a corpus showing Rails gets the one slot");
});

test("a semantic dimension with no baseline names the tier, not a greenfield directory", () => {
  // The checker never reads the pinned blobs, so a semantic row whose pinned
  // files all changed since the pin has no baselineDim and was gated
  // postdates-baseline, naming a cause that is not the reason.
  const d = dim({ tier: "semantic" });
  const r = verdictFor(d, {
    current: { fileCount: 24, dirCount: 2 },
    authors: 3,
    repoAuthors: 3,
    measured: { gate: null, pinned: { fileCount: 24, dirCount: 2 }, dims: [] },
    baselineDim: null,
  });

  assert.equal(r.gate, "semantic-unbaselined");
  assert.equal(r.states, null);

  // A syntactic row in a genuinely new directory still reads as greenfield.
  const s = verdictFor(dim({ tier: "syntactic" }), {
    current: { fileCount: 24, dirCount: 2 },
    authors: 3,
    repoAuthors: 3,
    measured: { gate: null, pinned: { fileCount: 24, dirCount: 2 }, dims: [] },
    baselineDim: null,
  });
  assert.equal(s.gate, "postdates-baseline");
});

/* --- the model-default filter --- */

test("a stated side matching the model default is flagged", () => {
  const r = verdictFor(dim({ applicability: 10 }), {
    current: { fileCount: 12, dirCount: 2 },
    authors: 3,
    defaultSide: () => "claim",
  });
  assert.equal(r.states, "claim");
  assert.equal(r.matchesDefault, true);
});

test("a counter stated against the model default is not flagged", () => {
  const inverse = dim({
    counterClaim: "the inverse sentence",
    ...spread([12, 12, 12, 12, 12], [0, 0, 0, 0, 0]),
    applicability: 10,
    files: paths(5),
  });
  const r = verdictFor(inverse, {
    current: { fileCount: 12, dirCount: 2 },
    authors: 3,
    defaultSide: () => "claim",
  });
  assert.equal(r.states, "counter");
  assert.equal(r.matchesDefault, false, "the repository deviates, which is the map's whole value");
});

test("a counter matching a counter default is flagged too", () => {
  const inverse = dim({
    counterClaim: "the inverse sentence",
    ...spread([12, 12, 12, 12, 12], [0, 0, 0, 0, 0]),
    applicability: 10,
    files: paths(5),
  });
  const r = verdictFor(inverse, {
    current: { fileCount: 12, dirCount: 2 },
    authors: 3,
    defaultSide: () => "counter",
  });
  assert.equal(r.states, "counter");
  assert.equal(r.matchesDefault, true);
});

test("a blocked slot is never flagged as matching the default", () => {
  const r = verdictFor(onlyIt(), {
    measured: { gate: null, pinned: shape, dims: [] },
    current: shape,
    authors: 1,
    repoAuthors: 1,
    defaultSide: () => "claim",
  });
  assert.equal(r.states, null);
  assert.equal(r.matchesDefault, false);
});

test("with no override the shipped table decides, and unmeasured reads as no default", () => {
  const r = verdictFor(dim({ applicability: 10 }), { current: { fileCount: 12, dirCount: 2 }, authors: 3 });
  assert.equal(r.matchesDefault, false, "the fixture key is absent from the table, which fails open");
});

/* --- the share stops growing where the risk it guards does not (#65) --- */

test("a construct rarer than a quarter of a large flat area may still be stated", () => {
  // The measured slot: `table_primary_key_declared` on a single 1,531-file
  // db/migrate, applicability 138, 152 of 154 sites, bound 0.954. The quarter
  // share asked for 383 files, so the strongest untold claim in the map was the
  // only `applicability` failure in it.
  const { applicabilityFloor } = reduce;
  const wide = dim({
    ...spread([...Array(136).fill(1), 9, 9], [...Array(136).fill(1), 8, 8]),
    applicability: 138,
    langFileCount: 1531,
    files: paths(138),
  });

  const r = applyGates(wide, ctx({ authors: 6, areaFileCount: 1531, areaDirCount: 1 }));

  assert.equal(applicabilityFloor(1531), 120, "three roots, not a quarter of 1,531");
  assert.equal(r.gate, null, JSON.stringify(r));
  assert.equal(r.directive, true);
});

test("the share stops growing at three roots, and the first area it changes is 157 files", () => {
  const { applicabilityFloor } = reduce;

  assert.equal(applicabilityFloor(156), 39, "at 156 the quarter share still binds");
  assert.equal(Math.ceil(0.25 * 157), 40, "and a quarter of 157 would be 40");
  assert.equal(applicabilityFloor(157), 39, "so 157 is the first area the cap changes");
  assert.equal(applicabilityFloor(1531), 120);
});

test("the band the share was measured on is untouched by the cap", () => {
  // Three roots is the smallest whole factor that leaves it alone. At two the
  // first area the cap changes is 73, and `floor(120)` falls from 30 to 22:
  // the 120-file area C4 was written from would answer differently.
  const { applicabilityFloor } = reduce;

  assert.equal(applicabilityFloor(10), 4, "a root is stricter than a quarter on a small area");
  assert.equal(applicabilityFloor(16), 4, "the two meet at sixteen files");
  assert.equal(applicabilityFloor(120), 30, "the share still holds where the root would ask for 11");
  assert.equal(applicabilityFloor(147), 37);
});

/* --- a small sample of a claim the repository holds (#56) --- */

// A perfect nine-site area, spread one site per file, which clears every gate
// but `evidence`: nine sites reach a Wilson bound of 0.7008.
const nine = () =>
  dim({ ...spread(Array(9).fill(1)), applicability: 9, langFileCount: 12, files: paths(9) });

test("a perfect sample of a claim the repository holds may borrow its confidence", () => {
  // `interface_prefix` holds at 2,125 of 2,152 sites repo-wide and 116 of its
  // 118 areas clear the ratio gate. Six state it. A reviewer left "we typically
  // prefix our interfaces with an I" on a file whose area map read "no
  // convention. 9 of 9 sites (evidence)". A nine-of-nine directory is not weak
  // evidence of a weak claim, it is a consistent sample of a strong one.
  const r = applyGates(nine(), ctx({ pooled: { candidates: 2152, conforming: 2125 } }));

  assert.equal(Number(r.bound.toFixed(4)), 0.7008, "its own sample still cannot carry it");
  assert.ok(r.priorBound > 0.98, `the rest of the repository can: ${r.priorBound}`);
  assert.equal(r.gate, null);
  assert.equal(r.directive, true);
  assert.equal(r.borrowed, true, "and the record says the confidence was borrowed");
});

test("a perfect small sample of a claim the repository does not hold stays silent", () => {
  // `record_lookup` is a perfect 26 of 26 in one directory while repo-wide it is
  // 512 of 950 = 0.539. A perfect small sample only speaks when the repository
  // behind it holds the claim.
  const perfect = dim({
    ...spread(Array(26).fill(1)),
    applicability: 26,
    langFileCount: 40,
    files: paths(26),
  });

  const r = applyGates(perfect, ctx({ pooled: { candidates: 950, conforming: 512 } }));

  assert.equal(r.gate, "evidence");
  assert.equal(r.directive, false);
  assert.ok(r.priorBound < 0.5, `${r.priorBound}`);
});

test("a learned side with no repository behind it states neither sentence", () => {
  // `handler_is_named` is 0.757 repo-wide, so a repository-wide prior lends
  // neither side anything and a 3-of-7 area must stay silent on both.
  const split = dim({
    ...spread(Array(7).fill(1), [1, 1, 1, 0, 0, 0, 0]),
    applicability: 7,
    langFileCount: 10,
    files: paths(7),
    counterClaim: "the other way",
  });

  const r = applyGates(split, ctx({ pooled: { candidates: 1055, conforming: 799 } }));

  assert.equal(r.states, null);
  assert.equal(r.gate, "ratio");
  assert.equal(r.counterGate, "ratio");
});

test("an area may not lend itself its own prior", () => {
  // Leave-one-out, so nothing is its own evidence. A pool holding only this
  // area leaves nothing behind it once its own counts come out.
  const r = applyGates(nine(), ctx({ pooled: { candidates: 9, conforming: 9 } }));

  assert.equal(r.priorBound, 0);
  assert.equal(r.gate, "evidence");
});

test("an area well below the rate it would borrow may not borrow it", () => {
  // 900 of 1000 is exactly at the ratio bar and its own upper bound is 0.917,
  // which is nowhere near the 0.988 it would be borrowing. Without this clause
  // a large mediocre area inherits a strong repository's confidence, which is
  // the direction that manufactures conventions.
  const mediocre = dim({
    ...spread(Array(100).fill(10), Array(100).fill(9)),
    applicability: 100,
    langFileCount: 200,
    files: paths(100),
  });

  const r = applyGates(mediocre, ctx({ authors: 6, areaFileCount: 200, pooled: { candidates: 100000, conforming: 98750 } }));

  assert.equal(r.ratio, 0.9, "it clears the ratio bar exactly");
  assert.ok(r.priorBound > 0.98, "and the repository behind it is strong");
  assert.equal(r.gate, "evidence", "but its own sample is not a sample of that claim");
});

test("a slot with no pooled totals gates exactly as it did before", () => {
  const without = applyGates(nine(), ctx());
  const nulled = applyGates(nine(), ctx({ pooled: null }));

  assert.equal(without.gate, "evidence");
  assert.equal(nulled.gate, "evidence");
  assert.equal(without.priorBound, 0);
  assert.equal(without.borrowed, false);
});

test("a repository that is 0.90 everywhere never lends anything, at any size", () => {
  // The bar is a lower bound, so a repository sitting exactly on it never
  // clears it however much of it there is.
  for (const n of [100, 1e3, 1e4, 1e5]) {
    const r = applyGates(nine(), ctx({ pooled: { candidates: n, conforming: Math.round(0.9 * n) } }));
    assert.equal(r.gate, "evidence", `a 0.90 repository lent at n=${n}`);
  }
});

test("a file that cannot carry a type annotation leaves that row's denominator", async () => {
  // Counting it would divide one population by another: the applicability gate
  // would read the predicate as narrow on a mixed directory, which is the
  // failure C3 and C4 exist to stop.
  const { reduceArea } = reduce;
  const rels = ["src/a.ts", "src/b.ts", "src/c.js", "src/d.jsx"];
  const area = { langs: ["js", "jsx"], files: rels.map((rel) => ({ rel, lang: rel.endsWith("x") ? "jsx" : "js" })) };
  const parsed = rels.map((rel) => ({
    rel,
    ok: true,
    hits: rel.endsWith(".ts") ? { explicit_return_type: [{ conforming: true }] } : {},
  }));

  const slot = reduceArea(area, parsed).find((d) => d.key === "explicit_return_type");

  assert.equal(slot.candidates, 2);
  assert.equal(slot.langFileCount, 2, "the two plain files were never asked");
});

test("wilsonUpper is the mirror of wilsonLower on the same counts", () => {
  // The interval is symmetric, which is what makes "this area's upper bound
  // reaches the rate it borrows" the same question as "the counter's lower
  // bound beats the claim's upper bound".
  for (const [k, n] of [[3, 3], [9, 9], [900, 1000], [2, 61], [0, 5]]) {
    assert.equal(
      Number(wilsonUpper(k, n).toFixed(10)),
      Number((1 - wilsonLower(n - k, n)).toFixed(10)),
      `${k} of ${n}`
    );
  }
  assert.equal(wilsonUpper(0, 0), 1, "no sample bounds nothing from above");
});

test("blockOf answers what closes a slot before any gate is asked", () => {
  const { blockOf } = reduce;
  const d = dim({ tier: "syntactic" });
  const measured = { gate: null, pinned: { fileCount: 8, dirCount: 2 }, dims: [] };

  assert.equal(blockOf(d, {}), null, "nothing to say without a population");
  assert.equal(blockOf(d, { truncated: true }), "corpus-truncated", "a part-read corpus outranks everything");
  assert.equal(
    blockOf(dim({ tier: "semantic" }), { semantic: { status: "degraded" } }),
    "degraded-semantic"
  );
  assert.equal(
    blockOf(d, { measured, baselineDim: null }),
    "postdates-baseline",
    "a population nobody accepted"
  );
  assert.equal(
    blockOf(dim({ learned: "b" }), { baselineDim: dim({ learned: "a", candidates: 4 }), measured }),
    "learned-moved"
  );
  assert.equal(blockOf(d, { baselineDim: dim({ candidates: 4 }), measured }), null);
});

test("a narrowed row divides by the population it narrowed to, not by the whole area", () => {
  // `applicability` is what the predicate emitted and `langFileCount` is what
  // the applicability gate divides it by, so narrowing one and not the other
  // divides one population by another: the gate reads the predicate as narrow
  // on every mixed directory, which is exactly the failure C3 and C4 exist to
  // stop. Same rule a stripped file already gets one line up.
  const { reduceArea } = reduce;
  const components = Array.from({ length: 8 }, (_, i) => `src/Card${i}.tsx`);
  const helpers = Array.from({ length: 3 }, (_, i) => `src/h${i}.ts`);
  const rels = [...components, ...helpers];
  const area = { langs: ["jsx", "js"], files: rels.map((rel) => ({ rel, lang: rel.endsWith("x") ? "jsx" : "js" })) };
  const parsed = rels.map((rel) => ({ rel, ok: true, hits: {}, facets: { jsx: rel.endsWith(".tsx") } }));

  const slot = reduceArea(area, parsed).find((d) => d.key === "file_naming_case");

  assert.equal(slot.applicability, 8);
  assert.equal(slot.langFileCount, 8, "the three helpers left both halves of the share, not one");
});

test("a subclass of a class the area already holds inherits the learned base through it", () => {
  // Single-table inheritance: `class Admin < User` where `User < ApplicationRecord`
  // sits in the same area. The dimension sees one file at a time, so the only
  // place the chain can be followed is the fold, which holds every class the area
  // declares. Read against the learned base alone, the subclass was the one
  // exception in "models inherit ApplicationRecord", and the check asked the
  // agent to break the hierarchy to satisfy it.
  const { reduceArea } = reduce;
  const models = Array.from({ length: 10 }, (_, i) => `app/models/m${i}.rb`);
  const rels = [...models, "app/models/user.rb", "app/models/admin.rb", "app/models/staff.rb"];
  const area = { langs: ["ruby"], files: rels.map((rel) => ({ rel, lang: "ruby" })) };
  const site = (self, base) => ({ conforming: false, where: self, class: base, self, nesting: [] });
  const bases = { "app/models/user.rb": ["User", "ApplicationRecord"], "app/models/admin.rb": ["Admin", "User"], "app/models/staff.rb": ["Staff", "Admin"] };
  const parsed = rels.map((rel, i) => ({
    rel,
    ok: true,
    hits: { class_base: [site(...(bases[rel] ?? [`M${i}`, "ApplicationRecord"]))] },
  }));

  const slot = reduceArea(area, parsed).find((d) => d.key === "class_base");

  assert.equal(slot.learned, "ApplicationRecord");
  assert.equal(slot.candidates, 13);
  assert.equal(slot.conforming, 13, "Admin and Staff reach ApplicationRecord through User");
  // Recorded for the check, which sees only the files a branch changed: every
  // class here whose chain arrives at the base, since a new subclass of any of
  // them is the same inheritance.
  assert.deepEqual(slot.reaches, ["Admin", ...Array.from({ length: 10 }, (_, i) => `M${i}`), "Staff", "User"]);
});

test("a subclass of a class that does not reach the learned base is still the exception", () => {
  const { reduceArea } = reduce;
  const models = Array.from({ length: 10 }, (_, i) => `app/models/m${i}.rb`);
  const rels = [...models, "app/models/report.rb", "app/models/sales.rb", "app/models/loop_a.rb", "app/models/loop_b.rb"];
  const area = { langs: ["ruby"], files: rels.map((rel) => ({ rel, lang: "ruby" })) };
  const site = (self, base) => ({ conforming: false, where: self, class: base, self, nesting: [] });
  const bases = {
    "app/models/report.rb": ["Report", "Struct"],
    "app/models/sales.rb": ["Sales", "Report"],
    // A cycle is a NameError in Ruby; here it must end, and conform to nothing.
    "app/models/loop_a.rb": ["LoopA", "LoopB"],
    "app/models/loop_b.rb": ["LoopB", "LoopA"],
  };
  const parsed = rels.map((rel, i) => ({
    rel,
    ok: true,
    hits: { class_base: [site(...(bases[rel] ?? [`M${i}`, "ApplicationRecord"]))] },
  }));

  const slot = reduceArea(area, parsed).find((d) => d.key === "class_base");

  assert.equal(slot.conforming, 10);
  assert.equal(slot.candidates, 14);
});

test("a population that changed kind since the pin closes the slot the way a changed class does", () => {
  // The pinned counts answer a different sentence than today's when the class
  // moves, and equally when the class was learned over a different half of the
  // directory. Gating on one and not the other reads a baseline measured over
  // components against a population of helpers.
  const { blockOf } = reduce;
  const measured = { gate: null, pinned: { fileCount: 8, dirCount: 2 }, dims: [] };
  const base = (o) => dim({ candidates: 4, learned: "PascalCase", ...o });

  assert.equal(
    blockOf(dim({ learned: "PascalCase", learnedKind: "module" }), { baselineDim: base({ learnedKind: "jsx" }), measured }),
    "learned-moved"
  );
  assert.equal(
    blockOf(dim({ learned: "PascalCase", learnedKind: "jsx" }), { baselineDim: base({ learnedKind: "jsx" }), measured }),
    null
  );
});

/* --- the borrow decides on evidence, not on float rounding (#98) --- */

// A perfect sample of `n` sites, one per file, against a repository that holds
// the same claim without exception. Every gate but `evidence` is satisfied by
// construction, so the gate this returns is the borrow's answer alone.
//
// Read from three rather than from one: `concentration` wants three effective
// files and one site per file makes n of them, so n = 1 and n = 2 answer
// "concentration" whatever the borrow would have said. Three is also the
// thinnest slot D8 lets borrow at all, so nothing below it is reachable.
const perfectSample = (n) =>
  applyGates(
    dim({ ...spread(Array(n).fill(1)), applicability: n, langFileCount: n, files: paths(n) }),
    ctx({ areaFileCount: n, pooled: { candidates: n + 5000, conforming: n + 5000 } })
  );

test("a perfect sample of a claim held without exception borrows it at every size", () => {
  // `wilsonUpper(n, n)` is compared against a `restRatio` of exactly 1, and the
  // unclamped ratio lands on 0.9999999999999998 at 118 of the first 500 sizes.
  // On a measured front end that denied 37 rows at n = 12, 20, 21 and 31 while
  // n = 16, 17, 19 and 23 through 26 denied none, so the gate was reading the
  // rounding rather than the sample.
  const denied = [];
  for (let n = 3; n <= 500; n++) if (perfectSample(n).gate !== null) denied.push(n);

  assert.deepEqual(denied, [], "sizes where a perfect sample was refused a perfect prior");
});

test("the borrow is monotone in sample size at a fixed perfect ratio", () => {
  // The clearest statement of the defect: more of the same evidence never made
  // a claim less sure, and under the raw comparison it did.
  let borrowed = false;
  for (let n = 3; n <= 500; n++) {
    const speaks = perfectSample(n).gate === null;
    if (borrowed) assert.ok(speaks, `n=${n} lost a borrow that a smaller sample won`);
    borrowed = borrowed || speaks;
  }
  assert.ok(borrowed, "no size borrowed at all");
});

test("the upper bound of a perfect sample is exactly one", () => {
  // It is a probability, so it is never above one, and it is an upper bound on
  // the sample's own rate, so it is never below it.
  for (let n = 1; n <= 500; n++) {
    assert.equal(wilsonUpper(n, n), 1, `wilsonUpper(${n}, ${n})`);
    for (const k of [0, Math.floor(n / 2), n]) {
      const upper = wilsonUpper(k, n);
      assert.ok(upper <= 1, `wilsonUpper(${k}, ${n}) = ${upper} is above one`);
      assert.ok(upper >= k / n, `wilsonUpper(${k}, ${n}) = ${upper} is below its own rate`);
    }
  }
});

test("the bounds live in a leaf a hook can import without the reducer", () => {
  // The facts reader needs one bound, and reaching it through the reducer
  // loaded the registry, the walker and the parser into every hook process.
  const src = readFileSync(new URL("../plugins/anatomiya/lib/gates.mjs", import.meta.url), "utf8");
  assert.deepEqual([...src.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)["']\.{1,2}\//g)], []);
  assert.equal(wilsonLower(6, 6), 0.6096569663469354);
  assert.equal(wilsonUpper(12, 12), 1);
  assert.equal(wilsonUpper(9, 12), 0.9110599603710388);
});

test("a route table holding conforming routes is never named as its own slot's exception", () => {
  // All 40 sites sit in routes.tsx; naming it an exception tells an agent the
  // one file the claim was counted over is exempt from it.
  const slot = routeArea(Array(10).fill(4), { odd: 1 });
  assert.equal(slot.conforming, 39);
  assert.deepEqual(slot.exceptions, []);
  assert.equal(slot.moreExceptions, 0);
});

test("a file whose every site breaks a sectioned claim is still named its exception", () => {
  const area = { langs: ["jsx"], files: ["src/router/routes.tsx", "src/router/legacy.tsx"].map((rel) => ({ rel, lang: "jsx" })) };
  const site = (cls, i) => ({ conforming: false, where: `w${i}`, class: cls, section: `s${i}` });
  const parsed = [
    { rel: "src/router/routes.tsx", ok: true, facets: { jsx: true }, hits: { url_segment_case: Array.from({ length: 40 }, (_, i) => site("kebab-case", i)) } },
    { rel: "src/router/legacy.tsx", ok: true, facets: { jsx: true }, hits: { url_segment_case: [site("snake_case", 90), site("snake_case", 91)] } },
  ];
  const slot = reduce.reduceArea(area, parsed).find((d) => d.key === "url_segment_case");
  assert.deepEqual(slot.exceptions, [{ path: "src/router/legacy.tsx", count: 2 }]);
});

test("a two-sided sectioned claim names as its counter's exception only a file wholly on the claim's side", () => {
  // No shipped row is both, so the rule is held on a stand-in row the fold is handed.
  const row = { key: "sectioned_two_sided", tier: "syntactic", claim: "c", counterClaim: "the other", precision: "precise", langs: ["jsx"] };
  const area = { langs: ["jsx"], files: ["src/a.tsx", "src/b.tsx"].map((rel) => ({ rel, lang: "jsx" })) };
  const site = (conforming, i) => ({ conforming, where: `w${i}`, section: `s${i}` });
  const parsed = [
    { rel: "src/a.tsx", ok: true, facets: { jsx: true }, hits: { sectioned_two_sided: [site(true, 1), site(false, 2)] } },
    { rel: "src/b.tsx", ok: true, facets: { jsx: true }, hits: { sectioned_two_sided: [site(true, 3), site(true, 4)] } },
  ];
  const slot = reduce.reduceArea(area, parsed, { rows: [row] }).find((d) => d.key === "sectioned_two_sided");
  assert.deepEqual(slot.counterExceptions, [{ path: "src/b.tsx", count: 2 }]);
  assert.deepEqual(slot.exceptions, []);
});

const parsedSites = (rows) => rows.map(([rel, sites]) => ({ rel, ok: true, facets: {}, hits: { two_sided: sites.map((conforming, i) => ({ conforming, where: `w${i}` })) } }));
const TWO_SIDED = { key: "two_sided", tier: "syntactic", claim: "c", counterClaim: "the other", precision: "precise", langs: ["ts"] };
const foldSites = (rows) => reduce.reduceArea({ langs: ["ts"], files: rows.map(([rel]) => ({ rel, lang: "ts" })) }, parsedSites(rows), { rows: [TWO_SIDED] }).find((d) => d.key === "two_sided");

test("each side's files are the ones holding a site of that side", () => {
  const slot = foldSites([["a.ts", [true]], ["b.ts", [false]], ["c.ts", [true, false]]]);
  assert.deepEqual(slot.claimFiles, ["a.ts", "c.ts"]);
  assert.deepEqual(slot.counterFiles, ["b.ts", "c.ts"]);
});

test("the three files breaking a claim most are named, and the rest are counted", () => {
  const breaks = (n) => Array(n).fill(false);
  const slot = foldSites([["a.ts", breaks(1)], ["b.ts", breaks(2)], ["c.ts", breaks(5)], ["d.ts", breaks(3)], ["e.ts", breaks(1)], ["y.ts", [true]], ["z.ts", [true, true]], ["x.ts", [true]], ["w.ts", [true]], ["v.ts", [true]]]);
  assert.deepEqual(slot.exceptions, [{ path: "c.ts", count: 5 }, { path: "d.ts", count: 3 }, { path: "b.ts", count: 2 }]);
  assert.equal(slot.moreExceptions, 2);
  assert.deepEqual(slot.counterExceptions.map((e) => e.path), ["z.ts", "v.ts", "w.ts"]);
  assert.equal(slot.moreCounterExceptions, 2);
});

// One slot as the fold leaves it: `n` files of one site each, `k` of them conforming.
const slotOf = (path, n, k, o = {}) => ({
  key: "function_naming_case", claim: "c", precision: "precise", tier: "syntactic", candidates: n, conforming: k, applicability: n, langFileCount: n,
  effectiveFiles: n, top: { candidates: 1, conforming: 1, leastConforming: 1 }, files: Array.from({ length: n }, (_, i) => `${path}/f${i}.ts`), exceptions: [], ...o,
});
const openArea = (dims = [], pinned = null) => ({ gate: null, pinned, dims, lost: null });
const entryOf = (path, dims, measuredArea = openArea()) => ({ area: { path }, dims, measuredArea });
const verdictsOf = (entries, of) => reduce.gateAreas(entries, { shapeOf: () => ({ fileCount: 9, dirCount: 1 }), authorsOf: () => ({ authors: 3, counterAuthors: 3 }), repoAuthors: 3 })(of);

test("an area borrows no confidence from areas that learned another class", () => {
  const small = entryOf("small", [slotOf("small", 9, 9, { learned: "snake_case" })]);
  const rest = entryOf("rest", [slotOf("rest", 200, 200, { learned: "camelCase" })]);
  const [v] = verdictsOf([small, rest], small);
  assert.deepEqual([v.gate, v.borrowed, v.states], ["evidence", false, null]);
  const same = entryOf("rest", [slotOf("rest", 200, 200, { learned: "snake_case" })]);
  assert.equal(verdictsOf([small, same], small)[0].states, "claim", "and from one that learned its own it does");
});

test("an area borrows no confidence from areas that learned its class over another kind of file", () => {
  const small = entryOf("small", [slotOf("small", 9, 9, { learned: "PascalCase", learnedKind: "module" })]);
  const rest = entryOf("rest", [slotOf("rest", 200, 200, { learned: "PascalCase", learnedKind: "component" })]);
  assert.deepEqual(verdictsOf([small, rest], small).map((v) => [v.gate, v.states]), [["evidence", null]]);
});

test("what an area lends is counted at the pin, not off today's files", () => {
  const base = slotOf("rest", 200, 120);
  const rest = entryOf("rest", [slotOf("rest", 400, 396)], openArea([base], { fileCount: 200, dirCount: 1, toCurrent: new Map() }));
  const small = entryOf("small", [slotOf("small", 9, 9)]);
  const [v] = verdictsOf([small, rest], small);
  assert.deepEqual([v.gate, v.states], ["evidence", null], "120 of 200 at the pin lends nothing");
});

test("the directory gate reads the pinned shape", () => {
  const pinnedDim = slotOf("a", 60, 60);
  const e = entryOf("a", [slotOf("a", 60, 60)], openArea([pinnedDim], { fileCount: 60, dirCount: 1, toCurrent: new Map() }));
  const [v] = reduce.gateAreas([e], { shapeOf: () => ({ fileCount: 61, dirCount: 2 }), authorsOf: () => ({ authors: 3, counterAuthors: 3 }), repoAuthors: 3 })(e);
  assert.deepEqual([v.gate, v.states], [null, "claim"], "a directory added since the pin closes nothing");
});

test("the pinned record keeps the files the counter side excepts", () => {
  const ex = [{ path: "a/f0.ts", count: 1 }];
  const base = slotOf("a", 60, 0, { counterClaim: "other", counterExceptions: ex });
  const e = entryOf("a", [slotOf("a", 60, 0, { counterClaim: "other", counterExceptions: ex })], openArea([base], { fileCount: 60, dirCount: 1, toCurrent: new Map() }));
  const [v] = verdictsOf([e], e);
  assert.deepEqual(v.baseline.counterExceptions, ex);
});
