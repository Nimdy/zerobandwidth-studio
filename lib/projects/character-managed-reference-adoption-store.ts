import "server-only";

import {
  parseStoredCharacterManagedReferenceAdoptionRecordJson,
  type CharacterManagedReferenceAdoptionRecord,
} from "@/lib/projects/character-managed-reference-adoption-record";
import {
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";

interface AdoptionRow {
  schema_version: number;
  adoption_id: string;
  adoption_sha256: string;
  character_id: string;
  target_view: string;
  character_revision: string;
  source_snapshot_sha256: string;
  prior_target_slot_snapshot_sha256: string;
  candidate_id: string;
  candidate_sha256: string;
  acceptance_id: string;
  acceptance_sha256: string;
  run_id: string;
  output_candidate_sha256: string;
  output_receipt_event_id: string;
  artifact_sha256: string;
  byte_length: number;
  output_ref_json: string;
  human_review_event_id: string;
  human_review_payload_sha256: string;
  archive_version_id: string | null;
  adopter_id: string;
  adoption_json: string;
  adopted_at: string;
}

export interface CharacterManagedReferenceAdoptionReadableDatabase {
  prepare(sql: string): {
    get(...values: unknown[]): unknown;
  };
}

export interface CharacterManagedReferenceAdoptionSqliteDatabase
  extends CharacterManagedReferenceAdoptionReadableDatabase {
  prepare(sql: string): {
    get(...values: unknown[]): unknown;
    run(...values: unknown[]): {
      changes: number;
      lastInsertRowid: number | bigint;
    };
  };
}

export class CharacterManagedReferenceAdoptionStoreError extends Error {
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(input: {
    definition: CharacterManagedReferenceRecipe;
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterManagedReferenceAdoptionStoreError";
    this.targetView = input.definition.targetView;
  }
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: evidence written under a version
  // is read, reviewed and adopted under that version, never a definition from
  // outside the catalog (2026-09-05).
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new Error(
      "Managed Character reference adoption persistence requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function storeError(
  definition: CharacterManagedReferenceRecipe,
  message: string,
): CharacterManagedReferenceAdoptionStoreError {
  return new CharacterManagedReferenceAdoptionStoreError({ definition, message });
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

function parseRow<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  row: AdoptionRow,
): CharacterManagedReferenceAdoptionRecord<TDefinition> {
  const adoption = parseStoredCharacterManagedReferenceAdoptionRecordJson(
    definition,
    row.adoption_json,
  );
  if (
    !adoption
    || row.schema_version !== adoption.version
    || row.adoption_id !== adoption.id
    || row.adoption_sha256 !== adoption.adoptionSha256
    || row.character_id !== adoption.characterId
    || row.target_view !== adoption.targetView
    || row.character_revision !== adoption.characterRevision
    || row.source_snapshot_sha256 !== adoption.sourceSnapshotSha256
    || row.prior_target_slot_snapshot_sha256
      !== adoption.priorTargetSlotSnapshotSha256
    || row.candidate_id !== adoption.candidateId
    || row.candidate_sha256 !== adoption.candidateSha256
    || row.acceptance_id !== adoption.acceptanceId
    || row.acceptance_sha256 !== adoption.acceptanceSha256
    || row.run_id !== adoption.runId
    || row.output_candidate_sha256 !== adoption.outputCandidateSha256
    || row.output_receipt_event_id !== adoption.outputReceiptEventId
    || row.artifact_sha256 !== adoption.output.sha256
    || row.byte_length !== adoption.output.byteLength
    || row.output_ref_json !== JSON.stringify(adoption.output.ref)
    || row.human_review_event_id !== adoption.humanReviewEventId
    || row.human_review_payload_sha256 !== adoption.humanReviewPayloadSha256
    || row.archive_version_id !== adoption.archiveVersionId
    || row.adopter_id !== adoption.adopterId
    || row.adopted_at !== adoption.adoptedAt
  ) {
    throw storeError(
      definition,
      `Stored ${subject(definition)} reviewed adoption is malformed or cross-linked incorrectly.`,
    );
  }
  return adoption;
}

const SELECT_ADOPTION = `
  SELECT schema_version, adoption_id, adoption_sha256, character_id,
         target_view, character_revision, source_snapshot_sha256,
         prior_target_slot_snapshot_sha256, candidate_id, candidate_sha256,
         acceptance_id, acceptance_sha256, run_id,
         output_candidate_sha256, output_receipt_event_id, artifact_sha256,
         byte_length, output_ref_json, human_review_event_id,
         human_review_payload_sha256, archive_version_id, adopter_id,
         adoption_json, adopted_at
    FROM character_reference_reviewed_adoptions
`;

export function readCharacterManagedReferenceAdoptionFromDb<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  db: CharacterManagedReferenceAdoptionReadableDatabase,
  runId: string,
): CharacterManagedReferenceAdoptionRecord<TDefinition> | null {
  exactDefinition(definition);
  const row = db.prepare(
    `${SELECT_ADOPTION} WHERE run_id = ? AND target_view = ?`,
  ).get(runId, definition.targetView) as AdoptionRow | undefined;
  return row ? parseRow(definition, row) : null;
}

/** Pure read: it never creates a database or applies schema. */
export function readCharacterManagedReferenceAdoption<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  runId: string,
): CharacterManagedReferenceAdoptionRecord<TDefinition> | null {
  exactDefinition(definition);
  try {
    return readExistingCockpitDb((db) =>
      readCharacterManagedReferenceAdoptionFromDb(
        definition,
        db,
        runId,
      )) ?? null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** Append one validated adoption inside the caller-owned transaction. */
export function insertCharacterManagedReferenceAdoptionWithinTransaction<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  db: CharacterManagedReferenceAdoptionSqliteDatabase,
  value: CharacterManagedReferenceAdoptionRecord<TDefinition>,
): CharacterManagedReferenceAdoptionRecord<TDefinition> {
  exactDefinition(definition);
  const adoption = parseStoredCharacterManagedReferenceAdoptionRecordJson(
    definition,
    JSON.stringify(value),
  );
  if (!adoption) {
    throw storeError(
      definition,
      `Refusing malformed ${subject(definition)} reviewed adoption evidence.`,
    );
  }
  db.prepare(
    `INSERT INTO character_reference_reviewed_adoptions (
       schema_version, adoption_id, adoption_sha256, character_id,
       target_view, character_revision, source_snapshot_sha256,
       prior_target_slot_snapshot_sha256, candidate_id, candidate_sha256,
       acceptance_id, acceptance_sha256, run_id,
       output_candidate_sha256, output_receipt_event_id, artifact_sha256,
       byte_length, output_ref_json, human_review_event_id,
       human_review_payload_sha256, archive_version_id, adopter_id,
       adoption_json, adopted_at
     ) VALUES (
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     )`,
  ).run(
    adoption.version,
    adoption.id,
    adoption.adoptionSha256,
    adoption.characterId,
    adoption.targetView,
    adoption.characterRevision,
    adoption.sourceSnapshotSha256,
    adoption.priorTargetSlotSnapshotSha256,
    adoption.candidateId,
    adoption.candidateSha256,
    adoption.acceptanceId,
    adoption.acceptanceSha256,
    adoption.runId,
    adoption.outputCandidateSha256,
    adoption.outputReceiptEventId,
    adoption.output.sha256,
    adoption.output.byteLength,
    JSON.stringify(adoption.output.ref),
    adoption.humanReviewEventId,
    adoption.humanReviewPayloadSha256,
    adoption.archiveVersionId,
    adoption.adopterId,
    JSON.stringify(adoption),
    adoption.adoptedAt,
  );
  const persisted = readCharacterManagedReferenceAdoptionFromDb(
    definition,
    db,
    adoption.runId,
  );
  if (!persisted || persisted.adoptionSha256 !== adoption.adoptionSha256) {
    throw storeError(
      definition,
      `${subject(definition)} reviewed adoption append was not persisted exactly.`,
    );
  }
  return persisted;
}
