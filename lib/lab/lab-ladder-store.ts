import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import type { LabLadderSpec, LabLadderState } from "@/lib/lab/lab-ladder-plan";
import { labRunOutputOf, labTrashColumns, type LabRunListing } from "@/lib/lab/lab-store";

/**
 * THE LADDERS' DURABLE CURSOR (`lab_ladders`, `lab_ladder_cells`).
 *
 * A ladder row holds its frozen spec (with its SHA-256), its state, and the
 * CURSOR: the cell whose Run the runner is waiting on, and which attempt of
 * it. A cell row is written ONLY inside the transaction that creates the
 * cell's Run (`insertLabLadderCellInCurrentTransaction`, called from the Lab
 * admission's `initialize` seam), and its primary key is (ladder, cell,
 * attempt), so:
 *
 *  - a Run can never exist for a cell without the ladder knowing it, and a
 *    runner that resumes after a Next restart waits on that Run instead of
 *    admitting the cell again;
 *  - two runners racing (two dev module instances, a restart racing a
 *    request) cannot both admit a cell: the second insert fails, and its
 *    whole admission (Run, receipt, inputs) rolls back with it;
 *  - the insert also checks the ladder is still running at exactly that
 *    cell and attempt, so a stale runner cannot admit a cell the ladder has
 *    moved past or been stopped at.
 *
 * Every state change is a compare-and-set on the state (and the cursor), so a
 * terminal state is written once and never overwritten by a late runner.
 * Reads for pages use the read-only connection and never create the schema.
 */

export interface LabLadderRow {
  readonly ladderId: string;
  readonly name: string;
  readonly templateId: string | null;
  readonly spec: LabLadderSpec;
  readonly specSha256: string;
  readonly cellCount: number;
  readonly state: LabLadderState;
  readonly cursor: number;
  readonly cursorAttempt: number;
  readonly terminalReason: string | null;
  /** A transient note while the runner waits (ComfyUI not answering, library maintenance). */
  readonly waiting: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly finishedAt: string | null;
}

export interface LabLadderCellRun {
  readonly ladderId: string;
  readonly ordinal: number;
  readonly attempt: number;
  readonly runId: string;
  readonly createdAt: string;
}

interface LadderDbRow {
  ladder_id: string;
  name: string;
  template_id: string | null;
  spec_json: string;
  spec_sha256: string;
  cell_count: number;
  state: LabLadderState;
  cursor: number;
  cursor_attempt: number;
  terminal_reason: string | null;
  waiting: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

interface CellDbRow {
  ladder_id: string;
  ordinal: number;
  attempt: number;
  run_id: string;
  created_at: string;
}

function rowToLadder(row: LadderDbRow): LabLadderRow {
  return Object.freeze({
    ladderId: row.ladder_id,
    name: row.name,
    templateId: row.template_id,
    spec: JSON.parse(row.spec_json) as LabLadderSpec,
    specSha256: row.spec_sha256,
    cellCount: Number(row.cell_count),
    state: row.state,
    cursor: Number(row.cursor),
    cursorAttempt: Number(row.cursor_attempt),
    terminalReason: row.terminal_reason,
    waiting: row.waiting,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  });
}

function rowToCell(row: CellDbRow): LabLadderCellRun {
  return Object.freeze({
    ladderId: row.ladder_id,
    ordinal: Number(row.ordinal),
    attempt: Number(row.attempt),
    runId: row.run_id,
    createdAt: row.created_at,
  });
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

export function labLadderSpecSha256(spec: LabLadderSpec): string {
  return stableJsonSha256(spec);
}

/** Create a ladder, running at its first cell. */
export function insertLabLadder(input: {
  readonly ladderId: string;
  readonly name: string;
  readonly spec: LabLadderSpec;
  readonly createdAt: string;
}): LabLadderRow {
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO lab_ladders (
       ladder_id, name, template_id, spec_json, spec_sha256, cell_count,
       state, cursor, cursor_attempt, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'running', 0, 1, ?, ?)`,
  ).run(
    input.ladderId,
    input.name,
    input.spec.templateId,
    JSON.stringify(input.spec),
    labLadderSpecSha256(input.spec),
    input.spec.cells.length,
    input.createdAt,
    input.createdAt,
  );
  return readLabLadderForRunner(input.ladderId)!;
}

/** The writable-connection read the runner uses. */
export function readLabLadderForRunner(ladderId: string): LabLadderRow | null {
  const row = cockpitDb().prepare("SELECT * FROM lab_ladders WHERE ladder_id = ?").get(ladderId) as LadderDbRow | undefined;
  return row ? rowToLadder(row) : null;
}

/** The Run admitted for one attempt of one cell, or null when none was. */
export function readLabLadderCellRun(ladderId: string, ordinal: number, attempt: number): LabLadderCellRun | null {
  const row = cockpitDb().prepare(
    "SELECT * FROM lab_ladder_cells WHERE ladder_id = ? AND ordinal = ? AND attempt = ?",
  ).get(ladderId, ordinal, attempt) as CellDbRow | undefined;
  return row ? rowToCell(row) : null;
}

/** The latest attempt's Run of one cell (the one a finished cell stands on), or null. */
export function readLatestLabLadderCellRun(ladderId: string, ordinal: number): LabLadderCellRun | null {
  const row = cockpitDb().prepare(
    "SELECT * FROM lab_ladder_cells WHERE ladder_id = ? AND ordinal = ? ORDER BY attempt DESC LIMIT 1",
  ).get(ladderId, ordinal) as CellDbRow | undefined;
  return row ? rowToCell(row) : null;
}

/**
 * Record a cell's Run INSIDE the transaction that creates the Run. Throws,
 * rolling the whole admission back, when the ladder is no longer running at
 * exactly this cell and attempt, or when this attempt already has a Run.
 */
export function insertLabLadderCellInCurrentTransaction(input: {
  readonly ladderId: string;
  readonly ordinal: number;
  readonly attempt: number;
  readonly runId: string;
  readonly createdAt: string;
}): void {
  const db = cockpitDb();
  const ladder = db.prepare(
    "SELECT state, cursor, cursor_attempt FROM lab_ladders WHERE ladder_id = ?",
  ).get(input.ladderId) as { state: string; cursor: number; cursor_attempt: number } | undefined;
  if (!ladder) throw new Error(`No ladder ${input.ladderId}.`);
  if (ladder.state !== "running" || Number(ladder.cursor) !== input.ordinal || Number(ladder.cursor_attempt) !== input.attempt) {
    throw new Error(
      `LAB_LADDER_CURSOR_MOVED: the ladder is ${ladder.state} at cell ${Number(ladder.cursor) + 1} (attempt ${ladder.cursor_attempt}), not cell ${input.ordinal + 1} (attempt ${input.attempt}); nothing was admitted.`,
    );
  }
  /* The admission's own transaction is BEGIN IMMEDIATE, so this read and the insert below cannot interleave with another writer; the primary key is the backstop. */
  const taken = db.prepare(
    "SELECT run_id FROM lab_ladder_cells WHERE ladder_id = ? AND ordinal = ? AND attempt = ?",
  ).get(input.ladderId, input.ordinal, input.attempt) as { run_id: string } | undefined;
  if (taken) {
    throw new Error(
      `LAB_LADDER_CELL_TAKEN: cell ${input.ordinal + 1} (attempt ${input.attempt}) already has Run ${taken.run_id}; nothing was admitted.`,
    );
  }
  db.prepare(
    "INSERT INTO lab_ladder_cells (ladder_id, ordinal, attempt, run_id, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(input.ladderId, input.ordinal, input.attempt, input.runId, input.createdAt);
}

/** Move the cursor past a cell whose Run succeeded. Compare-and-set on the cursor. */
export function advanceLabLadder(ladderId: string, from: { readonly cursor: number; readonly attempt: number }, at: string): boolean {
  const result = cockpitDb().prepare(
    `UPDATE lab_ladders
        SET cursor = cursor + 1, cursor_attempt = 1, waiting = NULL, updated_at = ?
      WHERE ladder_id = ? AND cursor = ? AND cursor_attempt = ? AND state IN ('running', 'stopping')`,
  ).run(at, ladderId, from.cursor, from.attempt) as { changes?: number | bigint };
  return Number(result.changes ?? 0) === 1;
}

/** Write a terminal state, once: only a running or stopping ladder can be finished. */
export function finishLabLadder(ladderId: string, state: Exclude<LabLadderState, "running" | "stopping">, reason: string, at: string): boolean {
  const result = cockpitDb().prepare(
    `UPDATE lab_ladders
        SET state = ?, terminal_reason = ?, waiting = NULL, finished_at = ?, updated_at = ?
      WHERE ladder_id = ? AND state IN ('running', 'stopping')`,
  ).run(state, reason, at, at, ladderId) as { changes?: number | bigint };
  return Number(result.changes ?? 0) === 1;
}

/** Ask a running ladder to stop. False when it was not running. */
export function markLabLadderStopping(ladderId: string, at: string): boolean {
  const result = cockpitDb().prepare(
    "UPDATE lab_ladders SET state = 'stopping', updated_at = ? WHERE ladder_id = ? AND state = 'running'",
  ).run(at, ladderId) as { changes?: number | bigint };
  return Number(result.changes ?? 0) === 1;
}

/** Record (or clear) what the runner is waiting on. Written only when it changes. */
export function setLabLadderWaiting(ladderId: string, waiting: string | null, at: string): void {
  cockpitDb().prepare(
    `UPDATE lab_ladders SET waiting = ?, updated_at = ?
      WHERE ladder_id = ? AND state IN ('running', 'stopping') AND waiting IS NOT ?`,
  ).run(waiting, at, ladderId, waiting);
}

/**
 * Resume a stopped, halted or failed ladder at its cursor: the ARTIST'S
 * explicit choice, never the runner's. `nextAttempt` is the attempt the
 * cursor cell runs as (a new Run when its last one did not succeed).
 */
export function resumeLabLadderRow(ladderId: string, from: LabLadderState, nextAttempt: number, at: string): boolean {
  const result = cockpitDb().prepare(
    `UPDATE lab_ladders
        SET state = 'running', terminal_reason = NULL, waiting = NULL, finished_at = NULL,
            cursor_attempt = ?, updated_at = ?
      WHERE ladder_id = ? AND state = ?`,
  ).run(nextAttempt, at, ladderId, from) as { changes?: number | bigint };
  return Number(result.changes ?? 0) === 1;
}

/** Every running or stopping ladder, oldest first: what a starting server resumes and `/api/queue` lists. */
export function listActiveLabLadders(): readonly LabLadderRow[] {
  try {
    const rows = cockpitDb().prepare(
      "SELECT * FROM lab_ladders WHERE state IN ('running', 'stopping') ORDER BY created_at ASC",
    ).all() as LadderDbRow[];
    return Object.freeze(rows.map(rowToLadder));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

/* ------------------------------------------------------ page reads (pure) */

export function listLabLadders(limit = 50): readonly LabLadderRow[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      "SELECT * FROM lab_ladders ORDER BY created_at DESC LIMIT ?",
    ).all(Math.max(1, Math.min(200, Math.floor(limit))))) ?? [];
    return Object.freeze((rows as LadderDbRow[]).map(rowToLadder));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

export function readLabLadder(ladderId: string): LabLadderRow | null {
  try {
    const row = readExistingCockpitDb((db) => db.prepare("SELECT * FROM lab_ladders WHERE ladder_id = ?").get(ladderId));
    return row ? rowToLadder(row as LadderDbRow) : null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** One admitted attempt, joined to its Run's ledger state (one query for the whole ladder). */
export interface LabLadderCellRunState extends LabLadderCellRun {
  readonly status: string | null;
  readonly lastError: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  /** Null for a take deleted permanently, whatever its ledger row still says (its file is gone on purpose). */
  readonly output: LabRunListing["output"];
  /** The cell's take was moved to the Trash (still restorable), or deleted permanently: the grid says so. */
  readonly trashedAt: string | null;
  readonly purgedAt: string | null;
}

interface CellStateDbRow extends CellDbRow {
  status: string | null;
  last_error: string | null;
  started_at: string | null;
  finished_at: string | null;
  result_json: string | null;
  trashed_at: string | null;
  purged_at: string | null;
}

function parseResult(text: string | null): unknown {
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Every admitted attempt of every cell, in cell then attempt order, with its Run's state and whether its take
 * is in the Trash or deleted. A cell row outlives a deleted take on purpose (it is the ladder's cursor), so a
 * deleted take's cell answers no output, exactly as `readLabRun` does, and the grid draws it as deleted.
 */
export function listLabLadderCellRuns(ladderId: string): readonly LabLadderCellRunState[] {
  try {
    const rows = readExistingCockpitDb((db) => {
      /* A read never migrates: a database the Trash columns have not reached has nothing trashed. */
      const trash = labTrashColumns(db) ? "lab.trashed_at, lab.purged_at" : "NULL AS trashed_at, NULL AS purged_at";
      return db.prepare(
        `SELECT cell.*, run.status, run.last_error, run.started_at, run.finished_at, run.result_json, ${trash}
           FROM lab_ladder_cells AS cell
           LEFT JOIN cockpit_jobs AS run ON run.id = cell.run_id
           LEFT JOIN lab_runs AS lab ON lab.run_id = cell.run_id
          WHERE cell.ladder_id = ?
          ORDER BY cell.ordinal ASC, cell.attempt ASC`,
      ).all(ladderId);
    }) ?? [];
    return Object.freeze((rows as CellStateDbRow[]).map((row) => Object.freeze({
      ...rowToCell(row),
      status: row.status,
      lastError: row.last_error,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      output: row.purged_at ? null : labRunOutputOf(parseResult(row.result_json)),
      trashedAt: row.trashed_at ?? null,
      purgedAt: row.purged_at ?? null,
    })));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

/** How many cells of each ladder have a Run that succeeded (one query). */
export function countLabLadderCellsDone(): ReadonlyMap<string, number> {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT cell.ladder_id AS ladder_id, COUNT(DISTINCT cell.ordinal) AS done
         FROM lab_ladder_cells AS cell
         JOIN cockpit_jobs AS run ON run.id = cell.run_id
        WHERE run.status = 'succeeded'
        GROUP BY cell.ladder_id`,
    ).all()) ?? [];
    return new Map((rows as { ladder_id: string; done: number }[]).map((row) => [row.ladder_id, Number(row.done)]));
  } catch (error) {
    if (missingTable(error)) return new Map();
    throw error;
  }
}
