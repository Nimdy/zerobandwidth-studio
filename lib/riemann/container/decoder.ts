/**
 * Bounded streaming ZRE v1 decoder — the 05 §7 state machine.
 *
 * header (validated against format AND job limits before anything is allocated) → manifest (digest, strict JCS,
 * exact schema, agreement with the header) → K records (header checks, bounded payload read, stored digest, frame
 * validation, exact-length decode, raw digest, commitment) → terminal (digest, every field) → strict EOF.
 *
 * Memory: one encoded and one decoded chunk at a time; nothing proportional to K. Decoded bytes of a chunk reach the
 * caller's sink only after that chunk's raw digest verified; the caller owns quarantine and atomic publication and
 * must not adopt anything unless decodeZre resolves. Every refusal is a RiemannContractError (see format.ts for the
 * code classes); `details.reason` names the exact check.
 */
import { createHash } from "node:crypto";

import { RiemannContractError } from "../contracts.ts";
import {
  BASELINE_PROFILE,
  FORMAT_CHUNK_HEADER_BYTES,
  FORMAT_DECODED_CHUNK_MAX,
  FORMAT_HEADER_BYTES,
  FORMAT_ORIGINAL_BYTES_MAX,
  FORMAT_STORED_CHUNK_PARSER_MAX,
  FORMAT_TERMINAL_BYTES,
  FORMAT_ZSTD_WINDOW_MAX,
  maxInnerBytes,
} from "../limits.ts";
import {
  CHUNK_CODEC_RAW,
  type ZreHeader,
  type ZreManifest,
  bytesEqual,
  chainStart,
  chainStep,
  checkManifestMatchesHeader,
  parseChunkHeader,
  parseHeader,
  parseManifest,
  parseTerminal,
  sha256,
  toHex,
  zreError,
} from "./format.ts";
import { requireZstd, type ByteSink, type ByteSource } from "./encoder.ts";
import { validateZstdFrame } from "./zstd-frame.ts";

export interface DecodeLimits {
  /** Admitted decoded-total quota. Default: the baseline 4 GiB job quota. Never above the 1 TiB format ceiling. */
  maxOriginalBytes?: bigint;
  /** Admitted inner-container input bound. Default: the format bound 288 + M + 96*K + N. */
  maxInputBytes?: bigint | null;
}

export interface DecodeOptions {
  limits?: DecodeLimits;
  /** Receives each verified decoded chunk in order. Omit to verify only. */
  sink?: ByteSink;
  signal?: AbortSignal;
}

export interface ZreInspection {
  majorVersion: 1;
  minorVersion: 0;
  manifestBytes: number;
  chunkTarget: number;
  originalBytes: bigint;
  chunkCount: bigint;
  originalSha256: string;
  manifestSha256: string;
  manifest: ZreManifest;
  manifestText: string;
  q0: string;
}

export interface ZreVerification extends ZreInspection {
  storedPayloadBytes: bigint;
  totalBytes: bigint;
  zstdChunks: number;
  rawChunks: number;
  chainSha256: string;
  terminalSha256: string;
}

const integrity = (reason: string, message: string, extra: Record<string, string | number | boolean | null> = {}) =>
  zreError("INTEGRITY_FAILED", reason, message, extra);
const limit = (reason: string, message: string) => zreError("DECODE_LIMIT", reason, message);

/** Exact-length reader over an async byte source with an input-byte bound. */
class ByteReader {
  private readonly iterator: AsyncIterator<Uint8Array> | Iterator<Uint8Array>;
  private pending: Uint8Array = new Uint8Array(0);
  private done = false;
  offset = BigInt(0);
  bound: bigint | null = null;

  constructor(source: ByteSource) {
    const asyncIt = (source as AsyncIterable<Uint8Array>)[Symbol.asyncIterator];
    this.iterator = asyncIt ? asyncIt.call(source) : (source as Iterable<Uint8Array>)[Symbol.iterator]();
  }

  private async pull(): Promise<boolean> {
    if (this.done) return false;
    for (;;) {
      const next = await this.iterator.next();
      if (next.done) { this.done = true; return false; }
      const value = next.value;
      if (!(value instanceof Uint8Array)) throw new RiemannContractError("SPEC_INVALID", "Container source must yield Uint8Array chunks.");
      if (value.length > 0) { this.pending = value; return true; }
    }
  }

  /** Reads exactly n bytes into a new buffer (n already validated by the caller). */
  async read(n: number): Promise<Uint8Array> {
    if (this.bound !== null && this.offset + BigInt(n) > this.bound) {
      throw limit("input_bytes", "The container is longer than its admitted input bound.");
    }
    const out = new Uint8Array(n);
    let filled = 0;
    while (filled < n) {
      if (this.pending.length === 0 && !(await this.pull())) {
        throw integrity("truncated", "The container ended early.", { offset: Number(this.offset) + filled });
      }
      const take = Math.min(n - filled, this.pending.length);
      out.set(this.pending.subarray(0, take), filled);
      this.pending = this.pending.subarray(take);
      filled += take;
    }
    this.offset += BigInt(n);
    return out;
  }

  async expectEof(): Promise<void> {
    if (this.pending.length > 0 || (await this.pull())) {
      throw integrity("trailing_data", "Bytes follow the terminal.");
    }
  }

  async close(): Promise<void> {
    if (!this.done && typeof this.iterator.return === "function") {
      this.done = true;
      try { await this.iterator.return(); } catch { /* the source is being abandoned after a refusal */ }
    }
  }
}

function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new RiemannContractError("CANCELLED", "Decoding was cancelled.", { reason: "cancelled" });
}

function resolveQuota(limits: DecodeLimits | undefined): { maxOriginalBytes: bigint; maxInputBytes: bigint | null } {
  let maxOriginalBytes = limits?.maxOriginalBytes ?? BASELINE_PROFILE.maxExpandedBytes;
  if (maxOriginalBytes > FORMAT_ORIGINAL_BYTES_MAX) maxOriginalBytes = FORMAT_ORIGINAL_BYTES_MAX;
  if (maxOriginalBytes < BigInt(0)) maxOriginalBytes = BigInt(0);
  const maxInputBytes = limits?.maxInputBytes ?? null;
  return { maxOriginalBytes, maxInputBytes };
}

async function readPreamble(reader: ByteReader, options: DecodeOptions): Promise<{ header: ZreHeader; headerBytes: Uint8Array; manifestBytes: Uint8Array; inspection: ZreInspection }> {
  const quota = resolveQuota(options.limits);
  if (quota.maxInputBytes !== null) reader.bound = quota.maxInputBytes;
  const headerBytes = await reader.read(FORMAT_HEADER_BYTES);
  const header = parseHeader(headerBytes, quota);
  const formatBound = maxInnerBytes(header.manifestBytes, header.chunkCount, header.originalBytes);
  reader.bound = quota.maxInputBytes !== null && quota.maxInputBytes < formatBound ? quota.maxInputBytes : formatBound;
  const manifestBytes = await reader.read(header.manifestBytes);
  if (!bytesEqual(sha256(manifestBytes), header.manifestSha256)) {
    throw integrity("manifest_sha256", "Manifest digest does not match the header.");
  }
  const manifest = parseManifest(manifestBytes);
  checkManifestMatchesHeader(manifest, header);
  return {
    header,
    headerBytes,
    manifestBytes,
    inspection: {
      majorVersion: 1,
      minorVersion: 0,
      manifestBytes: header.manifestBytes,
      chunkTarget: header.chunkTarget,
      originalBytes: header.originalBytes,
      chunkCount: header.chunkCount,
      originalSha256: toHex(header.originalSha256),
      manifestSha256: toHex(header.manifestSha256),
      manifest,
      manifestText: new TextDecoder().decode(manifestBytes),
      q0: toHex(chainStart(headerBytes, manifestBytes)),
    },
  };
}

/** Reads and validates only the header and manifest. It does NOT verify the chunks, terminal or EOF. */
export async function inspectZre(source: ByteSource, options: DecodeOptions = {}): Promise<ZreInspection> {
  const reader = new ByteReader(source);
  try {
    return (await readPreamble(reader, options)).inspection;
  } finally {
    await reader.close();
  }
}

function decodeZstd(payload: Uint8Array, rawBytes: number): Uint8Array {
  validateZstdFrame(payload, rawBytes);
  const zstd = requireZstd();
  let windowLogMax = 0;
  while (2 ** windowLogMax < FORMAT_ZSTD_WINDOW_MAX) windowLogMax++;
  let out: Uint8Array;
  try {
    out = zstd.decompress(payload, rawBytes, { [zstd.constants.ZSTD_d_windowLogMax]: windowLogMax });
  } catch (error) {
    const code = String((error as { code?: unknown }).code ?? "");
    if (code === "ERR_BUFFER_TOO_LARGE" || code === "ZSTD_error_dstSize_tooSmall") {
      throw limit("zstd_bomb", "The Zstd frame decodes beyond its declared size.");
    }
    if (code === "ZSTD_error_frameParameter_windowTooLarge") throw limit("zstd_window", "The Zstd frame window exceeds 16 MiB.");
    if (code === "ZSTD_error_checksum_wrong") throw integrity("zstd_checksum", "The Zstd content checksum does not match.");
    throw integrity("zstd_decode", "The Zstd frame could not be decoded.", { zstd: code || null });
  }
  if (out.length !== rawBytes) throw integrity("zstd_output_length", "The Zstd frame decoded to the wrong length.");
  return out;
}

/**
 * Fully decodes and verifies a container. Resolves only when every check in 05 §6–§7 passed, including strict EOF.
 */
export async function decodeZre(source: ByteSource, options: DecodeOptions = {}): Promise<ZreVerification> {
  const reader = new ByteReader(source);
  try {
    checkAborted(options.signal);
    const { header, inspection, headerBytes, manifestBytes } = await readPreamble(reader, options);
    const codec = inspection.manifest.encoding.codec;
    const c = BigInt(header.chunkTarget);
    const n = header.originalBytes;
    let q = chainStart(headerBytes, manifestBytes);
    const fileHash = createHash("sha256");
    let decodedTotal = BigInt(0);
    let stored = BigInt(0);
    let zstdChunks = 0;
    let rawChunks = 0;

    for (let i = BigInt(0); i < header.chunkCount; i++) {
      checkAborted(options.signal);
      const chunkHeaderBytes = await reader.read(FORMAT_CHUNK_HEADER_BYTES);
      const ch = parseChunkHeader(chunkHeaderBytes);
      if (ch.index !== i) throw integrity("chunk_index", "Chunk index is out of order or repeated.", { expected: Number(i) });
      if (ch.rawOffset !== i * c) throw integrity("chunk_offset", "Chunk raw_offset is not index * chunk target.");
      if (ch.rawBytes > FORMAT_DECODED_CHUNK_MAX) throw limit("raw_bytes", "Declared chunk raw_bytes exceeds 16 MiB.");
      if (ch.storedBytes > FORMAT_STORED_CHUNK_PARSER_MAX) throw limit("stored_bytes", "Declared chunk stored_bytes exceeds the parser ceiling.");
      if (ch.rawBytes === 0) throw integrity("zero_length_chunk", "Zero-length chunk records are invalid.");
      const remaining = n - i * c;
      const expectedRaw = remaining < c ? remaining : c;
      if (BigInt(ch.rawBytes) !== expectedRaw) throw integrity("chunk_raw_bytes", "Chunk raw_bytes does not match its position.");
      if (ch.codec === CHUNK_CODEC_RAW) {
        if (ch.storedBytes !== ch.rawBytes) throw integrity("raw_stored_bytes", "A RAW chunk must store exactly its raw bytes.");
        if (!bytesEqual(ch.rawSha256, ch.storedSha256)) throw integrity("raw_digest_fields", "A RAW chunk's two digests must be equal.");
      } else {
        if (codec !== "zstd") throw integrity("chunk_codec_manifest", "A raw manifest allows RAW chunk records only.");
        if (ch.storedBytes === 0 || ch.storedBytes >= ch.rawBytes) {
          throw integrity("zstd_stored_bytes", "A ZSTD chunk must store strictly fewer bytes than it decodes to.");
        }
      }
      const payload = await reader.read(ch.storedBytes);
      if (!bytesEqual(sha256(payload), ch.storedSha256)) throw integrity("stored_sha256", "Chunk stored digest does not match.", { index: Number(i) });
      const decoded = ch.codec === CHUNK_CODEC_RAW ? payload : decodeZstd(payload, ch.rawBytes);
      if (!bytesEqual(sha256(decoded), ch.rawSha256)) throw integrity("raw_sha256", "Chunk decoded digest does not match.", { index: Number(i) });
      q = chainStep(q, chunkHeaderBytes, payload);
      fileHash.update(decoded);
      decodedTotal += BigInt(decoded.length);
      stored += BigInt(payload.length);
      if (ch.codec === CHUNK_CODEC_RAW) rawChunks++;
      else zstdChunks++;
      if (options.sink) await options.sink(decoded);
    }

    checkAborted(options.signal);
    const terminalBytes = await reader.read(FORMAT_TERMINAL_BYTES);
    const t = parseTerminal(terminalBytes);
    const observedSha = new Uint8Array(fileHash.digest());
    const beforeTerminal = BigInt(FORMAT_HEADER_BYTES + header.manifestBytes) + BigInt(FORMAT_CHUNK_HEADER_BYTES) * header.chunkCount + stored;
    if (t.chunkCount !== header.chunkCount) throw integrity("terminal_chunk_count", "Terminal chunk_count differs from the header.");
    if (decodedTotal !== n) throw integrity("decoded_length", "Decoded length differs from the header.");
    if (t.originalBytes !== n) throw integrity("terminal_original_bytes", "Terminal original_bytes differs from the decoded total.");
    if (t.storedPayloadBytes !== stored) throw integrity("terminal_stored_payload_bytes", "Terminal stored_payload_bytes differs from the records.");
    if (t.bytesBeforeTerminal !== beforeTerminal || reader.offset - BigInt(FORMAT_TERMINAL_BYTES) !== beforeTerminal) {
      throw integrity("terminal_bytes_before_terminal", "Terminal bytes_before_terminal differs from the stream offset.");
    }
    if (!bytesEqual(observedSha, header.originalSha256)) throw integrity("decoded_sha256", "Decoded file digest differs from the header.");
    if (!bytesEqual(t.originalSha256, header.originalSha256)) throw integrity("terminal_original_sha256", "Terminal original_sha256 differs from the header.");
    if (!bytesEqual(t.chainSha256, q)) throw integrity("terminal_chain_sha256", "Terminal chain digest differs from the rolling commitment.");
    await reader.expectEof();
    return {
      ...inspection,
      storedPayloadBytes: stored,
      totalBytes: reader.offset,
      zstdChunks,
      rawChunks,
      chainSha256: toHex(q),
      terminalSha256: toHex(t.terminalSha256),
    };
  } finally {
    await reader.close();
  }
}
