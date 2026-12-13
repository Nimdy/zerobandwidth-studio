import "server-only";
import { execFile, type ExecFileException } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";

import { getForensicExport, readExportBundle, FORENSIC_EXPORT_MAX_BYTES, type ForensicExportRecord } from "@/lib/forensics/export";
import { ForensicError } from "@/lib/forensics/contracts";
import { RiemannContractError, isSha256, isUuid, toCount, type ArtifactRef, type EvidenceState } from "../contracts";
import { BASELINE_PROFILE } from "../limits";
import {
  canonicalSha256,
  findArtifactByLocator,
  findRequestKey,
  getArtifact,
  insertArtifact,
  insertArtifactProvenance,
  insertRequestKey,
  riemannWrite,
  type ArtifactRecord,
} from "../store-server";
import { hashVerifiedFile } from "../storage-server";

/**
 * RIEMANN ⇄ FORENSICS: WRAPPING A SEALED EXPORT (P12). docs/riemann/research/P12-forensics-wrapper-2026-12-01.md §1
 * maps the contract this module relies on; Forensics code is read-only here and nothing in it changes.
 *
 *  - RESOLVE (POST /api/riemann/inputs/resolve): a FINALIZED export only. Forensics inserts the immutable
 *    `forensic_exports` row after the archive is written, fsynced and chmod 0440 (lib/forensics/export.ts), so a row is
 *    the finalization signal and `getForensicExport` is the only lookup: no path is accepted and the exports root is
 *    never listed or opened here. The recorded `archive_sha256` must equal the caller's expectedSha256, and the bytes
 *    served by the owner's verified stream (`readExportBundle`, same-descriptor hash before serving) are hashed AGAIN
 *    here as they stream. The registration is one append-only `riemann_artifacts` row (kind "forensic-export", owner
 *    "forensics", locator `forensics-export:<exportId>`) and its provenance row. NOTHING IS COPIED OR WRITTEN: the
 *    Forensics archive, its row, receipts and audit are untouched.
 *  - PACK: the executor streams the original through the same owner into a private attempt-owned snapshot (exclusive
 *    create, 0400, digest-checked) and gives the ZRE provider that copy; it never hands the provider, or anything
 *    else, the Forensics path or inode. The snapshot is deleted when the run settles.
 *  - RESTORE of a container whose recorded parent is a forensic-export reference: three SEPARATE results — envelope
 *    authentication (when encrypted), byte-exact parent-hash equality, and the EXISTING Forensics offline verifier
 *    (scripts/verify-forensic-bundle.py from this trusted checkout, fixed argv, `python3 -I -B`, no shell, nothing
 *    from the archive executed or extracted) with its own limitation text verbatim. An envelope success alone never
 *    marks the bundle valid; only parent equality AND the original verifier's "verified" do, and only then is the
 *    restored file published.
 *
 * A wrapper is a storage/transport transformation of exact sealed bytes. It is not a new forensic observation, a
 * source acquisition, a change to chain-of-custody assertions, a trusted timestamp or an authenticity claim.
 */

export const FORENSIC_EXPORT_LOCATOR_PREFIX = "forensics-export:" as const;
export const RESOLVE_SCOPE = "POST /api/riemann/inputs/resolve";
export const RESOLVE_FIELDS = ["owner", "exportId", "expectedSha256"] as const;
export const FORENSIC_SNAPSHOT_NAME = "forensic-source.tar";
export const FORENSIC_WRAPPER_SCHEMA = "riemann-forensic-wrapper/v1" as const;
export const FORENSIC_RESTORE_SCHEMA = "riemann-forensic-restore-verification/v1" as const;
export const TRANSFORMATION_STATEMENT = "Storage/transport transformation of the exact sealed Forensics export bytes, not a new forensic observation, source acquisition or change to chain-of-custody assertions.";
export const WRAPPER_LIMITATIONS: readonly string[] = [
  TRANSFORMATION_STATEMENT,
  "The wrapper adds no originals, runtime records or report selections: it carries exactly the sealed archive bytes, so the source export's own includeOriginals choice and contents are unchanged.",
  "Compression and age encryption do not establish acquisition authenticity, a trusted timestamp, legal compliance or any analyzer qualification.",
];
export const ENVELOPE_IS_NOT_VALIDITY = "Envelope authentication proves only that the ciphertext was not altered for the chosen identity; it never marks the forensic bundle valid. Validity of the restored bundle rests on byte-exact equality with its parent export AND the original Forensics verifier.";

export function forensicExportLocator(exportId: string): string {
  if (!isUuid(exportId)) throw new RiemannContractError("INVALID_ID", "exportId must be a canonical UUID v4.");
  return `${FORENSIC_EXPORT_LOCATOR_PREFIX}${exportId}`;
}

/** The Forensics export ID a reference names, or null when the record is not a forensic-export reference. */
export function forensicExportIdOf(artifact: Pick<ArtifactRecord, "kind" | "owner" | "locator">): string | null {
  if (artifact.kind !== "forensic-export" || artifact.owner !== "forensics" || !artifact.locator.startsWith(FORENSIC_EXPORT_LOCATOR_PREFIX)) return null;
  const id = artifact.locator.slice(FORENSIC_EXPORT_LOCATOR_PREFIX.length);
  return isUuid(id) ? id : null;
}

/** The finalized Forensics record, or the named refusal. The owner's own lookup; never a path. */
function finalizedRecord(exportId: string): ForensicExportRecord {
  let record: ForensicExportRecord | null;
  try { record = getForensicExport(exportId); }
  catch (error) {
    if (error instanceof ForensicError) throw new RiemannContractError("INVALID_ID", "exportId must be a canonical Forensics export ID.");
    console.error("[riemann-forensics] export lookup failed", error);
    throw new RiemannContractError("RESOURCE_UNAVAILABLE", "The Forensics export record could not be read.", { reason: "forensics_unreadable" });
  }
  if (!record) {
    throw new RiemannContractError("NOT_FOUND", "No finalized Forensics export has that ID. An export still being written has no record yet, and a missing one has none at all; neither can be wrapped.", { reason: "not_finalized" });
  }
  return record;
}

/**
 * Stream the export through the Forensics owner (`readExportBundle` verifies the whole file against its recorded
 * digest on the same descriptor before serving it) and hash what arrives here. `sink` sees exactly the hashed bytes.
 * Any failure — gone, replaced, changed while read, a different digest — is SOURCE_CHANGED "export_bytes_unverifiable".
 */
async function streamVerifiedExport(record: ForensicExportRecord, sink?: (chunk: Uint8Array) => Promise<void>): Promise<{ sha256: string; byteLength: bigint }> {
  const hash = createHash("sha256");
  let total = BigInt(0);
  try {
    const opened = await readExportBundle(record.id);
    if (opened.record.sha256 !== record.sha256 || opened.byteLength !== record.byteLength) throw new Error("record moved");
    const reader = opened.stream.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hash.update(value);
        total += BigInt(value.byteLength);
        if (total > BigInt(record.byteLength)) throw new Error("longer than recorded");
        if (sink) await sink(value);
      }
    } finally { await reader.cancel().catch(() => undefined); }
  } catch (error) {
    if (error instanceof RiemannContractError && error.code === "DISK_FULL") throw error;
    if (!(error instanceof ForensicError)) console.error("[riemann-forensics] export stream failed", error);
    throw new RiemannContractError("SOURCE_CHANGED", "The Forensics export's bytes could not be verified against their record through the Forensics owner.", { reason: "export_bytes_unverifiable" });
  }
  const sha256 = hash.digest("hex");
  if (sha256 !== record.sha256 || total !== BigInt(record.byteLength)) {
    throw new RiemannContractError("SOURCE_CHANGED", "The Forensics export streamed bytes that differ from its recorded archive SHA-256.", { reason: "export_bytes_unverifiable" });
  }
  return { sha256, byteLength: total };
}

export interface ForensicExportSource {
  readonly owner: "forensics";
  readonly exportId: string;
  readonly caseId: string;
  readonly receiptId: string;
  readonly archiveSha256: string;
  readonly byteLength: string;
  readonly includeOriginals: boolean;
  readonly exportCreatedAt: string;
  readonly finalized: true;
}

function sourceOf(record: ForensicExportRecord): ForensicExportSource {
  return {
    owner: "forensics", exportId: record.id, caseId: record.caseId, receiptId: record.receiptId,
    archiveSha256: record.sha256, byteLength: toCount(record.byteLength), includeOriginals: record.includeOriginals,
    exportCreatedAt: record.createdAt, finalized: true,
  };
}

export interface ResolveResult { readonly artifact: ArtifactRef; readonly source: ForensicExportSource; readonly registered: boolean }

/**
 * Resolve one finalized Forensics export into an immutable Riemann input reference. Validation, the owner's record,
 * the caller's digest and the owner's verified stream all pass before anything is written; the only writes are the
 * reference row, its provenance and the request key, in one transaction. A second resolve of the same export returns
 * the same reference.
 */
export async function resolveForensicExportInput(body: Record<string, unknown>, idempotencyKey: string): Promise<ResolveResult> {
  if (body.owner !== "forensics") throw new RiemannContractError("SPEC_INVALID", 'owner must be "forensics" or "studio", the owners an input can be resolved through.', { reason: "owner_unsupported" });
  if (!isUuid(body.exportId)) throw new RiemannContractError("INVALID_ID", "exportId must be a canonical UUID v4.");
  if (!isSha256(body.expectedSha256)) throw new RiemannContractError("SPEC_INVALID", "expectedSha256 must be lowercase SHA-256 hex.");
  const exportId = body.exportId;
  const expectedSha256 = body.expectedSha256;
  const requestSha256 = canonicalSha256({ owner: "forensics", exportId, expectedSha256 });
  const prior = findRequestKey(RESOLVE_SCOPE, idempotencyKey);
  if (prior && prior.requestSha256 !== requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already resolved a different request.");
  if (process.env.ZB_RIEMANN_ENABLED === "0") throw new RiemannContractError("HOST_UNQUALIFIED", "ZB_RIEMANN_ENABLED=0 turns the Riemann Lab off on this host.");

  const record = finalizedRecord(exportId);
  if (record.sha256 !== expectedSha256) {
    throw new RiemannContractError("SOURCE_CHANGED", "The finalized export's recorded archive SHA-256 differs from expectedSha256.", { reason: "recorded_digest_mismatch" });
  }
  if (!Number.isSafeInteger(record.byteLength) || record.byteLength > FORENSIC_EXPORT_MAX_BYTES || BigInt(record.byteLength) > BASELINE_PROFILE.maxExpandedBytes) {
    throw new RiemannContractError("PAYLOAD_LIMIT", "The export exceeds the 4 GiB bound a Riemann input may have.", { reason: "export_exceeds_bound" });
  }
  await streamVerifiedExport(record);

  const locator = forensicExportLocator(exportId);
  const source = sourceOf(record);
  return riemannWrite(() => {
    const raced = findRequestKey(RESOLVE_SCOPE, idempotencyKey);
    if (raced && raced.requestSha256 !== requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already resolved a different request.");
    let artifact = findArtifactByLocator("forensic-export", locator);
    let registered = false;
    if (artifact && (artifact.sha256 !== record.sha256 || artifact.byteLength !== toCount(record.byteLength))) {
      throw new RiemannContractError("SOURCE_CHANGED", "An earlier reference to this export records a different identity.", { reason: "reference_conflict" });
    }
    if (!artifact) {
      artifact = insertArtifact({ sha256: record.sha256, byteLength: BigInt(record.byteLength), kind: "forensic-export", owner: "forensics", locator });
      insertArtifactProvenance(artifact.artifactId, `Forensics export ${exportId.slice(0, 8)}`, {
        kind: "forensics_export_reference", schema: "riemann-forensic-export-ref/v1", ...source,
        copied: false, statement: "A reference resolved through the Forensics owner; the sealed archive was neither copied nor changed.",
      });
      registered = true;
    }
    if (!raced) insertRequestKey(RESOLVE_SCOPE, idempotencyKey, requestSha256, artifact.artifactId);
    return { artifact: { artifactId: artifact.artifactId, sha256: artifact.sha256, byteLength: artifact.byteLength, kind: artifact.kind, owner: artifact.owner }, source, registered };
  });
}

/**
 * The reference still names a finalized export with the same recorded digest (cheap: the Forensics row only). The full
 * byte verification happens when the snapshot streams.
 */
export function assertForensicReferenceCurrent(artifact: ArtifactRecord): ForensicExportRecord {
  const exportId = forensicExportIdOf(artifact);
  if (!exportId) throw new RiemannContractError("SOURCE_CHANGED", "The input is not a resolvable Forensics export reference.", { reason: "reference_malformed" });
  const record = finalizedRecord(exportId);
  if (record.sha256 !== artifact.sha256 || toCount(record.byteLength) !== artifact.byteLength) {
    throw new RiemannContractError("SOURCE_CHANGED", "The Forensics export record no longer names the referenced bytes.", { reason: "recorded_digest_mismatch" });
  }
  return record;
}

/** Admission: the record is current and the owner's stream still verifies. */
export async function verifyForensicReference(artifact: ArtifactRecord): Promise<ForensicExportRecord> {
  const record = assertForensicReferenceCurrent(artifact);
  await streamVerifiedExport(record);
  return record;
}

/**
 * Stream the original through the Forensics owner into the attempt's private snapshot (exclusive create, 0600 while
 * written, fsync, 0400), verified against the reference's digest as it streams and re-hashed from disk. The original
 * is only ever read. Returns the snapshot path and its object stamp. On any failure the partial snapshot is removed.
 */
export async function snapshotForensicExport(artifact: ArtifactRecord, attemptDir: string): Promise<{ path: string; stamp: string | null }> {
  const record = assertForensicReferenceCurrent(artifact);
  const target = path.join(attemptDir, FORENSIC_SNAPSHOT_NAME);
  const handle = await fs.open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  let closed = false;
  try {
    await streamVerifiedExport(record, async (chunk) => {
      let offset = 0;
      while (offset < chunk.byteLength) {
        const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOSPC" || error.code === "EDQUOT" || error.code === "EFBIG") throw new RiemannContractError("DISK_FULL", "Scratch space ran out while staging the export snapshot.", { reason: "snapshot_no_space" });
          throw error;
        });
        if (!bytesWritten) throw new Error("snapshot write made no progress");
        offset += bytesWritten;
      }
    });
    await handle.sync();
    await handle.close();
    closed = true;
    await fs.chmod(target, 0o400);
    const identity = await hashVerifiedFile(target, { byteLength: BigInt(artifact.byteLength), sha256: artifact.sha256 });
    return { path: target, stamp: identity.stamp ?? null };
  } catch (error) {
    if (!closed) await handle.close().catch(() => undefined);
    await fs.rm(target, { force: true }).catch(() => undefined);
    throw error;
  }
}

export function forensicSnapshotPath(attemptDir: string): string {
  return path.join(attemptDir, FORENSIC_SNAPSHOT_NAME);
}

/** The forensic-export reference a container was made from (its one recorded parent), or null. */
export function wrappedForensicParent(container: Pick<ArtifactRecord, "parents">): ArtifactRecord | null {
  if (container.parents.length !== 1) return null;
  const parent = getArtifact(container.parents[0]);
  return parent && forensicExportIdOf(parent) ? parent : null;
}

/** P12-T03 lineage for the pack receipt: parent, wrapper (and envelope) identities, and what the wrapper is not. */
export function forensicWrapperLineage(input: ArtifactRef, wrapper: { kind: "zre" | "zre-age"; sha256: string; byteLength: string; innerSha256: string; innerBytes: string; codec: unknown }): Record<string, unknown> {
  const artifact = getArtifact(input.artifactId);
  const exportId = artifact ? forensicExportIdOf(artifact) : null;
  let record: ForensicExportRecord | null = null;
  try { record = exportId ? getForensicExport(exportId) : null; } catch { record = null; }
  return {
    schema: FORENSIC_WRAPPER_SCHEMA,
    transformation: "storage-transport",
    statement: TRANSFORMATION_STATEMENT,
    parent: {
      owner: "forensics", referenceArtifactId: input.artifactId, exportId, archiveSha256: input.sha256, byteLength: input.byteLength,
      includeOriginals: record ? record.includeOriginals : null, finalized: record !== null,
    },
    wrapper: { containerSha256: wrapper.innerSha256, containerBytes: wrapper.innerBytes, codec: wrapper.codec },
    envelope: wrapper.kind === "zre-age" ? { ciphertextSha256: wrapper.sha256, ciphertextBytes: wrapper.byteLength } : null,
    privacy: {
      bytesWrapped: "exactly-the-sealed-archive",
      originalsAdded: false, runtimeRecordsAdded: false, reportSelectionsChanged: false,
      sourceIncludeOriginals: record ? record.includeOriginals : null,
    },
    limitations: [...WRAPPER_LIMITATIONS],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The existing Forensics offline verifier

export const FORENSIC_VERIFIER_SCRIPT = "scripts/verify-forensic-bundle.py";
const VERIFIER_OUTPUT_MAX = 1024 * 1024;
const VERIFIER_TIMEOUT_MS = 10 * 60 * 1000;

export interface OriginalVerifierOutcome {
  readonly state: "passed" | "failed" | "unavailable" | "cancelled";
  /** The verifier's own JSON on success (status, receiptSha256, filesVerified, originalsOmitted, limits …). */
  readonly report: Record<string, unknown> | null;
  /** The verifier's own refusal sentence on failure (host paths redacted), or why it could not run. */
  readonly error: string | null;
  readonly exitCode: number | null;
}

export type ForensicVerifierRunner = (file: string, expectedSha256: string, signal: AbortSignal) => Promise<OriginalVerifierOutcome>;

function redact(text: string, file: string): string {
  return text.split(file).join("<restored bundle>").split(path.dirname(file)).join("<attempt>").slice(0, 2000);
}

/** The verifier script's identity in this checkout, recorded beside its outcome. */
export async function forensicVerifierIdentity(): Promise<{ script: string; sha256: string | null; interpreter: string }> {
  let sha256: string | null = null;
  try { sha256 = createHash("sha256").update(await fs.readFile(path.join(process.cwd(), FORENSIC_VERIFIER_SCRIPT))).digest("hex"); }
  catch { sha256 = null; }
  return { script: FORENSIC_VERIFIER_SCRIPT, sha256, interpreter: "python3 -I -B" };
}

/**
 * Run the EXISTING offline verifier from this trusted checkout on one file: fixed argv, no shell, isolated Python
 * (`-I -B`), a minimal environment, bounded output and time. It inspects the archive without extracting members and
 * never executes anything the archive carries (the archive's own verifier member is just another hashed member).
 */
export const runForensicVerifier: ForensicVerifierRunner = (file, expectedSha256, signal) => new Promise((resolve) => {
  const script = path.join(process.cwd(), FORENSIC_VERIFIER_SCRIPT);
  execFile("python3", ["-I", "-B", script, file, "--expected-sha256", expectedSha256], {
    cwd: path.dirname(script), env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8" } as unknown as NodeJS.ProcessEnv, shell: false,
    timeout: VERIFIER_TIMEOUT_MS, maxBuffer: VERIFIER_OUTPUT_MAX, killSignal: "SIGKILL", signal, windowsHide: true, encoding: "utf8",
  }, (error: ExecFileException | null, stdout: string, stderr: string) => {
    const code: number | null = !error ? 0 : typeof error.code === "number" ? error.code : null;
    if (signal.aborted) { resolve({ state: "cancelled", report: null, error: "Cancelled while the original verifier ran.", exitCode: null }); return; }
    if (!error) {
      try {
        const report = JSON.parse(String(stdout)) as Record<string, unknown>;
        if (report && report.status === "verified") { resolve({ state: "passed", report, error: null, exitCode: 0 }); return; }
      } catch { /* fall through */ }
      resolve({ state: "failed", report: null, error: "The verifier exited 0 without a verified report.", exitCode: 0 });
      return;
    }
    if (code === 1) {
      let message = "The verifier rejected the bundle.";
      try {
        const parsed = JSON.parse(String(stderr)) as { status?: unknown; error?: unknown };
        if (parsed.status === "invalid" && typeof parsed.error === "string") message = parsed.error;
      } catch { /* keep the fixed sentence */ }
      resolve({ state: "failed", report: null, error: redact(message, file), exitCode: 1 });
      return;
    }
    const why = error.code === "ENOENT" ? "python3 is not installed on this host."
      : error.killed ? "The verifier exceeded its time or output bound and was stopped."
        : "The verifier could not complete.";
    resolve({ state: "unavailable", report: null, error: why, exitCode: code });
  });
});

/** The three separate rows and the verdict a forensic restore receipt carries. */
export function forensicRestoreRecord(input: {
  parent: ArtifactRecord;
  envelopeAuthentication: EvidenceState;
  restored: { sha256: string; byteLength: string } | null;
  verifier: OriginalVerifierOutcome | null;
  verifierIdentity: { script: string; sha256: string | null; interpreter: string };
}): Record<string, unknown> {
  const exportId = forensicExportIdOf(input.parent);
  let record: ForensicExportRecord | null = null;
  try { record = exportId ? getForensicExport(exportId) : null; } catch { record = null; }
  const parentEqual = input.restored === null ? null
    : input.restored.sha256 === input.parent.sha256 && input.restored.byteLength === input.parent.byteLength;
  const verifierState: EvidenceState | "cancelled" = input.verifier === null ? "not_run"
    : input.verifier.state === "passed" ? "passed" : input.verifier.state === "failed" ? "failed" : input.verifier.state === "cancelled" ? "cancelled" : "unavailable";
  const limitations = input.verifier?.report && typeof input.verifier.report.limits === "string" ? input.verifier.report.limits : null;
  return {
    schema: FORENSIC_RESTORE_SCHEMA,
    parent: {
      owner: "forensics", referenceArtifactId: input.parent.artifactId, exportId, archiveSha256: input.parent.sha256, byteLength: input.parent.byteLength,
      forensicsRecord: record === null ? "absent" : record.sha256 === input.parent.sha256 ? "present-and-equal" : "differs",
    },
    envelopeAuthentication: { state: input.envelopeAuthentication, statement: ENVELOPE_IS_NOT_VALIDITY },
    parentHashEquality: {
      state: parentEqual === null ? "not_run" : parentEqual ? "passed" : "failed",
      expectedSha256: input.parent.sha256, expectedBytes: input.parent.byteLength,
      observedSha256: input.restored?.sha256 ?? null, observedBytes: input.restored?.byteLength ?? null,
    },
    originalVerifier: {
      state: verifierState,
      verifier: input.verifierIdentity,
      outcome: input.verifier?.state === "passed" ? "verified" : input.verifier?.state === "failed" ? "invalid" : null,
      report: input.verifier?.report ?? null,
      error: input.verifier?.error ?? null,
      /** The verifier's own limitation sentence, verbatim; null when it did not report one. */
      limitations,
    },
    bundleValid: parentEqual === true && verifierState === "passed",
    statement: ENVELOPE_IS_NOT_VALIDITY,
    limitations: [...WRAPPER_LIMITATIONS],
  };
}
