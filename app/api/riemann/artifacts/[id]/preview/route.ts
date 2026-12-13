import { artifactPreview } from "@/lib/riemann/preview-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * A server-computed, bounded preview of one PUBLISHED artifact: `{artifactId, sha256, cached, kind, ..., byteStats,
 * adapter: {detected: "pcm-wav"|"safetensors"|"ply"|null, refusal: {code, detail}|null}, sample: {bytesRead,
 * totalBytes, complete}}` (byte counts are Count strings). At most the first 16 MiB is read; the object's shape is
 * re-checked (regular file, one link, recorded size, same inode) but the whole object is not re-hashed. kind
 * "pcm-waveform" adds {channels, sampleRate, bitsPerSample, frames, durationSeconds, envelopeFrames, envelope: per
 * channel ≤ 2,048 {min, max} in full-scale units}; "tensor" adds {tensorCount, tensorsTruncated, tensors: ≤ 256
 * {name, dtype, shape, stats: {min, max, mean, nanCount, infCount} | null}}; "byte-stats" repeats byteStats' fields
 * {histogram[256], entropyBitsPerByte, zeroFraction, printableFraction} at the top level. Detection uses only the P13
 * adapters' parsers. Cached per artifact SHA-256 in Riemann's private reports storage; writes no database row. A Studio
 * artifact's preview reads the Lab's own copy of it; a Forensics export is a reference held by its owner (404).
 * 400 INVALID_ID, 404 NOT_FOUND, 409 SOURCE_CHANGED.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    return riemannJson({ ...(await artifactPreview((await params).id)) });
  } catch (error) { return riemannErrorResponse(error); }
}
