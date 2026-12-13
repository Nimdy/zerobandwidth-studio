import "server-only";

import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import type { LabWordReading } from "@/lib/lab/lab-word-test";

/**
 * THE WORD TEST'S READINGS (`lab_word_readings`, issue #241, Tier 2): for each cell Run of a Word test, what the
 * picture reader listed (and, before 2026-12-06, how many faces face_census.py counted), keyed by the ladder, the Run and the SHA-256 of
 * the exact instruction the reader was given. Written only by lib/projects/word-test-reading-server.ts, read by the
 * Word test's view. Evidence: no Lab admission reads it (tests/lab-prompt.test.mjs), and nothing promotes it into
 * the Word check's vocabulary; a human does that in a later change.
 */

interface ReadingRow {
  ladder_id: string;
  run_id: string;
  instruction_sha256: string;
  output_sha256: string;
  status: "read" | "failed";
  objects_json: string;
  faces_json: string;
  frames_json: string;
  text_run_id: string | null;
  error: string | null;
  created_at: string;
  /** The reader's own record's finish reason (lab_text_runs, joined): "length" when its answer was cut short. */
  reader_finish_reason?: string | null;
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

function rowToReading(row: ReadingRow): LabWordReading {
  return Object.freeze({
    ladderId: row.ladder_id,
    runId: row.run_id,
    instructionSha256: row.instruction_sha256,
    outputSha256: row.output_sha256,
    status: row.status,
    objects: Object.freeze(JSON.parse(row.objects_json) as LabWordReading["objects"]),
    faces: Object.freeze(JSON.parse(row.faces_json) as LabWordReading["faces"]),
    frames: Object.freeze(JSON.parse(row.frames_json) as LabWordReading["frames"]),
    textRunId: row.text_run_id,
    error: row.error,
    createdAt: row.created_at,
    cut: row.status === "read" && row.reader_finish_reason === "length",
  });
}

/** Record one cell's reading; a reading again of the same Run with the same instruction replaces a failed one. */
export function recordLabWordReading(reading: LabWordReading): LabWordReading {
  cockpitDb().prepare(
    `INSERT OR REPLACE INTO lab_word_readings (
       ladder_id, run_id, instruction_sha256, output_sha256, status, objects_json, faces_json, frames_json, text_run_id, error, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    reading.ladderId,
    reading.runId,
    reading.instructionSha256,
    reading.outputSha256,
    reading.status,
    JSON.stringify(reading.objects),
    JSON.stringify(reading.faces),
    JSON.stringify(reading.frames),
    reading.textRunId,
    reading.error,
    reading.createdAt,
  );
  return reading;
}

/**
 * Every reading of one ladder's cells, oldest first. Through the read-only connection; never creates the schema.
 *
 * A READING KEPT FROM A CUT-SHORT ANSWER (2026-11-22) is marked `cut` without a column of its own: it is a reading that
 * is "read" whose reader call (its `text_run_id` in lab_text_runs, kept for good) finished on "length", which only the
 * Word test's loop-aware reader (`labWordObjectsBeforeLoop`) turns into a reading. Older readings read as before.
 */
export function listLabWordReadings(ladderId: string): readonly LabWordReading[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT reading.*, reader.finish_reason AS reader_finish_reason
         FROM lab_word_readings AS reading
         LEFT JOIN lab_text_runs AS reader ON reader.text_run_id = reading.text_run_id
        WHERE reading.ladder_id = ?
        ORDER BY reading.created_at ASC, reading.run_id ASC`,
    ).all(ladderId)) as ReadingRow[] | null | undefined;
    return Object.freeze((rows ?? []).map(rowToReading));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}
