import "server-only";

import {
  characterManagedReferenceProofMatchesCandidate,
  parseStoredCharacterManagedReferenceAcceptanceJson,
  parseStoredCharacterManagedReferenceCandidateJson,
} from "@/lib/projects/character-managed-reference-candidate-record";
import type {
  CharacterHeadshotCandidate,
  CharacterHeadshotCandidateAcceptance,
  CharacterManagedReferenceCandidate,
  CharacterManagedReferenceCandidateAcceptance,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  parseStoredCharacterManagedReferenceOutputCandidateJson,
  type CharacterHeadshotOutputCandidate,
  type CharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceRecipeIsLive,
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
  characterManagedReferenceRecipeForIdentity,
} from "@/lib/projects/character-managed-reference-recipe";
import { cockpitDb } from "@/lib/server/sqlite";
import {
  readExistingCockpitDb,
  type ReadOnlySqliteDatabase,
} from "@/lib/server/sqlite-read-only";

interface CandidateRow {
  candidate_id: string;
  candidate_sha256: string;
  character_id: string;
  target_view: string;
  character_revision: string;
  source_snapshot_sha256: string;
  target_slot_snapshot_sha256: string;
  exact_prompt_sha256: string;
  intent_sha256: string;
  workflow_package_revision: string;
  source_graph_sha256: string;
  model_manifest_sha256: string;
  operational_status_at_issue: string;
  candidate_json: string;
  issued_at: string;
}

interface AcceptanceRow {
  acceptance_id: string;
  acceptance_sha256: string;
  candidate_id: string;
  candidate_sha256: string;
  character_id: string;
  target_view: string;
  character_revision: string;
  source_snapshot_sha256: string;
  target_slot_snapshot_sha256: string;
  exact_prompt_sha256: string;
  intent_sha256: string;
  acceptance_json: string;
  accepted_at: string;
}

interface OutputCandidateRow {
  run_id: string;
  output_candidate_sha256: string;
  character_id: string;
  target_view: string;
  candidate_id: string;
  candidate_sha256: string;
  acceptance_id: string;
  acceptance_sha256: string;
  output_receipt_event_id: string;
  artifact_sha256: string;
  byte_length: number;
  output_ref_json: string;
  output_candidate_json: string;
  settled_at: string;
}

export class CharacterManagedReferenceEvidenceStoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterManagedReferenceEvidenceStoreError";
  }
}

export class CharacterManagedReferenceCandidateSupersededError
  extends CharacterManagedReferenceEvidenceStoreError {
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(definition: CharacterManagedReferenceRecipe) {
    super(
      `${subject(definition)} producer acceptance requires the latest immutable candidate.`,
    );
    this.name = "CharacterManagedReferenceCandidateSupersededError";
    this.targetView = definition.targetView;
  }
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  if (!characterManagedReferenceRecipeIsLive(definition)) {
    throw new CharacterManagedReferenceEvidenceStoreError(
      "Managed Character reference persistence requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

/** A read may run under a retired version from the closed catalog; a write may not. */
function cataloguedDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new CharacterManagedReferenceEvidenceStoreError(
      "Managed Character reference evidence reads require a Recipe definition from the closed catalog.",
    );
  }
  return definition;
}

/**
 * THE VERSION A CANDIDATE WAS ISSUED UNDER (2026-09-05). The ledger row
 * carries the Recipe identity the candidate was made with; the closed catalog
 * turns it back into the definition, live or retired, so a review, a run
 * projection and an adoption read the evidence under the version that wrote
 * it (its epoch, its prompt, its digests). Null when the row is unknown or
 * its version is not catalogued for this target.
 */
export function characterManagedReferenceCandidateDefinition<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  candidateId: string,
): CharacterManagedReferenceRecipe | null {
  cataloguedDefinition(definition);
  let row: { recipe_id: unknown; recipe_version: unknown } | undefined;
  try {
    row = readExistingCockpitDb((db) => db.prepare(
      `SELECT json_extract(candidate_json, '$.recipe.id') AS recipe_id,
              json_extract(candidate_json, '$.recipe.version') AS recipe_version
         FROM character_reference_candidates
        WHERE candidate_id = ? AND target_view = ?
        LIMIT 1`,
    ).get(candidateId, definition.targetView) as { recipe_id: unknown; recipe_version: unknown } | undefined) ?? undefined;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
  if (!row) return null;
  const own = characterManagedReferenceRecipeForIdentity({
    id: row.recipe_id,
    version: row.recipe_version === null || row.recipe_version === undefined ? undefined : String(row.recipe_version),
  });
  return own && own.targetView === definition.targetView ? own : null;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

function parsedCandidateRow<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  row: CandidateRow,
): CharacterManagedReferenceCandidate<TDefinition> {
  const candidate = parseStoredCharacterManagedReferenceCandidateJson(
    definition,
    row.candidate_json,
  );
  if (
    !candidate
    || row.candidate_id !== candidate.id
    || row.candidate_sha256 !== candidate.candidateSha256
    || row.character_id !== candidate.characterId
    || row.target_view !== candidate.targetView
    || row.character_revision !== candidate.characterRevision
    || row.source_snapshot_sha256 !== candidate.sourceSnapshotSha256
    || row.target_slot_snapshot_sha256 !== candidate.targetSlotSnapshotSha256
    || row.exact_prompt_sha256 !== candidate.intent.exactPromptSha256
    || row.intent_sha256 !== candidate.intentSha256
    || row.workflow_package_revision !== candidate.package.revisionId
    || row.source_graph_sha256 !== candidate.package.sourceGraphSha256
    || row.model_manifest_sha256 !== candidate.package.modelManifestSha256
    || row.operational_status_at_issue
      !== candidate.package.operationalStatusAtIssue
    || row.issued_at !== candidate.issuedAt
  ) {
    throw new CharacterManagedReferenceEvidenceStoreError(
      `Stored ${subject(definition)} candidate evidence is malformed or cross-linked incorrectly.`,
    );
  }
  return candidate;
}

function parsedAcceptanceRow<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  row: AcceptanceRow,
): CharacterManagedReferenceCandidateAcceptance<TDefinition> {
  const acceptance = parseStoredCharacterManagedReferenceAcceptanceJson(
    definition,
    row.acceptance_json,
  );
  if (
    !acceptance
    || row.acceptance_id !== acceptance.id
    || row.acceptance_sha256 !== acceptance.acceptanceSha256
    || row.candidate_id !== acceptance.candidateId
    || row.candidate_sha256 !== acceptance.candidateSha256
    || row.character_id !== acceptance.characterId
    || row.target_view !== acceptance.targetView
    || row.character_revision !== acceptance.characterRevision
    || row.source_snapshot_sha256 !== acceptance.sourceSnapshotSha256
    || row.target_slot_snapshot_sha256 !== acceptance.targetSlotSnapshotSha256
    || row.exact_prompt_sha256 !== acceptance.exactPromptSha256
    || row.intent_sha256 !== acceptance.intentSha256
    || row.accepted_at !== acceptance.acceptedAt
  ) {
    throw new CharacterManagedReferenceEvidenceStoreError(
      `Stored ${subject(definition)} producer acceptance is malformed or cross-linked incorrectly.`,
    );
  }
  return acceptance;
}

function parsedOutputCandidateRow<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  row: OutputCandidateRow,
): CharacterManagedReferenceOutputCandidate<TDefinition> {
  const candidate = parseStoredCharacterManagedReferenceOutputCandidateJson(
    definition,
    row.output_candidate_json,
  );
  if (
    !candidate
    || row.run_id !== candidate.runId
    || row.output_candidate_sha256 !== candidate.outputCandidateSha256
    || row.character_id !== candidate.characterId
    || row.target_view !== candidate.targetView
    || row.candidate_id !== candidate.candidateId
    || row.candidate_sha256 !== candidate.candidateSha256
    || row.acceptance_id !== candidate.acceptanceId
    || row.acceptance_sha256 !== candidate.acceptanceSha256
    || row.output_receipt_event_id !== candidate.outputReceiptEventId
    || row.artifact_sha256 !== candidate.artifact.sha256
    || row.byte_length !== candidate.artifact.byteLength
    || row.output_ref_json !== JSON.stringify(candidate.artifact.ref)
    || row.settled_at !== candidate.settledAt
  ) {
    throw new CharacterManagedReferenceEvidenceStoreError(
      `Stored ${subject(definition)} output candidate is malformed or cross-linked incorrectly.`,
    );
  }
  return candidate;
}

function candidateByIdFromDb<TDefinition extends CharacterManagedReferenceRecipe>(
  db: Pick<ReadOnlySqliteDatabase, "prepare">,
  definition: TDefinition,
  candidateId: string,
): CharacterManagedReferenceCandidate<TDefinition> | null {
  const row = db.prepare(
    `SELECT candidate_id, candidate_sha256, character_id, target_view,
            character_revision, source_snapshot_sha256,
            target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256,
            workflow_package_revision, source_graph_sha256,
            model_manifest_sha256, operational_status_at_issue,
            candidate_json, issued_at
       FROM character_reference_candidates
      WHERE candidate_id = ? AND target_view = ?`,
  ).get(candidateId, definition.targetView) as CandidateRow | undefined;
  return row ? parsedCandidateRow(definition, row) : null;
}

function latestCandidateFromDb<TDefinition extends CharacterManagedReferenceRecipe>(
  db: Pick<ReadOnlySqliteDatabase, "prepare">,
  definition: TDefinition,
  characterId: string,
): CharacterManagedReferenceCandidate<TDefinition> | null {
  const row = db.prepare(
    `SELECT candidate_id, candidate_sha256, character_id, target_view,
            character_revision, source_snapshot_sha256,
            target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256,
            workflow_package_revision, source_graph_sha256,
            model_manifest_sha256, operational_status_at_issue,
            candidate_json, issued_at
       FROM character_reference_candidates
      WHERE character_id = ? AND target_view = ?
        AND json_extract(candidate_json, '$.recipe.id') = ?
        AND json_extract(candidate_json, '$.recipe.version') = ?
      ORDER BY sequence DESC
      LIMIT 1`,
  ).get(
    characterId,
    definition.targetView,
    definition.recipe.id,
    definition.recipe.version,
  ) as CandidateRow | undefined;
  return row ? parsedCandidateRow(definition, row) : null;
}

function acceptanceByCandidateFromDb<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  db: Pick<ReadOnlySqliteDatabase, "prepare">,
  definition: TDefinition,
  candidateId: string,
): CharacterManagedReferenceCandidateAcceptance<TDefinition> | null {
  const row = db.prepare(
    `SELECT acceptance_id, acceptance_sha256, candidate_id, candidate_sha256,
            character_id, target_view, character_revision,
            source_snapshot_sha256, target_slot_snapshot_sha256,
            exact_prompt_sha256, intent_sha256, acceptance_json, accepted_at
       FROM character_reference_candidate_acceptances
      WHERE candidate_id = ? AND target_view = ?`,
  ).get(candidateId, definition.targetView) as AcceptanceRow | undefined;
  return row ? parsedAcceptanceRow(definition, row) : null;
}

function outputCandidateByRunFromDb<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  db: Pick<ReadOnlySqliteDatabase, "prepare">,
  definition: TDefinition,
  runId: string,
): CharacterManagedReferenceOutputCandidate<TDefinition> | null {
  const row = db.prepare(
    `SELECT run_id, output_candidate_sha256, character_id, target_view,
            candidate_id, candidate_sha256, acceptance_id, acceptance_sha256,
            output_receipt_event_id, artifact_sha256, byte_length,
            output_ref_json, output_candidate_json, settled_at
       FROM character_reference_output_candidates
      WHERE run_id = ? AND target_view = ?`,
  ).get(runId, definition.targetView) as OutputCandidateRow | undefined;
  return row ? parsedOutputCandidateRow(definition, row) : null;
}

function assertAcceptanceCrossLink<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>,
  candidate: CharacterManagedReferenceCandidate<TDefinition>,
): void {
  const proof = {
    candidateId: acceptance.candidateId,
    candidateSha256: acceptance.candidateSha256,
    exactPromptSha256: acceptance.exactPromptSha256,
    intentSha256: acceptance.intentSha256,
    sourceSnapshotSha256: acceptance.sourceSnapshotSha256,
    targetSlotSnapshotSha256: acceptance.targetSlotSnapshotSha256,
    characterRevision: acceptance.characterRevision,
  };
  if (
    acceptance.characterId !== candidate.characterId
    || acceptance.targetView !== candidate.targetView
    || !characterManagedReferenceProofMatchesCandidate(
      definition,
      proof,
      candidate,
    )
  ) {
    throw new CharacterManagedReferenceEvidenceStoreError(
      `${subject(definition)} producer acceptance does not match its immutable candidate.`,
    );
  }
}

/** Pure read: a missing database/table is ordinary no-candidate state. */
/**
 * The newest candidate for this target issued under a version of this Recipe
 * OTHER than the live one, as the ledger holds it: identity and issue time,
 * plus the record parsed under its own retired definition when the history
 * catalog still knows it. The projection shows it so a bump never blanks a
 * tile; nothing here can authorize a Run.
 */
export function latestRetiredCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
): Readonly<{
  candidateId: string;
  recipeVersion: string;
  issuedAt: string;
  sequence: number;
  candidate: CharacterManagedReferenceCandidate<CharacterManagedReferenceRecipe> | null;
}> | null {
  cataloguedDefinition(definition);
  let row: (CandidateRow & { sequence: number; recipe_version: string }) | undefined;
  try {
    row = readExistingCockpitDb((db) => db.prepare(
    `SELECT candidate_id, candidate_sha256, character_id, target_view,
            character_revision, source_snapshot_sha256,
            target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256,
            workflow_package_revision, source_graph_sha256,
            model_manifest_sha256, operational_status_at_issue,
            candidate_json, issued_at, sequence,
            json_extract(candidate_json, '$.recipe.version') AS recipe_version
       FROM character_reference_candidates
      WHERE character_id = ? AND target_view = ?
        AND json_extract(candidate_json, '$.recipe.id') = ?
        AND json_extract(candidate_json, '$.recipe.version') != ?
      ORDER BY sequence DESC
      LIMIT 1`,
  ).get(
    characterId,
    definition.targetView,
    definition.recipe.id,
    definition.recipe.version,
    ) as (CandidateRow & { sequence: number; recipe_version: string }) | undefined) ?? undefined;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
  if (!row) return null;
  const own = characterManagedReferenceRecipeForIdentity({
    id: definition.recipe.id,
    version: String(row.recipe_version),
  });
  return Object.freeze({
    candidateId: row.candidate_id,
    recipeVersion: String(row.recipe_version),
    issuedAt: row.issued_at,
    sequence: Number(row.sequence),
    candidate: own ? parsedCandidateRow(own, row) : null,
  });
}

export function latestCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
): CharacterManagedReferenceCandidate<TDefinition> | null {
  cataloguedDefinition(definition);
  try {
    return readExistingCockpitDb((db) =>
      latestCandidateFromDb(db, definition, characterId)) ?? null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** Pure read: no schema initialization, migration, receipt, or Run creation. */
export function readCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  candidateId: string,
): CharacterManagedReferenceCandidate<TDefinition> | null {
  cataloguedDefinition(definition);
  try {
    return readExistingCockpitDb((db) =>
      candidateByIdFromDb(db, definition, candidateId)) ?? null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

export function readCharacterManagedReferenceAcceptance<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  candidateId: string,
): CharacterManagedReferenceCandidateAcceptance<TDefinition> | null {
  cataloguedDefinition(definition);
  try {
    return readExistingCockpitDb((db) => {
      const acceptance = acceptanceByCandidateFromDb(
        db,
        definition,
        candidateId,
      );
      if (!acceptance) return null;
      const candidate = candidateByIdFromDb(db, definition, candidateId);
      if (!candidate) {
        throw new CharacterManagedReferenceEvidenceStoreError(
          `${subject(definition)} acceptance has no immutable candidate authority.`,
        );
      }
      assertAcceptanceCrossLink(definition, acceptance, candidate);
      return acceptance;
    }) ?? null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** Pure read of one exact receipt-bound output candidate; never adopts inventory. */
export function readCharacterManagedReferenceOutputCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  runId: string,
): CharacterManagedReferenceOutputCandidate<TDefinition> | null {
  cataloguedDefinition(definition);
  try {
    return readExistingCockpitDb((db) =>
      outputCandidateByRunFromDb(db, definition, runId)) ?? null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

export function insertCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  candidate: CharacterManagedReferenceCandidate<TDefinition>,
): CharacterManagedReferenceCandidate<TDefinition> {
  exactDefinition(definition);
  const parsed = parseStoredCharacterManagedReferenceCandidateJson(
    definition,
    JSON.stringify(candidate),
  );
  if (!parsed) {
    throw new CharacterManagedReferenceEvidenceStoreError(
      `Refusing malformed ${subject(definition)} candidate evidence.`,
    );
  }
  cockpitDb().prepare(
    `INSERT INTO character_reference_candidates (
       schema_version, candidate_id, candidate_sha256, character_id,
       target_view, character_revision, source_snapshot_sha256,
       target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256,
       workflow_package_revision, source_graph_sha256, model_manifest_sha256,
       operational_status_at_issue, candidate_json, issued_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    parsed.version,
    parsed.id,
    parsed.candidateSha256,
    parsed.characterId,
    parsed.targetView,
    parsed.characterRevision,
    parsed.sourceSnapshotSha256,
    parsed.targetSlotSnapshotSha256,
    parsed.intent.exactPromptSha256,
    parsed.intentSha256,
    parsed.package.revisionId,
    parsed.package.sourceGraphSha256,
    parsed.package.modelManifestSha256,
    parsed.package.operationalStatusAtIssue,
    JSON.stringify(parsed),
    parsed.issuedAt,
  );
  return parsed;
}

export type CommitCharacterManagedReferenceAcceptanceResult<
  TDefinition extends CharacterManagedReferenceRecipe,
> = Readonly<
  | {
      outcome: "accepted";
      acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>;
    }
  | {
      outcome: "already-accepted";
      acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>;
    }
>;

export type RecordCharacterManagedReferenceOutputCandidateResult<
  TDefinition extends CharacterManagedReferenceRecipe,
> = Readonly<
  | {
      outcome: "recorded";
      candidate: CharacterManagedReferenceOutputCandidate<TDefinition>;
    }
  | {
      outcome: "already-recorded";
      candidate: CharacterManagedReferenceOutputCandidate<TDefinition>;
    }
>;

/**
 * Append one immutable output candidate already bound by the Run's output
 * receipt. SQLite validates the Run, accepted input, receipt event, and exact
 * artifact cross-links. This deliberately never opens the Character JSON store.
 */
export function recordCharacterManagedReferenceOutputCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  candidate: CharacterManagedReferenceOutputCandidate<TDefinition>,
): RecordCharacterManagedReferenceOutputCandidateResult<TDefinition> {
  cataloguedDefinition(definition);
  const parsed = parseStoredCharacterManagedReferenceOutputCandidateJson(
    definition,
    JSON.stringify(candidate),
  );
  if (!parsed) {
    throw new CharacterManagedReferenceEvidenceStoreError(
      `Refusing malformed ${subject(definition)} output candidate evidence.`,
    );
  }
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE;");
  try {
    const existing = outputCandidateByRunFromDb(db, definition, parsed.runId);
    if (existing) {
      if (existing.outputCandidateSha256 !== parsed.outputCandidateSha256) {
        throw new CharacterManagedReferenceEvidenceStoreError(
          `${subject(definition)} Run already names another immutable output candidate.`,
        );
      }
      db.exec("COMMIT;");
      return Object.freeze({ outcome: "already-recorded", candidate: existing });
    }
    db.prepare(
      `INSERT INTO character_reference_output_candidates (
         schema_version, run_id, output_candidate_sha256, character_id,
         target_view, candidate_id, candidate_sha256, acceptance_id,
         acceptance_sha256, output_receipt_event_id, artifact_sha256,
         byte_length, output_ref_json, output_candidate_json, settled_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      parsed.version,
      parsed.runId,
      parsed.outputCandidateSha256,
      parsed.characterId,
      parsed.targetView,
      parsed.candidateId,
      parsed.candidateSha256,
      parsed.acceptanceId,
      parsed.acceptanceSha256,
      parsed.outputReceiptEventId,
      parsed.artifact.sha256,
      parsed.artifact.byteLength,
      JSON.stringify(parsed.artifact.ref),
      JSON.stringify(parsed),
      parsed.settledAt,
    );
    const recorded = outputCandidateByRunFromDb(db, definition, parsed.runId);
    if (!recorded) {
      throw new CharacterManagedReferenceEvidenceStoreError(
        `${subject(definition)} output candidate append was not persisted.`,
      );
    }
    db.exec("COMMIT;");
    return Object.freeze({ outcome: "recorded", candidate: recorded });
  } catch (error) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      /* Preserve the authoritative append/cross-link failure. */
    }
    throw error;
  }
}

/**
 * Atomic append with exact-candidate replay while that candidate remains the
 * latest authority for its registered target. No Character state is touched.
 */
export function commitCharacterManagedReferenceAcceptance<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>,
): CommitCharacterManagedReferenceAcceptanceResult<TDefinition> {
  exactDefinition(definition);
  const parsed = parseStoredCharacterManagedReferenceAcceptanceJson(
    definition,
    JSON.stringify(acceptance),
  );
  if (!parsed) {
    throw new CharacterManagedReferenceEvidenceStoreError(
      `Refusing malformed ${subject(definition)} producer acceptance.`,
    );
  }
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE;");
  try {
    const candidate = candidateByIdFromDb(db, definition, parsed.candidateId);
    if (!candidate) {
      throw new CharacterManagedReferenceEvidenceStoreError(
        `${subject(definition)} producer acceptance requires an immutable candidate.`,
      );
    }
    assertAcceptanceCrossLink(definition, parsed, candidate);
    const latest = latestCandidateFromDb(
      db,
      definition,
      candidate.characterId,
    );
    if (!latest || latest.id !== candidate.id) {
      throw new CharacterManagedReferenceCandidateSupersededError(definition);
    }
    const existing = acceptanceByCandidateFromDb(
      db,
      definition,
      parsed.candidateId,
    );
    if (existing) {
      assertAcceptanceCrossLink(definition, existing, candidate);
      db.exec("COMMIT;");
      return Object.freeze({
        outcome: "already-accepted",
        acceptance: existing,
      });
    }
    db.prepare(
      `INSERT INTO character_reference_candidate_acceptances (
         schema_version, acceptance_id, acceptance_sha256, candidate_id,
         candidate_sha256, character_id, target_view, character_revision,
         source_snapshot_sha256, target_slot_snapshot_sha256,
         exact_prompt_sha256, intent_sha256, acceptance_json, accepted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      parsed.version,
      parsed.id,
      parsed.acceptanceSha256,
      parsed.candidateId,
      parsed.candidateSha256,
      parsed.characterId,
      parsed.targetView,
      parsed.characterRevision,
      parsed.sourceSnapshotSha256,
      parsed.targetSlotSnapshotSha256,
      parsed.exactPromptSha256,
      parsed.intentSha256,
      JSON.stringify(parsed),
      parsed.acceptedAt,
    );
    db.exec("COMMIT;");
    return Object.freeze({ outcome: "accepted", acceptance: parsed });
  } catch (error) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      /* The original evidence error remains authoritative. */
    }
    throw error;
  }
}

export class CharacterHeadshotEvidenceStoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterHeadshotEvidenceStoreError";
  }
}

export class CharacterHeadshotCandidateSupersededError
  extends CharacterHeadshotEvidenceStoreError {
  constructor() {
    super(
      "Character Headshot producer acceptance requires the latest immutable candidate.",
    );
    this.name = "CharacterHeadshotCandidateSupersededError";
  }
}

function withHeadshotStoreError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateSupersededError) {
      throw new CharacterHeadshotCandidateSupersededError();
    }
    if (error instanceof CharacterManagedReferenceEvidenceStoreError) {
      throw new CharacterHeadshotEvidenceStoreError(
        error.message,
        { cause: error },
      );
    }
    throw error;
  }
}

export type CommitCharacterHeadshotAcceptanceResult =
  CommitCharacterManagedReferenceAcceptanceResult<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export type RecordCharacterHeadshotOutputCandidateResult =
  RecordCharacterManagedReferenceOutputCandidateResult<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export function latestCharacterHeadshotCandidate(
  characterId: string,
): CharacterHeadshotCandidate | null {
  return withHeadshotStoreError(() =>
    latestCharacterManagedReferenceCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      characterId,
    ));
}

export function readCharacterHeadshotCandidate(
  candidateId: string,
): CharacterHeadshotCandidate | null {
  return withHeadshotStoreError(() =>
    readCharacterManagedReferenceCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      candidateId,
    ));
}

export function readCharacterHeadshotAcceptance(
  candidateId: string,
): CharacterHeadshotCandidateAcceptance | null {
  return withHeadshotStoreError(() =>
    readCharacterManagedReferenceAcceptance(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      candidateId,
    ));
}

export function readCharacterHeadshotOutputCandidate(
  runId: string,
): CharacterHeadshotOutputCandidate | null {
  return withHeadshotStoreError(() =>
    readCharacterManagedReferenceOutputCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      runId,
    ));
}

export function insertCharacterHeadshotCandidate(
  candidate: CharacterHeadshotCandidate,
): CharacterHeadshotCandidate {
  return withHeadshotStoreError(() =>
    insertCharacterManagedReferenceCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      candidate,
    ));
}

export function commitCharacterHeadshotAcceptance(
  acceptance: CharacterHeadshotCandidateAcceptance,
): CommitCharacterHeadshotAcceptanceResult {
  return withHeadshotStoreError(() =>
    commitCharacterManagedReferenceAcceptance(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      acceptance,
    ));
}

export function recordCharacterHeadshotOutputCandidate(
  candidate: CharacterHeadshotOutputCandidate,
): RecordCharacterHeadshotOutputCandidateResult {
  return withHeadshotStoreError(() =>
    recordCharacterManagedReferenceOutputCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      candidate,
    ));
}
