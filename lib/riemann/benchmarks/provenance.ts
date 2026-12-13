/**
 * P03-T06 — provider identity and host facts carried by EVERY trial record.
 *
 * Everything here is observed from the running process (process.version / process.versions, node:os); nothing is a
 * theoretical or catalogue number. Contention is DECLARED by the caller (idle or contended) because only the job
 * owner knows what else holds the shared lane; idle and contended runs are separate runs, never pooled.
 */
import os from "node:os";
import process from "node:process";

import { RiemannContractError, toCount, type Count } from "../contracts.ts";
import { DEFAULT_ENCODER_NAME, DEFAULT_ENCODER_VERSION, ZRE_MAJOR, ZRE_MINOR } from "../container/index.ts";

export const BENCH_MODULE_VERSION = "riemann-bench/1.0.0" as const;

/**
 * What one trial's encodeNs/decodeNs cover. The runner's clock wraps the arm's whole encode call and whole decode call.
 */
export const TIMING_SCOPE =
  "codec-in-memory/v1: encodeNs = one arm encode call (source digest preflight, any research transform, Zstd, "
  + "complete container framing and envelope) from an in-memory buffer to the complete artifact buffer; decodeNs = one "
  + "arm decode call (every v1 verification incl. strict EOF, any inverse transform) back to a buffer; totalNs = "
  + "encodeNs + decodeNs measured as two sequential windows. Excludes disk/network I/O, encryption, the runner's "
  + "restoration SHA-256 check and its independent re-verification, which run outside both windows.";

export const CONTENTION_STATES = ["idle", "contended"] as const;
export type Contention = (typeof CONTENTION_STATES)[number];

export interface ProviderIdentity {
  benchModule: string;
  node: string;
  v8: string | null;
  zlib: string | null;
  zstdLibrary: string | null;
  containerEncoder: string;
  containerFormat: string;
  implementationCommit: string | null;
}

export interface HostFacts {
  cpuModel: string;
  logicalCores: number;
  totalMemoryBytes: Count;
  platform: string;
  arch: string;
  osRelease: string;
}

export function collectProviderIdentity(implementationCommit: string | null = null): ProviderIdentity {
  if (implementationCommit !== null && !/^[0-9a-f]{7,64}$/.test(implementationCommit)) {
    throw new RiemannContractError("SPEC_INVALID", "implementationCommit must be a lowercase hex Git object id.", { reason: "implementation_commit" });
  }
  const versions = process.versions as Record<string, string | undefined>;
  return {
    benchModule: BENCH_MODULE_VERSION,
    node: process.version,
    v8: versions.v8 ?? null,
    zlib: versions.zlib ?? null,
    zstdLibrary: versions.zstd ?? null,
    containerEncoder: `${DEFAULT_ENCODER_NAME}/${DEFAULT_ENCODER_VERSION}`,
    containerFormat: `ZRE ${ZRE_MAJOR}.${ZRE_MINOR}`,
    implementationCommit,
  };
}

export function collectHostFacts(): HostFacts {
  const cpus = os.cpus();
  return {
    cpuModel: (cpus[0]?.model ?? "unknown").trim().slice(0, 200) || "unknown",
    logicalCores: cpus.length,
    totalMemoryBytes: toCount(os.totalmem()),
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release().slice(0, 200),
  };
}
