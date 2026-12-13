import "server-only";
import { ltxSlotSnapshot } from "@/lib/comfy/ltx-lock";
import { inspectComfyQueueSafety } from "@/lib/projects/comfy-queue-safety";
import {
  reserveHeavyGpuForWorker,
  type HeavyGpuLease,
} from "@/lib/projects/gpu-busy";
import type { StrictJobWriteFence } from "@/lib/projects/gpu-job-store";

/**
 * WAIT for the shared heavy-work slot instead of refusing it.
 *
 * Scene Builder's semantic passes need the CPU VLM on :8091, and the VLM must
 * not run alongside a heavy render — the contention is HOST RAM, not VRAM
 * (`lib/system/services.ts`: "Vision QA ... Keep DOWN during LTX batches (host
 * RAM)"), and this rig has crashed that way before.
 *
 * What this replaces, and why the replacement is strictly safer:
 *
 * `ensureSceneBuilderVlmReady` used to call the read-only `gpuBusy()` predicate
 * and turn a true answer into a 409 that both workers rethrew, so a job that had
 * already been queued, claimed and started FAILED with "a protected workload is
 * active". The owner's words: it "should never come up... it should have gone to
 * the queue". It was already in the queue; the queue just had no way to wait.
 *
 * It was also a LOST RACE, which is the part that makes this a correctness fix
 * rather than a UX one. `gpu-busy.ts` says so directly: "Read-only status helper
 * for UI/legacy callers. Admission must use one of the reserving functions
 * below; a predicate followed by work is inherently racy." And the predicate did
 * not even cover this job's own kind — `queuedOrActiveShotRender()` matches
 * `render-stage`/`render-chain` and `queuedOrActiveWorkflowPackage()` matches
 * `workflow-package`, while these jobs are `scene-builder-analysis` /
 * `scene-builder-shot-plan`. So once the check passed, the VLM pass held NOTHING
 * and a direct-heavy pass (the Semantic QA measurement watcher) could start on
 * top of it. Reserving closes that hole in the same edit.
 *
 * A wait loop is a RETRIED CLOSED CLAIM, never a widened one — `ltx-lock.ts`:
 * "claims fail CLOSED (better to refuse a render than stack two heavies)".
 * Nothing here relaxes a guard; it re-asks a guard that keeps saying no.
 *
 * `reserveHeavyGpuForWorker`, not `reserveDirectHeavyGpu`: the worker variant
 * guards on `otherExecutingShotRender` / `otherBlockingWorkflowPackage`
 * (`claimed`/`running`), where the direct variant also counts `queued` and
 * `admitting`. A queue-taker must not refuse because something is waiting BEHIND
 * it, or two waiters deadlock each other into permanent failure.
 *
 * Modelled on the identical loops in `render-job-server.ts` and
 * `workflow-package-job-server.ts`, including the parts that are easy to drop:
 * the ComfyUI queue re-check after admission, releasing the lease when that
 * re-check fails, and honouring the generation fence and a stop request from
 * INSIDE the loop so a waiting job stays cancellable.
 */
export interface SceneBuilderHeavySlotWait {
  readonly jobId: string;
  readonly label: string;
  readonly fence: StrictJobWriteFence;
  /**
   * Throws when this worker generation has been superseded, lost its lease, or
   * the job was asked to stop. Called every pass so a waiter is never immortal.
   */
  readonly assertLive: () => void;
  /**
   * Told who holds the slot, once per pass, so the worker can show the producer
   * what it is waiting for rather than an unexplained pause.
   */
  readonly onWaiting?: (holder: string) => void | Promise<void>;
  /** Overridden only by tests; production always waits two seconds. */
  readonly pollMs?: number;
  /**
   * Injected only by tests, following the precedent this repo already sets in
   * `comfy-queue-safety.ts` (`readQueue: typeof queueEntries = queueEntries`).
   * The LOCK is never injected -- a test of a mutex that does not use the mutex
   * proves nothing -- so tests run the real sqlite claim against a sandbox DB.
   */
  readonly inspectQueue?: typeof inspectComfyQueueSafety;
}

export async function awaitSceneBuilderHeavySlot(
  wait: SceneBuilderHeavySlotWait,
): Promise<HeavyGpuLease> {
  const pollMs = wait.pollMs ?? 2_000;
  for (;;) {
    wait.assertLive();
    const reservation = reserveHeavyGpuForWorker(
      wait.jobId,
      wait.label,
      Date.now(),
      `worker:${wait.jobId}:${wait.fence.generation}:${wait.fence.owner}`,
      wait.fence,
    );
    if (reservation.admitted) {
      /*
       * SQLite cannot see a workflow queued by hand in ComfyUI, so the raw queue
       * is verified only AFTER our atomic claim and before anything can free
       * memory (`gpu-busy.ts`). No prompt ids are allowed through: Scene Builder
       * never queues a ComfyUI prompt, so ANY entry is somebody else's.
       */
      const queueSafety = await (wait.inspectQueue ?? inspectComfyQueueSafety)([]);
      if (queueSafety.safe) return reservation.lease;
      reservation.lease.release();
      await wait.onWaiting?.(queueSafety.reason);
    } else {
      await wait.onWaiting?.(sceneBuilderHeavySlotHolder(reservation.reason));
    }
    wait.assertLive();
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

/**
 * Name the holder for the producer.
 *
 * The reservation's own refusal sentence is written for a REFUSAL ("Try again
 * when it finishes"), which is exactly the advice this loop exists to stop
 * giving. The live slot carries a human label, so prefer it and fall back to the
 * refusal reason only when the slot is already gone.
 */
export function sceneBuilderHeavySlotHolder(reason: string): string {
  return ltxSlotSnapshot()?.label ?? reason;
}
