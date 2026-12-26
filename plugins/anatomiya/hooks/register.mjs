/**
 * The mod: `find` as a tool Claude can call before it writes, where a scan left a code index.
 *
 * It only adds. Every command hook and the rules file work as before on a Claude Code without mods, or with them
 * off, and a failure here is no tool.
 */

const CLOCK_MS = 15_000;
const WORDS_MOST = 8;

/** Whether a scan left a code index for the checkout at `cwd`, or for the main checkout a worktree borrows from. */
async function holdsIndex($, cwd) {
  const copy = await $.vcs.detect({ path: cwd }).catch(() => null);
  for (const root of new Set([copy?.root, copy?.mainRoot])) {
    if (!root) continue;
    const at = await $.fs.stat(`${root}/.claude/anatomiya/index.json.gz`).catch(() => null);
    if (at?.kind === "file") return true;
  }
  return false;
}

/** @type {import('claude-code').Register} */
export const register = (on) => {
  on("session.start", async ($, e, next) => {
    const started = await next(e);
    if (await holdsIndex($, e.cwd)) {
      await $.tool.register({
        name: "find",
        title: "Find existing code",
        description:
          "Before writing a new function, class or type, look for one this repository already has. Takes two or three words it would be named or documented with; ask once for the job and once for each step of it another file here would need too. Returns the closest definitions with parameters, path:line and how many files import each, as of the last scan.",
        inputSchema: { type: "object", properties: { words: { type: "string" } }, required: ["words"] },
        isDeferred: false,
        isReadOnly: true,
        isConcurrencySafe: true,
      });
    }
    return started;
  });

  // At `tool.run`, which stands behind the permission check, so the person's rules hold. The words go to the plugin's
  // own CLI as arguments, and no shell reads them.
  on("tool.run", { tool: "mcp__anatomiya__find" }, async ($, e) => {
    const words = String(e.words ?? "").split(/\s+/).map((w) => w.replace(/^-+/, "")).filter(Boolean);
    if (words.length === 0) return { deny: "Give two or three words the function would be named or documented with." };
    const argv = ["node", `${$.plugin.root}/bin/anatomiya.mjs`, "find", ...words.slice(0, WORDS_MOST)];
    const ran = await $.process.run(argv, { timeoutMs: CLOCK_MS }).catch(() => null);
    return ran?.exitCode === 0 ? { result: ran.stdout.trim() } : { deny: "The code index could not be read: grep for the calls the job makes instead." };
  });
};
