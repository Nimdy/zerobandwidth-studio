/**
 * Deterministic PRNG for Signal Lab. Every musical choice flows from one
 * mulberry32 stream seeded by the track seed — same seed, same song, always.
 * DSP noise voices use their own per-event streams (seeded from event
 * coordinates) so regenerating one lane never shifts another lane's texture.
 */

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(rng: Rng, arr: readonly T[]): T =>
  arr[Math.floor(rng() * arr.length) % arr.length];

export const chance = (rng: Rng, p: number): boolean => rng() < p;

export const rangeInt = (rng: Rng, min: number, max: number): number =>
  min + Math.floor(rng() * (max - min + 1));

/** Stable sub-seed from coordinates (lane/section/step) — order-independent. */
export function hashSeed(...parts: number[]): number {
  let h = 2166136261 >>> 0;
  for (const p of parts) {
    h ^= p >>> 0;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
