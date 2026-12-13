"use client";

import { useRef } from "react";
import { ARRIVAL_PLANE, planeJumps, planePath, planePoint, type PlaneTrail, type PlaneTrailKind } from "@/lib/lab/viz/arrival-paint";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * THE BLEND PLANE: each frame of a bridge is a dot. Across, how much the
 * frame is a mix of its two ends; up, how much of it is neither, after the
 * best mix. A cut steps across in one frame (drawn as a dashed jump, never a
 * stroke of frames), a dissolve slides along the floor, a transformation arcs
 * up. The owner's known answers are drawn faint beneath, from their own
 * receipts. Values past the box are held at its edge, and the axis says so.
 */

const KIND_TONE: Readonly<Record<PlaneTrailKind, string>> = {
  cut: "var(--color-muted)",
  dissolve: "var(--color-warm)",
  continuous: "var(--color-brand-magenta)",
};

function tone(trail: PlaneTrail): string {
  if (trail.role === "subject") return "var(--color-accent)";
  if (trail.role === "film") return "var(--color-accent-soft)";
  return KIND_TONE[trail.kind ?? "cut"];
}

export function ArrivalPlane({ trails, pair, frame = null, cutJump = 0.5, height: fixedHeight }: { trails: readonly PlaneTrail[]; pair: "ends" | "stills"; frame?: number | null; cutJump?: number; height?: number }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const width = useChartWidth(boxRef, 420, 240, 900);
  const height = fixedHeight ?? Math.round(Math.min(300, Math.max(180, width * 0.6)));
  const pad = { left: 30, right: 10, top: 10, bottom: 26 };
  const w = width - pad.left - pad.right;
  const h = height - pad.top - pad.bottom;
  const x0 = planePoint(0, 0, w, h).x;
  const x1 = planePoint(1, 0, w, h).x;
  const ends = pair === "ends" ? ["its first frame", "its last frame"] : ["the opening still", "the landing still"];
  const ordered = [...trails].sort((left, right) => (left.role === "subject" ? 1 : 0) - (right.role === "subject" ? 1 : 0));
  const subject = trails.find((trail) => trail.role === "subject");
  const dot = subject && frame !== null && frame >= 0 && frame < subject.trail.alpha.length ? planePoint(subject.trail.alpha[frame], subject.trail.rest[frame], w, h) : null;
  return (
    <div ref={boxRef} className="min-w-0">
      <svg width={width} height={height} role="img" aria-label={`Blend plane against ${ends[0]} and ${ends[1]}: ${trails.length} trails`} className="block">
        <rect x={0} y={0} width={width} height={height} fill="var(--color-bg)" />
        <g transform={`translate(${pad.left} ${pad.top})`}>
          <rect x={0} y={0} width={w} height={h} fill="var(--color-panel)" stroke="var(--color-line)" />
          {[0.3, 0.6].map((rest) => {
            const y = planePoint(0, rest, w, h).y;
            return <line key={rest} x1={0} x2={w} y1={y} y2={y} stroke="var(--color-line)" strokeDasharray="2 4" />;
          })}
          <line x1={x0} x2={x0} y1={0} y2={h} stroke="var(--color-line-strong)" />
          <line x1={x1} x2={x1} y1={0} y2={h} stroke="var(--color-line-strong)" />
          {ordered.map((trail) => {
            const colour = tone(trail);
            const strokeWidth = trail.role === "subject" ? 2.2 : trail.role === "film" ? 1 : 1.6;
            const opacity = trail.role === "reference" ? 0.85 : trail.role === "film" ? 0.45 : 1;
            return (
              <g key={trail.id} opacity={opacity}>
                <path d={planePath(trail.trail, w, h, cutJump)} fill="none" stroke={colour} strokeWidth={strokeWidth} strokeDasharray={trail.refused ? "5 3" : undefined} strokeLinejoin="round">
                  <title>{trail.label}</title>
                </path>
                {planeJumps(trail.trail, w, h, cutJump).map((jump) => (
                  <line key={jump.frame} x1={jump.x1} y1={jump.y1} x2={jump.x2} y2={jump.y2} stroke={colour} strokeWidth={1} strokeDasharray="1 3">
                    <title>{`${trail.label}: a cut at frame ${jump.frame}`}</title>
                  </line>
                ))}
              </g>
            );
          })}
          {dot && <circle cx={dot.x} cy={dot.y} r={4.5} fill="var(--color-accent)" stroke="var(--color-bg)" strokeWidth={1.5} />}
          <text x={x0 + 3} y={h - 4} fontSize={9} fill="var(--color-muted)">{ends[0]}</text>
          <text x={x1 - 3} y={h - 4} fontSize={9} textAnchor="end" fill="var(--color-muted)">{ends[1]}</text>
        </g>
        <text x={pad.left + w / 2} y={height - 6} fontSize={10} textAnchor="middle" fill="var(--color-muted)">mix of the two ends →</text>
        <text x={10} y={pad.top + h / 2} fontSize={10} textAnchor="middle" fill="var(--color-muted)" transform={`rotate(-90 10 ${pad.top + h / 2})`}>neither ↑ (held at {ARRIVAL_PLANE.restMax})</text>
      </svg>
      <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-2xs text-muted" aria-label="What each trail is">
        {legend(trails).map((entry) => (
          <li key={entry.key} className="flex items-center gap-1" title={entry.title}>
            <svg width={18} height={6} aria-hidden="true"><line x1={0} x2={18} y1={3} y2={3} stroke={entry.colour} strokeWidth={entry.width} strokeDasharray={entry.dashed ? "4 2" : undefined} opacity={entry.opacity} /></svg>
            {entry.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One legend entry per kind of trail on the plane: the subject by name, the film's set pieces together, each known answer by its shot. */
function legend(trails: readonly PlaneTrail[]): { key: string; label: string; title: string; colour: string; width: number; dashed: boolean; opacity: number }[] {
  const out: ReturnType<typeof legend> = [];
  const subject = trails.find((trail) => trail.role === "subject");
  if (subject) out.push({ key: "subject", label: subject.label, title: subject.label, colour: tone(subject), width: 2.2, dashed: Boolean(subject.refused), opacity: 1 });
  const film = trails.filter((trail) => trail.role === "film");
  if (film.length) out.push({ key: "film", label: `the film's ${subject ? "other " : ""}set pieces (${film.length})`, title: film.map((trail) => trail.label).join(", "), colour: "var(--color-accent-soft)", width: 1, dashed: false, opacity: 0.6 });
  for (const trail of trails.filter((candidate) => candidate.role === "reference")) {
    out.push({ key: trail.id, label: `${trail.short ?? `known ${trail.kind ?? "answer"}`}${trail.refused ? " (camera moved)" : ""}`, title: trail.label, colour: tone(trail), width: 1.6, dashed: Boolean(trail.refused), opacity: 0.85 });
  }
  return out;
}
