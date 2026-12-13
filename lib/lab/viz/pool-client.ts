import type { PoolView } from "@/lib/system/pool-view";

/**
 * THE POOL'S ONLY WIRE: one GET per window (client-safe), written out where
 * it is sent so the UI/route scanner matches it to its route, and so
 * tests/lab-visualize-tab.test.mjs finds no other method under lib/lab/viz.
 * The records it reads were written by others (the flight seals, the memwatch
 * import); the Pool writes nothing.
 */
export async function fetchPoolView(windowId: string | null, signal?: AbortSignal): Promise<PoolView> {
  const response = windowId
    ? await fetch(`/api/system/host-logs/pool?window=${encodeURIComponent(windowId)}`, { method: "GET", cache: "no-store", signal })
    : await fetch("/api/system/host-logs/pool", { method: "GET", cache: "no-store", signal });
  const body = (await response.json().catch(() => null)) as (PoolView & { error?: unknown }) | null;
  if (!response.ok || body === null) {
    throw new Error(typeof body?.error === "string" ? body.error : `The Pool's records answered ${response.status}.`);
  }
  return body;
}
