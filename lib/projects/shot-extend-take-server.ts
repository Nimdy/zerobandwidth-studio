import "server-only";
import { randomUUID } from "node:crypto";
import { probeClipMediaInfo, refToPath } from "@/lib/comfy/ffmpeg";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { LTX25_EXTEND_PACKAGE_ID, LTX25_EXTEND_REVISION_ID } from "@/lib/comfy/ltx25-extend-package";
import {
  activateWorkflowPackageJob,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  requestStopJob,
  stopWorkflowPackageJobAdmission,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import {
  createLtxClipCandidateRender,
  failLtxClipCandidateRender,
  getRenderById,
  listLtxClipCandidatesForShot,
  type IngredientsRender,
} from "@/lib/projects/ingredients-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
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
import { encodeProfileFor, encodeProfileOverride } from "@/lib/system/hardware/encode-profile";
import { clipEffectScene } from "@/lib/projects/clip-effects";
import {
  SHOT_EXTEND_TAKE_CANDIDATE_KIND,
  SHOT_EXTEND_TAKE_INPUT_ORDINAL,
  SHOT_EXTEND_TAKE_INPUT_ROLE,
  SHOT_EXTEND_TAKE_OUTPUT_ROLE,
  SHOT_EXTEND_TAKE_RESOURCE_TYPE,
  ShotExtendTakeContractError,
  assertShotExtendTakeRequest,
  createShotExtendTakePayload,
  shotExtendTakeInputExtension,
  shotExtendTakeOutputPrefix,
  shotExtendTakeSaveCrf,
  shotExtendTakeSourceSnapshot,
} from "@/lib/projects/shot-extend-take-contract";
import {
  planShotExtend,
  shotExtendClipRefusal,
  shotExtendDefaultOption,
  shotExtendHostRefusal,
  shotExtendOptions,
  type ShotExtendClip,
  type ShotExtendOption,
} from "@/lib/projects/shot-extend-take";
import type { ComfyRef, Shot } from "@/lib/projects/types";
import { probeTimelineEditSource } from "@/lib/projects/timeline-edit-media";
import { slugify } from "@/lib/utils";

/**
 * MAKE A SHOT'S TAKE LONGER: admission, projection, use and stop (2026-12-06).
 *
 * The clip effects' admission ladder (lib/projects/shot-clip-effect-workflow-package-server.ts), in the same order and
 * with the same failure statuses: the machine first (DGX Spark only), then the request, the shot and its clip, the
 * clip's exact bytes and counted frames, the plan (the seconds must be one this clip offers; the context is the largest
 * that fits beside them), the pinned package's compile, the clip frozen into a Run-owned input, one Shot-scoped Run at
 * the clip stage through the existing Workflow Package ledger and worker (the residency guardian and the heavy-work lock
 * are the worker's), and its candidate. The Shot is untouched until the artist uses the result; using it makes the
 * longer clip the shot's take and keeps the clip it replaces in the shot's past takes. The cut changes only through
 * the editor's reviewed "Newer take".
 */

export type ShotExtendTakeState = "queued" | "rendering" | "completed" | "failed" | "stopped";

export interface ShotExtendTakeView {
  readonly id: string;
  readonly instruction: string;
  readonly seed: number | null;
  readonly state: ShotExtendTakeState;
  readonly error: string | null;
  readonly video: ComfyRef | null;
  readonly sourceClip: ComfyRef | null;
  /** Seconds added and the take's length once made, read off its Run's snapshot; null when the Run row is gone. */
  readonly addedSeconds: number | null;
  readonly outputSeconds: number | null;
  readonly inUse: boolean;
  readonly fromCurrentClip: boolean;
  readonly createdAt: string;
}

export interface ShotExtendTakeProjection {
  /** Why this machine cannot make a longer take; null on the DGX Spark. */
  readonly hostRefusal: string | null;
  readonly hasClip: boolean;
  /** The shot's own words, where the panel's words start. */
  readonly words: string;
  /** The shot's clip, as read: its length and size. Null with no clip, or off the Spark. */
  readonly clip: { readonly seconds: number; readonly width: number; readonly height: number; readonly fps: number } | null;
  /** Why this clip cannot be made longer; null when it can. */
  readonly clipRefusal: string | null;
  readonly options: readonly ShotExtendOption[];
  readonly suggested: ShotExtendOption | null;
  /** The shot is rendering something else now. */
  readonly busy: boolean;
  readonly candidates: readonly ShotExtendTakeView[];
  readonly running: boolean;
}

export class ShotExtendTakeError extends Error {
  readonly status: number;
  constructor(message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "ShotExtendTakeError";
    this.status = status;
  }
}

export interface ShotExtendTakeDependencies {
  getProject: typeof getProject;
  identify: typeof identifyLocalArtifact;
  probe: typeof probeClipMediaInfo;
  countFrames: typeof probeTimelineEditSource;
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
  ensureWorker(): void;
  hardwareProfileId(): string;
  newRunId(): string;
}

const DEPENDENCIES: ShotExtendTakeDependencies = {
  getProject,
  identify: identifyLocalArtifact,
  probe: probeClipMediaInfo,
  countFrames: probeTimelineEditSource,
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
  ensureWorker: ensureGpuJobWorker,
  hardwareProfileId: () => currentRuntimePolicy().id,
  newRunId: () => randomUUID(),
};

const EXTEND_LABEL = "Longer take";

function sameRef(a: ComfyRef | null | undefined, b: ComfyRef | null | undefined): boolean {
  return Boolean(a && b && a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output"));
}

function shotBusy(shot: Shot): boolean {
  return Boolean(shot.promptId) || shot.status === "queued" || shot.status === "rendering";
}

/*
 * A clip's facts for the panel, read once per file: a shot's clip is a ComfyUI output named once and never rewritten,
 * so its name and size are its identity here. The admission counts frames from the exact bytes, never from this.
 */
const PANEL_FACTS = new Map<string, ShotExtendClip & { readonly seconds: number }>();

async function panelFacts(clip: ComfyRef, dependencies: ShotExtendTakeDependencies): Promise<(ShotExtendClip & { readonly seconds: number }) | null> {
  try {
    const identity = await dependencies.identify(clip);
    const key = `${clip.subfolder ?? ""}/${clip.filename}:${identity.sha256}`;
    const known = PANEL_FACTS.get(key);
    if (known) return known;
    const media = await dependencies.probe(clip);
    const facts = Object.freeze({
      width: media.width,
      height: media.height,
      fps: media.fps,
      frames: Math.round(media.seconds * media.fps),
      hasAudio: media.audioSha256 !== null,
      seconds: media.seconds,
    });
    if (PANEL_FACTS.size > 200) PANEL_FACTS.clear();
    PANEL_FACTS.set(key, facts);
    return facts;
  } catch {
    return null;
  }
}

function candidateState(render: IngredientsRender, job: JobRecord | null): ShotExtendTakeState {
  if (render.status === "completed") return "completed";
  if (render.status === "failed") return job?.status === "stopped" ? "stopped" : "failed";
  if (job?.status === "claimed" || job?.status === "running") return "rendering";
  if (job && (job.status === "failed" || job.status === "stopped")) return job.status;
  return "queued";
}

function candidateView(render: IngredientsRender, shot: Shot, dependencies: ShotExtendTakeDependencies): ShotExtendTakeView {
  const job = dependencies.getJob(render.promptId);
  let addedSeconds: number | null = null;
  let outputSeconds: number | null = null;
  try {
    const source = shotExtendTakeSourceSnapshot((job?.payload as { resource?: { sourceSnapshot?: unknown } } | undefined)?.resource?.sourceSnapshot);
    addedSeconds = source.extendSeconds;
    outputSeconds = (source.clip.frames + Math.round(source.extendSeconds * source.clip.fps)) / source.clip.fps;
  } catch {
    /* A candidate whose Run row is gone still shows; its lengths are simply unknown. */
  }
  const state = candidateState(render, job);
  return {
    id: render.id,
    instruction: render.prompt,
    seed: typeof render.seed === "number" ? render.seed : null,
    state,
    error: render.error ?? (state === "failed" || state === "stopped" ? job?.lastError ?? null : null),
    video: render.video ?? null,
    sourceClip: render.sourceClip ?? null,
    addedSeconds,
    outputSeconds,
    inUse: Boolean(render.video && sameRef(shot.clip, render.video) && shot.clipRunId === render.promptId),
    fromCurrentClip: sameRef(shot.clip, render.sourceClip),
    createdAt: render.createdAt,
  };
}

async function findShot(projectId: string, shotId: string, dependencies: ShotExtendTakeDependencies) {
  const project = await dependencies.getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  return project && shot ? { project, shot } : null;
}

export async function projectShotExtendTakes(
  input: { readonly projectId: string; readonly shotId: string },
  overrides: Partial<ShotExtendTakeDependencies> = {},
): Promise<ShotExtendTakeProjection | null> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const found = await findShot(input.projectId, input.shotId, dependencies);
  if (!found) return null;
  const { shot } = found;
  const hostRefusal = shotExtendHostRefusal(dependencies.hardwareProfileId());
  const base = { hostRefusal, hasClip: Boolean(shot.clip), words: clipEffectScene(shot), busy: shotBusy(shot) };
  /* Off the Spark there is nothing to offer: no clip is read and no candidate store is opened. */
  if (hostRefusal) return { ...base, clip: null, clipRefusal: null, options: [], suggested: null, candidates: [], running: false };
  const renders = await dependencies.listCandidates({ projectId: input.projectId, shotId: input.shotId, candidateKind: SHOT_EXTEND_TAKE_CANDIDATE_KIND });
  const candidates = renders.map((render) => candidateView(render, shot, dependencies));
  const running = candidates.some((candidate) => candidate.state === "queued" || candidate.state === "rendering");
  const facts = shot.clip ? await panelFacts(shot.clip, dependencies) : null;
  const clipRefusal = !shot.clip ? null : facts ? shotExtendClipRefusal(facts) : "The shot's clip could not be read; render it again or restore a past take.";
  const options = facts && !clipRefusal ? shotExtendOptions(facts) : [];
  return {
    ...base,
    clip: facts ? { seconds: facts.seconds, width: facts.width, height: facts.height, fps: facts.fps } : null,
    clipRefusal,
    options,
    suggested: shotExtendDefaultOption(options),
    candidates,
    running,
  };
}

export async function admitShotExtendTake(
  input: {
    readonly projectId: string;
    readonly shotId: string;
    readonly extendSeconds: unknown;
    readonly instruction: unknown;
    readonly seed: unknown;
  },
  overrides: Partial<ShotExtendTakeDependencies> = {},
): Promise<ShotExtendTakeProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };

  /* THE MACHINE FIRST: nothing is read, compiled or staged where the graph does not run. */
  const hostRefusal = shotExtendHostRefusal(dependencies.hardwareProfileId());
  if (hostRefusal) throw new ShotExtendTakeError(hostRefusal, 409);

  let request;
  try {
    request = assertShotExtendTakeRequest(input);
  } catch (error) {
    if (!(error instanceof ShotExtendTakeContractError)) console.error("Reading a longer take request failed", error);
    throw new ShotExtendTakeError(error instanceof ShotExtendTakeContractError ? error.message : "The longer take request is invalid.", 400, { cause: error });
  }

  const found = await findShot(input.projectId, input.shotId, dependencies);
  if (!found) throw new ShotExtendTakeError("Shot not found.", 404);
  const { project, shot } = found;
  const clip = shot.clip;
  if (!clip) throw new ShotExtendTakeError("This shot has no clip yet; render it first, then make it longer.", 409);
  if (shotBusy(shot)) throw new ShotExtendTakeError("Wait for the shot's current render to finish.", 409);

  /* THE SOURCE CLIP, by its bytes, and its frames counted from them: the plan is made on what the Run will read. */
  let identity;
  let extension;
  let facts: ShotExtendClip;
  try {
    extension = shotExtendTakeInputExtension(clip.filename);
    identity = await dependencies.identify(clip);
    const media = await dependencies.probe(clip);
    const counted = await dependencies.countFrames(clip, shot.clipRunId ?? null);
    if (counted.sha256 !== identity.sha256 || counted.byteLength !== identity.byteLength) {
      throw new ShotExtendTakeContractError("invalid-source", "The shot's clip changed while it was being read; try again.");
    }
    facts = {
      width: media.width,
      height: media.height,
      frames: counted.frameCount,
      fps: counted.fpsNumerator / counted.fpsDenominator,
      hasAudio: media.audioSha256 !== null,
    };
  } catch (error) {
    throw new ShotExtendTakeError(
      error instanceof ShotExtendTakeContractError ? error.message : "The shot's clip could not be read; render it again or restore a past take.",
      409,
      { cause: error },
    );
  }
  const planned = planShotExtend(facts, input.extendSeconds);
  if ("refusal" in planned) throw new ShotExtendTakeError(planned.refusal, 409);

  const runId = dependencies.newRunId();
  let payload;
  try {
    payload = createShotExtendTakePayload(shotExtendTakeSourceSnapshot({
      projectId: project.id,
      shotId: shot.id,
      candidateId: runId,
      packageId: LTX25_EXTEND_PACKAGE_ID,
      sourceClip: {
        filename: clip.filename,
        subfolder: clip.subfolder ?? "",
        type: clip.type ?? "output",
        clipRunId: shot.clipRunId ?? null,
        sha256: identity.sha256,
        byteLength: identity.byteLength,
        extension,
      },
      clip: { width: facts.width, height: facts.height, frames: facts.frames, fps: facts.fps },
      contextSeconds: planned.option.contextSeconds,
      extendSeconds: planned.option.seconds,
      instruction: request.instruction,
      seed: request.seed,
      saveCrf: shotExtendTakeSaveCrf(encodeProfileFor(dependencies.hardwareProfileId(), encodeProfileOverride()).masterClip),
      outputPrefix: shotExtendTakeOutputPrefix(project.slug, slugify(shot.label)),
    }));
  } catch (error) {
    if (!(error instanceof ShotExtendTakeContractError)) console.error("Building a longer take's source failed", error);
    throw new ShotExtendTakeError(error instanceof ShotExtendTakeContractError ? error.message : "The longer take's source is invalid.", 409, { cause: error });
  }

  let compilation;
  try {
    compilation = await dependencies.compile({ artifactId: LTX25_EXTEND_PACKAGE_ID, expectedRevisionId: LTX25_EXTEND_REVISION_ID, bindings: payload.bindings });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    console.error(`Compiling the pinned ${LTX25_EXTEND_PACKAGE_ID} Workflow Package failed`, error);
    throw new ShotExtendTakeError(`The pinned ${LTX25_EXTEND_PACKAGE_ID} Workflow Package is unavailable on this machine.`, 503, { cause: error });
  }

  /* THE CLIP, frozen into a Run-owned input named by its hash. */
  let staged: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>;
  try {
    staged = await dependencies.stageInput({
      runId,
      role: SHOT_EXTEND_TAKE_INPUT_ROLE,
      ordinal: SHOT_EXTEND_TAKE_INPUT_ORDINAL,
      mediaKind: "video",
      sourcePath: dependencies.sourcePath(clip),
      extension,
      expectedSource: { sha256: identity.sha256, byteLength: identity.byteLength },
    });
  } catch (error) {
    throw new ShotExtendTakeError("The shot's clip changed while it was being frozen for the longer take; try again.", 409, { cause: error });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      id: runId,
      resourceType: SHOT_EXTEND_TAKE_RESOURCE_TYPE,
      resourceId: runId,
      /* PROJECT AND SHOT SCOPED at the clip stage: the ledger keeps every other Run off the Shot while this one is active. */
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
      throw new ShotExtendTakeError(
        error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Project maintenance is active; no longer take was started."
          : "Another render owns this shot right now; wait for it to finish.",
        409,
        { cause: error },
      );
    }
    throw new ShotExtendTakeError("The longer take could not be started.", 500, { cause: error });
  }

  const identityOf = { id: job.id, resourceType: SHOT_EXTEND_TAKE_RESOURCE_TYPE, resourceId: runId };
  let claim;
  try {
    claim = await dependencies.createCandidate({
      id: runId,
      runId: job.id,
      projectId: project.id,
      shotId: shot.id,
      candidateKind: SHOT_EXTEND_TAKE_CANDIDATE_KIND,
      sourceClip: { filename: clip.filename, subfolder: clip.subfolder ?? "", type: clip.type ?? "output" },
      prompt: request.instruction,
      effectId: "extend",
      effectLabel: EXTEND_LABEL,
      seed: request.seed,
    });
  } catch (error) {
    /* An unknown store state is not proof of failure: the Run stays admitting for reconciliation. */
    try { dependencies.ensureWorker(); } catch { /* the admitting Run is the recovery cursor */ }
    throw new ShotExtendTakeError("The longer take is durably prepared, but its result could not be recorded yet.", 503, { cause: error });
  }
  if (claim.outcome === "diverged") {
    const reason = "Another result already holds this longer take's id.";
    dependencies.failAdmission(identityOf, reason);
    throw new ShotExtendTakeError(reason, 409);
  }

  let activated = dependencies.activate(identityOf);
  if (!activated) {
    const replay = dependencies.getJob(job.id);
    if (replay?.kind === "workflow-package" && (replay.status === "queued" || replay.status === "claimed" || replay.status === "running")) {
      activated = replay;
    } else {
      const stopped = replay?.status === "admitting" && replay.stopRequested;
      const reason = stopped ? "The longer take was stopped before it started." : "The longer take could not activate its initialized receipt.";
      try {
        await dependencies.failCandidate({ id: runId, runId: job.id, reason });
      } catch (error) {
        throw new ShotExtendTakeError(`${reason} Its result is held for reconciliation.`, 503, { cause: error });
      }
      if (stopped) dependencies.stopAdmission(identityOf);
      else dependencies.failAdmission(identityOf, reason);
      throw new ShotExtendTakeError(reason, 409);
    }
  }

  /* Activation is the point of no return; a failed worker kick is resumed by startup reconciliation. */
  try { dependencies.ensureWorker(); } catch { /* durable queue ownership is authoritative */ }

  const projection = await projectShotExtendTakes(input, overrides);
  if (!projection) throw new ShotExtendTakeError("The longer take is queued, but the shot is no longer readable.", 503);
  return projection;
}

async function exactCandidate(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  dependencies: ShotExtendTakeDependencies,
): Promise<IngredientsRender> {
  const render = await dependencies.getCandidate(input.candidateId);
  if (
    !render
    || render.lane !== "ltx-clip-candidate"
    || render.candidateKind !== SHOT_EXTEND_TAKE_CANDIDATE_KIND
    || render.projectId !== input.projectId
    || render.shotId !== input.shotId
  ) {
    throw new ShotExtendTakeError("That longer take does not belong to this shot.", 404);
  }
  return render;
}

/**
 * Use a finished longer take as the Shot's take. Its settled video must be the exact output its Run recorded, so a
 * record edited by hand or a Run that never succeeded cannot become the Shot's clip.
 */
export async function useShotExtendTake(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<ShotExtendTakeDependencies> = {},
): Promise<ShotExtendTakeProjection & { readonly shot: Shot }> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await exactCandidate(input, dependencies);
  const job = dependencies.getJob(render.promptId);
  const output = (job?.result as { workflowPackageOutput?: { role?: unknown; ref?: ComfyRef } } | undefined)?.workflowPackageOutput;
  if (
    render.status !== "completed"
    || !render.video
    || !job
    || job.status !== "succeeded"
    || job.kind !== "workflow-package"
    || job.resourceType !== SHOT_EXTEND_TAKE_RESOURCE_TYPE
    || job.resourceId !== render.id
    || job.projectId !== input.projectId
    || job.shotId !== input.shotId
    || output?.role !== SHOT_EXTEND_TAKE_OUTPUT_ROLE
    || !sameRef(output.ref, render.video)
  ) {
    throw new ShotExtendTakeError("Only a finished longer take whose render recorded this exact clip can be used.", 409);
  }
  const commit = await dependencies.useCandidate(input.projectId, input.shotId, { video: render.video, runId: render.promptId });
  if (commit.outcome === "shot-not-found") throw new ShotExtendTakeError("Shot not found.", 404);
  if (commit.outcome === "busy") throw new ShotExtendTakeError("Wait for the shot's current render to finish.", 409);
  const projection = await projectShotExtendTakes(input, overrides);
  if (!projection || !commit.shot) throw new ShotExtendTakeError("Shot not found.", 404);
  return { ...projection, shot: commit.shot };
}

/** Ask a queued or running longer take to stop; the worker settles it. */
export async function stopShotExtendTake(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<ShotExtendTakeDependencies> = {},
): Promise<ShotExtendTakeProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await exactCandidate(input, dependencies);
  const job = dependencies.getJob(render.promptId);
  if (job && job.kind === "workflow-package" && job.resourceType === SHOT_EXTEND_TAKE_RESOURCE_TYPE && job.resourceId === render.id
    && (job.status === "admitting" || job.status === "queued" || job.status === "claimed" || job.status === "running")) {
    dependencies.requestStop(job.id);
  }
  const projection = await projectShotExtendTakes(input, overrides);
  if (!projection) throw new ShotExtendTakeError("Shot not found.", 404);
  return projection;
}
