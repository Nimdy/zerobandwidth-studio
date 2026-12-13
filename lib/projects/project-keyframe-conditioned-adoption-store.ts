import "server-only";

import {
  parseStoredProjectKeyframeConditionedAdoptionRecordJson,
  type ProjectKeyframeConditionedAdoptionRecord,
} from "@/lib/projects/project-keyframe-conditioned-adoption-record";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";

interface AdoptionRow {
  schema_version: number;
  record_sha256: string;
  command_id: string;
  command_sha256: string;
  project_id: string;
  shot_id: string;
  run_id: string;
  source_sha256: string;
  output_candidate_sha256: string;
  output_receipt_event_id: string;
  artifact_sha256: string;
  byte_length: number;
  output_ref_json: string;
  human_review_event_id: string;
  human_review_payload_sha256: string;
  adopter_id: string;
  adoption_json: string;
  adopted_at: string;
}

export interface ProjectKeyframeConditionedAdoptionReadableDatabase {
  prepare(sql: string): {
    get(...values: unknown[]): unknown;
  };
}

export interface ProjectKeyframeConditionedAdoptionSqliteDatabase
  extends ProjectKeyframeConditionedAdoptionReadableDatabase {
  prepare(sql: string): {
    get(...values: unknown[]): unknown;
    run(...values: unknown[]): {
      changes: number;
      lastInsertRowid: number | bigint;
    };
  };
}

export class ProjectKeyframeConditionedAdoptionStoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProjectKeyframeConditionedAdoptionStoreError";
  }
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

function parseRow(row: AdoptionRow): ProjectKeyframeConditionedAdoptionRecord {
  const adoption = parseStoredProjectKeyframeConditionedAdoptionRecordJson(
    row.adoption_json,
  );
  const command = adoption?.command;
  if (
    !adoption
    || !command
    || row.schema_version !== adoption.version
    || row.record_sha256 !== adoption.recordSha256
    || row.command_id !== command.commandId
    || row.command_sha256 !== command.commandSha256
    || row.project_id !== command.projectId
    || row.shot_id !== command.shotId
    || row.run_id !== command.runId
    || row.source_sha256 !== command.sourceSha256
    || row.output_candidate_sha256 !== command.outputCandidateSha256
    || row.output_receipt_event_id !== command.outputReceiptEventId
    || row.artifact_sha256 !== adoption.output.sha256
    || row.byte_length !== adoption.output.byteLength
    || row.output_ref_json !== JSON.stringify(adoption.output.ref)
    || row.human_review_event_id !== command.humanReviewEventId
    || row.human_review_payload_sha256 !== command.humanReviewPayloadSha256
    || row.adopter_id !== command.adopterId
    || row.adopted_at !== adoption.adoptedAt
  ) {
    throw new ProjectKeyframeConditionedAdoptionStoreError(
      "Stored reviewed conditioned project-keyframe adoption is malformed or cross-linked incorrectly.",
    );
  }
  return adoption;
}

const SELECT_ADOPTION = `
  SELECT schema_version, record_sha256, command_id, command_sha256,
         project_id, shot_id, run_id, source_sha256,
         output_candidate_sha256, output_receipt_event_id, artifact_sha256,
         byte_length, output_ref_json, human_review_event_id,
         human_review_payload_sha256, adopter_id, adoption_json, adopted_at
    FROM project_keyframe_reviewed_adoptions
`;

export function readProjectKeyframeConditionedAdoptionFromDb(
  db: ProjectKeyframeConditionedAdoptionReadableDatabase,
  runId: string,
): ProjectKeyframeConditionedAdoptionRecord | null {
  const row = db.prepare(
    `${SELECT_ADOPTION} WHERE run_id = ?`,
  ).get(runId) as AdoptionRow | undefined;
  return row ? parseRow(row) : null;
}

/** Pure read: it never creates a database or applies schema. */
export function readProjectKeyframeConditionedAdoption(
  runId: string,
): ProjectKeyframeConditionedAdoptionRecord | null {
  try {
    return readExistingCockpitDb((db) =>
      readProjectKeyframeConditionedAdoptionFromDb(db, runId)) ?? null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** Append one already-validated authorization on the caller-owned transaction. */
export function insertProjectKeyframeConditionedAdoptionWithinTransaction(
  db: ProjectKeyframeConditionedAdoptionSqliteDatabase,
  value: ProjectKeyframeConditionedAdoptionRecord,
): ProjectKeyframeConditionedAdoptionRecord {
  const adoption = parseStoredProjectKeyframeConditionedAdoptionRecordJson(
    JSON.stringify(value),
  );
  if (!adoption) {
    throw new ProjectKeyframeConditionedAdoptionStoreError(
      "Refusing malformed reviewed conditioned project-keyframe adoption evidence.",
    );
  }
  const command = adoption.command;
  db.prepare(
    `INSERT INTO project_keyframe_reviewed_adoptions (
       schema_version, record_sha256, command_id, command_sha256,
       project_id, shot_id, run_id, source_sha256,
       output_candidate_sha256, output_receipt_event_id, artifact_sha256,
       byte_length, output_ref_json, human_review_event_id,
       human_review_payload_sha256, adopter_id, adoption_json, adopted_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    adoption.version,
    adoption.recordSha256,
    command.commandId,
    command.commandSha256,
    command.projectId,
    command.shotId,
    command.runId,
    command.sourceSha256,
    command.outputCandidateSha256,
    command.outputReceiptEventId,
    adoption.output.sha256,
    adoption.output.byteLength,
    JSON.stringify(adoption.output.ref),
    command.humanReviewEventId,
    command.humanReviewPayloadSha256,
    command.adopterId,
    JSON.stringify(adoption),
    adoption.adoptedAt,
  );
  const persisted = readProjectKeyframeConditionedAdoptionFromDb(
    db,
    command.runId,
  );
  if (!persisted || persisted.recordSha256 !== adoption.recordSha256) {
    throw new ProjectKeyframeConditionedAdoptionStoreError(
      "Reviewed conditioned project-keyframe adoption was not persisted exactly.",
    );
  }
  return persisted;
}
