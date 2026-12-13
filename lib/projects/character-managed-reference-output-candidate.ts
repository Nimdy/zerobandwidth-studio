import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import type { ComfyRef } from "@/lib/projects/types";

export const CHARACTER_MANAGED_REFERENCE_OUTPUT_CANDIDATE_VERSION = 1 as const;

const SHA256 = /^[0-9a-f]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * One immutable image identity settled from a receipt-bound managed-reference
 * Run. Output namespace validation remains owned by the Workflow Package;
 * this record binds the exact server-owned output ref and its content hash.
 */
export type CharacterManagedReferenceOutputCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
> = Readonly<{
  version: typeof CHARACTER_MANAGED_REFERENCE_OUTPUT_CANDIDATE_VERSION;
  runId: string;
  characterId: string;
  targetView: TDefinition["targetView"];
  candidateId: string;
  candidateSha256: string;
  acceptanceId: string;
  acceptanceSha256: string;
  outputReceiptEventId: string;
  artifact: Readonly<{
    sha256: string;
    byteLength: number;
    ref: ComfyRef;
  }>;
  settledAt: string;
  outputCandidateSha256: string;
}>;

export type CreateCharacterManagedReferenceOutputCandidateInput<
  TDefinition extends CharacterManagedReferenceRecipe,
> = Omit<
  CharacterManagedReferenceOutputCandidate<TDefinition>,
  "version" | "targetView" | "settledAt" | "outputCandidateSha256"
> & Readonly<{ settledAt?: string }>;

export class CharacterManagedReferenceOutputCandidateIntegrityError
  extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterManagedReferenceOutputCandidateIntegrityError";
  }
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: evidence written under a version
  // is read, reviewed and adopted under that version, never a definition from
  // outside the catalog (2026-09-05).
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new CharacterManagedReferenceOutputCandidateIntegrityError(
      "Managed Character reference output evidence requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function validRef(value: unknown): value is ComfyRef {
  const ref = record(value);
  return !!ref
    && exactKeys(ref, ["filename", "subfolder", "type"])
    && typeof ref.filename === "string"
    && ref.filename.length > 0
    && ref.filename.length <= 512
    && !ref.filename.includes("/")
    && !ref.filename.includes("\\")
    && !ref.filename.includes("..")
    && typeof ref.subfolder === "string"
    && ref.subfolder.length <= 1_024
    && !ref.subfolder.includes("\\")
    && !ref.subfolder.includes("..")
    && ref.type === "output";
}

function validMaterial<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  value: unknown,
): value is Omit<
  CharacterManagedReferenceOutputCandidate<TDefinition>,
  "outputCandidateSha256"
> {
  const candidate = record(value);
  const artifact = record(candidate?.artifact);
  return !!candidate
    && exactKeys(candidate, [
      "acceptanceId",
      "acceptanceSha256",
      "artifact",
      "candidateId",
      "candidateSha256",
      "characterId",
      "outputReceiptEventId",
      "runId",
      "settledAt",
      "targetView",
      "version",
    ])
    && candidate.version === CHARACTER_MANAGED_REFERENCE_OUTPUT_CANDIDATE_VERSION
    && typeof candidate.runId === "string"
    && UUID_V4.test(candidate.runId)
    && typeof candidate.characterId === "string"
    && candidate.characterId.trim().length > 0
    && candidate.characterId.length <= 200
    && candidate.targetView === definition.targetView
    && typeof candidate.candidateId === "string"
    && UUID_V4.test(candidate.candidateId)
    && typeof candidate.acceptanceId === "string"
    && UUID_V4.test(candidate.acceptanceId)
    && [
      candidate.candidateSha256,
      candidate.acceptanceSha256,
      candidate.outputReceiptEventId,
    ].every((digest) => typeof digest === "string" && SHA256.test(digest))
    && !!artifact
    && exactKeys(artifact, ["byteLength", "ref", "sha256"])
    && typeof artifact.sha256 === "string"
    && SHA256.test(artifact.sha256)
    && Number.isSafeInteger(artifact.byteLength)
    && (artifact.byteLength as number) > 0
    && validRef(artifact.ref)
    && typeof candidate.settledAt === "string"
    && candidate.settledAt.trim().length > 0
    && Number.isFinite(Date.parse(candidate.settledAt));
}

function cloneMaterial<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  value: Omit<
    CharacterManagedReferenceOutputCandidate<TDefinition>,
    "outputCandidateSha256"
  >,
): Omit<
  CharacterManagedReferenceOutputCandidate<TDefinition>,
  "outputCandidateSha256"
> {
  return Object.freeze({
    version: CHARACTER_MANAGED_REFERENCE_OUTPUT_CANDIDATE_VERSION,
    runId: value.runId,
    characterId: value.characterId,
    targetView: definition.targetView,
    candidateId: value.candidateId,
    candidateSha256: value.candidateSha256,
    acceptanceId: value.acceptanceId,
    acceptanceSha256: value.acceptanceSha256,
    outputReceiptEventId: value.outputReceiptEventId,
    artifact: Object.freeze({
      sha256: value.artifact.sha256,
      byteLength: value.artifact.byteLength,
      ref: Object.freeze({ ...value.artifact.ref }),
    }),
    settledAt: value.settledAt,
  });
}

export function characterManagedReferenceOutputCandidateSha256<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  candidate: Omit<
    CharacterManagedReferenceOutputCandidate<TDefinition>,
    "outputCandidateSha256"
  >,
): string {
  return stableJsonSha256(candidate);
}

export function createCharacterManagedReferenceOutputCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: CreateCharacterManagedReferenceOutputCandidateInput<TDefinition>,
): CharacterManagedReferenceOutputCandidate<TDefinition> {
  exactDefinition(definition);
  const material = {
    version: CHARACTER_MANAGED_REFERENCE_OUTPUT_CANDIDATE_VERSION,
    runId: input.runId,
    characterId: input.characterId,
    targetView: definition.targetView,
    candidateId: input.candidateId,
    candidateSha256: input.candidateSha256,
    acceptanceId: input.acceptanceId,
    acceptanceSha256: input.acceptanceSha256,
    outputReceiptEventId: input.outputReceiptEventId,
    artifact: input.artifact,
    settledAt: input.settledAt ?? new Date().toISOString(),
  };
  if (!validMaterial(definition, material)) {
    throw new CharacterManagedReferenceOutputCandidateIntegrityError(
      `${subject(definition)} output candidate evidence is malformed.`,
    );
  }
  const snapshot = cloneMaterial(definition, material);
  return Object.freeze({
    ...snapshot,
    outputCandidateSha256:
      characterManagedReferenceOutputCandidateSha256(snapshot),
  });
}

export function parseStoredCharacterManagedReferenceOutputCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: unknown,
): CharacterManagedReferenceOutputCandidate<TDefinition> | null {
  exactDefinition(definition);
  const candidate = record(value);
  if (
    !candidate
    || !exactKeys(candidate, [
      "acceptanceId",
      "acceptanceSha256",
      "artifact",
      "candidateId",
      "candidateSha256",
      "characterId",
      "outputCandidateSha256",
      "outputReceiptEventId",
      "runId",
      "settledAt",
      "targetView",
      "version",
    ])
    || typeof candidate.outputCandidateSha256 !== "string"
    || !SHA256.test(candidate.outputCandidateSha256)
  ) return null;
  const { outputCandidateSha256, ...material } = candidate;
  if (!validMaterial(definition, material)) return null;
  const snapshot = cloneMaterial(definition, material);
  if (
    characterManagedReferenceOutputCandidateSha256(snapshot)
      !== outputCandidateSha256
  ) return null;
  return Object.freeze({
    ...snapshot,
    outputCandidateSha256,
  });
}

export function parseStoredCharacterManagedReferenceOutputCandidateJson<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: string,
): CharacterManagedReferenceOutputCandidate<TDefinition> | null {
  if (typeof value !== "string") return null;
  try {
    return parseStoredCharacterManagedReferenceOutputCandidate(
      definition,
      JSON.parse(value) as unknown,
    );
  } catch {
    return null;
  }
}

export const CHARACTER_HEADSHOT_OUTPUT_CANDIDATE_VERSION =
  CHARACTER_MANAGED_REFERENCE_OUTPUT_CANDIDATE_VERSION;

export type CharacterHeadshotOutputCandidate =
  CharacterManagedReferenceOutputCandidate<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export type CreateCharacterHeadshotOutputCandidateInput =
  CreateCharacterManagedReferenceOutputCandidateInput<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterHeadshotOutputCandidateIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterHeadshotOutputCandidateIntegrityError";
  }
}

function withHeadshotIntegrityError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceOutputCandidateIntegrityError) {
      throw new CharacterHeadshotOutputCandidateIntegrityError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function characterHeadshotOutputCandidateSha256(
  candidate: Omit<CharacterHeadshotOutputCandidate, "outputCandidateSha256">,
): string {
  return characterManagedReferenceOutputCandidateSha256(candidate);
}

export function createCharacterHeadshotOutputCandidate(
  input: CreateCharacterHeadshotOutputCandidateInput,
): CharacterHeadshotOutputCandidate {
  return withHeadshotIntegrityError(() =>
    createCharacterManagedReferenceOutputCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      input,
    ));
}

export function parseStoredCharacterHeadshotOutputCandidate(
  value: unknown,
): CharacterHeadshotOutputCandidate | null {
  return parseStoredCharacterManagedReferenceOutputCandidate(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function parseStoredCharacterHeadshotOutputCandidateJson(
  value: string,
): CharacterHeadshotOutputCandidate | null {
  return parseStoredCharacterManagedReferenceOutputCandidateJson(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    value,
  );
}
