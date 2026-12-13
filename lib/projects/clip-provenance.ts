import { timelineEditMatchesTake } from "./timeline-edit";
import type { ComfyRef, Shot } from "./types";
import { withPinnedMotionSeed } from "./shot-seeds";

export type ActiveClipPatch = Pick<Shot, "clip" | "clipRunId" | "output">;

/**
 * Keep the active clip, its originating Run, and the generic stage output as
 * one transition. A take swap that changes only `clip` leaves downstream
 * readers pointing at evidence for a different artifact.
 */
export function activeClipPatch(
  clip: ComfyRef,
  clipRunId: string | null | undefined,
): ActiveClipPatch {
  return {
    clip,
    clipRunId: clipRunId ?? null,
    output: clip,
  };
}

/** Apply every trusted patch through the take identity boundary. Legacy absent
 * edits remain absent until used; changing a take cannot inherit its selection. */
export function applyShotPatchWithEditorial(shot: Shot, patch: Partial<Shot>): void {
  /* A new still seed never moves the clip's (2026-12-01): every trusted write passes here, so the pin is made once. */
  patch = withPinnedMotionSeed(shot, patch);
  const next = { ...shot, ...patch };
  const changed = !sameTake(shot.clip, shot.clipRunId, next.clip, next.clipRunId);
  if (changed && !Object.hasOwn(patch, "clipEdit")) next.clipEdit = null;
  if (next.clipEdit != null && !timelineEditMatchesTake(next.clipEdit, next.clip, next.clipRunId)) {
    throw new Error("Timeline edit does not belong to the selected take.");
  }
  if (patch.takes) next.takes = patch.takes.map(take => {
    if (take.clipEdit === undefined && shot.clipEdit && sameTake(take.clip, take.clipRunId, shot.clip, shot.clipRunId)) {
      return { ...take, clipEdit: shot.clipEdit };
    }
    return take;
  });
  if (!sameTake(shot.originalClip, shot.originalClipRunId, next.originalClip, next.originalClipRunId)
      && !Object.hasOwn(patch, "originalClipEdit")) next.originalClipEdit = null;
  if (next.originalClipEdit != null && !timelineEditMatchesTake(next.originalClipEdit, next.originalClip ?? null, next.originalClipRunId)) {
    throw new Error("Original timeline edit does not belong to its take.");
  }
  Object.assign(shot, next);
}
function sameTake(a: ComfyRef | null | undefined, aRun: string | null | undefined,
  b: ComfyRef | null | undefined, bRun: string | null | undefined): boolean {
  return (aRun ?? null) === (bRun ?? null) && (a == null && b == null || !!a && !!b
    && a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output"));
}
