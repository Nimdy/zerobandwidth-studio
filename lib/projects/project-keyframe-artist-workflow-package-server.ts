import "server-only";

import { randomUUID } from "node:crypto";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { createWorkflowPackageJobAdmitting, activateWorkflowPackageJob, failWorkflowPackageJobAdmission, getJob, type JobRecord } from "@/lib/projects/gpu-job-store";
import { readWorkflowPackageJobsForScope } from "@/lib/projects/workflow-package-job-read-store";
import { createProjectKeyframeArtistSourceSnapshot, createProjectKeyframeArtistWorkflowPackagePayload,
  projectKeyframeArtistSourceSha256, projectKeyframeArtistPackageFor, projectKeyframeArtistRunInputPlans } from "./project-keyframe-artist-workflow-package-contract";
import { PROJECT_KEYFRAME_RESOURCE_TYPE } from "./project-keyframe-workflow-package-contract";
import { ProjectKeyframeWorkflowPackageAdmissionError, projectProjectKeyframeWorkflowPackage } from "./project-keyframe-workflow-package-server";
import { assertWorkflowPackageJobPayloadMatchesCompilationModelManifest } from "./workflow-package-job-contract";
import { stageWorkflowPackageRunInput, discardUnregisteredWorkflowPackageRunInputBundle, registerWorkflowPackageRunInputBundleInCurrentTransaction } from "./workflow-package-run-inputs";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { getProjectReadOnly, claimProjectKeyframeRenderForSource, failProjectKeyframeRender } from "./store";
import { ensureGpuJobWorker } from "./render-job-server";
import { stillEngineHardwareRefusal, stillEngineLabel } from "./still-engine";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { readDirectorProductionStillAuthorizations, readProductionStillReservation, reserveProductionStillInCurrentTransaction,
  productionStillAuthorizationSourceSha } from "@/lib/director/execution-budget";

export interface ProjectKeyframeArtistAdmissionDependencies {
  getProject: typeof getProjectReadOnly;
  readJobs: typeof readWorkflowPackageJobsForScope;
  identifyArtifact: typeof identifyLocalArtifact;
  sourcePath: typeof refToPath;
  compile: typeof compileWorkflowPackage;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInputs: typeof discardUnregisteredWorkflowPackageRunInputBundle;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  registerInputBundle: typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  claimShot: typeof claimProjectKeyframeRenderForSource;
  failShot: typeof failProjectKeyframeRender;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  project: typeof projectProjectKeyframeWorkflowPackage;
  ensureWorker(): void;
  randomUuid(): string;
  /** The machine's hardware profile id, asked before a Spark-only still model compiles or stages anything (#165). */
  hardwareProfileId(): string;
}
const DEFAULTS: ProjectKeyframeArtistAdmissionDependencies = {
  getProject: getProjectReadOnly, readJobs: readWorkflowPackageJobsForScope, identifyArtifact: identifyLocalArtifact,
  sourcePath: refToPath, compile: compileWorkflowPackage, stageInput: stageWorkflowPackageRunInput,
  discardInputs: discardUnregisteredWorkflowPackageRunInputBundle, createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt, registerInputBundle: registerWorkflowPackageRunInputBundleInCurrentTransaction,
  claimShot: claimProjectKeyframeRenderForSource, failShot: failProjectKeyframeRender, activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission, getJob, project: projectProjectKeyframeWorkflowPackage,
  ensureWorker: ensureGpuJobWorker, randomUuid: randomUUID, hardwareProfileId: () => currentRuntimePolicy().id,
};
function admissionError(code: "not-found" | "source-conflict" | "active-run" | "package-unavailable" | "admission-held", message: string, runId?: string, cause?: unknown) {
  return new ProjectKeyframeWorkflowPackageAdmissionError({ code, status: code === "not-found" ? 404 : code === "source-conflict" || code === "active-run" ? 409 : 503, message, runId, cause });
}
async function observe(projectId: string, shotId: string, dependencies: ProjectKeyframeArtistAdmissionDependencies) {
  const project = await dependencies.getProject(projectId);
  const shot = project?.shots.find(shot => shot.id === shotId);
  if (!project || !shot) throw admissionError("not-found", "Project or Shot not found.");
  try {
    const source = createProjectKeyframeArtistSourceSnapshot(project, shot);
    for (const input of source.direction.inputs) {
      const observed = await dependencies.identifyArtifact(input.ref);
      if (observed.sha256 !== input.sha256 || observed.byteLength !== input.byteLength) {
        throw new Error("A chosen still input's bytes changed. Review and accept its new bytes before rendering.");
      }
    }
    return { source, sourceSha256: projectKeyframeArtistSourceSha256(source) };
  } catch (error) {
    throw admissionError("source-conflict", error instanceof Error ? error.message : "The accepted still direction is invalid.", undefined, error);
  }
}
function kick(dependencies: ProjectKeyframeArtistAdmissionDependencies) {
  try { dependencies.ensureWorker(); } catch { /* The durable Run remains the recovery cursor. */ }
}

/** One accepted direction, existing packages and the shared guarded worker. No prompt composer runs here. */
/*
 * Image slot ids BY INDEX. This was a ternary reading "index === 0 ? first :
 * second", which silently labelled a third staged image as Image 2 once the
 * three-reference graph existed. An index is the honest key here.
 */
const ARTIST_IMAGE_SLOT_IDS = ["referenceImage", "secondReferenceImage", "thirdReferenceImage"] as const;

export async function admitProjectKeyframeArtistWorkflowPackage(input: { projectId: string; shotId: string; parentId?: string; expectedDirectionRevision?: string;
  directorAuthorization?: { readonly authorizationId: string; readonly authorizationSha: string; readonly requestId: string } },
  overrides: Partial<ProjectKeyframeArtistAdmissionDependencies> = {}) {
  const dependencies = { ...DEFAULTS, ...overrides };
  const first = await observe(input.projectId, input.shotId, dependencies);
  if (input.expectedDirectionRevision !== undefined && input.expectedDirectionRevision !== first.source.direction.revision) {
    throw admissionError("source-conflict", "The displayed accepted direction changed. Reload and review the current direction before rendering.");
  }
  const authority = input.directorAuthorization;
  const authorizedSourceSha = productionStillAuthorizationSourceSha(first.source);
  if (authority) {
    const grant = readDirectorProductionStillAuthorizations(input.projectId).find(row => row.authorizationId === authority.authorizationId
      && row.authorizationSha === authority.authorizationSha);
    if (!grant || !grant.targets.some(target => target.shotId === input.shotId && target.directionRevision === first.source.direction.revision && target.sourceSha === authorizedSourceSha)) {
      throw admissionError("source-conflict", "This exact still source is outside the recorded Director generation authorization.");
    }
    const prior = readProductionStillReservation({ projectId: input.projectId, authorizationId: authority.authorizationId, requestId: authority.requestId });
    if (prior) {
      const run = dependencies.getJob(prior.runId);
      if (prior.sourceSha !== authorizedSourceSha || prior.directionRevision !== first.source.direction.revision || prior.shotId !== input.shotId
        || !run || run.projectId !== input.projectId || run.shotId !== input.shotId || run.resourceType !== PROJECT_KEYFRAME_RESOURCE_TYPE || run.stage !== "keyframe") {
        throw admissionError("admission-held", "The recorded still request needs exact Run reconciliation; no replacement was admitted.", prior.runId);
      }
      const projection = await dependencies.project(input.projectId, input.shotId);
      if (!projection || projection.runId !== prior.runId) throw admissionError("admission-held", "This request already owns a historical Run. Read its receipt instead of submitting it again.", prior.runId);
      return projection;
    }
    if (grant.remainingNewRuns === 0) throw admissionError("source-conflict", "This production-still authorization has no remaining new-Run units. Read-only recovery remains available.");
  }
  /* A still model this machine cannot draw with is refused by name before anything compiles or stages (#165). */
  const hardwareRefusal = stillEngineHardwareRefusal(first.source.engine, dependencies.hardwareProfileId());
  if (hardwareRefusal) throw admissionError("source-conflict", hardwareRefusal);
  /*
   * AND THE ABSENT ENGINE IS A MODEL CHOICE TOO.
   *
   * `stillEngineHardwareRefusal` asks `STILL_ENGINES.find(c => c.id === engine)`
   * and returns null when it finds nothing, so it can only ever refuse klein --
   * an ABSENT engine is not an unknown engine, it is no question asked. Absent
   * means Qwen-Image-Edit with images and Z-Image for words only, and on 2026-09-23
   * the owner scoped every Qwen package off the Spark. Without this the picker
   * kept offering "Qwen Image Edit" as "this machine's default" on the one
   * machine forbidden to run it, and the choice admitted cleanly.
   *
   * Asking about the RESOLVED package instead of the chosen engine name covers
   * both: klein when one is chosen, the default family when none is, and any
   * future engine without a third copy of this rule. `projectKeyframeArtistPackageFor`
   * is the same resolver the payload is compiled from three lines below, so the
   * package named here is the package that would run.
   */
  const resolved = projectKeyframeArtistPackageFor(first.source);
  const packageRefusal = workflowPackagesHostRefusal(
    stillEngineLabel(first.source.engine, first.source.direction.inputs.length > 0),
    [resolved.artifactId],
    dependencies.hardwareProfileId(),
  );
  if (packageRefusal) throw admissionError("source-conflict", packageRefusal);
  const active = dependencies.readJobs({ projectId: input.projectId, shotId: input.shotId, stage: "keyframe",
    resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE, resourceId: input.shotId }).active;
  if (active) throw admissionError("active-run", "A still Run is already active for this Shot.");
  const runId = dependencies.randomUuid();
  const payload = createProjectKeyframeArtistWorkflowPackagePayload({ runId, source: first.source });
  const plans = projectKeyframeArtistRunInputPlans({ runId, source: first.source });
  let compilation;
  try {
    compilation = await dependencies.compile({ ...projectKeyframeArtistPackageFor(first.source), bindings: payload.bindings });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw admissionError("package-unavailable", `The pinned still package is unavailable: ${error instanceof Error ? error.message : "unknown compilation error"}`, undefined, error);
  }
  const checkCurrent = async () => {
    const current = await observe(input.projectId, input.shotId, dependencies);
    if (current.sourceSha256 !== first.sourceSha256) throw admissionError("source-conflict", "The accepted still source changed during admission. Review the current direction.");
  };
  await checkCurrent();
  const staged: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>[] = [];
  const discard = async () => {
    if (staged.length) await dependencies.discardInputs(staged);
  };
  try {
    for (const [index, plan] of plans.entries()) {
      const source = first.source.direction.inputs[index];
      staged.push(await dependencies.stageInput({ runId, role: plan.role, ordinal: plan.ordinal, mediaKind: "image",
        sourcePath: dependencies.sourcePath(source.ref), extension: plan.extension,
        expectedSource: { sha256: source.sha256, byteLength: source.byteLength } }));
    }
    await checkCurrent();
  } catch (error) {
    try { await discard(); } catch (cause) { throw admissionError("admission-held", "Still admission refused, but staged input cleanup needs reconciliation.", runId, cause); }
    if (error instanceof ProjectKeyframeWorkflowPackageAdmissionError) throw error;
    throw admissionError("source-conflict", "The selected input bytes could not be frozen for this still Run.", undefined, error);
  }
  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({ id: runId, projectId: input.projectId, shotId: input.shotId, stage: "keyframe",
      resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE, resourceId: input.shotId,
      ...(input.parentId ? { parentId: input.parentId } : {}),
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        if (authority) {
          const reservation = reserveProductionStillInCurrentTransaction({ ...authority, projectId: input.projectId, shotId: input.shotId,
            sourceSha: authorizedSourceSha, directionRevision: first.source.direction.revision, runId: created.id });
          if (reservation.runId !== created.id) throw new Error(`This request already owns Run ${reservation.runId}; a duplicate Run cannot commit.`);
        }
        const receipt = dependencies.prepareReceipt({ runId: created.id, evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent, resource: payload.resource, compilation,
          ...(staged.length ? { preparedInputArtifacts: staged.map((entry, index) => ({ role: entry.role, mediaKind: entry.mediaKind,
            cardinality: "one" as const, slotId: ARTIST_IMAGE_SLOT_IDS[index],
            artifact: { sha256: entry.sha256, byteLength: entry.byteLength, locator: entry.locator } })) } : {}) });
        if (staged.length) dependencies.registerInputBundle({ prepared: staged, receiptEvents: receipt.events });
      },
    });
  } catch (error) {
    try { await discard(); } catch { /* No claimable Run exists; preserve the original admission error. */ }
    const message = error instanceof Error ? error.message : "unknown error";
    throw admissionError(message.includes("ACTIVE_JOB_EXISTS") || message.includes("MAINTENANCE_IN_PROGRESS") ? "active-run" : "admission-held",
      `The still Run, receipt and input bundle could not be committed: ${message}`, runId, error);
  }
  const identity = { id: job.id, resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE, resourceId: input.shotId };
  let claim;
  try { claim = await dependencies.claimShot(input.projectId, input.shotId, job.id, first.sourceSha256, "artist-intent"); }
  catch (error) { kick(dependencies); throw admissionError("admission-held", "The still Run is durable; exact Shot ownership awaits reconciliation.", job.id, error); }
  if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
    const reason = `The artist still Shot claim failed (${claim.outcome}).`;
    const release = await dependencies.failShot(input.projectId, input.shotId, job.id, reason);
    if (release.outcome === "stale" && release.shot?.promptId === job.id) {
      kick(dependencies); throw admissionError("admission-held", `${reason} Exact ownership could not be released.`, job.id);
    }
    const terminal = dependencies.failAdmission(identity, reason);
    if (!terminal || terminal.status !== "failed") {
      kick(dependencies); throw admissionError("admission-held", `${reason} Durable settlement awaits reconciliation.`, job.id);
    }
    throw admissionError(claim.outcome === "missing" ? "not-found" : "source-conflict", reason, job.id);
  }
  const activated = dependencies.activate(identity);
  const replay = activated ?? dependencies.getJob(job.id);
  if (!replay || replay.id !== job.id || replay.kind !== "workflow-package" || replay.projectId !== input.projectId
    || replay.shotId !== input.shotId || replay.resourceType !== PROJECT_KEYFRAME_RESOURCE_TYPE || replay.resourceId !== input.shotId
    || replay.stage !== "keyframe" || !["queued", "claimed", "running"].includes(replay.status)) {
    kick(dependencies); throw admissionError("admission-held", "The still Run owns the Shot; activation awaits reconciliation.", job.id);
  }
  kick(dependencies);
  const projection = await dependencies.project(input.projectId, input.shotId);
  if (!projection || projection.runId !== job.id) throw admissionError("admission-held", "The still Run exists; its exact Shot projection is unavailable.", job.id);
  return projection;
}
