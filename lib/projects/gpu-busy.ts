import "server-only";
import { randomUUID } from "node:crypto";
import {
  claimLtxSlotGuarded,
  ltxInFlight,
  releaseLtxSlot,
  renewLtxSlot,
  type LtxInFlight,
} from "@/lib/comfy/ltx-lock";
import {
  beginDirectHeavyWatch,
  reconcileDirectHeavyWatches,
  resumeAmbiguousDirectHeavyWatch,
} from "@/lib/projects/direct-heavy-watcher";
import {
  abortUnacceptedDirectHeavySubmission,
  acceptDirectHeavySubmission,
  handoffDirectHeavyWatchSlot,
  readDirectHeavyWatches,
} from "@/lib/projects/direct-heavy-registry";
import { isComfyPromptSubmissionAmbiguousError } from "@/lib/comfy/client";
import {
  heavyJobKey,
  readHeavyJobs,
} from "@/lib/projects/heavy-library-registry";
import { cockpitDb } from "@/lib/server/sqlite";
import { inspectComfyQueueSafety } from "@/lib/projects/comfy-queue-safety";

const SHOT_RENDER_BUSY =
  "A shot render is queued or in progress; one GPU render at a time. Try again when it finishes.";
/*
 * These reach BOTH the refusal path (a direct-route claim, where "try again" is
 * the correct advice) and `gpuBusy()`, which only describes. The refusing
 * callers are the ones that can honestly say "try again"; the status caller
 * above no longer uses these at all -- it builds its own sentence.
 */
const TRAINING_BUSY = "A LoRA training run is using the GPU. Try again when it finishes.";
const AUDIO_BUSY = "Stem separation is using the GPU. Try again when it finishes.";
const WORKFLOW_PACKAGE_BUSY =
  "A Workflow Package Run is being admitted, queued, or rendered; one GPU render at a time. Try again when it finishes.";

function queuedOrActiveShotRender(exceptJobId?: string): boolean {
  const sql = exceptJobId
    ? `SELECT id FROM cockpit_jobs
       WHERE kind IN ('render-stage', 'render-chain')
         AND status IN ('admitting', 'queued', 'claimed', 'running') AND id <> ? LIMIT 1`
    : `SELECT id FROM cockpit_jobs
       WHERE kind IN ('render-stage', 'render-chain')
         AND status IN ('admitting', 'queued', 'claimed', 'running') LIMIT 1`;
  return Boolean(
    exceptJobId
      ? cockpitDb().prepare(sql).get(exceptJobId)
      : cockpitDb().prepare(sql).get(),
  );
}

function otherExecutingShotRender(jobId: string): boolean {
  return Boolean(
    cockpitDb()
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE kind IN ('render-stage', 'render-chain')
           AND status IN ('claimed', 'running') AND id <> ? LIMIT 1`,
      )
      .get(jobId),
  );
}

function queuedOrActiveWorkflowPackage(exceptJobId?: string): boolean {
  const sql = exceptJobId
    ? `SELECT id FROM cockpit_jobs
       WHERE kind = 'workflow-package'
         AND status IN ('admitting', 'queued', 'claimed', 'running')
         AND id <> ? LIMIT 1`
    : `SELECT id FROM cockpit_jobs
       WHERE kind = 'workflow-package'
         AND status IN ('admitting', 'queued', 'claimed', 'running')
       LIMIT 1`;
  return Boolean(
    exceptJobId
      ? cockpitDb().prepare(sql).get(exceptJobId)
      : cockpitDb().prepare(sql).get(),
  );
}

function otherBlockingWorkflowPackage(jobId: string): boolean {
  return Boolean(
    cockpitDb()
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE kind = 'workflow-package'
           AND status IN ('admitting', 'claimed', 'running') AND id <> ? LIMIT 1`,
      )
      .get(jobId),
  );
}

/**
 * A LoRA training Run on the ledger (issue #181). Queued counts for the
 * refusing direct routes, which cannot wait; for the worker's own claim only
 * one that is claimed or running blocks (`otherExecutingTraining`), or a
 * render claimed ahead of a queued training Run would wait for a Run that
 * can never be claimed while it waits.
 */
function trainingBusy(): boolean {
  return Boolean(
    cockpitDb()
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE kind = 'training'
           AND status IN ('admitting', 'queued', 'claimed', 'running') LIMIT 1`,
      )
      .get(),
  );
}

function otherExecutingTraining(jobId: string): boolean {
  return Boolean(
    cockpitDb()
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE kind = 'training'
           AND status IN ('claimed', 'running') AND id <> ? LIMIT 1`,
      )
      .get(jobId),
  );
}

function forensicBusy(exceptJobId?: string): boolean {
  return Boolean(cockpitDb().prepare(exceptJobId
    ? "SELECT id FROM cockpit_jobs WHERE kind = 'forensic-analysis' AND status IN ('claimed', 'running') AND id <> ? LIMIT 1"
    : "SELECT id FROM cockpit_jobs WHERE kind = 'forensic-analysis' AND status IN ('queued', 'claimed', 'running') LIMIT 1")
    .get(...(exceptJobId ? [exceptJobId] : [])));
}

const FORENSIC_BUSY = "A forensic analysis owns the shared memory reservation. Wait for its worker to finish or cancel it.";

/**
 * A Riemann Engine task (lib/riemann/execution-server.ts) spends the same unified pool through an owned child process.
 * Same shape as `forensicBusy`, kept as a parallel branch so forensic behaviour is unchanged: direct callers see a
 * queued task too (they cannot wait), while the worker form excludes its own id and counts only claimed/running rows,
 * so a worker never waits behind a queued follower.
 */
function riemannBusy(exceptJobId?: string): boolean {
  return Boolean(cockpitDb().prepare(exceptJobId
    ? "SELECT id FROM cockpit_jobs WHERE kind = 'riemann-task' AND status IN ('claimed', 'running') AND id <> ? LIMIT 1"
    : "SELECT id FROM cockpit_jobs WHERE kind = 'riemann-task' AND status IN ('queued', 'claimed', 'running') LIMIT 1")
    .get(...(exceptJobId ? [exceptJobId] : [])));
}

const RIEMANN_BUSY = "A Riemann Lab task owns the shared memory reservation. Wait for its worker to finish or cancel it.";

function audioSeparationBusy(): boolean {
  return Boolean(
    cockpitDb()
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE kind = 'audio-separation'
           AND status IN ('queued', 'claimed', 'running') LIMIT 1`,
      )
      .get(),
  );
}


function durableDirectRenderBusy(exceptOwnerId?: string): boolean {
  return readDirectHeavyWatches().some(
    (record) => record.ownerId !== exceptOwnerId,
  );
}

function reconcileDurableLibraryClaims(): void {
  const jobs = readHeavyJobs();
  for (const job of Object.values(jobs)) {
    renewLtxSlot(heavyJobKey(job.kind, job.id), Date.now());
  }
  if (Object.keys(jobs).length > 0) {
    // Avoid a static gpu-busy -> watcher -> library-lock -> gpu-busy cycle.
    // Renewal above is synchronous (so admission is safe); watcher reattach can
    // follow asynchronously once this module has finished initializing.
    void import("@/lib/projects/heavy-library-watcher").then(
      ({ reconcileHeavyLibrary }) => reconcileHeavyLibrary(),
      () => undefined,
    );
  }
}

/**
 * Read-only status helper for UI/legacy callers. Admission must use one of the
 * reserving functions below; a predicate followed by work is inherently racy.
 *
 * IT DESCRIBES, IT DOES NOT REFUSE (reworded 2026-08-25).
 *
 * This returned the same sentence `claimLtxSlotGuarded` uses to REFUSE a claim,
 * ending "one guarded task at a time. Try again when it finishes." The System
 * page renders it as a status banner, so a producer whose keyframes were
 * queueing and running perfectly well read an instruction to try again and
 * concluded their renders had failed. Verified against the ledger at the time:
 * three keyframes succeeded and a clip was running while that banner was up.
 *
 * Nothing on the keyframe or animate path refuses on this predicate. Both
 * enqueue a durable job and the worker waits for the slot in a retry loop
 * (`render-job-server.ts`, `workflow-package-job-server.ts`). So the honest
 * sentence says what is happening and what happens next, and never tells the
 * producer to do something.
 */
export function gpuBusy(): string | null {
  reconcileDirectHeavyWatches();
  reconcileDurableLibraryClaims();
  const slot = ltxInFlight(Date.now());
  if (slot) {
    return `${slot.label} is using the workstation. One heavy job runs at a time; anything you start now queues and begins when this finishes.`;
  }
  if (queuedOrActiveWorkflowPackage()) {
    return "A Workflow Package Run is queued or rendering. One heavy job runs at a time; anything you start now queues behind it.";
  }
  if (queuedOrActiveShotRender()) {
    return "A Shot render is queued or rendering. One heavy job runs at a time; anything you start now queues behind it.";
  }
  if (audioSeparationBusy()) {
    return "Stem separation is using the GPU. Anything you start now queues behind it.";
  }
  /*
   * A training Run with no slot yet (queued), or whose runner is between two
   * heartbeats of a Next restart. Worded to describe, like every line here;
   * the refusing callers say TRAINING_BUSY. The Spark's sync guard reads this
   * field (scripts/spark/studio-ensure.sh `gpu_busy`), so a queued training Run
   * holds a deploy as a running one does.
   */
  if (forensicBusy()) return FORENSIC_BUSY;
  if (riemannBusy()) return RIEMANN_BUSY;
  if (trainingBusy()) {
    return "A LoRA training run is queued or training. It holds the GPU for hours; anything you start now queues behind it, and it can be stopped at its next checkpoint.";
  }
  return null;
}

export interface HeavyGpuLease {
  readonly initialOwnerId: string;
  readonly currentOwnerId: string;
  readonly attachedPromptId: string | null;
  /** Transfer the reservation to a queued Comfy prompt. Throws if ownership was lost. */
  handoff(promptId: string, options?: { watchTerminal?: boolean; nowMs?: number }): void;
  /** Persist the acceptance token immediately after `/prompt` returns. */
  accept(promptId: string): void;
  /** Atomically drop a definitely-unaccepted cursor and its slot. */
  abortUnaccepted(): boolean;
  /** Keep a live prep/render from expiring merely because it runs longer than 20 minutes. */
  renew(nowMs?: number): boolean;
  /** Idempotently free this lease if it is still the current owner. */
  release(): void;
}

export interface HeavyGpuLeaseHeartbeat {
  lost(): boolean;
  stop(): void;
}

/** Keep a reserved prep/action alive before a prompt watcher or worker takes over. */
export function startHeavyGpuLeaseHeartbeat(
  lease: HeavyGpuLease,
  intervalMs = 5_000,
): HeavyGpuLeaseHeartbeat {
  let ownershipLost = false;
  const timer = setInterval(() => {
    if (!lease.renew(Date.now())) ownershipLost = true;
  }, intervalMs);
  timer.unref?.();
  return {
    lost: () => ownershipLost,
    stop: () => clearInterval(timer),
  };
}

class SqliteHeavyGpuLease implements HeavyGpuLease {
  readonly initialOwnerId: string;
  readonly label: string;
  private ownerId: string;
  private promptId: string | null = null;
  private shouldWatchTerminal = true;
  private accepted = false;

  constructor(ownerId: string, label: string) {
    this.initialOwnerId = ownerId;
    this.label = label;
    this.ownerId = ownerId;
  }

  get currentOwnerId(): string {
    return this.ownerId;
  }

  get attachedPromptId(): string | null {
    return this.promptId;
  }

  handoff(
    promptId: string,
    options: { watchTerminal?: boolean; nowMs?: number } = {},
  ): void {
    if (!promptId) throw new Error("Cannot hand off the GPU lease without a prompt id.");
    const previousOwnerId = this.ownerId;
    // The deterministic recovery cursor and shared mutex move in ONE SQLite
    // commit. A crash can see the old owner or the new owner, never a split
    // pair. `submitting` absence is deliberately nonterminal: ComfyUI does not
    // deduplicate caller ids, so retrying an uncertain POST can execute twice.
    if (!handoffDirectHeavyWatchSlot({
      fromOwnerId: previousOwnerId,
      toOwnerId: promptId,
      promptId,
      label: this.label,
      nowMs: options.nowMs ?? Date.now(),
      lifecycle: options.watchTerminal === false ? "external" : "prompt",
    })) {
      throw new Error("GPU lease ownership was lost before the Comfy prompt was attached.");
    }
    this.ownerId = promptId;
    this.promptId = promptId;
    this.shouldWatchTerminal = options.watchTerminal !== false;
    this.accepted = options.watchTerminal === false;
  }

  accept(promptId: string): void {
    if (!this.promptId || this.ownerId !== promptId || this.promptId !== promptId) {
      throw new Error("Cannot accept a prompt that does not own this GPU lease.");
    }
    if (!acceptDirectHeavySubmission(this.ownerId)) {
      throw new Error("The direct prompt acceptance cursor was lost.");
    }
    this.accepted = true;
  }

  abortUnaccepted(): boolean {
    if (this.accepted || !this.promptId) return false;
    return abortUnacceptedDirectHeavySubmission(this.ownerId);
  }

  submissionAccepted(): boolean {
    return this.accepted;
  }

  renew(nowMs = Date.now()): boolean {
    return renewLtxSlot(this.ownerId, nowMs);
  }

  release(): void {
    releaseLtxSlot(this.ownerId);
  }

  terminalWatchInput(): { ownerId: string; promptId: string; label: string } {
    return {
      ownerId: this.ownerId,
      promptId: this.promptId!,
      label: this.label,
    };
  }

  watchesTerminal(): boolean {
    return this.shouldWatchTerminal;
  }
}

export interface DirectHeavyGpuOptions {
  ownerId?: string;
  nowMs?: number;
  /** Resume the exact same durable pre-prompt owner after a process restart. */
  renewExistingOwner?: boolean;
  /** Best-effort rollback when persistence fails after Comfy accepted a prompt. */
  cancelAttachedPrompt?: (promptId: string) => Promise<unknown>;
  /** Test seam; production defaults to the durable server-owned watcher. */
  startAttachedPromptWatch?: (input: {
    ownerId: string;
    promptId: string;
    label: string;
  }) => void;
  /** Test seam; production resumes without upgrading `submitting`. */
  startAmbiguousPromptWatch?: (input: {
    ownerId: string;
    promptId: string;
    label: string;
  }) => void;
  /** Test seam; production strictly reads ComfyUI's raw queue. */
  inspectQueueSafety?: typeof inspectComfyQueueSafety;
}

export type HeavyGpuAdmission<T> =
  | { admitted: true; value: T }
  | { admitted: false; reason: string };

export type DirectHeavyGpuReservation =
  | { admitted: true; lease: HeavyGpuLease }
  | { admitted: false; reason: string };

/** Atomically reserve direct-route work against the slot, queued jobs, and training. */
export function reserveDirectHeavyGpu(
  ownerId: string,
  label: string,
  nowMs = Date.now(),
  renewExistingOwner = false,
): DirectHeavyGpuReservation {
  reconcileDirectHeavyWatches();
  reconcileDurableLibraryClaims();
  const claim = claimLtxSlotGuarded(
    ownerId,
    label,
    nowMs,
    () => {
      if (durableDirectRenderBusy(ownerId)) {
        return "A durable direct render is awaiting terminal recovery. Wait for reconciliation before starting another heavy job.";
      }
      if (queuedOrActiveWorkflowPackage()) return WORKFLOW_PACKAGE_BUSY;
      if (queuedOrActiveShotRender()) return SHOT_RENDER_BUSY;
      if (audioSeparationBusy()) return AUDIO_BUSY;
      if (trainingBusy()) return TRAINING_BUSY;
      if (forensicBusy()) return FORENSIC_BUSY;
      if (riemannBusy()) return RIEMANN_BUSY;
      return null;
    },
    renewExistingOwner,
    (holder) => abandonedIdlePolicyReturn(holder, nowMs),
  );
  if (!claim.claimed) return { admitted: false, reason: claim.reason };
  return { admitted: true, lease: new SqliteHeavyGpuLease(ownerId, label) };
}

/**
 * Atomically reserve the shared heavy-GPU lane before direct-route prep, hold
 * it through queue + persistence, and release it on every pre-queue failure.
 * A successful callback that hands off to a prompt intentionally leaves the
 * lease owned by that prompt until its render settlement path releases it.
 */
export async function withDirectHeavyGpu<T>(
  label: string,
  action: (lease: HeavyGpuLease) => Promise<T>,
  options: DirectHeavyGpuOptions = {},
): Promise<HeavyGpuAdmission<T>> {
  const ownerId = options.ownerId ?? `direct:${randomUUID()}`;
  const reservation = reserveDirectHeavyGpu(
    ownerId,
    label,
    options.nowMs ?? Date.now(),
    options.renewExistingOwner === true,
  );
  if (!reservation.admitted) return reservation;

  const lease = reservation.lease as SqliteHeavyGpuLease;
  const startWatch = options.startAttachedPromptWatch ?? beginDirectHeavyWatch;
  const resumeAmbiguousWatch =
    options.startAmbiguousPromptWatch ?? resumeAmbiguousDirectHeavyWatch;
  const heartbeat = startHeavyGpuLeaseHeartbeat(lease);
  try {
    // SQLite cannot see a workflow queued by hand in ComfyUI. Verify the raw
    // queue only AFTER our atomic cockpit claim and before any action can free.
    const queueSafety = await (options.inspectQueueSafety ?? inspectComfyQueueSafety)();
    if (!queueSafety.safe) {
      lease.release();
      return { admitted: false, reason: queueSafety.reason };
    }
    const value = await action(lease);
    if (heartbeat.lost()) {
      throw new Error("The shared GPU reservation was lost while preparing the render.");
    }
    if (!lease.attachedPromptId) {
      lease.release();
    } else if (lease.watchesTerminal()) {
      startWatch(lease.terminalWatchInput());
    }
    return { admitted: true, value };
  } catch (error) {
    const promptId = lease.attachedPromptId;
    const accepted = lease.submissionAccepted();
    const ambiguous = isComfyPromptSubmissionAmbiguousError(error);
    if (promptId && (accepted || ambiguous) && options.cancelAttachedPrompt) {
      try {
        await options.cancelAttachedPrompt(promptId);
      } catch (cancelError) {
        console.error(`[gpu-admission] failed to cancel orphaned prompt ${promptId}:`, cancelError);
      }
    }
    if (promptId && accepted && lease.watchesTerminal()) {
      startWatch(lease.terminalWatchInput());
    } else if (promptId && accepted) {
      // An external orchestrator already owns a durable cursor. Do not replace
      // it with an ordinary prompt watcher if installing its process-local
      // loop throws; restart reconciliation will recover that external record.
      reconcileDirectHeavyWatches();
    } else if (promptId && ambiguous) {
      // Cancellation is only a request, never proof that Comfy stopped. Keep
      // ownership and observe queue/history to terminal before cleanup/release.
      // Do NOT call beginDirectHeavyWatch here: an exception may be a lost POST
      // response, and upgrading `submitting` to `accepted` would let absence
      // release a request that ComfyUI can still accept later.
      resumeAmbiguousWatch(lease.terminalWatchInput());
    } else if (promptId) {
      // JSON serialization and explicit non-2xx workflow rejection are known
      // not to have been accepted. Remove cursor+mutex atomically; if that CAS
      // fails, retain the hold rather than risk freeing a successor.
      lease.abortUnaccepted();
    } else {
      lease.release();
    }
    throw error;
  } finally {
    heartbeat.stop();
  }
}

export type WorkerHeavyGpuReservation =
  | { admitted: true; lease: HeavyGpuLease }
  | { admitted: false; reason: string };

/** The durable GPU worker's name in `cockpit_worker_instances`; the idle return runs in its loop. */
export const GPU_WORKER_NAME = "gpu";

/**
 * How long the idle return's slot may go without a heartbeat before it counts
 * as abandoned: twelve missed 5 s beats (`settleIdleComfyMemoryPolicy`).
 */
export const IDLE_POLICY_RETURN_SILENCE_MS = 60_000;

/** `comfy-policy:idle:<gpu worker generation>:<owner>`, as `settleIdleComfyMemoryPolicy` names its slot. */
const IDLE_POLICY_RETURN_OWNER = /^comfy-policy:idle:(\d+):/;

/*
 * THE IDLE RETURN'S SLOT IS RECLAIMED ONCE ITS PROCESS IS GONE (2026-09-26).
 * Returning ComfyUI to studio while the worker is idle holds the heavy slot
 * with NO ledger row behind it, so when Next died mid-switch (a restart, a
 * crash, an OOM kill) nothing could take the slot over: every GPU Run and the
 * next idle return waited out ltx-lock's twenty-minute STALE_MS. A holder is
 * abandoned, and replaced inside the claim's own BEGIN IMMEDIATE, only when
 * BOTH are true: its heartbeat has been silent for a minute (a live switch
 * renews every 5 s, so one in progress is never taken over, even in a
 * superseded module copy that is still running it) and the GPU worker's
 * generation has moved past the one that took it (a process restart or a
 * reload booted a new worker; the old one's own fence then stops it).
 */
function abandonedIdlePolicyReturn(holder: LtxInFlight, nowMs: number): boolean {
  const match = IDLE_POLICY_RETURN_OWNER.exec(typeof holder.promptId === "string" ? holder.promptId : "");
  if (!match) return false;
  const lastSeenAt = holder.heartbeatAt ?? holder.startedAt;
  if (!Number.isFinite(lastSeenAt) || nowMs - lastSeenAt <= IDLE_POLICY_RETURN_SILENCE_MS) return false;
  const row = cockpitDb()
    .prepare("SELECT generation FROM cockpit_worker_instances WHERE name = ?")
    .get(GPU_WORKER_NAME) as { generation?: number } | undefined;
  return typeof row?.generation === "number" && row.generation !== Number(match[1]);
}

function anyActiveGpuClassRow(): boolean {
  return Boolean(
    cockpitDb()
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE job_class = 'gpu'
           AND status IN ('admitting', 'queued', 'claimed', 'running') LIMIT 1`,
      )
      .get(),
  );
}

/**
 * Reserve the heavy slot for GPU MAINTENANCE that belongs to no Run: today,
 * returning the Spark's ComfyUI from d0 to studio while the worker is idle
 * (`settleIdleComfyMemoryPolicy`). The worker's own guard, plus "no GPU-class
 * row is admitting, queued, claimed or running", inside the same BEGIN
 * IMMEDIATE as the claim, so "the ledger is idle" and "the slot is ours" are
 * one fact: a Run enqueued a moment later waits for the slot like any other.
 */
export function reserveHeavyGpuForMaintenance(
  ownerId: string,
  label: string,
  nowMs = Date.now(),
): WorkerHeavyGpuReservation {
  reconcileDirectHeavyWatches();
  reconcileDurableLibraryClaims();
  const claim = claimLtxSlotGuarded(
    ownerId,
    label,
    nowMs,
    () => {
      if (durableDirectRenderBusy(ownerId)) {
        return "A durable direct render is awaiting terminal recovery. Wait for reconciliation before starting another heavy job.";
      }
      if (otherBlockingWorkflowPackage(ownerId)) return WORKFLOW_PACKAGE_BUSY;
      if (otherExecutingShotRender(ownerId)) return SHOT_RENDER_BUSY;
      if (audioSeparationBusy()) return AUDIO_BUSY;
      if (trainingBusy()) return TRAINING_BUSY;
      if (forensicBusy()) return FORENSIC_BUSY;
      if (riemannBusy()) return RIEMANN_BUSY;
      if (anyActiveGpuClassRow()) return "GPU work is admitting, queued or running; maintenance waits for an idle ledger.";
      return null;
    },
    false,
    (holder) => abandonedIdlePolicyReturn(holder, nowMs),
  );
  if (!claim.claimed) return { admitted: false, reason: claim.reason };
  return { admitted: true, lease: new SqliteHeavyGpuLease(ownerId, label) };
}

/**
 * Reserve the same lane for a durable render worker. Queued jobs behind this
 * one do not block it; another claimed/running job does. The worker keeps the
 * job id as owner for its whole prepare -> render -> cleanup -> terminal span.
 */
export function reserveHeavyGpuForWorker(
  jobId: string,
  label: string,
  nowMs = Date.now(),
  /** Exact process incarnation; prevents an old generation renewing a successor. */
  slotOwnerId = jobId,
  workerFence?: { workerName: string; owner: string; generation: number },
): WorkerHeavyGpuReservation {
  reconcileDirectHeavyWatches();
  reconcileDurableLibraryClaims();
  const claim = claimLtxSlotGuarded(
    slotOwnerId,
    label,
    nowMs,
    () => {
      if (durableDirectRenderBusy(slotOwnerId)) {
        return "A durable direct render is awaiting terminal recovery. Wait for reconciliation before starting another heavy job.";
      }
      if (otherBlockingWorkflowPackage(jobId)) return WORKFLOW_PACKAGE_BUSY;
      if (otherExecutingShotRender(jobId)) return SHOT_RENDER_BUSY;
      if (audioSeparationBusy()) return AUDIO_BUSY;
      if (otherExecutingTraining(jobId)) return TRAINING_BUSY;
      if (forensicBusy(jobId)) return FORENSIC_BUSY;
      if (riemannBusy(jobId)) return RIEMANN_BUSY;
      return null;
    },
    true,
    (holder) => {
      if (abandonedIdlePolicyReturn(holder, nowMs)) return true;
      if (!workerFence || !holder.promptId.startsWith(`worker:${jobId}:`)) return false;
      return Boolean(
        cockpitDb()
          .prepare(
            `SELECT 1 AS owned FROM cockpit_jobs
             WHERE id = ? AND status IN ('claimed', 'running')
               AND lease_owner = ? AND worker_generation = ?
               AND EXISTS (
                 SELECT 1 FROM cockpit_worker_instances
                 WHERE name = ? AND generation = ?
               )`,
          )
          .get(
            jobId,
            workerFence.owner,
            workerFence.generation,
            workerFence.workerName,
            workerFence.generation,
          ),
      );
    },
  );
  if (!claim.claimed) return { admitted: false, reason: claim.reason };
  return { admitted: true, lease: new SqliteHeavyGpuLease(slotOwnerId, label) };
}
