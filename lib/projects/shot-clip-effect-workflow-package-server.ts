import "server-only";
import { randomUUID } from "node:crypto";
import { probeClipMediaInfo, refToPath } from "@/lib/comfy/ffmpeg";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { ltx25IcLoraPackageById } from "@/lib/comfy/ltx25-ic-lora-packages";
import {
  activateWorkflowPackageJob,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  stopWorkflowPackageJobAdmission,
  requestStopJob,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import {
  createLtxClipCandidateRender,
  createLtxClipCandidateWindowedRender,
  failLtxClipCandidateRender,
  failLtxClipCandidateWindowed,
  getRenderById,
  listLtxClipCandidatesForShot,
  requestStopLtxClipCandidateWindows,
  type IngredientsRender,
} from "@/lib/projects/ingredients-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { readDecodedClipInfo } from "@/lib/qa/decoded-clip-info";
import { getProject, useClipCandidateAsShotClip } from "@/lib/projects/store";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import {
  discardUnregisteredWorkflowPackageRunInput,
  registerWorkflowPackageRunInputBundleInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { assertWorkflowPackageJobPayloadMatchesCompilationModelManifest } from "@/lib/projects/workflow-package-job-contract";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  clipEffect,
  clipEffectHardwareRefusal,
  clipEffectScene,
  clipEffectsOn,
  type ClipEffectId,
} from "@/lib/projects/clip-effects";
import {
  SHOT_CLIP_EFFECT_CANDIDATE_KIND,
  SHOT_CLIP_EFFECT_INPUT_ORDINAL,
  SHOT_CLIP_EFFECT_INPUT_ROLE,
  SHOT_CLIP_EFFECT_OUTPUT_ROLE,
  SHOT_CLIP_EFFECT_RESOURCE_TYPE,
  ShotClipEffectContractError,
  assertShotClipEffectRequest,
  createShotClipEffectPayload,
  SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS,
  shotClipEffectInputExtension,
  shotClipEffectLatentPositions,
  shotClipEffectMaxFrames,
  shotClipEffectOutputPrefix,
  shotClipEffectRunPackageId,
  shotClipEffectSourceSnapshot,
} from "@/lib/projects/shot-clip-effect-workflow-package-contract";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import { probeTimelineEditSource } from "@/lib/projects/timeline-edit-media";
import {
  CLIP_EFFECT_MIN_WINDOW_FRAMES,
  CLIP_EFFECT_WINDOW_OVERLAP_FRAMES,
  planClipEffectWindows,
  type ClipEffectClipSize,
  type ClipEffectWindowPlanEntry,
} from "@/lib/projects/clip-effect-windows";
import {
  admitClipEffectWindow,
  clipEffectWindowsWorkerRunning,
  ensureClipEffectWindowsWorker,
  type ClipEffectWindowsDependencies,
} from "@/lib/projects/shot-clip-effect-windows-server";
import { slugify } from "@/lib/utils";
import { readLabChain } from "@/lib/lab/lab-chain-store";

/**
 * Admission, projection, use and stop for the Creative Lab clip effects.
 *
 * The admission ladder is the storyboard panel lane's, in the same order and
 * with the same failure statuses, with one addition at the front: the machine.
 * Every effect runs only where its LoRA is installed, so a request on any other
 * machine is refused by name before anything is read, compiled or staged.
 *
 * The Run is PROJECT AND SHOT SCOPED at the clip stage. The ledger's
 * active-Shot triggers keep a clip render, a keyframe and a second effect off
 * the Shot while it runs; the candidate record, keyed by the Run id, is what
 * the worker claims, settles or fails. The Shot itself is untouched until the
 * artist uses the result.
 */

export type ShotClipEffectCandidateState = "queued" | "rendering" | "completed" | "failed" | "stopped";

export interface ShotClipEffectCandidateView {
  readonly id: string;
  readonly effectId: string;
  readonly effectLabel: string;
  readonly instruction: string;
  readonly seed: number | null;
  readonly state: ShotClipEffectCandidateState;
  readonly error: string | null;
  readonly video: ComfyRef | null;
  readonly sourceClip: ComfyRef | null;
  /** The Shot's clip is this candidate's result. */
  readonly inUse: boolean;
  /** The candidate was made from the clip the Shot holds now. */
  readonly fromCurrentClip: boolean;
  readonly shortSide: number | null;
  readonly loraStrength: number | null;
  readonly createdAt: string;
  /** A long clip made in windows: how far it has got, and whether nothing is driving it. */
  readonly windows: {
    readonly count: number;
    readonly completed: number;
    /** 1-based window being rendered or next to start; null once all have finished. */
    readonly current: number | null;
    /** Rendering, but no window Run is active and no orchestrator runs: Resume carries on. */
    readonly stalled: boolean;
  } | null;
}

export interface ShotClipEffectsProjection {
  /** The effects this machine runs; empty everywhere but the DGX Spark. */
  readonly effects: readonly ClipEffectId[];
  /** The Shot's own words an instruction draft starts from. */
  readonly scene: string;
  readonly hasClip: boolean;
  /** The clip's own pixels, which the panel starts an effect's size at, and its length at the shot's frame rate, which the time is estimated from; null when they could not be read. */
  readonly clipSize: (ClipEffectClipSize & { readonly frames: number }) | null;
  readonly candidates: readonly ShotClipEffectCandidateView[];
  readonly running: boolean;
}

export class ShotClipEffectError extends Error {
  readonly status: number;
  constructor(message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "ShotClipEffectError";
    this.status = status;
  }
}

export interface ShotClipEffectDependencies {
  getProject: typeof getProject;
  identify: typeof identifyLocalArtifact;
  probe: typeof probeClipMediaInfo;
  sourcePath: typeof refToPath;
  compile: typeof compileWorkflowPackage;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInput: typeof discardUnregisteredWorkflowPackageRunInput;
  registerInputBundle: typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  createCandidate: typeof createLtxClipCandidateRender;
  failCandidate: typeof failLtxClipCandidateRender;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  stopAdmission: typeof stopWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  listCandidates: typeof listLtxClipCandidatesForShot;
  getCandidate: typeof getRenderById;
  useCandidate: typeof useClipCandidateAsShotClip;
  requestStop: typeof requestStopJob;
  countFrames: typeof probeTimelineEditSource;
  clipSize(ref: ComfyRef): Promise<ClipEffectClipSize & { readonly seconds: number }>;
  createWindowed: typeof createLtxClipCandidateWindowedRender;
  failWindowed: typeof failLtxClipCandidateWindowed;
  requestStopWindows: typeof requestStopLtxClipCandidateWindows;
  admitWindow: typeof admitClipEffectWindow;
  startWindows: typeof ensureClipEffectWindowsWorker;
  windowsRunning: typeof clipEffectWindowsWorkerRunning;
  /** Passed to the window orchestrator: the same injected Ledger, catalog and store a test gives admission. */
  windows: Partial<ClipEffectWindowsDependencies>;
  /** The R&D Lab's chain record, which a Lab-made candidate is adopted against. */
  readChain: typeof readLabChain;
  ensureWorker(): void;
  hardwareProfileId(): string;
  newRunId(): string;
}

const DEPENDENCIES: ShotClipEffectDependencies = {
  getProject,
  identify: identifyLocalArtifact,
  probe: probeClipMediaInfo,
  sourcePath: refToPath,
  compile: compileWorkflowPackage,
  stageInput: stageWorkflowPackageRunInput,
  discardInput: discardUnregisteredWorkflowPackageRunInput,
  registerInputBundle: registerWorkflowPackageRunInputBundleInCurrentTransaction,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  createAdmitting: createWorkflowPackageJobAdmitting,
  createCandidate: createLtxClipCandidateRender,
  failCandidate: failLtxClipCandidateRender,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  stopAdmission: stopWorkflowPackageJobAdmission,
  getJob,
  listCandidates: listLtxClipCandidatesForShot,
  getCandidate: getRenderById,
  useCandidate: useClipCandidateAsShotClip,
  requestStop: requestStopJob,
  countFrames: probeTimelineEditSource,
  /* Decoded once per content and remembered: the panel polls this projection while an effect runs. */
  clipSize: async (ref) => readDecodedClipInfo(ref, await identifyLocalArtifact(ref)),
  createWindowed: createLtxClipCandidateWindowedRender,
  failWindowed: failLtxClipCandidateWindowed,
  requestStopWindows: requestStopLtxClipCandidateWindows,
  admitWindow: admitClipEffectWindow,
  startWindows: ensureClipEffectWindowsWorker,
  windowsRunning: clipEffectWindowsWorkerRunning,
  windows: {},
  readChain: readLabChain,
  ensureWorker: ensureGpuJobWorker,
  hardwareProfileId: () => currentRuntimePolicy().id,
  newRunId: () => randomUUID(),
};

/** What the window orchestrator runs on: the same ledger, catalog, store and machine this admission was given. */
function windowDependenciesOf(dependencies: ShotClipEffectDependencies): Partial<ClipEffectWindowsDependencies> {
  return {
    compile: dependencies.compile,
    stageInput: dependencies.stageInput,
    discardInput: dependencies.discardInput,
    registerInputBundle: dependencies.registerInputBundle,
    prepareReceipt: dependencies.prepareReceipt,
    createAdmitting: dependencies.createAdmitting,
    activate: dependencies.activate,
    failAdmission: dependencies.failAdmission,
    getJob: dependencies.getJob,
    requestStop: dependencies.requestStop,
    getCandidate: dependencies.getCandidate,
    identify: dependencies.identify,
    ensureWorker: dependencies.ensureWorker,
    hardwareProfileId: dependencies.hardwareProfileId,
    newRunId: dependencies.newRunId,
    ...dependencies.windows,
  };
}

/**
 * A LONG CLIP'S ADMISSION: the candidate is created as the orchestrator's
 * durable cursor, its first window is cut and admitted here so a refusal
 * reaches the artist now, and the orchestrator carries the rest.
 */
async function admitWindowedShotClipEffect(args: {
  readonly input: { readonly projectId: string; readonly shotId: string };
  readonly project: Project;
  readonly shot: Shot;
  readonly clip: ComfyRef;
  readonly request: ReturnType<typeof assertShotClipEffectRequest>;
  readonly identity: { readonly sha256: string; readonly byteLength: number };
  readonly timing: { readonly frames: number; readonly fpsNumerator: number; readonly fpsDenominator: number };
  readonly windowPlan: readonly ClipEffectWindowPlanEntry[];
  readonly dependencies: ShotClipEffectDependencies;
  readonly overrides: Partial<ShotClipEffectDependencies>;
}): Promise<ShotClipEffectsProjection> {
  const { input, project, shot, clip, request, identity, timing, windowPlan, dependencies, overrides } = args;
  const effect = clipEffect(request.effectId)!;
  const candidateId = dependencies.newRunId();
  const windowOverrides = windowDependenciesOf(dependencies);
  try {
    await dependencies.createWindowed({
      id: candidateId,
      projectId: project.id,
      shotId: shot.id,
      candidateKind: SHOT_CLIP_EFFECT_CANDIDATE_KIND,
      sourceClip: { filename: clip.filename, subfolder: clip.subfolder ?? "", type: clip.type ?? "output" },
      prompt: request.instruction,
      effectId: request.effectId,
      effectLabel: effect.label,
      seed: request.seed,
      windows: {
        totalFrames: timing.frames,
        fpsNumerator: timing.fpsNumerator,
        fpsDenominator: timing.fpsDenominator,
        windowFrames: windowPlan[0].frames,
        overlapFrames: CLIP_EFFECT_WINDOW_OVERLAP_FRAMES,
        shortSide: request.shortSide,
        loraStrength: request.loraStrength,
        clipSha256: identity.sha256,
        clipByteLength: identity.byteLength,
        clipRunId: shot.clipRunId ?? null,
        outputPrefix: shotClipEffectOutputPrefix(project.slug, slugify(shot.label), request.effectId),
        /* Decided ONCE, here: every window executes this package, whatever the switch says by the time it runs. */
        packageId: shotClipEffectRunPackageId(request.effectId, dependencies.hardwareProfileId()),
        entries: windowPlan.map((entry) => ({ ...entry, runId: null, status: "pending" as const, video: null, error: null })),
      },
    });
  } catch (error) {
    throw new ShotClipEffectError("The windowed effect could not be recorded.", 500, { cause: error });
  }
  try {
    const first = await dependencies.admitWindow(candidateId, 0, windowOverrides);
    if (first !== "admitted") throw new Error("Another Run owns this shot right now; wait for it to finish.");
  } catch (error) {
    const reason = error instanceof Error ? error.message : "The first window could not start.";
    await dependencies.failWindowed({ id: candidateId, reason: `Window 1 of ${windowPlan.length} could not start: ${reason}` });
    throw new ShotClipEffectError(reason, 409, { cause: error });
  }
  void dependencies.startWindows(candidateId, windowOverrides);
  const projection = await projectShotClipEffects(input, overrides);
  if (!projection) throw new ShotClipEffectError("The effect is queued, but the shot is no longer readable.", 503);
  return projection;
}

function sameRef(a: ComfyRef | null | undefined, b: ComfyRef | null | undefined): boolean {
  return Boolean(a && b && a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output"));
}

function candidateState(render: IngredientsRender, job: JobRecord | null): ShotClipEffectCandidateState {
  if (render.status === "completed") return "completed";
  if (render.status === "failed") return job?.status === "stopped" ? "stopped" : "failed";
  if (job?.status === "claimed" || job?.status === "running") return "rendering";
  if (job && (job.status === "failed" || job.status === "stopped")) return job.status;
  return "queued";
}

function windowedCandidateView(render: IngredientsRender & { windows: NonNullable<IngredientsRender["windows"]> }, shot: Shot, dependencies: ShotClipEffectDependencies): ShotClipEffectCandidateView {
  const { entries } = render.windows;
  const active = entries.find((entry) => entry.status === "rendering") ?? null;
  const job = active?.runId ? dependencies.getJob(active.runId) : null;
  const jobActive = Boolean(job && (job.status === "admitting" || job.status === "queued" || job.status === "claimed" || job.status === "running"));
  const completed = entries.filter((entry) => entry.status === "completed").length;
  const next = active ?? entries.find((entry) => entry.status === "pending") ?? null;
  const state: ShotClipEffectCandidateState = render.status === "completed"
    ? "completed"
    : render.status === "failed"
      ? (render.windows.stopRequested ? "stopped" : "failed")
      : job?.status === "claimed" || job?.status === "running" ? "rendering" : "queued";
  return {
    id: render.id,
    effectId: render.effectId ?? "",
    effectLabel: render.effectLabel ?? clipEffect(render.effectId)?.label ?? "Effect",
    instruction: render.prompt,
    seed: typeof render.seed === "number" ? render.seed : null,
    state,
    error: render.error ?? null,
    video: render.video ?? null,
    sourceClip: render.sourceClip ?? null,
    inUse: Boolean(render.video && sameRef(shot.clip, render.video) && (shot.clipRunId ?? null) === null),
    fromCurrentClip: sameRef(shot.clip, render.sourceClip),
    shortSide: render.windows.shortSide,
    loraStrength: render.windows.loraStrength,
    createdAt: render.createdAt,
    windows: {
      count: entries.length,
      completed,
      current: next ? next.index + 1 : null,
      stalled: render.status === "rendering" && !jobActive && !dependencies.windowsRunning(render.id),
    },
  };
}

function candidateView(render: IngredientsRender, shot: Shot, dependencies: ShotClipEffectDependencies): ShotClipEffectCandidateView {
  if (render.windows) return windowedCandidateView(render as IngredientsRender & { windows: NonNullable<IngredientsRender["windows"]> }, shot, dependencies);
  const job = dependencies.getJob(render.promptId);
  let shortSide: number | null = null;
  let loraStrength: number | null = null;
  try {
    const source = shotClipEffectSourceSnapshot((job?.payload as { resource?: { sourceSnapshot?: unknown } } | undefined)?.resource?.sourceSnapshot);
    shortSide = source.shortSide;
    loraStrength = source.loraStrength;
  } catch {
    /* A candidate whose Run row is gone still shows; its size and strength are simply unknown. */
  }
  const state = candidateState(render, job);
  return {
    id: render.id,
    effectId: render.effectId ?? "",
    effectLabel: render.effectLabel ?? clipEffect(render.effectId)?.label ?? "Effect",
    instruction: render.prompt,
    seed: typeof render.seed === "number" ? render.seed : null,
    state,
    error: render.error ?? (state === "failed" || state === "stopped" ? job?.lastError ?? null : null),
    video: render.video ?? null,
    sourceClip: render.sourceClip ?? null,
    /* A Lab-made candidate is adopted with no single Run, like a joined window clip. */
    inUse: Boolean(render.video && sameRef(shot.clip, render.video)
      && (render.labChain ? (shot.clipRunId ?? null) === null : shot.clipRunId === render.promptId)),
    fromCurrentClip: sameRef(shot.clip, render.sourceClip),
    shortSide,
    loraStrength,
    createdAt: render.createdAt,
    windows: null,
  };
}

async function findShot(projectId: string, shotId: string, dependencies: ShotClipEffectDependencies) {
  const project = await dependencies.getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  return project && shot ? { project, shot } : null;
}

export async function projectShotClipEffects(
  input: { readonly projectId: string; readonly shotId: string },
  overrides: Partial<ShotClipEffectDependencies> = {},
): Promise<ShotClipEffectsProjection | null> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const found = await findShot(input.projectId, input.shotId, dependencies);
  if (!found) return null;
  const effects = clipEffectsOn(dependencies.hardwareProfileId());
  /* Off the Spark there is nothing to show: the list stays empty and no candidate store is read. */
  const renders = effects.length > 0
    ? await dependencies.listCandidates({ projectId: input.projectId, shotId: input.shotId, candidateKind: SHOT_CLIP_EFFECT_CANDIDATE_KIND })
    : [];
  const candidates = renders.map((render) => candidateView(render, found.shot, dependencies));
  const measured = effects.length > 0 && found.shot.clip ? await dependencies.clipSize(found.shot.clip).catch(() => null) : null;
  const clipSize = measured ? { width: measured.width, height: measured.height, frames: Math.max(1, Math.round(measured.seconds * found.shot.fps)) } : null;
  return {
    effects,
    scene: clipEffectScene(found.shot),
    hasClip: Boolean(found.shot.clip),
    clipSize,
    candidates,
    running: candidates.some((candidate) => candidate.state === "queued" || candidate.state === "rendering"),
  };
}

export async function admitShotClipEffect(
  input: {
    readonly projectId: string;
    readonly shotId: string;
    readonly effectId: unknown;
    readonly instruction: unknown;
    readonly seed: unknown;
    readonly shortSide: unknown;
    readonly loraStrength: unknown;
  },
  overrides: Partial<ShotClipEffectDependencies> = {},
): Promise<ShotClipEffectsProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };

  /* THE MACHINE FIRST: nothing is read, compiled or staged for an effect this machine cannot run. */
  const refusal = clipEffectHardwareRefusal(input.effectId, dependencies.hardwareProfileId());
  if (refusal) throw new ShotClipEffectError(refusal, clipEffect(input.effectId) ? 409 : 400);

  let request;
  try {
    request = assertShotClipEffectRequest(input);
  } catch (error) {
    /* The contract's refusal keeps its words; an unexpected failure's text goes to the server log (P0 #18). */
    if (!(error instanceof ShotClipEffectContractError)) console.error("Reading a clip effect request failed", error);
    throw new ShotClipEffectError(error instanceof ShotClipEffectContractError ? error.message : "The clip effect request is invalid.", 400, { cause: error });
  }
  const effect = clipEffect(request.effectId)!;

  const found = await findShot(input.projectId, input.shotId, dependencies);
  if (!found) throw new ShotClipEffectError("Shot not found.", 404);
  const { project, shot } = found;
  const clip = shot.clip;
  if (!clip) throw new ShotClipEffectError("This shot has no clip yet; an effect works on a finished clip.", 409);
  if (shot.promptId || shot.status === "queued" || shot.status === "rendering") {
    throw new ShotClipEffectError("Wait for the shot's current render to finish.", 409);
  }

  /* THE SOURCE CLIP, by its bytes. The official graph carries the clip's own audio, so a clip without an audio track is refused here, by name. */
  let identity;
  let extension;
  let windowPlan: readonly ClipEffectWindowPlanEntry[] | null = null;
  let timing: { frames: number; fpsNumerator: number; fpsDenominator: number };
  try {
    extension = shotClipEffectInputExtension(clip.filename);
    identity = await dependencies.identify(clip);
    const media = await dependencies.probe(clip);
    if (media.audioSha256 === null) {
      throw new ShotClipEffectContractError("invalid-source", "This clip has no audio track. The effect graph carries the clip's own audio through, so it needs one.");
    }
    /* EXACT FRAMES, decoded and counted, because windows are cut by frame number. */
    const counted = await dependencies.countFrames(clip, shot.clipRunId ?? null);
    if (counted.sha256 !== identity.sha256 || counted.byteLength !== identity.byteLength) {
      throw new ShotClipEffectContractError("invalid-source", "The shot's clip changed while it was being read; try again.");
    }
    timing = { frames: counted.frameCount, fpsNumerator: counted.fpsNumerator, fpsDenominator: counted.fpsDenominator };
    /*
     * THE MEASURED CEILING: a clip that fits in one pass is one Run, as it
     * always was. A longer clip is cut into windows of the longest length that
     * fits at this size, each its own Run; a size too large for even a
     * two-second window is refused here, before anything is staged or queued.
     */
    if (shotClipEffectLatentPositions({ width: media.width, height: media.height, frames: timing.frames }, request.shortSide) > SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS) {
      const windowFrames = shotClipEffectMaxFrames(media, request.shortSide);
      if (windowFrames < CLIP_EFFECT_MIN_WINDOW_FRAMES) {
        const seconds = (windowFrames * timing.fpsDenominator / timing.fpsNumerator).toFixed(1);
        throw new ShotClipEffectContractError(
          "invalid-source",
          `This clip is ${timing.frames} frames; at ${request.shortSide}px one pass fits only ${windowFrames} frames (${seconds} s) with the memory headroom kept, too short to cut it into windows. Choose a smaller size.`,
        );
      }
      windowPlan = planClipEffectWindows({ totalFrames: timing.frames, windowFrames });
    }
  } catch (error) {
    throw new ShotClipEffectError(
      error instanceof ShotClipEffectContractError ? error.message : "The shot's clip could not be read; render it again or restore a past take.",
      409,
      { cause: error },
    );
  }

  if (windowPlan) {
    return admitWindowedShotClipEffect({ input, project, shot, clip, request, identity, timing, windowPlan, dependencies, overrides });
  }

  const runId = dependencies.newRunId();
  const runPackageId = shotClipEffectRunPackageId(request.effectId, dependencies.hardwareProfileId());
  let payload;
  try {
    payload = createShotClipEffectPayload(shotClipEffectSourceSnapshot({
      projectId: project.id,
      shotId: shot.id,
      candidateId: runId,
      effectId: request.effectId,
      packageId: runPackageId,
      sourceClip: {
        filename: clip.filename,
        subfolder: clip.subfolder ?? "",
        type: clip.type ?? "output",
        clipRunId: shot.clipRunId ?? null,
        sha256: identity.sha256,
        byteLength: identity.byteLength,
        extension,
      },
      instruction: request.instruction,
      seed: request.seed,
      shortSide: request.shortSide,
      loraStrength: request.loraStrength,
      outputPrefix: shotClipEffectOutputPrefix(project.slug, slugify(shot.label), request.effectId),
    }));
  } catch (error) {
    /* The contract's refusal keeps its words; an unexpected failure's text goes to the server log (P0 #18). */
    if (!(error instanceof ShotClipEffectContractError)) console.error("Building a clip effect's source failed", error);
    throw new ShotClipEffectError(error instanceof ShotClipEffectContractError ? error.message : "The clip effect source is invalid.", 409, { cause: error });
  }

  const pkg = ltx25IcLoraPackageById(runPackageId)!;
  let compilation;
  try {
    compilation = await dependencies.compile({ artifactId: pkg.packageId, expectedRevisionId: pkg.revisionId, bindings: payload.bindings });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw new ShotClipEffectError(
      `The pinned ${pkg.packageId} Workflow Package is unavailable: ${error instanceof Error ? error.message : "unknown catalog error"}`,
      503,
      { cause: error },
    );
  }

  /* THE CLIP, frozen into a Run-owned input named by its hash. */
  let staged: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>;
  try {
    staged = await dependencies.stageInput({
      runId,
      role: SHOT_CLIP_EFFECT_INPUT_ROLE,
      ordinal: SHOT_CLIP_EFFECT_INPUT_ORDINAL,
      mediaKind: "video",
      sourcePath: dependencies.sourcePath(clip),
      extension,
      expectedSource: { sha256: identity.sha256, byteLength: identity.byteLength },
    });
  } catch (error) {
    throw new ShotClipEffectError("The shot's clip changed while it was being frozen for the effect; try again.", 409, { cause: error });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      id: runId,
      resourceType: SHOT_CLIP_EFFECT_RESOURCE_TYPE,
      resourceId: runId,
      /* PROJECT AND SHOT SCOPED at the clip stage: the ledger aborts any other shape for this resource type. */
      projectId: project.id,
      shotId: shot.id,
      stage: "clip",
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        const receipt = dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
          preparedInputArtifacts: [{
            role: staged.role,
            mediaKind: staged.mediaKind,
            cardinality: "one" as const,
            slotId: "sourceVideo",
            artifact: { sha256: staged.sha256, byteLength: staged.byteLength, locator: staged.locator },
          }],
        });
        dependencies.registerInputBundle({ prepared: [staged], receiptEvents: receipt.events });
        return receipt;
      },
    });
  } catch (error) {
    try { await dependencies.discardInput(staged); } catch { /* an orphaned input is swept by recovery */ }
    if (error instanceof Error && (error.message.includes("ACTIVE_JOB_EXISTS") || error.message.includes("MAINTENANCE_IN_PROGRESS"))) {
      throw new ShotClipEffectError(
        error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Project maintenance is active; no effect Run was created."
          : "Another Run owns this shot right now; wait for it to finish.",
        409,
        { cause: error },
      );
    }
    throw new ShotClipEffectError("The clip effect Run could not be initialized.", 500, { cause: error });
  }

  const identityOf = { id: job.id, resourceType: SHOT_CLIP_EFFECT_RESOURCE_TYPE, resourceId: runId };
  let claim;
  try {
    claim = await dependencies.createCandidate({
      id: runId,
      runId: job.id,
      projectId: project.id,
      shotId: shot.id,
      candidateKind: SHOT_CLIP_EFFECT_CANDIDATE_KIND,
      sourceClip: { filename: clip.filename, subfolder: clip.subfolder ?? "", type: clip.type ?? "output" },
      prompt: request.instruction,
      effectId: request.effectId,
      effectLabel: effect.label,
      seed: request.seed,
    });
  } catch (error) {
    /* An unknown store state is not proof of failure: the Run stays admitting for reconciliation. */
    try { dependencies.ensureWorker(); } catch { /* the admitting Run is the recovery cursor */ }
    throw new ShotClipEffectError("The effect Run is durably prepared, but its candidate could not be recorded yet.", 503, { cause: error });
  }
  if (claim.outcome === "diverged") {
    const reason = "Another candidate already holds this effect Run's id.";
    dependencies.failAdmission(identityOf, reason);
    throw new ShotClipEffectError(reason, 409);
  }

  let activated = dependencies.activate(identityOf);
  if (!activated) {
    const replay = dependencies.getJob(job.id);
    if (replay?.kind === "workflow-package" && (replay.status === "queued" || replay.status === "claimed" || replay.status === "running")) {
      activated = replay;
    } else {
      const stopped = replay?.status === "admitting" && replay.stopRequested;
      const reason = stopped ? "The clip effect Run was stopped before it started." : "The clip effect Run could not activate its initialized receipt.";
      try {
        await dependencies.failCandidate({ id: runId, runId: job.id, reason });
      } catch (error) {
        throw new ShotClipEffectError(`${reason} Its candidate is held for reconciliation.`, 503, { cause: error });
      }
      if (stopped) dependencies.stopAdmission(identityOf);
      else dependencies.failAdmission(identityOf, reason);
      throw new ShotClipEffectError(reason, 409);
    }
  }

  /* Activation is the point of no return; a failed worker kick is resumed by startup reconciliation. */
  try { dependencies.ensureWorker(); } catch { /* durable queue ownership is authoritative */ }

  const projection = await projectShotClipEffects(input, overrides);
  if (!projection) throw new ShotClipEffectError("The effect is queued, but the shot is no longer readable.", 503);
  return projection;
}

async function exactCandidate(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  dependencies: ShotClipEffectDependencies,
): Promise<IngredientsRender> {
  const render = await dependencies.getCandidate(input.candidateId);
  if (
    !render
    || render.lane !== "ltx-clip-candidate"
    || render.candidateKind !== SHOT_CLIP_EFFECT_CANDIDATE_KIND
    || render.projectId !== input.projectId
    || render.shotId !== input.shotId
  ) {
    throw new ShotClipEffectError("That effect result does not belong to this shot.", 404);
  }
  return render;
}

/**
 * Use a finished effect result as the Shot's clip. The candidate's settled
 * video must be the exact output its Run recorded, so a record edited by hand
 * or a Run that never succeeded cannot become the Shot's clip.
 */
export async function useShotClipEffectCandidate(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<ShotClipEffectDependencies> = {},
): Promise<ShotClipEffectsProjection & { readonly shot: Shot }> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await exactCandidate(input, dependencies);
  if (render.labChain) return useLabChainCandidate(input, render, dependencies, overrides);
  if (render.windows) return useWindowedCandidate(input, render, dependencies, overrides);
  const job = dependencies.getJob(render.promptId);
  const output = (job?.result as { workflowPackageOutput?: { role?: unknown; ref?: ComfyRef } } | undefined)?.workflowPackageOutput;
  if (
    render.status !== "completed"
    || !render.video
    || !job
    || job.status !== "succeeded"
    || job.kind !== "workflow-package"
    || job.resourceType !== SHOT_CLIP_EFFECT_RESOURCE_TYPE
    || job.resourceId !== render.id
    || job.projectId !== input.projectId
    || job.shotId !== input.shotId
    || output?.role !== SHOT_CLIP_EFFECT_OUTPUT_ROLE
    || !sameRef(output.ref, render.video)
  ) {
    throw new ShotClipEffectError("Only a finished effect result whose Run recorded this exact clip can be used.", 409);
  }
  const commit = await dependencies.useCandidate(input.projectId, input.shotId, { video: render.video, runId: render.promptId });
  if (commit.outcome === "shot-not-found") throw new ShotClipEffectError("Shot not found.", 404);
  if (commit.outcome === "busy") throw new ShotClipEffectError("Wait for the shot's current render to finish.", 409);
  const projection = await projectShotClipEffects(input, overrides);
  if (!projection || !commit.shot) throw new ShotClipEffectError("Shot not found.", 404);
  return { ...projection, shot: commit.shot };
}

/**
 * A WINDOWED RESULT is used only when every window's Run succeeded and recorded
 * exactly that window's clip, and the joined clip on disk is still the bytes
 * the join recorded. The joined clip is a derivative of several Runs, so the
 * Shot records no single Run for it.
 */
async function useWindowedCandidate(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  render: IngredientsRender,
  dependencies: ShotClipEffectDependencies,
  overrides: Partial<ShotClipEffectDependencies>,
): Promise<ShotClipEffectsProjection & { readonly shot: Shot }> {
  const windows = render.windows!;
  const refuse = () => new ShotClipEffectError("Only a finished effect result whose every window Run recorded its clip, and whose joined clip is unchanged, can be used.", 409);
  if (render.status !== "completed" || !windows.join || !render.video || !sameRef(render.video, windows.join.output)) throw refuse();
  for (const entry of windows.entries) {
    const job = entry.runId ? dependencies.getJob(entry.runId) : null;
    const output = (job?.result as { workflowPackageOutput?: { role?: unknown; ref?: ComfyRef } } | undefined)?.workflowPackageOutput;
    if (
      entry.status !== "completed" || !entry.video || !job || job.status !== "succeeded"
      || job.kind !== "workflow-package" || job.resourceType !== SHOT_CLIP_EFFECT_RESOURCE_TYPE || job.resourceId !== render.id
      || job.projectId !== input.projectId || job.shotId !== input.shotId
      || output?.role !== SHOT_CLIP_EFFECT_OUTPUT_ROLE || !sameRef(output.ref, entry.video)
    ) throw refuse();
  }
  let joined;
  try {
    joined = await dependencies.identify(windows.join.output);
  } catch (error) {
    throw new ShotClipEffectError("The joined clip is missing from disk.", 409, { cause: error });
  }
  if (joined.sha256 !== windows.join.sha256 || joined.byteLength !== windows.join.byteLength) throw refuse();
  const commit = await dependencies.useCandidate(input.projectId, input.shotId, { video: windows.join.output, runId: null });
  if (commit.outcome === "shot-not-found") throw new ShotClipEffectError("Shot not found.", 404);
  if (commit.outcome === "busy") throw new ShotClipEffectError("Wait for the shot's current render to finish.", 409);
  const projection = await projectShotClipEffects(input, overrides);
  if (!projection || !commit.shot) throw new ShotClipEffectError("Shot not found.", 404);
  return { ...projection, shot: commit.shot };
}

/**
 * AN R&D LAB RESULT (2026-09-26) is used only when its chain finished, was
 * made from THIS shot's clip, recorded this candidate and exactly this file,
 * and the file on disk is still those bytes. A chain is windows and a CPU
 * master, so the Shot records no single Run for it, like a joined clip.
 */
async function useLabChainCandidate(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  render: IngredientsRender,
  dependencies: ShotClipEffectDependencies,
  overrides: Partial<ShotClipEffectDependencies>,
): Promise<ShotClipEffectsProjection & { readonly shot: Shot }> {
  const recorded = render.labChain!;
  const refuse = (why: string) => new ShotClipEffectError(`Only a finished R&D Lab result whose chain recorded exactly this file can be used: ${why}.`, 409);
  if (render.status !== "completed" || !render.video) throw refuse("it is not finished");
  const chain = dependencies.readChain(recorded.chainId);
  if (!chain || chain.status !== "completed") throw refuse("its chain did not complete");
  const origin = chain.source.origin;
  if (origin.kind !== "shot-clip" || origin.projectId !== input.projectId || origin.shotId !== input.shotId) {
    throw refuse("its chain was not made from this shot's clip");
  }
  const result = chain.result as { candidateId?: unknown; playable?: { ref?: ComfyRef; sha256?: unknown; byteLength?: unknown } };
  if (
    result.candidateId !== render.id
    || !result.playable?.ref
    || !sameRef(result.playable.ref, render.video)
    || result.playable.sha256 !== recorded.sha256
    || result.playable.byteLength !== recorded.byteLength
  ) throw refuse("the chain's record and this candidate disagree");
  let identity;
  try {
    identity = await dependencies.identify(render.video);
  } catch (error) {
    throw new ShotClipEffectError("The Lab result's file is missing from disk.", 409, { cause: error });
  }
  if (identity.sha256 !== recorded.sha256 || identity.byteLength !== recorded.byteLength) throw refuse("the file on disk is not the bytes the chain recorded");
  const commit = await dependencies.useCandidate(input.projectId, input.shotId, { video: render.video, runId: null });
  if (commit.outcome === "shot-not-found") throw new ShotClipEffectError("Shot not found.", 404);
  if (commit.outcome === "busy") throw new ShotClipEffectError("Wait for the shot's current render to finish.", 409);
  const projection = await projectShotClipEffects(input, overrides);
  if (!projection || !commit.shot) throw new ShotClipEffectError("Shot not found.", 404);
  return { ...projection, shot: commit.shot };
}

/** Carry on a windowed effect nothing is driving (after a restart). Starts no Run the record does not call for. */
export async function resumeShotClipEffect(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<ShotClipEffectDependencies> = {},
): Promise<ShotClipEffectsProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await exactCandidate(input, dependencies);
  if (!render.windows || render.status !== "rendering") {
    throw new ShotClipEffectError("Only an unfinished effect made in windows can be resumed.", 409);
  }
  const refusal = clipEffectHardwareRefusal(render.effectId, dependencies.hardwareProfileId());
  if (refusal) throw new ShotClipEffectError(refusal, 409);
  void dependencies.startWindows(render.id, windowDependenciesOf(dependencies));
  const projection = await projectShotClipEffects(input, overrides);
  if (!projection) throw new ShotClipEffectError("Shot not found.", 404);
  return projection;
}

/** Ask a queued or running effect to stop; the worker settles it. */
export async function stopShotClipEffect(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<ShotClipEffectDependencies> = {},
): Promise<ShotClipEffectsProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await exactCandidate(input, dependencies);
  if (render.windows) {
    /* A windowed effect stops as a whole: no further window starts, and the active window's Run is asked to stop. */
    await dependencies.requestStopWindows(render.id);
    const active = render.windows.entries.find((entry) => entry.status === "rendering");
    const activeJob = active?.runId ? dependencies.getJob(active.runId) : null;
    if (activeJob && (activeJob.status === "admitting" || activeJob.status === "queued" || activeJob.status === "claimed" || activeJob.status === "running")) {
      dependencies.requestStop(activeJob.id);
    }
    if (render.status === "rendering") void dependencies.startWindows(render.id, windowDependenciesOf(dependencies));
  }
  const job = render.windows ? null : dependencies.getJob(render.promptId);
  if (job && job.kind === "workflow-package" && job.resourceType === SHOT_CLIP_EFFECT_RESOURCE_TYPE && job.resourceId === render.id
    && (job.status === "admitting" || job.status === "queued" || job.status === "claimed" || job.status === "running")) {
    dependencies.requestStop(job.id);
  }
  const projection = await projectShotClipEffects(input, overrides);
  if (!projection) throw new ShotClipEffectError("Shot not found.", 404);
  return projection;
}
