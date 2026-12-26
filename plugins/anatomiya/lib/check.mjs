import { join } from "node:path";

import {
  collect as collectCorpus,
  frameworksIn,
  capabilitiesIn,
  gitRoot,
  lsFiles,
  ownOutput,
} from "./corpus.mjs";
import { language, MISSING_STRIPPER } from "./langs.mjs";
import { areaIndex } from "./areas.mjs";
import { auditRules, targetView } from "./rules.mjs";
import { isLink, readHead, resolveInside } from "./contained.mjs";
import { TARGETS, isClaude } from "./targets.mjs";
import { FACTS_PATH, readFacts } from "./facts.mjs";
import { statedSide } from "./slot.mjs";
import { remedyForMissing } from "./readiness.mjs";
import { resolve as resolveBaseline } from "./baseline.mjs";
import { pairingsFor, pairingViolations } from "./pairing.mjs";
import { isTestPath, placementDecided, placementFindings } from "./precedent.mjs";
import { ASKED_LANGS } from "./registry.mjs";
import { couldSignal } from "./frameworks.mjs";
import { Unasked, ask, commitAt, resolveBaseRef, mergeBase, filesAt, isSha, unaskedAs, BASE_REFS, GIT } from "./git.mjs";
import { branchChange } from "./changeset.mjs";
import { CAVEATS } from "./check-report.mjs";
import { caveat, droppedOf, judgeSites, placedAmong } from "./judge.mjs";
import { commonDirOf, gitDirOf, mainCheckoutOf } from "./worktree.mjs";
import { cochangeSeverity, deliveredOr, findingOf, verdictFor } from "./verdict.mjs";
import { byCode, dirOf, folded } from "./paths.mjs";
import { changeAccumulator, claimKey, claimSentence, owedBy, statedClaims } from "./cochange.mjs";

/**
 * The check phase: which of the conventions the map stated did this branch
 * just break.
 *
 * Two properties carry the whole design. "Changed by this branch" is a
 * three-dot diff against the merge base, so a base branch that moved ahead
 * never puts someone else's file in front of the author. "Newly introduced"
 * cannot be derived from one run at HEAD at all, so the analysis runs twice,
 * at HEAD and at the merge base, and the two finding sets are differenced by
 * content fingerprint rather than by position.
 *
 * Nothing here blocks. The top severity is MUST-FIX, staleness caps severity
 * instead of refusing, and a refusal is exactly what a pull-request-time hook
 * would deliver at the worst possible moment.
 */

const CHECK = {
  // A pinned population that has moved this far describes a different
  // repository than the one the agent was handed. No measurement sets this
  // number yet; it is one constant because its only effect is capping
  // severity at FIX.
  driftShare: 0.25,
};

// The shape of the report, so a reader older than the record refuses it rather
// than reading fields that moved. Same rule the facts record already carries.
export const CHECK_SCHEMA = 1;

/**
 * Why nothing was enforced, and in a worktree with no map of its own, where
 * one is: the hooks answer there from the main checkout's counts, and a check
 * has to compare the branch against counts taken over it. Kept short, and the
 * way out before the path, since a caveat is rendered through a 200-grapheme cap.
 */
function noMapMessage(root) {
  const said = "no map on disk, so nothing can be enforced; run `/anatomiya:scan` first";
  const main = mainCheckoutOf(root);
  const record = main === null ? null : resolveInside(main, FACTS_PATH);
  // Read no bytes: whether a record is there is the question, and one can be 10MB.
  if (record === null || readHead(record, 0).kind !== "file") return said;
  return `no map in this worktree, so nothing can be enforced; run \`/anatomiya:scan\` here. Its main checkout has one: ${main}`;
}

const SEVERITY_ORDER = { "MUST-FIX": 0, FIX: 1, NIT: 2 };

export async function check(cwd, { baseRef = null } = {}) {
  const root = await gitRoot(cwd);
  const { facts, unreadable } = readFacts(root);
  const areas = facts ? facts.areas : [];
  const caveats = [];

  // One code for both sentences `readFacts` answers with: a store directory
  // that resolves outside the repository and a schema this build does not read
  // are the same fact to a reader, that there is a map and none of it was used.
  if (unreadable) caveat(caveats, CAVEATS.MAP_UNREADABLE, unreadable);
  else if (!facts) {
    caveat(caveats, CAVEATS.NO_MAP, noMapMessage(root));
  }

  // A stated claim nobody measured is the failure this codebase keeps closing:
  // a check that reports no findings is what the command file tells the agent
  // to trust, so a whole class of claim going unasked has to be said out loud.
  const semanticClaims = (facts?.areas ?? [])
    .flatMap((a) => a.dimensions ?? [])
    .filter((d) => d.tier === "semantic" && d.directive).length;

  const { base, from, mode } = await comparison(root, baseRef, caveats);

  // None of these reads needs another's answer, so they run side by side. Each
  // still reports its own failure below, in the order a reader has always seen.
  // The refusal reason in `stale` travels, or the report prints "capped by this
  // run: no map on disk" above a note saying the map is a schema this build
  // cannot read. The first is false and points at the wrong fix.
  const [change, stale, listed] = await Promise.all([
    branchChange(root, { from, head: base.head, mergeBase: base.mergeBase, compare: mode === "compare", ranges: mode === "added-lines" }),
    staleness(root, facts, base, unreadable),
    trackedFiles(root),
  ]);
  const tracked = listed === null ? null : listed.filter(isTestPath);
  const { changed, examined, pending, added } = change;
  if (!change.readable) {
    caveat(
      caveats,
      CAVEATS.DIFF_UNREADABLE,
      `the diff against ${base.ref || from} could not be read, so no file was examined and this run found nothing it could look at`
    );
  }
  if (change.renamesSkipped) {
    caveat(
      caveats,
      CAVEATS.RENAMES_SKIPPED,
      "this branch moves more files than git will pair up, so a file moved and edited may be judged as new"
    );
  }
  if (!change.listed) {
    caveat(
      caveats,
      CAVEATS.PENDING_UNLISTED,
      "the working tree's pending edits could not be listed, so only committed content was read"
    );
  }
  // The commit checked out compared with itself, which is what the default branch's own work is checked against once it
  // is committed where nothing newer than it is a base: said, or the clean report of it reads as a clean change.
  if (base.sha !== null && base.sha === base.head && change.readable && change.listed && examined.length + change.removed.length === 0) {
    caveat(
      caveats,
      CAVEATS.OWN_BASE,
      `HEAD is the commit ${base.ref} names and no source file is uncommitted, so nothing was compared; name an earlier commit with --base to check what is committed`
    );
  }
  const fromTree = examined.filter((c) => c.tree).length;
  if (fromTree) {
    caveat(
      caveats,
      CAVEATS.READ_FROM_TREE,
      `${fromTree} file(s) were read from the working tree rather than from a commit, so this run answers for the work as it stands`
    );
  }
  if (change.unjudged) {
    caveat(
      caveats,
      CAVEATS.PENDING_UNJUDGED,
      `${change.unjudged} file(s) have uncommitted edits this run could not judge, because it found no base to compare them against`
    );
  }

  if (mode === "added-lines" && added === null) {
    caveat(
      caveats,
      CAVEATS.ADDED_RANGES_UNREADABLE,
      "the added-line ranges could not be read, so nothing was attributed to this branch in the degraded mode"
    );
  }

  // A framework's claim is only asked where the corpus shows the framework
  // (C8). `[]` rather than an absent value on the cheap branch: absent means
  // "no filter" to `dimensionsFor`, and this caller can answer the question.
  // Collected once however many fields ask, on the no-map path alone (E14).
  let collected = null;
  const corpus = () => (collected ??= collectCorpus(root));
  const frameworks = examined.some((f) => couldSignal(language(f.path)))
    ? await storedOrCollected(corpus, facts, "frameworks", frameworksIn, caveats, CAVEATS.FRAMEWORKS_UNKNOWN,
      "the corpus could not be listed, so no framework's claims were checked")
    : [];
  // The routing rows are offered the way a framework's are: only where the
  // repository shows an adopted wrapper to route through (C14). With no map on
  // disk the corpus fallback is filename vocabulary alone, which costs at most
  // a NIT in a repository that never adopted one. Nothing examined asks
  // nothing, so an empty diff never pays a corpus collect; a readable schema-9
  // map still does, once, until its repository is re-scanned.
  const capabilities = examined.length
    ? new Set(await storedOrCollected(corpus, facts, "capabilities", capabilitiesIn, caveats, CAVEATS.CAPABILITIES_UNKNOWN,
      "the corpus could not be listed, so no routing claim was checked"))
    : new Set();

  const placed = placedAmong(examined, listed);
  const { findings, missingEngines, missingGrammars, missingParser, headFacets } = await collect(root, {
    examined,
    placed,
    areas,
    base,
    mode,
    added,
    frameworks,
    capabilities,
    pending,
    removed: change.lost,
    // Every row of the committed diff, corpus or not, and what the map says ships together.
    rows: change.rows,
    cochange: facts?.layout?.cochange ?? null,
    capped: cappedBy(mode, stale),
    caveats,
  });

  // Last, and outside the dimension collection above: this one asks about the
  // path rather than the contents, so it reads the diff instead of a parse
  // (H38). The rule's two halves sit in `precedent.mjs`; what stays here is
  // the one git read between them, which the merge base alone can answer.
  // The comparison alone is what says a file arrived; a stale map does not
  // bear on that, and it caps at FIX anyway, which is this rule's ceiling.
  const { stated, asks } = placementFindings(examined, { roots: facts?.layout?.roots ?? [], tracked, headFacets, placed, fresh: mode === "compare" });
  const absent = await absentAt(root, base.mergeBase, asks);
  const decided = placementDecided(stated, absent);
  findings.push(...decided.findings);
  const { declined } = decided;
  if (declined > 0) {
    caveat(
      caveats,
      CAVEATS.BASE_UNREADABLE,
      `the merge base could not be asked which directories it held, so ${declined} ${declined === 1 ? "test" : "tests"} under a directory this change put source in drew no placement finding`
    );
  }

  findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      byCode(a.path, b.path) ||
      a.line - b.line
  );

  // `.claude/rules/` is a repository directory, so a clone can ship a rule file
  // with no `paths` key that loads unconditionally from the moment of clone.
  // Everything in there this build did not write is named: the file nobody here
  // wrote, and the file an older build left behind that no map lists. The
  // prefix is not the test, because a hand-written file can take it.
  //
  // Cursor's and Copilot's directories get the same audit while their target
  // is on, each under its own name.
  const audited = (target) => {
    const { foreign, unknown, removing, unreadable, escaped, listed } = auditRules(root, facts, target);
    // The scan refuses to write through a link out of the repository; the check
    // has nothing to refuse, so it says what it could not look at. A clean rules
    // directory reported here would be the same lie as a clean diff reported for
    // one git would not produce.
    if (escaped) {
      caveat(
        caveats,
        CAVEATS.RULES_ESCAPED,
        `${target.dir} resolves outside the repository, so nothing there was examined: this is a symlink in the working tree`
      );
    } else if (!listed) {
      // Same rule again: a directory nobody could list is not one holding
      // nothing, and the files in it load whether or not this run saw them.
      caveat(caveats, CAVEATS.RULES_UNLISTED, `${target.dir} could not be listed, so nothing there was examined`);
    }
    if (unreadable.length) {
      caveat(
        caveats,
        CAVEATS.RULES_UNREADABLE,
        `${unreadable.length} file(s) in ${target.dir} could not be read, so whose they are is unknown`
      );
    }
    // Every file the map does not name is reported, and those a killed scan's record means to remove are also named apart.
    return { foreign, unknown: [...unknown, ...removing].sort(), ...(removing.length ? { removing } : {}), rules: { escaped, listed, unreadable } };
  };
  const { foreign, unknown, removing, rules } = audited(TARGETS.claude);
  const targets = {};
  for (const target of Object.values(TARGETS).filter((t) => !isClaude(t))) {
    const { state, reason, turningOff: off, recorded } = targetView(root, facts, target);
    if (state === "on") targets[target.id] = { dir: target.dir, state: off ? "off" : state, ...audited(target) };
    // Unread, and the record says a scan wrote files there: they load whether or not this run saw them.
    if (state === "unknown" && recorded) {
      caveat(caveats, CAVEATS.RULES_UNLISTED, `${target.dir} could not be read (${reason}), so nothing there was examined`);
      targets[target.id] = { dir: target.dir, state, reason, foreign: [], unknown: [], rules: { escaped: false, listed: false, unreadable: [] } };
    }
  }

  return {
    schema: CHECK_SCHEMA,
    root,
    mode,
    base: { ref: base.ref, sha: base.sha, mergeBase: base.mergeBase, shallow: base.shallow },
    stale: Boolean(stale.reason),
    staleReason: stale.reason,
    // How far the map has moved, whether or not that is far enough to cap
    // severity. Null where staleness never got as far as measuring it: no pin,
    // an unreachable one, or a drift range git would not produce.
    drift: stale.drift ?? null,
    changed,
    // Deletions, apart from `changed` because none has a file to examine.
    removed: change.removed,
    examined,
    findings,
    counts: tally(findings),
    caveats,
    // Which engine is absent, beside the message it produced: the remedy is
    // the engine's and npm cannot install an interpreter.
    parse: { missingParser, missingEngines, missingGrammars },
    semantic: { claims: semanticClaims },
    foreign,
    unknown,
    ...(removing ? { removing } : {}),
    // The audit's own three fields, beside the names it split. Folded into
    // caveat prose they were unreadable to anything but a human: four empty
    // lists and `listed: false` is a directory nobody looked in, which reads
    // exactly like one holding nothing foreign.
    rules,
    // The same for each other directory a scan writes to here. No key where
    // none is on, so a repository that never named one reads as it did.
    ...(Object.keys(targets).length ? { targets } : {}),
  };
}

/**
 * Which frameworks or capability wrappers this repository shows.
 *
 * The scan already answered this from the corpus and stored it, so a mapped
 * repository pays nothing; a check runs on repositories with no map too, and
 * there the corpus has to be read. Read from the corpus rather than the tracked
 * list, because a fixture directory full of `app/models` is not an application.
 *
 * A corpus that will not collect is a question left unanswered, not a run
 * refused: nothing else in this file throws, and refusing to report a branch
 * because a probe failed is the blocking behaviour this design rejects. The
 * answer costs the claims that asked, never a wrong one.
 */
async function storedOrCollected(corpus, facts, field, derive, caveats, code, refusal) {
  const stored = facts && facts.corpus && facts.corpus[field];
  if (Array.isArray(stored)) return stored;
  try {
    return [...derive((await corpus()).files)];
  } catch (err) {
    // The code is the caller's, because one unread corpus costs the framework
    // claims or the routing claims depending on who asked.
    caveat(caveats, code, `${refusal}: ${err && err.message ? err.message : err}`);
    return [];
  }
}

/* --- base resolution, including the shallow case --- */

/**
 * What this run compares the branch against: the base (`resolveBase`), the
 * commit the change is read from, and the mode the two allow: `compare` off a
 * merge base, `added-lines` off the oldest commit this clone holds, or `none`.
 * The two degraded modes are said as caveats here, once, so the report and the
 * cap below agree on why. Exported for its tests, which run the three modes on
 * a repository of two commits rather than through the whole check.
 */
export async function comparison(root, baseRef, caveats) {
  const base = await resolveBase(root, baseRef, caveats);
  const from = base.mergeBase || base.boundary;
  const mode = base.mergeBase ? "compare" : base.boundary ? "added-lines" : "none";
  if (mode === "added-lines") {
    caveat(
      caveats,
      CAVEATS.NO_MERGE_BASE,
      "no merge base, so findings are limited to lines added since the oldest " +
        "commit this clone holds and are not compared against the base"
    );
  }
  if (mode === "none") {
    caveat(
      caveats,
      CAVEATS.NOTHING_EXAMINED,
      "no merge base and no earlier commit to compare against, so nothing was examined"
    );
  }
  return { base, from, mode };
}

/**
 * The cap every finding's severity carries for how far the comparison is
 * trusted. Only the two-run comparison establishes that a site is newly
 * introduced, so the degraded mode caps severity for the same reason a stale
 * map does. Named per cause: one sentence for all of them told a run with no
 * pin that its map was stale or had no merge base.
 */
export const cappedBy = (mode, stale) => [stale.reason, mode === "compare" ? null : "no merge base"].filter(Boolean).join("; ") || null;

/**
 * Resolve the base ref, fetching exactly one commit on a shallow clone.
 *
 * The candidate list, the ref and its fork point all come from `baseline.mjs`,
 * which is the one resolver in the product: the scan measures drift against
 * whatever it answers, and a second reading here would mean the two phases
 * judge a branch against different commits. Only the shallow fetch is the
 * check's own.
 *
 * `sha` is the base ref's own tip and `mergeBase` the fork point, on every
 * path: a full clone used to report the fork point as `sha` and a shallow fetch
 * the tip, so the header's `base main (3a5340c)` named a commit that was not
 * main whenever main had moved on.
 *
 * Measured: on a shallow clone `origin/main` does not exist at all, and after
 * fetching it `merge-base` exits 1 with empty stdout and no stderr, so the
 * empty string is the signal rather than the exit code. Fetching the single
 * base commit costs 3.65s and 12 MB; `--unshallow` costs 56s and 305 MB and
 * `--deepen=500` measured the same, so bounded deepening is not real and
 * neither is offered.
 */
async function resolveBase(root, baseRef, caveats) {
  const candidates = (baseRef ? [baseRef] : BASE_REFS).filter((c) => c && !c.startsWith("-"));
  const [isShallow, headAt] = await Promise.all([
    // Unasked is not a whole clone: read as one, a shallow clone is told its base resolves to no commit.
    ask(root, ["rev-parse", "--is-shallow-repository"], "whether this clone is shallow", bounds()),
    // Null is a repository with no commit yet. A HEAD git could not be asked
    // for throws: read as no commit, a typed base that names nothing passes at exit 0.
    commitAt(root, "HEAD", bounds()),
  ]);
  const shallow = isShallow.stdout.trim() === "true";
  const head = headAt ?? "";
  // Resolved once and handed down by sha, so every later read asks about the
  // same commit and a question about two shas is one git can remember. A
  // branch with no commit yet has no sha, so its reads name HEAD.
  const at = isSha(head) ? head : "HEAD";
  // A ref somebody typed and a candidate this tool guessed are different
  // questions. The guessed list not resolving is a repository that keeps its
  // trunk somewhere else, which is what the added-lines degradation is for; a
  // typed ref not resolving is a typo, and answering it with a whole-branch
  // review at exit 0 is the one outcome the command file tells the agent to
  // trust as "nothing to report".
  // A repository with no commits has no ref to mistype against, and answering
  // "nothing was examined" is the truth about it rather than a degradation.
  const asked = baseRef !== null && head !== "";
  // Asked before anything is fetched. A remote holding a branch literally named
  // `HEAD` would otherwise be fetched and used as the base, which is the one
  // thing E6 refuses, and the refusal would arrive as a story about fetching.
  // So is a name git would read as an option, which no ref can be.
  if (asked && (baseRef === "HEAD" || baseRef === "@")) throw new Error(refusal(baseRef, shallow));
  if (asked && baseRef.startsWith("-")) throw new Error(refusal(baseRef, false));
  // git resolves a name two refs hold by precedence, tag before branch, and
  // says so only on a stderr this run never shows.
  if (asked) {
    const holders = await refsNamed(root, baseRef);
    if (holders.length > 1) {
      throw new Error(`--base ${baseRef} is ambiguous: ${holders.join(" and ")} both hold that name, so spell out the one you mean`);
    }
  }
  // Every other spelling of the same commit is refused by the commit it names,
  // once it has one: `HEAD~0` or the branch's own name compared the branch with
  // itself and printed a clean report at exit 0. Another branch at the same
  // commit is still a base, and so is the commit named by its id: either is
  // what a fresh branch holding only uncommitted work is checked against, and
  // neither is a name for this branch. An expression that walks to HEAD's
  // commit is a way of spelling HEAD and is refused. The branch's own name is
  // refused where the base the check would pick unasked is somewhere else,
  // which is a branch with commits of its own being compared with itself; on
  // the trunk, with uncommitted work, it names the base the check would have
  // picked anyway.
  const ownTip = async (sha) => {
    if (!asked || sha !== head) return;
    // Any exit code is git's answer, and a name no ref holds prints nothing. Unasked
    // is no answer: read as "names no ref", HEAD's own id passes as a commit id.
    const fullName = async (ref) => (await ask(root, ["rev-parse", "--symbolic-full-name", ref], `which ref ${ref} names`, bounds())).stdout.trim();
    const named = await fullName(baseRef);
    // A commit id is known by naming no ref, never by its spelling: `7812` and
    // `facade` are branch names too.
    if (named === "" && /^[0-9a-f]{4,64}$/i.test(baseRef)) return;
    const own = await fullName("HEAD");
    // A filesystem that folds case and Unicode form opens the loose ref under
    // any spelling, so `FEAT` names this branch while no ref of that name is listed.
    const mine = named === own ||
      (named !== "" && folded(named) === folded(own) && !(await refsNamed(root, named)).length);
    if (named !== "" && !mine) return;
    if (mine) {
      const unasked = await resolveBaseRef(root, null, { head: at });
      if (unasked.ok && unasked.sha === head) return;
    }
    throw new Error(refusal(baseRef, shallow, { own: true }));
  };

  // A shallow clone can hold the base ref and still reach no merge base: a
  // `--no-single-branch` clone or a `fetch --depth=1 origin main` grafts both
  // tips as roots. Taken as it stood, that went to the degraded modes without
  // the parent rescue below, which only the fetch path asked.
  let held = null;
  for (const c of candidates) {
    const r = await resolveBaseRef(root, c, { head: at });
    if (!r.ok) continue;
    const tip = r.tip;
    await ownTip(tip);
    const fork = r.forkPoint ? r.sha : shallow && (await recordedParents(root)).includes(tip) ? tip : null;
    if (fork || !shallow) {
      if (!fork) caveat(caveats, CAVEATS.NO_MERGE_BASE, `no merge base between ${c} and HEAD`);
      return { ref: c, sha: tip, mergeBase: fork, shallow, head: at, boundary: fork ? null : await boundary(root, at) };
    }
    // The remote's tip may have moved past the one this clone holds, and the
    // commit a pull request's merge names is the current one, so the fetch
    // below is still worth asking before settling for no history.
    held = { ref: c, sha: tip };
    break;
  }

  // A fetch writes `shallow` anew through a link standing there, over whatever file the link names.
  const gitdir = shallow ? gitDirOf(root) : null;
  const linked = gitdir !== null && isLink(join(commonDirOf(gitdir), "shallow"));
  if (shallow) {
    for (const c of linked ? [] : candidates) {
      const remote = await remoteSha(root, c);
      if (!remote) continue;
      // A fetch that did not happen, for whatever reason, is the next candidate and then the caveat that says so.
      const fetched = await ask(root, ["fetch", "--no-write-fetch-head", "--no-tags", "--refmap=", "--depth=1", "origin", remote], `for ${remote} from origin`, bounds()).catch(unaskedAs(null));
      if (fetched?.code !== 0) continue;
      const mb = await mergeBase(root, remote, "HEAD");
      // A depth-1 checkout grafts HEAD as a root, so `merge-base` cannot see
      // past it, not even to the commit just fetched. The commit object still
      // records its parents, and a parent of HEAD is its own merge base with
      // HEAD: on a pull request's merge ref, which is what the default CI
      // checkout holds, the first parent is the base branch's tip.
      const fork = mb.found ? mb.sha : (await recordedParents(root)).includes(remote) ? remote : null;
      if (!fork) shallowNoHistory(caveats);
      return {
        ref: c,
        sha: remote,
        mergeBase: fork,
        shallow,
        head: at,
        boundary: fork ? null : await boundary(root, at),
      };
    }
    if (held) {
      shallowNoHistory(caveats);
      return { ...held, mergeBase: null, shallow, head: at, boundary: await boundary(root, at) };
    }
    if (asked) throw new Error(refusal(baseRef, shallow));
    caveat(caveats, CAVEATS.SHALLOW_UNFETCHED, "shallow clone and the base commit could not be fetched");
  } else {
    if (asked) throw new Error(refusal(baseRef, shallow));
    caveat(caveats, CAVEATS.NO_BASE_REF, `no base ref resolved from ${candidates.join(", ")}`);
  }

  // No ref, not the first candidate: the caveat above already names what was
  // tried, and reporting a base the run did not use reads as one it did.
  return { ref: null, sha: null, mergeBase: null, shallow, head: at, boundary: await boundary(root, at) };
}

/**
 * Deepening until a merge base appears is not offered (see above), so the way
 * out is named instead: at depth one the oldest commit held is HEAD, and the
 * run that follows examines nothing.
 */
function shallowNoHistory(caveats) {
  caveat(
    caveats,
    CAVEATS.SHALLOW_NO_HISTORY,
    "shallow clone: the base commit is present but shares no held history with HEAD; " +
      "fetch the history to compare (fetch-depth: 0 on actions/checkout)"
  );
}

/**
 * The refs a short name reaches under git's own lookup rules, in git's order.
 * Read off the ref list rather than off rev-parse's warning, which a locale
 * translates and `core.warnAmbiguousRefs` switches off.
 */
async function refsNamed(root, name) {
  const rules = [name, `refs/${name}`, `refs/tags/${name}`, `refs/heads/${name}`, `refs/remotes/${name}`, `refs/remotes/${name}/HEAD`];
  // Unasked is not "one ref holds it": the name would then go to git's own precedence unseen.
  const listed = new Set((await ask(root, ["for-each-ref", "--format=%(refname)", ...rules], `which refs hold the name ${name}`, bounds())).stdout.split("\n"));
  return rules.filter((r) => listed.has(r));
}

/**
 * Why a ref somebody typed cannot be the base, in the terms of what they typed.
 *
 * `HEAD` and `@` resolve locally in every repository that has a commit, so
 * reporting them as a base a shallow clone could not fetch names a cause that
 * is not the reason and a fix that would not work. They are refused for what
 * they are: this branch's own tip, over which the branch's own edits count as
 * map drift (E6). So is any other spelling that resolves to the same commit.
 */
function refusal(ref, shallow, { own = false } = {}) {
  if (own || ref === "HEAD" || ref === "@") {
    return `--base ${ref} names this branch's own tip, so there is nothing to compare against`;
  }
  const fetched = shallow ? ", and this shallow clone could not fetch it" : "";
  return `--base ${ref} resolves to no commit in this repository${fetched}`;
}

/**
 * The commit the remote holds under a candidate's name. `origin/HEAD` is the
 * remote's own `HEAD`, the symref naming its default branch: asked as
 * `refs/heads/HEAD`, a branch no remote holds, a trunk named anything but main
 * or master resolved no base at all. The listing is read by exact name,
 * because `ls-remote` matches a pattern against the tail of every ref.
 */
async function remoteSha(root, ref) {
  const branch = ref.replace(/^origin\//, "");
  const wanted = branch === "HEAD" ? "HEAD" : `refs/heads/${branch}`;
  // A remote that did not answer names no commit to fetch, which the caller's caveat says.
  const ls = await ask(root, ["ls-remote", "origin", wanted], `which commit origin holds as ${wanted}`, bounds()).catch(unaskedAs(null));
  for (const line of (ls?.code === 0 ? ls.stdout : "").split("\n")) {
    const [sha, name] = line.split("\t");
    if (name === wanted && isSha(sha)) return sha;
  }
  return null;
}

/**
 * The parents HEAD's own commit object names, whether or not the clone holds
 * them. Read off the raw object, because every command that walks history
 * reads a shallow clone's graft instead and answers that HEAD has none.
 */
async function recordedParents(root) {
  const r = await ask(root, ["cat-file", "commit", "HEAD"], "which parents HEAD's commit records", bounds());
  if (r.code !== 0) return [];
  // The header ends at the first blank line, and a message can hold a line
  // that reads like one of its fields.
  const header = r.stdout.split("\n\n")[0];
  return [...header.matchAll(/^parent ([0-9a-f]+)$/gm)].map((m) => m[1]);
}

/**
 * The oldest commit reachable from HEAD. On a shallow clone the boundary is
 * grafted as a root, so this is the earliest thing we hold, and it is an
 * ancestor of HEAD, which is what makes diffing against it legitimate.
 */
async function boundary(root, head) {
  // Unasked is not a clone holding one commit, which the report would word as nothing earlier to compare against.
  const r = await ask(root, ["rev-list", "--max-parents=0", head], "for the oldest commit this clone holds", bounds());
  const first = r.stdout.trim().split("\n").filter(Boolean).pop();
  if (!first) return null;
  return first === head ? null : first;
}

/* --- what the findings are read off --- */

/**
 * Every file git tracks, listed once for every reader in the check, or null where git refused the listing.
 *
 * Null rather than an empty list, and the test-file reader reads it as "there is one":
 * an index this cannot read says nothing about what a directory holds, and
 * every other reader in this file that meets an unlistable corpus drops the
 * claims it cannot support rather than printing them anyway (C33). A listing
 * git could not be asked for throws: a report with no placement finding and
 * no word of why would read as a run that looked (F29).
 */
async function trackedFiles(root) {
  const found = [];
  try {
    await lsFiles(root, (rel) => found.push(rel), [], { timeout: GIT.checkTimeoutMs });
  } catch (err) {
    if (err instanceof Unasked) throw err;
    return null;
  }
  return found;
}

// The most bytes of directory names one listing is handed. A Windows command line holds 32,767 characters, the
// shortest of the three platforms' bounds, and half of it leaves the other half for the quoting a name can need.
// Past a bound the call fails outright: 20,000 names of 50 bytes drew `spawn E2BIG` on macOS.
const LISTING_ARG_BYTES = 16_000;

/**
 * Which of `dirs` the merge base does not hold, or null where a listing failed.
 *
 * None where there is no merge base to ask. Null and never a set from the calls
 * that did answer: a failed listing names no directory, and read as an answer
 * every directory it was asked of would be absent (C33).
 */
async function absentAt(root, mergeBase, dirs) {
  if (!mergeBase || dirs.length === 0) return new Set();
  // Spelled literal, since a name is the repository's: git reads a leading colon as pathspec magic and lists nothing for `:top`.
  const calls = [];
  let room = 0;
  for (const dir of dirs) {
    const named = `:(literal)${dir}`;
    const bytes = Buffer.byteLength(named) + 1;
    if (calls.length === 0 || room < bytes) {
      calls.push([]);
      room = LISTING_ARG_BYTES;
    }
    calls.at(-1).push(named);
    room -= bytes;
  }
  // Asked of a directory and of one inside it, git lists what the outer one holds and not the outer one, so every directory above an entry is held too.
  const held = new Set();
  for (const named of calls) {
    const listed = await ask(root, ["ls-tree", "-z", "--name-only", mergeBase, "--", ...named], `which directories ${mergeBase} holds`, { timeout: GIT.checkTimeoutMs }).catch(unaskedAs(null));
    if (listed?.code !== 0) return null;
    for (const entry of listed.stdout.split("\0")) {
      for (let at = entry; at !== "" && !held.has(at); at = dirOf(at)) held.add(at);
    }
  }
  return new Set(dirs.filter((dir) => !held.has(dir)));
}

/**
 * Every finding that is asked of a file's contents, a file's companion or a
 * change's: the judge's, then the two obligations, which run no program and so
 * the judge has none of.
 */
async function collect(root, run) {
  const { caveats } = run;
  const { findings, headRecords, droppedIn, missingEngines, missingGrammars, missingParser, missingStripper } = await judgeSites(root, run);
  await addPairingFindings(root, findings, run, droppedIn, headRecords);
  addCochangeFindings(root, findings, run, droppedIn);
  // The scan says this on its own summary, and a check runs in CI where nobody
  // read that. Without it a Flow file reads as a broken file.
  if (missingStripper) {
    caveat(caveats, CAVEATS.STRIPPER_MISSING, MISSING_STRIPPER);
  }
  // An engine that is not installed is every file of its languages at once.
  // Each of those carries a caveat of its own above, and none says why or
  // what to do: a check that examined files of another language now goes on
  // for them rather than refusing over this (B41), so it says so once.
  if (missingParser) {
    caveat(caveats, CAVEATS.ENGINE_MISSING, `${missingParser}: ${remedyForMissing({ missingEngines, missingGrammars })}, then check again`);
  }

  // The facets alone: a record holds its tree, which nothing past here reads.
  const headFacets = new Map([...headRecords].map(([path, record]) => [path, record?.ok ? record.facets : null]));
  return { findings, missingParser, missingEngines, missingGrammars, headFacets };
}

/**
 * Obligations the branch broke.
 *
 * Kept apart from the loop above because that loop runs a dimension against a
 * parsed program and an obligation has none. Without this the check ran every
 * claim it could execute, reported clean, and said nothing about the one it
 * could not: the same shape as reporting clean for a file that was never read.
 */
async function addPairingFindings(root, findings, { examined, areas, base, capped, caveats, pending, removed }, droppedIn, headRecords) {
  const areaFor = areaIndex(areas);
  const changed = examined.map((f) => f.path);
  // A removed companion asks its language's obligations too, or a branch that
  // only deleted a spec asked none of them.
  const langs = [...new Set([...changed, ...removed].map((p) => language(p)))];
  const pairings = pairingsFor(langs);
  if (pairings.length === 0) return;

  // The tree as this branch leaves it: a companion added in the same commit
  // satisfies the obligation, and one deleted in it breaks the obligation.
  //
  // A listing git would not produce is not a branch with no files in it. Read
  // as one, every changed producer owes a companion that is sitting right
  // there, at whatever severity the map's own confidence allows.
  //
  // No test reaches this branch, and that is a property of git rather than an
  // omission: `ls-tree -r HEAD` and the diff walk the same tree, so every
  // corruption that fails one fails the other, and the run reports the diff
  // first. What is pinned instead is `filesAt` answering null at all, in
  // `git.test.mjs`, and the obligation still firing on a tree git does answer.
  // Null where git could not be asked as well: the caveat below says the list could not be read.
  const tree = await filesAt(root, base.head, {
    timeout: GIT.checkTimeoutMs,
    maxFieldBytes: GIT.checkMaxBytes,
  }).catch(unaskedAs(null));
  if (tree === null) {
    caveat(
      caveats,
      CAVEATS.OBLIGATIONS_UNCHECKED,
      "the file list at HEAD could not be read, so no file-to-file obligation was checked"
    );
    return;
  }

  // The producers come from the working tree now, so the companions have to as
  // well, or an author who wrote both halves and committed neither owes a spec
  // that is sitting right beside the model. Deleted the same way: a companion
  // removed in the tree is one this branch no longer has.
  const gone = new Set(pending?.deleted ?? []);
  const asItStands = new Set([...tree].filter((p) => !gone.has(p)));
  for (const row of pending?.present ?? []) asItStands.add(row.path);

  for (const pairing of pairings) {
    for (const { path, companion } of pairingViolations(changed, asItStands, pairing, removed, headRecords)) {
      const area = areaFor(path);
      const dim = area && (area.dimensions || []).find((d) => d.key === pairing.key);
      // Same rule as every other finding: the check enforces what the map
      // stated, and a dimension the map measured and said nothing about is not
      // a finding. The area's own slot alone: an obligation's companion root is
      // learned per area (C9), so no enclosing area's slot speaks for it.
      if (!dim || statedSide(dim).states === null) continue;
      // The third producer, capped on the same rule as the other two: an area
      // that owns a path by prefix and delivers no glob to it never handed this
      // file's author the obligation.
      const verdict = verdictFor({ path, oldPath: null }, { dim, from: null }, { area, capped, dropped: droppedOf(droppedIn, area, pairing.key) });
      findings.push(
        findingOf({
          ...verdict,
          // A field of its own, so the one encoder pass over the record reaches
          // it and each writer places it in the shape that writer needs.
          companion,
          path,
          // The site is the file, so there is no line to point at.
          line: 1,
          area: area ? area.path : null,
          dimension: pairing.key,
          claim: pairing.claim,
          precision: pairing.precision,
        })
      );
    }
  }
}

/**
 * Companions the branch did not touch, one finding per stated claim on the
 * first producer it added: one edit answers every producer, so three new cops
 * and no entry is one finding. Read off every row of the change, corpus or
 * not, with the tree's pending work folded in, since a companion is as often a
 * YAML or Markdown file as source. A rename is no addition.
 */
function addCochangeFindings(root, findings, { rows = [], pending, areas, capped, cochange }, droppedIn) {
  const claims = statedClaims(cochange);
  if (claims.length === 0) return;
  const gone = new Set([...(pending?.deleted ?? []), ...(pending?.removed ?? [])]);
  const addedHere = new Set(rows.filter((row) => row.status === "A").map((row) => row.path));
  // The whole branch is one change, read through the accumulator the walk reads each commit through, so a
  // move, a path deleted and added under its own name, is no addition here either. Deleted from the merge
  // base, that is: a file the branch added and then moved was never there, so its pending deletion is not
  // a name that left. The map a scan wrote, the walk leaves out too; the bounds are the walk's, since a
  // branch is graded by its size rather than dropped (`cochangeSeverity`).
  const rowsOf = changeAccumulator(ownOutput(root).asWritten, { most: Infinity, goneMost: Infinity });
  for (const path of rows.filter((row) => row.status === "D").map((row) => row.path)) rowsOf.row("D", path);
  for (const path of [...gone].filter((path) => !addedHere.has(path))) rowsOf.row("D", path);
  const seen = new Set();
  for (const row of [...rows, ...(pending?.touched ?? [])]) {
    if (row.status === "D" || gone.has(row.path) || seen.has(row.path)) continue;
    seen.add(row.path);
    // A pending move of a file the branch added is still that addition, as `withPendingEdits` reads it.
    rowsOf.row(row.status === "A" || addedHere.has(row.from) ? "A" : "M", row.path);
  }
  const change = rowsOf.close();
  for (const claim of claims) {
    const [path] = owedBy(claim, change);
    if (path === undefined) continue;
    const area = claim.area === null ? null : areas.find((a) => a?.path === claim.area) ?? null;
    const dropped = area ? droppedOf(droppedIn, area, claimKey(claim)) : false;
    const verdict = deliveredOr(cochangeSeverity(claim, { from: cochange.from, area, dropped, capped, size: change.touched.length }), area, path);
    findings.push(findingOf({ ...verdict, companion: claim.companion.path, path, line: 1, area: claim.area, dimension: "cochange", claim: claimSentence(claim), precision: "precise" }));
  }
}

/* --- severity --- */

/**
 * Staleness caps severity at FIX. A stale map never stops the check: one that
 * refuses to run at pull-request time is the blocking hook this design
 * rejects, arriving at the moment it costs most. It throws only where git
 * could not be asked about the pinned commit or the base, which is no reading
 * of the map at all.
 */
export async function staleness(root, facts, base, unreadable = null) {
  if (unreadable) return { reason: "the map on disk could not be read" };
  if (!facts) return { reason: "no map on disk" };
  if (facts.suppressAll) return { reason: "the scan was truncated, so no directive was stated" };

  // The pin, its reachability and the drift range all come from the baseline
  // module, so the check measures staleness against the same population and the
  // same base ref the scan pinned rather than a second reading of them.
  //
  // Named by the commit this run resolved rather than by the ref's name: on a
  // shallow clone the base is fetched by sha and no ref names it, so reading
  // the name again capped every finding under "cannot resolve origin/main".
  // The fork point where there is one, handed over explicitly now that `sha` is
  // the ref's tip: its own fork point with HEAD is itself, including on a
  // depth-1 clone where `merge-base` cannot see it, so the drift range is the
  // one the name would have given.
  const state = await resolveBaseline(root, { baseRef: base.mergeBase ?? base.sha, head: base.head, driftOnly: true, asked: ASKED_LANGS });
  if (state.status === "unpinned") return { reason: "no baseline pinned" };
  if (state.status === "pin-unreadable") return { reason: `the pin on disk could not be read because ${state.unreadable}` };
  if (state.status === "unreachable") return { reason: "the pinned baseline commit is unreachable" };
  if (!state.drift) return { reason: state.baseRefReason || "drift could not be measured" };

  if ([...state.areas.values()].every((area) => area.files.size === 0)) return { reason: "the pinned population is empty" };

  const { total: changed, mapped } = state.drift;
  // A pin may hold files and none a claim is asked of, Terraform alone, and then nothing it holds can drift.
  const share = changed / Math.max(mapped, 1);
  // The counts travel whichever side of the cliff this is: below it the caller
  // has nothing else to say how far the map has moved, and it was measured,
  // compared once and thrown away.
  const drift = { changed, mapped, share };
  if (share >= CHECK.driftShare) {
    return { reason: `${changed} of ${mapped} mapped files changed since the pin`, drift };
  }
  return { reason: null, drift };
}

/* --- surroundings --- */

// The check's own bounds on a git call, read at the call: a test sets them.
const bounds = () => ({ maxBytes: GIT.checkMaxBytes, timeout: GIT.checkTimeoutMs });

function tally(findings) {
  const counts = { "MUST-FIX": 0, FIX: 0, NIT: 0 };
  for (const f of findings) counts[f.severity]++;
  return counts;
}
