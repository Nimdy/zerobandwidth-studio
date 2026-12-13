/**
 * Fixed-width two's-complement integer words for the RESEARCH sample transforms (P07-T03/T04, P13-T02).
 *
 * A word is 2, 3 or 4 little-endian bytes holding a signed integer of k = 8·width bits. All arithmetic here is exact
 * integer arithmetic modulo 2^k: JavaScript doubles hold every intermediate exactly (each sum or product below stays
 * under 2^53 before it is wrapped), `wrap` reduces modulo 2^k into the signed range with ToInt32 shifts, and products
 * use Math.imul (the exact low 32 bits). Nothing here rounds a float or depends on platform floating-point behaviour.
 */
export type WordWidth = 2 | 3 | 4;

export class TransformStreamError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "TransformStreamError";
    this.reason = reason;
  }
}

export function isWordWidth(n: unknown): n is WordWidth {
  return n === 2 || n === 3 || n === 4;
}

/** x reduced modulo 2^(8·width) into the signed range [-2^(k-1), 2^(k-1)). Exact for |x| < 2^53. */
export function wrap(x: number, width: WordWidth): number {
  if (width === 4) return x | 0;
  if (width === 2) return (x << 16) >> 16;
  return (x << 8) >> 8;
}

/** (a · b) mod 2^k, signed. Math.imul is the exact low 32 bits of the product. */
export function mulMod(a: number, b: number, width: WordWidth): number {
  return wrap(Math.imul(a, b), width);
}

export function readWord(bytes: Uint8Array, offset: number, width: WordWidth): number {
  if (width === 2) return ((bytes[offset] | (bytes[offset + 1] << 8)) << 16) >> 16;
  if (width === 3) return ((bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)) << 8) >> 8;
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24);
}

export function writeWord(bytes: Uint8Array, offset: number, value: number, width: WordWidth): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >> 8) & 0xff;
  if (width >= 3) bytes[offset + 2] = (value >> 16) & 0xff;
  if (width === 4) bytes[offset + 3] = (value >> 24) & 0xff;
}

export function readU32(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

export function writeU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Byte-plane split of `count` complete words of `width` bytes: all byte 0s, then all byte 1s, ... */
export function splitPlanes(src: Uint8Array, count: number, width: number, dst: Uint8Array, dstOffset: number): void {
  for (let b = 0; b < width; b++) {
    const base = dstOffset + b * count;
    for (let i = 0; i < count; i++) dst[base + i] = src[i * width + b];
  }
}

/** Exact inverse of splitPlanes. */
export function joinPlanes(src: Uint8Array, srcOffset: number, count: number, width: number, dst: Uint8Array): void {
  for (let b = 0; b < width; b++) {
    const base = srcOffset + b * count;
    for (let i = 0; i < count; i++) dst[i * width + b] = src[base + i];
  }
}
