import "server-only";

import { randomUUID } from "node:crypto";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import type {
  CharacterManagedReferenceCandidate,
  CharacterManagedReferenceCandidateAcceptance,
} from "@/lib/projects/character-managed-reference-candidate";
import type {
  CharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterManagedReferenceHumanReviewEvidence,
} from "@/lib/projects/character-managed-reference-run-output";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

export const CHARACTER_MANAGED_REFERENCE_ADOPTION_RECORD_VERSION = 1 as const;

export type CharacterManagedReferenceAdoptionRecord<
  TDefinition extends CharacterManagedReferenceRecipe,
> = Readonly<{
  version: typeof CHARACTER_MANAGED_REFERENCE_ADOPTION_RECORD_VERSION;
  id: string;
  adoptionSha256: string;
  characterId: string;
  targetView: TDefinition["targetView"];
  characterRevision: string;
  sourceSnapshotSha256: string;
  priorTargetSlotSnapshotSha256: string;
  candidateId: string;
  candidateSha256: string;
  acceptanceId: string;
  acceptanceSha256: string;
  runId: string;
  outputCandidateSha256: string;
  outputReceiptEventId: string;
  output: Readonly<{
    ref: ComfyRef;
    sha256: string;
    byteLength: number;
  }>;
  humanReviewEventId: string;
  humanReviewPayloadSha256: string;
  archiveVersionId: string | null;
  adopterId: string;
  adoptedAt: string;
}>;

export interface CreateCharacterManagedReferenceAdoptionRecordInput<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly id?: string;
  readonly adoptedAt?: string;
  readonly candidate: CharacterManagedReferenceCandidate<TDefinition>;
  readonly acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>;
  readonly outputCandidate: CharacterManagedReferenceOutputCandidate<TDefinition>;
  readonly review: CharacterManagedReferenceHumanReviewEvidence<TDefinition>;
  readonly archiveVersionId: string | null;
  readonly adopterId: string;
}

export class CharacterManagedReferenceAdoptionRecordError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterManagedReferenceAdoptionRecordError";
  }
}

const SHA256 = /^[0-9a-f]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const ROOT_KEYS = Object.freeze([
  "version",
  "id",
  "adoptionSha256",
  "characterId",
  "targetView",
  "characterRevision",
  "sourceSnapshotSha256",
  "priorTargetSlotSnapshotSha256",
  "candidateId",
  "candidateSha256",
  "acceptanceId",
  "acceptanceSha256",
  "runId",
  "outputCandidateSha256",
  "outputReceiptEventId",
  "output",
  "humanReviewEventId",
  "humanReviewPayloadSha256",
  "archiveVersionId",
  "adopterId",
  "adoptedAt",
] as const);

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: evidence written under a version
  // is read, reviewed and adopted under that version, never a definition from
  // outside the catalog (2026-09-05).
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new CharacterManagedReferenceAdoptionRecordError(
      "Managed Character reference adoption evidence requires an exact closed-registry Recipe definition.",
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

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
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

function validRef(value: unknown): value is ComfyRef {
  const ref = record(value);
  if (
    !ref
    || !exactKeys(ref, ["filename", "subfolder", "type"])
    || typeof ref.filename !== "string"
    || typeof ref.subfolder !== "string"
    || ref.type !== "output"
  ) return false;
  return !badRef(ref as unknown as ComfyRef)
    && !ref.filename.includes("/")
    && !ref.filename.includes("\\");
}

function validMaterial<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  value: unknown,
): value is Omit<
  CharacterManagedReferenceAdoptionRecord<TDefinition>,
  "adoptionSha256"
> {
  const adoption = record(value);
  const output = record(adoption?.output);
  if (
    !adoption
    || !exactKeys(adoption, ROOT_KEYS.filter((key) => key !== "adoptionSha256"))
    || adoption.version !== CHARACTER_MANAGED_REFERENCE_ADOPTION_RECORD_VERSION
  ) return false;
  if (
    typeof adoption.id !== "string"
    || !UUID_V4.test(adoption.id)
    || typeof adoption.candidateId !== "string"
    || !UUID_V4.test(adoption.candidateId)
    || typeof adoption.acceptanceId !== "string"
    || !UUID_V4.test(adoption.acceptanceId)
    || typeof adoption.runId !== "string"
    || !UUID_V4.test(adoption.runId)
  ) return false;
  if (
    !plainText(adoption.characterId)
    || adoption.targetView !== definition.targetView
    || !plainText(adoption.characterRevision)
    || !plainText(adoption.adopterId)
    || !plainText(adoption.adoptedAt)
    || !Number.isFinite(Date.parse(adoption.adoptedAt))
  ) return false;
  if (![
    adoption.sourceSnapshotSha256,
    adoption.priorTargetSlotSnapshotSha256,
    adoption.candidateSha256,
    adoption.acceptanceSha256,
    adoption.outputCandidateSha256,
    adoption.outputReceiptEventId,
    adoption.humanReviewEventId,
    adoption.humanReviewPayloadSha256,
  ].every((digest) => typeof digest === "string" && SHA256.test(digest))) {
    return false;
  }
  if (
    !output
    || !exactKeys(output, ["ref", "sha256", "byteLength"])
    || !validRef(output.ref)
    || typeof output.sha256 !== "string"
    || !SHA256.test(output.sha256)
    || !Number.isSafeInteger(output.byteLength)
    || (output.byteLength as number) < 1
  ) return false;
  return adoption.archiveVersionId === null
    || plainText(adoption.archiveVersionId, 200);
}

function cloneMaterial<TDefinition extends CharacterManagedReferenceRecipe>(
  value: Omit<
    CharacterManagedReferenceAdoptionRecord<TDefinition>,
    "adoptionSha256"
  >,
): Omit<
  CharacterManagedReferenceAdoptionRecord<TDefinition>,
  "adoptionSha256"
> {
  return Object.freeze({
    ...value,
    output: Object.freeze({
      ref: Object.freeze({ ...value.output.ref }),
      sha256: value.output.sha256,
      byteLength: value.output.byteLength,
    }),
  });
}

export function createCharacterManagedReferenceAdoptionRecord<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: CreateCharacterManagedReferenceAdoptionRecordInput<TDefinition>,
): CharacterManagedReferenceAdoptionRecord<TDefinition> {
  exactDefinition(definition);
  const { candidate, acceptance, outputCandidate, review } = input;
  const id = input.id ?? randomUUID();
  const adoptedAt = input.adoptedAt ?? new Date().toISOString();
  if (
    candidate.targetView !== definition.targetView
    || acceptance.targetView !== definition.targetView
    || outputCandidate.targetView !== definition.targetView
    || acceptance.characterId !== candidate.characterId
    || acceptance.candidateId !== candidate.id
    || acceptance.candidateSha256 !== candidate.candidateSha256
    || outputCandidate.characterId !== candidate.characterId
    || outputCandidate.candidateId !== candidate.id
    || outputCandidate.candidateSha256 !== candidate.candidateSha256
    || outputCandidate.acceptanceId !== acceptance.id
    || outputCandidate.acceptanceSha256 !== acceptance.acceptanceSha256
    || review.characterId !== candidate.characterId
    || review.candidateId !== candidate.id
    || review.candidateSha256 !== candidate.candidateSha256
    || review.acceptanceId !== acceptance.id
    || review.acceptanceSha256 !== acceptance.acceptanceSha256
    || review.runId !== outputCandidate.runId
    || review.outputCandidateSha256 !== outputCandidate.outputCandidateSha256
    || review.outputReceiptEventId !== outputCandidate.outputReceiptEventId
    || review.outputSha256 !== outputCandidate.artifact.sha256
    || review.outputByteLength !== outputCandidate.artifact.byteLength
    || review.verdict !== "pass"
    || review.disposition !== "approved"
    || (candidate.targetSlot.state === "empty") !== (input.archiveVersionId === null)
  ) {
    throw new CharacterManagedReferenceAdoptionRecordError(
      `${subject(definition)} adoption requires one exact accepted, passed, receipt-bound output lineage.`,
    );
  }
  const material = {
    version: CHARACTER_MANAGED_REFERENCE_ADOPTION_RECORD_VERSION,
    id,
    characterId: candidate.characterId,
    targetView: definition.targetView,
    characterRevision: candidate.characterRevision,
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    priorTargetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    runId: outputCandidate.runId,
    outputCandidateSha256: outputCandidate.outputCandidateSha256,
    outputReceiptEventId: outputCandidate.outputReceiptEventId,
    output: {
      ref: outputCandidate.artifact.ref,
      sha256: outputCandidate.artifact.sha256,
      byteLength: outputCandidate.artifact.byteLength,
    },
    humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256,
    archiveVersionId: input.archiveVersionId,
    adopterId: input.adopterId,
    adoptedAt,
  };
  if (!validMaterial(definition, material)) {
    throw new CharacterManagedReferenceAdoptionRecordError(
      `${subject(definition)} adoption record material is malformed.`,
    );
  }
  const snapshot = cloneMaterial(material);
  return Object.freeze({
    ...snapshot,
    adoptionSha256: stableJsonSha256(snapshot),
  });
}

export function parseStoredCharacterManagedReferenceAdoptionRecord<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: unknown,
): CharacterManagedReferenceAdoptionRecord<TDefinition> | null {
  exactDefinition(definition);
  const adoption = record(value);
  if (
    !adoption
    || !exactKeys(adoption, ROOT_KEYS)
    || typeof adoption.adoptionSha256 !== "string"
    || !SHA256.test(adoption.adoptionSha256)
  ) return null;
  const { adoptionSha256, ...material } = adoption;
  if (!validMaterial(definition, material)) return null;
  const snapshot = cloneMaterial(material);
  return stableJsonSha256(snapshot) === adoptionSha256
    ? Object.freeze({ ...snapshot, adoptionSha256 })
    : null;
}

export function parseStoredCharacterManagedReferenceAdoptionRecordJson<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: string,
): CharacterManagedReferenceAdoptionRecord<TDefinition> | null {
  if (typeof value !== "string") return null;
  try {
    return parseStoredCharacterManagedReferenceAdoptionRecord(
      definition,
      JSON.parse(value) as unknown,
    );
  } catch {
    return null;
  }
}

export const CHARACTER_HEADSHOT_ADOPTION_RECORD_VERSION =
  CHARACTER_MANAGED_REFERENCE_ADOPTION_RECORD_VERSION;
export type CharacterHeadshotAdoptionRecord =
  CharacterManagedReferenceAdoptionRecord<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;
export type CreateCharacterHeadshotAdoptionRecordInput =
  CreateCharacterManagedReferenceAdoptionRecordInput<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterHeadshotAdoptionRecordError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterHeadshotAdoptionRecordError";
  }
}

function withHeadshotRecordError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceAdoptionRecordError) {
      throw new CharacterHeadshotAdoptionRecordError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function createCharacterHeadshotAdoptionRecord(
  input: CreateCharacterHeadshotAdoptionRecordInput,
): CharacterHeadshotAdoptionRecord {
  return withHeadshotRecordError(() =>
    createCharacterManagedReferenceAdoptionRecord(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      input,
    ));
}

export function parseStoredCharacterHeadshotAdoptionRecord(
  value: unknown,
): CharacterHeadshotAdoptionRecord | null {
  return parseStoredCharacterManagedReferenceAdoptionRecord(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function parseStoredCharacterHeadshotAdoptionRecordJson(
  value: string,
): CharacterHeadshotAdoptionRecord | null {
  return parseStoredCharacterManagedReferenceAdoptionRecordJson(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    value,
  );
}
