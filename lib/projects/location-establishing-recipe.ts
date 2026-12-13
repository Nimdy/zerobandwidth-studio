/**
 * Client-safe, pure facts for the `location-establishing@1` Recipe.
 *
 * The configuration UI and the server contract import the same values so the
 * prompt/settings shown to an operator are the exact declared-slot values the
 * durable Run will bind. This module does not read mutable Location state and
 * does not compile or mutate a workflow graph.
 */
import { validatePromptText } from "./prompt-text";

export const LOCATION_ESTABLISHING_RECIPE_ID = "location-establishing";
export const LOCATION_ESTABLISHING_RECIPE_VERSION = "1";
// This is the pinned Z-Image Workflow Package's declared output artifact id.
// Location semantics belong to the Recipe/resource; artifact roles must remain
// byte-for-byte compatible with the package manifest consumed by the worker.
export const LOCATION_ESTABLISHING_OUTPUT_ROLE = "generated-image";
export const LOCATION_ESTABLISHING_DEFAULT_WIDTH = 1024;
export const LOCATION_ESTABLISHING_DEFAULT_HEIGHT = 576;
export const LOCATION_ESTABLISHING_MIN_DIMENSION = 256;
export const LOCATION_ESTABLISHING_MAX_DIMENSION = 2048;
export const LOCATION_ESTABLISHING_MAX_PIXELS = 2_097_152;
export const LOCATION_ESTABLISHING_MAX_SEED = 2_147_483_647;
export const LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH = 2_000;
/*
 * THE DGX SPARK DRAWS A PLACE AT 1 MP (2026-09-29). Its stills read a place as
 * Image 1 through ImageScaleToTotalPixels (1 MP, nearest-exact), so a
 * 1024x576 plate (0.59 MP) reached every still blown up 1.33x by nearest
 * neighbour. 1344x768 is 1.03 MP: the plate arrives at its own size. The
 * server's default stays 1024x576, because stored Runs that omitted a size
 * are validated against it; the studio sends this size explicitly.
 */
export const LOCATION_ESTABLISHING_KLEIN_DEFAULT_WIDTH = 1344;
export const LOCATION_ESTABLISHING_KLEIN_DEFAULT_HEIGHT = 768;
/** A world's look: the words every place inside it carries after its own (2026-09-29). */
export const LOCATION_WORLD_LOOK_MAX_LENGTH = 600;

export const LOCATION_ESTABLISHING_PROMPT_POLICY = Object.freeze({
  id: "wide-empty-photoreal-v2",
  clauses: Object.freeze([
    "wide cinematic establishing shot of the completely empty location",
    "unpopulated, no people, no person, no figures, deserted",
    "atmospheric depth, photorealistic, high detail, premium color grade",
  ]),
});

const LOCATION_ESTABLISHING_PROMPT_SUFFIX =
  `, ${LOCATION_ESTABLISHING_PROMPT_POLICY.clauses.join(", ")}`;

/** Largest stored description for which the visible default always fits. */
export const LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH =
  LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH
  - LOCATION_ESTABLISHING_PROMPT_SUFFIX.length;

/** Return the exact default value for the Recipe's declared `prompt` slot. */
/*
 * A PLACE'S DEFAULT PROMPT IS ITS OWN WORDS, THEN ITS WORLD'S LOOK (2026-09-29,
 * MEASURED_REFERENCE §8cl). It was the place's words followed by the world's
 * whole description, and the world's description is a ROOM: "blast doors
 * sealed shut along the walls", "deep sections disappear into darkness". Nine
 * of the Vault's ten places came back as the Vault's corridor. Same seeds,
 * same klein package, only the words differing, across three places: the
 * place's own words alone drew the place in another world (a gothic
 * cathedral, brick arches); its words plus the world's material, light and
 * mood sentences drew the place, in the world, 9 of 9. So a world carries a
 * look, written by the artist, and never its description. Without a look the
 * default is the place's own words, and the studio says so.
 */
export function compilePlaceEstablishingPrompt(
  placeDescription: string,
  worldLook: string | null | undefined,
): string {
  const look = worldLook?.trim();
  if (look) {
    try {
      return compileLocationEstablishingPrompt(`${placeDescription}, ${look}`);
    } catch {
      /* too long together: the place's own words */
    }
  }
  return compileLocationEstablishingPrompt(placeDescription);
}

export function compileLocationEstablishingPrompt(description: string): string {
  const textError = validatePromptText(description, "executable");
  if (textError) {
    throw new Error(`location description: ${textError}`);
  }
  if (description.length > LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH) {
    throw new Error(
      `location description must be a non-blank string of at most ${LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH} characters.`,
    );
  }
  return [description, ...LOCATION_ESTABLISHING_PROMPT_POLICY.clauses].join(", ");
}
