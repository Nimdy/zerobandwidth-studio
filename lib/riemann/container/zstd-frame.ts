/**
 * RFC 8878 Zstandard frame validator for ZRE v1 chunk payloads — structure only, NO decoding.
 *
 * Owner: docs/riemann/05-container-format-v1.md §5. A ZSTD chunk payload must be exactly one ordinary frame with
 * Frame_Content_Size present and equal to R, Content_Checksum present, Dictionary_ID_Flag zero, reserved/unused
 * descriptor bits zero and Window_Size at most 16 MiB; blocks are walked to the last block, followed by exactly
 * four checksum bytes and then the end of the payload (no skippable, concatenated or trailing data).
 *
 * The walk also bounds the decoded size before any decoder runs: Raw and RLE blocks declare their regenerated size,
 * and if those alone exceed R the frame is a bomb (DECODE_LIMIT). Compressed blocks are bounded later by the decoder's
 * exact-output-length cap.
 */
import { FORMAT_ZSTD_WINDOW_MAX } from "../limits.ts";
import { zreError } from "./format.ts";

export const ZSTD_MAGIC = 0xfd2fb528;
const SKIPPABLE_MASK = 0xfffffff0;
const SKIPPABLE_MAGIC = 0x184d2a50;
const BLOCK_SIZE_MAX = 128 * 1024;

export interface ZstdFrameInfo {
  frameContentSize: number;
  windowSize: number;
  singleSegment: boolean;
  headerBytes: number;
  blocks: number;
  /** Sum of Raw and RLE regenerated sizes (compressed blocks are not counted). */
  literalRegeneratedBytes: number;
}

const fail = (reason: string, message: string) => zreError("INTEGRITY_FAILED", reason, message);
const unsupported = (reason: string, message: string) => zreError("FORMAT_UNSUPPORTED", reason, message);
const limit = (reason: string, message: string) => zreError("DECODE_LIMIT", reason, message);

/**
 * Validates `payload` as exactly one v1-profile Zstd frame that must decode to `expectedContentSize` bytes.
 * Throws RiemannContractError; returns the frame description on success.
 */
export function validateZstdFrame(payload: Uint8Array, expectedContentSize: number): ZstdFrameInfo {
  const n = payload.length;
  if (n < 4) throw fail("zstd_truncated", "Zstd payload is shorter than a frame magic.");
  const magic = (payload[0] | (payload[1] << 8) | (payload[2] << 16) | (payload[3] << 24)) >>> 0;
  if ((magic & SKIPPABLE_MASK) >>> 0 === SKIPPABLE_MAGIC) throw unsupported("zstd_skippable", "Skippable Zstd frames are not permitted.");
  if (magic !== ZSTD_MAGIC) throw fail("zstd_magic", "Zstd payload does not start with the frame magic.");
  if (n < 5) throw fail("zstd_truncated", "Zstd frame header is incomplete.");
  const fhd = payload[4];
  const fcsFlag = fhd >> 6;
  const singleSegment = ((fhd >> 5) & 1) === 1;
  const unusedBit = (fhd >> 4) & 1;
  const reservedBit = (fhd >> 3) & 1;
  const checksumFlag = (fhd >> 2) & 1;
  const dictIdFlag = fhd & 3;
  if (reservedBit !== 0) throw unsupported("zstd_reserved_bit", "Zstd frame header reserved bit is set.");
  if (unusedBit !== 0) throw unsupported("zstd_unused_bit", "Zstd frame header unused bit is set.");
  if (dictIdFlag !== 0) throw unsupported("zstd_dictionary", "Zstd frames with a dictionary ID are not permitted.");
  if (checksumFlag !== 1) throw unsupported("zstd_no_checksum", "Zstd frame must carry a content checksum.");

  let pos = 5;
  let windowSize = 0;
  if (!singleSegment) {
    if (pos >= n) throw fail("zstd_truncated", "Zstd window descriptor is missing.");
    const wd = payload[pos++];
    const exponent = wd >> 3;
    const mantissa = wd & 7;
    const windowLog = 10 + exponent;
    // Computed in floating point is exact here: windowLog <= 41 and the result < 2^53.
    const base = 2 ** windowLog;
    windowSize = base + (base / 8) * mantissa;
  }
  const fcsBytes = fcsFlag === 0 ? (singleSegment ? 1 : 0) : fcsFlag === 1 ? 2 : fcsFlag === 2 ? 4 : 8;
  if (fcsBytes === 0) throw unsupported("zstd_no_content_size", "Zstd frame must declare its content size.");
  if (pos + fcsBytes > n) throw fail("zstd_truncated", "Zstd frame content size field is incomplete.");
  let fcs = 0;
  for (let i = fcsBytes - 1; i >= 0; i--) fcs = fcs * 256 + payload[pos + i];
  if (fcsBytes === 2) fcs += 256;
  pos += fcsBytes;
  if (singleSegment) windowSize = fcs;
  if (windowSize > FORMAT_ZSTD_WINDOW_MAX) throw limit("zstd_window", "Zstd window exceeds the 16 MiB limit.");
  if (fcs !== expectedContentSize) throw fail("zstd_content_size", "Zstd frame content size differs from the chunk raw_bytes.");
  const headerBytes = pos;

  const blockMax = Math.min(windowSize, BLOCK_SIZE_MAX);
  let blocks = 0;
  let literal = 0;
  for (;;) {
    if (pos + 3 > n) throw fail("zstd_truncated", "Zstd block header is incomplete.");
    const bh = payload[pos] | (payload[pos + 1] << 8) | (payload[pos + 2] << 16);
    pos += 3;
    const last = (bh & 1) === 1;
    const type = (bh >> 1) & 3;
    const size = bh >>> 3;
    blocks++;
    if (type === 3) throw fail("zstd_reserved_block", "Zstd block type 3 is reserved.");
    if (size > blockMax) throw fail("zstd_block_size", "Zstd block exceeds the maximum block size.");
    if (type === 0) {
      if (pos + size > n) throw fail("zstd_truncated", "Zstd raw block is incomplete.");
      pos += size;
      literal += size;
    } else if (type === 1) {
      if (pos + 1 > n) throw fail("zstd_truncated", "Zstd RLE block is incomplete.");
      pos += 1;
      literal += size;
    } else {
      if (pos + size > n) throw fail("zstd_truncated", "Zstd compressed block is incomplete.");
      pos += size;
    }
    if (literal > expectedContentSize) throw limit("zstd_bomb", "Zstd blocks regenerate more bytes than the frame declares.");
    if (last) break;
  }
  if (pos + 4 > n) throw fail("zstd_truncated", "Zstd content checksum is incomplete.");
  pos += 4;
  if (pos !== n) throw fail("zstd_trailing", "Bytes follow the Zstd frame inside the chunk payload.");
  return { frameContentSize: fcs, windowSize, singleSegment, headerBytes, blocks, literalRegeneratedBytes: literal };
}
