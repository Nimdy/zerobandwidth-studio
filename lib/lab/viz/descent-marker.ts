import type { DevelopState } from "@/lib/lab/viz/develop-script";

/**
 * WHERE THE DESCENT'S DOT SITS (pure, client-safe).
 *
 * The staircase draws each step as a tread at the σ the model is evaluated at
 * (σ_from), then a riser down to the σ it steps to (σ_to). The dot stays ON
 * the staircase: it walks the tread for most of the step and drops down the
 * riser in the step's last `DESCENT_DROP_SHARE`. Its height is therefore only
 * ever a ladder value, or on a riser between two of them, never an
 * interpolated σ presented as one (review, 2026-09-27: the dot glided
 * diagonally through values like σ 0.9975 that no ladder holds). WHEN in the
 * step the drop happens is drawn, not recorded; the chart tags it so.
 */

export const DESCENT_DROP_SHARE = 0.15;

export interface DescentMarker {
  /** Treads from the stage's origin: step - 1 plus the walked share of this tread. */
  readonly tread: number;
  /** The height: σ_from on the tread, then down the riser toward σ_to. */
  readonly sigma: number;
  readonly onRiser: boolean;
}

export function descentMarker(state: Pick<DevelopState, "step" | "sigmaFrom" | "sigmaTo" | "stepProgress">): DescentMarker | null {
  if (state.step === null || state.sigmaFrom === null || state.sigmaTo === null) return null;
  const walk = 1 - DESCENT_DROP_SHARE;
  const progress = Math.min(1, Math.max(0, state.stepProgress));
  if (progress < walk) return { tread: state.step - 1 + progress / walk, sigma: state.sigmaFrom, onRiser: false };
  const drop = (progress - walk) / DESCENT_DROP_SHARE;
  return { tread: state.step, sigma: state.sigmaFrom + (state.sigmaTo - state.sigmaFrom) * drop, onRiser: true };
}
