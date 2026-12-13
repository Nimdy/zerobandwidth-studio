"use client";
import { useEffect, useRef } from "react";
import { getRenderStatus, markRenderFailed } from "@/lib/api-client";
import type { RenderStatus } from "@/lib/projects/types";

const POLL_INTERVAL_MS = 2_500;
const RETRY_INTERVAL_MS = 4_000;
/** Give up if ComfyUI keeps saying "unknown" (stale prompt id, cleared queue). */
const MAX_UNKNOWN_POLLS = 24;

/**
 * Poll ComfyUI render status while `active` is true, calling `onStatus` on each
 * result. Stops automatically on completed / failed, or after too many
 * consecutive "unknown" responses.
 */
export function useRenderPolling(
  projectId: string,
  shotId: string,
  promptId: string | null,
  active: boolean,
  onStatus: (status: RenderStatus) => void,
) {
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;

  useEffect(() => {
    if (!active || !promptId) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unknownCount = 0;

    async function tick() {
      try {
        const status = await getRenderStatus(promptId!, projectId, shotId);
        if (cancelled) return;
        onStatusRef.current(status);

        if (
          status.phase === "completed"
          || status.phase === "candidate-ready"
          || status.phase === "failed"
        ) return;

        if (status.phase === "unknown") {
          unknownCount += 1;
          if (unknownCount >= MAX_UNKNOWN_POLLS) {
            // Persist the give-up (guarded server-side by promptId) so a reload
            // doesn't resurrect this stale queued/rendering shot.
            void markRenderFailed(projectId, shotId, promptId!);
            onStatusRef.current({
              phase: "failed",
              output: null,
              error:
                "This render's job is no longer in ComfyUI (it may have been restarted). Re-generate to try again.",
              queuePosition: -1,
            });
            return;
          }
        } else {
          unknownCount = 0;
        }
        timer = setTimeout(tick, POLL_INTERVAL_MS);
      } catch {
        if (cancelled) return;
        timer = setTimeout(tick, RETRY_INTERVAL_MS);
      }
    }

    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [active, promptId, projectId, shotId]);
}
