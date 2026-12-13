import "server-only";
import { queueEntries } from "@/lib/comfy/client";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

export type ComfyQueueSafety =
  | { safe: true }
  | { safe: false; reason: string; promptIds?: string[] };

/**
 * A queue read that found no ComfyUI at all: the connection refused (`comfyFetch`'s "Cannot reach ComfyUI"), or
 * nothing answered in time. Anything else (an HTTP error, a malformed payload) is a ComfyUI that answered wrongly.
 */
function comfyDidNotAnswer(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== "ComfyError") return false;
  return /^Cannot reach ComfyUI\b/.test(error.message) || (error as { status?: unknown }).status === 504;
}

/**
 * Strict cross-system guard for hand-run workflows that have no cockpit row.
 * Empty-on-error is forbidden: unreadable queue state is indeterminate/busy.
 *
 * ON THE DGX SPARK A COMFYUI THAT DOES NOT ANSWER IS SAID AS ONE (2026-11-23):
 * down, restarting or hung, where it is recovered (the System page's ComfyUI
 * row, through the guardian), and that nothing was sent to it. Every other
 * unreadable queue, and every other profile, reads as it always did.
 */
export async function inspectComfyQueueSafety(
  allowedPromptIds: Iterable<string> = [],
  readQueue: typeof queueEntries = queueEntries,
  profileId: string = currentRuntimePolicy().id,
): Promise<ComfyQueueSafety> {
  const allowed = new Set(allowedPromptIds);
  try {
    const entries = await readQueue();
    const blocking = entries.filter((entry) => !allowed.has(entry.promptId));
    if (blocking.length > 0) {
      return {
        safe: false,
        reason:
          "ComfyUI already has a manual or untracked workflow queued/running. Wait for it to finish before changing GPU residency.",
        promptIds: blocking.map((entry) => entry.promptId),
      };
    }
    return { safe: true };
  } catch (error) {
    if (profileId === "dgx-spark" && comfyDidNotAnswer(error)) {
      return {
        safe: false,
        reason:
          "ComfyUI is not answering (it is down, restarting or hung), so nothing was sent to it. "
          + "The System page's ComfyUI row says which, and starts or recovers it through the guardian.",
      };
    }
    return {
      safe: false,
      reason:
        "ComfyUI queue state could not be verified. Refusing GPU work rather than freeing memory under an unknown workflow.",
    };
  }
}

export async function assertComfyQueueSafe(
  allowedPromptIds: Iterable<string> = [],
): Promise<void> {
  const result = await inspectComfyQueueSafety(allowedPromptIds);
  if (!result.safe) throw new Error(result.reason);
}
