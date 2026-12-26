/**
 * One file read lexically: the body its fork shell hosts, and what tests cross
 * in process. The engine for every language no parser here reads.
 */
import { LEXICAL_DIMENSIONS } from "./dimensions-lexical.mjs";
import { ENGINES } from "./langs.mjs";
import { readingOf } from "./lexical-dialects.mjs";
import { lexicalFacets } from "./lexical-facets.mjs";
import { readDefinitions } from "./lexical-read.mjs";
import { treeOf, walkLexical } from "./lexical-walk.mjs";
import { declares } from "./paths.mjs";
import { lineAt } from "./symbols.mjs";
import { collectHits, dimensionsFor, fileContext } from "./walk.mjs";

/** The engine this body runs. */
export const ENGINE = ENGINES.lexical.id;

/** Its own number rather than a package's, since it ships in the plugin: raised when a file reads differently. */
export const ENGINE_VERSION = ENGINES.lexical.version;

/**
 * The per-file record, pre-classify. A file holding a NUL is no text in any
 * encoding these rules read, UTF-16 among them, and is rejected rather than
 * counted as a file with nothing in it.
 */
export function parseLexicalFile(source, rel, lang, { withProgram = false, rows } = {}) {
  if (source.includes("\0")) return { rel, ok: false, error: "1 character no text file holds", errors: 1 };
  const { as, facts } = readingOf(source, lang);
  const read = readDefinitions(source, as, facts);
  // What a file declares and defines itself documents nothing elsewhere.
  const facets = lexicalFacets(source, as, declares(rel) ? read : { ...read, declared: [] }, rel);
  const program = treeOf({ source, code: read.code, spans: read.spans, lang, definitions: read.definitions, lineOf: (offset) => lineAt(read.starts, offset) });
  const payload = {
    rel,
    ok: true,
    hits: collectHits(program, dimensionsFor([lang], { rows: rows ?? LEXICAL_DIMENSIONS }), fileContext({ rel, lang, source, facets }), { walker: walkLexical }),
    facets,
    errors: 0,
    length: source.length,
  };
  if (withProgram) {
    payload.program = program;
    // The rows read what they need of a comment off the definition it documents.
    payload.comments = [];
  }
  return payload;
}
