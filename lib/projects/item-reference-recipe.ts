/**
 * The item-reference@1 Recipe's declared limits, client-safe (2026-09-29): the
 * item studio validates its exact settings against the same numbers the
 * server-only contract enforces, which re-exports these. The location Recipe's
 * limits live the same way in location-establishing-recipe.ts.
 */
export const ITEM_REFERENCE_RECIPE_ID = "item-reference";
export const ITEM_REFERENCE_RECIPE_VERSION = "1";
export const ITEM_REFERENCE_DEFAULT_WIDTH = 1024;
export const ITEM_REFERENCE_DEFAULT_HEIGHT = 1024;
export const ITEM_REFERENCE_MIN_DIMENSION = 256;
export const ITEM_REFERENCE_MAX_DIMENSION = 2048;
export const ITEM_REFERENCE_MAX_PIXELS = 2_097_152;
export const ITEM_REFERENCE_MAX_SEED = 2_147_483_647;
export const ITEM_REFERENCE_MAX_PROMPT_LENGTH = 2_000;
