/**
 * Client-safe, pure facts for the `character-reference@1` Recipe.
 *
 * ## Why this Recipe exists
 *
 * Every other library kind generates through an admitted Workflow Package with a
 * Generation Receipt. Characters — the kind everything downstream verifies
 * identity against — did not: the four visible reference tiles ran an unpackaged
 * legacy route that called `getTemplate` + `buildKeyframe` and queued directly.
 *
 * That was not merely a missing receipt. The route created no `cockpit_jobs` row,
 * and `generation_receipt_events` declares
 * `FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id)` — so a receipt for a
 * character view was structurally impossible, not just absent. There was nothing
 * for the reader to join on, no replay, no diff, no verification.
 *
 * ## Why it is a new Recipe and not a new Package
 *
 * `z-image-turbo` is already a registered sovereign Workflow Package with five
 * declared slots, pinned by SHA and shared by items, locations and project
 * keyframes. Its slot table is a slot-for-slot match with what the legacy
 * builder wrote, so this Recipe compiles the SAME graph the tiles already
 * produced: same model cost, same output, no visual change and nothing to
 * re-qualify. Template bytes are untouched, which is non-negotiable — they feed
 * the package SHA that stored receipts are re-read against.
 *
 * ## Why it cannot be one of the existing packaged character recipes
 *
 * The six managed-reference recipes (headshot, side, ¾-left, ¾-right, body,
 * back) all refuse anything but `qwen-image-edit` and carry
 * `authority: "selected-source-artifact"` — they CONDITION ON AN IMAGE. But
 * `templates/z-image-turbo.json` declares zero `LoadImage` nodes, and a
 * character's FIRST image is the one that has no source to condition on. That is
 * the deadlock the legacy route was left alive to avoid, and it is exactly the
 * gap this Recipe fills: text in, first reference out, receipted.
 *
 * ## What is pinned here, and why it moved
 *
 * The per-view framing and dimensions used to live in `character-config.ts` as
 * ordinary mutable UI helpers. A Recipe's declared-slot values must be stable
 * facts — if the framing text drifts, two Runs with the same receipt are not
 * comparable — so they are pinned here and the compiler is pure. This module
 * reads no mutable Character state and never compiles or mutates a graph.
 */

import { stripScreenGraphics } from "./prompt";
import { validatePromptText } from "./prompt-text";
import type { CharacterView } from "./types";

export const CHARACTER_REFERENCE_RECIPE_ID = "character-reference";
export const CHARACTER_REFERENCE_RECIPE_VERSION = "1";

/**
 * The pinned Z-Image Workflow Package's declared output artifact id.
 *
 * Character semantics belong to the Recipe; artifact ROLES must stay
 * byte-for-byte compatible with the package manifest the worker consumes.
 */
export const CHARACTER_REFERENCE_OUTPUT_ROLE = "generated-image";

export const CHARACTER_REFERENCE_MAX_SEED = 2_147_483_647;
export const CHARACTER_REFERENCE_MAX_PROMPT_LENGTH = 2_000;

/**
 * The four views this Recipe produces.
 *
 * `front` is deliberately absent: the Studio renamed the producer-facing slot to
 * `body`, the two carry identical framing, and offering both would put two names
 * on one render. A stored legacy `front` still reads; nothing here writes one.
 */
export const CHARACTER_REFERENCE_VIEWS = Object.freeze(
  ["headshot", "body", "side", "back"] as const,
);

export type CharacterReferenceRecipeView = (typeof CHARACTER_REFERENCE_VIEWS)[number];

export function isCharacterReferenceRecipeView(
  value: unknown,
): value is CharacterReferenceRecipeView {
  return typeof value === "string"
    && (CHARACTER_REFERENCE_VIEWS as readonly string[]).includes(value);
}

/**
 * Render size per view, pinned.
 *
 * These are the same numbers the legacy tiles used. They are duplicated here
 * rather than imported from the mutable config so that a UI tweak cannot silently
 * change what a receipted Run declares — the whole point of a declared slot.
 */
export const CHARACTER_REFERENCE_DIMS: Readonly<
  Record<CharacterReferenceRecipeView, { readonly width: number; readonly height: number }>
> = Object.freeze({
  headshot: Object.freeze({ width: 768, height: 960 }),
  body: Object.freeze({ width: 768, height: 1152 }),
  side: Object.freeze({ width: 768, height: 1152 }),
  back: Object.freeze({ width: 768, height: 1152 }),
});

/** The framing clause for each view, pinned with the Recipe. */
export const CHARACTER_REFERENCE_FRAMING: Readonly<
  Record<CharacterReferenceRecipeView, string>
> = Object.freeze({
  headshot:
    "headshot portrait, face and shoulders, facing the camera, sharp focus on the face",
  body:
    "full-body character reference, standing front view facing the camera, whole figure from head to feet in frame",
  side:
    "full-body character reference, standing side profile view, whole figure from head to feet in frame",
  back:
    "full-body character reference, standing back view facing away from the camera, whole figure from head to feet in frame",
});

/**
 * The studio conditions every reference shares.
 *
 * A reference pack is only useful if the four views agree on everything except
 * the camera — a background or light that drifts between them reads as a
 * different person later.
 */
export const CHARACTER_REFERENCE_PROMPT_POLICY = Object.freeze({
  id: "plain-studio-reference-v1",
  clauses: Object.freeze([
    "plain seamless off-white studio background, soft even lighting, photorealistic, high detail",
    "no text, no watermark, no logo",
  ]),
});

const SUFFIX_LENGTH = CHARACTER_REFERENCE_PROMPT_POLICY.clauses
  .reduce((total, clause) => total + clause.length + 2, 0);

/** Longest stored description for which every view's compiled prompt still fits. */
export const CHARACTER_REFERENCE_MAX_DESCRIPTION_LENGTH =
  CHARACTER_REFERENCE_MAX_PROMPT_LENGTH
  - SUFFIX_LENGTH
  - Math.max(...Object.values(CHARACTER_REFERENCE_FRAMING).map((f) => f.length + 2));

/**
 * The exact value this Recipe binds to the package's `prompt` slot.
 *
 * `stripScreenGraphics` runs on the description FIRST and is not decoration. The
 * package samples at cfg≈1, which makes the trailing "no text, no watermark"
 * inert — so a description mentioning a band-logo t-shirt (very common when a
 * description was written from a photo) burns a literal logo into the reference,
 * and every later render inherits it. Stripping on the positive side is the only
 * chokepoint that works.
 */
export function compileCharacterReferencePrompt(
  description: string,
  view: CharacterReferenceRecipeView,
): string {
  const textError = validatePromptText(description, "executable");
  if (textError) {
    throw new Error(`character description: ${textError}`);
  }
  if (description.length > CHARACTER_REFERENCE_MAX_DESCRIPTION_LENGTH) {
    throw new Error(
      `character description must be a non-blank string of at most ${CHARACTER_REFERENCE_MAX_DESCRIPTION_LENGTH} characters.`,
    );
  }
  return [
    stripScreenGraphics(description.trim()),
    CHARACTER_REFERENCE_FRAMING[view],
    ...CHARACTER_REFERENCE_PROMPT_POLICY.clauses,
  ]
    .filter(Boolean)
    .join(", ");
}

/** The output prefix a Run writes under, so files land where the library reads. */
export function characterReferenceOutputPrefix(
  characterId: string,
  view: CharacterReferenceRecipeView,
): string {
  return `character-library/${characterId}/${view}`;
}

/** Narrow a stored `CharacterView` to the four this Recipe produces. */
export function asCharacterReferenceRecipeView(
  view: CharacterView,
): CharacterReferenceRecipeView | null {
  // `front` is a legacy alias for `body` and is never produced by this Recipe.
  if (view === "front") return "body";
  return isCharacterReferenceRecipeView(view) ? view : null;
}
