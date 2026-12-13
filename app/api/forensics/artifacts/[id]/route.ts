import { getCaseArtifact } from "@/lib/forensics/store";
import { openVerifiedArtifact, readArtifactBytes } from "@/lib/forensics/storage";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";
import { readGovernedAudioPreview } from "@/lib/forensics/audio-read-server";
import { readGovernedVideoPreview } from "@/lib/forensics/video-navigation-read-server";
import { readGovernedAudioNavigation } from "@/lib/forensics/audio-navigation-read-server";
import { readGovernedAudioWindowPreview } from "@/lib/forensics/audio-window-read-server";

export const dynamic = "force-dynamic";
/**
 * Serves one artifact of a forensic case, verified against its recorded SHA-256.
 * Query: `caseId` (required) and optional `display` with `receiptId`: `png` shows a recorded display proxy inline;
 * `mp4`, `wav`, `audio-window` and `audio-navigation` play only the exact media that receipt governs, with byte
 * Range support. Without `display` the bytes download as `application/octet-stream`.
 * 404 when the artifact is not in the case; 403 for an encoded original (originals leave only through an explicit
 * export), an inline `png` that is not a display proxy, or audio the receipt does not govern; 409 for an `mp4` the
 * navigation receipt does not govern, or a display proxy that is not a PNG; 416 for an unsatisfiable Range. Writes
 * nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const caseId = forensicId(new URL(request.url).searchParams.get("caseId"));
    const artifact = getCaseArtifact(caseId, forensicId((await params).id));
    if (!artifact) return forensicJson({ error: "Artifact not found in this case." }, 404);
    if (artifact.storage === "originals") return forensicJson({ error: "Original source media is available only through an explicit export." }, 403);
    if (new URL(request.url).searchParams.get("display") === "audio-navigation") {
      // Only this versioned method's exact retained native WAVE or selected
      // WAVE may play. This grants no generic native/derived inline permission.
      const receiptId = forensicId(new URL(request.url).searchParams.get("receiptId"));
      const governed = await readGovernedAudioNavigation(receiptId, caseId, artifact.id);
      const headers = { "content-type": "audio/wav", "x-content-sha256": governed.sha256, "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "accept-ranges": "bytes" };
      const raw = request.headers.get("range");
      if (raw !== null) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(raw), size = governed.byteLength;
        const refused = () => new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
        if (!match || !match[1] && !match[2]) return refused();
        const first = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2])), last = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
        if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 0 || first >= size || last < first || !match[1] && Number(match[2]) <= 0) return refused();
        const opened = await openVerifiedArtifact(governed, { start: first, end: last });
        return new Response(opened.stream, { status: 206, headers: { ...headers, "content-length": String(last - first + 1), "content-range": `bytes ${first}-${last}/${size}` } });
      }
      const opened = await openVerifiedArtifact(governed);
      return new Response(opened.stream, { headers: { ...headers, "content-length": String(opened.byteLength) } });
    }
    if (new URL(request.url).searchParams.get("display") === "mp4") {
      const receiptId = forensicId(new URL(request.url).searchParams.get("receiptId"));
      const governed = await readGovernedVideoPreview(receiptId, caseId, artifact.id);
      const headers = { "content-type": "video/mp4", "x-content-sha256": governed.sha256, "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "accept-ranges": "bytes" };
      const raw = request.headers.get("range");
      if (raw !== null) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(raw), size = governed.byteLength;
        const refused = () => new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
        if (!match || !match[1] && !match[2]) return refused();
        const first = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2])), last = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
        if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 0 || first >= size || last < first || !match[1] && Number(match[2]) <= 0) return refused();
        const opened = await openVerifiedArtifact(governed, { start: first, end: last });
        return new Response(opened.stream, { status: 206, headers: { ...headers, "content-length": String(last - first + 1), "content-range": `bytes ${first}-${last}/${size}` } });
      }
      const opened = await openVerifiedArtifact(governed);
      return new Response(opened.stream, { headers: { ...headers, "content-length": String(opened.byteLength) } });
    }
    const display = new URL(request.url).searchParams.get("display");
    if (display === "wav" || display === "audio-window") {
      // Each mode is one versioned receipt's exact selected-PCM WAV; neither grants the other's.
      const receiptId = forensicId(new URL(request.url).searchParams.get("receiptId"));
      const governed = await (display === "wav" ? readGovernedAudioPreview : readGovernedAudioWindowPreview)(receiptId, caseId, artifact.id), bytes = governed.bytes;
      const headers = { "content-type": "audio/wav", "x-content-sha256": artifact.sha256, "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "accept-ranges": "bytes" };
      const range = request.headers.get("range");
      if (range !== null) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!match || !match[1] && !match[2]) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${bytes.length}` } });
        let start = match[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match[2])), end = match[1] ? match[2] ? Math.min(bytes.length - 1, Number(match[2])) : bytes.length - 1 : bytes.length - 1;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= bytes.length || end < start || !match[1] && Number(match[2]) <= 0) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${bytes.length}` } });
        return new Response(new Uint8Array(bytes.subarray(start, end + 1)), { status: 206, headers: { ...headers, "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${bytes.length}` } });
      }
      return new Response(new Uint8Array(bytes), { headers: { ...headers, "content-length": String(bytes.length) } });
    }
    if (new URL(request.url).searchParams.get("display") === "png") {
      if (artifact.role !== "display-proxy") return forensicJson({ error: "Only a recorded display proxy can be shown inline." }, 403);
      // Same bound as the native-frames display proxy itself (width × height × 4 at 16.7 MP).
      const bytes = await readArtifactBytes(artifact, 64 * 1024 ** 2);
      if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return forensicJson({ error: "Display proxy is not a PNG." }, 409);
      return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", "content-length": String(bytes.length), "x-content-sha256": artifact.sha256, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
    }
    const opened = await openVerifiedArtifact(artifact);
    return new Response(opened.stream, { headers: {
      "content-type": "application/octet-stream", "content-length": String(opened.byteLength),
      "content-disposition": `attachment; filename="${artifact.role}-${artifact.sha256}.bin"`,
      "x-content-sha256": artifact.sha256, "cache-control": "no-store",
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
    } });
  } catch (error) { return forensicError(error); }
}
