import { ltxMotionConfigurationForPackage } from "@/lib/comfy/ltx-package-selection";

/**
 * DOES THE CHOSEN LANE ACTUALLY USE WHAT THIS SHOT CARRIES?
 *
 * ## The gap this closes
 *
 * `resolveLtxPackageId` picks the clip lane from PINS and hardware alone — shot
 * pin, then project pin, then the two-stage default. It never looks at what the
 * producer supplied. So the two halves of a Shot can disagree, and nothing says
 * so.
 *
 * Demonstrated 2026-09-18 with one call: a Shot with a reviewed Ingredients
 * reference sheet attached was switched to `ltx25-i2v-two-stage`, which has no
 * sheet input at all. The PATCH was accepted, the sheet stayed on the record, and
 * the render would have quietly ignored it. The producer prepared a sheet at an
 * exact geometry, reviewed it, and would have got a clip that never read it, with
 * nothing anywhere saying why the character did not hold.
 *
 * The opposite direction was already guarded: a reference lane with NO sheet is
 * refused at admission ("Prepare and review this Shot's reference sheet"). This
 * is the missing mirror.
 *
 * ## Why it reports rather than re-routes
 *
 * Choosing the lane from the inputs would be the other fix, and it is worse here.
 * The lane decides cost, resolution rules and output size, and a Shot silently
 * changing method because a file was attached is exactly the kind of invisible
 * decision this session spent the night untangling. The artist owns motion; this
 * tells them the two choices disagree and names both ways out.
 */

/** The capabilities whose graphs actually read a reference sheet. */
const SHEET_READING_CAPABILITIES: ReadonlySet<string> = new Set(["reference-sheet", "reference-only"]);

export interface UnusedShotInput {
  /** The field the producer filled in that this lane will not read. */
  readonly input: "ingredientsReferenceSheet";
  /** Said to the producer, naming both ways out. */
  readonly message: string;
}

/**
 * What this Shot carries that its lane cannot use.
 *
 * Pure and input-shaped rather than Shot-shaped, so the render admission, the
 * shot panel and a test can all ask the same question without a store.
 */
export function unusedShotInputs(input: {
  readonly packageId: string | null | undefined;
  readonly hasReferenceSheet: boolean;
}): readonly UnusedShotInput[] {
  if (!input.hasReferenceSheet) return [];
  const configuration = ltxMotionConfigurationForPackage(input.packageId);
  /* An unknown pin is not evidence of a mismatch: it decodes nowhere, and the
   * package resolver refuses it on its own terms. Claiming the sheet is ignored
   * would be inventing a fact about a lane we cannot read. */
  if (!configuration) return [];
  if (SHEET_READING_CAPABILITIES.has(configuration.capability)) return [];
  return [
    Object.freeze({
      input: "ingredientsReferenceSheet" as const,
      message:
        "This shot carries a reviewed reference sheet, but its motion method does not read one, so the sheet would be ignored and the character would come only from the opening still. Choose a reference-sheet motion method, or remove the sheet.",
    }),
  ];
}
