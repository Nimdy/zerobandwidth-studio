import {
  LTX_PACKAGE_ID,
  ltxPackageIsTwoStage,
  ltxMotionConfigurationForPackage,
  ltxPackageLane,
  resolveLtxMotionConfiguration,
  type LtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { ltxClipDims, ltxTwoStageGeometryRefusal } from "@/lib/comfy/clip-dims";
/** Output pixel budgets. The shot aspect is rounded onto the LTX grid; these
 * are final pixels on two-stage graphs and sampled pixels on single-stage graphs.
 * Package selection shares the capability mapping in ltx-package-selection.
 * Measurements and topology: docs/LTX_2_5_REFERENCE.md.
 */
export const LTX_RENDER_BUDGET_IDS = ["native", "upscaled-2x"] as const;
export type LtxRenderBudgetId = (typeof LTX_RENDER_BUDGET_IDS)[number];

export interface LtxRenderBudget {
  id: LtxRenderBudgetId;
  label: string;
  example: string;
  targetPixels: number;
  blurb: string;
  measured: boolean;
}

/**
 * WHY THERE ARE ONLY TWO, AND WHY THAT IS NOT A 5090 LEASH.
 *
 * Both blurbs used to justify themselves purely against "a 32GB card", which on
 * 2026-09-19 led me to conclude the DGX Spark was being throttled by the owner's
 * smaller machine and to recommend a per-rig resolution swimlane. That was WRONG,
 * and the correction is worth keeping where the numbers live:
 *
 *   Lightricks' own LTX 2.5 example workflows set `EmptyLTXVLatentVideo` to
 *   960 x 544 x 121. The Ingredients example runs the 768x448 trained bucket.
 *   960x544 is the VENDOR'S bucket; we match it.
 *
 *   Their documented answer to "more pixels" is a two-pass process - "first at
 *   low resolution, then upscaled and refined at full resolution" - which is
 *   exactly what `upscaled-2x` does, and it is the default.
 *
 * So sampling higher than 960x544 is off the vendor's own recipe, not merely
 * untested. If it is ever tried, frame it as "can we beat Lightricks' design on
 * this hardware", and measure identity, not just pixels.
 */
export const LTX_RENDER_BUDGETS: Record<LtxRenderBudgetId, LtxRenderBudget> = {
  native: {
    id: "native",
    label: "Native",
    example: "960 x 544",
    targetPixels: 960 * 544,
    blurb:
      "Samples directly at 960x544 — Lightricks' OWN example bucket for LTX 2.5, "
      + "not a memory compromise: their T2V/I2V workflows set EmptyLTXVLatentVideo "
      + "to exactly 960x544x121. It also happens to fit a 32GB card, measured at "
      + "about 25.6 GiB peak there.",
    measured: true,
  },
  "upscaled-2x": {
    id: "upscaled-2x",
    label: "Upscaled 2x (two-stage)",
    example: "1920 x 1088",
    targetPixels: 1920 * 1088,
    blurb:
      "Samples at 960x544 and upsamples x2, so a face gets roughly double the "
      + "pixels. This IS the vendor's documented two-pass design - \"first at low "
      + "resolution, then upscaled and refined at full resolution\" - not a "
      + "workaround for a small card. Two-stage lane only. Measured at 27.0-27.7 "
      + "GiB peak (82-84% of a 32GB card) across six renders.",
    measured: true,
  },
};

export const LTX_DEFAULT_RENDER_BUDGET_ID: LtxRenderBudgetId = "upscaled-2x";

export const LTX_OFFERED_RENDER_BUDGET_IDS: readonly LtxRenderBudgetId[] = [
  "native",
  "upscaled-2x",
];

/** Execution guard reads numeric pixels because historical snapshots bind that
 * quantity. This compatibility guard does not change the selected package.
 */
export function ltxSingleStageBudgetRefusal(
  targetPixels: number,
  packageId: string,
): string | null {
  if (ltxPackageIsTwoStage(packageId)) return null;
  const native = LTX_RENDER_BUDGETS.native.targetPixels;
  if (!Number.isFinite(targetPixels) || targetPixels <= native) return null;
  const ratio = (targetPixels / native).toFixed(1);
  return (
    `This shot asks for ${ratio}x the validated render pixels on a lane that samples `
    + "them directly. Only the two-stage lane treats a budget that size as a FINAL "
    + "size, by sampling half of it and upsampling; here it is what the sampler is "
    + "handed, on a card that already peaks at 100% of its memory at the validated "
    + "geometry. Pin this shot to the two-stage package, or set the budget back to Native."
  );
}

/**
 * THE ONE SIZE RULE: can this lane render this canvas at this pixel budget?
 *
 * The worker applies both halves (`render-stage-server`), but only after a Run
 * is admitted. On deploy 212 a Film at "Native" with no lane pin was admitted
 * three times by Animate all and failed three times at once: the unpinned lane
 * is two-stage, the canvas resolves to 960x544, and 544 is not a multiple of 64.
 * Admission and the size menus read THIS function, so the menu, the queue and
 * the worker apply one rule.
 *
 * Returns a producer-readable reason naming the size, or null when it renders.
 * Pure and client-safe. It never picks another size or lane.
 */
export function ltxRenderSizeRefusal(input: {
  readonly packageId: string;
  readonly canvas: { readonly width: number; readonly height: number };
  readonly targetPixels: number;
}): string | null {
  if (!ltxPackageIsTwoStage(input.packageId)) {
    return ltxSingleStageBudgetRefusal(input.targetPixels, input.packageId);
  }
  const dims = ltxClipDims(input.canvas.width, input.canvas.height, input.targetPixels);
  return ltxTwoStageGeometryRefusal(dims.width, dims.height, input.canvas);
}

/**
 * What choosing a size would do, for a menu: render on the lane in force, render
 * after the lane change `ltxPackageForBudget` declares, or not render at all.
 * A menu shows `switchesTo` in the option, so a lane change is never silent.
 */
export function ltxRenderSizeChoice(input: {
  readonly budgetId: LtxRenderBudgetId;
  readonly resolvedPackageId: LtxPackageId;
  readonly canvas: { readonly width: number; readonly height: number };
}): { ok: true; switchesTo: LtxPackageId | null } | { ok: false; reason: string } {
  const targetPixels = LTX_RENDER_BUDGETS[input.budgetId].targetPixels;
  let switchesTo: LtxPackageId | null;
  try {
    switchesTo = ltxPackageForBudget({ budgetTargetPixels: targetPixels, resolvedPackageId: input.resolvedPackageId });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "This lane cannot use that size." };
  }
  const reason = ltxRenderSizeRefusal({ packageId: switchesTo ?? input.resolvedPackageId, canvas: input.canvas, targetPixels });
  return reason ? { ok: false, reason } : { ok: true, switchesTo };
}

export function isLtxRenderBudgetId(value: unknown): value is LtxRenderBudgetId {
  return (
    typeof value === "string" &&
    (LTX_RENDER_BUDGET_IDS as readonly string[]).includes(value)
  );
}

/** Preserve shot → project → default precedence and legacy unknown-ID fallback. */
export function resolveLtxRenderBudget(input: {
  pinnedBudgetId?: unknown;
  projectBudgetId?: unknown;
}): LtxRenderBudget {
  if (isLtxRenderBudgetId(input.pinnedBudgetId)) {
    return LTX_RENDER_BUDGETS[input.pinnedBudgetId];
  }
  if (isLtxRenderBudgetId(input.projectBudgetId)) {
    return LTX_RENDER_BUDGETS[input.projectBudgetId];
  }
  return LTX_RENDER_BUDGETS[LTX_DEFAULT_RENDER_BUDGET_ID];
}

export function resolveLtxTargetPixels(input: {
  pinnedBudgetId?: unknown;
  projectBudgetId?: unknown;
}): number {
  return resolveLtxRenderBudget(input).targetPixels;
}

/** Compatibility helper for size changes: preserve capability and temporal 2x.
 * Null means inherit/no package change; unsupported combinations throw a visible
 * refusal. New controls use resolveLtxMotionConfiguration for a typed result.
 */
export function ltxPackageForBudget(input: {
  readonly budgetTargetPixels: number | null;
  readonly resolvedPackageId: LtxPackageId;
}): LtxPackageId | null {
  if (input.budgetTargetPixels == null) return null;
  const current = ltxMotionConfigurationForPackage(input.resolvedPackageId);
  if (!current) throw new Error("The selected motion package is not supported.");
  const resolved = resolveLtxMotionConfiguration({
    ...current,
    outputSize: ltxSingleStageBudgetRefusal(input.budgetTargetPixels, LTX_PACKAGE_ID)
      ? "upscaled" : "native",
  });
  if (!resolved.ok) throw new Error(resolved.reason);
  /* Same LANE means no change: a stored CRF-12 revision is its lane already. */
  return ltxPackageLane(resolved.packageId) === ltxPackageLane(input.resolvedPackageId) ? null : resolved.packageId;
}

export function ltxBudgetForPackage(packageId: LtxPackageId): LtxRenderBudgetId {
  const configuration = ltxMotionConfigurationForPackage(packageId);
  if (!configuration) throw new Error("The selected motion package is not supported.");
  return configuration.outputSize === "upscaled" ? "upscaled-2x" : "native";
}
