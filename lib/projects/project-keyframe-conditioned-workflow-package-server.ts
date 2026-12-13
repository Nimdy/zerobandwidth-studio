import "server-only";

import { randomUUID } from "node:crypto";

import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { verifiedCharacterSourceArtifact } from "@/lib/projects/character-source-server";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import {
  createProjectKeyframeConditionedWorkflowPackagePayload,
  PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
  projectKeyframeConditionedRunInputPlan,
  projectKeyframeConditionedSecondRunInputPlan,
  projectKeyframeConditionedPackageFor,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  projectKeyframeConditionedWorkflowPackageSourceSha256,
  type ProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  conditionedSecondCharacterAuthority,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import {
  activateWorkflowPackageJob,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import { resolvePromptAuthorshipEvidence } from "@/lib/projects/prompt-authorship-evidence-server";
import {
  ProjectKeyframeWorkflowPackageAdmissionError,
  projectProjectKeyframeWorkflowPackage,
  type ProjectKeyframeWorkflowPackageProjection,
} from "@/lib/projects/project-keyframe-workflow-package-server";
import { PROJECT_KEYFRAME_RESOURCE_TYPE } from "@/lib/projects/project-keyframe-workflow-package-contract";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import {
  claimProjectKeyframeRenderForSource,
  failProjectKeyframeRender,
  getProjectReadOnly,
} from "@/lib/projects/store";
import {
  discardUnregisteredWorkflowPackageRunInput,
  registerWorkflowPackageRunInputInCurrentTransaction,
  registerWorkflowPackageRunInputBundleInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { readWorkflowPackageJobsForScope } from "@/lib/projects/workflow-package-job-read-store";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import type { Shot } from "@/lib/projects/types";

export interface ProjectKeyframeConditionedAdmissionDependencies {
  getProject: typeof getProjectReadOnly;
  readJobs: typeof readWorkflowPackageJobsForScope;
  resolveAuthorship: typeof resolvePromptAuthorshipEvidence;
  verifySource: typeof verifiedCharacterSourceArtifact;
  identifyArtifact: typeof identifyLocalArtifact;
  sourcePath: typeof refToPath;
  compile: typeof compileWorkflowPackage;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInput: typeof discardUnregisteredWorkflowPackageRunInput;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  registerInput: typeof registerWorkflowPackageRunInputInCurrentTransaction;
  registerInputBundle: typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  claimShot: typeof claimProjectKeyframeRenderForSource;
  failShot: typeof failProjectKeyframeRender;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  project: typeof projectProjectKeyframeWorkflowPackage;
  ensureWorker(): void;
  randomUuid(): string;
}

const DEFAULT_DEPENDENCIES: ProjectKeyframeConditionedAdmissionDependencies = {
  getProject: getProjectReadOnly,
  readJobs: readWorkflowPackageJobsForScope,
  resolveAuthorship: resolvePromptAuthorshipEvidence,
  verifySource: verifiedCharacterSourceArtifact,
  identifyArtifact: identifyLocalArtifact,
  sourcePath: refToPath,
  compile: compileWorkflowPackage,
  stageInput: stageWorkflowPackageRunInput,
  discardInput: discardUnregisteredWorkflowPackageRunInput,
  createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  registerInput: registerWorkflowPackageRunInputInCurrentTransaction,
  registerInputBundle: registerWorkflowPackageRunInputBundleInCurrentTransaction,
  claimShot: claimProjectKeyframeRenderForSource,
  failShot: failProjectKeyframeRender,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  getJob,
  project: projectProjectKeyframeWorkflowPackage,
  ensureWorker: ensureGpuJobWorker,
  randomUuid: randomUUID,
};

interface ExactObservation {
  readonly source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot;
  readonly sourceSha256: string;
  readonly shot: Shot;
}

async function observeExactSource(
  projectId: string,
  shotId: string,
  dependencies: ProjectKeyframeConditionedAdmissionDependencies,
): Promise<ExactObservation> {
  const project = await dependencies.getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
  if (!project || !shot) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "not-found",
      status: 404,
      message: "Project or Shot not found.",
    });
  }
  let source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot;
  try {
    source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
      project,
      shot,
    );
    if (source.version === 3) {
      const artifact = source.characterAuthority.snapshot.sourceArtifact;
      const observed = await dependencies.identifyArtifact(artifact.ref).catch(() => null);
      if (!observed || observed.sha256 !== artifact.artifactSha256
        || observed.byteLength !== artifact.byteLength) {
        throw new Error("The frozen adopted Full Body is missing or its bytes changed. Re-cast the Shot to refresh its verified view.");
      }
    } else {
      const verified = await dependencies.verifySource(
        source.characterAuthority.snapshot.sourceArtifact,
      );
      if (stableJsonSha256(verified) !== stableJsonSha256(source.characterAuthority.snapshot.sourceArtifact)) {
        throw new Error("The verified Source Artifact differs from the frozen Shot authority.");
      }
    }
  } catch (error) {
    if (error instanceof ProjectKeyframeWorkflowPackageAdmissionError) throw error;
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "source-conflict",
      status: 409,
      message: error instanceof Error
        ? error.message
        : "The conditioned project-keyframe source is invalid.",
      cause: error,
    });
  }
  return Object.freeze({
    source,
    sourceSha256: projectKeyframeConditionedWorkflowPackageSourceSha256(source),
    shot,
  });
}

function sameObservation(left: ExactObservation, right: ExactObservation): boolean {
  return left.sourceSha256 === right.sourceSha256;
}

function exactActiveReplay(job: JobRecord | null, input: {
  readonly runId: string;
  readonly projectId: string;
  readonly shotId: string;
}): JobRecord | null {
  return job?.kind === "workflow-package"
    && job.id === input.runId
    && job.projectId === input.projectId
    && job.shotId === input.shotId
    && job.stage === "keyframe"
    && job.resourceType === PROJECT_KEYFRAME_RESOURCE_TYPE
    && job.resourceId === input.shotId
    && ["queued", "claimed", "running"].includes(job.status)
    ? job
    : null;
}

function kickWorker(dependencies: ProjectKeyframeConditionedAdmissionDependencies): void {
  try {
    dependencies.ensureWorker();
  } catch {
    // The admitting Run, receipt, and input row remain the recovery cursor.
  }
}

async function exactProjection(
  projectId: string,
  shotId: string,
  runId: string,
  dependencies: ProjectKeyframeConditionedAdmissionDependencies,
): Promise<ProjectKeyframeWorkflowPackageProjection> {
  const projection = await dependencies.project(projectId, shotId);
  if (!projection || projection.runId !== runId) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "admission-held",
      status: 503,
      message: "The conditioned keyframe Run exists, but its exact Shot projection is unavailable.",
      projection,
      runId,
    });
  }
  return projection;
}

/**
 * Admit one explicit Candidate/Experiment lane. The frozen Source Artifact is
 * re-hashed, copied into a Run-owned input, receipted, and registered before
 * the existing project-keyframe CAS can make the Run claimable.
 */
export async function admitProjectKeyframeConditionedWorkflowPackage(
  input: {
    readonly projectId: string;
    readonly shotId: string;
    /** The batch that owns this Run. Job-ledger metadata; nothing hashed reads it. */
    readonly parentId?: string;
  },
  dependencyOverrides: Partial<ProjectKeyframeConditionedAdmissionDependencies> = {},
): Promise<ProjectKeyframeWorkflowPackageProjection> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  /*
   * REFUSE OFF-HOST BEFORE ANYTHING IS CREATED (2026-09-28). This lane is
   * Qwen's (the conditioned project-keyframe fork, one or two references),
   * scoped to the RTX 5090. The render batch still falls back to it for a cast
   * Shot with no accepted still direction and no engine, and it had no host
   * check: on the DGX Spark the Run and its receipt were created and died at
   * the worker's host door. Latent on the Spark's data today (every Shot there
   * is born with a klein engine), not on a validation-suite project.
   */
  const hostRefusal = workflowPackagesHostRefusal(
    "The conditioned keyframe lane",
    [QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID],
    currentRuntimePolicy().id,
  );
  if (hostRefusal) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "package-unavailable",
      status: 409,
      message: `${hostRefusal} On this machine a cast Shot's still is drawn by FLUX.2 klein from an accepted still direction: accept one in the Shot's still editor.`,
    });
  }
  const first = await observeExactSource(input.projectId, input.shotId, dependencies);
  const active = dependencies.readJobs({
    projectId: input.projectId,
    shotId: input.shotId,
    stage: "keyframe",
    resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE,
    resourceId: input.shotId,
  }).active;
  if (active) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "active-run",
      status: 409,
      message: "A project-keyframe Workflow Package Run is already active for this Shot.",
      projection: await dependencies.project(input.projectId, input.shotId),
    });
  }

  const promptAuthorship = await dependencies.resolveAuthorship(
    first.source.projectId,
    first.shot,
  );
  const runId = dependencies.randomUuid();
  const sourceArtifact = first.source.characterAuthority.snapshot.sourceArtifact;
  let inputPlan: ReturnType<typeof projectKeyframeConditionedRunInputPlan>;
  try {
    inputPlan = projectKeyframeConditionedRunInputPlan({
      runId,
      source: first.source,
    });
  } catch (error) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "source-conflict",
      status: 409,
      message: "The conditioned Source Artifact cannot produce its exact Run input selector.",
      cause: error,
    });
  }
  let secondInputPlan: ReturnType<typeof projectKeyframeConditionedSecondRunInputPlan>;
  try {
    secondInputPlan = projectKeyframeConditionedSecondRunInputPlan({
      runId,
      source: first.source,
    });
  } catch (error) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "source-conflict",
      status: 409,
      message: "The second character's Source Artifact cannot produce its exact Run input selector.",
      cause: error,
    });
  }
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId,
    source: first.source,
    promptAuthorship,
  });

  let compilation: Awaited<ReturnType<typeof compileWorkflowPackage>>;
  try {
    // One or two characters selects the package (#69); the source snapshot
    // decides, exactly as it decides the bindings, so the compiled graph and the
    // receipt can never describe different Recipes.
    compilation = await dependencies.compile({
      ...projectKeyframeConditionedPackageFor(first.source),
      bindings: payload.bindings,
    });
  } catch (error) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "package-unavailable",
      status: 503,
      message: `The exact conditioned Qwen package could not compile: ${
        error instanceof Error ? error.message : "unknown compiler error"
      }`,
      cause: error,
    });
  }

  const beforeStage = await observeExactSource(input.projectId, input.shotId, dependencies);
  if (!sameObservation(first, beforeStage)) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "source-conflict",
      status: 409,
      message: "The conditioned project-keyframe source changed during compilation.",
    });
  }

  let prepared: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>;
  try {
    prepared = await dependencies.stageInput({
      runId,
      role: inputPlan.role,
      ordinal: inputPlan.ordinal,
      mediaKind: "image",
      sourcePath: dependencies.sourcePath(sourceArtifact.ref),
      extension: inputPlan.extension,
      expectedSource: {
        sha256: sourceArtifact.artifactSha256,
        byteLength: sourceArtifact.byteLength,
      },
    });
  } catch (error) {
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "source-conflict",
      status: 409,
      message: "The conditioned Source Artifact could not be frozen into Run-owned input bytes.",
      cause: error,
    });
  }

  /*
   * The SECOND character's bytes, frozen the same way as the first.
   *
   * Staged after the first so a failure here leaves exactly one orphan to
   * discard, and discarded together with it on any later drift -- a Run that
   * reached ComfyUI holding one of two images would render a two-character
   * keyframe as a one-character one and still emit a receipt claiming two.
   */
  const secondAuthority = conditionedSecondCharacterAuthority(first.source);
  let preparedSecond: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>> | null = null;
  if (secondAuthority && secondInputPlan) {
    const secondArtifact = secondAuthority.snapshot.sourceArtifact;
    try {
      preparedSecond = await dependencies.stageInput({
        runId,
        role: secondInputPlan.role,
        ordinal: secondInputPlan.ordinal,
        mediaKind: "image",
        sourcePath: dependencies.sourcePath(secondArtifact.ref),
        extension: secondInputPlan.extension,
        expectedSource: {
          sha256: secondArtifact.artifactSha256,
          byteLength: secondArtifact.byteLength,
        },
      });
    } catch (error) {
      try {
        await dependencies.discardInput(prepared);
      } catch (discardError) {
        throw new ProjectKeyframeWorkflowPackageAdmissionError({
          code: "admission-held",
          status: 503,
          message: "The second Source Artifact could not be staged and the first input could not be discarded safely.",
          runId,
          cause: discardError,
        });
      }
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "source-conflict",
        status: 409,
        message: "The second character's Source Artifact could not be frozen into Run-owned input bytes.",
        cause: error,
      });
    }
  }

  try {
    const beforeCommit = await observeExactSource(
      input.projectId,
      input.shotId,
      dependencies,
    );
    if (!sameObservation(first, beforeCommit)) {
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "source-conflict",
        status: 409,
        message: "The conditioned project-keyframe source changed while its Run input was staged.",
      });
    }
  } catch (error) {
    try {
      await dependencies.discardInput(prepared);
      if (preparedSecond) await dependencies.discardInput(preparedSecond);
    } catch (discardError) {
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "admission-held",
        status: 503,
        message: "Conditioned source drifted and its unregistered staged inputs could not be discarded safely.",
        runId,
        cause: discardError,
      });
    }
    throw error;
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      id: runId,
      projectId: input.projectId,
      shotId: input.shotId,
      stage: "keyframe",
      resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE,
      resourceId: input.shotId,
      ...(input.parentId ? { parentId: input.parentId } : {}),
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        /*
         * EVERY staged input enters the receipt, and the singular form is used
         * only when there is genuinely one.
         *
         * `preparedInputArtifact` (singular) refuses a package that declares
         * more than one input role -- "requires exactly one declared input
         * role" -- so a two-character Run failed at the receipt with both images
         * already frozen on disk, and the failure surfaced as a 503 because the
         * cleanup then tripped as well. The plural form matches each artifact to
         * its declared role by id, which is why the second input carries its own
         * role rather than a second ordinal of the first.
         */
        const stagedInputs = [
          { prepared, slotId: "referenceImage" as const },
          ...(preparedSecond
            ? [{ prepared: preparedSecond, slotId: "secondReferenceImage" as const }]
            : []),
        ];
        const receipt = dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
          preparedInputArtifacts: stagedInputs.map((entry) => ({
            role: entry.prepared.role,
            mediaKind: entry.prepared.mediaKind,
            cardinality: "one" as const,
            slotId: entry.slotId,
            artifact: {
              sha256: entry.prepared.sha256,
              byteLength: entry.prepared.byteLength,
              locator: entry.prepared.locator,
            },
          })),
        });
        dependencies.registerInputBundle({
          prepared: stagedInputs.map((entry) => entry.prepared),
          receiptEvents: receipt.events,
        });
      },
    });
  } catch (error) {
    /*
     * Cleanup is BEST EFFORT and must never replace the real error.
     *
     * `discardUnregisteredWorkflowPackageRunInput` refuses to act while the Run
     * directory holds a file it does not own -- a correct guard, and one that
     * cannot succeed for a multi-input Run, because each input is the other's
     * unexpected file. Awaiting it in a `try` therefore turned the genuine
     * admission failure into "its unregistered input could not be discarded
     * safely", a 503 about the janitor rather than the fire. That cost a whole
     * diagnosis: the message named cleanup while the actual fault was a receipt
     * refusing a second declared input role.
     *
     * So: attempt every discard, keep what fails, and throw the ORIGINAL error
     * with the cleanup outcome attached. Orphaned staged bytes are litter; a
     * masked error is a bug you cannot find.
     */
    const discards = await Promise.allSettled([
      dependencies.discardInput(prepared),
      ...(preparedSecond ? [dependencies.discardInput(preparedSecond)] : []),
    ]);
    const undiscarded = discards.filter((result) => result.status === "rejected").length;
    if (undiscarded > 0) {
      console.warn(
        `[project-keyframe-conditioned] run ${runId}: ${undiscarded} staged input(s) could not be`
        + " discarded after a failed admission; they are orphaned under the Run directory.",
      );
    }
    const message = error instanceof Error ? error.message : "unknown admission error";
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: message.includes("ACTIVE_JOB_EXISTS") ? "active-run" : "admission-held",
      status: message.includes("ACTIVE_JOB_EXISTS") ? 409 : 503,
      message: message.includes("ACTIVE_JOB_EXISTS")
        ? "A project-keyframe Workflow Package Run is already active for this Shot."
        : "The conditioned keyframe Run, receipt, and input could not be committed atomically.",
      runId,
      cause: error,
    });
  }

  const identity = {
    id: job.id,
    resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE,
    resourceId: input.shotId,
  };
  let claim;
  try {
    claim = await dependencies.claimShot(
      input.projectId,
      input.shotId,
      job.id,
      first.sourceSha256,
      "conditioned-qwen",
    );
  } catch (error) {
    kickWorker(dependencies);
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "admission-held",
      status: 503,
      message: "The conditioned keyframe Run is durable, but exact Shot ownership awaits reconciliation.",
      runId: job.id,
      cause: error,
    });
  }
  if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
    const reason = `The conditioned keyframe Shot claim failed (${claim.outcome}).`;
    const release = await dependencies.failShot(
      input.projectId,
      input.shotId,
      job.id,
      reason,
    );
    if (release.outcome === "stale" && release.shot?.promptId === job.id) {
      kickWorker(dependencies);
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "admission-held",
        status: 503,
        message: `${reason} Exact Shot ownership could not be released safely.`,
        runId: job.id,
      });
    }
    const terminal = dependencies.failAdmission(identity, reason);
    if (!terminal || terminal.status !== "failed") {
      kickWorker(dependencies);
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "admission-held",
        status: 503,
        message: `${reason} The durable Run transition awaits reconciliation.`,
        runId: job.id,
      });
    }
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: claim.outcome === "missing" ? "not-found" : "source-conflict",
      status: claim.outcome === "missing" ? 404 : 409,
      message: reason,
      runId: job.id,
    });
  }

  const activated = dependencies.activate(identity)
    ?? exactActiveReplay(dependencies.getJob(job.id), {
      runId: job.id,
      projectId: input.projectId,
      shotId: input.shotId,
    });
  if (!activated) {
    kickWorker(dependencies);
    throw new ProjectKeyframeWorkflowPackageAdmissionError({
      code: "admission-held",
      status: 503,
      message: "The conditioned keyframe Run owns the Shot, but activation awaits durable reconciliation.",
      runId: job.id,
    });
  }
  kickWorker(dependencies);
  return exactProjection(
    input.projectId,
    input.shotId,
    job.id,
    dependencies,
  );
}
