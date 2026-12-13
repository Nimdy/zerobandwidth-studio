import "server-only";
import { observePromptForSafeStop } from "@/lib/comfy/client";
import { freeAfterLibraryRender } from "@/lib/projects/model-residency";
import {
  releaseHeavyLibrary,
  renewHeavyLibrary,
} from "@/lib/projects/library-render-lock";
import {
  abandonHeavyJobSettlement,
  claimHeavyJobSettlement,
  completeHeavyJobSettlement,
  heavyJobKey,
  putHeavyJob,
  readHeavyJobs,
  takeHeavyJob,
} from "@/lib/projects/heavy-library-registry";
import { emitTrace } from "@/lib/trace/runtime";

/**
 * SERVER-SIDE terminal free for HEAVY library renders (Qwen-Image-Edit grounding, ~29GB).
 *
 * The character render/looks/shots routes used to free VRAM only when the CLIENT
 * GET-polled the render to its terminal transition, with the "this set is heavy" flag
 * held in a MODULE-level Set. Both are fragile: close the tab (or navigate away) the
 * instant the render finishes and the free never fires; restart the dev server and the
 * in-memory flag is gone. Either way Qwen sits resident (~29GB) until the NEXT render's
 * guardian evicts it (the "VRAM still held" the user hit — backstopped by the guardian's
 * LEAK_FREE_FLOOR, but a held window + an OOM risk if two renders race).
 *
 * This makes the free DETERMINISTIC and independent of the client: on a heavy render the
 * route calls `beginHeavyWatch`, which persists the job in sqlite (survives restart) and
 * detaches a poll loop that watches ComfyUI to terminal, then frees + releases the GPU
 * slot. The GET fast-path still frees promptly via `settleHeavyWatch` when the client IS
 * polling; whichever reaches terminal first wins (both idempotent). `reconcileHeavyLibrary`
 * re-attaches watchers to any records orphaned by a restart.
 */

const POLL_MS = 4_000;
/** One live poll loop per jobKey within THIS process (a restart re-attaches via reconcile). */
type HeavyWatcherRuntime = {
  liveWatchers: Set<string>;
  settlements: Map<string, Promise<boolean>>;
};
const runtimeKey = Symbol.for("zerobandwidth.heavy-library-watcher.runtime.v1");
const runtimeGlobal = globalThis as typeof globalThis & {
  [runtimeKey]?: HeavyWatcherRuntime;
};
const runtime = runtimeGlobal[runtimeKey] ??= {
  liveWatchers: new Set<string>(),
  settlements: new Map<string, Promise<boolean>>(),
};
const { liveWatchers, settlements } = runtime;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** True once EVERY promptId is terminal (completed/failed/lost). A transient Comfy error
 *  or any still-queued/rendering prompt keeps us waiting — never free early. */
async function allTerminal(
  promptIds: string[],
  absentCounts: Map<string, number>,
): Promise<boolean> {
  for (const promptId of promptIds) {
    try {
      const observation = await observePromptForSafeStop(promptId);
      if (observation.state === "terminal") continue;
      if (observation.state === "absent") {
        const count = (absentCounts.get(promptId) ?? 0) + 1;
        absentCounts.set(promptId, count);
        if (count >= 2) continue;
      } else {
        absentCounts.delete(promptId);
      }
      return false;
    } catch {
      return false; // transient — treat as still in flight, retry next tick
    }
  }
  return true;
}

/**
 * Settle a heavy render: remove its record (atomic), release the GPU slot, and free VRAM.
 * No-op if another path already settled it. This is the ONE place the free happens, so the
 * watcher and the GET fast-path can both call it without double-freeing.
 */
async function settle(jobKey: string, reason: "terminal" | "fast-path"): Promise<boolean> {
  const existing = settlements.get(jobKey);
  if (existing) return existing;
  const operation = (async () => {
    const claimed = claimHeavyJobSettlement(jobKey);
    if (!claimed) return false;
    const { job, token } = claimed;
    // A durable registry row is not mutex ownership. If the slot was lost,
    // remove stale registry state but never free a successor's resident model.
    if (!renewHeavyLibrary(job.kind, job.id)) {
      completeHeavyJobSettlement(jobKey, token);
      return false;
    }
    emitTrace({
      source: "model",
      kind: "model.free",
      level: "info",
      message: `Heavy library render terminal (${reason}), freeing VRAM (${job.label})`,
      path: ["heavy-library-watcher", "gpu"],
      meta: { jobKey, reason, kind: job.kind, id: job.id },
    });
    // Keep the shared mutex until cleanup completes; otherwise a successor can
    // load a model that this free immediately evicts.
    try {
      await freeAfterLibraryRender();
      releaseHeavyLibrary(job.kind, job.id);
      completeHeavyJobSettlement(jobKey, token);
      return true;
    } catch {
      // Cleanup is retryable because the durable record was never consumed.
      abandonHeavyJobSettlement(jobKey, token);
      return false;
    }
  })();
  settlements.set(jobKey, operation);
  try {
    return await operation;
  } finally {
    settlements.delete(jobKey);
  }
}

/** The detached poll loop: watch this job to terminal (or the watchdog), then settle it. */
async function runWatch(jobKey: string): Promise<void> {
  if (liveWatchers.has(jobKey)) return;
  liveWatchers.add(jobKey);
  const absentCounts = new Map<string, number>();
  try {
    for (;;) {
      const job = readHeavyJobs()[jobKey];
      if (!job) return; // settled elsewhere (the GET fast-path) — done
      if (!renewHeavyLibrary(job.kind, job.id)) {
        takeHeavyJob(jobKey);
        return; // lost ownership: never free a possible successor's model
      }
      const done = await allTerminal(job.promptIds, absentCounts);
      if (done) {
        if (await settle(jobKey, "terminal")) return;
      }
      await sleep(POLL_MS);
    }
  } catch {
    /* best-effort — the guardian's LEAK_FREE_FLOOR still backstops a missed free */
  } finally {
    liveWatchers.delete(jobKey);
  }
}

/**
 * Register a heavy library render for server-side terminal free. Call right after the
 * Qwen prompts are successfully queued. Persists the job (restart-durable) and detaches a
 * watcher that frees VRAM when the render finishes — no client poll required.
 */
export function beginHeavyWatch(input: {
  kind: string;
  id: string;
  label: string;
  promptIds: string[];
}): void {
  const promptIds = input.promptIds.filter(Boolean);
  if (promptIds.length === 0) return;
  putHeavyJob({
    kind: input.kind,
    id: input.id,
    label: input.label,
    promptIds,
    startedAt: new Date().toISOString(),
  });
  void runWatch(heavyJobKey(input.kind, input.id));
}

/**
 * The GET fast-path observed this heavy render terminal — free now (don't wait for the
 * watcher's next tick). Idempotent with the watcher via the atomic record removal. Safe to
 * call for a non-heavy render (no record → no-op).
 */
export async function settleHeavyWatch(kind: string, id: string): Promise<void> {
  await settle(heavyJobKey(kind, id), "fast-path");
}

/**
 * Re-attach watchers to any heavy records orphaned by a process restart (the in-memory
 * `liveWatchers` was wiped but the sqlite record survived). Each re-attached watcher polls
 * to terminal and frees — or frees immediately if the render already finished / went stale.
 * Cheap; call at the top of the heavy library routes.
 */
export function reconcileHeavyLibrary(): void {
  const jobs = readHeavyJobs();
  // Renew synchronously before a caller attempts a fresh admission; a restart
  // must not turn a >20-minute but still-live render into a stale takeover.
  for (const [jobKey, job] of Object.entries(jobs)) {
    renewHeavyLibrary(job.kind, job.id);
    if (!liveWatchers.has(jobKey)) void runWatch(jobKey);
  }
}
