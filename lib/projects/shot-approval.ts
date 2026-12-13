import { sameComfyRef } from "./character-source";
import { badRef } from "./validate";
import type { ComfyRef, Shot } from "./types";

/** The displayed take, carried unchanged from the browser to approval's CAS. */
export interface ShotApprovalTake {
  clip: ComfyRef;
  clipRunId: string | null;
}

export function isShotApprovalTake(value: unknown): value is ShotApprovalTake {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const take = value as Record<string, unknown>;
  if (Object.keys(take).sort().join(",") !== "clip,clipRunId") return false;
  if (take.clipRunId !== null && (typeof take.clipRunId !== "string" || !take.clipRunId.trim())) return false;
  if (!take.clip || typeof take.clip !== "object" || Array.isArray(take.clip)) return false;
  const clip = take.clip as Record<string, unknown>;
  return Object.keys(clip).sort().join(",") === "filename,subfolder,type"
    && typeof clip.subfolder === "string"
    && (clip.type === "input" || clip.type === "output" || clip.type === "temp")
    && !badRef(clip);
}

/** Run identity matters even when a newer take reuses the same file locator. */
export function matchesShotApprovalTake(
  shot: Pick<Shot, "clip" | "clipRunId">,
  expected: ShotApprovalTake,
): boolean {
  return sameComfyRef(shot.clip, expected.clip)
    && (shot.clipRunId ?? null) === expected.clipRunId;
}
