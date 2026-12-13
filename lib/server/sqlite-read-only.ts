import "server-only";

import fs from "node:fs";
import { createRequire } from "node:module";

import { cockpitDbPath } from "@/lib/server/sqlite";

export interface ReadOnlySqliteStatement {
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
}

export interface ReadOnlySqliteDatabase {
  prepare(sql: string): ReadOnlySqliteStatement;
  close(): void;
}

type ReadOnlyDatabaseSyncConstructor = new (
  path: string,
  options: { readOnly: true },
) => ReadOnlySqliteDatabase;

const require = createRequire(import.meta.url);
let DatabaseSyncCtor: ReadOnlyDatabaseSyncConstructor | null = null;

function databaseSyncCtor(): ReadOnlyDatabaseSyncConstructor {
  if (DatabaseSyncCtor) return DatabaseSyncCtor;
  const mod = require("node:sqlite") as {
    DatabaseSync?: ReadOnlyDatabaseSyncConstructor;
  };
  if (!mod.DatabaseSync) {
    throw new Error("node:sqlite did not expose DatabaseSync.");
  }
  DatabaseSyncCtor = mod.DatabaseSync;
  return DatabaseSyncCtor;
}

/**
 * Run a query against an existing Cockpit database without initializing it.
 *
 * This boundary deliberately does not mkdir, set journal mode, apply schema,
 * or share the writable singleton. A missing database is ordinary empty state
 * for GET projections, so SQLite is never opened in that case.
 */
export function readExistingCockpitDb<T>(
  read: (db: ReadOnlySqliteDatabase) => T,
): T | null {
  const db = sharedReadOnly(cockpitDbPath());
  return db ? read(db) : null;
}

/*
 * ONE READ-ONLY HANDLE PER DATABASE FILE (take 4, 2026-11-20: the planning table read took 8 s and the Director read 9 s
 * while Next sat at 100% CPU). Every read opened a fresh handle on the 400 MB database, parsed its schema, queried and
 * closed, and one planning-table read makes hundreds of them. A handle is kept per file and reopened when the file at the
 * path is replaced (a test's sandbox, a restore). Still read-only and never initializing: the boundary above is the
 * same. A synchronous read holds no transaction open between calls, so in WAL mode every query sees the latest commit,
 * and the handle never holds back a checkpoint. A read that awaits between its queries uses its own handle below.
 */
const shared = new Map<string, { readonly db: ReadOnlySqliteDatabase; readonly identity: string }>();
function sharedReadOnly(dbPath: string): ReadOnlySqliteDatabase | null {
  let stat: fs.Stats;
  try { stat = fs.statSync(dbPath); } catch { closeShared(dbPath); return null; }
  const identity = `${stat.dev}:${stat.ino}`;
  const held = shared.get(dbPath);
  if (held?.identity === identity) return held.db;
  closeShared(dbPath);
  const DatabaseSync = databaseSyncCtor();
  const db = new DatabaseSync(dbPath, { readOnly: true });
  shared.set(dbPath, { db, identity });
  return db;
}
function closeShared(dbPath: string): void {
  const held = shared.get(dbPath);
  if (!held) return;
  shared.delete(dbPath);
  try { held.db.close(); } catch { /* already closed */ }
}

/**
 * The same boundary for a read that awaits between its queries (file checks
 * interleaved with rows, as the Lab's delete manifest does): the read-only
 * handle stays open until the promise settles, and is closed then. It never
 * creates, migrates or writes the database.
 */
export async function readExistingCockpitDbAsync<T>(
  read: (db: ReadOnlySqliteDatabase) => Promise<T>,
): Promise<T | null> {
  const dbPath = cockpitDbPath();
  if (!fs.existsSync(dbPath)) return null;

  const DatabaseSync = databaseSyncCtor();
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return await read(db);
  } finally {
    db.close();
  }
}
