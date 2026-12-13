import "server-only";

import { randomUUID } from "node:crypto";
import path from "node:path";

import {
  characterManagedReferencePackage,
} from "@/lib/comfy/character-managed-reference-package";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import type {
  CharacterManagedReferenceCandidate,
  CharacterManagedReferenceCandidateAcceptance,
  CharacterManagedReferenceProjection,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  characterManagedReferenceHostRefusal,
  projectCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-server";
import {
  characterManagedReferenceAllowedSourceLabel,
  characterManagedReferenceRecipeIsLive,
  CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS,
  characterManagedReferenceEngine,
  characterManagedReferenceSubject,
  characterManagedReferenceTargetLabel,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterManagedReferenceRunAuthorizationProof,
} from "@/lib/projects/character-managed-reference-run-authorization";
import {
  characterManagedReferenceRunAuthorizationProof,
} from "@/lib/projects/character-managed-reference-run-authorization";
import {
  characterManagedReferenceSupportingSlotId,
  createCharacterManagedReferenceWorkflowPackagePayload,
} from "@/lib/projects/character-managed-reference-workflow-package-contract";
import {
  activateWorkflowPackageJob,
  activeWorkflowPackageJobForResource,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import {
  discardUnregisteredWorkflowPackageRunInput,
  registerWorkflowPackageRunInputBundleInCurrentTransaction,
  registerWorkflowPackageRunInputInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";

export interface CharacterManagedReferenceWorkflowPackageAdmissionResult<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly runId: string;
  readonly status: JobRecord["status"];
  readonly characterId: string;
  readonly targetView: TDefinition["targetView"];
  readonly candidateId: string;
  readonly acceptanceId: string;
  readonly receiptPath: string;
}

export type CharacterManagedReferenceWorkflowPackageAdmissionErrorCode =
  | "not-found"
  | "authorization-conflict"
  | "active-run"
  | "package-unavailable"
  | "input-unavailable"
  | "admission-held";

export class CharacterManagedReferenceWorkflowPackageAdmissionError extends Error {
  readonly code: CharacterManagedReferenceWorkflowPackageAdmissionErrorCode;
  readonly status: number;
  readonly runId: string | null;
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(input: {
    definition: CharacterManagedReferenceRecipe;
    code: CharacterManagedReferenceWorkflowPackageAdmissionErrorCode;
    status: number;
    message: string;
    runId?: string | null;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterManagedReferenceWorkflowPackageAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.runId = input.runId ?? null;
    this.targetView = input.definition.targetView;
  }
}

export interface CharacterManagedReferenceWorkflowPackageAdmissionDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  projectCandidate(
    characterId: string,
  ): Promise<CharacterManagedReferenceProjection<TDefinition> | null>;
  activeJob: typeof activeWorkflowPackageJobForResource;
  compile: typeof compileWorkflowPackage;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInput: typeof discardUnregisteredWorkflowPackageRunInput;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  registerInput: typeof registerWorkflowPackageRunInputInCurrentTransaction;
  registerInputBundle:
    typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  ensureWorker(): void;
  randomUuid(): string;
  sourcePath: typeof refToPath;
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  if (!characterManagedReferenceRecipeIsLive(definition)) {
    throw new CharacterManagedReferenceWorkflowPackageAdmissionError({
      definition,
      code: "admission-held",
      status: 503,
      message:
        "Managed Character reference admission requires an exact closed-registry Recipe definition.",
    });
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function targetLabel(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceTargetLabel(definition);
}

function admissionError(
  definition: CharacterManagedReferenceRecipe,
  input: Omit<
    ConstructorParameters<
      typeof CharacterManagedReferenceWorkflowPackageAdmissionError
    >[0],
    "definition"
  >,
): CharacterManagedReferenceWorkflowPackageAdmissionError {
  return new CharacterManagedReferenceWorkflowPackageAdmissionError({
    definition,
    ...input,
  });
}

function defaultDependencies<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): CharacterManagedReferenceWorkflowPackageAdmissionDependencies<TDefinition> {
  return {
    projectCandidate: (characterId) =>
      projectCharacterManagedReferenceCandidate(definition, characterId),
    activeJob: activeWorkflowPackageJobForResource,
    compile: compileWorkflowPackage,
    stageInput: stageWorkflowPackageRunInput,
    discardInput: discardUnregisteredWorkflowPackageRunInput,
    createAdmitting: createWorkflowPackageJobAdmitting,
    prepareReceipt: prepareWorkflowPackageGenerationReceipt,
    registerInput: registerWorkflowPackageRunInputInCurrentTransaction,
    registerInputBundle:
      registerWorkflowPackageRunInputBundleInCurrentTransaction,
    activate: activateWorkflowPackageJob,
    failAdmission: failWorkflowPackageJobAdmission,
    getJob,
    ensureWorker: ensureGpuJobWorker,
    randomUuid: randomUUID,
    sourcePath: refToPath,
  };
}

type AcceptedAuthority<TDefinition extends CharacterManagedReferenceRecipe> =
  Readonly<{
    candidate: CharacterManagedReferenceCandidate<TDefinition>;
    acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>;
  }>;

async function exactAcceptedAuthority<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: {
    readonly characterId: string;
    readonly candidateId: string;
    readonly authorization: CharacterManagedReferenceRunAuthorizationProof;
  },
  dependencies: CharacterManagedReferenceWorkflowPackageAdmissionDependencies<TDefinition>,
): Promise<AcceptedAuthority<TDefinition>> {
  const projection = await dependencies.projectCandidate(input.characterId);
  if (!projection) {
    throw admissionError(definition, {
      code: "not-found",
      status: 404,
      message: "Character not found.",
    });
  }
  const candidate = projection.candidate;
  const acceptance = projection.acceptance;
  if (
    projection.targetView !== definition.targetView
    || projection.state !== "accepted"
    || projection.execution.operationalStatus !== "sovereign"
    || !projection.execution.available
    || !candidate
    || !acceptance
    || candidate.id !== input.candidateId
  ) {
    throw admissionError(definition, {
      code: "authorization-conflict",
      status: 409,
      message:
        `${subject(definition)} Run requires the latest accepted candidate, current Source/${targetLabel(definition)} bytes, and an execution-sovereign exact package.`,
    });
  }
  // A finished result under a retired version is promoted onto the table for
  // review and adoption, never for a new Run: admission is the live Recipe's
  // alone. Said here, before the payload parser refuses it as "unsupported".
  if (candidate.recipe.version !== definition.recipe.version) {
    throw admissionError(definition, {
      code: "authorization-conflict",
      status: 409,
      message:
        `${subject(definition)} candidate ${candidate.id.slice(0, 8)} was issued under ${candidate.recipe.id}@${candidate.recipe.version}, retired since; a finished result is reviewed and adopted under its own version, and a new Run needs a candidate under the live Recipe (version ${definition.recipe.version}; Discard draws one).`,
    });
  }
  const currentProof = characterManagedReferenceRunAuthorizationProof(
    definition,
    candidate,
    acceptance,
  );
  if (stableJsonSha256(currentProof) !== stableJsonSha256(input.authorization)) {
    throw admissionError(definition, {
      code: "authorization-conflict",
      status: 409,
      message:
        `${subject(definition)} Run authorization does not match the latest acceptance, Source, target slot, prompt hash, or Character revision.`,
    });
  }
  return Object.freeze({ candidate, acceptance });
}

function sourceExtension(
  definition: CharacterManagedReferenceRecipe,
  filename: string,
): string {
  const extension = path.extname(filename).slice(1).toLowerCase();
  if (!/^[a-z0-9]{1,12}$/.test(extension)) {
    throw admissionError(definition, {
      code: "input-unavailable",
      status: 409,
      message: "The accepted Character Source filename has no supported extension.",
    });
  }
  return extension;
}

function exactReplay(
  definition: CharacterManagedReferenceRecipe,
  job: JobRecord | null,
  expected: { readonly id: string; readonly characterId: string },
): JobRecord | null {
  return job?.kind === "workflow-package"
    && job.id === expected.id
    && job.resourceType === definition.resourceType
    && job.resourceId === expected.characterId
    && ["queued", "claimed", "running"].includes(job.status)
    ? job
    : null;
}

/**
 * Admit one prompt-free, hash-authorized Run on the definition's package
 * (Qwen on the 5090, klein on the DGX Spark). Accepted Source bytes are
 * copied into Run-owned input before receipt and input rows commit atomically.
 */
export async function admitCharacterManagedReferenceWorkflowPackage<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: {
    readonly characterId: string;
    readonly candidateId: string;
    readonly authorization: CharacterManagedReferenceRunAuthorizationProof;
  },
  dependencyOverrides: Partial<
    CharacterManagedReferenceWorkflowPackageAdmissionDependencies<TDefinition>
  > = {},
): Promise<CharacterManagedReferenceWorkflowPackageAdmissionResult<TDefinition>> {
  exactDefinition(definition);
  const dependencies = {
    ...defaultDependencies(definition),
    ...dependencyOverrides,
  };
  const first = await exactAcceptedAuthority(definition, input, dependencies);
  /*
   * REFUSE BEFORE ANYTHING IS CREATED, not at the worker's door.
   *
   * Every managed character view drew on Qwen, which the owner scoped off the
   * DGX Spark on 2026-09-23 (since 2026-09-28 the Spark resolves its own klein
   * set, so this now guards the other machine's lane). Without this the admission ran to completion on the
   * Spark: it staged the input bytes, minted a Run, wrote a receipt and queued a
   * job that could only fail once the GPU door read the package id. The Director's
   * unattended turnaround button did that FOUR TIMES per character, and each dead
   * Run still had to be swept.
   *
   * Placed above the staging and the job creation deliberately: a refusal that
   * arrives after the Run exists is a failure, not a refusal, and it leaves the
   * producer a red row to clean up instead of a sentence to act on. The sibling
   * look lane already refuses here (`character-look-workflow-package-server.ts`).
   */
  const expectedPackage = characterManagedReferencePackage(definition);
  const hostRefusal = characterManagedReferenceHostRefusal(definition, expectedPackage);
  if (hostRefusal) {
    throw admissionError(definition, {
      code: "package-unavailable",
      status: 409,
      message: hostRefusal,
    });
  }
  if (dependencies.activeJob(definition.resourceType, input.characterId)) {
    throw admissionError(definition, {
      code: "active-run",
      status: 409,
      message: `A ${subject(definition)} Workflow Package Run is already active.`,
    });
  }

  const runId = dependencies.randomUuid();
  const authorities = [
    {
      role: definition.artifacts.input.role,
      ordinal: definition.artifacts.input.ordinal,
      mediaKind: definition.artifacts.input.mediaKind,
      cardinality: definition.artifacts.input.cardinality,
      slotId: "referenceImage",
      artifact: first.candidate.sourceArtifact,
    },
    ...((first.candidate.supportingArtifacts ?? []).map((artifact, index) => ({
      role: artifact.role,
      ordinal: definition.artifacts.supportingInputs?.[index]?.ordinal ?? 0,
      mediaKind:
        definition.artifacts.supportingInputs?.[index]?.mediaKind ?? "image",
      cardinality:
        definition.artifacts.supportingInputs?.[index]?.cardinality ?? "one",
      slotId: characterManagedReferenceSupportingSlotId(artifact.role),
      artifact,
    }))),
  ] as const;
  const plans = authorities.map((authority) => ({
    authority,
    extension: sourceExtension(definition, authority.artifact.ref.filename),
    plan: planWorkflowPackageRunInputLocator({
      runId,
      role: authority.role,
      ordinal: authority.ordinal,
      sha256: authority.artifact.artifactSha256,
      extension: sourceExtension(definition, authority.artifact.ref.filename),
    }),
  }));
  const payload = createCharacterManagedReferenceWorkflowPackagePayload(
    definition,
    {
      runId,
      candidate: first.candidate,
      acceptance: first.acceptance,
      referenceImageSelector: plans[0].plan.selector,
      rearViewImageSelector: plans.find(
        ({ authority }) => authority.slotId === "rearViewImage",
      )?.plan.selector,
      wardrobeImageSelector: plans.find(
        ({ authority }) => authority.slotId === "wardrobeImage",
      )?.plan.selector,
    },
  );

  let compilation: Awaited<ReturnType<typeof compileWorkflowPackage>>;
  try {
    const expectedPackage = characterManagedReferencePackage(definition);
    compilation = await dependencies.compile({
      artifactId: expectedPackage.packageId,
      expectedRevisionId: expectedPackage.packageRevision,
      bindings: payload.bindings,
    });
  } catch (error) {
    throw admissionError(definition, {
      code: "package-unavailable",
      status: 503,
      message: `The exact ${CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS[characterManagedReferenceEngine(definition)]} ${subject(definition)} package could not compile: ${
        error instanceof Error ? error.message : "unknown compiler error"
      }`,
      cause: error,
    });
  }

  const beforeStage = await exactAcceptedAuthority(
    definition,
    input,
    dependencies,
  );
  if (
    stableJsonSha256(beforeStage.candidate) !== stableJsonSha256(first.candidate)
    || stableJsonSha256(beforeStage.acceptance)
      !== stableJsonSha256(first.acceptance)
  ) {
    throw admissionError(definition, {
      code: "authorization-conflict",
      status: 409,
      message:
        `${subject(definition)} accepted evidence changed during package compilation.`,
    });
  }

  const prepared: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>[] = [];
  try {
    for (const { authority, extension: authorityExtension } of plans) {
      prepared.push(await dependencies.stageInput({
        runId,
        role: authority.role,
        ordinal: authority.ordinal,
        mediaKind: authority.mediaKind,
        sourcePath: dependencies.sourcePath(authority.artifact.ref),
        extension: authorityExtension,
        expectedSource: {
          sha256: authority.artifact.artifactSha256,
          byteLength: authority.artifact.byteLength,
        },
      }));
    }
  } catch (error) {
    await Promise.allSettled(prepared.map((member) =>
      dependencies.discardInput(member)));
    throw admissionError(definition, {
      code: "input-unavailable",
      status: 409,
      message:
        `The accepted ${characterManagedReferenceAllowedSourceLabel(definition)} Source and required supporting authorities could not be frozen into Run-owned input bytes.`,
      cause: error,
    });
  }

  try {
    const beforeCommit = await exactAcceptedAuthority(
      definition,
      input,
      dependencies,
    );
    if (
      stableJsonSha256(beforeCommit.candidate) !== stableJsonSha256(first.candidate)
      || stableJsonSha256(beforeCommit.acceptance)
        !== stableJsonSha256(first.acceptance)
    ) {
      throw admissionError(definition, {
        code: "authorization-conflict",
        status: 409,
        message:
          `${subject(definition)} accepted evidence changed while Run input was staged.`,
      });
    }
  } catch (error) {
    try {
      for (const member of prepared) await dependencies.discardInput(member);
    } catch (discardError) {
      throw admissionError(definition, {
        code: "admission-held",
        status: 503,
        message:
          `${subject(definition)} evidence drifted and its unregistered staged inputs could not be safely discarded.`,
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
      resourceType: definition.resourceType,
      resourceId: input.characterId,
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        const preparedInputArtifacts = prepared.map((member) => {
          const authority = authorities.find(
            (candidate) => candidate.role === member.role
              && candidate.ordinal === member.ordinal,
          );
          if (!authority) {
            throw new Error(
              `${subject(definition)} staged input has no declared authority binding.`,
            );
          }
          return {
            role: member.role,
            mediaKind: member.mediaKind,
            cardinality: authority.cardinality,
            slotId: authority.slotId,
            artifact: {
              sha256: member.sha256,
              byteLength: member.byteLength,
              locator: member.locator,
            },
          };
        });
        const receipt = dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
          ...(preparedInputArtifacts.length === 1
            ? { preparedInputArtifact: preparedInputArtifacts[0] }
            : { preparedInputArtifacts }),
        });
        if (prepared.length === 1) {
          const inputEvent = receipt.events.find(
            (event) => event.eventKey === "initial:input-artifact",
          );
          if (!inputEvent) {
            throw new Error(
              `${subject(definition)} receipt omitted its present input artifact event.`,
            );
          }
          dependencies.registerInput({
            prepared: prepared[0],
            receiptEventId: inputEvent.eventId,
          });
        } else {
          dependencies.registerInputBundle({
            prepared,
            receiptEvents: receipt.events,
          });
        }
      },
    });
  } catch (error) {
    let cleanupError: unknown;
    try {
      for (const member of prepared) await dependencies.discardInput(member);
    } catch (discardError) {
      cleanupError = discardError;
    }
    if (cleanupError) {
      throw admissionError(definition, {
        code: "admission-held",
        status: 503,
        message:
          `${subject(definition)} admission failed and its unregistered staged inputs could not be safely discarded.`,
        runId,
        cause: cleanupError,
      });
    }
    const message = error instanceof Error
      ? error.message
      : "unknown admission error";
    throw admissionError(definition, {
      code: message.includes("ACTIVE_JOB_EXISTS")
        ? "active-run"
        : "admission-held",
      status: message.includes("ACTIVE_JOB_EXISTS") ? 409 : 503,
      message: message.includes("ACTIVE_JOB_EXISTS")
        ? `A ${subject(definition)} Workflow Package Run is already active.`
        : `The ${subject(definition)} Run and its initial receipt could not be committed atomically.`,
      runId,
      cause: error,
    });
  }

  const identity = {
    id: job.id,
    resourceType: definition.resourceType,
    resourceId: input.characterId,
  };
  const activated = dependencies.activate(identity)
    ?? exactReplay(definition, dependencies.getJob(job.id), {
      id: job.id,
      characterId: input.characterId,
    });
  if (!activated) {
    const reason =
      `The ${subject(definition)} Run could not activate its initialized receipt and Run input.`;
    dependencies.failAdmission(identity, reason);
    try {
      dependencies.ensureWorker();
    } catch {
      /* Durable terminal evidence remains authoritative. */
    }
    throw admissionError(definition, {
      code: "admission-held",
      status: 503,
      message: reason,
      runId: job.id,
    });
  }

  try {
    dependencies.ensureWorker();
  } catch {
    /* Queued Run and initialized receipt are durable recovery cursors. */
  }
  return Object.freeze({
    runId: activated.id,
    status: activated.status,
    characterId: input.characterId,
    targetView: definition.targetView,
    candidateId: first.candidate.id,
    acceptanceId: first.acceptance.id,
    receiptPath: `/runs/${encodeURIComponent(activated.id)}`,
  });
}
