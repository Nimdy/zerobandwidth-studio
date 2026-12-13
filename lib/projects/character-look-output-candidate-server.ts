import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  CHARACTER_LOOK_OUTPUT_ROLE,
  assertCharacterLookWorkflowPackagePayload,
  characterLookWorkflowPackageSource,
} from "@/lib/projects/character-look-workflow-package-contract";
import { assertCurrentCharacterLookSource } from "@/lib/projects/character-look-source-server";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";
import type { WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";

export interface CharacterLookOutputCandidateDependencies {
  assertCurrentSource: typeof assertCurrentCharacterLookSource;
  readCheckpoint: typeof readWorkflowPackageRuntimeCheckpoint;
  identifyArtifact: typeof identifyLocalArtifact;
}

const DEFAULT_DEPENDENCIES: CharacterLookOutputCandidateDependencies = {
  assertCurrentSource: assertCurrentCharacterLookSource,
  readCheckpoint: readWorkflowPackageRuntimeCheckpoint,
  identifyArtifact: identifyLocalArtifact,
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

/** Worker claim boundary: mutable authority must still match the Run snapshot. */
export async function assertCurrentCharacterLookRunAuthority(
  payloadValue: unknown,
  dependencyOverrides: Partial<CharacterLookOutputCandidateDependencies> = {},
): Promise<void> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const payload = assertCharacterLookWorkflowPackagePayload(payloadValue);
  await dependencies.assertCurrentSource(characterLookWorkflowPackageSource(payload));
}

/**
 * Worker settlement validates the exact present output receipt and bytes but
 * intentionally does not mutate the Look. Human Use New is a later command.
 */
export async function settleCharacterLookOutputCandidate(input: {
  readonly payload: WorkflowPackageJobPayload;
  readonly runId: string;
  readonly output: ComfyRef;
  readonly assertLive?: () => void;
}, dependencyOverrides: Partial<CharacterLookOutputCandidateDependencies> = {}): Promise<{
  readonly outcome: "adopted" | "already-adopted";
}> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const payload = assertCharacterLookWorkflowPackagePayload(input.payload);
  input.assertLive?.();
  const checkpoint = dependencies.readCheckpoint({
    runId: input.runId,
    evidenceEpoch: payload.evidenceEpoch,
  });
  const outputs = checkpoint.outputs.filter(
    (binding) => binding.role === CHARACTER_LOOK_OUTPUT_ROLE && binding.ordinal === 0,
  );
  const binding = outputs.length === 1 ? outputs[0] : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  const ref = exactRef(identity?.locator);
  if (
    !binding
    || !identity
    || !ref
    || stableJsonSha256(ref) !== stableJsonSha256(input.output)
  ) {
    throw new Error("Character Look output does not match its exact present receipt binding.");
  }
  const observed = await dependencies.identifyArtifact(input.output);
  input.assertLive?.();
  if (observed.sha256 !== identity.sha256 || observed.byteLength !== identity.byteLength) {
    throw new Error("Character Look output bytes changed after receipt evidence was recorded.");
  }
  return Object.freeze({ outcome: "adopted" as const });
}
