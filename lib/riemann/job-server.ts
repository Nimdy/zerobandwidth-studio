import "server-only";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { createRiemannTaskJob, getJob, requestStopJob, updateJob } from "@/lib/projects/gpu-job-store";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { readBuildIdentityFiles } from "@/lib/system/build-identity";
import { LOCAL_REPLAY_BLOCKERS } from "./sources/registry";
import {
  OPERATIONS,
  PRODUCTION_CODEC_IDS,
  RIEMANN_RECEIPT_SCHEMA,
  RIEMANN_RUN_SPEC_SCHEMA,
  RiemannContractError,
  TERMINAL_RUN_STATES,
  ZSTD_LEVELS,
  emptyMeasurements,
  isCount,
  isProductionCodecId,
  isSha256,
  isUuid,
  notRunEvidence,
  toCount,
  type CodecSpec,
  type FrozenRunSpec,
  type Operation,
  type RiemannError,
  type RiemannErrorCode,
  type ToolPin,
} from "./contracts";
import {
  AGE_HEADER_MAX,
  API_RECIPIENTS_MAX,
  BASELINE_PROFILE,
  BUDGET_PROFILES,
  FORMAT_CHUNK_COUNT_MAX,
  FORMAT_CHUNK_TARGET_DEFAULT,
  FORMAT_CHUNK_TARGET_MAX,
  FORMAT_MANIFEST_MAX_BYTES,
  budgetProfile,
  expectedChunkCount,
  maxInnerBytes,
  runProfileUploadBytes,
  type RiemannBudgetProfile,
} from "./limits";
import { assertOnlyFields } from "./http-server";
import {
  activeRunForSpec,
  appendEvent,
  canonicalSha256,
  claimUploadWriter,
  completeUpload,
  createUploadRecord,
  ensureSpec,
  expiredUploadIds,
  failUpload,
  findAdmission,
  getArtifact,
  getRun,
  getSpec,
  getUpload,
  getUploadLabel,
  insertAdmittedRun,
  insertUploadLabel,
  insertArtifact,
  insertReceipt,
  markUploadExpired,
  riemannWrite,
  runView,
  touchUploadWriter,
  updateAttempt,
  updateRun,
  type ProfileSpecBinding,
  type RiemannRunSpec,
  type RiemannRunView,
  type RunRecord,
  type UploadPurpose,
  type UploadRecord,
} from "./store-server";
import {
  hashVerifiedFile,
  initializeRiemannStorage,
  isDiskFull,
  publishContentAddressed,
  resolveLocator,
  scratchAvailableBytes,
  uploadStagingPath,
} from "./storage-server";
import { ARITH_PROVIDER_SCRIPT, BENCH_PROVIDER_SCRIPT, PROVIDER_SCRIPT, SPECTRAL_PROVIDER_SCRIPT, ZETA_PROVIDER_SCRIPT, providerScriptSha256 } from "./process-server";
import { computationsCapability, experimentLanes, fixtureCapability } from "./experiment-lanes";
import { atlasCapabilities } from "./atlas-server";
import { inspectZre, zstdAvailable } from "./container/index";
import { AGE_PQ_PROFILE_ID, AGE_PROFILE_ID, ageCapabilities, ageToolPin } from "./crypto/age-provider-server";
import { getIdentityRecord, identityKind, issueIdentityHandle, listIdentityRecords, revokeIdentityHandle } from "./crypto/identities-server";
import { ENVELOPE_PROFILE_IDS, PROFILE_RECIPIENT_KIND, isEnvelopeProfileId, normalizeRecipientSet, type EnvelopeProfileId } from "./crypto/recipients";
import { activeRecipientsFor } from "./recipients-server";
import { RUN_AUTHORIZATION_TTL_MS, holdRunAuthorization } from "./run-authorization-server";
import { verifyForensicReference } from "./integrations/forensics-server";
import { ADAPTIVE_PCM_PROFILE, ADAPTIVE_PCM_PROFILE_ID, PROFILE_MAGIC, PROFILE_PREFIX_BYTES, hasProfilePrefix, inspectAdaptivePcmProfile, profileFileBound, profileStreamBound } from "./profiles/adaptive-pcm";
import { isSupported, supportedFormats, unsupportedFormat } from "./compat";
import { artifactEligibility, currentAdmission, getProfileArtifact, verifyProfileEvidence } from "./profiles-server";

const exec = promisify(execFile);

/**
 * RIEMANN ADMISSION (P02/P06). Validates a client request subset, resolves the immutable input through its record,
 * freezes the server-resolved specification (providers and implementation identity are never client-supplied),
 * and admits it idempotently in ONE transaction with its shared-worker job (`createRiemannTaskJob`'s savepoint).
 * An early refusal throws a typed RiemannContractError and creates nothing: no run, job or attempt ID is invented.
 */

export const RUNS_ADMISSION_SCOPE = "POST /api/riemann/runs";
/** The envelope's reason when the pinned provider cannot be verified and reports none of its own. */
export const AGE_UNAVAILABLE_REASON = "age is not installed on this host";
/** What a missing authorization tells the operator (a restart, or a process that never held it). */
export const AUTHORIZE_AGAIN = "Authorize again by submitting a new request.";
/** A benchmark is admitted only as a run of a frozen experiment revision, never as a free-standing run request. */
export const BENCHMARK_VIA_EXPERIMENT_REASON = "A benchmark is admitted as a run of a frozen experiment revision: POST /api/riemann/experiments/[id]/runs.";
/**
 * The proof-check OPERATION is source replay (rebuilding a proof from its Lean source), which is not qualified here.
 * Checking a published Lean export is a different, available lane; the reason names it so nobody reads this as "no
 * Lean check is possible".
 */
export const PROOF_CHECK_UNAVAILABLE_REASON = "Local Lean proof replay (the proof-check operation: rebuilding a proof from its source) is not qualified on this host. To check a published Lean export, use the lean-export-check computation: POST /api/riemann/computations {kind: \"lean-export-check\", target, checker} (Evidence → Theorem catalog → Run a check).";

export interface RiemannHostDependencies {
  hostProfileId(): string;
  wakeWorker(): void | Promise<void>;
}

export function hostDeps(overrides: Partial<RiemannHostDependencies>): RiemannHostDependencies {
  return {
    hostProfileId: () => currentRuntimePolicy().id,
    wakeWorker: async () => { (await import("@/lib/projects/render-job-server")).ensureGpuJobWorker(); },
    ...overrides,
  };
}

export function riemannEnabled(): boolean {
  return process.env.ZB_RIEMANN_ENABLED !== "0";
}

export function hostRefusal(profileId: string): string | null {
  if (profileId !== "dgx-spark") return `Riemann Lab tasks run only on the DGX Spark; this host's profile is ${profileId}.`;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Implementation identity (server-resolved, cached per process)

const SOURCE_MANIFEST_FILES = [
  "lib/riemann/contracts.ts", "lib/riemann/limits.ts", "lib/riemann/jcs.ts",
  "lib/riemann/container/index.ts", "lib/riemann/container/format.ts", "lib/riemann/container/encoder.ts",
  "lib/riemann/container/decoder.ts", "lib/riemann/container/zstd-frame.ts", PROVIDER_SCRIPT,
  BENCH_PROVIDER_SCRIPT,
  "lib/riemann/benchmarks/arms.ts", "lib/riemann/benchmarks/artifacts.ts", "lib/riemann/benchmarks/provenance.ts",
  "lib/riemann/benchmarks/report.ts", "lib/riemann/benchmarks/runner.ts", "lib/riemann/benchmarks/stats.ts",
  "lib/riemann/benchmarks/transforms.ts", "lib/riemann/benchmarks/trial.ts",
  "lib/riemann/datasets/generators.ts", "lib/riemann/datasets/manifest.ts", "lib/riemann/datasets/prng.ts", "lib/riemann/datasets/splits.ts",
  "lib/riemann/crypto/age-provider-server.ts", "lib/riemann/crypto/envelope-server.ts", "lib/riemann/crypto/identities-server.ts",
  "lib/riemann/crypto/recipients.ts",
  // P12: the Forensics export wrapper (resolve, snapshot, restore verification gate).
  "lib/riemann/integrations/forensics-server.ts",
  // P08/P09 governed lanes: the three research providers and the frozen hypotheses/protocols they run.
  ARITH_PROVIDER_SCRIPT, SPECTRAL_PROVIDER_SCRIPT, ZETA_PROVIDER_SCRIPT,
  "lib/riemann/research/hypotheses.ts", "lib/riemann/research/arith/protocol.ts", "lib/riemann/research/primality/protocol.ts",
  "lib/riemann/research/spectral/protocol.ts",
  // P16-T05: the bench provider loads the native sample kernel through this loader when an experiment names a kernel
  // arm (the kernel file itself is pinned by its SHA-256 in that run's spec).
  "lib/riemann/native-samples-server.ts",
];

/**
 * Directories whose every .ts module is part of a run's implementation identity, walked in sorted order. A hand list
 * drifted twice (P07/P13 added 12 benchmark and adapter modules the identity did not cover), so code that a provider
 * may execute is covered by directory rather than by name.
 */
const SOURCE_MANIFEST_DIRS = ["lib/riemann/benchmarks", "lib/riemann/datasets", "lib/riemann/adapters", "lib/riemann/research"];

async function manifestDirectoryFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(rel: string): Promise<void> {
    let entries: import("node:fs").Dirent[];
    try { entries = await fs.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) await walk(child);
      else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(child);
    }
  }
  for (const dir of SOURCE_MANIFEST_DIRS) await walk(dir);
  return out;
}

/** Provider pins that belong to research runs only; a pack/verify/restore or dataset-arms spec never lists them. */
export const RESEARCH_PROVIDER_PIN_IDS: readonly string[] = ["arith-provider/v1", "spectral-provider/v1", "zeta-provider/v1", "lean-provider/v1"];

interface ImplementationIdentity {
  readonly commit: string;
  readonly treeSha: string;
  readonly sourceManifestSha256: string;
  readonly providers: ToolPin[];
}
let cachedIdentity: Promise<ImplementationIdentity> | null = null;

async function fileSha256(file: string): Promise<string> {
  return createHash("sha256").update(await fs.readFile(file)).digest("hex");
}

async function computeIdentity(): Promise<ImplementationIdentity> {
  const root = process.cwd();
  let commit: string | null = null;
  let treeSha: string | null = null;
  try {
    const head = (await exec("git", ["rev-parse", "HEAD", "HEAD^{tree}"], { cwd: root, timeout: 5000, maxBuffer: 4096 })).stdout.trim().split("\n");
    if (/^[0-9a-f]{40,64}$/.test(head[0] ?? "")) commit = head[0];
    if (/^[0-9a-f]{40,64}$/.test(head[1] ?? "")) treeSha = head[1];
  } catch { /* a deployed Spark tree is not a git checkout */ }
  if (!commit) {
    try { commit = (await readBuildIdentityFiles()).servedRevision; } catch { commit = null; }
  }
  const files: { path: string; sha256: string }[] = [];
  const manifestFiles = [...new Set([...SOURCE_MANIFEST_FILES, ...(await manifestDirectoryFiles(root))])];
  for (const rel of manifestFiles) {
    try { files.push({ path: rel, sha256: await fileSha256(path.join(root, rel)) }); }
    catch { files.push({ path: rel, sha256: "0".repeat(64) }); }
  }
  const sourceManifestSha256 = canonicalSha256({ schema: "riemann-source-manifest/v1", files });
  const nodeSha256 = await fileSha256(process.execPath).catch(() => "0".repeat(64));
  const environmentSha256 = canonicalSha256({ node: process.version, nodeSha256, platform: process.platform, arch: process.arch });
  const revision = commit ?? "unrecorded";
  const providers: ToolPin[] = [
    { providerId: "zre-provider/v1", version: "1.0.0", sourceRevision: revision, executableSha256: await providerScriptSha256().catch(() => "0".repeat(64)), environmentSha256 },
    { providerId: "bench-provider/v1", version: "1.0.0", sourceRevision: revision, executableSha256: await providerScriptSha256("bench").catch(() => "0".repeat(64)), environmentSha256 },
    { providerId: "arith-provider/v1", version: "1.0.0", sourceRevision: revision, executableSha256: await providerScriptSha256("arith").catch(() => "0".repeat(64)), environmentSha256 },
    { providerId: "spectral-provider/v1", version: "1.0.0", sourceRevision: revision, executableSha256: await providerScriptSha256("spectral").catch(() => "0".repeat(64)), environmentSha256 },
    { providerId: "zeta-provider/v1", version: "1.0.0", sourceRevision: revision, executableSha256: await providerScriptSha256("zeta").catch(() => "0".repeat(64)), environmentSha256 },
    { providerId: "lean-provider/v1", version: "1.0.0", sourceRevision: revision, executableSha256: await providerScriptSha256("lean").catch(() => "0".repeat(64)), environmentSha256 },
    { providerId: "node-zlib-zstd", version: String((process.versions as Record<string, string | undefined>).zstd ?? "absent"), sourceRevision: process.version, executableSha256: nodeSha256, environmentSha256 },
  ];
  return { commit: revision, treeSha: treeSha ?? "unrecorded", sourceManifestSha256, providers };
}

export function implementationIdentity(): Promise<ImplementationIdentity> {
  cachedIdentity ??= computeIdentity().catch((error) => { cachedIdentity = null; throw error; });
  return cachedIdentity;
}

// ---------------------------------------------------------------------------------------------------------------
// Capabilities

export const MAX_INPUT_UPLOAD_BYTES = BASELINE_PROFILE.maxExpandedBytes;
/** Largest valid inner container for the baseline expanded bound: 288 + 1 MiB + 96*K_max + 4 GiB (05 §2). */
export const MAX_ARCHIVE_UPLOAD_BYTES = maxInnerBytes(FORMAT_MANIFEST_MAX_BYTES, BigInt(FORMAT_CHUNK_COUNT_MAX), BASELINE_PROFILE.maxExpandedBytes);

/** The age envelope as the capabilities route reports it: the pinned provider's own verification, never a guess. */
async function envelopeCapability(enabled: boolean, disabledReason: string | null): Promise<Record<string, unknown>> {
  let age: Awaited<ReturnType<typeof ageCapabilities>> | null = null;
  try { age = await ageCapabilities(); } catch { age = null; }
  const available = enabled && age?.available === true;
  const reason = available ? null : !enabled ? disabledReason : age?.reason?.message ?? AGE_UNAVAILABLE_REASON;
  const code = available || !enabled ? null : age?.reason?.code ?? "PROVIDER_UNAVAILABLE";
  // The hybrid post-quantum profile: offered only when the classical envelope is AND the verified age reports
  // ≥ v1.3.2 AND `age-keygen -pq` works on this host (age-provider-server probePostQuantum).
  const pq = age?.postQuantum ?? null;
  const pqAvailable = available && pq?.available === true;
  return {
    profileId: AGE_PROFILE_ID,
    available,
    reason,
    code,
    providerId: age?.providerId ?? null,
    version: age?.version ?? null,
    executableSha256: age?.executableSha256 ?? null,
    maxRecipients: age?.maxRecipients ?? null,
    // Additive (2026-12-02): every encrypted-export profile and whether it can be used NOW on this host.
    profiles: [
      { profileId: AGE_PROFILE_ID, available, reason, code },
      {
        profileId: AGE_PQ_PROFILE_ID,
        available: pqAvailable,
        reason: pqAvailable ? null : !available ? reason : pq?.reason?.message ?? "The pinned age's hybrid post-quantum mode is not available on this host.",
        code: pqAvailable || !enabled ? null : !available ? code : pq?.reason?.code ?? "PROVIDER_UNAVAILABLE",
        versionReported: pq?.versionReported ?? null,
      },
    ],
    selfRecoverable: true,
  };
}

/** Nonsecret identity facts only (count, whether one exists to recover with); never a path or key. */
async function identitySummary(): Promise<{ count: number; hasRecoveryIdentity: boolean }> {
  try {
    const records = await listIdentityRecords();
    return { count: records.length, hasRecoveryIdentity: records.length > 0 };
  } catch {
    return { count: 0, hasRecoveryIdentity: false };
  }
}

export async function riemannCapabilities(overrides: Partial<RiemannHostDependencies> = {}): Promise<Record<string, unknown>> {
  const deps = hostDeps(overrides);
  const profileId = deps.hostProfileId();
  const hostReason = hostRefusal(profileId);
  const qualified = hostReason === null;
  const enabled = riemannEnabled() && qualified;
  const reason = !riemannEnabled() ? "ZB_RIEMANN_ENABLED=0 turns the Riemann Lab off on this host." : hostReason;
  const zstd = zstdAvailable();
  const zstdVersion = (process.versions as Record<string, string | undefined>).zstd ?? null;
  const op = (operation: Operation, available: boolean, why: string | null) => ({ operation, available: enabled && available, reason: enabled ? (available ? null : why) : reason });
  let identity: ImplementationIdentity | null = null;
  try { identity = await implementationIdentity(); } catch { identity = null; }
  return {
    enabled, reason,
    host: { id: profileId, label: profileId === "dgx-spark" ? "DGX Spark" : profileId, qualified, reason: hostReason },
    operations: [
      op("pack", true, null),
      op("verify", true, null),
      op("restore", true, null),
      op("benchmark", zstd, "This Node runtime has no zlib Zstd support, which every benchmark arm needs."),
      op("proof-check", false, PROOF_CHECK_UNAVAILABLE_REASON),
    ],
    codecs: [
      { codecId: "raw/v1", levels: null, available: enabled, reason: enabled ? null : reason },
      { codecId: "zstd/v1", levels: [...ZSTD_LEVELS], available: enabled && zstd, reason: !enabled ? reason : zstd ? null : "This Node runtime has no zlib Zstd support." },
    ],
    envelope: await envelopeCapability(enabled, reason),
    identities: await identitySummary(),
    limits: {
      maxUploadBytes: toCount(MAX_INPUT_UPLOAD_BYTES),
      maxArchiveUploadBytes: toCount(MAX_ARCHIVE_UPLOAD_BYTES),
      maxExpandedBytes: toCount(BASELINE_PROFILE.maxExpandedBytes),
      defaultChunkRawBytes: toCount(FORMAT_CHUNK_TARGET_DEFAULT),
    },
    // Every profile, each with the surfaces that may name it. A non-baseline profile is used only when a request names
    // it (an upload's and a run's `profileId`); `limits` above stays the baseline the Lab offers by default.
    budgets: BUDGET_PROFILES.map((p) => ({
      profileId: p.profileId, label: p.label,
      maxExpandedBytes: toCount(p.maxExpandedBytes), maxRssBytes: toCount(p.maxRssBytes),
      maxScratchBytes: toCount(p.maxScratchBytes), maxElapsedSeconds: p.maxElapsedSeconds,
      threads: p.threads, concurrency: p.concurrency,
      lanes: [...p.lanes], envelope: p.envelope,
      maxUploadBytes: p.lanes.includes("run") ? toCount(runProfileUploadBytes(p, "input")) : null,
      plannerPolicy: "Never releases the planner or touches ComfyUI; admits only when host memory and scratch already cover the budget plus reserves.",
    })),
    providers: identity?.providers.map((p) => ({ providerId: p.providerId, version: p.version, executableSha256: p.executableSha256 })) ?? [],
    zstdVersion,
    proofReplay: { available: false, blockers: [...LOCAL_REPLAY_BLOCKERS] },
    fixtures: fixtureCapability(enabled),
    experiments: { lanes: experimentLanes(enabled, reason, zstd ? null : "This Node runtime has no zlib Zstd support.") },
    computations: { ...computationsCapability(enabled, reason), ...atlasCapabilities(enabled, reason) },
    /** What this installation reads (P15-T04); anything else is refused FORMAT_UNSUPPORTED naming these lists. */
    formats: supportedFormats(),
    lane: {
      jobClass: "gpu",
      executionClass: "cpu",
      consequence: "A Riemann task waits in the shared heavy lane with renders and training, and while one is queued or running the Director's planner is not started.",
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Run admission

export interface RunRequestSubset {
  readonly operation: Operation;
  readonly input: { readonly artifactId: string; readonly expectedSha256: string };
  readonly codec: CodecSpec | null;
  readonly profileId: string;
  /** An encrypted pack's explicit selection: recipient record IDs, unique, sorted. Null for every other request. */
  readonly envelope: { readonly profileId: EnvelopeProfileId; readonly recipientIds: readonly string[] } | null;
  /** Nonsecret registry ID of the identity that verifies (pack) or opens (restore of a .zre.age) the envelope. */
  readonly decryptionIdentityId: string | null;
  /** An explicit export profile (docs/riemann/11) and the admission it relies on; null for every v1 pack. Pack only. */
  readonly profile: { readonly profileId: typeof ADAPTIVE_PCM_PROFILE_ID; readonly admissionId: string } | null;
}

function validateEnvelope(value: unknown): RunRequestSubset["envelope"] {
  const raw = assertOnlyFields(value, ["profileId", "recipientIds"], "envelope");
  if (!isEnvelopeProfileId(raw.profileId)) {
    throw new RiemannContractError("SPEC_INVALID", `envelope.profileId must be one of ${ENVELOPE_PROFILE_IDS.map((id) => `"${id}"`).join(", ")}, the encrypted-export profiles.`, { reason: "envelope_profile_unsupported" });
  }
  const profileId = raw.profileId;
  const ids = raw.recipientIds;
  if (!Array.isArray(ids) || ids.length === 0) throw new RiemannContractError("RECIPIENT_INVALID", "Select at least one recipient, including the recovery identity's own recipient.", { reason: "no_recipients" });
  if (ids.length > API_RECIPIENTS_MAX) throw new RiemannContractError("RECIPIENT_INVALID", `At most ${API_RECIPIENTS_MAX} recipients are allowed.`, { reason: "too_many_recipients" });
  const seen = new Set<string>();
  ids.forEach((id, index) => {
    if (!isUuid(id)) throw new RiemannContractError("INVALID_ID", "envelope.recipientIds must be canonical UUID v4 recipient IDs.", { index });
    if (seen.has(id)) throw new RiemannContractError("RECIPIENT_INVALID", "The same recipient is selected twice.", { reason: "duplicate_recipient", index });
    seen.add(id);
  });
  return { profileId, recipientIds: [...seen].sort() };
}

/** Validate the parsed request body (fields already restricted by `readRiemannJson`). */
export function validateRunRequest(body: Record<string, unknown>): RunRequestSubset {
  const operation = body.operation;
  if (typeof operation !== "string" || !(OPERATIONS as readonly string[]).includes(operation)) {
    throw new RiemannContractError("SPEC_INVALID", "operation must be pack, verify, restore, benchmark or proof-check.");
  }
  if (operation === "benchmark") throw new RiemannContractError("SPEC_INVALID", BENCHMARK_VIA_EXPERIMENT_REASON, { reason: "benchmark_via_experiment" });
  if (operation === "proof-check") throw new RiemannContractError("HOST_UNQUALIFIED", PROOF_CHECK_UNAVAILABLE_REASON, { reason: "proof_replay_unqualified" });
  let envelope: RunRequestSubset["envelope"] = null;
  if (body.envelope !== undefined && body.envelope !== null) {
    if (operation !== "pack") throw new RiemannContractError("SPEC_INVALID", `${operation} reads the envelope from its encrypted input; send no envelope.`, { reason: "envelope_not_pack" });
    envelope = validateEnvelope(body.envelope);
  }
  const identityRaw = body.decryptionIdentityId ?? null;
  if (identityRaw !== null && !isUuid(identityRaw)) throw new RiemannContractError("INVALID_ID", "decryptionIdentityId must be a canonical UUID v4 identity ID.");
  const decryptionIdentityId = identityRaw as string | null;
  if (operation === "pack" && envelope && decryptionIdentityId === null) {
    throw new RiemannContractError("SPEC_INVALID", "An encrypted export names its recovery identity (decryptionIdentityId); the envelope is decrypted and verified with it before publication.", { reason: "recovery_identity_required" });
  }
  if (operation === "pack" && !envelope && decryptionIdentityId !== null) {
    throw new RiemannContractError("SPEC_INVALID", "decryptionIdentityId belongs to an encrypted export or to restoring a .zre.age; this pack has no envelope.", { reason: "identity_without_envelope" });
  }
  if (operation === "verify" && decryptionIdentityId !== null) {
    throw new RiemannContractError("SPEC_INVALID", "verify takes no identity; restore an encrypted container to verify it.", { reason: "identity_not_used" });
  }
  const input = assertOnlyFields(body.input, ["artifactId", "expectedSha256"], "input");
  if (!isUuid(input.artifactId)) throw new RiemannContractError("INVALID_ID", "input.artifactId must be a canonical UUID v4.");
  if (!isSha256(input.expectedSha256)) throw new RiemannContractError("SPEC_INVALID", "input.expectedSha256 must be lowercase SHA-256 hex.");
  let codec: CodecSpec | null = null;
  if (operation === "pack") {
    const raw = assertOnlyFields(body.codec, ["codecId", "level", "chunkRawBytes"], "codec");
    if (!isProductionCodecId(raw.codecId)) throw new RiemannContractError("CODEC_UNSUPPORTED", `codec.codecId must be one of ${PRODUCTION_CODEC_IDS.join(", ")}.`);
    let level: CodecSpec["level"];
    if (raw.codecId === "raw/v1") {
      if (raw.level !== undefined && raw.level !== null) throw new RiemannContractError("SPEC_INVALID", "raw/v1 takes no level.");
      level = null;
    } else {
      const requested = raw.level === undefined || raw.level === null ? 3 : raw.level;
      if (!(ZSTD_LEVELS as readonly unknown[]).includes(requested)) throw new RiemannContractError("SPEC_INVALID", `codec.level must be one of ${ZSTD_LEVELS.join(", ")}.`);
      level = requested as CodecSpec["level"];
    }
    let chunk = BigInt(FORMAT_CHUNK_TARGET_DEFAULT);
    if (raw.chunkRawBytes !== undefined) {
      if (!isCount(raw.chunkRawBytes)) throw new RiemannContractError("SPEC_INVALID", "codec.chunkRawBytes must be a canonical decimal string.");
      chunk = BigInt(raw.chunkRawBytes);
      if (chunk < BigInt(1) || chunk > BigInt(FORMAT_CHUNK_TARGET_MAX)) throw new RiemannContractError("CHUNK_LIMIT", "codec.chunkRawBytes must be from 1 to 16 MiB.");
    }
    codec = { codecId: raw.codecId, level, chunkRawBytes: chunk.toString(10), transformId: "identity/v1" };
  } else if (body.codec !== undefined && body.codec !== null) {
    throw new RiemannContractError("SPEC_INVALID", `${operation} reads the codec from the container; send no codec.`);
  }
  // An export profile is an explicit, separate choice: it never maps to a codec id and never widens the v1 allowlist.
  let exportProfile: RunRequestSubset["profile"] = null;
  if (body.profile !== undefined && body.profile !== null) {
    if (operation !== "pack") throw new RiemannContractError("SPEC_INVALID", `${operation} reads the profile from its input's record; send no profile.`, { reason: "profile_not_pack" });
    const raw = assertOnlyFields(body.profile, ["profileId", "admissionId"], "profile");
    if (raw.profileId !== ADAPTIVE_PCM_PROFILE_ID) throw new RiemannContractError("CODEC_UNSUPPORTED", `profile.profileId must name an installed profile (${ADAPTIVE_PCM_PROFILE_ID}).`, { reason: "profile_unknown" });
    if (!isUuid(raw.admissionId)) throw new RiemannContractError("INVALID_ID", "profile.admissionId must be the canonical UUID v4 of the profile's current admission.");
    if (envelope) throw new RiemannContractError("SPEC_INVALID", "The adaptive-pcm/v1 profile is exported unencrypted in this release; send no envelope with it.", { reason: "profile_envelope_unsupported" });
    if (!codec || codec.codecId !== ADAPTIVE_PCM_PROFILE.codecId || codec.level !== ADAPTIVE_PCM_PROFILE.level) {
      throw new RiemannContractError("SPEC_INVALID", "The adaptive-pcm/v1 profile stores its stream with zstd/v1 level 3; send that codec.", { reason: "profile_codec" });
    }
    exportProfile = { profileId: ADAPTIVE_PCM_PROFILE_ID, admissionId: raw.admissionId };
  }
  let profileId = BASELINE_PROFILE.profileId;
  if (body.budget !== undefined && body.budget !== null) {
    const budget = assertOnlyFields(body.budget, ["profileId"], "budget");
    if (typeof budget.profileId !== "string" || !budgetProfile(budget.profileId, "run")) throw new RiemannContractError("SPEC_INVALID", "budget.profileId names no admitted profile.");
    profileId = budget.profileId;
  }
  if (envelope && !(budgetProfile(profileId, "run") as RiemannBudgetProfile).envelope) {
    throw new RiemannContractError("SPEC_INVALID", `${profileId} admits unencrypted pack, verify and restore only; an encrypted export uses ${BASELINE_PROFILE.profileId}.`, { reason: "profile_no_envelope" });
  }
  return { operation: operation as Operation, input: { artifactId: input.artifactId, expectedSha256: input.expectedSha256 }, codec, profileId, envelope, decryptionIdentityId, profile: exportProfile };
}

/**
 * A pack under an export profile (docs/riemann/11 §9): the named admission must be the profile's CURRENT one, its cited
 * evidence must still verify now, the codec must be the admission's (zstd/v1 level 3 at its chunk size), and the source
 * must be an in-profile PCM WAV within the admission's maxInputBytes. Refusals name their reason; nothing falls back to
 * another method.
 */
async function admitProfilePack(request: RunRequestSubset, artifact: NonNullable<ReturnType<typeof getArtifact>>): Promise<ProfileSpecBinding> {
  const wanted = request.profile!;
  const admission = currentAdmission(wanted.profileId);
  if (!admission) throw new RiemannContractError("SPEC_INVALID", "The adaptive-pcm/v1 profile is not admitted on this installation; the export stays raw / zstd.", { reason: "profile_not_admitted" });
  if (admission.decisionId !== wanted.admissionId) {
    throw new RiemannContractError("STALE_REVISION", "The profile's admission changed; read it again.", { reason: "profile_admission_changed", admissionId: admission.decisionId });
  }
  try { await verifyProfileEvidence(admission.evidenceRunId); }
  catch (error) {
    if (!(error instanceof RiemannContractError)) throw error;
    throw new RiemannContractError("SPEC_INVALID", "The admission's evidence no longer verifies; nothing is exported under the profile.", { reason: "profile_evidence_unverified", evidence: typeof error.details.reason === "string" ? error.details.reason : null });
  }
  const scope = admission.scope as { chunkRawBytes?: unknown; maxInputBytes?: unknown };
  if (request.codec!.chunkRawBytes !== scope.chunkRawBytes) {
    throw new RiemannContractError("SPEC_INVALID", `The admission covers chunkRawBytes ${String(scope.chunkRawBytes)} only.`, { reason: "profile_codec" });
  }
  const max = Number(scope.maxInputBytes);
  const eligibility = await artifactEligibility(artifact, max);
  if (!eligibility.eligible) {
    throw new RiemannContractError("SPEC_INVALID", eligibility.detail ?? "This source is not eligible for the profile.", { reason: "profile_source_ineligible", source: eligibility.reason });
  }
  return {
    profileId: wanted.profileId, formatVersion: ADAPTIVE_PCM_PROFILE.formatVersion, contract: ADAPTIVE_PCM_PROFILE.contract, transformId: ADAPTIVE_PCM_PROFILE.transformId,
    admissionId: admission.decisionId, mode: "encode", restoresTo: null,
  };
}

/** Largest age v1 output for an input of `bytes`: the bounded header plus 16 bytes per 64 KiB payload chunk (and one). */
export function ageCiphertextBound(bytes: bigint): bigint {
  return bytes + BigInt(AGE_HEADER_MAX) + BigInt(16) * (bytes / BigInt(65536) + BigInt(1));
}

/** The pinned age provider, verified now; its own typed refusal (PROVIDER_UNAVAILABLE, PROVIDER_DRIFT, HOST_UNQUALIFIED). */
async function requireAgeProvider(profileId: EnvelopeProfileId = AGE_PROFILE_ID): Promise<void> {
  const age = await ageCapabilities();
  if (!age.available) {
    const code = (age.reason?.code ?? "PROVIDER_UNAVAILABLE") as RiemannErrorCode;
    throw new RiemannContractError(code, age.reason?.message ?? AGE_UNAVAILABLE_REASON, { reason: age.reason?.reason ?? "age_unavailable" });
  }
  // Writing a hybrid post-quantum export also needs the probed hybrid mode (decrypting one needs only the provider).
  if (profileId === AGE_PQ_PROFILE_ID && !age.postQuantum.available) {
    const code = (age.postQuantum.reason?.code ?? "PROVIDER_UNAVAILABLE") as RiemannErrorCode;
    throw new RiemannContractError(code, age.postQuantum.reason?.message ?? "The pinned age's hybrid post-quantum mode is not available on this host.", { reason: age.postQuantum.reason?.reason ?? "age_post_quantum_unavailable" });
  }
}

/** The recorded original of a Studio-made .zre.age: its one parent, when lineage names one. */
export function envelopeLineage(artifact: { parents: readonly string[] }): { sha256: string; byteLength: string } | null {
  if (artifact.parents.length !== 1) return null;
  const parent = getArtifact(artifact.parents[0]);
  return parent ? { sha256: parent.sha256, byteLength: parent.byteLength } : null;
}

export const RUN_REQUEST_FIELDS = ["operation", "input", "codec", "budget", "envelope", "decryptionIdentityId", "profile"] as const;

async function* fileBytes(file: string): AsyncGenerator<Uint8Array> {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) return;
      yield new Uint8Array(buffer.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
}

/**
 * A stored input that is not a ZRE container but starts with the export-profile magic (an uploaded .zrap): refuse it
 * by what it is. A profile this version does not know is named with the supported profiles; a known one is refused
 * because its restored bytes carry no digest, so this installation restores a profile file only from its own export
 * record (docs/riemann/11 §2). Returns when the file is not a profile file at all (the caller's ZRE refusal stands).
 */
async function refuseProfileFile(file: string): Promise<void> {
  const head = Buffer.alloc(PROFILE_PREFIX_BYTES);
  let read = 0;
  try {
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { read = (await handle.read(head, 0, head.length, 0)).bytesRead; } finally { await handle.close(); }
  } catch { return; }
  if (read < PROFILE_MAGIC.length || !head.subarray(0, PROFILE_MAGIC.length).equals(Buffer.from(PROFILE_MAGIC))) return;
  if (hasProfilePrefix(head.subarray(0, read))) {
    throw new RiemannContractError("FORMAT_UNSUPPORTED", `This is an ${ADAPTIVE_PCM_PROFILE_ID} profile file with no export record on this installation. A profile file carries no digest of the bytes it restores, so only an export this installation made (and recorded) can be restored; nothing was decoded.`,
      { reason: "profile_unrecorded", subject: "profile", found: ADAPTIVE_PCM_PROFILE_ID, supported: ADAPTIVE_PCM_PROFILE_ID });
  }
  // The identifier after the magic: u16 LE length, then that many ASCII bytes (bounded by what was read).
  const length = read >= 10 ? head.readUInt16LE(8) : 0;
  const identifier = head.subarray(10, Math.min(read, 10 + length)).toString("latin1");
  throw unsupportedFormat("profile", identifier ? `${identifier}${10 + length > read ? "…" : ""}` : "unidentified", "profile_unknown");
}

/** Scratch this job needs in its attempt directory, from the actual operation (02 §5). */
function scratchFor(operation: Operation, inputBytes: bigint, codec: CodecSpec | null, originalBytes: bigint | null, encrypted: boolean, profile = false): bigint {
  if (operation === "pack") {
    const chunk = Number(codec!.chunkRawBytes);
    if (profile) return profileFileBound(inputBytes, chunk);
    const inner = maxInnerBytes(FORMAT_MANIFEST_MAX_BYTES, expectedChunkCount(inputBytes, chunk), inputBytes);
    // Encrypted: the inner .zre, its ciphertext and the decrypted verification copy coexist before publication.
    return encrypted ? inner + ageCiphertextBound(inner) + inner : inner;
  }
  // A .zre.age restore stages the decrypted inner container (no larger than the ciphertext) beside the restored file.
  if (operation === "restore") return encrypted ? inputBytes + (originalBytes ?? BigInt(0)) : originalBytes ?? BigInt(0);
  return BigInt(0);
}

export interface AdmissionResult { readonly run: RiemannRunView; readonly replayed: boolean }

export async function admitRiemannRun(
  body: Record<string, unknown>,
  idempotencyKey: string,
  overrides: Partial<RiemannHostDependencies> = {},
): Promise<AdmissionResult> {
  const deps = hostDeps(overrides);
  const request = validateRunRequest(body);
  // The normalized request (no handle ever exists in it). The envelope fields join the digest only when present, so
  // an admission recorded before encryption existed still replays under its key.
  const { envelope: requestEnvelope, decryptionIdentityId: requestIdentity, profile: requestProfile, ...plain } = request;
  const requestSha256 = canonicalSha256({
    ...plain, codec: request.codec ?? null,
    ...(requestEnvelope ? { envelope: { profileId: requestEnvelope.profileId, recipientIds: [...requestEnvelope.recipientIds] } } : {}),
    ...(requestIdentity ? { decryptionIdentityId: requestIdentity } : {}),
    ...(requestProfile ? { profile: { profileId: requestProfile.profileId, admissionId: requestProfile.admissionId } } : {}),
  });
  // A lost response is recovered by replay before any host or input check, so it never re-decides — and never renews
  // an identity authorization.
  const prior = findAdmission(RUNS_ADMISSION_SCOPE, idempotencyKey);
  if (prior) {
    if (prior.requestSha256 !== requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already admitted a different request.");
    return { run: runView(getRun(prior.runId)!), replayed: true };
  }
  if (!riemannEnabled()) throw new RiemannContractError("HOST_UNQUALIFIED", "ZB_RIEMANN_ENABLED=0 turns the Riemann Lab off on this host.");
  const hostReason = hostRefusal(deps.hostProfileId());
  if (hostReason) throw new RiemannContractError("HOST_UNQUALIFIED", hostReason, { reason: "host_profile" });
  if (request.codec?.codecId === "zstd/v1" && !zstdAvailable()) throw new RiemannContractError("PROVIDER_UNAVAILABLE", "This Node runtime has no zlib Zstd support.", { reason: "zstd_unavailable" });
  const profile = budgetProfile(request.profileId, "run") as RiemannBudgetProfile;

  const artifact = getArtifact(request.input.artifactId);
  if (!artifact) throw new RiemannContractError("NOT_FOUND", "No published Riemann artifact has that ID.");
  if (artifact.sha256 !== request.input.expectedSha256) throw new RiemannContractError("SOURCE_CHANGED", "The artifact's recorded digest differs from input.expectedSha256.");
  const inputBytes = BigInt(artifact.byteLength);
  // A Forensics export reference has no object in Riemann's root: its bytes are read through the Forensics owner only
  // (lib/riemann/integrations/forensics-server.ts), so no path is ever derived for it here.
  const forensicInput = artifact.kind === "forensic-export";
  if (forensicInput && request.operation !== "pack") {
    throw new RiemannContractError("FORMAT_UNSUPPORTED", "A Forensics export reference is an input to pack; restore or verify the container it was packed into.", { reason: "forensic_export_pack_only" });
  }
  const file = forensicInput ? "" : resolveLocator(artifact.locator);
  const encryptedInput = artifact.kind === "zre-age";
  if (request.operation === "verify" && encryptedInput) {
    throw new RiemannContractError("FORMAT_UNSUPPORTED", "An encrypted container is verified by restoring it with its identity (operation restore).", { reason: "verify_encrypted" });
  }
  if (request.operation === "restore" && encryptedInput && request.decryptionIdentityId === null) {
    throw new RiemannContractError("KEY_UNAVAILABLE", "Restoring a .zre.age needs the identity that can open it: send decryptionIdentityId.", { reason: "identity_required" });
  }
  if (request.operation === "restore" && !encryptedInput && request.decryptionIdentityId !== null) {
    throw new RiemannContractError("SPEC_INVALID", "This container is not encrypted; send no decryptionIdentityId.", { reason: "identity_not_used" });
  }
  const encrypted = request.envelope !== null || (request.operation === "restore" && encryptedInput);
  if (encrypted && !profile.envelope) {
    throw new RiemannContractError("SPEC_INVALID", `${profile.profileId} admits unencrypted pack, verify and restore only; an encrypted container uses ${BASELINE_PROFILE.profileId}.`, { reason: "profile_no_envelope" });
  }
  let originalBytes: bigint | null = null;
  /** The export-profile binding frozen into the spec (docs/riemann/11), or null for a v1 run. */
  let profileBinding: ProfileSpecBinding | null = null;
  const profileArtifact = request.operation !== "pack" && !encryptedInput && !forensicInput ? getProfileArtifact(artifact.artifactId) : null;
  if (request.operation === "pack") {
    if (inputBytes > profile.maxExpandedBytes) throw new RiemannContractError("PAYLOAD_LIMIT", `The input exceeds the ${profile.profileId} expanded-byte bound.`);
    if (request.profile) profileBinding = await admitProfilePack(request, artifact);
    // The reference must still name a finalized export whose bytes stream to its digest through the owner, now.
    if (forensicInput) await verifyForensicReference(artifact);
  } else if (profileArtifact) {
    // A container recorded under a profile this version does not know (a newer installation's record): named, never
    // decoded with the profile this version happens to have.
    if (!isSupported("profile", profileArtifact.profileId)) throw unsupportedFormat("profile", profileArtifact.profileId, "profile_unknown");
    // A container made under an export profile: decoded by that profile, whatever its admission's state now.
    if (inputBytes > profileFileBound(profile.maxExpandedBytes, FORMAT_CHUNK_TARGET_DEFAULT)) throw new RiemannContractError("PAYLOAD_LIMIT", "The profile container exceeds the largest valid baseline export.");
    try {
      const inspection = await inspectAdaptivePcmProfile(fileBytes(file), { maxStreamBytes: profileStreamBound(profile.maxExpandedBytes) });
      originalBytes = inspection.restoredBytesBound;
    } catch (error) {
      if (error instanceof RiemannContractError) throw new RiemannContractError(error.code === "DECODE_LIMIT" ? "PAYLOAD_LIMIT" : "FORMAT_UNSUPPORTED",
        "The input is not an adaptive-pcm/v1 profile container this host can admit.", { reason: typeof error.details.reason === "string" ? error.details.reason : null });
      throw new RiemannContractError("SOURCE_CHANGED", "The stored container could not be read.");
    }
    profileBinding = {
      profileId: profileArtifact.profileId, formatVersion: ADAPTIVE_PCM_PROFILE.formatVersion, contract: ADAPTIVE_PCM_PROFILE.contract, transformId: ADAPTIVE_PCM_PROFILE.transformId,
      admissionId: profileArtifact.admissionId, mode: "decode",
      restoresTo: { artifactId: profileArtifact.sourceArtifactId, sha256: profileArtifact.sourceSha256, byteLength: profileArtifact.sourceBytes },
    };
  } else if (encryptedInput) {
    if (inputBytes > ageCiphertextBound(MAX_ARCHIVE_UPLOAD_BYTES)) throw new RiemannContractError("PAYLOAD_LIMIT", "The encrypted container exceeds the largest valid baseline export.");
    // The authorization below is bound to these exact bytes: revalidate the stored object's identity first.
    try { await hashVerifiedFile(file, { byteLength: inputBytes, sha256: artifact.sha256 }); }
    catch { throw new RiemannContractError("SOURCE_CHANGED", "The stored encrypted container no longer matches its record.", { reason: "artifact_drift" }); }
    const lineage = envelopeLineage(artifact);
    originalBytes = lineage ? BigInt(lineage.byteLength) : profile.maxExpandedBytes;
  } else {
    if (inputBytes > runProfileUploadBytes(profile, "archive")) throw new RiemannContractError("PAYLOAD_LIMIT", `The container exceeds the largest valid ${profile.profileId} container.`);
    try {
      const inspection = await inspectZre(fileBytes(file), { limits: { maxOriginalBytes: profile.maxExpandedBytes } });
      originalBytes = inspection.originalBytes;
    } catch (error) {
      if (error instanceof RiemannContractError) {
        // Another container version, or a profile file with no export record here: a precise refusal naming what was
        // found and what this installation reads (P15-T04), never a guessed decoder.
        if (error.details.reason === "version") throw unsupportedFormat("container", `${String(error.details.major)}.${String(error.details.minor)}`, "version");
        if (error.details.reason === "magic") await refuseProfileFile(file);
        throw new RiemannContractError(error.code === "DECODE_LIMIT" ? "PAYLOAD_LIMIT" : "FORMAT_UNSUPPORTED",
          "The input is not a ZRE v1 container this host can admit.", { reason: typeof error.details.reason === "string" ? error.details.reason : null });
      }
      throw new RiemannContractError("SOURCE_CHANGED", "The stored container could not be read.");
    }
  }

  // ENCRYPTION PREREQUISITES (04 §3): the pinned provider verifies now; every selected recipient is registered and
  // active; the recovery identity is registered and its OWN recipient is in the explicit selection — none is added.
  let identityId: string | null = null;
  if (encrypted) {
    await requireAgeProvider(request.envelope?.profileId ?? AGE_PROFILE_ID);
    identityId = request.decryptionIdentityId!;
    const identity = await getIdentityRecord(identityId);
    if (request.envelope) {
      const envelopeProfile = request.envelope.profileId;
      const records = activeRecipientsFor(request.envelope.recipientIds);
      // The downgrade defence at admission: every selected recipient of the profile's one kind (a classical recipient
      // in a post-quantum export, or the reverse, is RECIPIENT_INVALID with its own reason), and the recovery identity too.
      normalizeRecipientSet(records.map((r) => r.recipient), { profileId: envelopeProfile });
      if (identityKind(identity) !== PROFILE_RECIPIENT_KIND[envelopeProfile]) {
        throw new RiemannContractError(
          "RECIPIENT_INVALID",
          envelopeProfile === AGE_PQ_PROFILE_ID
            ? "A post-quantum hybrid export needs a hybrid (age1pq1…) recovery identity; this one is classical X25519."
            : "A hybrid post-quantum recovery identity belongs to the age-mlkem768x25519/v1 profile, not age-x25519/v1.",
          { reason: envelopeProfile === AGE_PQ_PROFILE_ID ? "classical_recovery_identity_in_post_quantum_profile" : "post_quantum_recovery_identity_in_classical_profile" },
        );
      }
      if (!records.some((r) => r.fingerprint === identity.fingerprint && r.recipient === identity.recipient)) {
        throw new RiemannContractError("RECIPIENT_INVALID", "The selected recipients must include the recovery identity's own recipient; none is added automatically.", { reason: "recovery_recipient_missing" });
      }
    }
  }

  // A Forensics export is packed from a private attempt-owned snapshot of its verified bytes, which coexists with the
  // rest of the attempt's representations until the run settles.
  const scratch = scratchFor(request.operation, inputBytes, request.codec, originalBytes, encrypted, profileBinding?.mode === "encode") + (forensicInput ? inputBytes : BigInt(0));
  if (scratch > profile.maxScratchBytes) throw new RiemannContractError("PAYLOAD_LIMIT", `The operation needs more scratch than the ${profile.profileId} profile allows.`);
  const implementation = await implementationIdentity();
  const baseProviders = (request.codec?.codecId === "zstd/v1" || request.operation !== "pack" ? implementation.providers : implementation.providers.filter((p) => p.providerId !== "node-zlib-zstd"))
    .filter((p) => p.providerId !== "bench-provider/v1" && !RESEARCH_PROVIDER_PIN_IDS.includes(p.providerId));
  const spec: RiemannRunSpec = {
    schema: RIEMANN_RUN_SPEC_SCHEMA,
    operation: request.operation,
    input: { artifactId: artifact.artifactId, sha256: artifact.sha256, byteLength: artifact.byteLength, kind: artifact.kind, owner: artifact.owner },
    datasetRevisionId: null,
    experimentRevisionId: null,
    codec: request.codec,
    envelope: request.envelope ? { profileId: request.envelope.profileId, recipientIds: [...request.envelope.recipientIds] } : null,
    decryptionIdentityId: identityId,
    budget: {
      profileId: profile.profileId,
      maxExpandedBytes: toCount(profile.maxExpandedBytes),
      maxRssBytes: toCount(profile.maxRssBytes),
      maxScratchBytes: toCount(scratch),
      maxElapsedSeconds: profile.maxElapsedSeconds,
      threads: profile.threads,
    },
    // A pack records its profile's launch policy; a restore the one decrypt launch (the same for both profiles).
    providers: encrypted ? [...baseProviders, ageToolPin(request.envelope?.profileId ?? AGE_PROFILE_ID)] : baseProviders,
    executionClass: "cpu",
    implementationCommit: implementation.commit,
    implementationTreeSha: implementation.treeSha,
    sourceManifestSha256: implementation.sourceManifestSha256,
    // Present only for a profile run, so every v1 spec keeps its exact identity.
    ...(profileBinding ? { profile: profileBinding } : {}),
  };
  // What the provider's progress counts: a pack reads source bytes; a verify or restore reads container (or, for a
  // .zre.age, ciphertext) bytes — the input in every case (RunView.progressUnit names which).
  const totalBytes = Number(inputBytes);

  // FRESH AUTHORIZATION, in server memory only: bound to this identity, operation and the exact input digest. It is
  // handed to the in-process run table after the admission commits and never enters the request digest, the frozen
  // spec, the job payload, an event, a receipt or a response.
  const operation = request.operation === "pack" ? "pack" : "restore";
  const handle = identityId
    ? await issueIdentityHandle(identityId, { operation, inputSha256: artifact.sha256, ttlMs: RUN_AUTHORIZATION_TTL_MS })
    : null;
  let result: { runId: string; replayed: boolean };
  try {
    result = riemannWrite(() => {
      const raced = findAdmission(RUNS_ADMISSION_SCOPE, idempotencyKey);
      if (raced) {
        if (raced.requestSha256 !== requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already admitted a different request.");
        return { runId: raced.runId, replayed: true };
      }
      const specRecord = ensureSpec(spec);
      const active = activeRunForSpec(specRecord.id);
      if (active) throw new RiemannContractError("RUN_ACTIVE", "An identical run is already active.", { runId: active.id });
      const runId = randomUUID();
      const attemptId = randomUUID();
      const jobId = randomUUID();
      createRiemannTaskJob({
        id: jobId, runId, attemptId, specSha256: specRecord.sha256,
        initialize: () => insertAdmittedRun({
          runId, jobId, attemptId, specId: specRecord.id, operation: request.operation, totalBytes,
          scope: RUNS_ADMISSION_SCOPE, idempotencyKey, requestSha256,
        }),
      });
      return { runId, replayed: false };
    });
  } catch (error) {
    if (handle) revokeIdentityHandle(handle);
    throw error;
  }
  if (handle) {
    // Synchronously after the commit, before any await: the worker cannot observe the run without its authorization.
    if (result.replayed) revokeIdentityHandle(handle);
    else holdRunAuthorization(result.runId, { identityId: identityId!, operation, inputSha256: artifact.sha256, handle });
  }
  // The run is durable; a wake that fails only delays the claim (the worker also polls), never the admission.
  if (!result.replayed) await Promise.resolve(deps.wakeWorker()).catch(() => undefined);
  return { run: runView(getRun(result.runId)!), replayed: result.replayed };
}

// ---------------------------------------------------------------------------------------------------------------
// Settlement shared by the executor and the route's cancel-before-claim

export interface SettleInput {
  readonly run: RunRecord;
  readonly state: "completed" | "refused" | "failed" | "cancelled";
  readonly reason: RiemannError | null;
  readonly receipt: Record<string, unknown>;
  readonly outputArtifactId?: string;
  readonly processState?: "exited" | "terminated" | "not-launched";
}

/**
 * Append the receipt, record the attempt outcome and move the run to its terminal state, on the caller's open
 * transaction (the executor wraps this with its fenced job CAS so a superseded worker commits nothing).
 */
export function settleRunRecords(input: SettleInput): { receiptId: string } {
  const receipt = insertReceipt(input.run.id, input.run.attemptId, input.receipt);
  updateAttempt(input.run.attemptId, { outcome: input.state, ...(input.processState ? { processState: input.processState } : {}) });
  const current = getRun(input.run.id)!;
  const moved = updateRun(current.id, current.revision, {
    state: input.state, reason: input.reason, receiptId: receipt.id,
    stage: input.state === "completed" ? "publishing" : current.stage,
    // A completed run processed every byte it was admitted for. Child progress is sampled (every 500 ms for the ZRE
    // provider, never for the benchmark provider), so the last sample is not the total and must not be shown as one.
    ...(input.state === "completed" && current.totalBytes !== null ? { processedBytes: current.totalBytes } : {}),
    ...(input.outputArtifactId ? { outputArtifactId: input.outputArtifactId } : {}),
  });
  if (!moved) throw new RiemannContractError("STALE_REVISION", "The run moved while it was being settled.");
  return { receiptId: receipt.id };
}

export function baseReceipt(run: RunRecord, outcome: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const spec = getSpec(run.specId);
  return {
    schema: RIEMANN_RECEIPT_SCHEMA,
    runId: run.id, jobId: run.jobId, attemptId: run.attemptId,
    specSha256: spec?.sha256 ?? null,
    operation: run.operation,
    input: spec?.spec.input ?? null,
    providers: spec?.spec.providers ?? [],
    implementation: spec ? { commit: spec.spec.implementationCommit, treeSha: spec.spec.implementationTreeSha, sourceManifestSha256: spec.spec.sourceManifestSha256 } : null,
    outcome,
    output: null,
    evidence: notRunEvidence(),
    measurements: emptyMeasurements(),
    sealedAt: new Date().toISOString(),
    ...extra,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Cancellation

export function cancelRiemannRun(runId: string, reason: string | null): { run: RiemannRunView; accepted: boolean } {
  if (!isUuid(runId)) throw new RiemannContractError("INVALID_ID", "Run ID must be a canonical UUID v4.");
  const run = getRun(runId);
  if (!run) throw new RiemannContractError("NOT_FOUND", "No Riemann run has that ID.");
  if (TERMINAL_RUN_STATES.has(run.state)) return { run: runView(run), accepted: false };
  const job = getJob(run.jobId);
  // Before any worker claim the run settles here without launching: the job CAS from queued wins or does nothing.
  if (run.state === "queued" && job?.status === "queued") {
    const settled = riemannWrite(() => {
      const fresh = getRun(runId)!;
      if (fresh.state !== "queued" || getJob(run.jobId)?.status !== "queued") return false;
      if (!updateJob(run.jobId, { status: "stopped", lastError: "Cancelled before launch.", finishedAt: new Date().toISOString() })) return false;
      appendEvent(runId, "cancel.requested", { stage: null, message: reason });
      const stopped = updateRun(fresh.id, fresh.revision, { stopRequested: true });
      if (!stopped) throw new RiemannContractError("STALE_REVISION", "The run moved while it was being cancelled.");
      settleRunRecords({
        run: stopped, state: "cancelled", processState: "not-launched",
        reason: { code: "CANCELLED", message: "Cancelled before launch; nothing ran.", retryable: false, retryAfterMs: null, stage: null, details: {} },
        receipt: baseReceipt(stopped, "cancelled", { cancelledBeforeLaunch: true }),
      });
      return true;
    });
    if (settled) return { run: runView(getRun(runId)!), accepted: true };
  }
  // Claimed or running: record the request; the worker terminates the child at its checkpoint, confirms it is gone,
  // and only then settles the run cancelled.
  riemannWrite(() => {
    const fresh = getRun(runId)!;
    if (TERMINAL_RUN_STATES.has(fresh.state)) return;
    if (!fresh.stopRequested) {
      updateRun(fresh.id, fresh.revision, { stopRequested: true });
      appendEvent(runId, "cancel.requested", { stage: fresh.stage, message: reason });
    }
    requestStopJob(fresh.jobId);
  });
  const after = getRun(runId)!;
  return { run: runView(after), accepted: !TERMINAL_RUN_STATES.has(after.state) };
}

// ---------------------------------------------------------------------------------------------------------------
// Uploads

export const UPLOAD_FIELDS = ["declaredBytes", "purpose", "expectedSha256", "label", "profileId"] as const;

/** An upload's display label: 1–255 UTF-8 bytes, no control characters, no '/' or '\\' — a label, never a path. */
export function validUploadLabel(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new RiemannContractError("SPEC_INVALID", "label must be a string.", { reason: "label" });
  const bytes = Buffer.byteLength(value, "utf8");
  if (bytes < 1 || bytes > 255) throw new RiemannContractError("SPEC_INVALID", "label must be 1 to 255 bytes of UTF-8 text.", { reason: "label" });
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) throw new RiemannContractError("SPEC_INVALID", "label must not contain control characters.", { reason: "label" });
  if (/[\/\\]/.test(value)) throw new RiemannContractError("SPEC_INVALID", "label is a display name, not a path: it may not contain '/' or '\\'.", { reason: "label_path" });
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)) throw new RiemannContractError("SPEC_INVALID", "label must be well-formed UTF-8 text.", { reason: "label" });
  return value;
}

export async function createRiemannUpload(body: Record<string, unknown>, idempotencyKey: string): Promise<UploadRecord> {
  if (!riemannEnabled()) throw new RiemannContractError("HOST_UNQUALIFIED", "ZB_RIEMANN_ENABLED=0 turns the Riemann Lab off on this host.");
  const label = validUploadLabel(body.label);
  if (!isCount(body.declaredBytes)) throw new RiemannContractError("SPEC_INVALID", "declaredBytes must be a canonical decimal string.");
  const purpose = body.purpose;
  if (purpose !== "input" && purpose !== "archive") throw new RiemannContractError("SPEC_INVALID", 'purpose must be "input" or "archive".');
  const expected = body.expectedSha256 ?? null;
  if (expected !== null && !isSha256(expected)) throw new RiemannContractError("SPEC_INVALID", "expectedSha256 must be lowercase SHA-256 hex.");
  const declared = BigInt(body.declaredBytes);
  // The bound is the baseline's unless the request names another run profile (P11-T04): a larger upload is admitted
  // only for a run that names the same profile, which re-checks the bytes against it.
  const profileId = body.profileId ?? null;
  const profile = profileId === null ? BASELINE_PROFILE : typeof profileId === "string" ? budgetProfile(profileId, "run") : null;
  if (!profile) throw new RiemannContractError("SPEC_INVALID", "profileId names no admitted run profile.", { reason: "budget" });
  const max = runProfileUploadBytes(profile, purpose);
  if (declared > max) throw new RiemannContractError("PAYLOAD_LIMIT", `declaredBytes exceeds the ${max}-byte ${purpose} limit${profileId === null ? "" : ` of ${profile.profileId}`}.`);
  await initializeRiemannStorage();
  for (const id of expiredUploadIds()) {
    if (markUploadExpired(id)) await fs.unlink(uploadStagingPath(id)).catch(() => undefined);
  }
  // Capacity: the staging copy plus its published object must fit with the scratch reserve.
  const free = BigInt(await scratchAvailableBytes());
  if (free < declared * BigInt(2) + BigInt(1024) ** BigInt(3)) throw new RiemannContractError("UPLOAD_CAPACITY", "Scratch space cannot hold this upload and its published copy with the protected reserve.");
  // The label joins the request digest only when present, so a reservation made before labels existed still replays.
  const requestSha256 = canonicalSha256({ declaredBytes: body.declaredBytes, purpose, expectedSha256: expected, ...(label !== null ? { label } : {}), ...(profileId !== null ? { profileId } : {}) });
  return riemannWrite(() => {
    const created = createUploadRecord({ purpose: purpose as UploadPurpose, declaredBytes: declared, expectedSha256: expected as string | null, idempotencyKey, requestSha256 });
    if (label !== null && !created.replayed) insertUploadLabel(created.upload.id, label);
    return created.upload;
  });
}

export function uploadView(upload: UploadRecord): Record<string, unknown> {
  const artifact = upload.artifactId ? getArtifact(upload.artifactId) : null;
  return {
    uploadId: upload.id, state: upload.state, purpose: upload.purpose, declaredBytes: upload.declaredBytes.toString(10),
    label: getUploadLabel(upload.id),
    expiresAt: upload.expiresAt,
    artifact: artifact && upload.state === "complete" ? { artifactId: artifact.artifactId, sha256: artifact.sha256, byteLength: artifact.byteLength, kind: artifact.kind, owner: artifact.owner } : null,
    error: upload.errorCode,
  };
}

/** Checks that run before the body stream is touched: record, state, content type and declared length. */
export function preflightUploadBytes(uploadId: string, headers: Headers): UploadRecord {
  if (!isUuid(uploadId)) throw new RiemannContractError("INVALID_ID", "Upload ID must be a canonical UUID v4.");
  const upload = getUpload(uploadId);
  if (!upload) throw new RiemannContractError("NOT_FOUND", "No Riemann upload has that ID.");
  if (upload.state === "complete") throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This upload is already complete; read its status instead of sending it again.");
  if (upload.state !== "reserved") throw new RiemannContractError("STALE_REVISION", `This upload is ${upload.state}; create a new upload.`);
  const type = headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/octet-stream") throw new RiemannContractError("CONTENT_TYPE_UNSUPPORTED", "Send the upload bytes as application/octet-stream.");
  const length = headers.get("content-length");
  if (length !== null) {
    if (!/^(0|[1-9][0-9]*)$/.test(length)) throw new RiemannContractError("SPEC_INVALID", "Content-Length is malformed.");
    const declared = BigInt(length);
    if (declared > upload.declaredBytes) throw new RiemannContractError("BODY_LIMIT", "The body is larger than the upload's declaredBytes.");
    if (declared !== upload.declaredBytes) throw new RiemannContractError("SPEC_INVALID", "The body length differs from the upload's declaredBytes.");
  }
  return upload;
}

/**
 * Stream one upload's body into its private staging file (exclusive create), hashing exactly the bytes received and
 * refusing past declaredBytes; then size and digest checks, content-addressed publication and the artifact record.
 * A disconnect or any failure leaves a failed upload and no artifact.
 */
export async function receiveUploadBytes(upload: UploadRecord, body: ReadableStream<Uint8Array> | null): Promise<Record<string, unknown>> {
  if (!body && upload.declaredBytes !== BigInt(0)) throw new RiemannContractError("SPEC_INVALID", "The upload bytes are required.");
  body ??= new ReadableStream<Uint8Array>({ start: (controller) => controller.close() });
  await initializeRiemannStorage();
  const token = claimUploadWriter(upload.id);
  if (!token) throw new RiemannContractError("STALE_REVISION", "Another writer already owns this upload.");
  const staging = uploadStagingPath(upload.id);
  let handle: FileHandle | null = null;
  try {
    handle = await fs.open(staging, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    const hash = createHash("sha256");
    let total = BigInt(0);
    let lastTouch = Date.now();
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += BigInt(value.byteLength);
      if (total > upload.declaredBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RiemannContractError("BODY_LIMIT", "The body is larger than the upload's declaredBytes.");
      }
      hash.update(value);
      let offset = 0;
      while (offset < value.byteLength) offset += (await handle.write(value, offset, value.byteLength - offset)).bytesWritten;
      if (Date.now() - lastTouch > 5_000) {
        lastTouch = Date.now();
        if (!touchUploadWriter(upload.id, token)) throw new RiemannContractError("STALE_REVISION", "The upload was settled while it was receiving.");
      }
    }
    await handle.sync();
    await handle.close();
    handle = null;
    if (total !== upload.declaredBytes) throw new RiemannContractError("SPEC_INVALID", "The body ended before declaredBytes were received.");
    const sha256 = hash.digest("hex");
    if (upload.expectedSha256 && sha256 !== upload.expectedSha256) throw new RiemannContractError("SOURCE_CHANGED", "The received bytes do not match expectedSha256.");
    const locator = await publishContentAddressed(staging, { sha256, byteLength: total });
    const artifact = riemannWrite(() => {
      const record = insertArtifact({ sha256, byteLength: total, kind: upload.purpose === "archive" ? "zre" : "opaque-source", locator });
      if (!completeUpload(upload.id, token, { sha256, byteLength: total }, record.artifactId)) {
        throw new RiemannContractError("STALE_REVISION", "The upload was settled while it was receiving.");
      }
      return record;
    });
    return { artifactId: artifact.artifactId, sha256: artifact.sha256, byteLength: artifact.byteLength, kind: artifact.kind, owner: artifact.owner };
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await fs.unlink(staging).catch(() => undefined);
    // A full filesystem is DISK_FULL, named; the staging part was removed above.
    const failure = !(error instanceof RiemannContractError) && isDiskFull(error)
      ? new RiemannContractError("DISK_FULL", "Scratch space ran out while receiving the upload; nothing was published.", { reason: "upload_no_space" })
      : error;
    failUpload(upload.id, token, failure instanceof RiemannContractError ? failure.code : "INTERRUPTED");
    throw failure;
  }
}

/** Verify a published artifact's bytes against its record before serving or using them. */
export async function verifyArtifactBytes(artifactId: string): Promise<void> {
  const artifact = getArtifact(artifactId);
  if (!artifact) throw new RiemannContractError("NOT_FOUND", "No published Riemann artifact has that ID.");
  await hashVerifiedFile(resolveLocator(artifact.locator), { byteLength: BigInt(artifact.byteLength), sha256: artifact.sha256 });
}
