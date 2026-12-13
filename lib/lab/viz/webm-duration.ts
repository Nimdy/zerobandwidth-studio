/**
 * GIVE A RECORDED WEBM ITS LENGTH (pure, client-safe).
 *
 * MediaRecorder writes WebM as it goes, so it never knows the length and
 * leaves the Segment's Info without a Duration: players then show no length
 * and no seek bar, and some refuse the file (review, 2026-09-27: ffmpeg read a
 * saved loop as "Duration: N/A"). This writes the Duration element into the
 * Info element, and grows the sizes that contain it. It reads the file's own
 * TimestampScale (1 ms when absent, the Matroska default) and changes no other
 * byte: every Track and Cluster after the Info is copied as it was.
 *
 * Returns the input untouched when the bytes are not a WebM this understands
 * (no EBML header, no Segment, no Info). The Visualize tab tries MP4 first and
 * falls back to WebM only where the browser cannot record MP4.
 */

const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TIMESTAMP_SCALE = 0x2ad7b1;
const DURATION = 0x4489;

interface Vint {
  readonly value: number;
  readonly length: number;
  /** Every value bit set: an element of unknown size. */
  readonly unknown: boolean;
}

function readVint(bytes: Uint8Array, at: number, keepMarker: boolean): Vint | null {
  if (at >= bytes.length) return null;
  const first = bytes[at];
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) { length += 1; mask >>= 1; }
  if (length > 8 || at + length > bytes.length) return null;
  let value = keepMarker ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let index = 1; index < length; index += 1) {
    value = value * 256 + bytes[at + index];
    if (bytes[at + index] !== 0xff) allOnes = false;
  }
  return { value, length, unknown: !keepMarker && allOnes };
}

/** A size as a vint of exactly `length` bytes, or null when it does not fit. */
function writeSize(value: number, length: number): Uint8Array | null {
  if (length < 1 || length > 8 || value >= 2 ** (7 * length) - 1) return null;
  const out = new Uint8Array(length);
  let rest = value;
  for (let index = length - 1; index >= 0; index -= 1) { out[index] = rest % 256; rest = Math.floor(rest / 256); }
  out[0] |= 0x80 >> (length - 1);
  return out;
}

function sizeOfAtLeast(value: number, length: number): Uint8Array {
  for (let bytes = length; bytes <= 8; bytes += 1) {
    const written = writeSize(value, bytes);
    if (written) return written;
  }
  throw new Error("an EBML size too large to write");
}

function readUnsigned(bytes: Uint8Array, at: number, length: number): number {
  let value = 0;
  for (let index = 0; index < length; index += 1) value = value * 256 + bytes[at + index];
  return value;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

interface ElementHead {
  readonly id: number;
  readonly start: number;
  readonly sizeAt: number;
  readonly size: Vint;
  readonly dataAt: number;
}

function readHead(bytes: Uint8Array, at: number): ElementHead | null {
  const id = readVint(bytes, at, true);
  if (!id) return null;
  const size = readVint(bytes, at + id.length, false);
  if (!size) return null;
  return { id: id.value, start: at, sizeAt: at + id.length, size, dataAt: at + id.length + size.length };
}

/** The WebM with its Duration set to `durationMs`; the input itself when it cannot be patched. */
export function withWebmDuration(bytes: Uint8Array, durationMs: number): Uint8Array {
  if (!(durationMs > 0) || !Number.isFinite(durationMs)) return bytes;
  const header = readHead(bytes, 0);
  if (!header || header.id !== EBML_HEADER || header.size.unknown) return bytes;
  const segment = readHead(bytes, header.dataAt + header.size.value);
  if (!segment || segment.id !== SEGMENT) return bytes;
  const segmentEnd = segment.size.unknown ? bytes.length : Math.min(bytes.length, segment.dataAt + segment.size.value);

  let at = segment.dataAt;
  while (at < segmentEnd) {
    const child = readHead(bytes, at);
    if (!child || child.size.unknown) return bytes;
    const childEnd = child.dataAt + child.size.value;
    if (child.id !== INFO) { at = childEnd; continue; }

    /* Inside the Info: the scale, and a Duration if one was written. */
    let scale = 1_000_000;
    let existing: ElementHead | null = null;
    for (let inner = child.dataAt; inner < childEnd;) {
      const element = readHead(bytes, inner);
      if (!element || element.size.unknown) return bytes;
      if (element.id === TIMESTAMP_SCALE) scale = readUnsigned(bytes, element.dataAt, element.size.value) || scale;
      if (element.id === DURATION) existing = element;
      inner = element.dataAt + element.size.value;
    }
    const value = (durationMs * 1_000_000) / scale;
    if (existing && (existing.size.value === 8 || existing.size.value === 4)) {
      const out = bytes.slice();
      const view = new DataView(out.buffer, out.byteOffset + existing.dataAt, existing.size.value);
      if (existing.size.value === 8) view.setFloat64(0, value);
      else view.setFloat32(0, value);
      return out;
    }
    if (existing) return bytes;

    const duration = new Uint8Array(11);
    duration[0] = 0x44;
    duration[1] = 0x89;
    duration[2] = 0x88;
    new DataView(duration.buffer).setFloat64(3, value);
    const infoSize = sizeOfAtLeast(child.size.value + duration.length, child.size.length);
    const grown = infoSize.length - child.size.length + duration.length;
    const segmentSize = segment.size.unknown
      ? bytes.subarray(segment.sizeAt, segment.dataAt)
      : writeSize(segment.size.value + grown, segment.size.length);
    if (!segmentSize) return bytes;
    return concat([
      bytes.subarray(0, segment.sizeAt),
      segmentSize,
      bytes.subarray(segment.dataAt, child.sizeAt),
      infoSize,
      bytes.subarray(child.dataAt, childEnd),
      duration,
      bytes.subarray(childEnd),
    ]);
  }
  return bytes;
}

/** The Duration a WebM's Info holds, in milliseconds, or null (for tests and checks). */
export function webmDurationMs(bytes: Uint8Array): number | null {
  const header = readHead(bytes, 0);
  if (!header || header.id !== EBML_HEADER) return null;
  const segment = readHead(bytes, header.dataAt + header.size.value);
  if (!segment || segment.id !== SEGMENT) return null;
  for (let at = segment.dataAt; at < bytes.length;) {
    const child = readHead(bytes, at);
    if (!child || child.size.unknown) return null;
    if (child.id === INFO) {
      let scale = 1_000_000;
      let duration: number | null = null;
      for (let inner = child.dataAt; inner < child.dataAt + child.size.value;) {
        const element = readHead(bytes, inner);
        if (!element) return null;
        if (element.id === TIMESTAMP_SCALE) scale = readUnsigned(bytes, element.dataAt, element.size.value) || scale;
        if (element.id === DURATION) {
          const view = new DataView(bytes.buffer, bytes.byteOffset + element.dataAt, element.size.value);
          duration = element.size.value === 8 ? view.getFloat64(0) : view.getFloat32(0);
        }
        inner = element.dataAt + element.size.value;
      }
      return duration === null ? null : (duration * scale) / 1_000_000;
    }
    at = child.dataAt + child.size.value;
  }
  return null;
}
