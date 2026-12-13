import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  SCENE_BUILDER_STYLE_PROOF_OUTPUT_ROLE,
  assertSceneBuilderStyleProofPayload,
  sceneBuilderStyleProofSource,
} from "@/lib/projects/scene-builder-style-proof-contract";
import { assertCurrentSceneBuilderStyleProofSource } from "@/lib/projects/scene-builder-style-proof-source-server";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";
import type { WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";

function exactRef(value: unknown): ComfyRef | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Partial<ComfyRef>;
  const ref = {
    filename: candidate.filename ?? "",
    subfolder: candidate.subfolder ?? "",
    type: candidate.type ?? "output",
  } as ComfyRef;
  return Object.keys(value).length === 3 && !badRef(ref) && ref.type === "output" ? ref : null;
}

export async function assertCurrentSceneBuilderStyleProofRunAuthority(payloadValue: unknown): Promise<void> {
  const payload = assertSceneBuilderStyleProofPayload(payloadValue);
  await assertCurrentSceneBuilderStyleProofSource(sceneBuilderStyleProofSource(payload));
}

/** Successful worker settlement proves an output Candidate only; Human Review adopts it later. */
export async function settleSceneBuilderStyleProofOutputCandidate(input: {
  payload: WorkflowPackageJobPayload;
  runId: string;
  output: ComfyRef;
  assertLive?: () => void;
}): Promise<{ outcome: "adopted" | "already-adopted" }> {
  const payload = assertSceneBuilderStyleProofPayload(input.payload);
  input.assertLive?.();
  const checkpoint = readWorkflowPackageRuntimeCheckpoint({
    runId: input.runId,
    evidenceEpoch: payload.evidenceEpoch,
  });
  const outputs = checkpoint.outputs.filter((binding) => binding.role === SCENE_BUILDER_STYLE_PROOF_OUTPUT_ROLE && binding.ordinal === 0);
  const binding = outputs.length === 1 ? outputs[0] : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  const ref = exactRef(identity?.locator);
  if (!binding || !identity || !ref || stableJsonSha256(ref) !== stableJsonSha256(input.output)) {
    throw new Error("Style Proof output does not match its exact present receipt binding.");
  }
  const observed = await identifyLocalArtifact(input.output);
  input.assertLive?.();
  if (observed.sha256 !== identity.sha256 || observed.byteLength !== identity.byteLength) {
    throw new Error("Style Proof output bytes changed after receipt evidence was recorded.");
  }
  return Object.freeze({ outcome: "adopted" as const });
}
