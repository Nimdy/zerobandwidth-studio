import "server-only";

import path from "node:path";

import type {
  CharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  readCharacterManagedReferenceCandidate,
  characterManagedReferenceCandidateDefinition,
} from "@/lib/projects/character-managed-reference-candidate-store";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  readExactLocalArtifactBytes,
} from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";

export type CharacterManagedReferenceCandidateMediaRole =
  | "source"
  | "supporting"
  | "target";

export interface CharacterManagedReferenceCandidateMedia {
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly contentType: string;
  readonly sha256: string;
}

export class CharacterManagedReferenceCandidateMediaError extends Error {
  readonly code: "not-found" | "artifact-drift";
  readonly status: 404 | 409;
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(input: {
    definition: CharacterManagedReferenceRecipe;
    code: CharacterManagedReferenceCandidateMediaError["code"];
    status: CharacterManagedReferenceCandidateMediaError["status"];
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterManagedReferenceCandidateMediaError";
    this.code = input.code;
    this.status = input.status;
    this.targetView = input.definition.targetView;
  }
}

export interface CharacterManagedReferenceCandidateMediaDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readCandidate(
    candidateId: string,
  ): CharacterManagedReferenceCandidate<TDefinition> | null;
  readBytes: typeof readExactLocalArtifactBytes;
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: evidence written under a version
  // is read, reviewed and adopted under that version, never a definition from
  // outside the catalog (2026-09-05).
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new Error(
      "Managed Character reference media requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function mediaError(
  definition: CharacterManagedReferenceRecipe,
  input: Omit<
    ConstructorParameters<typeof CharacterManagedReferenceCandidateMediaError>[0],
    "definition"
  >,
): CharacterManagedReferenceCandidateMediaError {
  return new CharacterManagedReferenceCandidateMediaError({
    definition,
    ...input,
  });
}

function contentType(ref: ComfyRef): string {
  switch (path.extname(ref.filename).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}

/**
 * Read candidate-bound bytes from their recorded locator and return them only
 * when the response bytes themselves match the immutable digest and length.
 * This is a pure media read: it never initializes schema or reconciles state.
 */
export async function readCharacterManagedReferenceCandidateMedia<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
  candidateId: string,
  role: CharacterManagedReferenceCandidateMediaRole,
  dependencyOverrides: Partial<
    CharacterManagedReferenceCandidateMediaDependencies<TDefinition>
  > = {},
  supportingIndex = 0,
): Promise<CharacterManagedReferenceCandidateMedia> {
  // The candidate's own version: a retired-version candidate's media reads under it.
  definition = (characterManagedReferenceCandidateDefinition(definition, candidateId) ?? definition) as TDefinition;
  exactDefinition(definition);
  const dependencies: CharacterManagedReferenceCandidateMediaDependencies<
    TDefinition
  > = {
    readCandidate: (id) =>
      readCharacterManagedReferenceCandidate(definition, id),
    readBytes: readExactLocalArtifactBytes,
    ...dependencyOverrides,
  };
  if (role !== "source" && role !== "supporting" && role !== "target") {
    throw mediaError(definition, {
      code: "not-found",
      status: 404,
      message: `Unknown ${subject(definition)} candidate artifact role.`,
    });
  }
  const candidate = dependencies.readCandidate(candidateId);
  if (!candidate || candidate.characterId !== characterId) {
    throw mediaError(definition, {
      code: "not-found",
      status: 404,
      message: `${subject(definition)} candidate media was not found.`,
    });
  }

  const expected = role === "source"
    ? {
        ref: candidate.sourceArtifact.ref,
        sha256: candidate.sourceArtifact.artifactSha256,
        byteLength: candidate.sourceArtifact.byteLength,
      }
    : role === "supporting"
      ? candidate.supportingArtifacts?.[supportingIndex]
        ? {
            ref: candidate.supportingArtifacts[supportingIndex].ref,
            sha256: candidate.supportingArtifacts[supportingIndex].artifactSha256,
            byteLength: candidate.supportingArtifacts[supportingIndex].byteLength,
          }
        : null
    : candidate.targetSlot.state === "present"
      ? {
          ref: candidate.targetSlot.ref,
          sha256: candidate.targetSlot.artifactSha256,
          byteLength: candidate.targetSlot.byteLength,
        }
      : null;
  if (!expected) {
    throw mediaError(definition, {
      code: "not-found",
      status: 404,
      message: role === "supporting"
        ? `This ${subject(definition)} candidate records no supporting artifact at index ${supportingIndex}.`
        : `This ${subject(definition)} candidate records an empty target slot.`,
    });
  }

  try {
    const observed = await dependencies.readBytes(expected.ref, {
      sha256: expected.sha256,
      byteLength: expected.byteLength,
    });
    return Object.freeze({
      bytes: observed.bytes,
      byteLength: observed.byteLength,
      contentType: contentType(expected.ref),
      sha256: observed.sha256,
    });
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateMediaError) {
      throw error;
    }
    throw mediaError(definition, {
      code: "artifact-drift",
      status: 409,
      message:
        `The recorded ${subject(definition)} artifact bytes are no longer available at this locator.`,
      cause: error,
    });
  }
}

export type CharacterHeadshotCandidateMediaRole =
  CharacterManagedReferenceCandidateMediaRole;
export type CharacterHeadshotCandidateMedia =
  CharacterManagedReferenceCandidateMedia;

export class CharacterHeadshotCandidateMediaError extends Error {
  readonly code: "not-found" | "artifact-drift";
  readonly status: 404 | 409;

  constructor(input: {
    code: CharacterHeadshotCandidateMediaError["code"];
    status: CharacterHeadshotCandidateMediaError["status"];
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterHeadshotCandidateMediaError";
    this.code = input.code;
    this.status = input.status;
  }
}

export async function readCharacterHeadshotCandidateMedia(
  characterId: string,
  candidateId: string,
  role: CharacterHeadshotCandidateMediaRole,
): Promise<CharacterHeadshotCandidateMedia> {
  try {
    return await readCharacterManagedReferenceCandidateMedia(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      characterId,
      candidateId,
      role,
    );
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateMediaError) {
      throw new CharacterHeadshotCandidateMediaError({
        code: error.code,
        status: error.status,
        message: error.message,
        cause: error.cause,
      });
    }
    throw error;
  }
}
