import "server-only";
import { inspectTrainingRestorePair } from "@/lib/training/training-continuation-server";
import { trainingContinuation } from "@/lib/training/training-continuation";

import { randomUUID } from "node:crypto";
import path from "node:path";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { cockpitDb } from "@/lib/server/sqlite";
import { emitTrace } from "@/lib/trace/runtime";
import { telemetryDeadLetter } from "@/lib/qa/intelligence";
import {
  activeTrainingJob,
  createTrainingJob,
  currentWorkerGeneration,
  getJob,
  heartbeatJob,
  mergeJobResultStrict,
  requestStopJob,
  trainingJobsForRun,
  updateJob,
  updateJobStrict,
  type JobRecord,
  type StrictJobWriteFence,
} from "@/lib/projects/gpu-job-store";
import { reserveHeavyGpuForWorker, type HeavyGpuLease } from "@/lib/projects/gpu-busy";
import {
  ExternalTrainerRefusal,
  prepareExternalTrainer,
  type ExternalTrainerPrepared,
} from "@/lib/projects/model-residency";
import { readComfyMemoryPolicy } from "@/lib/lab/comfy-runtime-policy-server";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  captionCarriesTrigger,
  trainingProgressLabel,
  type TrainingProgressView,
  type TrainingRunStatus,
  type TrainingStopMode,
} from "@/lib/training/training-contract";
import { TRAINING_RECIPES, trainingRecipe, type TrainingRecipe } from "@/lib/training/training-recipes";
import { trainerBackend, trainerBackendViews, trainersDir } from "@/lib/training/trainer-backends";
import {
  TrainerLaunchError,
  launchTrainerSupervisor,
  reapOrphanTrainer,
  supervisorAlive,
  type TrainerLaunch,
} from "@/lib/training/trainer-process-server";
import {
  RUN_FILES,
  archiveLaunchFiles,
  checkpointFilesOnDisk,
  inspectCheckpoint,
  readDone,
  readJsonlFrom,
  readMemorySeries,
  readProgress,
  readResult,
  readRunJson,
  streamSummary,
  trainingRunDir,
  writeRunJson,
  writeStopRequest,
  type InspectedCheckpoint,
} from "@/lib/training/training-run-files";
import type { TrainingSampleRow, TrainingSeriesRow } from "@/lib/training/training-live";
import { AdapterImportError, adapterTrainersDir, importAdapter, parseAdapterImportRequest } from "@/lib/adapters/adapter-import-server";
import {
  TrainingPreflightError,
  materializeTrainingRun,
  preflightTrainingRun,
} from "@/lib/training/training-materialize-server";
import {
  insertTrainingRunInCurrentTransaction,
  listTrainingRuns,
  readTrainingRun,
  readTrainingRunForWrite,
  requeueTrainingRunInCurrentTransaction,
  setTrainingRunStatus,
  writeTrainingRunRecord,
  type TrainingRunRow,
} from "@/lib/training/training-run-store";
import { trainingSetSnapshotForWrite } from "@/lib/training/training-set-store";
import { readFrozenTrainingSetAudit } from "@/lib/training/training-set-audit-server";
import { parsePreviewPlan, previewSupervisorSpec, type PreviewPlan } from "@/lib/training/training-preview-plan";
import { resolveFfmpeg } from "@/lib/comfy/ffmpeg";

/**
 * A TRAINING RUN, ADMITTED LIKE A RENDER (issue #181, Phase 2).
 *
 * The owner, 2026-09-28: "can we do the long training later once we know it
 * will work so we can continue on the other things?" So a training run must
 * not need the studio taken down. It is a `training` Run on the ONE GPU
 * ledger, claimed by the ONE GPU worker (render-job-server's loop dispatches
 * it here; there is no second claim loop), and it holds the shared heavy slot
 * (`ltx-slot`, owner `training:<jobId>`) from before the guardian runs until
 * its trainer has exited, renewing it every few seconds, far inside the slot's
 * 20-minute staleness. While it holds the slot every render, Lab Run and
 * direct route waits or is refused (TRAINING_BUSY), and /api/queue lists it
 * as a GPU row that the Spark's sync guard refuses a deploy over.
 *
 * In order, for one attempt (the first start, or a resume):
 *   1. the slot, waited for like any worker's (a queued stop ends it here);
 *      from here until the launch, the artist's Stop is read again after
 *      every step that can take a while (the slot, the preflight, the
 *      guardian, the folder, the last line before the spawn), and a Stop seen
 *      at any of them settles the attempt without starting the trainer;
 *   2. the preflight (trainer, pinned commit, base transformer against its
 *      models.tsv pin, run folder state, every train item's bytes) with
 *      nothing touched, so a run that cannot start never disturbs the studio;
 *   3. the guardian's `external-trainer` row (planner released, ComfyUI
 *      restarted empty under its own policy, the pool checked against G0); a
 *      refusal fails the attempt with the row's sentence, and nothing re-admits;
 *   4. the run folder written from hash-bound bytes (or re-checked, to resume);
 *   5. the supervisor launched in a systemd scope of its own, the launch
 *      written ahead of the spawn and recorded after it, so a Next that dies
 *      in between is re-attached to, not relaunched;
 *   6. watched: progress, the stop request, the supervisor's liveness;
 *   7. settled on the supervisor's DONE: exit code and outcome, every
 *      checkpoint ON DISK hashed and key-checked by the Cockpit itself, the
 *      Training Run record written, the slot released.
 *
 * A NEXT RESTART in the middle loses nothing. The trainer is not Next's child.
 * The dead worker's lease lapses, the next worker's claim takes ONLY this Run
 * (claimNextGpuJob), and this runner, finding the launch in the Run's result,
 * re-attaches: the supervisor alive (pid, start tick and command line all
 * matching) is watched again; one that finished is settled; one that died
 * without a DONE line is an orphan whose trainer is reaped by its recorded
 * process group, and the attempt fails.
 *
 * Starting and resuming are commands an artist gives by pressing a labelled
 * button (the Lab's Training tab, POST /api/training/runs and .../resume).
 * Nothing starts one on its own (tests/training-authority.test.mjs).
 */

const HEARTBEAT_MS = 5_000;
const POLL_MS = 2_000;
const SLOT_WAIT_MS = 2_000;

/**
 * Where the supervisor's MemAvailable watchdog reads memory. The Cockpit's
 * spec names no `meminfoPath`, so the supervisor reads /proc/meminfo
 * (scripts/trainer/trainer_supervisor.py), and nothing here changes that.
 *
 * A TEST's supervisor must not read this machine's pool. On 2026-11-20 the
 * Spark held the planner and ComfyUI resident, MemAvailable sat at 4-11 GiB
 * against the 8 GiB floor, and the watchdog killed the fake trainer in every
 * training test that ran the real supervisor. So under `node --test` only,
 * ZB_TEST_TRAINER_MEMINFO (tests/setup.mjs) names a meminfo file of the
 * test's own. Both are required, as for ZB_TEST_PROJECT_DATA_DIR
 * (lib/projects/store-data-dir.ts): the variable alone must never move a real
 * trainer's watchdog off the real pool. Unlike the data dir, falling back is
 * the safe direction here (the watchdog reads the real pool), so a stray
 * variable outside a test is ignored rather than thrown on.
 */
export function supervisorMeminfoOverride(env: NodeJS.ProcessEnv = process.env): { readonly meminfoPath?: string } {
  const requested = env.ZB_TEST_TRAINER_MEMINFO?.trim();
  return requested && env.NODE_TEST_CONTEXT ? { meminfoPath: requested } : {};
}

export class TrainingRequestError extends Error {
  readonly status: number;
  readonly code: string;
  /** Every reason, when there is more than one (a preview plan's cells), each in its own words. */
  readonly refusals: readonly { readonly code: string; readonly message: string; readonly cellIndex?: number }[] | null;
  constructor(message: string, status = 400, code = "training-refused", refusals: TrainingRequestError["refusals"] = null) {
    super(message);
    this.name = "TrainingRequestError";
    this.status = status;
    this.code = code;
    this.refusals = refusals;
  }
}

/* ------------------------------------------------------------ stop mode */

const STOP_MODE_KEY = (jobId: string) => `training.stop-mode:${jobId}`;

function writeStopMode(jobId: string, mode: TrainingStopMode): void {
  cockpitDb().prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(STOP_MODE_KEY(jobId), mode, new Date().toISOString());
}

/** A stop without a mode (the queue's kill switch) is a stop at the next checkpoint: it keeps the work. */
function readStopMode(jobId: string): TrainingStopMode {
  const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(STOP_MODE_KEY(jobId)) as { value?: string } | undefined;
  return row?.value === "now" ? "now" : "checkpoint";
}

/* ------------------------------------------------------------ the commands */

export function recipeDigest(recipe: TrainingRecipe): string {
  return stableJsonSha256(recipe);
}

function hostRefusal(): string | null {
  return currentRuntimePolicy().id === "dgx-spark"
    ? null
    : "Training runs only on the DGX Spark (host scope, issue #181). Nothing was queued.";
}

export interface StartTrainingInput {
  readonly setId: string;
  readonly recipeId: string;
  readonly backendId?: string;
  /** The Train sheet's preview plan, as sent (parsed and refused here); absent or null: no previews. */
  readonly previewPlan?: unknown;
  /** Optional selected audit identity; the server verifies it. Missing/stale/unavailable evidence is advisory. */
  readonly setAuditSha256?: unknown;
}

/** The plan's digest: SHA-256 of its stable JSON, frozen beside it (Training Studio B8). */
export function previewPlanDigest(plan: PreviewPlan): string {
  return stableJsonSha256(plan);
}

/**
 * START: the Training tab's labelled button, and nothing else. Freezes the
 * set's snapshot and digest and the recipe into a new Training Run and queues
 * its first attempt, in one transaction. Refused (and nothing queued) when:
 * this is not the Spark; the recipe or backend is unknown or not built; the
 * set has no train item; a train item's caption lacks the trigger (a set can
 * only hold such an item as held out or dropped, but a trigger edit is checked
 * again here); another training Run is on the ledger.
 */
export async function startTrainingRun(input: StartTrainingInput): Promise<{ readonly run: TrainingRunRow; readonly job: JobRecord }> {
  const host = hostRefusal();
  if (host) throw new TrainingRequestError(host, 409, "training-host");
  const recipe = trainingRecipe(input.recipeId);
  if (!recipe) throw new TrainingRequestError("Pick one of the listed recipes.", 400, "training-recipe");
  const backend = trainerBackend(input.backendId ?? recipe.backend);
  if (!backend || backend.id !== recipe.backend) throw new TrainingRequestError("That recipe runs on its own trainer only.", 400, "training-backend");
  if (backend.status !== "built") throw new TrainingRequestError(backend.notBuiltReason ?? "That trainer is not built.", 409, "training-backend");
  const frozen = trainingSetSnapshotForWrite(input.setId);
  if (!frozen) throw new TrainingRequestError("No such training set.", 404, "training-set-missing");
  const train = frozen.snapshot.items.filter((item) => item.role === "train");
  if (train.length === 0) throw new TrainingRequestError("The set has no item marked train.", 409, "training-empty");
  const untriggered = train.find((item) => !captionCarriesTrigger(item.caption, frozen.snapshot.trigger));
  if (untriggered) {
    throw new TrainingRequestError(
      `Item ${untriggered.position}'s caption does not carry the trigger "${frozen.snapshot.trigger}". Type it into the caption; the Cockpit never adds it.`,
      409,
      "training-trigger",
    );
  }
  const clips = train.filter((item) => item.kind === "take-clip");
  if (clips.length && !recipe.clipFrames) {
    throw new TrainingRequestError(`${recipe.label} trains stills only; the set marks ${clips.length} clip(s) to train. Mark them held out, or pick a clips recipe.`, 409, "training-recipe");
  }
  // The preview plan: the artist's judging words and seeds, checked against THIS set, frozen with its digest.
  const parsed = parsePreviewPlan(input.previewPlan, { trigger: frozen.snapshot.trigger, trainCaptions: train.map((item) => item.caption) });
  if (parsed.refusals.length) {
    throw new TrainingRequestError(parsed.refusals.map((refusal) => refusal.message).join(" "), 400, parsed.refusals[0].code, parsed.refusals);
  }
  const previewPlan = parsed.plan;
  const runId = randomUUID();
  const jobId = randomUUID();
  const runDir = trainingRunDir(runId);
  const digest = recipeDigest(recipe);
  // Bind only the artist-selected report, against the same frozen inputs as the
  // Run. Later Set edits, including while this read waits, do not change these
  // validated inputs. The reader never audits, selects a newer report or refuses Start.
  const setAudit = await readFrozenTrainingSetAudit(input.setAuditSha256, input.setId, frozen.digest, digest);
  let created: JobRecord;
  try {
    created = createTrainingJob({
      id: jobId,
      runId,
      payload: {
        operation: "training@1",
        runId,
        mode: "start",
        setId: input.setId,
        setDigest: frozen.digest,
        recipeId: recipe.id,
        recipeVersion: recipe.version,
        recipeDigest: digest,
        backendId: backend.id,
        subjectName: frozen.snapshot.subjectName,
        previewPlanDigest: previewPlan ? previewPlanDigest(previewPlan) : null,
        setAudit,
      },
      initialize: (job) => insertTrainingRunInCurrentTransaction({
        runId, setId: input.setId, setDigest: frozen.digest, manifest: frozen.snapshot, recipe, recipeDigest: digest,
        backendId: backend.id, runDir, previewPlan, previewPlanDigest: previewPlan ? previewPlanDigest(previewPlan) : null, setAudit,
      }, job.createdAt),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "ACTIVE_JOB_EXISTS") {
      throw new TrainingRequestError("A training run is already queued or training; one runs at a time.", 409, "training-active");
    }
    throw error;
  }
  emitTrace({
    source: "ledger", kind: "training.queued", level: "info",
    message: `Training ${frozen.snapshot.subjectName} queued: ${recipe.label}, dataset ${frozen.digest.slice(0, 12)}`,
    jobId, path: ["browser", "next-api", "ledger"], meta: { runId, recipe: recipe.id, setDigest: frozen.digest, trainItems: train.length },
  });
  return { run: readTrainingRunForWrite(runId)!, job: created };
}

/**
 * RESUME: the labelled Resume button on a stopped (or failed) run with a
 * checkpoint. The same run folder, the same frozen dataset and recipe;
 * ai-toolkit resumes from the newest checkpoint in it. This is the one path
 * that trains in a folder that is not empty, and it says so.
 */
export function resumeTrainingRun(runId: string): { readonly run: TrainingRunRow; readonly job: JobRecord } {
  const host = hostRefusal();
  if (host) throw new TrainingRequestError(host, 409, "training-host");
  const run = readTrainingRunForWrite(runId);
  if (!run) throw new TrainingRequestError("No such training run.", 404, "training-run-missing");
  if (run.status !== "stopped" && run.status !== "failed") {
    throw new TrainingRequestError(`This run is ${run.status}; only a stopped or failed run is resumed.`, 409, "training-run-state");
  }
  const jobId = randomUUID();
  let created: JobRecord;
  try {
    created = createTrainingJob({
      id: jobId,
      runId,
      payload: {
        operation: "training@1",
        runId,
        mode: "resume",
        setId: run.setId,
        setDigest: run.setDigest,
        recipeId: run.recipeId,
        recipeVersion: run.recipeVersion,
        recipeDigest: run.recipeDigest,
        backendId: run.backendId,
        subjectName: run.subjectName,
        ...(Object.prototype.hasOwnProperty.call(run.record, "setAudit") ? { setAudit: run.record.setAudit } : {}),
      },
      initialize: (job) => requeueTrainingRunInCurrentTransaction(runId, job.createdAt),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "ACTIVE_JOB_EXISTS") {
      throw new TrainingRequestError("A training run is already queued or training; one runs at a time.", 409, "training-active");
    }
    if (error instanceof Error && /Only a stopped or failed/.test(error.message)) {
      throw new TrainingRequestError(error.message, 409, "training-run-state");
    }
    throw error;
  }
  return { run: readTrainingRunForWrite(runId)!, job: created };
}

/**
 * STOP: at the next checkpoint (the default, and the queue's kill switch), or
 * now (the work since the last checkpoint is lost; resume starts from it). A
 * queued attempt is stopped at once, since no worker holds it.
 */
export function stopTrainingRun(runId: string, mode: TrainingStopMode): { readonly run: TrainingRunRow | null; readonly job: JobRecord | null } {
  const job = trainingJobsForRun(runId).find((entry) => ["admitting", "queued", "claimed", "running"].includes(entry.status)) ?? null;
  if (!job) throw new TrainingRequestError("This run has nothing queued or training to stop.", 409, "training-run-state");
  writeStopMode(job.id, mode);
  if (job.status === "queued") {
    const stopped = updateJob(job.id, { status: "stopped", lastError: "Stopped before it started.", finishedAt: new Date().toISOString() });
    if (stopped?.status === "stopped") {
      setTrainingRunStatus(runId, "stopped");
      return { run: readTrainingRunForWrite(runId), job: stopped };
    }
  }
  return { run: readTrainingRunForWrite(runId), job: requestStopJob(job.id) };
}

/* ------------------------------------------------------------ the views */

export interface TrainingRunView {
  readonly run: TrainingRunRow;
  readonly status: TrainingRunStatus;
  readonly attempts: readonly {
    readonly jobId: string;
    /** The supervisor launch this attempt ran (its per-launch files and its lines in the streams), and how it settled. */
    readonly launchId: string | null;
    readonly outcome: string | null;
    readonly mode: string;
    readonly status: string;
    readonly stopRequested: boolean;
    readonly lastError: string | null;
    readonly createdAt: string;
    readonly startedAt: string | null;
    readonly finishedAt: string | null;
  }[];
  readonly active: {
    readonly jobId: string;
    readonly status: string;
    readonly phase: string | null;
    readonly progress: TrainingProgressView | null;
    readonly label: string;
    readonly stopMode: TrainingStopMode | null;
  } | null;
}

function progressOf(job: JobRecord): TrainingProgressView | null {
  const progress = job.result.progress;
  return progress && typeof progress === "object" ? progress as TrainingProgressView : null;
}

/** A read: it reads the ledger and the run row, and changes nothing. */
export function trainingRunView(run: TrainingRunRow): TrainingRunView {
  const jobs = trainingJobsForRun(run.runId);
  const live = jobs.find((job) => ["admitting", "queued", "claimed", "running"].includes(job.status)) ?? null;
  const progress = live ? progressOf(live) : null;
  const status: TrainingRunStatus = live?.stopRequested ? "stopping" : run.status;
  return Object.freeze({
    run,
    status,
    attempts: Object.freeze(jobs.map((job) => Object.freeze({
      jobId: job.id,
      launchId: typeof (job.result.launch as { launchId?: unknown } | undefined)?.launchId === "string" ? (job.result.launch as { launchId: string }).launchId : null,
      outcome: typeof job.result.outcome === "string" ? job.result.outcome : null,
      mode: typeof job.payload.mode === "string" ? job.payload.mode : "start",
      status: job.status,
      stopRequested: job.stopRequested,
      lastError: job.lastError,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    }))),
    active: live ? Object.freeze({
      jobId: live.id,
      status: live.status,
      phase: typeof live.result.phase === "string" ? live.result.phase : null,
      progress,
      label: trainingProgressLabel(run.subjectName, progress, live.status),
      stopMode: live.stopRequested ? readStopModeForView(live.id) : null,
    }) : null,
  });
}

function readStopModeForView(jobId: string): TrainingStopMode {
  try {
    return readStopMode(jobId);
  } catch {
    return "checkpoint";
  }
}

export function readTrainingRunView(runId: string): TrainingRunView | null {
  const run = readTrainingRun(runId);
  return run ? trainingRunView(run) : null;
}

export function listTrainingRunViews(limit = 30): readonly TrainingRunView[] {
  return Object.freeze(listTrainingRuns(limit).map(trainingRunView));
}

/** What the Training tab needs to draw its pickers. */
export function trainingOffers() {
  return Object.freeze({
    recipes: TRAINING_RECIPES,
    backends: trainerBackendViews(),
    host: currentRuntimePolicy().id,
    hostRefusal: hostRefusal(),
    active: activeTrainingJob()?.resourceId ?? null,
  });
}

/** The queue row's words for a training attempt: "Training Bandwidth · step 120 of 1000". */
export function trainingQueueLabel(job: JobRecord): string {
  const subject = typeof job.payload.subjectName === "string" ? job.payload.subjectName : "a subject";
  return trainingProgressLabel(subject, progressOf(job), job.status);
}

/** What the queue's training row carries beside its words (Training Studio B17), from the ledger row alone. */
export function trainingQueueFacts(job: JobRecord): { readonly runId: string | null; readonly subjectName: string; readonly label: string; readonly phase: string | null; readonly step: number | null; readonly maxSteps: number | null; readonly status: string } {
  const progress = progressOf(job);
  return Object.freeze({
    runId: job.resourceId ?? null,
    subjectName: typeof job.payload.subjectName === "string" ? job.payload.subjectName : "",
    label: trainingQueueLabel(job),
    phase: progress?.phase ?? (typeof job.result.phase === "string" ? job.result.phase : null),
    step: progress ? progress.step : null,
    maxSteps: progress ? progress.maxSteps : null,
    status: job.status,
  });
}

/* ------------------------------------------------------------ the runner */

export interface TrainingRunnerContext {
  readonly workerName: string;
  readonly owner: string;
  readonly generation: number;
  readonly leaseMs: number;
}

export interface TrainingRunnerDependencies {
  reserve(jobId: string, label: string, slotOwnerId: string, fence: StrictJobWriteFence): { admitted: true; lease: HeavyGpuLease } | { admitted: false; reason: string };
  preflight: typeof preflightTrainingRun;
  prepare: typeof prepareExternalTrainer;
  materialize: typeof materializeTrainingRun;
  launch: typeof launchTrainerSupervisor;
  supervisorAlive: typeof supervisorAlive;
  reapOrphan: typeof reapOrphanTrainer;
  readComfyAfter(): Promise<Record<string, unknown>>;
  /** The adapter registry's one writer (lib/adapters/adapter-import-server.ts): each checkpoint becomes a candidate (B16). */
  importAdapter: typeof importAdapter;
  sleep(ms: number): Promise<void>;
  readonly heartbeatMs: number;
  readonly pollMs: number;
  readonly slotWaitMs: number;
}

const DEFAULTS: TrainingRunnerDependencies = {
  reserve: (jobId, label, slotOwnerId, fence) => reserveHeavyGpuForWorker(jobId, label, Date.now(), slotOwnerId, fence),
  preflight: preflightTrainingRun,
  prepare: prepareExternalTrainer,
  materialize: materializeTrainingRun,
  launch: launchTrainerSupervisor,
  supervisorAlive,
  reapOrphan: reapOrphanTrainer,
  readComfyAfter: async () => {
    const policy = await readComfyMemoryPolicy();
    return { policy: policy.id, argv: policy.argv, observedAt: policy.observedAt };
  },
  importAdapter,
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  heartbeatMs: HEARTBEAT_MS,
  pollMs: POLL_MS,
  slotWaitMs: SLOT_WAIT_MS,
};

/** The heavy slot's owner id for a training attempt: stable across worker generations, so a re-attach renews it. */
export function trainingSlotOwner(jobId: string): string {
  return `training:${jobId}`;
}

class Detached extends Error {
  constructor() {
    super("The GPU worker no longer owns this training attempt; the trainer is left running for the worker that does.");
  }
}

function parseLaunch(value: unknown): TrainerLaunch | null {
  if (!value || typeof value !== "object") return null;
  const launch = value as Record<string, unknown>;
  return typeof launch.pid === "number" && typeof launch.launchId === "string" && typeof launch.runDir === "string"
    ? launch as unknown as TrainerLaunch
    : null;
}

type Outcome =
  | "completed" | "stopped-at-checkpoint" | "stopped" | "watchdog-memory" | "oom" | "killed" | "error"
  | "supervisor-signalled" | "spawn-failed" | "orphaned" | "refused" | "stopped-before-start";

function statusFor(outcome: Outcome): { job: "succeeded" | "stopped" | "failed"; run: "succeeded" | "stopped" | "failed" } {
  if (outcome === "completed") return { job: "succeeded", run: "succeeded" };
  if (outcome === "stopped-at-checkpoint" || outcome === "stopped" || outcome === "stopped-before-start") return { job: "stopped", run: "stopped" };
  return { job: "failed", run: "failed" };
}

const OUTCOME_SENTENCES: Readonly<Record<Outcome, string>> = Object.freeze({
  completed: "Trained every step and saved the final checkpoint.",
  "stopped-at-checkpoint": "Stopped after a checkpoint landed, as asked. Resume trains on from it.",
  stopped: "Stopped now, as asked. Resume trains on from the last checkpoint.",
  "watchdog-memory": "The supervisor's watchdog killed the trainer: the pool's MemAvailable fell below the floor.",
  oom: "The trainer ran out of memory.",
  killed: "The trainer was killed by a signal nobody here sent (the kernel's OOM killer is the likeliest).",
  error: "The trainer exited without finishing.",
  "supervisor-signalled": "The supervisor was signalled and stopped the trainer.",
  "spawn-failed": "The trainer could not be started.",
  orphaned: "The supervisor died without finishing; its trainer was reaped by its recorded process group.",
  refused: "Refused before anything was started.",
  "stopped-before-start": "Stopped before the trainer started.",
});

/**
 * One training attempt, from claim to settlement. Called by the GPU worker's
 * loop (render-job-server `runGpuJob`) for a claimed `training` Run.
 */
export async function runTrainingJob(
  job: JobRecord,
  context: TrainingRunnerContext,
  overrides: Partial<TrainingRunnerDependencies> = {},
): Promise<void> {
  const deps: TrainingRunnerDependencies = { ...DEFAULTS, ...overrides };
  const fence: StrictJobWriteFence = { workerName: context.workerName, owner: context.owner, generation: context.generation };
  const runId = job.resourceId ?? "";
  const run = readTrainingRunForWrite(runId);
  const nowIso = () => new Date().toISOString();
  if (!run) {
    updateJobStrict(job.id, { status: "failed", lastError: "This training attempt names no Training Run.", finishedAt: nowIso() }, fence);
    return;
  }
  const mode = job.payload.mode === "resume" ? "resume" : job.payload.mode === "extend" ? "extend" : "start";
  const running = updateJobStrict(job.id, {
    status: "running", startedAt: job.startedAt ?? nowIso(), leaseOwner: context.owner, workerGeneration: context.generation,
  }, fence);
  if (!running) return;
  setTrainingRunStatus(runId, "running");

  let lost = false;
  let lease: HeavyGpuLease | null = null;
  let leaseKept = false;
  const beat = setInterval(() => {
    if (!heartbeatJob(job.id, context.workerName, context.owner, context.generation, context.leaseMs)) lost = true;
    if (currentWorkerGeneration(context.workerName) !== context.generation) lost = true;
    if (lease && !lease.renew(Date.now())) lost = true;
  }, deps.heartbeatMs);
  beat.unref?.();
  const assertLive = () => {
    if (lost) throw new Detached();
  };
  /* The artist's Stop (or the queue's kill switch), read from the ledger, never from this worker's memory. */
  const stopRequested = () => Boolean(getJob(job.id)?.stopRequested);
  const merge = (patch: Record<string, unknown>) => {
    if (!mergeJobResultStrict(job.id, patch, fence)) {
      lost = true;
      throw new Detached();
    }
  };
  const settle = async (outcome: Outcome, patch: { detail?: string | null; record?: Record<string, unknown>; result?: Record<string, unknown> } = {}) => {
    const status = statusFor(outcome);
    const record = { ...(patch.record ?? (readTrainingRunForWrite(runId)?.record ?? {})) };
    writeTrainingRunRecord(runId, status.run, record);
    const detail = patch.detail ?? null;
    const message = detail ? `${OUTCOME_SENTENCES[outcome]} ${detail}` : OUTCOME_SENTENCES[outcome];
    updateJobStrict(job.id, {
      status: status.job,
      lastError: status.job === "succeeded" ? null : message,
      result: { ...(getJob(job.id)?.result ?? {}), ...(patch.result ?? {}), outcome, outcomeSentence: message, phase: "settled" },
      finishedAt: nowIso(),
    }, fence);
    /* The stop mode belonged to this attempt only. */
    cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run(STOP_MODE_KEY(job.id));
    emitTrace({
      source: "ledger", kind: `training.${status.job}`, level: status.job === "succeeded" ? "good" : status.job === "stopped" ? "warn" : "error",
      message: `Training ${run.subjectName}: ${message}`, jobId: job.id, path: ["gpu-worker", "trainer"], meta: { runId, outcome },
    });
  };

  try {
    // 1. The heavy slot, as any worker waits for it.
    const label = `Training ${run.subjectName}`;
    for (;;) {
      const reservation = deps.reserve(job.id, label, trainingSlotOwner(job.id), fence);
      if (reservation.admitted) {
        lease = reservation.lease;
        break;
      }
      assertLive();
      if (getJob(job.id)?.stopRequested && !parseLaunch(getJob(job.id)?.result.launch) && !getJob(job.id)?.result.launching) {
        await settle("stopped-before-start", { detail: "It was still waiting for the GPU." });
        return;
      }
      await deps.sleep(deps.slotWaitMs);
    }

    const current = getJob(job.id) ?? job;
    let launch = parseLaunch(current.result.launch);
    const launching = current.result.launching && typeof current.result.launching === "object"
      ? current.result.launching as { launchId?: string }
      : null;

    if (!launch && launching?.launchId) {
      // A launch was written ahead but never recorded: the worker died between the two.
      const written = await readRunJson(run.runDir, RUN_FILES.supervisorPid);
      if (written && written.launchId === launching.launchId && typeof written.pid === "number") {
        launch = {
          launchId: launching.launchId, runDir: run.runDir, pid: written.pid,
          startTicks: typeof written.startTicks === "number" ? written.startTicks : null,
          scope: "unknown", unit: null, script: String(written.script ?? ""), scriptSha256: "", launchedAt: String(written.startedAt ?? ""),
        };
        merge({ launch, reattachedFromWriteAhead: true });
      } else if (!(await readDone(run.runDir, launching.launchId))) {
        const trainer = await readRunJson(run.runDir, RUN_FILES.trainer);
        const reaped = trainer && trainer.launchId === launching.launchId && typeof trainer.pid === "number" && typeof trainer.pgid === "number"
          ? deps.reapOrphan({ pid: trainer.pid, pgid: trainer.pgid, startTicks: typeof trainer.startTicks === "number" ? trainer.startTicks : null })
          : "gone";
        await settle("orphaned", { detail: `The launch was written ahead and never confirmed (trainer ${reaped}).`, record: await attemptRecord(run, job, mode, null, { outcome: "orphaned" }) });
        return;
      }
    }

    if (!launch) {
      if (stopRequested()) {
        await settle("stopped-before-start", { detail: "Nothing had been started." });
        return;
      }
      const backend = trainerBackend(run.backendId);
      if (!backend) {
        await settle("refused", { detail: `The run names the trainer ${run.backendId}, which this Cockpit does not know.` });
        return;
      }
      // 2. The preflight: nothing touched yet.
      merge({ phase: "preflight" });
      let preflight;
      try {
        preflight = await deps.preflight(run, backend, trainersDir(), mode);
      } catch (error) {
        if (error instanceof TrainingPreflightError) {
          await settle("refused", { detail: error.message, result: { refusal: { stage: "preflight", code: error.code, message: error.message } } });
          return;
        }
        throw error;
      }
      assertLive();
      // A Stop pressed during the preflight: the guardian is never asked, so ComfyUI and the planner are left as they are.
      if (stopRequested()) {
        await settle("stopped-before-start", { detail: "It was stopped during the preflight; the guardian was never asked, so ComfyUI and the planner were left as they were." });
        return;
      }
      // 3. The guardian's external-trainer row.
      merge({ phase: "guardian" });
      let prepared: ExternalTrainerPrepared;
      try {
        prepared = await deps.prepare({ jobId: job.id, runId, frames: preflight.frames, assertLive });
      } catch (error) {
        if (error instanceof ExternalTrainerRefusal) {
          await settle("refused", {
            detail: error.message,
            result: { refusal: { stage: "guardian", requirement: error.requirementId, guardianStage: error.stage, message: error.message, evidence: error.evidence } },
            record: await attemptRecord(run, job, mode, null, { outcome: "refused", guardian: { refused: true, stage: error.stage, message: error.message } }),
          });
          return;
        }
        throw error;
      }
      assertLive();
      const guardian = {
        requirement: prepared.requirementId,
        planner: prepared.planner.action,
        comfyRestart: { id: prepared.comfyRestart.id, policy: prepared.comfyRestart.policy.id, seconds: prepared.comfyRestart.seconds, setBy: prepared.comfyRestart.setBy },
        host: prepared.host,
      };
      /*
       * A Stop pressed while the guardian worked (the planner's release alone
       * can wait half an hour for a planning pass): no folder is written and
       * nothing is launched. What the guardian already did is in the record.
       */
      if (stopRequested()) {
        await settle("stopped-before-start", {
          detail: mode === "resume"
            ? "It was stopped while the guardian emptied the pool; the run folder was left as the last attempt left it, and no trainer was launched."
            : "It was stopped while the guardian emptied the pool; no run folder was written and no trainer was launched.",
          result: { guardian },
          record: await attemptRecord(run, job, mode, null, { outcome: "stopped-before-start", guardian }),
        });
        return;
      }
      merge({ phase: "materializing", guardian });
      // 4. The run folder.
      let materialized;
      try {
        if (mode === "resume") {
          const previous = (await readRunJson(run.runDir, RUN_FILES.supervisorPid))?.launchId;
          if (typeof previous === "string" && previous) await archiveLaunchFiles(run.runDir, previous);
        }
        materialized = await deps.materialize(run, backend, preflight);
      } catch (error) {
        if (error instanceof TrainingPreflightError) {
          await settle("refused", { detail: error.message, result: { refusal: { stage: "materialize", code: error.code, message: error.message } } });
          return;
        }
        throw error;
      }
      assertLive();
      // 5. The launch, written ahead.
      const launchId = job.id;
      await writeRunJson(run.runDir, RUN_FILES.spec, {
        version: 1,
        launchId,
        runId,
        argv: materialized.continuationRestore
          ? [preflight.install.python, path.join(run.runDir, "continuation-bootstrap.py"), "run", preflight.install.entry, materialized.configPath, materialized.continuationRestore.guardPath, materialized.continuationRestore.execution.guardSha256]
          : backend.argv(preflight.install, materialized.configPath),
        ...(materialized.continuationRestore ? { continuation: materialized.continuationRestore.execution } : {}),
        cwd: preflight.install.cwd,
        env: backend.env(preflight.install),
        parser: backend.parser,
        progressDesc: materialized.config.progressDesc,
        maxSteps: materialized.config.maxSteps,
        checkpointDir: materialized.config.checkpointDir,
        checkpointPrefix: materialized.config.checkpointPrefix,
        referenceLora: preflight.reference.present ? preflight.reference.path : null,
        watchdogGiB: 8,
        // Absent in production: the watchdog reads /proc/meminfo. A test's own file under node --test only.
        ...supervisorMeminfoOverride(),
        sampleIntervalS: 1,
        stopGraceS: [20, 10],
        saveSettleS: 120,
        // The frozen plan's cells and preview steps: a checkpoint stop waits for that checkpoint's previews (B5).
        previews: previewSupervisorSpec(run.previewPlan, run.recipe),
        // Where ai-toolkit's sampler writes its previews (<save root>/samples), watched and hashed by the supervisor.
        samplesDir: path.join(materialized.config.checkpointDir, "samples"),
        // nvidia-smi at 1 Hz (nvsmi.jsonl); ZB_NVIDIA_SMI points a machine without it, or a test, elsewhere.
        nvidiaSmi: process.env.ZB_NVIDIA_SMI?.trim() || "nvidia-smi",
        // A preview is a 9-frame clip (§8cj); the supervisor takes its frame 0 with this ffmpeg.
        ffmpeg: await resolveFfmpeg().catch(() => "ffmpeg"),
      });
      merge({ phase: "launching", launching: { launchId, at: nowIso() } });
      const recordBase = await attemptRecord(run, job, mode, null, {
        guardian,
        preflight: {
          provenance: preflight.provenance,
          base: preflight.base,
          reference: preflight.reference,
          frames: preflight.frames,
          dataset: materialized.dataset,
          configSha256: materialized.configSha256,
          ...(materialized.continuationRestore ? { continuation: materialized.continuationRestore.execution } : {}),
          configTemplateSha256: materialized.configTemplateSha256,
          previewPlanDigest: run.previewPlanDigest,
        },
      });
      writeTrainingRunRecord(runId, "running", recordBase);
      // The last line before the spawn: a Stop pressed while the folder was written launches nothing.
      if (stopRequested()) {
        await settle("stopped-before-start", {
          detail: `It was stopped after its run folder was ${mode === "resume" ? "checked" : "written"}; the trainer was never launched.`,
          record: await attemptRecord(run, job, mode, null, { outcome: "stopped-before-start" }),
        });
        return;
      }
      try {
        launch = await deps.launch({ runDir: run.runDir, launchId, unitSuffix: `${runId.slice(0, 8)}-${launchId.slice(0, 8)}` });
      } catch (error) {
        if (error instanceof TrainerLaunchError) {
          await settle("spawn-failed", { detail: error.message });
          return;
        }
        throw error;
      }
      merge({ phase: "training", launch });
      emitTrace({
        source: "ledger", kind: "training.launched", level: "info",
        message: `Training ${run.subjectName}: trainer supervisor pid ${launch.pid} (${launch.scope === "systemd" ? `scope ${launch.unit}` : "no scope"})`,
        jobId: job.id, path: ["gpu-worker", "trainer"], meta: { runId, launch },
      });
    } else {
      emitTrace({
        source: "ledger", kind: "training.reattached", level: "warn",
        message: `Training ${run.subjectName}: re-attached to supervisor pid ${launch.pid} after the worker restarted`,
        jobId: job.id, path: ["gpu-worker", "trainer"], meta: { runId, launchId: launch.launchId, attempts: job.attempts },
      });
      merge({ phase: "training", reattachedAt: nowIso() });
    }

    // 6. Watched.
    let lastProgress: { step: number; phase: string; at: number } = { step: -1, phase: "", at: 0 };
    let stopWritten: TrainingStopMode | null = null;
    /*
     * Each checkpoint, once its optimizer has landed too, is hashed and
     * key-checked HERE, by the Cockpit, while the run trains (the live view
     * reads it from the ledger; a GET never hashes a file). The settle
     * inspects every file on disk again.
     */
    const watchBackend = trainerBackend(run.backendId);
    const checkpointDir = watchBackend && watchBackend.status === "built"
      ? watchBackend.config({ install: watchBackend.install(trainersDir()), recipe: run.recipe, runDir: run.runDir, stillsDir: null, clipsDir: null, previewPlan: run.previewPlan }).checkpointDir
      : null;
    const watchPreflight = readTrainingRunForWrite(runId)?.record.preflight as { reference?: { path?: unknown; present?: unknown } } | undefined;
    const watchReference = typeof watchPreflight?.reference?.path === "string" && watchPreflight.reference.present === true ? watchPreflight.reference.path : null;
    const inspectedLive = new Map<string, Record<string, unknown>>();
    for (const entry of Array.isArray(getJob(job.id)?.result.checkpointsLive) ? getJob(job.id)!.result.checkpointsLive as Record<string, unknown>[] : []) {
      if (typeof entry.file === "string") inspectedLive.set(entry.file, entry);
    }
    for (;;) {
      assertLive();
      const done = await readDone(run.runDir, launch.launchId);
      if (done) break;
      const latest = getJob(job.id);
      if (latest?.stopRequested) {
        const stopMode = readStopMode(job.id);
        if (stopWritten !== stopMode && stopWritten !== "now") {
          await writeStopRequest(run.runDir, stopMode, launch.launchId);
          stopWritten = stopMode;
          merge({ stopRequest: { mode: stopMode, writtenAt: nowIso() } });
        }
      }
      const progress = await readProgress(run.runDir, launch.launchId);
      // Written when the step or the phase moves, or every 15 s: the ledger is not a 1 Hz log (memory.jsonl is).
      if (progress && (progress.step !== lastProgress.step || progress.phase !== lastProgress.phase || Date.now() - lastProgress.at > 15_000)) {
        lastProgress = { step: progress.step, phase: progress.phase, at: Date.now() };
        merge({ progress });
      }
      if (progress && checkpointDir) {
        const landed = progress.checkpoints.find((checkpoint) => checkpoint.complete && checkpoint.file && !inspectedLive.has(checkpoint.file));
        if (landed) {
          try {
            const inspected = await inspectCheckpoint(path.join(checkpointDir, landed.file), watchReference);
            const adapter = await importCheckpointAdapter(run, { path: inspected.path, step: inspected.step, sha256: inspected.sha256 }, deps.importAdapter);
            inspectedLive.set(landed.file, {
              file: inspected.file, step: inspected.step, sha256: inspected.sha256, byteLength: inspected.byteLength, keys: inspected.keys,
              loraModules: inspected.loraModules, ranks: inspected.ranks, keysMatchReference: inspected.keysMatchReference, inspectedAt: nowIso(),
              adapter,
            });
            merge({ checkpointsLive: [...inspectedLive.values()] });
          } catch {
            /* not readable yet (or gone): the next poll tries again, and the settle inspects every file on disk */
          }
        }
      }
      if (!deps.supervisorAlive(launch)) {
        if (await readDone(run.runDir, launch.launchId)) break;
        const trainer = await readRunJson(run.runDir, RUN_FILES.trainer);
        const reaped = trainer && trainer.launchId === launch.launchId && typeof trainer.pid === "number" && typeof trainer.pgid === "number"
          ? deps.reapOrphan({ pid: trainer.pid, pgid: trainer.pgid, startTicks: typeof trainer.startTicks === "number" ? trainer.startTicks : null })
          : "gone";
        await settle("orphaned", {
          detail: `Supervisor pid ${launch.pid} is gone and wrote no DONE line (trainer ${reaped}).`,
          record: await attemptRecord(run, job, mode, launch, { outcome: "orphaned", reaped }, { streams: await streamsRecord(run.runDir) }),
        });
        return;
      }
      await deps.sleep(deps.pollMs);
    }

    // 7. Settled on the files.
    assertLive();
    const result = await readResult(run.runDir, launch.launchId);
    const supervisorOutcome = typeof result?.outcome === "string" ? result.outcome as Outcome : "error";
    const backend = trainerBackend(run.backendId)!;
    const install = backend.install(trainersDir());
    const config = backend.config({ install, recipe: run.recipe, runDir: run.runDir, stillsDir: null, clipsDir: null, previewPlan: run.previewPlan });
    const recordedPreflight = readTrainingRunForWrite(runId)?.record.preflight as { reference?: { path?: unknown; present?: unknown } } | undefined;
    const reference = typeof recordedPreflight?.reference?.path === "string" && recordedPreflight.reference.present === true
      ? recordedPreflight.reference.path
      : null;
    const checkpoints: InspectedCheckpoint[] = [];
    for (const file of await checkpointFilesOnDisk(config.checkpointDir, config.checkpointPrefix)) {
      try {
        checkpoints.push(await inspectCheckpoint(file, reference));
      } catch {
        /* a checkpoint that cannot be read is listed by the supervisor's own inspection */
      }
    }
    // Every checkpoint on disk is a candidate: the ones the poll loop registered keep theirs, the rest (the final) are imported now.
    const liveAdapters = new Map<string, unknown>();
    for (const entry of Array.isArray(getJob(job.id)?.result.checkpointsLive) ? getJob(job.id)!.result.checkpointsLive as Record<string, unknown>[] : []) {
      if (typeof entry.file === "string" && entry.adapter && entry.sha256) liveAdapters.set(`${entry.file}:${entry.sha256}`, entry.adapter);
    }
    // In step order, the final (no step) last, whatever order the files sort in.
    const importOrder = checkpoints.map((checkpoint, index) => ({ index, step: checkpoint.step ?? Number.MAX_SAFE_INTEGER })).sort((a, b) => a.step - b.step);
    for (const { index } of importOrder) {
      const checkpoint = checkpoints[index];
      const adapter = liveAdapters.get(`${checkpoint.file}:${checkpoint.sha256}`)
        ?? await importCheckpointAdapter(run, { path: checkpoint.path, step: checkpoint.step, sha256: checkpoint.sha256 }, deps.importAdapter);
      checkpoints[index] = Object.freeze({ ...checkpoint, adapter }) as InspectedCheckpoint;
    }
    const finalPresent = checkpoints.some((checkpoint) => checkpoint.file === `${config.checkpointPrefix}.safetensors`);
    const continuation = trainingContinuation(run.record.continuation);
    let completedPair: import("@/lib/training/training-continuation").TrainingRestorePair | null = null;
    if (supervisorOutcome === "completed" && result?.exitCode === 0 && finalPresent) {
      try { completedPair = await inspectTrainingRestorePair(path.join(config.checkpointDir, `${config.checkpointPrefix}.safetensors`), path.join(config.checkpointDir, "optimizer.pt")); } catch { /* Missing completion state is explicit; continuation cannot succeed without it. */ }
    }
    const continuationExpected = (readTrainingRunForWrite(runId)?.record.preflight as { continuation?: unknown } | undefined)?.continuation;
    const continuationComplete = !continuation || Boolean(completedPair && completedPair.nextStep === continuation.targetSteps && completedPair.checkpoint.sha256 === checkpoints.find(c => c.file === `${config.checkpointPrefix}.safetensors`)?.sha256 && continuationExpected && result?.continuationRestore && stableJsonSha256(result.continuationRestore) === stableJsonSha256(continuationExpected));
    // Completion is the exit code AND the final checkpoint on disk, never a log line alone.
    const outcome: Outcome = supervisorOutcome === "completed" && result?.exitCode === 0 && finalPresent && continuationComplete ? "completed"
      : supervisorOutcome === "completed" ? "error"
      : supervisorOutcome;
    const comfyAfter = await deps.readComfyAfter().catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
    const record = await attemptRecord(run, job, mode, launch, {
      outcome,
      ...(continuation ? { continuationRestore: result?.continuationRestore ?? null } : {}),
      exitCode: result?.exitCode ?? null,
      signal: result?.signal ?? null,
      steps: result?.steps ?? null,
      memory: result?.memory ?? null,
      timing: result?.timing ?? null,
      watchdog: result?.watchdog ?? null,
      errors: result?.errors ?? [],
      supervisorCheckpoints: result?.checkpoints ?? [],
      series: result?.series ?? null,
      previewWait: result?.previewWait ?? null,
    }, { checkpoints, ...(completedPair ? { optimizer: completedPair.optimizer } : {}), comfyAfter, streams: await streamsRecord(run.runDir) });
    await writeRunJson(run.runDir, "run-record.json", record).catch(() => undefined);
    const detail = outcome === "error" && supervisorOutcome === "completed"
      ? !finalPresent ? "The supervisor called it complete, but the final checkpoint is not on disk."
        : result?.exitCode !== 0 ? "The supervisor called it complete, but the exit code was not 0."
          : "The supervisor called it complete, but the required continuation restore evidence did not verify."
      : typeof result?.detail === "string" ? result.detail : null;
    await settle(outcome, { detail, record, result: { checkpoints: checkpoints.map((checkpoint) => ({ file: checkpoint.file, step: checkpoint.step, sha256: checkpoint.sha256, keysMatchReference: checkpoint.keysMatchReference, adapter: (checkpoint as { adapter?: unknown }).adapter ?? null })) } });
  } catch (error) {
    if (error instanceof Detached) {
      // Leave the trainer and the slot to the worker that owns the attempt now.
      leaseKept = true;
      emitTrace({
        source: "ledger", kind: "training.detached", level: "warn",
        message: `Training ${run.subjectName}: this worker lost the attempt; the trainer keeps running for its successor`,
        jobId: job.id, path: ["gpu-worker", "trainer"], meta: { runId, generation: context.generation },
      });
      return;
    }
    telemetryDeadLetter("training.runner", error);
    if (!parseLaunch(getJob(job.id)?.result.launch)) {
      await settle("error", { detail: error instanceof Error ? error.message : String(error) }).catch(() => undefined);
    } else {
      // A launched trainer is never abandoned on a Cockpit error: the lease lapses and the next claim re-attaches.
      leaseKept = true;
    }
  } finally {
    clearInterval(beat);
    // Settled: the slot goes. Detached, or a launched trainer this worker could not settle: it stays with the attempt.
    if (lease && !leaseKept && !lost) lease.release();
  }
}

/**
 * The Training Run record, rebuilt whole from the run's frozen row and this
 * attempt (the previous attempts' entries are kept). Provenance, the attempt
 * list, every checkpoint's SHA-256 and key check, the memory series (thinned
 * to a minute; the 1 Hz file's path and SHA-256 beside it), the log's path.
 */
export type CheckpointAdapter =
  | { readonly sha256: string; readonly state: string; readonly alreadyRegistered: boolean }
  | { readonly refused: { readonly code: string; readonly message: string } };

/**
 * A CHECKPOINT BECOMES A CANDIDATE ADAPTER (Training Studio B16): through the
 * adapter registry's own import (hashed again, ComfyUI's key mapping run
 * against every LTX 2.5 base present, copied content-addressed, a
 * `candidate` row), with the run's provenance: its subject and trigger, the
 * base transformer the preflight verified, the run, the step, the dataset and
 * recipe digests, and the SHA-256 the Cockpit hashed. A refusal is recorded
 * beside the checkpoint and never stops training. Only the runner calls this,
 * from its poll loop and its settle; a read never does.
 */
export async function importCheckpointAdapter(
  run: TrainingRunRow,
  checkpoint: { readonly path: string; readonly step: number | null; readonly sha256: string },
  doImport: typeof importAdapter = importAdapter,
): Promise<CheckpointAdapter> {
  const preflight = (readTrainingRunForWrite(run.runId)?.record.preflight ?? {}) as { base?: { files?: { role?: string; sha256?: string | null }[] } };
  const baseSha256 = preflight.base?.files?.find((file) => file.role === "ltx-transformer")?.sha256 ?? null;
  const relative = path.relative(adapterTrainersDir(), checkpoint.path).split(path.sep).join("/");
  if (!baseSha256) return { refused: { code: "training-base", message: "The run recorded no verified base transformer, so the adapter's base cannot be named." } };
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return { refused: { code: "training-path", message: `${checkpoint.path} is not under the adapter registry's trainers directory (${adapterTrainersDir()}).` } };
  }
  try {
    // The import route's own parse first: the base must be a transformer the Cockpit pins, the trigger one the registry accepts.
    const request = parseAdapterImportRequest({
      path: relative,
      subject: run.subjectName,
      trigger: run.trigger,
      engineFamily: "ltx25-22b",
      baseSha256,
      trainingRunId: run.runId,
      checkpointStep: checkpoint.step ?? run.recipe.steps,
      datasetSha256: run.setDigest,
      recipeSha256: run.recipeDigest,
      expectedSha256: checkpoint.sha256,
    });
    const { adapter, alreadyRegistered } = await doImport(request);
    return { sha256: adapter.sha256, state: adapter.state, alreadyRegistered };
  } catch (error) {
    if (error instanceof AdapterImportError) return { refused: { code: error.code, message: error.message } };
    return { refused: { code: "internal", message: error instanceof Error ? error.message : String(error) } };
  }
}

/**
 * The run's append-only streams as the Training Run record keeps them: each
 * file's path, SHA-256 and line count; the whole loss series, compact (one
 * [launch, step, loss, lr, dt] row per step, ai-toolkit's own numbers); and
 * every preview the sampler drew, by hash. So the loss curve and the strip
 * survive the run folder.
 */
async function streamsRecord(runDir: string): Promise<Record<string, unknown>> {
  const names = { series: RUN_FILES.series, events: RUN_FILES.events, nvsmi: RUN_FILES.nvsmi, samples: RUN_FILES.samples, memory: RUN_FILES.memory } as const;
  const summaries = Object.fromEntries(await Promise.all(Object.entries(names).map(async ([key, name]) => [key, await streamSummary(runDir, name)] as const)));
  const series = (await readJsonlFrom<TrainingSeriesRow>(path.join(runDir, RUN_FILES.series))).rows;
  const launches = [...new Set(series.map((row) => row.launchId))];
  const samples = (await readJsonlFrom<TrainingSampleRow>(path.join(runDir, RUN_FILES.samples))).rows;
  return {
    files: summaries,
    lossSeries: {
      source: "series.jsonl: the loss and lr ai-toolkit printed in its bar's postfix at each step",
      launches,
      columns: ["launch", "step", "loss", "lr", "dt"],
      points: series.map((row) => [launches.indexOf(row.launchId), row.step, row.loss, row.lr, row.dt]),
    },
    samples: samples.map((row) => ({ step: row.step, index: row.index, file: row.file, sha256: row.sha256, bytes: row.bytes, width: row.width, height: row.height, launchId: row.launchId, renderS: row.renderS })),
  };
}

async function attemptRecord(
  run: TrainingRunRow,
  job: JobRecord,
  mode: "start" | "resume" | "extend",
  launch: TrainerLaunch | null,
  attempt: Record<string, unknown>,
  extra: { optimizer?: import("@/lib/training/training-continuation").TrainingRestorePair["optimizer"]; checkpoints?: readonly InspectedCheckpoint[]; comfyAfter?: Record<string, unknown>; streams?: Record<string, unknown> } = {},
): Promise<Record<string, unknown>> {
  const previous = readTrainingRunForWrite(run.runId)?.record ?? {};
  const attempts = Array.isArray(previous.attempts) ? [...previous.attempts as Record<string, unknown>[]] : [];
  const index = attempts.findIndex((entry) => entry.jobId === job.id);
  const prior = index >= 0 ? attempts[index] : {};
  const memory = launch ? await readMemorySeries(run.runDir, 60) : null;
  const entry = {
    ...prior,
    jobId: job.id,
    mode,
    launch: launch ?? (prior as { launch?: unknown }).launch ?? null,
    ...attempt,
    ...(memory ? { memorySeries: memory } : {}),
    recordedAt: new Date().toISOString(),
  };
  if (index >= 0) attempts[index] = entry;
  else attempts.push(entry);
  const preflight = (attempt.preflight ?? previous.preflight) as Record<string, unknown> | undefined;
  return {
    version: 1,
    runId: run.runId,
    setId: run.setId,
    setDigest: run.setDigest,
    ...(Object.prototype.hasOwnProperty.call(run.record, "setAudit") ? { setAudit: run.record.setAudit } : {}),
    ...(Object.prototype.hasOwnProperty.call(run.record, "continuation") ? { continuation: run.record.continuation } : {}),
    subject: { id: run.subjectId, name: run.subjectName, trigger: run.trigger },
    recipe: { id: run.recipeId, version: run.recipeVersion, digest: run.recipeDigest },
    backend: run.backendId,
    runDir: run.runDir,
    logPath: path.join(run.runDir, RUN_FILES.log),
    memoryPath: path.join(run.runDir, RUN_FILES.memory),
    ...(preflight ? { preflight } : {}),
    attempts,
    ...(extra.checkpoints ? { checkpoints: extra.checkpoints } : previous.checkpoints ? { checkpoints: previous.checkpoints } : {}),
    ...(extra.optimizer ? { optimizer: extra.optimizer } : previous.optimizer ? { optimizer: previous.optimizer } : {}),
    ...(extra.comfyAfter ? { comfyAfter: extra.comfyAfter } : {}),
    ...(extra.streams ? { streams: extra.streams } : previous.streams ? { streams: previous.streams } : {}),
    ...(run.previewPlanDigest ? { previewPlanDigest: run.previewPlanDigest } : {}),
    updatedAt: new Date().toISOString(),
  };
}
