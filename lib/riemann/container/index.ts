/**
 * ZRE container v1 public surface (docs/riemann/05-container-format-v1.md).
 *
 * Importable without Next, SQLite, `server-only`, ComfyUI or a browser: the only runtime dependencies are
 * node:crypto (SHA-256) and node:zlib (Zstd, Node >= 22.15). The offline CLI (scripts/riemann/offline/zre.mjs) and
 * future worker providers use this module; neither restates the format.
 */
export {
  CHUNK_CODEC_RAW,
  CHUNK_CODEC_ZSTD,
  DOMAIN_CHAIN_START,
  DOMAIN_CHAIN_STEP,
  DOMAIN_TERMINAL,
  ZRE_CHUNK_MAGIC,
  ZRE_MAGIC,
  ZRE_MAJOR,
  ZRE_MANIFEST_SCHEMA,
  ZRE_MINOR,
  ZRE_TERMINAL_MAGIC,
  bytesEqual,
  chainStart,
  chainStep,
  checkManifestMatchesHeader,
  encodeChunkHeader,
  encodeHeader,
  encodeManifest,
  encodeTerminal,
  fromSha256Hex,
  isValidEncoderField,
  isValidFilenameAdvisory,
  parseChunkHeader,
  parseHeader,
  parseManifest,
  parseTerminal,
  readU16,
  readU32,
  readU64,
  sha256,
  terminalDigest,
  toHex,
  writeU16,
  writeU32,
  writeU64,
  zreError,
} from "./format.ts";
export type {
  ChunkCodec,
  ChunkHeader,
  HeaderLimits,
  ManifestCodec,
  ManifestInput,
  ParsedTerminal,
  ZreHeader,
  ZreManifest,
  ZreTerminal,
} from "./format.ts";
export { ZSTD_MAGIC, validateZstdFrame } from "./zstd-frame.ts";
export type { ZstdFrameInfo } from "./zstd-frame.ts";
export {
  DEFAULT_ENCODER_NAME,
  DEFAULT_ENCODER_VERSION,
  DEFAULT_ZSTD_LEVEL,
  compressChunk,
  encodeZre,
  encodeZreBytes,
  requireZstd,
  zstdAvailable,
  zstdBinding,
} from "./encoder.ts";
export type { ByteSink, ByteSource, EncodeOptions, EncodeSummary, ZstdBinding } from "./encoder.ts";
export { decodeZre, inspectZre } from "./decoder.ts";
export type { DecodeLimits, DecodeOptions, ZreInspection, ZreVerification } from "./decoder.ts";
