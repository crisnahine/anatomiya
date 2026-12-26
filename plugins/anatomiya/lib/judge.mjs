/**
 * Which of the claims the map states the files of a change break: the one
 * judge.
 *
 * `check` asks it about a branch and the end-of-turn hook about what a session
 * just wrote, so the two never disagree about a line (A131). It reads both
 * revisions of every file, parses them, and judges each site against the slot
 * that speaks for its path. Which files changed, against which commit, and
 * what is done with a finding are the caller's.
 */
import { constants } from "node:fs";
import { open } from "node:fs/promises";

import { parseAll } from "./parse.mjs";
import { dimensionsFor } from "./walk.mjs";
import { isSource, safeResolve } from "./corpus.mjs";
import { language, placeTestsOf } from "./langs.mjs";
import { placedTests } from "./layout.mjs";
import { areaIndex } from "./areas.mjs";
import { droppedSlots, unexaminedPhrase, unstatedLine } from "./render.mjs";
import { statedSide } from "./slot.mjs";
import { MAX_FILE_BYTES } from "./limits.mjs";
import { claimFor } from "./dimensions-naming.mjs";
import { REGISTRY, rowsOfKind } from "./registry.mjs";
import { fileStem } from "./stems.mjs";
import { GIT } from "./git.mjs";
import { readAtRevision } from "./revision.mjs";
import { CAVEATS } from "./check-report.mjs";
import { declaredParents, newlyIntroduced } from "./introduced.mjs";
import { findingOf, outsideScope, outvoted, slotFor, verdictFor } from "./verdict.mjs";
import { claimsIn } from "./cochange.mjs";

// What a check asks of a commit: the bytes kept in the parent as well, because
// the report quotes them and resolves line numbers against them.
const REVISION_READ = { withSource: true, timeout: GIT.checkTimeoutMs };

/** Record why a run could not answer in full, by its code (`CAVEATS`) and in words. */
export function caveat(caveats, code, message) {
  caveats.push({ code, message });
}

/**
 * The findings on the files in `examined`, in the order they were given, and
 * what every reader of the run needs beside them: the parsed heads by path
 * (`headRecords`), the slots each area's file had no room for (`droppedIn`),
 * and the installs that were absent.
 *
 * `base` names the two commits, `head` and `mergeBase`, and `mode` says how the
 * two compare (`comparison`). A file with `tree` set is read from the working
 * tree on its head side. `capped` is why no finding of this run may be a
 * MUST-FIX, or null. Whatever could not be judged is pushed to `caveats`.
 * `lazyFetch` lets a partial clone fetch the base's blobs.
 */
export async function judgeSites(root, run) {
  const { examined, areas, cochange, frameworks, capabilities } = run;
  // Asked before anything is read, so a language nothing is claimed about costs
  // no blob at either revision.
  const claimed = examined
    .map((file) => ({ file, lang: language(file.path) }))
    .filter(({ lang }) => dimensionsFor([lang], { frameworks, capabilities, rows: REGISTRY }).length > 0);
  const droppedIn = droppedByArea(areas, cochange);
  const { jobs, parse } = await parsedJobs(root, claimed, run);
  const { records, missingEngines, missingGrammars, missingParser, missingStripper } = parse;
  const areaFor = areaIndex(areas);
  const bench = { ...run, records, droppedIn, areaFor, ancestorsOf: ancestorsIndex(areas), parentsIn: branchParents(jobs, records, areaFor, run) };
  const findings = jobs.flatMap((job) => judgeFile(job, bench));
  // A spec this branch wrote empty answers no obligation, as it answers none
  // in the map. Only the files this run parsed are known; the rest keep the
  // answer their names give.
  const headRecords = new Map(jobs.map((job) => [job.file.path, records.get(`head:${job.file.path}`)]));
  return { findings, headRecords, droppedIn, missingEngines, missingGrammars, missingParser, missingStripper };
}

/**
 * Which directives each area's file had no room to state, recomputed from the
 * same layout the writer uses so the map and the check cannot disagree. A
 * hand-edited record with no globs throws from the renderer; a run that
 * cannot recompute the set enforces what it always did rather than failing
 * the whole check over a rendering question.
 */
function droppedByArea(areas, cochange) {
  return new Map(
    areas.map((a) => {
      try {
        return [a.path, droppedSlots(a, claimsIn(cochange, a.path))];
      } catch {
        return [a.path, new Map()];
      }
    })
  );
}

/**
 * The examined files a language's tool collects as tests by where they sit,
 * asked of everything git tracks beside them (`tracked`), the way a scan asks it.
 *
 * Empty where no examined language has such a tool, and where git refused the
 * listing: the file is then read by what it holds alone.
 */
export function placedAmong(examined, tracked) {
  if (tracked === null || !examined.some((c) => placeTestsOf(language(c.path)) !== null)) return new Set();
  const listed = [...examined.map((c) => c.path), ...tracked].map((rel) => ({ rel, lang: language(rel) }));
  return placedTests(listed);
}

/**
 * Whether the path a file had at the base is one that held source there.
 *
 * `notes.txt` renamed to `notes.py` held nothing a row was ever asked of, so
 * the file arrives as an added one does and every site in it is new. Read as a
 * base it would go to the fallback language: text that is no JavaScript is
 * rejected there, and text that is would be taken for sites the base held.
 */
const heldSource = (file) => Boolean(file.from) && isSource(file.from);

/**
 * Each claimed file with its text at both revisions, and one parse of them all.
 *
 * The sources a finding quotes are held in the parent, so nothing past the
 * parse needs the files it read: leaving them until the run ends would keep
 * two copies of every examined file in the temporary directory.
 */
async function parsedJobs(root, claimed, run) {
  const { base, mode, lazyFetch = true } = run;
  const headWanted = new Map();
  const baseWanted = new Map();
  for (const { file, lang } of claimed) {
    if (!file.tree) headWanted.set(file.path, { rel: file.path, lang });
    // The base version is read with the rename map applied: at the merge base
    // the new path does not exist, and a path hash cannot tell a rename from a
    // delete plus an add. Only the head side is ever read from the tree, so no
    // edit of an agent's can move the base it is judged against.
    if (mode === "compare" && heldSource(file)) baseWanted.set(file.from, { rel: file.from, lang: language(file.from) });
  }

  // The head tree is on disk while the base read runs and both are on disk
  // through the parse below, so the guard that removes them opens before the
  // first read rather than around the parse alone.
  let atHead = null;
  let atBase = null;
  try {
    // One read per revision rather than one per file: the committed side of every
    // examined file is the same question asked of one commit, and asking it a
    // file at a time spawned a `cat-file` that waited on the one before it.
    // A blob is read by object name rather than by ref, so a pin file cannot
    // name something else and have it read as source.
    atHead = await readAtRevision(root, base.head, [...headWanted.values()], REVISION_READ);
    atBase = mode === "compare"
      ? await readAtRevision(root, base.mergeBase, [...baseWanted.values()], { ...REVISION_READ, lazyFetch })
      : null;
    const jobs = await jobsOf(root, claimed, { atHead, atBase }, run);
    return { jobs, parse: await parseAll(entriesOf(jobs, run.placed), { withProgram: true }) };
  } finally {
    atHead?.dispose();
    atBase?.dispose();
  }
}

/** The files whose text came back at every revision they are judged by; the rest are named in `caveats`. */
async function jobsOf(root, claimed, { atHead, atBase }, { mode, caveats }) {
  const headBlobs = new Map(atHead.files.map((f) => [f.rel, f]));
  const baseBlobs = new Map((atBase?.files ?? []).map((f) => [f.rel, f]));
  const headOverCap = new Set(atHead.missing.filter((m) => m.reason === "over size cap").map((m) => m.rel));

  const jobs = [];
  for (const { file, lang } of claimed) {
    const atHeadBlob = headBlobs.get(file.path);
    const read = file.tree
      ? await treeSource(root, file.path)
      : { source: atHeadBlob ? atHeadBlob.source : null, oversize: headOverCap.has(file.path) };
    const source = read.source;
    // Past the cap is the parser's own cause, which it never gets to answer:
    // both readers stop at the size it skips at. Named as one that would not
    // come back, it read as git or disk trouble, where the cause is a file
    // nobody writes by hand.
    if (source === null && read.oversize) {
      const past = { kind: "oversize" };
      caveat(caveats, unreadCode(past), `${file.path} ${unreadReason(past)}, so it was not checked`);
      continue;
    }
    if (source === null) {
      // One code for both, because either way the head version is what this
      // run did not get; the sentence says which of the two it looked in.
      caveat(
        caveats,
        CAVEATS.HEAD_UNREADABLE,
        file.tree ? `could not read ${file.path} in the working tree` : `could not read ${file.path} at HEAD`
      );
      continue;
    }
    const job = { file, lang, source, abs: atHeadBlob?.abs ?? null, base: null, baseAbs: null };

    if (mode === "compare" && heldSource(file)) {
      const atMergeBase = baseBlobs.get(file.from);
      // Without the base version every site in the file reads as new, which is
      // the forgery this design exists to prevent. Say so and check nothing.
      if (!atMergeBase) {
        caveat(
          caveats,
          CAVEATS.BASE_UNREADABLE,
          `could not read ${file.from} at the merge base, so ${file.path} was skipped`
        );
        continue;
      }
      job.base = atMergeBase.source;
      job.baseAbs = atMergeBase.abs;
    }
    jobs.push(job);
  }
  return jobs;
}

/** What the parser is handed: each job's head, and its base under a label of its own where it has one. */
function entriesOf(jobs, placed) {
  const entries = [];
  for (const job of jobs) {
    // A file read from the working tree is the one side that arrives as bytes.
    // The parser gets a copy rather than the live path, because the text every
    // offset here is resolved against is the copy this run read.
    // The head's facets say what kind of file both revisions are, so only the head is told where it sits.
    entries.push({ rel: `head:${job.file.path}`, path: job.file.path, lang: job.lang, placed: placed.has(job.file.path), ...(job.abs ? { abs: job.abs } : { source: job.source }) });
    // Under the path it had at the base, which is what picks the grammar: a
    // `.ts` renamed to `.tsx` was parsed as TSX, where a generic arrow that
    // is valid TypeScript is a syntax error, and the whole file was skipped.
    if (job.base !== null) {
      entries.push({ rel: `base:${job.file.from}`, path: job.file.from, lang: language(job.file.from), abs: job.baseAbs });
    }
  }
  return entries;
}

/**
 * The superclasses the change's own files declare, by area. Per area, as the
 * fold holds them: a base one changed file adds is what the subclasses in
 * another resolve through.
 */
function branchParents(jobs, records, areaFor, { frameworks, capabilities }) {
  const declaredIn = new Map();
  for (const job of jobs) {
    const area = areaFor(job.file.path);
    const headParse = records.get(`head:${job.file.path}`);
    if (!area || !headParse?.ok || !headParse.program) continue;
    const declared = declaredParents({
      path: job.file.path,
      lang: job.lang,
      frameworks,
      capabilities,
      head: { program: headParse.program, source: headParse.text ?? job.source, comments: headParse.comments, facets: headParse.facets },
    });
    if (!declaredIn.has(area.path)) declaredIn.set(area.path, new Map());
    const into = declaredIn.get(area.path);
    for (const [key, parents] of declared) {
      if (!into.has(key)) into.set(key, new Map());
      for (const [self, parent] of parents) if (!into.get(key).has(self)) into.get(key).set(self, parent);
    }
  }
  return declaredIn;
}

/** The findings on one file: its name's, which need no tree, then its sites'. */
function judgeFile(job, bench) {
  const named = nameFindings(job, bench);
  const parses = usableParses(job, bench);
  return parses === null ? named : [...named, ...siteFindings(job, parses, bench)];
}

function nameFindings(job, { records, areaFor, ancestorsOf, droppedIn, capped }) {
  const path = job.file.path;
  const area = areaFor(path);
  const headParse = records.get(`head:${path}`);
  const findings = [];
  for (const row of CORPUS_ROWS) {
    // The same fallback the tree rows get: an area with no slot for the
    // filename claim is one where nothing classified, not one that declined
    // the convention, and the nearest enclosing area that states one
    // measured a population this directory sits inside (`slotFor`).
    const slot = slotFor(area, row.key, ancestorsOf);
    const named = filenameFinding(row, job, slot?.from ? { ...area, dimensions: [slot.dim] } : area, capped, {
      dropped: droppedOf(droppedIn, area, row.key),
      // Null where the file went unread, which is a kind a narrowed row
      // declines to guess. The caveat says the file went unread.
      facets: headParse?.facets ?? null,
      from: slot?.from ?? null,
    });
    if (named) findings.push(named);
  }
  return findings;
}

/** Both revisions' parses where the file can be judged by them, `base` undefined for a file with none; null where it cannot, which `caveats` then says. */
function usableParses(job, { records, caveats }) {
  const path = job.file.path;
  const head = records.get(`head:${path}`);
  if (!head || !head.ok || !head.program) {
    caveat(caveats, unreadCode(head), `${path} ${unreadReason(head)}, so it was not checked`);
    return null;
  }
  if (head.oneBranch) {
    caveat(caveats, CAVEATS.HEAD_ONE_BRANCH, `${path} was read with one branch of each #if, so its other branches were not checked`);
  }
  const base = job.base === null ? undefined : records.get(`base:${job.file.from}`);
  // A base version that exists but will not parse is not an empty base
  // version. Treating it as one would charge the author with every site the
  // file already held.
  if (base && !(base.ok && base.program)) {
    caveat(caveats, CAVEATS.BASE_UNPARSED, `${path} did not parse at the merge base, so it was skipped`);
    return null;
  }
  return { head, base };
}

function siteFindings(job, { head, base }, bench) {
  const { mode, added, frameworks, capabilities, areaFor, ancestorsOf, parentsIn, droppedIn, capped } = bench;
  const path = job.file.path;
  const area = areaFor(path);
  const introduced = newlyIntroduced({
    area,
    ancestorsOf,
    path,
    // The path the file had at the base, so a rename keeps every identity;
    // introduced.mjs says why the line never is one.
    keyPath: job.file.from || path,
    lang: job.lang,
    frameworks,
    capabilities,
    // The text each tree was read from, which for a C# file read with one branch is not the file as written.
    head: { program: head.program, source: head.text ?? job.source, comments: head.comments, stripped: head.stripped, facets: head.facets },
    base: mode === "added-lines" || !base ? null : { program: base.program, source: base.text ?? job.base, comments: base.comments, stripped: base.stripped },
    addedLines: mode === "added-lines" ? (added && added.get(path)) || [] : null,
    parents: area ? parentsIn.get(area.path) : undefined,
  });

  const findings = [];
  for (const f of introduced) {
    // The area's own slot, or the nearest enclosing area's that states one.
    // Where neither is, and outside every area, nothing was counted for the
    // row's sentence to rest on, so nothing is said (C57). Which slot speaks
    // and how far it is trusted are `verdict.mjs`'s (H24, H46).
    const slot = slotFor(area, f.dimension, ancestorsOf);
    if (!slot || outsideScope(slot.dim, path) || outvoted(slot.dim)) continue;
    const verdict = verdictFor({ path, oldPath: job.file.from }, slot, { area, capped, dropped: droppedOf(droppedIn, area, f.dimension) });
    findings.push(
      findingOf({
        ...verdict,
        path,
        oldPath: job.file.from === path ? null : job.file.from,
        line: f.line,
        area: area.path,
        dimension: f.dimension,
        ...(!slot.from ? spokenClaim(f.claim, area, slot.dim) : { claim: f.claim }),
        precision: f.precision,
        where: f.where,
        snippet: f.text,
      })
    );
  }
  return findings;
}

// The rows whose site is the filename, found by kind rather than by key, so a
// second corpus row is enforced the day it is declared instead of stating in
// the map and enforcing nothing (the H12 asymmetry, structurally closed).
const CORPUS_ROWS = rowsOfKind("corpus");

// A slot no gate stated speaks as the count its area file prints for it: the majority's sentence alone reads as advice.
// That line ends on the gate, so its finding carries `toldInClaim` and no writer repeats the NIT's reason under it.
const spokenClaim = (claim, area, dim) =>
  statedSide(dim).states === null ? { claim: unstatedLine(area, dim, claim), toldInClaim: true } : { claim };

/** How an area's file dropped this slot, `named` or `unnamed`, or false where it printed it. */
export function droppedOf(droppedIn, area, key) {
  return (area && droppedIn?.get(area.path)?.get(key)) || false;
}

/**
 * Whether a name that is no PascalCase is still the only one its file could take in a directory of such names.
 *
 * `ERC4626.sol` is the standard's own name, and capitals and digits are as near PascalCase as it comes. In a file that
 * holds JSX, React requires a hook to open on `use`, and a test takes the name of the file it covers.
 */
function namedByItsSubject(path, facets) {
  if (/^\p{Lu}[\p{Lu}\d]*$/u.test(fileStem(path))) return true;
  return facets?.jsx === true && (/^use\p{Lu}/u.test(fileStem(path)) || /\.(?:test|spec)\.[^./]+$/.test(path));
}

/**
 * A corpus row's site is the name itself, which no tree walk sees. A file
 * this branch created answers it outright; a rename answers it only when the
 * name changed class, because the old name predates the branch and a same-class
 * rename kept the convention.
 */
function filenameFinding(row, job, area, capped, { dropped = false, facets = null, from = null } = {}) {
  const path = job.file.path;
  const nameDim = area && (area.dimensions || []).find((d) => d.key === row.key);
  if (!nameDim || typeof nameDim.learned !== "string" || !row.classes.includes(nameDim.learned)) return null;
  if (outsideScope(nameDim, path) || outvoted(nameDim)) return null;
  // The class was learned over one kind of file, so the other kind expressed no
  // opinion about it. A file this run could not read carries no facets, and its
  // kind is unknown rather than the one an absent facet spells: reading it as a
  // module judged an unread component at MUST-FIX, one line under the caveat
  // saying the file was not checked.
  if (row.splitBy && typeof nameDim.learnedKind === "string") {
    if (facets === null || row.splitBy({ facets }) !== nameDim.learnedKind) return null;
  }
  // A name spelling no class at all is a site with no vote, and it was the
  // violation this could not see: only a name spelling a different class was
  // caught. The two names that spell every class are still not sites.
  if (!row.isSite(path, facets)) return null;
  if (nameDim.learned === "PascalCase" && namedByItsSubject(path, facets)) return null;
  const cls = row.classify(path);
  const renamedFrom = job.file.from;
  // A rename answers the claim only where the name changed what it says. Two
  // names can both classify to null for opposite reasons, so the comparison is
  // over the pair: `index.ts` is not a site and `TMP_FILE.ts` spells no class,
  // and comparing null against null read that rename as no change at all.
  const answers =
    !renamedFrom ||
    (renamedFrom !== path &&
      (row.isSite(renamedFrom, facets) !== row.isSite(path, facets) || row.classify(renamedFrom) !== cls));
  if (!answers || cls === nameDim.learned) return null;
  // A name spelling no class is the omission, and an omission is reported only
  // where the map stated the claim: "name this file differently" is advice, and
  // on a row the gates suppressed it is advice the map itself refuses to print.
  // A name spelling a different class is the count speaking and is reported
  // either way.
  if (cls === null && statedSide(nameDim).states === null) return null;
  const oldPath = renamedFrom && renamedFrom !== path ? renamedFrom : null;
  // Capped at FIX where the sentence came from an area above: that area's file
  // is not delivered here, so the map did not tell this file's author.
  const verdict = verdictFor({ path, oldPath }, { dim: nameDim, from }, { area, capped, dropped });
  return findingOf({
    ...verdict,
    path,
    oldPath,
    line: 1,
    area: area.path,
    dimension: row.key,
    // Worded by the row's owner, which also knows the kind the narrowing left
    // out and the two rules the template alone cannot carry.
    ...spokenClaim(claimFor(row, nameDim.learned, nameDim.narrowed === true ? nameDim.learnedKind : undefined), area, nameDim),
    precision: nameDim.precision ?? "precise",
    snippet: path.slice(path.lastIndexOf("/") + 1),
  });
}

/**
 * Why a file went unread, in the scan's own vocabulary and with the same four
 * causes kept apart, because the reader's next move differs for each: a crash
 * is this tool's problem, rejected syntax is the branch's own code, the cap is
 * a generated file nobody writes by hand, and the rest is this tool or the
 * filesystem. A rejected record says what its engine's rejection means, and a
 * grammar's is worded as this tool's limit under the same code.
 *
 * The sentence and the code sit in one table, so the split a human reads and
 * the split anything else branches on can never name different causes.
 */
const UNREAD = {
  crashed: { phrase: "crashed", code: CAVEATS.HEAD_CRASHED },
  oversize: { phrase: "skipped", code: CAVEATS.HEAD_OVERSIZE },
  rejected: { phrase: "syntaxErrors", code: CAVEATS.HEAD_REJECTED },
};

// A record naming none of the three, and no record at all, are one answer:
// this tool or the filesystem could not produce the file.
const UNREAD_ELSE = { phrase: "failed", code: CAVEATS.HEAD_UNPARSED };

const unreadOf = (parse) => UNREAD[parse && parse.kind] ?? UNREAD_ELSE;

/** The cause as a sentence. This surface names one file, so it is singular. */
export function unreadReason(parse) {
  return unexaminedPhrase(unreadOf(parse).phrase, 1, parse?.rejects);
}

/** The same cause as a code, for a reader that does not read the sentence. */
export function unreadCode(parse) {
  return unreadOf(parse).code;
}

/**
 * The areas one area sits inside, nearest first.
 *
 * A dimension that finds zero sites in an area produces no slot at all, so an
 * area whose baseline held no site of a construct has no sentence to ask and
 * the first one it ever sees is unaskable, at any severity. That is blinder
 * than an uncovered file, which at least gets the model-default NIT. The
 * ancestor's sentence was measured over a population this directory sits
 * inside, which is the smallest honest thing to fall back to.
 *
 * Built once per area list rather than per file: the lookup sits inside a
 * per-file loop and a repository's areas are a fixed list per run.
 */
function ancestorsIndex(areas = []) {
  const up = new Map();
  // A record somebody edited by hand can carry an area with no path at all, and
  // this runs before anything reads one, so an entry without a path is passed over.
  for (const a of areas.filter((x) => x && typeof x.path === "string")) {
    const above = areas
      .filter((o) => o && typeof o.path === "string")
      .filter((o) => o.path !== a.path && (o.path === "." || a.path.startsWith(`${o.path}/`)))
      // Nearest first: the longest matching prefix is the closest enclosing
      // area, and the repository root is furthest of all.
      .sort((x, y) => (x.path === "." ? 1 : y.path === "." ? -1 : y.path.length - x.path.length));
    up.set(a.path, above);
  }
  return (area) => (area ? up.get(area.path) ?? [] : []);
}

/**
 * One path as it stands on disk, as `{ source, oversize }`, the source null
 * where it was not read and `oversize` saying whether the cap was why.
 *
 * Resolved rather than joined. The scan refuses to write through a link out of
 * the repository, and this reads, so it refuses to read through one: the text
 * a dimension matches reaches a report the agent reads back, and a link is
 * enough to put a file from anywhere on the machine in it.
 */
async function treeSource(root, path) {
  const unread = { source: null, oversize: false };
  const abs = safeResolve(root, path);
  if (abs === null) return unread;
  // One handle, opened once and asked its own size: a path stat'd and then read
  // is two lookups of a name, and the file behind the name can be replaced
  // between them. The bound is the one the committed side reads under, because
  // the two sides disagreeing on what is too big is what `limits.mjs` stops.
  // `O_NONBLOCK`, or a fifo at the path waits for a writer that never comes.
  let handle = null;
  try {
    handle = await open(abs, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    const info = await handle.stat();
    if (!info.isFile()) return unread;
    if (info.size > MAX_FILE_BYTES) return { source: null, oversize: true };
    return { source: await handle.readFile("utf8"), oversize: false };
  } catch {
    return unread;
  } finally {
    await handle?.close();
  }
}
