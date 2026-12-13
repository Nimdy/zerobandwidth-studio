import "server-only";

/** Concrete Headshot Adapter for reviewed-adoption storage. */
import {
  CharacterManagedReferenceAdoptionStoreError,
  insertCharacterManagedReferenceAdoptionWithinTransaction,
  readCharacterManagedReferenceAdoption,
  readCharacterManagedReferenceAdoptionFromDb,
  type CharacterManagedReferenceAdoptionReadableDatabase,
  type CharacterManagedReferenceAdoptionSqliteDatabase,
} from "@/lib/projects/character-managed-reference-adoption-store";
import type {
  CharacterHeadshotAdoptionRecord,
} from "@/lib/projects/character-managed-reference-adoption-record";
import { CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";

export interface CharacterHeadshotAdoptionReadableDatabase
  extends CharacterManagedReferenceAdoptionReadableDatabase {}
export interface CharacterHeadshotAdoptionSqliteDatabase
  extends CharacterManagedReferenceAdoptionSqliteDatabase {}

export class CharacterHeadshotAdoptionStoreError
  extends CharacterManagedReferenceAdoptionStoreError {
  constructor(message: string, options?: ErrorOptions) {
    super({
      definition: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      message,
      cause: options?.cause,
    });
    this.name = "CharacterHeadshotAdoptionStoreError";
  }
}

function headshotError(error: unknown): never {
  if (error instanceof CharacterManagedReferenceAdoptionStoreError) {
    throw new CharacterHeadshotAdoptionStoreError(
      error.message,
      error.cause === undefined ? undefined : { cause: error.cause },
    );
  }
  throw error;
}

export function readCharacterHeadshotAdoptionFromDb(
  db: CharacterHeadshotAdoptionReadableDatabase,
  runId: string,
): CharacterHeadshotAdoptionRecord | null {
  try {
    return readCharacterManagedReferenceAdoptionFromDb(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      db,
      runId,
    );
  } catch (error) {
    return headshotError(error);
  }
}

export function readCharacterHeadshotAdoption(
  runId: string,
): CharacterHeadshotAdoptionRecord | null {
  try {
    return readCharacterManagedReferenceAdoption(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      runId,
    );
  } catch (error) {
    return headshotError(error);
  }
}

export function insertCharacterHeadshotAdoptionWithinTransaction(
  db: CharacterHeadshotAdoptionSqliteDatabase,
  value: CharacterHeadshotAdoptionRecord,
): CharacterHeadshotAdoptionRecord {
  try {
    return insertCharacterManagedReferenceAdoptionWithinTransaction(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      db,
      value,
    );
  } catch (error) {
    return headshotError(error);
  }
}
