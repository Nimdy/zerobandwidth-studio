import "server-only";
import {
  RenderStageError,
  renderStageErrorMessage,
} from "@/lib/projects/render-stage-server";
import { exportProject } from "@/lib/projects/export-server";
import { logActivity } from "@/lib/projects/activity";
import {
  commitClipRetakePatch,
  commitKeyframeQaPatch,
  commitPlayableClipFailure,
  getProject,
  updateProject,
} from "@/lib/projects/store";
import { activeClipPatch } from "@/lib/projects/clip-provenance";
import { MAINTENANCE_IN_PROGRESS } from "@/lib/projects/maintenance-lock";
import { GATE, GATE_VERSION, gateKeyframe, type GateVerdict } from "@/lib/qa/render-gate";
import { recordClipTelemetry } from "@/lib/qa/telemetry";
import { critiqueKeyframe, vlmAvailable } from "@/lib/qa/vlm-critic";
import { refToPath } from "@/lib/comfy/ffmpeg";
import {
  composeShotPrompt,
} from "@/lib/projects/prompt";
import { appendPreference } from "@/lib/qa/preferences";
import { probeClipSeconds } from "@/lib/comfy/ffmpeg";
import { resolveMotionEngine } from "@/lib/comfy/ltx-timing";
import { randomSeed } from "@/lib/utils";
import { badRef, MAX_SEED } from "@/lib/projects/validate";
import { enqueueRenderStageJob, ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { admitProjectKeyframeWorkflowPackage } from "@/lib/projects/project-keyframe-workflow-package-server";
import { admitProjectKeyframeArtistWorkflowPackage } from "@/lib/projects/project-keyframe-artist-workflow-package-server";
import { admitProjectKeyframeConditionedWorkflowPackage } from "@/lib/projects/project-keyframe-conditioned-workflow-package-server";
import { stillEngineLabel } from "@/lib/projects/still-engine";
import { projectKeyframePlainEligibility } from "@/lib/projects/project-keyframe-plain-policy";
import { projectKeyframeConditionedEligibility } from "@/lib/projects/project-keyframe-conditioned-policy";
import {
  createRenderBatchJob,
  getJob,
  getRenderBatchJob,
  isTerminalJobStatus,
  latestRenderBatch,
  requestStopJob,
  requestStopRenderBatch,
  updateRenderBatchPhase,
  updateRenderBatchJob,
  type RenderBatchJobState,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import {
  batchBridgeClipReleasedBy,
  batchBridgeClipWaitsForLanding,
  batchClipIsEventBridge,
  batchShotNeedsStill,
  resolveRenderBatchTerminal,
  selectRenderBatchShotIds,
  shotPlannedLanding,
  type RenderBatchMode,
  type RenderBatchState,
} from "@/lib/projects/render-batch-plan";
import { parseStillDirection } from "@/lib/projects/artist-still-direction";
import { withRenderBatchShotSourceMutation } from "@/lib/projects/destructive-admission";
import { bindDirectorStills } from "@/lib/projects/planning/director-stills-server";
import {
  PUBLIC_ALPHA_RENDER_BATCH_ENABLED,
  PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE,
  PUBLIC_ALPHA_LEGACY_MOTION_ENABLED,
} from "@/lib/recovery/authority";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { executionLostReason } from "@/lib/projects/accepted-prompt-absence";

import type { ComfyRef, Project, Shot } from "@/lib/projects/types";

export type { RenderBatchMode, RenderBatchState } from "@/lib/projects/render-batch-plan";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class RenderBatchError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "RenderBatchError";
    this.status = status;
  }
}

const WORKERS_KEY = "__zerobandwidthCockpitRenderBatchWorkers";

function workerSet(): Set<string> {
  const g = globalThis as typeof globalThis & { [WORKERS_KEY]?: Set<string> };
  g[WORKERS_KEY] ??= new Set<string>();
  return g[WORKERS_KEY];
}

function now(): string {
  return new Date().toISOString();
}

interface BatchStageRun {
  ok: boolean;
  runId: string | null;
}

/*
 * A BATCH STOPS WHEN COMFYUI LOSES ONE OF ITS RUNS (2026-09-26).
 *
 * A Run settles `execution-lost` when ComfyUI answers but no longer holds its
 * accepted prompt (`lib/projects/accepted-prompt-absence.ts`): ComfyUI was
 * restarted under it, and on the DGX Spark that has meant an OOM-kill every
 * time (a BF16 clip, 2026-09-14 and twice on 2026-09-26). Before the shot clip
 * lane could settle such a Run the batch wedged on it; once it could, the
 * batch would have counted one failed shot and sent the next into the same
 * death, one OOM-kill per remaining shot. So the batch halts instead: the
 * lost Run's own reason (which quotes or names its memory readings) becomes
 * the batch's failure, and no further shot is started.
 *
 * The halt is the batch's own stop (`stopRequested`, durable), so every loop
 * and gate that already honours a stop honours it, and a batch resumed after
 * a restart does not start another shot either; the reason is kept here for
 * the terminal line of this process's run. Like the Lab ladder's "failed:
 * ComfyUI restarted under the run", nothing is re-admitted.
 */
const batchExecutionLoss = new Map<string, string>();

async function haltBatchOnExecutionLoss(
  batchId: string,
  shotId: string,
  stage: "keyframe" | "clip",
  lostReason: string,
): Promise<void> {
  const state = getRenderBatchJob(batchId);
  if (!state) return;
  const project = await getProject(state.projectId).catch(() => null);
  const label = project?.shots.find((shot) => shot.id === shotId)?.label ?? shotId;
  const remaining = Math.max(0, state.total - state.done - 1);
  const reason =
    `Halted: ComfyUI lost the accepted ${stage} render of "${label}", so the `
    + `${remaining} remaining shot(s) were not started (the next would most likely be lost the same way). `
    + lostReason;
  batchExecutionLoss.set(batchId, reason);
  updateRenderBatchJob(batchId, { stopRequested: true, error: reason });
  await logActivity(state.projectId, "render", reason, "error", shotId).catch(() => undefined);
}

export interface BatchClipArtifact {
  clip: ComfyRef;
  clipRunId: string | null;
  /** Seed frozen into the durable Run before submission. */
  seed: number;
}

function sameComfyRef(
  left: ComfyRef | null | undefined,
  right: ComfyRef | null | undefined,
): boolean {
  return (
    !!left
    && !!right
    && left.filename === right.filename
    && left.subfolder === right.subfolder
    && left.type === right.type
  );
}

function asComfyRef(value: unknown): ComfyRef | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Partial<ComfyRef>;
  if (
    typeof candidate.filename !== "string"
    || typeof candidate.subfolder !== "string"
    || typeof candidate.type !== "string"
    || badRef(candidate)
  ) {
    return null;
  }
  return candidate as ComfyRef;
}

/**
 * Exact active-clip tuple a completed durable Run is expected to have adopted.
 * Legacy Runs without a durable source seed fail closed: reading the shot's
 * current seed here would let a slow QA pass overwrite a newer user edit.
 */
export function completedClipArtifactFromJob(
  job: JobRecord | null,
): BatchClipArtifact | null {
  if (!job || job.status !== "succeeded" || job.stage !== "clip") return null;
  const sourceSeed = job.payload.sourceSeed;
  if (
    typeof sourceSeed !== "number"
    || !Number.isInteger(sourceSeed)
    || sourceSeed < 0
    || sourceSeed > MAX_SEED
  ) {
    return null;
  }
  const clip = asComfyRef(job.result.output);
  if (!clip) return null;
  return {
    clip,
    // Only the receipt-bound reference lane currently persists Run provenance;
    // managed single/chain settlement explicitly persists null.
    clipRunId: job.payload.lane === "ltx-template-reference" ? job.id : null,
    seed: sourceSeed,
  };
}

function completedClipArtifact(runId: string | null): BatchClipArtifact | null {
  return completedClipArtifactFromJob(runId ? getJob(runId) : null);
}

function modeLabel(mode: RenderBatchMode): string {
  return mode === "finalize-high"
    ? "Finalize"
    : mode === "auto-produce"
      ? "Auto-produce"
      : mode === "keyframes-only"
        ? "Keyframe board"
        : "Generate all";
}

function idle(projectId: string): RenderBatchState {
  const ts = now();
  return {
    id: "",
    projectId,
    mode: "generate-all",
    phase: "idle",
    currentShotId: null,
    currentStage: null,
    currentPromptId: null,
    done: 0,
    failed: 0,
    total: 0,
    error: null,
    startedAt: ts,
    updatedAt: ts,
    finishedAt: null,
  };
}

function publicState(state: RenderBatchJobState | null, projectId: string): RenderBatchState {
  return state ?? idle(projectId);
}

function isActive(state: RenderBatchState | null | undefined): boolean {
  return (
    state?.phase === "running" || state?.phase === "stopping" || state?.phase === "assembling"
  );
}

/** A batch may resume/stop only a child Run it actually created. */

/**
 * Admit one keyframe through the sovereign Workflow Package lane, choosing the
 * Recipe the Shot is actually eligible for.
 *
 * Returns the Run id, which is also the job id the batch polls -- the two are
 * the same value on this lane, which is why the generic wait loop needs no
 * change.
 */
/**
 * The projection's `runId` is nullable, because a concurrent worker may already
 * have adopted the Run by the time it is read. The batch needs an id to poll, so
 * an absent one fails THIS shot rather than being cast away -- polling `null`
 * would fail on the next tick anyway, with a worse message.
 */
function requireRunId(runId: string | null, lane: string): string {
  if (!runId) {
    throw new RenderStageError(
      `The ${lane} keyframe Run was admitted but reported no id; nothing to follow.`,
      409,
    );
  }
  return runId;
}

/**
 * WHY A CHOSEN STILL MODEL REFUSES THE FALLBACK LANES RATHER THAN BEING IGNORED.
 *
 * A CHOSEN STILL MODEL IS A PROMISE, AND ONLY THE ARTIST LANE CAN KEEP IT.
 *
 * `stillEngine` is written into the version-2 artist source snapshot and read
 * back by `projectKeyframeArtistPackageFor`. The conditioned and plain snapshots
 * have no `engine` key at all, so neither lane can honour it -- and neither one
 * asked. Measured 2026-09-23 across nineteen keyframes of "Reality Bends — the
 * film": every Shot displayed "FLUX.2 klein base 4B" in the panel's model
 * picker, and the receipts recorded fourteen `z-image-turbo` and five
 * `qwen-image-edit-2511-project-keyframe`. klein drew none of them. The picker
 * was not broken -- the batch simply never read it, and a silent substitution is
 * indistinguishable from a kept promise until someone opens a receipt.
 *
 * Refusing is the only honest answer, because the engine cannot be carried down
 * those lanes even in principle: `KLEIN_STILL_PACKAGES` is keyed by
 * `direction.inputs.length`, so with no accepted direction there is no image
 * count and therefore no package to choose. The panel already answers 409 here
 * ("Review and accept the still direction first"), so this makes the batch agree
 * with the panel instead of quietly drawing on another model.
 *
 * A Shot with no engine is untouched: null is the historical default on every
 * machine without klein's weights, and both fallback lanes stay open to it.
 *
 * Pure and exported so the refusal can be proven without a store, a worker or a
 * GPU -- the defect it guards was invisible to every green test in the repo.
 */
export function batchKeyframeStillEngineRefusal(
  shot: Pick<Shot, "stillEngine" | "stillDirection">,
): string | null {
  if (shot.stillDirection || !shot.stillEngine) return null;
  return `Skipped: this Shot's still is set to be drawn by ${stillEngineLabel(shot.stillEngine, false)}, and only an accepted still direction can carry that model. Review and accept the still direction first, or clear the still model to let this machine's default draw it.`;
}

/**
 * A LANDING'S STILL IS NEVER DRAWN FROM ITS WORDS (MEASURED_REFERENCE §8bw).
 *
 * A shot the Director planned as a landing is an edit of the still before it;
 * drawn separately, the bridge onto it dissolved or cut. With no accepted
 * direction the batch would otherwise reach the conditioned or plain lane
 * below and draw exactly that, so such a shot is refused, saying what to do.
 * Its direction is bound first (`bindLandingBeforeItsStill`); this is what
 * stands when that could not happen. A direction a person accepted is theirs
 * and is drawn as accepted.
 *
 * Pure and exported so the refusal can be proven without a store or a GPU.
 */
export function batchKeyframeLandingRefusal(
  project: Pick<Project, "storyboardBoard">,
  shot: Pick<Shot, "storyboardPanelId" | "stillDirection">,
): string | null {
  if (!shotPlannedLanding(project, shot) || parseStillDirection(shot.stillDirection)) return null;
  return "Skipped: this shot is a landing, an edit of the still of the shot before it, and it has no accepted still direction. Render that shot's still, then bind the Director's stills; a landing is never drawn from its own words.";
}

/**
 * BIND A PLANNED LANDING'S DIRECTION JUST BEFORE ITS STILL IS DRAWN, from the
 * opening's still as it stands now: drawn earlier in this batch, or retaken by
 * its keyframe gate. The batch owns the project's shots between its child jobs
 * (`withRenderBatchShotSourceMutation`), so the bind goes through the one
 * preview and accept, under that fence, while no job of this shot is active.
 * A refusal (the opening has no still) is this shot's keyframe failure, in the
 * binder's words; a skip leaves whatever direction the shot carries.
 */
async function bindLandingBeforeItsStill(
  projectId: string,
  shotId: string,
  batchId: string,
  bind: typeof bindDirectorStills = bindDirectorStills,
): Promise<void> {
  let outcome;
  try {
    const result = await bind(projectId, { shotIds: [shotId] }, {
      maintenance: (project, shot, action) => withRenderBatchShotSourceMutation(batchId, project, shot, action),
    });
    outcome = result.shots[0];
  } catch (error) {
    throw new RenderStageError(`The landing's still direction could not be bound: ${renderStageErrorMessage(error)}`, 409);
  }
  if (outcome?.outcome === "refused") throw new RenderStageError(outcome.reason ?? "The landing's still direction could not be bound.", 409);
  if (outcome?.outcome === "skipped" && outcome.reason) {
    await logActivity(projectId, "render", `Landing kept its own still direction · ${outcome.reason}`, "warn", shotId);
  }
}

async function admitBatchKeyframe(
  projectId: string,
  shotId: string,
  batchId: string,
): Promise<string> {
  /*
   * A planned landing's direction was bound by the batch just before this
   * admission (`runBatch`, `bindLandingBeforeItsStill`); a landing that still
   * has none is refused below, never drawn from its words.
   */
  const project = await getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  if (!project || !shot) throw new RenderStageError("Shot not found.", 404);

  /*
   * THE ARTIST LANE FIRST, because it is the lane the product actually uses.
   *
   * Measured 2026-09-17: every keyframe route -- `render`, `render/artist`,
   * `render/from-sketch` and even `render/conditioned` -- admits through
   * `admitProjectKeyframeArtistWorkflowPackage`. The conditioned and plain
   * admissions below have no route caller left. This function was the only
   * thing still reaching for them, so a batch refused shots that the workspace
   * renders without complaint: same shot, same state, two different answers.
   *
   * A Shot with an accepted still direction belongs to the artist lane, and
   * the still contract makes that direction a precondition of every keyframe
   * anyway. Trying it first is what makes the batch agree with the panel.
   * The older lanes stay as fallbacks so a Shot that predates the still
   * direction is still admissible rather than newly refused.
   */
  if (shot.stillDirection) {
    const admitted = await admitProjectKeyframeArtistWorkflowPackage({
      projectId,
      shotId,
      parentId: batchId,
    });
    return requireRunId(admitted.runId, "artist");
  }

  const landingRefusal = batchKeyframeLandingRefusal(project, shot);
  if (landingRefusal) throw new RenderStageError(landingRefusal, 409);

  const engineRefusal = batchKeyframeStillEngineRefusal(shot);
  if (engineRefusal) throw new RenderStageError(engineRefusal, 409);

  const conditioned = projectKeyframeConditionedEligibility(project, shot);
  if (conditioned.eligible) {
    const admitted = await admitProjectKeyframeConditionedWorkflowPackage({
      projectId,
      shotId,
      parentId: batchId,
    });
    return requireRunId(admitted.runId, "conditioned");
  }
  const plain = projectKeyframePlainEligibility(project, shot);
  if (plain.eligible) {
    const admitted = await admitProjectKeyframeWorkflowPackage({
      projectId,
      shotId,
      parentId: batchId,
    });
    return requireRunId(admitted.runId, "plain");
  }
  /*
   * Neither lane will take it. Report the CONDITIONED blocker when the Shot
   * carries cast, because that is the lane it was reaching for; otherwise the
   * plain one. A blocker a producer cannot act on is worse than none.
   */
  const blocker = shot.castMemberIds?.length
    ? conditioned.blockers[0]?.message
    : plain.blockers[0]?.message;
  throw new RenderStageError(
    blocker ?? "No keyframe Recipe will admit this Shot.",
    400,
  );
}

/**
 * The reason this Shot's clip can never be admitted, or null.
 *
 * Mirrors the refusal in `enqueueRenderStageJob` exactly, so the batch and a
 * manual render agree about what is renderable. Restoring either engine would be
 * new work against LTX 2.5, not a flag flip, which is why this reads the stored
 * fields rather than a capability.
 */
function deadEngineRefusal(shot: Shot): string | null {
  if (PUBLIC_ALPHA_LEGACY_MOTION_ENABLED) return null;
  if (shot.method === "lipsync") {
    return "Skipped: this Shot is stored as a lip-sync take and that lane is deleted";
  }
  if (resolveMotionEngine(shot.motionEngine, shot.durationSeconds) !== "ltx") {
    return "Skipped: this Shot is pinned to a motion engine that is deleted";
  }
  return null;
}

export function batchOwnsRenderJob(
  job: ReturnType<typeof getJob>,
  batchId: string,
  shotId: string,
  stage: "keyframe" | "clip",
): boolean {
  /*
   * `workflow-package` joined the accepted kinds when the batch stopped using
   * the unpackaged keyframe path.
   *
   * The batch used to enqueue keyframes through `enqueueRenderStageJob`, which
   * refuses `stage === "keyframe"` outright while `UNPACKAGED_GENERATION_ENABLED`
   * is false. So the fence on batch production was never only a policy choice --
   * flipping the flag would have produced a batch that 409'd on every shot. Its
   * stated condition, that "a parent batch cannot truthfully promise sovereign
   * child Runs or complete receipts", is satisfied by using the same sovereign
   * Workflow Package lane the Shot panel uses.
   *
   * The ownership rule itself is unchanged and still strict: same parent, same
   * shot, same stage. A Run with no parent is still disowned, which is what
   * stops a batch adopting a producer's manual render.
   */
  return !!job
    && (job.kind === "render-stage" || job.kind === "render-chain" || job.kind === "workflow-package")
    && job.parentId === batchId
    && job.shotId === shotId
    && job.stage === stage;
}

function ensureRenderBatchWorker(state: RenderBatchJobState | null): void {
  if (!state || !isActive(state)) return;
  const workers = workerSet();
  if (workers.has(state.id)) return;
  workers.add(state.id);
  void runBatch(state.id).finally(() => workers.delete(state.id));
}

/**
 * WHAT THE BATCH LOOP CALLS, so its ORDER can be driven in a test (the
 * `bindDirectorStills` overrides pattern). The production defaults are the
 * functions below; a test hands in its own `runStage`, `getProject` and
 * `bindDirectorStills` and records the sequence: an opening still, the
 * landing's bind, the landing's still, the bridge clip, the landing's clip
 * (MEASURED_REFERENCE §8bw). The gates are seams too, because each measures
 * real media with a Python tool that a test has none of.
 */
export interface RenderBatchDependencies {
  readonly getProject: (projectId: string) => Promise<Project | null>;
  readonly runStage: (batchId: string, shotId: string, stage: "keyframe" | "clip") => Promise<BatchStageRun>;
  readonly bindDirectorStills: typeof bindDirectorStills;
  /** The keyframe QA gate and its retakes (`gateKeyframeWithRetakes`). */
  readonly gateKeyframe: (batchId: string, shotId: string, mayRetake: boolean) => Promise<void>;
  /**
   * The clip's checks after its Run (`batchClipChecks`): playable, telemetry,
   * the colour retake. `eventBridge` is a bridge onto a derived
   * landing, whose colour change is the event (`clipQaVerdict`).
   */
  readonly clipChecks: (batchId: string, projectId: string, shotId: string, clipRun: BatchStageRun, options: { readonly eventBridge: boolean }) => Promise<boolean>;
  readonly logActivity: typeof logActivity;
  readonly hardwareProfileId: () => string | null | undefined;
}

const BATCH_DEFAULTS: RenderBatchDependencies = {
  getProject,
  runStage,
  bindDirectorStills,
  gateKeyframe: gateKeyframeWithRetakes,
  clipChecks: batchClipChecks,
  logActivity,
  hardwareProfileId: () => currentRuntimePolicy().id,
};

export function getRenderBatch(projectId: string): RenderBatchState {
  const active = latestRenderBatch(projectId);
  return publicState(active, projectId);
}

/**
 * Explicitly resume a persisted batch after a server restart. Status reads are
 * deliberately pure: opening a project or polling a GET must never queue GPU
 * work or revive an old worker.
 */
export function resumeRenderBatch(projectId: string): RenderBatchState {
  if (!PUBLIC_ALPHA_RENDER_BATCH_ENABLED) {
    throw new RenderBatchError(PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE, 409);
  }
  const active = latestRenderBatch(projectId);
  ensureRenderBatchWorker(active);
  return publicState(active, projectId);
}

export async function startRenderBatch(
  projectId: string,
  mode: RenderBatchMode,
): Promise<RenderBatchState> {
  if (!PUBLIC_ALPHA_RENDER_BATCH_ENABLED) {
    throw new RenderBatchError(PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE, 409);
  }
  const project = await getProject(projectId);
  if (!project) throw new RenderBatchError("Project not found.", 404);

  /*
   * Bridges render after the shot they land on (`landingsFirst`); the order is
   * persisted as `targetIds`, so a resumed batch keeps it.
   */
  const targets = selectRenderBatchShotIds(project, mode, currentRuntimePolicy().id);
  // auto-produce with nothing left to render still has work: the assembly.
  if (!targets.length && mode !== "auto-produce") {
    throw new RenderBatchError(
      mode === "finalize-high"
        ? "Nothing to finalize - generate some keyframes first."
        : "Nothing to generate - every shot with a prompt is already done/approved.",
      400,
    );
  }
  if (!targets.length && mode === "auto-produce" && !project.shots.some((s) => s.clip)) {
    throw new RenderBatchError("Nothing to produce - add some shots with prompts first.", 400);
  }

  let state: RenderBatchJobState;
  try {
    state = createRenderBatchJob(projectId, mode, targets);
  } catch (error) {
    if (error instanceof Error && error.message === "ACTIVE_JOB_EXISTS") {
      throw new RenderBatchError("A render batch is already active for this project.", 409);
    }
    if (error instanceof Error && error.message === MAINTENANCE_IN_PROGRESS) {
      throw new RenderBatchError(
        "Project maintenance is changing shots right now. Retry when it finishes.",
        409,
      );
    }
    throw error;
  }

  ensureRenderBatchWorker(state);
  await logActivity(
    projectId,
    "render",
    `${modeLabel(mode)} batch started · ${targets.length} shots`,
  );
  return state;
}

export function stopRenderBatch(projectId: string): RenderBatchState {
  const state = requestStopRenderBatch(projectId);
  ensureRenderBatchWorker(state);
  return publicState(state, projectId);
}

/**
 * THE BATCH LOOP. Exported with its dependencies so a test can drive the
 * order it walks (`RenderBatchDependencies`); the worker calls it with the
 * production defaults.
 */
export async function runBatch(batchId: string, overrides: Partial<RenderBatchDependencies> = {}): Promise<void> {
  const deps: RenderBatchDependencies = { ...BATCH_DEFAULTS, ...overrides };
  let state = getRenderBatchJob(batchId);
  if (!state || !isActive(state)) return;

  try {
    if (state.mode === "finalize-high" && state.done === 0 && !state.currentShotId) {
      await updateProject(state.projectId, { renderQuality: "high" });
    }

    /*
     * THE TRAP #84 NAMES. This loop does keyframe then clip INSIDE each shot,
     * which is the alternating order the render queue (#60) exists to avoid.
     * It is paused behind PUBLIC_ALPHA_RENDER_BATCH_ENABLED. Whoever unpauses
     * it must first turn it into two passes -- every keyframe, then every clip
     * -- or it reintroduces a model swap per shot. Since 2026-09-02 the GPU
     * claim prefers the resident engine, which softens the cost when other
     * producers are queueing too, but a single batch feeding one job at a
     * time gives the claim nothing to reorder.
     */
    for (let i = state.done; i < state.targetIds.length; i += 1) {
      state = getRenderBatchJob(batchId);
      if (!state || state.phase === "stopping") break;

      const shotId = state.targetIds[i];
      // Resume-safe: when this iteration is the shot we crashed on, KEEP the
      // persisted currentStage/currentPromptId so runStage re-attaches to the
      // in-flight stage job instead of colliding with it. Only a genuinely new
      // shot resets the stage cursor.
      const resuming = state.currentShotId === shotId;
      state = updateRenderBatchJob(
        batchId,
        resuming
          ? { currentShotId: shotId }
          : { currentShotId: shotId, currentStage: null, currentPromptId: null },
      );
      if (!state) break;

      const project = await deps.getProject(state.projectId);
      const shot = project?.shots.find((s) => s.id === shotId);
      if (!project || !shot) {
        state = updateRenderBatchJob(batchId, { done: state.done + 1 });
        if (!state) break;
        continue;
      }

      /*
       * REFUSE A SHOT THE CLIP STAGE CAN NEVER ADMIT, BEFORE SPENDING A KEYFRAME
       * ON IT.
       *
       * `enqueueRenderStageJob` refuses a stored `method: "lipsync"` or a
       * non-LTX `motionEngine` at CLIP admission with a 409, which is correct --
       * a producer's older Shot must fail closed rather than render as something
       * else. But the batch reached that refusal only AFTER rendering the
       * keyframe, so a dead-engine shot cost a full keyframe render and then
       * failed anyway. Checking the same condition here costs nothing and fails
       * the shot alone.
       */
      const deadEngine = deadEngineRefusal(shot);
      if (deadEngine) {
        await deps.logActivity(state.projectId, "render", `${deadEngine} · ${shot.label}`, "warn", shotId);
        state = updateRenderBatchJob(batchId, {
          done: state.done + 1,
          failed: state.failed + 1,
        });
        if (!state) break;
        continue;
      }

      /*
       * Whether the batch RENDERED this keyframe decides whether it may throw
       * it away later. See `gateKeyframeWithRetakes`.
       *
       * A landing's still edited from an opening redrawn since is drawn again
       * as well (`batchShotNeedsStill`, §8bw): kept, the bridge onto it would
       * carry every other difference as a dissolve.
       */
      let keyframeRenderedThisPass = false;
      if (state.mode !== "finalize-high" && batchShotNeedsStill(project, shot)) {
        keyframeRenderedThisPass = true;
        /*
         * A PLANNED LANDING IS BOUND JUST BEFORE ITS STILL, from the opening's
         * still as it stands now: drawn earlier in this batch, or retaken by its
         * keyframe gate (§8bw). Not when this turn re-attaches to a still already
         * in flight: that Run was admitted with its direction bound. A refusal
         * (the opening has no still) is this shot's keyframe failure.
         */
        const resumingStill = resuming && state.currentStage === "keyframe" && !!state.currentPromptId;
        let ok = false;
        let bindError: string | null = null;
        if (!resumingStill && shotPlannedLanding(project, shot)) {
          try {
            await bindLandingBeforeItsStill(state.projectId, shotId, batchId, deps.bindDirectorStills);
          } catch (error) {
            bindError = renderStageErrorMessage(error);
          }
        }
        if (bindError) {
          await deps.logActivity(state.projectId, "render", `Keyframe could not be queued · ${bindError}`, "error", shotId);
          state = updateRenderBatchJob(batchId, { error: bindError }) ?? state;
        } else {
          ({ ok } = await deps.runStage(batchId, shotId, "keyframe"));
        }
        state = getRenderBatchJob(batchId);
        if (!state) break;
        if (!ok) {
          /*
           * A bridge that waited for this still cannot land without it
           * (`batchBridgeClipWaitsForLanding`): said, and counted, so a
           * missing bridge clip is never a silent success.
           */
          const stranded = state.mode === "keyframes-only" ? null : batchBridgeClipReleasedBy(
            (await deps.getProject(state.projectId)) ?? project,
            shotId,
            state.targetIds,
            deps.hardwareProfileId(),
          );
          if (stranded) {
            const label = project.shots.find((candidate) => candidate.id === stranded)?.label ?? stranded;
            await deps.logActivity(state.projectId, "render", `Bridge clip not rendered · “${label}” lands on this still, which failed`, "error", stranded);
          }
          state = getRenderBatchJob(batchId);
          if (!state) break;
          state = updateRenderBatchJob(batchId, {
            done: state.done + 1,
            failed: state.failed + 1 + (stranded ? 1 : 0),
          });
          if (!state) break;
          continue;
        }
      }

      // QA gate: inspect the keyframe and auto-retake with fresh seeds before
      // spending minutes of GPU animating a frame a producer would reject.
      if (state.mode !== "finalize-high") {
        await deps.gateKeyframe(batchId, shotId, keyframeRenderedThisPass);
        state = getRenderBatchJob(batchId);
        if (!state || state.phase === "stopping") break;
      }

      state = getRenderBatchJob(batchId);
      if (!state || state.phase === "stopping") break;
      if (state.mode === "keyframes-only") {
        // Board pass ends at the gated keyframe — clips wait for review.
        state = updateRenderBatchJob(batchId, { done: state.done + 1 });
        if (!state) break;
        continue;
      }
      /*
       * OPENING STILL, LANDING STILL, BRIDGE CLIP (§8bw). A bridge whose
       * landing's still this batch draws later waited for it; that still was
       * just drawn, so its clip is taken now, before this shot's own. It was
       * counted done on its own turn, so only a failure is counted here.
       */
      if (keyframeRenderedThisPass && state.mode !== "finalize-high") {
        const released = batchBridgeClipReleasedBy(
          (await deps.getProject(state.projectId)) ?? project,
          shotId,
          state.targetIds,
          deps.hardwareProfileId(),
        );
        if (released) {
          const releasedOk = await renderBatchClip(batchId, state.projectId, released, deps);
          state = getRenderBatchJob(batchId);
          if (!state) break;
          if (!releasedOk) state = updateRenderBatchJob(batchId, { failed: state.failed + 1 });
          if (!state || state.phase === "stopping") break;
        }
      }
      if (state.mode !== "finalize-high") {
        const latest = await deps.getProject(state.projectId);
        if (latest && batchBridgeClipWaitsForLanding(latest, shotId, state.targetIds, deps.hardwareProfileId())) {
          await deps.logActivity(state.projectId, "render", `Bridge clip waits for its landing's still, drawn next in this batch · ${shot.label}`, "info", shotId);
          state = updateRenderBatchJob(batchId, { done: state.done + 1 });
          if (!state) break;
          continue;
        }
      }
      const ok = await renderBatchClip(batchId, state.projectId, shotId, deps);
      state = getRenderBatchJob(batchId);
      if (!state) break;
      state = updateRenderBatchJob(batchId, {
        done: state.done + 1,
        failed: ok ? state.failed : state.failed + 1,
      });
      if (!state) break;
    }

    state = getRenderBatchJob(batchId);
    if (!state) return;
    const halted = batchExecutionLoss.get(batchId) ?? null;
    const terminal = halted
      ? { phase: "failed" as const, error: halted }
      : resolveRenderBatchTerminal(state);
    const terminalPhase =
      terminal.phase === "completed" || terminal.phase === "failed" || terminal.phase === "stopped"
        ? terminal.phase
        : "stopped";

    // Auto-produce: the renders are only half the job — assemble the final cut
    // INSIDE the batch's lifetime (phase "assembling") so the UI/ticker can see
    // the finishing pass instead of a batch that "completed" while ffmpeg
    // grinds invisibly for minutes. A stop/failure mid-batch skips assembly.
    let exportError: string | null = null;
    if (state.mode === "auto-produce" && terminalPhase === "completed") {
      state = updateRenderBatchJob(batchId, {
        assembling: true,
        currentShotId: null,
        currentStage: null,
        currentPromptId: null,
      });
      await deps.logActivity(
        state?.projectId ?? batchId,
        "export",
        "Assembling final cut · finishing pass (motion interpolation + stitch)…",
      );
      try {
        await exportProject(state?.projectId ?? "", { enhance: true });
      } catch (error) {
        exportError = renderStageErrorMessage(error);
        await deps.logActivity(
          state?.projectId ?? batchId,
          "export",
          `Auto-produce export failed: ${exportError}`,
          "error",
        );
      }
    }

    state = updateRenderBatchPhase(batchId, terminalPhase, {
      assembling: false,
      currentShotId: null,
      currentStage: null,
      currentPromptId: null,
      error: exportError ?? terminal.error,
      finishedAt: now(),
    });
    if (!state) return;

    await deps.logActivity(
      state.projectId,
      "render",
      `${modeLabel(state.mode)} batch ${state.phase}${state.error ? ` · ${state.error}` : ""}`,
      state.phase === "completed" && !exportError ? "good" : state.phase === "failed" || exportError ? "error" : "warn",
    );
  } catch (error) {
    const current = getRenderBatchJob(batchId);
    if (!current) return;
    const failed = updateRenderBatchJob(batchId, {
      status: "failed",
      currentStage: null,
      currentPromptId: null,
      error: renderStageErrorMessage(error),
      finishedAt: now(),
    });
    await deps.logActivity(
      current.projectId,
      "render",
      `Batch failed: ${failed?.error ?? renderStageErrorMessage(error)}`,
      "error",
    );
  } finally {
    batchExecutionLoss.delete(batchId);
  }
}

/**
 * One shot's clip with the batch's clip gates: playable, telemetry, the colour
 * retake. A BRIDGE ONTO A DERIVED LANDING is an event
 * (`batchClipIsEventBridge`, §8bw): its colour change is the point, so its
 * colour is never judged as a defect (`clipQaVerdict`).
 */
async function renderBatchClip(batchId: string, projectId: string, shotId: string, deps: RenderBatchDependencies): Promise<boolean> {
  const project = await deps.getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  const eventBridge = !!project && !!shot && batchClipIsEventBridge(project, shot, deps.hardwareProfileId());
  const clipRun = await deps.runStage(batchId, shotId, "clip");
  return deps.clipChecks(batchId, projectId, shotId, clipRun, { eventBridge });
}

/** The production clip checks after a clip Run (`RenderBatchDependencies.clipChecks`). */
async function batchClipChecks(
  batchId: string,
  projectId: string,
  shotId: string,
  clipRun: BatchStageRun,
  options: { readonly eventBridge: boolean },
): Promise<boolean> {
  let ok = clipRun.ok;
  const clipArtifact = completedClipArtifact(clipRun.runId);
  if (ok && clipArtifact) {
    const playable = await verifyClipPlayable(projectId, shotId, clipArtifact);
    if (playable === "failed") ok = false;
    if (playable === "playable") {
      const clipMetrics = await recordShotClipTelemetry(
        projectId,
        shotId,
        clipArtifact,
      );
      await gateClipColorWithRetake(batchId, shotId, clipMetrics, clipArtifact, options.eventBridge);
    }
  }
  return ok;
}

const QA_MAX_RETAKES = 2;

/**
 * Judge the shot's current keyframe; on failure, re-roll the seed and re-render
 * up to QA_MAX_RETAKES times, keeping the best-scoring take if none passes.
 * QA infrastructure failures never block the batch — the gate protects
 * quality, it must not become a new way for renders to die.
 *
 * `mayRetake` IS THE SAFETY RULE, and it is narrow on purpose: a batch may
 * retry its OWN work and must never overwrite work that arrived by another
 * path. The batch skips the keyframe stage for a Shot that already has one, and
 * this gate used to run regardless — so a keyframe the producer approved by
 * hand, or one ADOPTED from a conditioned Qwen run, could be scored by a
 * heuristic and re-rolled away on the next batch. That is destructive twice
 * over: `commitKeyframeQaPatch(..., { keyframe: null })` blanks the Shot before
 * the replacement exists (crash there and the producer has neither), and an
 * adopted keyframe is bound to a receipt whose checkpoint verified its bytes
 * re-hash to the receipted sha256 -- a rendered replacement cannot inherit that,
 * and the stored adoption record would go on naming a ref the Shot no longer
 * carries.
 *
 * A pre-existing keyframe is still MEASURED and recorded, because the reading is
 * useful and costs no GPU. Only the destructive half is withheld.
 */
async function gateKeyframeWithRetakes(
  batchId: string,
  shotId: string,
  mayRetake: boolean,
): Promise<void> {
  const state = getRenderBatchJob(batchId);
  if (!state) return;
  const projectId = state.projectId;
  let best: { keyframe: NonNullable<Shot["keyframe"]>; seed: number; verdict: GateVerdict } | null = null;

  for (let attempt = 0; ; attempt += 1) {
    const project = await getProject(projectId);
    const shot = project?.shots.find((s) => s.id === shotId);
    if (!shot?.keyframe) return;

    let verdict: GateVerdict;
    try {
      verdict = await gateKeyframe(shot.keyframe, shot.method);
      /*
       * The lip-sync mouth gate was here, and it is gone with the lane.
       *
       * It asked the VLM one binary question -- is the mouth unobstructed --
       * because a mic pressed to the lips once passed the face-box check and
       * froze an entire S2V take. That failure was real, but a Shot stored as
       * lip-sync is now refused by `deadEngineRefusal` before its keyframe
       * renders, so the gate had no reachable subject and only cost a VLM call.
       */
    } catch (error) {
      await logActivity(
        projectId,
        "render",
        `QA gate skipped (inspector failed: ${error instanceof Error ? error.message : "unknown"}) · ${shot.label}`,
        "warn",
        shotId,
      );
      return;
    }
    // The fast gate only sees TECHNICAL failures — a batch shipped duplicate
    // people, wrong faces and surreal props with 11/11 passes (2026-07-11).
    // Promote the VLM critic from post-hoc advisory to a REAL gate: a weak
    // score burns a retake with a fresh seed, and the best take still
    // survives if nothing clears the bar. VLM down/null never blocks (the
    // gate protects quality without becoming a new way for renders to die).
    // Tune with VLM_KEYFRAME_GATE (0 disables; default: score < 6 fails).
    let vlmReviewed = false;
    const vlmGate = Number(process.env.VLM_KEYFRAME_GATE ?? 6);
    if (verdict.verdict === "pass" && vlmGate > 0 && project && (await vlmAvailable())) {
      const review = await critiqueKeyframe(refToPath(shot.keyframe), composeShotPrompt(project, shot)).catch(() => null);
      if (review) {
        vlmReviewed = true;
        await appendPreference({
          kind: "vlm-keyframe",
          projectId,
          shotId,
          keyframe: shot.keyframe.filename,
          seed: shot.seed,
          attempt,
          gated: true,
          score: review.score,
          problems: review.problems,
          note: review.note,
        });
        if (review.score < vlmGate) {
          verdict = {
            ...verdict,
            verdict: "fail",
            score: Math.min(verdict.score, review.score / 10),
            reasons: [...verdict.reasons, `VLM critic ${review.score}/10: ${review.problems.slice(0, 2).join("; ") || review.note}`],
          };
        }
      }
    }
    const { phash: _phash, ...qa } = verdict;
    const qaCommit = await commitKeyframeQaPatch(
      projectId,
      shotId,
      shot.keyframe,
      shot.seed,
      {
        qa: {
          ...qa,
          retries: attempt,
          at: new Date().toISOString(),
          gateVersion: GATE_VERSION,
          keyframeFilename: shot.keyframe.filename,
          phash: verdict.phash,
        },
      },
    );
    if (qaCommit.outcome !== "applied") return;
    await appendPreference({
      kind: "qa-keyframe",
      projectId,
      shotId,
      method: shot.method,
      seed: shot.seed,
      attempt,
      verdict: verdict.verdict,
      score: verdict.score,
      reasons: verdict.reasons,
      measured: verdict.measured,
      gateVersion: GATE_VERSION,
      thresholds: GATE,
      keyframe: shot.keyframe.filename,
      phash: verdict.phash,
    });

    if (verdict.verdict === "pass") {
      // already scored by the inline gate above — don't burn a second review
      if (!vlmReviewed) void critiqueFinalTake(projectId, shotId);
      return;
    }
    if (!mayRetake) {
      /*
       * The verdict is recorded above and stands as a reading. Say so and stop:
       * this keyframe is not ours to re-roll.
       */
      await logActivity(
        projectId,
        "render",
        `QA gate flagged the existing keyframe (${verdict.reasons.join("; ")}), keeping it. Regenerate the keyframe yourself if you want a new take · ${shot.label}`,
        "warn",
        shotId,
      );
      return;
    }
    // >= : on tied scores prefer the NEWEST take — the older one already
    // failed review once (a 4-person frame once survived retakes on a tie).
    if (!best || verdict.score >= best.verdict.score) {
      best = { keyframe: shot.keyframe, seed: shot.seed, verdict };
    }

    if (attempt >= QA_MAX_RETAKES) {
      // Out of retries: keep the best-scoring take rather than the last one.
      if (!sameComfyRef(best.keyframe, shot.keyframe) || best.seed !== shot.seed) {
        const { phash: _p, ...bestQa } = best.verdict;
        const bestCommit = await commitKeyframeQaPatch(
          projectId,
          shotId,
          shot.keyframe,
          shot.seed,
          {
            keyframe: best.keyframe,
            seed: best.seed,
            qa: {
              ...bestQa,
              retries: attempt,
              at: new Date().toISOString(),
              gateVersion: GATE_VERSION,
              keyframeFilename: best.keyframe.filename,
              phash: best.verdict.phash,
            },
          },
        );
        if (bestCommit.outcome !== "applied") return;
      }
      await logActivity(
        projectId,
        "render",
        `QA gate: no take passed after ${attempt + 1} tries, keeping best (${best.verdict.reasons.join("; ")}) · ${shot.label}`,
        "warn",
        shotId,
      );
      void critiqueFinalTake(projectId, shotId);
      return;
    }

    await logActivity(
      projectId,
      "render",
      `QA gate rejected keyframe (${verdict.reasons.join("; ")}). Retake ${attempt + 1}/${QA_MAX_RETAKES} with a fresh seed · ${shot.label}`,
      "info",
      shotId,
    );
    const retakeSeed = randomSeed();
    const retakeCommit = await commitKeyframeQaPatch(
      projectId,
      shotId,
      shot.keyframe,
      shot.seed,
      { seed: retakeSeed, keyframe: null, qa: null },
    );
    if (retakeCommit.outcome !== "applied") return;
    const { ok } = await runStage(batchId, shotId, "keyframe");
    if (!ok) {
      // Retake render failed — restore the best take we had and move on.
      const { phash: _p2, ...bestQa } = best.verdict;
      await commitKeyframeQaPatch(
        projectId,
        shotId,
        null,
        retakeSeed,
        {
          keyframe: best.keyframe,
          seed: best.seed,
          status: "completed",
          stage: "keyframe_ready",
          error: null,
          qa: {
            ...bestQa,
            retries: attempt + 1,
            at: new Date().toISOString(),
            gateVersion: GATE_VERSION,
            keyframeFilename: best.keyframe.filename,
            phash: best.verdict.phash,
          },
        },
      );
      return;
    }
  }
}

/**
 * Advisory VLM pass on the shot's FINAL accepted keyframe — fire-and-forget
 * (CPU inference takes a minute or two; the GPU pipeline never waits on it).
 * Scores land in the preference ledger; weak frames get a warn in activity.
 */
async function critiqueFinalTake(projectId: string, shotId: string): Promise<void> {
  try {
    if (!(await vlmAvailable())) return;
    const project = await getProject(projectId);
    const shot = project?.shots.find((s) => s.id === shotId);
    if (!project || !shot?.keyframe) return;
    const review = await critiqueKeyframe(refToPath(shot.keyframe), composeShotPrompt(project, shot));
    if (!review) return;
    await appendPreference({
      kind: "vlm-keyframe",
      projectId,
      shotId,
      keyframe: shot.keyframe.filename,
      seed: shot.seed,
      score: review.score,
      problems: review.problems,
      note: review.note,
    });
    if (review.score <= 4) {
      await logActivity(
        projectId,
        "render",
        `VLM critic scored the keyframe ${review.score}/10 (${review.problems.slice(0, 2).join("; ") || review.note}) · ${shot.label}`,
        "warn",
        shotId,
      );
    }
  } catch {
    /* advisory — never surfaces as a failure */
  }
}

/** Fire-and-forget per-take telemetry — the dashboard heatmap's data source. */
async function recordShotClipTelemetry(
  projectId: string,
  shotId: string,
  expectedArtifact?: BatchClipArtifact,
): Promise<ClipQaMetrics | null> {
  try {
    const project = await getProject(projectId);
    const shot = project?.shots.find((s) => s.id === shotId);
    if (!shot?.clip) return null;
    if (
      expectedArtifact
      && (
        !sameComfyRef(shot.clip, expectedArtifact.clip)
        || (shot.clipRunId ?? null) !== expectedArtifact.clipRunId
      )
    ) {
      return null;
    }
    const inspectedClip = expectedArtifact?.clip ?? shot.clip;
    // No face identity since 2026-12-06 (InsightFace removed, §8dz): the clip's
    // identity columns are no longer written, and the gate judges colour only.
    return (await recordClipTelemetry(projectId, shotId, inspectedClip, {
      method: shot.method,
      // Match the render-attempt engine label (intelligence.engineFor) so
      // clip-metrics and render-attempts agree per shot.
      engine: shot.method === "lipsync" ? "wan-s2v" : resolveMotionEngine(shot.motionEngine, shot.durationSeconds) === "ltx" ? "ltx" : "wan-ti2v",
      label: shot.label,
      clipRunId: expectedArtifact?.clipRunId ?? shot.clipRunId ?? null,
    })) as { colorSpread?: number; colorJumpMax?: number } | null;
  } catch {
    /* advisory */
    return null;
  }
}

// Clip color gate thresholds — calibrated 2026-07-05: healthy takes hold
// spread ~2-3; the LTX mid-take blackout measured 12.74 (and a constant
// ColorTransfer cannot fix within-take variance by construction).
const CLIP_COLOR_SPREAD_MAX = 4;
const CLIP_COLOR_JUMP_MAX = 5;
const CLIP_COLOR_RETRIES = 1; // clips cost GPU-minutes — one re-roll, receipts decide

/** What the clip gate reads of a take (`recordShotClipTelemetry`). */
export interface ClipQaMetrics {
  readonly colorSpread?: number;
  readonly colorJumpMax?: number;
}

/** The gate's word on one take: keep it, or retake it and why. */
export interface ClipQaVerdict {
  readonly keep: boolean;
  /** The palette moved past the floors, and the colour was judged. */
  readonly colour: boolean;
}

/**
 * THE CLIP GATE'S VERDICT ON ONE TAKE, pure.
 *
 * A take whose palette crashes mid-shot (the LTX blackout class, spread 12.74)
 * is retaken. EXCEPT THE COLOUR OF AN EVENT BRIDGE: a bridge onto a derived
 * landing (§8bw) is a change of light by design -- a column of white-hot light
 * bursting out of a wheel, pink rings across the floor -- and the E3 bridges
 * measured spread 6.58 / jump 2.94 and spread 4.04 / jump 7.03 (the repo's own
 * `inspect_clip.py`, 2026-09-26), both over the floors, both the take the owner
 * wanted. Judged as a defect, the gate would re-roll the bridge with a random
 * seed and keep whichever take moved LESS colour, which is the take with less
 * event. So an event bridge's colour is not judged, and an event bridge is
 * kept. The floors themselves are unmeasured on event clips (J0 sizes them).
 *
 * The face-morph criterion (within-take face similarity under 0.35) went with
 * InsightFace on 2026-12-06 (§8dz). No threshold replaces it (the DINOv2 subject
 * ranker went the same day): the artist judges likeness.
 */
export function clipQaVerdict(metrics: ClipQaMetrics | null, options: { readonly eventBridge: boolean }): ClipQaVerdict {
  const spread = metrics?.colorSpread ?? 0;
  const jump = metrics?.colorJumpMax ?? 0;
  const colour = !options.eventBridge && (spread > CLIP_COLOR_SPREAD_MAX || jump > CLIP_COLOR_JUMP_MAX);
  return { keep: !colour, colour };
}

/**
 * Clip-level color gate: a take whose palette crashes mid-shot (the LTX
 * blackout class) gets ONE fresh-seed retake. Both takes' metrics land in
 * telemetry either way — if the retake is also bad, the Director's
 * color-stability finding stays open for the human instead of burning more
 * GPU on blind re-rolls.
 */
async function gateClipColorWithRetake(
  batchId: string,
  shotId: string,
  firstMetrics: ClipQaMetrics | null,
  firstArtifact: BatchClipArtifact,
  eventBridge = false,
): Promise<void> {
  let metrics = firstMetrics;
  let artifact = firstArtifact;
  // Missing telemetry (inspectClip threw → null) must be VISIBLE, not a silent
  // pass — otherwise a clip the gate never actually measured reads as clean.
  if (metrics == null) {
    const s = getRenderBatchJob(batchId);
    if (s) {
      const proj = await getProject(s.projectId);
      const sh = proj?.shots.find((x) => x.id === shotId);
      await logActivity(s.projectId, "render", `Clip QA skipped: clip telemetry unavailable · ${sh?.label ?? shotId}`, "warn", shotId);
    }
    return;
  }
  // A retake that REGRESSES must not be left as the active clip — restore the
  // better original (best-take discipline, like the keyframe gate). Lower = better.
  // An event bridge is always kept (`clipQaVerdict`), so it never reaches a retake.
  const badness = (m: ClipQaMetrics | null) =>
    Math.max(m?.colorSpread ?? Infinity, m?.colorJumpMax ?? Infinity);
  for (let attempt = 0; attempt < CLIP_COLOR_RETRIES; attempt += 1) {
    const spread = metrics?.colorSpread ?? 0;
    const jump = metrics?.colorJumpMax ?? 0;
    const verdict = clipQaVerdict(metrics, { eventBridge });
    if (verdict.keep) return;
    const state = getRenderBatchJob(batchId);
    if (!state || state.phase === "stopping") return;
    const project = await getProject(state.projectId);
    const shot = project?.shots.find((sh) => sh.id === shotId);
    if (!shot) return;
    // Snapshot the exact take measured by the entry gate, so a later user pick
    // can never be mistaken for the batch's original or retake.
    const originalClip = artifact.clip;
    const originalClipRunId = artifact.clipRunId;
    const originalMetrics = metrics;
    const retakeSeed = randomSeed();
    const retakeCommit = await commitClipRetakePatch(
      state.projectId,
      shotId,
      artifact.clip,
      artifact.clipRunId,
      artifact.seed,
      { seed: retakeSeed },
    );
    if (retakeCommit.outcome !== "applied") return;
    await logActivity(
      state.projectId,
      "render",
      `Clip color gate: spread ${spread.toFixed(2)} / jump ${jump.toFixed(2)} over floor. Retaking with a fresh seed · ${shot.label}`,
      "warn",
      shotId,
    );
    const retakeRun = await runStage(batchId, shotId, "clip");
    const ok = retakeRun.ok;
    if (!ok) return;
    const retakeArtifact = completedClipArtifact(retakeRun.runId);
    if (!retakeArtifact) return;
    metrics = await recordShotClipTelemetry(state.projectId, shotId, retakeArtifact);
    const retSpread = metrics?.colorSpread ?? 0;
    // Mirror the ENTRY gate exactly (`clipQaVerdict`), and treat missing
    // telemetry as a FAIL, not a silent pass — a broken clip with no metrics
    // must not be reported "holds".
    const retOk = metrics != null && clipQaVerdict(metrics, { eventBridge }).keep;
    await logActivity(
      state.projectId,
      "render",
      retOk
        ? `Clip gate: retake holds (spread ${retSpread.toFixed(2)}) · ${shot.label}`
        : `Clip gate: retake still failing (spread ${retSpread.toFixed(2)}). Leaving for review · ${shot.label}`,
      retOk ? "good" : "warn",
      shotId,
    );
    // Retake didn't pass AND isn't better than the original → restore the
    // original as the active clip (the retake stays in shot.takes[]).
    let activeArtifact = retakeArtifact;
    if (!retOk && badness(metrics) >= badness(originalMetrics)) {
      const restore = await commitClipRetakePatch(
        state.projectId,
        shotId,
        retakeArtifact.clip,
        retakeArtifact.clipRunId,
        retakeArtifact.seed,
        {
          ...activeClipPatch(originalClip, originalClipRunId),
          seed: artifact.seed,
        },
      );
      if (restore.outcome !== "applied") return;
      await logActivity(
        state.projectId,
        "render",
        `Clip gate: retake regressed (${badness(metrics).toFixed(2)} ≥ original ${badness(originalMetrics).toFixed(2)}). Restored the better original take · ${shot.label}`,
        "warn",
        shotId,
      );
      activeArtifact = {
        clip: originalClip,
        clipRunId: originalClipRunId,
        seed: artifact.seed,
      };
    }
    artifact = activeArtifact;
  }
}

/**
 * A "completed" clip must decode video. The chain path validates internally;
 * this catches single-segment renders and any external corruption (we have
 * receipts for how a 261-byte stub can impersonate a finished take).
 */
async function verifyClipPlayable(
  projectId: string,
  shotId: string,
  expectedArtifact: BatchClipArtifact,
): Promise<"playable" | "failed" | "stale"> {
  const project = await getProject(projectId);
  const shot = project?.shots.find((s) => s.id === shotId);
  if (!shot) return "stale";
  let sec: number;
  try {
    sec = await probeClipSeconds(expectedArtifact.clip);
  } catch {
    return "playable"; // probe infra failure must not fail the shot
  }
  if (sec > 0.5) return "playable";
  const message = `Rendered clip has no decodable video (${sec.toFixed(2)}s).`;
  const commit = await commitPlayableClipFailure(
    projectId,
    shotId,
    expectedArtifact.clip,
    expectedArtifact.clipRunId,
    message,
  );
  if (commit.outcome !== "applied") return "stale";
  await logActivity(
    projectId,
    "render",
    `Clip failed QA: no decodable video · ${shot.label}`,
    "error",
    shotId,
  );
  return "failed";
}

async function runStage(
  batchId: string,
  shotId: string,
  stage: "keyframe" | "clip",
): Promise<BatchStageRun> {
  let state = getRenderBatchJob(batchId);
  if (!state) return { ok: false, runId: null };

  let promptId =
    state.currentShotId === shotId && state.currentStage === stage
      ? state.currentPromptId
      : null;

  if (!promptId) {
    state = updateRenderBatchJob(batchId, {
      currentShotId: shotId,
      currentStage: stage,
      currentPromptId: null,
    });
    if (!state) return { ok: false, runId: null };
    try {
      /*
       * THE KEYFRAME STAGE TAKES THE SOVEREIGN LANE; the clip stage does not
       * need to, because `decideRecoveryRenderLane` already converges UI and
       * batch onto the guarded reference lane, which is unfenced.
       *
       * `enqueueRenderStageJob` refuses `stage === "keyframe"` while
       * `UNPACKAGED_GENERATION_ENABLED` is false, so this branch is the whole
       * reason batch production was structurally impossible rather than merely
       * switched off.
       *
       * Which keyframe lane is decided the same way the Shot panel decides it:
       * the CONDITIONED Qwen Recipe when the Shot carries a hash-bound cast
       * member, the plain z-image Recipe otherwise. A Shot eligible for neither
       * fails THIS shot with its own blocker text -- one bad shot must never
       * kill the batch.
       */
      if (stage === "keyframe") {
        promptId = await admitBatchKeyframe(state.projectId, shotId, state.id);
      } else {
        ({ promptId } = await enqueueRenderStageJob({
          projectId: state.projectId,
          shotId,
          stage,
          parentId: state.id,
        }));
      }
      updateRenderBatchJob(batchId, { currentPromptId: promptId });
    } catch (error) {
      // "Already rendering" means another job (a manual render, or our own
      // orphaned enqueue from before a restart) owns this shot. Adopt it when
      // it is the same shot+stage instead of failing; anything else fails THIS
      // shot only — one bad shot must never kill the whole batch.
      if (error instanceof RenderStageError && error.status === 409) {
        const project = await getProject(state.projectId);
        const shot = project?.shots.find((s) => s.id === shotId);
        const existing = shot?.promptId ? getJob(shot.promptId) : null;
        if (
          existing
          && batchOwnsRenderJob(existing, batchId, shotId, stage)
          && !isTerminalJobStatus(existing.status)
        ) {
          promptId = existing.id;
          updateRenderBatchJob(batchId, { currentPromptId: promptId });
        }
      }
      if (!promptId) {
        const reason = renderStageErrorMessage(error);
        /*
         * DURABLE, not just on the batch row.
         *
         * `updateRenderBatchJob` sets `error` and the loop's own summary
         * ("N of M shot(s) failed.") overwrites it within the same tick, so a
         * shot that fails at ENQUEUE left nothing behind at all: no job in the
         * ledger, no shot error, no activity line. A producer saw a shot quietly
         * not render, and a developer had to race a 300ms poll to read the
         * reason. Whatever the cause, it should be legible after the fact.
         */
        await logActivity(
          state.projectId,
          "render",
          `${stage === "clip" ? "Clip" : "Keyframe"} could not be queued \u00b7 ${reason}`,
          "error",
          shotId,
        );
        updateRenderBatchJob(batchId, { currentPromptId: null, error: reason });
        return { ok: false, runId: null };
      }
    }
  }

  try {
    const result = await waitForRenderJob(batchId, promptId, shotId, stage);
    updateRenderBatchJob(batchId, {
      currentPromptId: null,
      error: result.phase === "failed" ? result.error : null,
    });
    if (result.executionLost) {
      await haltBatchOnExecutionLoss(batchId, shotId, stage, result.executionLost);
    }
    return { ok: result.phase === "completed", runId: promptId };
  } catch (error) {
    updateRenderBatchJob(batchId, {
      currentPromptId: null,
      error: renderStageErrorMessage(error),
    });
    return { ok: false, runId: promptId };
  }
}

async function waitForRenderJob(
  batchId: string,
  jobId: string,
  shotId: string,
  stage: "keyframe" | "clip",
): Promise<{
  phase: "completed" | "failed" | "stopped";
  error: string | null;
  /** The lost reason when ComfyUI lost this Run's accepted prompt; the batch halts on it. */
  executionLost: string | null;
}> {
  ensureGpuJobWorker();
  while (true) {
    const state = getRenderBatchJob(batchId);
    const job = getJob(jobId);
    if (!state || !job) return { phase: "failed", error: "Render job disappeared.", executionLost: null };
    if (!batchOwnsRenderJob(job, batchId, shotId, stage)) {
      return {
        phase: "failed",
        error: "The batch no longer owns this render job; it will not stop or settle it.",
        executionLost: null,
      };
    }

    if (state.phase === "stopping" && job.status !== "stopped") {
      requestStopJob(job.id);
      ensureGpuJobWorker();
    }

    if (job.status === "succeeded") {
      return { phase: "completed", error: null, executionLost: null };
    }
    if (job.status === "failed") {
      return {
        phase: "failed",
        error: job.lastError ?? "Render failed.",
        executionLost: executionLostReason(job),
      };
    }
    if (job.status === "stopped") {
      return { phase: "stopped", error: null, executionLost: null };
    }

    ensureGpuJobWorker();
    await sleep(3000);
  }
}
