/**
 * THE WATCH'S RULES (#111), React-free so a test can hold them: "landed"
 * means the picture CHANGED, not merely exists. A Regenerate starts with a
 * still; counting that still as landed would report a regenerate done the
 * instant it was queued. The hook and the tables read these; nothing here
 * fetches.
 */
import type { Project } from "@/lib/projects/types";
import { shotRenderInFlight } from "@/lib/projects/render-queue-order";

export type RenderVerbPhase = "keyframes" | "clips";

export interface RenderVerbWatch {
  readonly phase: RenderVerbPhase;
  readonly shotIds: readonly string[];
  /** The media each watched shot had at admission, so a Regenerate counts only when the picture changes. */
  readonly before: Readonly<Record<string, string | null>>;
  readonly startedAt: number;
}

/** One key per picture; the folder is part of its identity. */
export function renderVerbMediaKey(ref: { readonly filename: string; readonly subfolder?: string } | null | undefined): string | null {
  return ref ? `${ref.subfolder ?? ""}/${ref.filename}` : null;
}

export function renderVerbMediaOf(project: Project, shotId: string, phase: RenderVerbPhase): string | null {
  const shot = project.shots.find((entry) => entry.id === shotId);
  if (!shot) return null;
  return renderVerbMediaKey(phase === "keyframes" ? shot.keyframe : shot.clip);
}

/** Saved ownership wins; otherwise an open local watch waits for changed media or failure. */
export function renderVerbInFlight(project: Project, watch: RenderVerbWatch | null, shotId: string): boolean {
  const shot = project.shots.find((entry) => entry.id === shotId);
  if (!shot) return false;
  if (shotRenderInFlight(shot)) return true;
  if (!watch || !watch.shotIds.includes(shotId)) return false;
  if (shot.status === "failed" && shot.error) return false;
  return renderVerbMediaOf(project, shotId, watch.phase) === watch.before[shotId];
}
