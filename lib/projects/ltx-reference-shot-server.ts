import "server-only";
import type { ComfyRef } from "@/lib/projects/types";
import type { LtxReferenceJobSnapshot } from "@/lib/projects/ltx-reference-snapshot";
import { renderTerminalActivity } from "@/lib/projects/render-result";
import { logActivity } from "@/lib/projects/activity";
import { cancelEnhance } from "@/lib/projects/enhance-jobs";
import {
  commitReferenceClipFailure,
  commitVerifiedReferenceClip,
  type GuardedReferenceClipAdoption,
  type GuardedReferenceClipFailure,
} from "@/lib/projects/store";

/**
 * Adopt a parity-verified reference clip through the project-store CAS. Durable
 * state commits first; cancellation and the activity feed remain best-effort
 * side effects outside the db lock.
 */
export async function adoptVerifiedLtxReferenceClip(input: {
  projectId: string;
  shotId: string;
  expectedJobId: string;
  output: ComfyRef;
  expectedSnapshot: LtxReferenceJobSnapshot;
}): Promise<GuardedReferenceClipAdoption> {
  const result = await commitVerifiedReferenceClip(
    input.projectId,
    input.shotId,
    input.expectedJobId,
    input.output,
    input.expectedSnapshot,
  );

  if (result.outcome === "adopted") {
    // Any in-flight/stored preview was derived from the clip this result
    // replaced. cancelEnhance is a harmless no-op when no preview is running.
    try {
      cancelEnhance(input.shotId);
    } catch {
      // The verified clip is already committed; preview cleanup is optional
      // and must never turn a successful adoption into a failed render.
    }
    await logActivity(
      input.projectId,
      "render",
      `Clip ready · ${result.shot?.label ?? "shot"}`,
      "good",
      input.shotId,
    ).catch(() => undefined);
  }

  return result;
}

/**
 * Fail and release a reference render only while this exact job still owns the
 * in-flight clip stage. A late failure from a superseded job is a stale no-op.
 */
export async function failOwnedLtxReferenceClip(input: {
  projectId: string;
  shotId: string;
  expectedJobId: string;
  error: string;
}): Promise<GuardedReferenceClipFailure> {
  const result = await commitReferenceClipFailure(
    input.projectId,
    input.shotId,
    input.expectedJobId,
    input.error,
  );

  if (result.outcome === "applied") {
    const activity = renderTerminalActivity(result.shot?.label ?? "shot", input.error);
    await logActivity(
      input.projectId,
      "render",
      activity.text,
      activity.level,
      input.shotId,
    ).catch(() => undefined);
  }

  return result;
}
