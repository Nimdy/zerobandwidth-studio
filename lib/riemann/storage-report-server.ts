import "server-only";
import { promises as fs, type Dirent } from "node:fs";
import path from "node:path";

import { getJob } from "@/lib/projects/gpu-job-store";
import { RiemannContractError, TERMINAL_RUN_STATES, isUuid } from "./contracts";
import {
  artifactUsageByKind,
  getRun,
  insertAttemptCleanup,
  listAttemptCleanups,
  recordedLocators,
  riemannWrite,
  runForAttempt,
  type AttemptCleanupRecord,
  type CleanupEntry,
  type RunRecord,
} from "./store-server";
import { attemptDirectory, hashVerifiedFile, riemannRoots } from "./storage-server";

/**
 * RIEMANN STORAGE AND RECOVERY CONTROLS (P15-T06; docs/riemann/02 §5, 05 §7, 07 §5 "Cleanup failed").
 *
 * READ: `riemannStorageReport` measures the private store — recorded artifacts by kind, the content-addressed objects
 * on disk (and which have no record: an interrupted finalize's orphan), upload staging, attempt directories, and every
 * RETAINED file a SETTLED run left in its own attempt directory: a failed or cancelled plain pack's partial
 * `output.zre`, a restore's partial `restored.bin` (05 §7 "safely quarantines"), and staging names. It writes nothing.
 *
 * REMOVE: `cleanupSettledAttempt(runId)` is the ONE explicit operator action. It touches exactly one directory, the
 * run's own `attempts/<attemptId>/`, and in it exactly the names below (a partial declared output, the envelope's own
 * staging names, a publication `.part` and a provider's atomic `.tmp`). It refuses unless the run is settled AND its
 * ledger job is no longer active, so no worker can own the directory. A name that is not a single-link regular file
 * (a symlink, a second link to a published object, a directory) is KEPT and reported with its reason. Every removed
 * name is hashed as it is read and listed with its size and SHA-256 in the response and in an append-only record
 * (riemann_attempt_cleanups) plus a run event; the sealed receipt is never rewritten. Artifacts (artifacts/), inputs
 * (inputs/), the run's bookkeeping (job/progress/result records), a Forensics snapshot copy and anything outside the
 * attempt directory are never candidates. Nothing here runs on a timer or at start: only the route calls it.
 */

/** A settled run's partial declared output (the ZRE provider's only output names). */
const PARTIAL_OUTPUT_NAMES: ReadonlySet<string> = new Set(["output.zre", "restored.bin"]);
/**
 * Staging names: the envelope's own (crypto/envelope-server.ts OWN_STAGING_NAME), a publication staging name
 * (storage-server.ts stagingName: `.<label>.<uuid>.part`) and a provider's atomic temp (`.<name>.<pid>.tmp`).
 */
const STAGING_NAME = /^(?:envelope-[0-9a-f-]{36}\.zre\.age|verify-[0-9a-f-]{36}\.zre|decrypted-[0-9a-f-]{36}\.zre\.partial|restored-[0-9a-f-]{36}\.bin|\.[A-Za-z0-9_-]{1,64}\.[0-9a-f-]{36}\.part|\.[A-Za-z0-9._-]{1,64}\.[0-9]{1,10}\.tmp)$/;

export function retainedKind(name: string): CleanupEntry["kind"] | null {
  if (PARTIAL_OUTPUT_NAMES.has(name)) return "partial-output";
  return STAGING_NAME.test(name) ? "staging" : null;
}

const ACTIVE_JOB_STATUSES: ReadonlySet<string> = new Set(["admitting", "queued", "claimed", "running"]);

/** Settled for cleanup: a terminal run whose ledger job no longer holds or waits for a worker. */
function settledRun(run: RunRecord): boolean {
  if (!TERMINAL_RUN_STATES.has(run.state)) return false;
  const job = getJob(run.jobId);
  return !job || !ACTIVE_JOB_STATUSES.has(job.status);
}

const relative = (attemptId: string, name: string) => path.posix.join("attempts", attemptId, name);

async function entries(dir: string): Promise<Dirent[]> {
  try { return await fs.readdir(dir, { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
}

/** Bytes and files under `dir` without following a symlink, to a bounded depth. */
async function treeSize(dir: string, depth = 4): Promise<{ files: number; bytes: bigint }> {
  let files = 0;
  let bytes = BigInt(0);
  for (const entry of await entries(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && depth > 0) {
      const inner = await treeSize(full, depth - 1);
      files += inner.files; bytes += inner.bytes;
    } else if (entry.isFile()) {
      const stat = await fs.lstat(full, { bigint: true }).catch(() => null);
      if (stat) { files += 1; bytes += stat.size; }
    }
  }
  return { files, bytes };
}

export interface RetainedFile { readonly path: string; readonly kind: CleanupEntry["kind"]; readonly byteLength: string }
export interface RetainedAttempt {
  readonly runId: string;
  readonly attemptId: string;
  readonly operation: string;
  readonly state: string;
  readonly reasonCode: string | null;
  readonly settledAt: string;
  readonly files: RetainedFile[];
  readonly byteLength: string;
  readonly cleanups: number;
}

export const RETAINED_LIST_MAX = 200;

/** The store's usage and every settled run's retained files. Reads only. */
export async function riemannStorageReport(): Promise<Record<string, unknown>> {
  const roots = riemannRoots();
  // Recorded artifacts, and the content-addressed objects actually on disk (an object with no record is unadopted).
  const recorded = recordedLocators();
  let objects = 0; let objectBytes = BigInt(0); let orphans = 0; let orphanBytes = BigInt(0);
  for (const shard of await entries(roots.artifacts)) {
    if (!shard.isDirectory() || !/^[0-9a-f]{2}$/.test(shard.name)) continue;
    for (const object of await entries(path.join(roots.artifacts, shard.name))) {
      if (!object.isFile()) continue;
      const stat = await fs.lstat(path.join(roots.artifacts, shard.name, object.name), { bigint: true }).catch(() => null);
      if (!stat) continue;
      objects += 1; objectBytes += stat.size;
      if (!recorded.has(path.posix.join("artifacts", shard.name, object.name))) { orphans += 1; orphanBytes += stat.size; }
    }
  }
  let uploadParts = 0; let uploadBytes = BigInt(0);
  for (const entry of await entries(roots.inputs)) {
    if (!entry.isFile() || !entry.name.endsWith(".part")) continue;
    const stat = await fs.lstat(path.join(roots.inputs, entry.name), { bigint: true }).catch(() => null);
    if (stat) { uploadParts += 1; uploadBytes += stat.size; }
  }
  let directories = 0; let active = 0; let unowned = 0; let attemptBytes = BigInt(0);
  const retained: RetainedAttempt[] = [];
  let retainedTotal = BigInt(0); let retainedCount = 0; let retainedAttempts = 0;
  for (const entry of await entries(roots.attempts)) {
    if (!entry.isDirectory()) continue;
    directories += 1;
    const dir = path.join(roots.attempts, entry.name);
    attemptBytes += (await treeSize(dir)).bytes;
    const run = isUuid(entry.name) ? runForAttempt(entry.name) : null;
    if (!run) { unowned += 1; continue; }
    if (!settledRun(run)) { active += 1; continue; }
    const files: RetainedFile[] = [];
    let bytes = BigInt(0);
    for (const file of await entries(dir)) {
      const kind = retainedKind(file.name);
      if (!kind) continue;
      const stat = await fs.lstat(path.join(dir, file.name), { bigint: true }).catch(() => null);
      if (!stat) continue;
      files.push({ path: relative(entry.name, file.name), kind, byteLength: stat.size.toString(10) });
      bytes += stat.size;
    }
    if (files.length === 0) continue;
    retainedTotal += bytes; retainedCount += files.length; retainedAttempts += 1;
    if (retained.length < RETAINED_LIST_MAX) {
      retained.push({
        runId: run.id, attemptId: run.attemptId, operation: run.operation, state: run.state, reasonCode: run.reason?.code ?? null,
        settledAt: run.updatedAt, files, byteLength: bytes.toString(10), cleanups: listAttemptCleanups(run.id).length,
      });
    }
  }
  retained.sort((a, b) => (a.settledAt < b.settledAt ? 1 : a.settledAt > b.settledAt ? -1 : 0));
  let filesystem: { availableBytes: string; totalBytes: string } | null = null;
  try {
    const stats = await fs.statfs(roots.root, { bigint: true });
    filesystem = { availableBytes: (stats.bavail * stats.bsize).toString(10), totalBytes: (stats.blocks * stats.bsize).toString(10) };
  } catch { filesystem = null; }
  return {
    schema: "riemann-storage-report/v1",
    measuredAt: new Date().toISOString(),
    filesystem,
    artifacts: {
      byKind: artifactUsageByKind(),
      onDisk: { objects, byteLength: objectBytes.toString(10) },
      unrecorded: { objects: orphans, byteLength: orphanBytes.toString(10) },
    },
    uploads: { stagingFiles: uploadParts, byteLength: uploadBytes.toString(10) },
    attempts: { directories, byteLength: attemptBytes.toString(10), activeRuns: active, withoutRecord: unowned },
    retained: { attempts: retained, runs: retainedAttempts, files: retainedCount, byteLength: retainedTotal.toString(10), truncated: retainedAttempts > retained.length },
    policy: "Nothing here is removed automatically. The only removal is the explicit cleanup of one settled run's retained partial output and staging files (POST /api/riemann/runs/[id]/cleanup); artifacts, inputs, unrecorded objects and upload staging are reported, never removed by it.",
  };
}

const cleaning = new Set<string>();

export interface CleanupResult {
  readonly runId: string;
  readonly attemptId: string;
  readonly removed: CleanupEntry[];
  readonly kept: CleanupEntry[];
  readonly removedBytes: string;
  /** The durable record, or null when nothing was removed (then nothing is recorded). */
  readonly record: AttemptCleanupRecord | null;
}

/**
 * Remove one SETTLED run's retained partial output and staging names from its own attempt directory, and record
 * exactly what was removed. Refuses RUN_ACTIVE while the run (or its ledger job) is not settled.
 */
export async function cleanupSettledAttempt(runId: string): Promise<CleanupResult> {
  if (!isUuid(runId)) throw new RiemannContractError("INVALID_ID", "Run ID must be a canonical UUID v4.");
  const run = getRun(runId);
  if (!run) throw new RiemannContractError("NOT_FOUND", "No Riemann run has that ID.");
  if (!settledRun(run)) {
    throw new RiemannContractError("RUN_ACTIVE", `The run is not settled (${run.state}); its attempt directory belongs to the worker until it settles. Nothing was removed.`, { reason: "run_not_settled", state: run.state });
  }
  if (cleaning.has(runId)) throw new RiemannContractError("RUN_ACTIVE", "A cleanup of this run is already in progress; nothing else was removed.", { reason: "cleanup_in_progress" });
  cleaning.add(runId);
  try {
    const dir = attemptDirectory(run.attemptId);
    if (path.dirname(dir) !== riemannRoots().attempts) throw new RiemannContractError("RESOURCE_UNAVAILABLE", "Attempt directory escapes its root.");
    const removed: CleanupEntry[] = [];
    const kept: CleanupEntry[] = [];
    for (const entry of (await entries(dir)).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const kind = retainedKind(entry.name);
      if (!kind) continue;
      const file = path.join(dir, entry.name);
      const where = relative(run.attemptId, entry.name);
      const stat = await fs.lstat(file, { bigint: true }).catch(() => null);
      if (!stat) continue;
      const keep = (reason: string, sha256: string | null = null) => { kept.push({ path: where, kind, byteLength: stat.size.toString(10), sha256, reason }); };
      if (!stat.isFile() || stat.isSymbolicLink()) { keep("not_regular_file"); continue; }
      // A second link may be the name of a published object: the cleanup never removes a name an artifact shares.
      if (stat.nlink !== BigInt(1)) { keep("hard_linked"); continue; }
      let identity: { sha256: string; byteLength: bigint };
      try { identity = await hashVerifiedFile(file, { byteLength: null, sha256: null }); }
      catch { keep("changed_while_read"); continue; }
      try { await fs.unlink(file); }
      catch { keep("unlink_failed", identity.sha256); continue; }
      removed.push({ path: where, kind, byteLength: identity.byteLength.toString(10), sha256: identity.sha256 });
    }
    const removedBytes = removed.reduce((sum, entry) => sum + BigInt(entry.byteLength), BigInt(0)).toString(10);
    const record = removed.length ? riemannWrite(() => insertAttemptCleanup({ runId: run.id, attemptId: run.attemptId, removed, kept })) : null;
    return { runId: run.id, attemptId: run.attemptId, removed, kept, removedBytes, record };
  } finally {
    cleaning.delete(runId);
  }
}
