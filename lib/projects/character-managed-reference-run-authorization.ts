import type {
  CharacterManagedReferenceCandidate,
  CharacterManagedReferenceCandidateAcceptance,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";

/** Client-safe, prompt-free authority for one exact accepted managed-reference Run. */
export interface CharacterManagedReferenceRunAuthorizationProof {
  readonly candidateId: string;
  readonly candidateSha256: string;
  readonly acceptanceId: string;
  readonly acceptanceSha256: string;
  readonly exactPromptSha256: string;
  readonly intentSha256: string;
  readonly sourceSnapshotSha256: string;
  readonly targetSlotSnapshotSha256: string;
  readonly characterRevision: string;
}

export class CharacterManagedReferenceRunAuthorizationError extends Error {
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(
    definition: CharacterManagedReferenceRecipe,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CharacterManagedReferenceRunAuthorizationError";
    this.targetView = definition.targetView;
  }
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: the proof is a pure cross-check
  // of a candidate and its acceptance; the authority to RUN is the admit
  // server's, which stays live-only (2026-09-05).
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new CharacterManagedReferenceRunAuthorizationError(
      definition,
      "Managed Character reference Run authorization requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

/**
 * Build the browser command from immutable server records. Prompt text, model
 * choices, graph controls, and output paths remain deliberately absent.
 */
export function characterManagedReferenceRunAuthorizationProof<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  candidate: CharacterManagedReferenceCandidate<TDefinition>,
  acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>,
): CharacterManagedReferenceRunAuthorizationProof {
  exactDefinition(definition);
  if (
    candidate.targetView !== definition.targetView
    || acceptance.characterId !== candidate.characterId
    || acceptance.targetView !== candidate.targetView
    || acceptance.candidateId !== candidate.id
    || acceptance.candidateSha256 !== candidate.candidateSha256
    || acceptance.exactPromptSha256 !== candidate.intent.exactPromptSha256
    || acceptance.intentSha256 !== candidate.intentSha256
    || acceptance.sourceSnapshotSha256 !== candidate.sourceSnapshotSha256
    || acceptance.targetSlotSnapshotSha256 !== candidate.targetSlotSnapshotSha256
    || acceptance.characterRevision !== candidate.characterRevision
  ) {
    throw new CharacterManagedReferenceRunAuthorizationError(
      definition,
      `${subject(definition)} producer acceptance does not authorize this exact candidate.`,
    );
  }
  return Object.freeze({
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    exactPromptSha256: candidate.intent.exactPromptSha256,
    intentSha256: candidate.intentSha256,
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    characterRevision: candidate.characterRevision,
  });
}
