import "server-only";

import { randomUUID } from "node:crypto";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import {
  SCENE_BUILDER_STYLE_PROOF_OUTPUT_ROLE,
  SCENE_BUILDER_STYLE_PROOF_PACKAGE_ID,
  SCENE_BUILDER_STYLE_PROOF_PACKAGE_REVISION,
  SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE,
  assertSceneBuilderStyleProofPayload,
  assertSceneBuilderStyleProofRunIdentity,
  createSceneBuilderStyleProofPayload,
  sceneBuilderStyleProofResourceId,
  sceneBuilderStyleProofRunInputPlan,
  sceneBuilderStyleProofSource,
} from "@/lib/projects/scene-builder-style-proof-contract";
import {
  assertCurrentSceneBuilderStyleProofSource,
  projectSceneBuilderStyleProofSource,
  sceneBuilderStyleProofSourceIsCurrent,
} from "@/lib/projects/scene-builder-style-proof-source-server";
import {
  activateWorkflowPackageJob,
  activeWorkflowPackageJobForResource,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  latestWorkflowPackageJobForResource,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { sceneBuilderSourcePath } from "@/lib/projects/scene-builder-files";
import type {
  SceneBuilderStyleConceptV1,
  SceneBuilderStudioSessionV1,
} from "@/lib/projects/scene-builder-studio-types";
import { getProjectReadOnly } from "@/lib/projects/store";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";
import {
  assertWorkflowPackageJobPayloadMatchesCompilationModelManifest,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import {
  discardUnregisteredWorkflowPackageRunInput,
  registerWorkflowPackageRunInputInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import { randomSeed } from "@/lib/utils";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import type {
  SceneBuilderStyleProofCandidateProjection,
  SceneBuilderStyleProofDecisionProjection,
  SceneBuilderStyleProofProjection,
  SceneBuilderStyleProofRunProjection,
  SceneBuilderStyleProofSetProjection,
} from "@/lib/projects/scene-builder-style-proof-types";

export class SceneBuilderStyleProofAdmissionError extends Error {
  readonly code: "not-found" | "active-run" | "source-conflict" | "package-unavailable" | "admission-held";
  readonly status: number;
  readonly projection: SceneBuilderStyleProofSetProjection | null;
  readonly runId: string | null;
  constructor(input: {
    code: SceneBuilderStyleProofAdmissionError["code"];
    message: string;
    status: number;
    projection?: SceneBuilderStyleProofSetProjection | null;
    runId?: string | null;
    cause?: unknown;
  }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "SceneBuilderStyleProofAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.projection = input.projection ?? null;
    this.runId = input.runId ?? null;
  }
}

function exactRef(value: unknown): ComfyRef | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Partial<ComfyRef>;
  const ref = { filename: candidate.filename ?? "", subfolder: candidate.subfolder ?? "", type: candidate.type ?? "output" } as ComfyRef;
  return Object.keys(value).length === 3 && !badRef(ref) && ref.type === "output" ? ref : null;
}

function candidateHref(source: ReturnType<typeof sceneBuilderStyleProofSource>, runId: string, sha256: string): string {
  return `/api/projects/${encodeURIComponent(source.projectId)}/scene-builder/studio/${encodeURIComponent(source.sessionId)}/style-proof/runs/${encodeURIComponent(runId)}/output/${encodeURIComponent(sha256)}`;
}

function runProjection(job: JobRecord): {
  run: SceneBuilderStyleProofRunProjection | null;
  payload: WorkflowPackageJobPayload | null;
  error: string | null;
} {
  try {
    const payload = assertSceneBuilderStyleProofPayload(job.payload);
    assertSceneBuilderStyleProofRunIdentity(payload, {
      id: job.id,
      projectId: job.projectId,
      shotId: job.shotId,
      stage: job.stage,
      resourceType: job.resourceType ?? "",
      resourceId: job.resourceId ?? "",
    });
    const source = sceneBuilderStyleProofSource(payload);
    const bindings = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
    const intent = payload.intent as { proofSetId: string };
    return {
      payload,
      error: null,
      run: {
        id: job.id,
        status: job.status,
        promptId: job.promptId,
        recipeId: payload.recipe.id,
        recipeVersion: payload.recipe.version,
        packageId: payload.package.artifactId,
        revisionId: payload.package.expectedRevisionId,
        seed: bindings.get("seed") as number,
        sourceSha256: payload.resource.sourceSha256,
        conceptId: source.concept.id,
        conceptSha256: source.concept.sha256,
        proofSetId: intent.proofSetId,
        error: job.lastError,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        receiptPath: `/runs/${encodeURIComponent(job.id)}`,
      },
    };
  } catch (error) {
    return { run: null, payload: null, error: error instanceof Error ? error.message : "Style Proof Run evidence is invalid." };
  }
}

function projectCandidate(payload: WorkflowPackageJobPayload, job: JobRecord): SceneBuilderStyleProofCandidateProjection | null {
  if (job.status !== "succeeded") return null;
  const checkpoint = readWorkflowPackageRuntimeCheckpoint({ runId: job.id, evidenceEpoch: payload.evidenceEpoch });
  const outputs = checkpoint.outputs.filter((binding) => binding.role === SCENE_BUILDER_STYLE_PROOF_OUTPUT_ROLE && binding.ordinal === 0);
  const binding = outputs.length === 1 ? outputs[0] : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  const ref = exactRef(identity?.locator);
  if (!binding || !identity || !ref) return null;
  const source = sceneBuilderStyleProofSource(payload);
  return {
    runId: job.id,
    href: candidateHref(source, job.id, identity.sha256),
    sha256: identity.sha256,
    byteLength: identity.byteLength,
    outputReceiptEventId: binding.latestEvent.eventId,
  };
}

function projectDecision(
  payload: WorkflowPackageJobPayload,
  job: JobRecord,
  candidate: SceneBuilderStyleProofCandidateProjection | null,
): SceneBuilderStyleProofDecisionProjection | null {
  if (!candidate) return null;
  const event = readGenerationReceipt(job.id).links["human-verdict"].latestEvent;
  const verdict = event?.state === "present" && event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
    ? event.payload as Record<string, unknown>
    : null;
  if (
    !event || !verdict
    || (verdict.decision !== "use-new" && verdict.decision !== "discard")
    || verdict.artifactSha256 !== candidate.sha256
    || verdict.runId !== job.id
    || verdict.sourceSha256 !== payload.resource.sourceSha256
    || verdict.outputReceiptEventId !== candidate.outputReceiptEventId
    || typeof verdict.actor !== "string"
  ) return null;
  return {
    decision: verdict.decision,
    eventId: event.eventId,
    actor: verdict.actor,
    note: typeof verdict.note === "string" ? verdict.note : null,
    recordedAt: event.recordedAt,
  };
}

async function projectOption(input: {
  projectId: string;
  sessionId: string;
  session: SceneBuilderStudioSessionV1;
  concept: SceneBuilderStyleConceptV1;
  job: JobRecord | null;
}): Promise<SceneBuilderStyleProofProjection> {
  const projected = input.job ? runProjection(input.job) : { run: null, payload: null, error: null };
  let candidate: SceneBuilderStyleProofCandidateProjection | null = null;
  let decision: SceneBuilderStyleProofDecisionProjection | null = null;
  let error = projected.error;
  if (input.job && projected.payload) {
    try {
      candidate = projectCandidate(projected.payload, input.job);
      decision = projectDecision(projected.payload, input.job, candidate);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Style Proof output evidence could not be projected.";
    }
  }
  let phase: SceneBuilderStyleProofProjection["phase"] = "idle";
  if (error) phase = "held";
  else if (input.job?.status === "admitting") phase = "admitting";
  else if (input.job?.status === "queued") phase = "queued";
  else if (input.job?.status === "claimed" || input.job?.status === "running") phase = "rendering";
  else if (input.job?.status === "failed" || input.job?.status === "stopped") {
    phase = "failed";
    error = input.job.lastError ?? "Style Proof generation failed.";
  } else if (input.job?.status === "succeeded" && !candidate) phase = "finalizing";
  else if (decision?.decision === "discard") phase = "discarded";
  else if (
    decision?.decision === "use-new"
    && input.session.selectedStyle?.conceptSha256 === input.concept.sha256
    && input.session.adoptedStyleProof?.runId === input.job?.id
    && input.session.adoptedStyleProof?.artifactSha256 === candidate?.sha256
  ) phase = "adopted";
  else if (decision?.decision === "use-new") {
    phase = "held";
    error = "Use Style was recorded, but adoption needs to be retried.";
  } else if (candidate) phase = "completed";
  const source = projected.payload ? sceneBuilderStyleProofSource(projected.payload) : null;
  return {
    phase,
    projectId: input.projectId,
    sessionId: input.sessionId,
    conceptId: input.concept.id,
    conceptSha256: input.concept.sha256,
    run: projected.run,
    candidate,
    decision,
    sourceCurrent: source ? await sceneBuilderStyleProofSourceIsCurrent(source) : true,
    error,
  };
}

/**
 * WHY THIS MACHINE CANNOT DRAW A STYLE PROOF, or null (2026-09-28). The proof
 * conditions every concept on the style anchor through Qwen's project-keyframe
 * fork, scoped to the RTX 5090. On the DGX Spark this lane had no host check at
 * admission: the comparison batch, its Runs and receipts were created and each
 * died at the worker's host door. It now refuses before anything is written,
 * and the projection carries the sentence so the studio offers no Generate.
 * A klein port (the one-image klein base edit has the same slots) is a new,
 * unmeasured lane, not a substitution to make quietly here.
 */
export function sceneBuilderStyleProofHostRefusal(
  hardwareProfileId: string | null | undefined = currentRuntimePolicy().id,
): string | null {
  const refusal = workflowPackagesHostRefusal(
    "Scene Builder style proofs",
    [SCENE_BUILDER_STYLE_PROOF_PACKAGE_ID],
    hardwareProfileId,
  );
  return refusal
    ? `${refusal} This machine draws with FLUX.2 klein, and a style proof has no klein lane yet: judge the concepts on the Board's sketches instead.`
    : null;
}

/** Project the newest coherent comparison batch. Older proof Runs remain receipt-readable. */
export async function projectSceneBuilderStyleProofSet(
  projectId: string,
  sessionId: string,
): Promise<SceneBuilderStyleProofSetProjection | null> {
  const project = await getProjectReadOnly(projectId);
  const session = project?.sceneBuilderStudio?.sessions.find((value) => value.id === sessionId);
  if (!project || !session) return null;
  const entries = session.styleConcepts.map((concept) => {
    const resourceId = sceneBuilderStyleProofResourceId(projectId, sessionId, concept.sha256);
    const job = activeWorkflowPackageJobForResource(SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE, resourceId)
      ?? latestWorkflowPackageJobForResource(SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE, resourceId);
    return { concept, job, projected: job ? runProjection(job) : null };
  });
  const newest = entries
    .filter((entry) => entry.projected?.run)
    .sort((left, right) => Date.parse(right.projected!.run!.createdAt) - Date.parse(left.projected!.run!.createdAt))[0];
  const proofSetId = newest?.projected?.run?.proofSetId ?? null;
  const options = await Promise.all(entries.map(({ concept, job, projected }) => projectOption({
    projectId,
    sessionId,
    session,
    concept,
    job: proofSetId && projected?.run?.proofSetId === proofSetId ? job : null,
  })));
  const seeds = new Set(options.flatMap((option) => option.run ? [option.run.seed] : []));
  const sharedSeed = seeds.size === 1 ? [...seeds][0] : null;
  const completedCount = options.filter((option) => option.candidate).length;
  const active = options.filter((option) => ["admitting", "queued", "rendering", "finalizing"].includes(option.phase));
  const failures = options.filter((option) => option.phase === "failed");
  const held = options.filter((option) => option.phase === "held");
  let error = options.find((option) => option.error)?.error ?? null;
  let phase: SceneBuilderStyleProofSetProjection["phase"] = "idle";
  if (proofSetId && seeds.size > 1) {
    phase = "held";
    error = "The comparison batch has mismatched seeds and cannot be used for visual selection.";
  } else if (active.some((option) => option.phase === "rendering")) phase = "rendering";
  else if (active.some((option) => option.phase === "queued")) phase = "queued";
  else if (active.some((option) => option.phase === "admitting")) phase = "admitting";
  else if (active.length) phase = "finalizing";
  else if (options.some((option) => option.phase === "adopted")) phase = "adopted";
  else if (completedCount === options.length && options.length > 0) phase = "completed";
  else if (completedCount > 0 && failures.length > 0) phase = "partial";
  else if (failures.length === options.length && options.length > 0) phase = "failed";
  else if (held.length > 0) phase = "held";
  else if (proofSetId) phase = "finalizing";
  return {
    phase,
    projectId,
    sessionId,
    proofSetId,
    sharedSeed,
    options,
    completedCount,
    totalCount: options.length,
    error,
    hostRefusal: sceneBuilderStyleProofHostRefusal(),
  };
}

/** Admit one guarded comparison batch: one proof per concept, one shared seed. */
export async function admitSceneBuilderStyleProofSet(input: {
  projectId: string;
  sessionId: string;
}): Promise<SceneBuilderStyleProofSetProjection> {
  const hostRefusal = sceneBuilderStyleProofHostRefusal();
  if (hostRefusal) {
    // Before any batch, Run or receipt exists (2026-09-28).
    throw new SceneBuilderStyleProofAdmissionError({ code: "package-unavailable", status: 409, message: hostRefusal });
  }
  const project = await getProjectReadOnly(input.projectId);
  const session = project?.sceneBuilderStudio?.sessions.find((value) => value.id === input.sessionId);
  if (!project || !session || session.styleConcepts.length < 1) {
    throw new SceneBuilderStyleProofAdmissionError({ code: "not-found", status: 404, message: "Scene Builder style concepts are unavailable." });
  }
  const sources = await Promise.all(session.styleConcepts.map(async (concept) => {
    try {
      return await projectSceneBuilderStyleProofSource(input.projectId, input.sessionId, concept.id);
    } catch (error) {
      throw new SceneBuilderStyleProofAdmissionError({ code: "source-conflict", status: 409, message: error instanceof Error ? error.message : "Style Proof source is invalid." });
    }
  }));
  for (const source of sources) {
    const resourceId = sceneBuilderStyleProofResourceId(input.projectId, input.sessionId, source.concept.sha256);
    if (activeWorkflowPackageJobForResource(SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE, resourceId)) {
      throw new SceneBuilderStyleProofAdmissionError({
        code: "active-run",
        status: 409,
        message: "A Style Proof comparison batch is already active.",
        projection: await projectSceneBuilderStyleProofSet(input.projectId, input.sessionId),
      });
    }
  }
  const proofSetId = randomUUID();
  const seed = randomSeed();
  const prepared = [];
  for (const source of sources) {
    const runId = randomUUID();
    const payload = createSceneBuilderStyleProofPayload({ source, runId, proofSetId, seed });
    try {
      const compilation = await compileWorkflowPackage({
        artifactId: SCENE_BUILDER_STYLE_PROOF_PACKAGE_ID,
        expectedRevisionId: SCENE_BUILDER_STYLE_PROOF_PACKAGE_REVISION,
        bindings: payload.bindings,
      });
      assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
      prepared.push({ source, runId, payload, compilation });
    } catch (error) {
      throw new SceneBuilderStyleProofAdmissionError({
        code: "package-unavailable",
        status: 503,
        message: `The pinned Style Proof package is unavailable: ${error instanceof Error ? error.message : "unknown error"}`,
        cause: error,
      });
    }
  }
  try {
    await Promise.all(sources.map((source) => assertCurrentSceneBuilderStyleProofSource(source)));
  } catch (error) {
    throw new SceneBuilderStyleProofAdmissionError({
      code: "source-conflict",
      status: 409,
      message: "The Reference Pack analysis changed during Style Proof batch preparation.",
      cause: error,
    });
  }
  for (const item of prepared) {
    const resourceId = sceneBuilderStyleProofResourceId(input.projectId, input.sessionId, item.source.concept.sha256);
    const inputPlan = sceneBuilderStyleProofRunInputPlan(item.source, item.runId);
    let stagedInput: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>> | null = null;
    try {
      await assertCurrentSceneBuilderStyleProofSource(item.source);
      stagedInput = await stageWorkflowPackageRunInput({
        runId: item.runId,
        role: inputPlan.role,
        ordinal: inputPlan.ordinal,
        mediaKind: "image",
        sourcePath: sceneBuilderSourcePath(
          input.projectId,
          item.source.anchor.artifactId,
          inputPlan.extension,
        ),
        extension: inputPlan.extension,
        expectedSource: {
          sha256: item.source.anchor.sha256,
          byteLength: item.source.anchor.byteLength,
        },
      });
      await assertCurrentSceneBuilderStyleProofSource(item.source);
    } catch (error) {
      if (stagedInput) {
        await discardUnregisteredWorkflowPackageRunInput(stagedInput).catch(() => undefined);
      }
      throw new SceneBuilderStyleProofAdmissionError({
        code: "source-conflict",
        status: 409,
        message: "The reviewed style-anchor bytes could not be frozen into Run-owned input.",
        runId: item.runId,
        cause: error,
      });
    }
    if (!stagedInput) {
      throw new SceneBuilderStyleProofAdmissionError({
        code: "admission-held",
        status: 503,
        message: "The reviewed style-anchor Run input was not staged.",
        runId: item.runId,
      });
    }
    const exactStagedInput = stagedInput;
    let job: JobRecord;
    try {
      job = createWorkflowPackageJobAdmitting({
        id: item.runId,
        projectId: input.projectId,
        resourceType: SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE,
        resourceId,
        payload: structuredClone(item.payload) as unknown as Readonly<Record<string, unknown>>,
        initialize(created) {
          const receipt = prepareWorkflowPackageGenerationReceipt({
            runId: created.id,
            evidenceEpoch: item.payload.evidenceEpoch,
            rawIntent: item.payload.intent,
            resource: item.payload.resource,
            compilation: item.compilation,
            preparedInputArtifact: {
              role: exactStagedInput.role,
              mediaKind: exactStagedInput.mediaKind,
              cardinality: "one",
              slotId: "referenceImage",
              artifact: {
                sha256: exactStagedInput.sha256,
                byteLength: exactStagedInput.byteLength,
                locator: exactStagedInput.locator,
              },
            },
          });
          const event = receipt.events.find(
            (candidate) => candidate.eventKey === "initial:input-artifact",
          );
          if (!event) throw new Error("Style Proof receipt omitted its reviewed anchor input event.");
          registerWorkflowPackageRunInputInCurrentTransaction({
            prepared: exactStagedInput,
            receiptEventId: event.eventId,
          });
        },
      });
    } catch (error) {
      await discardUnregisteredWorkflowPackageRunInput(exactStagedInput).catch(() => undefined);
      try { ensureGpuJobWorker(); } catch { /* Previously queued Runs remain durable. */ }
      if (error instanceof Error && (error.message.includes("ACTIVE_JOB_EXISTS") || error.message.includes("MAINTENANCE_IN_PROGRESS"))) {
        throw new SceneBuilderStyleProofAdmissionError({
          code: "active-run",
          status: 409,
          message: error.message.includes("MAINTENANCE") ? "Maintenance is active; no new Style Proof Run was created." : "A Style Proof comparison Run is already active.",
          projection: await projectSceneBuilderStyleProofSet(input.projectId, input.sessionId),
          cause: error,
        });
      }
      throw new SceneBuilderStyleProofAdmissionError({ code: "admission-held", status: 500, message: "The Style Proof comparison batch could not be initialized.", runId: item.runId, cause: error });
    }
    const identity = { id: job.id, resourceType: SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE, resourceId };
    try {
      await assertCurrentSceneBuilderStyleProofSource(item.source);
    } catch (error) {
      failWorkflowPackageJobAdmission(identity, "The Reference Pack analysis changed during Style Proof admission.");
      throw new SceneBuilderStyleProofAdmissionError({ code: "source-conflict", status: 409, message: "The Reference Pack analysis changed during Style Proof admission.", runId: item.runId, cause: error });
    }
    const activated = activateWorkflowPackageJob(identity) ?? getJob(job.id);
    if (!activated || activated.status === "admitting") {
      failWorkflowPackageJobAdmission(identity, "The Style Proof Run could not activate its initialized receipt.");
      throw new SceneBuilderStyleProofAdmissionError({ code: "admission-held", status: 503, message: "The Style Proof Run could not activate its initialized receipt.", runId: item.runId });
    }
  }
  try { ensureGpuJobWorker(); } catch { /* Durable queued work remains authoritative. */ }
  const projection = await projectSceneBuilderStyleProofSet(input.projectId, input.sessionId);
  if (!projection || projection.proofSetId !== proofSetId) {
    throw new SceneBuilderStyleProofAdmissionError({ code: "admission-held", status: 503, message: "The queued Style Proof batch exists but cannot be projected." });
  }
  return projection;
}
