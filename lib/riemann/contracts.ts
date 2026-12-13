/**
 * Riemann Engine (ZRE) domain contracts — pure, browser-safe, no Node/Next side effects.
 *
 * Owners: docs/riemann/06-api-and-data-contracts.md (transport/schema), 05-container-format-v1.md (wire bytes),
 * 02-architecture-and-ownership.md (states/resources). This module is the single TypeScript source of those
 * identities, states and reason codes; the container, store, routes, CLI and UI import it rather than restating it.
 *
 * Invariants held here:
 *  - Resource IDs are canonical lowercase UUID v4; SHA-256 values are 64 lowercase hex characters.
 *  - Byte counts and durations cross JSON as canonical unsigned decimal strings (no sign, exponent, fraction or
 *    leading zero except "0") within SQLite's signed 64-bit range, parsed to bigint — never compared as floats.
 *  - A missing measurement is null, never 0; an evidence dimension that did not run is "not_run", never coerced.
 */

export const RIEMANN_API_VERSION = "riemann-api/v1" as const;
export const RIEMANN_RUN_SPEC_SCHEMA = "riemann-run-spec/v1" as const;
export const RIEMANN_RUN_VIEW_SCHEMA = "riemann-run-view/v1" as const;
export const RIEMANN_RECEIPT_SCHEMA = "riemann-receipt/v1" as const;

export type Uuid = string;
export type Sha256 = string;
/** Canonical unsigned decimal string. */
export type Count = string;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const COUNT = /^(0|[1-9][0-9]{0,18})$/;
/** SQLite INTEGER is signed 64-bit. */
/** BigInt() rather than a bigint literal: the repository tsconfig targets ES2017. */
export const MAX_COUNT = BigInt("9223372036854775807");

export function isUuid(value: unknown): value is Uuid {
  return typeof value === "string" && UUID_V4.test(value);
}

export function isSha256(value: unknown): value is Sha256 {
  return typeof value === "string" && SHA256_HEX.test(value);
}

export function isCount(value: unknown): value is Count {
  return typeof value === "string" && COUNT.test(value) && BigInt(value) <= MAX_COUNT;
}

/** Parses a canonical Count; throws on anything else (including numbers — a JSON number is not a Count). */
export function parseCount(value: unknown, field = "count"): bigint {
  if (!isCount(value)) throw new RiemannContractError("SPEC_INVALID", `${field} must be a canonical unsigned decimal string.`);
  return BigInt(value);
}

/** Formats a nonnegative integer as a Count with a checked bound. Accepts bigint or a safe integer number. */
export function toCount(value: bigint | number, field = "count"): Count {
  const big = typeof value === "bigint" ? value : Number.isSafeInteger(value) ? BigInt(value) : null;
  if (big === null || big < BigInt(0) || big > MAX_COUNT) {
    throw new RiemannContractError("SPEC_INVALID", `${field} is not a representable nonnegative integer.`);
  }
  return big.toString(10);
}

// ---------------------------------------------------------------------------------------------------------------
// Evidence, run state and stage

export const EVIDENCE_STATES = ["not_applicable", "not_run", "passed", "failed", "unavailable"] as const;
export type EvidenceState = (typeof EVIDENCE_STATES)[number];

export const RUN_STATES = [
  "requested", "queued", "claimed", "running", "finalizing", "completed", "refused", "failed", "cancelled",
] as const;
export type RunState = (typeof RUN_STATES)[number];
export const TERMINAL_RUN_STATES: ReadonlySet<RunState> = new Set(["completed", "refused", "failed", "cancelled"]);
export const ACTIVE_RUN_STATES: ReadonlySet<RunState> = new Set(["requested", "queued", "claimed", "running", "finalizing"]);

/**
 * Legal persisted transitions. "Cancelling" is NOT a state: it is derived for display from stopRequested while the
 * run is claimed/running/finalizing (02-architecture §4). Terminal states have no successors and are never reopened.
 */
const RUN_TRANSITIONS: Readonly<Record<RunState, readonly RunState[]>> = {
  requested: ["queued", "refused"],
  queued: ["claimed", "cancelled", "refused"],
  claimed: ["running", "refused", "failed", "cancelled"],
  running: ["finalizing", "failed", "cancelled"],
  finalizing: ["completed", "failed", "cancelled"],
  completed: [],
  refused: [],
  failed: [],
  cancelled: [],
};

export function isRunState(value: unknown): value is RunState {
  return typeof value === "string" && (RUN_STATES as readonly string[]).includes(value);
}

export function canTransition(from: RunState, to: RunState): boolean {
  return RUN_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: RunState, to: RunState): void {
  if (!canTransition(from, to)) {
    throw new RiemannContractError("STALE_REVISION", `Run state cannot move from ${from} to ${to}.`);
  }
}

/** Display state: a pending stop on an active, launched run reads as "cancelling"; the persisted state is unchanged. */
export function displayRunState(state: RunState, stopRequested: boolean): RunState | "cancelling" {
  return stopRequested && (state === "claimed" || state === "running" || state === "finalizing") ? "cancelling" : state;
}

/** Existing cockpit_jobs JobStatus each domain state maps to (06 §5). The ledger enum itself is unchanged. */
export const LEDGER_STATUS_FOR_RUN_STATE: Readonly<Record<RunState, string>> = {
  requested: "admitting",
  queued: "queued",
  claimed: "claimed",
  running: "running",
  finalizing: "running",
  completed: "succeeded",
  refused: "failed",
  failed: "failed",
  cancelled: "stopped",
};

export const STAGES = [
  "preflight", "compressing", "encrypting", "decrypting", "decoding", "verifying", "benchmarking", "publishing",
] as const;
export type Stage = (typeof STAGES)[number];

export const OPERATIONS = ["pack", "verify", "restore", "benchmark", "proof-check"] as const;
export type Operation = (typeof OPERATIONS)[number];

export const ARTIFACT_KINDS = [
  "opaque-source", "forensic-export", "zre", "zre-age", "restored-file", "benchmark-report", "proof-report",
] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export const EXECUTION_CLASSES = ["cpu", "cuda"] as const;
/** What actually executes. Distinct from cockpit_jobs.job_class, which selects the serialized shared lane. */
export type ExecutionClass = (typeof EXECUTION_CLASSES)[number];

// ---------------------------------------------------------------------------------------------------------------
// Codecs (production v1 allowlist only; research providers live in a separate registry and never map here)

export const PRODUCTION_CODEC_IDS = ["raw/v1", "zstd/v1"] as const;
export type ProductionCodecId = (typeof PRODUCTION_CODEC_IDS)[number];
export const ZSTD_LEVELS = [1, 3, 9] as const;
export type ZstdLevel = (typeof ZSTD_LEVELS)[number];

/** API codec id -> the exact `encoding.codec` string of the v1 manifest. */
export const MANIFEST_CODEC_FOR: Readonly<Record<ProductionCodecId, "raw" | "zstd">> = {
  "raw/v1": "raw",
  "zstd/v1": "zstd",
};

export function isProductionCodecId(value: unknown): value is ProductionCodecId {
  return typeof value === "string" && (PRODUCTION_CODEC_IDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------------------------------------------
// Records

export interface ArtifactRef {
  artifactId: Uuid;
  sha256: Sha256;
  byteLength: Count;
  kind: ArtifactKind;
  owner: "riemann" | "studio" | "forensics";
}

export interface CodecSpec {
  codecId: ProductionCodecId;
  /** null only for raw/v1; initial Zstd default 3. */
  level: ZstdLevel | null;
  chunkRawBytes: Count;
  transformId: "identity/v1";
}

export interface BudgetSpec {
  profileId: string;
  maxExpandedBytes: Count;
  maxRssBytes: Count;
  maxScratchBytes: Count;
  maxElapsedSeconds: number;
  threads: number;
}

export interface ToolPin {
  providerId: string;
  version: string;
  sourceRevision: string;
  executableSha256: Sha256;
  environmentSha256: Sha256;
}

export interface FrozenRunSpec {
  schema: typeof RIEMANN_RUN_SPEC_SCHEMA;
  operation: Operation;
  input: ArtifactRef | null;
  datasetRevisionId: Uuid | null;
  experimentRevisionId: Uuid | null;
  codec: CodecSpec | null;
  /** `age-mlkem768x25519/v1` (upstream age's hybrid post-quantum mode) is additive, 2026-12-02. */
  envelope: { profileId: "age-x25519/v1" | "age-mlkem768x25519/v1"; recipientIds: Uuid[] } | null;
  decryptionIdentityId: Uuid | null;
  budget: BudgetSpec;
  providers: ToolPin[];
  executionClass: ExecutionClass;
  implementationCommit: string;
  implementationTreeSha: string;
  sourceManifestSha256: Sha256;
}

export interface RiemannError {
  code: RiemannErrorCode;
  /** Safe, concrete explanation; never raw child stderr, host paths or secrets. */
  message: string;
  retryable: boolean;
  retryAfterMs: number | null;
  stage: Stage | null;
  details: Record<string, string | number | boolean | null>;
}

export interface RunView {
  schema: typeof RIEMANN_RUN_VIEW_SCHEMA;
  runId: Uuid;
  jobId: Uuid;
  attemptId: Uuid;
  specSha256: Sha256;
  state: RunState;
  stage: Stage | null;
  stopRequested: boolean;
  revision: number;
  processedBytes: Count;
  totalBytes: Count | null;
  output: ArtifactRef | null;
  receiptId: Uuid | null;
  reason: RiemannError | null;
  createdAt: string;
  updatedAt: string;
}

export interface VerificationEvidence {
  integrity: EvidenceState;
  envelopeAuthentication: EvidenceState;
  authorSignature: EvidenceState;
  bitExactRoundTrip: EvidenceState;
  externalProof: EvidenceState;
  localProof: EvidenceState;
}

export interface Measurements {
  inputBytes: Count | null;
  innerBytes: Count | null;
  ciphertextBytes: Count | null;
  encodeNanoseconds: Count | null;
  decodeNanoseconds: Count | null;
  peakRssBytes: Count | null;
  timingScope: string | null;
}

/** A preflight with nothing observed. Every field null: not zero, not a placeholder. */
export function emptyMeasurements(): Measurements {
  return {
    inputBytes: null, innerBytes: null, ciphertextBytes: null,
    encodeNanoseconds: null, decodeNanoseconds: null, peakRssBytes: null, timingScope: null,
  };
}

export function notRunEvidence(): VerificationEvidence {
  return {
    integrity: "not_run", envelopeAuthentication: "not_run", authorSignature: "not_applicable",
    bitExactRoundTrip: "not_run", externalProof: "not_applicable", localProof: "not_applicable",
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Errors (06 §3 table + execution reason codes)

export const HTTP_ERROR_STATUS = {
  INVALID_JSON: 400, INVALID_ID: 400, UNKNOWN_FIELD: 400,
  ORIGIN_REFUSED: 403, HOST_REFUSED: 403,
  NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409, SOURCE_CHANGED: 409, STALE_REVISION: 409, RUN_ACTIVE: 409, PROVIDER_DRIFT: 409,
  IDENTITY_HANDLE_EXPIRED: 409,
  BODY_LIMIT: 413, PAYLOAD_LIMIT: 413, CHUNK_LIMIT: 413, MANIFEST_LIMIT: 413,
  CONTENT_TYPE_UNSUPPORTED: 415,
  SPEC_INVALID: 422, CODEC_UNSUPPORTED: 422, FORMAT_UNSUPPORTED: 422, RECIPIENT_INVALID: 422, KEY_UNAVAILABLE: 422,
  QUEUE_CAPACITY: 429, UPLOAD_CAPACITY: 429,
  PROVIDER_UNAVAILABLE: 503, HOST_UNQUALIFIED: 503, RESOURCE_UNAVAILABLE: 503,
} as const;
export type HttpErrorCode = keyof typeof HTTP_ERROR_STATUS;

/** Recorded on an admitted run/receipt; a later GET never turns these into HTTP 500. */
export const EXECUTION_REASON_CODES = [
  "AUTHENTICATION_FAILED", "INTEGRITY_FAILED", "DECODE_LIMIT", "TIMEOUT", "DISK_FULL", "CANCELLED", "INTERRUPTED",
  "WORKER_LOST", "PROCESS_UNRESOLVED", "OUTPUT_ADOPTION_FAILED", "SOURCE_CHANGED", "FORMAT_UNSUPPORTED",
  "PROVIDER_UNAVAILABLE", "RESOURCE_UNAVAILABLE", "HOST_UNQUALIFIED",
] as const;
export type ExecutionReasonCode = (typeof EXECUTION_REASON_CODES)[number];
export type RiemannErrorCode = HttpErrorCode | ExecutionReasonCode;

export class RiemannContractError extends Error {
  readonly code: RiemannErrorCode;
  readonly details: Record<string, string | number | boolean | null>;
  constructor(code: RiemannErrorCode, message: string, details: Record<string, string | number | boolean | null> = {}) {
    super(message);
    this.name = "RiemannContractError";
    this.code = code;
    this.details = details;
  }
}

export function httpStatusFor(code: RiemannErrorCode): number {
  return (HTTP_ERROR_STATUS as Record<string, number>)[code] ?? 422;
}

export function toRiemannError(error: RiemannContractError, stage: Stage | null = null): RiemannError {
  const retryable = error.code === "QUEUE_CAPACITY" || error.code === "UPLOAD_CAPACITY";
  return { code: error.code, message: error.message, retryable, retryAfterMs: null, stage, details: error.details };
}

// ---------------------------------------------------------------------------------------------------------------
// Idempotency keys (06 §3): 16–128 printable ASCII, no whitespace.

const IDEMPOTENCY_KEY = /^[\x21-\x7e]{16,128}$/;
export function isIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && IDEMPOTENCY_KEY.test(value);
}
