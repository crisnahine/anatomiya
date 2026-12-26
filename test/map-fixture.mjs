/**
 * A map and its pin as a scan leaves them on disk, written by hand so a test
 * chooses what each area states and how its baseline counted (H24).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { writeFacts } from "../plugins/anatomiya/lib/facts.mjs";

// The area record carries a glob in the two halves it is composed from.
export const glob = (dir) => ({ negated: false, dir, tail: "**/*.ts" });

/** `n` functions whose catch drops its error, which breaks `dim`'s claim. */
export const swallow = (n) =>
  Array.from({ length: n }, (_, i) => `export function f${i}() { try { go${i}() } catch (e) { } }`).join("\n") + "\n";

/** `n` functions whose catch uses its error, which follows it. */
export const clean = (n) =>
  Array.from({ length: n }, (_, i) => `export function g${i}() { try { go${i}() } catch (e) { log(e) } }`).join("\n") + "\n";

/** A slot stated on a perfect baseline, whose breaking sites are MUST-FIX. */
export const dim = (o = {}) => ({
  key: "swallowed_error",
  precision: "precise",
  directive: true,
  gate: null,
  applicability: 6,
  candidates: 60,
  conforming: 60,
  exceptions: [],
  baseline: { candidates: 60, conforming: 60, exceptions: [] },
  ...o,
});

/**
 * The two files a judge reads: the rendered map's facts, and the pin that
 * says which files the baseline population held. They are separate on disk
 * because the pin stores no counts, so there is nothing to fall back to when
 * its sha goes unreachable. A hook reads `layout` to know the checkout is
 * mapped; the check does not.
 */
export function facts(dir, { sha, dimensions = [dim()], path = "src", fileCount = 8, pinned = null, areas = null, capabilities = [], frameworks = [], layout = undefined } = {}) {
  const store = join(dir, ".claude/anatomiya");
  mkdirSync(store, { recursive: true });
  const mapped = areas
    || [{ id: "aaaaaaaa", path, globs: [glob(path)], fileCount, dimensions }];
  // Through the writer, never hand-built. This fixture used to spell `schema: 1`
  // while the writer emitted 3, so every one of these tests read the check
  // against a shape nothing had produced for two versions.
  writeFacts(dir, {
    root: dir,
    scannedAt: "2026-01-01T00:00:00.000Z",
    corpus: { files: fileCount, frameworks, capabilities },
    parse: { parsed: fileCount },
    suppressAll: false,
    areas: mapped,
    layout,
  });
  if (!sha) return;
  writeFileSync(
    join(store, "baseline.json"),
    JSON.stringify({
      schema: 1,
      sha,
      areas: mapped.map((a) => ({
        id: a.id,
        path: a.path,
        files: pinned || Array.from({ length: fileCount }, (_, i) => `${a.path}/f${i}.ts`),
      })),
    })
  );
}
