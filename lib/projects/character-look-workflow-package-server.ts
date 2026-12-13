import "server-only";

import { randomUUID } from "node:crypto";
import path from "node:path";

import { refToPath } from "@/lib/comfy/ffmpeg";
import { compileWorkflowPackage, type WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import {
  CHARACTER_LOOK_EVIDENCE_EPOCH,
  CHARACTER_LOOK_OUTPUT_ROLE,
  CHARACTER_LOOK_RESOURCE_TYPE,
  assertCharacterLookWorkflowPackagePayload,
  assertCharacterLookWorkflowPackageRunIdentity,
  CHARACTER_LOOK_KLEIN_CANVAS,
  CHARACTER_LOOK_KLEIN_RECIPE_ID,
  CHARACTER_LOOK_RECIPE_ID,
  characterLookEngineOn,
  characterLookPackage,
  characterLookPromptFor,
  type CharacterLookEngine,
  characterLookResourceId,
  characterLookWorkflowPackageSource,
  createCharacterLookWorkflowPackagePayload,
  type CharacterLookSourceSnapshot,
} from "@/lib/projects/character-look-workflow-package-contract";
import {
  assertCurrentCharacterLookSource,
  characterLookSourceStructureMatches,
  projectCharacterLookSourceSnapshot,
} from "@/lib/projects/character-look-source-server";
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
import { getCharacter } from "@/lib/projects/character-store";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import type { Character, CharacterLook, ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";
import {
  assertWorkflowPackageJobPayloadMatchesCompilationModelManifest,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  discardUnregisteredWorkflowPackageRunInput,
  registerWorkflowPackageRunInputBundleInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import { randomSeed } from "@/lib/utils";

export type CharacterLookWorkflowPackagePhase =
  | "idle"
  | "admitting"
  | "queued"
  | "rendering"
  | "finalizing"
  | "completed"
  | "adopted"
  | "discarded"
  | "failed"
  | "held";

export interface CharacterLookRunCandidateProjection {
  readonly runId: string;
  readonly href: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly outputReceiptEventId: string;
}

export interface CharacterLookRunDecisionProjection {
  readonly decision: "use-new" | "discard";
  readonly eventId: string;
  readonly actor: string;
  readonly note: string | null;
  readonly recordedAt: string;
}

export interface CharacterLookWorkflowPackageRunProjection {
  readonly id: string;
  readonly status: JobStatus;
  readonly promptId: string | null;
  readonly recipeId: string;
  readonly recipeVersion: string;
  readonly packageId: string;
  readonly revisionId: string;
  readonly bindings: readonly WorkflowPackageBinding[];
  readonly seed: number;
  readonly sourceSha256: string;
  readonly planSha256: string;
  readonly headshotSha256: string;
  readonly fullBodySha256: string;
  readonly currentImageSha256: string | null;
  readonly error: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly receiptPath: string;
}

export interface CharacterLookWorkflowPackageProjection {
  readonly phase: CharacterLookWorkflowPackagePhase;
  readonly character: Character;
  readonly look: CharacterLook;
  readonly run: CharacterLookWorkflowPackageRunProjection | null;
  readonly candidate: CharacterLookRunCandidateProjection | null;
  readonly decision: CharacterLookRunDecisionProjection | null;
  readonly sourceCurrent: boolean;
  readonly error: string | null;
  /**
   * What Generate would do on THIS machine, before anything is sent (2026-09-29): the lane, and the exact
   * words it binds for the plan as saved. The artist reads them before a Run exists; a Run's own words
   * are in `run.bindings`.
   */
  readonly lane: CharacterLookLaneProjection;
}

export interface CharacterLookLaneProjection {
  readonly engine: CharacterLookEngine;
  /** "FLUX.2 klein base (two references)" or "Qwen-Image-Edit 2511 (two references)". */
  readonly label: string;
  readonly recipeId: string;
  readonly words: string;
  /** Image 1 and image 2 as the lane binds them. */
  readonly pictures: readonly ["full body" | "headshot", "full body" | "headshot"];
  readonly canvas: { readonly width: number; readonly height: number } | null;
}

/** The words, or "" when the plan cannot be bound yet (empty, or refused by the contract); the admission says why. */
function laneWords(engine: CharacterLookEngine, plan: { name: string; description: string; config: CharacterLook["config"] }): string {
  if (!plan.description.trim()) return "";
  try {
    return characterLookPromptFor(engine, { name: plan.name, description: plan.description, config: plan.config ?? {} });
  } catch {
    return "";
  }
}

/** The lane this machine draws a look with, and the words it binds for one plan. Pure. */
export function characterLookLane(
  look: Pick<CharacterLook, "name" | "description" | "config">,
  hardwareProfileId: string | null | undefined,
): CharacterLookLaneProjection {
  const engine = characterLookEngineOn(hardwareProfileId);
  const plan = { name: look.name, description: look.description, config: look.config ?? {} };
  const klein = engine === "flux2-klein-base";
  return Object.freeze({
    engine,
    label: klein ? "FLUX.2 klein base (two references)" : "Qwen-Image-Edit 2511 (two references)",
    recipeId: klein ? CHARACTER_LOOK_KLEIN_RECIPE_ID : CHARACTER_LOOK_RECIPE_ID,
    words: laneWords(engine, plan),
    pictures: Object.freeze(klein ? ["full body", "headshot"] as const : ["headshot", "full body"] as const),
    canvas: klein ? CHARACTER_LOOK_KLEIN_CANVAS : null,
  });
}

export class CharacterLookWorkflowPackageAdmissionError extends Error {
  readonly code:
    | "not-found"
    | "active-run"
    | "source-conflict"
    | "package-unavailable"
    | "input-unavailable"
    | "admission-held";
  readonly status: number;
  readonly projection: CharacterLookWorkflowPackageProjection | null;
  readonly runId: string | null;

  constructor(input: {
    code: CharacterLookWorkflowPackageAdmissionError["code"];
    message: string;
    status: number;
    projection?: CharacterLookWorkflowPackageProjection | null;
    runId?: string | null;
    cause?: unknown;
  }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "CharacterLookWorkflowPackageAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.projection = input.projection ?? null;
    this.runId = input.runId ?? null;
  }
}

export interface CharacterLookWorkflowPackageDependencies {
  projectSource: typeof projectCharacterLookSourceSnapshot;
  assertCurrentSource: typeof assertCurrentCharacterLookSource;
  getCharacter: typeof getCharacter;
  activeJob: typeof activeWorkflowPackageJobForResource;
  latestJob: typeof latestWorkflowPackageJobForResource;
  getJob: typeof getJob;
  compile: typeof compileWorkflowPackage;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInput: typeof discardUnregisteredWorkflowPackageRunInput;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  registerInputBundle: typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  ensureWorker(): void;
  randomUuid(): string;
  randomSeed(): number;
  sourcePath: typeof refToPath;
  readCheckpoint: typeof readWorkflowPackageRuntimeCheckpoint;
  readReceipt: typeof readGenerationReceipt;
  /** The machine's hardware profile: it decides the look lane (Qwen where Qwen runs, klein on the Spark). */
  hardwareProfileId(): string | null;
}

const DEFAULT_DEPENDENCIES: CharacterLookWorkflowPackageDependencies = {
  projectSource: projectCharacterLookSourceSnapshot,
  assertCurrentSource: assertCurrentCharacterLookSource,
  getCharacter,
  activeJob: activeWorkflowPackageJobForResource,
  latestJob: latestWorkflowPackageJobForResource,
  getJob,
  compile: compileWorkflowPackage,
  stageInput: stageWorkflowPackageRunInput,
  discardInput: discardUnregisteredWorkflowPackageRunInput,
  createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  registerInputBundle: registerWorkflowPackageRunInputBundleInCurrentTransaction,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  ensureWorker: ensureGpuJobWorker,
  randomUuid: randomUUID,
  randomSeed,
  sourcePath: refToPath,
  readCheckpoint: readWorkflowPackageRuntimeCheckpoint,
  readReceipt: readGenerationReceipt,
  hardwareProfileId: () => currentRuntimePolicy().id,
};

function extension(filename: string): string {
  const value = path.extname(filename).slice(1).toLowerCase();
  if (!/^[a-z0-9]{1,12}$/.test(value)) {
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: "input-unavailable",
      status: 409,
      message: "A mandatory Character baseline has no supported file extension.",
    });
  }
  return value;
}

function exactRef(value: unknown): ComfyRef | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Partial<ComfyRef>;
  const ref = {
    filename: candidate.filename ?? "",
    subfolder: candidate.subfolder ?? "",
    type: candidate.type ?? "output",
  } as ComfyRef;
  return Object.keys(value).length === 3 && !badRef(ref) && ref.type === "output"
    ? ref
    : null;
}

function outputHref(input: {
  characterId: string;
  lookId: string;
  runId: string;
  sha256: string;
}): string {
  return [
    "/api/characters",
    encodeURIComponent(input.characterId),
    "looks",
    encodeURIComponent(input.lookId),
    "runs",
    encodeURIComponent(input.runId),
    "output",
    encodeURIComponent(input.sha256),
  ].join("/");
}

function projectedCandidate(
  payload: WorkflowPackageJobPayload,
  job: JobRecord,
  dependencies: CharacterLookWorkflowPackageDependencies,
): CharacterLookRunCandidateProjection | null {
  if (job.status !== "succeeded") return null;
  const source = characterLookWorkflowPackageSource(payload);
  const checkpoint = dependencies.readCheckpoint({
    runId: job.id,
    evidenceEpoch: payload.evidenceEpoch,
  });
  const outputs = checkpoint.outputs.filter(
    (binding) => binding.role === CHARACTER_LOOK_OUTPUT_ROLE && binding.ordinal === 0,
  );
  const binding = outputs.length === 1 ? outputs[0] : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  const ref = exactRef(identity?.locator);
  if (!binding || !identity || !ref) return null;
  return Object.freeze({
    runId: job.id,
    href: outputHref({
      characterId: source.characterId,
      lookId: source.lookId,
      runId: job.id,
      sha256: identity.sha256,
    }),
    sha256: identity.sha256,
    byteLength: identity.byteLength,
    outputReceiptEventId: binding.latestEvent.eventId,
  });
}

function projectedDecision(
  job: JobRecord,
  payload: WorkflowPackageJobPayload,
  candidate: CharacterLookRunCandidateProjection | null,
  dependencies: CharacterLookWorkflowPackageDependencies,
): CharacterLookRunDecisionProjection | null {
  if (!candidate) return null;
  const event = dependencies.readReceipt(job.id).links["human-verdict"].latestEvent;
  if (event?.state !== "present" || !event.payload || typeof event.payload !== "object") {
    return null;
  }
  const verdict = event.payload as Record<string, unknown>;
  if (
    (verdict.decision !== "use-new" && verdict.decision !== "discard")
    || verdict.artifactSha256 !== candidate.sha256
    || verdict.runId !== job.id
    || verdict.sourceSha256 !== payload.resource.sourceSha256
    || verdict.outputReceiptEventId !== candidate.outputReceiptEventId
    || typeof verdict.actor !== "string"
  ) return null;
  return Object.freeze({
    decision: verdict.decision,
    eventId: event.eventId,
    actor: verdict.actor,
    note: typeof verdict.note === "string" ? verdict.note : null,
    recordedAt: event.recordedAt,
  });
}

function runProjection(job: JobRecord): {
  readonly run: CharacterLookWorkflowPackageRunProjection | null;
  readonly payload: WorkflowPackageJobPayload | null;
  readonly error: string | null;
} {
  try {
    const payload = assertCharacterLookWorkflowPackagePayload(job.payload);
    assertCharacterLookWorkflowPackageRunIdentity(payload, {
      id: job.id,
      projectId: job.projectId,
      shotId: job.shotId,
      stage: job.stage,
      resourceType: job.resourceType ?? "",
      resourceId: job.resourceId ?? "",
    });
    const source = characterLookWorkflowPackageSource(payload);
    const bindings = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
    return {
      payload,
      error: null,
      run: Object.freeze({
        id: job.id,
        status: job.status,
        promptId: job.promptId,
        recipeId: payload.recipe.id,
        recipeVersion: payload.recipe.version,
        packageId: payload.package.artifactId,
        revisionId: payload.package.expectedRevisionId,
        bindings: payload.bindings.map((binding) => ({ ...binding })),
        seed: bindings.get("seed") as number,
        sourceSha256: payload.resource.sourceSha256,
        planSha256: payload.intent.planSha256 as string,
        headshotSha256: source.headshot.sha256,
        fullBodySha256: source.fullBody.sha256,
        currentImageSha256: source.currentImage?.sha256 ?? null,
        error: job.lastError,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        receiptPath: `/runs/${encodeURIComponent(job.id)}`,
      }),
    };
  } catch (error) {
    return {
      run: null,
      payload: null,
      error: error instanceof Error
        ? error.message
        : "Character Look Run evidence is invalid.",
    };
  }
}

function phaseFor(input: {
  job: JobRecord | null;
  candidate: CharacterLookRunCandidateProjection | null;
  decision: CharacterLookRunDecisionProjection | null;
  look: CharacterLook;
  payloadError: string | null;
}): { phase: CharacterLookWorkflowPackagePhase; error: string | null } {
  if (input.payloadError) return { phase: "held", error: input.payloadError };
  if (!input.job) return { phase: "idle", error: null };
  if (input.job.status === "admitting") return { phase: "admitting", error: null };
  if (input.job.status === "queued") return { phase: "queued", error: null };
  if (input.job.status === "claimed" || input.job.status === "running") {
    return { phase: "rendering", error: null };
  }
  if (input.job.status === "failed" || input.job.status === "stopped") {
    return {
      phase: "failed",
      error: input.job.lastError ?? "Character Look generation failed.",
    };
  }
  if (!input.candidate) {
    return {
      phase: "finalizing",
      error: "The Run succeeded, but its receipt-bound output is still finalizing.",
    };
  }
  if (input.decision?.decision === "discard") {
    return { phase: "discarded", error: null };
  }
  if (
    input.decision?.decision === "use-new"
    && input.look.imageProvenance?.runId === input.job.id
    && input.look.imageProvenance.artifactSha256 === input.candidate.sha256
  ) {
    return { phase: "adopted", error: null };
  }
  if (input.decision?.decision === "use-new") {
    return {
      phase: "held",
      error: "Use New was approved, but the Look image adoption still needs to be retried.",
    };
  }
  return { phase: "completed", error: null };
}

/** Pure library + durable Run projection. It never starts or advances work. */
export async function projectCharacterLookWorkflowPackage(
  characterId: string,
  lookId: string,
  dependencyOverrides: Partial<CharacterLookWorkflowPackageDependencies> = {},
): Promise<CharacterLookWorkflowPackageProjection | null> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const character = await dependencies.getCharacter(characterId);
  const look = character?.looks?.find((candidate) => candidate.id === lookId);
  if (!character || !look) return null;
  const resourceId = characterLookResourceId(characterId, lookId);
  const active = dependencies.activeJob(CHARACTER_LOOK_RESOURCE_TYPE, resourceId);
  const job = active ?? dependencies.latestJob(CHARACTER_LOOK_RESOURCE_TYPE, resourceId);
  const projected = job ? runProjection(job) : { run: null, payload: null, error: null };
  let candidate: CharacterLookRunCandidateProjection | null = null;
  let decision: CharacterLookRunDecisionProjection | null = null;
  let projectionError = projected.error;
  if (job && projected.payload) {
    try {
      candidate = projectedCandidate(projected.payload, job, dependencies);
      decision = projectedDecision(job, projected.payload, candidate, dependencies);
    } catch (error) {
      projectionError = error instanceof Error
        ? error.message
        : "Character Look output evidence could not be projected.";
    }
  }
  const source = projected.payload
    ? characterLookWorkflowPackageSource(projected.payload)
    : null;
  const state = phaseFor({
    job,
    candidate,
    decision,
    look,
    payloadError: projectionError,
  });
  return Object.freeze({
    phase: state.phase,
    character,
    look,
    run: projected.run,
    candidate,
    decision,
    sourceCurrent: source ? characterLookSourceStructureMatches(character, source) : true,
    error: state.error,
    lane: characterLookLane(look, dependencies.hardwareProfileId()),
  });
}

async function projectionOrNull(
  characterId: string,
  lookId: string,
  dependencies: CharacterLookWorkflowPackageDependencies,
): Promise<CharacterLookWorkflowPackageProjection | null> {
  return projectCharacterLookWorkflowPackage(characterId, lookId, dependencies);
}

/** One Easy-mode command admits a new receipted option with a fresh recorded seed. */
export async function admitCharacterLookWorkflowPackage(
  input: { readonly characterId: string; readonly lookId: string },
  dependencyOverrides: Partial<CharacterLookWorkflowPackageDependencies> = {},
): Promise<CharacterLookWorkflowPackageProjection> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  let source: CharacterLookSourceSnapshot;
  try {
    source = await dependencies.projectSource(input.characterId, input.lookId);
  } catch (error) {
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: error instanceof Error && /not found/i.test(error.message)
        ? "not-found"
        : "source-conflict",
      status: error instanceof Error && /not found/i.test(error.message) ? 404 : 409,
      message: error instanceof Error ? error.message : "Character Look source is unavailable.",
      cause: error,
    });
  }
  const resourceId = characterLookResourceId(input.characterId, input.lookId);
  if (dependencies.activeJob(CHARACTER_LOOK_RESOURCE_TYPE, resourceId)) {
    const activeProjection = await projectionOrNull(
      input.characterId,
      input.lookId,
      dependencies,
    );
    if (activeProjection) return activeProjection;
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: "admission-held",
      status: 503,
      message: "A Character Look Run is active, but its durable projection is unavailable.",
    });
  }

  const runId = dependencies.randomUuid();
  const hardwareProfileId = dependencies.hardwareProfileId();
  const engine = characterLookEngineOn(hardwareProfileId);
  /*
   * Qwen: the Headshot as its reference and the Full Body as its wardrobe image, exactly as before.
   * klein (the Spark): the Full Body is image 1, the picture re-dressed; the Headshot image 2, the face.
   */
  const inputPlans = (engine === "flux2-klein-base"
    ? [
      { slotId: "referenceImage", role: "source-image", artifact: source.fullBody },
      { slotId: "secondReferenceImage", role: "second-source-image", artifact: source.headshot },
    ]
    : [
      {
        slotId: "referenceImage",
        role: "source-image",
        artifact: source.headshot,
      },
      {
        slotId: "wardrobeImage",
        role: "wardrobe-image",
        artifact: source.fullBody,
      },
    ]).map((entry) => ({
    ...entry,
    ordinal: 0,
    mediaKind: "image",
    extension: extension(entry.artifact.ref.filename),
    plan: planWorkflowPackageRunInputLocator({
      runId,
      role: entry.role,
      ordinal: 0,
      sha256: entry.artifact.sha256,
      extension: extension(entry.artifact.ref.filename),
    }),
  }));
  const payload = createCharacterLookWorkflowPackagePayload({
    runId,
    source,
    seed: dependencies.randomSeed(),
    referenceImageSelector: inputPlans[0].plan.selector,
    wardrobeImageSelector: inputPlans[1].plan.selector,
    ...(engine === "flux2-klein-base" ? { engine } : {}),
  });

  /*
   * THIS LANE IS QWEN-ONLY, AND QWEN NO LONGER RUNS ON THE DGX SPARK.
   *
   * Every Qwen package was scoped to the 5090 on 2026-09-23 (the owner: "remove
   * all qwen from dgx pipelines"). Unlike the still and sketch lanes, a
   * character look has NO klein path — this file names one package and there is
   * no alternative behind it. So on the Spark the lane is unavailable, and it
   * says so by name rather than failing somewhere inside the compile with a
   * model-manifest error that reads like a broken install.
   *
   * `flux2-klein-base-4b-edit-two-reference` takes the same two images a look
   * needs (the reference and the wardrobe) and would be the obvious way to
   * bring this lane back to the Spark. That is a new lane needing its own
   * qualification, not a substitution to be made quietly here.
   */
  const hostRefusal = characterLookHostRefusal(hardwareProfileId);
  if (hostRefusal) {
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: "package-unavailable",
      status: 409,
      message: hostRefusal,
      projection: null,
      runId: null,
    });
  }

  let compilation: Awaited<ReturnType<typeof compileWorkflowPackage>>;
  try {
    compilation = await dependencies.compile({
      ...characterLookPackage(engine),
      bindings: payload.bindings,
    });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: "package-unavailable",
      status: 503,
      message: `The pinned Character Look package could not compile: ${
        error instanceof Error ? error.message : "unknown compiler error"
      }`,
      cause: error,
    });
  }

  await dependencies.assertCurrentSource(source);
  const prepared: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>[] = [];
  try {
    for (const entry of inputPlans) {
      prepared.push(await dependencies.stageInput({
        runId,
        role: entry.role,
        ordinal: entry.ordinal,
        mediaKind: entry.mediaKind,
        sourcePath: dependencies.sourcePath(entry.artifact.ref),
        extension: entry.extension,
        expectedSource: {
          sha256: entry.artifact.sha256,
          byteLength: entry.artifact.byteLength,
        },
      }));
    }
  } catch (error) {
    await Promise.allSettled(prepared.map((entry) => dependencies.discardInput(entry)));
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: "input-unavailable",
      status: 409,
      runId,
      message: "The exact Headshot and Full Body bytes could not be frozen into Run-owned input.",
      cause: error,
    });
  }

  try {
    await dependencies.assertCurrentSource(source);
  } catch (error) {
    await Promise.allSettled(prepared.map((entry) => dependencies.discardInput(entry)));
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: "source-conflict",
      status: 409,
      runId,
      message: "Character Look authority changed while Run inputs were staged.",
      cause: error,
    });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      id: runId,
      resourceType: CHARACTER_LOOK_RESOURCE_TYPE,
      resourceId,
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        const receipt = dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
          preparedInputArtifacts: prepared.map((entry, index) => ({
            role: inputPlans[index].role,
            mediaKind: "image",
            cardinality: "one" as const,
            slotId: inputPlans[index].slotId,
            artifact: {
              sha256: entry.sha256,
              byteLength: entry.byteLength,
              locator: entry.locator,
            },
          })),
        });
        dependencies.registerInputBundle({
          prepared,
          receiptEvents: receipt.events,
        });
      },
    });
  } catch (error) {
    await Promise.allSettled(prepared.map((entry) => dependencies.discardInput(entry)));
    const message = error instanceof Error ? error.message : "unknown admission error";
    if (message.includes("ACTIVE_JOB_EXISTS")) {
      const activeProjection = await projectionOrNull(
        input.characterId,
        input.lookId,
        dependencies,
      );
      if (activeProjection) return activeProjection;
    }
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: message.includes("ACTIVE_JOB_EXISTS") ? "active-run" : "admission-held",
      status: message.includes("ACTIVE_JOB_EXISTS") ? 409 : 503,
      runId,
      message: message.includes("ACTIVE_JOB_EXISTS")
        ? "A Character Look Run is already active."
        : "The Character Look Run and initial receipt could not be committed atomically.",
      cause: error,
    });
  }

  const identity = {
    id: job.id,
    resourceType: CHARACTER_LOOK_RESOURCE_TYPE,
    resourceId,
  };
  const activated = dependencies.activate(identity)
    ?? dependencies.getJob(job.id);
  if (
    !activated
    || activated.resourceType !== identity.resourceType
    || activated.resourceId !== identity.resourceId
    || !["queued", "claimed", "running"].includes(activated.status)
  ) {
    const reason = "The Character Look Run could not activate its initialized receipt.";
    dependencies.failAdmission(identity, reason);
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: "admission-held",
      status: 503,
      runId: job.id,
      message: reason,
    });
  }
  try {
    dependencies.ensureWorker();
  } catch {
    // The durable queued Run remains the recovery cursor.
  }
  const projection = await projectionOrNull(input.characterId, input.lookId, dependencies);
  if (!projection) {
    throw new CharacterLookWorkflowPackageAdmissionError({
      code: "admission-held",
      status: 503,
      runId: job.id,
      message: "The queued Character Look Run exists, but its projection is unavailable.",
    });
  }
  return projection;
}

/**
 * WHY THIS MACHINE CANNOT DRAW A LOOK, or null when it can (2026-09-28). One
 * sentence for the admission above and for the studio, which reads it from
 * the Canvas page and shows it in place of the Generate button, so a look's
 * Generate is never a button that opens a workbench only to be refused. Since
 * 2026-09-29 the DGX Spark draws looks with klein (characterLookEngineOn), so
 * it answers null there; a machine that runs neither lane is refused by name.
 */
export function characterLookHostRefusal(
  hardwareProfileId: string | null | undefined = currentRuntimePolicy().id,
): string | null {
  return workflowPackagesHostRefusal(
    "Character wardrobe looks",
    [characterLookPackage(characterLookEngineOn(hardwareProfileId)).artifactId],
    hardwareProfileId,
  );
}
