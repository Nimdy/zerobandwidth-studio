/**
 * THE `age-x25519/v1` AND `age-mlkem768x25519/v1` ENVELOPE PIPELINE (Riemann P05-T04..T06; docs/riemann/04 §3a, §4,
 * 02-architecture §4, 05 §6–§7).
 *
 * Profiles (2026-12-02): `profileId` on encryptZre picks the classical profile (the default, unchanged) or upstream
 * age's hybrid post-quantum one. For the hybrid profile EVERY selected recipient and the recovery identity must be
 * hybrid (`age1pq1…`, `AGE-SECRET-KEY-PQ-1…`): a classical one is refused RECIPIENT_INVALID before age runs, and the
 * verification decryption additionally requires the written header to derive that same profile. The profile a result
 * reports is the one DERIVED from the file's header stanzas (provider inspectAgeHeaderProfile), never the one a
 * request claimed; a restore of a header that derives no profile (mixed or unknown stanzas) reports none.
 *
 * Two functions the executor calls; both work only inside a caller-owned private staging directory (0700, same owner)
 * and both return an OUTCOME (never throw for an execution failure), carrying the canonical VerificationEvidence:
 *
 *  encryptZre — pack-then-encrypt-then-VERIFY. The finalized inner .zre is encrypted with the pinned age to the
 *    explicitly selected native X25519 recipients (validated, duplicates refused, canonical order, NOTHING appended).
 *    The set must contain the recovery identity's own recipient (RECIPIENT_INVALID otherwise): the v1 profile is
 *    self-recoverable. The just-written `.zre.age` is then decrypted with that recovery identity (fresh scoped
 *    authorization, operation "pack", bound to the source digest) into staging, and the decrypted .zre is decoded and
 *    verified in full (05 §7: every chunk, terminal, strict EOF) and its declared original digest compared to the
 *    expected source digest. Only then is the ciphertext returned, with envelopeAuthentication, integrity and
 *    bitExactRoundTrip "passed" from those observed checks. There is no flag that skips verification.
 *
 *  decryptAndRestore — fail-closed restore. The header is bounded and profile-checked, the file is decrypted with an
 *    authorization bound to operation "restore" and the exact ciphertext digest into staging, and the inner .zre is
 *    decoded into a quarantine file; the decoded file is re-hashed from disk. Only when age exited 0 (full
 *    authentication and complete consumption) AND the inner decode passed AND (when given) the expected source digest
 *    matches, the quarantine path is returned. age writes an authenticated PREFIX before it detects a truncated or
 *    altered tail; the provider deletes that output, and this module deletes every file it created on every failure,
 *    so a refused restore leaves the staging directory as it found it.
 *
 * Evidence rule: the dimension whose check ran and failed is "failed"; dimensions not reached stay "not_run"; an
 * interruption (cancel, timeout, disk full) or a refusal before the check (key, provider, staging) leaves the
 * dimension "not_run" rather than "failed". Nothing returned or thrown contains a secret, an authorization handle or
 * an identity path. Publication (atomic rename into content-addressed storage) and receipts belong to the store owner.
 */
import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";

import {
  RiemannContractError,
  isSha256,
  notRunEvidence,
  toCount,
  type Count,
  type EvidenceState,
  type RiemannErrorCode,
  type ToolPin,
  type VerificationEvidence,
} from "../contracts.ts";
import { decodeZre, type DecodeLimits } from "../container/index.ts";
import { AGE_HEADER_MAX } from "../limits.ts";
import {
  AGE_PROFILE_ID,
  ageDecrypt,
  ageEncrypt,
  ageToolPin,
  assertPrivateDirectory,
  inspectAgeHeaderProfile,
  type AgeRunOptions,
} from "./age-provider-server.ts";
import { identityFilePathOf, resolveIdentityHandle } from "./identities-server.ts";
import { PROFILE_RECIPIENT_KIND, isEnvelopeProfileId, normalizeRecipientSet, type EnvelopeProfileId, type NormalizedRecipient } from "./recipients.ts";

/** Codes that are refusals or interruptions, not the observed failure of a verification check. */
const NOT_A_CHECK_FAILURE: ReadonlySet<RiemannErrorCode> = new Set<RiemannErrorCode>([
  "CANCELLED", "TIMEOUT", "DISK_FULL", "KEY_UNAVAILABLE", "IDENTITY_HANDLE_EXPIRED", "PROVIDER_UNAVAILABLE",
  "PROVIDER_DRIFT", "HOST_UNQUALIFIED", "RESOURCE_UNAVAILABLE", "OUTPUT_ADOPTION_FAILED", "SPEC_INVALID", "NOT_FOUND",
  "PROCESS_UNRESOLVED",
]);

export interface EnvelopeFailure {
  ok: false;
  code: RiemannErrorCode;
  /** A fixed, safe sentence. */
  message: string;
  details: Record<string, string | number | boolean | null>;
  evidence: VerificationEvidence;
  /** "removed": every file this call created is gone. "failed": at least one could not be unlinked. */
  cleanup: "removed" | "failed";
  /**
   * decryptAndRestore only: the profile the input's header derives, or null when the header derives none (mixed or
   * unknown stanzas, malformed, unreadable). Never taken from a request.
   */
  profileId?: EnvelopeProfileId | null;
}

export interface EncryptZreSuccess {
  ok: true;
  /** Derived from the header of the ciphertext just written and verified; equals the requested profile. */
  profileId: EnvelopeProfileId;
  /** Inside stagingDir; the caller publishes it (atomic rename) and owns it from here. */
  ciphertextPath: string;
  ciphertextSha256: string;
  ciphertextBytes: Count;
  innerSha256: string;
  innerBytes: Count;
  sourceSha256: string;
  sourceBytes: Count;
  /** The selected set, canonical order, exactly as encrypted to. */
  recipients: NormalizedRecipient[];
  recoveryIdentityId: string;
  provider: ToolPin;
  evidence: VerificationEvidence;
}

export interface RestoreSuccess {
  ok: true;
  /** Derived from the input's header stanzas (all X25519, or all mlkem768x25519). */
  profileId: EnvelopeProfileId;
  /** The verified restored file, inside stagingDir; the caller publishes it. */
  restoredPath: string;
  restoredSha256: string;
  restoredBytes: Count;
  ciphertextSha256: string;
  ciphertextBytes: Count;
  innerSha256: string;
  innerBytes: Count;
  filenameAdvisory: string | null;
  provider: ToolPin;
  evidence: VerificationEvidence;
}

interface CommonOptions {
  stagingDir: string;
  /** Inner-decode limits (decoded-total quota). The input bound is always the actual inner length. */
  limits?: Pick<DecodeLimits, "maxOriginalBytes">;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Provider root override (tests). */
  providerRoot?: string;
}

export interface EncryptZreOptions extends CommonOptions {
  /** The finalized, verified inner container (attempt-owned). */
  zrePath: string;
  /**
   * Explicitly selected public recipients (1–32, every one of the profile's kind). Must include the recovery
   * identity's recipient.
   */
  recipients: readonly string[];
  /** The envelope profile. Omitted: `age-x25519/v1`, exactly as before the hybrid profile. */
  profileId?: EnvelopeProfileId;
  /** The recovery identity and its fresh authorization (operation "pack", inputSha256 = sourceSha256). */
  recovery: { identityId: string; handle: string };
  /** SHA-256 of the original source bytes the inner container must restore to. */
  sourceSha256: string;
}

export interface DecryptAndRestoreOptions extends CommonOptions {
  agePath: string;
  /** The identity and its fresh authorization (operation "restore", inputSha256 = SHA-256 of the .zre.age bytes). */
  identityId: string;
  handle: string;
  /** When known (a recorded original), the restored digest must equal it; bitExactRoundTrip is then evaluated. */
  expectedSourceSha256?: string | null;
}

// ---------------------------------------------------------------------------------------------------------------

function errno(error: unknown): string {
  return String((error as NodeJS.ErrnoException | null)?.code ?? "");
}

function asContractError(error: unknown): RiemannContractError {
  if (error instanceof RiemannContractError) return error;
  if (errno(error) === "ENOSPC") return new RiemannContractError("DISK_FULL", "The staging filesystem is full.", { reason: "disk_full" });
  return new RiemannContractError("RESOURCE_UNAVAILABLE", "The envelope step failed unexpectedly; nothing was kept.", { reason: "unexpected_error" });
}

/** The state a verification dimension takes when its check threw `error`. */
function stateFor(error: unknown): EvidenceState {
  return NOT_A_CHECK_FAILURE.has(asContractError(error).code) ? "not_run" : "failed";
}

async function hashFile(file: string): Promise<{ sha256: string; bytes: number }> {
  let handle: FileHandle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    throw new RiemannContractError("NOT_FOUND", "The input file cannot be opened.", { reason: "input_unreadable" });
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new RiemannContractError("SPEC_INVALID", "The input is not a regular file.", { reason: "input_not_regular" });
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of handle.createReadStream({ highWaterMark: 1 << 20, autoClose: false })) {
      hash.update(chunk as Buffer);
      bytes += (chunk as Buffer).length;
    }
    return { sha256: hash.digest("hex"), bytes };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Streams a file through a SHA-256 tap into the decoder. */
async function* tappedChunks(handle: FileHandle, tap: { hash: ReturnType<typeof createHash>; bytes: number }): AsyncGenerator<Uint8Array> {
  for await (const chunk of handle.createReadStream({ highWaterMark: 1 << 20, autoClose: false })) {
    const bytes = chunk as Buffer;
    tap.hash.update(bytes);
    tap.bytes += bytes.length;
    yield new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
}

async function writeAll(handle: FileHandle, bytes: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await handle.write(bytes, offset, bytes.length - offset);
    if (bytesWritten <= 0) throw new RiemannContractError("DISK_FULL", "The restored file could not be written.", { reason: "short_write" });
    offset += bytesWritten;
  }
}

async function removeAll(files: Iterable<string>): Promise<"removed" | "failed"> {
  let ok = true;
  for (const file of files) {
    try {
      await fs.unlink(file);
    } catch (error) {
      if (errno(error) !== "ENOENT") ok = false;
    }
  }
  return ok ? "removed" : "failed";
}

async function failure(error: unknown, evidence: VerificationEvidence, owned: Set<string>): Promise<EnvelopeFailure> {
  const cleanup = await removeAll(owned);
  const e = asContractError(error);
  return { ok: false, code: e.code, message: e.message, details: { ...e.details }, evidence, cleanup };
}

function runOptions(options: CommonOptions): AgeRunOptions {
  return { timeoutMs: options.timeoutMs, signal: options.signal, root: options.providerRoot };
}

function requireSha(value: unknown, field: string): string {
  if (!isSha256(value)) throw new RiemannContractError("SPEC_INVALID", `${field} must be a lowercase SHA-256 hex digest.`, { reason: `${field}_invalid` });
  return value;
}

/**
 * Decodes one staged inner container in full. With `restoredPath`, verified decoded bytes are written to that
 * exclusively created 0600 file (the caller's quarantine) and fsynced. Returns the decoder's verification and the
 * tap over the inner bytes actually read.
 */
interface StagedDecode {
  verification: Awaited<ReturnType<typeof decodeZre>>;
  innerSha256: string;
  innerBytes: number;
}

async function decodeStaged(
  zrePath: string,
  options: { maxOriginalBytes?: bigint; signal?: AbortSignal; restoredPath?: string },
): Promise<StagedDecode> {
  const input = await fs.open(zrePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  let output: FileHandle | null = null;
  try {
    const innerSize = (await input.stat()).size;
    if (options.restoredPath) {
      output = await fs.open(options.restoredPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    }
    const tap = { hash: createHash("sha256"), bytes: 0 };
    const sinkHandle = output;
    const verification = await decodeZre(tappedChunks(input, tap), {
      limits: { maxInputBytes: BigInt(innerSize), maxOriginalBytes: options.maxOriginalBytes },
      signal: options.signal,
      sink: sinkHandle ? (bytes) => writeAll(sinkHandle, bytes) : undefined,
    });
    if (output) await output.sync();
    return { verification, innerSha256: tap.hash.digest("hex"), innerBytes: tap.bytes };
  } finally {
    if (output) await output.close().catch(() => undefined);
    await input.close().catch(() => undefined);
  }
}

/** Every name this module creates in a staging directory (each with a fresh UUID); nothing else matches. */
const OWN_STAGING_NAME = /^(?:envelope-[0-9a-f-]{36}\.zre\.age|verify-[0-9a-f-]{36}\.zre|decrypted-[0-9a-f-]{36}\.zre\.partial|restored-[0-9a-f-]{36}\.bin)$/;

/**
 * Removes the files an INTERRUPTED call of encryptZre/decryptAndRestore left in `stagingDir`: a worker killed or
 * superseded mid-call never reaches its own cleanup, so a decrypted inner container, a verification copy or a
 * restored file (all plaintext) would otherwise outlive the run (P16-T03 finding). Only this module's own names are
 * touched, never a symlink target (unlink removes the name), never anything else in the directory. The caller calls
 * this only once the attempt has settled, when no live call can still own those names. A name that is a second link
 * to an already-published object is only that name: the content-addressed object stays.
 */
export async function removeEnvelopeStaging(stagingDir: string): Promise<"removed" | "failed" | "none"> {
  let names: string[];
  try {
    names = await fs.readdir(stagingDir);
  } catch (error) {
    return errno(error) === "ENOENT" ? "none" : "failed";
  }
  const own = names.filter((name) => OWN_STAGING_NAME.test(name));
  if (own.length === 0) return "none";
  return removeAll(own.map((name) => path.join(stagingDir, name)));
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * Encrypts a finalized inner .zre for the selected recipients and proves, with the recovery identity, that the
 * envelope authenticates, the inner container verifies and it restores the expected source digest. Every staging
 * file is removed on failure; on success only the ciphertext remains.
 */
export async function encryptZre(options: EncryptZreOptions): Promise<EncryptZreSuccess | EnvelopeFailure> {
  const evidence = notRunEvidence();
  const owned = new Set<string>();
  try {
    await assertPrivateDirectory(options.stagingDir);
    const sourceSha256 = requireSha(options.sourceSha256, "sourceSha256");
    const profileId = options.profileId ?? AGE_PROFILE_ID;
    if (!isEnvelopeProfileId(profileId)) {
      throw new RiemannContractError("SPEC_INVALID", "The envelope profile is not one this installation supports.", { reason: "envelope_profile_unsupported" });
    }
    // The downgrade defence, before age is ever called: every recipient must be of the profile's one kind.
    const recipients = normalizeRecipientSet(options.recipients, { profileId });
    const identity = await resolveIdentityHandle(options.recovery?.handle, {
      identityId: options.recovery?.identityId ?? "",
      operation: "pack",
      inputSha256: sourceSha256,
    });
    if (identity.kind !== PROFILE_RECIPIENT_KIND[profileId]) {
      throw new RiemannContractError(
        "RECIPIENT_INVALID",
        identity.kind === "x25519"
          ? "The post-quantum hybrid profile needs a hybrid (AGE-SECRET-KEY-PQ-1…) recovery identity; this one is classical X25519."
          : "A hybrid post-quantum recovery identity belongs to the age-mlkem768x25519/v1 profile, not age-x25519/v1.",
        { reason: identity.kind === "x25519" ? "classical_recovery_identity_in_post_quantum_profile" : "post_quantum_recovery_identity_in_classical_profile" },
      );
    }
    if (!recipients.some((r) => r.recipient === identity.recipient)) {
      throw new RiemannContractError(
        "RECIPIENT_INVALID",
        "The selected recipients must include the recovery identity's own recipient; none is added automatically.",
        { reason: "recovery_recipient_missing" },
      );
    }
    const inner = await hashFile(options.zrePath);
    const run = runOptions(options);

    const ciphertextPath = path.join(options.stagingDir, `envelope-${randomUUID()}.zre.age`);
    owned.add(ciphertextPath);
    await ageEncrypt(options.zrePath, ciphertextPath, recipients.map((r) => r.recipient), { ...run, profileId });
    const cipher = await hashFile(ciphertextPath);

    // Verification 1: the envelope authenticates end to end with the recovery identity — and the header age wrote
    // derives exactly the requested profile (ageDecrypt refuses any other before the identity is handed over).
    const verifyPath = path.join(options.stagingDir, `verify-${randomUUID()}.zre`);
    owned.add(verifyPath);
    let headerProfileId: EnvelopeProfileId;
    try {
      headerProfileId = (await ageDecrypt(ciphertextPath, verifyPath, identityFilePathOf(identity), { ...run, profile: profileId })).profileId;
    } catch (error) {
      evidence.envelopeAuthentication = stateFor(error);
      throw error;
    }
    evidence.envelopeAuthentication = "passed";

    // Verification 2: the decrypted inner container verifies in full (05 §7).
    let decoded: StagedDecode;
    try {
      decoded = await decodeStaged(verifyPath, { maxOriginalBytes: options.limits?.maxOriginalBytes, signal: options.signal });
    } catch (error) {
      evidence.integrity = stateFor(error);
      throw error;
    }
    evidence.integrity = "passed";

    // Verification 3: byte-exact — the decrypted container is the one encrypted, and it restores the source digest.
    if (decoded.innerSha256 !== inner.sha256 || decoded.innerBytes !== inner.bytes) {
      evidence.bitExactRoundTrip = "failed";
      throw new RiemannContractError("INTEGRITY_FAILED", "The decrypted container differs from the container that was encrypted.", { reason: "envelope_plaintext_differs" });
    }
    if (decoded.verification.originalSha256 !== sourceSha256) {
      evidence.bitExactRoundTrip = "failed";
      throw new RiemannContractError("INTEGRITY_FAILED", "The container does not restore the expected source bytes.", { reason: "source_digest_mismatch" });
    }
    evidence.bitExactRoundTrip = "passed";

    await fs.unlink(verifyPath);
    owned.delete(verifyPath);
    return {
      ok: true,
      profileId: headerProfileId,
      ciphertextPath,
      ciphertextSha256: cipher.sha256,
      ciphertextBytes: toCount(cipher.bytes),
      innerSha256: inner.sha256,
      innerBytes: toCount(inner.bytes),
      sourceSha256,
      sourceBytes: decoded.verification.originalBytes.toString(10),
      recipients,
      recoveryIdentityId: identity.identityId,
      provider: ageToolPin(profileId),
      evidence,
    };
  } catch (error) {
    return failure(error, evidence, owned);
  }
}

/**
 * Decrypts a `.zre.age`, verifies it completely and returns the restored file's quarantine path — or removes
 * everything it wrote and returns the failure.
 */
export async function decryptAndRestore(options: DecryptAndRestoreOptions): Promise<RestoreSuccess | EnvelopeFailure> {
  const evidence = notRunEvidence();
  const owned = new Set<string>();
  // The profile the file's own header derives, read first so that every outcome — a refusal included — reports what
  // the bytes are, never what anyone claimed. Reading it refuses nothing; ageDecrypt re-inspects and decides.
  const headerProfileId = await headerProfileOf(options.agePath);
  try {
    await assertPrivateDirectory(options.stagingDir);
    const expected = options.expectedSourceSha256 == null ? null : requireSha(options.expectedSourceSha256, "expectedSourceSha256");
    const cipher = await hashFile(options.agePath);
    const identity = await resolveIdentityHandle(options.handle, {
      identityId: options.identityId,
      operation: "restore",
      inputSha256: cipher.sha256,
    });
    const run = runOptions(options);

    const stagedZre = path.join(options.stagingDir, `decrypted-${randomUUID()}.zre.partial`);
    owned.add(stagedZre);
    let decryptedProfileId: EnvelopeProfileId;
    try {
      decryptedProfileId = (await ageDecrypt(options.agePath, stagedZre, identityFilePathOf(identity), { ...run, profile: "any" })).profileId;
    } catch (error) {
      evidence.envelopeAuthentication = stateFor(error);
      throw error;
    }
    evidence.envelopeAuthentication = "passed";

    const restoredPath = path.join(options.stagingDir, `restored-${randomUUID()}.bin`);
    owned.add(restoredPath);
    let decoded: StagedDecode;
    try {
      decoded = await decodeStaged(stagedZre, { maxOriginalBytes: options.limits?.maxOriginalBytes, signal: options.signal, restoredPath });
    } catch (error) {
      evidence.integrity = stateFor(error);
      throw error;
    }
    // The bytes on disk, not the bytes handed to the sink.
    const restored = await hashFile(restoredPath);
    if (restored.sha256 !== decoded.verification.originalSha256 || BigInt(restored.bytes) !== decoded.verification.originalBytes) {
      evidence.integrity = "failed";
      throw new RiemannContractError("INTEGRITY_FAILED", "The restored file on disk differs from the verified decoded bytes.", { reason: "restored_bytes_differ" });
    }
    evidence.integrity = "passed";
    if (expected !== null) {
      if (restored.sha256 !== expected) {
        evidence.bitExactRoundTrip = "failed";
        throw new RiemannContractError("INTEGRITY_FAILED", "The restored file is not the expected original.", { reason: "expected_source_mismatch" });
      }
      evidence.bitExactRoundTrip = "passed";
    }

    await fs.unlink(stagedZre);
    owned.delete(stagedZre);
    return {
      ok: true,
      profileId: decryptedProfileId,
      restoredPath,
      restoredSha256: restored.sha256,
      restoredBytes: toCount(restored.bytes),
      ciphertextSha256: cipher.sha256,
      ciphertextBytes: toCount(cipher.bytes),
      innerSha256: decoded.innerSha256,
      innerBytes: toCount(decoded.innerBytes),
      filenameAdvisory: decoded.verification.manifest.filename_advisory ?? null,
      // The decryption launch (`-d -i /dev/fd/4`) is the same for both profiles, so a restore records the one decrypt
      // launch policy; the profile itself is `profileId`, derived from the header.
      provider: ageToolPin(),
      evidence,
    };
  } catch (error) {
    return { ...(await failure(error, evidence, owned)), profileId: headerProfileId };
  }
}

/** The profile a file's header derives (provider inspectAgeHeaderProfile), or null when it derives none or is unreadable. */
async function headerProfileOf(file: string): Promise<EnvelopeProfileId | null> {
  let handle: FileHandle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return null;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    const prefix = Buffer.alloc(Math.min(stat.size, AGE_HEADER_MAX));
    const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
    return inspectAgeHeaderProfile(prefix.subarray(0, bytesRead), stat.size).profileId;
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
}
