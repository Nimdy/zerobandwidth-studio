import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";

import {
  getJob,
  heartbeatJob,
  mergeJobResultStrict,
  ownsActiveJobLease,
  updateJobStrict,
  RIEMANN_TASK_PAYLOAD_KEYS,
  type JobRecord,
  type StrictJobWriteFence,
} from "@/lib/projects/gpu-job-store";
import { reserveHeavyGpuForWorker, type HeavyGpuLease } from "@/lib/projects/gpu-busy";
import { prepareRiemannTask, RiemannResourceRefusal } from "@/lib/projects/model-residency";
import { processIdentityOf } from "@/lib/projects/planner-restore-obligation";
import {
  RiemannContractError,
  TERMINAL_RUN_STATES,
  emptyMeasurements,
  isSha256,
  isUuid,
  toCount,
  type Measurements,
  type RiemannError,
  type RiemannErrorCode,
  type Stage,
  type VerificationEvidence,
} from "./contracts";
import { maxInnerBytes, FORMAT_MANIFEST_MAX_BYTES, expectedChunkCount } from "./limits";
import { isSupported, unsupportedFormat } from "./compat";
import {
  getArtifact,
  getAttempt,
  getResearchRun,
  getRun,
  getSpec,
  insertArtifact,
  insertBenchmarkReport,
  insertResearchRecords,
  insertResearchReport,
  insertTrials,
  riemannWrite,
  updateAttempt,
  updateRun,
} from "./store-server";
import { AUTHORIZE_AGAIN, baseReceipt, settleRunRecords } from "./job-server";
import {
  attemptDirectory,
  createAttemptDirectory,
  fileStamp,
  hashVerifiedFile,
  inputRefusalReason,
  isDiskFull,
  publishContentAddressed,
  initializeRiemannStorage,
  resolveLocator,
  riemannRoots,
} from "./storage-server";
import {
  CHILD_RECORD_NAME,
  DESCRIPTOR_NAME,
  PROGRESS_NAME,
  RESULT_NAME,
  RiemannLaunchError,
  launchRiemannProvider,
  readJsonFile,
  riemannChildAlive,
  terminateRiemannChild,
  type RiemannChildIdentity,
} from "./process-server";
import { decodeZre } from "./container/index";
import { decodeAdaptivePcmProfile, profileFileBound, profileStreamBound } from "./profiles/adaptive-pcm";
import { insertProfileArtifact } from "./profiles-server";
import { AGE_DEFAULT_TIMEOUT_MS, AGE_PROFILE_ID } from "./crypto/age-provider-server";
import { decryptAndRestore, encryptZre, removeEnvelopeStaging } from "./crypto/envelope-server";
import { resolveIdentityHandle } from "./crypto/identities-server";
import { getRecipient } from "./recipients-server";
import { releaseRunAuthorization, runAuthorization } from "./run-authorization-server";
import { envelopeLineage } from "./job-server";
import {
  assertForensicReferenceCurrent,
  forensicRestoreRecord,
  forensicSnapshotPath,
  forensicVerifierIdentity,
  forensicWrapperLineage,
  runForensicVerifier,
  snapshotForensicExport,
  wrappedForensicParent,
  type ForensicVerifierRunner,
  type OriginalVerifierOutcome,
} from "./integrations/forensics-server";
import {
  planBenchmarkAttempt,
  recordHeldOutAccess,
  verifyBenchmarkOutput,
  writeBenchmarkAttempt,
  type BenchmarkAttemptPlan,
  type VerifiedBenchmarkOutput,
} from "./experiment-server";
import {
  planResearchAttempt,
  recordProtocolHeldOutAccess,
  researchProviderOf,
  researchReceipt,
  verifyResearchOutput,
  writeResearchAttempt,
  type ResearchAttemptPlan,
  type VerifiedResearchOutput,
} from "./research-lanes-server";

/**
 * THE RIEMANN EXECUTOR, called by the GPU worker's `runGpuJob` for kind "riemann-task" (the forensic runner's
 * pattern, lib/forensics/execution-server.ts):
 *
 *  - Every write is fenced: `ownsActiveJobLease` before each domain transaction, `updateJobStrict` /
 *    `mergeJobResultStrict` / `heartbeatJob` on the ledger. A superseded generation commits nothing.
 *  - Admission: the shared heavy lane (`reserveHeavyGpuForWorker`, which excludes this job so a queued follower never
 *    blocks it) and `prepareRiemannTask` (guardian readings; never the planner or ComfyUI for v1).
 *  - WRITE-AHEAD LAUNCH. The launch intent is committed (job result `riemannLaunch` and the attempt's launch record)
 *    BEFORE the child is spawned. On re-entry that marker means a child may exist: the worker observes, reattaches to
 *    or cancels the SAME attempt and never launches another. What cannot be accounted for keeps the shared lease and
 *    is recorded as PROCESS_UNRESOLVED.
 *  - Cancellation: a stop request terminates the child's process group, CONFIRMS it is gone, then settles cancelled.
 *  - Finalization verifies before it publishes: a pack's .zre is decoded in this process and its restored digest must
 *    equal the source digest; only then is it published and the receipt sealed.
 *  - EXPORT PROFILE (docs/riemann/11): a spec carrying `profile` packs or decodes adaptive-pcm/v1 in the provider; the
 *    produced or input file is decoded AGAIN here by the profile decoder (prefix, the v1 container with every 05 check,
 *    the stream's exact inverse). A pack publishes only when that restores the source digest, and records the artifact
 *    with its profile, admission and source; a restore publishes only when the restored bytes equal that recorded
 *    source (the profile file carries no digest of them). Decoding never consults whether the admission is current.
 *  - THE INPUT IS PINNED (P02-T03): preflight re-hashes the stored input and records its object stamp (device, inode,
 *    size, mtime, ctime, links) in the launch intent. Finalization re-reads the stamp before it decodes and again
 *    before it publishes or seals; a verify/restore input decoded here is also re-hashed as it streams. Any difference
 *    is SOURCE_CHANGED ("changed_after_preflight" / "digest_mismatch"), nothing is published, and the source bytes
 *    are never written by this module.
 *  - DISK FULL (P02-T04): a provider's DISK_FULL, or ENOSPC/EDQUOT/EFBIG while publishing, settles DISK_FULL and
 *    REMOVES the attempt's partial output (`details.partialOutput: "removed"`); any other child failure RETAINS it in
 *    the attempt directory as a diagnostic (`"retained"`). Either way it has no record, so no URL.
 *  - INTERRUPTED FINALIZE (P02-T04/T08): a worker that dies between publishing the content-addressed object and the
 *    settling transaction leaves an object with no record. Its successor re-enters a run already "finalizing"; if the
 *    staged output is gone (published) or still hard-linked to the object (killed between link and unlink), the run
 *    settles OUTPUT_ADOPTION_FAILED ("finalize_interrupted") — the object's existence is never taken as success, and
 *    the attempt's own extra name is unlinked so the address stays reusable. A staged output that is still a single
 *    regular file is verified IN FULL again (decode, digest gate) before it is published and sealed; that is the only
 *    way a recovered finalize completes. A later identical run re-adopts the orphan only after re-hashing it.
 *  - RESEARCH (operation "benchmark" with a research binding: a frozen-protocol experiment H-ARITH-1/H-PRIM-1/H-SPEC-1,
 *    or a zeta-zero computation): the same lifecycle with arith-provider.mjs, spectral-provider.mjs or zeta-provider.mjs
 *    as the owned child. Preflight repeats the held-out guard; a qualification run's access is recorded on the
 *    protocol's held-out ledger in the launch-intent transaction. The report is verified structurally
 *    (research-lanes-server) before it is published; its records are appended in the settling transaction.
 *  - BENCHMARK (operation "benchmark", one frozen experiment revision): the same lifecycle with
 *    scripts/riemann/providers/bench-provider.mjs as the owned child. Preflight repeats the held-out guard and the drift
 *    check of every in-scope artifact; a granted held-out access is recorded in the launch-intent transaction. The
 *    child's report is verified here (digest, verifyReport recompute against the manifest and trials, the frozen plan)
 *    before it is published; its trials are appended in the settling transaction. A complete report settles
 *    completed; a truncated or cancelled one still keeps every recorded trial, honestly settled failed or cancelled.
 */

export interface RiemannRunnerContext {
  readonly workerName: string;
  readonly owner: string;
  readonly generation: number;
  readonly leaseMs: number;
  readonly heartbeatMs?: number;
}

export interface RiemannRunnerDependencies {
  reserve: typeof reserveHeavyGpuForWorker;
  prepare: (input: Parameters<typeof prepareRiemannTask>[0]) => ReturnType<typeof prepareRiemannTask>;
  launch: typeof launchRiemannProvider;
  alive: (identity: RiemannChildIdentity) => boolean;
  terminate: typeof terminateRiemannChild;
  sleep: (ms: number) => Promise<void>;
  pollMs: number;
  /** How long a written-ahead launch with no child record is waited for before it is called interrupted. */
  startGraceMs: number;
  /** The EXISTING Forensics offline verifier, run on a restored wrapped export before it is published (P12-T05). */
  forensicVerifier: ForensicVerifierRunner;
}

class RiemannDetached extends Error {
  constructor(message = "The Riemann worker no longer owns this attempt.") { super(message); this.name = "RiemannDetached"; }
}
class RiemannUnresolved extends Error {
  constructor(message: string) { super(message); this.name = "RiemannUnresolved"; }
}

const MESSAGES: Partial<Record<RiemannErrorCode, string>> = {
  INTEGRITY_FAILED: "The bytes failed an integrity check; nothing was published.",
  FORMAT_UNSUPPORTED: "The input is not a ZRE v1 container this host supports.",
  DECODE_LIMIT: "Decoding would exceed the admitted limit; nothing was published.",
  SOURCE_CHANGED: "The input's bytes changed or no longer match their record.",
  DISK_FULL: "Scratch space ran out during the task; nothing was published.",
  CANCELLED: "Cancelled; the provider's termination was confirmed.",
  INTERRUPTED: "The provider ended without a complete result; nothing was relaunched.",
  TIMEOUT: "The task exceeded its wall-time budget and was terminated.",
  PROVIDER_UNAVAILABLE: "The provider could not be started; nothing ran.",
  PROCESS_UNRESOLVED: "The provider process could not be accounted for; its lease is retained.",
  OUTPUT_ADOPTION_FAILED: "The verified output could not be published.",
  AUTHENTICATION_FAILED: "The encrypted container did not authenticate with the chosen identity; nothing was produced.",
  KEY_UNAVAILABLE: `This process holds no identity authorization for the run; nothing was published. ${AUTHORIZE_AGAIN}`,
  IDENTITY_HANDLE_EXPIRED: `The identity authorization expired before the envelope step; nothing was published. ${AUTHORIZE_AGAIN}`,
  PROVIDER_DRIFT: "The pinned age provider changed; nothing was published.",
  RECIPIENT_INVALID: "The recipient selection is not usable; nothing was published.",
};

function reason(code: RiemannErrorCode, stage: Stage | null, message?: string, details: RiemannError["details"] = {}): RiemannError {
  return { code, message: message ?? MESSAGES[code] ?? "The task failed.", retryable: false, retryAfterMs: null, stage, details };
}

async function* fileBytes(file: string): AsyncGenerator<Uint8Array> {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) return;
      yield new Uint8Array(buffer.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
}

function parseIdentity(value: unknown): RiemannChildIdentity | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (!Number.isSafeInteger(v.pid) || !Number.isSafeInteger(v.pgid) || typeof v.attemptDir !== "string" || typeof v.launchToken !== "string") return null;
  return value as RiemannChildIdentity;
}

const JOB_STATUS: Record<"completed" | "refused" | "failed" | "cancelled", "succeeded" | "failed" | "stopped"> = {
  completed: "succeeded", refused: "failed", failed: "failed", cancelled: "stopped",
};

export async function runRiemannTaskJob(job: JobRecord, context: RiemannRunnerContext, overrides: Partial<RiemannRunnerDependencies> = {}): Promise<void> {
  const deps: RiemannRunnerDependencies = {
    reserve: reserveHeavyGpuForWorker,
    prepare: (input) => prepareRiemannTask(input),
    launch: launchRiemannProvider,
    alive: riemannChildAlive,
    terminate: terminateRiemannChild,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    pollMs: 500,
    startGraceMs: 30_000,
    forensicVerifier: runForensicVerifier,
    ...overrides,
  };
  const fence: StrictJobWriteFence = { workerName: context.workerName, owner: context.owner, generation: context.generation };
  const now = () => new Date().toISOString();
  let lost = false;
  let lease: HeavyGpuLease | null = null;
  let keepLease = false;
  let childMayRun = false;
  const assertLive = () => { if (lost || !ownsActiveJobLease(job.id, fence)) throw new RiemannDetached(); };
  /** A domain write that commits only while this worker still owns the job's live lease. */
  const fenced = <T,>(fn: () => T): T => riemannWrite(() => { assertLive(); return fn(); });
  const merge = (patch: Record<string, unknown>) => { assertLive(); if (!mergeJobResultStrict(job.id, patch, fence)) throw new RiemannDetached(); };

  // The payload is exactly the id/hash set; anything else is not a Riemann admission.
  const payload = job.payload as Record<string, unknown>;
  const runId = payload.runId;
  const run0 = typeof runId === "string" ? getRun(runId) : null;
  const attempt0 = run0 ? getAttempt(run0.attemptId) : null;
  const spec = run0 ? getSpec(run0.specId) : null;
  if (job.kind !== "riemann-task" || Object.keys(payload).sort().join(",") !== RIEMANN_TASK_PAYLOAD_KEYS.join(",") || payload.version !== 1
    || !run0 || !attempt0 || !spec || run0.jobId !== job.id || job.resourceId !== run0.id || payload.attemptId !== run0.attemptId
    || !isUuid(payload.attemptId) || !isSha256(payload.specSha256) || spec.sha256 !== payload.specSha256) {
    updateJobStrict(job.id, { status: "failed", lastError: "Riemann execution has no exact frozen specification and attempt.", finishedAt: now() }, fence);
    return;
  }
  const frozen = spec.spec;
  const attemptId = run0.attemptId;
  if (TERMINAL_RUN_STATES.has(run0.state)) {
    updateJobStrict(job.id, { status: JOB_STATUS[run0.state as keyof typeof JOB_STATUS], lastError: run0.reason?.message ?? null, finishedAt: now(), result: { ...job.result, phase: "settled" } }, fence);
    return;
  }
  if (!updateJobStrict(job.id, { status: "running", startedAt: job.startedAt ?? now() }, fence)) return;
  const timer = setInterval(() => {
    if (!heartbeatJob(job.id, context.workerName, context.owner, context.generation, context.leaseMs)) lost = true;
    if (lease && !lease.renew(Date.now())) lost = true;
  }, context.heartbeatMs ?? 5_000);
  timer.unref?.();

  const currentRun = () => getRun(run0.id)!;
  const stopRequested = () => Boolean(getJob(job.id)?.stopRequested) || currentRun().stopRequested;
  const moveRun = (patch: Parameters<typeof updateRun>[2]) => fenced(() => {
    const run = currentRun();
    if (patch.state && patch.state === run.state) return run;
    const moved = updateRun(run.id, run.revision, patch);
    if (!moved) throw new RiemannDetached("The run moved under this worker.");
    return moved;
  });
  const settle = async (state: "completed" | "refused" | "failed" | "cancelled", why: RiemannError | null, extra: {
    receipt?: Record<string, unknown>; outputArtifact?: () => string; processState?: "exited" | "terminated" | "not-launched";
    /** Domain records written in the same fenced transaction (a benchmark's report and trials). */
    records?: () => void;
  } = {}) => {
    assertLive();
    riemannWrite(() => {
      assertLive();
      extra.records?.();
      const run = currentRun();
      const outputArtifactId = extra.outputArtifact ? extra.outputArtifact() : undefined;
      settleRunRecords({
        run, state, reason: why, processState: extra.processState, outputArtifactId,
        receipt: baseReceipt(run, state, { reason: why, ...(extra.receipt ?? {}) }),
      });
      // The job's terminal CAS is the last statement: if the fence fails, every domain write above rolls back.
      if (!updateJobStrict(job.id, {
        status: JOB_STATUS[state], lastError: state === "completed" ? null : why?.message ?? null, finishedAt: now(),
        result: { ...(getJob(job.id)?.result ?? {}), phase: "settled", outcome: state },
      }, fence)) throw new RiemannDetached();
    });
  };

  let identity: RiemannChildIdentity | null = null;
  let launchToken: string | null = null;
  const dir = attemptDirectory(attemptId);
  const benchmark = frozen.operation === "benchmark";
  /** A frozen-protocol experiment or a computation (its own providers and report schemas); null for every other run. */
  const research = benchmark ? getResearchRun(run0.id) : null;
  /** Restoring a .zre.age runs in this process (the pinned age child, then the inner decode), not in the ZRE provider. */
  const encryptedRestore = frozen.operation === "restore" && frozen.input?.kind === "zre-age";
  const encrypted = frozen.envelope !== null || encryptedRestore;
  /** A pack of a Forensics export reference: the provider reads a private snapshot streamed through the owner. */
  const forensicInput = frozen.input?.kind === "forensic-export";
  /** A restore of a container made from a Forensics export reference. */
  const forensicRestoreRun = (): boolean => {
    if (frozen.operation !== "restore" || !frozen.input) return false;
    const container = getArtifact(frozen.input.artifactId);
    return container !== null && wrappedForensicParent(container) !== null;
  };
  const ageTimeoutMs = Math.min(frozen.budget.maxElapsedSeconds * 1000, AGE_DEFAULT_TIMEOUT_MS);
  let benchPlan: BenchmarkAttemptPlan | null = null;
  let researchPlan: ResearchAttemptPlan | null = null;
  /** The stored input's object stamp at preflight (from this worker, or from the launch intent on re-entry). */
  let inputStamp: string | null = null;
  /** A previous generation already reached finalization: it may have published without adopting. */
  const enteredFinalizing = run0.state === "finalizing";
  /** True when the input is no longer the object preflight verified (rewritten, replaced, touched, linked or gone). */
  const inputDrifted = async (): Promise<boolean> => {
    if (inputStamp === null || !frozen.input) return false;
    const artifact = getArtifact(frozen.input.artifactId);
    if (!artifact) return true;
    return (await fileStamp(forensicInput ? forensicSnapshotPath(dir) : resolveLocator(artifact.locator))) !== inputStamp;
  };
  const driftReason = (stage: Stage | null) => reason("SOURCE_CHANGED", stage, "The input changed after preflight; nothing was published.", { reason: "changed_after_preflight" });
  try {
    assertLive();
    childMayRun = getJob(job.id)?.result.riemannLaunch !== undefined;
    if (currentRun().state === "queued") moveRun({ state: "claimed", stage: null });
    while (!lease) {
      assertLive();
      const held = deps.reserve(job.id, `Riemann ${frozen.operation}`, Date.now(), `worker:${job.id}:${context.owner}:${context.generation}`, fence);
      if (held.admitted) lease = held.lease;
      else if (stopRequested() && !childMayRun) { await settle("cancelled", reason("CANCELLED", null, "Cancelled before launch; nothing ran."), { processState: "not-launched" }); return; }
      else await deps.sleep(deps.pollMs);
    }

    const previous = getJob(job.id)?.result.riemannLaunch as Record<string, unknown> | undefined;
    if (previous === undefined) {
      if (stopRequested()) { await settle("cancelled", reason("CANCELLED", null, "Cancelled before launch; nothing ran."), { processState: "not-launched" }); return; }
      // A spec frozen by a NEWER installation (a queued run left in the database a rollback kept) is never executed as
      // if it were this version's: its schema, or an export profile this version cannot decode, refuses by name
      // before anything is read or launched (P15-T04).
      const foreign = !isSupported("run-spec", frozen.schema) ? unsupportedFormat("run-spec", frozen.schema, "run_spec_unsupported")
        : frozen.profile && !isSupported("profile", frozen.profile.profileId) ? unsupportedFormat("profile", frozen.profile.profileId, "profile_unknown") : null;
      if (foreign) { await settle("refused", reason("FORMAT_UNSUPPORTED", null, foreign.message, foreign.details), { processState: "not-launched" }); return; }
      moveRun({ stage: "preflight" });
      let inputPath: string | null = null;
      if (research) {
        try { researchPlan = planResearchAttempt(run0.id, frozen); }
        catch (error) {
          if (!(error instanceof RiemannContractError)) throw error;
          await settle(error.code === "SOURCE_CHANGED" ? "failed" : "refused", reason(error.code, "preflight", error.message, error.details), { processState: "not-launched" });
          return;
        }
      } else if (benchmark) {
        try { benchPlan = await planBenchmarkAttempt(run0.id, frozen.experimentRevisionId ?? ""); }
        catch (error) {
          if (!(error instanceof RiemannContractError)) throw error;
          // Drift is a changed source (failed); anything else (the held-out guard, a missing record) refuses the run.
          await settle(error.code === "SOURCE_CHANGED" ? "failed" : "refused", reason(error.code, "preflight", error.message, error.details), { processState: "not-launched" });
          return;
        }
      } else {
        const input = frozen.input!;
        const inputArtifact = getArtifact(input.artifactId);
        if (!inputArtifact || inputArtifact.sha256 !== input.sha256) {
          await settle("failed", reason("SOURCE_CHANGED", "preflight", undefined, { reason: "record_mismatch" }), { processState: "not-launched" });
          return;
        }
        if (forensicInput) {
          // The Forensics record still names these bytes; the bytes themselves are verified as the snapshot streams.
          try { assertForensicReferenceCurrent(inputArtifact); }
          catch (error) {
            if (!(error instanceof RiemannContractError)) throw error;
            await settle("failed", reason("SOURCE_CHANGED", "preflight", undefined, { reason: typeof error.details.reason === "string" ? error.details.reason : "reference_unresolved" }), { processState: "not-launched" });
            return;
          }
        }
      }
      if (!research && !benchmark && !forensicInput) {
        const input = frozen.input!;
        const inputArtifact = getArtifact(input.artifactId)!;
        inputPath = resolveLocator(inputArtifact.locator);
        try { inputStamp = (await hashVerifiedFile(inputPath, { byteLength: BigInt(input.byteLength), sha256: input.sha256 })).stamp ?? null; }
        catch (error) {
          await settle("failed", reason("SOURCE_CHANGED", "preflight", undefined, { reason: inputRefusalReason(error) }), { processState: "not-launched" });
          return;
        }
      }
      if (encrypted) {
        // Fresh authorization or nothing: before any byte is compressed or decrypted, this process must hold the run's
        // authorization, still valid and still bound to this identity, operation and input. Never another identity.
        const refusal = await authorizationRefusal();
        if (refusal) { await settle("failed", refusal, { processState: "not-launched" }); return; }
      }
      assertLive();
      // The private roots must exist before the scratch-capacity check reads them. On a fresh installation nothing
      // else may have created data/riemann yet (deploy 244: a zeta computation and every frozen-protocol lane were
      // refused "Scratch filesystem capacity could not be verified" until an upload happened to create it).
      await initializeRiemannStorage();
      let prepared: Awaited<ReturnType<typeof prepareRiemannTask>>;
      try {
        prepared = await deps.prepare({
          jobId: job.id, scratchRoot: riemannRoots().root, profileId: frozen.budget.profileId,
          limits: { rssBytes: Number(frozen.budget.maxRssBytes), scratchBytes: Number(frozen.budget.maxScratchBytes), threads: frozen.budget.threads, timeoutSeconds: frozen.budget.maxElapsedSeconds },
          assertLive,
        });
      } catch (error) {
        if (error instanceof RiemannResourceRefusal) {
          await settle("refused", reason(error.code, "preflight", error.message, error.details), { processState: "not-launched" });
          return;
        }
        throw error;
      }
      merge({ riemannPreparation: prepared });
      if (stopRequested()) { await settle("cancelled", reason("CANCELLED", "preflight", "Cancelled during preparation; nothing ran."), { processState: "not-launched" }); return; }
      // No intent was ever written, so no child of this attempt was ever spawned: a leftover directory from a crash
      // between mkdir and the intent is this attempt's own and is replaced.
      await fs.rm(dir, { recursive: true, force: true });
      await createAttemptDirectory(attemptId);
      if (forensicInput) {
        // Stream the sealed export through its owner into this attempt's private, read-only snapshot. The provider
        // reads the copy; the Forensics archive is only ever read, never linked, opened for writing or handed out.
        try {
          const snapshot = await snapshotForensicExport(getArtifact(frozen.input!.artifactId)!, dir);
          inputPath = snapshot.path;
          inputStamp = snapshot.stamp;
        } catch (error) {
          if (!(error instanceof RiemannContractError)) throw error;
          const code: RiemannErrorCode = error.code === "DISK_FULL" ? "DISK_FULL" : "SOURCE_CHANGED";
          await settle("failed", reason(code, "preflight", undefined, { reason: typeof error.details.reason === "string" ? error.details.reason : null }), { processState: "not-launched" });
          return;
        }
      }
      if (encryptedRestore) { await restoreEncrypted(inputPath!); return; }
      launchToken = randomUUID();
      if (researchPlan) {
        await writeResearchAttempt(dir, researchPlan, {
          attemptId, launchToken, runId: run0.id, implementationCommit: frozen.implementationCommit,
          maxElapsedSeconds: frozen.budget.maxElapsedSeconds, maxRssBytes: Number(frozen.budget.maxRssBytes), maxScratchBytes: Number(frozen.budget.maxScratchBytes),
        });
      } else if (benchPlan) {
        await writeBenchmarkAttempt(dir, benchPlan, {
          attemptId, launchToken, runId: run0.id, implementationCommit: frozen.implementationCommit, maxElapsedSeconds: frozen.budget.maxElapsedSeconds,
        });
      } else {
        const input = frozen.input!;
        const output = frozen.operation === "pack" ? "output.zre" : frozen.operation === "restore" ? "restored.bin" : null;
        await fs.writeFile(path.join(dir, DESCRIPTOR_NAME), `${JSON.stringify({
          schema: "riemann-provider-job/v1", attemptId, launchToken, operation: frozen.operation,
          input: { path: inputPath, sha256: input.sha256, byteLength: input.byteLength },
          codec: frozen.codec ? { codec: frozen.codec.codecId === "zstd/v1" ? "zstd" : "raw", level: frozen.codec.level, chunkRawBytes: frozen.codec.chunkRawBytes } : null,
          limits: { maxExpandedBytes: frozen.budget.maxExpandedBytes },
          output,
          ...(frozen.profile ? { profile: frozen.profile.profileId } : {}),
        })}\n`, { flag: "wx", mode: 0o600 });
      }
      const intent = { attemptId, launchToken, specSha256: spec.sha256, requestedAt: now(), ...(inputStamp ? { inputStamp } : {}) };
      const plan = benchPlan;
      const protocolPlan = researchPlan;
      fenced(() => {
        updateAttempt(attemptId, { launch: intent, processState: "launch-intended" });
        if (!mergeJobResultStrict(job.id, { riemannLaunch: intent }, fence)) throw new RiemannDetached();
        // A held-out access is durable before the child that reads it can exist (and rolls back with the intent).
        if (plan) recordHeldOutAccess(plan, run0.id);
        if (protocolPlan) recordProtocolHeldOutAccess(protocolPlan, run0.id);
        const run = currentRun();
        const stage = benchmark ? "benchmarking" : frozen.operation === "pack" ? "compressing" : "decoding";
        if (!updateRun(run.id, run.revision, { state: "running", stage })) throw new RiemannDetached();
      });
      childMayRun = true;
      try {
        identity = await deps.launch({
          attemptId, attemptDir: dir, launchToken, provider: research ? researchProviderOf(research) : benchmark ? "bench" : "zre",
          budget: { rssBytes: Number(frozen.budget.maxRssBytes), threads: frozen.budget.threads, timeoutSeconds: frozen.budget.maxElapsedSeconds, maxOutputBytes: Number(frozen.budget.maxScratchBytes) },
        });
      } catch (error) {
        if (error instanceof RiemannLaunchError) {
          // The launcher kills any group it started before throwing: no child of this attempt remains.
          childMayRun = false;
          await settle("failed", reason("PROVIDER_UNAVAILABLE", null, error.message), { processState: "exited" });
          return;
        }
        throw error;
      }
      const launched = identity;
      fenced(() => {
        updateAttempt(attemptId, { child: { ...launched }, processState: "running" });
        if (!mergeJobResultStrict(job.id, { riemannChild: { ...launched } }, fence)) throw new RiemannDetached();
      });
    } else {
      // RE-ENTRY: a launch was written ahead, so a child may exist. Observe, reattach or cancel THIS attempt; never
      // launch again.
      if (previous.inProcess === "age-restore") {
        // The decryption ran inside a worker that is gone (its age child died with it or was killed on abort); its
        // authorization went with it. Nothing was published, and nothing is decrypted again under this attempt.
        childMayRun = false;
        await settle("failed", reason("INTERRUPTED", currentRun().stage, `The in-process decryption was interrupted before it finished; nothing was published. ${AUTHORIZE_AGAIN}`), { processState: "exited" });
        return;
      }
      childMayRun = true;
      if (previous.attemptId !== attemptId || previous.specSha256 !== spec.sha256 || typeof previous.launchToken !== "string") {
        throw new RiemannUnresolved("The saved launch identity differs; the provider cannot be assumed absent.");
      }
      launchToken = previous.launchToken;
      inputStamp = typeof previous.inputStamp === "string" ? previous.inputStamp : null;
      identity = parseIdentity(getJob(job.id)?.result.riemannChild) ?? parseIdentity(getAttempt(attemptId)?.child);
      if (!identity) {
        const since = Date.parse(String(previous.requestedAt));
        for (;;) {
          assertLive();
          const record = await readJsonFile(path.join(dir, CHILD_RECORD_NAME));
          if (record && record.launchToken === launchToken && Number.isSafeInteger(record.pid)) {
            const proc = processIdentityOf(record.pid as number);
            identity = { ...proc, pgid: record.pid as number, scope: "systemd", unit: `zb-riemann-${attemptId}`, script: "", scriptSha256: "", attemptDir: dir, launchToken, launchedAt: String(previous.requestedAt), observedMemoryMax: null };
            break;
          }
          if (await readJsonFile(path.join(dir, RESULT_NAME))) {
            identity = { pid: -1, startTicks: null, bootId: null, pgid: -1, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: dir, launchToken, launchedAt: String(previous.requestedAt), observedMemoryMax: null };
            break;
          }
          if (!Number.isFinite(since) || Date.now() - since > deps.startGraceMs) {
            childMayRun = false;
            await settle("failed", reason("INTERRUPTED", null, "The provider never recorded its start after the launch was written; nothing was relaunched."), { processState: "exited" });
            return;
          }
          await deps.sleep(deps.pollMs);
        }
      }
    }

    // OBSERVE the one child of this attempt until it exits, is cancelled or outlives its budget.
    const child = identity!;
    const deadline = (Date.parse(child.launchedAt) || Date.now()) + frozen.budget.maxElapsedSeconds * 1000 + 30_000;
    let lastProcessed = currentRun().processedBytes;
    for (;;) {
      assertLive();
      if (stopRequested()) {
        const outcome = await deps.terminate(child);
        if (outcome === "unresolved") throw new RiemannUnresolved("The provider did not exit after its process group was killed.");
        childMayRun = false;
        // A benchmark child that reached its trial boundary before the kill leaves a report with the remaining cells
        // recorded as cancelled: keep it if, and only if, it verifies.
        const partial = benchmark && !research ? await benchmarkOutput(await readJsonFile(path.join(dir, RESULT_NAME))) : null;
        const partialLocator = partial ? await publishContentAddressed(partial.reportPath, { sha256: partial.reportSha256, byteLength: partial.reportBytes }).catch(() => null) : null;
        // The terminated child's partial declared output: recorded like every other child failure (P15-T06).
        const partialOutput = await disposePartial(false);
        await settle("cancelled", reason("CANCELLED", currentRun().stage, undefined, { partialOutput }), {
          processState: "terminated",
          ...(partial && partialLocator ? { records: () => { benchmarkRecords(partial, partialLocator); }, receipt: benchmarkReceipt(partial) } : {}),
        });
        return;
      }
      if (child.pid <= 0 || !deps.alive(child)) break;
      if (Date.now() > deadline) {
        const outcome = await deps.terminate(child);
        if (outcome === "unresolved") throw new RiemannUnresolved("The provider outlived its wall-time budget and did not exit when killed.");
        childMayRun = false;
        await settle("failed", reason("TIMEOUT", currentRun().stage, undefined, { partialOutput: await disposePartial(false) }), { processState: "terminated" });
        return;
      }
      const progress = await readJsonFile(path.join(dir, PROGRESS_NAME));
      // A byte provider reports processedBytes; a research provider reports `processed` in its run's unit (trials).
      const counter = progress?.processedBytes ?? (research ? progress?.processed : undefined);
      const processed = typeof counter === "string" && /^\d+$/.test(counter) ? Number(counter) : null;
      if (processed !== null && processed > lastProcessed && Number.isSafeInteger(processed)) {
        lastProcessed = processed;
        moveRun({ processedBytes: processed });
      }
      await deps.sleep(deps.pollMs);
    }
    childMayRun = false;
    const result = await readJsonFile(path.join(dir, RESULT_NAME));
    if (!result || result.launchToken !== launchToken) {
      // The provider died without a result (killed scope, OOM): its partial output is recorded, retained (P15-T06).
      await settle("failed", reason("INTERRUPTED", currentRun().stage, undefined, { partialOutput: await disposePartial(false) }), { processState: "exited" });
      return;
    }
    if (research) { await finalizeResearch(result); return; }
    if (benchmark) { await finalizeBenchmark(result); return; }
    const childRss = typeof result.peakRssBytes === "string" && /^\d+$/.test(result.peakRssBytes) ? result.peakRssBytes : null;
    if (result.status === "cancelled") { await settle("cancelled", reason("CANCELLED", currentRun().stage, undefined, { partialOutput: await disposePartial(false) }), { processState: "exited" }); return; }
    if (result.status !== "succeeded") {
      let code = typeof result.code === "string" && result.code in MESSAGES ? result.code as RiemannErrorCode : "INTEGRITY_FAILED";
      let why = typeof result.reason === "string" ? result.reason.slice(0, 64) : null;
      // A child that failed on an input that moved under it failed BECAUSE the source changed.
      if (code !== "SOURCE_CHANGED" && await inputDrifted()) { code = "SOURCE_CHANGED"; why = "changed_after_preflight"; }
      const partialOutput = await disposePartial(code === "DISK_FULL");
      await settle("failed", reason(code, currentRun().stage, undefined, { reason: why, partialOutput }), {
        processState: "exited", receipt: { measurements: { ...emptyMeasurements(), peakRssBytes: childRss } },
      });
      return;
    }
    await finalize(result, childRss);
  } catch (error) {
    if (error instanceof RiemannDetached || lost || !ownsActiveJobLease(job.id, fence)) { keepLease = childMayRun; return; }
    if (childMayRun || error instanceof RiemannUnresolved) {
      keepLease = true;
      try {
        merge({ phase: "PROCESS_UNRESOLVED", detail: "The provider attempt could not be reconciled. Its durable owner and the shared lease are retained; no execution was retried." });
        fenced(() => updateAttempt(attemptId, { processState: "unresolved" }));
      } catch { /* the lease moved; the next owner reconciles */ }
      return;
    }
    const code: RiemannErrorCode = error instanceof RiemannContractError ? error.code : "OUTPUT_ADOPTION_FAILED";
    const stage = currentRun().stage;
    try {
      await settle("failed", reason(code, stage, error instanceof RiemannContractError ? MESSAGES[code] ?? error.message : undefined));
    } catch { /* settlement under a lost fence is the successor's */ }
  } finally {
    clearInterval(timer);
    if (encrypted && !keepLease) {
      let terminal = true;
      try { terminal = TERMINAL_RUN_STATES.has(currentRun().state); } catch { terminal = true; }
      if (terminal) {
        // A settled encrypted run keeps no authority and no compressed plaintext — nor any decrypted, verification
        // or restored copy a killed or superseded predecessor left mid-envelope (P16-T03).
        releaseRunAuthorization(run0.id);
        if (frozen.operation === "pack") await fs.rm(path.join(dir, "output.zre"), { force: true }).catch(() => undefined);
        await removeEnvelopeStaging(dir).catch(() => undefined);
      }
    }
    if ((forensicInput || forensicRestoreRun()) && !keepLease) {
      // The export snapshot, and any unpublished restore of a wrapped export, are plaintext copies of evidence bytes:
      // they live only until the run settles (a published restore was already moved to its content address).
      let terminal = true;
      try { terminal = TERMINAL_RUN_STATES.has(currentRun().state); } catch { terminal = true; }
      if (terminal) {
        await fs.rm(forensicSnapshotPath(dir), { force: true }).catch(() => undefined);
        await fs.rm(path.join(dir, "restored.bin"), { force: true }).catch(() => undefined);
      }
    }
    if (!keepLease) lease?.release();
  }

  /**
   * The attempt's declared output (never anything else): removed on disk pressure, otherwise retained as a diagnostic
   * that only the explicit operator cleanup removes (POST /api/riemann/runs/[id]/cleanup, P15-T06). Plaintext that the
   * settled run removes anyway (an encrypted pack's inner .zre, a wrapped Forensics restore) is removed here, so the
   * receipt says what is actually left.
   */
  async function disposePartial(remove: boolean): Promise<"removed" | "retained" | "none"> {
    const name = frozen.operation === "pack" ? "output.zre" : frozen.operation === "restore" ? "restored.bin" : null;
    if (!name) return "none";
    const file = path.join(dir, name);
    const present = await fs.lstat(file).then(() => true, () => false);
    if (!present) return "none";
    const plaintext = (name === "output.zre" && encrypted) || (name === "restored.bin" && forensicRestoreRun());
    if (!remove && !plaintext) return "retained";
    await fs.rm(file, { force: true });
    return "removed";
  }

  /** A publication that failed: DISK_FULL (partial removed) or OUTPUT_ADOPTION_FAILED (partial retained). */
  function publishFailure(error: unknown, stage: Stage, details: RiemannError["details"] = {}): RiemannError {
    return isDiskFull(error)
      ? reason("DISK_FULL", stage, undefined, { reason: "publish_no_space", ...details })
      : reason("OUTPUT_ADOPTION_FAILED", stage, undefined, details);
  }

  /** Null when this process holds a usable authorization for the run; otherwise the typed refusal. */
  async function authorizationRefusal(): Promise<RiemannError | null> {
    const held = runAuthorization(run0!.id);
    const operation = frozen.operation === "pack" ? "pack" : "restore";
    if (!held || held.identityId !== frozen.decryptionIdentityId || held.operation !== operation || held.inputSha256 !== frozen.input!.sha256) {
      return reason("KEY_UNAVAILABLE", "preflight", undefined, { reason: "authorization_not_held" });
    }
    try {
      await resolveIdentityHandle(held.handle, { identityId: held.identityId, operation, inputSha256: frozen.input!.sha256 });
      return null;
    } catch (error) {
      if (!(error instanceof RiemannContractError)) throw error;
      releaseRunAuthorization(run0!.id);
      return reason(error.code, "preflight", MESSAGES[error.code] ?? error.message, { reason: typeof error.details.reason === "string" ? error.details.reason : null });
    }
  }

  /** An AbortSignal that fires when a stop is requested or this worker loses the job. */
  function stopSignal(): { signal: AbortSignal; done: () => void } {
    const controller = new AbortController();
    const poll = setInterval(() => {
      try { if (lost || stopRequested()) controller.abort(); } catch { controller.abort(); }
    }, Math.max(deps.pollMs, 50));
    poll.unref?.();
    return { signal: controller.signal, done: () => clearInterval(poll) };
  }

  /**
   * ENCRYPTED EXPORT (04 §4 export path 5–7): the verified inner .zre is encrypted to exactly the frozen recipients,
   * decrypted again with the recovery identity and verified in full (crypto/envelope-server encryptZre) — and only
   * then published as a "zre-age" artifact. The compressed plaintext is deleted whatever happens, the authorization
   * is revoked as soon as the step ends, and a failure keeps its own code with nothing published.
   */
  async function finalizeEnvelope(outFile: string, inner: { sha256: string; byteLength: bigint }, measurements: Measurements, summary: Record<string, unknown>): Promise<void> {
    const input = frozen.input!;
    const envelopeSpec = frozen.envelope!;
    // Until a ciphertext exists, the record names the frozen spec's profile; a published one names the profile its
    // own header derives (encryptZre verifies the two are equal before returning).
    const record = { profileId: envelopeSpec.profileId ?? AGE_PROFILE_ID, decryptionIdentityId: frozen.decryptionIdentityId, recipientIds: [...envelopeSpec.recipientIds], innerSha256: inner.sha256, innerBytes: toCount(inner.byteLength) };
    // Observed so far: the inner container verified and restored the source; the envelope has not run.
    const innerEvidence: VerificationEvidence = {
      integrity: "passed", envelopeAuthentication: "not_run", authorSignature: "not_applicable",
      bitExactRoundTrip: "passed", externalProof: "not_applicable", localProof: "not_applicable",
    };
    const failWith = async (code: RiemannErrorCode, evidence: VerificationEvidence, details: RiemannError["details"] = {}, extra: Record<string, unknown> = {}) => {
      await settle(code === "CANCELLED" ? "cancelled" : "failed", reason(code, "encrypting", MESSAGES[code], details), {
        processState: "exited", receipt: { evidence, measurements, envelope: { ...record, ...extra } },
      });
    };
    moveRun({ stage: "encrypting" });
    const held = runAuthorization(run0!.id);
    if (!held || held.identityId !== frozen.decryptionIdentityId || held.operation !== "pack" || held.inputSha256 !== input.sha256) {
      await fs.rm(outFile, { force: true }).catch(() => undefined);
      await failWith("KEY_UNAVAILABLE", innerEvidence, { reason: "authorization_not_held" });
      return;
    }
    const recipients = envelopeSpec.recipientIds.map((id) => getRecipient(id));
    const watch = stopSignal();
    let outcome: Awaited<ReturnType<typeof encryptZre>>;
    try {
      if (recipients.some((r) => r === null)) {
        outcome = { ok: false, code: "RECIPIENT_INVALID", message: MESSAGES.RECIPIENT_INVALID!, details: { reason: "recipient_unknown" }, evidence: innerEvidence, cleanup: "removed" };
      } else {
        outcome = await encryptZre({
          zrePath: outFile, stagingDir: dir, recipients: recipients.map((r) => r!.recipient), profileId: record.profileId,
          recovery: { identityId: held.identityId, handle: held.handle }, sourceSha256: input.sha256,
          limits: { maxOriginalBytes: BigInt(frozen.budget.maxExpandedBytes) }, timeoutMs: ageTimeoutMs, signal: watch.signal,
        });
      }
    } finally {
      watch.done();
      releaseRunAuthorization(run0!.id);
      await fs.rm(outFile, { force: true }).catch(() => undefined);
    }
    assertLive();
    if (!outcome.ok) {
      await failWith(outcome.code, outcome.evidence, outcome.details, { cleanup: outcome.cleanup });
      return;
    }
    measurements.innerBytes = outcome.innerBytes;
    measurements.ciphertextBytes = outcome.ciphertextBytes;
    moveRun({ stage: "publishing" });
    const cipher = { sha256: outcome.ciphertextSha256, byteLength: BigInt(outcome.ciphertextBytes) };
    let locator: string;
    try { locator = await publishContentAddressed(outcome.ciphertextPath, cipher); }
    catch (error) {
      await fs.rm(outcome.ciphertextPath, { force: true }).catch(() => undefined);
      await failWith(isDiskFull(error) ? "DISK_FULL" : "OUTPUT_ADOPTION_FAILED", outcome.evidence, { partialOutput: "removed" });
      return;
    }
    const byRecipient = new Map(recipients.map((r) => [r!.recipient, r!.recipientId]));
    const done = outcome;
    await settle("completed", null, {
      processState: "exited",
      outputArtifact: () => insertArtifact({ sha256: cipher.sha256, byteLength: cipher.byteLength, kind: "zre-age", locator, parents: [input.artifactId] }).artifactId,
      receipt: {
        evidence: done.evidence, measurements,
        output: { sha256: cipher.sha256, byteLength: done.ciphertextBytes, kind: "zre-age" },
        envelope: {
          ...record, profileId: done.profileId, innerSha256: done.innerSha256, innerBytes: done.innerBytes,
          ciphertextSha256: done.ciphertextSha256, ciphertextBytes: done.ciphertextBytes,
          recipients: done.recipients.map((r) => ({ recipientId: byRecipient.get(r.recipient) ?? null, fingerprint: r.fingerprint })),
          provider: done.provider,
        },
        provider: summary,
        ...(forensicInput ? { forensicWrapper: forensicWrapperLineage(input, { kind: "zre-age", sha256: cipher.sha256, byteLength: done.ciphertextBytes, innerSha256: done.innerSha256, innerBytes: done.innerBytes, codec: frozen.codec }) } : {}),
      },
    });
  }

  /**
   * RESTORE OF A .zre.age (04 §4 restore path), in this process: the pinned age decrypts with the authorized identity
   * into the attempt's private staging, the inner container is decoded and verified in full, the restored file is
   * re-hashed from disk (and compared to the recorded original when lineage names one) — and only then published as
   * a NEW "restored-file" artifact. On any failure nothing is published and the staging directory is left empty.
   */
  async function restoreEncrypted(inputPath: string): Promise<void> {
    const input = frozen.input!;
    const lineage = envelopeLineage(getArtifact(input.artifactId)!);
    const base = {
      decryptionIdentityId: frozen.decryptionIdentityId,
      ciphertextSha256: input.sha256, ciphertextBytes: input.byteLength, expectedOriginalSha256: lineage?.sha256 ?? null,
    };
    const held = runAuthorization(run0!.id);
    if (!held || held.identityId !== frozen.decryptionIdentityId || held.operation !== "restore" || held.inputSha256 !== input.sha256) {
      await settle("failed", reason("KEY_UNAVAILABLE", "preflight", undefined, { reason: "authorization_not_held" }), { processState: "not-launched" });
      return;
    }
    launchToken = randomUUID();
    const intent = { attemptId, launchToken, specSha256: spec!.sha256, requestedAt: now(), inProcess: "age-restore" };
    fenced(() => {
      updateAttempt(attemptId, { launch: intent, processState: "running" });
      if (!mergeJobResultStrict(job.id, { riemannLaunch: intent }, fence)) throw new RiemannDetached();
      const run = currentRun();
      if (!updateRun(run.id, run.revision, { state: "running", stage: "decrypting" })) throw new RiemannDetached();
    });
    const watch = stopSignal();
    const t0 = process.hrtime.bigint();
    let outcome: Awaited<ReturnType<typeof decryptAndRestore>>;
    try {
      outcome = await decryptAndRestore({
        agePath: inputPath, stagingDir: dir, identityId: held.identityId, handle: held.handle,
        expectedSourceSha256: lineage?.sha256 ?? null, limits: { maxOriginalBytes: BigInt(frozen.budget.maxExpandedBytes) },
        timeoutMs: ageTimeoutMs, signal: watch.signal,
      });
    } finally {
      watch.done();
      releaseRunAuthorization(run0!.id);
    }
    const measurements: Measurements = {
      ...emptyMeasurements(), ciphertextBytes: input.byteLength,
      decodeNanoseconds: (process.hrtime.bigint() - t0).toString(10),
      timingScope: "decode: worker in-process age decryption, full inner verification decode and restored-file hash",
    };
    // The profile is the one the ciphertext's own header derives (all X25519 → age-x25519/v1, all mlkem768x25519 →
    // age-mlkem768x25519/v1), never a claim; a header that derives none (mixed, unknown, malformed) records null.
    const record = { profileId: outcome.profileId ?? null, ...base };
    assertLive();
    if (!outcome.ok) {
      // A wrapped Forensics export that failed here still reports its rows: whatever the envelope showed, the parent
      // equality and the original verifier did not run, so the bundle is not valid.
      const wrapped = lineage ? wrappedForensicParent(getArtifact(input.artifactId)!) : null;
      const forensicRestore = wrapped ? forensicRestoreRecord({ parent: wrapped, envelopeAuthentication: outcome.evidence.envelopeAuthentication, restored: null, verifier: null, verifierIdentity: await forensicVerifierIdentity() }) : null;
      await settle(outcome.code === "CANCELLED" ? "cancelled" : "failed", reason(outcome.code, "decrypting", MESSAGES[outcome.code] ?? outcome.message, outcome.details), {
        processState: "exited", receipt: { evidence: outcome.evidence, measurements, envelope: { ...record, cleanup: outcome.cleanup }, ...(forensicRestore ? { forensicRestore } : {}) },
      });
      return;
    }
    measurements.innerBytes = outcome.innerBytes;
    const restored = { sha256: outcome.restoredSha256, byteLength: BigInt(outcome.restoredBytes) };
    const forensicParent = lineage ? wrappedForensicParent(getArtifact(input.artifactId)!) : null;
    let forensicRestore: Record<string, unknown> | null = null;
    if (forensicParent) {
      moveRun({ state: "finalizing", stage: "verifying" });
      const gate = await forensicGate(outcome.restoredPath, restored, forensicParent, outcome.evidence.envelopeAuthentication, { evidence: outcome.evidence, measurements, envelope: record });
      if (!gate) return;
      forensicRestore = gate;
      moveRun({ stage: "publishing" });
    } else moveRun({ state: "finalizing", stage: "publishing" });
    let locator: string;
    try { locator = await publishContentAddressed(outcome.restoredPath, restored); }
    catch (error) {
      await fs.rm(outcome.restoredPath, { force: true }).catch(() => undefined);
      await settle("failed", publishFailure(error, "publishing", { partialOutput: "removed" }), { processState: "exited", receipt: { evidence: outcome.evidence, measurements, envelope: record } });
      return;
    }
    const done = outcome;
    await settle("completed", null, {
      processState: "exited",
      outputArtifact: () => insertArtifact({ sha256: restored.sha256, byteLength: restored.byteLength, kind: "restored-file", locator, parents: [input.artifactId] }).artifactId,
      receipt: {
        evidence: done.evidence, measurements,
        output: { sha256: restored.sha256, byteLength: done.restoredBytes, kind: "restored-file" },
        envelope: { ...record, innerSha256: done.innerSha256, innerBytes: done.innerBytes, provider: done.provider },
        ...(forensicRestore ? { forensicRestore } : {}),
      },
    });
  }

  /**
   * P12-T05/T06: a restored file whose container was made from a Forensics export is checked BEFORE publication, in
   * the attempt's quarantine: (1) byte-exact equality with the parent export's recorded SHA-256 and length, then (2)
   * the EXISTING Forensics offline verifier on exactly those bytes. Only both passing returns the receipt record;
   * anything else settles the run with all three results, removes the restored bytes and publishes nothing. The
   * envelope's authentication (when there was one) is reported as its own row and never stands in for (1) or (2).
   */
  async function forensicGate(
    restoredPath: string, restored: { sha256: string; byteLength: bigint }, parent: NonNullable<ReturnType<typeof wrappedForensicParent>>,
    envelopeAuthentication: VerificationEvidence["envelopeAuthentication"], receipt: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const identity = await forensicVerifierIdentity();
    const observed = { sha256: restored.sha256, byteLength: toCount(restored.byteLength) };
    const refuse = async (state: "failed" | "cancelled", why: RiemannError, verifier: OriginalVerifierOutcome | null, restoredSeen: typeof observed | null) => {
      await fs.rm(restoredPath, { force: true }).catch(() => undefined);
      const forensicRestore = forensicRestoreRecord({ parent, envelopeAuthentication, restored: restoredSeen, verifier, verifierIdentity: identity });
      await settle(state, { ...why, details: { ...why.details, partialOutput: "removed" } }, { processState: "exited", receipt: { ...receipt, forensicRestore } });
    };
    if (observed.sha256 !== parent.sha256 || observed.byteLength !== parent.byteLength) {
      await refuse("failed", reason("INTEGRITY_FAILED", "verifying", "The restored bytes are not byte-identical to the parent Forensics export; nothing was published.", { reason: "parent_hash_mismatch" }), null, observed);
      return null;
    }
    assertLive();
    const watch = stopSignal();
    let verifier: OriginalVerifierOutcome;
    try { verifier = await deps.forensicVerifier(restoredPath, parent.sha256, watch.signal); }
    finally { watch.done(); }
    assertLive();
    if (verifier.state === "cancelled" || (verifier.state !== "passed" && stopRequested())) {
      await refuse("cancelled", reason("CANCELLED", "verifying", "Cancelled while the original Forensics verifier ran; nothing was published."), verifier, observed);
      return null;
    }
    if (verifier.state === "unavailable") {
      await refuse("failed", reason("PROVIDER_UNAVAILABLE", "verifying", "The original Forensics verifier could not run, so the restored bundle was not published.", { reason: "forensic_verifier_unavailable" }), verifier, observed);
      return null;
    }
    if (verifier.state !== "passed") {
      await refuse("failed", reason("INTEGRITY_FAILED", "verifying", "The original Forensics verifier rejected the restored bundle; nothing was published.", { reason: "forensic_verifier_rejected" }), verifier, observed);
      return null;
    }
    // The verifier read the staged file; it must still be exactly the bytes compared above before it is published.
    try { await hashVerifiedFile(restoredPath, { byteLength: restored.byteLength, sha256: restored.sha256 }); }
    catch {
      await refuse("failed", reason("INTEGRITY_FAILED", "verifying", "The restored bundle changed after verification; nothing was published.", { reason: "changed_after_verification" }), verifier, observed);
      return null;
    }
    return forensicRestoreRecord({ parent, envelopeAuthentication, restored: observed, verifier, verifierIdentity: identity });
  }

  /** The child's report and trials, verified against the frozen experiment, or null (absent, foreign or unverifiable). */
  async function benchmarkOutput(result: Record<string, unknown> | null): Promise<VerifiedBenchmarkOutput | null> {
    if (!result || result.launchToken !== launchToken) return null;
    try { return await verifyBenchmarkOutput(dir, frozen.experimentRevisionId ?? "", result.reportSha256, run0!.id); }
    catch { return null; }
  }

  /** Inside the settling transaction: the published report's artifact record, every trial, and their link. */
  function benchmarkRecords(output: VerifiedBenchmarkOutput, locator: string): string {
    const artifact = insertArtifact({ sha256: output.reportSha256, byteLength: output.reportBytes, kind: "benchmark-report", locator });
    insertTrials(run0!.id, output.trials as unknown as Record<string, unknown>[]);
    insertBenchmarkReport({ runId: run0!.id, artifactId: artifact.artifactId, trialsSha256: output.trialsSha256, trialCount: output.trials.length });
    return artifact.artifactId;
  }

  function benchmarkReceipt(output: VerifiedBenchmarkOutput): Record<string, unknown> {
    const trials = output.trials;
    const roundTripFailed = trials.some((t) => t.outcome === "failed" && (t.reason?.code === "restoration_mismatch" || t.reason?.code === "independent_verification"));
    const anyOk = trials.some((t) => t.outcome === "ok");
    const outcomes: Record<string, number> = {};
    for (const t of trials) outcomes[t.outcome] = (outcomes[t.outcome] ?? 0) + 1;
    // The evaluated files' bytes, each counted once.
    const inputBytes = toCount([...new Map(trials.map((t) => [t.fileId, BigInt(t.inputBytes)])).values()].reduce((sum, b) => sum + b, BigInt(0)));
    const evidence: VerificationEvidence = {
      integrity: "passed", envelopeAuthentication: "not_applicable", authorSignature: "not_applicable",
      bitExactRoundTrip: roundTripFailed ? "failed" : anyOk ? "passed" : "not_run", externalProof: "not_applicable", localProof: "not_applicable",
    };
    return {
      evidence,
      measurements: { ...emptyMeasurements(), inputBytes, timingScope: output.report.timingScope },
      benchmark: {
        experimentRevisionId: frozen.experimentRevisionId, datasetRevisionId: frozen.datasetRevisionId,
        manifestSha256: output.report.dataset.manifestSha256, reportSha256: output.reportSha256, trialsSha256: output.trialsSha256,
        trialCount: trials.length, outcomes, truncated: output.report.truncated, truncation: output.report.truncation,
        heldOut: output.report.dataset.heldOut,
      },
    };
  }

  async function finalizeBenchmark(result: Record<string, unknown>): Promise<void> {
    moveRun({ state: "finalizing", stage: "verifying" });
    const output = await benchmarkOutput(result);
    assertLive();
    const exitCode = typeof result.exitCode === "number" ? result.exitCode : null;
    const code = typeof result.code === "string" ? result.code : null;
    const message = typeof result.message === "string" && result.message ? result.message.slice(0, 300) : undefined;
    const why = typeof result.reason === "string" ? result.reason.slice(0, 64) : null;
    if (!output) {
      // No report, or one that does not verify: nothing is published and no trial is recorded.
      if (typeof result.reportSha256 === "string") {
        await settle("failed", reason("INTEGRITY_FAILED", "verifying", "The benchmark report failed verification; nothing was published."), { processState: "exited" });
        return;
      }
      const mapped: RiemannErrorCode = code === "CANCELLED" ? "CANCELLED"
        : code !== null && (["SOURCE_CHANGED", "PROVIDER_UNAVAILABLE", "SPEC_INVALID", "PAYLOAD_LIMIT", "RESOURCE_UNAVAILABLE", "OUTPUT_ADOPTION_FAILED"] as string[]).includes(code) ? code as RiemannErrorCode
          : "INTERRUPTED";
      await settle(mapped === "CANCELLED" ? "cancelled" : "failed", reason(mapped, "benchmarking", message, { reason: why, exitCode }), { processState: "exited" });
      return;
    }
    moveRun({ stage: "publishing" });
    let locator: string;
    try { locator = await publishContentAddressed(output.reportPath, { sha256: output.reportSha256, byteLength: output.reportBytes }); }
    catch (error) { await settle("failed", publishFailure(error, "publishing")); return; }
    const receipt = benchmarkReceipt(output);
    const complete = result.ok === true && exitCode === 0 && !output.report.truncated;
    if (complete) {
      await settle("completed", null, { processState: "exited", receipt, outputArtifact: () => benchmarkRecords(output, locator) });
      return;
    }
    // Truncated or stopped: every planned cell is still in the report (the unrun ones as cancelled); keep them.
    const truncation = output.report.truncation?.code ?? why;
    const stateFor = truncation === "cancel_requested" || code === "CANCELLED" ? "cancelled" : "failed";
    const reasonCode: RiemannErrorCode = stateFor === "cancelled" ? "CANCELLED" : truncation === "budget_wall_clock" ? "TIMEOUT" : "RESOURCE_UNAVAILABLE";
    await settle(stateFor, reason(reasonCode, "benchmarking", message, { reason: truncation ?? null, exitCode }), {
      processState: "exited", receipt, records: () => { benchmarkRecords(output, locator); },
    });
  }

  /** The research child's report and records, verified against the frozen records, or null. */
  async function researchOutput(result: Record<string, unknown> | null): Promise<VerifiedResearchOutput | null> {
    if (!result || result.launchToken !== launchToken) return null;
    try { return await verifyResearchOutput(dir, run0!.id, result.reportSha256); }
    catch { return null; }
  }

  /** Inside the settling transaction: the published report's artifact record, every record, and their link. */
  function researchRecords(output: VerifiedResearchOutput, locator: string): string {
    const artifact = insertArtifact({ sha256: output.reportSha256, byteLength: output.reportBytes, kind: "benchmark-report", locator });
    insertResearchRecords(run0!.id, output.records);
    insertResearchReport({ runId: run0!.id, artifactId: artifact.artifactId, reportSchema: output.reportSchema, recordsSha256: output.recordsSha256, recordCount: output.records.length });
    return artifact.artifactId;
  }

  async function finalizeResearch(result: Record<string, unknown>): Promise<void> {
    moveRun({ state: "finalizing", stage: "verifying" });
    const output = await researchOutput(result);
    assertLive();
    const exitCode = typeof result.exitCode === "number" ? result.exitCode : null;
    const code = typeof result.code === "string" ? result.code : null;
    const message = typeof result.message === "string" && result.message ? result.message.slice(0, 300) : undefined;
    const why = typeof result.reason === "string" ? result.reason.slice(0, 64) : null;
    if (!output) {
      // No report, or one that does not verify: nothing is published and no record is kept.
      if (typeof result.reportSha256 === "string") {
        await settle("failed", reason("INTEGRITY_FAILED", "verifying", "The research report failed verification; nothing was published."), { processState: "exited" });
        return;
      }
      const mapped: RiemannErrorCode = code !== null && (["SPEC_INVALID", "RESOURCE_UNAVAILABLE", "PROVIDER_UNAVAILABLE"] as string[]).includes(code) ? code as RiemannErrorCode : "INTERRUPTED";
      await settle("failed", reason(mapped, "benchmarking", message, { reason: why, exitCode }), { processState: "exited" });
      return;
    }
    moveRun({ stage: "publishing" });
    let locator: string;
    try { locator = await publishContentAddressed(output.reportPath, { sha256: output.reportSha256, byteLength: output.reportBytes }); }
    catch (error) { await settle("failed", publishFailure(error, "publishing")); return; }
    const receipt = researchReceipt(output, research!);
    // The counter now states what the verified report recorded (trials or zeros), as its own total.
    moveRun({ processedBytes: output.records.length, totalBytes: output.records.length });
    const complete = result.ok === true && exitCode === 0 && output.report.outcome !== "truncated";
    if (complete) {
      await settle("completed", null, { processState: "exited", receipt, outputArtifact: () => researchRecords(output, locator) });
      return;
    }
    // Truncated by its budget: the verified partial report and its records are kept; the run is not complete.
    const reasonCode: RiemannErrorCode = why === "wall_budget" ? "TIMEOUT" : "RESOURCE_UNAVAILABLE";
    await settle("failed", reason(reasonCode, "benchmarking", message, { reason: why, exitCode }), {
      processState: "exited", receipt, records: () => { researchRecords(output, locator); },
    });
  }

  async function finalize(result: Record<string, unknown>, childRss: string | null): Promise<void> {
    moveRun({ state: "finalizing", stage: "verifying" });
    const input = frozen.input!;
    const inputArtifact = getArtifact(input.artifactId)!;
    const inputPath = forensicInput ? forensicSnapshotPath(dir) : resolveLocator(inputArtifact.locator);
    const evidence: VerificationEvidence = {
      integrity: "not_run", envelopeAuthentication: frozen.envelope ? "not_run" : "not_applicable", authorSignature: "not_applicable",
      bitExactRoundTrip: "not_run", externalProof: "not_applicable", localProof: "not_applicable",
    };
    const measurements: Measurements = { ...emptyMeasurements(), inputBytes: input.byteLength, peakRssBytes: childRss };
    const summary = (result.summary ?? {}) as Record<string, unknown>;
    const fail = async (code: RiemannErrorCode, message?: string) => {
      evidence.integrity = code === "INTEGRITY_FAILED" ? "failed" : evidence.integrity;
      if (evidence.bitExactRoundTrip === "not_run" && code === "INTEGRITY_FAILED") evidence.bitExactRoundTrip = "failed";
      await settle("failed", reason(code, "verifying", message), { processState: "exited", receipt: { evidence, measurements } });
    };
    const failWith = async (why: RiemannError) => {
      await settle("failed", why, { processState: "exited", receipt: { evidence, measurements } });
    };
    /** Decode `file` here, in the worker, hashing the restored bytes; nothing from the child is trusted. */
    const decodeHere = async (file: string, sink?: (bytes: Uint8Array) => void, container?: { hash: ReturnType<typeof createHash>; bytes: bigint }) => {
      const hash = createHash("sha256");
      let bytes = BigInt(0);
      const t0 = process.hrtime.bigint();
      const source = container
        ? (async function* () { for await (const chunk of fileBytes(file)) { container.hash.update(chunk); container.bytes += BigInt(chunk.length); yield chunk; } })()
        : fileBytes(file);
      const verification = await decodeZre(source, {
        limits: { maxOriginalBytes: BigInt(frozen.budget.maxExpandedBytes) },
        sink: (chunk) => { hash.update(chunk); bytes += BigInt(chunk.length); sink?.(chunk); },
      });
      return { verification, sha256: hash.digest("hex"), bytes, nanoseconds: process.hrtime.bigint() - t0 };
    };
    /**
     * Decode a profile file HERE (docs/riemann/11): the whole file in memory (bounded by the admission's limits), the
     * profile decoder's every check, the restored bytes hashed independently. Shaped like decodeHere's result.
     */
    const decodeProfileHere = async (file: string, container?: { hash: ReturnType<typeof createHash>; bytes: bigint }) => {
      const t0 = process.hrtime.bigint();
      const parts: Buffer[] = [];
      for await (const chunk of fileBytes(file)) { container?.hash.update(chunk); if (container) container.bytes += BigInt(chunk.length); parts.push(Buffer.from(chunk)); }
      const whole = Buffer.concat(parts);
      const decoded = await decodeAdaptivePcmProfile(new Uint8Array(whole.buffer, whole.byteOffset, whole.length), { maxStreamBytes: profileStreamBound(BigInt(frozen.budget.maxExpandedBytes)) });
      if (BigInt(decoded.restored.length) > BigInt(frozen.budget.maxExpandedBytes)) throw new RiemannContractError("DECODE_LIMIT", "The restored file exceeds the admitted limit.", { reason: "original_bytes_quota" });
      const sha256 = createHash("sha256").update(decoded.restored).digest("hex");
      return {
        verification: { originalSha256: decoded.restoredSha256 }, sha256, bytes: BigInt(decoded.restored.length), nanoseconds: process.hrtime.bigint() - t0,
        profile: { candidate: decoded.candidate, streamBytes: toCount(decoded.streamBytes), streamSha256: decoded.streamSha256 },
      };
    };
    const profileReceipt = (result: object) => {
      const decoded = result as { profile?: { candidate: unknown; streamBytes: string; streamSha256: string } };
      return frozen.profile ? {
      profile: {
        profileId: frozen.profile.profileId, admissionId: frozen.profile.admissionId, mode: frozen.profile.mode, formatVersion: frozen.profile.formatVersion,
        contract: frozen.profile.contract, transformId: frozen.profile.transformId, restoresTo: frozen.profile.restoresTo,
        ...(decoded.profile ? { candidate: decoded.profile.candidate, streamBytes: decoded.profile.streamBytes, streamSha256: decoded.profile.streamSha256 } : {}),
        verifiedBy: "worker in-process profile decode (lib/riemann/profiles/adaptive-pcm.ts)",
      },
    } : {};
    };
    /**
     * The staged output failed its single-regular-file check. On a run a previous generation left "finalizing", that
     * is an interrupted publication (the object may exist without a record): never success, and the attempt's own
     * extra hard link to the object is released so the address can be adopted later by a fresh, fully verified run.
     */
    const stagedOutputLost = async (file: string, error: unknown): Promise<boolean> => {
      if (!enteredFinalizing) return false;
      const observed = inputRefusalReason(error);
      let partialOutput = "none";
      if (observed === "hard_linked") { await fs.unlink(file).catch(() => undefined); partialOutput = "released"; }
      else if (await fs.lstat(file).then(() => true, () => false)) partialOutput = "retained";
      await failWith(reason("OUTPUT_ADOPTION_FAILED", "publishing",
        "Finalization was interrupted between publication and adoption; the unadopted object is not a result and nothing was adopted.",
        { reason: "finalize_interrupted", observed, partialOutput }));
      return true;
    };
    // The input must still be the object preflight verified, before anything here reads or trusts it.
    if (await inputDrifted()) { await failWith(driftReason("verifying")); return; }

    if (frozen.operation === "pack") {
      const outFile = path.join(dir, "output.zre");
      const declared = (result.output as { byteLength?: unknown } | null)?.byteLength;
      if (typeof declared !== "string" || !/^\d+$/.test(declared)) { await fail("INTEGRITY_FAILED", "The provider's output record is malformed; nothing was published."); return; }
      const bound = frozen.profile
        ? profileFileBound(BigInt(input.byteLength), Number(frozen.codec!.chunkRawBytes))
        : maxInnerBytes(FORMAT_MANIFEST_MAX_BYTES, expectedChunkCount(BigInt(input.byteLength), Number(frozen.codec!.chunkRawBytes)), BigInt(input.byteLength));
      if (BigInt(declared) > bound) { await fail("INTEGRITY_FAILED", "The container is larger than the format allows for its source; nothing was published."); return; }
      let produced;
      try { produced = await hashVerifiedFile(outFile, { byteLength: BigInt(declared), sha256: null }); }
      catch (error) {
        if (await stagedOutputLost(outFile, error)) return;
        await fail("INTEGRITY_FAILED", "The provider's output is not the single regular file it declared; nothing was published.");
        return;
      }
      assertLive();
      let decoded: Awaited<ReturnType<typeof decodeProfileHere>> | Awaited<ReturnType<typeof decodeHere>>;
      try { decoded = frozen.profile ? await decodeProfileHere(outFile) : await decodeHere(outFile); }
      catch (error) { await fail(error instanceof RiemannContractError && error.code === "DECODE_LIMIT" ? "DECODE_LIMIT" : "INTEGRITY_FAILED"); return; }
      assertLive();
      evidence.integrity = "passed";
      // THE PUBLICATION GATE: the restored digest and length must equal the frozen source identity.
      if (decoded.sha256 !== input.sha256 || decoded.bytes !== BigInt(input.byteLength) || decoded.verification.originalSha256 !== input.sha256) {
        evidence.bitExactRoundTrip = "failed";
        await fail("INTEGRITY_FAILED", "The decoded container does not reproduce the source bytes; nothing was published.");
        return;
      }
      evidence.bitExactRoundTrip = "passed";
      measurements.innerBytes = toCount(produced.byteLength);
      measurements.encodeNanoseconds = typeof result.elapsedNanoseconds === "string" && /^\d+$/.test(result.elapsedNanoseconds) ? result.elapsedNanoseconds : null;
      measurements.decodeNanoseconds = decoded.nanoseconds.toString(10);
      measurements.timingScope = frozen.profile
        ? "encode: provider child wall time from start to result (selection, transform and container); decode: worker in-process profile decode of the produced file"
        : "encode: provider child wall time from start to result; decode: worker in-process verification decode of the produced container";
      if (await inputDrifted()) { await failWith(driftReason("verifying")); return; }
      if (frozen.envelope) { await finalizeEnvelope(outFile, produced, measurements, summary); return; }
      moveRun({ stage: "publishing" });
      let locator: string;
      try { locator = await publishContentAddressed(outFile, produced); }
      catch (error) {
        const full = isDiskFull(error);
        if (full) await fs.rm(outFile, { force: true }).catch(() => undefined);
        await failWith(publishFailure(error, "publishing", { partialOutput: full ? "removed" : "retained" }));
        return;
      }
      const packed = decoded;
      await settle("completed", null, {
        processState: "exited",
        outputArtifact: () => {
          const record = insertArtifact({ sha256: produced.sha256, byteLength: produced.byteLength, kind: "zre", locator, parents: [input.artifactId] });
          if (frozen.profile) {
            insertProfileArtifact({ artifactId: record.artifactId, profileId: frozen.profile.profileId, admissionId: frozen.profile.admissionId, runId: run0!.id,
              sourceArtifactId: input.artifactId, sourceSha256: input.sha256, sourceBytes: input.byteLength });
          }
          return record.artifactId;
        },
        receipt: {
          ...profileReceipt(packed),
          evidence, measurements, output: { sha256: produced.sha256, byteLength: toCount(produced.byteLength), kind: "zre" }, provider: summary,
          ...(forensicInput ? { forensicWrapper: forensicWrapperLineage(input, { kind: "zre", sha256: produced.sha256, byteLength: toCount(produced.byteLength), innerSha256: produced.sha256, innerBytes: toCount(produced.byteLength), codec: frozen.codec }) } : {}),
        },
      });
      return;
    }

    // verify / restore: the input container is decoded again HERE; the child's claim is only a cross-check. The
    // container bytes decoded are hashed as they stream: they must be the input's recorded bytes, not whatever is
    // at the path now.
    let decoded: Awaited<ReturnType<typeof decodeProfileHere>> | Awaited<ReturnType<typeof decodeHere>>;
    const container = { hash: createHash("sha256"), bytes: BigInt(0) };
    try { decoded = frozen.profile ? await decodeProfileHere(inputPath, container) : await decodeHere(inputPath, undefined, container); }
    catch (error) {
      if (await inputDrifted()) { await failWith(driftReason("verifying")); return; }
      await fail(error instanceof RiemannContractError && (error.code === "DECODE_LIMIT" || error.code === "FORMAT_UNSUPPORTED") ? error.code : "INTEGRITY_FAILED");
      return;
    }
    if (container.hash.digest("hex") !== input.sha256 || container.bytes !== BigInt(input.byteLength) || await inputDrifted()) {
      await failWith(reason("SOURCE_CHANGED", "verifying", "The input's bytes differ from its record; nothing was published.", { reason: "digest_mismatch" }));
      return;
    }
    assertLive();
    evidence.integrity = "passed";
    measurements.innerBytes = input.byteLength;
    measurements.decodeNanoseconds = decoded.nanoseconds.toString(10);
    measurements.timingScope = "decode: worker in-process verification decode of the input container";
    if (decoded.sha256 !== decoded.verification.originalSha256 || summary.originalSha256 !== decoded.sha256) {
      evidence.bitExactRoundTrip = "failed";
      await fail("INTEGRITY_FAILED", "The decoded bytes do not match the container's declared original; nothing was published.");
      return;
    }
    // A profile file carries no digest of its restored bytes: they must equal the source its record names.
    const restoresTo = frozen.profile?.restoresTo ?? null;
    if (frozen.profile && (!restoresTo || decoded.sha256 !== restoresTo.sha256 || decoded.bytes !== BigInt(restoresTo.byteLength))) {
      evidence.bitExactRoundTrip = "failed";
      await fail("INTEGRITY_FAILED", "The decoded bytes are not the source this profile artifact was made from; nothing was published.");
      return;
    }
    evidence.bitExactRoundTrip = "passed";
    if (frozen.operation === "verify") {
      if (await inputDrifted()) { await failWith(driftReason("verifying")); return; }
      await settle("completed", null, { processState: "exited", receipt: { ...profileReceipt(decoded), evidence, measurements, verified: { originalSha256: decoded.sha256, originalBytes: toCount(decoded.bytes) }, provider: summary } });
      return;
    }
    const restoredFile = path.join(dir, "restored.bin");
    let restored;
    try { restored = await hashVerifiedFile(restoredFile, { byteLength: decoded.bytes, sha256: decoded.sha256 }); }
    catch (error) {
      if (await stagedOutputLost(restoredFile, error)) return;
      await fail("INTEGRITY_FAILED", "The restored file differs from the verified decode; nothing was published.");
      return;
    }
    if (await inputDrifted()) { await failWith(driftReason("verifying")); return; }
    const forensicParent = wrappedForensicParent(inputArtifact);
    let forensicRestore: Record<string, unknown> | null = null;
    if (forensicParent) {
      forensicRestore = await forensicGate(restoredFile, restored, forensicParent, "not_applicable", { evidence, measurements, provider: summary });
      if (!forensicRestore) return;
    }
    moveRun({ stage: "publishing" });
    let locator: string;
    try { locator = await publishContentAddressed(restoredFile, restored); }
    catch (error) {
      const full = isDiskFull(error);
      if (full) await fs.rm(restoredFile, { force: true }).catch(() => undefined);
      await failWith(publishFailure(error, "publishing", { partialOutput: full ? "removed" : "retained" }));
      return;
    }
    await settle("completed", null, {
      processState: "exited",
      outputArtifact: () => insertArtifact({ sha256: restored.sha256, byteLength: restored.byteLength, kind: "restored-file", locator, parents: [input.artifactId] }).artifactId,
      receipt: {
        ...profileReceipt(decoded),
        evidence, measurements, output: { sha256: restored.sha256, byteLength: toCount(restored.byteLength), kind: "restored-file" }, provider: summary,
        ...(forensicRestore ? { forensicRestore } : {}),
      },
    });
  }
}
