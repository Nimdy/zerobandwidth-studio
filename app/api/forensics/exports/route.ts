import { exportForensicReceipt } from "@/lib/forensics/export";
import { assertForensicKeys, ForensicHttpError, forensicError, forensicId, forensicJson, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Creates a private, offline-verifiable export package for one sealed forensic receipt.
 * Body: `{ receiptId, includeOriginals }` (an explicit boolean) and optional `knownTransformationIds` (up to eight
 * unique lineage declarations to include).
 * Same-origin JSON only (403, 415; 413 past 32 KiB).
 * 404 for an unknown receipt; 409 when the receipt no longer verifies.
 * Writes the archive and its export record; returns `{ exportId, record }` (201). Publishes nothing externally.
 */
export async function POST(request: Request) {
  try {
    const body = await readForensicJson(request); assertForensicKeys(body, ["receiptId", "includeOriginals", "knownTransformationIds"]);
    if (typeof body.includeOriginals !== "boolean") throw new ForensicHttpError("Choose explicitly whether original media is included.");
    if (Object.hasOwn(body, "knownTransformationIds") && (!Array.isArray(body.knownTransformationIds) || body.knownTransformationIds.length > 8 || new Set(body.knownTransformationIds).size !== body.knownTransformationIds.length)) throw new ForensicHttpError("Select at most eight unique known-transformation identifiers.");
    const ids = Object.hasOwn(body, "knownTransformationIds") ? (body.knownTransformationIds as unknown[]).map(forensicId) : undefined;
    const record = await exportForensicReceipt(forensicId(body.receiptId), { includeOriginals: body.includeOriginals, ...(ids === undefined ? {} : { knownTransformationIds: ids }) });
    return forensicJson({ exportId: record.id, record }, 201);
  } catch (error) { return forensicError(error); }
}
