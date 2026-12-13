/**
 * Strict compatibility Adapter for the client-safe Character Side projection.
 * Generic Side/Headshot structure is owned by the managed-reference Module.
 */
import {
  CHARACTER_MANAGED_REFERENCE_RUN_OUTPUT_PROJECTION_VERSION,
  type CharacterManagedReferenceHumanReviewEvidence,
  type CharacterManagedReferenceRunOutputProjection,
} from "@/lib/projects/character-managed-reference-run-output";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

export const CHARACTER_SIDE_PROFILE_RUN_OUTPUT_PROJECTION_VERSION =
  CHARACTER_MANAGED_REFERENCE_RUN_OUTPUT_PROJECTION_VERSION;

export interface CharacterSideProfileHumanReviewEvidence extends
  CharacterManagedReferenceHumanReviewEvidence<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  > {}

export interface CharacterSideProfileRunOutputProjection extends
  CharacterManagedReferenceRunOutputProjection<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  > {}
