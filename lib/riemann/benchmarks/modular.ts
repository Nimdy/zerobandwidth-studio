/**
 * P07-T04 — a finite modular candidate: per-block invertible affine maps over Z/2^k (k = 16, 24 or 32).
 * RESEARCH ONLY. An existing idea (integer inter-channel decorrelation), measured, never a v1 codec.
 *
 * A frame is a vector x of C channel samples (k-bit words). One block of frames is mapped by
 *     y = M·x + b   (mod 2^k)
 * with M a C×C integer matrix and b a C-vector. The map is a bijection of (Z/2^k)^C exactly when M is invertible over
 * the ring Z/2^k, i.e. when det(M) is a UNIT of Z/2^k. Because the modulus is composite (a power of two), "nonzero
 * determinant" is NOT enough — det = 2 is nonzero and the map loses the top bit. The units of Z/2^k are exactly the
 * odd residues, so the condition is: det(M) is odd (equivalently, M is invertible over GF(2)). For C = 1 this is the
 * familiar x -> a·x + b with a odd. Non-unit parameters are REFUSED on encode and on decode.
 *
 * The inverse is x = M^{-1}·(y - b) (mod 2^k), with M^{-1} computed exactly by Gauss–Jordan elimination over Z/2^k:
 * each column has an odd pivot (it exists because M is invertible mod 2), the pivot's inverse comes from Newton's
 * iteration t <- t·(2 - a·t), which doubles the number of correct low bits each step (3 -> 6 -> 12 -> 24 -> 48 >= 32).
 *
 * Side information (charged to the encoded size, it lives in the transformed stream): a 14-byte header
 *   u8 version (1) | u8 width bytes | u8 channels | u32 frames | u32 block frames | u8 reserved (0)
 * then, per block, the C·C matrix entries and the C offsets as k-bit little-endian words.
 *
 * The encoder's choice per block is from a closed candidate set (identity; for C >= 2 also the two adjacent-channel
 * difference matrices, each unimodular), scored by the sum of |y| over the block with b = 0; then b is set to minus the
 * floor of the block mean of M·x so the words centre on zero. Every candidate goes through the same unit check.
 */
import { mulMod, readU32, readWord, TransformStreamError, wrap, writeU32, writeWord, type WordWidth } from "./words.ts";

export const MODULAR_VERSION = 1;
export const MODULAR_HEADER_BYTES = 14;
/** Frames per block: fixed for this research candidate (declared before any measurement). */
export const MODULAR_BLOCK_FRAMES = 4096;
export const MODULAR_MAX_CHANNELS = 8;

export class ModularParameterError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "ModularParameterError";
    this.reason = reason;
  }
}

/** det(M) mod 2 by elimination over GF(2); M is a square array of integers (any sign). */
export function determinantParity(m: readonly (readonly number[])[]): 0 | 1 {
  const c = m.length;
  const a = m.map((row) => row.map((v) => v & 1));
  for (let col = 0; col < c; col++) {
    let p = -1;
    for (let r = col; r < c; r++) if (a[r][col] === 1) { p = r; break; }
    if (p < 0) return 0;
    if (p !== col) { const t = a[p]; a[p] = a[col]; a[col] = t; }
    for (let r = col + 1; r < c; r++) if (a[r][col] === 1) for (let k = col; k < c; k++) a[r][k] ^= a[col][k];
  }
  return 1;
}

function checkShape(m: readonly (readonly number[])[]): void {
  const c = m.length;
  if (c < 1 || c > MODULAR_MAX_CHANNELS || !m.every((row) => row.length === c && row.every((v) => Number.isSafeInteger(v)))) {
    throw new ModularParameterError("modular_shape", `A modular matrix must be square, 1–${MODULAR_MAX_CHANNELS} channels, of safe integers.`);
  }
}

/** THE UNIT CONDITION. Throws unless det(M) is odd (a unit of Z/2^k for every k). */
export function assertUnitMatrix(m: readonly (readonly number[])[]): void {
  checkShape(m);
  if (determinantParity(m) !== 1) {
    throw new ModularParameterError("modular_non_unit", "The matrix determinant is even: not a unit modulo 2^k, so the map is not invertible.");
  }
}

/** Inverse of an odd a modulo 2^k (Newton–Hensel). Throws for an even a. */
export function inverseOdd(a: number, width: WordWidth): number {
  if ((a & 1) === 0) throw new ModularParameterError("modular_non_unit", "An even number has no inverse modulo 2^k.");
  let t = a | 0;
  for (let i = 0; i < 5; i++) t = Math.imul(t, (2 - Math.imul(a, t)) | 0) | 0;
  return wrap(t, width);
}

/** M^{-1} over Z/2^k (entries as signed k-bit words). Refuses a non-unit M. */
export function inverseMatrix(m: readonly (readonly number[])[], width: WordWidth): number[][] {
  assertUnitMatrix(m);
  const c = m.length;
  const a = m.map((row) => row.map((v) => wrap(v, width)));
  const inv: number[][] = Array.from({ length: c }, (_, i) => Array.from({ length: c }, (_, j) => (i === j ? 1 : 0)));
  for (let col = 0; col < c; col++) {
    let p = -1;
    for (let r = col; r < c; r++) if ((a[r][col] & 1) === 1) { p = r; break; }
    if (p < 0) throw new ModularParameterError("modular_non_unit", "No odd pivot: the matrix is not invertible modulo 2^k.");
    if (p !== col) { [a[p], a[col]] = [a[col], a[p]]; [inv[p], inv[col]] = [inv[col], inv[p]]; }
    const pivInv = inverseOdd(a[col][col], width);
    for (let k = 0; k < c; k++) { a[col][k] = mulMod(a[col][k], pivInv, width); inv[col][k] = mulMod(inv[col][k], pivInv, width); }
    for (let r = 0; r < c; r++) {
      if (r === col || a[r][col] === 0) continue;
      const f = a[r][col];
      for (let k = 0; k < c; k++) {
        a[r][k] = wrap(a[r][k] - Math.imul(f, a[col][k]), width);
        inv[r][k] = wrap(inv[r][k] - Math.imul(f, inv[col][k]), width);
      }
    }
  }
  return inv;
}

export interface AffineMap {
  readonly matrix: readonly (readonly number[])[];
  readonly offset: readonly number[];
}

/** Validated affine map (unit condition checked); the only way the encoder and decoder build one. */
export function unitAffine(matrix: readonly (readonly number[])[], offset: readonly number[], width: WordWidth): AffineMap {
  assertUnitMatrix(matrix);
  if (offset.length !== matrix.length || !offset.every((v) => Number.isSafeInteger(v))) {
    throw new ModularParameterError("modular_shape", "The offset must have one safe integer per channel.");
  }
  return { matrix: matrix.map((row) => row.map((v) => wrap(v, width))), offset: offset.map((v) => wrap(v, width)) };
}

/** y = M·x + b (mod 2^k) on frames [start, end) of the channel arrays, in place. */
export function applyAffine(ch: Int32Array[], start: number, end: number, map: AffineMap, width: WordWidth): void {
  const c = ch.length;
  const x = new Array<number>(c);
  for (let f = start; f < end; f++) {
    for (let j = 0; j < c; j++) x[j] = ch[j][f];
    for (let i = 0; i < c; i++) {
      let s = map.offset[i];
      for (let j = 0; j < c; j++) s += Math.imul(map.matrix[i][j], x[j]);
      ch[i][f] = wrap(s, width);
    }
  }
}

/** x = M^{-1}·(y - b) on frames [start, end), in place. */
export function unapplyAffine(ch: Int32Array[], start: number, end: number, map: AffineMap, width: WordWidth): void {
  const inv = inverseMatrix(map.matrix, width);
  const c = ch.length;
  const y = new Array<number>(c);
  for (let f = start; f < end; f++) {
    for (let j = 0; j < c; j++) y[j] = wrap(ch[j][f] - map.offset[j], width);
    for (let i = 0; i < c; i++) {
      let s = 0;
      for (let j = 0; j < c; j++) s += Math.imul(inv[i][j], y[j]);
      ch[i][f] = wrap(s, width);
    }
  }
}

/** The closed candidate set for C channels (each checked by the unit condition when built). */
export function candidateMatrices(c: number): number[][][] {
  const identity: number[][] = Array.from({ length: c }, (_, i) => Array.from({ length: c }, (_, j) => (i === j ? 1 : 0)));
  if (c < 2) return [identity];
  const lower = identity.map((row, i) => row.map((v, j) => (i >= 1 && j === i - 1 ? -1 : v)));
  const upper = identity.map((row, i) => row.map((v, j) => (i < c - 1 && j === i + 1 ? -1 : v)));
  return [identity, lower, upper];
}

function blockCost(ch: Int32Array[], start: number, end: number, m: readonly (readonly number[])[], width: WordWidth): number {
  let cost = 0;
  const c = ch.length;
  for (let f = start; f < end; f++) {
    for (let i = 0; i < c; i++) {
      let s = 0;
      for (let j = 0; j < c; j++) s += Math.imul(m[i][j], ch[j][f]);
      cost += Math.abs(wrap(s, width));
    }
  }
  return cost;
}

/** Side-information bytes for F frames of C channels. */
export function modularSideBytes(frames: number, c: number, width: WordWidth): number {
  const blocks = Math.ceil(frames / MODULAR_BLOCK_FRAMES);
  return MODULAR_HEADER_BYTES + blocks * (c * c + c) * width;
}

/** Encoder: chooses and applies a unit affine map per block, in place; returns the side information. */
export function modularForward(ch: Int32Array[], width: WordWidth): Uint8Array {
  const c = ch.length;
  if (c < 1 || c > MODULAR_MAX_CHANNELS) throw new ModularParameterError("modular_shape", "Unsupported channel count.");
  const frames = c === 0 ? 0 : ch[0].length;
  const side = new Uint8Array(modularSideBytes(frames, c, width));
  side[0] = MODULAR_VERSION; side[1] = width; side[2] = c;
  writeU32(side, 3, frames); writeU32(side, 7, MODULAR_BLOCK_FRAMES); side[11] = 0; side[12] = 0; side[13] = 0;
  const candidates = candidateMatrices(c).map((m) => unitAffine(m, new Array(c).fill(0), width));
  let o = MODULAR_HEADER_BYTES;
  for (let start = 0; start < frames; start += MODULAR_BLOCK_FRAMES) {
    const end = Math.min(frames, start + MODULAR_BLOCK_FRAMES);
    let best = candidates[0];
    let bestCost = Infinity;
    for (const cand of candidates) {
      const cost = blockCost(ch, start, end, cand.matrix, width);
      if (cost < bestCost) { bestCost = cost; best = cand; }
    }
    applyAffine(ch, start, end, best, width);
    const offset = new Array<number>(c);
    for (let i = 0; i < c; i++) {
      let sum = 0;
      for (let f = start; f < end; f++) sum += ch[i][f];
      offset[i] = wrap(-Math.floor(sum / (end - start)), width);
    }
    const shift = unitAffine(candidateMatrices(c)[0], offset, width);
    applyAffine(ch, start, end, shift, width);
    // The stored map is the composition: y = M·x + b.
    for (let i = 0; i < c; i++) for (let j = 0; j < c; j++) { writeWord(side, o, best.matrix[i][j], width); o += width; }
    for (let i = 0; i < c; i++) { writeWord(side, o, offset[i], width); o += width; }
  }
  return side;
}

/** Reads the side information's header (frames) without trusting it beyond its own bounds. */
export function modularHeader(side: Uint8Array): { width: WordWidth; channels: number; frames: number; sideBytes: number } {
  if (side.length < MODULAR_HEADER_BYTES) throw new TransformStreamError("modular_truncated", "Modular side information is truncated.");
  const width = side[1];
  const c = side[2];
  if (side[0] !== MODULAR_VERSION || (width !== 2 && width !== 3 && width !== 4) || c < 1 || c > MODULAR_MAX_CHANNELS
    || readU32(side, 7) !== MODULAR_BLOCK_FRAMES || side[11] !== 0 || side[12] !== 0 || side[13] !== 0) {
    throw new TransformStreamError("modular_header", "Modular side information has an invalid header.");
  }
  const frames = readU32(side, 3);
  return { width, channels: c, frames, sideBytes: modularSideBytes(frames, c, width) };
}

/** Decoder: undoes modularForward in place, refusing any non-unit stored matrix. */
export function modularInverse(ch: Int32Array[], side: Uint8Array, width: WordWidth): void {
  const h = modularHeader(side);
  const c = ch.length;
  if (h.width !== width || h.channels !== c || (c > 0 && ch[0].length !== h.frames) || side.length < h.sideBytes) {
    throw new TransformStreamError("modular_header", "Modular side information does not match the samples.");
  }
  let o = MODULAR_HEADER_BYTES;
  for (let start = 0; start < h.frames; start += MODULAR_BLOCK_FRAMES) {
    const end = Math.min(h.frames, start + MODULAR_BLOCK_FRAMES);
    const m = Array.from({ length: c }, () => new Array<number>(c));
    for (let i = 0; i < c; i++) for (let j = 0; j < c; j++) { m[i][j] = readWord(side, o, width); o += width; }
    const b = new Array<number>(c);
    for (let i = 0; i < c; i++) { b[i] = readWord(side, o, width); o += width; }
    let map: AffineMap;
    try {
      map = unitAffine(m, b, width);
    } catch (error) {
      throw new TransformStreamError(error instanceof ModularParameterError ? error.reason : "modular_params", "A stored modular map is not invertible.");
    }
    unapplyAffine(ch, start, end, map, width);
  }
}
