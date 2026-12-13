import "server-only";
import { ComfyError, getRenderStatus } from "@/lib/comfy/client";
import { logActivity } from "@/lib/projects/activity";
import { commitOwnedRenderPatch, getProject } from "@/lib/projects/store";
import { cancelEnhance } from "@/lib/projects/enhance-jobs";
import { applyRenderStatus, renderTerminalActivity } from "@/lib/projects/render-result";
import { validateShotPatch } from "@/lib/projects/validate";
import { appendShotTake } from "@/lib/projects/take-stack";
import { extractFirstFrameToOutput } from "@/lib/comfy/ffmpeg";
import type { ShotPatch } from "@/lib/projects/contracts";
import type { ComfyRef, RenderStatus } from "@/lib/projects/types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** True for a video output ref — only the "ingredients" keyframe engine emits one into the keyframe slot. */
export const isVideoRef = (ref: ComfyRef | null | undefined): boolean =>
  !!ref && /\.(mp4|webm|mov|mkv|m4v|gif)$/i.test(ref.filename);

export interface ServerPollResult {
  phase: "completed" | "failed" | "stopped" | "indeterminate";
  output: ComfyRef | null;
  error: string | null;
}

export interface StopConfirmationResult {
  state: "confirmed" | "continue" | "indeterminate";
  error?: string;
}

/**
 * What a caller that can prove a prompt was ACCEPTED says about one read that
 * was neither completed nor failed: keep polling, or the prompt is lost (its
 * durable absence count, `lib/projects/accepted-prompt-absence.ts`, reached
 * its verdict and the caller has already recorded the evidence).
 */
export type AcceptedAbsenceVerdict =
  | { state: "continue" }
  | { state: "lost"; error: string };

/**
 * Persist one ComfyUI render status onto its current shot, guarded by promptId so
 * stale pollers cannot clobber a newer render.
 */
export async function persistRenderStatus(
  projectId: string,
  shotId: string,
  promptId: string,
  status: RenderStatus,
  trackingPromptId = promptId,
): Promise<void> {
  if (status.phase === "unknown") return;

  const project = await getProject(projectId);
  const shot = project?.shots.find((s) => s.id === shotId);
  if (!shot || shot.status === "approved" || shot.promptId !== trackingPromptId) return;

  if (status.phase === "completed" && shot.stage !== "keyframe" && shot.stage !== "clip") {
    await markRenderFailedServer(
      projectId,
      shotId,
      promptId,
      `Render completed while the shot was in unexpected pipeline stage "${shot.stage}".`,
      trackingPromptId,
    );
    return;
  }

  const next = applyRenderStatus(shot, status);
  // The "ingredients" keyframe engine renders an LTX *video* into the keyframe slot;
  // bridge it to the PNG still every other engine emits by extracting frame 0. Engine-
  // agnostic (detected by extension), so nothing else needs a marker. On failure, fail
  // the render rather than persist an mp4 as a keyframe (the i2v clip stage + QA
  // faceSimilarity both assume an image).
  let keyframeRef = next.keyframe;
  if (status.phase === "completed" && shot.stage === "keyframe" && isVideoRef(next.keyframe)) {
    try {
      keyframeRef = await extractFirstFrameToOutput(
        next.keyframe!,
        next.keyframe!.subfolder,
        `${shot.id}-kf.png`,
      );
    } catch {
      await markRenderFailedServer(
        projectId,
        shotId,
        promptId,
        "Couldn't extract the keyframe still from the Ingredients render.",
        trackingPromptId,
      );
      return;
    }
  }
  // A NEW clip supersedes the old one — remember the old take (file still
  // exists in ComfyUI's output) so the director can restore it later.
  const supersededClip =
    status.phase === "completed" &&
    shot.stage === "clip" &&
    shot.clip &&
    next.clip &&
    shot.clip.filename !== next.clip.filename
      ? shot.clip
      : null;
  // An enhance running against the superseded clip is now moot — kill it.
  if (supersededClip) cancelEnhance(shotId);
  const patch: ShotPatch = {
    ...(supersededClip
      ? {
          takes: appendShotTake(shot.takes, {
            clip: supersededClip,
            clipRunId: shot.clipRunId ?? null,
            createdAt: new Date().toISOString(),
          }),
          // The preview belonged to the old take.
          enhancedClip: null,
        }
      : {}),
    status: next.status,
    stage: next.stage,
    output: next.output,
    error: next.error,
    keyframe: keyframeRef,
    clip: next.clip,
    clipRunId: next.clipRunId ?? null,
    ...(status.phase === "completed" || status.phase === "failed" ? { promptId: null } : {}),
    ...(status.phase === "completed" && shot.stage === "keyframe" ? { keyframePromptId: null } : {}),
  };

  const changed =
    shot.status !== patch.status ||
    (status.phase === "completed" &&
      status.output?.filename !==
        (shot.stage === "clip" ? shot.clip : shot.keyframe)?.filename) ||
    (status.phase === "failed" && status.error !== shot.error);

  if (!changed || validateShotPatch(patch)) return;

  const commit = await commitOwnedRenderPatch(
    projectId,
    shotId,
    trackingPromptId,
    patch,
    [shot.stage],
  );
  if (commit.outcome !== "applied") return;
  if (status.phase === "completed") {
    await logActivity(
      projectId,
      "render",
      shot.stage === "clip" ? `Clip ready · ${shot.label}` : `Keyframe ready · ${shot.label}`,
      "good",
      shot.id,
    );
  } else if (status.phase === "failed") {
    await logActivity(
      projectId,
      "render",
      `Render failed · ${shot.label}: ${status.error ?? "unknown"}`,
      "error",
      shot.id,
    );
  }
}

export async function markRenderFailedServer(
  projectId: string,
  shotId: string,
  promptId: string,
  error: string,
  trackingPromptId = promptId,
): Promise<boolean> {
  const commit = await commitOwnedRenderPatch(
    projectId,
    shotId,
    trackingPromptId,
    {
      status: "failed",
      stage: "failed",
      error,
      promptId: null,
    },
  );
  if (commit.outcome !== "applied" || !commit.shot) return false;
  const activity = renderTerminalActivity(commit.shot.label, error);
  await logActivity(projectId, "render", activity.text, activity.level);
  return true;
}

export async function pollPromptToTerminal(
  projectId: string,
  shotId: string,
  promptId: string,
  opts: {
    trackingPromptId?: string;
    /** Exit polling without interrupting ComfyUI; used when a newer worker generation fences this loop. */
    shouldDetach?: () => boolean;
    shouldStop?: () => boolean;
    intervalMs?: number;
    maxMs?: number;
    /**
     * Skip per-poll shot persistence (default true = persist). Chained renders
     * poll intermediate segments whose completion must NOT mark the shot done —
     * the chain applies one terminal update after stitching.
     */
    persist?: boolean;
    /** Testable transport seam; production reads ComfyUI directly. */
    readStatus?: (promptId: string) => Promise<RenderStatus>;
    /**
     * Cancellation is never terminal authority. The callback must positively
     * confirm prompt absence, or let polling observe a terminal prompt.
     */
    confirmStop: (promptId: string) => Promise<StopConfirmationResult>;
    /**
     * THE LOST-PROMPT HOOK (shot clip lane, 2026-09-26). Asked after every
     * read that did NOT throw and was not terminal, and BEFORE the
     * lost-track limit below is checked, so a count that reaches its verdict
     * on what would also have been the 41st unknown still settles. A read
     * that throws (ComfyUI down or restarting) never reaches it: an
     * unreachable ComfyUI neither counts nor clears. "lost" ends the poll as
     * failed with the hook's reason; a hook that throws is read as
     * "continue", because a hook failure is not evidence about the prompt.
     * Without it the poll behaves exactly as it always has.
     */
    acceptedAbsence?: (promptId: string, phase: RenderStatus["phase"]) => Promise<AcceptedAbsenceVerdict>;
  },
): Promise<ServerPollResult> {
  const interval = opts.intervalMs ?? 3000;
  const maxMs = opts.maxMs ?? 30 * 60 * 1000;
  const started = Date.now();
  let unknowns = 0;

  while (Date.now() - started < maxMs) {
    if (opts.shouldDetach?.()) {
      return {
        phase: "indeterminate",
        output: null,
        error: "The worker detached before terminal prompt evidence.",
      };
    }
    if (opts.shouldStop?.()) {
      let confirmation: StopConfirmationResult;
      try {
        confirmation = await opts.confirmStop(promptId);
      } catch (error) {
        confirmation = {
          state: "indeterminate",
          error: error instanceof Error
            ? error.message
            : "Could not confirm whether ComfyUI stopped the prompt.",
        };
      }
      if (confirmation.state === "confirmed") {
        return { phase: "stopped", output: null, error: null };
      }
      if (confirmation.state === "indeterminate") {
        return {
          phase: "indeterminate",
          output: null,
          error: confirmation.error ?? "Could not confirm whether ComfyUI stopped the prompt.",
        };
      }
    }

    let status: RenderStatus;
    try {
      status = await (opts.readStatus ?? getRenderStatus)(promptId);
      if (opts.persist !== false) {
        await persistRenderStatus(projectId, shotId, promptId, status, opts.trackingPromptId);
      }
    } catch (error) {
      if (error instanceof ComfyError && error.status >= 500) {
        await sleep(interval);
        continue;
      }
      await sleep(interval);
      continue;
    }

    if (status.phase === "completed") {
      return { phase: "completed", output: status.output, error: null };
    }
    if (status.phase === "failed") {
      return { phase: "failed", output: null, error: status.error };
    }

    if (opts.acceptedAbsence) {
      let verdict: AcceptedAbsenceVerdict;
      try {
        verdict = await opts.acceptedAbsence(promptId, status.phase);
      } catch {
        verdict = { state: "continue" };
      }
      if (verdict.state === "lost") {
        return { phase: "failed", output: null, error: verdict.error };
      }
    }

    unknowns = status.phase === "unknown" ? unknowns + 1 : 0;
    if (unknowns > 40) {
      const error = "Lost track of render.";
      return { phase: "indeterminate", output: null, error };
    }
    await sleep(interval);
  }

  const error = "Render timed out.";
  return { phase: "indeterminate", output: null, error };
}
