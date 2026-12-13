import "server-only";

import path from "node:path";

import {
  CHARACTER_LOOK_EVIDENCE_EPOCH,
  CHARACTER_LOOK_OUTPUT_ROLE,
  CHARACTER_LOOK_RESOURCE_TYPE,
  assertCharacterLookWorkflowPackagePayload,
  assertCharacterLookWorkflowPackageRunIdentity,
  characterLookResourceId,
  characterLookWorkflowPackageSource,
} from "@/lib/projects/character-look-workflow-package-contract";
import { assertCurrentCharacterLookSource } from "@/lib/projects/character-look-source-server";
import {
  projectCharacterLookWorkflowPackage,
  type CharacterLookWorkflowPackageProjection,
} from "@/lib/projects/character-look-workflow-package-server";
import { getJob, type JobRecord } from "@/lib/projects/gpu-job-store";
import {
  commitReviewedCharacterLookImage,
  CharacterReferenceMutationError,
} from "@/lib/projects/character-store";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import type { CharacterLookImageProvenance, ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION } from "@/lib/receipts/types";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";

export type CharacterLookDecision = "use-new" | "discard";

export interface CharacterLookDecisionResult {
  readonly decision: CharacterLookDecision;
  readonly inserted: boolean;
  readonly eventId: string;
  readonly projection: CharacterLookWorkflowPackageProjection;
}

export interface CharacterLookOutputMedia {
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly sha256: string;
  readonly contentType: string;
}

export class CharacterLookDecisionError extends Error {
  readonly code:
    | "not-found"
    | "run-not-ready"
    | "evidence-invalid"
    | "source-conflict"
    | "decision-conflict"
    | "artifact-drift";
  readonly status: 404 | 409;

  constructor(input: {
    code: CharacterLookDecisionError["code"];
    message: string;
    status?: 404 | 409;
    cause?: unknown;
  }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "CharacterLookDecisionError";
    this.code = input.code;
    this.status = input.status ?? (input.code === "not-found" ? 404 : 409);
  }
}

export interface CharacterLookDecisionDependencies {
  getJob: typeof getJob;
  readCheckpoint: typeof readWorkflowPackageRuntimeCheckpoint;
  readReceipt: typeof readGenerationReceipt;
  appendEvidence: typeof appendGenerationReceiptEvidence;
  identifyArtifact: typeof identifyLocalArtifact;
  readArtifact: typeof readExactLocalArtifactBytes;
  assertCurrentSource: typeof assertCurrentCharacterLookSource;
  commitLook: typeof commitReviewedCharacterLookImage;
  project: typeof projectCharacterLookWorkflowPackage;
}

const DEFAULT_DEPENDENCIES: CharacterLookDecisionDependencies = {
  getJob,
  readCheckpoint: readWorkflowPackageRuntimeCheckpoint,
  readReceipt: readGenerationReceipt,
  appendEvidence: appendGenerationReceiptEvidence,
  identifyArtifact: identifyLocalArtifact,
  readArtifact: readExactLocalArtifactBytes,
  assertCurrentSource: assertCurrentCharacterLookSource,
  commitLook: commitReviewedCharacterLookImage,
  project: projectCharacterLookWorkflowPackage,
};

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

interface ExactCharacterLookRun {
  readonly job: JobRecord;
  readonly source: ReturnType<typeof characterLookWorkflowPackageSource>;
  readonly output: {
    readonly ref: ComfyRef;
    readonly sha256: string;
    readonly byteLength: number;
    readonly receiptEventId: string;
  };
}

function exactRun(
  characterId: string,
  lookId: string,
  runId: string,
  dependencies: CharacterLookDecisionDependencies,
): ExactCharacterLookRun {
  const job = dependencies.getJob(runId);
  if (
    !job
    || job.kind !== "workflow-package"
    || job.status !== "succeeded"
    || job.resourceType !== CHARACTER_LOOK_RESOURCE_TYPE
    || job.resourceId !== characterLookResourceId(characterId, lookId)
  ) {
    throw new CharacterLookDecisionError({
      code: job ? "run-not-ready" : "not-found",
      message: job
        ? "The Character Look Run is not complete and receipt-bound."
        : "Character Look Run not found.",
    });
  }
  let payload;
  try {
    payload = assertCharacterLookWorkflowPackagePayload(job.payload);
    assertCharacterLookWorkflowPackageRunIdentity(payload, {
      id: job.id,
      projectId: job.projectId,
      shotId: job.shotId,
      stage: job.stage,
      resourceType: job.resourceType ?? "",
      resourceId: job.resourceId ?? "",
    });
  } catch (error) {
    throw new CharacterLookDecisionError({
      code: "evidence-invalid",
      message: "The Character Look Run payload is invalid.",
      cause: error,
    });
  }
  const source = characterLookWorkflowPackageSource(payload);
  if (source.characterId !== characterId || source.lookId !== lookId) {
    throw new CharacterLookDecisionError({
      code: "not-found",
      message: "Character Look Run not found.",
    });
  }
  let checkpoint;
  try {
    checkpoint = dependencies.readCheckpoint({
      runId,
      evidenceEpoch: payload.evidenceEpoch,
    });
  } catch (error) {
    throw new CharacterLookDecisionError({
      code: "evidence-invalid",
      message: "The Character Look output receipt is invalid.",
      cause: error,
    });
  }
  const outputs = checkpoint.outputs.filter(
    (binding) => binding.role === CHARACTER_LOOK_OUTPUT_ROLE && binding.ordinal === 0,
  );
  const binding = outputs.length === 1 ? outputs[0] : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  const ref = exactRef(identity?.locator);
  if (!binding || !identity || !ref) {
    throw new CharacterLookDecisionError({
      code: "evidence-invalid",
      message: "The Character Look Run has no exact present output receipt.",
    });
  }
  return Object.freeze({
    job,
    source,
    output: Object.freeze({
      ref,
      sha256: identity.sha256,
      byteLength: identity.byteLength,
      receiptEventId: binding.latestEvent.eventId,
    }),
  });
}

function existingDecision(
  run: ExactCharacterLookRun,
  dependencies: CharacterLookDecisionDependencies,
): CharacterLookDecision | null {
  const event = dependencies.readReceipt(run.job.id).links["human-verdict"].latestEvent;
  if (event?.state !== "present") return null;
  const payload = event.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new CharacterLookDecisionError({
      code: "evidence-invalid",
      message: "The Character Look Human Verdict is malformed.",
    });
  }
  const decision = (payload as Record<string, unknown>).decision;
  if (
    (decision !== "use-new" && decision !== "discard")
    || (payload as Record<string, unknown>).artifactSha256 !== run.output.sha256
    || (payload as Record<string, unknown>).outputReceiptEventId
      !== run.output.receiptEventId
  ) {
    throw new CharacterLookDecisionError({
      code: "evidence-invalid",
      message: "The Character Look Human Verdict does not match this output.",
    });
  }
  return decision;
}

async function verifiedOutput(
  run: ExactCharacterLookRun,
  dependencies: CharacterLookDecisionDependencies,
): Promise<void> {
  let observed;
  try {
    observed = await dependencies.identifyArtifact(run.output.ref);
  } catch (error) {
    throw new CharacterLookDecisionError({
      code: "artifact-drift",
      message: "The Character Look output bytes are unavailable.",
      cause: error,
    });
  }
  if (
    observed.sha256 !== run.output.sha256
    || observed.byteLength !== run.output.byteLength
  ) {
    throw new CharacterLookDecisionError({
      code: "artifact-drift",
      message: "The Character Look output bytes no longer match their receipt.",
    });
  }
}

/** Explicit Easy-mode Human Verdict and optional final Look-image adoption. */
export async function decideCharacterLookRun(input: {
  readonly characterId: string;
  readonly lookId: string;
  readonly runId: string;
  readonly decision: CharacterLookDecision;
  readonly actor: string;
  readonly note?: string | null;
}, dependencyOverrides: Partial<CharacterLookDecisionDependencies> = {}): Promise<CharacterLookDecisionResult> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  if (
    (input.decision !== "use-new" && input.decision !== "discard")
    || typeof input.actor !== "string"
    || input.actor.trim().length === 0
    || input.actor.length > 200
    || (input.note !== undefined
      && input.note !== null
      && (typeof input.note !== "string" || input.note.length > 2_000))
  ) {
    throw new CharacterLookDecisionError({
      code: "evidence-invalid",
      message: "Character Look decision is malformed.",
    });
  }
  const run = exactRun(
    input.characterId,
    input.lookId,
    input.runId,
    dependencies,
  );
  await verifiedOutput(run, dependencies);
  const prior = existingDecision(run, dependencies);
  if (prior && prior !== input.decision) {
    throw new CharacterLookDecisionError({
      code: "decision-conflict",
      message: `This Character Look output was already marked ${prior === "discard" ? "Discard" : "Use New"}.`,
    });
  }
  let currentSource = run.source;
  if (input.decision === "use-new") {
    try {
      currentSource = await dependencies.assertCurrentSource(run.source);
    } catch (error) {
      throw new CharacterLookDecisionError({
        code: "source-conflict",
        message:
          "The Look Plan, mandatory baselines, or current Look image changed. Generate a new option from the current state.",
        cause: error,
      });
    }
  }

  const appended = dependencies.appendEvidence({
    runId: run.job.id,
    evidenceEpoch: CHARACTER_LOOK_EVIDENCE_EPOCH,
    eventKey: `human-verdict:character-look-v1:${run.job.id}`,
    link: "human-verdict",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactSha256: run.output.sha256,
      verdict: input.decision === "use-new" ? "pass" : "fail",
      actor: input.actor.trim(),
      note: input.note?.trim() || null,
      decision: input.decision,
      characterId: input.characterId,
      lookId: input.lookId,
      runId: input.runId,
      sourceSha256: run.job.payload.resource
        ? assertCharacterLookWorkflowPackagePayload(run.job.payload).resource.sourceSha256
        : "",
      outputReceiptEventId: run.output.receiptEventId,
      authority: {
        automatedVerdictAllowed: false,
        characterMutationWritten: false,
      },
    },
  });

  if (input.decision === "use-new") {
    const payload = assertCharacterLookWorkflowPackagePayload(run.job.payload);
    const provenance: CharacterLookImageProvenance = {
      version: 1,
      kind: "reviewed-character-look-adoption",
      runId: input.runId,
      sourceSha256: payload.resource.sourceSha256,
      outputReceiptEventId: run.output.receiptEventId,
      artifactSha256: run.output.sha256,
      byteLength: run.output.byteLength,
      humanVerdictEventId: appended.event.eventId,
      adopterId: input.actor.trim(),
      adoptedAt: appended.event.recordedAt,
    };
    try {
      const committed = await dependencies.commitLook(input.characterId, {
        lookId: input.lookId,
        expected: {
          name: currentSource.plan.name,
          description: currentSource.plan.description,
          config: currentSource.plan.config,
          image: currentSource.currentImage?.ref ?? null,
          headshot: currentSource.headshot.ref,
          fullBody: currentSource.fullBody.ref,
        },
        output: run.output.ref,
        provenance,
      });
      if (!committed) {
        throw new CharacterLookDecisionError({
          code: "not-found",
          message: "Character not found.",
        });
      }
    } catch (error) {
      if (error instanceof CharacterLookDecisionError) throw error;
      throw new CharacterLookDecisionError({
        code: error instanceof CharacterReferenceMutationError
          ? "source-conflict"
          : "evidence-invalid",
        message: error instanceof Error
          ? error.message
          : "The reviewed Character Look output could not be adopted.",
        cause: error,
      });
    }
  }

  const projection = await dependencies.project(input.characterId, input.lookId);
  if (!projection) {
    throw new CharacterLookDecisionError({
      code: "not-found",
      message: "Character Look not found after decision.",
    });
  }
  return Object.freeze({
    decision: input.decision,
    inserted: appended.inserted,
    eventId: appended.event.eventId,
    projection,
  });
}

function contentType(filename: string): string {
  switch (path.extname(filename).toLowerCase()) {
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".webp": return "image/webp";
    default: return "application/octet-stream";
  }
}

/** Resolve and re-hash only the exact content-addressed Run output. */
export async function readCharacterLookRunOutputMedia(input: {
  readonly characterId: string;
  readonly lookId: string;
  readonly runId: string;
  readonly sha256: string;
}, dependencyOverrides: Partial<CharacterLookDecisionDependencies> = {}): Promise<CharacterLookOutputMedia> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const run = exactRun(input.characterId, input.lookId, input.runId, dependencies);
  if (input.sha256 !== run.output.sha256) {
    throw new CharacterLookDecisionError({
      code: "not-found",
      message: "Character Look output not found.",
    });
  }
  try {
    const observed = await dependencies.readArtifact(run.output.ref, {
      sha256: run.output.sha256,
      byteLength: run.output.byteLength,
    });
    return Object.freeze({
      bytes: observed.bytes,
      byteLength: observed.byteLength,
      sha256: observed.sha256,
      contentType: contentType(run.output.ref.filename),
    });
  } catch (error) {
    throw new CharacterLookDecisionError({
      code: "artifact-drift",
      message: "Character Look output bytes no longer match their receipt.",
      cause: error,
    });
  }
}
