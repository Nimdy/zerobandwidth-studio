/**
 * The fresh workspace a reset leaves behind: what a clean install has.
 *
 * Every JSON store reads a missing file as empty (store.ts, the character,
 * item, location, voice and ingredients stores, signal), and the style store
 * seeds its built-in styles on first read exactly as on a new install, so the
 * reset writes none of them. It writes one thing, the way the installer does:
 *
 *   cockpit.db — created by the app's own migration entry (scripts/init-db.ts,
 *                `npm run db:init`), so the schema is the one this checkout serves.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const STYLES_FILE = "styles.json";

/** The app's own migration entry, run against `dbPath` from `sourceRoot` (the checkout whose schema it serves). */
export function initDatabaseWithApp({ sourceRoot, dbPath, nodeBinary = process.execPath, extraEnv = {}, timeoutMs = 180_000 }) {
  const result = spawnSync(
    nodeBinary,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--conditions",
      "react-server",
      "--import",
      "./scripts/register-path-aliases.mjs",
      "scripts/init-db.ts",
    ],
    {
      cwd: sourceRoot,
      encoding: "utf8",
      timeout: timeoutMs,
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: process.env.HOME ?? "/",
        NODE_ENV: "production",
        ...extraEnv,
        COCKPIT_DB_PATH: dbPath,
      },
    },
  );
  if (result.status !== 0) {
    throw new Error(`init-db failed (exit ${result.status ?? result.signal}).\n${result.stdout}\n${result.stderr}`.trim());
  }
  return { stdout: result.stdout.trim() };
}

/** Every user table of the database and its row count; a fresh workspace has zero rows everywhere. */
export function inspectDatabase(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const integrity = db.prepare("PRAGMA integrity_check").get();
    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ).all().map((row) => row.name);
    const counts = tables.map((table) => ({
      table,
      rows: Number(db.prepare(`SELECT COUNT(*) AS n FROM "${table.replaceAll('"', '""')}"`).get().n),
    }));
    return {
      integrity: integrity?.integrity_check ?? null,
      tables: tables.length,
      nonEmpty: counts.filter((entry) => entry.rows > 0),
      counts,
    };
  } finally {
    db.close();
  }
}

function encodeValue(value) {
  if (value instanceof Uint8Array) return { blob: Buffer.from(value).toString("hex") };
  if (typeof value === "bigint") return { bigint: String(value) };
  return value;
}

/**
 * Every table's content: row count and a sha256 over its rows (each row
 * serialised with its column names, the rows sorted so storage order does not
 * matter). Read-only. Null when there is no database.
 */
export function databaseFingerprint(dbPath, { keyColumns = {} } = {}) {
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch (error) {
    if (/unable to open/i.test(error?.message ?? "")) return null;
    throw error;
  }
  try {
    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ).all().map((row) => row.name);
    const result = {};
    for (const table of tables) {
      const rows = db.prepare(`SELECT * FROM "${table.replaceAll('"', '""')}"`).all()
        .map((row) => JSON.stringify(Object.entries(row).map(([column, value]) => [column, encodeValue(value)])));
      rows.sort();
      const hash = createHash("sha256");
      for (const row of rows) hash.update(row).update("\n");
      result[table] = { rows: rows.length, sha256: hash.digest("hex") };
      const column = keyColumns[table];
      if (column) {
        const keys = db.prepare(`SELECT "${column.replaceAll('"', '""')}" AS k FROM "${table.replaceAll('"', '""')}"`).all().map((row) => JSON.stringify(encodeValue(row.k)));
        keys.sort();
        result[table].keys = createHash("sha256").update(keys.join("\n")).digest("hex");
      }
    }
    return { tables: result };
  } finally {
    db.close();
  }
}

export async function readStylesFile(dataDir) {
  try {
    return JSON.parse(await fs.readFile(path.join(dataDir, STYLES_FILE), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}
