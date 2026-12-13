import { acquireEvidence, listEvidence } from "@/lib/forensics/store";
import { FORENSIC_MAX_UPLOAD_BYTES } from "@/lib/forensics/storage";
import { captureForensicAcquisitionContext } from "@/lib/forensics/build-identity";
import { assertForensicMutationOrigin, ForensicHttpError, forensicError, forensicId, forensicJson, forensicText } from "@/lib/forensics/http";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

/**
 * Lists the available Evidence Items acquired into one forensic case, as `{ evidence }`. Writes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  /* Not behind proxy.ts (its upload is up to 256 MiB), so the browser-origin rule's host check runs here. */
  const refused = refuseBrowserRequest(request, { everyRequest: true });
  if (refused) return refused;
  try { return forensicJson({ evidence: listEvidence(forensicId((await params).id)) }); }
  catch (error) { return forensicError(error); }
}

/**
 * Acquires one upload into a forensic case as a new Evidence Item: opaque original bytes with their exact byte
 * count and SHA-256. Two acquisitions of the same bytes stay distinct.
 * Send the raw bytes as `application/octet-stream` (at most 256 MiB) with the URI-encoded original filename in
 * `x-forensic-filename` and an optional `x-forensic-declared-mime`. Same-origin only.
 * 403 cross-origin; 415 for another content type; 413 past the limit; 400 for a missing body or bad filename;
 * 404 for an unknown case.
 * Journals the acquisition and writes the bytes to the private evidence root; parses nothing and admits no
 * analysis. Returns `{ evidence }` (201).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertForensicMutationOrigin(request);
    const caseId = forensicId((await params).id);
    if (request.headers.get("content-type") !== "application/octet-stream") throw new ForensicHttpError("Send opaque application/octet-stream bytes.", 415);
    const length = request.headers.get("content-length");
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > FORENSIC_MAX_UPLOAD_BYTES)) throw new ForensicHttpError("Source exceeds the 256 MiB acquisition limit.", 413);
    if (!request.body) throw new ForensicHttpError("Source bytes are required.");
    let originalFilename: string;
    try { originalFilename = decodeURIComponent(request.headers.get("x-forensic-filename") ?? ""); }
    catch { throw new ForensicHttpError("Filename header is not valid URI-encoded text."); }
    forensicText(originalFilename, "Original filename", 1024);
    const declaredMime = request.headers.get("x-forensic-declared-mime");
    if (declaredMime !== null) forensicText(declaredMime, "Declared MIME", 200);
    const context = await captureForensicAcquisitionContext();
    const evidence = await acquireEvidence({ caseId, originalFilename, declaredMime, sourceMethod: "upload", ...context }, request.body);
    return forensicJson({ evidence }, 201);
  } catch (error) { return forensicError(error); }
}
