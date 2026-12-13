import "server-only";
import { randomUUID } from "node:crypto";
import { getProject, whileProjectExists } from "@/lib/projects/store";
import { logActivity } from "@/lib/projects/activity";
import { telemetryDeadLetter } from "@/lib/qa/intelligence";
import { emitTrace, recentTraceReceipts } from "@/lib/trace/runtime";
import {
  insertPlanningArtifactInTransaction,
  isTransientPlanningStoreError,
  planningArtifactByContent,
  planningRevisionBase,
  planningTransaction,
  reusablePlanningArtifact,
} from "@/lib/projects/planning/artifact-store";
import {
  claimNextPlanningJob,
  getPlanningJob,
  heartbeatPlanningJob,
  listActivePlanningJobs,
  noteRunningPlanningJobInputs,
  releasePlanningJob,
  requeueExpiredPlanningJobs,
  requeueOwnOrphanedPlanningJobs,
  settlePlanningJobInTransaction,
} from "@/lib/projects/planning/job-store";
import {
  PLANNER_HOLD_FOR_COMFY_POLICY,
  ensurePlannerForPass,
  isPlannerHeldForRenders,
  notePlanningHold,
  planningClaimHold,
  type PlannerResidencyDependencies,
} from "@/lib/projects/planner-residency";
import { onPlanningPassRegistered, planningPass, registeredPlanningPasses, type PlanningRevisionBase } from "@/lib/projects/planning/registry";
import { describeMissingPlanningInputs } from "@/lib/projects/planning/sources";
/* Every stage registers before the first drain; see stages.ts. */
import "@/lib/projects/planning/stages";
import {
  planningBaseInput,
  planningInputsSha,
  planningJsonValue,
  planningInputsWithBase,
  planningInputsWithGuidance,
  type PlanningJob,
} from "@/lib/projects/planning/staleness";
import { isInternalFailure } from "@/lib/server/refusal-text";

/**
 * THE PLANNING RUNNER (design §3.1): one in-process, SEQUENTIAL runner for
 * `planning_jobs`, started at server boot from `instrumentation-node.ts` and
 * woken whenever a job is queued.
 *
 * Shaped like the render-batch orchestrator (a CPU row driven in process)
 * with the recovery the audio-separation lease has: the runner heartbeats the
 * job it holds, every write after the claim is fenced on its `runner_id`, and
 * a job whose heartbeat expired — Next killed mid-pass — is put back in the
 * queue by the next runner to start. Before running, it looks for a live
 * artifact already made from the same inputs by the same pass version and
 * links that instead, so killing Next costs at most the one pass in flight,
 * never correctness, and identical inputs never make a duplicate.
 *
 * One pass at a time: the planner brain has one slot, and a second pass would
 * only wait inside it. A job another runner is still heartbeating (a hot
 * reload that left the old module's loop alive) holds this one off too; the
 * claim checks for it inside its own transaction.
 *
 * A FINISHED PASS IS NEVER DROPPED ON A STORE ERROR. The shared SQLite
 * connection can be inside another module's transaction when a pass returns
 * (two adoption servers hold one across awaits); the write then waits and
 * retries, heartbeating, instead of failing the job and costing a second
 * multi-minute 35B pass. Measured before this: the result was discarded, the
 * job stayed 'running' under a live runner that would never look at it again,
 * and pressing run answered 409 (review, 2026-09-24).
 *
 * RENDERS GO FIRST ON THE SPARK (D6, enforced 2026-09-25). While a still or a
 * clip is running or queued the runner claims no new pass: the guardian is
 * releasing the planner for it and waits only for the pass already in flight.
 * With the planner down, any GPU work holds the queue too, since the next
 * pass would have to start it. Held passes stay queued, unattempted, and the
 * runner looks again every `holdRetryMs`.
 */

export interface PlanningRunnerOptions {
  /** How often the held job's heartbeat is written. */
  readonly heartbeatMs?: number;
  /** A running job whose heartbeat is older than this is presumed orphaned and re-queued. */
  readonly expireMs?: number;
  /** A job started this many times without finishing fails instead of being re-queued again. */
  readonly maxAttempts?: number;
  /** How often held passes are looked at again while renders have the GPU. */
  readonly holdRetryMs?: number;
  /** The planner's residency, injected in tests; the real service and ledgers otherwise. */
  readonly plannerResidency?: Partial<PlannerResidencyDependencies>;
  /**
   * Wake the GPU worker, which is the only thing that returns ComfyUI from a
   * Cockpit-set d0 to studio. Called while passes are held for that return: a
   * worker whose loop already ended would otherwise never come back to it.
   */
  readonly kickGpuWorker?: () => void;
}

/*
 * A dynamic import: render-job-server reaches the planner's residency through
 * model-residency, so a static import here would close a cycle.
 */
function kickGpuWorkerDefault(): void {
  void import("@/lib/projects/render-job-server")
    .then(({ ensureGpuJobWorker }) => ensureGpuJobWorker())
    .catch((error) => telemetryDeadLetter("planning-runner.kick-gpu-worker", error));
}

function kickAuthorizedProofs(jobId: string): void {
  void import("@/lib/director/proof-authorization-server")
    .then(({ directorProofAwaitingPlanner }) => { if (directorProofAwaitingPlanner(jobId)) kickGpuWorkerDefault(); })
    .catch((error) => telemetryDeadLetter("planning-runner.authorized-proofs", error));
}

/**
 * A look the artist chose is carried on to its style and the cast by the records it left (`look-continuation-server.ts`):
 * asked when a pass settles or is stopped, and when the runner starts, so a restart between the two loses nothing.
 */
export function kickFilmLookContinuations(): void {
  void import("@/lib/director/look-continuation-server")
    .then(({ advanceFilmLookContinuations }) => advanceFilmLookContinuations())
    .catch((error) => telemetryDeadLetter("planning-runner.look-continuations", error));
}
/**
 * A Fix press carries on by itself until the checks find nothing, in bounded rounds (`fix-loop-server.ts`): asked when a pass
 * settles and when the runner starts, like the look's continuation, so a restart between one round and the next loses nothing.
 */
export function kickDirectorFixLoops(): void {
  void import("@/lib/director/fix-loop-server")
    .then(({ advanceDirectorFixLoops }) => advanceDirectorFixLoops())
    .catch((error) => telemetryDeadLetter("planning-runner.fix-loops", error));
}
function kickAfterSettle(jobId: string): void {
  kickAuthorizedProofs(jobId);
  kickFilmLookContinuations();
  kickDirectorFixLoops();
}

const DEFAULTS: Required<PlanningRunnerOptions> = {
  heartbeatMs: 10_000,
  expireMs: 60_000,
  maxAttempts: 3,
  holdRetryMs: 15_000,
  plannerResidency: {},
  kickGpuWorker: kickGpuWorkerDefault,
};

interface RunnerState {
  readonly runnerId: string;
  options: Required<PlanningRunnerOptions>;
  running: boolean;
  wakeRequested: boolean;
  /** Set when this state was abandoned; a loop that sees it touches nothing more. */
  dead: boolean;
  retryTimer: ReturnType<typeof setTimeout> | null;
  current: { jobId: string; abort: AbortController } | null;
  idle: Promise<void>;
  resolveIdle: (() => void) | null;
  /** Drops this runner's registry subscription when it is abandoned. */
  unsubscribe: (() => void) | null;
}

const STATE_KEY = "__zerobandwidthPlanningRunnerV1";

function stateHost() {
  return globalThis as typeof globalThis & { [STATE_KEY]?: RunnerState };
}

function serverState(): RunnerState {
  const host = stateHost();
  host[STATE_KEY] ??= {
    runnerId: `planning-${process.pid}-${randomUUID()}`,
    options: { ...DEFAULTS },
    running: false,
    wakeRequested: false,
    dead: false,
    retryTimer: null,
    current: null,
    idle: Promise.resolve(),
    resolveIdle: null,
    unsubscribe: null,
  };
  return host[STATE_KEY];
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const STORE_RETRY_STEPS_MS = [25, 50, 100, 250, 500, 1_000, 2_000] as const;
/* Beyond this the store is not "busy", it is broken; the error is recorded instead of waited on. */
const STORE_RETRY_LIMIT_MS = 10 * 60_000;

/**
 * Run one store write, waiting out a transient refusal (another transaction
 * on the shared connection, another process holding the file). Anything else
 * is thrown at once, as is everything once this runner is abandoned.
 */
async function withStoreRetry<T>(state: RunnerState, write: () => T | Promise<T>): Promise<T> {
  const started = Date.now();
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      if (!isTransientPlanningStoreError(error) || state.dead || Date.now() - started > STORE_RETRY_LIMIT_MS) throw error;
      await sleep(STORE_RETRY_STEPS_MS[Math.min(attempt, STORE_RETRY_STEPS_MS.length - 1)]);
    }
  }
}

function scheduleRetry(state: RunnerState, delayMs: number): void {
  if (state.retryTimer || state.dead) return;
  state.retryTimer = setTimeout(() => {
    state.retryTimer = null;
    if (!state.dead) ensurePlanningRunner();
  }, delayMs);
  state.retryTimer.unref?.();
}

/** What a failed job records. A planning pass writes its refusals as plain Errors for the artist, and those keep their
 * words. A runtime, file system, child process or SQLite failure is logged here and recorded as a fixed sentence, because
 * the job's error reaches the planning card and the Director's saved conversation (P0 #18). */
function errorText(error: unknown): string {
  if (isInternalFailure(error) || !(error instanceof Error)) {
    console.error("A planning pass stopped on an internal failure", error);
    return "An internal error stopped this pass; the detail is in the server log.";
  }
  return error.message.slice(0, 2000);
}

/** Fail the job this runner holds. A lost fence means someone else settled it (a cancel); that stands. */
async function failHeld(state: RunnerState, job: PlanningJob, error: string): Promise<void> {
  const settled = await withStoreRetry(state, () =>
    planningTransaction(() => settlePlanningJobInTransaction(job.id, state.runnerId, { status: "failed", error })));
  if (!settled) return;
  traceJobExecution(job, "failed", { validationError: error });
  kickAfterSettle(job.id);
  void logActivity(job.projectId, "planning", `Planning pass failed · ${job.stage}${job.key ? ` · ${job.key}` : ""} · ${error}`, "warn");
}

const scopeText = (job: PlanningJob) => `${job.stage}${job.key ? ` · ${job.key}` : ""}`;

/** Observe a durable state transition only after its existing owner has committed it. */
function traceJobExecution(job: PlanningJob, phase: "preparing" | "complete" | "failed", patch: Record<string, unknown> = {}): void {
  const previous = recentTraceReceipts(10, { projectId: job.projectId, jobId: job.id })
    .find((receipt) => receipt.source === "planning" && receipt.kind === "planning.execution")?.meta ?? {};
  emitTrace({
    source: "planning", kind: "planning.execution", projectId: job.projectId, jobId: job.id,
    message: `${job.stage}: ${phase}`, path: ["writers-room", job.stage],
    meta: {
      version: 1, stage: job.stage, key: job.key, roomPassId: null, jobAttempt: job.attempts,
      page: null, pageCount: null, attempt: null, callIndex: null, calls: 0, retakes: 0, repair: false,
      answerPieces: 0, thinkingPieces: 0, answerChars: 0, answerPreview: "", answerPreviewTruncated: false, model: null,
      ...(phase === "preparing" ? {} : previous), ...patch,
      phase, updatedAt: new Date().toISOString(), provisional: true,
    },
  });
}

async function runJob(state: RunnerState, job: PlanningJob): Promise<void> {
  traceJobExecution(job, "preparing");
  const pass = planningPass(job.stage);
  if (!pass) {
    // Unregistered between the claim and now (a hot reload): back to the
    // queue, unattempted. Failing it would be final for a stage that is only
    // reloading; the registry wakes the runner when it registers again.
    await withStoreRetry(state, () => releasePlanningJob(job.id, state.runnerId));
    return;
  }
  const project = await getProject(job.projectId);
  if (state.dead) return;
  if (!project) {
    await failHeld(state, job, "The project no longer exists; nothing was written.");
    return;
  }

  /*
   * The version a correction revises, frozen on the job at admission: read again by its id, held to this stage, key
   * and project and to its recorded content, recorded as an input and handed to the pass. A run revising a version is
   * its pass's `revisionPassVersion`; a run revising none is exactly what it was before. Read before the inputs, which a
   * stage may resolve from what that version binds (the Film place's listing of the picture a Fix keeps).
   */
  let base: PlanningRevisionBase | null = null;
  if (job.baseArtifactId) {
    if (!pass.revisionPassVersion) {
      await failHeld(state, job, `${job.stage} cannot revise a recorded version; nothing was run.`);
      return;
    }
    try {
      const artifact = planningRevisionBase(job.projectId, pass.kind, job.key, job.baseArtifactId), input = planningBaseInput(artifact)!;
      base = { ref: input.ref, sha: input.sha, artifact };
    } catch (error) {
      await failHeld(state, job, errorText(error));
      return;
    }
  }
  // Inputs are re-read now, not trusted from queue time: an upstream accepted
  // while this waited is what the pass should read, and what it records.
  let declared: Readonly<Record<string, string | null>>;
  try {
    declared = await pass.inputs(project, job.key, base?.artifact ?? null);
  } catch (error) {
    await failHeld(state, job, `Could not resolve this pass's inputs: ${errorText(error)}`);
    return;
  }
  const missing = Object.entries(declared).filter(([, sha]) => !sha).map(([ref]) => ref);
  if (missing.length) {
    await failHeld(state, job, `Upstream not accepted: ${missing.join(", ")} (${describeMissingPlanningInputs(missing)}).`);
    return;
  }
  const passVersion = base ? pass.revisionPassVersion! : pass.passVersion;
  const inputs = { ...planningInputsWithBase(planningInputsWithGuidance(Object.fromEntries(Object.entries(declared) as [string, string][]), job.stage, job.key, job.note), base?.artifact) };
  const inputsSha = planningInputsSha(inputs);
  if (!noteRunningPlanningJobInputs(job.id, state.runnerId, inputsSha, passVersion)) return;

  /* A new take the artist asked for is never answered by the version they asked again about. */
  const existing = job.fresh ? null : reusablePlanningArtifact(job.projectId, pass.kind, job.key, inputsSha, passVersion);
  if (existing) {
    const linked = await withStoreRetry(state, () =>
      planningTransaction(() =>
        settlePlanningJobInTransaction(job.id, state.runnerId, { status: "done", artifactId: existing.id })));
    // Said out loud: a second "run" on unchanged inputs is answered by the
    // version already there, and the person should not wait for a new take.
    if (linked) {
      traceJobExecution(job, "complete", { artifactId: existing.id, linkedExisting: true, roomPassId: existing.roomPassId, model: existing.model });
      kickAfterSettle(job.id);
      void logActivity(
        job.projectId,
        "planning",
        `Planning pass linked · ${scopeText(job)} · v${existing.version} already answers these exact inputs (${existing.status}); nothing re-run`,
      );
    }
    return;
  }

  const abort = new AbortController();
  state.current = { jobId: job.id, abort };
  // The heartbeat runs until the result is SETTLED, not merely returned: a
  // write waiting out a busy store must not look like a dead runner.
  const heartbeat = setInterval(() => {
    if (state.dead) return;
    try {
      // The fence answers "do I still hold this?" too: a cancel from the queue
      // ends the job, and the pass is told to stop at its next await.
      if (!heartbeatPlanningJob(job.id, state.runnerId)) abort.abort();
    } catch (error) {
      telemetryDeadLetter("planning-runner.heartbeat", error);
    }
  }, state.options.heartbeatMs);
  heartbeat.unref?.();
  try {
    await runHeldPass(state, job, pass, project, inputs, abort.signal, base, passVersion);
  } finally {
    clearInterval(heartbeat);
    if (state.current?.jobId === job.id) state.current = null;
  }
}

async function runHeldPass(
  state: RunnerState,
  job: PlanningJob,
  pass: NonNullable<ReturnType<typeof planningPass>>,
  project: NonNullable<Awaited<ReturnType<typeof getProject>>>,
  inputs: Record<string, string>,
  signal: AbortSignal,
  base: PlanningRevisionBase | null,
  passVersion: string,
): Promise<void> {
  let result: Awaited<ReturnType<typeof pass.run>>;
  try {
    result = await pass.run({
      jobId: job.id,
      jobAttempt: job.attempts,
      stage: job.stage,
      projectId: job.projectId,
      project,
      key: job.key,
      inputs,
      note: job.note ?? null,
      ...(base ? { base } : {}),
      readInput: (ref) => {
        const sha = inputs[ref];
        return sha ? planningArtifactByContent(job.projectId, ref, sha) : null;
      },
      signal,
      ensurePlanner: async () => {
        await ensurePlannerForPass(
          { jobId: job.id, projectId: job.projectId, stage: job.stage, key: job.key },
          state.options.plannerResidency,
        );
      },
    });
  } catch (error) {
    if (state.dead) return;
    // Renders have the GPU and the planner is down: not a failure. Back to
    // the queue unattempted; the drain loop holds it until they are done.
    if (isPlannerHeldForRenders(error)) {
      if (await withStoreRetry(state, () => releasePlanningJob(job.id, state.runnerId))) notePlanningHold(error.message);
      if (error.message === PLANNER_HOLD_FOR_COMFY_POLICY) state.options.kickGpuWorker();
      return;
    }
    await failHeld(state, job, errorText(error));
    return;
  }
  if (state.dead) return;

  // A pass that returns something the stage's schema refuses fails whole: a
  // partial artifact is never written.
  let content;
  try {
    content = planningJsonValue(result.content, "content");
    const invalid = pass.validate?.(content) ?? null;
    if (invalid) throw new Error(invalid);
  } catch (error) {
    await failHeld(state, job, `The pass returned content its stage refuses: ${errorText(error)}`);
    return;
  }

  // The project can be deleted while a pass runs for minutes. Nothing is
  // written for a project that is gone, and the check and the write happen
  // under the project store's own lock, so a delete cannot land between them.
  let written;
  try {
    written = await withStoreRetry(state, () =>
      whileProjectExists(job.projectId, () =>
        planningTransaction(() => {
          const artifact = insertPlanningArtifactInTransaction(
            {
              projectId: job.projectId,
              kind: pass.kind,
              key: job.key,
              schemaVersion: pass.schemaVersion,
              passVersion,
              inputs,
              content,
              findings: result.findings,
              metrics: result.metrics,
              origin: pass.origin,
              model: result.model ?? null,
              roomPassId: result.roomPassId ?? null,
              planningJobId: job.id,
            },
            "draft",
          );
          // Fenced: a job that was cancelled (or re-queued for another runner)
          // while the pass ran rolls this insert back with it.
          if (!settlePlanningJobInTransaction(job.id, state.runnerId, { status: "done", artifactId: artifact.id })) {
            throw new LostPlanningJob();
          }
          return artifact;
        })));
  } catch (error) {
    if (error instanceof LostPlanningJob || state.dead) return;
    await failHeld(state, job, `The result could not be stored: ${errorText(error)}`);
    return;
  }
  if (!written.exists) {
    if (!state.dead) await failHeld(state, job, "The project was deleted while this pass ran; nothing was written.");
    return;
  }
  traceJobExecution(job, "complete", { artifactId: written.value.id, roomPassId: written.value.roomPassId, model: written.value.model, validationError: null });
  // An explicitly authorized concept phase waits for this durable proposal;
  // the existing GPU worker owns every successor admission.
  kickAfterSettle(job.id);
  void logActivity(job.projectId, "planning", `Planning pass done · ${scopeText(job)} · draft v${written.value.version}`, "good");
}

class LostPlanningJob extends Error {
  constructor() {
    super("The runner no longer holds this planning job.");
  }
}

async function drain(state: RunnerState): Promise<void> {
  kickFilmLookContinuations();
  kickDirectorFixLoops();
  try {
    do {
      state.wakeRequested = false;
      while (!state.dead) {
        const nowMs = Date.now();
        const expiredBefore = new Date(nowMs - state.options.expireMs).toISOString();
        // Between jobs this runner holds none, so a row still 'running' under
        // its id is one a failed settle left behind: back in the queue now.
        requeueOwnOrphanedPlanningJobs(state.runnerId, state.options.maxAttempts);
        requeueExpiredPlanningJobs(expiredBefore, state.options.maxAttempts);
        // D6: renders go first. A held queue is looked at again on a timer,
        // and says why it waits on its /api/queue rows.
        const hold = await planningClaimHold(state.options.plannerResidency);
        if (state.dead) break;
        if (hold) {
          if (listActivePlanningJobs().some((row) => row.status === "queued")) {
            notePlanningHold(hold);
            // Held for ComfyUI's return to studio: the GPU worker makes it, so make sure one is running.
            if (hold === PLANNER_HOLD_FOR_COMFY_POLICY) state.options.kickGpuWorker();
            scheduleRetry(state, state.options.holdRetryMs);
          }
          break;
        }
        notePlanningHold(null);
        const { job, foreign } = claimNextPlanningJob(state.runnerId, {
          stages: registeredPlanningPasses().map((pass) => pass.stage),
          foreignFreshAfter: expiredBefore,
        });
        if (foreign) {
          // Another runner is (or was, within the expiry) mid-pass. Look again
          // once it has either finished or gone quiet long enough to re-queue.
          scheduleRetry(state, state.options.heartbeatMs);
          break;
        }
        if (!job) break;
        try {
          await runJob(state, job);
        } catch (error) {
          telemetryDeadLetter("planning-runner.job", error);
          if (!state.dead && getPlanningJob(job.id)?.status === "running") {
            try {
              await failHeld(state, job, errorText(error));
            } catch (settleError) {
              // Left 'running' under this id: the next turn of this loop
              // re-queues it; make sure there is a next turn.
              telemetryDeadLetter("planning-runner.settle", settleError);
              scheduleRetry(state, state.options.heartbeatMs);
              break;
            }
          }
        }
      }
    } while (state.wakeRequested && !state.dead);
  } catch (error) {
    telemetryDeadLetter("planning-runner.loop", error);
    scheduleRetry(state, state.options.heartbeatMs);
  } finally {
    state.running = false;
    const resolve = state.resolveIdle;
    state.resolveIdle = null;
    resolve?.();
    if (state.wakeRequested && !state.dead) ensurePlanningRunner();
  }
}

/**
 * Start (or wake) the runner. Idempotent: calling it while it runs only asks
 * it to look at the queue once more before it sleeps. Options, when given,
 * replace the timing for this process (tests shorten them).
 */
export function ensurePlanningRunner(options?: PlanningRunnerOptions): void {
  const state = serverState();
  if (options) state.options = { ...DEFAULTS, ...options };
  // A stage that registers after boot (a lazily loaded module) wakes the
  // runner for the jobs it left queued.
  state.unsubscribe ??= onPlanningPassRegistered(() => {
    if (!state.dead) ensurePlanningRunner();
  });
  if (state.retryTimer) {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
  state.wakeRequested = true;
  if (state.running) return;
  state.running = true;
  state.idle = new Promise<void>((resolve) => {
    state.resolveIdle = resolve;
  });
  void drain(state);
}

/** Resolves when the runner has nothing more it can do right now. */
export function planningRunnerIdle(): Promise<void> {
  return serverState().idle;
}

/** Stop the job this process is running, if it is `jobId`. The queue's cancel marks the row; this tells the pass. */
export function abortRunningPlanningJob(jobId: string): boolean {
  const current = stateHost()[STATE_KEY]?.current;
  if (!current || current.jobId !== jobId) return false;
  current.abort.abort();
  return true;
}

/**
 * Drop this process's runner WITHOUT settling anything, exactly as a killed
 * process would: its held job stays `running` with a heartbeat that stops,
 * and the next runner re-queues it once the heartbeat expires. For the tests
 * that prove that recovery; nothing in the product calls it.
 */
export function abandonPlanningRunnerForTests(): void {
  const host = stateHost();
  const state = host[STATE_KEY];
  if (!state) return;
  state.dead = true;
  state.unsubscribe?.();
  state.unsubscribe = null;
  if (state.retryTimer) clearTimeout(state.retryTimer);
  state.retryTimer = null;
  const resolve = state.resolveIdle;
  state.resolveIdle = null;
  resolve?.();
  delete host[STATE_KEY];
}
