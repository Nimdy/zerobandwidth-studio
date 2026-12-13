/** Closed reservation, not a claim that CUDA allocations have a kernel VRAM cap.
 * Actual runtime/device identities live in the qualified environment and receipt. */
export const FORENSIC_GPU_PROFILE = Object.freeze({
  schema: "forensic-gpu-profile/v1", id: "spatial-cuda/v1",
  addressSpaceBytes: 1099511627776, maxTasks: 64,
  deviceMemoryBudgetBytes: 8589934592,
} as const);
/** learned-geometry (#18, DA3-BASE): its own named profile under the owner-approved 12 GiB device cap
 * (learned_geometry_policy.GPU_PROFILE). No other analyzer's profile or tuple changes. */
export const DA3_GPU_PROFILE = Object.freeze({
  schema: "forensic-gpu-profile/v1", id: "da3-base-cuda/v1",
  addressSpaceBytes: 1099511627776, maxTasks: 64,
  deviceMemoryBudgetBytes: 12884901888,
} as const);
export type ForensicGpuProfile = typeof FORENSIC_GPU_PROFILE | typeof DA3_GPU_PROFILE;
/** gaussian-reconstruction (#18) shares the profile but not the resource tuple; its own tuple and named guardian
 * requirement live in reconstruction-parameters.ts and model-residency.ts. learned-geometry has its own profile. */
export const FORENSIC_GPU_ANALYZERS = ["gaussian-train", "spatial-render", "spatial-runtime-probe", "gaussian-reconstruction", "learned-geometry"] as const;
export function isForensicGpuAnalyzer(id: string): boolean { return (FORENSIC_GPU_ANALYZERS as readonly string[]).includes(id); }
/** The one profile an analyzer may freeze. */
export function forensicGpuProfileFor(id: string): ForensicGpuProfile { return id === "learned-geometry" ? DA3_GPU_PROFILE : FORENSIC_GPU_PROFILE; }
