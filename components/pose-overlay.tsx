"use client";
import { POSE_BONES, type Pose } from "@/lib/projects/pose-presets";

/**
 * The pose skeleton drawn OVER a generated image — the exact joints that
 * drove the render, so you can see how the wireframe mapped onto the result.
 * Joints are normalized [0..1]; the SVG stretches to the image box.
 */
export function PoseOverlay({
  joints,
  className = "",
  /** Source image aspect (w/h). The SVG mimics object-cover so joints stay
   *  glued to the image even when the box crops it (needs overflow-hidden). */
  sourceAspect = 2 / 3,
}: {
  joints: Pose;
  className?: string;
  sourceAspect?: number;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className={`pointer-events-none absolute left-1/2 top-1/2 min-h-full min-w-full -translate-x-1/2 -translate-y-1/2 ${className}`}
      style={{ aspectRatio: String(sourceAspect) }}
      aria-hidden
    >
      {POSE_BONES.map((b) => {
        const a = joints[b.parent];
        const c = joints[b.child];
        if (!a || !c) return null;
        return (
          <line
            key={`${b.parent}-${b.child}`}
            x1={a[0] * 100}
            y1={a[1] * 100}
            x2={c[0] * 100}
            y2={c[1] * 100}
            stroke="rgba(34,204,255,0.9)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
          />
        );
      })}
      {Object.entries(joints).map(([id, [x, y]]) => (
        <circle
          key={id}
          cx={x * 100}
          cy={y * 100}
          r="1.4"
          fill="rgba(232,196,127,0.95)"
          stroke="rgba(0,0,0,0.55)"
          strokeWidth="0.4"
        />
      ))}
    </svg>
  );
}
