import { inspect } from "node:util";
import { admitForensicExperiment } from "@/lib/forensics/execution-server";
import { ForensicError } from "@/lib/forensics/contracts";
import { parseSpatialQualificationBinding } from "@/lib/forensics/spatial-repeatability";
import { parseSpatialReplayBinding } from "@/lib/forensics/spatial-replay";
import { assertForensicKeys, forensicError, forensicId, forensicJson, forensicText, readForensicJson } from "@/lib/forensics/http";
/* A binding parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
import { refusalText } from "@/lib/server/refusal-text";

export const dynamic = "force-dynamic";
/**
 * Admits one forensic experiment: freezes an ExperimentSpec for a registered analyzer and queues its attempt.
 * Body: `caseId`, `analyzerId`, `parameters`, `idempotencyKey` (a UUID), and either `evidenceId` (media
 * inspection) or `sourceReceiptIds` (up to 16 sealed receipts for a derived analysis, 64 for
 * `scene-geometry-incremental`, 160 for `scene-geometry-localize`: its incremental receipt then held-back
 * photo-normalization receipts; `gaussian-reconstruction` takes exactly its incremental and localization receipts;
 * `learned-geometry` takes 2 to 16 photo-normalization receipts, photographs only, and names its configuration);
 * at most one execution
 * binding among `qualification` (with optional `qualificationAmendment`), `d3`, `capacity`, `topology`,
 * `oracleInit`, `oracleScale` and `oracleOrient`.
 * Same-origin JSON only (403, 415; 413 past 32 KiB).
 * A replayed `idempotencyKey` returns its recorded admission (409 if reused for another request). 409 for a closed
 * case, ineligible evidence or a binding the service does not offer; 503 when the analyzer is unavailable, after
 * recording an `experiment-refused` audit event. A failed oracle admission is logged in full to the server log.
 * Writes the spec, attempt and audit event and queues a forensic-analysis job on the shared job worker (CPU or
 * GPU, per the analyzer's registered resources). Returns `{ experiment, attempt, replayed }` (202).
 */
export async function POST(request: Request) {
  let body: Record<string, unknown> | null = null;
  try {
    body = await readForensicJson(request);
    assertForensicKeys(body, ["caseId", "evidenceId", "sourceReceiptIds", "analyzerId", "parameters", "idempotencyKey", "qualification", "qualificationAmendment", "d3", "capacity", "topology", "oracleInit", "oracleScale", "oracleOrient"]);
    if (body.sourceReceiptIds !== undefined && (!Array.isArray(body.sourceReceiptIds) || body.sourceReceiptIds.length > (body.analyzerId === "scene-geometry-localize" ? 160 : body.analyzerId === "scene-geometry-incremental" ? 64 : 16))) throw new ForensicError("Source receipt IDs must be a bounded array.");
    let qualification;
    if (body.qualification !== undefined) {
      try { qualification = parseSpatialQualificationBinding(body.qualification); }
      catch (error) { throw new ForensicError(refusalText(error, "The spatial qualification binding is invalid.", "Reading a spatial qualification binding failed")); }
    }
    let qualificationAmendment;
    if (body.qualificationAmendment !== undefined) {
      try { qualificationAmendment = parseSpatialReplayBinding(body.qualificationAmendment); }
      catch (error) { throw new ForensicError(refusalText(error, "The spatial replay binding is invalid.", "Reading a spatial replay binding failed")); }
    }
    return forensicJson(await admitForensicExperiment({
      caseId: forensicId(body.caseId), ...(body.evidenceId !== undefined ? { evidenceId: forensicId(body.evidenceId) } : {}),
      ...(body.sourceReceiptIds !== undefined ? { sourceReceiptIds: (body.sourceReceiptIds as unknown[]).map(forensicId) } : {}),
      analyzerId: forensicText(body.analyzerId, "Analyzer", 100),
      parameters: body.parameters, idempotencyKey: forensicId(body.idempotencyKey),
      ...(qualification ? { qualification } : {}),
      ...(qualificationAmendment ? { qualificationAmendment } : {}),
      ...(body.d3 !== undefined ? { d3: body.d3 } : {}),
      ...(body.capacity !== undefined ? { capacity: body.capacity } : {}),
      ...(body.topology !== undefined ? { topology: body.topology } : {}),
      ...(body.oracleInit !== undefined ? { oracleInit: body.oracleInit } : {}),
      ...(body.oracleScale !== undefined ? { oracleScale: body.oracleScale } : {}),
      ...(body.oracleOrient !== undefined ? { oracleOrient: body.oracleOrient } : {}),
    }), 202);
  } catch (error) {
    if (body?.oracleInit !== undefined || body?.oracleScale !== undefined || body?.oracleOrient !== undefined) console.error("[forensics-oracle-admission-failure]", inspect({ request: body, error },
      { depth: null, customInspect: false, getters: false, showHidden: true, maxArrayLength: null, maxStringLength: null }));
    return forensicError(error);
  }
}
