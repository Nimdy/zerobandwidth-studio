/**
 * What an owner's authorization binds to: the complete file-level inventory.
 *
 * The digest covers every file and directory the reset will archive or keep in
 * a sweep root (path, type, size, sha256, link target), the names of the
 * installed things a select root keeps, and the database by its CONTENT:
 * every row of every table, except a short list of tables the idle app writes
 * by itself. A new render, a changed file inside an existing directory, or a
 * new ledger row therefore produces a different digest, and an apply holding
 * the old one refuses.
 *
 * The database cannot be bound by its bytes: the running app rewrites its pages
 * and WAL continuously, so a byte digest would expire before anyone could
 * approve it. Content per table can be compared, and the apply checks that the
 * bytes it archives are the bytes whose content it compared.
 */
import { createHash } from "node:crypto";
import path from "node:path";

/**
 * v1 bound the layout by nine named paths, which left out the native service's state
 * directory and the drop-in directory of Studio's unit: files under those roots were
 * bound only by their path relative to a root nothing named (#98 item 6). v2 binds every
 * root's directory by its id, so each file is bound by root id plus relative path. A v1
 * approval still verifies: its body is rebuilt exactly as v1 built it, and the digest
 * function is unchanged, so every recorded v1 digest still hashes from its manifest.
 */
export const AUTHORIZATION_SCHEMA_V1 = "zb-workspace-reset-authorization/v1";
export const AUTHORIZATION_SCHEMA = "zb-workspace-reset-authorization/v2";
/** Newest first: what an apply without an approved manifest tries, in order. */
export const AUTHORIZATION_SCHEMAS = Object.freeze([AUTHORIZATION_SCHEMA, AUTHORIZATION_SCHEMA_V1]);

/**
 * Tables the app writes with nobody using it. Measured on the DGX app on
 * 2026-11-06/07: none changed row count over ~25 idle hours; these three gain or
 * rewrite rows on every Studio start (the heartbeat's legacy kv switches, the
 * start trace event, the worker's instance row), which the rehearsal recorded
 * as the only rows a fresh workspace holds after a restart.
 */
export const VOLATILE_TABLES = Object.freeze(["cockpit_kv", "cockpit_trace_events", "cockpit_worker_instances"]);

/**
 * Tables bound by WHICH rows they hold, not by their content: the idle app
 * rewrites existing rows in place. Measured on the DGX app 2026-11-07: across
 * 49 idle minutes only director_ledger changed, 2,284 rows before and after —
 * the Director heartbeat re-reviews every ten minutes and updates the status
 * of findings it already recorded. A new ledger row still changes the digest.
 */
export const ROW_SET_TABLES = Object.freeze({ director_ledger: "id" });

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Record paths of the database file and its sidecars, which are bound by content instead. */
export function databaseRecordPaths(layout) {
  const base = `data/${path.basename(layout.dbPath)}`;
  return new Set([base, `${base}-wal`, `${base}-shm`, `${base}-journal`]);
}

/** The bound part of a database fingerprint: every table's content, row identity for ROW_SET_TABLES, nothing for the volatile ones. */
export function boundDatabase(fingerprint) {
  if (!fingerprint) return null;
  return Object.fromEntries(
    Object.entries(fingerprint.tables)
      .filter(([name]) => !VOLATILE_TABLES.includes(name))
      .map(([name, facts]) => [name, ROW_SET_TABLES[name] ? { rows: facts.rows, keys: facts.keys ?? null } : facts]),
  );
}

/** Kept entries that belong to a RUNNING service (its socket and lock), which the apply stops: never bound. */
const RUNTIME_KEEPS = new Set(["forensics-state/service.sock", "forensics-state/service.sock.lock"]);

/** The layout a body binds: v1's nine named paths, and from v2 every root's directory by its id. */
function boundLayout(layout, schema) {
  const named = {
    appRoot: layout.appRoot,
    dataDir: layout.dataDir,
    dbPath: layout.dbPath,
    forensicsRoot: layout.forensicsRoot,
    comfyInput: layout.comfyInput,
    comfyOutput: layout.comfyOutput,
    comfyModels: layout.comfyModels,
    trainersDir: layout.trainersDir,
    archiveBase: layout.archiveBase,
  };
  if (schema === AUTHORIZATION_SCHEMA_V1) return named;
  return { ...named, roots: layout.roots.map((root) => ({ id: root.id, path: root.path })) };
}

/**
 * The authorization body: what the digest is computed over, and what an approved
 * manifest file holds (plus per-file mtimes, kept for the pre-stop comparison
 * but not part of the digest). A file's `path` is `<root id>/<path inside that
 * root>`; from v2 the layout names each root's directory, so the pair is bound.
 */
export function authorizationBody({ layout, records, keepNames, database, schema = AUTHORIZATION_SCHEMA }) {
  if (!AUTHORIZATION_SCHEMAS.includes(schema)) throw new Error(`Unknown authorization schema ${schema}.`);
  const skip = databaseRecordPaths(layout);
  const files = records
    .filter((record) => !skip.has(record.path))
    .map((record) => ({
      path: record.path,
      type: record.type,
      size: record.type === "file" ? record.size : null,
      sha256: record.type === "file" ? record.sha256 ?? null : null,
      target: record.target ?? null,
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const missingHashes = files.filter((file) => file.type === "file" && !file.sha256);
  if (missingHashes.length) throw new Error(`Cannot bind an authorization without content hashes (${missingHashes[0].path}).`);
  return {
    schema,
    layout: boundLayout(layout, schema),
    files,
    keep: keepNames.filter((entry) => !RUNTIME_KEEPS.has(`${entry.root}/${entry.name}`)).sort((a, b) => (`${a.root}/${a.name}` < `${b.root}/${b.name}` ? -1 : 1)),
    database: boundDatabase(database),
    volatileTables: VOLATILE_TABLES,
  };
}

export function authorizationDigest(body) {
  return createHash("sha256").update(canonical(body)).digest("hex");
}

/** What differs between an approved authorization body and the current one, by path and by table. */
export function diffAuthorization(approved, current) {
  const left = new Map(approved.files.map((file) => [file.path, file]));
  const right = new Map(current.files.map((file) => [file.path, file]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [key, file] of right) {
    const before = left.get(key);
    if (!before) added.push(key);
    else if (canonical(before) !== canonical(file)) changed.push(key);
  }
  for (const key of left.keys()) if (!right.has(key)) removed.push(key);
  const tables = [];
  const a = approved.database ?? {};
  const b = current.database ?? {};
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (canonical(a[name] ?? null) !== canonical(b[name] ?? null)) {
      tables.push({ table: name, before: a[name]?.rows ?? null, after: b[name]?.rows ?? null });
    }
  }
  const keepChanged = canonical(approved.keep) !== canonical(current.keep);
  const layoutChanged = canonical(approved.layout) !== canonical(current.layout);
  return { added, removed, changed, tables, keepChanged, layoutChanged, same: !added.length && !removed.length && !changed.length && !tables.length && !keepChanged && !layoutChanged };
}

/**
 * Before anything stops: the current listing (no hashing) against an approved
 * manifest, by path, type, size and mtime, plus the database content and the
 * kept names. Same shape as diffAuthorization. The authoritative comparison is
 * by content, after the freeze; this one only spares a stale approval the
 * downtime.
 */
export function precheckAuthorization(layout, inventory, approved) {
  const skip = databaseRecordPaths(layout);
  const current = new Map([...inventory.archive, ...inventory.keep].filter((record) => !skip.has(record.path)).map((record) => [record.path, record]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const file of approved.body.files) {
    const now = current.get(file.path);
    if (!now) removed.push(file.path);
    else if (now.type !== file.type || (file.type === "file" && (now.size !== file.size || now.mtimeNs !== approved.mtimes?.[file.path])) || (now.target ?? null) !== (file.target ?? null)) changed.push(file.path);
  }
  const approvedPaths = new Set(approved.body.files.map((file) => file.path));
  for (const key of current.keys()) if (!approvedPaths.has(key)) added.push(key);
  // Compared in the approval's own schema, so a v1 approval is held to what v1 bound.
  const body = authorizationBody({ layout, records: [], keepNames: inventory.keepNames, database: inventory.database, schema: approved.body.schema });
  const tables = [];
  const a = approved.body.database ?? {};
  const b = body.database ?? {};
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (canonical(a[name] ?? null) !== canonical(b[name] ?? null)) tables.push({ table: name, before: a[name]?.rows ?? null, after: b[name]?.rows ?? null });
  }
  const keepChanged = canonical(approved.body.keep) !== canonical(body.keep);
  const layoutChanged = canonical(approved.body.layout) !== canonical(body.layout);
  return { added, removed, changed, tables, keepChanged, layoutChanged, same: !added.length && !removed.length && !changed.length && !tables.length && !keepChanged && !layoutChanged };
}

/** The manifest an owner approves: the digest, the body it covers, and each file's mtime for the pre-stop comparison. */
export function approvedManifest(layout, inventory) {
  if (!inventory.authorization) throw new Error("Take the inventory with hashing to produce an authorization.");
  const skip = databaseRecordPaths(layout);
  const mtimes = Object.fromEntries([...inventory.archive, ...inventory.keep].filter((record) => record.type === "file" && !skip.has(record.path)).map((record) => [record.path, record.mtimeNs]));
  return { schema: inventory.authorization.schema, digest: authorizationDigest(inventory.authorization), body: inventory.authorization, mtimes };
}

export function describeAuthorizationDiff(diff) {
  const parts = [];
  if (diff.layoutChanged) parts.push("the roots resolved differently");
  if (diff.added.length) parts.push(`${diff.added.length} path(s) added (first: ${diff.added[0]})`);
  if (diff.removed.length) parts.push(`${diff.removed.length} path(s) gone (first: ${diff.removed[0]})`);
  if (diff.changed.length) parts.push(`${diff.changed.length} path(s) changed (first: ${diff.changed[0]})`);
  if (diff.tables.length) parts.push(`database table(s) changed: ${diff.tables.slice(0, 4).map((t) => `${t.table} ${t.before}->${t.after} rows`).join(", ")}`);
  if (diff.keepChanged) parts.push("the installed things kept beside the history changed");
  return parts.join("; ");
}
