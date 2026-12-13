/**
 * Render-geometry math, deliberately free of any server-only dependency.
 *
 * This lives apart from `comfy-io` because both sides of the app need the SAME
 * answer: the builder uses it to size the latent, and the shot panel uses it to
 * tell the producer what the render will actually receive. `comfy-io` is
 * `server-only` (it touches the ComfyUI filesystem), so a client component
 * importing it fails the build — which previously meant the panel had no honest
 * way to show the render size and simply printed the canvas instead.
 *
 * Duplicating the formula in the UI would have been the other option, and the
 * wrong one: the two copies would drift and the panel would confidently state a
 * resolution the render never used.
 */

/**
 * Scale a canvas into a pixel budget on the 32-pixel grid the latent requires.
 *
 * ROUND, matching the vendor: ComfyUI's official LTX 2.5 blueprint sizes output
 * with `ResolutionSelector`, which rounds both axes
 * (`round(ratio * scale / multiple) * multiple`), and its published 16:9 ladder
 * puts 0.5MP at **960x544** — the very number `LTX25_GRAPH_CONTRACT` declares.
 * A 16:9 canvas therefore renders the blueprint's own geometry exactly.
 *
 * Rounding each axis to the grid independently still moves the ratio slightly:
 * 1536x864 (1.778) renders 960x544 (1.765), so 0.7% of a canvas-aspect start
 * frame falls outside the latent and `LTXVImgToVideoInplace` center-crops the
 * conditioning image to close that gap (see `keyframe-fit.ts`). Under the
 * previous FLOOR the same canvas rendered 960x512 (1.875) and the residual was
 * 5.2% — seven times larger, taken off the TOP of the frame, which is the band
 * carrying the face.
 *
 * ## Why the floor was used before, and what settled it — 2026-08-18
 *
 * The floor existed as VRAM protection. An earlier revision of this comment
 * asserted a cliff at the 32-pixel step; that assertion was already withdrawn on
 * 2026-08-16, which left adopting the vendor's rounding an OPEN question with an
 * explicit instruction attached: query the telemetry across several runs per arm,
 * do not sample one. That instruction has now been carried out.
 *
 * From `telemetry_render_attempts.context_json.gpu` (58-127 samples per render,
 * recorded automatically by `attachGpuPeak` — hand-watching `nvidia-smi` is how
 * the withdrawn numbers got written in the first place). Card total 32,607 MB,
 * across all 44 GPU-sampled clip renders rather than one apiece:
 *
 *   | geometry | latent px | n | peak observed |
 *   |---|---|---|---|
 *   | 960x512  | 491,520 | n=24 | 32,311 MB — 99.1% |
 *   | 960x544  | 522,240 |  n=7 | 32,598 MB — 100.0% |
 *   | 640x800  | 512,000 |  n=5 | 31,588 MB — 96.9% |
 *   | 768x448  | 344,064 |  n=4 | 31,061 MB — 95.3% |
 *   | 768x416  | 319,488 |  n=2 | 32,273 MB — 99.0% |
 *
 * Every arm saturates, INCLUDING the smallest latent on the ladder, and the
 * single-sample figures the withdrawn table reported (75.0% for 960x512, 91.7%
 * for 960x544) sit near the bottom of their own distributions. Peak here tracks
 * run-to-run allocator and residency state, not latent rows, so the ~6% pixel
 * difference between the two arms is not a VRAM decision at all. No render on
 * this rig has ever failed with an out-of-memory error.
 *
 * The floor therefore bought nothing and cost 5.2% of every start frame. The
 * vendor's rounding is now the default.
 *
 * One consequence to keep in view: a 1:1 canvas rounds UP to 736 squared, which
 * is 3.7% more pixels than the budget names. That overshoot is well inside the
 * run-to-run spread above, but it is the one aspect where rounding costs pixels
 * rather than saving them.
 */
export function ltxClipDims(
  width: number,
  height: number,
  targetPixels: number,
): { width: number; height: number } {
  const scale = Math.sqrt(targetPixels / (width * height));
  const round32 = (v: number) => Math.max(32, Math.round((v * scale) / 32) * 32);
  return { width: round32(width), height: round32(height) };
}

/**
 * The two-stage lane renders at HALF this geometry and upscales x2, so both axes
 * must be multiples of 64 rather than 32.
 *
 * Its package already says so, in the declared-slot descriptions for width and
 * height: "Stage 1 renders at half this and the spatial upscaler doubles it, so
 * this must be a multiple of 64; half of it still has to satisfy LTX's /32 rule."
 * Nothing enforced it.
 *
 * ## What went wrong, verified 2026-08-21
 *
 * `ltxClipDims` rounds onto /32, so the default 16:9 canvas resolves to 960x544.
 * 544 is 17x32 - an ODD multiple of 32 - so it fails /64. Stage 1 then asks for
 * 272 rows, and ComfyUI's `EmptyLTXVLatentVideo` allocates `height // 32`, FLOOR
 * division (comfy_extras/nodes_lt.py). 272 // 32 = 8 latent rows = 256 px, and
 * the x2 upscaler returns 512.
 *
 * The file on disk would be 960x512 while the declared bindings, the receipt and
 * the telemetry row all say 960x544. Graph parity would verify happily, because
 * the submitted and executed graphs really are identical - parity was never
 * going to catch a value the GRAPH derives. The only surface that would see the
 * truth is `motionProfile.width/height`, and nothing compares it to the bound
 * slot.
 *
 * ## Refuse rather than reframe
 *
 * The same choice `assertLtxReferenceStartFrameShape` makes about an off-aspect
 * start frame: a silent crop is not a smaller failure than a refusal, it is the
 * same failure with the evidence removed. Quietly rounding the producer's
 * geometry to /64 would ship a lane whose output size disagrees with every
 * surface that reports it.
 *
 * Returns a producer-readable reason, or null when the geometry is renderable.
 * Pure, so the Shot panel can grey out the Run and the lane can refuse it with
 * the same rule.
 */
export const LTX_TWO_STAGE_GEOMETRY_QUANTUM = 64;

export function ltxTwoStageGeometryRefusal(
  width: number,
  height: number,
  canvas?: { width: number; height: number },
): string | null {
  const q = LTX_TWO_STAGE_GEOMETRY_QUANTUM;
  if (width % q === 0 && height % q === 0) return null;
  const stageOneHeight = Math.max(q, Math.floor(height / 2 / 32) * 32) * 2;

  /*
   * Suggest a geometry that keeps the producer's ASPECT, not just one that
   * satisfies /64 on each axis independently.
   *
   * Rounding the two axes separately gives 960x512 (1.875) and 960x576 (1.667)
   * for a 16:9 shot - both renderable, both a different shape than the producer
   * asked for. A suggestion that silently changes the frame is the same class of
   * unhelpfulness as the error this function replaced.
   *
   * Searching /64 multiples for the closest aspect match finds 1024x576, which
   * is exactly 16:9 and exactly /64. It costs 12.9% more pixels than the native
   * budget, and that trade is the producer's to make knowingly.
   */
  const aspect = canvas && canvas.height > 0 ? canvas.width / canvas.height : width / height;
  let best: { w: number; h: number; err: number } | null = null;
  for (let w = q; w <= 2048; w += q) {
    const h = Math.round(w / aspect / q) * q;
    if (h < q) continue;
    const err = Math.abs(w / h - aspect) / aspect;
    const areaErr = Math.abs(w * h - width * height) / (width * height);
    if (err > 0.005 || areaErr > 0.35) continue;
    if (!best || areaErr < Math.abs(best.w * best.h - width * height) / (width * height)) {
      best = { w, h, err };
    }
  }
  const suggestion = best
    ? `${best.w}x${best.h}, which keeps this shot's shape`
    : `${Math.max(q, Math.floor(width / q) * q)}x${Math.max(q, Math.floor(height / q) * q)}`;

  return `The two-stage lane renders at half size and upscales x2, so both axes must be multiples of ${q}. `
    + `This shot resolves to ${width}x${height}, and stage 1 would floor ${height / 2} rows to a multiple of 32 `
    + `and return ${stageOneHeight} px of height instead of ${height}. `
    + `Nearest renderable size: ${suggestion}. Use the single-stage package, or render this lane at a /${q} size.`;
}

/**
 * The blueprint's own keyframe resize, kept as a FLOOR rather than a constant.
 *
 * 1536 is the longest side of the vendor's default two-stage output. Below this
 * the resize would shrink a keyframe the qualified 960x544 lane currently passes
 * through untouched, so it is the point at which deriving starts to change
 * something that already works rather than something that is broken.
 *
 * It lives HERE, with the rest of the render geometry, for the reason this file
 * exists at all: both sides need the same answer. The lane binds
 * `max(FLOOR, width, height)` and the Shot panel must show that same number, and
 * the panel cannot reach `ltx-reference-lane.ts` -- that module pulls in
 * `template-parity.ts` and therefore `node:crypto`, which fails the client
 * build. Importing it from there broke the bundle exactly once, on 2026-08-25.
 */
export const LTX_KEYFRAME_RESIZE_FLOOR = 1536;
