import "server-only";

import path from "node:path";
import {
  SCENE_BUILDER_STYLE_PROOF_EVIDENCE_EPOCH,
  SCENE_BUILDER_STYLE_PROOF_OUTPUT_ROLE,
  SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE,
  assertSceneBuilderStyleProofPayload,
  assertSceneBuilderStyleProofRunIdentity,
  sceneBuilderStyleProofResourceId,
  sceneBuilderStyleProofSource,
} from "@/lib/projects/scene-builder-style-proof-contract";
import { assertCurrentSceneBuilderStyleProofSource } from "@/lib/projects/scene-builder-style-proof-source-server";
import { projectSceneBuilderStyleProofSet } from "@/lib/projects/scene-builder-style-proof-server";
import type { SceneBuilderStyleProofSetProjection } from "@/lib/projects/scene-builder-style-proof-types";
import { getJob, type JobRecord } from "@/lib/projects/gpu-job-store";
import { adoptSceneBuilderStyleProof } from "@/lib/projects/store";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";
import { refusalText } from "@/lib/server/refusal-text";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION } from "@/lib/receipts/types";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";

export type SceneBuilderStyleProofDecision = "use-new" | "discard";

export class SceneBuilderStyleProofDecisionError extends Error {
  readonly code: "not-found" | "run-not-ready" | "evidence-invalid" | "source-conflict" | "decision-conflict" | "artifact-drift";
  readonly status: 404 | 409;
  constructor(input: { code: SceneBuilderStyleProofDecisionError["code"]; message: string; status?: 404 | 409; cause?: unknown }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "SceneBuilderStyleProofDecisionError";
    this.code = input.code;
    this.status = input.status ?? (input.code === "not-found" ? 404 : 409);
  }
}

function exactRef(value: unknown): ComfyRef | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Partial<ComfyRef>;
  const ref = { filename: candidate.filename ?? "", subfolder: candidate.subfolder ?? "", type: candidate.type ?? "output" } as ComfyRef;
  return Object.keys(value).length === 3 && !badRef(ref) && ref.type === "output" ? ref : null;
}

interface ExactRun {
  job: JobRecord;
  source: ReturnType<typeof sceneBuilderStyleProofSource>;
  output: { ref: ComfyRef; sha256: string; byteLength: number; receiptEventId: string };
}

function exactRun(projectId: string, sessionId: string, runId: string): ExactRun {
  const job = getJob(runId);
  if (
    !job || job.kind !== "workflow-package" || job.status !== "succeeded"
    || job.resourceType !== SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE
  ) throw new SceneBuilderStyleProofDecisionError({ code: job ? "run-not-ready" : "not-found", message: job ? "The Style Proof Run is not complete and receipt-bound." : "Style Proof Run not found." });
  let payload;
  try {
    payload = assertSceneBuilderStyleProofPayload(job.payload);
    assertSceneBuilderStyleProofRunIdentity(payload, {
      id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage,
      resourceType: job.resourceType ?? "", resourceId: job.resourceId ?? "",
    });
  } catch (error) {
    throw new SceneBuilderStyleProofDecisionError({ code: "evidence-invalid", message: "The Style Proof Run payload is invalid.", cause: error });
  }
  const source = sceneBuilderStyleProofSource(payload);
  if (
    source.projectId !== projectId
    || source.sessionId !== sessionId
    || job.resourceId !== sceneBuilderStyleProofResourceId(projectId, sessionId, source.concept.sha256)
  ) throw new SceneBuilderStyleProofDecisionError({ code: "not-found", message: "Style Proof Run not found." });
  const checkpoint = readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: payload.evidenceEpoch });
  const outputs = checkpoint.outputs.filter((binding) => binding.role === SCENE_BUILDER_STYLE_PROOF_OUTPUT_ROLE && binding.ordinal === 0);
  const binding = outputs.length === 1 ? outputs[0] : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  const ref = exactRef(identity?.locator);
  if (!binding || !identity || !ref) throw new SceneBuilderStyleProofDecisionError({ code: "evidence-invalid", message: "The Style Proof Run has no exact present output receipt." });
  return { job, source, output: { ref, sha256: identity.sha256, byteLength: identity.byteLength, receiptEventId: binding.latestEvent.eventId } };
}

function existingDecision(run: ExactRun): SceneBuilderStyleProofDecision | null {
  const event = readGenerationReceipt(run.job.id).links["human-verdict"].latestEvent;
  if (event?.state !== "present") return null;
  const payload = event.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new SceneBuilderStyleProofDecisionError({ code: "evidence-invalid", message: "The Style Proof Human Verdict is malformed." });
  const value = payload as Record<string, unknown>;
  if (
    (value.decision !== "use-new" && value.decision !== "discard")
    || value.artifactSha256 !== run.output.sha256
    || value.outputReceiptEventId !== run.output.receiptEventId
  ) throw new SceneBuilderStyleProofDecisionError({ code: "evidence-invalid", message: "The Style Proof Human Verdict does not match its output." });
  return value.decision;
}

async function verifyOutput(run: ExactRun): Promise<void> {
  try {
    const observed = await identifyLocalArtifact(run.output.ref);
    if (observed.sha256 !== run.output.sha256 || observed.byteLength !== run.output.byteLength) throw new Error("identity mismatch");
  } catch (error) {
    throw new SceneBuilderStyleProofDecisionError({ code: "artifact-drift", message: "The Style Proof output bytes no longer match their receipt.", cause: error });
  }
}

export async function decideSceneBuilderStyleProof(input: {
  projectId: string;
  sessionId: string;
  runId: string;
  decision: SceneBuilderStyleProofDecision;
  actor: string;
  note?: string | null;
}): Promise<{ decision: SceneBuilderStyleProofDecision; inserted: boolean; eventId: string; project: Awaited<ReturnType<typeof adoptSceneBuilderStyleProof>>; projection: SceneBuilderStyleProofSetProjection }> {
  if (
    (input.decision !== "use-new" && input.decision !== "discard")
    || !input.actor.trim() || input.actor.length > 200
    || (input.note != null && (typeof input.note !== "string" || input.note.length > 2_000))
  ) throw new SceneBuilderStyleProofDecisionError({ code: "evidence-invalid", message: "Style Proof decision is malformed." });
  const run = exactRun(input.projectId, input.sessionId, input.runId);
  await verifyOutput(run);
  const prior = existingDecision(run);
  if (prior && prior !== input.decision) throw new SceneBuilderStyleProofDecisionError({ code: "decision-conflict", message: `This Style Proof was already marked ${prior === "discard" ? "Discard" : "Use Style"}.` });
  if (input.decision === "use-new") {
    try { await assertCurrentSceneBuilderStyleProofSource(run.source); }
    catch (error) { throw new SceneBuilderStyleProofDecisionError({ code: "source-conflict", message: "The Reference Pack analysis or style concept changed. Generate a new comparison from current state.", cause: error }); }
  }
  const payload = assertSceneBuilderStyleProofPayload(run.job.payload);
  const appended = appendGenerationReceiptEvidence({
    runId: run.job.id,
    evidenceEpoch: SCENE_BUILDER_STYLE_PROOF_EVIDENCE_EPOCH,
    eventKey: `human-verdict:project-style-proof-v1:${run.job.id}`,
    link: "human-verdict",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactSha256: run.output.sha256,
      verdict: input.decision === "use-new" ? "pass" : "fail",
      actor: input.actor.trim(),
      note: input.note?.trim() || null,
      decision: input.decision,
      projectId: input.projectId,
      sessionId: input.sessionId,
      runId: input.runId,
      sourceSha256: payload.resource.sourceSha256,
      outputReceiptEventId: run.output.receiptEventId,
      authority: { automatedVerdictAllowed: false, projectMutationWritten: false },
    },
  });
  let project = null;
  if (input.decision === "use-new") {
    try {
      project = await adoptSceneBuilderStyleProof({
        projectId: input.projectId,
        sessionId: input.sessionId,
        expectedSourceSetSha256: run.source.sourceSetSha256,
        expectedConceptSetSha256: run.source.conceptSetSha256,
        expectedConceptSha256: run.source.concept.sha256,
        proof: {
          runId: input.runId,
          ref: run.output.ref,
          artifactSha256: run.output.sha256,
          byteLength: run.output.byteLength,
          outputReceiptEventId: run.output.receiptEventId,
          humanVerdictEventId: appended.event.eventId,
          adoptedAt: appended.event.recordedAt,
        },
      });
      if (!project) throw new SceneBuilderStyleProofDecisionError({ code: "not-found", message: "Project not found." });
    } catch (error) {
      /* Kept as the source conflict it always answered: a typed refusal keeps its words, anything else is logged (P0 #18). */
      throw new SceneBuilderStyleProofDecisionError({ code: "source-conflict", message: refusalText(error, "Style Proof could not be adopted.", "Adopting a Style Proof failed"), cause: error });
    }
  }
  const projection = await projectSceneBuilderStyleProofSet(input.projectId, input.sessionId);
  if (!projection) throw new SceneBuilderStyleProofDecisionError({ code: "not-found", message: "Style Proof projection unavailable after decision." });
  return { decision: input.decision, inserted: appended.inserted, eventId: appended.event.eventId, project, projection };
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

export async function readSceneBuilderStyleProofOutput(input: {
  projectId: string;
  sessionId: string;
  runId: string;
  sha256: string;
}): Promise<{ bytes: Uint8Array; byteLength: number; sha256: string; contentType: string }> {
  const run = exactRun(input.projectId, input.sessionId, input.runId);
  if (input.sha256 !== run.output.sha256) throw new SceneBuilderStyleProofDecisionError({ code: "not-found", message: "Style Proof output not found." });
  try {
    const observed = await readExactLocalArtifactBytes(run.output.ref, { sha256: run.output.sha256, byteLength: run.output.byteLength });
    return { bytes: observed.bytes, byteLength: observed.byteLength, sha256: observed.sha256, contentType: contentType(run.output.ref.filename) };
  } catch (error) {
    throw new SceneBuilderStyleProofDecisionError({ code: "artifact-drift", message: "Style Proof output bytes no longer match their receipt.", cause: error });
  }
}
