/**
 * What the lines a session just wrote break of the map's claims: the check's
 * judge over the files the session wrote, against the commit its turn began
 * on (A131).
 *
 * The body of `style-worker.mjs`, apart from it so a test can ask it in its own
 * process. It answers with the findings the end of a turn hands back and no
 * others; `check` prints every one.
 */
import { join } from "node:path";

import { readHead } from "./contained.mjs";
import { isCorpusPath, lsFiles } from "./corpus.mjs";
import { readFacts } from "./facts.mjs";
import { commitAt, resolveBaseRef } from "./git.mjs";
import { judgeSites, placedAmong } from "./judge.mjs";
import { familyOf, language, placeTestsOf } from "./langs.mjs";
import { MAX_FILE_BYTES } from "./limits.mjs";
import { pairedMoves } from "./moves.mjs";
import { byCode } from "./paths.mjs";
import { readAtRevision } from "./revision.mjs";

/**
 * Whether the end of a turn hands a finding back.
 *
 * MUST-FIX alone: the area's own file stated the claim to this path with its
 * counts, every site it was counted over holds, the predicate sees every site,
 * and this line is the first to break it.
 */
const handedBack = (finding) => finding.severity === "MUST-FIX";

/**
 * The findings on `files`, each `{ path, from }` as the working tree holds it
 * now, `from` its path at `base` or null; and how many files were read and judged.
 * `gone` names what `base` held and the tree no longer does.
 *
 * Nothing where the map cannot be read, and nothing where this run could not
 * answer for its comparison: a map the repository has moved away from caps
 * every finding of `check` below MUST-FIX, by the same function. That is asked
 * last, since a turn that broke nothing has no finding to cap.
 */
export async function judgeSession({ root, base, gone, files }) {
  const { facts } = readFacts(root);
  const head = facts === null ? null : await commitAt(root, "HEAD");
  if (head === null) return { files: 0, broken: [] };
  const from = base === "HEAD" ? head : base;
  const examined = (await withMoves(root, from, gone, files)).map((f) => ({ ...f, status: f.from === null ? "A" : "M", tree: true }));
  const { findings, headRecords } = await judgeSites(root, {
    examined,
    placed: placedAmong(examined, await tracked(root, examined)),
    areas: facts.areas,
    base: { head, mergeBase: from },
    mode: "compare",
    capped: null,
    caveats: [],
    frameworks: facts.corpus?.frameworks ?? [],
    capabilities: new Set(facts.corpus?.capabilities ?? []),
    cochange: facts.layout?.cochange ?? null,
    lazyFetch: false,
  });
  const broken = findings.filter(handedBack).sort((a, b) => byCode(a.path, b.path) || a.line - b.line);
  const answers = broken.length === 0 || (await capOf(root, facts, head)) === null;
  if (!answers) return { files: 0, broken: [] };
  return { files: [...headRecords.values()].filter((read) => read?.ok).length, broken };
}

/** Every file git tracks, where a changed file's language places its tests among them; else null, and nothing is listed. */
async function tracked(root, examined) {
  if (!examined.some((f) => placeTestsOf(language(f.path)) !== null)) return null;
  const listed = [];
  await lsFiles(root, (rel) => listed.push(rel));
  return listed;
}

/** Why `check` run here would cap every finding, or null where it would not. */
async function capOf(root, facts, head) {
  const { cappedBy, staleness } = await import("./check.mjs");
  const ref = await resolveBaseRef(root, null, { head });
  const base = { head, sha: ref.ok ? ref.tip : null, mergeBase: ref.ok && ref.forkPoint ? ref.sha : null };
  return cappedBy("compare", await staleness(root, facts, base));
}

// Past this many a turn moved a tree, and reading each file it left would take the time the judge has.
const GONE_MOST = 50;

/**
 * The files with `from` filled in for each one a plain `mv` moved: git pairs no
 * path it does not track, so such a file reads as new, and every site it came
 * with as one this session wrote. Past the bound nobody can say which new file
 * was an old one, and none of them is judged.
 */
async function withMoves(root, base, gone, files) {
  const taken = new Set(files.map((f) => f.from));
  const arrived = files.filter((f) => f.from === null);
  const kinds = new Set(arrived.map((f) => familyOf(language(f.path))));
  const left = gone.filter((path) => !taken.has(path) && isCorpusPath(path) && kinds.has(familyOf(language(path))));
  if (left.length === 0) return files;
  if (left.length > GONE_MOST) return files.filter((f) => f.from !== null);
  const was = await readAtRevision(root, base, left.map((rel) => ({ rel })), { withSource: true });
  was.dispose();
  const now = arrived.map((f) => [f.path, readHead(join(root, f.path), MAX_FILE_BYTES).head ?? ""]);
  const cameFrom = pairedMoves(new Map(now), new Map(was.files.map((f) => [f.rel, f.source])));
  return files.map((f) => (cameFrom.has(f.path) ? { ...f, from: cameFrom.get(f.path) } : f));
}
