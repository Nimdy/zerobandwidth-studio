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
import {
  assertWorkflowModelDependencyVerificationMatchesManifest,
  snapshotWorkflowModelDependencyManifest,
  type WorkflowModelDependencyVerification,
} from "@/lib/comfy/workflow-model-dependencies";
import { assertCompiledModelManifest, parseCompiledAdapterSlots } from "@/lib/comfy/workflow-adapter-overlay";
import type {
  WorkflowDeclaredArtifact,
  WorkflowDeclaredArtifactCardinality,
  WorkflowModelDependencyManifest,
} from "@/lib/comfy/workflow-catalog-types";
import {
  appendGenerationReceiptArtifact,
  generationReceiptArtifactBindingId,
} from "@/lib/receipts/artifacts";
import {
  appendGenerationReceiptEvidence,
  type AppendGenerationReceiptEvidenceResult,
} from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import {
  isCanonicalWorkflowPackageInputRef,
  workflowPackageInputSelector,
} from "@/lib/receipts/workflow-package-input-ref";
import {
  GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
  GENERATION_RECEIPT_LINKS,
  GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
  GENERATION_RECEIPT_SCHEMA_VERSION,
  type GenerationReceiptArtifactBindingProjection,
  type GenerationReceiptArtifactBindingReference,
  type GenerationReceiptArtifactDerivationEvidence,
  type GenerationReceiptArtifactProducerEvidence,
  type GenerationReceiptDeclaredSlot,
  type GenerationReceiptEvent,
  type GenerationReceiptJsonObject,
  type GenerationReceiptLink,
  type GenerationReceiptWorkflowPackageResource,
  type JsonValue,
} from "@/lib/receipts/types";
import type { ComfyRef } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

const SHA256 = /^[a-f0-9]{64}$/;
const PACKAGE_ID = /^[a-z0-9][a-z0-9-]*$/;
const RESOURCE_TYPE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const ARTIFACT_ROLE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const POSITIVE_EXECUTION_FAILURES = new Set([
  "execution-failed",
  "submitted-mismatch",
  "executed-mismatch",
]);

export type WorkflowPackageRuntimeErrorCode =
  | "invalid-input"
  | "unissued-compilation"
  | "compilation-drift"
  | "receipt-unavailable"
  | "evidence-epoch-mismatch"
  | "receipt-corrupt"
  | "compilation-mismatch"
  | "prompt-mismatch"
  | "graph-mismatch"
  | "invalid-failure"
  | "artifact-role-mismatch"
  | "artifact-provenance-unsupported";

export class WorkflowPackageRuntimeError extends Error {
  readonly code: WorkflowPackageRuntimeErrorCode;

  constructor(
    code: WorkflowPackageRuntimeErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "WorkflowPackageRuntimeError";
    this.code = code;
  }
}

export type WorkflowPackageSubmittedCheckpoint =
  | {
      state: "pending";
      candidateGraphSha256: string;
      candidateGraph: GenerationReceiptJsonObject;
    }
  | {
      state: "present";
      promptId: string;
      graphSha256: string;
      graph: GenerationReceiptJsonObject;
      modelVerification?: WorkflowModelDependencyVerification;
    };

export type WorkflowPackageExecutedCheckpoint =
  | { state: "pending" }
  | {
      state: "present";
      promptId: string;
      graphSha256: string;
      graph: GenerationReceiptJsonObject;
    }
  | {
      state: "failed";
      promptId: string;
      failureKind: string;
      reason: string;
      evidence: JsonValue | null;
    };

export interface WorkflowPackageRuntimeCheckpoint {
  runId: string;
  evidenceEpoch: string;
  packageId: string;
  revisionId: string;
  rawSourceSha256: string;
  sourceGraphSha256: string;
  declaredArtifacts: WorkflowDeclaredArtifact[];
  modelManifest?: WorkflowModelDependencyManifest;
  slots: GenerationReceiptDeclaredSlot[];
  submitted: WorkflowPackageSubmittedCheckpoint;
  executed: WorkflowPackageExecutedCheckpoint;
  inputs: GenerationReceiptArtifactBindingProjection[];
  outputs: GenerationReceiptArtifactBindingProjection[];
}

export interface WorkflowPackageRuntimeResourceSource {
  readonly type: string;
  readonly id: string;
  readonly sourceSnapshot: { readonly [key: string]: JsonValue };
  readonly sourceSha256: string;
}

export interface RecordWorkflowPackageSubmittedGraphAcceptedInput {
  readonly runId: string;
  readonly evidenceEpoch: string;
  readonly promptId: string;
  readonly compilation: WorkflowPackageCompilation;
  /** Required exactly when the prepared package owns a model manifest. */
  readonly modelVerification?: WorkflowModelDependencyVerification;
  /** Required by the generic worker; absent only for legacy non-resource receipts. */
  readonly resource?: WorkflowPackageRuntimeResourceSource;
  readonly recordedAt?: string;
}

export interface AssertWorkflowPackagePreparedCompilationInput {
  readonly runId: string;
  readonly evidenceEpoch: string;
  readonly compilation: WorkflowPackageCompilation;
  /** Required by the generic worker; omission cannot upgrade a resource-bound Run. */
  readonly resource?: WorkflowPackageRuntimeResourceSource;
}

export interface RecordWorkflowPackageExecutedGraphPresentInput {
  readonly runId: string;
  readonly evidenceEpoch: string;
  readonly promptId: string;
  readonly graph: unknown;
  readonly recordedAt?: string;
}

export type WorkflowPackagePositiveExecutionFailureKind =
  | "execution-failed"
  | "submitted-mismatch"
  | "executed-mismatch";

export interface RecordWorkflowPackageExecutedGraphFailureInput {
  readonly runId: string;
  readonly evidenceEpoch: string;
  readonly promptId: string;
  readonly failureKind: WorkflowPackagePositiveExecutionFailureKind;
  readonly reason: string;
  readonly evidence?: JsonValue;
  readonly recordedAt?: string;
}

interface WorkflowPackageOutputBindingBase {
  readonly runId: string;
  readonly evidenceEpoch: string;
  readonly promptId: string;
  readonly role: string;
  readonly mediaKind: string;
  readonly cardinality: WorkflowDeclaredArtifactCardinality;
  readonly recordedAt?: string;
}

interface WorkflowPackageInputBindingBase {
  readonly runId: string;
  readonly evidenceEpoch: string;
  readonly role: string;
  readonly mediaKind: string;
  readonly cardinality: WorkflowDeclaredArtifactCardinality;
  readonly recordedAt?: string;
}

export interface RecordWorkflowPackageInputArtifactPresentInput
  extends WorkflowPackageInputBindingBase {
  readonly artifact: {
    readonly sha256: string;
    readonly byteLength: number;
    readonly locator: ComfyRef;
  };
  /** Prior-Run producer when independently receipt-bound; never filename-inferred. */
  readonly producer?: GenerationReceiptArtifactProducerEvidence;
  readonly derivedFrom?: GenerationReceiptArtifactDerivationEvidence;
}

export interface RecordWorkflowPackageOutputArtifactPresentInput
  extends WorkflowPackageOutputBindingBase {
  readonly artifact: {
    readonly sha256: string;
    readonly byteLength: number;
    readonly locator: ComfyRef;
  };
}

export interface RecordWorkflowPackageOutputArtifactFailureInput
  extends WorkflowPackageOutputBindingBase {
  readonly reason: string;
  readonly evidence?: JsonValue;
}

interface ReceiptCore {
  checkpoint: WorkflowPackageRuntimeCheckpoint;
  packagePayload: GenerationReceiptJsonObject;
  bindingsPayload: GenerationReceiptJsonObject;
  candidatePayload: GenerationReceiptJsonObject;
}

interface ValidatedCompilation {
  packagePayload: GenerationReceiptJsonObject;
  bindingsPayload: GenerationReceiptJsonObject;
  candidatePayload: GenerationReceiptJsonObject;
  modelManifest?: WorkflowModelDependencyManifest;
}

function runtimeError(
  code: WorkflowPackageRuntimeErrorCode,
  message: string,
  cause?: unknown,
): WorkflowPackageRuntimeError {
  return new WorkflowPackageRuntimeError(
    code,
    message,
    cause === undefined ? undefined : { cause },
  );
}

function requiredText(
  value: unknown,
  label: string,
  code: WorkflowPackageRuntimeErrorCode = "receipt-corrupt",
): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw runtimeError(code, `${label} must be a non-empty string.`);
  }
  return value;
}

function requiredSha256(value: unknown, label: string): string {
  const digest = requiredText(value, label);
  if (!SHA256.test(digest)) {
    throw runtimeError("receipt-corrupt", `${label} must be a lowercase full SHA-256.`);
  }
  return digest;
}

function jsonObject(value: unknown, label: string): GenerationReceiptJsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw runtimeError("receipt-corrupt", `${label} must be an object.`);
  }
  try {
    stableJsonSha256(value);
  } catch (error) {
    throw runtimeError("receipt-corrupt", `${label} must be stable plain JSON.`, error);
  }
  return value as GenerationReceiptJsonObject;
}

function exactJson(
  actual: unknown,
  expected: unknown,
  label: string,
  code: WorkflowPackageRuntimeErrorCode = "receipt-corrupt",
): void {
  try {
    if (stableJsonSha256(actual) !== stableJsonSha256(expected)) {
      throw runtimeError(code, `${label} differs from its authoritative snapshot.`);
    }
  } catch (error) {
    if (error instanceof WorkflowPackageRuntimeError) throw error;
    throw runtimeError(code, `${label} is not stable JSON.`, error);
  }
}

function modelManifestFromReceipt(
  payload: GenerationReceiptJsonObject,
): WorkflowModelDependencyManifest | null {
  if (!Object.hasOwn(payload, "modelManifest")) return null;
  try {
    return snapshotWorkflowModelDependencyManifest(payload.modelManifest);
  } catch (error) {
    throw runtimeError(
      "receipt-corrupt",
      "Workflow Package receipt model manifest is malformed.",
      error,
    );
  }
}

function exactModelVerification(
  value: unknown,
  manifest: WorkflowModelDependencyManifest | null | undefined,
  code: "invalid-input" | "receipt-corrupt",
): WorkflowModelDependencyVerification | null {
  if (!manifest) {
    if (value !== undefined) {
      throw runtimeError(
        code,
        "Workflow Package without a model manifest cannot claim model verification.",
      );
    }
    return null;
  }
  if (value === undefined) {
    throw runtimeError(
      code,
      "Model-bound Workflow Package requires exact model verification evidence.",
    );
  }
  try {
    return assertWorkflowModelDependencyVerificationMatchesManifest(value, manifest);
  } catch (error) {
    throw runtimeError(
      code,
      "Workflow Package model verification differs from its exact manifest.",
      error,
    );
  }
}

function validateDeclaredArtifacts(value: unknown): WorkflowDeclaredArtifact[] {
  if (!Array.isArray(value)) {
    throw runtimeError("receipt-corrupt", "Workflow Package declaredArtifacts must be an array.");
  }
  const identities = new Set<string>();
  return value.map((candidate, index) => {
    const artifact = jsonObject(candidate, `declaredArtifacts[${index}]`);
    const id = requiredText(artifact.id, `declaredArtifacts[${index}].id`);
    if (!ARTIFACT_ROLE_ID.test(id)) {
      throw runtimeError("receipt-corrupt", `Declared artifact role ${id} is malformed.`);
    }
    const direction = artifact.direction;
    if (direction !== "input" && direction !== "output") {
      throw runtimeError("receipt-corrupt", `Declared artifact ${id} has an invalid direction.`);
    }
    const mediaKind = requiredText(artifact.mediaKind, `declared artifact ${id} mediaKind`);
    const cardinality = artifact.cardinality;
    if (cardinality !== "one" && cardinality !== "many") {
      throw runtimeError("receipt-corrupt", `Declared artifact ${id} has invalid cardinality.`);
    }
    const description = requiredText(artifact.description, `declared artifact ${id} description`);
    const slotId = artifact.slotId;
    if (slotId !== undefined && (typeof slotId !== "string" || slotId.trim().length === 0)) {
      throw runtimeError("receipt-corrupt", `Declared artifact ${id} has an invalid slot id.`);
    }
    if (direction === "output" && slotId !== undefined) {
      throw runtimeError("receipt-corrupt", `Declared output artifact ${id} names an input slot.`);
    }
    const identity = `${direction}\u0000${id}`;
    if (identities.has(identity)) {
      throw runtimeError("receipt-corrupt", `Declared artifact ${direction}/${id} is duplicated.`);
    }
    identities.add(identity);
    return {
      id,
      direction,
      mediaKind,
      cardinality,
      ...(slotId === undefined ? {} : { slotId }),
      description,
    };
  });
}

function validateResourceSource(
  value: WorkflowPackageRuntimeResourceSource | undefined,
): GenerationReceiptWorkflowPackageResource | null {
  if (value === undefined) return null;
  const resource = jsonObject(value, "Workflow Package resource source");
  const sourceSnapshot = jsonObject(
    resource.sourceSnapshot,
    "Workflow Package resource sourceSnapshot",
  );
  const keys = Object.keys(resource).sort();
  const expectedKeys = ["id", "sourceSha256", "sourceSnapshot", "type"];
  if (
    keys.length !== expectedKeys.length
    || keys.some((key, index) => key !== expectedKeys[index])
    || typeof resource.type !== "string"
    || !RESOURCE_TYPE_ID.test(resource.type)
    || typeof resource.id !== "string"
    || resource.id.trim().length === 0
    || resource.id !== resource.id.trim()
    || typeof resource.sourceSha256 !== "string"
    || !SHA256.test(resource.sourceSha256)
  ) {
    throw runtimeError(
      "invalid-input",
      "Workflow Package resource source must contain exact type, id, sourceSnapshot, and sourceSha256 facts.",
    );
  }
  return structuredClone({
    type: resource.type,
    id: resource.id,
    sourceSnapshot,
    sourceSha256: resource.sourceSha256,
  }) as GenerationReceiptWorkflowPackageResource;
}

function validateSlots(value: unknown): GenerationReceiptDeclaredSlot[] {
  if (!Array.isArray(value)) {
    throw runtimeError("receipt-corrupt", "Workflow Package declared slots must be an array.");
  }
  const names = new Set<string>();
  const paths = new Set<string>();
  return value.map((candidate, index) => {
    const slot = jsonObject(candidate, `slots[${index}]`);
    const name = requiredText(slot.name, `slots[${index}].name`);
    if (names.has(name)) {
      throw runtimeError("receipt-corrupt", `Declared slot ${name} is duplicated.`);
    }
    names.add(name);
    if (
      !Array.isArray(slot.path)
      || slot.path.length === 0
      || !slot.path.every((segment) =>
        typeof segment === "string"
        || (typeof segment === "number" && Number.isSafeInteger(segment) && segment >= 0))
    ) {
      throw runtimeError("receipt-corrupt", `Declared slot ${name} has an invalid path.`);
    }
    const pathKey = JSON.stringify(slot.path);
    if (paths.has(pathKey)) {
      throw runtimeError("receipt-corrupt", `Declared slot path ${pathKey} is duplicated.`);
    }
    paths.add(pathKey);
    if (!Object.hasOwn(slot, "expected")) {
      throw runtimeError("receipt-corrupt", `Declared slot ${name} has no exact expected value.`);
    }
    return {
      name,
      path: [...slot.path] as (string | number)[],
      expected: slot.expected,
    };
  });
}

function initialEvent(
  history: readonly GenerationReceiptEvent[],
  link: GenerationReceiptLink,
): GenerationReceiptEvent {
  const matches = history.filter((event) => event.eventKey === `initial:${link}`);
  if (matches.length !== 1 || matches[0].link !== link) {
    throw runtimeError(
      "receipt-corrupt",
      `Workflow Package receipt needs exactly one canonical initial ${link} event.`,
    );
  }
  return matches[0];
}

function linkRuntimeEvents(
  history: readonly GenerationReceiptEvent[],
  link: GenerationReceiptLink,
): GenerationReceiptEvent[] {
  return history.filter((event) => event.link === link && !event.eventKey.startsWith("initial:"));
}

function graphFromPayload(
  payload: GenerationReceiptJsonObject,
  hashKey: "graphSha256" | "candidateGraphSha256",
  graphKey: "graph" | "candidateGraph",
  label: string,
): { graphSha256: string; graph: GenerationReceiptJsonObject } {
  const graphSha256 = requiredSha256(payload[hashKey], `${label} SHA-256`);
  const graph = jsonObject(payload[graphKey], `${label} graph`);
  if (Object.keys(graph).length === 0 || stableJsonSha256(graph) !== graphSha256) {
    throw runtimeError("receipt-corrupt", `${label} graph conflicts with its SHA-256.`);
  }
  return { graphSha256, graph };
}

function validateArtifactEvents(
  runId: string,
  history: readonly GenerationReceiptEvent[],
  declaredArtifacts: readonly WorkflowDeclaredArtifact[],
  slots: readonly GenerationReceiptDeclaredSlot[],
): void {
  const declarations = new Map(
    declaredArtifacts.map((artifact) => [`${artifact.direction}\u0000${artifact.id}`, artifact]),
  );
  const hasDeclaredInputs = declaredArtifacts.some((artifact) => artifact.direction === "input");
  for (const link of ["input-artifact", "output-artifact"] as const) {
    const direction = link === "input-artifact" ? "input" : "output";
    const initial = initialEvent(history, link);
    const events = [
      ...(initial.state === "present" ? [initial] : []),
      ...linkRuntimeEvents(history, link),
    ];
    for (const event of events) {
      const payload = jsonObject(event.payload, `${link} runtime payload`);
      if (payload.contractVersion !== GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION) {
        throw runtimeError(
          "receipt-corrupt",
          `Workflow Package ${link} runtime evidence must use additive artifact contract v2.`,
        );
      }
      const role = requiredText(payload.role, `${link} role`);
      const declaration = declarations.get(`${direction}\u0000${role}`);
      if (!declaration) {
        throw runtimeError("receipt-corrupt", `${link} cites undeclared role ${role}.`);
      }
      if (payload.mediaKind !== declaration.mediaKind) {
        throw runtimeError("receipt-corrupt", `${link} role ${role} changed media kind.`);
      }
      if (
        !Number.isSafeInteger(payload.ordinal)
        || (payload.ordinal as number) < 0
        || (declaration.cardinality === "one" && payload.ordinal !== 0)
      ) {
        throw runtimeError("receipt-corrupt", `${link} role ${role} has invalid cardinality ordinal.`);
      }
      const expectedBindingId = `${direction}:${role}:${String(payload.ordinal)}`;
      if (payload.bindingId !== expectedBindingId) {
        throw runtimeError("receipt-corrupt", `${link} role ${role} has a corrupt binding id.`);
      }
      const expectedEventKey = event === initial
        ? `initial:${link}`
        : `artifact:${expectedBindingId}:${event.state}`;
      if (event.eventKey !== expectedEventKey) {
        throw runtimeError("receipt-corrupt", `${link} role ${role} has a corrupt event key.`);
      }
      if (event === initial && direction === "input") {
        const producer = jsonObject(payload.producer, `${link} role ${role} producer`);
        const derivedFrom = jsonObject(
          payload.derivedFrom,
          `${link} role ${role} derivedFrom`,
        );
        if (producer.state !== "missing" || derivedFrom.state !== "not-applicable") {
          throw runtimeError(
            "receipt-corrupt",
            `${link} role ${role} initial binding claims an unresolved artifact relationship.`,
          );
        }
      }
      if (direction === "input" && event.state === "present" && declaration.slotId) {
        const slot = exactDeclaredInputSlot(declaration, slots, "receipt-corrupt");
        const locator = jsonObject(payload.locator, `${link} role ${role} locator`);
        const filename = requiredText(locator.filename, `${link} role ${role} filename`);
        if (
          !isCanonicalWorkflowPackageInputRef({
            filename,
            subfolder: locator.subfolder,
            type: locator.type,
          })
          || workflowPackageInputSelector({
            filename,
            subfolder: locator.subfolder as string,
          })
            !== slot.expected
        ) {
          throw runtimeError(
            "receipt-corrupt",
            `${link} role ${role} locator differs from its exact Declared Slot.`,
          );
        }
      }
      if (direction === "output") {
        const producer = jsonObject(payload.producer, `${link} producer`);
        if (
          producer.state !== "present"
          || producer.runId !== runId
          || producer.bindingId !== expectedBindingId
        ) {
          throw runtimeError("receipt-corrupt", `${link} role ${role} has a corrupt producer link.`);
        }
        if (!hasDeclaredInputs) {
          const derivedFrom = jsonObject(payload.derivedFrom, `${link} derivedFrom`);
          if (derivedFrom.state !== "not-applicable") {
            throw runtimeError(
              "receipt-corrupt",
              `${link} role ${role} must record zero-input derivation as not-applicable.`,
            );
          }
        }
      }
    }
  }
}

function readCore(input: {
  runId: string;
  evidenceEpoch: string;
}): ReceiptCore {
  const runId = requiredText(input.runId, "runId", "invalid-input");
  const evidenceEpoch = requiredText(input.evidenceEpoch, "evidenceEpoch", "invalid-input");
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available") {
    throw runtimeError(
      "receipt-unavailable",
      `Run ${runId} has no trustworthy Generation Receipt (${receipt.status}).`,
    );
  }
  if (receipt.evidenceEpoch !== evidenceEpoch) {
    throw runtimeError(
      "evidence-epoch-mismatch",
      `Run ${runId} belongs to evidence epoch ${String(receipt.evidenceEpoch)}, not ${evidenceEpoch}.`,
    );
  }
  if (
    receipt.history.some((event) =>
      event.schemaVersion !== GENERATION_RECEIPT_SCHEMA_VERSION
      || event.runId !== runId
      || event.evidenceEpoch !== evidenceEpoch)
  ) {
    throw runtimeError("receipt-corrupt", "Workflow Package receipt envelope identity is corrupt.");
  }
  const initialKeys = receipt.history.filter((event) => event.eventKey.startsWith("initial:"));
  if (initialKeys.length !== GENERATION_RECEIPT_LINKS.length) {
    throw runtimeError("receipt-corrupt", "Workflow Package receipt has a non-canonical initial chain.");
  }
  for (const link of GENERATION_RECEIPT_LINKS) initialEvent(receipt.history, link);
  for (const fixedLink of ["intent", "workflow-package", "declared-bindings"] as const) {
    if (linkRuntimeEvents(receipt.history, fixedLink).length !== 0) {
      throw runtimeError("receipt-corrupt", `Immutable ${fixedLink} receipt evidence was rewritten.`);
    }
  }

  const intentInitial = initialEvent(receipt.history, "intent");
  if (
    intentInitial.state !== "present"
    || jsonObject(intentInitial.payload, "initial intent").contractVersion
      !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION
  ) {
    throw runtimeError("receipt-corrupt", "Workflow Package initial intent is corrupt.");
  }
  const packageInitial = initialEvent(receipt.history, "workflow-package");
  const bindingsInitial = initialEvent(receipt.history, "declared-bindings");
  const candidateInitial = initialEvent(receipt.history, "submitted-graph");
  if (
    packageInitial.state !== "present"
    || bindingsInitial.state !== "present"
    || candidateInitial.state !== "not-run"
  ) {
    throw runtimeError("receipt-corrupt", "Workflow Package preparation states are incomplete.");
  }
  const packagePayload = jsonObject(packageInitial.payload, "initial workflow-package");
  const bindingsPayload = jsonObject(bindingsInitial.payload, "initial declared-bindings");
  const candidatePayload = jsonObject(candidateInitial.payload, "initial submitted candidate");
  if (
    packagePayload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION
    || bindingsPayload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION
    || candidatePayload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION
  ) {
    throw runtimeError("receipt-corrupt", "Workflow Package preparation payload version changed.");
  }
  const packageId = requiredText(packagePayload.packageId, "Workflow Package packageId");
  if (!PACKAGE_ID.test(packageId)) {
    throw runtimeError("receipt-corrupt", "Workflow Package packageId is malformed.");
  }
  const revisionId = requiredText(packagePayload.revisionId, "Workflow Package revisionId");
  const rawSourceSha256 = requiredSha256(
    packagePayload.rawSourceSha256,
    "Workflow Package raw source SHA-256",
  );
  const sourceGraphSha256 = requiredSha256(
    packagePayload.sourceGraphSha256,
    "Workflow Package source graph SHA-256",
  );
  if (revisionId !== `${packageId}@sha256:${rawSourceSha256}`) {
    throw runtimeError("receipt-corrupt", "Workflow Package revision cross-link is corrupt.");
  }
  const declaredArtifacts = validateDeclaredArtifacts(packagePayload.declaredArtifacts);
  const modelManifest = modelManifestFromReceipt(packagePayload);
  const slots = validateSlots(bindingsPayload.slots);
  const candidate = graphFromPayload(
    candidatePayload,
    "candidateGraphSha256",
    "candidateGraph",
    "prepared candidate",
  );
  requiredText(candidatePayload.reason, "prepared candidate reason");

  const submittedEvents = linkRuntimeEvents(receipt.history, "submitted-graph");
  if (
    submittedEvents.length > 1
    || (submittedEvents[0] && submittedEvents[0].eventKey !== "submitted-graph:accepted")
  ) {
    throw runtimeError("receipt-corrupt", "Workflow Package submitted-graph lifecycle is corrupt.");
  }
  let submitted: WorkflowPackageSubmittedCheckpoint = {
    state: "pending",
    candidateGraphSha256: candidate.graphSha256,
    candidateGraph: candidate.graph,
  };
  if (submittedEvents[0]) {
    const event = submittedEvents[0];
    if (event.state !== "present") {
      throw runtimeError("receipt-corrupt", "Accepted submitted-graph evidence is not present.");
    }
    const payload = jsonObject(event.payload, "accepted submitted graph");
    if (payload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION) {
      throw runtimeError("receipt-corrupt", "Accepted submitted graph changed payload version.");
    }
    const accepted = graphFromPayload(payload, "graphSha256", "graph", "accepted submitted");
    if (accepted.graphSha256 !== candidate.graphSha256) {
      throw runtimeError("receipt-corrupt", "Accepted graph conflicts with the prepared candidate.");
    }
    const modelVerification = exactModelVerification(
      Object.hasOwn(payload, "modelVerification")
        ? payload.modelVerification
        : undefined,
      modelManifest,
      "receipt-corrupt",
    );
    submitted = {
      state: "present",
      promptId: requiredText(payload.promptId, "accepted submitted prompt id"),
      graphSha256: accepted.graphSha256,
      graph: accepted.graph,
      ...(modelVerification ? { modelVerification } : {}),
    };
  }

  const executedEvents = linkRuntimeEvents(receipt.history, "executed-graph");
  if (
    executedEvents.length > 1
    || (executedEvents[0] && executedEvents[0].eventKey !== "executed-graph:terminal")
  ) {
    throw runtimeError("receipt-corrupt", "Workflow Package executed-graph lifecycle is corrupt.");
  }
  let executed: WorkflowPackageExecutedCheckpoint = { state: "pending" };
  if (executedEvents[0]) {
    if (submitted.state !== "present") {
      throw runtimeError("receipt-corrupt", "Executed graph exists without an accepted submission.");
    }
    const event = executedEvents[0];
    const payload = jsonObject(event.payload, "terminal executed graph");
    const promptId = requiredText(payload.promptId, "terminal executed prompt id");
    if (promptId !== submitted.promptId) {
      throw runtimeError("receipt-corrupt", "Executed graph prompt cross-link conflicts with submission.");
    }
    if (event.state === "present") {
      if (payload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION) {
        throw runtimeError("receipt-corrupt", "Executed graph changed payload version.");
      }
      const terminal = graphFromPayload(payload, "graphSha256", "graph", "executed");
      if (terminal.graphSha256 !== submitted.graphSha256) {
        throw runtimeError("receipt-corrupt", "Executed graph conflicts with accepted submission.");
      }
      executed = {
        state: "present",
        promptId,
        graphSha256: terminal.graphSha256,
        graph: terminal.graph,
      };
    } else if (event.state === "failed") {
      if (payload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION) {
        throw runtimeError("receipt-corrupt", "Executed failure changed payload version.");
      }
      const failureKind = requiredText(payload.failureKind, "executed failure kind");
      if (!POSITIVE_EXECUTION_FAILURES.has(failureKind)) {
        throw runtimeError(
          "receipt-corrupt",
          "Executed failure sealed transient or malformed history as terminal evidence.",
        );
      }
      executed = {
        state: "failed",
        promptId,
        failureKind,
        reason: requiredText(payload.reason, "executed failure reason"),
        evidence: Object.hasOwn(payload, "evidence") ? payload.evidence ?? null : null,
      };
    } else {
      throw runtimeError("receipt-corrupt", "Terminal executed graph has a non-terminal state.");
    }
  }

  validateArtifactEvents(runId, receipt.history, declaredArtifacts, slots);
  if (receipt.artifacts.outputs.length > 0) {
    const requiredInputs = requiredInputReferences(
      {
        runId,
        declaredArtifacts,
        inputs: receipt.artifacts.inputs,
      },
      "receipt-corrupt",
    );
    for (const output of receipt.artifacts.outputs) {
      if (requiredInputs.length === 0) continue;
      if (output.derivedFrom.state !== "present") {
        throw runtimeError(
          "receipt-corrupt",
          "Workflow Package output omitted its declared input derivation.",
        );
      }
      const observed = [...output.derivedFrom.artifacts]
        .sort((left, right) => left.bindingId.localeCompare(right.bindingId));
      if (stableJsonSha256(observed) !== stableJsonSha256(requiredInputs)) {
        throw runtimeError(
          "receipt-corrupt",
          "Workflow Package output derivation differs from its exact input bindings.",
        );
      }
    }
  }
  if (receipt.artifacts.outputs.length > 0 && executed.state !== "present") {
    throw runtimeError("receipt-corrupt", "Output artifact evidence exists without a present executed graph.");
  }

  return {
    packagePayload,
    bindingsPayload,
    candidatePayload,
    checkpoint: {
      runId,
      evidenceEpoch,
      packageId,
      revisionId,
      rawSourceSha256,
      sourceGraphSha256,
      declaredArtifacts,
      ...(modelManifest ? { modelManifest } : {}),
      slots,
      submitted,
      executed,
      inputs: receipt.artifacts.inputs,
      outputs: receipt.artifacts.outputs,
    },
  };
}

function validateIssuedCompilation(
  compilation: WorkflowPackageCompilation,
  resourceSource?: WorkflowPackageRuntimeResourceSource,
): ValidatedCompilation {
  let snapshot: WorkflowPackageCompilation;
  try {
    snapshot = snapshotIssuedWorkflowPackageCompilation(compilation);
  } catch (error) {
    if (error instanceof WorkflowPackageCompilationAuthorityError) {
      throw runtimeError(error.code, error.message, error);
    }
    throw runtimeError(
      "unissued-compilation",
      "Workflow Package compilation authority could not be verified.",
      error,
    );
  }
  const packageId = requiredText(snapshot.artifactId, "compilation artifactId", "invalid-input");
  if (!PACKAGE_ID.test(packageId)) {
    throw runtimeError("invalid-input", "Compilation artifactId is malformed.");
  }
  const receipt = snapshot.receipt;
  const rawSourceSha256 = requiredSha256(receipt.sourceSha256, "compilation raw source SHA-256");
  const sourceGraphSha256 = requiredSha256(
    receipt.sourceGraphSha256,
    "compilation source graph SHA-256",
  );
  const candidateGraphSha256 = requiredSha256(
    receipt.submittedGraphSha256,
    "compilation candidate graph SHA-256",
  );
  const revisionId = requiredText(snapshot.revisionId, "compilation revisionId", "invalid-input");
  if (revisionId !== `${packageId}@sha256:${rawSourceSha256}`) {
    throw runtimeError("compilation-mismatch", "Compiler-issued revision cross-link is invalid.");
  }
  if (
    stableJsonSha256(snapshot.sourceWorkflow) !== sourceGraphSha256
    || stableJsonSha256(snapshot.workflow) !== candidateGraphSha256
  ) {
    throw runtimeError("compilation-mismatch", "Compiler-issued graph hashes are inconsistent.");
  }
  try {
    assertTemplateParity(
      snapshot.sourceWorkflow,
      snapshot.workflow,
      receipt.slots as TemplateSlot[],
    );
  } catch (error) {
    throw runtimeError(
      "compilation-mismatch",
      "Compiler-issued candidate differs outside its declared slots.",
      error,
    );
  }
  const declaredArtifacts = validateDeclaredArtifacts(snapshot.declaredArtifacts);
  let modelManifest: WorkflowModelDependencyManifest | undefined;
  if (snapshot.modelManifest !== undefined) {
    try {
      /* An adapter-capable package's manifest carries its Run's adapter row; the check is compile's own (workflow-adapter-overlay.ts). */
      modelManifest = assertCompiledModelManifest(snapshot.modelManifest, {
        sourceWorkflow: snapshot.sourceWorkflow,
        workflow: snapshot.workflow,
        adapterSlots: parseCompiledAdapterSlots(snapshot.adapterSlots),
      });
    } catch (error) {
      throw runtimeError(
        "compilation-mismatch",
        "Compiler-issued model manifest is malformed or differs from its source/candidate graphs.",
        error,
      );
    }
  }
  const resource = validateResourceSource(resourceSource);
  const slots = validateSlots(receipt.slots.map((slot) => ({
    name: slot.name,
    path: [...slot.path],
    expected: slot.expected as JsonValue,
  })));
  return {
    packagePayload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      packageId,
      revisionId,
      rawSourceSha256,
      sourceGraphSha256,
      declaredArtifacts: declaredArtifacts as unknown as JsonValue,
      ...(modelManifest
        ? { modelManifest: modelManifest as unknown as JsonValue }
        : {}),
      ...(resource ? { resource } : {}),
    },
    bindingsPayload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      slots,
    },
    candidatePayload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      reason: "Candidate graph compiled, but the execution engine has not accepted it.",
      candidateGraphSha256,
      candidateGraph: snapshot.workflow as unknown as GenerationReceiptJsonObject,
    },
    ...(modelManifest ? { modelManifest } : {}),
  };
}

function requireAccepted(
  checkpoint: WorkflowPackageRuntimeCheckpoint,
  promptIdValue: string,
): Extract<WorkflowPackageSubmittedCheckpoint, { state: "present" }> {
  const promptId = requiredText(promptIdValue, "promptId", "invalid-input");
  if (checkpoint.submitted.state !== "present") {
    throw runtimeError("receipt-corrupt", "Workflow Package graph has not been accepted yet.");
  }
  if (checkpoint.submitted.promptId !== promptId) {
    throw runtimeError("prompt-mismatch", "Workflow Package prompt id conflicts with accepted submission.");
  }
  return checkpoint.submitted;
}

function durableEvidence(value: JsonValue | undefined): JsonValue | undefined {
  if (value === undefined) return undefined;
  let snapshot: JsonValue;
  try {
    snapshot = structuredClone(value);
    stableJsonSha256(snapshot);
  } catch (error) {
    throw runtimeError("invalid-input", "Failure evidence must be stable plain JSON.", error);
  }
  if (snapshot !== null && typeof snapshot === "object" && !Array.isArray(snapshot)) {
    const result = { ...snapshot };
    delete result.checkedAt;
    return result;
  }
  return snapshot;
}

export function readWorkflowPackageRuntimeCheckpoint(input: {
  readonly runId: string;
  readonly evidenceEpoch: string;
}): WorkflowPackageRuntimeCheckpoint {
  return readCore(input).checkpoint;
}

function assertPreparedCompilationCore(
  input: AssertWorkflowPackagePreparedCompilationInput,
): { compiled: ValidatedCompilation; core: ReceiptCore } {
  const compiled = validateIssuedCompilation(input.compilation, input.resource);
  const core = readCore(input);
  exactJson(
    core.packagePayload,
    compiled.packagePayload,
    "Prepared Workflow Package identity",
    "compilation-mismatch",
  );
  exactJson(
    core.bindingsPayload,
    compiled.bindingsPayload,
    "Prepared Workflow Package slots",
    "compilation-mismatch",
  );
  exactJson(
    core.candidatePayload,
    compiled.candidatePayload,
    "Prepared Workflow Package candidate graph",
    "compilation-mismatch",
  );
  return { compiled, core };
}

/**
 * Read-only final guard for the exact compiler capability immediately before
 * `/prompt`. It never appends, promotes, queues, or changes lifecycle state.
 */
export function assertWorkflowPackagePreparedCompilation(
  input: AssertWorkflowPackagePreparedCompilationInput,
): WorkflowPackageRuntimeCheckpoint {
  const checkpoint = assertPreparedCompilationCore(input).core.checkpoint;
  requiredInputReferences(checkpoint);
  return checkpoint;
}

/** Promote only the exact compiler-issued candidate after queue acceptance. */
export function recordWorkflowPackageSubmittedGraphAccepted(
  input: RecordWorkflowPackageSubmittedGraphAcceptedInput,
): AppendGenerationReceiptEvidenceResult {
  const { compiled, core } = assertPreparedCompilationCore(input);
  requiredInputReferences(core.checkpoint);
  const promptId = requiredText(input.promptId, "promptId", "invalid-input");
  if (
    core.checkpoint.submitted.state === "present"
    && core.checkpoint.submitted.promptId !== promptId
  ) {
    throw runtimeError("prompt-mismatch", "Accepted Workflow Package prompt id cannot change.");
  }
  const candidate = graphFromPayload(
    compiled.candidatePayload,
    "candidateGraphSha256",
    "candidateGraph",
    "compiler-issued candidate",
  );
  const modelVerification = exactModelVerification(
    input.modelVerification,
    compiled.modelManifest,
    "invalid-input",
  );
  return appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: input.evidenceEpoch,
    eventKey: "submitted-graph:accepted",
    link: "submitted-graph",
    state: "present",
    recordedAt: input.recordedAt,
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      promptId,
      graphSha256: candidate.graphSha256,
      graph: candidate.graph,
      ...(modelVerification
        ? { modelVerification: modelVerification as unknown as JsonValue }
        : {}),
    },
  });
}

/** Seal present execution only when history exposes the accepted graph exactly. */
export function recordWorkflowPackageExecutedGraphPresent(
  input: RecordWorkflowPackageExecutedGraphPresentInput,
): AppendGenerationReceiptEvidenceResult {
  const checkpoint = readCore(input).checkpoint;
  const submitted = requireAccepted(checkpoint, input.promptId);
  const graph = jsonObject(input.graph, "executed Workflow Package graph");
  const graphSha256 = stableJsonSha256(graph);
  if (Object.keys(graph).length === 0 || graphSha256 !== submitted.graphSha256) {
    throw runtimeError(
      "graph-mismatch",
      "Executed Workflow Package graph hash differs from the accepted submission.",
    );
  }
  return appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: input.evidenceEpoch,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "present",
    recordedAt: input.recordedAt,
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      promptId: submitted.promptId,
      graphSha256,
      graph,
    },
  });
}

/**
 * Seal only positive terminal failure evidence. History unavailable/missing is
 * deliberately not representable here; callers keep that observation pending.
 */
export function recordWorkflowPackageExecutedGraphFailure(
  input: RecordWorkflowPackageExecutedGraphFailureInput,
): AppendGenerationReceiptEvidenceResult {
  const checkpoint = readCore(input).checkpoint;
  const submitted = requireAccepted(checkpoint, input.promptId);
  if (!POSITIVE_EXECUTION_FAILURES.has(input.failureKind)) {
    throw runtimeError(
      "invalid-failure",
      "Transient unavailable or missing history must remain pending, not become terminal evidence.",
    );
  }
  const reason = requiredText(input.reason, "execution failure reason", "invalid-failure");
  const evidence = durableEvidence(input.evidence);
  return appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: input.evidenceEpoch,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "failed",
    recordedAt: input.recordedAt,
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      promptId: submitted.promptId,
      failureKind: input.failureKind,
      reason,
      ...(evidence === undefined ? {} : { evidence }),
    },
  });
}

function declaredArtifactFor(input: {
  checkpoint: WorkflowPackageRuntimeCheckpoint;
  direction: "input" | "output";
  role: string;
  mediaKind: string;
  cardinality: WorkflowDeclaredArtifactCardinality;
}): WorkflowDeclaredArtifact {
  const declaration = input.checkpoint.declaredArtifacts.find(
    (artifact) => artifact.direction === input.direction && artifact.id === input.role,
  );
  if (!declaration) {
    throw runtimeError(
      "artifact-role-mismatch",
      `Workflow Package ${input.direction} role ${input.role} is not declared.`,
    );
  }
  if (input.mediaKind !== declaration.mediaKind) {
    throw runtimeError(
      "artifact-role-mismatch",
      `Workflow Package ${input.direction} role ${input.role} requires media kind ${declaration.mediaKind}.`,
    );
  }
  if (input.cardinality !== declaration.cardinality) {
    throw runtimeError(
      "artifact-role-mismatch",
      `Workflow Package ${input.direction} role ${input.role} requires cardinality ${declaration.cardinality}.`,
    );
  }
  return declaration;
}

function exactDeclaredInputSlot(
  declaration: WorkflowDeclaredArtifact,
  slots: readonly GenerationReceiptDeclaredSlot[],
  code: WorkflowPackageRuntimeErrorCode,
): GenerationReceiptDeclaredSlot & { expected: string } {
  if (!declaration.slotId) {
    throw runtimeError(
      code,
      `Workflow Package input role ${declaration.id} has no structural Declared Slot mapping.`,
    );
  }
  const matches = slots.filter((slot) => slot.name === declaration.slotId);
  if (matches.length !== 1 || typeof matches[0].expected !== "string") {
    throw runtimeError(
      code,
      `Workflow Package input role ${declaration.id} does not resolve to one text Declared Slot.`,
    );
  }
  return matches[0] as GenerationReceiptDeclaredSlot & { expected: string };
}

function requiredInputReferences(
  input: Pick<WorkflowPackageRuntimeCheckpoint, "runId" | "declaredArtifacts" | "inputs">,
  code: WorkflowPackageRuntimeErrorCode = "artifact-provenance-unsupported",
): GenerationReceiptArtifactBindingReference[] {
  const references: GenerationReceiptArtifactBindingReference[] = [];
  for (const declaration of input.declaredArtifacts.filter(
    (artifact) => artifact.direction === "input",
  )) {
    const bindings = input.inputs.filter(
      (binding) => binding.role === declaration.id,
    );
    const present = bindings.filter(
      (binding) => binding.state === "present" && binding.identity,
    );
    const complete = declaration.cardinality === "one"
      ? bindings.length === 1
        && present.length === 1
        && present[0].ordinal === 0
      : bindings.length > 0 && bindings.length === present.length;
    if (!complete) {
      throw runtimeError(
        code,
        `Workflow Package input role ${declaration.id} must be receipt-bound before output settlement.`,
      );
    }
    for (const binding of present) {
      references.push({
        runId: input.runId,
        bindingId: binding.bindingId,
        artifactId: binding.identity!.artifactId,
      });
    }
  }
  return references.sort((left, right) => left.bindingId.localeCompare(right.bindingId));
}

function outputRelationshipEvidence(
  checkpoint: WorkflowPackageRuntimeCheckpoint,
  bindingId: string,
): {
  producer: GenerationReceiptArtifactProducerEvidence;
  derivedFrom: GenerationReceiptArtifactDerivationEvidence;
} {
  // `derivedFrom` records the Run's declared input-binding relationship. It
  // does not by itself prove which shared-path bytes ComfyUI asynchronously
  // consumed; that requires a Run-owned immutable input lifecycle.
  const inputs = requiredInputReferences(checkpoint);
  return {
    producer: {
      state: "present" as const,
      runId: checkpoint.runId,
      bindingId,
    },
    derivedFrom: inputs.length > 0
      ? { state: "present" as const, artifacts: inputs }
      : {
          state: "not-applicable" as const,
          reason: "Workflow Package declares no declared input artifacts.",
        },
  };
}

/** Record one pre-submit input identity and its exact Declared Slot selector. */
export function recordWorkflowPackageInputArtifactPresent(
  input: RecordWorkflowPackageInputArtifactPresentInput,
): AppendGenerationReceiptEvidenceResult {
  const checkpoint = readCore(input).checkpoint;
  const declaration = declaredArtifactFor({
    checkpoint,
    direction: "input",
    role: input.role,
    mediaKind: input.mediaKind,
    cardinality: input.cardinality,
  });
  if (checkpoint.submitted.state !== "pending" || checkpoint.executed.state !== "pending") {
    throw runtimeError(
      "artifact-provenance-unsupported",
      `Workflow Package input role ${declaration.id} must be bound before the graph is accepted.`,
    );
  }
  if (
    !SHA256.test(input.artifact.sha256)
    || !Number.isSafeInteger(input.artifact.byteLength)
    || input.artifact.byteLength < 0
  ) {
    throw runtimeError("invalid-input", "Input artifact identity is malformed.");
  }
  const locator = input.artifact.locator;
  if (!isCanonicalWorkflowPackageInputRef(locator)) {
    throw runtimeError(
      "invalid-input",
      "Workflow Package input artifact locator must be a valid ComfyUI input ref in canonical form.",
    );
  }
  const slot = exactDeclaredInputSlot(
    declaration,
    checkpoint.slots,
    "artifact-provenance-unsupported",
  );
  if (workflowPackageInputSelector(locator) !== slot.expected) {
    throw runtimeError(
      "artifact-provenance-unsupported",
      `Workflow Package input role ${declaration.id} locator differs from its exact Declared Slot.`,
    );
  }
  const bindingId = generationReceiptArtifactBindingId({
    link: "input-artifact",
    role: declaration.id,
    ordinal: 0,
  });
  const producer = input.producer ?? {
    state: "missing" as const,
    reason: "No producing Run receipt was claimed for this source artifact.",
  };
  const derivedFrom = input.derivedFrom ?? {
    state: "not-applicable" as const,
    reason: "This binding is source evidence introduced into the current Run.",
  };
  const existing = checkpoint.inputs.find(
    (binding) => binding.bindingId === bindingId,
  );
  if (existing?.state === "present" && existing.identity) {
    // Atomic preparation owns the binding under `initial:input-artifact`.
    // Appending the recorder's normal artifact event for the same terminal
    // binding would make the immutable fold corrupt, so exact replay returns
    // that initial event and every differing claim fails closed.
    const exactReplay =
      existing.contractVersion === GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION
      && existing.direction === "input"
      && existing.role === declaration.id
      && existing.ordinal === 0
      && existing.mediaKind === declaration.mediaKind
      && existing.identity.artifactId === `sha256:${input.artifact.sha256}`
      && existing.identity.sha256 === input.artifact.sha256
      && existing.identity.byteLength === input.artifact.byteLength
      && stableJsonSha256(existing.identity.locator) === stableJsonSha256({
        filename: locator.filename,
        subfolder: locator.subfolder,
        type: locator.type,
      })
      && stableJsonSha256(existing.producer) === stableJsonSha256(producer)
      && stableJsonSha256(existing.derivedFrom) === stableJsonSha256(derivedFrom);
    if (exactReplay) {
      return { event: existing.latestEvent, inserted: false };
    }
    throw runtimeError(
      "artifact-provenance-unsupported",
      `Workflow Package input role ${declaration.id} is already receipt-bound to a different exact input artifact.`,
    );
  }
  return appendGenerationReceiptArtifact({
    runId: input.runId,
    evidenceEpoch: input.evidenceEpoch,
    link: "input-artifact",
    role: declaration.id,
    ordinal: 0,
    mediaKind: declaration.mediaKind,
    state: "present",
    artifact: {
      sha256: input.artifact.sha256,
      byteLength: input.artifact.byteLength,
      locator: {
        filename: locator.filename,
        subfolder: locator.subfolder,
        type: locator.type,
      },
    },
    producer,
    derivedFrom,
    recordedAt: input.recordedAt,
  });
}

function declaredOutputFor(
  input: WorkflowPackageOutputBindingBase,
): {
  checkpoint: WorkflowPackageRuntimeCheckpoint;
  declaration: WorkflowDeclaredArtifact;
  bindingId: string;
} {
  const checkpoint = readCore(input).checkpoint;
  requireAccepted(checkpoint, input.promptId);
  if (checkpoint.executed.state !== "present") {
    throw runtimeError(
      "receipt-corrupt",
      "Workflow Package output cannot settle before its exact executed graph is present.",
    );
  }
  const declaration = declaredArtifactFor({
    checkpoint,
    direction: "output",
    role: input.role,
    mediaKind: input.mediaKind,
    cardinality: input.cardinality,
  });
  const bindingId = generationReceiptArtifactBindingId({
    link: "output-artifact",
    role: declaration.id,
    ordinal: 0,
  });
  return { checkpoint, declaration, bindingId };
}

export function recordWorkflowPackageOutputArtifactPresent(
  input: RecordWorkflowPackageOutputArtifactPresentInput,
): AppendGenerationReceiptEvidenceResult {
  const { checkpoint, declaration, bindingId } = declaredOutputFor(input);
  if (
    !SHA256.test(input.artifact.sha256)
    || !Number.isSafeInteger(input.artifact.byteLength)
    || input.artifact.byteLength < 0
  ) {
    throw runtimeError("invalid-input", "Output artifact identity is malformed.");
  }
  const locator = input.artifact.locator;
  if (
    badRef(locator)
    || locator.type !== "output"
    || typeof locator.subfolder !== "string"
  ) {
    throw runtimeError("invalid-input", "Output artifact locator must be a durable ComfyUI output ref.");
  }
  return appendGenerationReceiptArtifact({
    runId: input.runId,
    evidenceEpoch: input.evidenceEpoch,
    link: "output-artifact",
    role: declaration.id,
    ordinal: 0,
    mediaKind: declaration.mediaKind,
    state: "present",
    artifact: {
      sha256: input.artifact.sha256,
      byteLength: input.artifact.byteLength,
      locator: {
        filename: locator.filename,
        subfolder: locator.subfolder,
        type: locator.type,
      },
    },
    ...outputRelationshipEvidence(checkpoint, bindingId),
    recordedAt: input.recordedAt,
  });
}

export function recordWorkflowPackageOutputArtifactFailure(
  input: RecordWorkflowPackageOutputArtifactFailureInput,
): AppendGenerationReceiptEvidenceResult {
  const { checkpoint, declaration, bindingId } = declaredOutputFor(input);
  const reason = requiredText(input.reason, "output artifact failure reason", "invalid-failure");
  return appendGenerationReceiptArtifact({
    runId: input.runId,
    evidenceEpoch: input.evidenceEpoch,
    link: "output-artifact",
    role: declaration.id,
    ordinal: 0,
    mediaKind: declaration.mediaKind,
    state: "failed",
    reason,
    ...(input.evidence === undefined
      ? {}
      : { evidence: durableEvidence(input.evidence) as JsonValue }),
    ...outputRelationshipEvidence(checkpoint, bindingId),
    recordedAt: input.recordedAt,
  });
}
