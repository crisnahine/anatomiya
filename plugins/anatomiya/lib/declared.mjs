/**
 * What documents a definition that has no doc of its own where its language
 * declares it apart from its body: the comment on a C prototype, in an Ada
 * specification or in ML's signature. A wrong doc sends a session to the wrong
 * function, where none costs it one more look, so every doubt answers null.
 */

import { familyOf, language, reachesOf } from "./langs.mjs";
import { isSignature } from "./paths.mjs";

/** What a definition and its declaration share: the name, and the last part of what holds it, `log::Reader::next` being declared inside `Reader`. */
export const declaredAs = (name, container) => `${container === null ? "" : container.split(".").at(-1)}\0${name}`;

// Whether two ways of writing one container agree as far as both go, which `Alire.Solutions.Diffs` and `Alire.Releases.Diffs` do not.
const sameHolder = (a, b) => a === b || (a !== null && b !== null && (a.endsWith(`.${b}`) || b.endsWith(`.${a}`)));

// A default is written on the declaration alone, and C writes no parameters as `void`.
const DEFAULT = /=(?:[^,()]|\([^()]*\))*(?=[,)])/g;
const bare = (params) => params.replace(DEFAULT, "").replace(/^\(\s*void\s*\)$/, "()");
const plain = (params) => bare(params).replace(/\s+/g, "");

// What one side may write of a type and the other not: C's word for the kind of it, whether a pointer may be null, the
// namespace or package it is in, and the `in` that is Ada's and PL/SQL's own default.
const BESIDE = /\b(?:struct|class|enum|union|typename|(?:__)?restrict|_?_?nonnull|_?_?nullable|\w+_nonnull|\w+_nullable|in(?!\s+out\b))\b|\b\w+(?:::|\.(?=\w))/gi;

/** Each parameter of a list, as the texts it can be compared by, whole and without the last word, its name; and whether the list was read to its end. */
function listOf(params) {
  const read = [];
  let depth = 0;
  let from = 1;
  const add = (to) => {
    const written = params.slice(from, to).replace(BESIDE, " ").trim();
    // A `const` of the function's own copy is the definition's business.
    const type = /[*&]/.test(written) ? written : written.replace(/\bconst\b/, "");
    read.push([type, type.replace(/(?<=[^\s])\s*\b\w+$/, "")].map((text) => text.replace(/\s+/g, "")));
  };
  for (let i = 0; i < params.length; i++) {
    const c = params[i];
    if ("([{<".includes(c)) depth++;
    else if (")]}>".includes(c) && --depth === 0) {
      if (params.slice(from, i).trim() !== "") add(i);
      return { read, whole: true };
    } else if ((c === "," || c === ";") && depth === 1) {
      add(i);
      from = i + 1;
    }
  }
  return { read, whole: false };
}

/** Whether two parameter lists can be one function's: as many parameters, each of the type the other writes. */
function sameTypes(a, b) {
  if (!a.startsWith("(") || !b.startsWith("(")) return false;
  const [x, y] = [listOf(a), listOf(b)];
  const [few, many] = x.read.length <= y.read.length ? [x, y] : [y, x];
  // One cut short takes more than what was read of it.
  if (few.read.length === many.read.length ? few.whole !== many.whole : few.whole) return false;
  return few.read.every((texts, i) => texts.some((text) => many.read[i].includes(text)));
}

/**
 * The doc that `declarations` of one name, each `{ container, params, doc }`, agree on for the definition `container`
 * holds that takes `params`, or null. An overload is told by its parameters as written. Where none is written alike, C
 * may have left their names out of the prototype, so one that takes the same types is the same function.
 */
export function agreedDoc(declarations, container, params) {
  const wanted = plain(params);
  const held = declarations.filter((d) => sameHolder(d.container, container));
  const alike = held.filter((d) => plain(d.params) === wanted);
  const meant = alike.length ? alike : held.filter((d) => sameTypes(bare(d.params), bare(params)));
  const docs = new Set(meant.map((d) => d.doc).filter((doc) => doc !== null));
  return docs.size === 1 ? [...docs][0] : null;
}

/**
 * What the files of `records` that declare for others document, as a function of a file, a definition's name, what holds
 * it and what it takes. A signature speaks for the module beside it alone, since every module may hold a `map`.
 */
export function declaredDocs(records) {
  const byName = new Map();
  for (const [rel, record] of records) {
    if (!record?.ok || !record.facets?.declared) continue;
    const family = familyOf(language(rel));
    for (const [name, container, params, doc] of record.facets.declared) {
      const key = declaredAs(name, container);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push({ rel, family, container, params, doc });
    }
  }
  return (rel, name, container, params) => {
    const named = byName.get(declaredAs(name, container));
    if (!named) return null;
    const reached = reachesOf(language(rel));
    const found = named.filter((d) => (isSignature(d.rel) ? d.rel.slice(0, -1) === rel : reached.includes(d.family)));
    return found.length ? agreedDoc(found, container, params) : null;
  };
}
