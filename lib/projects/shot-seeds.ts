import type { Shot } from "./types";

/*
 * A SHOT'S STILL AND ITS CLIP HAVE THEIR OWN SEEDS (owner, 2026-12-01: "still and motion variations have independently
 * bound execution inputs and seeds"). `seed` is the still's; `motionSeed` is the clip's. Until then one `seed` drove
 * both, so Motion's "New variation" also changed the seed the next still was drawn from, and a new still variation
 * changed the seed the next clip was animated with.
 *
 * A Shot recorded before carries no `motionSeed`: its clip seed is its `seed`, so every earlier clip reproduces exactly
 * as it did. The first change to the still's seed pins the clip's at the value it had (`withPinnedMotionSeed`), so from
 * then on neither variation reaches the other.
 */

/** The seed this Shot's next clip is animated with: its own motion seed, else (every Shot recorded before) its `seed`. */
export function motionSeedOf(shot: Pick<Shot, "seed" | "motionSeed">): number {
  return typeof shot.motionSeed === "number" ? shot.motionSeed : shot.seed;
}

/**
 * The patch as it must land: a change to the still's `seed` on a Shot whose clip still reads that seed first pins the
 * clip's seed at its present value. A patch that sets `motionSeed` itself (including null, "follow the still again",
 * which only a restore of the whole recorded draft writes) says what it means and is left alone.
 */
export function withPinnedMotionSeed<P extends Partial<Pick<Shot, "seed" | "motionSeed">>>(shot: Pick<Shot, "seed" | "motionSeed">, patch: P): P {
  if (patch.seed === undefined || patch.seed === shot.seed || Object.hasOwn(patch, "motionSeed") || typeof shot.motionSeed === "number") return patch;
  return { ...patch, motionSeed: shot.seed };
}
