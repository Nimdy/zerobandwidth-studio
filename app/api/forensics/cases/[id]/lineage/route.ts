import { createKnownLineage, listKnownLineages, readKnownLineage } from "@/lib/forensics/known-lineage-server";
import { KNOWN_LINEAGE_LIMITS } from "@/lib/forensics/known-lineage-types";
import { parseKnownLineageJson } from "@/lib/forensics/known-lineage-contracts";
import { assertForensicMutationOrigin, ForensicHttpError, forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Lists a case's known-lineage declarations, or re-verifies one.
 * Query: none returns `{ lineages }` from metadata alone; `declarationId` re-hashes that declaration's two
 * endpoints (and its manifest) and returns `{ lineage }`.
 * 400 for any other query; 404 for an unknown declaration; 409 when the stored bytes no longer match.
 * Writes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const caseId = forensicId((await params).id), query = new URL(request.url).searchParams;
    if ([...query.keys()].some(key => key !== "declarationId") || query.getAll("declarationId").length > 1) throw new ForensicHttpError("Unsupported lineage selection query.");
    const selected = query.get("declarationId");
    return selected === null ? forensicJson({ lineages: listKnownLineages(caseId) }) : forensicJson({ lineage: await readKnownLineage(caseId, forensicId(selected)) });
  } catch (error) { return forensicError(error); }
}
/**
 * Records an analyst's known-lineage declaration: that one acquired source became another by a declared operation,
 * optionally documented by a manifest artifact.
 * Body: `{ source, target, operation, manifest, note, supersedes }`; `source` and `target` name distinct evidence
 * in this case; `supersedes` corrects one current declaration with the same ordered endpoints.
 * Same-origin JSON only (403, 415, 413); 409 when an endpoint, the manifest or the correction does not verify; 413
 * past 128 declarations.
 * Appends one audit event and returns `{ lineage }` (201). A declaration is a human statement, not a measurement;
 * it rewrites no original or receipt and admits no analysis.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertForensicMutationOrigin(request);
    if (request.headers.get("content-type")?.split(";", 1)[0].trim() !== "application/json") throw new ForensicHttpError("Send application/json.", 415);
    const declared = request.headers.get("content-length");
    if (declared !== null && (!/^[0-9]+$/.test(declared) || Number(declared) > KNOWN_LINEAGE_LIMITS.maxRequestBytes)) throw new ForensicHttpError("Lineage request exceeds its JSON limit.", 413);
    if (!request.body) throw new ForensicHttpError("Request body is required.");
    const reader = request.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
    try {
      for (;;) {
        const next = await reader.read(); if (next.done) break; length += next.value.byteLength;
        if (length > KNOWN_LINEAGE_LIMITS.maxRequestBytes) { await reader.cancel(); throw new ForensicHttpError("Lineage request exceeds its JSON limit.", 413); }
        chunks.push(next.value);
      }
    } finally { reader.releaseLock(); }
    const body = parseKnownLineageJson(Buffer.concat(chunks), KNOWN_LINEAGE_LIMITS.maxRequestBytes);
    return forensicJson({ lineage: await createKnownLineage(forensicId((await params).id), body) }, 201);
  } catch (error) { return forensicError(error); }
}
