/** Compatibility Adapter for the managed Character Side adoption command. */
import {
  CHARACTER_MANAGED_REFERENCE_ADOPTION_COMMAND_VERSION,
  CharacterManagedReferenceAdoptionContractError,
  characterManagedReferenceAdoptionProof,
  parseCharacterManagedReferenceAdoptionProof,
  type CharacterManagedReferenceAdoptionProof,
  type CharacterManagedReferenceAdoptionResponse,
} from "@/lib/projects/character-managed-reference-adoption-contract";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export const CHARACTER_SIDE_PROFILE_ADOPTION_COMMAND_VERSION =
  CHARACTER_MANAGED_REFERENCE_ADOPTION_COMMAND_VERSION;
export type CharacterSideProfileAdoptionProof =
  CharacterManagedReferenceAdoptionProof;
export type CharacterSideProfileAdoptionResponse =
  CharacterManagedReferenceAdoptionResponse;

export class CharacterSideProfileAdoptionContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterSideProfileAdoptionContractError";
  }
}

function withSideContractError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceAdoptionContractError) {
      throw new CharacterSideProfileAdoptionContractError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function parseCharacterSideProfileAdoptionProof(
  value: unknown,
): CharacterSideProfileAdoptionProof | null {
  return parseCharacterManagedReferenceAdoptionProof(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function characterSideProfileAdoptionProof(
  value: CharacterSideProfileAdoptionProof,
): CharacterSideProfileAdoptionProof {
  return withSideContractError(() =>
    characterManagedReferenceAdoptionProof(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      value,
    ));
}
