import "server-only";
import { observePromptForSafeStop } from "@/lib/comfy/client";
import {
  ltxSlotSnapshot,
  releaseLtxSlot,
  renewLtxSlot,
} from "@/lib/comfy/ltx-lock";
import {
  abandonDirectHeavySettlement,
  acceptDirectHeavySubmission,
  acceptExternalDirectHeavyWatchPrompt,
  claimDirectHeavySettlement,
  completeDirectHeavySettlement,
  putDirectHeavyWatch,
  readDirectHeavyWatch,
  readDirectHeavyWatches,
  takeDirectHeavyWatch,
  updateDirectHeavyWatchPrompt,
  type DirectHeavyWatchRecord,
} from "@/lib/projects/direct-heavy-registry";
import { freeIfHeavyResident } from "@/lib/projects/model-residency";

const POLL_MS = 4_000;
/**
 * A pre-POST cursor may legitimately be absent while the request is still in
 * flight. Do not infer terminal absence until this visibility/crash grace has
 * elapsed. Active or terminal evidence remains authoritative immediately.
 */
const EXTERNAL_ORPHAN_GRACE_MS = 60_000;
type DirectWatcherRuntime = {
  liveWatchers: Set<string>;
  liveExternalLeases: Set<string>;
  settlements: Map<string, Promise<boolean>>;
};
const runtimeKey = Symbol.for("zerobandwidth.direct-heavy-watcher.runtime.v1");
const runtimeGlobal = globalThis as typeof globalThis & {
  [runtimeKey]?: DirectWatcherRuntime;
};
const runtime = runtimeGlobal[runtimeKey] ??= {
  liveWatchers: new Set<string>(),
  liveExternalLeases: new Set<string>(),
  settlements: new Map<string, Promise<boolean>>(),
};
// HMR evaluates this module again in the same process. These identities must
// survive module replacement or the new copy can recover a still-live old
// chunk/SAM3 orchestrator.
const { liveWatchers, liveExternalLeases, settlements } = runtime;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function directSubmissionAbsenceEligible(
  record: DirectHeavyWatchRecord,
  _nowMs = Date.now(),
): boolean {
  // Queue+history absence can never prove a POST is not still in flight. The
  // local ComfyUI queue does not deduplicate a caller-supplied prompt id, so a
  // timed retry/release can admit a successor before a delayed accept. Only a
  // returned acceptance token or positive queue/history evidence advances it.
  return record.submission !== "submitting";
}

async function settle(ownerId: string): Promise<boolean> {
  const existing = settlements.get(ownerId);
  if (existing) return existing;
  const operation = (async () => {
    const claimed = claimDirectHeavySettlement(ownerId);
    if (!claimed) return false;
    const { record, token } = claimed;
    // Registry authority is not slot authority. A stale watcher must never
    // free a successor's resident model after losing this exact owner id.
    if (!renewLtxSlot(record.ownerId, Date.now())) {
      completeDirectHeavySettlement(record.ownerId, token);
      return false;
    }
    try {
      // Keep the durable record AND mutex through cleanup. Deleting recovery
      // authority before `/free` made a cleanup exception unretryable.
      await freeIfHeavyResident();
      releaseLtxSlot(record.ownerId);
      completeDirectHeavySettlement(record.ownerId, token);
      return true;
    } catch {
      abandonDirectHeavySettlement(record.ownerId, token);
      return false;
    }
  })();
  settlements.set(ownerId, operation);
  try {
    return await operation;
  } finally {
    settlements.delete(ownerId);
  }
}

async function runWatch(record: DirectHeavyWatchRecord): Promise<void> {
  if (record.lifecycle === "external") return;
  if (liveWatchers.has(record.ownerId)) return;
  liveWatchers.add(record.ownerId);
  let consecutiveAbsent = 0;
  try {
    for (;;) {
      const current = readDirectHeavyWatches().find((item) => item.ownerId === record.ownerId);
      if (!current) return;
      // Renewal, not original start time, controls stale recovery. If ownership
      // is gone, detach without freeing a possible successor's resident model.
      if (!renewLtxSlot(current.ownerId, Date.now())) {
        takeDirectHeavyWatch(current.ownerId);
        return;
      }
      try {
        const observation = await observePromptForSafeStop(current.promptId);
        if (observation.state === "terminal") {
          if (await settle(current.ownerId)) return;
        }
        if (observation.state === "absent") {
          if (!directSubmissionAbsenceEligible(current)) {
            consecutiveAbsent = 0;
            await sleep(POLL_MS);
            continue;
          }
          consecutiveAbsent += 1;
          // Protect the tiny post-accept visibility window and cancellation
          // ambiguity: require two positive queue+history absences.
          if (consecutiveAbsent >= 2) {
            if (await settle(current.ownerId)) return;
          }
        } else {
          if (
            current.submission === "submitting"
            && observation.state === "active"
          ) {
            acceptDirectHeavySubmission(current.ownerId);
          }
          consecutiveAbsent = 0;
        }
      } catch {
        // Transport uncertainty is nonterminal. Retain + renew; never infer a
        // safe release from a failed observation.
      }
      await sleep(POLL_MS);
    }
  } finally {
    liveWatchers.delete(record.ownerId);
  }
}

async function settleInterruptedExternal(record: DirectHeavyWatchRecord): Promise<boolean> {
  const existing = settlements.get(record.ownerId);
  if (existing) return existing;
  const operation = (async () => {
    const claimed = claimDirectHeavySettlement(record.ownerId);
    if (!claimed) return false;
    const { record: won, token } = claimed;
    if (!renewLtxSlot(record.ownerId, Date.now())) {
      completeDirectHeavySettlement(record.ownerId, token);
      return false;
    }
    try {
      // A process-local graph-builder cannot be reconstructed after restart.
      // Once its last durable prompt is positively terminal/absent, make that
      // recovery state explicit instead of blindly renewing the mutex forever.
      const { settleIngredientsRender } = await import("@/lib/projects/ingredients-store");
      await settleIngredientsRender(record.ownerId, {
        status: "failed",
        /*
         * REWORDED 2026-08-23. This said "The chunk orchestrator restarted after
         * this window. The GPU is safe; retry the effect to rebuild the
         * remaining windows."
         *
         * Both halves named things a producer cannot reach. The chunk
         * orchestrator was deleted on 2026-08-18 with the effect lanes -- there
         * are no windows to rebuild -- and "retry the effect" points at a lane
         * that no longer exists, so the one action offered was impossible.
         *
         * This path itself is NOT dead: it settles a stored record whose
         * process-local builder cannot survive a restart, which is exactly the
         * stranded-record case worth keeping. It just has to say what happened
         * and what can actually be done about it.
         */
        error:
          "This render was interrupted by a server restart and cannot be resumed. The GPU was released safely and nothing is still running. Start it again from the beginning.",
      });
      await freeIfHeavyResident();
      releaseLtxSlot(record.ownerId);
      completeDirectHeavySettlement(record.ownerId, token);
      return true;
    } catch {
      // Preserve an explicit, recoverable hold if the failure record itself
      // could not be written. A later reconciliation retries this operation.
      abandonDirectHeavySettlement(record.ownerId, token);
      return false;
    }
  })();
  settlements.set(record.ownerId, operation);
  try {
    return await operation;
  } finally {
    settlements.delete(record.ownerId);
  }
}

async function runExternalRecovery(record: DirectHeavyWatchRecord): Promise<void> {
  if (liveWatchers.has(record.ownerId) || liveExternalLeases.has(record.ownerId)) return;
  liveWatchers.add(record.ownerId);
  let consecutiveAbsent = 0;
  let recoveryAuthorized = false;
  try {
    for (;;) {
      const current = readDirectHeavyWatches().find((item) => item.ownerId === record.ownerId);
      if (!current || current.lifecycle !== "external") return;
      if (liveExternalLeases.has(current.ownerId)) return;
      if (!recoveryAuthorized) {
        const slot = ltxSlotSnapshot();
        if (!slot || slot.promptId !== current.ownerId) {
          // Cursor/slot disagreement has no cleanup authority. Retain the
          // durable record so fresh admissions fail closed for reconciliation.
          return;
        }
        const heartbeatAt = slot.heartbeatAt ?? slot.startedAt;
        if (
          Number.isFinite(heartbeatAt)
          && Date.now() - heartbeatAt <= EXTERNAL_ORPHAN_GRACE_MS
        ) {
          // Another process may still own the graph-builder closure. It
          // heartbeats every 1-5s; never self-renew while deciding orphanhood.
          await sleep(POLL_MS);
          continue;
        }
        recoveryAuthorized = true;
      }
      if (!renewLtxSlot(current.ownerId, Date.now())) {
        takeDirectHeavyWatch(current.ownerId);
        return;
      }
      try {
        const observation = await observePromptForSafeStop(current.promptId);
        if (observation.state === "terminal") {
          if (await settleInterruptedExternal(current)) return;
        }
        if (observation.state === "absent") {
          if (!directSubmissionAbsenceEligible(current)) {
            consecutiveAbsent = 0;
            await sleep(POLL_MS);
            continue;
          }
          consecutiveAbsent += 1;
          if (consecutiveAbsent >= 2) {
            if (await settleInterruptedExternal(current)) return;
          }
        } else {
          if (
            current.submission === "submitting"
            && observation.state === "active"
          ) {
            acceptExternalDirectHeavyWatchPrompt(current.ownerId, current.promptId);
          }
          consecutiveAbsent = 0;
        }
      } catch {
        // Unknown queue/history retains the slot. This is an explicit recovery
        // hold, not blind expiry; the loop settles as soon as absence is proven.
      }
      await sleep(POLL_MS);
    }
  } finally {
    liveWatchers.delete(record.ownerId);
  }
}

/** Register after Comfy accepted a prompt; independent of browser polling. */
export function beginDirectHeavyWatch(input: {
  ownerId: string;
  promptId: string;
  label: string;
}): void {
  const record = acceptDirectHeavySubmission(input.ownerId) ?? {
    ...input,
    startedAt: new Date().toISOString(),
    lifecycle: "prompt" as const,
    submission: "accepted" as const,
  };
  if (record.submission !== "accepted") record.submission = "accepted";
  putDirectHeavyWatch(record);
  void runWatch(record);
}

/**
 * Reattach polling after an exception without fabricating an acceptance token.
 * In particular, a lost `/prompt` response must remain `submitting`; an active
 * queue observation or terminal history can prove acceptance later.
 */
export function resumeAmbiguousDirectHeavyWatch(input: {
  ownerId: string;
  promptId: string;
  label: string;
}): void {
  const record = readDirectHeavyWatch(input.ownerId);
  if (!record) {
    // Missing pre-submit authority is an integrity failure. Do not manufacture
    // an accepted cursor; retaining the slot's stale timeout is safer.
    return;
  }
  void runWatch(record);
}

/** Persist an externally-orchestrated batch so restart admission retains, never steals, its slot. */
export function beginExternalDirectHeavyLease(input: {
  ownerId: string;
  promptId: string;
  label: string;
}): void {
  putDirectHeavyWatch({
    ...input,
    startedAt: new Date().toISOString(),
    lifecycle: "external",
    submission: "accepted",
  });
  liveExternalLeases.add(input.ownerId);
}

/** Persist a process-local utility prompt before its `/prompt` boundary. */
export function beginExternalDirectHeavySubmission(input: {
  ownerId: string;
  promptId: string;
  label: string;
}): void {
  putDirectHeavyWatch({
    ...input,
    startedAt: new Date().toISOString(),
    lifecycle: "external",
    submission: "submitting",
  });
  liveExternalLeases.add(input.ownerId);
}

/*
 * THE EXTERNAL-LEASE FAMILY HAS NO PRODUCTION CALLER, noted 2026-08-23.
 *
 * `acceptExternalDirectHeavyLease` and `updateExternalDirectHeavyLease` below
 * have zero callers outside this file and its tests. Their only consumer was the
 * chunk orchestrator, deleted on 2026-08-18 with the effect lanes, which is also
 * why their messages still say "chunk" -- nothing can reach them to say it to.
 *
 * NOT deleted, and the distinction matters. `scan-module-reachability` sees this
 * module as live because `gpu-busy.ts` imports it, so an orphaned EXPORT inside a
 * reachable module is invisible to that closed set -- the same blind spot that
 * hid `settleViewRenders`. The family is exercised by
 * `tests/direct-heavy-submission-recovery.test.mjs`, so deleting it is a real
 * unit of work with a test to retire, not a tidy-up.
 *
 * If you are here to remove it: check `beginExternalDirectHeavySubmission` and
 * `settleExternalDirectHeavyLease` in the same sweep, and read whether any
 * stored record still needs the recovery path before taking the tests with it.
 */

/** Mark one external chunk accepted after `/prompt` returned its token. */
export function acceptExternalDirectHeavyLease(
  ownerId: string,
  promptId: string,
): void {
  if (!acceptExternalDirectHeavyWatchPrompt(ownerId, promptId)) {
    throw new Error("The chunk orchestrator lost its durable submission cursor.");
  }
}

/** Persist the next deterministic chunk id before its `/prompt` boundary. */
export function updateExternalDirectHeavyLease(
  ownerId: string,
  promptId: string,
): void {
  if (!liveExternalLeases.has(ownerId)) {
    throw new Error("The chunk orchestrator no longer owns its external GPU lease.");
  }
  if (!updateDirectHeavyWatchPrompt(ownerId, promptId)) {
    throw new Error("The chunk orchestrator's durable recovery cursor was lost.");
  }
}

export function clearExternalDirectHeavyLease(ownerId: string): void {
  takeDirectHeavyWatch(ownerId);
  liveExternalLeases.delete(ownerId);
}

/** Drop only process-local liveness; retain the ambiguous durable cursor. */
export function detachExternalDirectHeavyLease(ownerId: string): void {
  liveExternalLeases.delete(ownerId);
}

/**
 * Finish a live external orchestrator without consuming recovery authority
 * before cleanup. A failed `/free` keeps the record+slot and removes only the
 * process-local marker so reconciliation can retry.
 */
export async function settleExternalDirectHeavyLease(
  ownerId: string,
  cleanup: () => Promise<void>,
): Promise<boolean> {
  const claimed = claimDirectHeavySettlement(ownerId);
  if (!claimed) {
    liveExternalLeases.delete(ownerId);
    return false;
  }
  const { token } = claimed;
  if (!renewLtxSlot(ownerId, Date.now())) {
    completeDirectHeavySettlement(ownerId, token);
    liveExternalLeases.delete(ownerId);
    return false;
  }
  try {
    await cleanup();
    releaseLtxSlot(ownerId);
    if (ltxSlotSnapshot()?.promptId === ownerId) {
      throw new Error("The external GPU slot could not be released after cleanup.");
    }
    const completed = completeDirectHeavySettlement(ownerId, token);
    liveExternalLeases.delete(ownerId);
    return completed;
  } catch {
    abandonDirectHeavySettlement(ownerId, token);
    liveExternalLeases.delete(ownerId);
    return false;
  }
}

/** Observable HMR invariant used by recovery regression tests. */
export function hasLiveExternalDirectHeavyLease(ownerId: string): boolean {
  return liveExternalLeases.has(ownerId);
}

/** Fast path for a route that already observed terminal state. */
export async function settleDirectHeavyWatch(ownerId: string): Promise<boolean> {
  return settle(ownerId);
}

/**
 * Synchronously renew durable records before any new claim can inspect the
 * stale deadline, then reattach process-local poll loops after a restart.
 */
export function reconcileDirectHeavyWatches(): void {
  for (const record of readDirectHeavyWatches()) {
    if (record.lifecycle === "external") {
      if (liveExternalLeases.has(record.ownerId)) {
        renewLtxSlot(record.ownerId, Date.now());
      } else if (!liveWatchers.has(record.ownerId)) {
        void runExternalRecovery(record);
      }
    } else {
      renewLtxSlot(record.ownerId, Date.now());
      if (!liveWatchers.has(record.ownerId)) void runWatch(record);
    }
  }
}
