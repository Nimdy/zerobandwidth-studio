/**
 * P03-T02 — deterministic positive and negative control generators.
 *
 * Every generator has a closed id and an integer version; a fixture is fully described by
 * (generatorId, generatorVersion, seed, length) and the manifest records exactly those four values. Changing what a
 * generator emits for the same inputs REQUIRES a version bump; the manifest drift check (manifest.ts) then refuses
 * old manifests rather than silently measuring different bytes.
 *
 * Determinism rules held here:
 *  - integer streams come from SeededRng (exact 32-bit integer arithmetic);
 *  - smooth float signals use only +, -, *, / on doubles (correctly rounded in IEEE 754, no FMA in JavaScript) with
 *    rotation constants taken from Pythagorean triples, never Math.sin/Math.cos, whose last bits are
 *    implementation-defined;
 *  - float special values are written as raw bit patterns through DataView integer setters, never through a float
 *    conversion that could quieten a signalling NaN or canonicalise a payload;
 *  - the already-compressed control depends on the installed Zstd library: its bytes are deterministic for one library
 *    version, and a different library is caught by the manifest drift check, which is the correct outcome.
 *
 * Roles: "positive" controls carry structure a codec can exploit; "negative" controls (random, already compressed)
 * must show the container's framing overhead honestly; "edge" and "adversarial" controls exercise boundaries.
 */
import { RiemannContractError } from "../contracts.ts";
import { zstdBinding } from "../container/encoder.ts";
import { SeededRng } from "./prng.ts";

export const GENERATOR_ROLES = ["positive", "negative", "edge", "adversarial"] as const;
export type GeneratorRole = (typeof GENERATOR_ROLES)[number];

export const LAYOUT_DTYPES = ["opaque", "u8", "text", "u16le", "u32le", "f32le", "f64le", "zstd-frame", "riff-wave", "safetensors", "ply-binary"] as const;
export type LayoutDtype = (typeof LAYOUT_DTYPES)[number];

export interface GeneratorDescriptor {
  generatorId: string;
  version: number;
  family: string;
  role: GeneratorRole;
  dtype: LayoutDtype;
  description: string;
}

interface GeneratorImpl extends GeneratorDescriptor {
  generate(rng: SeededRng, length: number): Uint8Array;
}

/** The largest fixture a generator will produce in-process (fixtures are instrument checks, not a corpus). */
export const GENERATOR_MAX_LENGTH = 64 * 1024 * 1024;

/** Element count needed to cover `length` bytes; the final element is truncated when length is not a multiple. */
function elements(length: number, width: number): number {
  return Math.ceil(length / width);
}

// -- structured text ------------------------------------------------------------------------------------------

const WORDS = [
  "render", "frame", "shot", "scene", "still", "motion", "queue", "worker", "ledger", "export", "board", "clip",
  "guardian", "planner", "residency", "chunk", "manifest", "receipt", "artifact", "verify", "restore", "bytes",
];
const LEVELS = ["debug", "info", "info", "info", "warn", "error"];

function structuredText(rng: SeededRng, length: number): Uint8Array {
  const out = new Uint8Array(length);
  const enc = new TextEncoder();
  let o = 0;
  let second = rng.nextInt(86400);
  let seq = rng.nextInt(1000);
  while (o < length) {
    second += 1 + rng.nextInt(3);
    seq += 1;
    const hh = String(Math.floor(second / 3600) % 24).padStart(2, "0");
    const mm = String(Math.floor(second / 60) % 60).padStart(2, "0");
    const ss = String(second % 60).padStart(2, "0");
    const a = WORDS[rng.nextInt(WORDS.length)];
    const b = WORDS[rng.nextInt(WORDS.length)];
    const line = rng.nextInt(4) === 0
      ? `{"seq":${seq},"kind":"${a}","target":"${b}","ok":${rng.nextInt(5) !== 0},"ms":${rng.nextInt(5000)}}\n`
      : `2026-11-30T${hh}:${mm}:${ss}Z level=${LEVELS[rng.nextInt(LEVELS.length)]} component=${a} seq=${seq} msg="${b} ${WORDS[rng.nextInt(WORDS.length)]} done"\n`;
    const bytes = enc.encode(line);
    const take = Math.min(bytes.length, length - o);
    out.set(bytes.subarray(0, take), o);
    o += take;
  }
  return out;
}

// -- monotone integers ----------------------------------------------------------------------------------------

function monotone(rng: SeededRng, length: number, width: 2 | 4, maxStep: number): Uint8Array {
  const n = elements(length, width);
  const buf = new Uint8Array(n * width);
  const view = new DataView(buf.buffer);
  const mask = width === 2 ? 0xffff : 0xffffffff;
  let x = rng.nextInt(width === 2 ? 4096 : 1 << 20);
  for (let i = 0; i < n; i++) {
    if (width === 2) view.setUint16(i * 2, x & mask, true);
    else view.setUint32(i * 4, x >>> 0, true);
    x = width === 2 ? (x + rng.nextInt(maxStep + 1)) & mask : (x + rng.nextInt(maxStep + 1)) >>> 0;
  }
  return buf.slice(0, length);
}

// -- smooth floats --------------------------------------------------------------------------------------------

/** cos/sin of a small angle as exact quotients of a Pythagorean triple (m^2-n^2, 2mn, m^2+n^2). */
function triple(m: number, n: number): { c: number; s: number } {
  const h = m * m + n * n;
  return { c: (m * m - n * n) / h, s: (2 * m * n) / h };
}

function smooth(rng: SeededRng, length: number, width: 4 | 8): Uint8Array {
  const n = elements(length, width);
  const buf = new Uint8Array(n * width);
  const view = new DataView(buf.buffer);
  const r1 = triple(100, 1);
  const r2 = triple(37, 1);
  let x1 = 1 + rng.nextInt(1000) / 1000;
  let y1 = 0;
  let x2 = (rng.nextInt(500) + 1) / 2000;
  let y2 = 0;
  const offset = rng.nextInt(2000) / 10 - 100;
  const slope = (rng.nextInt(2001) - 1000) / 1e7;
  for (let i = 0; i < n; i++) {
    const noise = (rng.nextU32() / 4294967296 - 0.5) * 1e-4;
    const v = offset + slope * i + x1 + x2 + noise;
    if (width === 4) view.setFloat32(i * 4, v, true);
    else view.setFloat64(i * 8, v, true);
    const nx1 = r1.c * x1 - r1.s * y1;
    y1 = r1.s * x1 + r1.c * y1;
    x1 = nx1;
    const nx2 = r2.c * x2 - r2.s * y2;
    y2 = r2.s * x2 + r2.c * y2;
    x2 = nx2;
  }
  return buf.slice(0, length);
}

// -- float special bit patterns -------------------------------------------------------------------------------

/** Every IEEE 754 special class the v1 codec must preserve bit for bit (it is opaque bytes; these prove it). */
export const FLOAT_SPECIAL_CLASSES = [
  "positive_zero", "negative_zero", "positive_infinity", "negative_infinity", "quiet_nan", "signalling_nan",
  "nan_with_payload", "negative_nan", "positive_subnormal", "negative_subnormal", "min_positive_normal",
  "max_finite", "negative_max_finite", "ordinary",
] as const;
export type FloatSpecialClass = (typeof FLOAT_SPECIAL_CLASSES)[number];

const F32_PATTERNS: readonly number[] = [
  0x00000000, 0x80000000, 0x7f800000, 0xff800000, // +0, -0, +inf, -inf
  0x7fc00000, 0x7fc12345, 0xffc00001, // quiet NaN, quiet NaN with payload, negative quiet NaN
  0x7f800001, 0x7fa5a5a5, 0xff800002, // signalling NaN (min payload), signalling with payload, negative signalling
  0x00000001, 0x007fffff, 0x80000001, // min subnormal, max subnormal, negative subnormal
  0x00800000, 0x7f7fffff, 0xff7fffff, // min normal, max finite, -max finite
  0x3f800000, 0xbf800000, // 1.0, -1.0
];

/** [high word, low word] of each binary64 pattern. */
const F64_PATTERNS: readonly (readonly [number, number])[] = [
  [0x00000000, 0], [0x80000000, 0], [0x7ff00000, 0], [0xfff00000, 0],
  [0x7ff80000, 0], [0x7ff80000, 0x12345678], [0xfff80000, 1],
  [0x7ff00000, 1], [0x7ff4abcd, 0xdeadbeef], [0xfff00000, 2],
  [0x00000000, 1], [0x000fffff, 0xffffffff], [0x80000000, 1],
  [0x00100000, 0], [0x7fefffff, 0xffffffff], [0xffefffff, 0xffffffff],
  [0x3ff00000, 0], [0xbff00000, 0],
];

function floatSpecials(rng: SeededRng, length: number, width: 4 | 8): Uint8Array {
  const n = elements(length, width);
  const buf = new Uint8Array(n * width);
  const view = new DataView(buf.buffer);
  const count = width === 4 ? F32_PATTERNS.length : F64_PATTERNS.length;
  for (let i = 0; i < n; i++) {
    // The first `count` elements are every pattern once, in order, so coverage never depends on the seed.
    const p = i < count ? i : rng.nextInt(count);
    if (width === 4) view.setUint32(i * 4, F32_PATTERNS[p], true);
    else {
      view.setUint32(i * 8, F64_PATTERNS[p][1], true);
      view.setUint32(i * 8 + 4, F64_PATTERNS[p][0], true);
    }
  }
  return buf.slice(0, length);
}

/** Classifies raw binary32 bits. */
export function classifyF32(bits: number): FloatSpecialClass[] {
  const b = bits >>> 0;
  const sign = b >>> 31;
  const exp = (b >>> 23) & 0xff;
  const frac = b & 0x7fffff;
  if (exp === 0xff) {
    if (frac === 0) return [sign ? "negative_infinity" : "positive_infinity"];
    const out: FloatSpecialClass[] = [(frac & 0x400000) ? "quiet_nan" : "signalling_nan"];
    if ((frac & 0x3fffff) > 1 || ((frac & 0x400000) && (frac & 0x3fffff) !== 0)) out.push("nan_with_payload");
    if (sign) out.push("negative_nan");
    return out;
  }
  if (exp === 0) {
    if (frac === 0) return [sign ? "negative_zero" : "positive_zero"];
    return [sign ? "negative_subnormal" : "positive_subnormal"];
  }
  if (b === 0x00800000) return ["min_positive_normal"];
  if (b === 0x7f7fffff) return ["max_finite"];
  if (b === 0xff7fffff) return ["negative_max_finite"];
  return ["ordinary"];
}

/** Classifies raw binary64 bits given as high and low 32-bit words. */
export function classifyF64(hi: number, lo: number): FloatSpecialClass[] {
  const h = hi >>> 0;
  const l = lo >>> 0;
  const sign = h >>> 31;
  const exp = (h >>> 20) & 0x7ff;
  const fracHi = h & 0xfffff;
  if (exp === 0x7ff) {
    if (fracHi === 0 && l === 0) return [sign ? "negative_infinity" : "positive_infinity"];
    const quiet = (fracHi & 0x80000) !== 0;
    const rest = fracHi & 0x7ffff;
    const out: FloatSpecialClass[] = [quiet ? "quiet_nan" : "signalling_nan"];
    if (quiet ? rest !== 0 || l !== 0 : rest !== 0 || l > 1) out.push("nan_with_payload");
    if (sign) out.push("negative_nan");
    return out;
  }
  if (exp === 0) {
    if (fracHi === 0 && l === 0) return [sign ? "negative_zero" : "positive_zero"];
    return [sign ? "negative_subnormal" : "positive_subnormal"];
  }
  if (h === 0x00100000 && l === 0) return ["min_positive_normal"];
  if (h === 0x7fefffff && l === 0xffffffff) return ["max_finite"];
  if (h === 0xffefffff && l === 0xffffffff) return ["negative_max_finite"];
  return ["ordinary"];
}

/** The special classes present in a little-endian float buffer (complete elements only). */
export function floatSpecialCoverage(bytes: Uint8Array, width: 4 | 8): Set<FloatSpecialClass> {
  const seen = new Set<FloatSpecialClass>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let o = 0; o + width <= bytes.length; o += width) {
    const classes = width === 4 ? classifyF32(view.getUint32(o, true)) : classifyF64(view.getUint32(o + 4, true), view.getUint32(o, true));
    for (const c of classes) seen.add(c);
  }
  return seen;
}

// -- already compressed ---------------------------------------------------------------------------------------

function alreadyCompressed(rng: SeededRng, length: number): Uint8Array {
  const zstd = zstdBinding();
  if (!zstd) throw new RiemannContractError("PROVIDER_UNAVAILABLE", "This Node runtime has no zlib Zstd support.", { reason: "zstd_unavailable" });
  if (length === 0) return new Uint8Array(0);
  const c = zstd.constants;
  const frame = zstd.compress(structuredText(rng, length * 6), {
    [c.ZSTD_c_compressionLevel]: 19,
    [c.ZSTD_c_checksumFlag]: 1,
    [c.ZSTD_c_contentSizeFlag]: 1,
    [c.ZSTD_c_dictIDFlag]: 0,
  });
  return frame.slice();
}

// -- adversarial ----------------------------------------------------------------------------------------------

function alternating(_rng: SeededRng, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = (i & 1) ? 0xff : 0x00;
  return out;
}

/** A random block repeated with a prime period longer than every chunk size the P03 fixtures use. */
export const LONG_PERIOD_BYTES = 98317;

function longPeriod(rng: SeededRng, length: number): Uint8Array {
  const block = rng.fillBytes(new Uint8Array(Math.min(LONG_PERIOD_BYTES, length)));
  const out = new Uint8Array(length);
  for (let o = 0; o < length; o += block.length) out.set(block.subarray(0, Math.min(block.length, length - o)), o);
  return out;
}

// -- structured containers (P13 adapter families) ----------------------------------------------------------------
//
// Each writes a COMPLETE, valid file of exactly `length` bytes when length is at least the format's minimum (a shorter
// request returns the leading bytes of a minimal file, which the adapters must then refuse as truncated). Sample and
// weight values come from SeededRng integers and the exact-rational rotations above; no Math.sin/cos, no float
// formatting.

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0x7f;
  return out;
}

function putU32(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; b[o + 2] = (v >>> 16) & 0xff; b[o + 3] = (v >>> 24) & 0xff;
}

/**
 * RIFF/WAVE PCM s16le stereo 48 kHz: a slow and a fast exact-rational rotation per channel (the right channel lags the
 * left), a seeded quiet passage, small integer noise; then a "zbsy" ancillary chunk after the data (exercises verbatim
 * preservation) and, for an odd length, one trailing byte after the RIFF chunk.
 */
function pcmWav(rng: SeededRng, length: number): Uint8Array {
  const MIN = 44 + 8;
  const rest = length - 44 - (length & 1);
  if (length < MIN + 1 || rest < 8) {
    const full = pcmWav(rng, MIN + 4 + 1);
    return full.slice(0, length);
  }
  const dataBytes = Math.floor((rest - 8) / 4) * 4;
  const trailerPayload = rest - dataBytes - 8; // 0 or 2
  const out = new Uint8Array(length);
  const riffSize = 4 + 24 + 8 + dataBytes + 8 + trailerPayload;
  out.set(asciiBytes("RIFF"), 0); putU32(out, 4, riffSize); out.set(asciiBytes("WAVEfmt "), 8);
  putU32(out, 16, 16); out[20] = 1; out[22] = 2; putU32(out, 24, 48000); putU32(out, 28, 48000 * 4); out[32] = 4; out[34] = 16;
  out.set(asciiBytes("data"), 36); putU32(out, 40, dataBytes);
  const r1 = triple(160, 1);
  const r2 = triple(23, 2);
  let x1 = 6000 + rng.nextInt(2000); let y1 = 0;
  let x2 = 900 + rng.nextInt(300); let y2 = 0;
  const frames = dataBytes / 4;
  const quietStart = rng.nextInt(Math.max(1, frames));
  const quietLength = Math.floor(frames / 8);
  const view = new DataView(out.buffer);
  for (let f = 0; f < frames; f++) {
    const quiet = f >= quietStart && f < quietStart + quietLength;
    const base = quiet ? 0 : x1 + x2;
    const left = Math.round(base) + rng.nextInt(17) - 8;
    const right = Math.round(quiet ? 0 : 0.8 * x1 - x2) + rng.nextInt(17) - 8;
    view.setInt16(44 + f * 4, Math.max(-32768, Math.min(32767, left)), true);
    view.setInt16(44 + f * 4 + 2, Math.max(-32768, Math.min(32767, right)), true);
    const nx1 = r1.c * x1 - r1.s * y1; y1 = r1.s * x1 + r1.c * y1; x1 = nx1;
    const nx2 = r2.c * x2 - r2.s * y2; y2 = r2.s * x2 + r2.c * y2; x2 = nx2;
  }
  const t = 44 + dataBytes;
  out.set(asciiBytes("zbsy"), t); putU32(out, t + 4, trailerPayload);
  for (let i = 0; i < trailerPayload; i++) out[t + 8 + i] = 0x41 + i;
  if (length & 1) out[length - 1] = 0x00;
  return out;
}

/** bfloat16 bits of a float32 bit pattern by truncation (an integer operation). */
function bf16Bits(f32bits: number): number {
  return (f32bits >>> 16) & 0xffff;
}

/**
 * A safetensors file: a 512-byte space-padded JSON header (metadata + F32, BF16 and F16 tensors filling the buffer,
 * plus a U8 tensor taking any odd byte). Weights are small seeded normal-ish values (sum of four uniforms) with a
 * slowly drifting per-row scale, as in trained layers; F16 values are built from integer exponent/mantissa fields.
 */
function safetensorsFile(rng: SeededRng, length: number): Uint8Array {
  const HEADER = 512;
  const MIN = 8 + HEADER + 16;
  if (length < MIN) return safetensorsFile(rng, MIN).slice(0, length);
  const data = length - 8 - HEADER;
  const n32 = Math.floor(data / 2 / 4);
  const n16 = Math.floor((data - n32 * 4) / 2 / 2);
  const nh = Math.floor((data - n32 * 4 - n16 * 2) / 2);
  const nu8 = data - n32 * 4 - n16 * 2 - nh * 2;
  const offsets: [string, string, number[], number, number][] = [];
  let o = 0;
  const add = (name: string, dtype: string, shape: number[], bytes: number) => { offsets.push([name, dtype, shape, o, o + bytes]); o += bytes; };
  add("layer.weight", "F32", n32 % 16 === 0 && n32 > 0 ? [n32 / 16, 16] : [n32], n32 * 4);
  add("layer.bf16", "BF16", [n16], n16 * 2);
  add("layer.f16", "F16", [nh], nh * 2);
  add("layer.mask", "U8", [nu8], nu8);
  const json = `{"__metadata__":{"format":"pt","source":"riemann-synthetic"},${offsets.map(([name, dtype, shape, b, e]) => `"${name}":{"dtype":"${dtype}","shape":[${shape.join(",")}],"data_offsets":[${b},${e}]}`).join(",")}}`;
  if (json.length > HEADER) throw new RiemannContractError("SPEC_INVALID", "Synthetic safetensors header overflow.", { reason: "length" });
  const out = new Uint8Array(length);
  putU32(out, 0, HEADER);
  out.set(asciiBytes(json.padEnd(HEADER, " ")), 8);
  const view = new DataView(out.buffer);
  const start = 8 + HEADER;
  const normalish = () => (rng.nextU32() / 4294967296 + rng.nextU32() / 4294967296 + rng.nextU32() / 4294967296 + rng.nextU32() / 4294967296 - 2);
  for (let i = 0; i < n32; i++) view.setFloat32(start + i * 4, normalish() * (0.02 + (i % 1024) / 51200), true);
  const tmp = new DataView(new ArrayBuffer(4));
  for (let i = 0; i < n16; i++) { tmp.setFloat32(0, normalish() * 0.05, true); view.setUint16(start + n32 * 4 + i * 2, bf16Bits(tmp.getUint32(0, true)), true); }
  for (let i = 0; i < nh; i++) {
    const sign = rng.nextInt(2) << 15;
    const exponent = 8 + rng.nextInt(6); // 2^-7 .. 2^-2
    view.setUint16(start + n32 * 4 + n16 * 2 + i * 2, sign | (exponent << 10) | rng.nextInt(1024), true);
  }
  for (let i = 0; i < nu8; i++) out[start + n32 * 4 + n16 * 2 + nh * 2 + i] = rng.nextInt(2);
  return out;
}

/**
 * Binary little-endian PLY: float x/y/z on a seeded smooth height field scanned row by row (with small noise) and
 * uchar red/green/blue from position. The comment line absorbs the remainder so the file is exactly `length` bytes.
 */
function plyFile(rng: SeededRng, length: number): Uint8Array {
  const STRIDE = 15;
  const head = (count: number, pad: number) => `ply\nformat binary_little_endian 1.0\ncomment riemann synthetic${" ".repeat(pad)}\nelement vertex ${count}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`;
  const MIN = head(0, 0).length + STRIDE;
  if (length < MIN) return plyFile(rng, MIN).slice(0, length);
  let count = Math.floor((length - head(0, 0).length) / STRIDE);
  while (count > 0 && head(count, 0).length + count * STRIDE > length) count--;
  const pad = length - head(count, 0).length - count * STRIDE;
  const header = asciiBytes(head(count, pad));
  const out = new Uint8Array(length);
  out.set(header, 0);
  const view = new DataView(out.buffer);
  const side = Math.max(1, Math.ceil(Math.sqrt(count)));
  const a = (rng.nextInt(200) + 50) / 1000;
  const b = (rng.nextInt(200) + 50) / 1000;
  for (let i = 0; i < count; i++) {
    const gx = i % side;
    const gy = Math.floor(i / side);
    const x = gx * 0.01 + (rng.nextU32() / 4294967296 - 0.5) * 1e-3;
    const y = gy * 0.01 + (rng.nextU32() / 4294967296 - 0.5) * 1e-3;
    const z = a * x * x - b * y * x + 0.1 * y + (rng.nextU32() / 4294967296 - 0.5) * 1e-4;
    const p = header.length + i * STRIDE;
    view.setFloat32(p, x, true); view.setFloat32(p + 4, y, true); view.setFloat32(p + 8, z, true);
    out[p + 12] = (gx * 7) & 0xff; out[p + 13] = (gy * 5) & 0xff; out[p + 14] = 128 + rng.nextInt(8);
  }
  return out;
}

// -- registry -------------------------------------------------------------------------------------------------

const REGISTRY: readonly GeneratorImpl[] = [
  { generatorId: "random-bytes", version: 1, family: "random", role: "negative", dtype: "opaque", description: "Seeded uniformly random bytes (incompressible control).", generate: (rng, n) => rng.fillBytes(new Uint8Array(n)) },
  { generatorId: "zeros", version: 1, family: "constant", role: "edge", dtype: "u8", description: "All zero bytes.", generate: (_rng, n) => new Uint8Array(n) },
  { generatorId: "constant-fill", version: 1, family: "constant", role: "edge", dtype: "u8", description: "One seeded byte value repeated.", generate: (rng, n) => new Uint8Array(n).fill(rng.nextInt(256)) },
  { generatorId: "structured-text", version: 1, family: "text", role: "positive", dtype: "text", description: "Seeded log lines and JSON records from a fixed vocabulary.", generate: structuredText },
  { generatorId: "monotone-u16le", version: 1, family: "integer-sequence", role: "positive", dtype: "u16le", description: "Nondecreasing u16 little-endian sequence (steps 0..3, wrapping).", generate: (rng, n) => monotone(rng, n, 2, 3) },
  { generatorId: "monotone-u32le", version: 1, family: "integer-sequence", role: "positive", dtype: "u32le", description: "Nondecreasing u32 little-endian sequence (steps 0..255, wrapping).", generate: (rng, n) => monotone(rng, n, 4, 255) },
  { generatorId: "smooth-f32le", version: 1, family: "float-signal", role: "positive", dtype: "f32le", description: "Two exact-rational rotations plus ramp and small noise, binary32 LE.", generate: (rng, n) => smooth(rng, n, 4) },
  { generatorId: "smooth-f64le", version: 1, family: "float-signal", role: "positive", dtype: "f64le", description: "Two exact-rational rotations plus ramp and small noise, binary64 LE.", generate: (rng, n) => smooth(rng, n, 8) },
  { generatorId: "float-specials-f32le", version: 1, family: "float-special", role: "edge", dtype: "f32le", description: "Every binary32 special bit pattern once, then seeded picks among them.", generate: (rng, n) => floatSpecials(rng, n, 4) },
  { generatorId: "float-specials-f64le", version: 1, family: "float-special", role: "edge", dtype: "f64le", description: "Every binary64 special bit pattern once, then seeded picks among them.", generate: (rng, n) => floatSpecials(rng, n, 8) },
  { generatorId: "zstd-compressed-text", version: 1, family: "already-compressed", role: "negative", dtype: "zstd-frame", description: "Zstd level-19 frame of structured text six times the length parameter (output length varies).", generate: alreadyCompressed },
  { generatorId: "alternating-00ff", version: 1, family: "adversarial", role: "adversarial", dtype: "u8", description: "Alternating 0x00 / 0xFF bytes.", generate: alternating },
  { generatorId: "long-period-random", version: 1, family: "adversarial", role: "adversarial", dtype: "opaque", description: `A random ${LONG_PERIOD_BYTES}-byte block repeated (period longer than a fixture chunk).`, generate: longPeriod },
  { generatorId: "pcm-wav-s16-stereo", version: 1, family: "pcm-wav", role: "positive", dtype: "riff-wave", description: "RIFF/WAVE PCM s16le stereo 48 kHz: two exact-rational tones, a quiet passage, small noise; an ancillary chunk after the data.", generate: pcmWav },
  { generatorId: "safetensors-mixed", version: 1, family: "tensor-safetensors", role: "positive", dtype: "safetensors", description: "safetensors file with F32, BF16, F16 and U8 tensors of seeded small weights and a metadata block.", generate: safetensorsFile },
  { generatorId: "ply-binary-points", version: 1, family: "point-ply", role: "positive", dtype: "ply-binary", description: "Binary little-endian PLY: float x/y/z on a smooth height field scanned in rows, uchar RGB.", generate: plyFile },
  { generatorId: "empty", version: 1, family: "empty", role: "edge", dtype: "opaque", description: "Zero bytes long regardless of the length parameter.", generate: () => new Uint8Array(0) },
];

export const GENERATOR_IDS: readonly string[] = REGISTRY.map((g) => g.generatorId);

export function describeGenerator(generatorId: string): GeneratorDescriptor | null {
  const g = REGISTRY.find((x) => x.generatorId === generatorId);
  if (!g) return null;
  return { generatorId: g.generatorId, version: g.version, family: g.family, role: g.role, dtype: g.dtype, description: g.description };
}

export function listGenerators(): GeneratorDescriptor[] {
  return REGISTRY.map((g) => describeGenerator(g.generatorId) as GeneratorDescriptor);
}

export interface GeneratedFixture {
  generatorId: string;
  generatorVersion: number;
  seed: string;
  length: number;
  bytes: Uint8Array;
}

/**
 * Generates one fixture. Refuses an unknown generator, a version the registry does not implement (an old manifest
 * cannot silently get new bytes), and an out-of-range length.
 */
export function generateFixture(generatorId: string, generatorVersion: number, seed: string, length: number): GeneratedFixture {
  const g = REGISTRY.find((x) => x.generatorId === generatorId);
  if (!g) throw new RiemannContractError("SPEC_INVALID", "Unknown fixture generator.", { reason: "unknown_generator", generatorId });
  if (g.version !== generatorVersion) {
    throw new RiemannContractError("SPEC_INVALID", "Fixture generator version is not implemented here.", { reason: "generator_version", generatorId, generatorVersion });
  }
  if (typeof seed !== "string" || seed.length < 1 || seed.length > 200) throw new RiemannContractError("SPEC_INVALID", "Fixture seed must be a 1–200 character string.", { reason: "seed" });
  if (!Number.isSafeInteger(length) || length < 0 || length > GENERATOR_MAX_LENGTH) {
    throw new RiemannContractError("SPEC_INVALID", "Fixture length is out of range.", { reason: "length" });
  }
  const rng = new SeededRng(`riemann-fixture/${g.generatorId}/v${g.version}`, seed);
  return { generatorId: g.generatorId, generatorVersion: g.version, seed, length, bytes: g.generate(rng, length) };
}
