import "server-only";

/** Compatibility Adapter for immutable Character Side adoption evidence. */
import {
  CHARACTER_MANAGED_REFERENCE_ADOPTION_RECORD_VERSION,
  CharacterManagedReferenceAdoptionRecordError,
  createCharacterManagedReferenceAdoptionRecord,
  parseStoredCharacterManagedReferenceAdoptionRecord,
  parseStoredCharacterManagedReferenceAdoptionRecordJson,
  type CharacterManagedReferenceAdoptionRecord,
  type CreateCharacterManagedReferenceAdoptionRecordInput,
} from "@/lib/projects/character-managed-reference-adoption-record";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export const CHARACTER_SIDE_PROFILE_ADOPTION_RECORD_VERSION =
  CHARACTER_MANAGED_REFERENCE_ADOPTION_RECORD_VERSION;
export type CharacterSideProfileAdoptionRecord =
  CharacterManagedReferenceAdoptionRecord<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;
export type CreateCharacterSideProfileAdoptionRecordInput =
  CreateCharacterManagedReferenceAdoptionRecordInput<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterSideProfileAdoptionRecordError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterSideProfileAdoptionRecordError";
  }
}

function withSideRecordError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceAdoptionRecordError) {
      throw new CharacterSideProfileAdoptionRecordError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function createCharacterSideProfileAdoptionRecord(
  input: CreateCharacterSideProfileAdoptionRecordInput,
): CharacterSideProfileAdoptionRecord {
  return withSideRecordError(() =>
    createCharacterManagedReferenceAdoptionRecord(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      input,
    ));
}

export function parseStoredCharacterSideProfileAdoptionRecord(
  value: unknown,
): CharacterSideProfileAdoptionRecord | null {
  return parseStoredCharacterManagedReferenceAdoptionRecord(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function parseStoredCharacterSideProfileAdoptionRecordJson(
  value: string,
): CharacterSideProfileAdoptionRecord | null {
  return parseStoredCharacterManagedReferenceAdoptionRecordJson(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    value,
  );
}
