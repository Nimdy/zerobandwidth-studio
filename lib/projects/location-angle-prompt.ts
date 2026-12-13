/**
 * THE WORDS AND THE SIZE ONE ANGLE OF A LOCATION IS DRAWN WITH (2026-11-17). Pure and client-safe, so the studio
 * shows exactly what the angles route binds and the route binds exactly what was shown.
 *
 *   side, closer  an EDIT of the location's own picture, binding the vocabulary's measured instruction and nothing
 *                 else (`composeLocationAngleInstruction`, MEASURED_REFERENCE §8cm);
 *   reverse       DRAWN by the place lane's words for this record, exactly as its studio composes its default prompt
 *                 (a place: its own words, then its world's look, §8cl; a world: its own words; then the Recipe's
 *                 clauses), with the composed clause appended as its last sentence.
 *
 * The angle's words come from the vocabulary module alone, so a fix to them is made once (lib/projects/location-angles.ts).
 */
import { LOCATION_ANGLE, composeLocationAngleInstruction, type LocationAngleIntent } from "./location-angles";
import { compileLocationEstablishingPrompt, compilePlaceEstablishingPrompt } from "./location-establishing-recipe";
import type { LocationAngleView } from "./types";

/** The place lane's words for this record: what its own picture's default prompt is. Throws when the words do not fit. */
export function locationAnglePlaceWords(
  location: { readonly description: string },
  parent: { readonly worldLook?: string | null } | null,
): string {
  return parent
    ? compilePlaceEstablishingPrompt(location.description, parent.worldLook)
    : compileLocationEstablishingPrompt(location.description);
}

export interface LocationAngleWords {
  readonly method: "edit" | "draw";
  readonly view: LocationAngleView;
  /** The exact text the Run binds. */
  readonly prompt: string;
  /** A drawing: the place lane's words before the clause (their digest marks a reverse drawn from earlier words). */
  readonly placeWords: string | null;
}

/** The words one angle binds. Throws the vocabulary's reason for an angle that cannot be drawn as measured. */
export function composeLocationAngleWords(
  intent: LocationAngleIntent,
  location: { readonly description: string },
  parent: { readonly worldLook?: string | null } | null,
): LocationAngleWords {
  const instruction = composeLocationAngleInstruction(intent);
  const angle = LOCATION_ANGLE[intent.kind];
  if (angle.method === "edit") return { method: "edit", view: angle.view, prompt: instruction, placeWords: null };
  const placeWords = locationAnglePlaceWords(location, parent);
  return { method: "draw", view: angle.view, prompt: `${placeWords}. ${instruction}`, placeWords };
}

/* The place lane draws at 1344x768 on the Spark (1.03 MP, the size its stills read a place at, §8cl). */
const EDIT_PIXELS = 1344 * 768;
const STEP = 16;
const clamp = (value: number) => Math.min(2048, Math.max(256, value));
const toStep = (value: number) => clamp(Math.round(value / STEP) * STEP);

/**
 * An edit's output size, from the picture it edits: the picture's own size when it is already about 1 MP on the Lab's
 * 16-pixel grid (a Spark place, 1344x768, stays 1344x768), otherwise its own aspect at about 1 MP (a 1024x576 plate is
 * drawn at 1360x768; §8cm drew one at 1344x768). Never stretched beyond the grid's rounding.
 */
export function locationAngleEditSize(width: number, height: number): { readonly width: number; readonly height: number } {
  if (!(width > 0 && height > 0)) return { width: 1344, height: 768 };
  const pixels = width * height;
  if (width % STEP === 0 && height % STEP === 0 && pixels >= EDIT_PIXELS * 0.9 && pixels <= EDIT_PIXELS * 1.1 && width <= 2048 && height <= 2048) {
    return { width, height };
  }
  const aspect = width / height;
  const scaledWidth = toStep(Math.sqrt(EDIT_PIXELS * aspect));
  return { width: scaledWidth, height: toStep(scaledWidth / aspect) };
}
