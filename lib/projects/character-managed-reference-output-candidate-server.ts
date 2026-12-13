import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import type {
  CharacterManagedReferenceProjection,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  projectCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-server";
import {
  recordCharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-candidate-store";
import {
  createCharacterManagedReferenceOutputCandidate,
  type CharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  assertCharacterManagedReferenceWorkflowPackagePayload,
  characterManagedReferenceWorkflowPackageSource,
} from "@/lib/projects/character-managed-reference-workflow-package-contract";
import type { WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

export interface CharacterManagedReferenceOutputCandidateDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  projectCandidate(
    characterId: string,
  ): Promise<CharacterManagedReferenceProjection<TDefinition> | null>;
  readCheckpoint: typeof readWorkflowPackageRuntimeCheckpoint;
  identifyArtifact: typeof identifyLocalArtifact;
  recordCandidate(
    candidate: CharacterManagedReferenceOutputCandidate<TDefinition>,
  ): { readonly outcome: "recorded" | "already-recorded" };
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: a Run settles under the version
  // it was admitted with.
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new Error(
      "Managed Character reference output settlement requires a Recipe definition from the closed catalog.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function defaultDependencies<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): CharacterManagedReferenceOutputCandidateDependencies<TDefinition> {
  return {
    projectCandidate: (characterId) =>
      projectCharacterManagedReferenceCandidate(definition, characterId),
    readCheckpoint: readWorkflowPackageRuntimeCheckpoint,
    identifyArtifact: identifyLocalArtifact,
    recordCandidate: (candidate) =>
      recordCharacterManagedReferenceOutputCandidate(definition, candidate),
  };
}

function exactRef(value: unknown): ComfyRef | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const ref = value as Partial<ComfyRef>;
  if (
    Object.keys(ref).sort().join("\0")
      !== ["filename", "subfolder", "type"].sort().join("\0")
    || typeof ref.filename !== "string"
    || typeof ref.subfolder !== "string"
    || ref.type !== "output"
  ) return null;
  const result = {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: ref.type,
  };
  return badRef(result) ? null : result;
}

function sameRef(left: ComfyRef, right: ComfyRef): boolean {
  return left.filename === right.filename
    && left.subfolder === right.subfolder
    && left.type === right.type;
}

/** Re-observe exact accepted authority before the worker claims Qwen execution. */
export async function assertCurrentCharacterManagedReferenceRunAuthority<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  payloadValue: unknown,
  dependencyOverrides: Partial<
    CharacterManagedReferenceOutputCandidateDependencies<TDefinition>
  > = {},
): Promise<void> {
  exactDefinition(definition);
  const dependencies = {
    ...defaultDependencies(definition),
    ...dependencyOverrides,
  };
  const payload = assertCharacterManagedReferenceWorkflowPackagePayload(
    definition,
    payloadValue,
  );
  const source = characterManagedReferenceWorkflowPackageSource(
    definition,
    payload,
  );
  const projection = await dependencies.projectCandidate(
    source.candidate.characterId,
  );
  if (
    !projection
    || projection.targetView !== definition.targetView
    || projection.state !== "accepted"
    || projection.execution.operationalStatus !== "sovereign"
    || !projection.execution.available
    || !projection.candidate
    || !projection.acceptance
    || projection.candidate.id !== source.candidate.id
    || projection.candidate.candidateSha256 !== source.candidate.candidateSha256
    || projection.acceptance.id !== source.acceptance.id
    || projection.acceptance.acceptanceSha256
      !== source.acceptance.acceptanceSha256
    || stableJsonSha256(projection.candidate)
      !== stableJsonSha256(source.candidate)
    || stableJsonSha256(projection.acceptance)
      !== stableJsonSha256(source.acceptance)
  ) {
    throw new Error(
      `${subject(definition)} Run authority is stale, unaccepted, superseded, or not execution-sovereign.`,
    );
  }
}

/**
 * Settle receipt-bound bytes as one immutable output candidate only. Character
 * inventory, Source authority, and managed target bytes remain untouched.
 */
export async function settleCharacterManagedReferenceOutputCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: {
    readonly payload: WorkflowPackageJobPayload;
    readonly runId: string;
    readonly output: ComfyRef;
    readonly assertLive?: () => void;
  },
  dependencyOverrides: Partial<
    CharacterManagedReferenceOutputCandidateDependencies<TDefinition>
  > = {},
): Promise<{ readonly outcome: "adopted" | "already-adopted" }> {
  exactDefinition(definition);
  const dependencies = {
    ...defaultDependencies(definition),
    ...dependencyOverrides,
  };
  const payload = assertCharacterManagedReferenceWorkflowPackagePayload(
    definition,
    input.payload,
  );
  const source = characterManagedReferenceWorkflowPackageSource(
    definition,
    payload,
  );
  input.assertLive?.();
  const checkpoint = dependencies.readCheckpoint({
    runId: input.runId,
    evidenceEpoch: payload.evidenceEpoch,
  });
  const outputs = checkpoint.outputs.filter(
    (binding) => binding.role === definition.artifacts.output.role
      && binding.ordinal === definition.artifacts.output.ordinal,
  );
  const binding = outputs.length === 1 ? outputs[0] : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  const receiptRef = exactRef(identity?.locator);
  if (!binding || !identity || !receiptRef || !sameRef(receiptRef, input.output)) {
    throw new Error(
      `${subject(definition)} output candidate does not match the exact present output receipt binding.`,
    );
  }
  const artifact = await dependencies.identifyArtifact(input.output);
  input.assertLive?.();
  if (
    artifact.sha256 !== identity.sha256
    || artifact.byteLength !== identity.byteLength
  ) {
    throw new Error(
      `${subject(definition)} output bytes changed after receipt evidence was recorded.`,
    );
  }
  const recorded = dependencies.recordCandidate(
    createCharacterManagedReferenceOutputCandidate(definition, {
      runId: input.runId,
      characterId: source.candidate.characterId,
      candidateId: source.candidate.id,
      candidateSha256: source.candidate.candidateSha256,
      acceptanceId: source.acceptance.id,
      acceptanceSha256: source.acceptance.acceptanceSha256,
      outputReceiptEventId: binding.latestEvent.eventId,
      artifact: {
        sha256: identity.sha256,
        byteLength: identity.byteLength,
        ref: receiptRef,
      },
      settledAt: binding.latestEvent.recordedAt,
    }),
  );
  return Object.freeze({
    outcome: recorded.outcome === "recorded" ? "adopted" : "already-adopted",
  });
}
