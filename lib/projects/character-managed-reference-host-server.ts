import "server-only";

import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  characterManagedReferenceEngineOn,
  characterManagedReferenceRecipeForTarget,
  type CharacterManagedReferenceEngine,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";

/**
 * THIS MACHINE'S MANAGED-VIEW LANE (2026-09-28). The one place a server
 * surface asks which live set it serves: Qwen on the RTX 5090 (unchanged),
 * klein on the DGX Spark. Every route that resolves a definition from a view
 * name reads it here; a client learns the same answer from the server that
 * rendered it (`managedReferenceEngine` on the Canvas page).
 */
export function hostCharacterManagedReferenceEngine(): CharacterManagedReferenceEngine {
  return characterManagedReferenceEngineOn(currentRuntimePolicy().id);
}

/** The live definition this machine draws `targetView` with, or null for an unknown view. */
export function hostCharacterManagedReferenceRecipeForTarget(
  targetView: unknown,
): CharacterManagedReferenceRecipe | null {
  return characterManagedReferenceRecipeForTarget(targetView, hostCharacterManagedReferenceEngine());
}
