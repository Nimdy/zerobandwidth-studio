import { storyboardSketchEnginesOn, storyboardSketchEngineBornOn,
  type StoryboardSketchEngine, type StoryboardSketchMedium, type StoryboardSketchFidelity, type StoryboardSketchFigures } from "@/lib/projects/storyboard-board-types";

/** Shared technical menu only; no project exemplar or music material. */
export const DIRECTOR_SKETCH_MEDIA: Readonly<Partial<Record<StoryboardSketchMedium, string>>> = Object.freeze({
  graphite: "pencil on white paper, no colour; the plainest to read a cut from",
  "graphite-spot-colour": "pencil on white paper, with colour only in the light itself and what it falls on",
  "luminous-line": "fine glowing line work on a black ground, every form described by light",
  "colour-illustration": "a painted colour scene in the piece's own palette, broad brushwork, simplified backgrounds",
  "ink-marker": "black ink line and flat grey marker tones on white paper, strong shapes",
  "blue-line-rough": "light blue construction lines under dark pencil on white paper",
  "charcoal-thumbnail": "soft charcoal values on toned grey paper, big shapes of light and dark",
});

/*
 * NAMED, NOT RANKED BY SPEED (2026-09-28). "quick" was "the fast model", listed
 * first, and the brain chose it on the DGX Spark for both boards it styled
 * (845ad9fd, 5e658fe5): 92 Z-Image Turbo sketches, 82 of them then edited by
 * klein as Image 1 of a still. Each engine now says which model it is, and on
 * the Spark the engine that draws the stills is offered first
 * (`directorSketchEnginesOn`).
 */
export const DIRECTOR_SKETCH_ENGINES: Readonly<Partial<Record<StoryboardSketchEngine, string>>> = Object.freeze({
  quick: "Z-Image Turbo, about half a minute a panel; the medium's words carry the style",
  "flux2-klein": "FLUX.2 klein distilled, four steps, reading the same words",
  "flux2-klein-base": "FLUX.2 klein base, twenty steps, reading the same words; on the DGX Spark the same model draws the stills, so the sketch previews their look",
  "z-image-base": "Z-Image Base, twenty-five steps, reading the same words",
});

export const DIRECTOR_SKETCH_FIDELITIES: Readonly<Record<StoryboardSketchFidelity, string>> = Object.freeze({
  loose: "gestural thumbnails, only the largest shapes resolved",
  drawn: "confident line work with hatching",
  rendered: "worked up in full, dense continuous tone",
});

export const DIRECTOR_SKETCH_FIGURES: Readonly<Record<StoryboardSketchFigures, string>> = Object.freeze({
  people: "figures drawn however the panel's words describe them",
  silhouettes: "every figure a proportional silhouette with body volume, read by its posture",
  wisps: "every figure a being of flowing filaments of light around a glowing core (a cast of light beings only)",
});

export function planningSketchEnginesOn(profileId: string | null | undefined): StoryboardSketchEngine[] {
  const engines = storyboardSketchEnginesOn(profileId).filter((engine) => DIRECTOR_SKETCH_ENGINES[engine] !== undefined);
  const born = storyboardSketchEngineBornOn(profileId);
  return born && engines.includes(born) ? [born, ...engines.filter((engine) => engine !== born)] : engines;
}
