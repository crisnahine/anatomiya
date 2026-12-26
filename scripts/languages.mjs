#!/usr/bin/env node
// Writes docs/languages.md, every language the registry declares, from the registry itself.
//   node scripts/languages.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { invokedAs } from "./entry.mjs";
import { ENGINES, LANGUAGES, lexicalFactsOf } from "../plugins/anatomiya/lib/langs.mjs";
import { SHARED, WRITERS } from "../plugins/anatomiya/lib/lexical-dialects.mjs";
import { hasOwnShape } from "../plugins/anatomiya/lib/lexical-shapes.mjs";
import { PROSE_NAMES } from "./check-docs.mjs";
import { REL } from "./plugins.mjs";

export const LANGUAGES_DOC = "docs/languages.md";

const NAMED = { js: "JavaScript and TypeScript", jsx: "JSX and TSX", vue: "Vue", svelte: "Svelte", ruby: "Ruby", ...PROSE_NAMES };
const row = ({ id, exts, filenames = [] }, name) => `| ${name} | ${[...new Set([...exts.map((ext) => `.${ext}`), ...filenames])].map((file) => `\`${file}\``).join(" ")} |`;
const table = (rows) => ["| language | files |", "|---|---|", ...rows].join("\n");

/** The extensions a language writes and another owns, which its own declaration does not hold. */
const sharedBy = (id) => Object.keys(WRITERS).filter((owner) => WRITERS[owner].some(({ as }) => as === id)).map((owner) => SHARED[owner]);

/** The text of `docs/languages.md`, built from the registry. */
export function languagesDoc() {
  const lexical = LANGUAGES.filter((l) => l.engine === "lexical");
  const named = (l) => row({ ...l, exts: [...l.exts, ...sharedBy(l.id)] }, lexicalFactsOf(l.id).name);
  const own = lexical.filter((l) => hasOwnShape(l.id));
  const shared = lexical.filter((l) => !hasOwnShape(l.id));
  const parsed = LANGUAGES.filter((l) => l.engine !== "lexical");
  const marked = Object.values(SHARED).map((ext) => `\`.${ext}\``);
  return `# Languages

Written by \`node scripts/languages.mjs\` from the registry in \`${REL.anatomiya}/lib/langs.mjs\`; a test holds the two together.

Every language gets the map, the layout, a line on its tests where they are recognised, the code index and \`find\`. A
directory's own file says how code is written there in the languages read by a parser and the twenty scored below. In any
other it says only which kinds of file and test are there, what they call from elsewhere and what the rest of the
repository imports from them.

${marked.slice(0, -1).join(", ")} and ${marked.at(-1)} are each listed under every language that writes them, and a file is
read as the one its text is in. Any other is read as the one language it is listed under.

## Read by a parser

${parsed.length} declarations over ${Object.keys(ENGINES).length - 1} engines. The dimensions asked in depth are asked of these.

${table(parsed.map((l) => row(l, NAMED[l.id])))}

## Read as text, by rules of its own

${own.length} languages. Comments and strings are blanked by the language's own marks, then its definitions are found by the
words and forms it declares them with. Twenty of them are scored against a real parser, in
\`docs/measurements/2026-12-26-every-other-language.md\`; each of the rest is held to one sample.

${table(own.map(named))}

## Read as text, by the words most languages share

${shared.length} languages. Comments and strings are blanked the same way, and definitions are found by \`function\`, \`def\`,
\`class\` and the like, or by a type, a name, a parameter list and a brace. Expect it to miss definitions in a language that
declares them some other way.

${table(shared.map(named))}
`;
}

if (invokedAs(import.meta.url)) writeFileSync(fileURLToPath(new URL(`../${LANGUAGES_DOC}`, import.meta.url)), languagesDoc());
