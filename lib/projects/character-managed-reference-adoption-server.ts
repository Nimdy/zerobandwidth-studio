import "server-only";

import { randomUUID } from "node:crypto";

import {
  parseCharacterManagedReferenceAdoptionProof,
  type CharacterManagedReferenceAdoptionProof,
} from "@/lib/projects/character-managed-reference-adoption-contract";
import {
  createCharacterManagedReferenceAdoptionRecord,
  type CharacterManagedReferenceAdoptionRecord,
} from "@/lib/projects/character-managed-reference-adoption-record";
import {
  insertCharacterManagedReferenceAdoptionWithinTransaction,
  readCharacterManagedReferenceAdoptionFromDb,
  type CharacterManagedReferenceAdoptionSqliteDatabase,
} from "@/lib/projects/character-managed-reference-adoption-store";
import {
  characterManagedReferenceSourceSnapshotSha256,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  characterManagedReferenceCandidateDefinition,
  readCharacterManagedReferenceAcceptance,
  readCharacterManagedReferenceCandidate,
  readCharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-candidate-store";
import type {
  CharacterManagedReferenceCandidate,
  CharacterManagedReferenceCandidateAcceptance,
  CharacterManagedReferenceSupportingArtifact,
} from "@/lib/projects/character-managed-reference-candidate";
import type {
  CharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  readCharacterManagedReferenceHumanReview,
} from "@/lib/projects/character-managed-reference-review";
import type {
  CharacterManagedReferenceHumanReviewEvidence,
} from "@/lib/projects/character-managed-reference-run-output";
import {
  resolveCharacterManagedReferenceImageOneAfterAdoption,
  sameComfyRef,
} from "@/lib/projects/character-source";
import {
  CharacterReferenceMutationError,
  commitReviewedCharacterManagedReference,
  getCharacter,
  type CommitReviewedCharacterManagedReferenceInput,
} from "@/lib/projects/character-store";
import type {
  Character,
  CharacterManagedReferenceProvenance,
  ComfyRef,
  CharacterSourceArtifact,
} from "@/lib/projects/types";
import { cockpitDb } from "@/lib/server/sqlite";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";

interface CharacterManagedReferenceAdoptionTransactionDatabase
  extends CharacterManagedReferenceAdoptionSqliteDatabase {
  exec(sql: string): void;
}

type CandidateFor<TDefinition extends CharacterManagedReferenceRecipe> =
  CharacterManagedReferenceCandidate<TDefinition>;
type AcceptanceFor<TDefinition extends CharacterManagedReferenceRecipe> =
  CharacterManagedReferenceCandidateAcceptance<TDefinition>;
type OutputFor<TDefinition extends CharacterManagedReferenceRecipe> =
  CharacterManagedReferenceOutputCandidate<TDefinition>;
type ReviewFor<TDefinition extends CharacterManagedReferenceRecipe> =
  CharacterManagedReferenceHumanReviewEvidence<TDefinition>;
type AdoptionFor<TDefinition extends CharacterManagedReferenceRecipe> =
  CharacterManagedReferenceAdoptionRecord<TDefinition>;

export interface CharacterManagedReferenceAdoptionDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readCandidate(candidateId: string): CandidateFor<TDefinition> | null;
  readAcceptance(candidateId: string): AcceptanceFor<TDefinition> | null;
  readOutputCandidate(runId: string): OutputFor<TDefinition> | null;
  readReview(runId: string): ReviewFor<TDefinition> | null;
  readonly getCharacter: typeof getCharacter;
  commitReference(
    characterId: string,
    input: CommitReviewedCharacterManagedReferenceInput<TDefinition>,
  ): Promise<
    | {
        readonly outcome: "adopted" | "already-adopted";
        readonly character: Character;
        readonly archiveVersionId: string | null;
      }
    | null
  >;
  readonly openDb: () => CharacterManagedReferenceAdoptionTransactionDatabase;
  readAdoptionFromDb(
    db: CharacterManagedReferenceAdoptionTransactionDatabase,
    runId: string,
  ): AdoptionFor<TDefinition> | null;
  insertAdoption(
    db: CharacterManagedReferenceAdoptionTransactionDatabase,
    adoption: AdoptionFor<TDefinition>,
  ): AdoptionFor<TDefinition>;
  createRecord(input: {
    readonly id?: string;
    readonly adoptedAt?: string;
    readonly candidate: CandidateFor<TDefinition>;
    readonly acceptance: AcceptanceFor<TDefinition>;
    readonly outputCandidate: OutputFor<TDefinition>;
    readonly review: ReviewFor<TDefinition>;
    readonly archiveVersionId: string | null;
    readonly adopterId: string;
  }): AdoptionFor<TDefinition>;
  readonly createAdoptionId: () => string;
  readonly now: () => string;
}

export type CharacterManagedReferenceAdoptionServiceErrorCode =
  | "malformed-proof"
  | "evidence-not-found"
  | "evidence-mismatch"
  | "review-not-approved"
  | "character-not-found"
  | "character-stale"
  | "adoption-integrity";

export class CharacterManagedReferenceAdoptionServiceError extends Error {
  readonly code: CharacterManagedReferenceAdoptionServiceErrorCode;
  readonly status: number;
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(input: {
    definition: CharacterManagedReferenceRecipe;
    code: CharacterManagedReferenceAdoptionServiceErrorCode;
    message: string;
    status?: number;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterManagedReferenceAdoptionServiceError";
    this.code = input.code;
    this.status = input.status ?? 409;
    this.targetView = input.definition.targetView;
  }
}

export interface CharacterManagedReferenceAdoptionResult<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly outcome: "adopted" | "already-adopted";
  readonly repaired: boolean;
  readonly adoption: AdoptionFor<TDefinition>;
  readonly character: Character;
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: a finished result adopts under
  // the version that made it, so a registry bump strands nothing.
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new Error(
      "Managed Character reference adoption requires a Recipe definition from the closed catalog.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function serviceError(
  definition: CharacterManagedReferenceRecipe,
  input: Omit<
    ConstructorParameters<typeof CharacterManagedReferenceAdoptionServiceError>[0],
    "definition"
  >,
): CharacterManagedReferenceAdoptionServiceError {
  return new CharacterManagedReferenceAdoptionServiceError({
    definition,
    ...input,
  });
}

function defaultDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
): CharacterManagedReferenceAdoptionDependencies<TDefinition> {
  return {
    readCandidate: (candidateId) =>
      readCharacterManagedReferenceCandidate(definition, candidateId),
    readAcceptance: (candidateId) =>
      readCharacterManagedReferenceAcceptance(definition, candidateId),
    readOutputCandidate: (runId) =>
      readCharacterManagedReferenceOutputCandidate(definition, runId),
    readReview: (runId) =>
      readCharacterManagedReferenceHumanReview(definition, runId),
    getCharacter,
    commitReference: (characterId, input) =>
      commitReviewedCharacterManagedReference(definition, characterId, input),
    openDb: () => cockpitDb(),
    readAdoptionFromDb: (db, runId) =>
      readCharacterManagedReferenceAdoptionFromDb(definition, db, runId),
    insertAdoption: (db, adoption) =>
      insertCharacterManagedReferenceAdoptionWithinTransaction(
        definition,
        db,
        adoption,
      ),
    createRecord: (input) =>
      createCharacterManagedReferenceAdoptionRecord(definition, input),
    createAdoptionId: randomUUID,
    now: () => new Date().toISOString(),
  };
}

function proofMatchesLineage<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  proof: CharacterManagedReferenceAdoptionProof,
  lineage: {
    readonly candidate: CandidateFor<TDefinition>;
    readonly acceptance: AcceptanceFor<TDefinition>;
    readonly output: OutputFor<TDefinition>;
    readonly review: ReviewFor<TDefinition>;
  },
): boolean {
  const { candidate, acceptance, output, review } = lineage;
  return proof.characterId === candidate.characterId
    && (proof.actor ?? "human") === (review.actor ?? "human")
    && proof.characterRevision === candidate.characterRevision
    && proof.candidateId === candidate.id
    && proof.candidateSha256 === candidate.candidateSha256
    && proof.acceptanceId === acceptance.id
    && proof.acceptanceSha256 === acceptance.acceptanceSha256
    && proof.runId === output.runId
    && proof.outputCandidateSha256 === output.outputCandidateSha256
    && proof.outputReceiptEventId === output.outputReceiptEventId
    && proof.outputSha256 === output.artifact.sha256
    && proof.humanReviewEventId === review.eventId
    && proof.humanReviewPayloadSha256 === review.payloadSha256
    && proof.sourceSnapshotSha256 === candidate.sourceSnapshotSha256
    && proof.targetSlotSnapshotSha256 === candidate.targetSlotSnapshotSha256
    && candidate.targetView === definition.targetView
    && acceptance.characterId === candidate.characterId
    && acceptance.targetView === definition.targetView
    && acceptance.characterRevision === candidate.characterRevision
    && acceptance.candidateId === candidate.id
    && acceptance.candidateSha256 === candidate.candidateSha256
    && acceptance.sourceSnapshotSha256 === candidate.sourceSnapshotSha256
    && acceptance.targetSlotSnapshotSha256 === candidate.targetSlotSnapshotSha256
    && output.characterId === candidate.characterId
    && output.targetView === definition.targetView
    && output.candidateId === candidate.id
    && output.candidateSha256 === candidate.candidateSha256
    && output.acceptanceId === acceptance.id
    && output.acceptanceSha256 === acceptance.acceptanceSha256
    && review.characterId === candidate.characterId
    && review.candidateId === candidate.id
    && review.candidateSha256 === candidate.candidateSha256
    && review.acceptanceId === acceptance.id
    && review.acceptanceSha256 === acceptance.acceptanceSha256
    && review.runId === output.runId
    && review.outputCandidateSha256 === output.outputCandidateSha256
    && review.outputReceiptEventId === output.outputReceiptEventId
    && review.outputSha256 === output.artifact.sha256
    && review.outputByteLength === output.artifact.byteLength;
}

function recordMatchesLineage<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  record: AdoptionFor<TDefinition>,
  proof: CharacterManagedReferenceAdoptionProof,
): boolean {
  return record.characterId === proof.characterId
    && record.targetView === definition.targetView
    && record.characterRevision === proof.characterRevision
    && record.sourceSnapshotSha256 === proof.sourceSnapshotSha256
    && record.priorTargetSlotSnapshotSha256 === proof.targetSlotSnapshotSha256
    && record.candidateId === proof.candidateId
    && record.candidateSha256 === proof.candidateSha256
    && record.acceptanceId === proof.acceptanceId
    && record.acceptanceSha256 === proof.acceptanceSha256
    && record.runId === proof.runId
    && record.outputCandidateSha256 === proof.outputCandidateSha256
    && record.outputReceiptEventId === proof.outputReceiptEventId
    && record.output.sha256 === proof.outputSha256
    && record.humanReviewEventId === proof.humanReviewEventId
    && record.humanReviewPayloadSha256 === proof.humanReviewPayloadSha256
    && record.adopterId === proof.adopterId;
}

function provenanceFor(input: {
  readonly adoptionId: string;
  readonly adoptedAt: string;
  readonly proof: CharacterManagedReferenceAdoptionProof;
  readonly byteLength: number;
}): CharacterManagedReferenceProvenance {
  return Object.freeze({
    version: 1,
    kind: "reviewed-workflow-package-adoption",
    adoptionId: input.adoptionId,
    runId: input.proof.runId,
    candidateId: input.proof.candidateId,
    acceptanceId: input.proof.acceptanceId,
    outputCandidateSha256: input.proof.outputCandidateSha256,
    outputReceiptEventId: input.proof.outputReceiptEventId,
    artifactSha256: input.proof.outputSha256,
    byteLength: input.byteLength,
    humanReviewEventId: input.proof.humanReviewEventId,
    adopterId: input.proof.adopterId,
    adoptedAt: input.adoptedAt,
  });
}

function sameProvenance(
  left: CharacterManagedReferenceProvenance | null | undefined,
  right: CharacterManagedReferenceProvenance,
): boolean {
  return !!left
    && left.version === right.version
    && left.kind === right.kind
    && left.adoptionId === right.adoptionId
    && left.runId === right.runId
    && left.candidateId === right.candidateId
    && left.acceptanceId === right.acceptanceId
    && left.outputCandidateSha256 === right.outputCandidateSha256
    && left.outputReceiptEventId === right.outputReceiptEventId
    && left.artifactSha256 === right.artifactSha256
    && left.byteLength === right.byteLength
    && left.humanReviewEventId === right.humanReviewEventId
    && left.adopterId === right.adopterId
    && left.adoptedAt === right.adoptedAt;
}

function characterHasExactAdoption(
  definition: CharacterManagedReferenceRecipe,
  character: Character,
  outputRef: ComfyRef,
  provenance: CharacterManagedReferenceProvenance,
): boolean {
  const current = character.views?.[definition.targetView] ?? null;
  return !!current
    && sameComfyRef(current, outputRef)
    && sameProvenance(character.viewProvenance?.[definition.targetView], provenance);
}

async function assertSourceAuthorityUnchanged(
  definition: CharacterManagedReferenceRecipe,
  character: Character,
  candidate: {
    readonly sourceArtifact: CharacterSourceArtifact;
    readonly sourceSnapshotSha256: string;
  },
  supportingArtifacts:
    readonly CharacterManagedReferenceSupportingArtifact[],
): Promise<void> {
  const sourceSnapshotSha256 = candidate.sourceSnapshotSha256;
  // Image 1 by the same resolver the candidate was issued with; the display
  // mirror (`character.image`) follows the SELECTED source, which a turn
  // bound to the reviewed Full Body does not move.
  //
  // A SELF-SOURCED candidate (registry 16: the Full Body re-drawn from the
  // adopted Full Body) bound the very view this adoption replaced, so after
  // commitReference the resolver would hand back the NEW bytes. Its Image 1
  // is the version the store archived a moment ago: the candidate's own
  // artifact stands only while the archive holds those exact bytes.
  const selected = character.sourceArtifact;
  // A klein turn's uploaded Full Body is re-hashed from its bytes (2026-09-28).
  const source = await resolveCharacterManagedReferenceImageOneAfterAdoption(
    definition,
    character,
    candidate.sourceArtifact,
    identifyLocalArtifact,
  );
  const supportingRules = definition.supportingSourceRules ?? [];
  const supportingRefsUnchanged = supportingRules.every((rule, index) => {
    // This assertion runs only after commitReference. A supporting authority
    // that is also the replacement target has intentionally moved by then;
    // the store has already bound its prior bytes to the canonical archive.
    // Independent supporting views must remain live and unchanged.
    if (rule.managedView === definition.targetView) return true;
    const current = character.views?.[rule.managedView] ?? null;
    const accepted = supportingArtifacts[index]?.ref ?? null;
    return !!current && !!accepted && sameComfyRef(current, accepted);
  });
  if (
    !source
    || supportingArtifacts.length !== supportingRules.length
    || !supportingRefsUnchanged
    || characterManagedReferenceSourceSnapshotSha256(
      definition,
      source,
      supportingArtifacts,
    )
      !== sourceSnapshotSha256
    || !selected
    || !character.image
    || !sameComfyRef(character.image, selected.ref)
  ) {
    throw serviceError(definition, {
      code: "adoption-integrity",
      message:
        `${subject(definition)} adoption attempted to move Source Artifact authority.`,
    });
  }
}

/** Explicit final adoption only; no generation or implicit mutation authority. */
export async function adoptReviewedCharacterManagedReference<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: unknown,
  dependencyOverrides: Partial<
    CharacterManagedReferenceAdoptionDependencies<TDefinition>
  > = {},
): Promise<CharacterManagedReferenceAdoptionResult<TDefinition>> {
  const namedCandidate = (value as { candidateId?: unknown } | null)?.candidateId;
  if (typeof namedCandidate === "string" && namedCandidate.length > 0) {
    definition = (characterManagedReferenceCandidateDefinition(definition, namedCandidate) ?? definition) as TDefinition;
  }
  exactDefinition(definition);
  const proof = parseCharacterManagedReferenceAdoptionProof(definition, value);
  if (!proof) {
    throw serviceError(definition, {
      code: "malformed-proof",
      status: 400,
      message:
        `${subject(definition)} adoption requires one exact human-attested proof.`,
    });
  }
  const dependencies = {
    ...defaultDependencies(definition),
    ...dependencyOverrides,
  };

  let candidate: CandidateFor<TDefinition> | null;
  let acceptance: AcceptanceFor<TDefinition> | null;
  let output: OutputFor<TDefinition> | null;
  let review: ReviewFor<TDefinition> | null;
  try {
    candidate = dependencies.readCandidate(proof.candidateId);
    acceptance = dependencies.readAcceptance(proof.candidateId);
    output = dependencies.readOutputCandidate(proof.runId);
    review = dependencies.readReview(proof.runId);
  } catch (error) {
    throw serviceError(definition, {
      code: "evidence-mismatch",
      message:
        `${subject(definition)} adoption evidence could not be revalidated exactly.`,
      cause: error,
    });
  }
  if (!candidate || !acceptance || !output || !review) {
    throw serviceError(definition, {
      code: "evidence-not-found",
      status: 404,
      message:
        `${subject(definition)} adoption requires candidate, acceptance, output, and Human Review evidence.`,
    });
  }
  const lineage = { candidate, acceptance, output, review };
  if (!proofMatchesLineage(definition, proof, lineage)) {
    throw serviceError(definition, {
      code: "evidence-mismatch",
      message:
        `${subject(definition)} adoption proof does not match its immutable evidence lineage.`,
    });
  }
  if (review.verdict !== "pass" || review.disposition !== "approved") {
    throw serviceError(definition, {
      code: "review-not-approved",
      message:
        `${subject(definition)} adoption requires an explicitly approved passing Human Review.`,
    });
  }

  const db = dependencies.openDb();
  db.exec("BEGIN IMMEDIATE;");
  try {
    const existing = dependencies.readAdoptionFromDb(db, proof.runId);
    if (existing && !recordMatchesLineage(definition, existing, proof)) {
      throw serviceError(definition, {
        code: "adoption-integrity",
        message:
          `${subject(definition)} Run already names another immutable adoption.`,
      });
    }

    const current = await dependencies.getCharacter(proof.characterId);
    if (!current) {
      throw serviceError(definition, {
        code: "character-not-found",
        status: 404,
        message:
          `The Character named by this ${definition.targetView} adoption no longer exists.`,
      });
    }

    let adoptionId = existing?.id ?? dependencies.createAdoptionId();
    let adoptedAt = existing?.adoptedAt ?? dependencies.now();
    let repaired = false;
    let provenance = provenanceFor({
      adoptionId,
      adoptedAt,
      proof,
      byteLength: output.artifact.byteLength,
    });

    if (existing) {
      if (!characterHasExactAdoption(
        definition,
        current,
        output.artifact.ref,
        provenance,
      )) {
        throw serviceError(definition, {
          code: "adoption-integrity",
          message:
            `Stored ${subject(definition)} adoption disagrees with current managed-reference provenance.`,
        });
      }
    } else {
      const crashProvenance = current.viewProvenance?.[definition.targetView];
      const claimsThisLineage = !!crashProvenance && (
        crashProvenance.runId === proof.runId
        || crashProvenance.candidateId === proof.candidateId
        || crashProvenance.outputCandidateSha256 === proof.outputCandidateSha256
        || crashProvenance.humanReviewEventId === proof.humanReviewEventId
      );
      if (claimsThisLineage) {
        const recovered = provenanceFor({
          adoptionId: crashProvenance.adoptionId,
          adoptedAt: crashProvenance.adoptedAt,
          proof,
          byteLength: output.artifact.byteLength,
        });
        if (!characterHasExactAdoption(
          definition,
          current,
          output.artifact.ref,
          recovered,
        )) {
          throw serviceError(definition, {
            code: "adoption-integrity",
            message:
              `Incomplete ${subject(definition)} crash provenance does not match the reviewed output lineage.`,
          });
        }
        adoptionId = recovered.adoptionId;
        adoptedAt = recovered.adoptedAt;
        provenance = recovered;
        repaired = true;
      }
    }

    let committed;
    try {
      committed = await dependencies.commitReference(proof.characterId, {
        candidate,
        acceptanceId: acceptance.id,
        outputCandidateSha256: output.outputCandidateSha256,
        output: {
          ref: output.artifact.ref,
          artifactSha256: output.artifact.sha256,
          byteLength: output.artifact.byteLength,
          receiptEventId: output.outputReceiptEventId,
        },
        provenance,
      });
    } catch (error) {
      if (error instanceof CharacterReferenceMutationError) {
        throw serviceError(definition, {
          code: "character-stale",
          message: error.message,
          cause: error,
        });
      }
      throw error;
    }
    if (!committed) {
      throw serviceError(definition, {
        code: "character-not-found",
        status: 404,
        message:
          `The Character named by this ${definition.targetView} adoption no longer exists.`,
      });
    }
    if (existing && committed.outcome !== "already-adopted") {
      throw serviceError(definition, {
        code: "adoption-integrity",
        message:
          "Immutable adoption evidence cannot create a missing Character mutation.",
      });
    }
    await assertSourceAuthorityUnchanged(
      definition,
      committed.character,
      candidate,
      candidate.supportingArtifacts ?? [],
    );

    const adoption = existing ?? dependencies.createRecord({
      id: adoptionId,
      adoptedAt,
      candidate,
      acceptance,
      outputCandidate: output,
      review,
      archiveVersionId: committed.archiveVersionId,
      adopterId: proof.adopterId,
    });
    if (!recordMatchesLineage(definition, adoption, proof)) {
      throw serviceError(definition, {
        code: "adoption-integrity",
        message:
          `${subject(definition)} adoption record does not match the submitted proof.`,
      });
    }
    const persisted = existing ?? dependencies.insertAdoption(db, adoption);
    if (persisted.adoptionSha256 !== adoption.adoptionSha256) {
      throw serviceError(definition, {
        code: "adoption-integrity",
        message:
          `${subject(definition)} adoption persistence changed immutable evidence.`,
      });
    }

    db.exec("COMMIT;");
    return Object.freeze({
      outcome: committed.outcome,
      repaired,
      adoption: persisted,
      character: committed.character,
    });
  } catch (error) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      /* Preserve the exact authority, drift, or persistence failure. */
    }
    throw error;
  }
}
