/**
 * MODEL-CACHE LIFECYCLE RECORD (P11-T05, 2026-12-01): what an archived model copy IS, so that it can never be taken
 * for the live weights.
 *
 * The disposable model-cache experiment (P11-T04, scripts/riemann/model-cache/) archives READ-ONLY COPIES of model
 * files. It never moves, rewrites or deletes an original. Each archived copy is described by one record:
 *
 *  - `liveWeights` is the literal `false`. A loader-facing caller asks `servableAsLiveWeights(record)`, which is
 *    always false. A record is evidence about a copy and never a path a model loader may be pointed at.
 *  - The copy and its disposable root must lie OUTSIDE every live model root that the caller names, and inside a
 *    registered disposable root (a `_disposable/` path). A record that places a copy among the live weights is refused.
 *  - The copy's SHA-256 equals the source's, which proves that the copy was verified before it was measured.
 *  - `restore.verified` is true only when the restored digest equals the source digest and at least one named
 *    verifier ran. A mismatch can only be recorded as unverified.
 *  - Each record has an expiry no later than MODEL_CACHE_MAX_DAYS after its creation, the disposable convention. An
 *    expired record describes bytes the housekeeping timer may already have removed.
 *
 * Losing these records cannot destroy an original: nothing here deletes anything, and the originals are never
 * written. Pinning, refcounts and garbage collection of a REAL cache are not built here; whether one is worth building
 * is P11-T06's measured question (docs/riemann/research/P11-model-cache-2026-12-01.md).
 *
 * Plain module, with no server-only marker, because the experiment's driver script imports it with Node's
 * type stripping.
 */
import { isCount, isSha256, isProductionCodecId } from "../contracts.ts";
import { canonicalizeJcs, type JcsValue } from "../jcs.ts";
import { createHash } from "node:crypto";
import path from "node:path";

export const MODEL_CACHE_RECORD_SCHEMA = "riemann-model-cache-record/v1" as const;
export const MODEL_CACHE_RECORD_KIND = "disposable-archived-model-copy" as const;
/** The disposable convention's longest registration; a record may not outlive its directory's marker. */
export const MODEL_CACHE_MAX_DAYS = 14;
export const MODEL_FORMATS = ["safetensors", "gguf", "other"] as const;
export type ModelFormat = (typeof MODEL_FORMATS)[number];

export interface ModelCacheRecord {
  readonly schema: typeof MODEL_CACHE_RECORD_SCHEMA;
  readonly recordKind: typeof MODEL_CACHE_RECORD_KIND;
  readonly liveWeights: false;
  readonly source: { readonly path: string; readonly sha256: string; readonly byteLength: string; readonly format: ModelFormat };
  readonly copy: { readonly path: string; readonly sha256: string; readonly readOnly: true; readonly disposableRoot: string };
  readonly archive: {
    readonly codecId: string;
    readonly level: number | null;
    readonly chunkRawBytes: string;
    readonly byteLength: string;
    readonly sha256: string;
    /** The Riemann artifact and run that produced it, when it was made through the governed worker. */
    readonly artifactId: string | null;
    readonly runId: string | null;
  };
  readonly restore: { readonly verified: boolean; readonly restoredSha256: string | null; readonly verifiers: readonly string[]; readonly verifiedAt: string | null };
  readonly createdAt: string;
  readonly expiresAt: string;
}

export class ModelCacheRecordError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) { super(message); this.name = "ModelCacheRecordError"; this.reason = reason; }
}

const fail = (reason: string, message: string): never => { throw new ModelCacheRecordError(reason, message); };
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const DAY_MS = 86_400_000;

function exactKeys(value: unknown, keys: readonly string[], where: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("shape", `${where} must be an object.`);
  const record = value as Record<string, unknown>;
  const got = Object.keys(record).sort().join(",");
  if (got !== [...keys].sort().join(",")) fail("shape", `${where} must have exactly: ${[...keys].sort().join(", ")}.`);
  return record;
}

function absolute(value: unknown, where: string): string {
  if (typeof value !== "string" || !path.isAbsolute(value) || path.normalize(value) !== value || value.includes("\0")) {
    fail("path", `${where} must be a normalized absolute path.`);
  }
  return value as string;
}

/** True when `child` is `parent` or lies beneath it (purely lexical; both normalized absolute paths). */
export function pathWithin(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function instant(value: unknown, where: string): number {
  if (typeof value !== "string" || !ISO.test(value) || !Number.isFinite(Date.parse(value))) fail("time", `${where} must be an ISO-8601 UTC instant.`);
  return Date.parse(value as string);
}

/**
 * Validate a record against the live model roots it must stay out of. Returns the same record, typed; throws
 * ModelCacheRecordError with a stable `reason` otherwise.
 */
export function validateModelCacheRecord(value: unknown, context: { readonly liveModelRoots: readonly string[] }): ModelCacheRecord {
  if (context.liveModelRoots.length === 0) fail("live_roots", "Name at least one live model root to keep the copy out of.");
  const liveRoots = context.liveModelRoots.map((root, i) => absolute(root, `liveModelRoots[${i}]`));
  const r = exactKeys(value, ["schema", "recordKind", "liveWeights", "source", "copy", "archive", "restore", "createdAt", "expiresAt"], "record");
  if (r.schema !== MODEL_CACHE_RECORD_SCHEMA) fail("schema", `schema must be ${MODEL_CACHE_RECORD_SCHEMA}.`);
  if (r.recordKind !== MODEL_CACHE_RECORD_KIND) fail("kind", `recordKind must be ${MODEL_CACHE_RECORD_KIND}.`);
  if (r.liveWeights !== false) fail("live_weights", "An archived model copy is never the live weights: liveWeights must be false.");

  const source = exactKeys(r.source, ["path", "sha256", "byteLength", "format"], "source");
  absolute(source.path, "source.path");
  if (!isSha256(source.sha256)) fail("digest", "source.sha256 must be lowercase SHA-256 hex.");
  if (!isCount(source.byteLength) || source.byteLength === "0") fail("size", "source.byteLength must be a positive canonical Count.");
  if (!(MODEL_FORMATS as readonly unknown[]).includes(source.format)) fail("format", `source.format must be one of ${MODEL_FORMATS.join(", ")}.`);

  const copy = exactKeys(r.copy, ["path", "sha256", "readOnly", "disposableRoot"], "copy");
  const copyPath = absolute(copy.path, "copy.path");
  const disposableRoot = absolute(copy.disposableRoot, "copy.disposableRoot");
  if (!disposableRoot.split(path.sep).includes("_disposable")) fail("not_disposable", "copy.disposableRoot must be a registered _disposable/ directory.");
  if (!pathWithin(copyPath, disposableRoot) || copyPath === disposableRoot) fail("outside_disposable", "copy.path must lie inside copy.disposableRoot.");
  for (const root of liveRoots) {
    if (pathWithin(copyPath, root) || pathWithin(disposableRoot, root) || pathWithin(root, disposableRoot)) {
      fail("inside_live_root", "The copy and its disposable root must lie outside every live model root.");
    }
  }
  if (copyPath === source.path) fail("copy_is_source", "The copy cannot be the source file.");
  if (copy.readOnly !== true) fail("copy_writable", "The measured copy must be read-only.");
  if (copy.sha256 !== source.sha256) fail("copy_unverified", "The copy's SHA-256 must equal the source's before anything is measured.");

  const archive = exactKeys(r.archive, ["codecId", "level", "chunkRawBytes", "byteLength", "sha256", "artifactId", "runId"], "archive");
  if (!isProductionCodecId(archive.codecId)) fail("codec", "archive.codecId must be a production codec.");
  if (archive.codecId === "raw/v1" ? archive.level !== null : !Number.isInteger(archive.level)) fail("codec", "archive.level must be null for raw/v1 and an integer for zstd/v1.");
  if (!isCount(archive.chunkRawBytes) || archive.chunkRawBytes === "0") fail("size", "archive.chunkRawBytes must be a positive Count.");
  if (!isCount(archive.byteLength) || archive.byteLength === "0") fail("size", "archive.byteLength must be a positive Count.");
  if (!isSha256(archive.sha256)) fail("digest", "archive.sha256 must be lowercase SHA-256 hex.");
  if (archive.sha256 === source.sha256) fail("archive_is_source", "The archive is a container, not the source bytes.");
  for (const key of ["artifactId", "runId"] as const) {
    const v = archive[key];
    if (v !== null && (typeof v !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))) fail("id", `archive.${key} must be a UUID v4 or null.`);
  }

  const restore = exactKeys(r.restore, ["verified", "restoredSha256", "verifiers", "verifiedAt"], "restore");
  if (typeof restore.verified !== "boolean") fail("restore", "restore.verified must be a boolean.");
  if (restore.restoredSha256 !== null && !isSha256(restore.restoredSha256)) fail("digest", "restore.restoredSha256 must be SHA-256 hex or null.");
  if (!Array.isArray(restore.verifiers) || restore.verifiers.some((v) => typeof v !== "string" || v.length === 0 || v.length > 120)) fail("restore", "restore.verifiers must be a list of verifier names.");
  if (restore.verified) {
    if (restore.restoredSha256 !== source.sha256) fail("restore_mismatch", "A restore is verified only when its digest equals the source's.");
    if ((restore.verifiers as unknown[]).length === 0) fail("restore", "A verified restore names the verifiers that checked it.");
    instant(restore.verifiedAt, "restore.verifiedAt");
  } else if (restore.verifiedAt !== null) {
    fail("restore", "An unverified restore has no verifiedAt.");
  }

  const created = instant(r.createdAt, "createdAt");
  const expires = instant(r.expiresAt, "expiresAt");
  if (expires <= created) fail("expiry", "expiresAt must follow createdAt.");
  if (expires - created > MODEL_CACHE_MAX_DAYS * DAY_MS) fail("expiry", `A disposable record expires within ${MODEL_CACHE_MAX_DAYS} days.`);
  return value as ModelCacheRecord;
}

/** An archived model copy is never served to a model loader. Always false; exists so a caller has to ask. */
export function servableAsLiveWeights(_record: ModelCacheRecord): false {
  return false;
}

/** "expired" once the record's directory may have been reclaimed; its bytes are then not assumed to exist. */
export function modelCacheRecordState(record: ModelCacheRecord, now: Date): "current" | "expired" {
  return now.getTime() >= Date.parse(record.expiresAt) ? "expired" : "current";
}

/** SHA-256 of the record's RFC 8785 canonical JSON: its identity in the evidence index. */
export function modelCacheRecordSha256(record: ModelCacheRecord): string {
  return createHash("sha256").update(canonicalizeJcs(record as unknown as JcsValue)).digest("hex");
}
