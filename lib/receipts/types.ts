import type {AttentionObservation} from "./prism-attention";
import type {PrismFaceStopDecision} from "./prism-face-stop";
import type { PrismFaceObservation } from "./prism-face-observation";
import type { ExecutionMemoryPayload } from "@/lib/receipts/execution-memory";

/** Serializable domain types shared by receipt writers and Glass Box readers. */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export const GENERATION_RECEIPT_SCHEMA_VERSION = 1 as const;
export const GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION = 1 as const;
/**
 * Additive contract used only by role-bound artifact events. The event envelope
 * remains schema v1 and the fixed receipt chain remains unchanged.
 */
export const GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION = 2 as const;

/** The fixed evidence chain every Generation Receipt projects, in display order. */
export const GENERATION_RECEIPT_LINKS = [
  "intent",
  "workflow-package",
  "declared-bindings",
  "submitted-graph",
  "executed-graph",
  "input-artifact",
  "output-artifact",
  "measurements",
  "human-verdict",
] as const;

export type GenerationReceiptLink = (typeof GENERATION_RECEIPT_LINKS)[number];

export const GENERATION_RECEIPT_STATES = [
  "present",
  "missing",
  "not-applicable",
  "failed",
  "not-run",
] as const;

export type GenerationReceiptState = (typeof GENERATION_RECEIPT_STATES)[number];

export interface GenerationReceiptEvidence {
  state: GenerationReceiptState;
  /**
   * JSON is the ledger's serialization boundary. Runtime validation applies
   * the fixed, versioned payload contract for `link` before this is persisted
   * or trusted; `present` is never a generic unvalidated JSON claim.
   */
  payload?: JsonValue;
}

export type GenerationReceiptJsonObject = { [key: string]: JsonValue };

export type GenerationReceiptIntentPayload = GenerationReceiptJsonObject & {
  contractVersion: typeof GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION;
};

/** Immutable domain source captured by a generic Workflow Package Run. */
export type GenerationReceiptWorkflowPackageResource = GenerationReceiptJsonObject & {
  type: string;
  id: string;
  sourceSnapshot: GenerationReceiptJsonObject;
  sourceSha256: string;
};

export type GenerationReceiptWorkflowPackagePayload = GenerationReceiptJsonObject & {
  contractVersion: typeof GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION;
  packageId: string;
  revisionId: string;
  rawSourceSha256: string;
  sourceGraphSha256: string;
  /** Additive for generic packages; older package receipts may not have it. */
  resource?: GenerationReceiptWorkflowPackageResource;
};

export interface GenerationReceiptDeclaredSlot {
  name: string;
  path: (string | number)[];
  expected: JsonValue;
  [key: string]: JsonValue;
}

export interface GenerationReceiptDeclaredBindingsPayload {
  contractVersion: typeof GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION;
  slots: GenerationReceiptDeclaredSlot[];
  [key: string]: JsonValue;
}

export interface GenerationReceiptGraphPayload {
  contractVersion: typeof GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION;
  graphSha256: string;
  graph: GenerationReceiptJsonObject;
  [key: string]: JsonValue;
}

export interface GenerationReceiptArtifactPayload {
  contractVersion: typeof GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION;
  artifactId: string;
  sha256: string;
  byteLength: number;
  mediaKind: string;
  locator: GenerationReceiptJsonObject;
  [key: string]: JsonValue;
}

export type GenerationReceiptArtifactLink = "input-artifact" | "output-artifact";
export type GenerationReceiptArtifactDirection = "input" | "output";

export type GenerationReceiptArtifactProducerEvidence =
  | {
      state: "present";
      runId: string;
      bindingId: string;
      [key: string]: JsonValue;
    }
  | {
      state: "missing" | "not-applicable";
      reason: string;
      [key: string]: JsonValue;
    };

/** A content-addressed reference to one artifact binding in another receipt. */
export interface GenerationReceiptArtifactBindingReference {
  runId: string;
  bindingId: string;
  artifactId: string;
  [key: string]: JsonValue;
}

export type GenerationReceiptArtifactDerivationEvidence =
  | {
      state: "present";
      artifacts: GenerationReceiptArtifactBindingReference[];
      [key: string]: JsonValue;
    }
  | {
      state: "missing" | "not-applicable";
      reason: string;
      [key: string]: JsonValue;
    };

// `derivedFrom` is a receipt relationship between declared artifact bindings.
// It is not, by itself, proof that an external runtime consumed those exact
// bytes; that stronger claim also requires an immutable input-lifecycle guard.

/**
 * One role + ordinal binding. The surrounding event state decides whether the
 * exact artifact identity or a non-terminal/failed reason is required.
 */
export interface GenerationReceiptArtifactPayloadV2Base {
  contractVersion: typeof GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION;
  bindingId: string;
  role: string;
  ordinal: number;
  /** Expected/observed media kind is snapshotted even when bytes are unavailable. */
  mediaKind: string;
  producer: GenerationReceiptArtifactProducerEvidence;
  derivedFrom: GenerationReceiptArtifactDerivationEvidence;
  [key: string]: JsonValue;
}

export interface GenerationReceiptArtifactPresentPayloadV2
  extends GenerationReceiptArtifactPayloadV2Base {
  artifactId: string;
  sha256: string;
  byteLength: number;
  locator: GenerationReceiptJsonObject;
}

export interface GenerationReceiptArtifactUnavailablePayloadV2
  extends GenerationReceiptArtifactPayloadV2Base {
  reason: string;
}

export type GenerationReceiptArtifactPayloadV2 =
  | GenerationReceiptArtifactPresentPayloadV2
  | GenerationReceiptArtifactUnavailablePayloadV2;

export interface GenerationReceiptMeasurement {
  instrument: { id: string; version: string; [key: string]: JsonValue };
  name: string;
  value: JsonValue;
  /** Explicitly null/object when the instrument has no additional limit. */
  visibilityLimits: JsonValue;
  [key: string]: JsonValue;
}

export interface GenerationReceiptMeasurementsPayload {
  contractVersion: typeof GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION;
  artifactSha256: string;
  measurements: GenerationReceiptMeasurement[];
  [key: string]: JsonValue;
}

export interface GenerationReceiptVerdictPayload {
  contractVersion: typeof GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION;
  artifactSha256: string;
  verdict: string;
  actor: string;
  note?: string | null;
  [key: string]: JsonValue | undefined;
}

export interface GenerationReceiptPresentPayloadByLink {
  intent: GenerationReceiptIntentPayload;
  "workflow-package": GenerationReceiptWorkflowPackagePayload;
  "declared-bindings": GenerationReceiptDeclaredBindingsPayload;
  "submitted-graph": GenerationReceiptGraphPayload;
  "executed-graph": GenerationReceiptGraphPayload;
  "input-artifact": GenerationReceiptArtifactPayload | GenerationReceiptArtifactPresentPayloadV2;
  "output-artifact": GenerationReceiptArtifactPayload | GenerationReceiptArtifactPresentPayloadV2;
  measurements: GenerationReceiptMeasurementsPayload | ExecutionMemoryPayload | PrismFaceObservation;
  "human-verdict": GenerationReceiptVerdictPayload;
}

export type GenerationReceiptInitialEvidence = Partial<
  Record<GenerationReceiptLink, GenerationReceiptEvidence>
>;

/**
 * Semantically stable content covered by eventId. recordedAt is deliberately
 * outside this envelope so a crash retry with the same eventKey is idempotent.
 */
export interface GenerationReceiptEventContent {
  schemaVersion: number;
  runId: string;
  evidenceEpoch: string;
  eventKey: string;
  link: GenerationReceiptLink;
  state: GenerationReceiptState;
  payloadSha256: string;
}

export interface GenerationReceiptEvent extends GenerationReceiptEventContent {
  /** SHA-256 of the canonical GenerationReceiptEventContent. */
  eventId: string;
  /** Global SQLite insertion order. It is never rewritten or reused. */
  sequence: number;
  payload: JsonValue;
  recordedAt: string;
}

export interface GenerationReceiptRun {
  id: string;
  kind: string;
  status: string;
  projectId: string;
  shotId: string | null;
  stage: string | null;
  parentId: string | null;
  promptId: string | null;
  /** Durable lifecycle failure context, even when later receipt links are absent. */
  lastError: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface GenerationReceiptLinkProjection {
  link: GenerationReceiptLink;
  state: GenerationReceiptState;
  /** False only when the projection had to expose missing legacy evidence. */
  explicit: boolean;
  latestEvent: GenerationReceiptEvent | null;
}

export type GenerationReceiptLinksProjection = Record<
  GenerationReceiptLink,
  GenerationReceiptLinkProjection
>;

export interface GenerationReceiptArtifactIdentityProjection {
  artifactId: string;
  sha256: string;
  byteLength: number;
  mediaKind: string;
  locator: GenerationReceiptJsonObject;
}

/** One folded artifact binding; v1 evidence deliberately leaves role/provenance unknown. */
export interface GenerationReceiptArtifactBindingProjection {
  direction: GenerationReceiptArtifactDirection;
  bindingId: string;
  contractVersion: 1 | typeof GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION;
  role: string | null;
  ordinal: number | null;
  mediaKind: string;
  state: GenerationReceiptState;
  identity: GenerationReceiptArtifactIdentityProjection | null;
  producer: GenerationReceiptArtifactProducerEvidence;
  derivedFrom: GenerationReceiptArtifactDerivationEvidence;
  latestEvent: GenerationReceiptEvent;
}

export interface GenerationReceiptArtifactsProjection {
  inputs: GenerationReceiptArtifactBindingProjection[];
  outputs: GenerationReceiptArtifactBindingProjection[];
}

export type GenerationReceiptReadStatus =
  | "available"
  | "legacy-unreceipted"
  | "unavailable";

export type GenerationReceiptUnavailableReason =
  | "database-missing"
  | "schema-missing"
  | "run-not-found"
  | "receipt-corrupt"
  | "read-failed";

/** Pure read model consumed by the future Glass Box. */
export interface GenerationReceiptProjection {
  status: GenerationReceiptReadStatus;
  runId: string;
  run: GenerationReceiptRun | null;
  evidenceEpoch: string | null;
  links: GenerationReceiptLinksProjection;
  /** Role-bound artifacts folded independently of the legacy latest-per-link view. */
  artifacts: GenerationReceiptArtifactsProjection;
  /** Additive execution evidence; absent in older cached projections, empty when none was recorded. */
  memoryObservations?: ExecutionMemoryPayload[];
  /** Explicit opted-in callback instrument facts, independent of output readiness. */
  faceObservations?: PrismFaceObservation[];
  attentionObservations?: AttentionObservation[];
  faceStopDecisions?: PrismFaceStopDecision[];
  /** Every persisted event, oldest first; latest-per-link is projected above. */
  history: GenerationReceiptEvent[];
  unavailableReason: GenerationReceiptUnavailableReason | null;
  message: string | null;
}

export const GENERATION_RECEIPT_INITIAL_STATES: Readonly<
  Record<GenerationReceiptLink, GenerationReceiptState>
> = {
  intent: "missing",
  "workflow-package": "missing",
  "declared-bindings": "missing",
  "submitted-graph": "not-run",
  "executed-graph": "not-run",
  "input-artifact": "missing",
  "output-artifact": "not-run",
  measurements: "not-run",
  "human-verdict": "not-run",
};

export function generationReceiptEventContent(input: {
  schemaVersion?: number;
  runId: string;
  evidenceEpoch: string;
  eventKey: string;
  link: GenerationReceiptLink;
  state: GenerationReceiptState;
  payloadSha256: string;
}): GenerationReceiptEventContent {
  return {
    schemaVersion: input.schemaVersion ?? GENERATION_RECEIPT_SCHEMA_VERSION,
    runId: input.runId,
    evidenceEpoch: input.evidenceEpoch,
    eventKey: input.eventKey,
    link: input.link,
    state: input.state,
    payloadSha256: input.payloadSha256,
  };
}

/**
 * Stable JSON text for durable payload storage. In addition to sorted object
 * keys, this preserves JSON's `-0` literal, which JSON.stringify normalizes to
 * `0` and would otherwise fail the receipt hash on readback.
 */
export function canonicalReceiptJson(value: JsonValue): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") return Object.is(value, -0) ? "-0" : JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalReceiptJson).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalReceiptJson(value[key])}`)
    .join(",")}}`;
}
