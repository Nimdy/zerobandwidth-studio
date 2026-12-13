/**
 * WHAT DREW THIS STILL — the package that actually ran, named for a person.
 *
 * ## Why this exists
 *
 * The shot panel offers a "Model that draws the still" selector, and that
 * selector is a CHOICE ABOUT THE NEXT RENDER. Nothing anywhere said what drew
 * the one on screen. On 2026-09-17 a shot displayed a still drawn by the Qwen
 * conditioned keyframe package while its `stillEngine` field read `null` — the
 * selector was empty and the picture was real, and the two had nothing to do
 * with each other. A producer reading that panel would conclude the default had
 * drawn it, which is a guess.
 *
 * The evidence was never missing. The keyframe Run's receipt records
 * `packageId` and the exact model artifact locators. It simply had to be opened
 * and read, which is a different act from looking at the picture.
 *
 * ## Why a map rather than the id
 *
 * `qwen-image-edit-2511-project-keyframe` is precise and unreadable. The names
 * here match the wording the still-engine selector already uses, so the same
 * model is called the same thing whether a producer is choosing it or reading
 * what happened. An id with no entry is shown AS ITS ID rather than as
 * "unknown": a name we have not written yet is still evidence, and hiding it
 * would reintroduce exactly the blindness this module exists to remove.
 */

/** The still-producing packages, and what to call each one on screen. */
const STILL_PACKAGE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  "qwen-image-edit-2511-project-keyframe": "Qwen Image Edit 2511 · conditioned",
  "qwen-image-edit-2511-project-keyframe-two-reference": "Qwen Image Edit 2511 · conditioned, two references",
  /* The four words-only and three-reference klein graphs were captioned with their raw ids (audit, 2026-09-28): 163 + 82 Spark keyframes. */
  "flux2-klein-4b": "FLUX.2 klein 4B · words only",
  "flux2-klein-4b-edit": "FLUX.2 klein 4B",
  "flux2-klein-4b-edit-two-reference": "FLUX.2 klein 4B · two references",
  "flux2-klein-4b-edit-three-reference": "FLUX.2 klein 4B · three references",
  "flux2-klein-base-4b": "FLUX.2 klein base 4B · words only",
  "flux2-klein-base-4b-edit": "FLUX.2 klein base 4B",
  "flux2-klein-base-4b-edit-two-reference": "FLUX.2 klein base 4B · two references",
  "flux2-klein-base-4b-edit-three-reference": "FLUX.2 klein base 4B · three references",
  "flux2-klein-base-4b-card": "FLUX.2 klein base 4B · card settings",
  "flux2-klein-base-4b-card-edit": "FLUX.2 klein base 4B · card settings",
  "flux2-klein-base-4b-card-edit-two-reference": "FLUX.2 klein base 4B · card settings, two references",
  "flux2-klein-base-4b-card-edit-three-reference": "FLUX.2 klein base 4B · card settings, three references",
  "z-image-turbo": "Z-Image Turbo",
  "z-image-base": "Z-Image base",
});

export interface StillProvenance {
  /** The exact package id the Run recorded. Never invented. */
  readonly packageId: string;
  /** That package in the selector's own words, or the id when it has no name yet. */
  readonly label: string;
  /** The Run that produced the still on screen, for the receipt link. */
  readonly runId: string;
}

/**
 * Read the package id out of a keyframe Run receipt.
 *
 * Deliberately tolerant of shape and never throws: this is a caption, and a
 * caption that breaks a panel is worse than a caption that is absent. It reads
 * the workflow-package event's `packageId`, which is the field the admission
 * writes, rather than inferring a model from graph node contents — the graph
 * names weight FILES, and two packages can load the same weights.
 */
export function stillPackageIdFromReceipt(receipt: unknown): string | null {
  const history = (receipt as { history?: unknown })?.history;
  if (!Array.isArray(history)) return null;
  for (const event of history) {
    const payload = (event as { payload?: { packageId?: unknown } })?.payload;
    const packageId = payload?.packageId;
    if (typeof packageId === "string" && packageId.trim().length > 0) return packageId.trim();
  }
  return null;
}

/** Name a package for a reader; an unnamed id is shown as itself, never as "unknown". */
export function stillPackageLabel(packageId: string): string {
  return STILL_PACKAGE_NAMES[packageId] ?? packageId;
}

/** The whole caption, or null when this shot's still has no Run to read. */
export function stillProvenance(
  runId: string | null | undefined,
  receipt: unknown,
): StillProvenance | null {
  if (!runId) return null;
  const packageId = stillPackageIdFromReceipt(receipt);
  if (!packageId) return null;
  return { packageId, label: stillPackageLabel(packageId), runId };
}
