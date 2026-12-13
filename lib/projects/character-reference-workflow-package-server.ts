import "server-only";

import { fullBodyRenderRefusal } from "@/lib/projects/character-source";

import {
  compileWorkflowPackage,
  type WorkflowPackageBinding,
} from "@/lib/comfy/workflow-package-server";
import {
  activateWorkflowPackageJob,
  activeWorkflowPackageJobForResource,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  latestWorkflowPackageJobForResource,
  type JobRecord,
  type JobStatus,
} from "@/lib/projects/gpu-job-store";
import {
  characterReferenceSourceSnapshot,
  claimCharacterReferenceRender,
  failCharacterReferenceRender,
  getCharacter,
} from "@/lib/projects/character-store";
import {
  CHARACTER_REFERENCE_RESOURCE_TYPE,
  createCharacterReferencePayload,
  type CharacterReferenceIntent,
} from "@/lib/projects/character-reference-workflow-package-contract";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { randomSeed } from "@/lib/utils";
import {
  assertWorkflowPackageJobPayloadMatchesCompilationModelManifest,
} from "@/lib/projects/workflow-package-job-contract";

/**
 * Admission for `character-reference@1` — the lane that gives a character's
 * first reference image a Generation Receipt.
 *
 * ## The order is the contract
 *
 * getCharacter → refuse if a Run is active → build the payload → compile →
 * `createAdmitting` with a SYNCHRONOUS `initialize()` that prepares the receipt
 * in the same SQLite transaction → CAS the character → activate → wake the
 * worker. Every step is recoverable from the one before it, and the receipt is
 * written with the job row rather than after it, so a crash between the two
 * cannot leave a Run with no evidence.
 *
 * ## One Run at a time, per character
 *
 * `resourceId` is the character, not the character+view. A reference pack is
 * therefore four sequential Runs rather than four concurrent ones — which is
 * what the hardware does anyway, since the guardian admits one heavy model at a
 * time. Keying per view would buy concurrency the GPU cannot deliver and would
 * make "is this character rendering?" a question with four answers.
 *
 * The CAS in the store is still per VIEW, because `pending[]` is per view and
 * the settlement path reads it. One active Run holding one view is consistent
 * with both.
 *
 * ## Why the dependencies are injectable
 *
 * The saga is the part that can strand a Run, and it must be testable without a
 * GPU, a catalog or a worker. Every collaborator is a field with a real default.
 */

export type CharacterReferencePhase =
  | "idle"
  | "admitting"
  | "queued"
  | "rendering"
  | "completed"
  | "failed";

export interface CharacterReferenceRunProjection {
  readonly id: string;
  readonly status: JobStatus;
  readonly promptId: string | null;
  readonly packageId: string | null;
  readonly revisionId: string | null;
  readonly bindings: readonly WorkflowPackageBinding[];
  readonly error: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CharacterReferenceProjection {
  readonly characterId: string;
  readonly phase: CharacterReferencePhase;
  readonly run: CharacterReferenceRunProjection | null;
}

export interface CharacterReferenceAdmissionDependencies {
  getCharacter: typeof getCharacter;
  activeJob: typeof activeWorkflowPackageJobForResource;
  latestJob: typeof latestWorkflowPackageJobForResource;
  compile: typeof compileWorkflowPackage;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  claim: typeof claimCharacterReferenceRender;
  fail: typeof failCharacterReferenceRender;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  activate: typeof activateWorkflowPackageJob;
  getJob: typeof getJob;
  randomSeed: typeof randomSeed;
  ensureWorker(): void;
}

const ADMISSION_DEPENDENCIES: CharacterReferenceAdmissionDependencies = {
  getCharacter,
  activeJob: activeWorkflowPackageJobForResource,
  latestJob: latestWorkflowPackageJobForResource,
  compile: compileWorkflowPackage,
  createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  claim: claimCharacterReferenceRender,
  fail: failCharacterReferenceRender,
  failAdmission: failWorkflowPackageJobAdmission,
  activate: activateWorkflowPackageJob,
  getJob,
  randomSeed,
  ensureWorker: ensureGpuJobWorker,
};

export interface CharacterReferenceAdmissionErrorInput {
  code:
    | "not-found"
    | "active-run"
    | "source-conflict"
    | "package-unavailable"
    | "admission-held"
    | "internal";
  message: string;
  status: number;
  projection?: CharacterReferenceProjection | null;
  cause?: unknown;
}

export class CharacterReferenceAdmissionError extends Error {
  readonly code: CharacterReferenceAdmissionErrorInput["code"];
  readonly status: number;
  readonly projection: CharacterReferenceProjection | null;

  constructor(input: CharacterReferenceAdmissionErrorInput) {
    super(input.message, { cause: input.cause });
    this.name = "CharacterReferenceAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.projection = input.projection ?? null;
  }
}

function phaseFor(job: JobRecord | null): CharacterReferencePhase {
  if (!job) return "idle";
  switch (job.status) {
    case "admitting":
      return "admitting";
    case "queued":
      return "queued";
    case "claimed":
    case "running":
      return "rendering";
    case "succeeded":
      return "completed";
    default:
      return "failed";
  }
}

function bindingsOf(job: JobRecord): readonly WorkflowPackageBinding[] {
  const payload = job.payload as { bindings?: unknown } | null;
  return Array.isArray(payload?.bindings)
    ? (payload.bindings as WorkflowPackageBinding[])
    : [];
}

function runProjection(job: JobRecord): CharacterReferenceRunProjection {
  const payload = job.payload as {
    package?: { artifactId?: unknown; expectedRevisionId?: unknown };
  } | null;
  return Object.freeze({
    id: job.id,
    status: job.status,
    promptId: job.promptId ?? null,
    packageId: typeof payload?.package?.artifactId === "string"
      ? payload.package.artifactId
      : null,
    revisionId: typeof payload?.package?.expectedRevisionId === "string"
      ? payload.package.expectedRevisionId
      : null,
    bindings: bindingsOf(job),
    error: job.lastError ?? null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  });
}

/** Pure read: the latest Run for a character, however it ended. */
export function projectCharacterReference(
  characterId: string,
  dependencyOverrides: Partial<CharacterReferenceAdmissionDependencies> = {},
): CharacterReferenceProjection {
  const dependencies = { ...ADMISSION_DEPENDENCIES, ...dependencyOverrides };
  const job = dependencies.latestJob(CHARACTER_REFERENCE_RESOURCE_TYPE, characterId);
  return Object.freeze({
    characterId,
    phase: phaseFor(job),
    run: job ? runProjection(job) : null,
  });
}

function projectionOrNull(
  characterId: string,
  dependencies: CharacterReferenceAdmissionDependencies,
): CharacterReferenceProjection | null {
  try {
    return projectCharacterReference(characterId, dependencies);
  } catch {
    // A projection is a courtesy on an error path; never mask the real failure.
    return null;
  }
}

function admissionFailureReason(outcome: string): string {
  switch (outcome) {
    case "busy":
      return "Another Run already holds this character view.";
    case "diverged":
      return "The character description changed after this Run was prepared.";
    case "missing":
      return "Character not found.";
    default:
      return `The character reference claim failed: ${outcome}.`;
  }
}

export interface AdmitCharacterReferenceInput {
  readonly characterId: string;
  readonly intent: CharacterReferenceIntent;
}

/** Admit one character reference Run, or refuse with an exact reason. */
export async function admitCharacterReference(
  input: AdmitCharacterReferenceInput,
  dependencyOverrides: Partial<CharacterReferenceAdmissionDependencies> = {},
): Promise<CharacterReferenceProjection> {
  const dependencies = { ...ADMISSION_DEPENDENCIES, ...dependencyOverrides };

  const character = await dependencies.getCharacter(input.characterId);
  if (!character) {
    throw new CharacterReferenceAdmissionError({
      code: "not-found",
      message: "Character not found.",
      status: 404,
    });
  }

  if (input.intent.view === "body") {
    // The authoritative half of the studio's tile rule: a text render never
    // lands over a reviewed Qwen Full Body or the selected Source Artifact.
    const refusal = fullBodyRenderRefusal(character);
    if (refusal) {
      throw new CharacterReferenceAdmissionError({
        code: "source-conflict",
        message: refusal,
        status: 409,
      });
    }
  }

  if (dependencies.activeJob(CHARACTER_REFERENCE_RESOURCE_TYPE, character.id)) {
    throw new CharacterReferenceAdmissionError({
      code: "active-run",
      message: "A character reference Run is already active.",
      status: 409,
      projection: projectionOrNull(character.id, dependencies),
    });
  }

  const source = characterReferenceSourceSnapshot(character, input.intent.view);
  let payload;
  try {
    payload = createCharacterReferencePayload({
      source,
      intent: input.intent,
      generatedSeed: input.intent.seed ?? dependencies.randomSeed(),
    });
  } catch (error) {
    throw new CharacterReferenceAdmissionError({
      code: "source-conflict",
      message: error instanceof Error
        ? error.message
        : "The character reference source is invalid.",
      status: 409,
      cause: error,
    });
  }

  let compilation;
  try {
    compilation = await dependencies.compile({
      // The payload's own package: Z-Image, or klein base on the DGX Spark (2026-09-28).
      artifactId: payload.package.artifactId,
      expectedRevisionId: payload.package.expectedRevisionId,
      bindings: payload.bindings,
    });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw new CharacterReferenceAdmissionError({
      code: "package-unavailable",
      message: `The pinned character reference Workflow Package is unavailable: ${
        error instanceof Error ? error.message : "unknown catalog error"
      }`,
      status: 503,
      cause: error,
    });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      resourceType: CHARACTER_REFERENCE_RESOURCE_TYPE,
      resourceId: character.id,
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      // Synchronous, and in the same transaction as the job row: a crash between
      // creating a Run and writing its receipt would otherwise leave evidence
      // that can never be completed.
      initialize(created) {
        return dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
        });
      },
    });
  } catch (error) {
    if (
      error instanceof Error
      && (error.message.includes("ACTIVE_JOB_EXISTS")
        || error.message.includes("MAINTENANCE_IN_PROGRESS"))
    ) {
      throw new CharacterReferenceAdmissionError({
        code: "active-run",
        message: error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Library maintenance is active; no character Run was created."
          : "A character reference Run is already active.",
        status: 409,
        projection: projectionOrNull(character.id, dependencies),
        cause: error,
      });
    }
    throw new CharacterReferenceAdmissionError({
      code: "internal",
      message: "The character reference Run could not be initialized.",
      status: 500,
      cause: error,
    });
  }

  const identity = {
    id: job.id,
    resourceType: CHARACTER_REFERENCE_RESOURCE_TYPE,
    resourceId: character.id,
  } as const;

  let claim;
  try {
    claim = await dependencies.claim(
      character.id,
      input.intent.view,
      job.id,
      payload.resource.sourceSha256,
    );
  } catch (error) {
    // Unknown store state is not proof of failure. Leave the Run `admitting` so
    // startup reconciliation can replay the CAS rather than orphaning it.
    try {
      dependencies.ensureWorker();
    } catch {
      // The admitting Run remains the durable recovery cursor.
    }
    throw new CharacterReferenceAdmissionError({
      code: "admission-held",
      message:
        "The character Run is durably prepared, but view ownership could not be verified yet.",
      status: 503,
      projection: projectionOrNull(character.id, dependencies),
      cause: error,
    });
  }

  if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
    const reason = admissionFailureReason(claim.outcome);
    dependencies.failAdmission(identity, reason);
    throw new CharacterReferenceAdmissionError({
      code: claim.outcome === "missing" ? "not-found" : "source-conflict",
      message: reason,
      status: claim.outcome === "missing" ? 404 : 409,
      projection: projectionOrNull(character.id, dependencies),
    });
  }

  const activated = dependencies.activate(identity);
  if (!activated) {
    const replay = dependencies.getJob(job.id);
    const live = replay
      && replay.kind === "workflow-package"
      && replay.resourceType === identity.resourceType
      && replay.resourceId === identity.resourceId
      && (replay.status === "queued"
        || replay.status === "claimed"
        || replay.status === "running");
    if (!live) {
      // Activation lost the race and the Run is not live. Release the exact view
      // token rather than leaving it held — `stale` from the store means somebody
      // else owns it, which is a different fact and must not read as success.
      const reason = "The character reference Run was stopped before activation.";
      try {
        await dependencies.fail(character.id, job.id, reason);
      } catch (error) {
        throw new CharacterReferenceAdmissionError({
          code: "admission-held",
          message: `${reason} Exact view ownership is still held for reconciliation.`,
          status: 503,
          projection: projectionOrNull(character.id, dependencies),
          cause: error,
        });
      }
      throw new CharacterReferenceAdmissionError({
        code: "source-conflict",
        message: reason,
        status: 409,
        projection: projectionOrNull(character.id, dependencies),
      });
    }
  }

  dependencies.ensureWorker();
  return projectCharacterReference(character.id, dependencies);
}
