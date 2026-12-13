"use client";

import {
  STORYBOARD_ARROW_VIEWBOX,
  storyboardArrowGeometry,
} from "@/lib/projects/storyboard-arrow-geometry";
import {
  storyboardCameraMove,
  type StoryboardCameraMoveId,
  type StoryboardSubjectArrowV1,
} from "@/lib/projects/storyboard-board-types";

/*
 * BLUE IS THE CAMERA, RED IS A SUBJECT INSIDE THE FRAME.
 *
 * That is the producer's own grammar, transcribed from four of their boards in
 * `docs/STORYBOARD_ARROW_GRAMMAR.md`, not a palette choice. The camera may be
 * perfectly still while red arrows are present, and a panel with no arrows at
 * all is genuinely locked off. So the two colours must stay distinguishable in
 * every theme.
 *
 * SVG paint attributes are the ONE place this tree hard-codes colour
 * (`pose-overlay.tsx` does the same, for the same reason: a CSS variable cannot
 * be used in an SVG paint attribute without a wrapper). These are the token
 * values from `app/globals.css`:
 *   rgba(34,204,255,...)  = --color-accent  #22ccff
 *   rgba(255,79,139,...)  = --color-danger  #ff4f8b
 */
const CAMERA_PAINT = "rgba(34,204,255,0.92)";
const SUBJECT_PAINT = "rgba(255,79,139,0.94)";
const HALO = "rgba(0,0,0,0.55)";

/**
 * The arrows over one panel. DISPLAY ONLY.
 *
 * `pointer-events-none` and `aria-hidden` on purpose: every gesture lives in the
 * editor, which keeps all the control-registry entries in one file and stops
 * this overlay swallowing clicks meant for the art beneath it.
 *
 * Blue arrows are DERIVED from the camera move rather than passed in, which is
 * what keeps the move authoritative: a caption and its drawing cannot disagree
 * when only one of them is authored.
 */
export function StoryboardArrowOverlay({
  camera,
  subjectArrows,
  selectedArrowId = null,
  className = "",
}: {
  camera: StoryboardCameraMoveId;
  subjectArrows: readonly StoryboardSubjectArrowV1[];
  /** Draws a brighter pass over one red arrow while it is selected. */
  selectedArrowId?: string | null;
  className?: string;
}) {
  const move = storyboardCameraMove(camera);
  /*
   * The viewBox is the panel's real raster, so `preserveAspectRatio` stays at
   * its default and an arrowHEAD stays square. Stretching a square viewBox
   * would scale a head a third wider than tall at this panel's proportions and
   * it would stop reading as a triangle.
   */
  return (
    <svg
      viewBox={STORYBOARD_ARROW_VIEWBOX}
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
      aria-hidden
    >
      {move.arrows.map((arrow, index) => {
        const geometry = storyboardArrowGeometry(arrow);
        if (!geometry) return null;
        return (
          <g key={`camera-${index}`}>
            {/*
              Two passes: a dark halo under the colour. A single blue stroke is
              invisible over a white graphite sketch and a single dark one is
              invisible over an empty tile; the pair reads over both.
            */}
            <line
              x1={geometry.x1} y1={geometry.y1} x2={geometry.x2} y2={geometry.y2}
              stroke={HALO} strokeWidth="7"
              vectorEffect="non-scaling-stroke" strokeLinecap="round"
            />
            <line
              x1={geometry.x1} y1={geometry.y1} x2={geometry.x2} y2={geometry.y2}
              stroke={CAMERA_PAINT} strokeWidth="3"
              vectorEffect="non-scaling-stroke" strokeLinecap="round"
            />
            <polygon points={geometry.head} fill={CAMERA_PAINT} stroke={HALO} strokeWidth="1" />
          </g>
        );
      })}

      {subjectArrows.map((arrow) => {
        const geometry = storyboardArrowGeometry(arrow);
        if (!geometry) return null;
        const selected = arrow.id === selectedArrowId;
        return (
          <g
            key={arrow.id}
            style={selected ? { filter: `drop-shadow(0 0 5px ${SUBJECT_PAINT})` } : undefined}
          >
            <line
              x1={geometry.x1} y1={geometry.y1} x2={geometry.x2} y2={geometry.y2}
              stroke={HALO} strokeWidth="7"
              vectorEffect="non-scaling-stroke" strokeLinecap="round"
            />
            <line
              x1={geometry.x1} y1={geometry.y1} x2={geometry.x2} y2={geometry.y2}
              stroke={SUBJECT_PAINT} strokeWidth={selected ? "4" : "3"}
              vectorEffect="non-scaling-stroke" strokeLinecap="round"
            />
            <polygon points={geometry.head} fill={SUBJECT_PAINT} stroke={HALO} strokeWidth="1" />
          </g>
        );
      })}
    </svg>
  );
}
