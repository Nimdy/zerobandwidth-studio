/**
 * H-CRYPTO-2 / H-ZK-1 instance randomness. Every random choice of the engine (family generation, moduli ties,
 * secrets, errors, samples, controls, power simulations) is drawn from a NAMED stream: the label below is hashed by
 * FNV-1a 64 into a splitmix64 state (the existing research PRNG, ../primality/modular.ts). The label of every stream an
 * instance uses is recorded with the instance, so any instance can be regenerated alone.
 *
 * Stream labels always start with the frozen seed (protocol.ts FROZEN_SEED = "H-CRYPTO-2/v1").
 * Not for security: research reproducibility only.
 */
import { SplitMix64 } from "../primality/modular.ts";

const TWO53 = 9007199254740992;

export class Stream {
  readonly label: string;
  private readonly g: SplitMix64;
  private spare: number | null = null;
  constructor(label: string) {
    this.label = label;
    this.g = new SplitMix64(label);
  }
  /** Uniform in [0, 1), 53 bits. */
  unit(): number {
    return Number(this.g.next64() >> BigInt(11)) / TWO53;
  }
  /** Uniform integer in [0, k), unbiased (rejection on 53-bit draws). */
  below(k: number): number {
    if (!Number.isSafeInteger(k) || k <= 0) throw new RangeError("below: k must be a positive safe integer");
    const limit = Math.floor(TWO53 / k) * k;
    for (;;) {
      const v = Number(this.g.next64() >> BigInt(11));
      if (v < limit) return v % k;
    }
  }
  /** Uniform integer in [lo, hi]. */
  int(lo: number, hi: number): number {
    return lo + this.below(hi - lo + 1);
  }
  /** Uniform nonzero integer in [−a, a]. */
  nonzero(a: number): number {
    const v = this.int(1, a);
    return this.below(2) ? -v : v;
  }
  /**
   * Standard normal N(0, 1), Box–Muller (both outputs used, in order). u1 is drawn in (0, 1] so log never sees 0.
   * Deterministic for a fixed Node/V8 version (Math.log/cos/sin); the manifest records the Node version.
   */
  normal(): number {
    if (this.spare !== null) {
      const s = this.spare;
      this.spare = null;
      return s;
    }
    const u1 = 1 - this.unit();
    const u2 = this.unit();
    const r = Math.sqrt(-2 * Math.log(u1));
    this.spare = r * Math.sin(2 * Math.PI * u2);
    return r * Math.cos(2 * Math.PI * u2);
  }
  /** Fisher–Yates shuffle in place (i from m−1 down to 1, j uniform in [0, i]). */
  shuffle<T>(a: T[]): T[] {
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.below(i + 1);
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
}

export function stream(...parts: (string | number)[]): Stream {
  return new Stream(parts.join("/"));
}
