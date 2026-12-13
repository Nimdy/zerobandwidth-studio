import {
  stableJsonSha256,
  type TemplatePathSegment,
} from "./template-parity";

export type WorkflowPackageHistoryParityStatus =
  | "verified"
  | "history-unavailable"
  | "history-missing"
  | "history-malformed"
  | "submitted-mismatch"
  | "executed-mismatch";

export interface WorkflowPackageHistoryParityHashes {
  expectedSubmittedGraphSha256: string | null;
  acceptedGraphSha256: string | null;
  durableCandidateGraphSha256: string | null;
  executedGraphSha256: string | null;
}

interface WorkflowPackageHistoryParityBase {
  status: WorkflowPackageHistoryParityStatus;
  ok: boolean;
  promptId: string;
  checkedAt: string;
  message: string;
  hashes: WorkflowPackageHistoryParityHashes;
  path?: TemplatePathSegment[];
}

export interface WorkflowPackageHistoryParityVerified
  extends WorkflowPackageHistoryParityBase {
  status: "verified";
  ok: true;
  executedWorkflow: Record<string, unknown>;
}

export interface WorkflowPackageHistoryParityFailure
  extends WorkflowPackageHistoryParityBase {
  status: Exclude<WorkflowPackageHistoryParityStatus, "verified">;
  ok: false;
  executedWorkflow?: Record<string, unknown>;
}

export type WorkflowPackageHistoryParityResult =
  | WorkflowPackageHistoryParityVerified
  | WorkflowPackageHistoryParityFailure;

export interface VerifyAcceptedWorkflowPackageHistoryParityInput {
  /** Exact graph hash captured by the guarded compiler before submission. */
  expectedSubmittedGraphSha256: unknown;
  /** Exact graph persisted when ComfyUI accepted the deterministic Run id. */
  acceptedWorkflow: unknown;
  /** Optional mutable-ledger mirror; disagreement is corruption, not recovery. */
  durableCandidate?: unknown;
  /** Raw response from `/history/{promptId}`. */
  history: unknown;
  promptId: string;
  checkedAt?: string;
}

const SHA256 = /^[a-f0-9]{64}$/;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Verify terminal ComfyUI execution against the exact graph accepted at the
 * queue boundary. Source bytes and Declared Slot parity are intentionally not
 * re-derived here: the guarded compiler and final queue boundary already prove
 * those facts, while the append-only receipt preserves them across restarts.
 */
export function verifyAcceptedWorkflowPackageHistoryParity(
  input: VerifyAcceptedWorkflowPackageHistoryParityInput,
): WorkflowPackageHistoryParityResult {
  const promptId = typeof input.promptId === "string" ? input.promptId : "";
  const checkedAt =
    typeof input.checkedAt === "string"
      ? input.checkedAt
      : new Date().toISOString();
  const hashes: WorkflowPackageHistoryParityHashes = {
    expectedSubmittedGraphSha256:
      typeof input.expectedSubmittedGraphSha256 === "string"
        ? input.expectedSubmittedGraphSha256
        : null,
    acceptedGraphSha256: null,
    durableCandidateGraphSha256: null,
    executedGraphSha256: null,
  };
  let executedWorkflow: Record<string, unknown> | undefined;

  const fail = (
    status: WorkflowPackageHistoryParityFailure["status"],
    message: string,
    path?: TemplatePathSegment[],
  ): WorkflowPackageHistoryParityFailure => ({
    status,
    ok: false,
    promptId,
    checkedAt,
    message,
    hashes: { ...hashes },
    ...(path ? { path: [...path] } : {}),
    ...(executedWorkflow ? { executedWorkflow } : {}),
  });

  if (
    typeof input.expectedSubmittedGraphSha256 !== "string"
    || !SHA256.test(input.expectedSubmittedGraphSha256)
  ) {
    return fail(
      "submitted-mismatch",
      "The Workflow Package submitted-graph SHA-256 is missing or malformed.",
      ["expectedSubmittedGraphSha256"],
    );
  }

  const acceptedWorkflow = record(input.acceptedWorkflow);
  if (!acceptedWorkflow) {
    return fail(
      "submitted-mismatch",
      "The accepted Workflow Package graph is missing or malformed.",
      ["acceptedWorkflow"],
    );
  }
  try {
    hashes.acceptedGraphSha256 = stableJsonSha256(acceptedWorkflow);
  } catch {
    return fail(
      "submitted-mismatch",
      "The accepted Workflow Package graph is not stable JSON.",
      ["acceptedWorkflow"],
    );
  }
  if (hashes.acceptedGraphSha256 !== input.expectedSubmittedGraphSha256) {
    return fail(
      "submitted-mismatch",
      `Accepted workflow SHA-256 differs from guarded preparation: expected ${input.expectedSubmittedGraphSha256}, received ${hashes.acceptedGraphSha256}.`,
    );
  }

  if (input.durableCandidate !== undefined) {
    try {
      hashes.durableCandidateGraphSha256 = stableJsonSha256(
        input.durableCandidate,
      );
    } catch {
      return fail(
        "submitted-mismatch",
        "The durable candidate Workflow Package graph is malformed.",
        ["durableCandidate"],
      );
    }
    if (hashes.durableCandidateGraphSha256 !== hashes.acceptedGraphSha256) {
      return fail(
        "submitted-mismatch",
        "The durable candidate graph conflicts with the accepted submitted graph.",
        ["durableCandidate"],
      );
    }
  }

  if (input.history === null || input.history === undefined) {
    return fail(
      "history-unavailable",
      `ComfyUI history was unavailable for prompt ${promptId}.`,
    );
  }
  const history = record(input.history);
  if (!history) {
    return fail(
      "history-malformed",
      `ComfyUI history for prompt ${promptId} is not an object.`,
      ["history"],
    );
  }
  if (!Object.hasOwn(history, promptId)) {
    return fail(
      "history-missing",
      `ComfyUI history has no entry for prompt ${promptId}.`,
      ["history", promptId],
    );
  }
  const entry = record(history[promptId]);
  const tuple = entry?.prompt;
  if (!Array.isArray(tuple) || tuple.length < 3) {
    return fail(
      "history-malformed",
      `ComfyUI history prompt tuple for ${promptId} is missing or too short.`,
      ["history", promptId, "prompt"],
    );
  }
  if (tuple[1] !== promptId) {
    return fail(
      "history-malformed",
      `ComfyUI history prompt tuple id does not match ${promptId}.`,
      ["history", promptId, "prompt", 1],
    );
  }
  executedWorkflow = record(tuple[2]) ?? undefined;
  if (!executedWorkflow) {
    return fail(
      "history-malformed",
      `ComfyUI history prompt tuple for ${promptId} has no workflow object.`,
      ["history", promptId, "prompt", 2],
    );
  }
  try {
    hashes.executedGraphSha256 = stableJsonSha256(executedWorkflow);
  } catch {
    return fail(
      "history-malformed",
      `ComfyUI history graph for ${promptId} is not stable JSON.`,
      ["history", promptId, "prompt", 2],
    );
  }
  if (hashes.executedGraphSha256 !== hashes.acceptedGraphSha256) {
    return fail(
      "executed-mismatch",
      `Executed workflow SHA-256 differs from the accepted submission: expected ${hashes.acceptedGraphSha256}, received ${hashes.executedGraphSha256}.`,
      ["history", promptId, "prompt", 2],
    );
  }

  return {
    status: "verified",
    ok: true,
    promptId,
    checkedAt,
    message: `ComfyUI history graph for ${promptId} exactly matches the accepted Workflow Package graph.`,
    hashes: { ...hashes },
    executedWorkflow,
  };
}
