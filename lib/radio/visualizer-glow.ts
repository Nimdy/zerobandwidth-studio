/**
 * The radio visualizer's glow without a shadow blur.
 *
 * Every draw made with ctx.shadowBlur > 0 is a separate blur pass in the GPU process. On the GB10 (headless Chromium,
 * 2026-11-16) the open deck made ~540 of them a frame (~110 star streaks and the five rings under "lighter", 96 bars,
 * 96 caps, up to 240 particles) and held 21 fps while the main thread sat 86% idle. A bisect with each kind's blur
 * dropped in turn put the cost on the lighter-mode strokes: the star streaks alone took it from 21 to 55 fps, and
 * hiding the canvas, unclipping it or removing every CSS blur, shadow and animation in the deck moved nothing.
 *
 * A glow here is drawn as plain geometry: two wide, faint passes of the same colour under the sharp one. Under
 * "lighter" they add up to the same soft halo a shadow gives, at the cost of two more ordinary strokes. Emulated on
 * the live deck before it was written: 60 fps against 21, and the deck reads the same in a screenshot.
 */

type GlowContext = Pick<
  CanvasRenderingContext2D,
  "lineWidth" | "globalAlpha" | "lineCap" | "shadowBlur" | "stroke" | "fillRect"
>;

/** The halo passes: how far each spreads past the line (as a share of the glow) and how bright it is. */
export const GLOW_PASSES = [
  { spread: 1.1, alpha: 0.22 },
  { spread: 0.45, alpha: 0.35 },
] as const;

/** Strokes the current path with a glow `glow` px wide around it, in the current strokeStyle, and no shadow blur. */
export function strokeGlow(ctx: GlowContext, glow: number) {
  const lineWidth = ctx.lineWidth;
  const alpha = ctx.globalAlpha;
  const cap = ctx.lineCap;
  ctx.shadowBlur = 0;
  if (glow > 0) {
    ctx.lineCap = "round";
    for (const pass of GLOW_PASSES) {
      ctx.lineWidth = lineWidth + glow * pass.spread;
      ctx.globalAlpha = alpha * pass.alpha;
      ctx.stroke();
    }
    ctx.lineCap = cap;
    ctx.lineWidth = lineWidth;
    ctx.globalAlpha = alpha;
  }
  ctx.stroke();
}

/** Fills a rectangle with a soft halo `glow` px around it, in the current fillStyle, and no shadow blur. */
export function rectGlow(ctx: GlowContext, x: number, y: number, w: number, h: number, glow: number) {
  const alpha = ctx.globalAlpha;
  ctx.shadowBlur = 0;
  if (glow > 0) {
    const pad = glow * 0.6;
    ctx.globalAlpha = alpha * 0.25;
    ctx.fillRect(x - pad, y - pad, w + pad * 2, h + pad * 2);
    ctx.globalAlpha = alpha;
  }
  ctx.fillRect(x, y, w, h);
}
