import type { LabRecipe } from "@/lib/lab/lab-recipe";
import { compareLabRecipes, type LabRecipeComparison } from "@/lib/lab/lab-compare";

/**
 * COMPARE'S VIEW RULES (lab plan step 7), pure and client-safe so the page's
 * sentences are tested as values.
 *
 * Up to four Runs: A is the reference, and B, C and D each carry a badge
 * computed from THEIR receipt against A's: "reproduction" (the same recipe),
 * "controlled: <knob>" (exactly one thing differs, named), or "not
 * controlled: N differences". Wipe and flicker compare A with B. The 1:1 view
 * draws each take at one video pixel per CSS pixel, cropped at the same place
 * in every pane, and the crops name the frame's edges first (AGENTS.md: check
 * the frame EDGES at full size; partial figures hide there). The stage the
 * takes are drawn on fits the window, so every chosen take and the transport
 * are in view at once (`labCompareStageHeight`, `labCompareColumns`).
 */

export const LAB_COMPARE_SLOTS = Object.freeze(["A", "B", "C", "D"] as const);
export type LabCompareSlot = (typeof LAB_COMPARE_SLOTS)[number];

export type LabCompareLayout = "grid" | "wipe" | "flicker";

export const LAB_COMPARE_LAYOUTS: readonly { readonly id: LabCompareLayout; readonly label: string; readonly blurb: string }[] = Object.freeze([
  Object.freeze({ id: "grid", label: "Side by side", blurb: "every chosen take in its own pane, played together" }),
  Object.freeze({ id: "wipe", label: "Wipe", blurb: "A over B in one frame; drag the edge across" }),
  Object.freeze({ id: "flicker", label: "Flicker", blurb: "A and B swap in place, so a difference jumps out" }),
]);

/** Where the 1:1 crop sits, as object-position percentages. Edges first. */
export const LAB_COMPARE_CROPS: readonly { readonly id: string; readonly label: string; readonly x: number; readonly y: number }[] = Object.freeze([
  Object.freeze({ id: "top-left", label: "top left", x: 0, y: 0 }),
  Object.freeze({ id: "top", label: "top", x: 50, y: 0 }),
  Object.freeze({ id: "top-right", label: "top right", x: 100, y: 0 }),
  Object.freeze({ id: "left", label: "left", x: 0, y: 50 }),
  Object.freeze({ id: "centre", label: "centre", x: 50, y: 50 }),
  Object.freeze({ id: "right", label: "right", x: 100, y: 50 }),
  Object.freeze({ id: "bottom-left", label: "bottom left", x: 0, y: 100 }),
  Object.freeze({ id: "bottom", label: "bottom", x: 50, y: 100 }),
  Object.freeze({ id: "bottom-right", label: "bottom right", x: 100, y: 100 }),
]);

/** The four choices, from whatever was handed over (extra ids are dropped, missing ones are empty). */
export function labCompareSelection(initial: readonly (string | null | undefined)[]): (string | null)[] {
  const unique = [...new Set(initial.filter((id): id is string => typeof id === "string" && id.length > 0))];
  return LAB_COMPARE_SLOTS.map((_, index) => unique[index] ?? null);
}

export interface LabCompareBadge {
  readonly tone: LabRecipeComparison["verdict"];
  readonly text: string;
  /** The same badge in a few words, for the label drawn ON a pane; the sentence stays in the drawer and the pane's full caption. */
  readonly short: string;
}

/** A pane's badge: its receipt against A's. */
export function labCompareBadge(comparison: LabRecipeComparison): LabCompareBadge {
  const counted = comparison.differences.filter((difference) => difference.counted);
  switch (comparison.verdict) {
    case "same-recipe":
      return { tone: comparison.verdict, text: "reproduction: the same recipe as A", short: "reproduction" };
    case "controlled":
      return { tone: comparison.verdict, text: `controlled: only ${counted[0].knob} differs from A`, short: `controlled: ${counted[0].knob}` };
    case "not-controlled":
      return { tone: comparison.verdict, text: `not controlled: ${counted.length} differences from A`, short: `not controlled: ${counted.length}` };
    default:
      return { tone: comparison.verdict, text: "not comparable yet: a receipt has no compiled graph", short: "not comparable yet" };
  }
}

/** A package id as a pane's label shows it: the prefix every LTX 2.5 package shares is dropped (the full id is in the drawer). */
export function labComparePackageShort(packageId: string | null | undefined): string {
  return (packageId ?? "").replace(/^ltx25-/, "") || "unknown package";
}

/** The seed a take's RECEIPT binds (never the form's), or null while its recipe is not read. */
export function labCompareReceiptSeed(recipe: LabRecipe | null | undefined): string | null {
  const bound = recipe?.bindings.find((binding) => binding.slot === "seed")?.value;
  if (typeof bound === "number" || typeof bound === "string") return String(bound);
  const first = recipe?.seeds[0]?.value;
  return typeof first === "number" || typeof first === "string" ? String(first) : null;
}

/** Width over height from the size a receipt binds, or null when it binds none (the player's own size is read once it loads). */
export function labCompareRecipeAspect(recipe: LabRecipe | null | undefined): number | null {
  const size = (slot: string) => recipe?.bindings.find((binding) => binding.slot === slot)?.value;
  const width = size("width");
  const height = size("height");
  return typeof width === "number" && typeof height === "number" && width > 0 && height > 0 ? width / height : null;
}

/**
 * THE STAGE FITS THE WINDOW (owner, 2026-09-26, on /rnd?tab=compare: all four
 * takes were not in view at once and it took "scrolling too much"; "we have to
 * be able to show all four at the same time").
 *
 * The stage (the takes, and the transport under them) is as tall as the
 * window less everything above it, measured where the stage actually starts,
 * and less what the page keeps below it: the main column's bottom padding
 * (4rem), which clears the radio bar fixed to the bottom of the window with a
 * small gap. On Compare the Lab drops its own bottom padding (lab-shell.tsx),
 * so nothing else is reserved and the page does not scroll. Until it is
 * measured it assumes 20rem above it.
 */
export const LAB_COMPARE_STAGE_BELOW_REM = 4;
export const LAB_COMPARE_STAGE_MIN_REM = 20;
const LAB_COMPARE_STAGE_ABOVE_GUESS_REM = 20;

/**
 * The row each take's label sits in, ABOVE its frame and never on it: a label
 * on the picture covers a corner, and the corners and edges are where extra
 * figures hide (AGENTS.md). One line of 1rem and a 0.25rem gap, taken from the
 * height each frame is fitted to.
 */
export const LAB_COMPARE_LABEL_REM = 1.25;

/** The stage's CSS height, given where it starts on the page (px from the document's top) or null before that is measured. */
export function labCompareStageHeight(top: number | null): string {
  const above = top === null ? `${LAB_COMPARE_STAGE_ABOVE_GUESS_REM}rem` : `${Math.max(0, Math.round(top))}px`;
  return `max(${LAB_COMPARE_STAGE_MIN_REM}rem, calc(100dvh - ${above} - ${LAB_COMPARE_STAGE_BELOW_REM}rem))`;
}

/** The part of an element's tree `labCompareStageWatch` walks (the DOM's own fields). */
export interface LabCompareTreeNode {
  readonly parentElement: LabCompareTreeNode | null;
  readonly previousElementSibling: LabCompareTreeNode | null;
}

/**
 * WHAT CAN MOVE THE STAGE, to be watched for size changes.
 *
 * The stage starts below everything before it in the page: the site's header,
 * the Lab's tab row and queue, the pickers, an error line. Any of those
 * changing height moves the stage without the window being resized, and
 * watching only the page's body missed it (review, 2026-09-26: the queue
 * opened while comparing pushed C and D under the sticky transport, and they
 * stayed there until the window was resized, because the body stays pinned at
 * the window's height). So this is every element BEFORE the stage at every
 * level, and every element that contains it (which grows when something
 * inside it appears later, such as an error line), up to the document's root.
 */
export function labCompareStageWatch<T extends LabCompareTreeNode>(stage: T): T[] {
  const watched: T[] = [];
  for (let node: T | null = stage; node; node = node.parentElement as T | null) {
    if (node !== stage) watched.push(node);
    for (let before = node.previousElementSibling as T | null; before; before = before.previousElementSibling as T | null) watched.push(before);
  }
  return watched;
}

/**
 * How many columns show `count` takes largest in a box. Every pane is the
 * biggest picture of `aspect` that fits its cell under its label row; two
 * columns (2x2 for four) stand unless another layout makes that picture wider
 * by more than a pixel. Four takes are one column, 2x2, or four across, never
 * three and one. Unmeasured, two columns.
 */
export function labCompareColumns(
  count: number,
  box: { readonly width: number; readonly height: number } | null,
  aspect: number,
  gap = 8,
  label = LAB_COMPARE_LABEL_REM * 16,
): number {
  if (count <= 1) return 1;
  if (!box || !(box.width > 0) || !(box.height > 0) || !(aspect > 0)) return 2;
  const pictureWidth = (columns: number) => {
    const rows = Math.ceil(count / columns);
    const cellWidth = (box.width - (columns - 1) * gap) / columns;
    const cellHeight = (box.height - (rows - 1) * gap) / rows - label;
    return Math.min(cellWidth, cellHeight * aspect);
  };
  let best = 2;
  let widest = pictureWidth(2);
  for (const columns of count === 4 ? [1, 4] : count === 3 ? [1, 3] : [1]) {
    const width = pictureWidth(columns);
    if (width > widest + 1) {
      best = columns;
      widest = width;
    }
  }
  return best;
}

/** Every chosen pane after A, compared with A (null where either recipe is not read yet). */
export function labCompareAgainstA(
  chosen: readonly (string | null)[],
  recipes: Readonly<Record<string, LabRecipe>>,
): readonly (LabRecipeComparison | null)[] {
  const a = chosen[0] ? recipes[chosen[0]] : undefined;
  return chosen.map((runId, index) => {
    if (index === 0 || !runId || !a || !recipes[runId]) return null;
    return compareLabRecipes(a, recipes[runId]);
  });
}

/** One frame, in seconds, at the frame rate A's receipt binds (24 when it binds none). */
export function labCompareFrameSeconds(recipe: LabRecipe | null | undefined): number {
  const fps = recipe?.bindings.find((binding) => binding.slot === "fps")?.value;
  return typeof fps === "number" && fps > 0 ? 1 / fps : 1 / 24;
}
