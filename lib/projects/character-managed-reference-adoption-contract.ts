import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import type { Character } from "@/lib/projects/types";

/** Client-safe explicit adoption command shared by managed-reference Recipes. */
export const CHARACTER_MANAGED_REFERENCE_ADOPTION_COMMAND_VERSION = 1 as const;

export interface CharacterManagedReferenceAdoptionProof {
  readonly version: typeof CHARACTER_MANAGED_REFERENCE_ADOPTION_COMMAND_VERSION;
  readonly characterId: string;
  readonly characterRevision: string;
  readonly candidateId: string;
  readonly candidateSha256: string;
  readonly acceptanceId: string;
  readonly acceptanceSha256: string;
  readonly runId: string;
  readonly outputCandidateSha256: string;
  readonly outputReceiptEventId: string;
  readonly outputSha256: string;
  readonly humanReviewEventId: string;
  readonly humanReviewPayloadSha256: string;
  readonly sourceSnapshotSha256: string;
  readonly targetSlotSnapshotSha256: string;
  /** Omitted for historical human proofs; agent adoption never claims a human verdict. */
  readonly actor?: "human" | "agent";
  readonly humanAdoptionAttestation: boolean;
  readonly adopterId: string;
}

/** Browser response intentionally omits the server-owned output locator. */
export interface CharacterManagedReferenceAdoptionResponse {
  readonly outcome: "adopted" | "already-adopted";
  readonly repaired: boolean;
  readonly adoption: Readonly<{
    id: string;
    adoptionSha256: string;
    runId: string;
    artifactSha256: string;
    archiveVersionId: string | null;
    adopterId: string;
    adoptedAt: string;
  }>;
  readonly character: Character;
}

export class CharacterManagedReferenceAdoptionContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterManagedReferenceAdoptionContractError";
  }
}

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const PROOF_KEYS = Object.freeze([
  "version",
  "characterId",
  "characterRevision",
  "candidateId",
  "candidateSha256",
  "acceptanceId",
  "acceptanceSha256",
  "runId",
  "outputCandidateSha256",
  "outputReceiptEventId",
  "outputSha256",
  "humanReviewEventId",
  "humanReviewPayloadSha256",
  "sourceSnapshotSha256",
  "targetSlotSnapshotSha256",
  "humanAdoptionAttestation",
  "adopterId",
] as const);

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: evidence written under a version
  // is read, reviewed and adopted under that version, never a definition from
  // outside the catalog (2026-09-05).
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new CharacterManagedReferenceAdoptionContractError(
      "Managed Character reference adoption requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function plainText(value: unknown, maxLength = 200): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && value === value.trim()
    && !CONTROL_CHARACTER.test(value);
}

/** Exact-key parser; prompts, locators, and mutation controls fail closed. */
export function parseCharacterManagedReferenceAdoptionProof<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: unknown,
): CharacterManagedReferenceAdoptionProof | null {
  exactDefinition(definition);
  const proof = record(value);
  const actor = proof?.actor ?? "human";
  if (
    !proof
    || !exactKeys(proof, PROOF_KEYS) && !exactKeys(proof, [...PROOF_KEYS, "actor"])
    || actor !== "human" && actor !== "agent"
    || proof.version !== CHARACTER_MANAGED_REFERENCE_ADOPTION_COMMAND_VERSION
    || !plainText(proof.characterId)
    || !plainText(proof.characterRevision)
    || !plainText(proof.adopterId)
    || ![proof.candidateId, proof.acceptanceId, proof.runId].every(
      (id) => typeof id === "string" && UUID_V4.test(id),
    )
    || ![
      proof.candidateSha256,
      proof.acceptanceSha256,
      proof.outputCandidateSha256,
      proof.outputReceiptEventId,
      proof.outputSha256,
      proof.humanReviewEventId,
      proof.humanReviewPayloadSha256,
      proof.sourceSnapshotSha256,
      proof.targetSlotSnapshotSha256,
    ].every((digest) => typeof digest === "string" && SHA256.test(digest))
    || proof.humanAdoptionAttestation !== (actor === "human")
  ) return null;

  return Object.freeze({
    version: CHARACTER_MANAGED_REFERENCE_ADOPTION_COMMAND_VERSION,
    characterId: proof.characterId,
    characterRevision: proof.characterRevision,
    candidateId: proof.candidateId as string,
    candidateSha256: proof.candidateSha256 as string,
    acceptanceId: proof.acceptanceId as string,
    acceptanceSha256: proof.acceptanceSha256 as string,
    runId: proof.runId as string,
    outputCandidateSha256: proof.outputCandidateSha256 as string,
    outputReceiptEventId: proof.outputReceiptEventId as string,
    outputSha256: proof.outputSha256 as string,
    humanReviewEventId: proof.humanReviewEventId as string,
    humanReviewPayloadSha256: proof.humanReviewPayloadSha256 as string,
    sourceSnapshotSha256: proof.sourceSnapshotSha256 as string,
    targetSlotSnapshotSha256: proof.targetSlotSnapshotSha256 as string,
    ...(actor === "agent" ? { actor: "agent" as const } : {}),
    humanAdoptionAttestation: actor === "human",
    adopterId: proof.adopterId,
  });
}

export function characterManagedReferenceAdoptionProof<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: CharacterManagedReferenceAdoptionProof,
): CharacterManagedReferenceAdoptionProof {
  const parsed = parseCharacterManagedReferenceAdoptionProof(definition, value);
  if (!parsed) {
    throw new CharacterManagedReferenceAdoptionContractError(
      `${subject(definition)} adoption proof is malformed or contains unsupported authority.`,
    );
  }
  return parsed;
}

export const CHARACTER_HEADSHOT_ADOPTION_COMMAND_VERSION =
  CHARACTER_MANAGED_REFERENCE_ADOPTION_COMMAND_VERSION;
export type CharacterHeadshotAdoptionProof = CharacterManagedReferenceAdoptionProof;
export type CharacterHeadshotAdoptionResponse =
  CharacterManagedReferenceAdoptionResponse;

export class CharacterHeadshotAdoptionContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterHeadshotAdoptionContractError";
  }
}

function withHeadshotContractError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceAdoptionContractError) {
      throw new CharacterHeadshotAdoptionContractError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function parseCharacterHeadshotAdoptionProof(
  value: unknown,
): CharacterHeadshotAdoptionProof | null {
  return parseCharacterManagedReferenceAdoptionProof(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function characterHeadshotAdoptionProof(
  value: CharacterHeadshotAdoptionProof,
): CharacterHeadshotAdoptionProof {
  return withHeadshotContractError(() =>
    characterManagedReferenceAdoptionProof(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      value,
    ));
}
