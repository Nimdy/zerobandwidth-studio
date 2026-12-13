import { ltxMotionConfigurationForPackage, resolveLtxPackageId } from "@/lib/comfy/ltx-package-selection";
import type { Project, Shot } from "./types";

/**
 * THE FRAME RATE A SHOT'S CLIP ACTUALLY CARRIES, which is not always `shot.fps`.
 *
 * `shot.fps` is the rate REQUESTED of the sampler. The temporal package renders
 * at that rate and then doubles it: `ltx25-i2v-two-stage-temporal` loads
 * Lightricks' `ltx-2.5-latent-temporal-upscaler-x2`, runs `LTXVLatentUpsampler`
 * over the sampled latent, and multiplies the frame rate by two
 * (`ComfyMathExpression a*2`) so `CreateVideo` writes the doubled rate. A 24 fps
 * shot on that package produces a 48 fps file, and nothing writes 48 back onto
 * the Shot.
 *
 * MEASURED 2026-09-19 on the Spark, same shot and prompt: standard two-stage
 * 1920x1088 @ 24 fps in 6m21s; temporal 1920x1088 @ 48 fps in 5m01s. More frames
 * in less time at no memory cost, and the owner approved the motion.
 *
 * Without this, export threw those frames away: `projectExportSource` took its
 * assembly rate from `project.fps` (24), so a 48 fps clip was stitched back down
 * and the whole benefit of the lane was discarded at the last step.
 *
 * Derived from the package CONTRACT rather than by probing the file, so the
 * export plan stays pure and synchronous — it reads no bytes today and its own
 * note says it introduces no stored schema. The contract is the same one the
 * graph implements: a package whose `temporal2x` is true is exactly the package
 * that carries the `a*2` node.
 */
export function effectiveClipFps(project: Project, shot: Shot): number {
  const requested = Math.round(shot.fps) || Math.round(project.fps) || 24;
  const configuration = ltxMotionConfigurationForPackage(
    resolveLtxPackageId({
      shotPackageId: shot.ltxPackageId,
      projectPackageId: project.ltxPackageId,
    }),
  );
  /* An unknown pin claims nothing: it decodes nowhere, the package resolver
   * refuses it on its own terms, and doubling a rate for a graph nobody can read
   * would be inventing a fact. */
  return configuration?.temporal2x ? requested * 2 : requested;
}

/**
 * The rate a whole cut should be assembled at: the HIGHEST any of its clips
 * carries, so nothing a lane produced is discarded.
 *
 * Taking the maximum rather than the project's declared rate means a 24 fps clip
 * beside a 48 fps one is frame-DUPLICATED up rather than the 48 being thrown
 * away. Duplication invents nothing; downsampling destroys frames the GPU already
 * paid for. A mixed cut is the normal case while a producer is trying the lane on
 * some shots and not others.
 *
 * Returns null when no shot carries a clip, leaving the caller's own default.
 */
export function cutFrameRate(project: Project, shots: readonly Shot[]): number | null {
  const rates = shots.filter((shot) => shot.clip).map((shot) => effectiveClipFps(project, shot));
  return rates.length > 0 ? Math.max(...rates) : null;
}
