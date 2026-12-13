import "server-only";
import { ForensicError, forensicId, forensicRecord, forensicSha } from "./contracts";
import { assertForensicMutationOrigin, ForensicHttpError } from "./http";
import { parseOracleReconciliationJson } from "./oracle-reconciliation-contracts";
import { readOracleReconciliation } from "./oracle-reconciliation-store";

// Assessment has no route that accepts caller-supplied evidence or validators.
// The reviewed local reader supplies the server-owned byte dependencies.
export { assessOracleExecutionReconciliation } from "./oracle-reconciliation-verifier";

export async function readOracleReconciliationRequest(request: Request) {
  assertForensicMutationOrigin(request);
  if (request.headers.get("content-type")?.split(";", 1)[0].trim() !== "application/json") throw new ForensicHttpError("Send application/json.", 415);
  const maximum = 32 * 1024, declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maximum)) throw new ForensicHttpError("Request exceeds the bounded JSON limit.", 413);
  if (!request.body) throw new ForensicHttpError("Request body is required.");
  const reader = request.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
  try {
    for (;;) { const r = await reader.read(); if (r.done) break; length += r.value.byteLength;
      if (length > maximum) { await reader.cancel(); throw new ForensicHttpError("Request exceeds the bounded JSON limit.", 413); }
      chunks.push(r.value);
    }
  } finally { reader.releaseLock(); }
  const body = forensicRecord(parseOracleReconciliationJson(Buffer.concat(chunks), maximum), ["caseId", "originalAttemptId", "originalReceiptSha256", "policyId", "policySha256", "idempotencyKey"], "Oracle reconciliation request");
  [body.caseId, body.originalAttemptId, body.idempotencyKey].forEach(forensicId);
  [body.originalReceiptSha256, body.policySha256].forEach(forensicSha);
  if (typeof body.policyId !== "string" || !/^[a-z0-9][a-z0-9/-]{1,127}$/.test(body.policyId)) throw new ForensicHttpError("Unsupported reconciliation policy identifier.");
  return body;
}

/** There is deliberately no deployment/publication grant in this milestone.
 * No environment override, request flag, candidate result or valid structural
 * authority can cross this boundary. Isolated store tests use a separate capability. */
export function refuseOracleReconciliationPublication(): never {
  throw new ForensicError("Reconciliation publication is not authorized by the assessment-only control-plane supplement.", 403, "oracle-reconciliation-publication-not-authorized");
}

export function readOracleReconciliationView(id: string) {
  forensicId(id);
  const record = readOracleReconciliation(id);
  if (!record) throw new ForensicError("Oracle reconciliation record not found.", 404);
  return { record, currentEligibility: "DOWNSTREAM_NOT_AUTHORIZED", publicationPermission: false, downstreamExecutionPermission: false };
}
