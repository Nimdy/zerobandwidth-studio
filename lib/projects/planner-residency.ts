import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { cockpitDb } from "@/lib/server/sqlite";
import { emitTrace } from "@/lib/trace/runtime";
import { logActivity } from "@/lib/projects/activity";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { controlService, serviceHealthy, serviceHealthyOrLoading, SERVICES } from "@/lib/system/services";
import { latestGpuWorkUpdateAt, listActiveGpuJobs, WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID, type JobRecord } from "@/lib/projects/gpu-job-store";
import { listActivePlanningJobs } from "@/lib/projects/planning/job-store";
import { comfyPolicyReturnPending, readComfyPolicySwitches } from "@/lib/lab/comfy-runtime-policy-server";
import type { PlanningJob } from "@/lib/projects/planning/staleness";
import { listActiveLabLadders } from "@/lib/lab/lab-ladder-store";
import { labChainHasGpuWorkAhead, listRunningLabChains } from "@/lib/lab/lab-chain-store";
import { comfyVramFree, queueCounts } from "@/lib/comfy/client";
import {
  claimPlannerRestoreLock, clearPlannerRestoreObligation, currentProcessIdentity, mayRestore, plannerRestoreLockHolder, processIdentityAlive,
  readPlannerRestoreObligation, sparkCodingMode, writePlannerRestoreObligation, type ProcessIdentity,
} from "@/lib/projects/planner-restore-obligation";
import { SWITCH_FAILURE_HOLD_MS, comfyEmptySince, plannerStartMinAvailableGiB } from "@/lib/lab/comfy-runtime-policy";
import { compactionDelta, gibWords, hostMemoryWords, readPlannerHostMemory, type PlannerHostMemory } from "@/lib/projects/planner-host-memory";
import { holdPlannerForStop } from "@/lib/brain/planner-yield";
/* Types only: model-residency imports this module, so a value import would close a cycle. */
import type { ComfyIdleRestartOutcome } from "@/lib/projects/model-residency";

/**
 * THE PLANNER BRAIN'S RESIDENCY, ENFORCED (owner decision D6, 2026-09-24;
 * enforced since 2026-09-25).
 *
 * D6 says the Director's planner (Qwen3.6-35B-A3B on :8092, about 21 GB of the
 * Spark's unified memory) is resident through the board gate and released for
 * stills and clips, which need no brain. Until 2026-09-25 nothing enforced it:
 * starting and stopping it was the owner's step, and the residency guardian
 * did not know the planner existed. On that date it was left running while
 * clips rendered, and ComfyUI was OOM-killed two minutes into the first 22B
 * LTX two-stage clip. A clip peaks at about 85 GB of 121 with the planner
 * stopped and past 106 GB with it running. The guardian's host-RAM floor
 * could not catch it: it is read BEFORE the load, when MemAvailable still
 * looks healthy, and the load's peak is far larger than the floor.
 *
 * So the guardian now owns the planner the way it owns ComfyUI's models:
 *
 *   1. A STILL OR A CLIP RELEASES IT. Before the model load (`prepareEngine`,
 *      `prepareHeavyLibraryEngine`), a planning pass that is writing right now
 *      is WAITED FOR, never cut off; then the planner is stopped through its
 *      own control script and confirmed down. A pass that outlasts the bound
 *      makes the guardian REFUSE the render: nothing is stopped and nothing is
 *      loaded beside a running planner.
 *   2. A PLANNING PASS STARTS IT ONLY WHEN THE GPU IS IDLE. The runner claims
 *      no new pass while a still or a clip is running or queued, and a pass
 *      about to call a planner that is down starts it only when nothing at all
 *      is on the GPU ledger. Otherwise the pass goes back to the queue,
 *      unattempted, and waits.
 *   3. EVERY OTHER START OBEYS THE SAME LEDGER RULE (`plannerStartRefusal`).
 *      The release in 1 runs before the NEXT load; it cannot reach a clip
 *      that is already rendering, whose peak the planner's 21 GB would land
 *      on. So the System page's Start and Restart are refused while anything
 *      is on the GPU ledger, and `planner-server.sh --start` run by hand asks
 *      GET /api/system for the same answer (review, 2026-09-25).
 *   4. AN EMPTY LEDGER IS NOT AN EMPTY POOL (2026-11-20). Twelve seconds after
 *      a Lab LTX Run the resident ComfyUI still held 48 GB, and a pass's start
 *      died in ggml_cuda_init; the pass failed "not running" and nothing
 *      recovered it. Every Cockpit start (a pass's and the System page's) now
 *      goes through the guardian (`startPlannerThroughGuardian`): it waits for
 *      the pool to settle, empties ComfyUI in place inside the heavy slot when
 *      the pool stays short or the start dies, starts once more there, and
 *      otherwise HOLDS the pass with the reason. Never a side path: the
 *      restart is the idle restart's, budgeted and journaled with the others.
 *      In the guard's ACTIVE mode (`PLANNER_GUARD_MODE`, the default since
 *      its activation on 2026-11-24) ComfyUI is restarted only when it may hold
 *      something (`comfyEmptySince`), and a held start holds the System
 *      page, a pass and the script by hand alike.
 *   5. AN AVAILABLE POOL IS NOT A FREE ONE (2026-11-24). Both launches of a
 *      start died at `cudaSetDevice`; four minutes later 113.1 GiB was
 *      available, 11.4 GiB free and 89.0 GiB in the page cache (/proc/meminfo
 *      read 2026-11-24 00:02 UTC). Before each launch the guarded start now
 *      READS what the kernel has (`memoryAtLaunch`: MemFree, the largest
 *      free blocks, the page cache charged to app.slice and outside it), and a held
 *      start reports it. It reclaims nothing: the live cells of 2026-11-24
 *      started with less free memory than 23:58 and no reclaim.
 *
 * RESIDENCY IS THE PROCESS, NOT /health. llama-server answers /health with
 * 503 while its model maps, which reads as down, and that is exactly when the
 * planner is taking its 21 GB. A planner whose llama-server process is
 * alive, or whose /health answers OK or 503, is stopped before a load like a
 * planner that is up, and is released only once the process is gone.
 *
 * Sketches, proofs and library views do not release it: D6 keeps the planner
 * resident through the board, and the board is drawn by those. Spark only:
 * the planner is not a service on any other host, and there every function
 * here does nothing.
 *
 * One claim loop still: nothing here claims GPU work. The render waits inside
 * the lease its worker already holds, and the runner waits outside the ledger
 * it only reads. The one reservation is the guarded start's ComfyUI restart,
 * which takes the heavy slot through the idle restart's own maintenance
 * reservation (`restartComfyInPlaceWhenIdle`) and lets it go when the planner
 * is up or held.
 */

const PLANNER_SERVICE_ID = "planner";

/** A running pass whose heartbeat is older than this has lost its runner; the runner re-queues it (expiry 60 s). */
const LIVE_PASS_HEARTBEAT_MS = 90_000;
/** How long a still or a clip waits for a pass in flight before the guardian refuses it. */
const PASS_WAIT_MS = Number(process.env.COCKPIT_PLANNER_RELEASE_WAIT_MS ?? 30 * 60_000);

export const PLANNER_HOLD_FOR_RENDERS =
  "Waiting for renders to finish: the planner is released while stills and clips render (D6).";
export const PLANNER_HOLD_FOR_GPU =
  "Waiting for the GPU to go idle: the planner brain is started only when no render is running or queued.";
/**
 * THE GUARD'S MODE: THE STAGING BOUNDARY (owner, 2026-11-24: "GO, subject to
 * validation"; merging must not activate the change). Shipped as shadow,
 * then activated on 2026-11-24 after the live cells of that evening.
 *
 *   shadow  The revert. A start runs EXACTLY as main 9d1f359a runs it: a
 *           failed or short start restarts ComfyUI in place and launches once
 *           more in its slot, only a pass's start is held, and the System
 *           page's Start is never held. On every start the guardian also reads
 *           the host and computes what `active` would have done, and records
 *           both in a `planner.shadow` trace. Nothing it records changes what it
 *           does (`startShadow`, `startFromSystemPageShadow`).
 *   active  The default. A ComfyUI that has run nothing since its last
 *           verified restart is not restarted and the start gets one more
 *           launch without it; a held start holds every door (the System
 *           page, a pass, the script by hand); a held start's words carry
 *           the readings; and "Check again now" may allow one early attempt
 *           (`checkHeldPlannerStart`).
 *
 * Activation set this one line to "active" (reviewed, 2026-11-24).
 * The revert is the same line set back to "shadow" and a Next deploy, or the
 * slot rollback. No env var, settings file or route changes it; tests pass
 * `mode` in their overrides.
 */
export type PlannerGuardMode = "shadow" | "active";
export const PLANNER_GUARD_MODE: PlannerGuardMode = "active";

export const PLANNER_HOLD_FOR_COMFY_POLICY =
  "Waiting for ComfyUI to return to studio: it was switched to d0 for a BF16 render, and the planner's 21 GB starts only once it has.";

export interface PlannerResidencyDependencies {
  /** The planner is a service on this host: the Spark profile, with the planner registered. */
  configured(): boolean;
  /** Ready to serve a pass: /health answers OK. */
  plannerUp(): Promise<boolean>;
  /**
   * Holding or taking memory: its process is alive, or /health answers OK or
   * 503 (still mapping its model). What the release stops and confirms gone.
   */
  plannerResident(): Promise<boolean>;
  stopPlanner(): Promise<{ ok: boolean; output: string }>;
  startPlanner(): Promise<{ ok: boolean; output: string }>;
  /** Planning passes being written right now (running, heartbeat fresh). */
  livePlanningPasses(): readonly PlanningJob[];
  /**
   * Every planning pass queued or running, whatever its heartbeat: the passes that need the planner now or next.
   * Read only by a Director turn's question (`plannerTurnAvailability`).
   */
  activePlanningPasses(): readonly PlanningJob[];
  /** Every non-terminal row of the GPU ledger. */
  activeLedgerJobs(): readonly JobRecord[];
  /**
   * R&D Lab drivers that render one Run at a time and hold NO ledger row
   * between two of them: a running ladder, and a running Upscale or
   * Video → Video chain with windows still ahead. Counted like a render batch.
   */
  activeLabDrivers(): readonly string[];
  /**
   * ComfyUI is under a d0 the Cockpit set for a BF16 Run and not yet returned
   * to studio (DGX Spark). The GPU worker returns it; the planner waits.
   */
  comfyReturnPending(): Promise<boolean>;
  /**
   * The pool a start would map into, in GiB, read the way the render
   * guardian reads its headroom (`comfyVramFree`: MemAvailable on the Spark).
   * Null when unreadable.
   */
  readPoolGiB(): Promise<number | null>;
  /**
   * What a launch draws from (DGX Spark, 2026-11-24): MemFree, the page
   * cache, the buddy allocator's free blocks, and the page cache charged to
   * the studio's own delegated cgroup (`readPlannerHostMemory`). Read for the
   * facts only, never acted on; null when unreadable.
   */
  readHostMemory(): Promise<PlannerHostMemory | null>;
  /**
   * Since when ComfyUI has held nothing a restart could free, from the switch
   * journal and the GPU ledger (`comfyEmptySince`); null when not known, and
   * then a failed start restarts ComfyUI as before.
   */
  comfyEmptySince(): Promise<{ readonly since: string; readonly stopped: boolean } | null>;
  /** The guard's mode (`PLANNER_GUARD_MODE`); tests pass their own. */
  readonly mode: PlannerGuardMode;
  /**
   * The restore obligation's owners (2026-12-01, `planner-restore-obligation.ts`): this process, and whether a process a
   * record names is still running. Tests pass their own.
   */
  me(): ProcessIdentity;
  processAlive(identity: ProcessIdentity): boolean;
  /** ComfyUI is running or holding a prompt: a render, possibly from another Studio process on this machine. */
  comfyBusy(): Promise<boolean>;
  /** The Spark is in CODING mode (`scripts/spark/mode.sh`): nothing of the Studio's starts automatically. */
  codingMode(): boolean;
  /**
   * Restart ComfyUI empty, in place, under the idle restart's conditions
   * inside the heavy slot (`restartComfyInPlaceForPlanner`: the shared
   * `restartComfyInPlaceWhenIdle`, reason `planner-start`), and run `inside`
   * before the slot is let go.
   */
  restartComfyEmpty(purpose: string, inside: () => Promise<PlannerStartAttempt>): Promise<ComfyIdleRestartOutcome<PlannerStartAttempt>>;
  now(): number;
  sleep(ms: number): Promise<void>;
  readonly passWaitMs: number;
  readonly pollMs: number;
  readonly stopConfirmMs: number;
  /** How long a start waits for the pool to settle after a job before ComfyUI is emptied for it. */
  readonly settleWaitMs: number;
  /** How long a start waits for the pool after ComfyUI's restart. */
  readonly restartWaitMs: number;
  /** How often the pool is read while a start waits. */
  readonly poolPollMs: number;
  /** How long a pass held for the planner's start waits before the runner tries again. */
  readonly startRetryMs: number;
}

/**
 * A llama-server serving this port is alive, whatever its /health says. Read
 * from argv exactly: argv[0] is `llama-server` and `--port <port>` is among
 * its arguments. A shell whose command line merely MENTIONS the name never
 * matches, which a `pgrep -f` pattern would (AGENTS.md). Zombies have no
 * argv. False where /proc cannot be read: then /health is all there is.
 */
export async function llamaServerAliveOnPort(port: number, procRoot = "/proc"): Promise<boolean> {
  let entries: string[];
  try {
    entries = await fs.readdir(procRoot);
  } catch {
    return false;
  }
  const wanted = String(port);
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    let raw: string;
    try {
      raw = await fs.readFile(path.join(procRoot, entry, "cmdline"), "utf8");
    } catch {
      continue;
    }
    const argv = raw.split("\0");
    if (path.basename(argv[0] ?? "") !== "llama-server") continue;
    for (let index = 1; index < argv.length; index += 1) {
      if ((argv[index] === "--port" && argv[index + 1] === wanted) || argv[index] === `--port=${wanted}`) return true;
    }
  }
  return false;
}

/** The release's default residency test: /health answers OK or 503, or its llama-server process is alive. */
export async function plannerResident(procRoot = "/proc"): Promise<boolean> {
  if (await serviceHealthyOrLoading(PLANNER_SERVICE_ID)) return true;
  const port = SERVICES.find((service) => service.id === PLANNER_SERVICE_ID)?.port;
  return typeof port === "number" && llamaServerAliveOnPort(port, procRoot);
}

/**
 * Passed to `planner-server.sh --start` by the Cockpit's own starts, which
 * have just applied `plannerStartRefusal` in process. Without it, the script
 * run by hand asks GET /api/system for the same answer before it starts.
 */
export const PLANNER_START_CHECKED_ENV = { PLANNER_GUARDIAN_CHECKED: "1" } as const;

function activeLabDrivers(): string[] {
  return [
    ...listActiveLabLadders().map((ladder) => `lab ladder ${ladder.ladderId}`),
    ...listRunningLabChains().filter(labChainHasGpuWorkAhead).map((chain) => `lab chain ${chain.chainId}`),
  ];
}

function livePlanningPasses(): PlanningJob[] {
  const freshAfter = Date.now() - LIVE_PASS_HEARTBEAT_MS;
  return listActivePlanningJobs().filter((job) =>
    job.status === "running"
    && job.heartbeatAt !== null
    && Date.parse(job.heartbeatAt) >= freshAfter);
}

const DEFAULTS: PlannerResidencyDependencies = {
  configured: () =>
    currentRuntimePolicy().id === "dgx-spark"
    && SERVICES.some((service) => service.id === PLANNER_SERVICE_ID),
  plannerUp: () => serviceHealthy(PLANNER_SERVICE_ID),
  plannerResident: () => plannerResident(),
  stopPlanner: () => controlService(PLANNER_SERVICE_ID, "stop"),
  startPlanner: () => controlService(PLANNER_SERVICE_ID, "start", { env: PLANNER_START_CHECKED_ENV }),
  livePlanningPasses,
  activePlanningPasses: listActivePlanningJobs,
  activeLedgerJobs: listActiveGpuJobs,
  activeLabDrivers,
  comfyReturnPending: () => comfyPolicyReturnPending(),
  readPoolGiB: async () => {
    const bytes = await comfyVramFree();
    return bytes === null ? null : bytes / 1024 ** 3;
  },
  readHostMemory: () => readPlannerHostMemory(),
  comfyEmptySince: async () => comfyEmptySince(readComfyPolicySwitches(), latestGpuWorkUpdateAt()),
  mode: PLANNER_GUARD_MODE,
  me: currentProcessIdentity,
  processAlive: processIdentityAlive,
  /* An unreachable ComfyUI renders nothing. */
  comfyBusy: async () => { try { const q = await queueCounts(); return q.running + q.pending > 0; } catch { return false; } },
  codingMode: sparkCodingMode,
  /* Dynamic: model-residency imports this module, so a static import would close a cycle. */
  restartComfyEmpty: async (purpose, inside) => (await import("@/lib/projects/model-residency")).restartComfyInPlaceForPlanner(purpose, inside),
  now: () => Date.now(),
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  passWaitMs: PASS_WAIT_MS,
  pollMs: 5_000,
  stopConfirmMs: 30_000,
  settleWaitMs: 60_000,
  restartWaitMs: 60_000,
  poolPollMs: 2_000,
  startRetryMs: 2 * 60_000,
};

/*
 * A TEST SEAM for the callers that take no overrides (the System page's
 * route). Nothing in the product calls it; null restores the defaults.
 */
let testOverrides: Partial<PlannerResidencyDependencies> = {};
export function setPlannerResidencyForTests(overrides: Partial<PlannerResidencyDependencies> | null): void {
  testOverrides = overrides ?? {};
}

function dependencies(overrides: Partial<PlannerResidencyDependencies>): PlannerResidencyDependencies {
  return { ...DEFAULTS, ...testOverrides, ...overrides };
}

/* ------------------------------------------------------------ the ledger */

/**
 * A still or a clip: the renders D6 releases the planner for. A render batch
 * is a CPU row that drives them and is counted too, because between two of its
 * shots the ledger can hold no GPU row at all while the batch is plainly
 * rendering. The resource types are `PROJECT_KEYFRAME_RESOURCE_TYPE`,
 * `SHOT_CLIP_EFFECT_RESOURCE_TYPE` and `LAB_RUN_RESOURCE_TYPE`, spelled out to
 * keep their contract modules off this import path; the test pins them
 * against the constants.
 *
 * A Lab Run is one (2026-09-26): the worker releases the planner for every
 * Lab Run as a still or a clip, so a queued Lab still must also HOLD the
 * runner, or a pass is claimed while the still waits and the still can wait
 * out PASS_WAIT_MS behind a chain of passes and be refused.
 */
export function isStillOrClipRender(job: Pick<JobRecord, "kind" | "resourceType" | "payload">): boolean {
  if (job.kind === "render-stage" || job.kind === "render-chain" || job.kind === "render-batch") return true;
  if (job.kind !== "workflow-package") return false;
  if (job.resourceType === "project-keyframe" || job.resourceType === "ltx-clip-candidate" || job.resourceType === "lab-run") return true;
  return job.payload.engine === "ltx";
}

/** Anything on the card or waiting for it: every GPU-class row, and the batches that drive stills and clips. */
function isGpuWork(job: JobRecord): boolean {
  return job.jobClass === "gpu" || isStillOrClipRender(job);
}

/**
 * THE ONE START RULE. The planner maps 21 GB when it starts, so it starts
 * only with nothing on the GPU ledger: "renders" when a still or a clip is
 * running or queued (the guardian is releasing the planner for them), "gpu"
 * for any other GPU work. Every start asks this: a pass's, the System page's
 * and the script's by hand.
 *
 * "comfy-policy" (2026-09-26): the ledger is otherwise empty, but ComfyUI is
 * still under a d0 the Cockpit set for a BF16 Run. The GPU worker returns it
 * to studio when it goes idle; the planner's 21 GB waits for that, and never
 * restarts ComfyUI itself.
 */
type PlannerStartBlock = "renders" | "gpu" | "comfy-policy";

/** A running Lab ladder or chain counts as renders, like a render batch between two shots. */
function plannerStartBlock(
  jobs: readonly JobRecord[],
  labDrivers: readonly string[] = [],
  comfyReturnPending = false,
): PlannerStartBlock | null {
  if (jobs.some(isStillOrClipRender) || labDrivers.length > 0) return "renders";
  if (jobs.some(isGpuWork)) return "gpu";
  if (comfyReturnPending) return "comfy-policy";
  return null;
}

/** The block, asking ComfyUI only when the ledger alone would allow the start. */
async function plannerStartBlockNow(deps: PlannerResidencyDependencies): Promise<PlannerStartBlock | null> {
  const block = plannerStartBlock(deps.activeLedgerJobs(), deps.activeLabDrivers());
  if (block !== null) return block;
  return plannerStartBlock([], [], await deps.comfyReturnPending());
}

function holdFor(block: PlannerStartBlock): string {
  if (block === "renders") return PLANNER_HOLD_FOR_RENDERS;
  if (block === "comfy-policy") return PLANNER_HOLD_FOR_COMFY_POLICY;
  return PLANNER_HOLD_FOR_GPU;
}

/* ------------------------------------------------------------ the notes */

/*
 * What the queue shows while something waits on the planner. One key each,
 * because a render can wait for a pass while the runner holds the next one.
 * Durable in cockpit_kv, like the VRAM hold, so every Next instance reads the
 * same answer.
 */
const RENDER_WAIT_KEY = "planner-residency.render-wait";
const PASS_HOLD_KEY = "planner-residency.pass-hold";

export interface PlannerResidencyNote {
  readonly message: string;
  readonly since: string;
  /** The render waiting, when the caller named it. */
  readonly runId?: string | null;
}

function readNote(key: string): PlannerResidencyNote | null {
  try {
    const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(key) as { value?: string } | undefined;
    if (!row?.value) return null;
    const value = JSON.parse(row.value) as Record<string, unknown>;
    if (typeof value.message !== "string" || typeof value.since !== "string") return null;
    return {
      message: value.message,
      since: value.since,
      ...(typeof value.runId === "string" ? { runId: value.runId } : {}),
    };
  } catch {
    return null;
  }
}

function writeNote(key: string, note: PlannerResidencyNote | null): void {
  const db = cockpitDb();
  if (note === null) {
    db.prepare("DELETE FROM cockpit_kv WHERE key = ?").run(key);
    return;
  }
  db.prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(note), note.since);
}

/*
 * THE PLANNER'S START, HELD (2026-11-20). Set when the guardian could not get
 * the planner up (the pool stayed short, or the start died, and ComfyUI could
 * not be emptied, held nothing to empty, or emptying it did not help), with the
 * time a start may be tried again. Written for a pass's start and, since
 * 2026-11-24, for the System page's: the page's Start answers with it too. The runner claims no pass until then, so a held pass
 * is never re-claimed straight into the same start; every try after it goes
 * through the same guarded start, and every ComfyUI restart it asks for is
 * budgeted with the others. Cleared when the planner comes up.
 */
const START_HOLD_KEY = "planner-residency.start-hold";

/**
 * What the host and ComfyUI were at a held start's last launch (active mode):
 * what "Check again now" compares the present against.
 */
interface HoldReadings {
  readonly at: string;
  readonly memFreeBytes: number | null;
  readonly memAvailableBytes: number | null;
  readonly freeBlocksAtLeast8MiB: number | null;
  /** This start restarted ComfyUI empty before its last launch. */
  readonly comfyRestarted: boolean;
  /** The guardian's records showed ComfyUI empty when the start failed (`comfyEmptySince`). */
  readonly comfyEmptyAtFailure: boolean;
}

function parseHoldReadings(value: unknown): HoldReadings | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
  if (typeof v.at !== "string" || typeof v.comfyRestarted !== "boolean" || typeof v.comfyEmptyAtFailure !== "boolean") return undefined;
  return {
    at: v.at,
    memFreeBytes: num(v.memFreeBytes),
    memAvailableBytes: num(v.memAvailableBytes),
    freeBlocksAtLeast8MiB: num(v.freeBlocksAtLeast8MiB),
    comfyRestarted: v.comfyRestarted,
    comfyEmptyAtFailure: v.comfyEmptyAtFailure,
  };
}

interface PlannerStartHold {
  /** The guardian's reason with the writing door's own tail: what the runner shows. */
  readonly message: string;
  /**
   * The guardian's reason alone, without either door's tail (review,
   * 2026-11-24). Absent from a hold written before it existed.
   */
  readonly reason?: string;
  readonly since: string;
  readonly untilMs: number;
  /** Active mode: the readings at the failure, for "Check again now". */
  readonly readings?: HoldReadings;
  /** Active mode: this hold's one early attempt has been made. */
  readonly earlyAttemptUsed?: boolean;
}

/** How the System page ends a held start: the hold's own end, as a time, never "in 15 minutes" from some earlier moment. */
function systemPageHeldTail(untilMs: number): string {
  return ` Nothing was started, and the start is held until ${new Date(untilMs).toISOString()}: a planning pass or another Start tries again then.`;
}

function readStartHold(): PlannerStartHold | null {
  return readStartHoldRow()?.hold ?? null;
}

/** The hold and the exact stored text it was read from: what `claimEarlyAttempt` compares against. */
function readStartHoldRow(): { readonly raw: string; readonly hold: PlannerStartHold } | null {
  try {
    const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(START_HOLD_KEY) as { value?: string } | undefined;
    if (!row?.value) return null;
    const hold = parseStartHold(row.value);
    return hold ? { raw: row.value, hold } : null;
  } catch {
    return null;
  }
}

function parseStartHold(raw: string): PlannerStartHold | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value.message !== "string" || typeof value.since !== "string" || typeof value.untilMs !== "number") return null;
    const readings = parseHoldReadings(value.readings);
    return {
      message: value.message,
      ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
      since: value.since,
      untilMs: value.untilMs,
      ...(readings ? { readings } : {}),
      ...(value.earlyAttemptUsed === true ? { earlyAttemptUsed: true } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * CLAIM A HOLD'S ONE EARLY ATTEMPT, ATOMICALLY (review, 2026-11-24: two
 * concurrent checks both started the planner). One conditional UPDATE: the
 * row is marked used only if it still holds exactly the text the check read,
 * so a second check, in this process or another, that read the same hold finds
 * the row changed and is refused. Nothing awaits between the compare and the
 * write: they are one statement.
 */
function claimEarlyAttempt(raw: string, hold: PlannerStartHold, nowIso: string): boolean {
  const claimed: PlannerStartHold = { ...hold, earlyAttemptUsed: true };
  return cockpitDb().prepare("UPDATE cockpit_kv SET value = ?, updated_at = ? WHERE key = ? AND value = ?")
    .run(JSON.stringify(claimed), nowIso, START_HOLD_KEY, raw).changes === 1;
}

function writeStartHold(hold: PlannerStartHold | null): void {
  const db = cockpitDb();
  if (hold === null) {
    db.prepare("DELETE FROM cockpit_kv WHERE key = ?").run(START_HOLD_KEY);
    return;
  }
  db.prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(START_HOLD_KEY, JSON.stringify(hold), hold.since);
}

/** What `/api/queue` shows on the rows waiting for the planner. */
export function readPlannerResidencyNotes(): {
  readonly renderWait: PlannerResidencyNote | null;
  readonly passHold: PlannerResidencyNote | null;
} {
  return { renderWait: readNote(RENDER_WAIT_KEY), passHold: readNote(PASS_HOLD_KEY) };
}

/**
 * The runner's hold on queued passes, set when it holds them and cleared when
 * it claims again. Written only on a change, so a runner that is not holding
 * reads one row and writes nothing.
 */
export function notePlanningHold(message: string | null): void {
  const current = readNote(PASS_HOLD_KEY);
  if ((current?.message ?? null) === message) return;
  writeNote(PASS_HOLD_KEY, message === null ? null : { message, since: new Date().toISOString() });
  emitTrace({
    source: "planning",
    kind: message === null ? "planner.hold.clear" : "planner.hold",
    level: message === null ? "info" : "warn",
    message: message ?? "Planning passes resume: nothing holds the planner back",
    path: ["planning-runner", "planner"],
  });
}

/* ------------------------------------------------------ 1. the guardian */

export interface PlannerReleaseRender {
  /**
   * "training": a LoRA training run, which holds the whole pool for hours (issue #181, the external-trainer row).
   * "idle-reclaim": the GPU worker reclaiming an idle pool at the OOM edge (`reclaimIdlePoolAtOomEdge`, 2026-11-20).
   */
  readonly workload: "still" | "clip" | "training" | "forensic-analysis" | "riemann-task" | "idle-reclaim";
  readonly engine?: string;
  /** The Run being prepared, for the trace and the queue row. */
  readonly runId?: string | null;
  readonly projectId?: string | null;
  readonly shotId?: string | null;
  /**
   * The Workflow Package about to load, when the caller knows it. Nothing in
   * the release reads it; a reviewed keep lane matches on it
   * (lib/projects/planner-keep.ts), because a lane's recorded drop belongs to
   * the packages it was measured on, not to an engine family.
   */
  readonly packageId?: string | null;
}

export type PlannerReleaseOutcome =
  | { readonly action: "not-configured" }
  | { readonly action: "already-down"; readonly waitedMs: number }
  | { readonly action: "released"; readonly waitedMs: number };

function passScope(job: PlanningJob): string {
  return `${job.stage}${job.key ? ` · ${job.key}` : ""}`;
}

function projectForActivity(projectId: string | null | undefined): string | null {
  return projectId && projectId !== WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID ? projectId : null;
}

/**
 * Release the planner before a still or a clip loads (D6). Idempotent: with
 * the planner down and no pass in flight it reads two things and returns.
 * Throws a refusal, stopping nothing, when a pass outlasts the wait or the
 * planner will not go down; the render must then not load.
 */
export async function releasePlannerForRender(
  render: PlannerReleaseRender,
  assertLive: () => void = () => undefined,
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<PlannerReleaseOutcome> {
  const deps = dependencies(overrides);
  if (!deps.configured()) return { action: "not-configured" };
  const started = deps.now();
  const what = render.workload === "training" ? "training run" : render.workload === "idle-reclaim" ? "reclaim of the idle pool" : render.workload === "riemann-task" ? "Riemann Lab task" : render.workload;
  const trace = {
    projectId: render.projectId ?? null,
    shotId: render.shotId ?? null,
    jobId: render.runId ?? null,
    path: ["model-residency", "planner"],
  };

  /*
   * NEVER CUT A PASS OFF. A pass is minutes of the planner's writing, and
   * stopping the planner under it throws all of it away. The runner claims no
   * new pass while this render is on the ledger, so this waits for at most
   * the one already in flight.
   */
  let live = deps.livePlanningPasses();
  let waited = false;
  try {
    while (live.length > 0) {
      if (!waited) {
        waited = true;
        const message = `Waiting for the Director's planning pass (${passScope(live[0])}) to finish before the planner brain is released for this ${what} (D6).`;
        writeNote(RENDER_WAIT_KEY, { message, since: new Date(deps.now()).toISOString(), runId: render.runId ?? null });
        emitTrace({ source: "model", kind: "planner.wait", level: "warn", message, ...trace, meta: { workload: render.workload, engine: render.engine ?? null, planningJobId: live[0].id } });
      }
      if (deps.now() - started >= deps.passWaitMs) {
        const minutes = Math.round(deps.passWaitMs / 60_000);
        const message =
          `The Director's planning pass (${passScope(live[0])}) was still writing after ${minutes} minutes, so the planner brain was not released `
          + `and this ${what} was not loaded beside it (D6). Nothing was stopped. Render it again once the pass has finished.`;
        emitTrace({ source: "model", kind: "planner.refuse", level: "error", message, ...trace, meta: { workload: render.workload, planningJobId: live[0].id } });
        throw new Error(message);
      }
      await deps.sleep(deps.pollMs);
      assertLive();
      live = deps.livePlanningPasses();
    }
  } finally {
    if (waited) writeNote(RENDER_WAIT_KEY, null);
  }
  const waitedMs = deps.now() - started;

  // Resident, not healthy: a planner still mapping its model answers 503 and
  // is taking its 21 GB right now. It is stopped like one that is up.
  if (!(await deps.plannerResident())) return { action: "already-down", waitedMs };
  assertLive();
  /*
   * ITS CLIENTS FIRST (review of the Director's model routing, 2026-11-24). On SIGTERM llama.cpp b9864 joins its HTTP
   * threads, and a stream still reading its prompt holds the dying server until its client disconnects: a Director
   * turn's (first-word bound 180 s or more), or a Lab prompt's. The stop script waited 30 s, this confirm 30 s more, and
   * the render was refused. So every planner call in this process is ended before the stop and nothing new is sent
   * until the planner is gone (`holdPlannerForStop`): a turn falls back to the 4B, a Lab or specialist call fails with
   * these words. A planning pass is never among them: the wait above let the one in flight finish.
   */
  const release = holdPlannerForStop("released", `The planner brain was released for a ${what}, so this call to it was stopped and nothing it wrote was used.`);
  let stop: { ok: boolean; output: string };
  let resident: boolean;
  try {
    stop = await deps.stopPlanner();
    resident = await deps.plannerResident();
    const confirmStarted = deps.now();
    while (resident && deps.now() - confirmStarted < deps.stopConfirmMs) {
      await deps.sleep(1_000);
      resident = await deps.plannerResident();
    }
  } finally {
    release();
  }
  if (resident) {
    const message =
      `The planner brain could not be released before this ${what}: it is still running after a stop (${stop.output || "no output"}). `
      + "The render was not loaded beside it. Stop the planner from the System page, then render again.";
    emitTrace({ source: "model", kind: "planner.refuse", level: "error", message, ...trace, meta: { workload: render.workload, stopOk: stop.ok } });
    throw new Error(message);
  }
  assertLive();
  /* r11: a release for a still, clip or training marks the planner for restoring once the GPU is idle again; a reclaim of the
     idle pool (memory pressure) clears the mark, so a restore never fights the reclaim. Since 2026-12-01 the mark is a record
     beside the planner service, not this process's memory, so a restart, a deploy or a stopped instance does not lose it.
     A Riemann task marks a restore like training (2026-12-01): it must never take the clearing branch, which would erase
     an obligation another process wrote for its still or clip. (No v1 Riemann profile releases the planner at all.)
     A forensic analysis neither marks nor clears (fixed 2026-12-01): in r11 its null was this process's in-memory flag,
     "I owe no restore"; once the mark became a shared record (PR #349) the same null erased whatever obligation was on
     file, including another process's for its still or clip. Only the idle-pool reclaim clears, on purpose. */
  if (render.workload !== "forensic-analysis") markPlannerRestore(render.workload === "idle-reclaim" ? null : what, deps, trace);
  plannerRestore.idleSinceMs = null;
  const message = `Planner brain released for this ${what} (D6)${waitedMs >= 1_000 ? ` after waiting ${Math.round(waitedMs / 1_000)} s for its planning pass` : ""}.`;
  emitTrace({ source: "model", kind: "planner.release", level: "info", message, ...trace, meta: { workload: render.workload, engine: render.engine ?? null, waitedMs } });
  const project = projectForActivity(render.projectId);
  if (project) void logActivity(project, "planner", message, "info", render.shotId ?? undefined).catch(() => undefined);
  return { action: "released", waitedMs };
}

/**
 * The planning pass writing right now (running, heartbeat fresh), or null:
 * what a reclaim of the idle pool asks before it releases the planner, so it
 * never cuts a pass off (2026-11-20). Null where the planner is not a service.
 */
export function planningPassInFlight(
  overrides: Partial<PlannerResidencyDependencies> = {},
): { readonly id: string; readonly scope: string } | null {
  const deps = dependencies(overrides);
  if (!deps.configured()) return null;
  const live = deps.livePlanningPasses()[0];
  return live ? { id: live.id, scope: passScope(live) } : null;
}

/* ------------------------------- a Director turn, read only (wave 2 U6) */

/** Why a Director turn may not use the planner right now. */
export type PlannerTurnUnavailable = "not-configured" | "planning" | "renders" | "gpu" | "not-up";
export type PlannerTurnAvailability =
  | { readonly available: true }
  | { readonly available: false; readonly why: PlannerTurnUnavailable };

/**
 * MAY A DIRECTOR TURN USE THE PLANNER THAT IS ALREADY UP? (wave 2 U6, owner decision 2026-11-24: the Director uses the
 * 35B planner when it is already loaded, the 4B otherwise, and "never load or keep the 35B just to answer a chat if that
 * would interfere with rendering".)
 *
 * A READING, NEVER AN ACTION. It starts nothing, stops nothing, holds nothing and writes no note; nothing here waits
 * for a turn, and the guardian's release (`releasePlannerForRender`) waits only for a planning pass, never for a turn,
 * so a render is never delayed by one. Available only when all of these hold, in this order:
 *   1. the planner is a service on this host (the Spark profile, `configured`);
 *   2. no planning pass is queued or running: a pass needs the planner now or next, and a turn never takes it from one;
 *   3. nothing is on the GPU ledger: a still or a clip ("renders") is about to release the planner, and any other GPU
 *      work ("gpu", a sketch or a proof) would share the GPU with the turn's call;
 *   4. the planner answers /health (`plannerUp`): loaded and serving, not mapping its model.
 * The ledger and the passes are read before /health, so a busy host costs no request to the planner.
 */
export async function plannerTurnAvailability(
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<PlannerTurnAvailability> {
  const deps = dependencies(overrides);
  if (!deps.configured()) return { available: false, why: "not-configured" };
  if (deps.activePlanningPasses().length > 0) return { available: false, why: "planning" };
  const block = plannerStartBlock(deps.activeLedgerJobs(), deps.activeLabDrivers());
  if (block === "renders" || block === "gpu") return { available: false, why: block };
  if (!(await deps.plannerUp())) return { available: false, why: "not-up" };
  return { available: true };
}

/**
 * A still, a clip, a render batch or a Lab driver is on the ledger: what the guardian releases the planner for. Read
 * after a turn's 35B went away, to say "released" rather than "went away", whatever passes are queued beside it.
 */
export function plannerReleasedForRenders(overrides: Partial<PlannerResidencyDependencies> = {}): boolean {
  const deps = dependencies(overrides);
  return deps.configured() && plannerStartBlock(deps.activeLedgerJobs(), deps.activeLabDrivers()) === "renders";
}

/** The projects with a planning pass queued or running: the ones a released planner was serving. */
export function projectsWaitingOnPlanner(): readonly string[] {
  return [...new Set(listActivePlanningJobs().map((job) => job.projectId))].slice(0, 8);
}

/* ------------------------------------------- 2. the planning runner */

/**
 * Should the runner hold the queued passes rather than claim one? A still or
 * a clip on the ledger holds them whatever the planner is doing: it is being
 * released for them. With the planner down, any GPU work holds them too,
 * because a pass would have to start it, and so does a start the guardian
 * held (`startPlannerThroughGuardian`) until its retry time. Null claims.
 */
export async function planningClaimHold(
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<string | null> {
  const deps = dependencies(overrides);
  if (!deps.configured()) return null;
  const ledgerBlock = plannerStartBlock(deps.activeLedgerJobs(), deps.activeLabDrivers());
  if (ledgerBlock === "renders") return PLANNER_HOLD_FOR_RENDERS;
  const block = ledgerBlock ?? plannerStartBlock([], [], await deps.comfyReturnPending());
  if (block === null) {
    // A held start: claiming now would run the same start into the same pool.
    const held = readStartHold();
    if (held === null || deps.now() >= held.untilMs) return null;
    return (await deps.plannerUp()) ? null : held.message;
  }
  // A planner already up starts nothing; only a start waits on the GPU or on ComfyUI's return.
  if (await deps.plannerUp()) return null;
  return holdFor(block);
}

/**
 * Thrown by a pass that found the planner down and the GPU busy. The runner
 * puts the job back in the queue unattempted and holds it; it is not a
 * failure of the pass.
 */
export class PlannerHeldForRenders extends Error {
  readonly code = "planner-held-for-renders";
  constructor(message: string) {
    super(message);
    this.name = "PlannerHeldForRenders";
  }
}

export function isPlannerHeldForRenders(error: unknown): error is PlannerHeldForRenders {
  return error instanceof PlannerHeldForRenders
    || (error instanceof Error && (error as { code?: unknown }).code === "planner-held-for-renders");
}

export type PlannerForPassOutcome = "not-configured" | "up" | "started" | "start-failed";

/* --------------------------------- the start, through the guardian */

/**
 * One start of the planner, as the guardian reads it: up; launched and never
 * answered (the process died, as in `ggml_cuda_init` on 2026-11-20, or did not
 * come up in time); refused by its script before anything was launched (a
 * missing binary or model); or, after ComfyUI was emptied for it, a pool
 * still short of what it needs, so nothing was started.
 */
export type PlannerStartAttempt =
  | { readonly kind: "started" }
  | { readonly kind: "launch-failed"; readonly output: string }
  | { readonly kind: "refused"; readonly output: string }
  | { readonly kind: "short"; readonly availableGiB: number | null };

/**
 * What the guardian made of a start: up (`restarted` says whether ComfyUI was
 * emptied for it); HELD, with the reason, which a pass hears as
 * `PlannerHeldForRenders` and the System page as a 409; or refused by the
 * script before anything launched, which no restart of ComfyUI can help.
 */
export type PlannerGuardedStart =
  | { readonly kind: "started"; readonly restarted: boolean; readonly message: string }
  | { readonly kind: "held"; readonly message: string }
  | { readonly kind: "refused"; readonly output: string };

/** The control script's own line for a launch; absent, the script refused before it launched anything. */
const PLANNER_LAUNCH_LINE = /^(starting planner brain|planner brain already loading)/m;

async function attemptStart(deps: PlannerResidencyDependencies): Promise<PlannerStartAttempt> {
  let start: { ok: boolean; output: string };
  try {
    start = await deps.startPlanner();
  } catch (error) {
    start = { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
  if (start.ok && (await deps.plannerUp())) return { kind: "started" };
  if (start.ok || PLANNER_LAUNCH_LINE.test(start.output)) return { kind: "launch-failed", output: start.output };
  return { kind: "refused", output: start.output };
}

type PoolWait =
  | { readonly kind: "read"; readonly covered: boolean; readonly availableGiB: number | null; readonly waitedMs: number }
  | { readonly kind: "blocked"; readonly block: PlannerStartBlock };

/**
 * Wait, bounded, for the pool to cover a start. Unreadable is no opinion,
 * exactly as at the render guardian's host gate: the start goes ahead and a
 * start that dies is recovered below. Outside the slot (`watchLedger`) the
 * ledger is read on every poll, and GPU work arriving ends the wait: renders
 * go first (D6).
 */
async function waitForPool(
  deps: PlannerResidencyDependencies,
  needGiB: number,
  waitMs: number,
  watchLedger: boolean,
): Promise<PoolWait> {
  const started = deps.now();
  let available = await deps.readPoolGiB();
  while (available !== null && available < needGiB && deps.now() - started < waitMs) {
    await deps.sleep(deps.poolPollMs);
    if (watchLedger) {
      const block = await plannerStartBlockNow(deps);
      if (block) return { kind: "blocked", block };
    }
    available = await deps.readPoolGiB();
  }
  return { kind: "read", covered: available === null || available >= needGiB, availableGiB: available, waitedMs: deps.now() - started };
}

const gib = (value: number | null): string => (value === null ? "an unreadable amount" : `${value.toFixed(1)} GiB`);

function lastLine(output: string): string {
  return output.trim().split("\n").filter(Boolean).at(-1) ?? "no output";
}

/* ---------------------------------- the memory a launch draws from */

/**
 * WHAT THE HOST HAD AT A LAUNCH, MEASURED, NEVER ACTED ON (2026-11-24). Read
 * before every launch: MemFree, the Normal zone's largest free blocks, and the
 * page cache charged to app.slice (the parent of Next's cgroup) against the
 * cache outside it (`readPlannerHostMemory`). app.slice is not the studio: on
 * the Spark it also holds cic-proxy, cic-ui, dsh and agents' run scopes beside
 * the studio's zb-* units, so its share is named app.slice's, never the studio's. A held start reports it, and so does each start's
 * trace, so the next failure arrives with the facts 23:58 on 2026-11-23 lacked.
 *
 * It reclaims nothing. A reclaim of the studio's page cache before each launch
 * was built and then removed after the live cells of 2026-11-24
 * (private development evidence): C1, C2 and C2r all started without
 * one, C2 and C2r with less free memory than 23:58 and no free block of 8 MiB,
 * so its trigger (MemFree below a start's draw) would have evicted up to 36 GiB
 * of ComfyUI's cache for starts that needed none; and C3, the cell that would
 * have shown a reclaim rescuing a start, never ran. Bring it back only after a
 * captured failure shows a large studio-owned share of the page cache AND a
 * file-only reclaim followed by a start that succeeds; and any such reclaim
 * must target only the studio's own units (the zb-* services and scopes),
 * never app.slice as a whole, which holds the user's other services too.
 */
async function memoryAtLaunch(deps: PlannerResidencyDependencies): Promise<PlannerHostMemory | null> {
  try {
    return await deps.readHostMemory();
  } catch {
    return null;
  }
}

/** A held start's facts: " At the last launch the host had ..."; "" when the memory was unreadable. */
function memoryAtLaunchWords(memory: PlannerHostMemory | null): string {
  return memory === null ? "" : ` At the last launch the host had ${hostMemoryWords(memory)}.`;
}

/**
 * Everything the unprivileged sources give at one reading, for the start's
 * readings trace: MemFree, MemAvailable, the page cache and where it is
 * charged, the Normal zone's free blocks per order with the kernel's unusable
 * free space index per order, its watermarks, and the compaction and
 * migration counters. Measure-only.
 */
function diagnosticsMeta(memory: PlannerHostMemory | null): Record<string, unknown> | null {
  if (memory === null) return null;
  return {
    ...memoryAtLaunchMeta(memory),
    normalOrders: memory.buddy?.orders ?? null,
    unusableFreeIndex: memory.buddy?.unusableFreeIndex ?? null,
    fragmentationIndex: memory.buddy?.fragmentationIndex ?? null,
    pageBytes: memory.buddy?.pageBytes ?? null,
    normalZonePages: memory.normalZone,
    compaction: memory.compaction,
  };
}

/** One start's readings: at entry, at each launch, and at the outcome; the shadow's would-have notes. */
interface StartRecorder {
  readonly launches: Array<Record<string, unknown> | null>;
  readonly wouldActive: string[];
}

/** The same facts as numbers, for a start's trace. */
function memoryAtLaunchMeta(memory: PlannerHostMemory | null): Record<string, number | string | null> {
  return {
    memFreeBytes: memory?.memFreeBytes ?? null,
    memAvailableBytes: memory?.memAvailableBytes ?? null,
    cachedBytes: memory?.cachedBytes ?? null,
    cacheOutsideCgroupBytes: memory?.cacheOutsideCgroupBytes ?? null,
    /* The cgroup that share is measured against: app.slice on the Spark. */
    cacheMeasuredCgroup: memory?.measuredCgroup.reachable ? memory.measuredCgroup.cgroup : null,
    /* The same number under its first, misleading name, kept for readers of earlier traces: it is app.slice's, not the studio's. */
    cacheOutsideStudioBytes: memory?.cacheOutsideCgroupBytes ?? null,
    largestFreeBlockBytes: memory?.buddy?.largestFreeBlockBytes ?? null,
    freeBlocksAtLeast8MiB: memory?.buddy?.freeBlocksAtLeast8MiB ?? null,
  };
}

/**
 * START THE PLANNER BRAIN THROUGH THE GUARDIAN (2026-11-20), the same way the
 * guardian empties the pool for the other GPU process outside ComfyUI, the
 * trainer (`prepareExternalTrainer`). Asked only once the ledger rule allowed
 * the start (`plannerStartBlockNow`), by a pass and by the System page alike:
 *
 *   1. SETTLE. The pool is read the way the render guardian reads its
 *      headroom, and waited for, bounded, until it covers the planner-start
 *      row (`plannerStartMinAvailableGiB`): right after a job ComfyUI's
 *      tensors and the swap are still settling. GPU work arriving meanwhile
 *      holds the start for it.
 *   2. START, when it covers. Up is done.
 *   3. EMPTY COMFYUI AND START ONCE MORE, when the pool stayed short or the
 *      start was launched and died or never answered (the 21:34 crash, at a
 *      pool the row allowed). In the ACTIVE mode only (2026-11-24) a ComfyUI
 *      that has run nothing since its last verified restart is not
 *      restarted, and the start gets its one more launch without the
 *      restart; in shadow mode, as today, it always is.
 *      Otherwise ComfyUI is restarted in place under the idle
 *      restart's conditions, inside the heavy slot, with the journal reason
 *      `planner-start`, budgeted and held like the node packs' reload; then,
 *      still inside the slot, the pool is waited for and the planner started.
 *   4. Otherwise HELD with the reason, never failed: the pass goes back to
 *      the queue unattempted and the runner tries again after
 *      `startRetryMs` (a quarter of an hour when it died even after
 *      ComfyUI was emptied, which says ComfyUI was not the cause), through
 *      this same path and the same restart budget.
 *
 * A script that refused before it launched anything (no binary, no model) is
 * returned as `refused`: no restart helps it, and the pass's call then fails
 * with the brain client's own "not running" error, as it always did.
 */
export async function startPlannerThroughGuardian(
  context: GuardedStartContext,
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<PlannerGuardedStart> {
  const deps = dependencies(overrides);
  const recorder: StartRecorder = { launches: [], wouldActive: [] };
  const entry = await memoryAtLaunch(deps);
  const result = deps.mode === "active" ? await startActive(context, deps, recorder) : await startShadow(context, deps, recorder);
  /*
   * THE READINGS, ONE TRACE PER START, IN EITHER MODE (owner ruling 3 and
   * decision D, 2026-11-24): at entry, at each launch and at the outcome, from
   * the unprivileged sources only, and the compaction and migration counters'
   * change across the start. In shadow, what active would have done goes with
   * them. Never acted on.
   */
  try {
    const exit = await memoryAtLaunch(deps);
    emitTrace({
      source: context.origin === "pass" ? "planning" : "model",
      kind: deps.mode === "active" ? "planner.start-readings" : "planner.shadow",
      level: "info",
      message: deps.mode === "active"
        ? `Planner start readings for ${context.scope}: ${result.kind}.`
        : `Planner start for ${context.scope} ran as it does today (${result.kind})${recorder.wouldActive.length ? `; the active guard would have: ${recorder.wouldActive.join("; ")}` : "; the active guard would have done the same"}.`,
      projectId: context.projectId ?? null,
      path: context.origin === "pass" ? ["planning-runner", "planner"] : ["system-service", "planner"],
      meta: {
        mode: deps.mode,
        origin: context.origin,
        result: result.kind,
        entry: diagnosticsMeta(entry),
        launches: recorder.launches,
        exit: diagnosticsMeta(exit),
        compactionDelta: compactionDelta(entry?.compaction ?? null, exit?.compaction ?? null),
        wouldActive: recorder.wouldActive,
      },
    });
  } catch {
    /* A reading that fails records nothing and changes nothing. */
  }
  return result;
}

interface GuardedStartContext {
  readonly scope: string;
  readonly origin: "pass" | "system-page";
  readonly projectId?: string | null;
  readonly jobId?: string | null;
}

/** ComfyUI's emptiness from the guardian's records, or null when not known or unreadable. */
async function comfyEmptyNow(deps: PlannerResidencyDependencies): Promise<{ readonly since: string; readonly stopped: boolean } | null> {
  try {
    return await deps.comfyEmptySince();
  } catch {
    return null;
  }
}

/**
 * THE SHADOW START: main 9d1f359a's `startPlannerThroughGuardian`, line for
 * line, with three recording hooks that change nothing it does: the readings
 * before each launch, what active would decide after a launch that died or a
 * pool that stayed short, and the hold active would write for the System page.
 */
async function startShadow(context: GuardedStartContext, deps: PlannerResidencyDependencies, recorder: StartRecorder): Promise<PlannerGuardedStart> {
  const need = plannerStartMinAvailableGiB();
  const trace = {
    projectId: context.projectId ?? null,
    path: context.origin === "pass" ? ["planning-runner", "planner"] : ["system-service", "planner"],
    meta: { planningJobId: context.jobId ?? null, scope: context.scope, origin: context.origin, needGiB: need },
  };
  const retryTail = (ms: number): string => context.origin === "pass"
    ? ` The pass waits in the queue, unattempted, and is tried again in ${ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 1_000)} s`}.`
    : " Nothing was started; a planning pass starts the planner on its own once it can.";
  const hold = (message: string, retryMs = deps.startRetryMs): PlannerGuardedStart => {
    const full = `${message}${retryTail(retryMs)}`;
    if (context.origin === "pass") {
      writeStartHold({ message: full, since: new Date(deps.now()).toISOString(), untilMs: deps.now() + retryMs });
    } else {
      recorder.wouldActive.push(`hold the System page's Start until ${new Date(deps.now() + retryMs).toISOString()}`);
    }
    emitTrace({ source: context.origin === "pass" ? "planning" : "model", kind: "planner.start-held", level: "warn", message: full, ...trace });
    return { kind: "held", message: full };
  };
  const started = (restarted: boolean, detail: string): PlannerGuardedStart => {
    writeStartHold(null);
    const message = `Planner brain started for ${context.scope} (${detail}).`;
    emitTrace({ source: context.origin === "pass" ? "planning" : "model", kind: "planner.started", level: "good", message, ...trace, meta: { ...trace.meta, restarted } });
    return { kind: "started", restarted, message };
  };

  // 1. Let the pool settle.
  const settled = await waitForPool(deps, need, deps.settleWaitMs, true);
  if (settled.kind === "blocked") return { kind: "held", message: holdFor(settled.block) };
  let cause: string;
  if (settled.covered) {
    // 2. Start.
    recorder.launches.push(diagnosticsMeta(await memoryAtLaunch(deps)));
    const attempt = await attemptStart(deps);
    if (attempt.kind === "started") return started(false, "nothing was rendering");
    if (attempt.kind !== "launch-failed") return { kind: "refused", output: attempt.kind === "refused" ? attempt.output : "" };
    cause = `it was launched with ${gib(settled.availableGiB)} of the pool available and did not come up (${lastLine(attempt.output)})`;
    emitTrace({ source: "model", kind: "planner.start-failed", level: "warn", message: `The planner brain did not come up for ${context.scope}: ${cause}. ComfyUI is emptied for it and it is started once more.`, ...trace });
  } else {
    cause = `the pool had ${gib(settled.availableGiB)} available after ${Math.round(settled.waitedMs / 1_000)} s, and it needs ${need} GiB`;
  }
  const empty = await comfyEmptyNow(deps);
  if (empty !== null) {
    recorder.wouldActive.push(settled.covered
      ? `not restart ComfyUI (${empty.stopped ? "stopped" : "run nothing"} since ${empty.since}) and launch once more without the restart`
      : `not restart ComfyUI (${empty.stopped ? "stopped" : "run nothing"} since ${empty.since}) and hold the start for the usual retry`);
  }

  // 3. Empty ComfyUI in place, inside the heavy slot, and start once more there.
  const outcome = await deps.restartComfyEmpty(`the planner brain (${context.scope})`, async () => {
    const after = await waitForPool(deps, need, deps.restartWaitMs, false);
    if (after.kind === "read" && !after.covered) return { kind: "short", availableGiB: after.availableGiB };
    recorder.launches.push(diagnosticsMeta(await memoryAtLaunch(deps)));
    return attemptStart(deps);
  });
  if (outcome.kind === "refused") {
    return hold(`The planner brain was not started for ${context.scope}: ${cause}, and ComfyUI was not restarted to empty the pool (${outcome.reason}).`);
  }
  if (outcome.kind === "failed") {
    return hold(`The planner brain was not started for ${context.scope}: ${cause}, and ComfyUI's restart to empty the pool failed (${outcome.reason}). Nothing restarts ComfyUI for 15 minutes after a failed restart.`);
  }
  const after = outcome.after;
  if (after.kind === "started") return started(true, `ComfyUI was restarted empty for it first: ${cause}`);
  if (after.kind === "short") {
    return hold(`The planner brain was not started for ${context.scope}: ComfyUI was restarted empty for it, and the pool still has ${gib(after.availableGiB)} available where it needs ${need} GiB.`);
  }
  if (after.kind === "refused") return { kind: "refused", output: after.output };
  return hold(
    `The planner brain did not come up for ${context.scope} even after ComfyUI was restarted empty for it (${lastLine(after.output)}); before that, ${cause}. `
      + "Emptying ComfyUI did not help, so it is not tried again for 15 minutes.",
    SWITCH_FAILURE_HOLD_MS,
  );
}

/** The active start: the guardian as this branch builds it (see `startPlannerThroughGuardian` above). */
async function startActive(context: GuardedStartContext, deps: PlannerResidencyDependencies, recorder: StartRecorder): Promise<PlannerGuardedStart> {
  const need = plannerStartMinAvailableGiB();
  const trace = {
    projectId: context.projectId ?? null,
    path: context.origin === "pass" ? ["planning-runner", "planner"] : ["system-service", "planner"],
    meta: { planningJobId: context.jobId ?? null, scope: context.scope, origin: context.origin, needGiB: need },
  };
  const retryTail = (ms: number, now: number): string => context.origin === "pass"
    ? ` The pass waits in the queue, unattempted, and is tried again in ${ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 1_000)} s`}.`
    : systemPageHeldTail(now + ms);
  /*
   * THE SAME HOLD FROM EITHER DOOR (2026-11-24). A System-page start that was
   * held used to leave no hold, so every click ran the whole guarded start
   * again and each could restart ComfyUI. Now both origins write it, the runner
   * claims no pass under it, and the System page's Start answers with it
   * (`startPlannerFromSystemPage`) until its time.
   */
  /* What the host had at the most recent launch: the facts a start's trace and a held start carry. */
  let lastMemory: PlannerHostMemory | null = null;
  /* Whether this start emptied ComfyUI, and whether the records showed it empty at the failure: for "Check again now". */
  let comfyRestarted = false;
  let comfyEmptyAtFailure = false;
  const launch = async (): Promise<PlannerStartAttempt> => {
    lastMemory = await memoryAtLaunch(deps);
    recorder.launches.push(diagnosticsMeta(lastMemory));
    return attemptStart(deps);
  };
  const hold = (message: string, retryMs = deps.startRetryMs): PlannerGuardedStart => {
    /* One clock read: the end time this answer states and the stored hold's end must be the same instant. */
    const now = deps.now();
    /*
     * A HOLD IN FORCE IS NEVER SHORTENED (review, 2026-11-24). In active mode
     * the only start made while a hold is in force is its one early attempt
     * (`checkHeldPlannerStart`). When that does not come up, whatever the
     * reason (a short pool, a refused or failed ComfyUI restart, or two dead
     * launches), the hold ends no earlier than it did and no earlier than a
     * full quarter of an hour from now, and its used early attempt stays used
     * until a start comes up or the hold runs out.
     */
    const prior = readStartHold();
    const inForce = prior !== null && now < prior.untilMs;
    const untilMs = inForce ? Math.max(prior.untilMs, now + SWITCH_FAILURE_HOLD_MS) : now + retryMs;
    const full = `${message}${retryTail(untilMs - now, now)}`;
    const memory: PlannerHostMemory | null = lastMemory;
    const readings: HoldReadings = {
      at: new Date(now).toISOString(),
      memFreeBytes: memory?.memFreeBytes ?? null,
      memAvailableBytes: memory?.memAvailableBytes ?? null,
      freeBlocksAtLeast8MiB: memory?.buddy?.freeBlocksAtLeast8MiB ?? null,
      comfyRestarted,
      comfyEmptyAtFailure,
    };
    writeStartHold({
      message: full, reason: message, since: new Date(now).toISOString(), untilMs, readings,
      ...(inForce && prior.earlyAttemptUsed === true ? { earlyAttemptUsed: true } : {}),
    });
    emitTrace({ source: context.origin === "pass" ? "planning" : "model", kind: "planner.start-held", level: "warn", message: full, ...trace });
    return { kind: "held", message: full };
  };
  const started = (restarted: boolean, detail: string): PlannerGuardedStart => {
    writeStartHold(null);
    const message = `Planner brain started for ${context.scope} (${detail}).`;
    emitTrace({
      source: context.origin === "pass" ? "planning" : "model", kind: "planner.started", level: "good", message, ...trace,
      meta: { ...trace.meta, restarted, ...memoryAtLaunchMeta(lastMemory) },
    });
    return { kind: "started", restarted, message };
  };

  // 1. Let the pool settle.
  const settled = await waitForPool(deps, need, deps.settleWaitMs, true);
  if (settled.kind === "blocked") return { kind: "held", message: holdFor(settled.block) };
  let cause: string;
  /* The first launch's own last line, when it was launched and did not come up. */
  let firstFailure: string | null = null;
  if (settled.covered) {
    // 2. Read what the launch draws from, for the facts, then start.
    const attempt = await launch();
    if (attempt.kind === "started") return started(false, "nothing was rendering");
    if (attempt.kind !== "launch-failed") return { kind: "refused", output: attempt.kind === "refused" ? attempt.output : "" };
    firstFailure = lastLine(attempt.output);
    cause = `it was launched with ${gib(settled.availableGiB)} of the pool available and did not come up (${firstFailure})`;
  } else {
    cause = `the pool had ${gib(settled.availableGiB)} available after ${Math.round(settled.waitedMs / 1_000)} s, and it needs ${need} GiB`;
  }

  /*
   * A COMFYUI THAT HOLDS NOTHING IS NOT RESTARTED (2026-11-24). At 23:58 on
   * 2026-11-23 the fallback restarted a ComfyUI holding 170 MiB, spending a
   * restart from the shared budget. When the guardian's own records show
   * ComfyUI has run nothing since its last verified restart
   * (`comfyEmptySince`), there is no restart. A launch that died still gets
   * exactly ONE more, as the restart path gives it (review, 2026-11-24: a
   * launch can fail for reasons that pass, such as the script's 180 s timeout
   * or a transient driver error, and one retry six seconds later at 23:58 is
   * no ground for skipping it): after the guardian's pool poll interval and the
   * same bounded pool wait the restart path makes, with the ledger read once
   * more, because outside the restart's heavy slot a Run may have been queued
   * meanwhile. Only when that launch also fails is the start held, a quarter
   * of an hour, with the facts and no forecast. A pool that is short with an
   * empty ComfyUI is held at once, for the usual retry: there is nothing to
   * launch into.
   */
  const empty = await comfyEmptyNow(deps);
  comfyEmptyAtFailure = empty !== null;
  if (empty !== null) {
    const notRestarted = empty.stopped
      ? `ComfyUI has been stopped since ${empty.since}, so it was not restarted`
      : `ComfyUI has run nothing since its restart at ${empty.since}, so it was not restarted`;
    if (!settled.covered || firstFailure === null) {
      return hold(`The planner brain was not started for ${context.scope}: ${cause}. ${notRestarted}.`);
    }
    /*
     * The first launch's failure, on record before the second is tried, as the
     * restart path records it: when GPU work arrives in between, the held
     * answer names only that work, and nothing else would keep this launch's
     * error or the memory it met (review, 2026-11-24).
     */
    emitTrace({
      source: "model", kind: "planner.start-failed", level: "warn", ...trace,
      message: `The planner brain did not come up for ${context.scope}: ${cause}.${memoryAtLaunchWords(lastMemory)} `
        + `${notRestarted.replace(/was not restarted$/, "is not restarted")}; the planner is started once more.`,
      meta: { ...trace.meta, ...memoryAtLaunchMeta(lastMemory) },
    });
    await deps.sleep(deps.poolPollMs);
    const again = await waitForPool(deps, need, deps.restartWaitMs, true);
    if (again.kind === "blocked") return { kind: "held", message: holdFor(again.block) };
    const block = await plannerStartBlockNow(deps);
    if (block) return { kind: "held", message: holdFor(block) };
    if (!again.covered) {
      return hold(
        `The planner brain was not started for ${context.scope}: ${cause}. ${notRestarted}, and before a second launch `
          + `the pool had ${gib(again.availableGiB)} available where it needs ${need} GiB.`,
      );
    }
    const second = await launch();
    if (second.kind === "started") {
      return started(false, `${notRestarted}; the first launch did not come up: ${firstFailure}; the second did`);
    }
    if (second.kind !== "launch-failed") return { kind: "refused", output: second.kind === "refused" ? second.output : "" };
    return hold(
      `The planner brain did not come up for ${context.scope}: both launches failed (the first, with ${gib(settled.availableGiB)} `
        + `of the pool available: ${firstFailure}; the second: ${lastLine(second.output)}). ${notRestarted}.`
        + `${memoryAtLaunchWords(lastMemory)} It is not tried again for 15 minutes.`,
      SWITCH_FAILURE_HOLD_MS,
    );
  }
  if (settled.covered) {
    emitTrace({ source: "model", kind: "planner.start-failed", level: "warn", message: `The planner brain did not come up for ${context.scope}: ${cause}.${memoryAtLaunchWords(lastMemory)} ComfyUI is emptied for it and it is started once more.`, ...trace });
  }

  // 3. Empty ComfyUI in place, inside the heavy slot, read the memory once more, and start once more there.
  const outcome = await deps.restartComfyEmpty(`the planner brain (${context.scope})`, async () => {
    const after = await waitForPool(deps, need, deps.restartWaitMs, false);
    if (after.kind === "read" && !after.covered) return { kind: "short", availableGiB: after.availableGiB };
    return launch();
  });
  if (outcome.kind === "refused") {
    return hold(`The planner brain was not started for ${context.scope}: ${cause}, and ComfyUI was not restarted to empty the pool (${outcome.reason}).${memoryAtLaunchWords(lastMemory)}`);
  }
  if (outcome.kind === "failed") {
    return hold(`The planner brain was not started for ${context.scope}: ${cause}, and ComfyUI's restart to empty the pool failed (${outcome.reason}). Nothing restarts ComfyUI for 15 minutes after a failed restart.${memoryAtLaunchWords(lastMemory)}`);
  }
  comfyRestarted = true;
  const after = outcome.after;
  if (after.kind === "started") return started(true, `ComfyUI was restarted empty for it first: ${cause}`);
  if (after.kind === "short") {
    return hold(`The planner brain was not started for ${context.scope}: ComfyUI was restarted empty for it, and the pool still has ${gib(after.availableGiB)} available where it needs ${need} GiB.`);
  }
  if (after.kind === "refused") return { kind: "refused", output: after.output };
  return hold(
    `The planner brain did not come up for ${context.scope} even after ComfyUI was restarted empty for it (${lastLine(after.output)}); before that, ${cause}.${memoryAtLaunchWords(lastMemory)} `
      + "Emptying ComfyUI did not help, so it is not tried again for 15 minutes.",
    SWITCH_FAILURE_HOLD_MS,
  );
}

/**
 * Called by a pass just before its first planner call. Starts a planner that
 * is down only when nothing is on the GPU ledger, and then only through the
 * guardian (`startPlannerThroughGuardian`): a pool the planner cannot fit in,
 * or a start that dies, empties ComfyUI in place and starts once more, and
 * otherwise HOLDS the pass with the reason. Only a start the script refused
 * before launching anything is returned as `start-failed`: the pass's call
 * then fails with the brain client's own "not running" error, as it always did.
 */
export async function ensurePlannerForPass(
  pass: { readonly jobId: string; readonly projectId: string; readonly stage: string; readonly key?: string },
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<PlannerForPassOutcome> {
  const deps = dependencies(overrides);
  if (!deps.configured()) return "not-configured";
  if (await deps.plannerUp()) return "up";
  const block = await plannerStartBlockNow(deps);
  if (block) throw new PlannerHeldForRenders(holdFor(block));
  /*
   * ACTIVE MODE: A HELD START HOLDS A PASS TOO (review, 2026-11-24). The runner
   * claims no pass under a hold (`planningClaimHold`), but a pass claimed just
   * before one was written must not start the planner through it. In shadow
   * mode this door is as it is today.
   */
  if (deps.mode === "active") {
    const held = readStartHold();
    if (held !== null && deps.now() < held.untilMs) throw new PlannerHeldForRenders(held.message);
  }

  const scope = `${pass.stage}${pass.key ? ` · ${pass.key}` : ""}`;
  const trace = { projectId: pass.projectId, path: ["planning-runner", "planner"], meta: { planningJobId: pass.jobId, stage: pass.stage } };
  emitTrace({ source: "planning", kind: "planner.start", level: "info", message: `Starting the planner brain for ${scope}: the GPU is idle`, ...trace });
  const result = await startPlannerThroughGuardian({ scope, origin: "pass", projectId: pass.projectId, jobId: pass.jobId }, overrides);
  if (result.kind === "started") {
    void logActivity(pass.projectId, "planner", result.message, "info").catch(() => undefined);
    return "started";
  }
  if (result.kind === "held") {
    void logActivity(pass.projectId, "planner", result.message, "warn").catch(() => undefined);
    throw new PlannerHeldForRenders(result.message);
  }
  const message = `The planner brain did not start for ${scope}: ${result.output || "no output"}`;
  emitTrace({ source: "planning", kind: "planner.start-failed", level: "error", message, ...trace });
  void logActivity(pass.projectId, "planner", message, "warn").catch(() => undefined);
  return "start-failed";
}

/* ---------------------------------- 3. a start from the page or by hand */

/**
 * A STOP FROM THE SYSTEM PAGE ENDS THE PLANNER'S CLIENTS FIRST (review, 2026-11-24), as the guardian's release does:
 * without it a stream still reading its prompt holds a SIGTERMed llama.cpp b9864 until its client disconnects. Every
 * planner call in this process is ended (a Director turn falls back to the 4B; a pass, a specialist or a Lab call fails
 * as "not running" with these words, as a stop under it always did) and nothing new is sent until the stop returns.
 */
async function stopPlannerReleasingClients(deps: PlannerResidencyDependencies, how: "stopped" | "restarted"): Promise<{ ok: boolean; output: string }> {
  const release = holdPlannerForStop("stopped", `The planner brain was ${how} from the System page, so this call to it was stopped and nothing it wrote was used.`);
  try {
    return await deps.stopPlanner();
  } finally {
    release();
  }
}

/**
 * The System page's Stop of the planner. Where the planner is a service (the Spark) its in-process clients are ended
 * first (`stopPlannerReleasingClients`); elsewhere the script answers for itself, as before.
 */
export async function stopPlannerFromSystemPage(
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<{ readonly ok: boolean; readonly output: string }> {
  const deps = dependencies(overrides);
  /* A person's Stop is a decision the automatic restore never overrides (r11); their Start clears it. */
  writePlannerUserStop(true);
  clearPlannerRestoreObligation();
  if (!deps.configured()) return controlService(PLANNER_SERVICE_ID, "stop");
  return stopPlannerReleasingClients(deps, "stopped");
}

/**
 * The System page's Start and Restart (and the Lab's "Load the 35B planner",
 * which posts the same request), once `plannerStartRefusal` has allowed them:
 * the same guarded start a pass makes (`startPlannerThroughGuardian`), so a
 * person's click never maps the planner into a pool ComfyUI is still
 * holding. `held` is the guardian's refusal, which the route answers 409.
 * Off the Spark the planner is not a service and the script answers for
 * itself, as before.
 */
export async function startPlannerFromSystemPage(
  action: "start" | "restart",
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<{ readonly ok: boolean; readonly output: string; readonly held: boolean }> {
  const deps = dependencies(overrides);
  writePlannerUserStop(false);
  if (!deps.configured()) {
    return { ...(await controlService(PLANNER_SERVICE_ID, action, { env: PLANNER_START_CHECKED_ENV })), held: false };
  }
  if (deps.mode !== "active") return startFromSystemPageShadow(action, deps, overrides);
  /*
   * A held start holds this door too (2026-11-24): a click before the hold's
   * time launches nothing and restarts nothing, and answers with the hold's
   * reason. Checked before a Restart stops anything. A planner that is up is
   * not held back by a hold left from before it came up. The answer is the
   * guardian's reason and the hold's end time: a pass's hold ends "the pass
   * ... is tried again in 15 minutes", which is neither this click's nor, a
   * few minutes on, true (review, 2026-11-24).
   */
  const held = readStartHold();
  if (held !== null && deps.now() < held.untilMs && !(await deps.plannerUp())) {
    const output = held.reason === undefined ? held.message : `${held.reason}${systemPageHeldTail(held.untilMs)}`;
    return { ok: false, output, held: true };
  }
  if (action === "restart") {
    const stop = await stopPlannerReleasingClients(deps, "restarted");
    if (!stop.ok) return { ok: false, output: stop.output, held: false };
  } else if (await deps.plannerUp()) {
    return { ok: true, output: "planner brain already up", held: false };
  }
  const result = await startPlannerThroughGuardian({ scope: "the System page", origin: "system-page" }, overrides);
  if (result.kind === "started") return { ok: true, output: result.message, held: false };
  if (result.kind === "held") return { ok: false, output: result.message, held: true };
  return { ok: false, output: result.output || "no output", held: false };
}

/**
 * THE SHADOW DOOR: main 9d1f359a's System-page start, line for line, which no
 * hold stands in front of. When active would have refused this click (a hold
 * in force and the planner down), that is recorded and nothing else changes.
 */
async function startFromSystemPageShadow(
  action: "start" | "restart",
  deps: PlannerResidencyDependencies,
  overrides: Partial<PlannerResidencyDependencies>,
): Promise<{ readonly ok: boolean; readonly output: string; readonly held: boolean }> {
  const stored = readStartHold();
  if (stored !== null && deps.now() < stored.untilMs && !(await deps.plannerUp())) {
    emitTrace({
      source: "model", kind: "planner.shadow", level: "info", path: ["system-service", "planner"],
      message: `A System-page ${action} ran as it does today; the active guard would have refused it: the start is held until ${new Date(stored.untilMs).toISOString()}.`,
      meta: { mode: deps.mode, origin: "system-page", action, wouldActive: [`refuse this ${action}: held until ${new Date(stored.untilMs).toISOString()}`] },
    });
  }
  if (action === "restart") {
    const stop = await stopPlannerReleasingClients(deps, "restarted");
    if (!stop.ok) return { ok: false, output: stop.output, held: false };
  } else if (await deps.plannerUp()) {
    return { ok: true, output: "planner brain already up", held: false };
  }
  const result = await startPlannerThroughGuardian({ scope: "the System page", origin: "system-page" }, overrides);
  if (result.kind === "started") return { ok: true, output: result.message, held: false };
  if (result.kind === "held") return { ok: false, output: result.message, held: true };
  return { ok: false, output: result.output || "no output", held: false };
}

/* ----------------------------------------- 4. "Check again now" (active) */

/**
 * WHEN A HELD START MAY BE TRIED EARLY, AND WHY THESE NUMBERS (owner ruling
 * 2, 2026-11-24: the 15-minute hold is never bypassed; a click is not an
 * override). The cause of 23:58 is a HYPOTHESIS: the live cells of 2026-11-24
 * started with 4 GiB free and no free block of 8 MiB, so neither reading
 * predicts a start on its own. The one recovery on record is the owner's root
 * drop and compaction (00:45): MemFree 11.4 -> 113.6 GiB and the Normal zone's
 * free blocks of 8 MiB or more 0 -> 108, after which the start came up. So an
 * early attempt needs a change the guardian can VERIFY, and a large one:
 *
 *   (a) ComfyUI was emptied by the orchestrator after the hold was written,
 *       when the failed start had neither emptied it nor found it empty (its
 *       restart was refused or failed): the one thing the fallback would have
 *       done and could not; or
 *   (b) BOTH free memory rose by at least `minFreeGainBytes` AND the Normal
 *       zone's free blocks of 8 MiB or more reached at least
 *       `minFreeBlocksAtLeast8MiB` more than at the failure (and at least that
 *       many in all): about a third of the recovery's free-memory gain and
 *       about 60% of its block gain, required together.
 *
 * Every admission check runs again first (the ledger, a pass in flight, the
 * pool), and the attempt itself is the guarded start, so ComfyUI's residency is
 * handled by the orchestrator as on any start. One early attempt per hold; one
 * that fails writes a new full hold with its own readings.
 */
export const EARLY_RECHECK = Object.freeze({
  minFreeGainBytes: 32 * 1024 ** 3,
  minFreeBlocksAtLeast8MiB: 64,
});

/** What changed since the failure that the guardian can verify, in words, or null. */
function earlyRecheckChange(
  readings: HoldReadings,
  memory: PlannerHostMemory | null,
  empty: { readonly since: string; readonly stopped: boolean } | null,
): string | null {
  const failedAt = Date.parse(readings.at);
  if (!readings.comfyRestarted && !readings.comfyEmptyAtFailure && empty !== null && Date.parse(empty.since) > failedAt) {
    return `ComfyUI was ${empty.stopped ? "stopped" : "restarted empty"} by the orchestrator at ${empty.since}, after the start was held`;
  }
  if (memory !== null && memory.buddy !== null && readings.memFreeBytes !== null && readings.freeBlocksAtLeast8MiB !== null) {
    const gain = memory.memFreeBytes - readings.memFreeBytes;
    const blocks = memory.buddy.freeBlocksAtLeast8MiB;
    const neededBlocks = Math.max(EARLY_RECHECK.minFreeBlocksAtLeast8MiB, readings.freeBlocksAtLeast8MiB + EARLY_RECHECK.minFreeBlocksAtLeast8MiB);
    if (gain >= EARLY_RECHECK.minFreeGainBytes && blocks >= neededBlocks) {
      return `free memory rose from ${gibWords(readings.memFreeBytes)} to ${gibWords(memory.memFreeBytes)} and the Normal zone's free blocks of 8 MiB or more from ${readings.freeBlocksAtLeast8MiB} to ${blocks}`;
    }
  }
  return null;
}

/** The comparison a refused check states: the failure's readings against now's. */
function recheckComparisonWords(readings: HoldReadings, memory: PlannerHostMemory | null): string {
  const free = `free memory ${gibWords(readings.memFreeBytes)} then, ${memory ? gibWords(memory.memFreeBytes) : "unreadable"} now`;
  const blocks = `free blocks of 8 MiB or more in the Normal zone ${readings.freeBlocksAtLeast8MiB ?? "unreadable"} then, ${memory?.buddy ? memory.buddy.freeBlocksAtLeast8MiB : "unreadable"} now`;
  return `${free}; ${blocks}`;
}

/**
 * "CHECK AGAIN NOW": the System page's one way to try a held start early, in
 * active mode only. It never lifts the hold by itself: it re-runs every
 * admission check, compares the host with the readings the hold recorded at
 * the failure, and allows exactly one early guarded start only when
 * `earlyRecheckChange` finds a verified change. Otherwise it refuses with the
 * reason and the hold's real end. In shadow mode the System page's Start is
 * never held, so there is nothing to check.
 */
export async function checkHeldPlannerStart(
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<{ readonly ok: boolean; readonly output: string; readonly held: boolean }> {
  const deps = dependencies(overrides);
  if (!deps.configured()) return { ok: false, output: "The planner is not a service on this host.", held: false };
  const path = ["system-service", "planner"];
  if (deps.mode !== "active") {
    emitTrace({
      source: "model", kind: "planner.shadow", level: "info", path,
      message: "Check again was asked in shadow mode, where the System page's Start is never held.",
      meta: { mode: deps.mode, origin: "system-page", action: "check", wouldActive: ["check the hold"] },
    });
    return { ok: false, output: "The planner's guard runs in shadow mode: the System page's Start is not held there, so there is nothing to check. Press Start.", held: false };
  }
  const row = readStartHoldRow();
  const hold = row?.hold ?? null;
  if (row === null || hold === null || deps.now() >= hold.untilMs) return { ok: false, output: "No start is held now. Press Start.", held: false };
  if (await deps.plannerUp()) return { ok: true, output: "planner brain already up", held: false };
  const until = new Date(hold.untilMs).toISOString();
  const refuse = (why: string): { ok: false; output: string; held: true } => {
    const output = `Not tried early: ${why} The start stays held until ${until}.`;
    emitTrace({ source: "model", kind: "planner.check-refused", level: "warn", message: output, path, meta: { until } });
    return { ok: false, output, held: true };
  };
  if (hold.earlyAttemptUsed === true) return refuse("this hold's one early attempt has already been made.");
  const block = await plannerStartBlockNow(deps);
  if (block) return refuse(holdFor(block));
  const live = deps.livePlanningPasses();
  if (live.length > 0) return refuse(`a planning pass (${passScope(live[0])}) is in flight.`);
  const need = plannerStartMinAvailableGiB();
  const pool = await deps.readPoolGiB();
  if (pool !== null && pool < need) return refuse(`the pool has ${gib(pool)} available, and a start needs ${need} GiB.`);
  if (hold.readings === undefined) return refuse("this hold recorded no readings at the failure, so nothing can be compared.");
  const memory = await memoryAtLaunch(deps);
  const change = earlyRecheckChange(hold.readings, memory, await comfyEmptyNow(deps));
  if (change === null) {
    return refuse(`nothing the guardian can verify has changed since the start was held at ${hold.readings.at} (${recheckComparisonWords(hold.readings, memory)}).`);
  }
  if (!claimEarlyAttempt(row.raw, hold, new Date(deps.now()).toISOString())) {
    return refuse("another check took this hold's one early attempt first, or the hold changed while this one was checked.");
  }
  emitTrace({ source: "model", kind: "planner.check-allowed", level: "info", message: `One early start allowed: ${change}.`, path, meta: { until } });
  const result = await startPlannerThroughGuardian({ scope: "the System page (checked again)", origin: "system-page" }, overrides);
  if (result.kind === "started") return { ok: true, output: `${change}, so one early start was allowed. ${result.message}`, held: false };
  if (result.kind === "held") return { ok: false, output: result.message, held: true };
  return { ok: false, output: result.output || "no output", held: false };
}

/**
 * ACTIVE MODE: THE HOLD AS A START REFUSAL (review, 2026-11-24), for
 * `plannerStartRefusal`'s async callers (GET /api/system, which
 * `planner-server.sh --start` run by hand reads, and the System page's route):
 * the guardian's reason and the hold's end, or null when nothing is held, the
 * planner is up, or the guard is in shadow mode, where nothing changes.
 */
export async function plannerStartHoldRefusal(overrides: Partial<PlannerResidencyDependencies> = {}): Promise<string | null> {
  const hold = await plannerStartHoldForPage(overrides);
  return hold === null ? null : `${hold.reason}${systemPageHeldTail(Date.parse(hold.until))}`;
}

/** Whether the guard runs in active mode on this host (the planner a service, `PLANNER_GUARD_MODE` active). */
export function plannerGuardActive(overrides: Partial<PlannerResidencyDependencies> = {}): boolean {
  const deps = dependencies(overrides);
  return deps.configured() && deps.mode === "active";
}

/**
 * The hold the System page shows, with its "Check again now" (active mode
 * only; null in shadow, where the page's Start is never held, and when nothing
 * is held or the planner is up).
 */
export async function plannerStartHoldForPage(
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<{ readonly reason: string; readonly until: string; readonly earlyCheck: boolean } | null> {
  const deps = dependencies(overrides);
  if (!deps.configured() || deps.mode !== "active") return null;
  const hold = readStartHold();
  if (hold === null || deps.now() >= hold.untilMs) return null;
  if (await deps.plannerUp()) return null;
  return { reason: hold.reason ?? hold.message, until: new Date(hold.untilMs).toISOString(), earlyCheck: hold.earlyAttemptUsed !== true };
}

/** The pending return, for `plannerStartRefusal`'s async callers. False anywhere the planner is not a service. */
export async function plannerComfyReturnPending(
  overrides: Partial<PlannerResidencyDependencies> = {},
): Promise<boolean> {
  const deps = dependencies(overrides);
  if (!deps.configured()) return false;
  try {
    return await deps.comfyReturnPending();
  } catch {
    return false;
  }
}

/**
 * Why the planner must not be started now, or null. The System page's Start
 * and Restart ask it before running the script, and the script run by hand
 * reads it from GET /api/system. The pass's own start asks the same rule in
 * `ensurePlannerForPass`.
 *
 * The release before a load cannot help here: it runs before the NEXT load.
 * A clip already rendering peaks near 85 GB of 121, and a planner started
 * under it maps 21 GB on top of that. Same incident, same cause, as
 * 2026-09-25 (review of the guardian, the same day).
 *
 * Synchronous, so the pending return to studio is passed in: its two async
 * callers (`GET /api/system`, `POST /api/system/service`) read it with
 * `plannerComfyReturnPending()` first.
 */
export function plannerStartRefusal(
  overrides: Partial<PlannerResidencyDependencies> = {},
  state: {
    readonly comfyReturnPending?: boolean;
    /** Active mode: a held start's refusal (`plannerStartHoldRefusal`); absent or null in shadow mode. */
    readonly startHold?: string | null;
  } = {},
): string | null {
  const deps = dependencies(overrides);
  if (!deps.configured()) return null;
  const block = plannerStartBlock(deps.activeLedgerJobs(), deps.activeLabDrivers(), state.comfyReturnPending === true);
  if (block === "comfy-policy") {
    return "The planner brain was not started: ComfyUI is still under d0, switched for a BF16 render, and the planner's 21 GB starts only once it is back under studio. "
      + "The GPU worker returns it on its own when it goes idle, and a planning pass then starts the planner.";
  }
  if (block === "renders") {
    return "The planner brain was not started: a still or a clip is rendering or queued, and the planner is released while they render (D6). "
      + "Started under a clip, its 21 GB lands on the clip's peak and can OOM-kill ComfyUI. "
      + "A planning pass starts it on its own once nothing is rendering or queued.";
  }
  if (block === "gpu") {
    return "The planner brain was not started: GPU work is running or queued, and its 21 GB start waits until the GPU ledger is empty. "
      + "A planning pass starts it on its own once the GPU is idle.";
  }
  return state.startHold ?? null;
}

/* ── r11: the Director's interpreter comes back after renders ─────────────────────────────────────────────────────── */

/*
 * THE 35B IS RESTORED AFTER A RENDER RELEASED IT (owner decision 2026-11-29: "retain the 35B as the primary semantic
 * interpreter and use the existing guarded model lifecycle management to restore it after rendering").
 *
 * Nothing new decides memory or admission: when the GPU worker reaches its idle point and the ledger has stayed empty of
 * still, clip and render-batch work for `PLANNER_RESTORE_IDLE_MS` (so a batch's next Shot never meets a reloading planner),
 * the planner is started through the same guarded start a planning pass uses (`startPlannerThroughGuardian`), which empties
 * ComfyUI in place when it must and answers "held" when the guardian refuses. Only a release FOR a render marks it (a reclaim
 * of the idle pool under memory pressure does not), a person's Stop on the System page is durable and is never overridden,
 * and it runs only while the Director's semantic interpreter is enabled. One restore at a time; a held start keeps the mark
 * and is tried again at the next idle point after the hold.
 */
export const PLANNER_RESTORE_IDLE_MS = 20_000;
const USER_STOP_KEY = "planner-residency.user-stop";
export const plannerRestore: { idleSinceMs: number | null; inFlight: Promise<PlannerRestoreOutcome> | null; lastOutcome: PlannerRestoreOutcome | null; lastAt: number | null; recheck?: ReturnType<typeof setTimeout> | null } =
  ((globalThis as { __zbPlannerRestore?: typeof plannerRestore }).__zbPlannerRestore ??= { idleSinceMs: null, inFlight: null, lastOutcome: null, lastAt: null, recheck: null });

/**
 * Record (or, with null, clear) that the planner is owed a restore. Never throws: a record that cannot be written is traced,
 * and the render it was released for goes ahead as it always did.
 */
function markPlannerRestore(workload: string | null, deps: PlannerResidencyDependencies, trace: { readonly projectId: string | null; readonly shotId: string | null; readonly jobId: string | null; readonly path: string[] }): void {
  try {
    if (workload === null) { clearPlannerRestoreObligation(); return; }
    writePlannerRestoreObligation({ version: 1, service: "planner", releasedAt: new Date(deps.now()).toISOString(), workload,
      owner: { ...deps.me(), restores: process.env.ZB_DIRECTOR_SEMANTIC === "on", instance: process.env.COCKPIT_DB_PATH ? path.dirname(process.env.COCKPIT_DB_PATH) : process.cwd() } });
  } catch (error) {
    emitTrace({ source: "model", kind: "planner.restore-unrecorded", level: "warn", ...trace,
      message: `The planner's restore after this ${workload ?? "release"} could not be recorded (${error instanceof Error ? error.message.slice(0, 160) : "unknown"}); it comes back when a planning pass or the System page starts it.` });
  }
}
/* The worker's loop ENDS at its idle point (review r11, HIGH 1), so the debounce and a guardian hold are re-checked by one timer.
   Only the real lifecycle schedules it (no overrides): a test drives the clock itself. */
function scheduleRestoreRecheck(ms: number, overrides: Partial<PlannerResidencyDependencies>): void {
  if (Object.keys(overrides).length || plannerRestore.recheck) return;
  plannerRestore.recheck = setTimeout(() => { plannerRestore.recheck = null; void restorePlannerAfterRenders().catch(() => undefined); }, Math.max(1_000, ms));
  plannerRestore.recheck.unref?.();
}
export type PlannerRestoreOutcome = "disabled" | "not-configured" | "not-needed" | "user-stopped" | "owner-alive" | "coding-mode" | "busy" | "waiting-idle" | "in-flight" | "already-up" | "started" | "held" | "refused" | "failed";

/** Whether a person stopped the planner from the System page (and has not started it since). */
export function plannerUserStopped(): boolean {
  try {
    const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(USER_STOP_KEY) as { value?: string } | undefined;
    return !!row?.value && row.value !== "0";
  } catch { return false; }
}
function writePlannerUserStop(on: boolean): void {
  try {
    if (on) { const at = new Date().toISOString(); cockpitDb().prepare("INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(USER_STOP_KEY, at, at); }
    else cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run(USER_STOP_KEY);
  } catch { /* the stop itself is not blocked by its note */ }
}
/** What the restore is doing now, for the Director's waiting state and the Brain. */
export function plannerRestoreState(overrides: Partial<PlannerResidencyDependencies> = {}): { readonly marked: boolean; readonly restoring: boolean; readonly userStopped: boolean; readonly lastOutcome: PlannerRestoreOutcome | null; readonly lastAt: string | null } {
  const deps = dependencies(overrides);
  return { marked: readPlannerRestoreObligation() !== null, restoring: plannerRestore.inFlight !== null || plannerRestoreLockHolder(deps.processAlive) !== null, userStopped: plannerUserStopped(),
    lastOutcome: plannerRestore.lastOutcome, lastAt: plannerRestore.lastAt === null ? null : new Date(plannerRestore.lastAt).toISOString() };
}
/** Called by the GPU worker at its idle point (`runGpuWorkerIteration`). Never throws; starts at most one guarded start. */
export async function restorePlannerAfterRenders(overrides: Partial<PlannerResidencyDependencies> = {}, start: typeof startPlannerThroughGuardian = startPlannerThroughGuardian): Promise<PlannerRestoreOutcome> {
  const deps = dependencies(overrides);
  const done = (outcome: PlannerRestoreOutcome) => { plannerRestore.lastOutcome = outcome; plannerRestore.lastAt = deps.now(); return outcome; };
  if (process.env.ZB_DIRECTOR_SEMANTIC !== "on") return "disabled";
  if (!deps.configured()) return "not-configured";
  const owed = readPlannerRestoreObligation();
  if (owed === null) return "not-needed";
  if (plannerUserStopped()) { clearPlannerRestoreObligation(owed); return done("user-stopped"); }
  if (plannerRestore.inFlight) return "in-flight";
  /* The process that released it restores it; another only once that one is gone (a restart, a deploy, a stopped instance). */
  const me = deps.me();
  if (!mayRestore(owed, me, deps.processAlive)) return "owner-alive";
  /* CODING mode gives the GPU to the coding model: the obligation waits for the Studio's return, and nothing is started. */
  if (deps.codingMode()) return done("coding-mode");
  if (plannerStartBlock(deps.activeLedgerJobs(), deps.activeLabDrivers()) !== null || deps.activePlanningPasses().length > 0) { plannerRestore.idleSinceMs = null; return "busy"; }
  plannerRestore.idleSinceMs ??= deps.now();
  const remaining = PLANNER_RESTORE_IDLE_MS - (deps.now() - plannerRestore.idleSinceMs);
  if (remaining > 0) { scheduleRestoreRecheck(remaining + 500, overrides); return "waiting-idle"; }
  const held = readStartHold();
  if (held !== null && deps.now() < held.untilMs) { scheduleRestoreRecheck(held.untilMs - deps.now() + 1_000, overrides); return "waiting-idle"; }
  /* This ledger is only this process's: a render another Studio process put on the shared ComfyUI is read from ComfyUI itself. */
  if (await deps.comfyBusy()) { plannerRestore.idleSinceMs = null; scheduleRestoreRecheck(60_000, overrides); return "busy"; }
  /* One restore on this machine at a time, whichever process makes it. */
  const unlock = claimPlannerRestoreLock(me, deps.now(), deps.processAlive);
  if (unlock === null) return "in-flight";
  const run = (async (): Promise<PlannerRestoreOutcome> => {
    try {
      const settle = (outcome: PlannerRestoreOutcome) => { clearPlannerRestoreObligation(owed); return done(outcome); };
      if (await deps.plannerUp()) return settle("already-up");
      /* A person's Stop pressed since the check above wins (review r11, MEDIUM 5): read again right before the launch. */
      if (plannerUserStopped()) return settle("user-stopped");
      const adopted = owed.owner.pid !== me.pid || owed.owner.startTicks !== me.startTicks;
      emitTrace({ source: "model", kind: "planner.restore", level: "info", path: ["model-residency", "planner"],
        message: adopted
          ? `Restoring the planner brain for the Director: it was released for a ${owed.workload} at ${owed.releasedAt} by a Studio process that is gone (pid ${owed.owner.pid}${owed.owner.instance ? `, ${owed.owner.instance}` : ""}), so this one restores it.`
          : "Restoring the planner brain for the Director: the renders that released it have finished.",
        meta: { releasedAt: owed.releasedAt, workload: owed.workload, ownerPid: owed.owner.pid, adopted } });
      const result = await start({ scope: "the Director's interpreter, after renders", origin: "pass" }, overrides);
      /* And after it: a Stop pressed while the guarded start ran is honoured by stopping what the restore started. */
      if (result.kind === "started" && plannerUserStopped()) { await stopPlannerReleasingClients(deps, "stopped").catch(() => undefined); return settle("user-stopped"); }
      if (result.kind === "started") return settle("started");
      if (result.kind === "refused") return settle("refused");
      scheduleRestoreRecheck(60_000, overrides);
      return done("held");
    } catch (error) {
      emitTrace({ source: "model", kind: "planner.restore-failed", level: "warn", message: `Restoring the planner brain failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown"}`, path: ["model-residency", "planner"] });
      return done("failed");
    } finally { unlock(); plannerRestore.inFlight = null; plannerRestore.idleSinceMs = null; }
  })();
  plannerRestore.inFlight = run;
  return run;
}
