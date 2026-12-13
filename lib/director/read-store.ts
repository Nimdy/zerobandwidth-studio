import "server-only";

import {
  readExistingCockpitDb,
  type ReadOnlySqliteDatabase,
} from "@/lib/server/sqlite-read-only";

const REQUIRED_DIRECTOR_LEDGER_COLUMNS = [
  "id",
  "kind",
  "severity",
  "project_id",
  "shot_id",
  "scene_number",
  "title",
  "thought",
  "evidence_json",
  "recommendation",
  "action_json",
  "status",
  "reward",
  "reward_note",
  "outcome_json",
  "where_stage",
  "created_at",
  "updated_at",
] as const;

/* A ledger found complete stays complete (migrations only add columns): checked once per handle, not per read. */
const READABLE = new WeakSet<ReadOnlySqliteDatabase>();
function hasReadableDirectorLedger(db: ReadOnlySqliteDatabase): boolean {
  if (READABLE.has(db)) return true;
  const readable = ledgerColumnsPresent(db);
  if (readable) READABLE.add(db);
  return readable;
}
function ledgerColumnsPresent(db: ReadOnlySqliteDatabase): boolean {
  const exists = db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'director_ledger' LIMIT 1",
  ).get();
  if (!exists) return false;

  const present = new Set(
    db.prepare("PRAGMA table_info('director_ledger')")
      .all()
      .map((row) => (
        row !== null
        && typeof row === "object"
        && typeof (row as { name?: unknown }).name === "string"
          ? (row as { name: string }).name
          : ""
      )),
  );
  return REQUIRED_DIRECTOR_LEDGER_COLUMNS.every((column) => present.has(column));
}

/**
 * Project an existing current Director ledger without initializing or
 * migrating Cockpit SQLite. Missing and pre-migration ledgers are ordinary
 * not-run state for GET callers; an explicit write path owns any migration.
 */
export function readExistingDirectorLedger<T>(
  read: (db: ReadOnlySqliteDatabase) => T,
): T | null {
  return readExistingCockpitDb((db) => (
    hasReadableDirectorLedger(db) ? read(db) : null
  ));
}
