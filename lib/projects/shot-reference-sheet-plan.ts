import type { ComfyRef, Project, Shot } from "./types";
import { shotCastCharacterIds } from "./prompt";

/**
 * WHICH IMAGES BELONG ON THIS SHOT'S REFERENCE SHEET.
 *
 * ## Why this exists
 *
 * `composePanels` (ingredients-reference-sheet-server.ts) composites a character's
 * own art into a sheet on a black ground, exactly the shape the adapter card asks
 * for. It has worked for weeks and NOTHING CALLED IT. The only way to put a sheet
 * on a shot was to hand-upload an image at exactly the output geometry, and
 * nothing checked that the image depicted the shot's cast.
 *
 * On 2026-09-18 that gap was not theoretical: the sheet attached to a Zero shot
 * was a full-body render of BANDWIDTH'S WISP — a different character, with legs
 * the character does not have. It passed every guard, because the only guard was
 * "is it 960x544".
 *
 * ## What the adapter card asks for
 *
 * "One clean panel per distinct visual element (each character as a face close-up
 * + body turnaround, each prop as a product-style render, and one clean location
 * panel), laid out on a black background with no text." And: "It does not
 * reproduce identities that are absent from the supplied sheet."
 *
 * That last sentence is why this planner REFUSES rather than trims. Silently
 * dropping the third cast member would produce a sheet that cannot render them,
 * with nothing anywhere saying so — the same invisible failure this module exists
 * to end.
 *
 * ## Frozen, not live
 *
 * Panels resolve from `project.castDescriptors`, the snapshot `updateShot` freezes
 * when a shot is cast — never from the character library. The render path is
 * forbidden from reading the library (project-character-source-snapshot.test.mjs)
 * so a library edit mid-flight cannot change what a Run renders. Re-casting is the
 * refresh command.
 *
 * ## Why face AND body, measured
 *
 * A face-only panel was measured (2026-08-17) to carry identity well (anchor
 * 0.673) and to transfer NO WARDROBE at all — with a pure face crop the model had
 * no garment to copy and invented underwear. Adding turnaround panels costs
 * FRAMING rather than identity: the 4-panel arm's 0.115 sits at a 0.097 median
 * face height, below the 0.15 interpretability floor, and one framing sentence in
 * the prompt returned the same sheet to 0.661 against the 1-panel 0.673. So both
 * panels go on, and framing is the prompt's job.
 */

/**
 * FOUR: two characters, a face and a body each.
 *
 * The compositor lays out a second row past three panels, so the ceiling here is
 * about FACE PIXELS rather than layout. The sheet is composed at the shot's
 * native geometry (960x544 today): four panels are 472x264 cells, six are
 * 310x264. A small face in this product is not blurred but SUBSTITUTED, so every
 * extra panel trades identity detail for coverage.
 *
 * Two characters is the case worth paying that for -- it is the one a keyframe
 * genuinely cannot carry alone. A third wants a larger sheet bucket, not smaller
 * cells, so it refuses and says so.
 */
export const MAX_SHOT_SHEET_PANELS = 4;

export interface ShotSheetPanelPlan {
  /** Stored on the sheet record as provenance; never drawn onto the image. */
  readonly label: string;
  readonly ref: ComfyRef;
}

export type ShotSheetPlan =
  | { readonly ok: true; readonly panels: readonly ShotSheetPanelPlan[]; readonly castMemberIds: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/** The reviewed identity image for one cast member, frozen at casting. */
function facePanelRef(descriptor: { sourceArtifact?: { ref?: ComfyRef }; image?: ComfyRef | null }): ComfyRef | null {
  return descriptor.sourceArtifact?.ref ?? descriptor.image ?? null;
}

/**
 * The full-body turnaround, preferring the HASH-BOUND view.
 *
 * `viewArtifacts.body` carries a sha and byteLength from its reviewed adoption;
 * `turnarounds` is the same picture without provenance (an upload has none). The
 * bound one is preferred so a receipt can name the exact bytes, but an uploaded
 * body is still a real turnaround and is used when that is all there is.
 */
function bodyPanelRef(descriptor: {
  viewArtifacts?: Partial<Record<"body" | "side" | "back", { ref: ComfyRef }>>;
  turnarounds?: readonly ComfyRef[];
}): ComfyRef | null {
  return descriptor.viewArtifacts?.body?.ref ?? descriptor.turnarounds?.[0] ?? null;
}

/**
 * Plan this shot's sheet from its frozen cast.
 *
 * Pure and total: every refusal names the thing to fix and the place to fix it,
 * because this runs behind a button a producer pressed.
 */
export function planShotReferenceSheet(project: Project, shot: Shot): ShotSheetPlan {
  const castMemberIds = shotCastCharacterIds(shot);
  if (castMemberIds.length === 0) {
    return { ok: false, reason: "This shot has no cast, so there is nothing to build a reference sheet from. Cast a character onto the shot first." };
  }
  const panels: ShotSheetPanelPlan[] = [];
  for (const id of castMemberIds) {
    const descriptor = project.castDescriptors?.[id];
    if (!descriptor) {
      return { ok: false, reason: "This shot's cast is missing its saved snapshot. Re-cast the shot to refresh it, then build the sheet again." };
    }
    const face = facePanelRef(descriptor);
    if (!face) {
      return { ok: false, reason: `${descriptor.name} has no reviewed source image, so the sheet would carry no face for them. Open them in the character library, select a Source Artifact, then re-cast this shot.` };
    }
    panels.push({ label: `${descriptor.name} face`, ref: face });
    const body = bodyPanelRef(descriptor);
    /* A face-only panel was measured to transfer no wardrobe at all -- the model
     * invents clothing it was never shown. Worth saying out loud rather than
     * quietly building a sheet that will do that. */
    if (!body) {
      return { ok: false, reason: `${descriptor.name} has no full-body view, and a face-only sheet gives the model no clothing to copy — it invents its own. Upload or generate their Full Body, then re-cast this shot.` };
    }
    panels.push({ label: `${descriptor.name} full body`, ref: body });
  }
  if (panels.length > MAX_SHOT_SHEET_PANELS) {
    return {
      ok: false,
      reason: `A built sheet holds ${MAX_SHOT_SHEET_PANELS} panels — two characters, a face and a full body each — and this shot's ${castMemberIds.length} cast members need ${panels.length}. Past that the panels get too small to carry a face at this sheet size. Build the sheet on a shot with one or two characters, or upload a sheet you have laid out yourself.`,
    };
  }
  return { ok: true, panels, castMemberIds };
}

/**
 * Has the cast changed since a built sheet was composed?
 *
 * Only asked of sheets this planner built: an uploaded sheet has no recorded cast
 * and is the producer's own artefact, which this must not second-guess. Order is
 * part of the answer because panel 0 is the hero region -- re-ordering the cast
 * re-orders who the sheet is mostly about.
 */
export function referenceSheetCastDrift(
  sheet: { origin?: "cast" | "upload"; castMemberIds?: readonly string[] } | null | undefined,
  castMemberIds: readonly string[],
): string | null {
  if (!sheet || sheet.origin !== "cast" || !sheet.castMemberIds) return null;
  const same = sheet.castMemberIds.length === castMemberIds.length
    && sheet.castMemberIds.every((id, index) => id === castMemberIds[index]);
  return same
    ? null
    : "This shot's reference sheet was built for a different cast, so it shows people this shot no longer has, and misses people it does. Build the sheet again, or remove it.";
}
