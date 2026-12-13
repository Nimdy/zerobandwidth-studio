/**
 * The dry run. Reads only; writes nothing anywhere.
 *
 * With `hash: true` it reads every file it lists and returns the AUTHORIZATION
 * an owner approves: a digest over the complete file-level inventory (paths and
 * content hashes) and the database's content (lib: authorization.mjs). An apply
 * recomputes the same digest from the bytes it froze and refuses on any
 * difference, so an approval never covers a file the owner did not see.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { classifyEntry, inside, isIdentityBound, nestedHistory, SWEEP_ROOTS } from "./layout.mjs";
import { authorizationBody, authorizationDigest, ROW_SET_TABLES, VOLATILE_TABLES } from "./authorization.mjs";
import { STYLES_FILE, databaseFingerprint, readStylesFile } from "./fresh.mjs";
import { scanOpenHandles } from "./fence.mjs";
import { hashRecords, listEntry, summarise } from "./tree.mjs";

export const INVENTORY_SCHEMA = "zb-workspace-reset-inventory/v2";

async function lstatOrNull(target) {
  try {
    return await fs.lstat(target, { bigint: true });
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function entryKind(absPath, stat) {
  if (stat.isSymbolicLink()) return "symlink";
  if (stat.isFile()) return "file";
  if (stat.isDirectory()) return (await fs.readdir(absPath)).length === 0 ? "empty-directory" : "directory";
  return "other";
}

/** The device of the nearest existing ancestor (the archive base may not exist yet). */
async function deviceOf(target) {
  let current = path.resolve(target);
  for (;;) {
    const stat = await lstatOrNull(current);
    if (stat) return String(stat.dev);
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/** Model file names the shipped workflow templates load (string values naming a .safetensors/.gguf/.ckpt/.pt file). */
export async function referencedModelNames(appRoot) {
  const names = new Set();
  const visit = (value) => {
    if (typeof value === "string") {
      if (/\.(safetensors|gguf|ckpt|pt|pth|bin)$/i.test(value)) names.add(path.basename(value));
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value && typeof value === "object") {
      Object.values(value).forEach(visit);
    }
  };
  const directory = path.join(appRoot, "templates");
  let files = [];
  try {
    files = (await fs.readdir(directory, { recursive: true })).filter((name) => name.endsWith(".json"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  for (const file of files) {
    try {
      visit(JSON.parse(await fs.readFile(path.join(directory, file), "utf8")));
    } catch {
      /* not a JSON template */
    }
  }
  return names;
}

/**
 * Inventory a layout. Returns { report, archive, keep, authorization } where
 * `report` is the serialisable dry run, `archive`/`keep` carry the file records
 * (with sha256 when hashed) and `authorization` is the body the digest covers.
 */
export async function takeInventory(layout, { uid = process.getuid?.() ?? null, hash = false, hashConcurrency = 4, procRoot = "/proc", readDatabase = true } = {}) {
  // Read the database FIRST. Even a read-only open rewrites its -shm index, so
  // opening it after the walk would leave this listing stale before it returns.
  // `readDatabase: false` never opens it: a resumed restore lists a workspace whose
  // database may be an archived original, which must come back byte for byte.
  if (readDatabase === false && hash) throw new Error("An authorization binds the database's content, so a hashed inventory must read it.");
  const database = readDatabase === false ? null : databaseFingerprint(layout.dbPath, { keyColumns: ROW_SET_TABLES });
  const referencedModels = await referencedModelNames(layout.appRoot);
  const refusals = [];
  const roots = [];
  const archive = [];
  const keep = [];
  const keepNames = [];
  const devices = new Map();

  const addEntry = async (root, summary, name, abs, kind, decision) => {
    const entry = { root: root.id, name, kind, action: decision.action, reason: decision.reason };
    if (decision.recreate) entry.recreate = decision.recreate;
    if (decision.action === "refuse") refusals.push({ root: root.id, entry: name, reason: decision.reason });
    const sweepKeep = decision.action === "keep" && SWEEP_ROOTS.has(root.id);
    if (decision.action === "archive" || sweepKeep) {
      const records = await listEntry(abs, `${root.id}/${name}`);
      for (const record of records) if (isIdentityBound(layout, record.path)) record.bound = true;
      Object.assign(entry, summarise(records));
      const bound = records.filter((record) => record.bound).length;
      if (bound) entry.identityBound = bound;
      entry.topMode = records[0].mode;
      (decision.action === "archive" ? archive : keep).push(...records);
      if (decision.action === "archive" && uid !== null) {
        const foreign = records.filter((record) => record.uid !== uid);
        if (foreign.length) {
          refusals.push({ root: root.id, entry: name, reason: `${foreign.length} path(s) are owned by another user, so the reset could not freeze or return them (first: ${foreign[0].path})` });
        }
      }
    } else if (decision.action === "keep") {
      // Installed things beside the history are named, not walked: a trainer venv holds a hundred thousand files.
      const stat = await fs.lstat(abs);
      if (stat.isFile()) entry.bytes = stat.size;
      keepNames.push({ root: root.id, name, kind });
    }
    summary.entries.push(entry);
  };

  for (const root of layout.roots) {
    const stat = await lstatOrNull(root.path);
    const summary = { id: root.id, path: root.path, mode: root.mode, exists: Boolean(stat), entries: [] };
    roots.push(summary);
    if (!stat) {
      if (root.id === "data") refusals.push({ root: root.id, reason: `${root.path} does not exist; this is not a Studio workspace` });
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      refusals.push({ root: root.id, reason: `${root.path} is not a real directory (symbolic links are refused)` });
      continue;
    }
    devices.set(root.id, String(stat.dev));
    for (const name of (await fs.readdir(root.path)).sort()) {
      const abs = path.join(root.path, name);
      const kind = await entryKind(abs, await fs.lstat(abs, { bigint: true }));
      await addEntry(root, summary, name, abs, kind, classifyEntry(layout, root.id, name, kind, { referencedModels }));
    }
    for (const nested of nestedHistory(root.id)) {
      const abs = path.join(root.path, ...nested.split("/"));
      const nestedStat = await lstatOrNull(abs);
      const parent = summary.entries.find((entry) => entry.name === nested.split("/")[0]);
      if (!nestedStat || parent?.action !== "keep") continue;
      const kind = await entryKind(abs, nestedStat);
      const decision = kind === "symlink" || kind === "other"
        ? { action: "refuse", reason: "a link or special file among the training history; resolve it by hand" }
        : { action: "archive", reason: "history inside an installed trainer" };
      await addEntry(root, summary, nested, abs, kind, decision);
    }
  }

  // A hard link shared with a path outside the archive set would let that
  // path write through the frozen inode, and the freeze would change ITS mode.
  const linkCounts = new Map();
  for (const record of archive) {
    if (record.type === "file" && record.nlink > 1) {
      const key = `${record.dev}:${record.ino}`;
      linkCounts.set(key, { record, seen: (linkCounts.get(key)?.seen ?? 0) + 1 });
    }
  }
  for (const { record, seen } of linkCounts.values()) {
    if (seen < record.nlink) refusals.push({ entry: record.path, reason: `hard link shared with ${record.nlink - seen} path(s) outside the archive set` });
  }

  // Nothing the reset preserves may sit inside something it archives.
  const archived = roots.flatMap((root) => root.entries.filter((entry) => entry.action === "archive").map((entry) => ({ ...entry, abs: path.join(root.path, ...entry.name.split("/")) })));
  for (const keepPath of layout.keepPaths) {
    const hit = archived.find((entry) => inside(entry.abs, keepPath.path));
    if (hit) refusals.push({ entry: `${hit.root}/${hit.name}`, reason: `${keepPath.label} (${keepPath.path}) lies inside an entry the reset would archive` });
  }

  // Same filesystem, so every move is a rename and nothing is copied or deleted.
  const archiveDevice = await deviceOf(layout.archiveBase);
  for (const [rootId, device] of devices) {
    if (device !== archiveDevice) refusals.push({ root: rootId, reason: `the archive base ${layout.archiveBase} is on a different filesystem; a move would become a copy and delete` });
  }

  // Who would make an apply refuse right now (a cached LoRA mapping, a shell in a run folder). Informational.
  const holders = archived.length ? (await scanOpenHandles(archived.map((entry) => entry.abs), { procRoot })).holders : [];

  let authorization = null;
  if (hash) {
    const bases = Object.fromEntries(layout.roots.map((root) => [root.id, root.path]));
    const hashes = await hashRecords([...archive, ...keep], bases, { concurrency: hashConcurrency });
    for (const record of [...archive, ...keep]) if (record.type === "file") record.sha256 = hashes.get(record.path);
    authorization = authorizationBody({ layout, records: [...archive, ...keep], keepNames, database });
  }

  const report = {
    schema: INVENTORY_SCHEMA,
    layout: {
      appRoot: layout.appRoot,
      dataDir: layout.dataDir,
      dbPath: layout.dbPath,
      forensicsRoot: layout.forensicsRoot,
      comfyInput: layout.comfyInput,
      comfyOutput: layout.comfyOutput,
      comfyModels: layout.comfyModels,
      trainersDir: layout.trainersDir,
      archiveBase: layout.archiveBase,
      roots: layout.roots.map((root) => ({ id: root.id, path: root.path })),
      keepPaths: layout.keepPaths,
    },
    roots,
    totals: {
      archive: { entries: archived.length, ...summarise(archive) },
      keep: { entries: roots.reduce((n, root) => n + root.entries.filter((entry) => entry.action === "keep").length, 0), ...summarise(keep) },
    },
    database: database ? { tables: Object.keys(database.tables).length, rows: Object.values(database.tables).reduce((n, table) => n + table.rows, 0), volatileTables: VOLATILE_TABLES } : null,
    holders,
    refusals,
    generation: await generationOf(layout, roots, database),
    authorizationDigest: authorization ? authorizationDigest(authorization) : null,
  };
  return { report, archive, keep, keepNames, database, authorization };
}

/** Archives of this app, newest last, read from their state files. */
export async function archivesOf(layout) {
  let names = [];
  try {
    names = (await fs.readdir(layout.archiveBase)).filter((name) => name.startsWith("ws-"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const result = [];
  for (const name of names) {
    try {
      const state = JSON.parse(await fs.readFile(path.join(layout.archiveBase, name, "state.json"), "utf8"));
      if (state.appRoot === layout.appRoot) result.push({ archiveId: name, ...state });
    } catch {
      /* unreadable state: not this app's record */
    }
  }
  return result.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

/**
 * Why this workspace is NOT what a fresh install holds (empty when it is).
 * Studio's own start-up rows (the volatile tables), the empty directories its
 * services create and the built-in styles it seeds do not count against it.
 */
export async function freshnessReasons(layout, roots, database) {
  const byId = Object.fromEntries(roots.map((root) => [root.id, root]));
  const reasons = [];
  const dbBase = path.basename(layout.dbPath);
  const freshData = new Set([dbBase, `${dbBase}-wal`, `${dbBase}-shm`, STYLES_FILE]);
  const forensicsBase = path.basename(layout.forensicsRoot);
  for (const entry of byId.data?.entries ?? []) {
    if (entry.name === forensicsBase) {
      // The native service creates its root and an empty service-state at start; nothing else belongs there yet.
      const held = await fs.readdir(layout.forensicsRoot).catch(() => []);
      for (const name of held) {
        const inner = await fs.readdir(path.join(layout.forensicsRoot, name)).catch(() => ["(not a directory)"]);
        if (inner.length) reasons.push(`forensic root holds ${name}`);
      }
      continue;
    }
    if (entry.action === "archive" && !freshData.has(entry.name)) reasons.push(`data/${entry.name} exists`);
  }
  for (const id of ["comfy-input", "comfy-output", "comfy-loras", "trainers", "forensics-state", "next-dropins"]) {
    const count = byId[id]?.entries.filter((entry) => entry.action === "archive").length ?? 0;
    if (count) reasons.push(`${id} has ${count} entr${count === 1 ? "y" : "ies"} of history`);
  }
  const styles = await readStylesFile(layout.dataDir);
  if (styles && (!Array.isArray(styles.styles) || styles.styles.some((style) => !style?.builtin))) reasons.push("styles.json holds styles a person made");
  if (!database) {
    reasons.push("no database");
  } else {
    for (const [table, facts] of Object.entries(database.tables)) {
      if (facts.rows > 0 && !VOLATILE_TABLES.includes(table)) reasons.push(`${table}: ${facts.rows} row(s)`);
    }
  }
  return reasons;
}

/**
 * The generation this workspace was reset into, read from the archive base
 * (nothing is written into the fresh workspace to say so):
 * `{ archiveId, pristine, reasons }` when the latest completed operation on
 * this app was a reset, null otherwise.
 */
async function generationOf(layout, roots, database) {
  const completed = (await archivesOf(layout)).filter((archive) => archive.phase === "sealed" || archive.phase === "restored");
  const latest = completed.at(-1);
  if (!latest || latest.purpose !== "reset" || latest.phase !== "sealed") return null;
  const reasons = await freshnessReasons(layout, roots, database);
  return { archiveId: latest.archiveId, pristine: reasons.length === 0, reasons };
}
