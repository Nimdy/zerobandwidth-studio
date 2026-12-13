import "server-only";
import { constants, promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { RiemannContractError, isSha256, isUuid, toCount } from "./contracts";
import { getArtifact, type ArtifactRecord } from "./store-server";
import { initializeRiemannStorage, resolveLocator, riemannRoots } from "./storage-server";
import { parseWav, type WavView } from "./adapters/pcm-wav.ts";
import { parseSafetensors, type SafetensorsView } from "./adapters/safetensors.ts";
import { parsePly } from "./adapters/ply.ts";
import { readU32 } from "./benchmarks/words.ts";

/**
 * SERVER-SIDE ARTIFACT PREVIEWS (GET /api/riemann/artifacts/[id]/preview): a bounded look at one PUBLISHED artifact's
 * bytes for the Lab's instruments, computed here and never in the browser.
 *
 *  - BOUNDED READ: at most PREVIEW_READ_MAX_BYTES (16 MiB) from offset 0, whatever the object's size. `sample` says
 *    exactly what was read: {bytesRead, totalBytes, complete} (Count strings). The preview does NOT re-hash the whole
 *    object (that would be an unbounded read); before reading it re-checks the object's shape the way the download does
 *    (a regular file, not a symlink, one link, the recorded size, the same inode once opened).
 *  - DETECTION uses only the P13 adapters' own parsers (pcm-wav in prefix mode, safetensors and ply on whole files).
 *    A file whose magic names one of those formats but which the adapter refuses reports `adapter.detected` with the
 *    adapter's own refusal {code, detail}; safetensors and ply validate whole files only, so a file of their format
 *    larger than the read bound is reported with a "limit" refusal rather than parsed from a prefix. Nothing is
 *    inferred beyond what the adapter validated: tensor shapes are read from the header the adapter accepted.
 *  - KINDS: "pcm-waveform" (an accepted WAV: per-channel min/max envelope of the frames inside the read bound), "tensor"
 *    (an accepted safetensors file: ≤ 256 tensors with dtype, shape and stats for F16/BF16/F32/F64), otherwise
 *    "byte-stats". Byte statistics of the bytes read are ALWAYS present as `byteStats`; for kind "byte-stats" the same
 *    fields are also at the top level.
 *  - CACHE: one JSON file per artifact SHA-256 under `<reports>/previews/` (private, written atomically). A cached
 *    preview is served only when it parses and its schema, version and SHA-256 match; anything else is recomputed.
 *    Nothing is written to the database.
 */

export const PREVIEW_READ_MAX_BYTES = 16 * 1024 * 1024;
export const PREVIEW_ENVELOPE_MAX_BUCKETS = 2048;
export const PREVIEW_MAX_TENSORS = 256;
export const PREVIEW_SCHEMA = "riemann-artifact-preview/v1";
export const PREVIEW_VERSION = 1;
const CACHE_FILE_MAX_BYTES = 16 * 1024 * 1024;

export type PreviewAdapterId = "pcm-wav" | "safetensors" | "ply";

export interface ByteStats {
  histogram: number[];
  entropyBitsPerByte: number;
  zeroFraction: number;
  printableFraction: number;
}

export interface PreviewSample {
  bytesRead: string;
  totalBytes: string;
  complete: boolean;
}

export interface PreviewAdapter {
  detected: PreviewAdapterId | null;
  refusal: { code: string; detail: string } | null;
}

export interface TensorStats {
  min: number | null;
  max: number | null;
  mean: number | null;
  nanCount: number;
  infCount: number;
}

export interface TensorPreview {
  name: string;
  dtype: string;
  shape: number[];
  stats: TensorStats | null;
}

export type ArtifactPreview =
  | ({ kind: "pcm-waveform"; channels: number; sampleRate: number; bitsPerSample: number; frames: number; durationSeconds: number | null;
    /** Frames the envelope covers (those inside the read bound). */
    envelopeFrames: number; envelope: { min: number; max: number }[][]; byteStats: ByteStats; adapter: PreviewAdapter; sample: PreviewSample })
  | ({ kind: "tensor"; tensorCount: number; tensorsTruncated: boolean; tensors: TensorPreview[]; byteStats: ByteStats; adapter: PreviewAdapter; sample: PreviewSample })
  | ({ kind: "byte-stats"; byteStats: ByteStats; adapter: PreviewAdapter; sample: PreviewSample } & ByteStats);

// ---------------------------------------------------------------------------------------------------------------
// Pure computation over a bounded prefix

export function byteStats(bytes: Uint8Array): ByteStats {
  const histogram = new Array<number>(256).fill(0);
  for (let i = 0; i < bytes.length; i++) histogram[bytes[i]]++;
  const n = bytes.length;
  let entropy = 0;
  let printable = 0;
  for (let b = 0; b < 256; b++) {
    const c = histogram[b];
    if (c > 0) entropy -= (c / n) * Math.log2(c / n);
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d) printable += c;
  }
  return {
    histogram,
    entropyBitsPerByte: n ? entropy : 0,
    zeroFraction: n ? histogram[0] / n : 0,
    printableFraction: n ? printable / n : 0,
  };
}

const fourcc = (b: Uint8Array, o: number) => (b.length >= o + 4 ? String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]) : "");

function looksLikeWav(b: Uint8Array): boolean {
  return ["RIFF", "RF64", "RIFX", "BW64"].includes(fourcc(b, 0)) && fourcc(b, 8) === "WAVE";
}

function looksLikeSafetensors(b: Uint8Array): boolean {
  if (b.length < 9) return false;
  return readU32(b, 4) === 0 && readU32(b, 0) >= 2 && b[8] === 0x7b;
}

function looksLikePly(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x70 && b[1] === 0x6c && b[2] === 0x79 && (b[3] === 0x0a || b[3] === 0x0d);
}

function sampleAt(b: Uint8Array, o: number, width: number): number {
  if (width === 2) { const v = b[o] | (b[o + 1] << 8); return v >= 0x8000 ? v - 0x10000 : v; }
  if (width === 3) { const v = b[o] | (b[o + 1] << 8) | (b[o + 2] << 16); return v >= 0x800000 ? v - 0x1000000 : v; }
  return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24); // signed by JS's 32-bit OR
}

function waveform(view: WavView, prefix: Uint8Array) {
  const frames = Math.floor(view.dataBytes / view.blockAlign);
  const available = Math.max(0, Math.min(view.dataBytes, prefix.length - view.dataOffset));
  const framesRead = Math.min(frames, Math.floor(available / view.blockAlign));
  const buckets = Math.min(PREVIEW_ENVELOPE_MAX_BUCKETS, framesRead);
  const width = view.bytesPerSample;
  const scale = Math.pow(2, view.bitsPerSample - 1);
  const envelope: { min: number; max: number }[][] = [];
  for (let c = 0; c < view.channels; c++) envelope.push([]);
  for (let k = 0; k < buckets; k++) {
    const from = Math.floor((k * framesRead) / buckets);
    const to = Math.floor(((k + 1) * framesRead) / buckets);
    for (let c = 0; c < view.channels; c++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let f = from; f < to; f++) {
        const v = sampleAt(prefix, view.dataOffset + f * view.blockAlign + c * width, width);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      envelope[c].push({ min: lo / scale, max: hi / scale });
    }
  }
  return {
    channels: view.channels, sampleRate: view.sampleRate, bitsPerSample: view.bitsPerSample, frames,
    durationSeconds: view.sampleRate > 0 ? frames / view.sampleRate : null, envelopeFrames: framesRead, envelope,
  };
}

const F32 = new DataView(new ArrayBuffer(4));

function halfToNumber(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exp = (bits >> 10) & 0x1f;
  const mant = bits & 0x3ff;
  if (exp === 0) return sign * mant * Math.pow(2, -24);
  if (exp === 31) return mant ? NaN : sign * Infinity;
  return sign * (1 + mant / 1024) * Math.pow(2, exp - 15);
}

function bf16ToNumber(bits: number): number {
  F32.setUint32(0, (bits << 16) >>> 0, false);
  return F32.getFloat32(0, false);
}

function tensorStats(bytes: Uint8Array, dtype: string, begin: number, elements: number): TensorStats {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let finite = 0;
  let nanCount = 0;
  let infCount = 0;
  for (let i = 0; i < elements; i++) {
    let v: number;
    if (dtype === "F64") v = dv.getFloat64(begin + 8 * i, true);
    else if (dtype === "F32") v = dv.getFloat32(begin + 4 * i, true);
    else if (dtype === "F16") v = halfToNumber(dv.getUint16(begin + 2 * i, true));
    else v = bf16ToNumber(dv.getUint16(begin + 2 * i, true));
    if (Number.isNaN(v)) { nanCount++; continue; }
    if (!Number.isFinite(v)) { infCount++; continue; }
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    finite++;
  }
  return { min: finite ? min : null, max: finite ? max : null, mean: finite ? sum / finite : null, nanCount, infCount };
}

const STAT_DTYPES = ["F16", "BF16", "F32", "F64"];

function tensors(view: SafetensorsView, bytes: Uint8Array) {
  // The header the adapter validated, read again only for the shapes (the view carries element counts, not shapes).
  const header = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(8, 8 + view.headerBytes))) as Record<string, { shape: number[] }>;
  const listed = view.tensors.slice(0, PREVIEW_MAX_TENSORS);
  return {
    tensorCount: view.tensors.length,
    tensorsTruncated: view.tensors.length > listed.length,
    tensors: listed.map((t) => ({
      name: t.name, dtype: t.dtype, shape: [...header[t.name].shape],
      // The whole file is inside the read bound whenever the adapter accepted it here.
      stats: STAT_DTYPES.includes(t.dtype) && t.end <= bytes.length ? tensorStats(bytes, t.dtype, t.begin, t.elements) : null,
    })),
  };
}

/**
 * The preview of a prefix `bytes` of an object of `totalBytes` bytes (bytes.length ≤ PREVIEW_READ_MAX_BYTES). Pure:
 * no I/O; the caller read the prefix.
 */
export function computePreview(bytes: Uint8Array, totalBytes: number): ArtifactPreview {
  if (bytes.length > PREVIEW_READ_MAX_BYTES) throw new RangeError("a preview reads at most PREVIEW_READ_MAX_BYTES");
  const complete = bytes.length === totalBytes;
  const sample: PreviewSample = { bytesRead: toCount(bytes.length), totalBytes: toCount(totalBytes), complete };
  const stats = byteStats(bytes);
  const plain = (adapter: PreviewAdapter): ArtifactPreview => ({ kind: "byte-stats", ...stats, byteStats: stats, adapter, sample });
  const wholeFileOnly = (detected: PreviewAdapterId): ArtifactPreview => plain({
    detected, refusal: { code: "limit", detail: `The preview reads at most ${PREVIEW_READ_MAX_BYTES} bytes; the ${detected} adapter validates whole files only.` },
  });

  if (looksLikeWav(bytes)) {
    const d = parseWav(bytes, totalBytes);
    if (!d.supported) return plain({ detected: "pcm-wav", refusal: { code: d.refusal.code, detail: d.refusal.detail } });
    return { kind: "pcm-waveform", ...waveform(d.view, bytes), byteStats: stats, adapter: { detected: "pcm-wav", refusal: null }, sample };
  }
  if (looksLikeSafetensors(bytes)) {
    if (!complete) return wholeFileOnly("safetensors");
    const d = parseSafetensors(bytes);
    if (!d.supported) return plain({ detected: "safetensors", refusal: { code: d.refusal.code, detail: d.refusal.detail } });
    return { kind: "tensor", ...tensors(d.view, bytes), byteStats: stats, adapter: { detected: "safetensors", refusal: null }, sample };
  }
  if (looksLikePly(bytes)) {
    if (!complete) return wholeFileOnly("ply");
    const d = parsePly(bytes);
    return plain({ detected: "ply", refusal: d.supported ? null : { code: d.refusal.code, detail: d.refusal.detail } });
  }
  return plain({ detected: null, refusal: null });
}

// ---------------------------------------------------------------------------------------------------------------
// Bounded read and the per-SHA cache

/** Re-check the published object and read at most PREVIEW_READ_MAX_BYTES from offset 0. */
async function readBoundedPrefix(artifact: ArtifactRecord): Promise<{ bytes: Uint8Array; totalBytes: number }> {
  const size = BigInt(artifact.byteLength);
  const file = resolveLocator(artifact.locator);
  const changed = () => new RiemannContractError("SOURCE_CHANGED", "The published object no longer matches its record.");
  const stat = await fs.lstat(file, { bigint: true }).catch(() => null);
  if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.nlink !== BigInt(1) || stat.size !== size) throw changed();
  if (size > BigInt(Number.MAX_SAFE_INTEGER)) throw changed();
  const total = Number(size);
  const want = Math.min(total, PREVIEW_READ_MAX_BYTES);
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => { throw changed(); });
  try {
    const opened = await handle.stat({ bigint: true });
    if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size !== size) throw changed();
    const buffer = new Uint8Array(want);
    let read = 0;
    while (read < want) {
      const { bytesRead } = await handle.read(buffer, read, want - read, read);
      if (bytesRead === 0) throw changed();
      read += bytesRead;
    }
    return { bytes: buffer, totalBytes: total };
  } finally {
    await handle.close();
  }
}

async function previewsDirectory(): Promise<string> {
  const roots = await initializeRiemannStorage();
  const dir = path.join(roots.reports, "previews");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new RiemannContractError("RESOURCE_UNAVAILABLE", "Riemann storage is not a private directory.");
  if ((stat.mode & 0o077) !== 0) await fs.chmod(dir, 0o700);
  return dir;
}

/** Where the cached preview of the bytes with this SHA-256 lives. */
export function previewCachePath(sha256: string): string {
  if (!isSha256(sha256)) throw new RiemannContractError("SPEC_INVALID", "Artifact digest must be SHA-256 hex.");
  return path.join(riemannRoots().reports, "previews", `${sha256}.json`);
}

const KINDS = ["pcm-waveform", "tensor", "byte-stats"];

async function readCache(sha256: string, totalBytes: string): Promise<ArtifactPreview | null> {
  const file = previewCachePath(sha256);
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > CACHE_FILE_MAX_BYTES) return null;
    const parsed = JSON.parse(await fs.readFile(file, "utf8")) as { schema?: unknown; previewVersion?: unknown; sha256?: unknown; preview?: ArtifactPreview };
    const p = parsed?.preview;
    if (parsed.schema !== PREVIEW_SCHEMA || parsed.previewVersion !== PREVIEW_VERSION || parsed.sha256 !== sha256 || !p || typeof p !== "object"
      || !KINDS.includes(p.kind) || !p.sample || p.sample.totalBytes !== totalBytes || !p.byteStats || !Array.isArray(p.byteStats.histogram)
      || p.byteStats.histogram.length !== 256 || !p.adapter) return null;
    return p;
  } catch {
    return null;
  }
}

async function writeCache(sha256: string, preview: ArtifactPreview): Promise<void> {
  try {
    const dir = await previewsDirectory();
    const tmp = path.join(dir, `.${sha256}.${randomUUID()}.tmp`);
    const handle = await fs.open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    try {
      await handle.writeFile(JSON.stringify({ schema: PREVIEW_SCHEMA, previewVersion: PREVIEW_VERSION, sha256, preview }));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, previewCachePath(sha256));
  } catch (error) {
    // A cache that cannot be written costs a recomputation next time, never the answer.
    console.error("[riemann-preview] cache not written", (error as NodeJS.ErrnoException)?.code ?? "unknown");
  }
}

/** The preview of one published artifact, from its per-SHA cache or computed from a bounded read. Writes no row. */
export async function artifactPreview(artifactId: string): Promise<ArtifactPreview & { artifactId: string; sha256: string; cached: boolean }> {
  if (!isUuid(artifactId)) throw new RiemannContractError("INVALID_ID", "Artifact ID must be a canonical UUID v4.");
  const artifact = getArtifact(artifactId);
  if (!artifact) throw new RiemannContractError("NOT_FOUND", "No published Riemann artifact has that ID.");
  // A Studio artifact resolved into the Lab is an exact COPY published in Riemann's own content-addressed store
  // (integrations/studio-server.ts: owner "studio", copied: true), so its preview reads that copy, never the Studio
  // original. A Forensics export is a REFERENCE whose bytes stay with the Forensics owner: no preview is offered.
  if (artifact.owner !== "riemann" && artifact.owner !== "studio") throw new RiemannContractError("NOT_FOUND", "This artifact's bytes are held by their owner; no preview is offered.");
  const cached = await readCache(artifact.sha256, toCount(BigInt(artifact.byteLength)));
  if (cached) {
    // The object is still re-checked (shape only, no read) before a cached preview is served.
    const file = resolveLocator(artifact.locator);
    const stat = await fs.lstat(file, { bigint: true }).catch(() => null);
    if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.nlink !== BigInt(1) || stat.size !== BigInt(artifact.byteLength)) {
      throw new RiemannContractError("SOURCE_CHANGED", "The published object no longer matches its record.");
    }
    return { ...cached, artifactId, sha256: artifact.sha256, cached: true };
  }
  const { bytes, totalBytes } = await readBoundedPrefix(artifact);
  const preview = computePreview(bytes, totalBytes);
  await writeCache(artifact.sha256, preview);
  return { ...preview, artifactId, sha256: artifact.sha256, cached: false };
}
