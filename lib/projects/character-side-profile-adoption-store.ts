import "server-only";

/** Strict compatibility Adapter for Character Side reviewed-adoption storage. */
import {
  CharacterManagedReferenceAdoptionStoreError,
  insertCharacterManagedReferenceAdoptionWithinTransaction,
  readCharacterManagedReferenceAdoption,
  readCharacterManagedReferenceAdoptionFromDb,
  type CharacterManagedReferenceAdoptionReadableDatabase,
  type CharacterManagedReferenceAdoptionSqliteDatabase,
} from "@/lib/projects/character-managed-reference-adoption-store";
import type {
  CharacterSideProfileAdoptionRecord,
} from "@/lib/projects/character-side-profile-adoption-record";
import { CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";

export interface CharacterSideProfileAdoptionReadableDatabase
  extends CharacterManagedReferenceAdoptionReadableDatabase {}
export interface CharacterSideProfileAdoptionSqliteDatabase
  extends CharacterManagedReferenceAdoptionSqliteDatabase {}

export class CharacterSideProfileAdoptionStoreError
  extends CharacterManagedReferenceAdoptionStoreError {
  constructor(message: string, options?: ErrorOptions) {
    super({
      definition: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      message,
      cause: options?.cause,
    });
    this.name = "CharacterSideProfileAdoptionStoreError";
  }
}

function sideError(error: unknown): never {
  if (error instanceof CharacterManagedReferenceAdoptionStoreError) {
    throw new CharacterSideProfileAdoptionStoreError(
      error.message,
      error.cause === undefined ? undefined : { cause: error.cause },
    );
  }
  throw error;
}

export function readCharacterSideProfileAdoptionFromDb(
  db: CharacterSideProfileAdoptionReadableDatabase,
  runId: string,
): CharacterSideProfileAdoptionRecord | null {
  try {
    return readCharacterManagedReferenceAdoptionFromDb(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      db,
      runId,
    );
  } catch (error) {
    return sideError(error);
  }
}

export function readCharacterSideProfileAdoption(
  runId: string,
): CharacterSideProfileAdoptionRecord | null {
  try {
    return readCharacterManagedReferenceAdoption(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      runId,
    );
  } catch (error) {
    return sideError(error);
  }
}

export function insertCharacterSideProfileAdoptionWithinTransaction(
  db: CharacterSideProfileAdoptionSqliteDatabase,
  value: CharacterSideProfileAdoptionRecord,
): CharacterSideProfileAdoptionRecord {
  try {
    return insertCharacterManagedReferenceAdoptionWithinTransaction(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      db,
      value,
    );
  } catch (error) {
    return sideError(error);
  }
}
