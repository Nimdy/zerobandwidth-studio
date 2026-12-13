import {
  STORYBOARD_PANEL_HEIGHT,
  STORYBOARD_PANEL_WIDTH,
  type StoryboardArrowV1,
  type StoryboardPointV1,
} from "./storyboard-board-types";

/**
 * Arrow geometry, in the panel's OWN pixel space.
 *
 * The viewBox is the raster, so `preserveAspectRatio` stays at its default and
 * an arrowHEAD stays square. `pose-overlay.tsx` uses `viewBox="0 0 100 100"`
 * with `preserveAspectRatio="none"`, which is right for a skeleton of lines and
 * circles and wrong here: under this panel's 1.35 stretch a head would be
 * scaled a third wider than tall and stop reading as a triangle.
 *
 * Extracted from the component so the maths can be unit-tested without
 * importing a `.tsx`.
 */

export const STORYBOARD_ARROW_VIEWBOX =
  `0 0 ${STORYBOARD_PANEL_WIDTH} ${STORYBOARD_PANEL_HEIGHT}` as const;

/** Head length and half-width, in viewBox units. */
const HEAD_LENGTH = 28;
const HEAD_HALF_WIDTH = 11;

/**
 * Below this, in viewBox units, a drag is a CLICK and not a gesture.
 *
 * The server refuses a zero-length arrow because "it would draw nothing", so
 * without a threshold here a producer who merely clicks the panel would get a
 * 400 they did not ask for.
 */
export const STORYBOARD_MIN_ARROW_LENGTH = 24;

export interface StoryboardArrowGeometry {
  /** The shaft, stopping at the head's base so the head is not overdrawn. */
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  /** `points` for the head polygon. */
  readonly head: string;
  /** Length in viewBox units, for the caller's own thresholds. */
  readonly length: number;
}

/** Clamp a normalised coordinate into the frame. */
export function clampNormalised(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function clampPoint(point: StoryboardPointV1): StoryboardPointV1 {
  return { x: clampNormalised(point.x), y: clampNormalised(point.y) };
}

/**
 * Normalised 0..1 to viewBox units, with a hand-computed arrowhead.
 *
 * Returns null for a zero-length arrow, matching the server rather than drawing
 * something the server would refuse. The head is hand-built rather than an SVG
 * `<marker>`: nothing in this repo uses markers, and a marker also scales with
 * `strokeWidth`, which would make a thick arrow grow a disproportionate head.
 */
export function storyboardArrowGeometry(
  arrow: StoryboardArrowV1,
): StoryboardArrowGeometry | null {
  const fx = clampNormalised(arrow.from.x) * STORYBOARD_PANEL_WIDTH;
  const fy = clampNormalised(arrow.from.y) * STORYBOARD_PANEL_HEIGHT;
  const tx = clampNormalised(arrow.to.x) * STORYBOARD_PANEL_WIDTH;
  const ty = clampNormalised(arrow.to.y) * STORYBOARD_PANEL_HEIGHT;

  const dx = tx - fx;
  const dy = ty - fy;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 1e-6) return null;

  const ux = dx / length;
  const uy = dy / length;
  /*
   * A very short arrow gets a proportionally shorter head, so `micro-drift`
   * renders as a small arrow rather than as a head with no shaft behind it.
   */
  const head = Math.min(HEAD_LENGTH, length * 0.6);
  const halfWidth = HEAD_HALF_WIDTH * (head / HEAD_LENGTH);

  const bx = tx - ux * head;
  const by = ty - uy * head;
  const px = -uy;
  const py = ux;

  return {
    x1: fx,
    y1: fy,
    x2: bx,
    y2: by,
    head: [
      `${tx},${ty}`,
      `${bx + px * halfWidth},${by + py * halfWidth}`,
      `${bx - px * halfWidth},${by - py * halfWidth}`,
    ].join(" "),
    length,
  };
}
