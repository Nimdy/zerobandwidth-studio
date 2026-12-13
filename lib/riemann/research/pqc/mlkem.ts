/**
 * ML-KEM-512/768/1024 as specified by FIPS 203 (final, 13 August 2024), for the Riemann Lab's H-CRYPTO-2 research
 * programme: a reference implementation that experimental lattice constructions are benchmarked against under matched
 * conditions (same runtime, same machine, same harness).
 *
 * RESEARCH ONLY. This code is NOT constant-time (it branches and indexes on secret data, and JavaScript gives no
 * timing guarantees at all), it has not been reviewed for side channels, and it is NEVER used for production
 * encryption. Production post-quantum protection in Studio exports uses the upstream age binary. Server-side only: it
 * imports node:crypto for SHA3-256, SHA3-512, SHAKE128 and SHAKE256.
 *
 * Correctness is pinned by NIST ACVP vectors (tests/fixtures/riemann/pqc/, tests/riemann-pqc-mlkem.test.mjs).
 * Algorithm numbers below are FIPS 203's. All functions are pure; the only module state is immutable constant tables.
 */
import { createHash, randomBytes } from "node:crypto";

const N = 256;
const Q = 3329;
/** ζ = 17, the primitive 256th root of unity modulo q (FIPS 203 §4.3). */
const ZETA = 17;
/** 128⁻¹ mod q: the scale NTT⁻¹ applies at its end (Algorithm 10). */
const INV_128 = 3303;

export type ParameterSetName = "ML-KEM-512" | "ML-KEM-768" | "ML-KEM-1024";

export interface ParameterSet {
  readonly name: ParameterSetName;
  readonly k: number;
  readonly eta1: number;
  readonly eta2: number;
  readonly du: number;
  readonly dv: number;
  /** 384k + 32 */
  readonly encapsulationKeyBytes: number;
  /** 768k + 96 */
  readonly decapsulationKeyBytes: number;
  /** 32(du·k + dv) */
  readonly ciphertextBytes: number;
  readonly sharedSecretBytes: 32;
}

function parameterSet(name: ParameterSetName, k: number, eta1: number, eta2: number, du: number, dv: number): ParameterSet {
  return Object.freeze({
    name,
    k,
    eta1,
    eta2,
    du,
    dv,
    encapsulationKeyBytes: 384 * k + 32,
    decapsulationKeyBytes: 768 * k + 96,
    ciphertextBytes: 32 * (du * k + dv),
    sharedSecretBytes: 32 as const,
  });
}

/** FIPS 203 Table 2. */
export const PARAMETER_SETS: Readonly<Record<ParameterSetName, ParameterSet>> = Object.freeze({
  "ML-KEM-512": parameterSet("ML-KEM-512", 2, 3, 2, 10, 4),
  "ML-KEM-768": parameterSet("ML-KEM-768", 3, 2, 2, 10, 4),
  "ML-KEM-1024": parameterSet("ML-KEM-1024", 4, 2, 2, 11, 5),
});

/** A FIPS 203 input check refused a key or ciphertext (§7.2, §7.3), or an input had the wrong length. */
export class MlKemInputError extends Error {
  readonly check: string;
  constructor(check: string, message: string) {
    super(message);
    this.name = "MlKemInputError";
    this.check = check;
  }
}

type Poly = Int32Array;

function mod(x: number): number {
  const r = x % Q;
  return r < 0 ? r + Q : r;
}

function modPow(base: number, exponent: number): number {
  let result = 1;
  let b = mod(base);
  let e = exponent;
  while (e > 0) {
    if (e & 1) result = (result * b) % Q;
    b = (b * b) % Q;
    e >>= 1;
  }
  return result;
}

/** BitRev7: the 7-bit reversal of i (§4.3). */
function bitRev7(i: number): number {
  let r = 0;
  for (let bit = 0; bit < 7; bit += 1) r |= ((i >> bit) & 1) << (6 - bit);
  return r;
}

/** ζ^BitRev7(i) mod q, i = 0..127 (Appendix A, first table). */
const NTT_ZETAS: readonly number[] = Object.freeze(Array.from({ length: 128 }, (_, i) => modPow(ZETA, bitRev7(i))));
/** ζ^(2·BitRev7(i)+1) mod q, i = 0..127 (Appendix A, second table). */
const BASE_CASE_GAMMAS: readonly number[] = Object.freeze(
  Array.from({ length: 128 }, (_, i) => modPow(ZETA, 2 * bitRev7(i) + 1)),
);

// ---------------------------------------------------------------------------------------------------------------
// Hash functions (§4.1)

function concat(...parts: Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function sha3_256(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha3-256").update(data).digest());
}

function sha3_512(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha3-512").update(data).digest());
}

function shake(algorithm: "shake128" | "shake256", data: Uint8Array, outputLength: number): Uint8Array {
  return new Uint8Array(createHash(algorithm, { outputLength }).update(data).digest());
}

/** H(s) = SHA3-256(s). */
function H(s: Uint8Array): Uint8Array {
  return sha3_256(s);
}

/** J(s) = SHAKE256(s, 8·32). */
function J(s: Uint8Array): Uint8Array {
  return shake("shake256", s, 32);
}

/** G(c) = SHA3-512(c), split into two 32-byte halves. */
function G(c: Uint8Array): [Uint8Array, Uint8Array] {
  const out = sha3_512(c);
  return [out.subarray(0, 32), out.subarray(32, 64)];
}

/** PRF_η(s, b) = SHAKE256(s‖b, 8·64·η). */
function prf(eta: number, s: Uint8Array, b: number): Uint8Array {
  return shake("shake256", concat(s, Uint8Array.of(b)), 64 * eta);
}

// ---------------------------------------------------------------------------------------------------------------
// Encoding (§4.2.1)

/** ByteEncode_d (Algorithm 5): 256 d-bit integers, little-endian bit order, into 32·d bytes. */
function byteEncode(d: number, f: Poly): Uint8Array {
  const out = new Uint8Array(32 * d);
  let bitIndex = 0;
  for (let i = 0; i < N; i += 1) {
    let a = f[i];
    for (let j = 0; j < d; j += 1) {
      out[bitIndex >> 3] |= (a & 1) << (bitIndex & 7);
      a >>= 1;
      bitIndex += 1;
    }
  }
  return out;
}

/** ByteDecode_d (Algorithm 6): 32·d bytes into 256 integers modulo m, m = 2^d for d < 12 and q for d = 12. */
function byteDecode(d: number, bytes: Uint8Array): Poly {
  if (bytes.length !== 32 * d) throw new RangeError(`ByteDecode_${d} needs ${32 * d} bytes, got ${bytes.length}`);
  const f = new Int32Array(N);
  let bitIndex = 0;
  for (let i = 0; i < N; i += 1) {
    let value = 0;
    for (let j = 0; j < d; j += 1) {
      value |= ((bytes[bitIndex >> 3] >> (bitIndex & 7)) & 1) << j;
      bitIndex += 1;
    }
    f[i] = d === 12 ? value % Q : value;
  }
  return f;
}

/** Compress_d(x) = ⌈(2^d/q)·x⌋ mod 2^d (§4.2.1), with round-half-up done in integers. */
function compress(d: number, f: Poly): Poly {
  const out = new Int32Array(N);
  const twoQ = 2 * Q;
  for (let i = 0; i < N; i += 1) out[i] = Math.floor((f[i] * (1 << (d + 1)) + Q) / twoQ) % (1 << d);
  return out;
}

/** Decompress_d(y) = ⌈(q/2^d)·y⌋ (§4.2.1). */
function decompress(d: number, f: Poly): Poly {
  const out = new Int32Array(N);
  for (let i = 0; i < N; i += 1) out[i] = Math.floor((2 * Q * f[i] + (1 << d)) / (1 << (d + 1)));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Sampling (§4.2.2)

/**
 * SampleNTT (Algorithm 7): rejection-sample 256 coefficients < q from SHAKE128(B). node:crypto offers one-shot SHAKE
 * only, so the XOF stream is drawn as a prefix and re-drawn longer if rejection runs past it; SHAKE's output for a
 * longer length extends the shorter one byte for byte, so this reads exactly the stream XOF.Squeeze would.
 */
function sampleNtt(seed: Uint8Array): Poly {
  const a = new Int32Array(N);
  let length = 3 * 168 * 3;
  let stream = shake("shake128", seed, length);
  let offset = 0;
  let j = 0;
  while (j < N) {
    if (offset + 3 > stream.length) {
      length *= 2;
      stream = shake("shake128", seed, length);
    }
    const c0 = stream[offset];
    const c1 = stream[offset + 1];
    const c2 = stream[offset + 2];
    offset += 3;
    const d1 = c0 + 256 * (c1 & 15);
    const d2 = (c1 >> 4) + 16 * c2;
    if (d1 < Q) {
      a[j] = d1;
      j += 1;
    }
    if (d2 < Q && j < N) {
      a[j] = d2;
      j += 1;
    }
  }
  return a;
}

/** SamplePolyCBD_η (Algorithm 8): a centred-binomial polynomial from 64·η bytes. */
function samplePolyCbd(eta: number, bytes: Uint8Array): Poly {
  if (bytes.length !== 64 * eta) throw new RangeError(`SamplePolyCBD_${eta} needs ${64 * eta} bytes`);
  const bit = (index: number) => (bytes[index >> 3] >> (index & 7)) & 1;
  const f = new Int32Array(N);
  for (let i = 0; i < N; i += 1) {
    let x = 0;
    let y = 0;
    for (let j = 0; j < eta; j += 1) {
      x += bit(2 * i * eta + j);
      y += bit(2 * i * eta + eta + j);
    }
    f[i] = mod(x - y);
  }
  return f;
}

// ---------------------------------------------------------------------------------------------------------------
// NTT and arithmetic in T_q (§4.3)

/** NTT (Algorithm 9). Returns a new array. */
function ntt(input: Poly): Poly {
  const f = Int32Array.from(input);
  let i = 1;
  for (let len = 128; len >= 2; len >>= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      const zeta = NTT_ZETAS[i];
      i += 1;
      for (let j = start; j < start + len; j += 1) {
        const t = (zeta * f[j + len]) % Q;
        f[j + len] = mod(f[j] - t);
        f[j] = (f[j] + t) % Q;
      }
    }
  }
  return f;
}

/** NTT⁻¹ (Algorithm 10). Returns a new array. */
function nttInverse(input: Poly): Poly {
  const f = Int32Array.from(input);
  let i = 127;
  for (let len = 2; len <= 128; len <<= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      const zeta = NTT_ZETAS[i];
      i -= 1;
      for (let j = start; j < start + len; j += 1) {
        const t = f[j];
        f[j] = (t + f[j + len]) % Q;
        f[j + len] = (zeta * mod(f[j + len] - t)) % Q;
      }
    }
  }
  for (let j = 0; j < N; j += 1) f[j] = (f[j] * INV_128) % Q;
  return f;
}

/** MultiplyNTTs (Algorithm 11) with BaseCaseMultiply (Algorithm 12) inlined. */
function multiplyNtts(f: Poly, g: Poly): Poly {
  const h = new Int32Array(N);
  for (let i = 0; i < 128; i += 1) {
    const a0 = f[2 * i];
    const a1 = f[2 * i + 1];
    const b0 = g[2 * i];
    const b1 = g[2 * i + 1];
    const gamma = BASE_CASE_GAMMAS[i];
    h[2 * i] = (((a0 * b0) % Q) + ((((a1 * b1) % Q) * gamma) % Q)) % Q;
    h[2 * i + 1] = (((a0 * b1) % Q) + ((a1 * b0) % Q)) % Q;
  }
  return h;
}

function add(f: Poly, g: Poly): Poly {
  const h = new Int32Array(N);
  for (let i = 0; i < N; i += 1) h[i] = (f[i] + g[i]) % Q;
  return h;
}

function subtract(f: Poly, g: Poly): Poly {
  const h = new Int32Array(N);
  for (let i = 0; i < N; i += 1) h[i] = mod(f[i] - g[i]);
  return h;
}

/** Σ_j a_j ∘ b_j in T_q. */
function dot(a: Poly[], b: Poly[]): Poly {
  let acc: Poly = new Int32Array(N);
  for (let j = 0; j < a.length; j += 1) acc = add(acc, multiplyNtts(a[j], b[j]));
  return acc;
}

// ---------------------------------------------------------------------------------------------------------------
// K-PKE (§5)

/** Â[i][j] = SampleNTT(ρ‖j‖i) (Algorithm 13 lines 3–7, Algorithm 14 lines 4–8). */
function expandMatrix(k: number, rho: Uint8Array): Poly[][] {
  const matrix: Poly[][] = [];
  for (let i = 0; i < k; i += 1) {
    const row: Poly[] = [];
    for (let j = 0; j < k; j += 1) row.push(sampleNtt(concat(rho, Uint8Array.of(j, i))));
    matrix.push(row);
  }
  return matrix;
}

function encodeVector(d: number, v: Poly[]): Uint8Array {
  return concat(...v.map((p) => byteEncode(d, p)));
}

function decodeVector(d: number, k: number, bytes: Uint8Array): Poly[] {
  const out: Poly[] = [];
  for (let i = 0; i < k; i += 1) out.push(byteDecode(d, bytes.subarray(32 * d * i, 32 * d * (i + 1))));
  return out;
}

/** K-PKE.KeyGen (Algorithm 13). */
function kpkeKeyGen(p: ParameterSet, d: Uint8Array): { ek: Uint8Array; dk: Uint8Array } {
  const [rho, sigma] = G(concat(d, Uint8Array.of(p.k)));
  const aHat = expandMatrix(p.k, rho);
  let counter = 0;
  const s: Poly[] = [];
  for (let i = 0; i < p.k; i += 1) s.push(samplePolyCbd(p.eta1, prf(p.eta1, sigma, counter++)));
  const e: Poly[] = [];
  for (let i = 0; i < p.k; i += 1) e.push(samplePolyCbd(p.eta1, prf(p.eta1, sigma, counter++)));
  const sHat = s.map(ntt);
  const eHat = e.map(ntt);
  const tHat = aHat.map((row, i) => add(dot(row, sHat), eHat[i]));
  return { ek: concat(encodeVector(12, tHat), rho), dk: encodeVector(12, sHat) };
}

/** K-PKE.Encrypt (Algorithm 14). */
function kpkeEncrypt(p: ParameterSet, ek: Uint8Array, m: Uint8Array, r: Uint8Array): Uint8Array {
  const tHat = decodeVector(12, p.k, ek.subarray(0, 384 * p.k));
  const rho = ek.subarray(384 * p.k, 384 * p.k + 32);
  const aHat = expandMatrix(p.k, rho);
  let counter = 0;
  const y: Poly[] = [];
  for (let i = 0; i < p.k; i += 1) y.push(samplePolyCbd(p.eta1, prf(p.eta1, r, counter++)));
  const e1: Poly[] = [];
  for (let i = 0; i < p.k; i += 1) e1.push(samplePolyCbd(p.eta2, prf(p.eta2, r, counter++)));
  const e2 = samplePolyCbd(p.eta2, prf(p.eta2, r, counter++));
  const yHat = y.map(ntt);
  // u = NTT⁻¹(Âᵀ ∘ ŷ) + e1: column i of Â.
  const u: Poly[] = [];
  for (let i = 0; i < p.k; i += 1) {
    const column = aHat.map((row) => row[i]);
    u.push(add(nttInverse(dot(column, yHat)), e1[i]));
  }
  const mu = decompress(1, byteDecode(1, m));
  const v = add(add(nttInverse(dot(tHat, yHat)), e2), mu);
  const c1 = encodeVector(p.du, u.map((poly) => compress(p.du, poly)));
  const c2 = byteEncode(p.dv, compress(p.dv, v));
  return concat(c1, c2);
}

/** K-PKE.Decrypt (Algorithm 15). */
function kpkeDecrypt(p: ParameterSet, dk: Uint8Array, c: Uint8Array): Uint8Array {
  const c1 = c.subarray(0, 32 * p.du * p.k);
  const c2 = c.subarray(32 * p.du * p.k, 32 * (p.du * p.k + p.dv));
  const uPrime = decodeVector(p.du, p.k, c1).map((poly) => decompress(p.du, poly));
  const vPrime = decompress(p.dv, byteDecode(p.dv, c2));
  const sHat = decodeVector(12, p.k, dk);
  const w = subtract(vPrime, nttInverse(dot(sHat, uPrime.map(ntt))));
  return byteEncode(1, compress(1, w));
}

// ---------------------------------------------------------------------------------------------------------------
// ML-KEM (§6, §7)

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function requireBytes(value: unknown, length: number, check: string, what: string): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new MlKemInputError(check, `${what} must be a Uint8Array`);
  if (value.length !== length) {
    throw new MlKemInputError(check, `${what} must be ${length} bytes, got ${value.length}`);
  }
  return value;
}

function resolve(set: ParameterSetName | ParameterSet): ParameterSet {
  const p = typeof set === "string" ? PARAMETER_SETS[set] : set;
  if (!p || PARAMETER_SETS[p.name] !== p) throw new RangeError(`unknown ML-KEM parameter set ${String(set)}`);
  return p;
}

/**
 * Encapsulation key check (§7.2): the type check (length 384k + 32) and the modulus check
 * ByteEncode_12(ByteDecode_12(ek[0:384k])) = ek[0:384k], i.e. every 12-bit coefficient is below q.
 * Returns the refusal reason, or null when the key passes.
 */
export function encapsulationKeyProblem(set: ParameterSetName | ParameterSet, ek: Uint8Array): string | null {
  const p = resolve(set);
  if (!(ek instanceof Uint8Array) || ek.length !== p.encapsulationKeyBytes) return "type check: wrong length";
  const tBytes = ek.subarray(0, 384 * p.k);
  if (!equalBytes(encodeVector(12, decodeVector(12, p.k, tBytes)), tBytes)) {
    return "modulus check: a coefficient is not reduced modulo q";
  }
  return null;
}

/**
 * Decapsulation key check (§7.3): the type check (length 768k + 96) and the hash check
 * H(dk[384k : 768k+32]) = dk[768k+32 : 768k+64]. Returns the refusal reason, or null when the key passes.
 */
export function decapsulationKeyProblem(set: ParameterSetName | ParameterSet, dk: Uint8Array): string | null {
  const p = resolve(set);
  if (!(dk instanceof Uint8Array) || dk.length !== p.decapsulationKeyBytes) return "type check: wrong length";
  const ek = dk.subarray(384 * p.k, 768 * p.k + 32);
  const h = dk.subarray(768 * p.k + 32, 768 * p.k + 64);
  if (!equalBytes(H(ek), h)) return "hash check: H(ek) does not match the stored hash";
  return null;
}

export interface KeyPair {
  /** Encapsulation key, 384k + 32 bytes. */
  ek: Uint8Array;
  /** Decapsulation key, 768k + 96 bytes. */
  dk: Uint8Array;
}

export interface Encapsulation {
  /** Shared secret K, 32 bytes. */
  sharedSecret: Uint8Array;
  /** Ciphertext c, 32(du·k + dv) bytes. */
  ciphertext: Uint8Array;
}

/** ML-KEM.KeyGen_internal (Algorithm 16): deterministic from the 32-byte seeds d and z. */
export function keyGenInternal(set: ParameterSetName | ParameterSet, d: Uint8Array, z: Uint8Array): KeyPair {
  const p = resolve(set);
  requireBytes(d, 32, "seed", "d");
  requireBytes(z, 32, "seed", "z");
  const pke = kpkeKeyGen(p, d);
  return { ek: pke.ek, dk: concat(pke.dk, pke.ek, H(pke.ek), z) };
}

/** ML-KEM.Encaps_internal (Algorithm 17): deterministic from the 32-byte message m. Applies the §7.2 key check. */
export function encapsInternal(set: ParameterSetName | ParameterSet, ek: Uint8Array, m: Uint8Array): Encapsulation {
  const p = resolve(set);
  requireBytes(ek, p.encapsulationKeyBytes, "encapsulation key type check", "ek");
  requireBytes(m, 32, "seed", "m");
  const problem = encapsulationKeyProblem(p, ek);
  if (problem) throw new MlKemInputError("encapsulation key modulus check", `ML-KEM.Encaps refused ek: ${problem}`);
  const [sharedSecret, r] = G(concat(m, H(ek)));
  return { sharedSecret: Uint8Array.from(sharedSecret), ciphertext: kpkeEncrypt(p, ek, m, r) };
}

/**
 * ML-KEM.Decaps (Algorithm 21 checks, then Algorithm 18). Applies the §7.3 ciphertext type check, decapsulation key
 * type check and hash check. A ciphertext that re-encrypts differently yields the implicit-rejection key K̄ = J(z‖c),
 * not an error, exactly as the standard specifies.
 */
export function decaps(set: ParameterSetName | ParameterSet, dk: Uint8Array, c: Uint8Array): Uint8Array {
  const p = resolve(set);
  requireBytes(c, p.ciphertextBytes, "ciphertext type check", "c");
  requireBytes(dk, p.decapsulationKeyBytes, "decapsulation key type check", "dk");
  const problem = decapsulationKeyProblem(p, dk);
  if (problem) throw new MlKemInputError("decapsulation key hash check", `ML-KEM.Decaps refused dk: ${problem}`);
  const k = p.k;
  const dkPke = dk.subarray(0, 384 * k);
  const ekPke = dk.subarray(384 * k, 768 * k + 32);
  const h = dk.subarray(768 * k + 32, 768 * k + 64);
  const z = dk.subarray(768 * k + 64, 768 * k + 96);
  const mPrime = kpkeDecrypt(p, dkPke, c);
  const [kPrime, rPrime] = G(concat(mPrime, h));
  const kBar = J(concat(z, c));
  const cPrime = kpkeEncrypt(p, ekPke, mPrime, rPrime);
  return equalBytes(c, cPrime) ? Uint8Array.from(kPrime) : kBar;
}

/** ML-KEM.KeyGen (Algorithm 19): d and z from node:crypto's CSPRNG. */
export function keyGen(set: ParameterSetName | ParameterSet): KeyPair {
  return keyGenInternal(set, new Uint8Array(randomBytes(32)), new Uint8Array(randomBytes(32)));
}

/** ML-KEM.Encaps (Algorithm 20): m from node:crypto's CSPRNG. */
export function encaps(set: ParameterSetName | ParameterSet, ek: Uint8Array): Encapsulation {
  return encapsInternal(set, ek, new Uint8Array(randomBytes(32)));
}

/** One parameter set's operations, bound: `mlKem("ML-KEM-768").keyGenInternal(d, z)`. */
export interface MlKem {
  readonly params: ParameterSet;
  keyGen(): KeyPair;
  keyGenInternal(d: Uint8Array, z: Uint8Array): KeyPair;
  encaps(ek: Uint8Array): Encapsulation;
  encapsInternal(ek: Uint8Array, m: Uint8Array): Encapsulation;
  decaps(dk: Uint8Array, c: Uint8Array): Uint8Array;
}

export function mlKem(set: ParameterSetName): MlKem {
  const params = resolve(set);
  return Object.freeze({
    params,
    keyGen: () => keyGen(params),
    keyGenInternal: (d: Uint8Array, z: Uint8Array) => keyGenInternal(params, d, z),
    encaps: (ek: Uint8Array) => encaps(params, ek),
    encapsInternal: (ek: Uint8Array, m: Uint8Array) => encapsInternal(params, ek, m),
    decaps: (dk: Uint8Array, c: Uint8Array) => decaps(params, dk, c),
  });
}
