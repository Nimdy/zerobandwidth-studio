/**
 * ZRE container v1.0 wire format — constants, fixed-structure encode/parse, manifest schema and rolling commitment.
 *
 * Normative owner: docs/riemann/05-container-format-v1.md. Every structure here is fixed-width little-endian with
 * checked arithmetic; u64 fields are bigint and never pass through a float. This module allocates nothing whose size
 * comes from untrusted input: callers read the bytes, these functions validate them.
 *
 * Refusal classes (RiemannContractError codes; `details.reason` names the exact check):
 *  - FORMAT_UNSUPPORTED — a recognisable v1 container asks for something this v1.0 decoder does not support:
 *    wrong file magic, another major/minor, nonzero flags or reserved bytes, an unknown chunk codec byte, a manifest
 *    `schema`/codec/dictionary/transform/preservation value outside v1, or Zstd frame features outside the v1 profile
 *    (dictionary, missing checksum or content size, skippable frame, reserved/unused descriptor bits).
 *  - INTEGRITY_FAILED — the bytes contradict themselves: digests, the rolling commitment, counts, offsets, lengths,
 *    a noncanonical or out-of-schema manifest, a malformed frame, trailing data. Truncation is INTEGRITY_FAILED with
 *    `details.reason = "truncated"`.
 *  - DECODE_LIMIT — a declared size beyond the format ceiling or the admitted job limit, or a frame that would
 *    decode beyond its declared size (bomb). Refused before allocation.
 */
import { createHash } from "node:crypto";

import { RiemannContractError, type RiemannErrorCode } from "../contracts.ts";
import {
  FORMAT_CHUNK_COUNT_MAX,
  FORMAT_CHUNK_HEADER_BYTES,
  FORMAT_CHUNK_TARGET_MAX,
  FORMAT_HEADER_BYTES,
  FORMAT_MANIFEST_MAX_BYTES,
  FORMAT_ORIGINAL_BYTES_MAX,
  FORMAT_TERMINAL_BYTES,
  expectedChunkCount,
} from "../limits.ts";
import { JcsError, assertCanonical, canonicalizeJcs, type JcsObject, type JcsValue } from "../jcs.ts";

// ---------------------------------------------------------------------------------------------------------------
// Constants

export const ZRE_MAGIC = Uint8Array.of(0x5a, 0x52, 0x45, 0x00, 0x0d, 0x0a, 0x1a, 0x0a);
export const ZRE_CHUNK_MAGIC = Uint8Array.of(0x5a, 0x52, 0x43, 0x4b);
export const ZRE_TERMINAL_MAGIC = Uint8Array.of(0x5a, 0x52, 0x45, 0x45, 0x4e, 0x44, 0x00, 0x0a);
export const ZRE_MAJOR = 1;
export const ZRE_MINOR = 0;
export const ZRE_MANIFEST_SCHEMA = "zre.manifest.v1";

export const CHUNK_CODEC_RAW = 0;
export const CHUNK_CODEC_ZSTD = 1;
export type ChunkCodec = typeof CHUNK_CODEC_RAW | typeof CHUNK_CODEC_ZSTD;
export type ManifestCodec = "raw" | "zstd";

/** Domain strings: exact ASCII with one final NUL (05 §6). */
export const DOMAIN_CHAIN_START = asciiZ("ZREv1-chain-start");
export const DOMAIN_CHAIN_STEP = asciiZ("ZREv1-chain-step");
export const DOMAIN_TERMINAL = asciiZ("ZREv1-terminal");

function asciiZ(s: string): Uint8Array {
  const out = new Uint8Array(s.length + 1);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const U32_MAX = BigInt(0xffffffff);
const U64_MAX = BigInt("18446744073709551615");

// ---------------------------------------------------------------------------------------------------------------
// Errors

export function zreError(code: RiemannErrorCode, reason: string, message: string, extra: Record<string, string | number | boolean | null> = {}): RiemannContractError {
  return new RiemannContractError(code, message, { reason, ...extra });
}

const integrity = (reason: string, message: string, extra: Record<string, string | number | boolean | null> = {}) =>
  zreError("INTEGRITY_FAILED", reason, message, extra);
const unsupported = (reason: string, message: string) => zreError("FORMAT_UNSUPPORTED", reason, message);
const limit = (reason: string, message: string) => zreError("DECODE_LIMIT", reason, message);

// ---------------------------------------------------------------------------------------------------------------
// Checked little-endian integers

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function readU16(bytes: Uint8Array, offset: number): number {
  return view(bytes).getUint16(offset, true);
}
export function readU32(bytes: Uint8Array, offset: number): number {
  return view(bytes).getUint32(offset, true);
}
export function readU64(bytes: Uint8Array, offset: number): bigint {
  return view(bytes).getBigUint64(offset, true);
}

function checkedU(value: number | bigint, max: bigint, field: string): bigint {
  const big = typeof value === "bigint" ? value : Number.isSafeInteger(value) ? BigInt(value) : BigInt(-1);
  if (big < BigInt(0) || big > max) throw new RangeError(`${field} is not a representable unsigned integer.`);
  return big;
}

export function writeU16(bytes: Uint8Array, offset: number, value: number, field = "u16"): void {
  view(bytes).setUint16(offset, Number(checkedU(value, BigInt(0xffff), field)), true);
}
export function writeU32(bytes: Uint8Array, offset: number, value: number, field = "u32"): void {
  view(bytes).setUint32(offset, Number(checkedU(value, U32_MAX, field)), true);
}
export function writeU64(bytes: Uint8Array, offset: number, value: bigint | number, field = "u64"): void {
  view(bytes).setBigUint64(offset, checkedU(value, U64_MAX, field), true);
}

function allZero(bytes: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i++) if (bytes[i] !== 0) return false;
  return true;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function toHex(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, "0");
  return s;
}

export function fromSha256Hex(hex: string, field = "sha256"): Uint8Array {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new RiemannContractError("SPEC_INVALID", `${field} must be 64 lowercase hex characters.`);
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function sha256(...parts: Uint8Array[]): Uint8Array {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
}

// ---------------------------------------------------------------------------------------------------------------
// Fixed header (128 bytes)

export interface ZreHeader {
  manifestBytes: number;
  chunkTarget: number;
  originalBytes: bigint;
  chunkCount: bigint;
  originalSha256: Uint8Array;
  manifestSha256: Uint8Array;
}

export function encodeHeader(h: ZreHeader): Uint8Array {
  const out = new Uint8Array(FORMAT_HEADER_BYTES);
  out.set(ZRE_MAGIC, 0);
  writeU16(out, 8, ZRE_MAJOR);
  writeU16(out, 10, ZRE_MINOR);
  writeU32(out, 12, 0);
  writeU32(out, 16, FORMAT_HEADER_BYTES);
  writeU32(out, 20, h.manifestBytes, "manifest_bytes");
  writeU32(out, 24, h.chunkTarget, "raw_chunk_target");
  writeU64(out, 32, h.originalBytes, "original_bytes");
  writeU64(out, 40, h.chunkCount, "chunk_count");
  if (h.originalSha256.length !== 32 || h.manifestSha256.length !== 32) throw new RangeError("digest must be 32 bytes");
  out.set(h.originalSha256, 48);
  out.set(h.manifestSha256, 80);
  return out;
}

export interface HeaderLimits {
  /** Admitted decoded-total quota; the lesser of this and the 1 TiB format ceiling applies. */
  maxOriginalBytes: bigint;
  /** Admitted inner-container input bound, or null for the format bound alone. */
  maxInputBytes: bigint | null;
}

/**
 * Validates a 128-byte header completely, including the declared lengths against format and job limits, before the
 * caller allocates the manifest or schedules output (05 §7).
 */
export function parseHeader(bytes: Uint8Array, limits: HeaderLimits): ZreHeader {
  if (bytes.length !== FORMAT_HEADER_BYTES) throw integrity("truncated", "The header is incomplete.");
  if (!bytesEqual(bytes.subarray(0, 8), ZRE_MAGIC)) throw unsupported("magic", "This is not a ZRE container (file magic).");
  const major = readU16(bytes, 8);
  const minor = readU16(bytes, 10);
  if (major !== ZRE_MAJOR || minor !== ZRE_MINOR) {
    throw zreError("FORMAT_UNSUPPORTED", "version", `ZRE version ${major}.${minor} is not supported; this decoder reads 1.0 only.`, { major, minor });
  }
  if (readU32(bytes, 12) !== 0) throw unsupported("header_flags", "Header flags must be zero in v1.0.");
  if (readU32(bytes, 16) !== FORMAT_HEADER_BYTES) throw integrity("header_bytes", "header_bytes must be 128.");
  if (!allZero(bytes, 28, 32) || !allZero(bytes, 112, 128)) throw unsupported("header_reserved", "Header reserved bytes must be zero in v1.0.");

  const manifestBytes = readU32(bytes, 20);
  const chunkTarget = readU32(bytes, 24);
  const originalBytes = readU64(bytes, 32);
  const chunkCount = readU64(bytes, 40);

  if (manifestBytes === 0) throw integrity("manifest_bytes", "manifest_bytes must be at least 1.");
  if (manifestBytes > FORMAT_MANIFEST_MAX_BYTES) throw limit("manifest_bytes", "Declared manifest exceeds the 1 MiB format limit.");
  if (chunkTarget === 0) throw integrity("raw_chunk_target", "raw_chunk_target must be at least 1.");
  if (chunkTarget > FORMAT_CHUNK_TARGET_MAX) throw limit("raw_chunk_target", "Declared chunk target exceeds the 16 MiB format limit.");
  if (originalBytes > FORMAT_ORIGINAL_BYTES_MAX) throw limit("original_bytes", "Declared original length exceeds the 1 TiB format ceiling.");
  const quota = limits.maxOriginalBytes < FORMAT_ORIGINAL_BYTES_MAX ? limits.maxOriginalBytes : FORMAT_ORIGINAL_BYTES_MAX;
  if (originalBytes > quota) throw limit("original_bytes_quota", "Declared original length exceeds the admitted job quota.");
  if (chunkCount > BigInt(FORMAT_CHUNK_COUNT_MAX)) throw limit("chunk_count", "Declared chunk count exceeds the format limit.");
  if (chunkCount !== expectedChunkCount(originalBytes, chunkTarget)) {
    throw integrity("chunk_count", "chunk_count does not match original_bytes and raw_chunk_target.");
  }
  if (limits.maxInputBytes !== null) {
    const fixed = BigInt(FORMAT_HEADER_BYTES + FORMAT_TERMINAL_BYTES + manifestBytes) + BigInt(FORMAT_CHUNK_HEADER_BYTES) * chunkCount;
    if (fixed > limits.maxInputBytes) throw limit("input_bytes", "Declared framing alone exceeds the admitted input bound.");
  }
  return {
    manifestBytes,
    chunkTarget,
    originalBytes,
    chunkCount,
    originalSha256: bytes.slice(48, 80),
    manifestSha256: bytes.slice(80, 112),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Manifest (JCS, exact v1 schema)

export interface ZreManifest {
  schema: typeof ZRE_MANIFEST_SCHEMA;
  original: { byte_length: number; sha256: string };
  encoding: { codec: ManifestCodec; dictionary: "none"; preservation_scope: "whole_file"; transform: "none" };
  encoder: { name: string; version: string };
  filename_advisory?: string;
}

const ENCODER_FIELD = /^[A-Za-z0-9._+-]{1,64}$/;

export function isValidEncoderField(value: unknown): value is string {
  return typeof value === "string" && ENCODER_FIELD.test(value);
}

/** 05 §4: 1–255 UTF-8 bytes; no '/', '\\', U+0000–U+001F or U+007F; not "." or "..". */
export function isValidFilenameAdvisory(value: unknown): value is string {
  if (typeof value !== "string" || value === "." || value === "..") return false;
  const length = new TextEncoder().encode(value).length;
  if (length < 1 || length > 255) return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f || c === 0x2f || c === 0x5c) return false;
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = value.charCodeAt(i + 1);
      if (!(d >= 0xdc00 && d <= 0xdfff)) return false;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return false;
  }
  return true;
}

export interface ManifestInput {
  codec: ManifestCodec;
  originalBytes: bigint;
  originalSha256Hex: string;
  encoderName: string;
  encoderVersion: string;
  filenameAdvisory?: string;
}

/** Canonical manifest bytes. Refuses (SPEC_INVALID) anything the decoder would refuse. */
export function encodeManifest(input: ManifestInput): Uint8Array {
  if (input.codec !== "raw" && input.codec !== "zstd") throw new RiemannContractError("CODEC_UNSUPPORTED", "Manifest codec must be raw or zstd.");
  if (input.originalBytes < BigInt(0) || input.originalBytes > FORMAT_ORIGINAL_BYTES_MAX) {
    throw new RiemannContractError("SPEC_INVALID", "original byte_length is outside the format range.");
  }
  if (!/^[0-9a-f]{64}$/.test(input.originalSha256Hex)) throw new RiemannContractError("SPEC_INVALID", "original sha256 must be lowercase hex.");
  if (!isValidEncoderField(input.encoderName) || !isValidEncoderField(input.encoderVersion)) {
    throw new RiemannContractError("SPEC_INVALID", "encoder name and version must be 1–64 characters of [A-Za-z0-9._+-].");
  }
  const manifest: JcsObject = {
    schema: ZRE_MANIFEST_SCHEMA,
    original: { byte_length: Number(input.originalBytes), sha256: input.originalSha256Hex },
    encoding: { codec: input.codec, dictionary: "none", preservation_scope: "whole_file", transform: "none" },
    encoder: { name: input.encoderName, version: input.encoderVersion },
  };
  if (input.filenameAdvisory !== undefined) {
    if (!isValidFilenameAdvisory(input.filenameAdvisory)) throw new RiemannContractError("SPEC_INVALID", "filename_advisory is not a permitted advisory name.");
    manifest.filename_advisory = input.filenameAdvisory;
  }
  const bytes = canonicalizeJcs(manifest);
  if (bytes.length > FORMAT_MANIFEST_MAX_BYTES) throw new RiemannContractError("MANIFEST_LIMIT", "Manifest exceeds 1 MiB.");
  return bytes;
}

function isPlainObject(value: JcsValue | undefined): value is JcsObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(obj: JcsObject, required: readonly string[], optional: readonly string[], where: string): void {
  const keys = Object.keys(obj);
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) throw integrity("manifest_schema", `Manifest ${where} is missing "${key}".`);
  }
  for (const key of keys) {
    if (!required.includes(key) && !optional.includes(key)) throw integrity("manifest_schema", `Manifest ${where} has an out-of-schema field.`);
  }
}

/**
 * Validates manifest bytes: strict UTF-8, duplicate-aware parse, exact JCS form, exact v1 schema. Does NOT compare
 * against the header — see checkManifestMatchesHeader.
 */
export function parseManifest(bytes: Uint8Array): ZreManifest {
  let value: JcsValue;
  try {
    value = assertCanonical(bytes, { maxDepth: 3 });
  } catch (error) {
    if (error instanceof JcsError) throw integrity(`manifest_${error.reason}`, `Manifest is not canonical JSON (${error.reason}).`);
    throw error;
  }
  if (!isPlainObject(value)) throw integrity("manifest_schema", "Manifest must be a JSON object.");
  exactKeys(value, ["schema", "original", "encoding", "encoder"], ["filename_advisory"], "root");
  if (typeof value.schema !== "string") throw integrity("manifest_schema", "Manifest schema must be a string.");
  if (value.schema !== ZRE_MANIFEST_SCHEMA) throw unsupported("manifest_schema_id", "Manifest schema identifier is not zre.manifest.v1.");

  const original = value.original;
  if (!isPlainObject(original)) throw integrity("manifest_schema", "Manifest original must be an object.");
  exactKeys(original, ["byte_length", "sha256"], [], "original");
  const byteLength = original.byte_length;
  if (typeof byteLength !== "number" || !Number.isSafeInteger(byteLength) || byteLength < 0 || BigInt(byteLength) > FORMAT_ORIGINAL_BYTES_MAX) {
    throw integrity("manifest_schema", "Manifest original.byte_length must be an integer within the format range.");
  }
  if (typeof original.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(original.sha256)) {
    throw integrity("manifest_schema", "Manifest original.sha256 must be 64 lowercase hex characters.");
  }

  const encoding = value.encoding;
  if (!isPlainObject(encoding)) throw integrity("manifest_schema", "Manifest encoding must be an object.");
  exactKeys(encoding, ["codec", "dictionary", "preservation_scope", "transform"], [], "encoding");
  for (const key of ["codec", "dictionary", "preservation_scope", "transform"]) {
    if (typeof encoding[key] !== "string") throw integrity("manifest_schema", `Manifest encoding.${key} must be a string.`);
  }
  if (encoding.codec !== "raw" && encoding.codec !== "zstd") throw unsupported("manifest_codec", "Manifest codec is not raw or zstd.");
  if (encoding.dictionary !== "none") throw unsupported("manifest_dictionary", "Manifest dictionary must be none in v1.");
  if (encoding.preservation_scope !== "whole_file") throw unsupported("manifest_preservation_scope", "Manifest preservation_scope must be whole_file in v1.");
  if (encoding.transform !== "none") throw unsupported("manifest_transform", "Manifest transform must be none in v1.");

  const encoder = value.encoder;
  if (!isPlainObject(encoder)) throw integrity("manifest_schema", "Manifest encoder must be an object.");
  exactKeys(encoder, ["name", "version"], [], "encoder");
  if (!isValidEncoderField(encoder.name) || !isValidEncoderField(encoder.version)) {
    throw integrity("manifest_schema", "Manifest encoder name/version must be 1–64 characters of [A-Za-z0-9._+-].");
  }

  const manifest: ZreManifest = {
    schema: ZRE_MANIFEST_SCHEMA,
    original: { byte_length: byteLength, sha256: original.sha256 },
    encoding: { codec: encoding.codec, dictionary: "none", preservation_scope: "whole_file", transform: "none" },
    encoder: { name: encoder.name, version: encoder.version },
  };
  if (Object.prototype.hasOwnProperty.call(value, "filename_advisory")) {
    if (!isValidFilenameAdvisory(value.filename_advisory)) throw integrity("manifest_filename_advisory", "Manifest filename_advisory is not a permitted advisory name.");
    manifest.filename_advisory = value.filename_advisory;
  }
  return manifest;
}

export function checkManifestMatchesHeader(manifest: ZreManifest, header: ZreHeader): void {
  if (BigInt(manifest.original.byte_length) !== header.originalBytes) {
    throw integrity("manifest_byte_length", "Manifest original.byte_length differs from the header.");
  }
  if (manifest.original.sha256 !== toHex(header.originalSha256)) {
    throw integrity("manifest_original_sha256", "Manifest original.sha256 differs from the header.");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Chunk record header (96 bytes)

export interface ChunkHeader {
  codec: number;
  index: bigint;
  rawOffset: bigint;
  rawBytes: number;
  storedBytes: number;
  rawSha256: Uint8Array;
  storedSha256: Uint8Array;
}

export function encodeChunkHeader(c: ChunkHeader): Uint8Array {
  const out = new Uint8Array(FORMAT_CHUNK_HEADER_BYTES);
  out.set(ZRE_CHUNK_MAGIC, 0);
  writeU16(out, 4, FORMAT_CHUNK_HEADER_BYTES);
  if (!Number.isInteger(c.codec) || c.codec < 0 || c.codec > 255) throw new RangeError("codec must be a u8");
  out[6] = c.codec;
  out[7] = 0;
  writeU64(out, 8, c.index, "index");
  writeU64(out, 16, c.rawOffset, "raw_offset");
  writeU32(out, 24, c.rawBytes, "raw_bytes");
  writeU32(out, 28, c.storedBytes, "stored_bytes");
  if (c.rawSha256.length !== 32 || c.storedSha256.length !== 32) throw new RangeError("digest must be 32 bytes");
  out.set(c.rawSha256, 32);
  out.set(c.storedSha256, 64);
  return out;
}

/** Structural parse of a chunk header: magic, size, codec byte, flags. Sequence/length rules are the decoder's. */
export function parseChunkHeader(bytes: Uint8Array): ChunkHeader {
  if (bytes.length !== FORMAT_CHUNK_HEADER_BYTES) throw integrity("truncated", "A chunk header is incomplete.");
  if (!bytesEqual(bytes.subarray(0, 4), ZRE_CHUNK_MAGIC)) throw integrity("chunk_magic", "Chunk record magic is wrong.");
  if (readU16(bytes, 4) !== FORMAT_CHUNK_HEADER_BYTES) throw integrity("chunk_header_bytes", "Chunk header_bytes must be 96.");
  const codec = bytes[6];
  if (codec !== CHUNK_CODEC_RAW && codec !== CHUNK_CODEC_ZSTD) throw unsupported("chunk_codec", `Chunk codec byte ${codec} is not supported.`);
  if (bytes[7] !== 0) throw unsupported("chunk_flags", "Chunk flags must be zero in v1.0.");
  return {
    codec,
    index: readU64(bytes, 8),
    rawOffset: readU64(bytes, 16),
    rawBytes: readU32(bytes, 24),
    storedBytes: readU32(bytes, 28),
    rawSha256: bytes.slice(32, 64),
    storedSha256: bytes.slice(64, 96),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Terminal (160 bytes)

export interface ZreTerminal {
  chunkCount: bigint;
  originalBytes: bigint;
  storedPayloadBytes: bigint;
  bytesBeforeTerminal: bigint;
  originalSha256: Uint8Array;
  chainSha256: Uint8Array;
}

export interface ParsedTerminal extends ZreTerminal {
  terminalSha256: Uint8Array;
}

export function encodeTerminal(t: ZreTerminal): Uint8Array {
  const out = new Uint8Array(FORMAT_TERMINAL_BYTES);
  out.set(ZRE_TERMINAL_MAGIC, 0);
  writeU32(out, 8, FORMAT_TERMINAL_BYTES);
  writeU32(out, 12, 0);
  writeU64(out, 16, t.chunkCount, "chunk_count");
  writeU64(out, 24, t.originalBytes, "original_bytes");
  writeU64(out, 32, t.storedPayloadBytes, "stored_payload_bytes");
  writeU64(out, 40, t.bytesBeforeTerminal, "bytes_before_terminal");
  out.set(t.originalSha256, 48);
  out.set(t.chainSha256, 80);
  out.set(terminalDigest(out.subarray(0, 128)), 128);
  return out;
}

export function terminalDigest(first128: Uint8Array): Uint8Array {
  return sha256(DOMAIN_TERMINAL, first128);
}

/** Structural parse: magic, size, terminal digest, flags, reserved. Field equality is the decoder's. */
export function parseTerminal(bytes: Uint8Array): ParsedTerminal {
  if (bytes.length !== FORMAT_TERMINAL_BYTES) throw integrity("truncated", "The terminal is incomplete.");
  if (!bytesEqual(bytes.subarray(0, 8), ZRE_TERMINAL_MAGIC)) throw integrity("terminal_magic", "Terminal magic is wrong.");
  if (readU32(bytes, 8) !== FORMAT_TERMINAL_BYTES) throw integrity("terminal_bytes", "terminal_bytes must be 160.");
  if (!bytesEqual(terminalDigest(bytes.subarray(0, 128)), bytes.subarray(128, 160))) {
    throw integrity("terminal_sha256", "Terminal digest does not match its fields.");
  }
  if (readU32(bytes, 12) !== 0) throw unsupported("terminal_flags", "Terminal flags must be zero in v1.0.");
  if (!allZero(bytes, 112, 128)) throw unsupported("terminal_reserved", "Terminal reserved bytes must be zero in v1.0.");
  return {
    chunkCount: readU64(bytes, 16),
    originalBytes: readU64(bytes, 24),
    storedPayloadBytes: readU64(bytes, 32),
    bytesBeforeTerminal: readU64(bytes, 40),
    originalSha256: bytes.slice(48, 80),
    chainSha256: bytes.slice(80, 112),
    terminalSha256: bytes.slice(128, 160),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Rolling commitment (05 §6): only the current 32-byte Q is kept.

export function chainStart(header128: Uint8Array, manifest: Uint8Array): Uint8Array {
  return sha256(DOMAIN_CHAIN_START, header128, manifest);
}

export function chainStep(q: Uint8Array, chunkHeader96: Uint8Array, storedPayload: Uint8Array): Uint8Array {
  return sha256(DOMAIN_CHAIN_STEP, q, chunkHeader96, storedPayload);
}
