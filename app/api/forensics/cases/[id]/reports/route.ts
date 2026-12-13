import { createPrintableCaseReportExport, readCaseReportExport, type CaseReportExport } from "@/lib/forensics/case-report-export";
import { listCaseReportOptions } from "@/lib/forensics/case-report-server";
import { parseCaseReportSelectionJson } from "@/lib/forensics/case-report-contracts";
import { CASE_REPORT_LIMITS } from "@/lib/forensics/case-report-types";
import { forensicByteHash } from "@/lib/forensics/canonical";
import { assertForensicMutationOrigin, ForensicHttpError, forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
function dto(result: CaseReportExport) {
  const root = `/api/forensics/cases/${result.record.caseId}/reports?exportId=${result.record.id}`;
  return { exportId: result.record.id, record: result.record, report: result.report, reportSha256: result.reportSha256,
    selectionSha256: result.selectionSha256, nestedExports: result.nestedExports,
    htmlUrl: `${root}&format=html`, jsonUrl: `${root}&format=json`, downloadUrl: `/api/forensics/exports/${result.record.id}`,
    ...(result.archiveSchema === "forensic-case-export/v2" ? { archiveSchema: result.archiveSchema, printUrl: `${root}&format=print-v1`, printSummary: result.printSummary } : {}) };
}
/**
 * Lists what a case report can be built from, or returns one retained case report.
 * Query: none returns `{ options }` (the case's ordinary notes and known-lineage declarations); `exportId` with
 * `format` = `json` returns its record and URLs, `html` the immutable report HTML, and `print-v1` the versioned
 * print HTML (404 for a historical report that has none).
 * 400 for any other query; 404 for an unknown report; 409 when the retained archive no longer verifies.
 * Writes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const caseId = forensicId((await params).id), query = new URL(request.url).searchParams;
    if ([...query.keys()].some(key => !["exportId", "format"].includes(key)) || [...new Set(query.keys())].some(key => query.getAll(key).length !== 1)) throw new ForensicHttpError("Unsupported case-report selection query.");
    const exportId = query.get("exportId"), format = query.get("format");
    if (exportId === null) {
      if (format !== null) throw new ForensicHttpError("An immutable export is required for report display.");
      return forensicJson({ options: listCaseReportOptions(caseId) });
    }
    if (format !== "html" && format !== "json" && format !== "print-v1") throw new ForensicHttpError("Choose the immutable HTML, JSON or versioned print case-report representation.");
    const result = await readCaseReportExport(forensicId(exportId), caseId);
    if (format === "json") return forensicJson(dto(result));
    const content = format === "print-v1" ? result.printHtml : result.html;
    if (content === undefined || format === "print-v1" && result.archiveSchema !== "forensic-case-export/v2") throw new ForensicHttpError("This historical report has no print-v1 representation.", 404);
    const bytes = Buffer.from(content, "utf8");
    return new Response(new Uint8Array(bytes), { headers: { "content-type": "text/html; charset=utf-8", "content-length": String(bytes.length),
      "content-disposition": `inline; filename="forensics-case-report-${result.record.id}.html"`,
      "content-security-policy": `default-src 'none'; ${format === "print-v1" ? "img-src data:; " : ""}style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox`,
      "x-content-type-options": "nosniff", "x-content-sha256": forensicByteHash(bytes), "cache-control": "private, no-store" } });
  } catch (error) { return forensicError(error); }
}
/**
 * Creates a private, offline-verifiable printable case report archive from selected sealed receipts and findings.
 * Body: `{ schema, caseId, title, receipts, notes, knownTransformations, includeOriginals }`; each receipt is `{
 * receiptId, receiptSha256, findingIds }`. Preserved originals are included only when `includeOriginals` is true.
 * Same-origin JSON up to 32 KiB (403, 415, 413); 409 when a selection no longer verifies.
 * Writes the archive and its export record; returns the record with HTML, JSON, print and download URLs (201).
 * Admits no analysis and publishes nothing externally.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertForensicMutationOrigin(request);
    if (request.headers.get("content-type")?.split(";", 1)[0].trim() !== "application/json") throw new ForensicHttpError("Send application/json.", 415);
    const declared = request.headers.get("content-length");
    if (declared !== null && (!/^[0-9]+$/.test(declared) || Number(declared) > CASE_REPORT_LIMITS.maxRequestBytes)) throw new ForensicHttpError("Case-report selection exceeds its 32 KiB limit.", 413);
    if (!request.body) throw new ForensicHttpError("Request body is required.");
    const reader = request.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
    try {
      for (;;) {
        const next = await reader.read(); if (next.done) break; length += next.value.byteLength;
        if (length > CASE_REPORT_LIMITS.maxRequestBytes) { await reader.cancel(); throw new ForensicHttpError("Case-report selection exceeds its 32 KiB limit.", 413); }
        chunks.push(next.value);
      }
    } finally { reader.releaseLock(); }
    const selection = parseCaseReportSelectionJson(Buffer.concat(chunks));
    return forensicJson(dto(await createPrintableCaseReportExport(forensicId((await params).id), selection)), 201);
  } catch (error) { return forensicError(error); }
}
