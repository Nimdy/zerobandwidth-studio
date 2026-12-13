import "server-only";

import {
  snapshotIssuedWorkflowPackageCompilation,
  WorkflowPackageCompilationAuthorityError,
  type WorkflowPackageCompilation,
} from "@/lib/comfy/workflow-package-server";
import {
  assertTemplateParity,
  stableJsonSha256,
  type TemplateSlot,
} from "@/lib/comfy/template-parity";
import { planWorkflowPackageRunInputBundle } from "@/lib/comfy/workflow-package-run-input-bundle";
import { assertCompiledModelManifest, parseCompiledAdapterSlots } from "@/lib/comfy/workflow-adapter-overlay";
import type { WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import {
  generationReceiptArtifactBindingId,
  generationReceiptArtifactEventKey,
} from "@/lib/receipts/artifacts";
import {
  appendGenerationReceiptEvidence,
  initializeGenerationReceipt,
  type InitializeGenerationReceiptResult,
} from "@/lib/receipts/ledger";
import {
  isCanonicalWorkflowPackageInputRef,
  workflowPackageInputSelector,
} from "@/lib/receipts/workflow-package-input-ref";
import {
  GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
  GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
  type GenerationReceiptArtifactPresentPayloadV2,
  type GenerationReceiptDeclaredSlot,
  type GenerationReceiptJsonObject,
  type JsonValue,
} from "@/lib/receipts/types";
import type { ComfyRef } from "@/lib/projects/types";
import { cockpitDb } from "@/lib/server/sqlite";

const SHA256 = /^[a-f0-9]{64}$/;
const PACKAGE_ID = /^[a-z0-9][a-z0-9-]*$/;
const RESOURCE_TYPE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const ARTIFACT_ROLE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export type WorkflowPackageReceiptPreparationErrorCode =
  | "invalid-input"
  | "invalid-compilation"
  | "unissued-compilation"
  | "compilation-drift"
  | "revision-mismatch"
  | "source-graph-mismatch"
  | "candidate-graph-mismatch"
  | "declared-artifact-invalid"
  | "slot-parity-mismatch";

export class WorkflowPackageReceiptPreparationError extends Error {
  readonly code: WorkflowPackageReceiptPreparationErrorCode;

  constructor(code: WorkflowPackageReceiptPreparationErrorCode, message: string) {
    super(message);
    this.name = "WorkflowPackageReceiptPreparationError";
    this.code = code;
  }
}

export interface PreparedWorkflowPackageInputArtifact {
  readonly role: string;
  readonly mediaKind: string;
  readonly cardinality: "one";
  readonly slotId: string;
  readonly artifact: {
    readonly sha256: string;
    readonly byteLength: number;
    readonly locator: ComfyRef;
  };
}

export interface PrepareWorkflowPackageGenerationReceiptInput {
  readonly runId: string;
  readonly evidenceEpoch: string;
  /**
   * The caller's intent before any Recipe policy is applied. It is persisted
   * separately from the exact values already bound into `compilation`.
   */
  readonly rawIntent: JsonValue;
  /**
   * Immutable resource source that existed before declared bindings were
   * compiled. When supplied it is exposed in the Workflow Package receipt
   * card so the Glass Box can inspect source eligibility and prior provenance.
   */
  readonly resource?: {
    readonly type: string;
    readonly id: string;
    readonly sourceSnapshot: GenerationReceiptJsonObject;
    readonly sourceSha256: string;
  };
  /**
   * One exact pre-submit input binding captured in the same transaction as the
   * initial receipt chain. Kept unchanged for existing zero/single-input
   * callers; it remains valid only when the package declares one input role.
   */
  readonly preparedInputArtifact?: PreparedWorkflowPackageInputArtifact;
  /**
   * Exact cardinality-one bindings for every declared input role. Members may
   * arrive in any order; the canonical bundle plan owns persisted role order.
   */
  readonly preparedInputArtifacts?: readonly PreparedWorkflowPackageInputArtifact[];
  readonly compilation: WorkflowPackageCompilation;
  readonly recordedAt?: string;
}

function preparationError(
  code: WorkflowPackageReceiptPreparationErrorCode,
  message: string,
  cause?: unknown,
): WorkflowPackageReceiptPreparationError {
  const error = new WorkflowPackageReceiptPreparationError(code, message);
  if (cause !== undefined) Object.defineProperty(error, "cause", { value: cause });
  return error;
}

function detachedPlainJson<T>(
  value: T,
  label: string,
  code: WorkflowPackageReceiptPreparationErrorCode,
): T {
  try {
    // One detached snapshot is the authority for validation and persistence.
    // structuredClone rejects Proxy values; stableJsonSha256 then rejects any
    // cloned value that is not finite, acyclic plain JSON.
    const snapshot = structuredClone(value) as T;
    stableJsonSha256(snapshot);
    return snapshot;
  } catch (error) {
    throw preparationError(code, `${label} must be detached plain JSON.`, error);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw preparationError("invalid-compilation", `${label} must be a non-empty string.`);
  }
  return value;
}

function receiptResource(
  value: PrepareWorkflowPackageGenerationReceiptInput["resource"],
): GenerationReceiptJsonObject | null {
  if (value === undefined) return null;
  const resource = detachedPlainJson(
    value,
    "Workflow Package resource source",
    "invalid-input",
  );
  const keys = Object.keys(resource).sort();
  if (
    keys.join("\0") !== ["id", "sourceSha256", "sourceSnapshot", "type"].join("\0")
    || typeof resource.type !== "string"
    || resource.type.trim().length === 0
    || !RESOURCE_TYPE_ID.test(resource.type)
    || typeof resource.id !== "string"
    || resource.id.trim().length === 0
    || resource.id !== resource.id.trim()
    || !isObject(resource.sourceSnapshot)
    || typeof resource.sourceSha256 !== "string"
    || !SHA256.test(resource.sourceSha256)
  ) {
    throw preparationError(
      "invalid-input",
      "Workflow Package resource source must contain exact type, id, sourceSnapshot, and sourceSha256 facts.",
    );
  }
  // The resource-specific contract owns how its source identity is computed.
  // This layer preserves that digest exactly and the Glass Box cross-checks it
  // against the immutable Run payload instead of inventing one hash policy for
  // every domain resource.
  return resource as unknown as GenerationReceiptJsonObject;
}

interface DeclaredArtifactReceipt {
  id: string;
  direction: "input" | "output";
  mediaKind: string;
  cardinality: "one" | "many";
  slotId?: string;
  description: string;
}

function validateDeclaredArtifacts(
  value: unknown,
): DeclaredArtifactReceipt[] {
  if (!Array.isArray(value)) {
    throw preparationError(
      "declared-artifact-invalid",
      "Workflow Package declared artifact roles must be an array.",
    );
  }
  const seen = new Set<string>();
  return value.map((candidate, index) => {
    if (!isObject(candidate)) {
      throw preparationError(
        "declared-artifact-invalid",
        `Declared artifact role ${index} must be an object.`,
      );
    }
    const id = candidate.id;
    if (typeof id !== "string" || !ARTIFACT_ROLE_ID.test(id)) {
      throw preparationError(
        "declared-artifact-invalid",
        `Declared artifact role ${index} needs a lowercase hyphenated id.`,
      );
    }
    const direction = candidate.direction;
    if (direction !== "input" && direction !== "output") {
      throw preparationError(
        "declared-artifact-invalid",
        `Declared artifact ${id} has an invalid direction.`,
      );
    }
    const mediaKind = candidate.mediaKind;
    if (typeof mediaKind !== "string" || mediaKind.trim().length === 0) {
      throw preparationError(
        "declared-artifact-invalid",
        `Declared artifact ${id} needs a non-empty media kind.`,
      );
    }
    const cardinality = candidate.cardinality;
    if (cardinality !== "one" && cardinality !== "many") {
      throw preparationError(
        "declared-artifact-invalid",
        `Declared artifact ${id} has an invalid cardinality.`,
      );
    }
    const description = candidate.description;
    if (typeof description !== "string" || description.trim().length === 0) {
      throw preparationError(
        "declared-artifact-invalid",
        `Declared artifact ${id} needs a non-empty description.`,
      );
    }
    const slotId = candidate.slotId;
    if (direction === "input") {
      if (typeof slotId !== "string" || slotId.trim().length === 0) {
        throw preparationError(
          "declared-artifact-invalid",
          `Declared input artifact ${id} must name its exact Declared Slot.`,
        );
      }
    } else if (slotId !== undefined) {
      throw preparationError(
        "declared-artifact-invalid",
        `Declared output artifact ${id} cannot name an input slot.`,
      );
    }
    const identity = `${direction}\u0000${id}`;
    if (seen.has(identity)) {
      throw preparationError(
        "declared-artifact-invalid",
        `Declared artifact role ${direction}/${id} is duplicated.`,
      );
    }
    seen.add(identity);
    return {
      id,
      direction,
      mediaKind,
      cardinality,
      ...(direction === "input" ? { slotId: slotId as string } : {}),
      description,
    };
  });
}

interface ValidatedWorkflowPackageCompilation {
  artifactId: string;
  revisionId: string;
  rawSourceSha256: string;
  sourceGraphSha256: string;
  candidateGraphSha256: string;
  slots: GenerationReceiptDeclaredSlot[];
  declaredArtifacts: DeclaredArtifactReceipt[];
  modelManifest?: WorkflowModelDependencyManifest;
  candidateGraph: GenerationReceiptJsonObject;
}

function exactObjectKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const observed = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return observed.length === sortedExpected.length
    && observed.every((key, index) => key === sortedExpected[index]);
}

function validatePreparedInputArtifact(
  value: PreparedWorkflowPackageInputArtifact | undefined,
  compilation: ValidatedWorkflowPackageCompilation,
): GenerationReceiptArtifactPresentPayloadV2 | null {
  if (value === undefined) return null;
  const prepared = detachedPlainJson(
    value,
    "Workflow Package prepared input artifact",
    "invalid-input",
  ) as PreparedWorkflowPackageInputArtifact;
  if (
    !isObject(prepared)
    || !exactObjectKeys(prepared, ["role", "mediaKind", "cardinality", "slotId", "artifact"])
  ) {
    throw preparationError(
      "invalid-input",
      "Workflow Package prepared input artifact must contain exact role, mediaKind, cardinality, slotId, and artifact facts.",
    );
  }

  const declarations = compilation.declaredArtifacts.filter(
    (artifact) => artifact.direction === "input",
  );
  if (declarations.length !== 1) {
    throw preparationError(
      "invalid-input",
      "Workflow Package prepared input artifact requires exactly one declared input role.",
    );
  }
  const declaration = declarations[0];
  if (prepared.role !== declaration.id) {
    throw preparationError(
      "invalid-input",
      `Workflow Package prepared input role differs from declared role ${declaration.id}.`,
    );
  }
  if (prepared.mediaKind !== declaration.mediaKind) {
    throw preparationError(
      "invalid-input",
      `Workflow Package prepared input media kind differs from declared media kind ${declaration.mediaKind}.`,
    );
  }
  if (declaration.cardinality !== "one" || prepared.cardinality !== "one") {
    throw preparationError(
      "invalid-input",
      "Workflow Package prepared input requires declared cardinality one.",
    );
  }
  if (prepared.slotId !== declaration.slotId) {
    throw preparationError(
      "invalid-input",
      `Workflow Package prepared input Declared Slot differs from ${String(declaration.slotId)}.`,
    );
  }
  const slots = compilation.slots.filter((slot) => slot.name === declaration.slotId);
  if (slots.length !== 1 || typeof slots[0].expected !== "string") {
    throw preparationError(
      "invalid-input",
      `Workflow Package prepared input role ${declaration.id} does not resolve to one text Declared Slot.`,
    );
  }

  const artifact = prepared.artifact;
  if (
    !isObject(artifact)
    || !exactObjectKeys(artifact, ["sha256", "byteLength", "locator"])
    || typeof artifact.sha256 !== "string"
    || !SHA256.test(artifact.sha256)
    || !Number.isSafeInteger(artifact.byteLength)
    || artifact.byteLength < 0
  ) {
    throw preparationError(
      "invalid-input",
      "Workflow Package prepared input artifact identity is malformed.",
    );
  }
  const locator = artifact.locator;
  if (
    !isObject(locator)
    || !exactObjectKeys(locator, ["filename", "subfolder", "type"])
    || !isCanonicalWorkflowPackageInputRef(locator)
  ) {
    throw preparationError(
      "invalid-input",
      "Workflow Package prepared input artifact locator must be a valid ComfyUI input ref in canonical form.",
    );
  }
  const normalizedLocator: ComfyRef = {
    filename: locator.filename as string,
    subfolder: locator.subfolder,
    type: locator.type,
  };
  if (workflowPackageInputSelector(normalizedLocator) !== slots[0].expected) {
    throw preparationError(
      "invalid-input",
      `Workflow Package prepared input role ${declaration.id} locator differs from its exact Declared Slot.`,
    );
  }

  return {
    contractVersion: GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
    bindingId: generationReceiptArtifactBindingId({
      link: "input-artifact",
      role: declaration.id,
      ordinal: 0,
    }),
    role: declaration.id,
    ordinal: 0,
    mediaKind: declaration.mediaKind,
    artifactId: `sha256:${artifact.sha256}`,
    sha256: artifact.sha256,
    byteLength: artifact.byteLength,
    locator: normalizedLocator as unknown as GenerationReceiptJsonObject,
    producer: {
      state: "missing",
      reason: "No producing Run receipt was claimed for this source artifact.",
    },
    derivedFrom: {
      state: "not-applicable",
      reason: "This binding is source evidence introduced into the current Run.",
    },
  };
}

function preparedInputExtension(
  payload: GenerationReceiptArtifactPresentPayloadV2,
): string {
  const filename = payload.locator.filename;
  if (typeof filename !== "string") {
    throw preparationError(
      "invalid-input",
      `Workflow Package prepared input role ${payload.role} locator filename is malformed.`,
    );
  }
  const dot = filename.lastIndexOf(".");
  if (dot < 1 || dot === filename.length - 1) {
    throw preparationError(
      "invalid-input",
      `Workflow Package prepared input role ${payload.role} locator has no canonical extension.`,
    );
  }
  return filename.slice(dot + 1);
}

function validatePreparedInputArtifacts(
  value: readonly PreparedWorkflowPackageInputArtifact[],
  compilation: ValidatedWorkflowPackageCompilation,
  runId: string,
): GenerationReceiptArtifactPresentPayloadV2[] {
  const prepared = detachedPlainJson(
    value,
    "Workflow Package prepared input artifacts",
    "invalid-input",
  );
  if (!Array.isArray(prepared) || prepared.length === 0) {
    throw preparationError(
      "invalid-input",
      "Workflow Package prepared input artifacts must contain every declared input role.",
    );
  }

  const payloads = prepared.map((candidate) => {
    const role = isObject(candidate) ? candidate.role : undefined;
    const declaration = typeof role === "string"
      ? compilation.declaredArtifacts.find(
          (artifact) => artifact.direction === "input" && artifact.id === role,
        )
      : undefined;
    return validatePreparedInputArtifact(
      candidate,
      {
        ...compilation,
        declaredArtifacts: declaration
          ? [
              declaration,
              ...compilation.declaredArtifacts.filter(
                (artifact) => artifact.direction === "output",
              ),
            ]
          : compilation.declaredArtifacts.filter(
              (artifact) => artifact.direction === "output",
            ),
      },
    );
  });
  if (payloads.some((payload) => payload === null)) {
    throw preparationError(
      "invalid-input",
      "Workflow Package prepared input artifacts cannot contain missing members.",
    );
  }
  const present = payloads as GenerationReceiptArtifactPresentPayloadV2[];

  let plan: ReturnType<typeof planWorkflowPackageRunInputBundle>;
  try {
    plan = planWorkflowPackageRunInputBundle({
      runId,
      declaredArtifacts: compilation.declaredArtifacts,
      declaredSlots: compilation.slots as TemplateSlot[],
      members: present.map((payload) => ({
        role: payload.role,
        ordinal: payload.ordinal,
        mediaKind: payload.mediaKind,
        cardinality: "one",
        sha256: payload.sha256,
        byteLength: payload.byteLength,
        extension: preparedInputExtension(payload),
      })),
    });
  } catch (error) {
    throw preparationError(
      "invalid-input",
      "Workflow Package prepared input artifact bundle differs from its exact declared roles and slots.",
      error,
    );
  }

  const byRole = new Map(present.map((payload) => [payload.role, payload]));
  return plan.manifest.members.map((member) => {
    const payload = byRole.get(member.role);
    const locator = payload?.locator;
    if (
      !payload
      || payload.bindingId !== member.bindingId
      || payload.ordinal !== member.ordinal
      || payload.mediaKind !== member.mediaKind
      || payload.sha256 !== member.artifact.sha256
      || payload.byteLength !== member.artifact.byteLength
      || !locator
      || locator.type !== member.artifact.locator.type
      || locator.filename !== member.artifact.locator.filename
      || locator.subfolder !== member.artifact.locator.subfolder
    ) {
      throw preparationError(
        "invalid-input",
        `Workflow Package prepared input role ${member.role} differs from its canonical Run input plan.`,
      );
    }
    return payload;
  });
}

function validateCompilation(
  value: unknown,
): ValidatedWorkflowPackageCompilation {
  if (!isObject(value)) {
    throw preparationError("invalid-compilation", "Workflow Package compilation is invalid.");
  }
  const artifactId = requiredText(value.artifactId, "Workflow Package artifactId");
  if (!PACKAGE_ID.test(artifactId)) {
    throw preparationError(
      "invalid-compilation",
      "Workflow Package artifactId must be a lowercase machine id.",
    );
  }
  const revisionId = requiredText(value.revisionId, "Workflow Package revisionId");
  const receipt = value.receipt;
  if (!isObject(receipt)) {
    throw preparationError("invalid-compilation", "Workflow Package parity receipt is invalid.");
  }
  const rawSourceSha256 = requiredText(
    receipt.sourceSha256,
    "Workflow Package raw source SHA-256",
  );
  const sourceGraphSha256 = requiredText(
    receipt.sourceGraphSha256,
    "Workflow Package source graph SHA-256",
  );
  const candidateGraphSha256 = requiredText(
    receipt.submittedGraphSha256,
    "Workflow Package candidate graph SHA-256",
  );
  if (
    !SHA256.test(rawSourceSha256)
    || !SHA256.test(sourceGraphSha256)
    || !SHA256.test(candidateGraphSha256)
  ) {
    throw preparationError(
      "invalid-compilation",
      "Workflow Package receipt hashes must be lowercase full SHA-256 values.",
    );
  }
  const expectedRevisionId = `${artifactId}@sha256:${rawSourceSha256}`;
  if (revisionId !== expectedRevisionId) {
    throw preparationError(
      "revision-mismatch",
      `Workflow Package revision mismatch: expected ${expectedRevisionId}, received ${revisionId}.`,
    );
  }
  if (!isObject(value.sourceWorkflow) || !isObject(value.workflow)) {
    throw preparationError(
      "invalid-compilation",
      "Workflow Package source and candidate graphs must be objects.",
    );
  }
  const observedSourceGraphSha256 = stableJsonSha256(value.sourceWorkflow);
  if (observedSourceGraphSha256 !== sourceGraphSha256) {
    throw preparationError(
      "source-graph-mismatch",
      `Workflow Package source graph mismatch: expected ${sourceGraphSha256}, received ${observedSourceGraphSha256}.`,
    );
  }
  const observedCandidateGraphSha256 = stableJsonSha256(value.workflow);
  if (observedCandidateGraphSha256 !== candidateGraphSha256) {
    throw preparationError(
      "candidate-graph-mismatch",
      `Workflow Package candidate graph mismatch: expected ${candidateGraphSha256}, received ${observedCandidateGraphSha256}.`,
    );
  }
  if (!Array.isArray(receipt.slots)) {
    throw preparationError(
      "invalid-compilation",
      "Workflow Package parity receipt slots must be an array.",
    );
  }
  const paritySlots = receipt.slots as TemplateSlot[];
  try {
    assertTemplateParity(value.sourceWorkflow, value.workflow, paritySlots);
  } catch (error) {
    throw preparationError(
      "slot-parity-mismatch",
      "Workflow Package candidate graph differs outside its exact bound slot values.",
      error,
    );
  }
  const slots: GenerationReceiptDeclaredSlot[] = paritySlots.map((slot) => ({
    name: slot.name,
    path: [...slot.path],
    expected: slot.expected as JsonValue,
  }));
  const declaredArtifacts = validateDeclaredArtifacts(value.declaredArtifacts);
  let modelManifest: WorkflowModelDependencyManifest | undefined;
  if (value.modelManifest !== undefined) {
    try {
      /* An adapter-capable package's manifest carries its Run's adapter row; the check is compile's own (workflow-adapter-overlay.ts). */
      modelManifest = assertCompiledModelManifest(value.modelManifest, {
        sourceWorkflow: value.sourceWorkflow as Record<string, unknown>,
        workflow: value.workflow as Record<string, unknown>,
        adapterSlots: parseCompiledAdapterSlots(value.adapterSlots),
      });
    } catch (error) {
      throw preparationError(
        "invalid-compilation",
        "Workflow Package compilation model manifest is malformed or differs from its source/candidate graphs.",
        error,
      );
    }
  }
  return {
    artifactId,
    revisionId,
    rawSourceSha256,
    sourceGraphSha256,
    candidateGraphSha256,
    slots,
    declaredArtifacts,
    ...(modelManifest ? { modelManifest } : {}),
    candidateGraph: value.workflow as GenerationReceiptJsonObject,
  };
}

/**
 * Atomically prepares a Generation Receipt from one guarded Workflow Package
 * compilation. It records evidence only; it never queues, promotes, rewrites a
 * prompt, or marks the candidate graph as submitted.
 */
export function prepareWorkflowPackageGenerationReceipt(
  input: PrepareWorkflowPackageGenerationReceiptInput,
): InitializeGenerationReceiptResult {
  if (!input || typeof input !== "object") {
    throw preparationError("invalid-input", "Workflow Package receipt input is invalid.");
  }
  const runId = input.runId;
  const evidenceEpoch = input.evidenceEpoch;
  const recordedAt = input.recordedAt;
  const rawIntent = detachedPlainJson(
    input.rawIntent,
    "Workflow Package raw intent",
    "invalid-input",
  );
  const resource = receiptResource(input.resource);
  let compilationSnapshot: WorkflowPackageCompilation;
  try {
    compilationSnapshot = snapshotIssuedWorkflowPackageCompilation(input.compilation);
  } catch (error) {
    if (error instanceof WorkflowPackageCompilationAuthorityError) {
      throw preparationError(error.code, error.message, error);
    }
    throw preparationError(
      "invalid-compilation",
      "Workflow Package compilation authority could not be verified.",
      error,
    );
  }
  const compilation = validateCompilation(compilationSnapshot);
  if (
    input.preparedInputArtifact !== undefined
    && input.preparedInputArtifacts !== undefined
  ) {
    throw preparationError(
      "invalid-input",
      "Workflow Package receipt input cannot supply both preparedInputArtifact and preparedInputArtifacts.",
    );
  }
  const preparedInputArtifacts = input.preparedInputArtifacts !== undefined
    ? validatePreparedInputArtifacts(input.preparedInputArtifacts, compilation, runId)
    : (() => {
        const single = validatePreparedInputArtifact(
          input.preparedInputArtifact,
          compilation,
        );
        return single ? [single] : [];
      })();
  const primaryInputArtifact = preparedInputArtifacts[0] ?? null;

  const db = cockpitDb();
  db.exec("SAVEPOINT prepare_workflow_package_generation_receipt");
  try {
    const initialized = initializeGenerationReceipt({
      runId,
      evidenceEpoch,
      recordedAt,
      evidence: {
        intent: {
          state: "present",
          payload: {
            contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
            rawIntent,
          },
        },
        "workflow-package": {
          state: "present",
          payload: {
            contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
            packageId: compilation.artifactId,
            revisionId: compilation.revisionId,
            rawSourceSha256: compilation.rawSourceSha256,
            sourceGraphSha256: compilation.sourceGraphSha256,
            declaredArtifacts: compilation.declaredArtifacts as unknown as JsonValue,
            ...(compilation.modelManifest
              ? { modelManifest: compilation.modelManifest as unknown as JsonValue }
              : {}),
            ...(resource ? { resource } : {}),
          },
        },
        "declared-bindings": {
          state: "present",
          payload: {
            contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
            slots: compilation.slots,
          },
        },
        "submitted-graph": {
          state: "not-run",
          payload: {
            contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
            reason: "Candidate graph compiled, but the execution engine has not accepted it.",
            candidateGraphSha256: compilation.candidateGraphSha256,
            candidateGraph: compilation.candidateGraph,
          },
        },
        "input-artifact": primaryInputArtifact
          ? {
              state: "present",
              payload: primaryInputArtifact,
            }
          : compilation.declaredArtifacts.some(
              (artifact) => artifact.direction === "input",
            )
            ? { state: "missing" }
            : {
                state: "not-applicable",
                payload: {
                  contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
                  reason: "Workflow Package declares no input artifacts.",
                },
              },
      },
    });
    const secondary = preparedInputArtifacts.slice(1).map((payload) =>
      appendGenerationReceiptEvidence({
        runId,
        evidenceEpoch,
        eventKey: generationReceiptArtifactEventKey({
          bindingId: payload.bindingId,
          state: "present",
        }),
        link: "input-artifact",
        state: "present",
        payload,
        recordedAt,
      })
    );
    db.exec("RELEASE SAVEPOINT prepare_workflow_package_generation_receipt");
    return {
      events: [
        ...initialized.events,
        ...secondary.map((result) => result.event),
      ],
      insertedCount: initialized.insertedCount
        + secondary.filter((result) => result.inserted).length,
    };
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT prepare_workflow_package_generation_receipt");
    db.exec("RELEASE SAVEPOINT prepare_workflow_package_generation_receipt");
    throw error;
  }
}
