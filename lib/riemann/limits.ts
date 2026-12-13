/**
 * Riemann Engine resource and format limits — the single policy source for admission, parsing and the UI.
 *
 * Format ceilings (FORMAT_*) restate docs/riemann/05-container-format-v1.md §2 exactly; a header can never raise
 * them. Job/profile budgets are PROPOSED CONFIGURATION DEFAULTS (02-architecture §6), not measured optima. A decoder
 * enforces the lesser of the format ceiling and the admitted job budget. None of these lower an existing guardian
 * floor or widen the Forensics CPU profile (8 GiB / 16 GiB / 4 threads / 1,800 s), and none claims RTX 5090 support.
 */

export const KiB = 1024;
export const MiB = 1024 * KiB;
export const GiB = 1024 * MiB;

// -- v1 wire format (normative) -------------------------------------------------------------------------------
export const FORMAT_HEADER_BYTES = 128;
export const FORMAT_CHUNK_HEADER_BYTES = 96;
export const FORMAT_TERMINAL_BYTES = 160;
export const FORMAT_MANIFEST_MAX_BYTES = 1_048_576;
export const FORMAT_CHUNK_TARGET_MAX = 16_777_216;
export const FORMAT_CHUNK_TARGET_DEFAULT = 4_194_304;
export const FORMAT_DECODED_CHUNK_MAX = 16_777_216;
/** Preliminary parser ceiling; v1 codec rules then require stored <= raw, so effectively 16 MiB. */
export const FORMAT_STORED_CHUNK_PARSER_MAX = 33_554_432;
export const FORMAT_ZSTD_WINDOW_MAX = 16_777_216;
export const FORMAT_CHUNK_COUNT_MAX = 1_048_576;
// BigInt() calls, not bigint literals: the repository tsconfig targets ES2017.
const B0 = BigInt(0);
const B1 = BigInt(1);
export const FORMAT_ORIGINAL_BYTES_MAX = BigInt("1099511627776"); // 1 TiB

/** Maximum inner .zre length for N original bytes, manifest M and K chunks: 288 + M + 96*K + N (05 §2). */
export function maxInnerBytes(manifestBytes: number, chunkCount: bigint, originalBytes: bigint): bigint {
  return BigInt(288) + BigInt(manifestBytes) + BigInt(96) * chunkCount + originalBytes;
}

/** K for N bytes at chunk target C: 0 for N=0, otherwise ceil(N/C). */
export function expectedChunkCount(originalBytes: bigint, chunkTarget: number): bigint {
  if (chunkTarget < 1 || chunkTarget > FORMAT_CHUNK_TARGET_MAX) throw new RangeError("chunk target out of range");
  if (originalBytes === B0) return B0;
  const c = BigInt(chunkTarget);
  return originalBytes / c + (originalBytes % c === B0 ? B0 : B1);
}

// -- API / transport ------------------------------------------------------------------------------------------
export const API_JSON_BODY_MAX = 64 * KiB;
export const API_DATASET_MANIFEST_MAX = 1 * MiB;
export const API_DATASET_ENTRIES_MAX = 1024;
export const API_PAGE_DEFAULT = 25;
export const API_PAGE_MAX = 100;
export const API_EVENT_PAGE_MAX = 200;
export const API_EVENT_PAGE_BYTES_MAX = 256 * KiB;
export const API_RECIPIENTS_MAX = 32;
export const AGE_HEADER_MAX = 64 * KiB;

// -- Admission profiles (proposed defaults) -------------------------------------------------------------------
export interface RiemannBudgetProfile {
  profileId: string;
  label: string;
  maxExpandedBytes: bigint;
  maxRssBytes: bigint;
  maxScratchBytes: bigint;
  maxElapsedSeconds: number;
  threads: number;
  /** Concurrent heavy Riemann jobs inside the existing shared lane. Always 1 here. */
  concurrency: 1;
  /**
   * Which admission surfaces may name this profile. "run" is POST /api/riemann/runs (pack/verify/restore) and the
   * upload that feeds it; "experiment" and "research" are the frozen benchmark and research lanes.
   */
  lanes: readonly RiemannProfileLane[];
  /** Whether a run under this profile may carry or open an age envelope. */
  envelope: boolean;
}

export type RiemannProfileLane = "run" | "experiment" | "research";

export const BASELINE_PROFILE: RiemannBudgetProfile = {
  profileId: "baseline-cpu/v1",
  label: "Baseline CPU codec",
  maxExpandedBytes: BigInt(4) * BigInt(GiB),
  maxRssBytes: BigInt(512) * BigInt(MiB),
  // source snapshot + inner container + restore quarantine for a 4 GiB raw-fallback worst case, plus framing slack.
  maxScratchBytes: BigInt(13) * BigInt(GiB),
  maxElapsedSeconds: 1800,
  threads: 4,
  concurrency: 1,
  lanes: ["run", "experiment", "research"],
  envelope: true,
};

/**
 * MODEL-CACHE EXPERIMENT PROFILE (P11-T04, 2026-12-01). Model weights are larger than the 4 GiB baseline, so a
 * disposable model-cache experiment names this profile explicitly instead of bypassing admission. Everything that
 * bounds memory is UNCHANGED from the baseline: the provider streams 4 MiB chunks (pack, verify and restore all stream),
 * so the same 512 MiB RSS cap and 4 threads hold; only the expanded-byte bound, the scratch for one inner container or
 * one restored file (a 48 GiB original packs to at most 288 B + 1 MiB + 96 B x 12,288 chunks over its own size) and
 * the wall time grow. It is a plain codec-run profile: never an experiment or research lane, never an encrypted export
 * (the age provider's timeout and ciphertext bounds are the baseline's), and it never releases the planner.
 */
export const MODEL_CACHE_PROFILE: RiemannBudgetProfile = {
  profileId: "model-cache-cpu/v1",
  label: "Model-cache experiment (streaming CPU codec)",
  maxExpandedBytes: BigInt(48) * BigInt(GiB),
  maxRssBytes: BigInt(512) * BigInt(MiB),
  maxScratchBytes: BigInt(49) * BigInt(GiB),
  maxElapsedSeconds: 7200,
  threads: 4,
  concurrency: 1,
  lanes: ["run"],
  envelope: false,
};

export const BUDGET_PROFILES: readonly RiemannBudgetProfile[] = [BASELINE_PROFILE, MODEL_CACHE_PROFILE];

/** The profile with this id that the named admission surface may use; null when none (an unknown id or wrong lane). */
export function budgetProfile(profileId: string, lane: RiemannProfileLane): RiemannBudgetProfile | null {
  const profile = BUDGET_PROFILES.find((p) => p.profileId === profileId) ?? null;
  return profile && profile.lanes.includes(lane) ? profile : null;
}

/** Largest original (input) byte length any run-lane profile admits: the upload bound for that profile. */
export function runProfileUploadBytes(profile: RiemannBudgetProfile, purpose: "input" | "archive"): bigint {
  return purpose === "input"
    ? profile.maxExpandedBytes
    : maxInnerBytes(FORMAT_MANIFEST_MAX_BYTES, BigInt(FORMAT_CHUNK_COUNT_MAX), profile.maxExpandedBytes);
}

/**
 * Lean export-check profiles (P00-T04, docs/riemann/00 §10). NOT in BUDGET_PROFILES: an experiment or a byte job can
 * never ask for one; only the lean-export-check computation selects them, by its frozen target. The export profile is
 * sized from the publisher's reported figures (Lean's kernel under 8 GB, compact lean4lean about 7 GB; MIT condensed
 * page), not from a Spark measurement, and the residency preflight still demands this RSS plus its protected reserve
 * of available host memory before anything starts.
 */
export const PROOF_FIXTURE_PROFILE: RiemannBudgetProfile = {
  profileId: "proof-fixture-cpu/v1",
  label: "Lean export check: self-made fixture",
  maxExpandedBytes: BigInt(64) * BigInt(MiB),
  maxRssBytes: BigInt(2) * BigInt(GiB),
  maxScratchBytes: BigInt(GiB),
  maxElapsedSeconds: 600,
  threads: 2,
  concurrency: 1,
  // Selected only by the lean-export-check computation (proofProfile), never through budgetProfile: no admission
  // surface may name it, and it carries no envelope.
  lanes: [],
  envelope: false,
};

export const PROOF_EXPORT_PROFILE: RiemannBudgetProfile = {
  profileId: "proof-export-cpu/v1",
  label: "Lean export check: one checker on a published export",
  // The decompressed compact solution export is 5,172,274,528 bytes.
  maxExpandedBytes: BigInt(6) * BigInt(GiB),
  maxRssBytes: BigInt(20) * BigInt(GiB),
  maxScratchBytes: BigInt(8) * BigInt(GiB),
  maxElapsedSeconds: 14400,
  threads: 4,
  concurrency: 1,
  // Selected only by the lean-export-check computation (proofProfile), never through budgetProfile: no admission
  // surface may name it, and it carries no envelope.
  lanes: [],
  envelope: false,
};

export const PROOF_PROFILES: readonly RiemannBudgetProfile[] = [PROOF_FIXTURE_PROFILE, PROOF_EXPORT_PROFILE];

export function proofProfile(profileId: string): RiemannBudgetProfile | null {
  return PROOF_PROFILES.find((p) => p.profileId === profileId) ?? null;
}
