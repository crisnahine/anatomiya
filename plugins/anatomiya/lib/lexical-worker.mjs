/**
 * The fork shell for the lexical engine: read the file, hand it to the body,
 * send back what it said.
 *
 * Forked though nothing here can crash a process: the rules are patterns over
 * text a stranger wrote, and the pool's clock is what bounds one that a file is
 * built to be slow for. Everything the reading decides lives in
 * `lexical-file.mjs`; what stays here is hosting.
 */
import { readFileSync } from "node:fs";

import { ENGINE, ENGINE_VERSION, parseLexicalFile } from "./lexical-file.mjs";

process.on("message", ({ rel, path = rel, abs, lang, withProgram = false }) => {
  let payload;
  try {
    // Read at the file's own path, which is what says whether a runner collects it, and answered under the caller's key.
    payload = { ...parseLexicalFile(readFileSync(abs, "utf8"), path, lang, { withProgram }), rel };
  } catch (err) {
    payload = { rel, ok: false, error: String(err && err.message ? err.message : err) };
  }
  process.send(payload);
});

process.send({ ready: true, engine: ENGINE, version: ENGINE_VERSION });
