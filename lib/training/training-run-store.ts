import "server-only";

import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import type { TrainingRunStatus, TrainingSetSnapshot } from "@/lib/training/training-contract";
import type { TrainingRecipe } from "@/lib/training/training-recipes";
import type { PreviewPlan } from "@/lib/training/training-preview-plan";
import type { FrozenTrainingSetAudit } from "@/lib/training/training-set-audit-server";

/**
 * THE TRAINING RUN RECORD (issue #181; `subject_training_runs`).
 *
 * A row is created in the SAME transaction as the Run's first `training` job
 * (`createTrainingJob`'s initialize seam), frozen there: the set snapshot and
 * its digest, the recipe and its digest, the backend, the run folder, and the
 * preview plan with its digest (Training Studio B8). The selected Set audit
 * is frozen in record_json at Start (issue #185); worker record replacement
 * preserves it, including its absence on older Runs. Only
 * `status` and `record_json` change afterwards, and only the GPU worker's
 * training runner changes them (lib/training/training-job-server.ts): the
 * record is what the trainer ran on and what it made, written by the
 * Cockpit's own server path, never by a script against `data/`.
 *
 * Reads never create or migrate the database (AGENTS invariant 6).
 */

export interface TrainingRunRow {
  readonly runId: string;
  readonly setId: string;
  readonly setDigest: string;
  readonly manifest: TrainingSetSnapshot;
  readonly subjectId: string;
  readonly subjectName: string;
  readonly trigger: string;
  readonly recipeId: string;
  readonly recipeVersion: number;
  readonly recipeDigest: string;
  readonly recipe: TrainingRecipe;
  readonly backendId: string;
  readonly runDir: string;
  /** The preview plan frozen at Start (null: no previews), and its stable-JSON SHA-256. */
  readonly previewPlan: PreviewPlan | null;
  readonly previewPlanDigest: string | null;
  readonly status: Exclude<TrainingRunStatus, "stopping">;
  readonly record: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface RunDbRow {
  run_id: string;
  set_id: string;
  set_digest: string;
  manifest_json: string;
  subject_id: string;
  subject_name: string;
  trigger_word: string;
  recipe_id: string;
  recipe_version: number;
  recipe_digest: string;
  recipe_json: string;
  backend_id: string;
  run_dir: string;
  preview_plan_json: string | null;
  preview_plan_digest: string | null;
  status: TrainingRunRow["status"];
  record_json: string;
  created_at: string;
  updated_at: string;
}

function rowToRun(row: RunDbRow): TrainingRunRow {
  return Object.freeze({
    runId: row.run_id,
    setId: row.set_id,
    setDigest: row.set_digest,
    manifest: JSON.parse(row.manifest_json) as TrainingSetSnapshot,
    subjectId: row.subject_id,
    subjectName: row.subject_name,
    trigger: row.trigger_word,
    recipeId: row.recipe_id,
    recipeVersion: Number(row.recipe_version),
    recipeDigest: row.recipe_digest,
    recipe: JSON.parse(row.recipe_json) as TrainingRecipe,
    backendId: row.backend_id,
    runDir: row.run_dir,
    previewPlan: row.preview_plan_json ? Object.freeze(JSON.parse(row.preview_plan_json) as PreviewPlan) : null,
    previewPlanDigest: row.preview_plan_digest ?? null,
    status: row.status,
    record: Object.freeze(JSON.parse(row.record_json) as Record<string, unknown>),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

export interface NewTrainingRun {
  readonly continuation?: import("@/lib/training/training-continuation").TrainingContinuation;
  readonly runId: string;
  readonly setId: string;
  readonly setDigest: string;
  readonly manifest: TrainingSetSnapshot;
  readonly recipe: TrainingRecipe;
  readonly recipeDigest: string;
  readonly backendId: string;
  readonly runDir: string;
  readonly previewPlan: PreviewPlan | null;
  readonly previewPlanDigest: string | null;
  /** Server-verified advisory evidence, frozen at Start; absent only for older writers. */
  readonly setAudit?: FrozenTrainingSetAudit;
}

/** Inside `createTrainingJob`'s transaction: the frozen row, status queued. */
export function insertTrainingRunInCurrentTransaction(input: NewTrainingRun, at: string): void {
  cockpitDb().prepare(
    `INSERT INTO subject_training_runs (
       run_id, set_id, set_digest, manifest_json, subject_id, subject_name, trigger_word,
       recipe_id, recipe_version, recipe_digest, recipe_json, backend_id, run_dir,
       preview_plan_json, preview_plan_digest, status, record_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
  ).run(
    input.runId, input.setId, input.setDigest, JSON.stringify(input.manifest), input.manifest.subjectId,
    input.manifest.subjectName, input.manifest.trigger, input.recipe.id, input.recipe.version, input.recipeDigest,
    JSON.stringify(input.recipe), input.backendId, input.runDir,
    input.previewPlan ? JSON.stringify(input.previewPlan) : null, input.previewPlan ? input.previewPlanDigest : null,
    JSON.stringify({ ...(input.setAudit === undefined ? {} : { setAudit: input.setAudit }), ...(input.continuation ? { continuation: input.continuation } : {}) }), at, at,
  );
}

/** Inside a resume's `createTrainingJob` transaction: the run is queued again, only from stopped or failed. */
export function requeueTrainingRunInCurrentTransaction(runId: string, at: string): void {
  const changed = cockpitDb().prepare(
    `UPDATE subject_training_runs SET status = 'queued', updated_at = ?
     WHERE run_id = ? AND status IN ('stopped', 'failed')`,
  ).run(at, runId);
  if (changed.changes !== 1) throw new Error("Only a stopped or failed training run can be resumed.");
}

/** The worker replaces mutable evidence; only Start can bind a Set audit. Readers never merge or backfill it. */
export function writeTrainingRunRecord(runId: string, status: TrainingRunRow["status"], record: Readonly<Record<string, unknown>>, at: string = new Date().toISOString()): boolean {
  const next = JSON.stringify(record);
  // One atomic write preserves the original report AND original absence. A
  // later attempt cannot claim a newly read audit was evidence at Start.
  const changed = cockpitDb().prepare(
    `UPDATE subject_training_runs SET status = ?, record_json = CASE WHEN json_type(record_json, '$.continuation') IS NULL
       THEN json_remove(CASE
       WHEN json_type(record_json, '$.setAudit') IS NULL THEN json_remove(?, '$.setAudit')
       ELSE json_set(?, '$.setAudit', json_extract(record_json, '$.setAudit'))
     END, '$.continuation')
       ELSE json_set(CASE WHEN json_type(record_json, '$.setAudit') IS NULL THEN json_remove(?, '$.setAudit') ELSE json_set(?, '$.setAudit', json_extract(record_json, '$.setAudit')) END, '$.continuation', json_extract(record_json, '$.continuation')) END, updated_at = ? WHERE run_id = ?`,
  ).run(status, next, next, next, next, at, runId);
  return changed.changes === 1;
}

/** The worker's status write, leaving the record as it is. */
export function setTrainingRunStatus(runId: string, status: TrainingRunRow["status"], at: string = new Date().toISOString()): boolean {
  const changed = cockpitDb().prepare("UPDATE subject_training_runs SET status = ?, updated_at = ? WHERE run_id = ?").run(status, at, runId);
  return changed.changes === 1;
}

/** On the writable connection: the worker and the enqueue path read the row they are about to change. */
/** How many training runs a set has had, of any status: each one's adapters answer to the set's trigger as it was. */
export function countTrainingRunsForSet(setId: string): number {
  return (cockpitDb().prepare("SELECT COUNT(*) AS n FROM subject_training_runs WHERE set_id = ?").get(setId) as { n: number }).n;
}

export function readTrainingRunForWrite(runId: string): TrainingRunRow | null {
  const row = cockpitDb().prepare("SELECT * FROM subject_training_runs WHERE run_id = ?").get(runId) as RunDbRow | undefined;
  return row ? rowToRun(row) : null;
}

export function readTrainingRun(runId: string): TrainingRunRow | null {
  try {
    const row = readExistingCockpitDb((db) => db.prepare("SELECT * FROM subject_training_runs WHERE run_id = ?").get(runId));
    return row ? rowToRun(row as RunDbRow) : null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

export function listTrainingRuns(limit = 50): readonly TrainingRunRow[] {
  const bounded = Math.max(1, Math.min(200, Math.floor(limit)));
  try {
    const rows = readExistingCockpitDb((db) => db.prepare("SELECT * FROM subject_training_runs ORDER BY created_at DESC, rowid DESC LIMIT ?").all(bounded)) ?? [];
    return Object.freeze((rows as RunDbRow[]).map(rowToRun));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}
