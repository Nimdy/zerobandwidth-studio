/**
 * The single definition of "what a render poll result MEANS for a shot" —
 * mapping a RenderStatus onto the shot's render bookkeeping for its current
 * pipeline stage. Previously this keyframe→keyframe_ready / clip→done / failed
 * logic was copy-pasted into every poller (shot card, timeline, Director).
 *
 * Pure + client-safe. Returns the SAME shot reference when nothing meaningful
 * changed (a "queued/rendering" repeat, or a transient "unknown") so callers can
 * skip a redundant state update with a `next !== shot` check.
 */
import type { ComfyRef, RenderStatus, Shot } from "./types";
import { appendShotTake } from "./take-stack";

/**
 * Field resets when STARTING a render stage — the invalidation half of the
 * lifecycle (the "begin" to applyRenderStatus's "complete"). Starting a KEYFRAME
 * re-roll invalidates any clip animated from the OLD keyframe, so it clears the
 * clip + output too (otherwise the stale clip stays "ready"/approvable). Starting
 * a CLIP keeps the keyframe but drops the stale clip/output. Callers add the
 * promptId(s). Used by the render route (durable) + the optimistic client paths.
 */
export function beginStage(shot: Shot, stage: "keyframe" | "clip"): Shot {
  if (stage === "keyframe") {
    return { ...shot, stage: "keyframe", status: "queued", keyframe: null, keyframeRunId: null, clip: null, clipRunId: null, output: null, qa: null, error: null };
  }
  return { ...shot, stage: "clip", status: "queued", clip: null, clipRunId: null, output: null, error: null };
}

/**
 * Guard for the "gave up on a lost render" persistence seam: only mark a shot
 * failed when `promptId` is still its in-flight render AND it hasn't reached a
 * terminal state — so a stale give-up can't clobber a newer or completed render.
 */
export function canMarkRenderFailed(
  shot: Pick<Shot, "promptId" | "status">,
  promptId: string,
): boolean {
  return shot.promptId === promptId && (shot.status === "queued" || shot.status === "rendering");
}

/**
 * Adopt an already-rendered keyframe (e.g. a picked variation) as the shot's
 * keyframe: same invalidation rule as beginStage("keyframe") — the old clip was
 * animated from a different keyframe, so clip + output are dropped — but the
 * shot lands keyframe_ready/completed (the keyframe already exists). Callers add
 * nothing else; the route validates the ref.
 *
 * THE CLIP IT CLEARS STAYS A TAKE (spec §9.1, 2026-11-18). It used to be
 * dropped from the record outright, so a picked still lost the shot its clip
 * with no way back but the ledger. It joins the past takes with its Run (and,
 * through `applyShotPatchWithEditorial`, its trim), where `restore-take` can
 * put it back like any other; `at` stamps it.
 */
export function adoptKeyframe(shot: Shot, keyframe: ComfyRef, seed?: number, at: string = new Date().toISOString()): Shot {
  return {
    ...shot,
    keyframe,
    keyframeRunId: null,
    ...(seed != null ? { seed } : {}),
    stage: "keyframe_ready",
    status: "completed",
    ...(shot.clip ? { takes: appendShotTake(shot.takes, { clip: shot.clip, clipRunId: shot.clipRunId ?? null, createdAt: at }) } : {}),
    clip: null,
    clipRunId: null,
    output: null,
    qa: null,
    error: null,
  };
}

export function applyRenderStatus(shot: Shot, status: RenderStatus): Shot {
  switch (status.phase) {
    case "candidate-ready":
      // Candidate/Experiment output is evidence, not current Shot media. The
      // caller refreshes the authoritative Shot projection and opens the
      // separate review/adoption workbench.
      return shot;
    case "completed":
      if (shot.stage === "keyframe") {
        const packageRunId =
          status.provenance?.kind === "workflow-package"
          && status.provenance.resourceType === "project-keyframe"
          && status.provenance.runId === shot.promptId
            ? status.provenance.runId
            : null;
        return {
          ...shot,
          keyframe: status.output,
          keyframeRunId: packageRunId,
          ...(packageRunId
            ? {
                keyframeSource: "generated" as const,
                clip: null,
                clipRunId: null,
                originalClip: null,
                originalClipRunId: null,
                takes: [],
                output: null,
                qa: null,
                enhancedClip: null,
                joinQa: null,
              }
            : {}),
          stage: "keyframe_ready",
          status: "completed",
          error: null,
          promptId: null,
          keyframePromptId: null,
        };
      }
      if (shot.stage === "clip") {
        return {
          ...shot,
          clip: status.output,
          clipRunId: null,
          output: status.output,
          stage: "done",
          status: "completed",
          error: null,
          promptId: null,
        };
      }
      // A shot without a 2-stage context (legacy/simple): just record the output.
      return { ...shot, status: "completed", output: status.output, promptId: null };
    case "failed":
      return {
        ...shot,
        stage: "failed",
        status: "failed",
        error: status.error ?? "Render failed.",
        promptId: null,
        keyframePromptId: shot.stage === "keyframe" ? null : shot.keyframePromptId,
      };
    case "queued":
    case "rendering":
      // Only a status change matters here — keep the same ref otherwise.
      return shot.status === status.phase ? shot : { ...shot, status: status.phase };
    default:
      // "unknown" — transient (stale queue, restart); don't mutate the shot.
      return shot;
  }
}

/**
 * Map a `pollUntilTerminal` result (completed | failed | stopped | timeout) onto
 * a shot — the completion mapping for the sequential orchestrators (Director's
 * runStage, batch generate-all, finalize-high). "stopped" leaves the shot as-is
 * (the user cancelled); anything non-completed is a failure.
 */
export function applyTerminalResult(
  shot: Shot,
  result: { phase: string; output: ComfyRef | null; error: string | null },
): Shot {
  if (result.phase === "stopped") return shot;
  return applyRenderStatus(shot, {
    phase: result.phase === "completed" ? "completed" : "failed",
    output: result.phase === "completed" ? result.output : null,
    error: result.error,
    queuePosition: -1,
  });
}

/**
 * The exact sentence "Render stopped." that the status projections emit for a
 * job whose `status` is "stopped".
 *
 * `ShotStatus` has no non-failed terminal state, so a stop lands in `failed`
 * with this text. Adding a "stopped" member is a stored-Shot schema change plus
 * a validator bump plus every switch that enumerates it, so until that is worth
 * doing, the terminal WORDING is branched here instead.
 */
const STOPPED_SENTENCE = "Render stopped.";

/**
 * How a terminal render should be written into the Activity log.
 *
 * Cancelling was recorded as `Render failed · <label>: Render stopped.` at level
 * `error` -- so a producer who pressed Stop, on purpose, got a red failure in
 * their history and no acknowledgement that the thing they asked for happened.
 * Both writers (`render-poll-server.ts` and `ltx-reference-shot-server.ts`) use
 * this so the two paths cannot drift apart again.
 */
export function renderTerminalActivity(
  label: string,
  error: string,
): { readonly text: string; readonly level: "error" | "warn" } {
  const message = error.trim();
  return message === STOPPED_SENTENCE || message === "Render stopped"
    ? { text: `Render stopped · ${label}`, level: "warn" }
    : { text: `Render failed · ${label}: ${message || "Render failed."}`, level: "error" };
}
