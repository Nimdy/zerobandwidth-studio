import "server-only";

import type { JsonValue } from "@/lib/receipts/types";

/**
 * These keys are deliberately distinct from the initial `measurements` marker
 * and the media-probe event. A semantic pass is opt-in: discovering an old
 * `not-run` state is never enough to schedule work.
 */
export const LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY =
  "measurements:semantic-requested:ltx-v1" as const;
export const LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY =
  "measurements:semantic:ltx-v1" as const;

const SHA256 = /^[a-f0-9]{64}$/;

type MaybePromise<T> = T | Promise<T>;

/** Minimal immutable receipt cursor required by the scanner. */
export interface LtxReferenceSemanticMeasurementEventCursor {
  readonly eventId: string;
  readonly eventKey: string;
  readonly link: string;
  readonly state: string;
  readonly sequence: number;
}

/** Exact bytes and durable locator that must still exist when scoring runs. */
export interface LtxReferenceSemanticMeasurementArtifact {
  readonly sha256: string;
  readonly byteLength: number;
  readonly locator: JsonValue;
}

/**
 * One read-only receipt scan result. Integration owns the query/projection;
 * this worker independently requires the explicit request cursor below before
 * it will claim the Run.
 */
export interface LtxReferenceSemanticMeasurementScan {
  readonly runId: string;
  readonly runStatus: string;
  readonly evidenceEpoch: string;
  readonly lane: string;
  /** Positive decoded duration copied from the explicit request payload. */
  readonly durationSeconds: number;
  readonly events: readonly LtxReferenceSemanticMeasurementEventCursor[];
  readonly output: LtxReferenceSemanticMeasurementArtifact;
  readonly frozenInput: LtxReferenceSemanticMeasurementArtifact;
}

export interface LtxReferenceSemanticMeasurementRequest {
  readonly runId: string;
  readonly evidenceEpoch: string;
  readonly durationSeconds: number;
  readonly requestEvent: LtxReferenceSemanticMeasurementEventCursor;
  readonly output: LtxReferenceSemanticMeasurementArtifact;
  readonly frozenInput: LtxReferenceSemanticMeasurementArtifact;
}

export type LtxReferenceSemanticMeasurementArtifactRole =
  | "frozen-input"
  | "output";
export type LtxReferenceSemanticMeasurementObservationPhase =
  | "before-score"
  | "after-score";

export interface LtxReferenceSemanticMeasurementObservedIdentity {
  readonly sha256: string;
  readonly byteLength: number;
}

export interface ObserveLtxReferenceSemanticMeasurementArtifactInput {
  readonly request: LtxReferenceSemanticMeasurementRequest;
  readonly role: LtxReferenceSemanticMeasurementArtifactRole;
  readonly phase: LtxReferenceSemanticMeasurementObservationPhase;
  readonly artifact: LtxReferenceSemanticMeasurementArtifact;
}

export type LtxReferenceSemanticMeasurementFailureCode =
  | "invalid-request"
  | "artifact-integrity-before-score"
  | "artifact-integrity-after-score"
  | "scorer-error";

export interface LtxReferenceSemanticMeasurementFailure {
  readonly code: LtxReferenceSemanticMeasurementFailureCode;
  readonly message: string;
}

export interface RecordLtxReferenceSemanticMeasurementSuccessInput<TScore> {
  readonly request: LtxReferenceSemanticMeasurementRequest;
  readonly score: TScore;
}

export type LtxReferenceSemanticMeasurementRecordedDisposition =
  | "succeeded"
  | "failed";

export interface RecordLtxReferenceSemanticMeasurementFailureInput {
  readonly request: LtxReferenceSemanticMeasurementRequest;
  readonly failure: LtxReferenceSemanticMeasurementFailure;
}

export interface LtxReferenceSemanticMeasurementWorkerDependencies<TScore> {
  /** Read-only scan. It may return unrelated/legacy Runs; this worker filters them. */
  scan(): MaybePromise<readonly LtxReferenceSemanticMeasurementScan[]>;
  /** Re-hash one exact local artifact. The worker compares the returned identity. */
  observeArtifact(
    input: ObserveLtxReferenceSemanticMeasurementArtifactInput,
  ): MaybePromise<LtxReferenceSemanticMeasurementObservedIdentity>;
  /** Advisory semantic instrumentation. It must not mutate project or Run state. */
  score(request: LtxReferenceSemanticMeasurementRequest): MaybePromise<TScore>;
  /** Append the idempotent terminal fact; return failed for an observed partial-suite failure. */
  recordSuccess(
    input: RecordLtxReferenceSemanticMeasurementSuccessInput<TScore>,
  ): MaybePromise<void | LtxReferenceSemanticMeasurementRecordedDisposition>;
  /** Append the same terminal event key with an advisory failed outcome. */
  recordFailure(
    input: RecordLtxReferenceSemanticMeasurementFailureInput,
  ): MaybePromise<void>;
  /** Durable dead-letter/telemetry hook. It is not receipt authority. */
  reportInfrastructureError?(
    site: "scan" | "record-success" | "record-failure",
    error: unknown,
    request: LtxReferenceSemanticMeasurementRequest | null,
  ): void;
}

export interface LtxReferenceSemanticMeasurementPassSummary {
  readonly scanned: number;
  readonly eligible: number;
  readonly claimed: number;
  readonly succeeded: number;
  readonly failed: number;
  /** No terminal callback completed, so a later pass/restart must retry. */
  readonly held: number;
  readonly skipped: number;
}

export interface LtxReferenceSemanticMeasurementWorker {
  /**
   * Run one finite scan. Concurrent callers share the same pass, and eligible
   * Runs are awaited one by one so this single-process worker never overlaps
   * scorers or artifact hashing.
   */
  runOnce(): Promise<LtxReferenceSemanticMeasurementPassSummary>;
}

class MeasurementFailure extends Error {
  readonly code: LtxReferenceSemanticMeasurementFailureCode;

  constructor(code: LtxReferenceSemanticMeasurementFailureCode, message: string) {
    super(message);
    this.name = "LtxReferenceSemanticMeasurementFailure";
    this.code = code;
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return "Unknown semantic measurement failure.";
}

function explicitRequest(
  scan: LtxReferenceSemanticMeasurementScan,
): LtxReferenceSemanticMeasurementEventCursor | null {
  let requested: LtxReferenceSemanticMeasurementEventCursor | null = null;
  for (const event of scan.events) {
    if (
      event.eventKey === LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY
      && event.link === "measurements"
      && event.state === "present"
      && typeof event.eventId === "string"
      && event.eventId.trim().length > 0
      && Number.isSafeInteger(event.sequence)
      && event.sequence >= 0
      && (!requested || event.sequence > requested.sequence)
    ) {
      requested = event;
    }
  }
  return requested;
}

function hasTerminalSemanticEvent(
  scan: LtxReferenceSemanticMeasurementScan,
): boolean {
  return scan.events.some((event) =>
    event.link === "measurements"
    && event.eventKey === LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY);
}

function copyArtifact(
  artifact: LtxReferenceSemanticMeasurementArtifact,
): LtxReferenceSemanticMeasurementArtifact {
  return {
    sha256: artifact.sha256,
    byteLength: artifact.byteLength,
    locator: structuredClone(artifact.locator),
  };
}

function requestFrom(
  scan: LtxReferenceSemanticMeasurementScan,
  requestEvent: LtxReferenceSemanticMeasurementEventCursor,
): LtxReferenceSemanticMeasurementRequest {
  return {
    runId: scan.runId,
    evidenceEpoch: scan.evidenceEpoch,
    durationSeconds: scan.durationSeconds,
    requestEvent: { ...requestEvent },
    output: copyArtifact(scan.output),
    frozenInput: copyArtifact(scan.frozenInput),
  };
}

function validateArtifact(
  artifact: LtxReferenceSemanticMeasurementArtifact,
  label: string,
): void {
  if (!SHA256.test(artifact.sha256)) {
    throw new MeasurementFailure("invalid-request", `${label} has no valid SHA-256.`);
  }
  if (!Number.isSafeInteger(artifact.byteLength) || artifact.byteLength < 0) {
    throw new MeasurementFailure("invalid-request", `${label} has no valid byte length.`);
  }
  if (artifact.locator === null || typeof artifact.locator !== "object") {
    throw new MeasurementFailure("invalid-request", `${label} has no durable locator.`);
  }
}

function validateRequest(request: LtxReferenceSemanticMeasurementRequest): void {
  if (!request.runId.trim() || !request.evidenceEpoch.trim()) {
    throw new MeasurementFailure(
      "invalid-request",
      "Semantic measurement request has no Run id or Evidence Epoch.",
    );
  }
  if (!Number.isFinite(request.durationSeconds) || request.durationSeconds <= 0) {
    throw new MeasurementFailure(
      "invalid-request",
      "Semantic measurement request has no positive decoded duration.",
    );
  }
  validateArtifact(request.frozenInput, "The frozen input artifact");
  validateArtifact(request.output, "The output artifact");
}

function artifactFor(
  request: LtxReferenceSemanticMeasurementRequest,
  role: LtxReferenceSemanticMeasurementArtifactRole,
): LtxReferenceSemanticMeasurementArtifact {
  return role === "frozen-input" ? request.frozenInput : request.output;
}

async function verifyPhase<TScore>(
  dependencies: LtxReferenceSemanticMeasurementWorkerDependencies<TScore>,
  request: LtxReferenceSemanticMeasurementRequest,
  phase: LtxReferenceSemanticMeasurementObservationPhase,
): Promise<void> {
  const code = phase === "before-score"
    ? "artifact-integrity-before-score"
    : "artifact-integrity-after-score";
  let firstFailure: MeasurementFailure | null = null;

  // Verify both identities even when the first one fails. This yields complete
  // evidence without hashing artifacts concurrently on the local workstation.
  for (const role of ["frozen-input", "output"] as const) {
    const artifact = artifactFor(request, role);
    try {
      const observed = await dependencies.observeArtifact({
        request,
        role,
        phase,
        artifact: copyArtifact(artifact),
      });
      if (
        observed.sha256 !== artifact.sha256
        || observed.byteLength !== artifact.byteLength
      ) {
        throw new Error(
          `${role} expected ${artifact.sha256}/${artifact.byteLength} bytes, `
          + `observed ${observed.sha256}/${observed.byteLength} bytes`,
        );
      }
    } catch (error) {
      firstFailure ??= new MeasurementFailure(
        code,
        `${role} integrity check ${phase.replace("-", " ")} failed: ${errorMessage(error)}`,
      );
    }
  }

  if (firstFailure) throw firstFailure;
}

function asFailure(error: unknown): LtxReferenceSemanticMeasurementFailure {
  if (error instanceof MeasurementFailure) {
    return { code: error.code, message: error.message };
  }
  return { code: "scorer-error", message: errorMessage(error) };
}

function report<TScore>(
  dependencies: LtxReferenceSemanticMeasurementWorkerDependencies<TScore>,
  site: "scan" | "record-success" | "record-failure",
  error: unknown,
  request: LtxReferenceSemanticMeasurementRequest | null,
): void {
  try {
    dependencies.reportInfrastructureError?.(site, error, request);
  } catch {
    // Telemetry is advisory and can never replace or prevent receipt recovery.
  }
}

/**
 * Create a process-local finite worker. Receipt request/terminal events are the
 * restart cursor; the in-memory claim only prevents duplicate work while this
 * process is alive and is intentionally discarded on restart.
 */
export function createLtxReferenceSemanticMeasurementWorker<TScore>(
  dependencies: LtxReferenceSemanticMeasurementWorkerDependencies<TScore>,
): LtxReferenceSemanticMeasurementWorker {
  const claimed = new Set<string>();
  let activePass: Promise<LtxReferenceSemanticMeasurementPassSummary> | null = null;

  const executePass = async (): Promise<LtxReferenceSemanticMeasurementPassSummary> => {
    let scans: readonly LtxReferenceSemanticMeasurementScan[];
    try {
      scans = await dependencies.scan();
    } catch (error) {
      report(dependencies, "scan", error, null);
      throw error;
    }

    const summary = {
      scanned: scans.length,
      eligible: 0,
      claimed: 0,
      succeeded: 0,
      failed: 0,
      held: 0,
      skipped: 0,
    };
    const pending: Array<{
      scan: LtxReferenceSemanticMeasurementScan;
      requestEvent: LtxReferenceSemanticMeasurementEventCursor;
    }> = [];
    const passClaims = new Set<string>();

    for (const scan of scans) {
      const requestEvent = explicitRequest(scan);
      if (
        scan.lane !== "ltx-template-reference"
        || scan.runStatus !== "succeeded"
        || !requestEvent
        || hasTerminalSemanticEvent(scan)
      ) {
        summary.skipped += 1;
        continue;
      }
      summary.eligible += 1;
      pending.push({ scan, requestEvent });
    }

    pending.sort((left, right) =>
      left.requestEvent.sequence - right.requestEvent.sequence
      || left.scan.runId.localeCompare(right.scan.runId));

    for (const { scan, requestEvent } of pending) {
      const claimKey = `${scan.runId}\u0000${requestEvent.eventId}`;
      if (passClaims.has(claimKey) || claimed.has(claimKey)) {
        summary.skipped += 1;
        continue;
      }
      passClaims.add(claimKey);
      claimed.add(claimKey);
      summary.claimed += 1;

      let request: LtxReferenceSemanticMeasurementRequest;
      try {
        request = requestFrom(scan, requestEvent);
      } catch (error) {
        // A non-JSON/proxied scanner result is not safe to send to callbacks.
        summary.held += 1;
        claimed.delete(claimKey);
        continue;
      }

      try {
        let failure: LtxReferenceSemanticMeasurementFailure | null = null;
        let score: TScore | undefined;

        try {
          validateRequest(request);
          await verifyPhase(dependencies, request, "before-score");
          try {
            // Give the scorer a detached copy. Its instrumentation cannot alter
            // the private identities used by the post-score integrity check.
            score = await dependencies.score({
              ...request,
              requestEvent: { ...request.requestEvent },
              output: copyArtifact(request.output),
              frozenInput: copyArtifact(request.frozenInput),
            });
          } catch (error) {
            failure = {
              code: "scorer-error",
              message: errorMessage(error),
            };
          }
          // Even a scorer error gets a post-observation. Advisory failure
          // evidence must never conceal artifact mutation during the attempt.
          await verifyPhase(dependencies, request, "after-score");
        } catch (error) {
          failure = asFailure(error);
        }

        if (failure) {
          try {
            await dependencies.recordFailure({ request, failure });
            summary.failed += 1;
          } catch (error) {
            summary.held += 1;
            report(dependencies, "record-failure", error, request);
          }
          continue;
        }

        try {
          const disposition = await dependencies.recordSuccess({
            request,
            score: score as TScore,
          });
          if (disposition === "failed") summary.failed += 1;
          else summary.succeeded += 1;
        } catch (error) {
          summary.held += 1;
          report(dependencies, "record-success", error, request);
        }
      } finally {
        claimed.delete(claimKey);
      }
    }

    return summary;
  };

  return {
    runOnce() {
      if (activePass) return activePass;
      activePass = executePass().finally(() => {
        activePass = null;
      });
      return activePass;
    },
  };
}
