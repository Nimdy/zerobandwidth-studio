import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs, type BigIntStats } from "node:fs";
import path from "node:path";

import { cockpitDbPath } from "@/lib/server/sqlite";
import { RiemannContractError, isSha256, isUuid } from "./contracts";

/**
 * PRIVATE RIEMANN STORAGE (docs/riemann/02-architecture §5). One server-resolved root,
 * `COCKPIT_RIEMANN_ROOT` or `<the database's data directory>/riemann` (data/riemann in an installation, whose
 * workspace reset archives every data/ entry as Studio data), with `inputs`, `artifacts`, `attempts` and `reports`,
 * all 0700 and gitignored under /data. No browser or API field ever names a path: callers pass record IDs and this
 * module derives every location.
 *
 *  - Uploads stream into `inputs/<uploadId>.part`, created exclusively; nothing else writes there.
 *  - Published artifacts are content-addressed, `artifacts/<aa>/<sha256>`, read-only; publication hashes the staged
 *    bytes through one descriptor, fsyncs, and renames atomically. An existing object with the same address is reused
 *    only after its own bytes re-hash to that address.
 *  - Each attempt owns `attempts/<attemptId>/`, its child's only writable directory.
 *
 * Immutable-input checks (`hashVerifiedFile`): lstat is a regular file, not a symlink, one link, the expected size; the
 * inode, device, size and mtime are the same before and after the streamed read, and the hash is of the bytes
 * actually streamed. Every refusal is SOURCE_CHANGED with a named `details.reason` (not_regular_file, hard_linked,
 * size_mismatch, changed_while_opened, changed_while_read, digest_mismatch); a missing object is the raw ENOENT, which
 * `inputRefusalReason` names "missing". The returned `stamp` pins the
 * object (device, inode, size, mtime, ctime, links) so a caller can prove it is still the SAME object later
 * (`fileStamp`): the content hash is the identity at each read, the stamp covers the window between reads.
 *
 * DISK FULL (P02-T04): ENOSPC/EDQUOT/EFBIG anywhere in publication is DISK_FULL, never a generic failure. A failed
 * publication leaves no object at the address it was creating unless link() already succeeded, in which case the
 * object holds exactly the verified bytes and has no record: unadopted, never served, and reused by a later identical
 * publication only after re-hashing to its address.
 */

export function riemannRoots() {
  const configured = process.env.COCKPIT_RIEMANN_ROOT?.trim();
  const root = path.resolve(configured || path.join(path.dirname(cockpitDbPath()), "riemann"));
  return {
    root,
    inputs: path.join(root, "inputs"),
    artifacts: path.join(root, "artifacts"),
    attempts: path.join(root, "attempts"),
    reports: path.join(root, "reports"),
  } as const;
}

async function privateDirectory(dir: string): Promise<void> {
  const absolute = path.resolve(dir);
  try {
    await fs.mkdir(absolute, { recursive: true, mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const stat = await fs.lstat(absolute);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new RiemannContractError("RESOURCE_UNAVAILABLE", "Riemann storage is not a private directory.");
  }
  if ((stat.mode & 0o077) !== 0) await fs.chmod(absolute, 0o700);
}

export async function initializeRiemannStorage(): Promise<ReturnType<typeof riemannRoots>> {
  const roots = riemannRoots();
  for (const dir of [roots.root, roots.inputs, roots.artifacts, roots.attempts, roots.reports]) await privateDirectory(dir);
  return roots;
}

/** The staging file of one upload. */
export function uploadStagingPath(uploadId: string): string {
  if (!isUuid(uploadId)) throw new RiemannContractError("INVALID_ID", "Upload ID must be a canonical UUID v4.");
  return path.join(riemannRoots().inputs, `${uploadId}.part`);
}

/** Locator (relative to the root) of a content-addressed object. */
export function artifactLocator(sha256: string): string {
  if (!isSha256(sha256)) throw new RiemannContractError("SPEC_INVALID", "Artifact digest must be SHA-256 hex.");
  return path.posix.join("artifacts", sha256.slice(0, 2), sha256);
}

/** Absolute path of a recorded locator; refuses anything that escapes the artifact tree. */
export function resolveLocator(locator: string): string {
  if (!/^artifacts\/[0-9a-f]{2}\/[0-9a-f]{64}$/.test(locator)) {
    throw new RiemannContractError("NOT_FOUND", "The artifact record has no published object.");
  }
  return path.join(riemannRoots().root, ...locator.split("/"));
}

export function attemptDirectory(attemptId: string): string {
  if (!isUuid(attemptId)) throw new RiemannContractError("INVALID_ID", "Attempt ID must be a canonical UUID v4.");
  return path.join(riemannRoots().attempts, attemptId);
}

/** Create the attempt's private directory. Exclusive: an attempt that already has one is never reused silently. */
export async function createAttemptDirectory(attemptId: string): Promise<string> {
  const roots = await initializeRiemannStorage();
  const dir = attemptDirectory(attemptId);
  if (path.dirname(dir) !== roots.attempts) throw new RiemannContractError("RESOURCE_UNAVAILABLE", "Attempt directory escapes its root.");
  await fs.mkdir(dir, { mode: 0o700 });
  return dir;
}

export interface FileIdentity {
  readonly sha256: string;
  readonly byteLength: bigint;
  /** The object read (`fileStamp` form), when the identity came from `hashVerifiedFile`. */
  readonly stamp?: string;
}

function sameObject(a: BigIntStats, b: BigIntStats): boolean {
  return a.ino === b.ino && a.dev === b.dev && a.size === b.size && a.mtimeNs === b.mtimeNs;
}

function stampOf(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.nlink].map((v) => v.toString(10)).join(":");
}

const changed = (reason: string, message: string) => new RiemannContractError("SOURCE_CHANGED", message, { reason });

/**
 * The object at `file` right now, without following a symlink: device, inode, size, mtime, ctime and link count. Null
 * when nothing is there. Two equal stamps are the same unmodified object (a rename-replacement, an in-place write, a
 * touch, a chmod or a new hard link all move the inode or the ctime).
 */
export async function fileStamp(file: string): Promise<string | null> {
  try { return stampOf(await fs.lstat(file, { bigint: true })); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** The named reason a stored input failed `hashVerifiedFile`, for a run's SOURCE_CHANGED refusal. */
export function inputRefusalReason(error: unknown): string {
  if (error instanceof RiemannContractError && typeof error.details.reason === "string") return error.details.reason;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === "ENOENT") return "missing";
  if (code === "ELOOP") return "not_regular_file";
  return "unreadable";
}

/** ENOSPC, EDQUOT or EFBIG (directly or as a RiemannContractError DISK_FULL): the filesystem refused the bytes. */
export function isDiskFull(error: unknown): boolean {
  if (error instanceof RiemannContractError) return error.code === "DISK_FULL";
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOSPC" || code === "EDQUOT" || code === "EFBIG";
}

function assertImmutableShape(stat: BigIntStats, expectedBytes: bigint | null): void {
  if (!stat.isFile() || stat.isSymbolicLink()) throw changed("not_regular_file", "The stored object is not a regular file.");
  if (stat.nlink !== BigInt(1)) throw changed("hard_linked", "The stored object has another hard link.");
  if (expectedBytes !== null && stat.size !== expectedBytes) {
    throw changed("size_mismatch", "The stored object's size differs from its record.");
  }
}

/**
 * Hash a file through one descriptor opened without following a symlink, with the immutable-object checks before and
 * after the read. `onChunk` sees exactly the bytes hashed.
 */
export async function hashVerifiedFile(
  file: string,
  expected: { readonly byteLength: bigint | null; readonly sha256: string | null },
  onChunk?: (bytes: Uint8Array) => void | Promise<void>,
): Promise<FileIdentity> {
  // A missing object stays the raw ENOENT (experiment-server's drift check names it "missing" from that code);
  // `inputRefusalReason` names it for the executor.
  const before = await fs.lstat(file, { bigint: true });
  assertImmutableShape(before, expected.byteLength);
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW).catch((error: NodeJS.ErrnoException) => {
    // Swapped for a symlink between the lstat and the open.
    if (error.code === "ELOOP") throw changed("not_regular_file", "The stored object is not a regular file.");
    throw error;
  });
  try {
    const opened = await handle.stat({ bigint: true });
    if (!sameObject(before, opened)) throw changed("changed_while_opened", "The stored object changed while it was opened.");
    const hash = createHash("sha256");
    let total = BigInt(0);
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      hash.update(chunk);
      total += BigInt(bytesRead);
      if (onChunk) await onChunk(new Uint8Array(chunk));
    }
    const after = await handle.stat({ bigint: true });
    const relinked = await fs.lstat(file, { bigint: true }).catch(() => null);
    if (!relinked || !sameObject(opened, after) || !sameObject(after, relinked) || total !== after.size || relinked.nlink !== BigInt(1)) {
      throw changed("changed_while_read", "The stored object changed while it was read.");
    }
    const sha256 = hash.digest("hex");
    if (expected.sha256 !== null && sha256 !== expected.sha256) {
      throw changed("digest_mismatch", "The stored object's bytes no longer match its recorded digest.");
    }
    return { sha256, byteLength: total, stamp: stampOf(relinked) };
  } finally {
    await handle.close();
  }
}

/**
 * Publish a staged file as a content-addressed object. The staged bytes are re-hashed through one descriptor and must
 * equal `expected`; then fsync, chmod 0400 and atomic rename (no replace). If an object with that address already
 * exists, it is kept only when its own bytes hash to the address, and the staged copy is removed.
 * Returns the locator. Throws INTEGRITY_FAILED on any mismatch, leaving nothing published.
 */
export async function publishContentAddressed(staged: string, expected: FileIdentity): Promise<string> {
  const roots = await initializeRiemannStorage();
  const identity = await hashVerifiedFile(staged, { byteLength: expected.byteLength, sha256: null }).catch((error: unknown) => {
    // A typed refusal (the object's shape changed) keeps its own words and reason; anything else (a file system error
    // that names a host path) is logged here and answered with a fixed sentence.
    if (error instanceof RiemannContractError) throw new RiemannContractError("INTEGRITY_FAILED", error.message, error.details);
    console.error("[riemann-storage] staged bytes unreadable", error);
    throw new RiemannContractError("INTEGRITY_FAILED", "Staged bytes unreadable; nothing was published.", { reason: "staged_unreadable" });
  });
  if (identity.sha256 !== expected.sha256 || identity.byteLength !== expected.byteLength) {
    throw new RiemannContractError("INTEGRITY_FAILED", "Staged bytes differ from the verified identity; nothing was published.");
  }
  const locator = artifactLocator(expected.sha256);
  const target = path.join(roots.root, ...locator.split("/"));
  try {
    await privateDirectory(path.dirname(target));
    const handle = await fs.open(staged, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { await handle.sync(); } finally { await handle.close(); }
    await fs.chmod(staged, 0o400);
    try {
      // link() refuses an existing target, so a concurrent publisher of the same bytes cannot be replaced.
      await fs.link(staged, target);
      await fs.unlink(staged);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await hashVerifiedFile(target, { byteLength: expected.byteLength, sha256: expected.sha256 }).catch(() => {
        throw new RiemannContractError("INTEGRITY_FAILED", "An object already at this address does not hash to it; nothing was published.");
      });
      await fs.unlink(staged);
    }
    const dir = await fs.open(path.dirname(target), constants.O_RDONLY);
    try { await dir.sync(); } finally { await dir.close(); }
  } catch (error) {
    if (isDiskFull(error)) throw new RiemannContractError("DISK_FULL", "The filesystem ran out of space while publishing; nothing was adopted.", { reason: "publish_no_space" });
    throw error;
  }
  return locator;
}

/** Make a fresh staging name inside a directory the caller owns. */
export function stagingName(dir: string, label: string): string {
  return path.join(dir, `.${label}.${randomUUID()}.part`);
}

export async function scratchAvailableBytes(): Promise<number> {
  const roots = await initializeRiemannStorage();
  const stats = await fs.statfs(roots.root, { bigint: true });
  const bytes = stats.bavail * stats.bsize;
  return bytes > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(bytes);
}
