/**
 * Seeded deterministic PRNG for Riemann fixtures, split rules and bootstrap resampling (P03-T02, T03, T05).
 *
 * xoshiro128** over 32-bit integer arithmetic only (Math.imul, shifts, >>> 0), seeded from SHA-256 of a domain label
 * and a seed label. Every operation is exact integer arithmetic, so a seed reproduces the same stream on every
 * conforming JavaScript engine. NOT a cryptographic generator: it is for reproducible fixtures and resampling only.
 */
import { createHash } from "node:crypto";

export const PRNG_ID = "xoshiro128ss/sha256-seed/v1";

/** SHA-256 digest bytes of the UTF-8 text `domain \0 label`. */
export function seedDigest(domain: string, label: string): Uint8Array {
  return new Uint8Array(createHash("sha256").update(`${domain}\u0000${label}`, "utf8").digest());
}

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

export class SeededRng {
  private readonly s: Uint32Array;

  constructor(domain: string, label: string) {
    const d = seedDigest(domain, label);
    this.s = new Uint32Array(4);
    for (let i = 0; i < 4; i++) {
      this.s[i] = (d[4 * i] | (d[4 * i + 1] << 8) | (d[4 * i + 2] << 16) | (d[4 * i + 3] << 24)) >>> 0;
    }
    if ((this.s[0] | this.s[1] | this.s[2] | this.s[3]) === 0) this.s[0] = 1;
  }

  /** Next uniformly distributed unsigned 32-bit integer. */
  nextU32(): number {
    const s = this.s;
    const result = Math.imul(rotl(Math.imul(s[1], 5) >>> 0, 7), 9) >>> 0;
    const t = (s[1] << 9) >>> 0;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotl(s[3], 11);
    return result;
  }

  /** Uniform integer in [0, n), n a positive safe integer up to 2^32. Rejection sampling: no modulo bias. */
  nextInt(n: number): number {
    if (!Number.isInteger(n) || n < 1 || n > 4294967296) throw new RangeError("nextInt bound out of range");
    if (n === 1) return 0;
    const limit = 4294967296 - (4294967296 % n);
    for (;;) {
      const x = this.nextU32();
      if (x < limit) return x % n;
    }
  }

  /** Uniform double in [0, 1) with 32 bits of resolution (exact: an integer divided by a power of two). */
  nextUnit(): number {
    return this.nextU32() / 4294967296;
  }

  fillBytes(out: Uint8Array): Uint8Array {
    let i = 0;
    while (i + 4 <= out.length) {
      const x = this.nextU32();
      out[i] = x & 0xff;
      out[i + 1] = (x >>> 8) & 0xff;
      out[i + 2] = (x >>> 16) & 0xff;
      out[i + 3] = x >>> 24;
      i += 4;
    }
    if (i < out.length) {
      let x = this.nextU32();
      while (i < out.length) { out[i++] = x & 0xff; x >>>= 8; }
    }
    return out;
  }

  /** In-place Fisher-Yates shuffle. */
  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      const tmp = items[i];
      items[i] = items[j];
      items[j] = tmp;
    }
    return items;
  }
}
