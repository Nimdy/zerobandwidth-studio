"use client";
import { useEffect, useRef, useState } from "react";

export interface MediaPollResult<T> {
  phase: string;
  error?: string | null;
  entity: T | null;
  /** Views that failed THIS poll (multi-view batches) — incremental, not cumulative. */
  failed?: number;
}

/**
 * Shared browser poller for library media renders (character views, looks,
 * locations) — the counterpart to useRenderPolling (shots). While there are
 * in-flight items it polls each on an interval, upserts the returned entity, and
 * captures a terminal error so a spinner never disappears without explanation.
 *
 * inFlightKey drives start/stop (join the in-flight ids; "" = idle). getInFlight
 * reads the current items from a ref to avoid stale closures.
 */
export function useMediaRenderPoll<Item, Entity>(opts: {
  inFlightKey: string;
  getInFlight: () => Item[];
  poll: (item: Item) => Promise<MediaPollResult<Entity>>;
  onUpdate: (entity: Entity) => void;
  /** Called when a poll reports view failures (result.failed > 0) — e.g. warn toast. */
  onFailed?: (count: number) => void;
  intervalMs?: number;
}): { error: string | null; clearError: () => void } {
  const { inFlightKey, intervalMs = 3000 } = opts;
  const [error, setError] = useState<string | null>(null);
  const ref = useRef(opts);
  ref.current = opts;

  useEffect(() => {
    if (!inFlightKey) return;
    let alive = true;
    const iv = setInterval(async () => {
      for (const item of ref.current.getInFlight()) {
        try {
          const res = await ref.current.poll(item);
          if (!alive) return;
          if (res.entity) ref.current.onUpdate(res.entity);
          if (res.failed) ref.current.onFailed?.(res.failed);
          if (res.phase === "failed" || res.phase === "held") {
            setError(res.error || "A render failed; it may have been lost. Try again.");
          }
        } catch {
          /* transient — keep polling */
        }
      }
    }, intervalMs);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [inFlightKey, intervalMs]);

  return { error, clearError: () => setError(null) };
}
