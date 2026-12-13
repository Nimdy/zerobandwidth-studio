/**
 * Streaming ZRE v1 encoder (docs/riemann/05-container-format-v1.md §3–§6).
 *
 * The caller preflights a stable source and supplies its length N and SHA-256; the header is emitted from those
 * values, and the encoder recomputes both from the bytes it actually reads, refusing with SOURCE_CHANGED (before the
 * terminal is written) when they drift. Memory is one raw chunk buffer of min(C, N) bytes plus one compressed frame.
 *
 * Codec policy: `raw` writes RAW records only. `zstd` compresses each chunk independently with node:zlib Zstd
 * (checksum on, content size on, dictionary ID off, no dictionary) and writes RAW for that chunk whenever the complete
 * frame is not strictly shorter than R. Every emitted frame is re-validated against the v1 frame profile.
 */
import { createHash } from "node:crypto";
import * as zlib from "node:zlib";

import { RiemannContractError } from "../contracts.ts";
import {
  FORMAT_CHUNK_COUNT_MAX,
  FORMAT_CHUNK_HEADER_BYTES,
  FORMAT_CHUNK_TARGET_DEFAULT,
  FORMAT_CHUNK_TARGET_MAX,
  FORMAT_HEADER_BYTES,
  FORMAT_ORIGINAL_BYTES_MAX,
  expectedChunkCount,
} from "../limits.ts";
import {
  CHUNK_CODEC_RAW,
  CHUNK_CODEC_ZSTD,
  type ManifestCodec,
  chainStart,
  chainStep,
  encodeChunkHeader,
  encodeHeader,
  encodeManifest,
  encodeTerminal,
  fromSha256Hex,
  sha256,
  toHex,
} from "./format.ts";
import { validateZstdFrame } from "./zstd-frame.ts";

export const DEFAULT_ENCODER_NAME = "zerobandwidth-zre";
export const DEFAULT_ENCODER_VERSION = "1.0.0";
export const DEFAULT_ZSTD_LEVEL = 3;

export type ByteSource = AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
export type ByteSink = (bytes: Uint8Array) => void | Promise<void>;

export interface EncodeOptions {
  codec: ManifestCodec;
  /** Zstd level, integer 1–19. Ignored for raw. Default 3. */
  level?: number;
  /** Raw chunk target C, 1–16 MiB. Default 4 MiB. */
  chunkTarget?: number;
  /** Preflight length N of the stable source. */
  originalBytes: bigint;
  /** Preflight SHA-256 (lowercase hex) of the stable source. */
  originalSha256: string;
  encoderName?: string;
  encoderVersion?: string;
  filenameAdvisory?: string;
  signal?: AbortSignal;
}

export interface EncodeSummary {
  codec: ManifestCodec;
  level: number | null;
  chunkTarget: number;
  originalBytes: bigint;
  originalSha256: string;
  manifestBytes: number;
  chunkCount: bigint;
  zstdChunks: number;
  /** RAW records chosen because the Zstd frame was not strictly shorter (zstd codec only). */
  rawFallbackChunks: number;
  rawChunks: number;
  storedPayloadBytes: bigint;
  totalBytes: bigint;
  chainSha256: string;
  terminalSha256: string;
  /** Wall time spent inside the Zstd compressor, nanoseconds (process.hrtime). */
  compressNanoseconds: bigint;
}

/**
 * The node:zlib Zstd binding (Node >= 22.15). Typed here because the repository's @types/node predates it; the
 * runtime presence is checked, never assumed.
 */
export interface ZstdBinding {
  compress(raw: Uint8Array, params: Record<number, number>): Uint8Array;
  decompress(frame: Uint8Array, maxOutputLength: number, params: Record<number, number>): Uint8Array;
  constants: {
    ZSTD_c_compressionLevel: number;
    ZSTD_c_checksumFlag: number;
    ZSTD_c_contentSizeFlag: number;
    ZSTD_c_dictIDFlag: number;
    ZSTD_d_windowLogMax: number;
  };
}

type ZlibWithZstd = {
  zstdCompressSync?: (b: Uint8Array, o: { params: Record<number, number> }) => Buffer;
  zstdDecompressSync?: (b: Uint8Array, o: { maxOutputLength: number; params: Record<number, number> }) => Buffer;
  constants: Record<string, number | undefined>;
};

export function zstdBinding(): ZstdBinding | null {
  const z = zlib as unknown as ZlibWithZstd;
  const c = z.constants;
  const names = ["ZSTD_c_compressionLevel", "ZSTD_c_checksumFlag", "ZSTD_c_contentSizeFlag", "ZSTD_c_dictIDFlag", "ZSTD_d_windowLogMax"] as const;
  const compress = z.zstdCompressSync;
  const decompress = z.zstdDecompressSync;
  if (typeof compress !== "function" || typeof decompress !== "function") return null;
  if (!names.every((name) => typeof c[name] === "number")) return null;
  const view = (b: Buffer) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  return {
    compress: (raw, params) => view(compress(raw, { params })),
    decompress: (frame, maxOutputLength, params) => view(decompress(frame, { maxOutputLength, params })),
    constants: {
      ZSTD_c_compressionLevel: c.ZSTD_c_compressionLevel as number,
      ZSTD_c_checksumFlag: c.ZSTD_c_checksumFlag as number,
      ZSTD_c_contentSizeFlag: c.ZSTD_c_contentSizeFlag as number,
      ZSTD_c_dictIDFlag: c.ZSTD_c_dictIDFlag as number,
      ZSTD_d_windowLogMax: c.ZSTD_d_windowLogMax as number,
    },
  };
}

export function zstdAvailable(): boolean {
  return zstdBinding() !== null;
}

export function requireZstd(): ZstdBinding {
  const binding = zstdBinding();
  if (!binding) {
    throw new RiemannContractError("PROVIDER_UNAVAILABLE", "This Node runtime has no zlib Zstd support.", { reason: "zstd_unavailable" });
  }
  return binding;
}

function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new RiemannContractError("CANCELLED", "Encoding was cancelled.", { reason: "cancelled" });
}

/** Compresses one chunk as a v1-profile frame, or returns null when it is not strictly shorter than the chunk. */
export function compressChunk(raw: Uint8Array, level: number): Uint8Array | null {
  const zstd = requireZstd();
  const c = zstd.constants;
  const out = zstd.compress(raw, {
    [c.ZSTD_c_compressionLevel]: level,
    [c.ZSTD_c_checksumFlag]: 1,
    [c.ZSTD_c_contentSizeFlag]: 1,
    [c.ZSTD_c_dictIDFlag]: 0,
  });
  if (out.length >= raw.length) return null;
  try {
    validateZstdFrame(out, raw.length);
  } catch (error) {
    const reason = error instanceof RiemannContractError ? String(error.details.reason) : "unknown";
    throw new RiemannContractError("PROVIDER_UNAVAILABLE", "The Zstd provider emitted a frame outside the v1 profile.", { reason: `zstd_provider_${reason}` });
  }
  return out;
}

/**
 * Encodes `source` and hands every output byte, in order, to `write`. Resolves with a summary after the terminal
 * has been written. Refuses (SOURCE_CHANGED) if the streamed bytes differ in length or digest from the preflight.
 */
export async function encodeZre(source: ByteSource, options: EncodeOptions, write: ByteSink): Promise<EncodeSummary> {
  const codec = options.codec;
  if (codec !== "raw" && codec !== "zstd") throw new RiemannContractError("CODEC_UNSUPPORTED", "Codec must be raw or zstd.");
  const chunkTarget = options.chunkTarget ?? FORMAT_CHUNK_TARGET_DEFAULT;
  if (!Number.isInteger(chunkTarget) || chunkTarget < 1 || chunkTarget > FORMAT_CHUNK_TARGET_MAX) {
    throw new RiemannContractError("SPEC_INVALID", "Chunk target must be an integer from 1 to 16 MiB.");
  }
  const level = codec === "zstd" ? options.level ?? DEFAULT_ZSTD_LEVEL : null;
  if (level !== null && (!Number.isInteger(level) || level < 1 || level > 19)) {
    throw new RiemannContractError("SPEC_INVALID", "Zstd level must be an integer from 1 to 19.");
  }
  if (codec === "zstd") requireZstd();
  const n = options.originalBytes;
  if (typeof n !== "bigint" || n < BigInt(0) || n > FORMAT_ORIGINAL_BYTES_MAX) {
    throw new RiemannContractError("SPEC_INVALID", "originalBytes must be a bigint within the 1 TiB format ceiling.");
  }
  const k = expectedChunkCount(n, chunkTarget);
  if (k > BigInt(FORMAT_CHUNK_COUNT_MAX)) throw new RiemannContractError("CHUNK_LIMIT", "The source needs more chunks than the format allows.");
  const expectedSha = fromSha256Hex(options.originalSha256, "originalSha256");

  const manifest = encodeManifest({
    codec,
    originalBytes: n,
    originalSha256Hex: options.originalSha256,
    encoderName: options.encoderName ?? DEFAULT_ENCODER_NAME,
    encoderVersion: options.encoderVersion ?? DEFAULT_ENCODER_VERSION,
    filenameAdvisory: options.filenameAdvisory,
  });
  const header = encodeHeader({
    manifestBytes: manifest.length,
    chunkTarget,
    originalBytes: n,
    chunkCount: k,
    originalSha256: expectedSha,
    manifestSha256: sha256(manifest),
  });
  checkAborted(options.signal);
  await write(header);
  await write(manifest);
  let q = chainStart(header, manifest);

  const fileHash = createHash("sha256");
  const bufferSize = n === BigInt(0) ? 0 : Number(n < BigInt(chunkTarget) ? n : BigInt(chunkTarget));
  const buffer = new Uint8Array(bufferSize);
  let fill = 0;
  let seen = BigInt(0);
  let index = BigInt(0);
  let stored = BigInt(0);
  let zstdChunks = 0;
  let rawFallbackChunks = 0;
  let rawChunks = 0;
  let compressNs = BigInt(0);

  const emit = async (raw: Uint8Array): Promise<void> => {
    checkAborted(options.signal);
    let payload: Uint8Array = raw;
    let chunkCodec = CHUNK_CODEC_RAW;
    if (codec === "zstd") {
      const t0 = process.hrtime.bigint();
      const frame = compressChunk(raw, level as number);
      compressNs += process.hrtime.bigint() - t0;
      if (frame) { payload = frame; chunkCodec = CHUNK_CODEC_ZSTD; zstdChunks++; }
      else rawFallbackChunks++;
    } else rawChunks++;
    const rawDigest = sha256(raw);
    const chunkHeader = encodeChunkHeader({
      codec: chunkCodec,
      index,
      rawOffset: index * BigInt(chunkTarget),
      rawBytes: raw.length,
      storedBytes: payload.length,
      rawSha256: rawDigest,
      storedSha256: chunkCodec === CHUNK_CODEC_RAW ? rawDigest : sha256(payload),
    });
    q = chainStep(q, chunkHeader, payload);
    await write(chunkHeader);
    // A copy: the raw buffer is reused for the next chunk and the sink may keep what it is given.
    await write(chunkCodec === CHUNK_CODEC_RAW ? raw.slice() : payload);
    stored += BigInt(payload.length);
    index++;
  };

  const changed = (reason: string, message: string) =>
    new RiemannContractError("SOURCE_CHANGED", message, { reason });

  for await (const piece of source as AsyncIterable<Uint8Array>) {
    if (!(piece instanceof Uint8Array)) throw new RiemannContractError("SPEC_INVALID", "Source must yield Uint8Array chunks.");
    seen += BigInt(piece.length);
    if (seen > n) throw changed("source_longer", "The source is longer than its preflight length.");
    fileHash.update(piece);
    let offset = 0;
    while (offset < piece.length) {
      const take = Math.min(bufferSize - fill, piece.length - offset);
      buffer.set(piece.subarray(offset, offset + take), fill);
      fill += take;
      offset += take;
      const remaining = n - index * BigInt(chunkTarget);
      const want = remaining < BigInt(chunkTarget) ? Number(remaining) : chunkTarget;
      if (fill === want) {
        await emit(buffer.subarray(0, fill));
        fill = 0;
      }
    }
  }
  if (seen !== n || index !== k || fill !== 0) throw changed("source_shorter", "The source is shorter than its preflight length.");
  const observed = new Uint8Array(fileHash.digest());
  if (toHex(observed) !== options.originalSha256) throw changed("source_digest", "The source digest differs from its preflight digest.");
  checkAborted(options.signal);

  const bytesBeforeTerminal = BigInt(FORMAT_HEADER_BYTES + manifest.length) + BigInt(FORMAT_CHUNK_HEADER_BYTES) * k + stored;
  const terminal = encodeTerminal({
    chunkCount: k,
    originalBytes: n,
    storedPayloadBytes: stored,
    bytesBeforeTerminal,
    originalSha256: observed,
    chainSha256: q,
  });
  await write(terminal);
  return {
    codec,
    level,
    chunkTarget,
    originalBytes: n,
    originalSha256: options.originalSha256,
    manifestBytes: manifest.length,
    chunkCount: k,
    zstdChunks,
    rawFallbackChunks,
    rawChunks,
    storedPayloadBytes: stored,
    totalBytes: bytesBeforeTerminal + BigInt(terminal.length),
    chainSha256: toHex(q),
    terminalSha256: toHex(terminal.subarray(128, 160)),
    compressNanoseconds: compressNs,
  };
}

/** Convenience for small in-memory inputs (tests, fixtures): preflights the bytes itself and returns the container. */
export async function encodeZreBytes(
  bytes: Uint8Array,
  options: Omit<EncodeOptions, "originalBytes" | "originalSha256">,
): Promise<{ container: Uint8Array; summary: EncodeSummary }> {
  const parts: Uint8Array[] = [];
  const summary = await encodeZre(
    [bytes],
    { ...options, originalBytes: BigInt(bytes.length), originalSha256: toHex(sha256(bytes)) },
    (b) => { parts.push(b.slice()); },
  );
  const total = parts.reduce((s, p) => s + p.length, 0);
  const container = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { container.set(p, o); o += p.length; }
  return { container, summary };
}
