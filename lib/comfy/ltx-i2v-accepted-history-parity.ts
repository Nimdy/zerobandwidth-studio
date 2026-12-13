import { ltxLaneParityExpectation } from "./ltx-reference-lane";
import type { LtxPackageId } from "./ltx-package-selection";
import {
  stableJsonSha256,
  type TemplateParityReceipt,
  type TemplatePathSegment,
  type TemplateSlot,
} from "./template-parity";

export interface VerifyAcceptedLtxI2vHistoryParityInput {
  /** Append-only preparation facts reconstructed for this accepted Run. */
  preparedReceipt: unknown;
  /** Exact graph recorded when `/prompt` accepted the deterministic id. */
  acceptedWorkflow: unknown;
  /** Optional job-ledger mirror; disagreement is corruption, absence is recoverable. */
  durableCandidate?: unknown;
  /** Raw ComfyUI history for the deterministic prompt id. */
  history: unknown;
  promptId: string;
  checkedAt?: string;
  /**
   * Which pinned package this Run was ADMITTED against. Drives the expected raw
   * SHA and slot table. Required rather than defaulted: a silent fallback to the
   * sovereign lane is precisely the bug this parameter exists to remove.
   */
  packageId: LtxPackageId;
}

/**
 * Terminal execution parity for the sovereign LTX lane.
 *
 * These result types lived in `ltx-i2v-history-parity.ts`, whose verifier had no
 * production caller and was pinned three ways to LTX 2.3 (its raw-source SHA,
 * its four slot paths, and an exact four-slot count). That file is deleted; the
 * types moved here, to the verifier that actually runs on the settlement path.
 */
export type LtxI2vHistoryParityStatus =
  | "verified"
  | "history-unavailable"
  | "history-missing"
  | "history-malformed"
  | "source-mismatch"
  | "submitted-mismatch"
  | "executed-mismatch";

export interface LtxI2vHistoryParityHashes {
  /** SHA supplied by the current raw template loader. */
  currentSourceSha256: string | null;
  /** Stable structural hash calculated from the current parsed template. */
  currentSourceGraphSha256: string | null;
  /** Raw-template pin captured before queueing. */
  preparedSourceSha256: string | null;
  /** Parsed-template hash captured before queueing. */
  preparedSourceGraphSha256: string | null;
  /** Stable hash calculated from the durable submitted-workflow snapshot. */
  submittedGraphSha256: string | null;
  /** Submitted-workflow hash captured before queueing. */
  preparedSubmittedGraphSha256: string | null;
  /** Stable hash of ComfyUI's post-replacement history graph. */
  executedGraphSha256: string | null;
}

interface LtxI2vHistoryParityBase {
  status: LtxI2vHistoryParityStatus;
  ok: boolean;
  promptId: string;
  checkedAt: string;
  message: string;
  hashes: LtxI2vHistoryParityHashes;
  /** First exact JSON path reported by the structural guard, when available. */
  path?: TemplatePathSegment[];
}

export interface LtxI2vHistoryParityVerified extends LtxI2vHistoryParityBase {
  status: "verified";
  ok: true;
  preparedReceipt: TemplateParityReceipt;
  executedWorkflow: Record<string, unknown>;
}

export interface LtxI2vHistoryParityFailure extends LtxI2vHistoryParityBase {
  status: Exclude<LtxI2vHistoryParityStatus, "verified">;
  ok: false;
  preparedReceipt?: TemplateParityReceipt;
  /** Present once a structurally valid history tuple exposed a workflow. */
  executedWorkflow?: Record<string, unknown>;
}

export type LtxI2vHistoryParityResult =
  | LtxI2vHistoryParityVerified
  | LtxI2vHistoryParityFailure;

const SHA256 = /^[a-f0-9]{64}$/;


function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function samePath(left: unknown, right: readonly (string | number)[]): boolean {
  return Array.isArray(left)
    && left.length === right.length
    && left.every((part, index) => part === right[index]);
}

/**
 * The EIGHT bindings the sovereign LTX 2.5 lane submits.
 *
 * This list was the 2.3 four — prompt/referenceImage/seed/outputPrefix at node
 * ids 2483/2004/4832/4852 — and `parsePreparedReceipt` additionally required
 * `sourceSha256` to equal the 2.3 raw-source hash and `slots.length` to be
 * exactly four. Every one of those rejected a 2.5 receipt.
 *
 * That mattered far more than it looks: this verifier is called UNCONDITIONALLY
 * from the settlement path (render-job-server), and its `source-mismatch` status
 * is NOT in the retryable hold set. So a 2.5 render that ComfyUI completed
 * perfectly was sealed as an immutable execution FAILURE. Verified against a
 * real stuck Run before this change: status "source-mismatch", held=false.
 *
 * Kept as an explicit expectation rather than derived from the receipt it is
 * checking — a verifier that reads its expectations from its own input proves
 * nothing.
 *
 * ---
 *
 * The slot table and raw-source SHA are now PACKAGE-KEYED
 * (`ltxLaneParityExpectation`), because pinning them to `ltx25-i2v` made this the
 * fifth handshake to hardcode the sovereign lane: an `ltx25-ingredients` Run that
 * ComfyUI executed perfectly failed to parse and was sealed as an execution
 * FAILURE, a status deliberately outside the retryable hold set.
 *
 * The expectation still comes from the pinned package registry, never from the
 * receipt under inspection — that property is what makes this a verifier rather
 * than an echo.
 */
function parsePreparedReceipt(
  value: unknown,
  packageId: LtxPackageId,
): TemplateParityReceipt | null {
  const expectation = ltxLaneParityExpectation(packageId);
  const candidate = record(value);
  if (
    !candidate
    || candidate.sourceSha256 !== expectation.expectedRawSha256
    || typeof candidate.sourceGraphSha256 !== "string"
    || !SHA256.test(candidate.sourceGraphSha256)
    || typeof candidate.submittedGraphSha256 !== "string"
    || !SHA256.test(candidate.submittedGraphSha256)
    || !Array.isArray(candidate.slots)
    || candidate.slots.length < expectation.required.length
    || candidate.slots.length > expectation.required.length + expectation.optional.length
  ) return null;

  const slots: TemplateSlot[] = [];
  const present = new Set(candidate.slots.map((entry) => record(entry)?.name));
  for (const spec of [
    ...expectation.required,
    ...expectation.optional.filter((spec) => present.has(spec.name)),
  ]) {
    const slot = candidate.slots
      .map(record)
      .find((entry) => entry?.name === spec.name);
    if (
      !slot
      || !samePath(slot.path, spec.path)
      || !Object.hasOwn(slot, "expected")
      || typeof slot.expected !== spec.type
      || (spec.type === "number"
        && (typeof slot.expected !== "number" || !Number.isFinite(slot.expected)))
    ) return null;
    slots.push({
      name: spec.name,
      path: [...spec.path],
      expected: slot.expected,
    });
  }
  return {
    sourceSha256: candidate.sourceSha256,
    sourceGraphSha256: candidate.sourceGraphSha256,
    submittedGraphSha256: candidate.submittedGraphSha256,
    slots,
  };
}

/**
 * Verify terminal execution against the exact graph ComfyUI accepted. The
 * current catalog is intentionally absent: source→declared-slot parity was
 * proven twice before POST and is already bound in the append-only receipt.
 */
export function verifyAcceptedLtxI2vHistoryParity(
  input: VerifyAcceptedLtxI2vHistoryParityInput,
): LtxI2vHistoryParityResult {
  const promptId = typeof input.promptId === "string" ? input.promptId : "";
  const checkedAt = input.checkedAt ?? new Date().toISOString();
  const hashes: LtxI2vHistoryParityHashes = {
    currentSourceSha256: null,
    currentSourceGraphSha256: null,
    preparedSourceSha256: null,
    preparedSourceGraphSha256: null,
    submittedGraphSha256: null,
    preparedSubmittedGraphSha256: null,
    executedGraphSha256: null,
  };
  let preparedReceipt: TemplateParityReceipt | undefined;
  let executedWorkflow: Record<string, unknown> | undefined;

  const fail = (
    status: LtxI2vHistoryParityFailure["status"],
    message: string,
    path?: TemplatePathSegment[],
  ): LtxI2vHistoryParityFailure => ({
    status,
    ok: false,
    promptId,
    checkedAt,
    message,
    hashes: { ...hashes },
    ...(path ? { path } : {}),
    ...(preparedReceipt ? { preparedReceipt } : {}),
    ...(executedWorkflow ? { executedWorkflow } : {}),
  });

  preparedReceipt = parsePreparedReceipt(input.preparedReceipt, input.packageId) ?? undefined;
  if (!preparedReceipt) {
    return fail(
      "source-mismatch",
      "Accepted LTX preparation evidence is missing, malformed, or cites another source revision.",
      ["preparedReceipt"],
    );
  }
  hashes.preparedSourceSha256 = preparedReceipt.sourceSha256;
  hashes.preparedSourceGraphSha256 = preparedReceipt.sourceGraphSha256;
  hashes.preparedSubmittedGraphSha256 = preparedReceipt.submittedGraphSha256;

  const accepted = record(input.acceptedWorkflow);
  if (!accepted) {
    return fail("submitted-mismatch", "Accepted submitted workflow is missing or malformed.");
  }
  hashes.submittedGraphSha256 = stableJsonSha256(accepted);
  if (hashes.submittedGraphSha256 !== preparedReceipt.submittedGraphSha256) {
    return fail(
      "submitted-mismatch",
      `Accepted workflow SHA-256 differs from prepared submission: expected ${preparedReceipt.submittedGraphSha256}, received ${hashes.submittedGraphSha256}.`,
    );
  }
  if (input.durableCandidate !== undefined) {
    let candidateSha256: string | null = null;
    try {
      candidateSha256 = stableJsonSha256(input.durableCandidate);
    } catch {
      return fail("submitted-mismatch", "Durable candidate workflow is malformed.");
    }
    if (candidateSha256 !== hashes.submittedGraphSha256) {
      return fail(
        "submitted-mismatch",
        "Durable candidate workflow conflicts with the append-only accepted graph.",
      );
    }
  }

  const history = record(input.history);
  if (!history) {
    return fail("history-unavailable", `ComfyUI history was unavailable for prompt ${promptId}.`);
  }
  if (!Object.hasOwn(history, promptId)) {
    return fail("history-missing", `ComfyUI history has no entry for prompt ${promptId}.`);
  }
  const entry = record(history[promptId]);
  const tuple = entry?.prompt;
  if (!Array.isArray(tuple) || tuple.length < 3 || tuple[1] !== promptId) {
    return fail(
      "history-malformed",
      `ComfyUI history prompt tuple for ${promptId} is missing or has another id.`,
      ["history", promptId, "prompt"],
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
  hashes.executedGraphSha256 = stableJsonSha256(executedWorkflow);
  if (hashes.executedGraphSha256 !== hashes.submittedGraphSha256) {
    return fail(
      "executed-mismatch",
      `Executed workflow SHA-256 differs from accepted submission: expected ${hashes.submittedGraphSha256}, received ${hashes.executedGraphSha256}.`,
    );
  }

  return {
    status: "verified",
    ok: true,
    promptId,
    checkedAt,
    message: `ComfyUI history graph for ${promptId} exactly matches the accepted submitted graph and its pinned preparation receipt.`,
    hashes: { ...hashes },
    preparedReceipt,
    executedWorkflow,
  };
}
