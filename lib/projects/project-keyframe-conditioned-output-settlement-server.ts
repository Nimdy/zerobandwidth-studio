import "server-only";

import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import {
  assertProjectKeyframeConditionedWorkflowPackagePayload,
  projectKeyframeConditionedWorkflowPackageSource,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import {
  adoptProjectKeyframeRenderForSource,
} from "@/lib/projects/store";
import type { WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

export interface ProjectKeyframeConditionedOutputSettlementDependencies {
  readonly readCheckpoint: typeof readWorkflowPackageRuntimeCheckpoint;
  readonly identifyArtifact: typeof identifyLocalArtifact;
  readonly adoptShot: typeof adoptProjectKeyframeRenderForSource;
}

const DEFAULT_DEPENDENCIES: ProjectKeyframeConditionedOutputSettlementDependencies = {
  readCheckpoint: readWorkflowPackageRuntimeCheckpoint,
  identifyArtifact: identifyLocalArtifact,
  adoptShot: adoptProjectKeyframeRenderForSource,
};

function exactOutputRef(value: unknown): ComfyRef | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const ref = value as Partial<ComfyRef>;
  if (
    Object.keys(ref).sort().join("\0") !== ["filename", "subfolder", "type"].sort().join("\0")
    || typeof ref.filename !== "string"
    || typeof ref.subfolder !== "string"
    || ref.type !== "output"
  ) return null;
  const result: ComfyRef = {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: "output",
  };
  return badRef(result) ? null : result;
}

function sameRef(left: ComfyRef, right: ComfyRef): boolean {
  return left.filename === right.filename
    && left.subfolder === right.subfolder
    && left.type === right.type;
}

/**
 * Verify conditioned output against its receipt, then ADOPT it onto the Shot.
 *
 * REVIEW IS NO LONGER A GATE HERE (2026-08-25). This function used to settle the
 * run as Candidate evidence only and deliberately leave the Shot without a
 * keyframe, so the ONLY way to finish a conditioned keyframe was for a producer
 * to answer six questions, type a reviewer id, type an adopter id and tick a
 * confirm box -- eleven interactions, per keyframe, on the only Recipe in this
 * product that can render a character. A batch of ten shots meant a hundred and
 * ten. The owner: "USERS are not going to want to … add input on every
 * keyframe".
 *
 * It also contradicted a decision already recorded twice. `resource-kinds.ts`:
 * "Owner's decision, 2026-08-17: review is auditing and optional feedback, never
 * a gate." `docs/CANVAS_V2_DESIGN.md` §7.1 splits the two axes explicitly --
 * adoption "may be direct", review is "always available, on every kind, never
 * required". Every sibling kind already direct-adopts; shot keyframes were
 * simply never brought under the rule.
 *
 * WHAT DID NOT CHANGE, and this is the point of keeping this function rather
 * than routing conditioned runs down the plain adoption arm: everything above
 * the terminal step. The receipt checkpoint must still hold exactly one output
 * binding of the declared role, ordinal and media kind; its locator must still
 * be the exact ref we are adopting; and the bytes on disk must still hash to the
 * sha256 and byte length the receipt recorded. `adoptProjectKeyframeRenderForSource`
 * performs NONE of those checks -- it is a lifecycle CAS. Dropping this
 * verification to reuse that arm would have traded a human gate for a missing
 * integrity check, which is not what "optional" was supposed to mean.
 *
 * Review remains reachable on demand: the Candidate is DERIVED from the
 * succeeded Run plus its receipt checkpoint
 * (`project-keyframe-conditioned-output-candidate-server.ts`) rather than
 * produced by this function, so the workbench, the media route and the receipt
 * all still resolve after adoption. The reviewed-adoption ceremony, its table
 * and its triggers are untouched, and re-running it against an already-adopted
 * Run returns `already-adopted` without clearing downstream media.
 */
export async function adoptProjectKeyframeConditionedOutput(input: {
  readonly payload: WorkflowPackageJobPayload;
  readonly runId: string;
  readonly output: ComfyRef;
  readonly assertLive?: () => void;
}, dependencyOverrides: Partial<ProjectKeyframeConditionedOutputSettlementDependencies> = {}): Promise<{
  readonly outcome: "adopted" | "already-adopted" | "stale" | "diverged" | "missing";
}> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  let payload = assertProjectKeyframeConditionedWorkflowPackagePayload(input.payload);
  const source = projectKeyframeConditionedWorkflowPackageSource(payload);
  payload = assertProjectKeyframeConditionedWorkflowPackagePayload(payload, {
    projectId: source.projectId,
    shotId: source.shotId,
    runId: input.runId,
  });
  await verifyProjectKeyframeOutputReceipt({ ...input, payload }, dependencies);
  const adopted = await dependencies.adoptShot(
    source.projectId,
    source.shotId,
    input.runId,
    payload.resource.sourceSha256,
    input.output,
    "conditioned-qwen",
    input.assertLive,
  );
  return Object.freeze({ outcome: adopted.outcome });
}

/** Shared integrity boundary for still adoption, independent of optional artist review. */
export async function verifyProjectKeyframeOutputReceipt(input: {
  readonly payload: WorkflowPackageJobPayload; readonly runId: string; readonly output: ComfyRef; readonly assertLive?: () => void;
}, dependencyOverrides: Partial<ProjectKeyframeConditionedOutputSettlementDependencies> = {}): Promise<void> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const payload = input.payload;
  input.assertLive?.();
  const checkpoint = dependencies.readCheckpoint({
    runId: input.runId,
    evidenceEpoch: payload.evidenceEpoch,
  });
  const binding = checkpoint.outputs.length === 1 ? checkpoint.outputs[0] : null;
  const identity = binding?.state === "present" ? binding.identity : null;
  const receiptRef = exactOutputRef(identity?.locator);
  if (
    !binding
    || binding.direction !== "output"
    || binding.role !== payload.output.role
    || binding.ordinal !== 0
    || binding.mediaKind !== payload.output.mediaKind
    || !identity
    || !receiptRef
    || !sameRef(receiptRef, input.output)
  ) {
    throw new Error(
      "Conditioned project-keyframe Candidate does not match its exact present output receipt binding.",
    );
  }
  const artifact = await dependencies.identifyArtifact(input.output);
  input.assertLive?.();
  if (
    artifact.sha256 !== identity.sha256
    || artifact.byteLength !== identity.byteLength
  ) {
    throw new Error(
      "Conditioned project-keyframe Candidate bytes changed after receipt evidence was recorded.",
    );
  }
}
