/**
 * Continuity — what survives of it.
 *
 * This file held the Continuous Journey tuning constants. Every number in it was
 * measured, honestly and carefully, on WAN 2.2 TI2V-5B at 960x544/49f by an
 * 8-hop last-frame-chaining lab, and its own header told the reader to re-run
 * that lab before changing anything. That was the right instruction. The lab's
 * engine was deleted on 2026-08-18.
 *
 * Removed 2026-08-21, with their measurements recorded here so nobody re-derives
 * them wrongly and nobody restores them unmeasured:
 *
 *   joinSsimContinuous 0.8 / joinSsimBroken 0.55 - SSIM bands over
 *     (shot N last frame, shot N+1 first frame). Continued joins scored
 *     0.89-0.96, a jumpy continuation 0.75, hard breaks 0.23-0.38.
 *   joinMsadBroken 0.1 - corroborating per-pixel MAD. Good joins 0.009-0.062,
 *     broken pairs 0.146-0.236.
 *   regroundBlurRatio 1.28 - healthy WAN last frames carry 1.1-1.2x the scene
 *     anchor's blur as plain motion blur; drifted frames measured 1.37-1.47x.
 *   reground { denoise 0.25, steps 8, cfg 2.0 } - composition-preserving
 *     Z-Image img2img refresh.
 *   colorMatchMethod "mkl_lab" / colorMatchStrength 1.0 - naive chain saturation
 *     crept 15.3 -> 18.1 over 8 hops; fixed-anchor matching held 13.9-16.3.
 *
 * None of it transfers. LTX 2.5 reaches its horizon in ONE take, so there is no
 * chain and no per-hop accumulation, and no equivalent has been measured on this
 * rig. A threshold calibrated on a deleted engine reads as rigour and is not.
 *
 * If a pixel-level seam instrument is ever wanted, the control comes first:
 * render n takes with `boundaryMode: "continue-from-last-frame"` against n hard
 * cuts and see whether the populations separate at all. Follow the pattern in
 * `lib/studio/kernel/verdict.ts`, where null means unjudgeable and 0 never means
 * failed.
 */
export const CONTINUITY = {
  /**
   * Prompt clause for a handoff-seeded render. NOT SUBMITTED by anything today,
   * and deliberately kept rather than deleted.
   *
   * On LTX 2.5 the start frame is the only conditioning channel for continuity,
   * so appending this is arguably a missing feature rather than scaffolding. But
   * the clip lane re-hashes the executed graph against the submitted one, so
   * changing submitted prompt bytes is a hashed-surface decision and not a free
   * one. Decide it deliberately or not at all.
   */
  handoffClause:
    " Continue seamlessly from the current frame; it is the final moment of the previous shot. Same environment, same lighting, same palette, same subjects; one continuous world, no scene change.",
} as const;
