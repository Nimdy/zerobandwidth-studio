/**
 * Archive, reset, verify and restore a Studio workspace.
 *
 * ORDER OF AN APPLY, and why each step sits where it does:
 *
 *   gates      inventory digest = the owner's --confirm; ledger, ComfyUI and the
 *              app's own queue idle — all while the services still run, so a
 *              refusal costs nothing.
 *   stop       the services that write these roots (Studio, the native forensic
 *              service). ComfyUI keeps running; it has no reason to write here
 *              and the fence below makes sure it cannot.
 *   regate     the ledger read again from the stopped database, and the digest
 *              recomputed: a change while stopping refuses and restarts.
 *   list       every record with its ORIGINAL mode, written to the manifest
 *              before anything changes, so any later failure can be undone.
 *   freeze     every write bit removed from every target.
 *   fence      no process holds a cwd, descriptor or mapping beneath a target,
 *              ComfyUI ran nothing since the gate, and a fresh listing equals
 *              the first. From here an unprivileged writer can neither open a
 *              target for writing nor write through an earlier handle.
 *   hash       sha256 of every file, sealed into the manifest.
 *   move       one rename per top-level entry into the archive, journalled.
 *   prove      the archive's listing equals the frozen one (same inodes, sizes,
 *              mtimes); governance and fixtures untouched down to their ctime;
 *              no handle appeared.
 *   fresh      styles.json, the database from the app's own migrations, empty
 *              case and fixture directories, and the generation marker.
 *   verify     the sealed archive re-hashed in full against the manifest.
 *   seal       archive directories made read-only.
 *   start      the services restarted exactly as they were.
 *
 * Any failure before the seal is rolled back from the journal and the services
 * are restarted. Nothing is ever deleted except what this run itself created.
 */
import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ROOT_IDS } from "./layout.mjs";
import { archivesOf, freshnessReasons, takeInventory } from "./inventory.mjs";
import { findActiveWork, scanOpenHandles } from "./fence.mjs";
import { databaseFingerprint, inspectDatabase } from "./fresh.mjs";
import {
  AUTHORIZATION_SCHEMAS,
  authorizationBody,
  authorizationDigest,
  describeAuthorizationDiff,
  diffAuthorization,
  precheckAuthorization,
  ROW_SET_TABLES,
} from "./authorization.mjs";
import {
  IDENTITY_FIELDS,
  UNTOUCHED_FIELDS,
  compareListings,
  freezeRecords,
  frozenMode,
  hashFile,
  hashRecords,
  listEntry,
  restoreModes,
  summarise,
} from "./tree.mjs";

export const MANIFEST_SCHEMA = "zb-workspace-archive-manifest/v1";
const MANIFEST = "manifest.json";
const MANIFEST_SUM = "manifest.sha256";
const STATE = "state.json";
const JOURNAL = "journal.jsonl";
const INVENTORY = "inventory.json";
const SERVICES = "services";
const RESTORED = "restored.json";
/** The journal line that marks the line above it as torn (see Journal). */
const TORN = "torn-line-above";

export class ResetRefusal extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "ResetRefusal";
    this.details = details;
  }
}

/* ------------------------------------------------------------- helpers */

export function liveBases(layout) {
  return Object.fromEntries(layout.roots.map((root) => [root.id, root.path]));
}

async function isEmptyDirectory(target) {
  const stat = await fs.lstat(target);
  return stat.isDirectory() && (await fs.readdir(target)).length === 0;
}

/** An entry's path under a base; nested entry names (`ai-toolkit/runs`) use `/`. */
function under(base, name) {
  return path.join(base, ...name.split("/"));
}

/**
 * The entries of an inventory as a comparable signature (names, kinds, actions),
 * without what comes and goes with the RUNNING services this operation stops:
 * the database's -wal/-shm/-journal and the native service's socket and lock.
 */
function entrySignature(report, layout) {
  const db = path.basename(layout.dbPath);
  const transient = new Set([`data/${db}-wal`, `data/${db}-shm`, `data/${db}-journal`, "forensics-state/service.sock", "forensics-state/service.sock.lock"]);
  return JSON.stringify(report.roots.map((root) => [root.id, root.entries.filter((entry) => !transient.has(`${root.id}/${entry.name}`)).map((entry) => [entry.name, entry.kind, entry.action])]));
}

export function archiveBases(archiveDir) {
  return Object.fromEntries(ROOT_IDS.map((id) => [id, path.join(archiveDir, "roots", id)]));
}

function stampOf(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

async function writeJson(file, value, mode = 0o600) {
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode, flag: "wx" });
  const handle = await fs.open(temporary, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(temporary, file);
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

async function exists(target) {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * A process as it can be recognised later: its pid and its start time in clock ticks
 * since boot (/proc/<pid>/stat field 22), so a reused pid is never mistaken for it.
 * Null when the process is gone or /proc cannot be read.
 */
async function processIdentity(procRoot, pid) {
  try {
    const stat = await fs.readFile(path.join(procRoot, String(pid), "stat"), "utf8");
    const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
    return start ? { pid, start } : null;
  } catch {
    return null;
  }
}

/**
 * Never act on an operation whose process still runs: it is slow, not interrupted, and two
 * runs must never move the same entries. The state names the process that is working on it.
 */
async function refuseWhileOwnerRuns(state, archiveId, procRoot, what) {
  const owner = state?.owner;
  if (!owner?.pid || !owner.start) return;
  const running = await processIdentity(procRoot, owner.pid);
  if (running?.start === owner.start) {
    throw new ResetRefusal(`${what} refused: the process working on ${archiveId} (pid ${owner.pid}) is still running, so it was not interrupted. Let it end. Nothing was changed.`);
  }
}

/** `<device>:<inode>` of a path (not followed), or null when nothing is there. */
async function identityAt(target) {
  try {
    const stat = await fs.lstat(target, { bigint: true });
    return `${stat.dev}:${stat.ino}`;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

class Journal {
  constructor(archiveDir, now) {
    this.file = path.join(archiveDir, JOURNAL);
    this.now = now;
  }

  /**
   * One line, synced. A journal whose last line was torn (a write cut short by a kill
   * at a page boundary, or by a power loss) is first closed off: the fragment is ended
   * and marked by a TORN line, so it stays recognisable instead of running into the new
   * line.
   */
  async append(op, detail = {}) {
    const handle = await fs.open(this.file, "a+", 0o600);
    try {
      const { size } = await handle.stat();
      let repair = "";
      if (size > 0) {
        const last = Buffer.alloc(1);
        await handle.read(last, 0, 1, size - 1);
        if (last[0] !== 0x0a) repair = `\n${JSON.stringify({ at: this.now().toISOString(), op: TORN })}\n`;
      }
      await handle.write(`${repair}${JSON.stringify({ at: this.now().toISOString(), op, ...detail })}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  /**
   * Every line, in order. A torn line is dropped: the last line when it has no closing
   * newline, or a line the next append marked TORN. Nothing is lost by it: an intent
   * line is written before its step, so a torn one names a step that never began, and
   * every reader proves a finished step from the files themselves (an inode, a path
   * that exists), never from the line alone. Any other malformed line throws.
   */
  async read() {
    let text;
    try {
      text = await fs.readFile(this.file, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
    const raw = text.split("\n").filter(Boolean);
    const parse = (line) => {
      try {
        return JSON.parse(line);
      } catch {
        return undefined;
      }
    };
    const lines = [];
    raw.forEach((line, index) => {
      const parsed = parse(line);
      if (parsed !== undefined) {
        if (parsed?.op !== TORN) lines.push(parsed);
        return;
      }
      const torn = index === raw.length - 1 ? !text.endsWith("\n") : parse(raw[index + 1])?.op === TORN;
      if (!torn) throw new Error(`${this.file} line ${index + 1} is not JSON.`);
    });
    return lines;
  }
}

async function setState(archiveDir, patch, now) {
  const file = path.join(archiveDir, STATE);
  const current = (await exists(file)) ? await readJson(file) : {};
  await writeJson(file, { ...current, ...patch, updatedAt: now().toISOString() });
}

function entryPaths(layout, entries) {
  const bases = liveBases(layout);
  return entries.map((entry) => under(bases[entry.root], entry.name));
}

async function assertNoHandles(prefixes, deps, stage) {
  const scan = await scanOpenHandles(prefixes, { procRoot: deps.procRoot });
  if (scan.holders.length) {
    const first = scan.holders[0];
    throw new ResetRefusal(
      `${stage}: ${scan.holders.length} process(es) hold handles under the archive targets (pid ${first.pid}: ${first.command}; ${first.handles[0]?.via} ${first.handles[0]?.path}).`,
      { holders: scan.holders },
    );
  }
  return scan;
}

async function comfyIdle(deps, stage, baseline = null) {
  if (!deps.comfy) return null;
  const state = await deps.comfy.read();
  if (state.running || state.pending) {
    throw new ResetRefusal(`${stage}: ComfyUI has ${state.running} running and ${state.pending} pending prompt(s).`, { comfy: state });
  }
  if (baseline && state.newestPromptId !== baseline.newestPromptId) {
    throw new ResetRefusal(`${stage}: ComfyUI ran a prompt during the reset (newest history entry ${baseline.newestPromptId} -> ${state.newestPromptId}).`, { comfy: state });
  }
  return state;
}

function assertNoActiveWork(layout, stage) {
  let work;
  try {
    work = findActiveWork(layout.dbPath);
  } catch (error) {
    if (error?.code === "ERR_SQLITE_ERROR" && /unable to open/.test(error.message)) return { active: [], absent: ["(no database)"] };
    throw error;
  }
  if (work.active.length) {
    const summary = work.active.map((row) => `${row.table}=${row.value ?? "NULL"}×${row.count}`).join(", ");
    throw new ResetRefusal(`${stage}: work is still in flight (${summary}).`, { activeWork: work.active });
  }
  return work;
}

function describeDiff(differences) {
  return differences.slice(0, 5).map((d) => (d.change === "changed" ? `${d.path} ${d.field} ${d.before} -> ${d.after}` : `${d.path} ${d.change}`)).join("; ");
}

/* ------------------------------------------------------- archive phase */

/**
 * Steps list → prove, shared by apply and by restore (which first archives the
 * workspace it is about to replace). Returns the manifest. Requires the
 * services to be stopped already.
 */
async function archiveCurrent(ctx, { archiveDir, journal, inventory, purpose, beforeMove = null }) {
  const { layout, deps } = ctx;
  const entries = inventory.report.roots.flatMap((root) => root.entries.filter((entry) => entry.action === "archive"));
  const keptBefore = inventory.keep;
  const listed = inventory.archive;
  const live = liveBases(layout);
  const destination = archiveBases(archiveDir);

  const manifest = {
    schema: MANIFEST_SCHEMA,
    archiveId: path.basename(archiveDir),
    purpose,
    createdAt: deps.now().toISOString(),
    authorizationDigest: ctx.confirm ?? null,
    layout: inventory.report.layout,
    entries: entries.map(({ root, name, kind, reason, recreate, topMode }) => ({ root, name, kind, reason, recreate: recreate ?? null, topMode })),
    records: listed,
    kept: keptBefore,
    totals: summarise(listed),
    hashed: false,
  };
  await writeJson(path.join(archiveDir, MANIFEST), manifest);
  await journal.append("listed", { entries: entries.length, records: listed.length });
  await setState(archiveDir, { phase: "listed" }, deps.now);

  await freezeRecords(listed, live);
  await journal.append("frozen");
  await setState(archiveDir, { phase: "frozen" }, deps.now);

  const targets = entryPaths(layout, entries);
  await assertNoHandles(targets, deps, "After freezing");
  await comfyIdle(deps, "After freezing", ctx.comfyBaseline);

  const relisted = [];
  for (const entry of entries) relisted.push(...(await listEntry(under(live[entry.root], entry.name), `${entry.root}/${entry.name}`)));
  const drift = compareListings(listed, relisted);
  if (drift.length) throw new ResetRefusal(`The targets changed between the listing and the freeze: ${describeDiff(drift)}.`, { drift });

  const hashes = await hashRecords(listed, live, { concurrency: deps.hashConcurrency });
  const keptHashes = await hashRecords(keptBefore, live, { concurrency: deps.hashConcurrency });
  manifest.records = listed.map((record) => (record.type === "file" ? { ...record, sha256: hashes.get(record.path) } : record));
  manifest.kept = keptBefore.map((record) => (record.type === "file" ? { ...record, sha256: keptHashes.get(record.path) } : record));
  manifest.hashed = true;
  await writeJson(path.join(archiveDir, MANIFEST), manifest);
  const manifestSha = createHash("sha256").update(await fs.readFile(path.join(archiveDir, MANIFEST))).digest("hex");
  await fs.writeFile(path.join(archiveDir, MANIFEST_SUM), `${manifestSha}  ${MANIFEST}\n`, { mode: 0o600 });
  await journal.append("hashed", { files: hashes.size, manifestSha256: manifestSha });
  await setState(archiveDir, { phase: "hashed", manifestSha256: manifestSha }, deps.now);
  // The authorization is checked against the frozen, hashed bytes, before anything moves.
  if (beforeMove) await beforeMove(manifest);

  for (const id of ROOT_IDS) await fs.mkdir(destination[id], { recursive: true, mode: 0o700 });
  for (const entry of entries) {
    const from = under(live[entry.root], entry.name);
    const to = under(destination[entry.root], entry.name);
    await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
    await journal.append("move-intent", { root: entry.root, name: entry.name, from, to });
    const isDirectory = entry.kind === "directory" || entry.kind === "empty-directory";
    // Linux needs write permission on a directory to re-parent it (its `..`).
    if (isDirectory) await fs.chmod(from, entry.topMode | 0o200);
    await fs.rename(from, to);
    if (isDirectory) await fs.chmod(to, entry.topMode & ~0o222);
    await journal.append("moved", { root: entry.root, name: entry.name });
  }
  await setState(archiveDir, { phase: "moved" }, deps.now);

  await assertNoHandles([archiveDir, ...targets], deps, "After moving");
  await comfyIdle(deps, "After moving", ctx.comfyBaseline);

  const archived = [];
  for (const entry of entries) archived.push(...(await listEntry(under(destination[entry.root], entry.name), `${entry.root}/${entry.name}`)));
  const frozenExpected = listed.map((record) => ({ ...record, mode: frozenMode(record) }));
  const moved = compareListings(frozenExpected, archived, [...IDENTITY_FIELDS, "mode"]);
  if (moved.length) throw new ResetRefusal(`The archive differs from the frozen listing: ${describeDiff(moved)}.`, { moved });
  // Governance keeps its identity through the move: ctime and mode included, as the authority store checks them.
  const boundPaths = new Set(listed.filter((record) => record.bound).map((record) => record.path));
  const identity = compareListings(listed.filter((record) => record.bound), archived.filter((record) => boundPaths.has(record.path)), UNTOUCHED_FIELDS);
  if (identity.length) throw new ResetRefusal(`Governance lost its identity in the move: ${describeDiff(identity)}.`, { identity });

  const keptAfter = [];
  for (const top of new Set(keptBefore.map((record) => record.path.split("/").slice(0, 2).join("/")))) {
    const [rootId, name] = top.split("/");
    keptAfter.push(...(await listEntry(path.join(live[rootId], name), top)));
  }
  const touched = compareListings(keptBefore, keptAfter, UNTOUCHED_FIELDS);
  if (touched.length) throw new ResetRefusal(`A preserved entry changed during the reset: ${describeDiff(touched)}.`, { touched });
  await journal.append("proved", { records: archived.length, keptRecords: keptAfter.length });
  await setState(archiveDir, { phase: "proved" }, deps.now);
  return manifest;
}

/** Re-hash an archive against its manifest. Never writes. */
export async function verifyArchive(archiveDir, { hashConcurrency = 4 } = {}) {
  const manifestBytes = await fs.readFile(path.join(archiveDir, MANIFEST));
  const recorded = (await fs.readFile(path.join(archiveDir, MANIFEST_SUM), "utf8")).split(/\s+/)[0];
  const actual = createHash("sha256").update(manifestBytes).digest("hex");
  const problems = [];
  if (recorded !== actual) problems.push(`manifest.json hashes to ${actual}, ${MANIFEST_SUM} records ${recorded}`);
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  if (!manifest.hashed) problems.push("the manifest was never completed with hashes");
  const restored = await exists(path.join(archiveDir, RESTORED));
  if (restored) return { ok: problems.length === 0, restored: true, problems, manifest, files: 0, bytes: 0 };
  const bases = archiveBases(archiveDir);
  const listing = [];
  for (const entry of manifest.entries) {
    const absolute = under(bases[entry.root], entry.name);
    if (!(await exists(absolute))) {
      problems.push(`${entry.root}/${entry.name} is missing from the archive`);
      continue;
    }
    listing.push(...(await listEntry(absolute, `${entry.root}/${entry.name}`)));
  }
  const expected = manifest.records.map((record) => ({ ...record, mode: frozenMode(record) }));
  for (const difference of compareListings(expected, listing, ["type", "size", "mtimeNs", "target", "mode"])) {
    problems.push(difference.change === "changed" ? `${difference.path}: ${difference.field} ${difference.before} -> ${difference.after}` : `${difference.path}: ${difference.change}`);
  }
  const present = new Set(listing.map((record) => record.path));
  const files = manifest.records.filter((record) => record.type === "file" && present.has(record.path));
  const hashes = await hashRecords(files, bases, { concurrency: hashConcurrency });
  for (const record of files) {
    if (hashes.get(record.path) !== record.sha256) problems.push(`${record.path}: sha256 ${hashes.get(record.path)} != manifest ${record.sha256}`);
  }
  return { ok: problems.length === 0, restored: false, problems, manifest, files: files.length, bytes: files.reduce((n, record) => n + record.size, 0) };
}

async function sealArchive(archiveDir) {
  for (const id of ROOT_IDS) await fs.chmod(path.join(archiveDir, "roots", id), 0o500);
  await fs.chmod(path.join(archiveDir, "roots"), 0o500);
  for (const name of [MANIFEST, MANIFEST_SUM, INVENTORY]) await fs.chmod(path.join(archiveDir, name), 0o400);
  if (await exists(path.join(archiveDir, SERVICES))) {
    for (const name of await fs.readdir(path.join(archiveDir, SERVICES))) await fs.chmod(path.join(archiveDir, SERVICES, name), 0o400);
    await fs.chmod(path.join(archiveDir, SERVICES), 0o500);
  }
}

async function unsealArchive(archiveDir) {
  await fs.chmod(archiveDir, 0o700);
  await fs.chmod(path.join(archiveDir, "roots"), 0o700);
  for (const id of ROOT_IDS) await fs.chmod(path.join(archiveDir, "roots", id), 0o700);
}

/* ------------------------------------------------------------ rollback */

/**
 * Undo an apply (or the archive half of a restore) that did not reach the seal:
 * delete only what the run created, return every moved entry, and put every
 * recorded mode back. Driven by the journal, so it also finishes a run whose
 * process died.
 */
export async function rollbackArchive(layout, archiveDir, { now = () => new Date() } = {}) {
  const journal = new Journal(archiveDir, now);
  const lines = await journal.read();
  const live = liveBases(layout);
  const destination = archiveBases(archiveDir);
  const intents = lines.filter((line) => line.op === "move-intent");
  // Every entry goes back where the apply took it from; a workspace whose roots now resolve
  // elsewhere (a changed unit environment or .env.local) is refused before anything moves.
  for (const line of intents) {
    if (line.from && line.from !== under(live[line.root], line.name)) {
      throw new ResetRefusal(`The workspace layout changed since the apply: ${line.root}/${line.name} was taken from ${line.from}, but this layout puts it at ${under(live[line.root], line.name)}. Nothing was changed.`);
    }
  }
  await fs.chmod(archiveDir, 0o700).catch(() => undefined);
  for (const id of ROOT_IDS) await fs.chmod(path.join(archiveDir, "roots", id), 0o700).catch(() => undefined);

  /*
   * REMOVE ONLY WHAT IS STILL THIS RUN'S OWN (review of #95, 2026-11-07). A path is
   * removed only while it has the device and inode it was journalled with. A rollback
   * interrupted after an original came back (the original database is returned to the
   * very path the fresh one had) and then run again finds that original there, a
   * different inode, and leaves it. A journal from before identities were recorded is
   * honoured only while every moved entry is still in the archive, i.e. while no
   * original can be standing at a created path.
   */
  const created = lines.filter((line) => line.op === "created").reverse();
  const originalsBack = await (async () => {
    for (const line of intents) if (!(await exists(under(destination[line.root], line.name)))) return true;
    return false;
  })();
  const ownership = async (line) => {
    let stat;
    try {
      stat = await fs.lstat(line.path, { bigint: true });
    } catch (error) {
      if (error?.code === "ENOENT") return "absent";
      throw error;
    }
    if (line.ino === undefined) return originalsBack ? "unproven" : "ours";
    return String(stat.dev) === line.dev && String(stat.ino) === line.ino ? "ours" : "not-ours";
  };
  const removed = [];
  const kept = [];
  // A fresh database's -wal/-shm/-journal can appear after it was journalled; they belong to
  // that database, so they go only while that database itself is still the one in place.
  const dbLine = created.find((line) => line.path === layout.dbPath);
  const freshDbInPlace = dbLine ? (await ownership(dbLine)) === "ours" : false;
  const remove = async (target, reason) => {
    const stat = await fs.lstat(target);
    if (stat.isDirectory()) await fs.rmdir(target);
    else await fs.unlink(target);
    removed.push(target);
    await journal.append("removed-created", { path: target, reason });
  };
  if (freshDbInPlace) {
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      const sidecar = `${layout.dbPath}${suffix}`;
      if (created.some((line) => line.path === sidecar)) continue;
      if (await exists(sidecar)) await remove(sidecar, "sidecar of the fresh database");
    }
  }
  for (const line of created) {
    const state = await ownership(line);
    if (state === "absent") continue;
    if (state === "ours") await remove(line.path, "created by this run");
    else kept.push(`${line.path} (${state === "not-ours" ? "not the file this run created" : "cannot be proven to be this run's"})`);
  }

  const manifestFile = path.join(archiveDir, MANIFEST);
  const manifest = (await exists(manifestFile)) ? await readJson(manifestFile) : null;

  /*
   * A PATH JOURNALLED ONLY AS AN INTENT (#98 item 4): the run died after creating it and
   * before recording its inode. Without the intent, the return below stopped on "exists
   * again" and the path had to be cleared by hand. It is removed only while it can be
   * nothing but this run's: an EMPTY directory, or the fresh database or one of its
   * sidecars while no original database stands at its path, and in both cases only when
   * its inode is none the manifest recorded (an archived original that came back).
   * Anything else is left and reported, and the return stops on it.
   */
  const createdPaths = new Set(lines.filter((line) => line.op === "created").map((line) => line.path));
  const intentsOnly = lines.filter((line) => line.op === "create-intent" && !createdPaths.has(line.path)).reverse();
  if (intentsOnly.length) {
    const recordedInodes = new Set((manifest ? [...manifest.records, ...(manifest.kept ?? [])] : []).map((record) => `${record.dev}:${record.ino}`));
    const databaseGroup = new Set(["", "-wal", "-shm", "-journal"].map((suffix) => `${layout.dbPath}${suffix}`));
    const databaseNow = await identityAt(layout.dbPath);
    const originalDatabaseBack = databaseNow !== null && recordedInodes.has(databaseNow);
    for (const line of intentsOnly) {
      let stat;
      try {
        stat = await fs.lstat(line.path, { bigint: true });
      } catch (error) {
        if (error?.code === "ENOENT") continue;
        throw error;
      }
      let left = null;
      if (line.kind === "directory") {
        if (!stat.isDirectory()) left = "not a directory";
        else if ((await fs.readdir(line.path)).length) left = "the directory is not empty";
      } else if (line.kind === "database") {
        if (!databaseGroup.has(line.path)) left = "not the database or one of its sidecars";
        else if (!stat.isFile()) left = "not a regular file";
        else if (!manifest) left = "no manifest tells an archived original from it";
        else if (recordedInodes.has(`${stat.dev}:${stat.ino}`)) left = "an archived original stands there";
        else if (originalDatabaseBack) left = "the original database is back at its path, so this belongs to it";
      } else {
        left = `an intent of unknown kind ${line.kind}`;
      }
      if (left) kept.push(`${line.path} (journalled only as an intent; left because ${left})`);
      else await remove(line.path, "created by this run (journalled as an intent; the run died before recording its inode)");
    }
  }

  const returned = [];
  for (const line of intents.reverse()) {
    const inArchive = under(destination[line.root], line.name);
    const original = line.from ?? under(live[line.root], line.name);
    if (!(await exists(inArchive))) continue; // the rename never happened, or it already came back
    if (await exists(original)) throw new ResetRefusal(`Cannot return ${line.root}/${line.name}: ${original} exists again.`);
    const top = manifest?.records.find((record) => record.path === `${line.root}/${line.name}`);
    if (top?.type === "directory") await fs.chmod(inArchive, top.mode | 0o200);
    await fs.rename(inArchive, original);
    returned.push(`${line.root}/${line.name}`);
  }
  const missing = manifest ? await restoreModes(manifest.records, live) : [];
  await journal.append("rolled-back", { returned: returned.length, removed: removed.length, kept: kept.length, missingModes: missing.length });
  await setState(archiveDir, { phase: "rolled-back" }, now);
  return { returned, removed, kept, missing };
}

/* --------------------------------------------------------------- apply */

function defaultDeps(deps) {
  return {
    now: () => new Date(),
    log: () => undefined,
    hashConcurrency: 4,
    procRoot: "/proc",
    comfy: null,
    ...deps,
  };
}

/** Restart after a refusal; a failed restart is reported beside the cause, never instead of it. */
async function restartAfterFailure(deps, captured) {
  try {
    await deps.services.start(captured, { configuration: "captured" });
    return { started: true };
  } catch (error) {
    deps.log(`services did not restart: ${error.message}`);
    return { started: false, error: error.message };
  }
}

async function gate(ctx, stage) {
  const { layout, deps } = ctx;
  await deps.services.preflight?.();
  const comfy = await comfyIdle(deps, stage);
  assertNoActiveWork(layout, stage);
  return comfy;
}

async function createArchiveDir(layout, deps, digest, purpose) {
  await fs.mkdir(layout.archiveBase, { recursive: true, mode: 0o700 });
  const stem = `ws-${stampOf(deps.now())}-${purpose === "reset" ? "" : `${purpose}-`}${digest.slice(0, 8)}`;
  for (let attempt = 1; ; attempt += 1) {
    const archiveDir = path.join(layout.archiveBase, attempt === 1 ? stem : `${stem}-${attempt}`);
    try {
      await fs.mkdir(archiveDir, { mode: 0o700 });
      return archiveDir;
    } catch (error) {
      if (error?.code !== "EEXIST" || attempt >= 100) throw error;
    }
  }
}

async function stopServices(ctx, archiveDir, journal) {
  const { deps } = ctx;
  const captured = await deps.services.stop();
  await fs.mkdir(path.join(archiveDir, SERVICES), { mode: 0o700, recursive: true });
  await writeJson(path.join(archiveDir, SERVICES, "captured.json"), captured ?? {});
  await journal.append("services-stopped", { services: Object.keys(captured ?? {}) });
  await deps.services.assertStopped(captured);
  return captured;
}

/** The database's bound content and the bytes it was read from, taken after the stop and before the listing. */
async function databaseAtFence(layout) {
  const fingerprint = databaseFingerprint(layout.dbPath, { keyColumns: ROW_SET_TABLES });
  const files = {};
  for (const suffix of ["", "-wal"]) {
    const file = `${layout.dbPath}${suffix}`;
    if (await exists(file)) files[`data/${path.basename(layout.dbPath)}${suffix}`] = await hashFile(file);
  }
  return { fingerprint, files };
}

/**
 * Archive the workspace and leave a fresh one. `confirm` is the authorization
 * digest of an inventory the owner approved; `approved` is that inventory's
 * manifest (lib: authorization.mjs), which lets a stale approval refuse before
 * anything stops and names what changed.
 */
export async function applyReset({ layout, confirm, approved = null, deps: rawDeps }) {
  const deps = defaultDeps(rawDeps);
  const ctx = { layout, deps, comfyBaseline: null, confirm };
  if (typeof confirm !== "string" || !/^[0-9a-f]{64}$/.test(confirm)) throw new ResetRefusal("--confirm must be the 64-character authorization digest of an approved inventory.");
  await refuseWhileUnfinished(layout, "Resetting");
  const first = await takeInventory(layout, { procRoot: deps.procRoot });
  if (first.report.refusals.length) throw new ResetRefusal("The inventory has refusals; nothing was changed.", { refusals: first.report.refusals });
  if (first.report.generation?.pristine) {
    throw new ResetRefusal(`Already fresh: this workspace is the untouched generation reset into ${first.report.generation.archiveId}. Nothing was changed.`);
  }
  // The schema the digest was computed in: the approval's own, or (with no manifest) each known one, newest first.
  const schemas = approved ? [approved.body?.schema] : AUTHORIZATION_SCHEMAS;
  if (approved) {
    if (authorizationDigest(approved.body) !== confirm) throw new ResetRefusal("The approved manifest does not hash to --confirm; it is not the inventory that was authorized. Nothing was changed.");
    if (!AUTHORIZATION_SCHEMAS.includes(approved.body?.schema)) throw new ResetRefusal(`The approved manifest uses authorization schema ${approved.body?.schema}, which this tool does not know. Nothing was changed.`);
    const diff = precheckAuthorization(layout, first, approved);
    if (!diff.same) {
      const hint = first.report.generation ? ` This workspace was reset into ${first.report.generation.archiveId} since; take a new inventory.` : "";
      throw new ResetRefusal(`The workspace no longer matches the authorized inventory: ${describeAuthorizationDiff(diff)}. Nothing was changed.${hint}`, { diff });
    }
  }

  ctx.comfyBaseline = await gate(ctx, "Before stopping");
  const archiveDir = await createArchiveDir(layout, deps, confirm, "reset");
  const journal = new Journal(archiveDir, deps.now);
  await writeJson(path.join(archiveDir, INVENTORY), first.report);
  const owner = await processIdentity(deps.procRoot, process.pid);
  await setState(archiveDir, { schema: MANIFEST_SCHEMA, archiveId: path.basename(archiveDir), purpose: "reset", phase: "created", createdAt: deps.now().toISOString(), authorizationDigest: confirm, appRoot: layout.appRoot, owner }, deps.now);
  deps.log(`archive ${archiveDir}`);

  let captured = null;
  let stopped = false;
  try {
    stopped = true; // a stop that fails half way still has to be undone
    captured = await stopServices(ctx, archiveDir, journal);
    assertNoActiveWork(layout, "After stopping");
    const fenceDb = await databaseAtFence(layout);
    const inventory = await takeInventory(layout, { procRoot: deps.procRoot });
    if (inventory.report.refusals.length) throw new ResetRefusal("The inventory gained refusals while stopping.", { refusals: inventory.report.refusals });

    const authorize = async (manifest) => {
      for (const [rel, sha] of Object.entries(fenceDb.files)) {
        const record = manifest.records.find((candidate) => candidate.path === rel);
        if ((record?.sha256 ?? null) !== sha) throw new ResetRefusal(`The database changed between its content check and the freeze (${rel}).`);
      }
      const bodyIn = (schema) => authorizationBody({ layout, records: [...manifest.records, ...manifest.kept], keepNames: inventory.keepNames, database: fenceDb.fingerprint, schema });
      const schema = schemas.find((candidate) => authorizationDigest(bodyIn(candidate)) === confirm);
      if (!schema) {
        const body = bodyIn(schemas[0]);
        const digest = authorizationDigest(body);
        const diff = approved ? diffAuthorization(approved.body, body) : null;
        await writeJson(path.join(archiveDir, "authorization-mismatch.json"), { expected: confirm, actual: digest, schema: schemas[0], diff });
        throw new ResetRefusal(`The frozen workspace does not match the authorized inventory${diff ? `: ${describeAuthorizationDiff(diff)}` : ` (digest ${digest})`}. Nothing was archived.`, { diff, digest });
      }
      await journal.append("authorized", { digest: confirm, schema });
    };
    const manifest = await archiveCurrent(ctx, { archiveDir, journal, inventory, purpose: "reset", beforeMove: authorize });
    deps.log(`archived ${manifest.entries.length} entries, ${manifest.totals.files} files, ${manifest.totals.bytes} bytes`);

    await createFresh(ctx, { archiveDir, journal, manifest });
    const verification = await verifyArchive(archiveDir, { hashConcurrency: deps.hashConcurrency });
    if (!verification.ok) throw new ResetRefusal(`The archive failed verification: ${verification.problems.slice(0, 5).join("; ")}`, { problems: verification.problems });
    await journal.append("verified", { files: verification.files, bytes: verification.bytes });
    await setState(archiveDir, { phase: "sealed", sealedAt: deps.now().toISOString() }, deps.now);
    await sealArchive(archiveDir);
  } catch (error) {
    deps.log(`failed: ${error.message}; rolling back`);
    const rollback = await rollbackArchive(layout, archiveDir, { now: deps.now });
    const restart = stopped ? await restartAfterFailure(deps, captured) : null;
    throw Object.assign(error, { rollback, archiveDir, restart });
  }

  let started = null;
  try {
    // The native service comes back as a new install configures it, not with the research settings it had.
    started = await deps.services.start(captured, { configuration: "factory" });
    await journal.append("services-started", { configuration: "factory" });
  } catch (error) {
    throw new ResetRefusal(`The reset completed and the archive is sealed, but the services did not start: ${error.message}`, { archiveDir, servicesFailed: true });
  } finally {
    await fs.chmod(archiveDir, 0o500).catch(() => undefined);
  }
  const after = await takeInventory(layout, { procRoot: deps.procRoot });
  return { archiveDir, archiveId: path.basename(archiveDir), started, inventory: after.report };
}

async function createFresh(ctx, { archiveDir, journal, manifest }) {
  const { layout, deps } = ctx;
  const live = liveBases(layout);
  // Each created path is journalled with its device and inode, so a rollback removes it only
  // while it is still the thing this run created (rollbackArchive). The intent goes first
  // (#98 item 4): a run that dies between creating a path and recording it leaves an intent
  // the rollback can act on, instead of a path it has to stop at.
  const created = async (target) => {
    const stat = await fs.lstat(target, { bigint: true });
    return journal.append("created", { path: target, dev: String(stat.dev), ino: String(stat.ino) });
  };

  // ComfyUI's own fixture directories, empty, with the mode each had before.
  for (const entry of manifest.entries.filter((candidate) => candidate.recreate === "directory")) {
    const target = under(live[entry.root], entry.name);
    await journal.append("create-intent", { path: target, kind: "directory" });
    await fs.mkdir(target, { mode: entry.topMode });
    await fs.chmod(target, entry.topMode);
    await created(target);
  }

  // The database, as the installer makes it (`npm run db:init`). Nothing else:
  // every store reads a missing file as empty and the styles seed themselves.
  const before = await Promise.all(["", "-wal", "-shm", "-journal"].map(async (suffix) => [suffix, await exists(`${layout.dbPath}${suffix}`)]));
  if (before.some(([, present]) => present)) throw new ResetRefusal(`${layout.dbPath} still exists after the archive move.`);
  for (const suffix of ["", "-wal", "-shm", "-journal"]) await journal.append("create-intent", { path: `${layout.dbPath}${suffix}`, kind: "database" });
  try {
    await deps.initDatabase(layout.dbPath);
  } finally {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      if (await exists(`${layout.dbPath}${suffix}`)) await created(`${layout.dbPath}${suffix}`);
    }
  }
  const database = inspectDatabase(layout.dbPath);
  if (database.integrity !== "ok") throw new ResetRefusal(`The fresh database failed integrity_check: ${database.integrity}`);
  if (database.nonEmpty.length) {
    throw new ResetRefusal(`The fresh database is not empty: ${database.nonEmpty.map((table) => `${table.table}=${table.rows}`).join(", ")}`);
  }
  if (database.tables === 0) throw new ResetRefusal("The fresh database has no tables; the migration did not run.");

  const check = await takeInventory(layout, { procRoot: deps.procRoot });
  const reasons = await freshnessReasons(layout, check.report.roots, check.database);
  if (reasons.length) throw new ResetRefusal(`The fresh workspace is not factory-fresh: ${reasons.join("; ")}`);
  await journal.append("fresh", { databaseTables: database.tables });
  await setState(archiveDir, { phase: "fresh" }, deps.now);
}

/* ------------------------------------------------------------- restore */

/** The phases an archive stays in once its operation finished (`complete` is an early name for `sealed`). */
const FINISHED_PHASES = new Set(["sealed", "restored", "rolled-back", "complete"]);

const entryKey = (entry) => `${entry.root}/${entry.name}`;
const isDirectoryEntry = (entry) => entry.kind === "directory" || entry.kind === "empty-directory";

function restoreTarget(layout, archiveId, confirm) {
  if (confirm !== `RESTORE-${archiveId}`) throw new ResetRefusal(`Pass --confirm RESTORE-${archiveId}.`);
  if (!/^ws-[A-Za-z0-9-]+$/.test(archiveId)) throw new ResetRefusal(`Not an archive id: ${archiveId}`);
  return path.join(layout.archiveBase, archiveId);
}

/** An archive's manifest, bound by its recorded sum. Never writes. */
async function readSealedManifest(archiveDir) {
  const bytes = await fs.readFile(path.join(archiveDir, MANIFEST));
  const recorded = (await fs.readFile(path.join(archiveDir, MANIFEST_SUM), "utf8")).split(/\s+/)[0];
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (recorded !== actual) throw new ResetRefusal(`${path.basename(archiveDir)}: manifest.json hashes to ${actual}, ${MANIFEST_SUM} records ${recorded}. Nothing was changed.`);
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (!manifest.hashed) throw new ResetRefusal(`${path.basename(archiveDir)}: the manifest was never completed with hashes. Nothing was changed.`);
  return manifest;
}

/** Every base the archive recorded must be where this layout puts it, or entries would go back to the wrong place. */
function assertRecordedLayout(manifest, layout, archiveId) {
  if (manifest.layout.appRoot !== layout.appRoot) throw new ResetRefusal(`Archive ${archiveId} belongs to ${manifest.layout.appRoot}, not ${layout.appRoot}.`);
  const recordedLayout = manifest.layout;
  const differs = ["dataDir", "dbPath", "forensicsRoot", "comfyInput", "comfyOutput", "comfyModels", "trainersDir"]
    .filter((key) => recordedLayout[key] !== undefined && recordedLayout[key] !== layout[key])
    .concat((recordedLayout.roots ?? []).filter((root) => liveBases(layout)[root.id] !== root.path).map((root) => `roots.${root.id}`));
  if (differs.length) throw new ResetRefusal(`Archive ${archiveId} was taken from a different workspace layout (${differs.join(", ")}); nothing was changed.`);
}

function recordsOf(manifest, entry) {
  const key = entryKey(entry);
  return manifest.records.filter((record) => record.path === key || record.path.startsWith(`${key}/`));
}

/**
 * The journal lines of one restore attempt and every resume of it: from the first line that
 * opened it on, its "restore-intent", or the first "resume-intent" of a restore killed before it
 * wrote that line (none for a journal older than both). Without the second, a resume of such a
 * restore saw neither the returns nor the replaced fixtures of the resumes before it.
 */
function attemptLines(lines, preRestoreArchiveId) {
  const start = lines.findIndex((line) => (line.op === "restore-intent" || line.op === "resume-intent") && line.preRestoreArchiveId === preRestoreArchiveId);
  return start < 0 ? [] : lines.slice(start);
}

/**
 * Where each entry of an archive is now, found by the device and inode its manifest
 * recorded for it (a rename keeps both): still in the archive, back in the workspace,
 * both at once (a hard link) or neither. A path holding anything else is never taken
 * for the entry. It is reported as an occupant, and the one occupant a restore replaces
 * is the empty ComfyUI fixture an apply recreated.
 */
async function locateEntries(layout, archiveDir, manifest) {
  const live = liveBases(layout);
  const source = archiveBases(archiveDir);
  const tops = new Map(manifest.records.map((record) => [record.path, record]));
  const located = [];
  for (const entry of manifest.entries) {
    const top = tops.get(entryKey(entry)) ?? null;
    const from = under(source[entry.root], entry.name);
    const to = under(live[entry.root], entry.name);
    const inArchive = await identityAt(from);
    const inWorkspace = await identityAt(to);
    const identity = top ? `${top.dev}:${top.ino}` : null;
    let where = "missing";
    if (!identity) where = "unrecorded";
    else if (inArchive === identity && inWorkspace === identity) where = "both";
    else if (inWorkspace === identity) where = "workspace";
    else if (inArchive === identity) where = "archive";
    let occupant = null;
    if (where === "archive" && inWorkspace !== null) occupant = entry.recreate === "directory" && (await isEmptyDirectory(to)) ? "empty-fixture" : "other";
    if (where === "workspace" && inArchive !== null) occupant = "other";
    located.push({ entry, top, from, to, where, occupant });
  }
  return located;
}

/** Entries that cannot be moved where a restore, or its undoing, needs them. */
function blockedEntries(located) {
  return located.filter((item) => !["archive", "workspace"].includes(item.where) || item.occupant === "other");
}

function describeLocated(items) {
  return items.slice(0, 5).map(({ entry, from, to, where }) => {
    if (where === "missing") return `${entryKey(entry)} is neither in the archive nor back in the workspace`;
    if (where === "both") return `${entryKey(entry)} is in the archive and in the workspace at once (a hard link)`;
    if (where === "unrecorded") return `${entryKey(entry)} has no record in the manifest`;
    return `${where === "archive" ? to : from} holds something other than ${entryKey(entry)}`;
  }).join("; ");
}

/** Move every entry still in the archive into the workspace, journalled before and after each rename. */
async function returnEntries(located, journal) {
  for (const { entry, from, to, where, occupant } of located) {
    if (where !== "archive") continue;
    if (occupant === "empty-fixture") {
      // The empty fixture the apply recreated (ComfyUI's input/3d) gives way to its archived original.
      // Journalled first, so a process killed between the two still has the line an undoing reads
      // to make the fixture again; that undoing makes it only where nothing stands.
      await journal.append("fixture-replaced", { root: entry.root, name: entry.name });
      await fs.rmdir(to);
    }
    if (await exists(to)) throw new ResetRefusal(`Cannot restore ${entryKey(entry)}: ${to} exists.`);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await journal.append("return-intent", { root: entry.root, name: entry.name });
    if (isDirectoryEntry(entry)) await fs.chmod(from, entry.topMode | 0o200);
    await fs.rename(from, to);
    await journal.append("returned", { root: entry.root, name: entry.name });
  }
}

/** The returned workspace proved against the manifest (modes, listing, governance identity, every hash), then recorded as restored. */
async function completeRestore({ layout, target, manifest, journal, deps, preRestoreArchiveId }) {
  const live = liveBases(layout);
  const missing = await restoreModes(manifest.records, live);
  if (missing.length) throw new ResetRefusal(`Restored entries are missing paths: ${missing.slice(0, 5).join(", ")}`);

  const restored = [];
  for (const entry of manifest.entries) restored.push(...(await listEntry(under(live[entry.root], entry.name), entryKey(entry))));
  const differences = compareListings(manifest.records, restored, [...IDENTITY_FIELDS, "mode"]);
  if (differences.length) throw new ResetRefusal(`The restored workspace differs from the manifest: ${describeDiff(differences)}.`);
  const boundPaths = new Set(manifest.records.filter((record) => record.bound).map((record) => record.path));
  const identity = compareListings(manifest.records.filter((record) => record.bound), restored.filter((record) => boundPaths.has(record.path)), UNTOUCHED_FIELDS);
  if (identity.length) throw new ResetRefusal(`Restored governance lost its identity: ${describeDiff(identity)}.`, { identity });
  const hashes = await hashRecords(restored, live, { concurrency: deps.hashConcurrency });
  const wrong = manifest.records.filter((record) => record.type === "file" && hashes.get(record.path) !== record.sha256);
  if (wrong.length) throw new ResetRefusal(`Restored files do not match their recorded hashes: ${wrong.slice(0, 5).map((record) => record.path).join(", ")}`);

  await writeJson(path.join(target, RESTORED), {
    restoredAt: deps.now().toISOString(),
    preRestoreArchiveId,
    files: hashes.size,
  });
  await journal.append("restored", { preRestoreArchiveId });
  await setState(target, { phase: "restored", restoredAt: deps.now().toISOString(), preRestoreArchiveId }, deps.now);
  return hashes.size;
}

/**
 * Undo a restore that cannot finish. Every entry it returned goes back into the archive,
 * found by its recorded inode (a path holding anything else is never taken), and is frozen
 * as the archive holds it; the empty fixtures it replaced come back; the archive is sealed
 * again. Then the workspace the restore replaced comes back from its pre-restore archive and
 * the services restart as they ran before the restore.
 *
 * Every step can be interrupted. While the pre-restore archive is still `sealed`, a
 * `restore --resume` finds the restore again (and ends here again if it cannot finish).
 * Once it is `reversing`, `rollback --archive <pre-restore id>` finishes the undoing.
 */
async function reverseRestore({ layout, target, preDir, manifest, deps, captured, touchedTarget }) {
  const preRestoreArchiveId = path.basename(preDir);
  const reversed = [];
  if (touchedTarget) {
    const journal = new Journal(target, deps.now);
    await unsealArchive(target);
    await journal.append("reverse-intent", { preRestoreArchiveId });
    const located = await locateEntries(layout, target, manifest);
    const stuck = located.filter((item) => item.where === "workspace" && item.occupant === "other");
    if (stuck.length) throw new ResetRefusal(`Cannot put the restored entries back into ${path.basename(target)}: ${describeLocated(stuck)}.`);
    for (const item of [...located].reverse()) {
      if (item.where !== "workspace") continue;
      if (isDirectoryEntry(item.entry)) await fs.chmod(item.to, item.entry.topMode | 0o200);
      await fs.mkdir(path.dirname(item.from), { recursive: true, mode: 0o700 });
      await fs.rename(item.to, item.from);
      reversed.push(item.entry);
      await journal.append("reversed", { root: item.entry.root, name: item.entry.name });
    }
    const source = archiveBases(target);
    for (const entry of reversed) await freezeRecords(recordsOf(manifest, entry), source);
    // #98 item 5: freezeRecords leaves alone a record whose RECORDED mode has no write bit, but a
    // directory is made writable to be re-parented. Its top goes back to the frozen mode here,
    // explicitly, or the archive then fails verify on that top's mode.
    for (const { entry, top, from } of located) {
      if (!isDirectoryEntry(entry) || !top) continue;
      const stat = await fs.lstat(from).catch(() => null);
      if (stat && (stat.mode & 0o7777) !== frozenMode(top)) await fs.chmod(from, frozenMode(top));
    }
    // The empty fixtures this restore removed come back as the apply left them.
    const live = liveBases(layout);
    for (const line of attemptLines(await journal.read(), preRestoreArchiveId).filter((candidate) => candidate.op === "fixture-replaced")) {
      const entry = manifest.entries.find((candidate) => candidate.root === line.root && candidate.name === line.name);
      const at = entry ? under(live[entry.root], entry.name) : null;
      if (at && !(await exists(at))) {
        await fs.mkdir(at, { mode: entry.topMode });
        await fs.chmod(at, entry.topMode);
      }
    }
    await journal.append("reverse-returned", { preRestoreArchiveId, entries: reversed.length });
    await sealArchive(target);
    await fs.chmod(target, 0o500);
  }
  // The replaced workspace comes back from its pre-restore archive, recorded first as being undone.
  await fs.chmod(preDir, 0o700).catch(() => undefined);
  const preState = await readJson(path.join(preDir, STATE)).catch(() => ({}));
  if (preState.phase === "sealed") await unsealArchive(preDir);
  await setState(preDir, { phase: "reversing" }, deps.now);
  const rollback = await rollbackArchive(layout, preDir, { now: deps.now });
  const restart = await restartAfterFailure(deps, captured);
  return { reversed: reversed.map(entryKey), rollback, restart };
}

/** The cause, with what undoing it did; an undoing that fails is reported beside the cause, never instead of it. */
async function undoAfter(error, reversal) {
  try {
    return Object.assign(error, await reverseRestore(reversal), { preRestoreArchiveDir: reversal.preDir });
  } catch (undoError) {
    reversal.deps.log(`undoing the restore failed: ${undoError.message}`);
    return Object.assign(error, { undoFailed: undoError.message, preRestoreArchiveDir: reversal.preDir });
  }
}

/**
 * What a restored workspace restarts with (#98 item 2). WHETHER each service runs follows
 * `current`, the capture taken just before the restore stopped it: a service that was down
 * stays down and one that ran comes back. HOW it runs follows `archived`, the capture
 * recorded when the restored workspace was archived (the native service's launch values
 * and unit), so the workspace runs as it did. A service the archive recorded as stopped
 * has no recorded configuration, so it runs as it did before the restore.
 */
export function restartCapture(current, archived) {
  if (!current || typeof current !== "object") return current;
  const isService = (value) => Boolean(value) && typeof value === "object" && "wasActive" in value;
  const plan = {};
  for (const [key, now] of Object.entries(current)) {
    if (!isService(now)) {
      plan[key] = now;
      continue;
    }
    const recorded = archived?.[key];
    const fromArchive = Boolean(now.wasActive && isService(recorded) && recorded.wasActive);
    plan[key] = {
      ...(fromArchive ? recorded : now),
      ...(now.unit === undefined ? {} : { unit: now.unit }),
      wasActive: now.wasActive,
      mainPid: now.mainPid ?? null,
      configuredFrom: fromArchive ? "archive" : "pre-restore",
    };
  }
  return plan;
}

/** A capture without its process ids: a later check that services are stopped must not trip over a recycled pid. */
function withoutPids(captured) {
  if (!captured || typeof captured !== "object") return captured;
  return Object.fromEntries(Object.entries(captured).map(([key, value]) => [key, value && typeof value === "object" && "mainPid" in value ? { ...value, mainPid: null } : value]));
}

/** Start the services after a finished restore, by restartCapture's rule. */
async function startRestored({ deps, captured, target, preDir }) {
  const journal = new Journal(preDir, deps.now);
  try {
    const archived = await readJson(path.join(target, SERVICES, "captured.json")).catch(() => null);
    const started = await deps.services.start(restartCapture(captured, archived), { configuration: "captured" });
    await journal.append("services-started", { configuration: archived ? "archived" : "captured", activity: "pre-restore" });
    return started;
  } catch (error) {
    throw new ResetRefusal(`The restore completed, but the services did not start: ${error.message}`, { servicesFailed: true, started: error.started ?? null });
  } finally {
    await fs.chmod(preDir, 0o500).catch(() => undefined);
  }
}

/**
 * Put an archived workspace back. The workspace it replaces is archived first
 * (purpose "pre-restore"), by the same steps as an apply, so a restore never
 * discards anything either. A restore whose process dies after that archive is
 * sealed is finished, or undone, by `resumeRestore`.
 */
export async function restoreArchive({ layout, archiveId, confirm, deps: rawDeps }) {
  const deps = defaultDeps(rawDeps);
  const ctx = { layout, deps, comfyBaseline: null };
  const target = restoreTarget(layout, archiveId, confirm);
  const state = await readJson(path.join(target, STATE));
  if (state.phase !== "sealed" && state.phase !== "complete") throw new ResetRefusal(`Archive ${archiveId} is in phase ${state.phase}; only a sealed archive can be restored.`);
  // An unfinished operation is finished first: a second restore over it would archive a
  // half-moved workspace and capture the services the interrupted one had stopped.
  await refuseWhileUnfinished(layout, `Restoring ${archiveId}`);
  const verification = await verifyArchive(target, { hashConcurrency: deps.hashConcurrency });
  if (verification.restored) throw new ResetRefusal(`Archive ${archiveId} was already restored.`);
  if (!verification.ok) throw new ResetRefusal(`Archive ${archiveId} failed verification: ${verification.problems.slice(0, 5).join("; ")}`, { problems: verification.problems });
  const manifest = verification.manifest;
  assertRecordedLayout(manifest, layout, archiveId);

  const current = await takeInventory(layout, { procRoot: deps.procRoot });
  if (current.report.refusals.length) throw new ResetRefusal("The current workspace has inventory refusals; nothing was changed.", { refusals: current.report.refusals });
  ctx.comfyBaseline = await gate(ctx, "Before stopping");

  const preDir = await createArchiveDir(layout, deps, randomBytes(8).toString("hex"), "pre-restore");
  const preRestoreArchiveId = path.basename(preDir);
  const preJournal = new Journal(preDir, deps.now);
  await writeJson(path.join(preDir, INVENTORY), current.report);
  const owner = await processIdentity(deps.procRoot, process.pid);
  await setState(preDir, { schema: MANIFEST_SCHEMA, archiveId: preRestoreArchiveId, purpose: "pre-restore", restoring: archiveId, phase: "created", createdAt: deps.now().toISOString(), appRoot: layout.appRoot, owner }, deps.now);

  let captured = null;
  let touchedTarget = false;
  const targetJournal = new Journal(target, deps.now);
  try {
    captured = await stopServices(ctx, preDir, preJournal);
    assertNoActiveWork(layout, "After stopping");
    const inventory = await takeInventory(layout, { procRoot: deps.procRoot });
    if (entrySignature(inventory.report, layout) !== entrySignature(current.report, layout)) throw new ResetRefusal("The workspace changed while the services stopped.");
    await archiveCurrent(ctx, { archiveDir: preDir, journal: preJournal, inventory, purpose: "pre-restore" });
    const verificationPre = await verifyArchive(preDir, { hashConcurrency: deps.hashConcurrency });
    if (!verificationPre.ok) throw new ResetRefusal(`The pre-restore archive failed verification: ${verificationPre.problems.slice(0, 5).join("; ")}`);
    await setState(preDir, { phase: "sealed", sealedAt: deps.now().toISOString() }, deps.now);
    await sealArchive(preDir);

    // Return the archived entries. A process that dies from here leaves an interrupted
    // restore, which `restore --resume` finishes (resumeRestore).
    touchedTarget = true;
    await unsealArchive(target);
    await targetJournal.append("restore-intent", { preRestoreArchiveId });
    const located = await locateEntries(layout, target, manifest);
    const blocked = located.filter((item) => item.where !== "archive" || item.occupant === "other");
    if (blocked.length) throw new ResetRefusal(`Cannot restore ${archiveId}: ${describeLocated(blocked)}.`);
    await returnEntries(located, targetJournal);
    await completeRestore({ layout, target, manifest, journal: targetJournal, deps, preRestoreArchiveId });
  } catch (error) {
    deps.log(`restore failed: ${error.message}; reversing`);
    throw await undoAfter(error, { layout, target, preDir, manifest, deps, captured, touchedTarget });
  } finally {
    await sealArchive(target).catch(() => undefined);
    await fs.chmod(target, 0o500).catch(() => undefined);
  }

  const started = await startRestored({ deps, captured, target, preDir });
  return { restored: archiveId, preRestoreArchiveId, started, files: manifest.totals.files, bytes: manifest.totals.bytes };
}

/**
 * Finish a restore whose process died after its pre-restore archive was sealed (#98 item 1):
 * `restore --resume --archive <id> --confirm RESTORE-<id>`.
 *
 * Before anything moves it proves the state is the one that restore left, and any
 * difference refuses with nothing changed:
 *   - the workspace the restore replaced is whole in its sealed pre-restore archive;
 *   - Studio and the native service are still stopped, and ComfyUI is idle;
 *   - every entry of <id> is found by its recorded inode, either still in the archive or
 *     already back in the workspace (never both, never neither), and nothing else stands
 *     where one has to go;
 *   - the workspace holds nothing archivable besides the entries already back.
 * Then it returns the entries still in the archive and runs the restore's own proof (modes,
 * listing, governance identity, every hash). If that proof fails, the restore is undone
 * exactly as a failing restore undoes itself. The database is never opened, so an archived
 * original comes back byte for byte, and nothing is deleted but the empty ComfyUI fixture
 * the reset recreated, which the restore replaces by design.
 */
export async function resumeRestore({ layout, archiveId, confirm, deps: rawDeps }) {
  const deps = defaultDeps(rawDeps);
  const target = restoreTarget(layout, archiveId, confirm);
  const state = await readJson(path.join(target, STATE));
  if (state.phase === "restored") throw new ResetRefusal(`Archive ${archiveId} is already restored; there is nothing to resume. If its services did not start, run start-services --archive ${archiveId}.`);
  if (state.phase !== "sealed" && state.phase !== "complete") throw new ResetRefusal(`Archive ${archiveId} is in phase ${state.phase}; only a sealed archive has a restore to resume.`);
  const open = (await unfinishedOperations(layout)).filter((operation) => operation.target === archiveId || operation.restoring === archiveId);
  const interrupted = open.filter((operation) => operation.kind === "restore");
  if (!interrupted.length) {
    const early = open[0];
    if (early?.phase === "reversing") throw new ResetRefusal(`The restore of ${archiveId} was being undone when it stopped: its entries are back in ${archiveId}, and the workspace it replaced is coming back from ${early.archiveId}. Finish undoing it with: ${early.next}`);
    if (early) throw new ResetRefusal(`The restore of ${archiveId} stopped before its pre-restore archive ${early.archiveId} was sealed, so ${archiveId} was never touched. Undo it with: ${early.next}`);
    throw new ResetRefusal(`Archive ${archiveId} has no interrupted restore to resume.`);
  }
  if (interrupted.length > 1) throw new ResetRefusal(`Archive ${archiveId} has ${interrupted.length} interrupted restores (${interrupted.map((operation) => operation.archiveId).join(", ")}); this needs a person. Nothing was changed.`);
  const preRestoreArchiveId = interrupted[0].archiveId;
  const preDir = path.join(layout.archiveBase, preRestoreArchiveId);
  await refuseWhileOwnerRuns(await readJson(path.join(preDir, STATE)), archiveId, deps.procRoot, `Resuming the restore of ${archiveId}`);
  const manifest = await readSealedManifest(target);
  assertRecordedLayout(manifest, layout, archiveId);
  const captured = await readJson(path.join(preDir, SERVICES, "captured.json"));
  await deps.services.assertStopped(withoutPids(captured));
  await comfyIdle(deps, "Before resuming");

  const pre = await verifyArchive(preDir, { hashConcurrency: deps.hashConcurrency });
  if (!pre.ok || pre.restored) {
    throw new ResetRefusal(`The pre-restore archive ${preRestoreArchiveId} is not whole (${pre.problems.slice(0, 3).join("; ") || "it was restored"}), so the workspace it replaced may stand in the way. Nothing was changed.`, { problems: pre.problems });
  }
  const located = await locateEntries(layout, target, manifest);
  const blocked = blockedEntries(located);
  if (blocked.length) throw new ResetRefusal(`Cannot resume the restore of ${archiveId}: ${describeLocated(blocked)}. Nothing was changed.`, { blocked: blocked.map((item) => entryKey(item.entry)) });
  const back = new Set(located.filter((item) => item.where === "workspace").map((item) => entryKey(item.entry)));
  const workspace = await takeInventory(layout, { procRoot: deps.procRoot, readDatabase: false });
  if (workspace.report.refusals.length) throw new ResetRefusal("The workspace has inventory refusals; nothing was changed.", { refusals: workspace.report.refusals });
  const surplus = workspace.report.roots.flatMap((root) => root.entries
    .filter((entry) => entry.action === "archive" && !back.has(`${root.id}/${entry.name}`))
    .map((entry) => `${root.id}/${entry.name}`));
  if (surplus.length) {
    const one = surplus.length === 1;
    throw new ResetRefusal(`The workspace holds ${surplus.length} ${one ? "entry that belongs" : "entries that belong"} neither to ${archiveId} nor to the pre-restore archive ${preRestoreArchiveId} (first: ${surplus[0]}). Move ${one ? "it" : "them"} aside, then resume. Nothing was changed.`, { surplus });
  }

  const journal = new Journal(target, deps.now);
  const provedBefore = await exists(path.join(target, RESTORED));
  const journalled = new Set(attemptLines(await journal.read(), preRestoreArchiveId).filter((line) => line.op === "returned").map((line) => `${line.root}/${line.name}`));
  // From here this process is the one working on the restore.
  await fs.chmod(preDir, 0o700).catch(() => undefined);
  await setState(preDir, { owner: await processIdentity(deps.procRoot, process.pid) }, deps.now);
  try {
    await unsealArchive(target);
    await journal.append("resume-intent", { preRestoreArchiveId, alreadyBack: back.size, toReturn: located.length - back.size });
    // A rename that landed before its "returned" line did is recorded now.
    for (const item of located) {
      if (item.where === "workspace" && !journalled.has(entryKey(item.entry))) await journal.append("returned", { root: item.entry.root, name: item.entry.name, resumed: true });
    }
    await returnEntries(located, journal);
    await completeRestore({ layout, target, manifest, journal, deps, preRestoreArchiveId });
  } catch (error) {
    // A restore that had already proved and recorded the workspace is not undone over a later difference.
    if (provedBefore) throw error;
    deps.log(`resumed restore failed: ${error.message}; reversing`);
    throw await undoAfter(error, { layout, target, preDir, manifest, deps, captured, touchedTarget: true });
  } finally {
    await sealArchive(target).catch(() => undefined);
    await fs.chmod(target, 0o500).catch(() => undefined);
    await setState(preDir, { owner: null }, deps.now).catch(() => undefined);
  }

  const started = await startRestored({ deps, captured, target, preDir });
  return { restored: archiveId, resumed: true, preRestoreArchiveId, alreadyBack: back.size, returnedNow: located.length - back.size, started, files: manifest.totals.files, bytes: manifest.totals.bytes };
}

/* ------------------------------------------------- recovery and status */

/**
 * Start the services after a completed reset or restore whose own start failed, with the
 * same unit checks (`start-services --archive <id>`): after a reset, the factory
 * configuration; after a restore, restartCapture's rule (#98 item 2), with the activity
 * captured just before that restore and the configuration archived with the workspace.
 */
export async function startServices({ layout, archiveId, deps: rawDeps }) {
  const deps = defaultDeps(rawDeps);
  if (!/^ws-[A-Za-z0-9-]+$/.test(archiveId)) throw new ResetRefusal(`Not an archive id: ${archiveId}`);
  const archiveDir = path.join(layout.archiveBase, archiveId);
  const state = await readJson(path.join(archiveDir, STATE));
  const captured = await readJson(path.join(archiveDir, SERVICES, "captured.json"));
  if (state.purpose === "reset" && state.phase === "sealed") {
    return { configuration: "factory", activity: "before the reset", started: await deps.services.start(captured, { configuration: "factory" }) };
  }
  if (state.phase === "restored") {
    const before = state.preRestoreArchiveId
      ? await readJson(path.join(layout.archiveBase, state.preRestoreArchiveId, SERVICES, "captured.json")).catch(() => null)
      : null;
    const plan = before ? restartCapture(before, captured) : captured;
    const activity = before ? `before the restore (${state.preRestoreArchiveId})` : "as archived (no pre-restore capture was found)";
    return { configuration: "captured", activity, started: await deps.services.start(plan, { configuration: "captured" }) };
  }
  throw new ResetRefusal(`Archive ${archiveId} is ${state.purpose} in phase ${state.phase}; start-services follows a completed reset or restore only.`);
}

/**
 * Operations on this app's workspace that stopped before they finished, each with the
 * command that finishes it: a restore interrupted after its pre-restore archive was
 * sealed (`restore --resume`), and an archive left before its seal or while being undone
 * (`rollback`). An apply or a restore refuses while one exists.
 */
export async function unfinishedOperations(layout) {
  const archives = await archivesOf(layout);
  const byId = new Map(archives.map((archive) => [archive.archiveId, archive]));
  const open = [];
  for (const archive of archives) {
    if (archive.purpose === "pre-restore" && archive.phase === "sealed") {
      const target = byId.get(archive.restoring);
      if (target?.phase === "restored") continue;
      open.push({
        kind: "restore",
        archiveId: archive.archiveId,
        target: archive.restoring,
        phase: archive.phase,
        next: `restore --resume --archive ${archive.restoring} --confirm RESTORE-${archive.restoring}`,
        ...(target ? {} : { note: `the archive it was restoring, ${archive.restoring}, was not found` }),
      });
      continue;
    }
    if (FINISHED_PHASES.has(archive.phase)) continue;
    open.push({
      kind: archive.purpose ?? "unknown",
      archiveId: archive.archiveId,
      phase: archive.phase,
      restoring: archive.restoring ?? null,
      next: `rollback --archive ${archive.archiveId} --confirm ROLLBACK-${archive.archiveId}`,
    });
  }
  return open;
}

async function refuseWhileUnfinished(layout, what) {
  const open = await unfinishedOperations(layout);
  if (!open.length) return;
  const [first] = open;
  const which = first.kind === "restore"
    ? `the restore of ${first.target} was interrupted after its pre-restore archive ${first.archiveId} was sealed`
    : `${first.archiveId} (${first.kind}) stopped in phase ${first.phase}`;
  const more = open.length > 1 ? `, and ${open.length - 1} more operation${open.length > 2 ? "s are" : " is"} unfinished` : "";
  throw new ResetRefusal(`${what} refused: ${which}${more}. Finish it first: ${first.next}. Nothing was changed.`, { unfinished: open });
}

/**
 * `rollback --archive <id> --confirm ROLLBACK-<id>`: finish undoing an operation that died
 * before its seal (an apply, or a restore before its pre-restore archive was sealed or
 * while it was being undone), then start the services it had stopped, as they were.
 */
export async function rollbackOperation({ layout, archiveId, confirm, deps: rawDeps }) {
  const deps = defaultDeps(rawDeps);
  if (confirm !== `ROLLBACK-${archiveId}`) throw new ResetRefusal(`Pass --confirm ROLLBACK-${archiveId}.`);
  if (!/^ws-[A-Za-z0-9-]+$/.test(archiveId)) throw new ResetRefusal(`Not an archive id: ${archiveId}`);
  const archiveDir = path.join(layout.archiveBase, archiveId);
  const state = await readJson(path.join(archiveDir, STATE));
  if (state.purpose === "pre-restore" && state.phase === "sealed") {
    const operation = (await unfinishedOperations(layout)).find((candidate) => candidate.kind === "restore" && candidate.archiveId === archiveId);
    if (operation) throw new ResetRefusal(`Archive ${archiveId} is the sealed pre-restore archive of an interrupted restore of ${operation.target}; rollback cannot undo that. Finish it, or undo it if it cannot finish, with: ${operation.next}`);
  }
  if (FINISHED_PHASES.has(state.phase)) throw new ResetRefusal(`Archive ${archiveId} is ${state.phase}; rollback only finishes an operation that died before its seal. Use restore.`);
  await refuseWhileOwnerRuns(state, archiveId, deps.procRoot, `Rolling back ${archiveId}`);
  const captured = await readJson(path.join(archiveDir, SERVICES, "captured.json")).catch(() => null);
  const lines = await new Journal(archiveDir, deps.now).read();
  // Moving entries back needs every writer stopped. An operation that stopped nothing and moved nothing needs no stop.
  const touched = captured !== null || lines.some((line) => ["services-stopped", "move-intent", "create-intent", "created"].includes(line.op));
  if (touched) await deps.services.assertStopped(withoutPids(captured) ?? undefined);
  const rollback = await rollbackArchive(layout, archiveDir, { now: deps.now });
  const started = captured ? await deps.services.start(captured, { configuration: "captured" }) : null;
  return { rollback, started };
}

/** Every archive in the base with its phase, and for an unfinished operation the command that finishes it. */
export async function listArchives(layout) {
  let names = [];
  try {
    names = (await fs.readdir(layout.archiveBase)).filter((name) => name.startsWith("ws-")).sort();
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const result = [];
  for (const name of names) {
    try {
      const state = await readJson(path.join(layout.archiveBase, name, STATE));
      result.push({ archiveId: name, purpose: state.purpose, phase: state.phase, createdAt: state.createdAt, sealedAt: state.sealedAt ?? null, restoredAt: state.restoredAt ?? null });
    } catch (error) {
      result.push({ archiveId: name, phase: "unreadable", error: error.message });
    }
  }
  const unfinished = new Map();
  for (const operation of await unfinishedOperations(layout)) {
    unfinished.set(operation.archiveId, operation);
    if (operation.kind === "restore" && operation.target) unfinished.set(operation.target, operation);
  }
  for (const archive of result) {
    const operation = unfinished.get(archive.archiveId);
    if (operation) archive.unfinished = { kind: operation.kind, archiveId: operation.archiveId, ...(operation.target ? { target: operation.target } : {}), next: operation.next };
  }
  return result;
}
