import {
  Unasked, changedSinceWorktree, diffRange, filesAt, isSha, mergeBase, resolveBaseRef, shaReachable,
} from "./git.mjs";
import { existsSync, mkdirSync } from "node:fs";
import { basename, join, dirname } from "node:path";

import { areaCeiling, areaLabel, areaOwner, dirCount } from "./areas.mjs";
import { generatedAt, isCorpusPath, langsIn } from "./corpus.mjs";
import { engineOf, language, readAsText } from "./langs.mjs";
import { readAtRevision } from "./revision.mjs";
import { plural } from "./render-layout.mjs";
import { encodePath, quotePath, sanitisePath } from "./encode.mjs";
import { applyPairings } from "./pairing.mjs";
import { readRecord } from "./facts.mjs";
import { atomic } from "./store.mjs";
import { byCode } from "./paths.mjs";
import { blockedOnTheWay, leafReplaceable, outsideClaude, readHead, resolveInside } from "./contained.mjs";
import { mainCheckoutOf } from "./worktree.mjs";

export const PIN_PATH = ".claude/anatomiya/baseline.json";
export const PIN_SCHEMA = 1;

/**
 * The pin: which files each area held at the moment a human accepted it.
 *
 * The file list is the whole point (E1). A baseline recomputed by re-running
 * today's glob against the old commit re-selects only the files that are still
 * there, so moving the violating files into a new directory or a denied one
 * lifts the baseline ratio to 1.00 with every other guard still holding.
 *
 * It deliberately stores no counts. There is nothing to fall back to when the
 * sha goes unreachable, and stored counts are exactly the numbers this guard
 * exists to verify (E3).
 */
export function buildPin(areas, { sha, corpus = null, ceiling = null, build = null }) {
  if (!isSha(sha)) throw new Error(`baseline sha is not a sha: ${sha}`);
  return {
    schema: PIN_SCHEMA,
    sha,
    // The corpus size the layout was resolved from. The area floor is a step
    // function of it, so without it one added file re-partitions the repository
    // and every area reads as a population change.
    ...(isCount(corpus) ? { corpus } : {}),
    // The area ceiling the give-back settled on, where it rose past the plain
    // one. A scan under the pin folds to it and gives nothing back, so an edit
    // that makes an area count nothing moves no other area until the pin moves.
    ...(isCount(ceiling) ? { ceiling } : {}),
    // The version that listed the files. Another one can read languages this
    // one could not, and a file it lists and this one did not is no newer code.
    ...(build === null ? {} : { build }),
    areas: [...areas]
      .map((a) => ({ id: a.id, path: a.path, files: a.files.map((f) => f.rel).sort() }))
      .sort((a, b) => byCode(a.path, b.path)),
  };
}

/**
 * Where the pin lives, resolved rather than joined: the containment the map and
 * the facts record already carry (F2). `join` normalises `..` and follows no
 * link, so a tracked `.claude -> ../victim` (git mode 120000, which survives a
 * clone) had `pin` write baseline.json into a directory the repository does not
 * own, and had every later scan and check read its population from there.
 * `null` is a store outside the repository.
 */
function pinFile(root) {
  const dir = resolveInside(root, dirname(PIN_PATH));
  return dir === null ? null : join(dir, basename(PIN_PATH));
}

/**
 * The file a pin would be written to, refused before anything is planned (A19).
 *
 * Every shape the write cannot get past is refused here, by name, because this
 * is what a dry run asks: a file at `.claude` or at the store, or a directory at
 * baseline.json, let `pin --dry-run` say "would write" and `pin` die on a raw
 * `ENOTDIR`, `EEXIST` or `EISDIR`. A link at the leaf is not refused: the
 * rename replaces the entry, and the read side refuses to follow it out.
 */
export function pinTarget(root) {
  const path = pinFile(root);
  if (path === null) throw new Error(`${outsideClaude(dirname(PIN_PATH))}, so no pin is written there`);
  const blocked = blockedOnTheWay(root, dirname(PIN_PATH));
  if (blocked !== null) throw new Error(`${blocked.sentence}, so no pin is written there: ${blocked.remedy} and pin again`);
  if (!leafReplaceable(path)) throw new Error(`${PIN_PATH} is not a file, so no pin is written there: remove it and pin again`);
  return path;
}

export function loadPin(root) {
  return readPin(root).pin;
}

/**
 * The pin on disk, or why the file there is not one this build can read.
 *
 * Both halves, because a file that will not load and no file at all get the
 * same counts-only answer and need different sentences: a committed pin that
 * conflicted on a merge, or one a newer build wrote, printed "no baseline
 * pinned" in a repository that had one, and `pin` then overwrote it as if it
 * were the first.
 */
export function readPin(root) {
  // A pin outside the repository is no pin: the same counts-only answer an
  // unreadable one gets, never a population a directory we do not own chose.
  //
  // The leaf is resolved as well as its directory. `atomic` replaces a link
  // there as an entry, but a read follows it, and a committed
  // `baseline.json -> /elsewhere/baseline.json` had this return the pin outside.
  if (pinFile(root) === null) return { pin: null, unreadable: null };
  const path = resolveInside(root, PIN_PATH);
  if (path === null) return { pin: null, unreadable: null };
  const { record, oversize } = readRecord(path);
  if (oversize) return { pin: null, unreadable: "it is past the size this reads" };
  if (record === null) {
    const kind = readHead(path, 0).kind;
    if (kind === "file") return { pin: null, unreadable: "it does not parse as JSON" };
    if (kind === "unreadable" && existsSync(path)) return { pin: null, unreadable: "it could not be opened" };
    // No pin here at all. A linked worktree reads its main checkout's: the pin
    // names commits in the history both share, the hooks already read that
    // checkout's map there (A93), and without it every finding in the place a
    // session goes to work was capped at FIX in a repository that had a pin.
    // Only the absence falls through; a pin the worktree has, readable or not,
    // is its own answer. `pin` there still writes the worktree's own.
    const main = mainCheckoutOf(root);
    return main === null ? { pin: null, unreadable: null } : readPin(main);
  }
  const why = pinProblem(record);
  return why === null ? { pin: record, unreadable: null } : { pin: null, unreadable: why };
}

/**
 * Why a parsed record is not a pin this build reads, or null.
 *
 * Only this module's own words go into the answer, never a value out of the
 * file, which the repository controls and every caller prints.
 */
function pinProblem(pin) {
  if (!pin || typeof pin !== "object" || Array.isArray(pin)) return "it is not a pin";
  if (pin.schema !== PIN_SCHEMA) {
    const found = Number.isInteger(pin.schema) ? `it is schema ${pin.schema}` : "it names no schema this reads";
    return `${found} and this build reads ${PIN_SCHEMA}`;
  }
  if (!isSha(pin.sha)) return "the commit it names is not a sha";
  // A half-shaped area is a pin that reads as a smaller population than the
  // one a human accepted, which is the direction that manufactures claims.
  // Refusing the whole file drops to counts-only instead.
  if (!Array.isArray(pin.areas) || !pin.areas.every(isPinnedArea)) return "an area in it is not whole";
  // The corpus size decides the area floor, so a value no scan could have
  // written re-partitions the repository: `-5` took the floor to NaN and made
  // every one-file directory an area. A count below the files the pin itself
  // lists is one no scan wrote either.
  if (pin.corpus !== undefined) {
    const listed = new Set(pin.areas.flatMap((a) => a.files)).size;
    if (!isCount(pin.corpus) || pin.corpus < listed) return "the corpus size it names is not a count of its files";
  }
  // A give-back settles on the count of areas it returned, and only above the
  // plain ceiling, so a value outside the two is one no pin wrote. The pin
  // writes its own area list too, so twice the clamped plain ceiling is the
  // bound a hand-edited list cannot lift.
  if (pin.ceiling === undefined) return null;
  if (!isCount(pin.ceiling) || pin.ceiling > pin.areas.length) return "the area ceiling it names is not a count of its areas";
  if (pin.corpus === undefined) return "the area ceiling it names comes with no corpus size";
  const plain = areaCeiling(pin.corpus);
  if (pin.ceiling <= plain || pin.ceiling > 2 * plain) return "the area ceiling it names is outside what a pin of its corpus can settle on";
  return null;
}

/** A number of files: a non-negative safe integer, which NaN and -5 are not. */
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;

function isPinnedArea(a) {
  return !!a
    && typeof a.path === "string" && a.path.length > 0
    && Array.isArray(a.files) && a.files.every((f) => typeof f === "string" && f.length > 0);
}

export function writePin(root, pin) {
  const path = pinTarget(root);
  mkdirSync(dirname(path), { recursive: true });
  atomic(path, JSON.stringify(pin, null, 2) + "\n");
  return path;
}

/**
 * What a re-pin would accept.
 *
 * Re-pinning is a separate command and nothing in the scan path calls this or
 * points a human at it (E5). An earlier design suggested re-pinning exactly
 * when post-baseline sites outnumbered baseline sites, which is the moment the
 * agent's own output is largest and the suggestion launders it.
 */
export function pinDelta(oldPin, newPin) {
  const before = oldPin ? indexAreas(oldPin) : new Map();
  const after = indexAreas(newPin);
  // Entering and leaving are asked of the whole population, never of one area.
  // A file that crossed from one area to another is still counted at the pin,
  // and summed per area it read as one file entering and one leaving: a floor
  // step that re-partitions a repository reported every file it moved as a
  // departure, on the line a human reads before accepting the pin.
  const was = populationOf(before);
  const is = populationOf(after);

  const areas = [];
  for (const [path, next] of after) {
    const prev = before.get(path);
    const arrived = [...next.files].filter((f) => !prev || !prev.files.has(f));
    const departed = prev ? [...prev.files].filter((f) => !next.files.has(f)) : [];
    if (!prev || arrived.length || departed.length) areas.push(split(path, arrived, departed, { isNew: !prev }));
  }
  for (const [path, prev] of before) {
    if (!after.has(path)) areas.push(split(path, [], [...prev.files], { gone: true }));
  }

  areas.sort((a, b) => byCode(a.path, b.path));
  return {
    from: oldPin ? oldPin.sha : null,
    to: newPin.sha,
    areas,
    addedFiles: [...is].filter((f) => !was.has(f)).length,
    removedFiles: [...was].filter((f) => !is.has(f)).length,
    movedFiles: new Set(areas.flatMap((a) => a.movedIn)).size,
  };

  function split(path, arrived, departed, tag) {
    return {
      path,
      added: arrived.filter((f) => !was.has(f)).sort(),
      removed: departed.filter((f) => !is.has(f)).sort(),
      movedIn: arrived.filter((f) => was.has(f)).sort(),
      movedOut: departed.filter((f) => is.has(f)).sort(),
      ...tag,
    };
  }
}

function populationOf(areas) {
  const all = new Set();
  for (const a of areas.values()) for (const f of a.files) all.add(f);
  return all;
}

/**
 * The delta a re-pin prints before it writes. Facts only, no recommendation.
 *
 * The paths come out of the pin file, so they are repository-controlled and go
 * through the encoder like every other such value (F4).
 */
export function formatDelta(delta) {
  const lines = [
    delta.from
      ? `baseline ${short(delta.from)} -> ${short(delta.to)}`
      : `baseline pinned at ${short(delta.to)}`,
    // Both verbs, not just the noun: the first pass at this fixed the count and
    // left "1 file enter ... 1 leave it" on the line a human reads before
    // accepting a population.
    `${plural(delta.addedFiles, "file")} ${delta.addedFiles === 1 ? "enters" : "enter"} the baseline population, ` +
      `${delta.removedFiles} ${delta.removedFiles === 1 ? "leaves" : "leave"} it` +
      (delta.movedFiles ? `, ${plural(delta.movedFiles, "file")} ${delta.movedFiles === 1 ? "moves" : "move"} between areas` : ""),
  ];
  // A first pin has nothing to compare against, so every area is new by
  // arithmetic and a line per directory says the same thing once per directory.
  // The count is the only fact those lines carried that the two lines above do
  // not. A re-pin keeps them: there the numbers differ from each other, and a
  // population change is what a human is being asked to accept.
  if (!delta.from) {
    lines.push(`${plural(delta.areas.length, "area")} ${delta.areas.length === 1 ? "enters" : "enter"} it`);
    return lines.join("\n");
  }
  lines.push("");
  for (const a of delta.areas) {
    const tag = a.isNew ? " (new area)" : a.gone ? " (area gone)" : "";
    // A move is said as a count beside the area rather than listed under it,
    // where only the files that left the population go.
    const moved = [
      a.movedIn?.length ? `${a.movedIn.length} moved in` : null,
      a.movedOut?.length ? `${a.movedOut.length} moved out` : null,
    ].filter(Boolean);
    // Named as the overview names it. The record keeps each path, which the pin is keyed by.
    lines.push(`${quotePath(areaLabel(a.path, sanitisePath))}${tag}  +${a.added.length} -${a.removed.length}${moved.map((m) => `, ${m}`).join("")}`);
    for (const f of a.removed.slice(0, 5)) lines.push(`  - ${encodePath(f)}`);
    if (a.removed.length > 5) lines.push(`  - and ${a.removed.length - 5} more`);
  }
  return lines.join("\n");
}

function short(sha) {
  return sha ? sha.slice(0, 8) : "none";
}

function indexAreas(pin) {
  const m = new Map();
  for (const a of pin.areas) m.set(a.path, { id: a.id, path: a.path, files: new Set(a.files) });
  return m;
}

/* --- what the scan asks for --- */

/**
 * One record per area, carrying everything a verdict reads: what the map should
 * report about the population, the shape the gates measure against, the counts
 * the dimension had at the pin, and what closes the area before any gate is
 * asked at all.
 *
 * One record shape, so a caller reads a verdict's inputs without knowing how a
 * population is matched, which files were materialised, or in what order any of
 * it has to happen.
 */
export async function measure(root, state, areas, { headParsed = null, parse, reduce }) {
  const populations = new Map();
  if (!state.countsOnly) {
    for (const area of areas) populations.set(area.id, baselinePopulation(state, area));
  }
  const measured = await countAtPin(root, state, areas, populations, { headParsed, parse, reduce });

  const out = new Map();
  for (const area of areas) {
    const population = populations.get(area.id) ?? null;
    const baseline = measured.get(area.id) ?? null;
    const counted = baseline !== null && baseline.gate === null;
    out.set(area.id, {
      population: population
        ? { status: population.status, files: population.files.length, missing: population.missing.length }
        : { status: state.status, files: 0, missing: 0 },
      pinned: counted ? pinnedShape(population) : null,
      dims: counted ? baseline.dims : [],
      gate: areaBlock(state, population, baseline),
      lost: population?.lost ?? null,
    });
  }
  out.truncated = Boolean(measured.truncated);
  return out;
}

/**
 * The pinned population's shape, which is what every count gate reads (D6).
 * Today's shape includes whatever the agent under review just wrote, and a
 * directive derived from that is the agent quoting itself back.
 *
 * Called a shape rather than a scope: CONTEXT.md keeps that word off both an
 * area and a population deliberately.
 */
function pinnedShape(population) {
  return {
    fileCount: population.files.length,
    dirCount: dirCount(population.files.map((f) => f.rel)),
    // The pinned path to the name the file carries today, so a gate reading the
    // pinned file list can still ask who wrote what is on disk now (E7).
    toCurrent: new Map(population.files.map((f) => [f.rel, f.currentRel ?? f.rel])),
  };
}

/**
 * What closes a whole area before any gate is consulted.
 *
 * An unreachable pin drops the whole scan to counts (E3). No pin at all is a
 * repository nobody has accepted a baseline for yet: the gates read the current
 * population, and with no baseline recorded the check phase cannot raise any
 * finding above FIX.
 */
function areaBlock(state, population, baseline) {
  if (state.status === "unreachable") return "unreachable";
  if (state.countsOnly) return null;
  if (!population) return state.status;
  if (baseline && baseline.gate) return baseline.gate;
  return population.directive ? null : population.status;
}

/**
 * Everything the scan needs to know about the baseline, resolved once, with the
 * pin read here rather than by the caller.
 *
 * One of the three entry points this module offers the scan, with `measure`
 * and `baselinePopulation`. Everything else here is the check's or this
 * module's own, so the order these must be called in stays inside the module
 * rather than in a caller.
 *
 * `countsOnly` is the hard stop: no pin, a pin this build cannot read, or a
 * pinned sha this repository can no longer reach, and every directive drops to
 * counts (E3).
 *
 * `partitionSize` is the corpus size the pin was taken over. The area floor is a
 * step function of it, so a caller deriving it from today's file count
 * re-partitions the repository on one added file, and every area then reads as
 * a population change against a pin that knew the old partition.
 *
 * `head` is HEAD's sha where the caller has already resolved it, so every
 * range here ends at the commit that caller is reading.
 *
 * `driftOnly` leaves out the two reads only the scan uses, the rename map to
 * HEAD and what the fork held, for the check, which reads the drift alone.
 *
 * `asked` is the languages a claim is asked of, or null for every one. Handed
 * in, since the refresh hook loads this module for the pin at every session
 * start and must not load the registry with it.
 *
 * It throws where git could not be asked whether the pinned commit is still
 * here, what a base ref names, for a merge base, for a range or for what the
 * fork held: none of them is a pin past reach, a rename that did not happen
 * or a path the base added (F29).
 */
export async function resolve(root, { pin, baseRef = null, head = "HEAD", driftOnly = false, asked = null } = {}) {
  // Read here unless handed in. A pin on disk that will not load drops to
  // counts like no pin at all, and carries why, so nothing prints "no baseline
  // pinned" over a pin a human committed.
  if (pin === undefined) {
    const read = readPin(root);
    if (read.unreadable !== null) return state({ status: "pin-unreadable", countsOnly: true, unreadable: read.unreadable });
    pin = read.pin;
  }
  // A pin handed in directly has not been through `readPin`, and an area list
  // this cannot index is not a smaller baseline, it is no baseline.
  if (!pin || !Array.isArray(pin.areas) || !pin.areas.every(isPinnedArea)) {
    return state({ status: "unpinned", countsOnly: true });
  }

  const reachable = await shaReachable(root, pin.sha);
  if (!reachable) {
    return state({
      status: "unreachable",
      sha: pin.sha,
      countsOnly: true,
      areas: indexAreas(pin),
      partitionSize: pin.corpus,
      ceiling: pin.ceiling,
    });
  }

  const areas = indexAreas(pin);
  const base = await resolveBaseRef(root, baseRef, { head });

  // Two ranges, because they answer different questions. The rename map runs to
  // HEAD: the scan reads the files at HEAD, so a directory renamed on this very
  // branch has to be followed or the area reads as greenfield (E7). Drift runs
  // to the base ref and never to HEAD (E6).
  //
  // Drift is the base's own progress past what the pin already holds, and both
  // halves of that need saying. The range between two commits is symmetric, and
  // `anatomiya pin` puts the pin at HEAD, so on a branch the pin..base range
  // read the branch's own commits as a map that had moved. Running from the
  // commit the two share fixes that and opens the mirror: after a squash merge
  // the shared commit sits behind work the pin holds, so a base whose tree is
  // byte-identical to the pin read as four changed files. A path is drift when
  // the base moved it and its bytes there differ from the pin's, which is both
  // ranges at once. None of the three reads another's answer.
  const [identity, moved, sinceFork] = await Promise.all([
    driftOnly ? null : diffRange(root, pin.sha, head),
    base.ok ? driftRange(root, pin.sha, base.sha) : null,
    driftOnly ? new Set() : laterOnBase(root, pin, head),
  ]);

  return state({
    status: "ok",
    partitionSize: pin.corpus,
    ceiling: pin.ceiling,
    sha: pin.sha,
    build: pin.build ?? null,
    countsOnly: false,
    areas,
    baseRef: base.ok ? { ref: base.ref, sha: base.sha, forkPoint: base.forkPoint } : null,
    baseRefReason: base.ok ? null : base.reason,
    renames: identity ? identity.renames : new Map(),
    drift: moved ? await driftIn(areas, moved, asked, (paths) => generatedAt(root, base.sha, paths)) : null,
    sinceFork,
  });
}

/**
 * How many files of the pinned commit the pin does not list because the version
 * that took it read no file of their language. Read as absent then, each one
 * is newer than the pin to every gate, and none of it is.
 *
 * Asked by the language and not of every unlisted file: one the pin left out
 * for another reason, a directory below the floor say, this version would have
 * left out too. A language found only in such directories is listed nowhere
 * either, and the pin says how many files it passed over but not which, so a
 * language is called unread only where it holds more files than that.
 */
export async function unlistedAtPin(root, state, areas, build) {
  if (state.status !== "ok" || state.build === build) return 0;
  const listed = [...state.areas.values()].flatMap((a) => [...a.files].map((rel) => ({ rel })));
  const read = new Set(langsIn(listed));
  const unread = areas.flatMap((a) => a.files).filter((f) => !read.has(f.lang ?? language(f.rel)));
  const held = unread.length > 0 ? await filesAt(root, state.sha) : null;
  if (held === null) return 0;
  const passedOver = (state.partitionSize ?? listed.length) - listed.length;
  const byLang = new Map();
  for (const f of unread) {
    const lang = f.lang ?? language(f.rel);
    if (held.has(f.rel)) byLang.set(lang, (byLang.get(lang) ?? 0) + 1);
  }
  return [...byLang.values()].filter((n) => n > passedOver).reduce((sum, n) => sum + n, 0);
}

/**
 * Pinned paths this branch never held: the base added them after the commit
 * the branch and the pin share.
 *
 * The pin follows the default branch, so a feature branch cut before it sits
 * behind it, and every file the base added since is absent at HEAD without the
 * branch having removed anything. Read as missing, each one closed its whole
 * area as a population change on a branch that deleted nothing. A path the
 * branch did hold at the fork and no longer holds is still missing. Empty when
 * the pin is in HEAD's history, and when git ran and named no commit the two
 * share. A fork git could not be asked for, or for what it held, is no answer,
 * and stops the read (F29).
 */
async function laterOnBase(root, pin, head) {
  const fork = await mergeBase(root, pin.sha, head);
  if (!fork.found || fork.sha === pin.sha) return new Set();
  const atFork = await filesAt(root, fork.sha);
  if (!atFork) return new Set();
  const later = new Set();
  for (const a of pin.areas) for (const rel of a.files) if (!atFork.has(rel)) later.add(rel);
  return later;
}

/**
 * The paths the base moved since the pin and the shared commit both, with what
 * was renamed and added as the pin's own range says, or null.
 */
async function driftRange(root, pinSha, baseSha) {
  // It throws where git could not be asked: read from the pin in its place, the range is the symmetric one and takes the branch's own commits for the base's (F29).
  const shared = await mergeBase(root, pinSha, baseSha);
  const since = await diffRange(root, shared.found ? shared.sha : pinSha, baseSha);
  if (!since || !shared.found) return since;
  const differs = await diffRange(root, pinSha, baseSha);
  if (!differs) return since;
  const changed = new Set([...since.changed].filter((rel) => differs.changed.has(rel)));
  return { ...differs, changed };
}

function state(o) {
  return {
    // The corpus size the pin was taken over. The area floor is a step function
    // of it, so a caller deriving it from today's file count re-partitions the
    // repository on one added file, and every area then reads as a population
    // change against a pin that knew the old partition.
    // A count or nothing: a pin handed in directly never went through
    // `pinProblem`, and a negative size takes the floor's square root to NaN.
    partitionSize: isCount(o.partitionSize) ? o.partitionSize : null,
    // The area ceiling the pin settled on, or null for the plain one.
    ceiling: isCount(o.ceiling) ? o.ceiling : null,
    status: o.status,
    sha: o.sha ?? null,
    // The version of the plugin that listed the pin's files, or null where it names none.
    build: o.build ?? null,
    countsOnly: o.countsOnly,
    areas: o.areas ?? new Map(),
    baseRef: o.baseRef ?? null,
    baseRefReason: o.baseRefReason ?? null,
    renames: o.renames ?? new Map(),
    drift: o.drift ?? null,
    sinceFork: o.sinceFork ?? new Set(),
    unreadable: o.unreadable ?? null,
  };
}

/**
 * Drift is files of the map changed over `<baseline>..<base-ref>` (E6): a
 * pinned file, or a source file the base added or renamed in, with `mapped`
 * the pinned files it is a share of. Data, prose, a fixture, a generated file
 * or a language no row reads is counted by no claim, so neither number holds
 * one. A rename is one change, charged where the file went, or where it was
 * where it left every area.
 * Files outside every mapped area are not drift: nothing claims them.
 */
async function driftIn(areas, { changed, renames, added }, asked, generated) {
  // Most languages read as text are in the map for their definitions alone, and no claim is asked of them: twenty seed
  // `.sql` files merged beside sixty modules capped every finding about the modules.
  const claimed = (path) => asked === null || asked.has(language(path));
  const pinned = new Set([...populationOf(areas)].filter(claimed));
  const movedTo = new Map([...renames].map(([to, from]) => [from, to]));
  const owned = [];
  for (const path of changed) {
    if (changed.has(movedTo.get(path))) continue;
    const from = renames.get(path);
    const held = pinned.has(from ?? path);
    if (!held && !((from !== undefined || added.has(path)) && claimed(path) && isCorpusPath(path))) continue;
    const owner = areaOwner(path, areas.keys()) ?? (from === undefined ? null : areaOwner(from, areas.keys()));
    if (owner !== null) owned.push({ path, owner, held });
  }
  // A file the pin did not hold is the corpus's only where nothing past its name says somebody else wrote it.
  const fresh = owned.filter((o) => !o.held).map((o) => o.path);
  const stamped = fresh.length ? await generated(fresh) : new Set();
  const byArea = new Map();
  let total = 0;
  for (const { path, owner } of owned) {
    if (stamped.has(path)) continue;
    byArea.set(owner, (byArea.get(owner) || 0) + 1);
    total++;
  }
  return { total, byArea, mapped: pinned.size };
}

/**
 * The baseline population for one current area, and whether it may state
 * anything at all.
 *
 * Current paths are mapped back through the rename map first (E7). A path is
 * the key and a path cannot tell a rename from a delete-plus-add, so without
 * that step a renamed directory finds nothing at the baseline sha and silently
 * loses every claim it had.
 *
 * Statuses that block a directive:
 *   postdates-baseline  nothing in this area existed at the pin (E4). Greenfield
 *                       directories are where agents write most, and there the
 *                       baseline would be the agent's own output at 100%.
 *   population-change   a pinned file is no longer in this area (E1). Reported,
 *                       and suppressed until the pin moves. A file the base
 *                       added after this branch forked was never in it, and is
 *                       not counted as gone.
 */
export function baselinePopulation(state, area) {
  if (state.countsOnly) {
    return { status: state.status, directive: false, areaPath: null, files: [], missing: [], added: [] };
  }

  const currentByBaselinePath = new Map();
  for (const f of area.files) {
    currentByBaselinePath.set(state.renames.get(f.rel) ?? f.rel, f.rel);
  }

  const matched = bestMatch(state.areas, currentByBaselinePath);
  if (!matched) {
    return {
      status: "postdates-baseline",
      directive: false,
      areaPath: null,
      files: [],
      missing: [],
      added: [...currentByBaselinePath.values()],
    };
  }

  const missing = [...matched.files]
    .filter((p) => !currentByBaselinePath.has(p) && !state.sinceFork.has(p))
    .sort();
  const added = [...currentByBaselinePath]
    .filter(([baselinePath]) => !matched.files.has(baselinePath))
    .map(([, current]) => current)
    .sort();

  // A file read as text holds no site of a parsed language's rows: `git rm` of one shell script beside sixty modules
  // closed every claim made of the modules. It closes the rows asked of its own language, which `lost` names.
  const closed = missing.some((p) => engineOf(language(p)) !== "lexical");

  return {
    status: closed ? "population-change" : "ok",
    directive: !closed,
    lost: new Set(missing.map(language)),
    areaPath: matched.path,
    // The pinned list, not today's glob. This is the whole guard.
    files: [...matched.files].sort().map((rel) => ({
      rel,
      currentRel: currentByBaselinePath.get(rel) ?? null,
      lang: language(rel),
    })),
    missing,
    added,
  };
}

/**
 * The pinned area a current area descends from, by shared files rather than by
 * path, so a renamed directory still finds itself: the one holding most of its
 * files, the first in pin order on a tie. An area split across two current
 * areas matches the same pin twice and both report a population change, which
 * is the conservative answer.
 */
function bestMatch(areas, currentByBaselinePath) {
  const { owners, rank } = pinnedIndex(areas);
  const hits = new Map();
  for (const path of currentByBaselinePath.keys()) {
    for (const entry of owners.get(path) ?? []) hits.set(entry, (hits.get(entry) ?? 0) + 1);
  }
  let best = null;
  for (const [entry, n] of hits) {
    const most = best === null ? 0 : hits.get(best);
    if (n > most || (n === most && rank.get(entry) < rank.get(best))) best = entry;
  }
  return best;
}

// Built once per pin, so matching an area costs a lookup per file, not a pass over every pinned area.
const pinnedIndexes = new WeakMap();

/** Which pinned areas hold each pinned file, and each area's place in pin order. */
function pinnedIndex(areas) {
  let index = pinnedIndexes.get(areas);
  if (index) return index;
  index = { owners: new Map(), rank: new Map() };
  for (const entry of areas.values()) {
    index.rank.set(entry, index.rank.size);
    for (const path of entry.files) {
      const held = index.owners.get(path);
      if (held) held.push(entry);
      else index.owners.set(path, [entry]);
    }
  }
  pinnedIndexes.set(areas, index);
  return index;
}

/**
 * The baseline counts per area, read from the pinned file list at the pinned
 * commit (E1, E2).
 *
 * The parser and the reducer are handed in rather than imported, because both
 * carry scan-wide settings this module has no business knowing: which
 * frameworks the corpus shows, and what the Ruby guards were overridden to.
 * That injection is also what makes the reuse rule testable without running the
 * whole pipeline over a real repository.
 *
 * One materialisation and one parser pool for the whole repository: an area at
 * a time would fork a pool per area, which is the cost the single-pass corpus
 * scan exists to avoid.
 */
async function countAtPin(root, state, areas, populations, { headParsed = null, parse, reduce }) {
  // Named here rather than as a TypeError from inside the loop, after the blob
  // directory has already been created.
  if (typeof parse !== "function" || typeof reduce !== "function") {
    throw new TypeError("measure needs a parse and a reduce function");
  }
  const out = new Map();
  let truncated = false;
  if (state.countsOnly) return out;

  const wanted = new Map();
  for (const area of areas) {
    const population = populations.get(area.id);
    if (!population || !population.directive) continue;
    for (const f of population.files) if (!wanted.has(f.rel)) wanted.set(f.rel, f);
  }
  if (wanted.size === 0) return out;

  const changed = await changedSinceWorktree(root, state.sha);
  const { parsed, stale } = reuseUnchanged(changed, wanted, headParsed);
  // Not every stale file: one that fails to parse on both sides is stale
  // without having moved.
  const moved = (f) => !unmoved(changed, f);

  let blobs = null;
  try {
    if (stale.length) {
      // A blob that will not come back is a population problem rather than a
      // parse problem, so `missing` suppresses the way a population change does.
      blobs = await readAtRevision(root, state.sha, stale);
      // A blob git could not be asked for is not one the pin lacks, and closes no area (F29).
      const unasked = blobs.missing.find((m) => m.reason === "unasked");
      if (unasked) throw new Unasked(unasked.error);
      const reparsed = await parse(blobs.files);
      for (const [rel, r] of reparsed.records) parsed.set(rel, r);
      // The baseline is a second corpus read, and F7 is about corpus reads
      // rather than about the working tree: a Ruby bridge that hit its per-line
      // guard here answered for part of the population, and a ratio over an
      // arbitrary subset is what the whole-map suppression exists to refuse.
      truncated = truncated || Boolean(reparsed.truncated);
    }

    // Against the pinned file list, never the working tree's. A branch that
    // deletes a companion changes the answer without touching the producer, and
    // the producer's bytes being unchanged is exactly why its corpus record was
    // reused here.
    //
    // A listing git would not produce is not a commit with no files in it, and
    // read as one every producer in the baseline scores zero: the obligation
    // then reads as a repository that has never written a companion, over the
    // population every gate is measured against. No listing, no obligation.
    const pinnedFiles = await filesAt(root, state.sha);
    if (pinnedFiles) {
      applyPairings(parsed, pinnedFiles, langsIn(areas.flatMap((a) => a.files)));
    }

    for (const area of areas) {
      const population = populations.get(area.id);
      if (!population || !population.directive) continue;

      const usable = [];
      let unread = 0;
      for (const f of population.files) {
        const p = parsed.get(f.rel);
        if (p && p.ok && p.hits) {
          usable.push(p);
          continue;
        }
        // The pinned blob could not be read. That closes the area unless the
        // file cannot be read today either, in which case it is a blind spot
        // this tool has always had rather than something the pin lost. React is
        // written in Flow, which oxc does not take: 287 of its files never
        // parse at the pin or today, and charging that as a change closed 507
        // of its 986 slots. A file that has become readable since the pin still
        // closes it, because the baseline is then missing sites today can see.
        // Only when the blob itself came back and the parser answered on it.
        // A blob nobody fetched was not read and rejected, it was never read:
        // the blob read refuses a file over the same cap the parser skips at, so
        // an oversize pinned file is missing here and skipped at HEAD, and
        // reading that pair as a blind spot let the area state a directive with
        // one file counted at neither revision and nothing saying so.
        // A file read as text closes only its own language's rows, as a missing one does: one 1.4 MB seed `.sql`,
        // which holds no site of a JavaScript claim, closed all of a JavaScript directory.
        const text = readAsText(f.lang);
        const current = headParsed?.get(f.currentRel ?? f.rel) ?? null;
        if ((p || text) && current && current.ok !== true) continue;
        if (text) population.lost.add(f.lang);
        else unread++;
      }

      // A baseline file that would not come back, or that this tool cannot read
      // at the pin though it can read it today, hides sites the other side can
      // see, and the sites it hides are the violating ones as often as the
      // conforming ones. That is a population this cannot count, handled like
      // any other population change: report and suppress.
      out.set(
        area.id,
        unread
          ? { gate: "population-change", dims: [] }
          : { gate: null, dims: reduce(area, usable, { moved: population.files.filter(moved) }) }
      );
    }
  } finally {
    blobs?.dispose();
  }
  out.truncated = truncated;
  return out;
}

/**
 * Split the baseline population into what the corpus pass already answered and
 * what still has to be read out of the pinned commit.
 *
 * A file absent from `changed` has the same bytes in the working tree as at the
 * pinned sha, so the corpus already parsed exactly the content the baseline
 * asks about. Re-reading it costs one `git cat-file` process per file: measured
 * at 6.9s against 1.4s to parse the whole corpus, on a repository where nothing
 * had changed.
 *
 * Reuse needs three things to hold, and anything short of all three
 * materialises instead: git answered at all, the path is not in the changed
 * set, and the path is the same on both sides, since a rename makes the corpus
 * entry a different file's parse.
 */
function reuseUnchanged(changed, wanted, headParsed) {
  const parsed = new Map();
  const stale = [];

  for (const f of wanted.values()) {
    const hit = unmoved(changed, f) && headParsed ? headParsed.get(f.rel) : null;
    if (hit && hit.ok) parsed.set(f.rel, hit);
    else stale.push(f);
  }

  return { parsed, stale };
}

/** Same bytes at the same path since the pin, as far as git would say. */
function unmoved(changed, f) {
  return Boolean(changed) && !changed.has(f.rel) && (f.currentRel ?? f.rel) === f.rel;
}
