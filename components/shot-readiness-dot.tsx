"use client";

import { shotReadiness, type ShotReadinessState } from "@/lib/projects/shot-readiness";
import type { Project, Shot } from "@/lib/projects/types";

/**
 * ONE DOT PER SHOT, on the Scenes / Shots tab, saying where the shot stands
 * and -- when it is blocked -- quoting the refusing policy's own code and
 * message in the title. No control, no write: it repeats `shotReadiness`.
 *
 * The label is a craft word, not a model word, because the person reading it
 * is an artist deciding what to press next (#108).
 */
const DOT: Record<ShotReadinessState, { className: string; label: string }> = {
  approved: { className: "bg-good", label: "kept" },
  clip: { className: "bg-good/60", label: "animated" },
  keyframe: { className: "bg-accent", label: "keyed" },
  rendering: { className: "bg-accent animate-pulse", label: "rendering" },
  failed: { className: "bg-danger", label: "failed" },
  blocked: { className: "bg-warm", label: "blocked" },
  ready: { className: "bg-muted", label: "ready" },
};

export function ShotReadinessDot({
  project,
  shot,
  withLabel = true,
}: {
  project: Project;
  shot: Shot;
  /** The word beside the dot; off for the collapsed keyframe strip where there is no room. */
  withLabel?: boolean;
}) {
  const reading = shotReadiness(project, shot);
  const dot = DOT[reading.state];
  const title = reading.code
    ? `${reading.code}: ${reading.message ?? ""}`.trim()
    : reading.message ?? dot.label;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted"
      title={title}
      data-readiness={reading.state}
    >
      <span className={`inline-block h-2 w-2 rounded-full ${dot.className}`} aria-hidden />
      {withLabel && <span>{dot.label}</span>}
      {withLabel && reading.code && <span className="font-mono text-3xs text-warm">{reading.code}</span>}
    </span>
  );
}
