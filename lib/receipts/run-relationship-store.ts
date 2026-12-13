import "server-only";

import {
  parseStoredRunRelationship,
  parseStoredRunRelationshipJson,
  planRunRelationshipSet,
  type RunRelationship,
} from "@/lib/receipts/run-relationship";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";

interface SqliteStatement {
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
  run(...values: unknown[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface RunRelationshipReadableDatabase {
  prepare(sql: string): Pick<SqliteStatement, "get" | "all">;
}

export interface RunRelationshipWritableDatabase
  extends RunRelationshipReadableDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
}

interface RunRelationshipRow {
  sequence: number;
  schema_version: number;
  relationship_sha256: string;
  parent_run_id: string;
  child_run_id: string;
  relation: string;
  relationship_json: string;
}

const SHA256 = /^[0-9a-f]{64}$/;
const CANONICAL_UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class RunRelationshipStoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RunRelationshipStoreError";
  }
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

function assertRelationshipSha256(value: string): void {
  if (!SHA256.test(value)) {
    throw new RunRelationshipStoreError(
      "Run Relationship identity must be a lowercase SHA-256 digest.",
    );
  }
}

function assertRunId(value: string): void {
  if (!CANONICAL_UUID_V4.test(value)) {
    throw new RunRelationshipStoreError(
      "Run Relationship projection requires a canonical Run UUID.",
    );
  }
}

function parseRow(row: RunRelationshipRow): RunRelationship {
  const relationship = parseStoredRunRelationshipJson(row.relationship_json);
  if (
    !relationship
    || row.schema_version !== relationship.version
    || row.relationship_sha256 !== relationship.relationshipSha256
    || row.parent_run_id !== relationship.parentRunId
    || row.child_run_id !== relationship.childRunId
    || row.relation !== relationship.relation
  ) {
    throw new RunRelationshipStoreError(
      "Stored Run Relationship is malformed or cross-linked incorrectly.",
    );
  }
  return relationship;
}

const SELECT_RELATIONSHIP = `
  SELECT sequence, schema_version, relationship_sha256,
         parent_run_id, child_run_id, relation, relationship_json
    FROM run_relationships
`;

export function readRunRelationshipFromDb(
  db: RunRelationshipReadableDatabase,
  relationshipSha256: string,
): RunRelationship | null {
  assertRelationshipSha256(relationshipSha256);
  const row = db.prepare(
    `${SELECT_RELATIONSHIP} WHERE relationship_sha256 = ?`,
  ).get(relationshipSha256) as RunRelationshipRow | undefined;
  return row ? parseRow(row) : null;
}

export function listRunRelationshipsForRunFromDb(
  db: RunRelationshipReadableDatabase,
  runId: string,
): readonly RunRelationship[] {
  assertRunId(runId);
  const rows = db.prepare(
    `${SELECT_RELATIONSHIP}
      WHERE parent_run_id = ? OR child_run_id = ?
      ORDER BY sequence ASC`,
  ).all(runId, runId) as RunRelationshipRow[];
  return Object.freeze(rows.map(parseRow));
}

function listAllRunRelationshipsFromDb(
  db: RunRelationshipReadableDatabase,
): readonly RunRelationship[] {
  const rows = db.prepare(
    `${SELECT_RELATIONSHIP} ORDER BY sequence ASC`,
  ).all() as RunRelationshipRow[];
  return Object.freeze(rows.map(parseRow));
}

/**
 * Pure read Interface: a missing database or pre-foundation schema is ordinary
 * no-evidence state. This projection never creates a database or migrates it.
 */
export function readRunRelationship(
  relationshipSha256: string,
): RunRelationship | null {
  assertRelationshipSha256(relationshipSha256);
  try {
    return readExistingCockpitDb((db) =>
      readRunRelationshipFromDb(db, relationshipSha256)) ?? null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** Pure read Interface: returns an immutable projection without schema writes. */
export function listRunRelationshipsForRun(
  runId: string,
): readonly RunRelationship[] {
  assertRunId(runId);
  try {
    return readExistingCockpitDb((db) =>
      listRunRelationshipsForRunFromDb(db, runId)) ?? Object.freeze([]);
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

function assertRunExists(
  db: RunRelationshipReadableDatabase,
  runId: string,
): void {
  const row = db.prepare("SELECT id FROM cockpit_jobs WHERE id = ?").get(runId) as
    | { id: string }
    | undefined;
  if (!row || row.id !== runId) {
    throw new RunRelationshipStoreError(
      `Run Relationship endpoint ${runId} is not an existing Run.`,
    );
  }
}

/**
 * Append one exact relationship on a caller-owned transaction.
 *
 * The TypeScript planner provides a useful early integrity error. SQLite owns
 * the final Seam: parser, Run-existence, parent-ownership, and recursive cycle
 * triggers repeat these checks against the durable graph at INSERT time.
 */
export function insertRunRelationshipWithinTransaction(
  db: RunRelationshipWritableDatabase,
  value: RunRelationship,
): RunRelationship {
  const relationship = parseStoredRunRelationship(value);
  if (!relationship) {
    throw new RunRelationshipStoreError(
      "Refusing malformed or hash-invalid Run Relationship evidence.",
    );
  }

  const existing = readRunRelationshipFromDb(
    db,
    relationship.relationshipSha256,
  );
  if (existing) return existing;

  assertRunExists(db, relationship.parentRunId);
  assertRunExists(db, relationship.childRunId);
  try {
    planRunRelationshipSet([
      ...listAllRunRelationshipsFromDb(db),
      relationship,
    ]);
  } catch (error) {
    throw new RunRelationshipStoreError(
      "Run Relationship would violate the durable lineage graph.",
      { cause: error },
    );
  }

  try {
    db.prepare(
      `INSERT INTO run_relationships (
         schema_version, relationship_sha256, parent_run_id,
         child_run_id, relation, relationship_json
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      relationship.version,
      relationship.relationshipSha256,
      relationship.parentRunId,
      relationship.childRunId,
      relationship.relation,
      JSON.stringify(relationship),
    );
  } catch (error) {
    throw new RunRelationshipStoreError(
      "Failed to append Run Relationship evidence.",
      { cause: error },
    );
  }

  const persisted = readRunRelationshipFromDb(
    db,
    relationship.relationshipSha256,
  );
  if (!persisted) {
    throw new RunRelationshipStoreError(
      "Run Relationship was not persisted exactly.",
    );
  }
  return persisted;
}

/** Explicit append command; unlike the read projections, this initializes schema. */
export function appendRunRelationship(
  value: RunRelationship,
): RunRelationship {
  const db = cockpitDb() as RunRelationshipWritableDatabase;
  db.exec("SAVEPOINT append_run_relationship;");
  try {
    const relationship = insertRunRelationshipWithinTransaction(db, value);
    db.exec("RELEASE SAVEPOINT append_run_relationship;");
    return relationship;
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT append_run_relationship;");
    db.exec("RELEASE SAVEPOINT append_run_relationship;");
    if (error instanceof RunRelationshipStoreError) throw error;
    throw new RunRelationshipStoreError(
      "Failed to append Run Relationship evidence.",
      { cause: error },
    );
  }
}
