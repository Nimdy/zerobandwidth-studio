import "server-only";

import {
  CharacterManagedReferenceCandidateMediaError,
  readCharacterManagedReferenceCandidateMedia,
  type CharacterManagedReferenceCandidateMedia,
  type CharacterManagedReferenceCandidateMediaRole,
} from "@/lib/projects/character-managed-reference-candidate-media-server";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export type CharacterSideProfileCandidateMediaRole =
  CharacterManagedReferenceCandidateMediaRole;
export type CharacterSideProfileCandidateMedia =
  CharacterManagedReferenceCandidateMedia;

export class CharacterSideProfileCandidateMediaError extends Error {
  readonly code: "not-found" | "artifact-drift";
  readonly status: 404 | 409;

  constructor(input: {
    code: CharacterSideProfileCandidateMediaError["code"];
    status: CharacterSideProfileCandidateMediaError["status"];
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterSideProfileCandidateMediaError";
    this.code = input.code;
    this.status = input.status;
  }
}

/** Strict compatibility adapter over exact-definition managed media reads. */
export async function readCharacterSideProfileCandidateMedia(
  characterId: string,
  candidateId: string,
  role: CharacterSideProfileCandidateMediaRole,
): Promise<CharacterSideProfileCandidateMedia> {
  try {
    return await readCharacterManagedReferenceCandidateMedia(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      characterId,
      candidateId,
      role,
    );
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateMediaError) {
      throw new CharacterSideProfileCandidateMediaError({
        code: error.code,
        status: error.status,
        message: error.message,
        cause: error.cause,
      });
    }
    throw error;
  }
}
