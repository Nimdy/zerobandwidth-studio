import "server-only";
import { randomUUID } from "node:crypto";
import { probeClipMediaInfo, refToPath } from "@/lib/comfy/ffmpeg";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { LTX25_RETAKE_PACKAGE_ID, LTX25_RETAKE_REVISION_ID } from "@/lib/comfy/ltx25-retake-package";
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
  deleteShotTakeRender,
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
  SHOT_RETAKE_TAKE_CANDIDATE_KIND,
  SHOT_RETAKE_TAKE_INPUT_ORDINAL,
  SHOT_RETAKE_TAKE_INPUT_ROLE,
  SHOT_RETAKE_TAKE_OUTPUT_ROLE,
  SHOT_RETAKE_TAKE_RESOURCE_TYPE,
  ShotRetakeTakeContractError,
  assertShotRetakeTakeRequest,
  createShotRetakeTakePayload,
  shotRetakeTakeInputExtension,
  shotRetakeTakeOutputPrefix,
  shotRetakeTakeSaveCrf,
  shotRetakeTakeSourceSnapshot,
} from "@/lib/projects/shot-retake-take-contract";
import {
  planShotRetake,
  shotRetakeClipRefusal,
  shotRetakeHostRefusal,
  shotRetakeIntent,
  shotRetakeMinutes,
  type ShotRetakeClip,
  type ShotRetakeIntent,
} from "@/lib/projects/shot-retake-take";
import type { ComfyRef, Shot } from "@/lib/projects/types";
import { probeTimelineEditSource } from "@/lib/projects/timeline-edit-media";
import { slugify } from "@/lib/utils";

/**
 * RETAKE A STRETCH OF A SHOT'S TAKE: admission, projection, use, stop and discard (2026-12-08).
 *
 * "Make this shot longer"'s admission ladder (lib/projects/shot-extend-take-server.ts), in the same order and with the
 * same failure statuses: the machine first (DGX Spark only), then the request, the shot and its clip, the clip's exact
 * bytes and counted frames, the plan (the stretch must be one the take admits for its intent; for "fix" the words must
 * be exactly the shot's own as they stand now), the pinned package's compile, the clip frozen into a Run-owned input,
 * one Shot-scoped Run at the clip stage through the existing Workflow Package ledger and worker (the residency guardian
 * and the heavy-work lock are the worker's), and its candidate. The Shot is untouched until the artist uses the
 * result; using it makes the retaken clip the shot's take and keeps the clip it replaces in the shot's past takes. A
 * candidate the artist does not want is discarded: its record goes, the Shot and the Run's receipt stay. The cut
 * changes only through the editor's reviewed "Newer take".
 */

export type ShotRetakeTakeState = "queued" | "rendering" | "completed" | "failed" | "stopped";

export interface ShotRetakeTakeView {
  readonly id: string;
  readonly instruction: string;
  readonly seed: number | null;
  readonly state: ShotRetakeTakeState;
  readonly error: string | null;
  readonly video: ComfyRef | null;
  readonly sourceClip: ComfyRef | null;
  /** The stretch, read off its Run's snapshot; null when the Run row is gone. */
  readonly intent: ShotRetakeIntent | null;
  readonly startSeconds: number | null;
  readonly endSeconds: number | null;
  readonly inUse: boolean;
  readonly fromCurrentClip: boolean;
  readonly createdAt: string;
}

export interface ShotRetakeTakeProjection {
  /** Why this machine cannot retake a stretch; null on the DGX Spark. */
  readonly hostRefusal: string | null;
  readonly hasClip: boolean;
  /** The shot's own words: what a "fix" binds, and where a "redo the end" starts. */
  readonly words: string;
  /** The shot's clip, as read: its counted-or-probed frames, size and rate. Null with no clip, or off the Spark. */
  readonly clip: (ShotRetakeClip & { readonly seconds: number }) | null;
  /** Why this clip's stretches cannot be retaken; null when they can. */
  readonly clipRefusal: string | null;
  /** The rough time of one retake of this clip ("about"), or null. */
  readonly minutes: number | null;
  /** The shot is rendering something else now. */
  readonly busy: boolean;
  readonly candidates: readonly ShotRetakeTakeView[];
  readonly running: boolean;
}

export class ShotRetakeTakeError extends Error {
  readonly status: number;
  constructor(message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "ShotRetakeTakeError";
    this.status = status;
  }
}

export interface ShotRetakeTakeDependencies {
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
  deleteCandidate: typeof deleteShotTakeRender;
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

const DEPENDENCIES: ShotRetakeTakeDependencies = {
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
  deleteCandidate: deleteShotTakeRender,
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

const RETAKE_LABEL = "Retaken stretch";

function sameRef(a: ComfyRef | null | undefined, b: ComfyRef | null | undefined): boolean {
  return Boolean(a && b && a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output"));
}

function shotBusy(shot: Shot): boolean {
  return Boolean(shot.promptId) || shot.status === "queued" || shot.status === "rendering";
}

/*
 * A clip's facts for the panel, read once per file: a shot's clip is a ComfyUI output named once and never rewritten,
 * so its name and bytes are its identity here. The admission counts frames from the exact bytes, never from this.
 */
const PANEL_FACTS = new Map<string, ShotRetakeClip & { readonly seconds: number }>();

async function panelFacts(clip: ComfyRef, dependencies: ShotRetakeTakeDependencies): Promise<(ShotRetakeClip & { readonly seconds: number }) | null> {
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

function candidateState(render: IngredientsRender, job: JobRecord | null): ShotRetakeTakeState {
  if (render.status === "completed") return "completed";
  if (render.status === "failed") return job?.status === "stopped" ? "stopped" : "failed";
  if (job?.status === "claimed" || job?.status === "running") return "rendering";
  if (job && (job.status === "failed" || job.status === "stopped")) return job.status;
  return "queued";
}

function candidateView(render: IngredientsRender, shot: Shot, dependencies: ShotRetakeTakeDependencies): ShotRetakeTakeView {
  const job = dependencies.getJob(render.promptId);
  let stretch: Pick<ShotRetakeTakeView, "intent" | "startSeconds" | "endSeconds"> = { intent: null, startSeconds: null, endSeconds: null };
  try {
    const source = shotRetakeTakeSourceSnapshot((job?.payload as { resource?: { sourceSnapshot?: unknown } } | undefined)?.resource?.sourceSnapshot);
    stretch = { intent: source.intent, startSeconds: source.startSeconds, endSeconds: source.endSeconds };
  } catch {
    /* A candidate whose Run row is gone still shows; its stretch is simply unknown. */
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
    ...stretch,
    inUse: Boolean(render.video && sameRef(shot.clip, render.video) && shot.clipRunId === render.promptId),
    fromCurrentClip: sameRef(shot.clip, render.sourceClip),
    createdAt: render.createdAt,
  };
}

async function findShot(projectId: string, shotId: string, dependencies: ShotRetakeTakeDependencies) {
  const project = await dependencies.getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  return project && shot ? { project, shot } : null;
}

export async function projectShotRetakeTakes(
  input: { readonly projectId: string; readonly shotId: string },
  overrides: Partial<ShotRetakeTakeDependencies> = {},
): Promise<ShotRetakeTakeProjection | null> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const found = await findShot(input.projectId, input.shotId, dependencies);
  if (!found) return null;
  const { shot } = found;
  const hostRefusal = shotRetakeHostRefusal(dependencies.hardwareProfileId());
  const base = { hostRefusal, hasClip: Boolean(shot.clip), words: clipEffectScene(shot), busy: shotBusy(shot) };
  /* Off the Spark there is nothing to offer: no clip is read and no candidate store is opened. */
  if (hostRefusal) return { ...base, clip: null, clipRefusal: null, minutes: null, candidates: [], running: false };
  const renders = await dependencies.listCandidates({ projectId: input.projectId, shotId: input.shotId, candidateKind: SHOT_RETAKE_TAKE_CANDIDATE_KIND });
  const candidates = renders.map((render) => candidateView(render, shot, dependencies));
  const running = candidates.some((candidate) => candidate.state === "queued" || candidate.state === "rendering");
  const facts = shot.clip ? await panelFacts(shot.clip, dependencies) : null;
  const clipRefusal = !shot.clip ? null : facts ? shotRetakeClipRefusal(facts) : "The shot's clip could not be read; render it again or restore a past take.";
  return {
    ...base,
    clip: facts,
    clipRefusal,
    minutes: facts && !clipRefusal ? shotRetakeMinutes(facts) : null,
    candidates,
    running,
  };
}

export async function admitShotRetakeTake(
  input: {
    readonly projectId: string;
    readonly shotId: string;
    readonly intent: unknown;
    readonly startSeconds: unknown;
    readonly endSeconds?: unknown;
    readonly instruction: unknown;
    readonly seed: unknown;
  },
  overrides: Partial<ShotRetakeTakeDependencies> = {},
): Promise<ShotRetakeTakeProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };

  /* THE MACHINE FIRST: nothing is read, compiled or staged where the graph does not run. */
  const hostRefusal = shotRetakeHostRefusal(dependencies.hardwareProfileId());
  if (hostRefusal) throw new ShotRetakeTakeError(hostRefusal, 409);

  let request;
  try {
    if (!shotRetakeIntent(input.intent)) {
      throw new ShotRetakeTakeContractError("invalid-request", "Choose to fix a stretch inside the take (intent \"fix\") or to redo its end (intent \"end\").");
    }
    request = assertShotRetakeTakeRequest(input);
  } catch (error) {
    if (!(error instanceof ShotRetakeTakeContractError)) console.error("Reading a retake request failed", error);
    throw new ShotRetakeTakeError(error instanceof ShotRetakeTakeContractError ? error.message : "The retake request is invalid.", 400, { cause: error });
  }

  const found = await findShot(input.projectId, input.shotId, dependencies);
  if (!found) throw new ShotRetakeTakeError("Shot not found.", 404);
  const { project, shot } = found;
  const clip = shot.clip;
  if (!clip) throw new ShotRetakeTakeError("This shot has no clip yet; render it first, then retake a stretch of it.", 409);
  if (shotBusy(shot)) throw new ShotRetakeTakeError("Wait for the shot's current render to finish.", 409);
  /*
   * A FIXED STRETCH KEEPS THE SHOT'S OWN WORDS (measured: with both ends held the words do not change the action, so a
   * fix is the same action redrawn). They are bound only if they are exactly the shot's words as they stand now, the
   * words the panel showed: a shot edited since then is read again, never bound to words the artist did not see.
   */
  if (input.intent === "fix" && request.instruction !== clipEffectScene(shot)) {
    throw new ShotRetakeTakeError("A fixed stretch keeps the shot's own words, and these are not the shot's words as they stand now; read them again.", 409);
  }

  /* THE SOURCE CLIP, by its bytes, and its frames counted from them: the plan is made on what the Run will read. */
  let identity;
  let extension;
  let facts: ShotRetakeClip;
  try {
    extension = shotRetakeTakeInputExtension(clip.filename);
    identity = await dependencies.identify(clip);
    const media = await dependencies.probe(clip);
    const counted = await dependencies.countFrames(clip, shot.clipRunId ?? null);
    if (counted.sha256 !== identity.sha256 || counted.byteLength !== identity.byteLength) {
      throw new ShotRetakeTakeContractError("invalid-source", "The shot's clip changed while it was being read; try again.");
    }
    facts = {
      width: media.width,
      height: media.height,
      frames: counted.frameCount,
      fps: counted.fpsNumerator / counted.fpsDenominator,
      hasAudio: media.audioSha256 !== null,
    };
  } catch (error) {
    throw new ShotRetakeTakeError(
      error instanceof ShotRetakeTakeContractError ? error.message : "The shot's clip could not be read; render it again or restore a past take.",
      409,
      { cause: error },
    );
  }
  const planned = planShotRetake(facts, { intent: input.intent, startSeconds: input.startSeconds, endSeconds: input.endSeconds });
  if ("refusal" in planned) throw new ShotRetakeTakeError(planned.refusal, 409);

  const runId = dependencies.newRunId();
  let payload;
  try {
    payload = createShotRetakeTakePayload(shotRetakeTakeSourceSnapshot({
      projectId: project.id,
      shotId: shot.id,
      candidateId: runId,
      packageId: LTX25_RETAKE_PACKAGE_ID,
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
      intent: planned.stretch.intent,
      startSeconds: planned.stretch.startSeconds,
      endSeconds: planned.stretch.endSeconds,
      stretchFrames: { first: planned.stretch.firstFrame, last: planned.stretch.lastFrame },
      instruction: request.instruction,
      seed: request.seed,
      saveCrf: shotRetakeTakeSaveCrf(encodeProfileFor(dependencies.hardwareProfileId(), encodeProfileOverride()).masterClip),
      outputPrefix: shotRetakeTakeOutputPrefix(project.slug, slugify(shot.label)),
    }));
  } catch (error) {
    if (!(error instanceof ShotRetakeTakeContractError)) console.error("Building a retake's source failed", error);
    throw new ShotRetakeTakeError(error instanceof ShotRetakeTakeContractError ? error.message : "The retake's source is invalid.", 409, { cause: error });
  }

  let compilation;
  try {
    compilation = await dependencies.compile({ artifactId: LTX25_RETAKE_PACKAGE_ID, expectedRevisionId: LTX25_RETAKE_REVISION_ID, bindings: payload.bindings });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    console.error(`Compiling the pinned ${LTX25_RETAKE_PACKAGE_ID} Workflow Package failed`, error);
    throw new ShotRetakeTakeError(`The pinned ${LTX25_RETAKE_PACKAGE_ID} Workflow Package is unavailable on this machine.`, 503, { cause: error });
  }

  /* THE CLIP, frozen into a Run-owned input named by its hash. */
  let staged: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>;
  try {
    staged = await dependencies.stageInput({
      runId,
      role: SHOT_RETAKE_TAKE_INPUT_ROLE,
      ordinal: SHOT_RETAKE_TAKE_INPUT_ORDINAL,
      mediaKind: "video",
      sourcePath: dependencies.sourcePath(clip),
      extension,
      expectedSource: { sha256: identity.sha256, byteLength: identity.byteLength },
    });
  } catch (error) {
    throw new ShotRetakeTakeError("The shot's clip changed while it was being frozen for the retake; try again.", 409, { cause: error });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      id: runId,
      resourceType: SHOT_RETAKE_TAKE_RESOURCE_TYPE,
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
      throw new ShotRetakeTakeError(
        error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Project maintenance is active; no retake was started."
          : "Another render owns this shot right now; wait for it to finish.",
        409,
        { cause: error },
      );
    }
    throw new ShotRetakeTakeError("The retake could not be started.", 500, { cause: error });
  }

  const identityOf = { id: job.id, resourceType: SHOT_RETAKE_TAKE_RESOURCE_TYPE, resourceId: runId };
  let claim;
  try {
    claim = await dependencies.createCandidate({
      id: runId,
      runId: job.id,
      projectId: project.id,
      shotId: shot.id,
      candidateKind: SHOT_RETAKE_TAKE_CANDIDATE_KIND,
      sourceClip: { filename: clip.filename, subfolder: clip.subfolder ?? "", type: clip.type ?? "output" },
      prompt: request.instruction,
      effectId: "retake",
      effectLabel: RETAKE_LABEL,
      seed: request.seed,
    });
  } catch (error) {
    /* An unknown store state is not proof of failure: the Run stays admitting for reconciliation. */
    try { dependencies.ensureWorker(); } catch { /* the admitting Run is the recovery cursor */ }
    throw new ShotRetakeTakeError("The retake is durably prepared, but its result could not be recorded yet.", 503, { cause: error });
  }
  if (claim.outcome === "diverged") {
    const reason = "Another result already holds this retake's id.";
    dependencies.failAdmission(identityOf, reason);
    throw new ShotRetakeTakeError(reason, 409);
  }

  let activated = dependencies.activate(identityOf);
  if (!activated) {
    const replay = dependencies.getJob(job.id);
    if (replay?.kind === "workflow-package" && (replay.status === "queued" || replay.status === "claimed" || replay.status === "running")) {
      activated = replay;
    } else {
      const stopped = replay?.status === "admitting" && replay.stopRequested;
      const reason = stopped ? "The retake was stopped before it started." : "The retake could not activate its initialized receipt.";
      try {
        await dependencies.failCandidate({ id: runId, runId: job.id, reason });
      } catch (error) {
        throw new ShotRetakeTakeError(`${reason} Its result is held for reconciliation.`, 503, { cause: error });
      }
      if (stopped) dependencies.stopAdmission(identityOf);
      else dependencies.failAdmission(identityOf, reason);
      throw new ShotRetakeTakeError(reason, 409);
    }
  }

  /* Activation is the point of no return; a failed worker kick is resumed by startup reconciliation. */
  try { dependencies.ensureWorker(); } catch { /* durable queue ownership is authoritative */ }

  const projection = await projectShotRetakeTakes(input, overrides);
  if (!projection) throw new ShotRetakeTakeError("The retake is queued, but the shot is no longer readable.", 503);
  return projection;
}

async function exactCandidate(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  dependencies: ShotRetakeTakeDependencies,
): Promise<IngredientsRender> {
  const render = await dependencies.getCandidate(input.candidateId);
  if (
    !render
    || render.lane !== "ltx-clip-candidate"
    || render.candidateKind !== SHOT_RETAKE_TAKE_CANDIDATE_KIND
    || render.projectId !== input.projectId
    || render.shotId !== input.shotId
  ) {
    throw new ShotRetakeTakeError("That retake does not belong to this shot.", 404);
  }
  return render;
}

/**
 * Use a finished retake as the Shot's take. Its settled video must be the exact output its Run recorded, so a record
 * edited by hand or a Run that never succeeded cannot become the Shot's clip.
 */
export async function useShotRetakeTake(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<ShotRetakeTakeDependencies> = {},
): Promise<ShotRetakeTakeProjection & { readonly shot: Shot }> {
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
    || job.resourceType !== SHOT_RETAKE_TAKE_RESOURCE_TYPE
    || job.resourceId !== render.id
    || job.projectId !== input.projectId
    || job.shotId !== input.shotId
    || output?.role !== SHOT_RETAKE_TAKE_OUTPUT_ROLE
    || !sameRef(output.ref, render.video)
  ) {
    throw new ShotRetakeTakeError("Only a finished retake whose render recorded this exact clip can be used.", 409);
  }
  const commit = await dependencies.useCandidate(input.projectId, input.shotId, { video: render.video, runId: render.promptId });
  if (commit.outcome === "shot-not-found") throw new ShotRetakeTakeError("Shot not found.", 404);
  if (commit.outcome === "busy") throw new ShotRetakeTakeError("Wait for the shot's current render to finish.", 409);
  const projection = await projectShotRetakeTakes(input, overrides);
  if (!projection || !commit.shot) throw new ShotRetakeTakeError("Shot not found.", 404);
  return { ...projection, shot: commit.shot };
}

/** Ask a queued or running retake to stop; the worker settles it. */
export async function stopShotRetakeTake(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<ShotRetakeTakeDependencies> = {},
): Promise<ShotRetakeTakeProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await exactCandidate(input, dependencies);
  const job = dependencies.getJob(render.promptId);
  if (job && job.kind === "workflow-package" && job.resourceType === SHOT_RETAKE_TAKE_RESOURCE_TYPE && job.resourceId === render.id
    && (job.status === "admitting" || job.status === "queued" || job.status === "claimed" || job.status === "running")) {
    dependencies.requestStop(job.id);
  }
  const projection = await projectShotRetakeTakes(input, overrides);
  if (!projection) throw new ShotRetakeTakeError("Shot not found.", 404);
  return projection;
}

/**
 * Discard a settled retake the artist does not want: its candidate record goes, so it leaves the panel. The Shot is
 * not touched (its take stays), the Run's receipt and output file stay, and a retake that is the shot's take now, or
 * is still queued or drawing, is refused by name (stop it first; a used take leaves through the shot's own takes).
 */
export async function discardShotRetakeTake(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<ShotRetakeTakeDependencies> = {},
): Promise<ShotRetakeTakeProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await exactCandidate(input, dependencies);
  const found = await findShot(input.projectId, input.shotId, dependencies);
  if (!found) throw new ShotRetakeTakeError("Shot not found.", 404);
  const view = candidateView(render, found.shot, dependencies);
  if (view.state === "queued" || view.state === "rendering") {
    throw new ShotRetakeTakeError("This retake is still queued or drawing; stop it before discarding it.", 409);
  }
  if (view.inUse) throw new ShotRetakeTakeError("This retake is the shot's take now, so it is not discarded here.", 409);
  const deletion = await dependencies.deleteCandidate({ id: render.id, shotId: input.shotId, allowLegacyTakes: false });
  if (deletion.outcome === "busy") throw new ShotRetakeTakeError("This retake is still drawing; stop it before discarding it.", 409);
  if (deletion.outcome !== "deleted" && deletion.outcome !== "not-found") throw new ShotRetakeTakeError("That retake does not belong to this shot.", 404);
  const projection = await projectShotRetakeTakes(input, overrides);
  if (!projection) throw new ShotRetakeTakeError("Shot not found.", 404);
  return projection;
}
