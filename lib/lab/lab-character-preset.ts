/**
 * "PUT A CHARACTER IN" (2026-09-27): the Image tab's preset for the study's
 * recipe (t2v-study E3/E3b). Client-safe constants; nothing here is sent by
 * itself.
 *
 * THE RECIPE: let LTX draw the world, save a frame of it, then have klein
 * edit the character into that frame with its two-reference graph. Image 1 is
 * the plate (the frame), image 2 the character's ADOPTED headshot or front
 * picture. The study used klein BASE 4B at the house settings (20 steps, CFG
 * 5, `flux2-klein-base-4b-edit-two-reference`), not the model card's 50-step
 * settings, at 1920 × 1088 and four seeds, and so does this preset.
 *
 * THE WORDS ARE THE ARTIST'S. The preset puts starting words into the Image
 * tab's own prompt box, where they are read, edited and sent byte for byte by
 * the ordinary Render; nothing is appended at queue time and no character's
 * name or looks are ever written in (the picture carries them). The starting
 * words keep the study's NAMED form, which put her in on 4 of 4 seeds against
 * 1 of 4 for words that named no image. klein's encoder adds no picture labels
 * of its own (the Qwen rule against naming images does not carry over), but
 * that was measured on one composition, and the generic "person" wording below
 * is unmeasured; the study's exact words are offered beside it.
 */

export const LAB_CHARACTER_PRESET = Object.freeze({
  /** The Image tab's engine: FLUX.2 klein base 4B at the house settings. */
  engineId: "flux2-klein-base",
  /** The graph two pictures select on that engine: the one the study ran. */
  packageId: "flux2-klein-base-4b-edit-two-reference",
  width: 1920,
  height: 1088,
  seeds: 4,
});

/** The named form with nothing about any scene or person: edit it to say who is replaced and what stays. */
export const LAB_CHARACTER_PRESET_START_TEXT =
  "Replace the person in image 1 with the person from image 2, lit by the same light as image 1. Everything else in image 1 stays exactly as it is.";

/** The study's exact words for its one matrix frame (E3b, 4 of 4 seeds), verbatim. */
export const LAB_CHARACTER_PRESET_STUDY_TEXT =
  "Replace the man in image 1 with the woman from image 2, her face turned three-quarters toward the right edge of the frame, lit by the same cold blue light. The black letterbox bars, the dark blue lattice behind her, the red and blue points of light and the shallow focus stay exactly as they are.";
