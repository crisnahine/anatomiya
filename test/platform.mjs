/**
 * Skips for invariants that cannot be set up on this platform.
 *
 * Windows forbids a newline in a filename outright, so the hostile-path
 * fixtures cannot be written there at all. The defence still matters on the
 * systems where the input is possible, and a test that cannot create its own
 * input proves nothing about the code either way.
 *
 * Beside the skips, the two things a test does another way by platform: a
 * directory that tells case apart (`caseSensitiveDir`), and one removed once
 * the process started in it has gone (`removeTree`). And `killPidIn`, which
 * ends a stand-in by the pid it wrote to a file.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WINDOWS = process.platform === "win32";

/**
 * Skips this run could have avoided, by the name of the guard that took them.
 *
 * A guard the platform refuses says nothing new: the case can never run there.
 * One this run's own configuration refuses is coverage lost with nothing said,
 * and a green suite then reads as though the case ran. Naming them lets a test
 * refuse the silence.
 */
export const AVOIDABLE = new Map();

function avoidable(guard, reason) {
  AVOIDABLE.set(guard, reason);
  return { skip: reason };
}

// `os.tmpdir()` reads TMPDIR only where POSIX spells it that way, so a case
// that hands a child a different temp directory has nothing to hand on Windows.
export const needsTmpdirVariable = WINDOWS
  ? { skip: "Windows reads TEMP and TMP rather than TMPDIR, so this is not the control the case needs" }
  : {};

export const needsPosixPaths = WINDOWS
  ? { skip: "Windows does not allow a newline in a filename, so the fixture cannot exist" }
  : {};

export const needsColonInNames = WINDOWS
  ? { skip: "Windows refuses a colon in a file name, so the fixture cannot exist" }
  : {};

export const needsFileSizeLimit = WINDOWS
  ? { skip: "Windows has no file size limit a child can be started under, so a write the disk refuses cannot be staged" }
  : {};

export const needsShebang = WINDOWS
  ? { skip: "Windows does not execute a shebang, so the stub interpreter cannot run" }
  : {};

// Windows spells the variable `Path` and looks it up case-insensitively, so a
// child handed a second `PATH` key may search either one. A test that cannot
// decide what a child can find proves nothing about what it did.
export const needsPathControl = WINDOWS
  ? { skip: "Windows resolves PATH case-insensitively, so a replaced one is not the control this needs" }
  : {};

// The inverse of the guards above, and the only one of its kind: a refusal that
// exists because of what Windows cannot do can only be proved on Windows.
export const needsWindows = WINDOWS
  ? {}
  : { skip: "the Windows refusal cannot fire on a platform where npm can be spawned" };

// `chmod` on Windows moves the read-only attribute and nothing else, so a file
// this test needs to be unreadable stays readable and the case proves the
// opposite of what it says. A superuser reads, lists and unlinks past every
// mode bit, and a container or a CI image commonly runs as one: measured as
// root, all four cases behind this guard failed while the code answered
// correctly for a user the file really was readable to.
export const needsPosixPermissions = WINDOWS
  ? { skip: "Windows chmod only toggles read-only, so a file cannot be made unreadable" }
  : typeof process.getuid === "function" && process.getuid() === 0
    ? { skip: "root reads, lists and unlinks past every mode bit, so the denial this needs cannot happen" }
    : {};

// A containment test joins with the platform separator, so a fixture spelled
// `/corpus` is a relative Windows path under whatever drive the run is on and
// is contained by nothing.
export const needsPosixSeparators = WINDOWS
  ? { skip: "Windows paths carry a drive letter and a backslash separator, so a POSIX fixture path is inside nothing" }
  : {};

export const needsProcessGroups = WINDOWS
  ? { skip: "Windows has no process group to signal, so what a child started outlives it there" }
  : {};

// A fifo or a unix socket in a directory is a shape only POSIX can make.
export const needsPosixSpecialFiles = WINDOWS
  ? { skip: "Windows has no mkfifo and no filesystem-visible unix socket to test with" }
  : {};

/**
 * Whether a socket can be bound under a temp directory of this machine's.
 *
 * `sun_path` is 104 bytes on macOS and 108 on Linux, and the cap is on the
 * whole path: under a long `TMPDIR` every `mkdtemp` directory truncates to one
 * socket path and the second bind answers EADDRINUSE. The length is the run's
 * to choose, so it is avoidable rather than a fact about the platform.
 */
const SOCKET_PATH_MOST = 100;
const socketPathBytes = Buffer.byteLength(join(tmpdir(), "anatomiya-write-XXXXXX", ".claude", "rules", "sock.md"));
export const needsBindableSocketPath = WINDOWS
  ? { skip: "Windows has no filesystem-visible unix socket to bind under a temp directory" }
  : socketPathBytes > SOCKET_PATH_MOST
    ? avoidable(
        "needsBindableSocketPath",
        `a socket path under ${tmpdir()} takes ${socketPathBytes} bytes, past the ${SOCKET_PATH_MOST} a unix socket allows: run with TMPDIR set to a shorter directory`
      )
    : {};

// A directory mode of 000 is not a permission denial for a superuser, and CI
// commonly runs as one, so a test that needs the denial cannot prove anything
// where it does not happen.
export const needsUnreadableDirs = WINDOWS
  ? { skip: "Windows does not deny a directory by POSIX mode, so the fixture cannot exist" }
  : typeof process.getuid === "function" && process.getuid() === 0
    ? { skip: "root traverses a mode-000 directory, so the denial this needs cannot happen" }
    : {};

/**
 * Remove a test's directory, waiting out a process that is still leaving it.
 *
 * Windows will not remove a directory a process was started in until that
 * process has gone, and a git a test's reader ended can still be going when the
 * cleanup runs: `EBUSY` from Node 22, `EPERM` from Node 24. The wait is the
 * loop's own and not `rmSync`'s, which holds the loop while it retries. A
 * directory still held after a hundred waits, ten seconds at the wait a test
 * takes, is a child that never left, and that fails the test. Elsewhere such a
 * git can write into the tree after `rmSync` emptied it, `ENOTEMPTY`, and the
 * next try empties it again.
 */
export async function removeTree(dir, wait = 100) {
  for (let tries = 100; ; tries--) {
    try {
      return rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      if (tries === 0 || !["EBUSY", "EPERM", "ENOTEMPTY"].includes(err.code)) throw err;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

/**
 * SIGKILL to the pid a shell wrote to `file`, if it wrote one. A file the shell has opened and not yet
 * written reads as 0, and a kill of 0 is this process's own group.
 */
export function killPidIn(file) {
  try {
    const pid = Number(readFileSync(file, "utf8"));
    if (pid > 0) process.kill(pid, "SIGKILL");
  } catch {
    // Never started, or gone already.
  }
}

// Windows holds a lock on the directory a process is running in, so the state
// this needs, a live process whose own cwd has been removed, cannot be reached
// there at all.
export const needsRemovableCwd = WINDOWS
  ? { skip: "Windows locks a process's own directory, so it cannot be removed under it" }
  : {};

// Windows creates a symlink only for an administrator or with developer mode
// on, so a test whose fixture is a symlink cannot build its own input there.
export const needsSymlinks = WINDOWS
  ? { skip: "Windows needs a privilege this run may not have to create a symlink" }
  : {};

// npm ships on Windows as `npm.cmd` with no `npm.exe`, a spawn resolves an
// extension-less name against `.com` and `.exe` only, and running a batch file
// needs the shell nothing here spawns. The gate these cases drive runs on the
// Linux job, so what is lost here is coverage rather than the check.
export const needsSpawnableNpm = WINDOWS
  ? { skip: "npm on Windows is a batch file, and running one needs a shell no command here may spawn" }
  : {};

// `cat-file -Z` came with git 2.42. An older git hands every read to the
// per-call reader, so a case that counts on the one child answering cannot be
// set up there. Which git a run finds is the run's to choose, and so is a run
// that finds none, or one whose version cannot be read.
const gitVersion = (() => {
  let said;
  try {
    said = execFileSync("git", ["--version"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch (err) {
    return { unread: `\`git --version\` could not be run (${err.code ?? `exit ${err.status}`})` };
  }
  const read = /(\d+)\.(\d+)/.exec(said);
  return read ? { major: Number(read[1]), minor: Number(read[2]) } : { unread: `\`git --version\` answered ${JSON.stringify(said.slice(0, 80))}, which names no version` };
})();
export const needsBatchZ = gitVersion.unread
  ? avoidable("needsBatchZ", `${gitVersion.unread}, so whether a child answers a read is unknown: run with git 2.42 or newer first on PATH`)
  : gitVersion.major > 2 || (gitVersion.major === 2 && gitVersion.minor >= 42)
    ? {}
    : avoidable("needsBatchZ", `git ${gitVersion.major}.${gitVersion.minor} is older than 2.42, so no child answers a read: run with a newer git first on PATH`);

// Asked of the temp directory the fixtures live in, since folding belongs to the
// filesystem: APFS and NTFS fold case by default, ext4 and a case-sensitive
// APFS volume do not.
const folds = (() => {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-fold-"));
  try {
    writeFileSync(join(dir, "a"), "");
    return existsSync(join(dir, "A"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();
export const needsFoldingFilesystem = folds
  ? {}
  : { skip: "the temp directory is case-sensitive, so two names that differ in case are two files" };
export const needsCaseSensitiveFilesystem = folds
  ? { skip: "the temp directory folds case, so two names that differ in case cannot both be written" }
  : {};

/**
 * A directory where two names that differ in case are two files, as `{ dir }`,
 * or `{ skip }` saying why this machine has none.
 *
 * The temp directory itself where it keeps case apart. On macOS a disk image,
 * which needs no privilege, detached and deleted after the test.
 */
export function caseSensitiveDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "anatomiya-case-"));
  if (!folds) {
    t.after(() => removeTree(dir));
    return { dir };
  }
  const image = join(dir, "volume.dmg");
  const mount = join(dir, "volume");
  const quiet = { stdio: "ignore" };
  t.after(() => {
    try {
      execFileSync("hdiutil", ["detach", mount, "-force", "-quiet"], quiet);
    } catch {
      // Never attached.
    }
    rmSync(dir, { recursive: true, force: true });
  });
  if (process.platform !== "darwin") {
    return { skip: "the temp directory folds case, and only macOS can make a case-sensitive volume without a privilege" };
  }
  try {
    execFileSync("hdiutil", ["create", "-size", "20m", "-fs", "Case-sensitive APFS", "-volname", "anatomiya-case", "-quiet", image], quiet);
    mkdirSync(mount);
    execFileSync("hdiutil", ["attach", image, "-mountpoint", mount, "-nobrowse", "-quiet"], quiet);
  } catch (err) {
    return { skip: `hdiutil could not make a case-sensitive volume here (${err.code ?? `exit ${err.status}`})` };
  }
  // Not the volume's root, which holds the system's own entries.
  const inside = join(mount, "work");
  mkdirSync(inside);
  return { dir: inside };
}
