import { RiemannContractError, isUuid } from "@/lib/riemann/contracts";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { getReceipt, listAttemptCleanups } from "@/lib/riemann/store-server";
import { RECEIPT_SUPPORTED_SCHEMAS, isSupported } from "@/lib/riemann/compat";

export const dynamic = "force-dynamic";

/**
 * One sealed receipt as stored, `{receipt, receiptSha256, schemaSupport, cleanups}`. `?projection=local` only in v1.
 * Additive beside the sealed bytes: `schemaSupport` (whether this version reads the receipt's schema, and which it
 * reads; P15-T04) and `cleanups` (operator cleanup records of the run's attempt directory; P15-T06). Writes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = (await params).id;
    if (!isUuid(id)) throw new RiemannContractError("INVALID_ID", "Receipt ID must be a canonical UUID v4.");
    const projection = new URL(request.url).searchParams.get("projection") ?? "local";
    if (projection !== "local") throw new RiemannContractError("FORMAT_UNSUPPORTED", "Only the local receipt projection is available in v1.");
    const receipt = getReceipt(id);
    if (!receipt) throw new RiemannContractError("NOT_FOUND", "No Riemann receipt has that ID.");
    // The receipt is served exactly as sealed, whatever its schema. Beside it (additive, outside the sealed bytes): whether
    // this version reads that schema, and which it reads, so a newer installation's receipt is named, never re-read.
    const schema = (receipt.receipt as { schema?: unknown }).schema;
    return riemannJson({
      receipt: receipt.receipt, receiptSha256: receipt.sha256,
      schemaSupport: { schema: typeof schema === "string" ? schema : null, supported: isSupported("receipt", schema), supportedSchemas: [...RECEIPT_SUPPORTED_SCHEMAS] },
      // Later operator cleanups of the run's attempt directory (P15-T06): appended records, never part of the receipt.
      cleanups: listAttemptCleanups(receipt.runId),
    });
  } catch (error) { return riemannErrorResponse(error); }
}
