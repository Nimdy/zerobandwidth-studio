/**
 * H-SPEC-1 research stream "ZSP1" (P09-T03/T05): exact integer predictor coding of int16/int32 sample sequences.
 * RESEARCH ONLY — not a ZRE v1 codec, never written under a v1 codec id.
 *
 * Predictors (every one has exactly k coefficients per block, or none):
 *   dct      k cosine columns cos(π·j·(i+½)/B), j = 0..k−1                         (no table stored)
 *   fourier  DC + cos/sin pairs of harmonics 2πm(i+½)/B, truncated to k columns    (no table stored)
 *   zeta     k cosine columns cos(ω_j(i+½)), ω_j ∝ γ_j (zeta ordinates)          (k u32 half-steps stored)
 *   random   k cosine columns with seeded uniform frequencies                       (k u32 half-steps stored)
 *   lpc      order-k linear prediction from the previous k samples of the block
 *   none     prediction 0 (residual = signal)
 *   raw-zstd the original little-endian sample bytes through the same Zstd (no zigzag/varint)
 *
 * Exactness: the DECODER uses only integer arithmetic on IEEE doubles below 2^53 (exact): the integer cosine table
 * (cosine.ts), integer coefficients q_j with a per-block power-of-two shift s, and
 *   cosine bases: acc = Σ q_j·Φ_j(i),  p = round(acc / 2^(s+14))      (ties toward +∞; exact shift arithmetic)
 *   lpc:          acc = Σ q_j·x_{i−j} (x before the block start = 0), p = round(acc / 2^s)
 *   p is clamped to the sample type's range; r = x − p is stored as zigzag LEB128 then Zstd.
 * Coefficients are fitted in float64 (encoder only) and QUANTIZED with P significant bits:
 *   e = ⌊log2 max|c|⌋, s = P − 2 − e (clamped), q_j = round(c_j·2^s) clamped to ±(2^(P−1) − 1).
 * Bounds that keep every decoder intermediate exact: |q| < 2^11 (P ≤ 12), |Φ| ≤ 2^14, k ≤ 64, |x| < 2^31.
 *
 * Wire layout (every byte is counted in the ledger):
 *   header 14 B: "ZSP1" | version u8 | basis u8 | sampleType u8 | k u8 | log2(B) u8 | P u8 | sampleCount u32 LE
 *   3 sections (tables, coefficients, residuals): flag u8 (0 raw, 1 zstd) | length u32 LE | payload
 *   integrity 32 B: SHA-256 of the original little-endian sample bytes (the decoder verifies it)
 * The same section rule (Zstd only when strictly shorter) applies to every predictor.
 *
 * Self-contained apart from ./cosine.ts so mutation tests can copy it.
 */
import { createHash } from "node:crypto";
import zlib from "node:zlib";

import { basisTable, type Column } from "./cosine.ts";

export const STREAM_MAGIC = "ZSP1";
export const STREAM_VERSION = 1;
export const HEADER_BYTES = 14;
export const SECTION_FRAMING_BYTES = 5;
export const INTEGRITY_BYTES = 32;

export const BASES = ["dct", "fourier", "zeta", "random", "lpc", "none", "raw-zstd"] as const;
export type BasisId = (typeof BASES)[number];
const BASIS_CODE: Record<BasisId, number> = { dct: 1, fourier: 2, zeta: 3, random: 4, lpc: 5, none: 6, "raw-zstd": 7 };
const CODE_BASIS: Record<number, BasisId> = { 1: "dct", 2: "fourier", 3: "zeta", 4: "random", 5: "lpc", 6: "none", 7: "raw-zstd" };
export const COSINE_BASES: readonly BasisId[] = ["dct", "fourier", "zeta", "random"];
export const STORED_STEP_BASES: readonly BasisId[] = ["zeta", "random"];

export type SampleType = "i16" | "i32";
const RANGE: Record<SampleType, [number, number]> = { i16: [-32768, 32767], i32: [-2147483648, 2147483647] };

const COS_SHIFT = 14;
const SHIFT_MIN_COS = -36;
const SHIFT_MIN_LPC = 0;
const SHIFT_MAX = 38;
const MAX_K = 64;
const TWO30 = 1073741824;
const TWO31 = 2147483648;

export class SpectralError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface EncodeParams {
  basis: BasisId;
  /** Coefficients per block (LPC order). 0 for none / raw-zstd. */
  k: number;
  /** Block size, a power of two 16..16384. */
  blockSize: number;
  /** Significant bits per quantized coefficient (2..12). */
  precisionBits: number;
  zstdLevel: number;
  /** zeta / random: the k u32 half-sample angle steps (stored in the tables section). */
  steps?: readonly number[];
}

export interface Ledger {
  header: number;
  framing: number;
  integrity: number;
  tables: number;
  coefficients: number;
  residuals: number;
  total: number;
}

export interface EncodeResult {
  bytes: Uint8Array;
  ledger: Ledger;
  /** Sum of squared residuals (diagnostic only). */
  residualEnergy: number;
}

// -- small byte utilities ----------------------------------------------------------------------------------------

class ByteWriter {
  buf: Uint8Array;
  len = 0;
  constructor(capacity = 1024) {
    this.buf = new Uint8Array(Math.max(16, capacity));
  }
  private ensure(n: number) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  byte(v: number) {
    this.ensure(1);
    this.buf[this.len++] = v;
  }
  /** Unsigned LEB128 of an exact non-negative integer < 2^53. */
  uvarint(v: number) {
    this.ensure(8);
    while (v >= 128) {
      this.buf[this.len++] = (v % 128) | 128;
      v = Math.floor(v / 128);
    }
    this.buf[this.len++] = v;
  }
  svarint(v: number) {
    this.uvarint(v >= 0 ? 2 * v : -2 * v - 1);
  }
  bytes(): Uint8Array {
    return this.buf.subarray(0, this.len);
  }
}

class ByteReader {
  pos = 0;
  readonly buf: Uint8Array;
  constructor(buf: Uint8Array) {
    this.buf = buf;
  }
  uvarint(): number {
    let v = 0;
    let mul = 1;
    for (let i = 0; i < 8; i++) {
      if (this.pos >= this.buf.length) throw new SpectralError("TRUNCATED_INPUT", "varint runs past the section");
      const b = this.buf[this.pos++];
      v += (b & 127) * mul;
      if (b < 128) return v;
      mul *= 128;
    }
    throw new SpectralError("INVALID_PAYLOAD", "varint longer than 8 bytes");
  }
  svarint(): number {
    const z = this.uvarint();
    return z % 2 === 0 ? z / 2 : -(z + 1) / 2;
  }
  done(): boolean {
    return this.pos === this.buf.length;
  }
}

type Zlib = {
  zstdCompressSync: (b: Uint8Array, o: { params: Record<number, number> }) => Buffer;
  zstdDecompressSync: (b: Uint8Array, o: { maxOutputLength: number }) => Buffer;
  constants: Record<string, number>;
};
function zstd(): Zlib {
  const z = zlib as unknown as Zlib;
  if (typeof z.zstdCompressSync !== "function") throw new SpectralError("PROVIDER_UNAVAILABLE", "node:zlib has no Zstd");
  return z;
}
function compressSection(raw: Uint8Array, level: number): { flag: number; payload: Uint8Array } {
  if (raw.length === 0) return { flag: 0, payload: raw };
  const z = zstd();
  const c = z.constants;
  const out = z.zstdCompressSync(raw, {
    params: { [c.ZSTD_c_compressionLevel]: level, [c.ZSTD_c_checksumFlag]: 0, [c.ZSTD_c_contentSizeFlag]: 1, [c.ZSTD_c_dictIDFlag]: 0 },
  });
  const frame = new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  return frame.length < raw.length ? { flag: 1, payload: frame } : { flag: 0, payload: raw };
}

function sampleBytesLE(samples: Int32Array, type: SampleType): Uint8Array {
  const width = type === "i16" ? 2 : 4;
  const out = new Uint8Array(samples.length * width);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    if (type === "i16") dv.setInt16(i * 2, samples[i], true);
    else dv.setInt32(i * 4, samples[i], true);
  }
  return out;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// -- bases --------------------------------------------------------------------------------------------------------

function log2Exact(B: number): number {
  const l = Math.round(Math.log2(B));
  if (!Number.isInteger(B) || B < 16 || B > 16384 || Math.pow(2, l) !== B) throw new SpectralError("SPEC_INVALID", "block size must be a power of two 16..16384");
  return l;
}

/** The decoder's columns for a cosine basis. DCT/Fourier come from integers alone; zeta/random from stored steps. */
export function columnsFor(basis: BasisId, k: number, blockSize: number, steps?: readonly number[]): Column[] {
  log2Exact(blockSize);
  const cols: Column[] = [];
  if (basis === "dct") {
    for (let j = 0; j < k; j++) cols.push({ h: (j * TWO30) / blockSize, phase: 0 });
  } else if (basis === "fourier") {
    cols.push({ h: 0, phase: 0 });
    for (let m = 1; cols.length < k; m++) {
      const h = (m * TWO31) / blockSize;
      if (h >= 4294967296) throw new SpectralError("SPEC_INVALID", "fourier harmonic beyond one turn per half-sample");
      cols.push({ h, phase: 0 });
      if (cols.length < k) cols.push({ h, phase: 3 * TWO30 }); // cos(a − π/2) = sin a
    }
  } else if (basis === "zeta" || basis === "random") {
    if (!steps || steps.length !== k) throw new SpectralError("SPEC_INVALID", `${basis} needs exactly k stored steps`);
    for (const h of steps) cols.push({ h, phase: 0 });
  } else {
    throw new SpectralError("SPEC_INVALID", `${basis} has no cosine columns`);
  }
  return cols;
}

// -- float64 fitting (encoder only) -------------------------------------------------------------------------------

interface Solver {
  n: number;
  k: number;
  table: Int32Array;
  phi: Float64Array; // table / 2^14
  chol: Float64Array; // lower-triangular Cholesky factor of ΦΦᵀ + ridge
}

function makeSolver(table: Int32Array, k: number, n: number): Solver {
  const phi = new Float64Array(k * n);
  for (let i = 0; i < phi.length; i++) phi[i] = table[i] / 16384;
  const G = new Float64Array(k * k);
  for (let a = 0; a < k; a++) {
    for (let b = 0; b <= a; b++) {
      let s = 0;
      const oa = a * n;
      const ob = b * n;
      for (let i = 0; i < n; i++) s += phi[oa + i] * phi[ob + i];
      G[a * k + b] = s;
      G[b * k + a] = s;
    }
  }
  let trace = 0;
  for (let a = 0; a < k; a++) trace += G[a * k + a];
  const ridge = 1e-9 * Math.max(trace / Math.max(k, 1), 1e-12);
  for (let a = 0; a < k; a++) G[a * k + a] += ridge;
  const L = new Float64Array(k * k);
  for (let i = 0; i < k; i++) {
    for (let j = 0; j <= i; j++) {
      let s = G[i * k + j];
      for (let m = 0; m < j; m++) s -= L[i * k + m] * L[j * k + m];
      if (i === j) L[i * k + i] = Math.sqrt(Math.max(s, ridge));
      else L[i * k + j] = s / L[j * k + j];
    }
  }
  return { n, k, table, phi, chol: L };
}

function solve(s: Solver, y: Float64Array, off: number): Float64Array {
  const { k, n, phi, chol: L } = s;
  const b = new Float64Array(k);
  for (let a = 0; a < k; a++) {
    let acc = 0;
    const oa = a * n;
    for (let i = 0; i < n; i++) acc += phi[oa + i] * y[off + i];
    b[a] = acc;
  }
  for (let i = 0; i < k; i++) {
    let acc = b[i];
    for (let m = 0; m < i; m++) acc -= L[i * k + m] * b[m];
    b[i] = acc / L[i * k + i];
  }
  for (let i = k - 1; i >= 0; i--) {
    let acc = b[i];
    for (let m = i + 1; m < k; m++) acc -= L[m * k + i] * b[m];
    b[i] = acc / L[i * k + i];
  }
  return b;
}

function levinson(x: Int32Array, off: number, n: number, p: number): Float64Array {
  const a = new Float64Array(p);
  if (p === 0 || n === 0) return a;
  const R = new Float64Array(p + 1);
  for (let l = 0; l <= p && l < n; l++) {
    let s = 0;
    for (let i = l; i < n; i++) s += x[off + i] * x[off + i - l];
    R[l] = s;
  }
  if (!(R[0] > 0)) return a;
  let E = R[0];
  const tmp = new Float64Array(p);
  for (let m = 1; m <= p; m++) {
    let acc = R[m];
    for (let j = 1; j < m; j++) acc -= a[j - 1] * R[m - j];
    const kappa = acc / E;
    if (!Number.isFinite(kappa) || Math.abs(kappa) >= 1) break;
    for (let j = 1; j < m; j++) tmp[j - 1] = a[j - 1] - kappa * a[m - j - 1];
    for (let j = 1; j < m; j++) a[j - 1] = tmp[j - 1];
    a[m - 1] = kappa;
    E *= 1 - kappa * kappa;
    if (!(E > 0)) break;
  }
  return a;
}

/** Quantize with P significant bits: returns the shift and integer coefficients. */
function quantize(c: Float64Array, P: number, shiftMin: number): { shift: number; q: number[] } {
  let max = 0;
  for (let i = 0; i < c.length; i++) if (Number.isFinite(c[i])) max = Math.max(max, Math.abs(c[i]));
  const qmax = Math.pow(2, P - 1) - 1;
  if (max === 0) return { shift: 0, q: new Array(c.length).fill(0) };
  const e = Math.floor(Math.log2(max));
  const shift = Math.min(SHIFT_MAX, Math.max(shiftMin, P - 2 - e));
  const scale = Math.pow(2, shift);
  const q: number[] = [];
  for (let i = 0; i < c.length; i++) {
    const v = Number.isFinite(c[i]) ? Math.round(c[i] * scale) : 0;
    q.push(Math.max(-qmax, Math.min(qmax, v)));
  }
  return { shift, q };
}

// -- the exact integer predictor (shared by encoder and decoder) --------------------------------------------------

/** round(acc / 2^T) for an exact integer |acc| < 2^50 (T > 0), or acc·2^−T (T ≤ 0). */
function scaleRound(acc: number, T: number): number {
  if (T > 0) return Math.floor((acc + Math.pow(2, T - 1)) / Math.pow(2, T));
  return acc * Math.pow(2, -T);
}

function clamp(v: number, type: SampleType): number {
  const [lo, hi] = RANGE[type];
  return v < lo ? lo : v > hi ? hi : v;
}

function predictCosine(table: Int32Array, n: number, k: number, q: readonly number[], shift: number, i: number, type: SampleType): number {
  let acc = 0;
  for (let j = 0; j < k; j++) if (q[j] !== 0) acc += q[j] * table[j * n + i];
  return clamp(scaleRound(acc, shift + COS_SHIFT), type);
}

function predictLpc(x: Int32Array, off: number, i: number, k: number, q: readonly number[], shift: number, type: SampleType): number {
  let acc = 0;
  const m = Math.min(k, i);
  for (let j = 1; j <= m; j++) if (q[j - 1] !== 0) acc += q[j - 1] * x[off + i - j];
  return clamp(scaleRound(acc, shift), type);
}

// -- encoder ------------------------------------------------------------------------------------------------------

function validateParams(p: EncodeParams, type: SampleType): number {
  if (!BASES.includes(p.basis)) throw new SpectralError("SPEC_INVALID", "unknown basis");
  const log2B = log2Exact(p.blockSize);
  const noK = p.basis === "none" || p.basis === "raw-zstd";
  if (noK ? p.k !== 0 : !(Number.isInteger(p.k) && p.k >= 1 && p.k <= MAX_K)) throw new SpectralError("SPEC_INVALID", "k out of range for this basis");
  if (!Number.isInteger(p.precisionBits) || p.precisionBits < 2 || p.precisionBits > 12) throw new SpectralError("SPEC_INVALID", "precisionBits 2..12");
  if (!Number.isInteger(p.zstdLevel) || p.zstdLevel < 1 || p.zstdLevel > 19) throw new SpectralError("SPEC_INVALID", "zstdLevel 1..19");
  if (type !== "i16" && type !== "i32") throw new SpectralError("SPEC_INVALID", "sample type");
  if (STORED_STEP_BASES.includes(p.basis)) {
    if (!p.steps || p.steps.length !== p.k || !p.steps.every((h) => Number.isInteger(h) && h >= 0 && h < 4294967296)) throw new SpectralError("SPEC_INVALID", "steps must be k u32 values");
  } else if (p.steps && p.steps.length) throw new SpectralError("SPEC_INVALID", "only zeta/random carry steps");
  return log2B;
}

export function encode(samples: Int32Array, type: SampleType, params: EncodeParams): EncodeResult {
  const log2B = validateParams(params, type);
  const [lo, hi] = RANGE[type];
  for (let i = 0; i < samples.length; i++) if (samples[i] < lo || samples[i] > hi) throw new SpectralError("SPEC_INVALID", "sample outside its type range");
  if (samples.length > 0xffffffff) throw new SpectralError("LIMIT_EXCEEDED", "too many samples");
  const { basis, k, blockSize: B, precisionBits: P, zstdLevel } = params;
  const original = sampleBytesLE(samples, type);

  const tables = new ByteWriter(16);
  if (STORED_STEP_BASES.includes(basis)) for (const h of params.steps!) { for (let b = 0; b < 4; b++) tables.byte(Math.floor(h / Math.pow(2, 8 * b)) % 256); }
  const coefs = new ByteWriter(64);
  const resid = new ByteWriter(samples.length + 16);
  let residualEnergy = 0;

  if (basis === "raw-zstd") {
    // residual section carries the raw little-endian bytes
  } else {
    const cosine = COSINE_BASES.includes(basis);
    const cols = cosine ? columnsFor(basis, k, B, params.steps) : [];
    const solvers = new Map<number, Solver>();
    const getSolver = (n: number): Solver => {
      let s = solvers.get(n);
      if (!s) { s = makeSolver(basisTable(cols, n), k, n); solvers.set(n, s); }
      return s;
    };
    const y = new Float64Array(samples.length);
    for (let i = 0; i < samples.length; i++) y[i] = samples[i];
    for (let off = 0; off < samples.length; off += B) {
      const n = Math.min(B, samples.length - off);
      if (basis === "none") {
        for (let i = 0; i < n; i++) { const r = samples[off + i]; resid.svarint(r); residualEnergy += r * r; }
        continue;
      }
      let shift: number;
      let q: number[];
      if (cosine) {
        const s = getSolver(n);
        ({ shift, q } = quantize(solve(s, y, off), P, SHIFT_MIN_COS));
        coefs.svarint(shift);
        for (const v of q) coefs.svarint(v);
        for (let i = 0; i < n; i++) {
          const r = samples[off + i] - predictCosine(s.table, n, k, q, shift, i, type);
          resid.svarint(r);
          residualEnergy += r * r;
        }
      } else {
        ({ shift, q } = quantize(levinson(samples, off, n, k), P, SHIFT_MIN_LPC));
        coefs.svarint(shift);
        for (const v of q) coefs.svarint(v);
        for (let i = 0; i < n; i++) {
          const r = samples[off + i] - predictLpc(samples, off, i, k, q, shift, type);
          resid.svarint(r);
          residualEnergy += r * r;
        }
      }
    }
  }

  const secTables = compressSection(tables.bytes(), zstdLevel);
  const secCoefs = compressSection(coefs.bytes(), zstdLevel);
  const secResid = compressSection(basis === "raw-zstd" ? original : resid.bytes(), zstdLevel);
  const sections = [secTables, secCoefs, secResid];
  const total = HEADER_BYTES + sections.reduce((a, s) => a + SECTION_FRAMING_BYTES + s.payload.length, 0) + INTEGRITY_BYTES;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set([0x5a, 0x53, 0x50, 0x31], 0); // "ZSP1"
  out[4] = STREAM_VERSION;
  out[5] = BASIS_CODE[basis];
  out[6] = type === "i16" ? 0 : 1;
  out[7] = k;
  out[8] = log2B;
  out[9] = P;
  dv.setUint32(10, samples.length, true);
  let o = HEADER_BYTES;
  for (const s of sections) {
    out[o] = s.flag;
    dv.setUint32(o + 1, s.payload.length, true);
    out.set(s.payload, o + SECTION_FRAMING_BYTES);
    o += SECTION_FRAMING_BYTES + s.payload.length;
  }
  out.set(createHash("sha256").update(original).digest(), o);
  const ledger: Ledger = {
    header: HEADER_BYTES,
    framing: 3 * SECTION_FRAMING_BYTES,
    integrity: INTEGRITY_BYTES,
    tables: secTables.payload.length,
    coefficients: secCoefs.payload.length,
    residuals: secResid.payload.length,
    total,
  };
  return { bytes: out, ledger, residualEnergy };
}

// -- container parsing and the ledger invariant -------------------------------------------------------------------

export interface ParsedStream {
  basis: BasisId;
  type: SampleType;
  k: number;
  blockSize: number;
  precisionBits: number;
  sampleCount: number;
  sections: Array<{ flag: number; payload: Uint8Array }>;
  integrity: Uint8Array;
}

export function parseStream(bytes: Uint8Array): ParsedStream {
  if (bytes.length < HEADER_BYTES + 3 * SECTION_FRAMING_BYTES + INTEGRITY_BYTES) throw new SpectralError("TRUNCATED_INPUT", "stream shorter than its fixed framing");
  if (bytes[0] !== 0x5a || bytes[1] !== 0x53 || bytes[2] !== 0x50 || bytes[3] !== 0x31) throw new SpectralError("INVALID_HEADER", "bad magic");
  if (bytes[4] !== STREAM_VERSION) throw new SpectralError("UNSUPPORTED_VERSION", "unknown stream version");
  const basis = CODE_BASIS[bytes[5]];
  if (!basis) throw new SpectralError("UNSUPPORTED_CODEC", "unknown basis code");
  if (bytes[6] > 1) throw new SpectralError("UNSUPPORTED_DTYPE", "unknown sample type");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parsed: ParsedStream = {
    basis,
    type: bytes[6] === 0 ? "i16" : "i32",
    k: bytes[7],
    blockSize: Math.pow(2, bytes[8]),
    precisionBits: bytes[9],
    sampleCount: dv.getUint32(10, true),
    sections: [],
    integrity: new Uint8Array(0),
  };
  let o = HEADER_BYTES;
  for (let s = 0; s < 3; s++) {
    if (o + SECTION_FRAMING_BYTES > bytes.length) throw new SpectralError("TRUNCATED_INPUT", "section header past the end");
    const flag = bytes[o];
    if (flag > 1) throw new SpectralError("INVALID_PAYLOAD", "unknown section flag");
    const len = dv.getUint32(o + 1, true);
    if (o + SECTION_FRAMING_BYTES + len > bytes.length) throw new SpectralError("TRUNCATED_INPUT", "section payload past the end");
    parsed.sections.push({ flag, payload: bytes.subarray(o + SECTION_FRAMING_BYTES, o + SECTION_FRAMING_BYTES + len) });
    o += SECTION_FRAMING_BYTES + len;
  }
  if (o + INTEGRITY_BYTES !== bytes.length) throw new SpectralError("INVALID_PAYLOAD", "trailing bytes or short integrity field");
  parsed.integrity = bytes.subarray(o);
  return parsed;
}

/**
 * The size invariant every recorded trial passes: the ledger's parts add up to its total, the total is the actual
 * stream length, and each counted section equals the length the stream itself declares. Throws "size_invariant".
 */
export function checkLedger(ledger: Ledger, bytes: Uint8Array): void {
  const parts = ledger.header + ledger.framing + ledger.integrity + ledger.tables + ledger.coefficients + ledger.residuals;
  const p = parseStream(bytes);
  const problems: string[] = [];
  if (parts !== ledger.total) problems.push(`parts ${parts} ≠ total ${ledger.total}`);
  if (ledger.total !== bytes.length) problems.push(`total ${ledger.total} ≠ stream length ${bytes.length}`);
  if (ledger.header !== HEADER_BYTES) problems.push("header");
  if (ledger.framing !== 3 * SECTION_FRAMING_BYTES) problems.push("framing");
  if (ledger.integrity !== INTEGRITY_BYTES) problems.push("integrity");
  if (ledger.tables !== p.sections[0].payload.length) problems.push("tables");
  if (ledger.coefficients !== p.sections[1].payload.length) problems.push("coefficients");
  if (ledger.residuals !== p.sections[2].payload.length) problems.push("residuals");
  if (problems.length) throw new SpectralError("size_invariant", `ledger does not account for the stream: ${problems.join("; ")}`);
}

// -- decoder ------------------------------------------------------------------------------------------------------

function inflate(sec: { flag: number; payload: Uint8Array }, maxOut: number): Uint8Array {
  if (sec.flag === 0) {
    if (sec.payload.length > maxOut) throw new SpectralError("LIMIT_EXCEEDED", "raw section larger than its bound");
    return sec.payload;
  }
  const out = zstd().zstdDecompressSync(sec.payload, { maxOutputLength: Math.max(1, maxOut) });
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

export interface DecodeResult {
  samples: Int32Array;
  type: SampleType;
  sampleBytes: Uint8Array;
}

export function decode(bytes: Uint8Array): DecodeResult {
  const p = parseStream(bytes);
  const { basis, type, k, blockSize: B, precisionBits: P, sampleCount: count } = p;
  if (B < 16 || B > 16384) throw new SpectralError("INVALID_HEADER", "block size out of range");
  if (P < 2 || P > 12) throw new SpectralError("INVALID_HEADER", "precision out of range");
  const noK = basis === "none" || basis === "raw-zstd";
  if (noK ? k !== 0 : k < 1 || k > MAX_K) throw new SpectralError("INVALID_HEADER", "k out of range");
  const width = type === "i16" ? 2 : 4;
  const blocks = Math.ceil(count / B);
  const samples = new Int32Array(count);
  const qmax = Math.pow(2, P - 1) - 1;

  if (basis === "raw-zstd") {
    const raw = inflate(p.sections[2], count * width);
    if (raw.length !== count * width) throw new SpectralError("INVALID_PAYLOAD", "raw section length");
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    for (let i = 0; i < count; i++) samples[i] = type === "i16" ? dv.getInt16(i * 2, true) : dv.getInt32(i * 4, true);
  } else {
    const tables = inflate(p.sections[0], 4 * k);
    let steps: number[] | undefined;
    if (STORED_STEP_BASES.includes(basis)) {
      if (tables.length !== 4 * k) throw new SpectralError("INVALID_PAYLOAD", "tables section must hold k u32 steps");
      steps = [];
      for (let j = 0; j < k; j++) steps.push(tables[4 * j] + 256 * tables[4 * j + 1] + 65536 * tables[4 * j + 2] + 16777216 * tables[4 * j + 3]);
    } else if (tables.length !== 0) throw new SpectralError("INVALID_PAYLOAD", "unexpected tables section");
    const coefR = new ByteReader(inflate(p.sections[1], blocks * (k + 1) * 8 + 8));
    const resR = new ByteReader(inflate(p.sections[2], count * 8 + 8));
    const cosine = COSINE_BASES.includes(basis);
    const cols = cosine ? columnsFor(basis, k, B, steps) : [];
    const tableCache = new Map<number, Int32Array>();
    for (let off = 0; off < count; off += B) {
      const n = Math.min(B, count - off);
      let shift = 0;
      const q: number[] = [];
      if (basis !== "none") {
        shift = coefR.svarint();
        if (shift < (cosine ? SHIFT_MIN_COS : SHIFT_MIN_LPC) || shift > SHIFT_MAX) throw new SpectralError("INVALID_PAYLOAD", "coefficient shift out of range");
        for (let j = 0; j < k; j++) {
          const v = coefR.svarint();
          if (v < -qmax || v > qmax) throw new SpectralError("INVALID_PAYLOAD", "coefficient exceeds its precision");
          q.push(v);
        }
      }
      let table: Int32Array | undefined;
      if (cosine) {
        table = tableCache.get(n);
        if (!table) { table = basisTable(cols, n); tableCache.set(n, table); }
      }
      for (let i = 0; i < n; i++) {
        const r = resR.svarint();
        const pred = basis === "none" ? 0 : cosine ? predictCosine(table!, n, k, q, shift, i, type) : predictLpc(samples, off, i, k, q, shift, type);
        const x = pred + r;
        const [lo, hi] = RANGE[type];
        if (x < lo || x > hi) throw new SpectralError("INVALID_PAYLOAD", "reconstructed sample outside its type range");
        samples[off + i] = x;
      }
    }
    if (!coefR.done() || !resR.done()) throw new SpectralError("INVALID_PAYLOAD", "unconsumed section bytes");
  }
  const sampleBytes = sampleBytesLE(samples, type);
  const digest = createHash("sha256").update(sampleBytes).digest();
  for (let i = 0; i < 32; i++) if (digest[i] !== p.integrity[i]) throw new SpectralError("CHECKSUM_MISMATCH", "integrity digest mismatch");
  return { samples, type, sampleBytes };
}

/** Encode, check the ledger invariant, decode independently, and require byte-identical samples (SHA-256). */
export function encodeVerified(samples: Int32Array, type: SampleType, params: EncodeParams): EncodeResult & { sha256: string } {
  const res = encode(samples, type, params);
  checkLedger(res.ledger, res.bytes);
  const back = decode(res.bytes);
  const want = sha256Hex(sampleBytesLE(samples, type));
  const got = sha256Hex(back.sampleBytes);
  if (want !== got) throw new SpectralError("ROUNDTRIP_MISMATCH", "decoded samples differ from the original");
  return { ...res, sha256: want };
}

export { sampleBytesLE };
