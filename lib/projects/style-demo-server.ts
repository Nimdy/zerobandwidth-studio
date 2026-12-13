import "server-only";

import { addShot, commitShotKeyframeAdoption, createProject, listProjects, getProject, updateShot } from "@/lib/projects/store";
import { enqueueRenderStageJob } from "@/lib/projects/render-job-server";
import { getJob, listActiveGpuJobs, latestRenderStageJobForShot, failLtxReferenceJobAdmission, type JobRecord } from "@/lib/projects/gpu-job-store";
import { getStyle, claimStyleDemoRun, updateStyleDemoRun, attachReviewedStyleDemo, styleProofIsStale } from "@/lib/projects/style-store";
import { isShippedAsset } from "@/lib/projects/style-input";
import type { StyleAsset, StyleEntry } from "@/lib/projects/style-input";
import { uploadImage } from "@/lib/comfy/client";
import type { ComfyRef, Project } from "@/lib/projects/types";
import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "./local-artifact-identity";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { ltxMotionConfigurationForPackage, ltxPackageLane } from "@/lib/comfy/ltx-package-selection";
import { resolveRunLtxPackageId } from "./ltx-run-package";
import { resolveLtxRenderBudget } from "./ltx-render-budget";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { ltx25Frames } from "@/lib/comfy/ltx-timing";
import { validatePromptText } from "./prompt-text";
import { motionPromptRefusal } from "./motion-prompt-policy";
import { STYLE_PREVIEW_REFERENCE_SEED } from "./style-preview-seed";
import type { StyleDemoConfiguration, StyleDemoOpening, StyleDemoReview, StyleDemoState, StyleDemoRunRecord, StyleDemoRunProjection } from "./style-demo-contract";
import { ASPECTS } from "./presets";
import { ltxShotPackageMetadata } from "./ltx-shot-configuration";
import { styleDemoRunIsActive } from "./style-demo-contract";
import { parseLtxReferenceJobSnapshot } from "./ltx-reference-snapshot";

/** Each reviewed demo uses an ordinary Shot, guarded clip admission and receipt. */
export const STYLE_DEMO_PROJECT_NAME = "Style demos";
/**
 * The longest take measured on this rig, and not a round number by accident:
 * `LTX25_MEASURED_SAFE_SECONDS` is 16.04. Asking for 20 would be asking for
 * something nobody here has seen work, and a demo that dies at second 17 is
 * worse than a clean sixteen.
 */
export const STYLE_DEMO_SECONDS = 16;

export class StyleDemoError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "StyleDemoError";
    this.status = status;
  }
}

async function findDemoProject(): Promise<Project | null> {
  const brief = (await listProjects()).find(project => project.name === STYLE_DEMO_PROJECT_NAME);
  return brief ? getProject(brief.id) : null;
}

async function readShippedBytes(asset: { shipped: string }): Promise<Uint8Array> {
  const root = await realpath(path.resolve(process.cwd(), "public"));
  const file = await realpath(path.resolve(root, asset.shipped));
  if (!file.startsWith(root + path.sep)) throw new StyleDemoError("That style's picture is outside public/.", 400);
  return new Uint8Array(await readFile(file));
}

async function identifyDemoOpening(asset: StyleAsset) {
  if (!isShippedAsset(asset)) return identifyLocalArtifact(asset);
  const bytes = await readShippedBytes(asset);
  return { sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.byteLength };
}

interface StyleDemoReviewDependencies {
  getStyle: typeof getStyle;
  findProject: typeof findDemoProject;
  identify: typeof identifyDemoOpening;
}
const REVIEW_DEPENDENCIES: StyleDemoReviewDependencies = {
  getStyle, findProject: findDemoProject, identify: identifyDemoOpening,
};

function demoOpenings(style: StyleEntry): StyleDemoOpening[] {
  return [
    ...(style.proof ? [{ id: "proof", asset: style.proof, seed: style.proofSeed }] : []),
    ...style.previews.map(preview => ({ id: `preview:${preview.runId}`, asset: preview.ref, seed: preview.seed })),
  ];
}

function demoConfiguration(project: Project | null): StyleDemoConfiguration {
  /* The package the demo Run will EXECUTE on this machine, because the review
   * is later matched against that Run's frozen package: on the DGX Spark with
   * the encode switch on, that is the lane's CRF-12 master-encode revision, and
   * the review must say so. */
  const packageId = resolveRunLtxPackageId({ projectPackageId: project?.ltxPackageId, projectWeights: project?.ltxModelWeights });
  if (ltxMotionConfigurationForPackage(packageId)?.capability !== "animate") {
    throw new StyleDemoError("The Style demos project must use opening-image animation. Review its motion method in the project.", 409);
  }
  const budget = resolveLtxRenderBudget({ projectBudgetId: project?.ltxRenderBudgetId });
  const canvasWidth = project?.width ?? ASPECTS["16:9"].width;
  const canvasHeight = project?.height ?? ASPECTS["16:9"].height;
  const fps = project?.fps ?? 24;
  return { packageId, renderBudgetId: budget.id, canvasWidth, canvasHeight,
    ...ltxClipDims(canvasWidth, canvasHeight, budget.targetPixels), fps,
    outputFps: fps * ltxShotPackageMetadata(packageId).outputFrameRateMultiplier,
    seconds: STYLE_DEMO_SECONDS, frames: ltx25Frames(STYLE_DEMO_SECONDS, fps) };
}

/** Read-only preview of the exact opening bytes, words and current clip settings. */
export async function previewStyleDemo(styleId: string, value: unknown,
  overrides: Partial<StyleDemoReviewDependencies> = {}): Promise<{ review: StyleDemoReview }> {
  const deps = { ...REVIEW_DEPENDENCIES, ...overrides };
  const request = value as { openingId?: unknown; motionPrompt?: unknown } | null;
  if (!request || typeof request.openingId !== "string" || typeof request.motionPrompt !== "string") {
    throw new StyleDemoError("Choose an opening image and write the exact motion instruction before reviewing.", 400);
  }
  const invalid = validatePromptText(request.motionPrompt, "executable") || motionPromptRefusal(request.motionPrompt);
  if (invalid) throw new StyleDemoError(invalid, 400);
  const style = await deps.getStyle(styleId);
  if (!style) throw new StyleDemoError("Style not found.", 404);
  const opening = demoOpenings(style).find(candidate => candidate.id === request.openingId);
  if (!opening) throw new StyleDemoError("The selected opening image is no longer available. Choose and review it again.", 409);
  const identity = await deps.identify(opening.asset);
  const content = { openingId: opening.id, asset: opening.asset,
    seed: opening.seed ?? STYLE_PREVIEW_REFERENCE_SEED,
    styleId, previousAdmissionId: style.demoRun?.id ?? null, ...identity,
    motionPrompt: request.motionPrompt, ...demoConfiguration(await deps.findProject()) };
  return { review: { ...content, reviewSha256: stableJsonSha256(content) } };
}

async function prepareReviewedOpening(review: StyleDemoReview, admissionId: string): Promise<ComfyRef> {
  const bytes = isShippedAsset(review.asset)
    ? await readShippedBytes(review.asset)
    : (await readExactLocalArtifactBytes(review.asset, review)).bytes;
  if (createHash("sha256").update(bytes).digest("hex") !== review.sha256 || bytes.byteLength !== review.byteLength) {
    throw new StyleDemoError("The reviewed opening image changed. Review its new bytes before generating.", 409);
  }
  const filename = isShippedAsset(review.asset) ? review.asset.shipped : review.asset.filename;
  const ref = await uploadImage(new File([new Uint8Array(bytes)], `style-demo-${admissionId}${path.extname(filename) || ".png"}`));
  const uploaded = await identifyLocalArtifact(ref);
  if (uploaded.sha256 !== review.sha256 || uploaded.byteLength !== review.byteLength) {
    throw new StyleDemoError("The staged opening image differs from the reviewed bytes; no clip was queued.", 409);
  }
  return ref;
}

interface ReviewedDemoDependencies extends StyleDemoReviewDependencies {
  addShot: typeof addShot;
  createProject: typeof createProject;
  getProject: typeof getProject;
  updateShot: typeof updateShot;
  adoptOpening: typeof commitShotKeyframeAdoption;
  prepareOpening: typeof prepareReviewedOpening;
  enqueue: typeof enqueueRenderStageJob;
  claim: typeof claimStyleDemoRun;
  updateRun: typeof updateStyleDemoRun;
  getJob: typeof getJob;
  activeJobs: typeof listActiveGpuJobs;
  latestJob: typeof latestRenderStageJobForShot;
}
const DEMO_DEPENDENCIES: ReviewedDemoDependencies = { ...REVIEW_DEPENDENCIES,
  addShot, createProject, getProject, updateShot, adoptOpening: commitShotKeyframeAdoption,
  prepareOpening: prepareReviewedOpening, enqueue: enqueueRenderStageJob,
  claim: claimStyleDemoRun, updateRun: updateStyleDemoRun, getJob, activeJobs: listActiveGpuJobs,
  latestJob: latestRenderStageJobForShot };

function ownedDemoJob(job: JobRecord | null, record: StyleDemoRunRecord): job is JobRecord {
  return !!job && job.kind === "render-stage" && job.stage === "clip"
    && job.projectId === record.projectId && job.shotId === record.shotId;
}

function demoJobMatchesReview(job: JobRecord, review: StyleDemoReview): boolean {
  const snapshot = parseLtxReferenceJobSnapshot(job.payload.referenceSnapshot, { expectedRunId: job.id });
  if (!snapshot || snapshot.version !== 3) return false;
  const geometry = ltxClipDims(snapshot.timeline.width, snapshot.timeline.height,
    snapshot.timeline.targetPixels ?? 0);
  return snapshot.rawPrompt === review.motionPrompt && snapshot.seed === review.seed
    && snapshot.sourceKeyframeIdentity.sha256 === review.sha256
    && snapshot.sourceKeyframeIdentity.byteLength === review.byteLength
    && snapshot.timeline.width === review.canvasWidth && snapshot.timeline.height === review.canvasHeight
    && snapshot.timeline.fps === review.fps && snapshot.timeline.requestedDurationSeconds === review.seconds
    && geometry.width === review.width && geometry.height === review.height
    && snapshot.intent.runEvidence.currentInputs.workflowPackage.artifactId === review.packageId;
}

/** Reads the exact durable Run. It never queues, retries, advances or attaches work. */
export async function projectStyleDemo(styleId: string,
  overrides: Partial<ReviewedDemoDependencies> = {}): Promise<StyleDemoState> {
  const deps = { ...DEMO_DEPENDENCIES, ...overrides };
  const style = await deps.getStyle(styleId);
  if (!style) throw new StyleDemoError("Style not found.", 404);
  const record = style.demoRun;
  let run: StyleDemoRunProjection | null = null;
  if (record) {
    const project = await deps.getProject(record.projectId);
    const shot = project?.shots.find(candidate => candidate.id === record.shotId);
    const recoveredId = record.runId ?? deps.latestJob(record.projectId, record.shotId)?.id ?? null;
    const observed = recoveredId ? deps.getJob(recoveredId) : null;
    const job = ownedDemoJob(observed, record) ? observed : null;
    let phase: StyleDemoRunProjection["phase"] = record.error ? "failed" : "admitting";
    let error = record.error;
    if (job) {
      phase = job.status === "succeeded" ? "completed" : job.status === "running" ? "rendering"
        : job.status === "claimed" ? "queued" : job.status;
      error = job.status === "failed" ? job.lastError ?? "The demo Run failed."
        : job.status === "stopped" ? job.lastError ?? "The demo Run was stopped." : null;
    } else if (record.runId) {
      phase = "failed";
      error = "The recorded demo Run is unavailable or belongs to another Shot. No replacement was queued.";
    }
    const output = job?.status === "succeeded" && shot?.clipRunId === job.id ? shot.clip : null;
    if (phase === "completed" && !output) {
      phase = "failed";
      error = "The completed Run's adopted clip is no longer on its Shot. Its receipt remains available.";
    }
    if (phase === "completed" && !record.runId && job && !demoJobMatchesReview(job, record.review)) {
      phase = "failed";
      error = "The recovered Run differs from the reviewed demo inputs. Its clip was not attached.";
    }
    run = { phase, runId: job?.id ?? record.runId, projectId: record.projectId, shotId: record.shotId,
      error, output, motionPrompt: record.review.motionPrompt, seconds: record.review.seconds,
      adopted: !!job && style.demo?.runId === job.id, review: record.review };
  }
  const projectedStyle = { ...style, proofStale: styleProofIsStale(style) };
  return { style: projectedStyle, run, openings: demoOpenings(style), seconds: STYLE_DEMO_SECONDS };
}

export async function admitReviewedStyleDemo(styleId: string, value: unknown,
  overrides: Partial<ReviewedDemoDependencies> = {}): Promise<StyleDemoState> {
  const deps = { ...DEMO_DEPENDENCIES, ...overrides };
  const review = value as StyleDemoReview | null;
  if (!review || typeof review.reviewSha256 !== "string") {
    throw new StyleDemoError("Preview the opening image and exact motion before generating.", 400);
  }
  const { review: current } = await previewStyleDemo(styleId, review, deps);
  if (stableJsonSha256(current) !== stableJsonSha256(review)) {
    throw new StyleDemoError("The reviewed image bytes, instruction or settings changed. Review again before generating.", 409);
  }
  const prior = await projectStyleDemo(styleId, deps);
  if (styleDemoRunIsActive(prior.run)) {
    throw new StyleDemoError(STYLE_DEMO_BUSY_MESSAGE, 409);
  }
  const existingProject = await deps.findProject();
  const legacyShot = existingProject?.shots.find(shot => shot.label === prior.style.name);
  if (legacyShot && deps.activeJobs().some(job => job.shotId === legacyShot.id)) {
    throw new StyleDemoError(STYLE_DEMO_BUSY_MESSAGE, 409);
  }
  const project = existingProject ?? await deps.createProject({ name: STYLE_DEMO_PROJECT_NAME,
    brief: "Reviewed style demonstrations. Each Run has its own ordinary Shot." });
  if (stableJsonSha256(demoConfiguration(project)) !== stableJsonSha256(demoConfiguration(existingProject))) {
    throw new StyleDemoError("The demo project settings changed. Review again before generating.", 409);
  }
  const admissionId = randomUUID();
  const shot = await deps.addShot(project.id, { label: `${prior.style.name} · ${admissionId.slice(0, 8)}`,
    prompt: review.motionPrompt, motionPrompt: review.motionPrompt, durationSeconds: review.seconds,
    /* The Shot pins the LANE; the machine picks its revision when the Run is admitted. */
    width: review.canvasWidth, height: review.canvasHeight, fps: review.fps, ltxPackageId: ltxPackageLane(review.packageId) });
  if (!shot) throw new StyleDemoError("The demo Shot could not be created.", 409);
  const record: StyleDemoRunRecord = { id: admissionId, runId: null, projectId: project.id,
    shotId: shot.id, review, createdAt: new Date().toISOString(), error: null };
  if (!await deps.claim(styleId, review.previousAdmissionId, record)) {
    throw new StyleDemoError("Another demo admission changed this style. Reload its Run before generating again.", 409);
  }
  try {
    const keyframe = await deps.prepareOpening(review, admissionId);
    /* The reviewed seed is the opening's and the clip's (a Shot has one of each since 2026-12-01). */
    await deps.updateShot(project.id, shot.id, { seed: review.seed, motionSeed: review.seed, ltxRenderBudgetId: review.renderBudgetId });
    const adoption = await deps.adoptOpening(project.id, shot.id, keyframe, review.seed);
    if (adoption.outcome !== "adopted") throw new StyleDemoError("The demo Shot changed before its opening image could be adopted.", 409);
    await deps.enqueue({ projectId: project.id, shotId: shot.id, stage: "clip" }, {
      async beforePersistShotClaim(identity) {
        try {
          const job = deps.getJob(identity.jobId);
          if (!job || !demoJobMatchesReview(job, review)) {
            throw new StyleDemoError("The Shot inputs changed after review. No demo was queued; review the opening, motion and settings again.", 409);
          }
          if (!await deps.updateRun(styleId, admissionId, { runId: identity.jobId })) {
            throw new StyleDemoError("The style was deleted or its reviewed admission was replaced before queueing.", 409);
          }
        } catch (error) {
          // This is an explicit source refusal, not an injected queue crash. Use
          // the existing admission owner so recovery cannot activate this job.
          failLtxReferenceJobAdmission({ id: identity.jobId, projectId: identity.projectId, shotId: identity.shotId },
            error instanceof Error ? error.message : "The reviewed style admission could not be verified.");
          throw error;
        }
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The demo admission failed.";
    try { await deps.updateRun(styleId, admissionId, { error: message }); } catch { /* The durable job remains the recovery authority. */ }
    throw error;
  }
  return projectStyleDemo(styleId, deps);
}

export async function settleReviewedStyleDemo(styleId: string, requestedRunId: unknown): Promise<StyleEntry> {
  if (typeof requestedRunId !== "string" || !requestedRunId) {
    throw new StyleDemoError("Choose the exact completed demo Run to adopt.", 400);
  }
  const state = await projectStyleDemo(styleId);
  const record = state.style.demoRun;
  const run = state.run;
  if (!record || !run || run.runId !== requestedRunId || run.phase !== "completed" || !run.output || isShippedAsset(run.output)) {
    throw new StyleDemoError("The requested demo Run has no completed clip available for adoption.", 409);
  }
  const updated = await attachReviewedStyleDemo(styleId, record.id, {
    ref: run.output, runId: requestedRunId, motionPrompt: record.review.motionPrompt,
    seconds: record.review.seconds, projectId: record.projectId, shotId: record.shotId, review: record.review,
  });
  if (!updated) throw new StyleDemoError("A newer demo admission replaced the requested Run. Reload before adopting.", 409);
  return updated;
}

/** Historical suggestion helper; never appended by admission. */
export function defaultStyleDemoMotion(style: Pick<StyleEntry, "name" | "motionBias">): string {
  const closing = style.motionBias?.trim()
    || `The ${style.name} treatment stays consistent from first frame to last.`;
  return (
    "A slow, steady drift forward. Everything in the scene keeps its own gentle "
    + "movement -- light, particles, weather, surfaces -- and the frame holds. "
    + closing
  );
}

export const STYLE_DEMO_BUSY_MESSAGE =
  "This style's demo clip is already queued or rendering. One clip per style at a time; "
  + "it takes minutes, and pressing Animate again would queue a duplicate.";
