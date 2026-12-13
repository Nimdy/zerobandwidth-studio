/**
 * H-CMP-3 v1's frozen constants and arm set, browser-safe (no Node import), so the Lab UI can show them. The statistic
 * that applies them is lib/riemann/benchmarks/h-cmp-3.ts (evaluateHCmp3), which re-exports everything here.
 */
export const H_CMP_3_KERNEL_ID = "native:zbr_samples/abi1";

export const H_CMP_3_RULE = Object.freeze({
  hypothesisId: "H-CMP-3",
  version: 1,
  family: "pcm-wav",
  split: "held_out",
  candidateArm: "research:adaptive.v1/pcm+zstd/v1@3",
  kernelArm: `research:adaptive.v1/pcm+zstd/v1@3+${H_CMP_3_KERNEL_ID}`,
  baselineArm: "zstd/v1@3",
  minFiles: 4,
  repetitions: 10,
  latencyAggregateMaxPercent: 50,
  bootstrapIterations: 2000,
  bootstrapSeed: "h-cmp-3/v1",
  confidence: 0.95,
});

/**
 * The arms an H-CMP-3 experiment may name, and the ones its pre-registration runs: raw/v1, zstd/v1 at every level the
 * export path offers (1, 3, 9), the adaptive-pcm/v1 arm with the TypeScript reference, and the same arm with the
 * native kernel. FLAC is an external baseline measured outside the worker and is never an arm.
 */
export const H_CMP_3_ARMS: readonly string[] = [
  "raw/v1", "zstd/v1@1", "zstd/v1@3", "zstd/v1@9",
  H_CMP_3_RULE.candidateArm,
  H_CMP_3_RULE.kernelArm,
];
