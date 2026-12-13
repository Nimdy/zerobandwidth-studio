import "server-only";
import { createHash, randomUUID } from "node:crypto";

import { cockpitDb } from "@/lib/server/sqlite";
import type { JobRecord } from "@/lib/projects/gpu-job-store";
import { canonicalizeJcs, serializeJcs, type JcsValue } from "./jcs";
import {
  ACTIVE_RUN_STATES,
  RIEMANN_RUN_VIEW_SCHEMA,
  RiemannContractError,
  TERMINAL_RUN_STATES,
  canTransition,
  isRunState,
  isUuid,
  toCount,
  type ArtifactKind,
  type ArtifactRef,
  type FrozenRunSpec,
  type Measurements,
  type Operation,
  type RiemannError,
  type RunState,
  type RunView,
  type Stage,
  type VerificationEvidence,
} from "./contracts";
import { API_PAGE_DEFAULT, API_PAGE_MAX, API_EVENT_PAGE_MAX, API_EVENT_PAGE_BYTES_MAX } from "./limits";
import { RECEIPT_SUPPORTED_SCHEMAS, displayIdentifier, isSupported } from "./compat";
import { manifestSha256, type DatasetManifest } from "./datasets/manifest";
import type { SplitAccessEvent } from "./datasets/splits";
import { isEnvelopeProfileId } from "./crypto/recipients";

/**
 * RIEMANN RECORDS over the central SQLite (lib/server/sqlite.ts owns the connection and the migration; the tables are
 * lib/riemann/schema-sql.ts). The cockpit_jobs row remains the execution/lease authority; these rows are the domain
 * record and are written by admission (one transaction with the job) and by the fenced executor.
 *
 * Every run write is a compare-and-set on its row revision and a legal transition (contracts.canTransition), and the
 * database triggers refuse an illegal one even if a caller skips this module.
 */

const now = () => new Date().toISOString();
export const sha256Hex = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
export const canonicalJson = (value: unknown): string => serializeJcs(value as JcsValue);
export const canonicalSha256 = (value: unknown): string => sha256Hex(canonicalizeJcs(value as JcsValue));

/** One write transaction: BEGIN IMMEDIATE at the top level, a named savepoint when already inside one. */
export function riemannWrite<T>(fn: () => T): T {
  const db = cockpitDb() as ReturnType<typeof cockpitDb> & { isTransaction?: boolean };
  if (db.isTransaction) {
    const name = `riemann_${randomUUID().replaceAll("-", "")}`;
    db.exec(`SAVEPOINT ${name}`);
    try {
      const result = fn();
      db.exec(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (error) {
      db.exec(`ROLLBACK TO SAVEPOINT ${name}`);
      db.exec(`RELEASE SAVEPOINT ${name}`);
      throw error;
    }
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Specs

export interface SpecRecord { readonly id: string; readonly sha256: string; readonly spec: RiemannRunSpec; readonly createdAt: string }

export function ensureSpec(spec: RiemannRunSpec): SpecRecord {
  const json = canonicalJson(spec);
  const sha256 = sha256Hex(canonicalizeJcs(spec as unknown as JcsValue));
  const db = cockpitDb();
  const existing = db.prepare("SELECT id, created_at FROM riemann_specs WHERE sha256 = ?").get(sha256) as { id: string; created_at: string } | undefined;
  if (existing) return { id: existing.id, sha256, spec, createdAt: existing.created_at };
  const id = randomUUID();
  const createdAt = now();
  db.prepare("INSERT INTO riemann_specs (id, schema, canonical_json, sha256, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, spec.schema, json, sha256, createdAt);
  return { id, sha256, spec, createdAt };
}

export function getSpec(specId: string): SpecRecord | null {
  const row = cockpitDb().prepare("SELECT id, sha256, canonical_json, created_at FROM riemann_specs WHERE id = ?").get(specId) as
    { id: string; sha256: string; canonical_json: string; created_at: string } | undefined;
  if (!row) return null;
  const spec = JSON.parse(row.canonical_json) as RiemannRunSpec;
  if (canonicalSha256(spec) !== row.sha256) throw new RiemannContractError("INTEGRITY_FAILED", "A stored run specification does not match its digest.");
  return { id: row.id, sha256: row.sha256, spec, createdAt: row.created_at };
}

// ---------------------------------------------------------------------------------------------------------------
// Runs, attempts, admissions

export interface RunRecord {
  readonly id: string;
  readonly specId: string;
  readonly jobId: string;
  readonly attemptId: string;
  readonly operation: Operation;
  readonly state: RunState;
  readonly stage: Stage | null;
  readonly stopRequested: boolean;
  readonly revision: number;
  readonly processedBytes: number;
  readonly totalBytes: number | null;
  readonly outputArtifactId: string | null;
  readonly receiptId: string | null;
  readonly reason: RiemannError | null;
  readonly retryOfRunId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface RunRow {
  id: string; spec_id: string; job_id: string; attempt_id: string; operation: Operation; state: string; stage: Stage | null;
  stop_requested: number; revision: number; processed_bytes: number; total_bytes: number | null; output_artifact_id: string | null;
  receipt_id: string | null; reason_json: string | null; retry_of_run_id: string | null; created_at: string; updated_at: string;
}

function rowToRun(row: RunRow): RunRecord {
  if (!isRunState(row.state)) throw new RiemannContractError("INTEGRITY_FAILED", "A stored run has an unknown state.");
  return {
    id: row.id, specId: row.spec_id, jobId: row.job_id, attemptId: row.attempt_id, operation: row.operation,
    state: row.state, stage: row.stage, stopRequested: row.stop_requested === 1, revision: row.revision,
    processedBytes: row.processed_bytes, totalBytes: row.total_bytes, outputArtifactId: row.output_artifact_id,
    receiptId: row.receipt_id, reason: row.reason_json ? JSON.parse(row.reason_json) as RiemannError : null,
    retryOfRunId: row.retry_of_run_id, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export function getRun(runId: string): RunRecord | null {
  if (!isUuid(runId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_runs WHERE id = ?").get(runId) as RunRow | undefined;
  return row ? rowToRun(row) : null;
}

export function activeRunForSpec(specId: string): RunRecord | null {
  const row = cockpitDb().prepare(
    "SELECT * FROM riemann_runs WHERE spec_id = ? AND state IN ('requested','queued','claimed','running','finalizing') LIMIT 1",
  ).get(specId) as RunRow | undefined;
  return row ? rowToRun(row) : null;
}

export interface AdmissionRecord { readonly scope: string; readonly key: string; readonly requestSha256: string; readonly runId: string }

export function findAdmission(scope: string, key: string): AdmissionRecord | null {
  const row = cockpitDb().prepare("SELECT scope, idempotency_key, request_sha256, run_id FROM riemann_admissions WHERE scope = ? AND idempotency_key = ?")
    .get(scope, key) as { scope: string; idempotency_key: string; request_sha256: string; run_id: string } | undefined;
  return row ? { scope: row.scope, key: row.idempotency_key, requestSha256: row.request_sha256, runId: row.run_id } : null;
}

/** Inserted inside `createRiemannTaskJob`'s savepoint: run, attempt, admission and first event. */
export function insertAdmittedRun(input: {
  readonly runId: string; readonly jobId: string; readonly attemptId: string; readonly specId: string;
  readonly operation: Operation; readonly totalBytes: number | null;
  readonly scope: string; readonly idempotencyKey: string; readonly requestSha256: string;
}): void {
  const db = cockpitDb();
  const ts = now();
  db.prepare(`INSERT INTO riemann_runs (id, spec_id, job_id, attempt_id, operation, state, stage, total_bytes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'queued', NULL, ?, ?, ?)`)
    .run(input.runId, input.specId, input.jobId, input.attemptId, input.operation, input.totalBytes, ts, ts);
  db.prepare("INSERT INTO riemann_attempts (id, run_id, attempt_number, created_at, updated_at) VALUES (?, ?, 1, ?, ?)")
    .run(input.attemptId, input.runId, ts, ts);
  db.prepare("INSERT INTO riemann_admissions (scope, idempotency_key, request_sha256, run_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(input.scope, input.idempotencyKey, input.requestSha256, input.runId, ts);
  appendEvent(input.runId, "admitted", { stage: null, message: "Admitted to the shared worker lane." });
}

export interface RunPatch {
  readonly state?: RunState;
  readonly stage?: Stage | null;
  readonly stopRequested?: true;
  readonly processedBytes?: number;
  readonly totalBytes?: number | null;
  readonly outputArtifactId?: string;
  readonly receiptId?: string;
  readonly reason?: RiemannError | null;
}

/**
 * Compare-and-set one run write on its revision. Returns the new record, or null when the row moved (another writer
 * advanced the revision). An illegal transition throws STALE_REVISION before touching the row.
 */
export function updateRun(runId: string, expectedRevision: number, patch: RunPatch): RunRecord | null {
  const current = getRun(runId);
  if (!current || current.revision !== expectedRevision) return null;
  if (TERMINAL_RUN_STATES.has(current.state)) return null;
  const state = patch.state ?? current.state;
  if (state !== current.state && !canTransition(current.state, state)) {
    throw new RiemannContractError("STALE_REVISION", `Run state cannot move from ${current.state} to ${state}.`);
  }
  const written = cockpitDb().prepare(`UPDATE riemann_runs SET state = ?, stage = ?, stop_requested = ?, revision = revision + 1,
      processed_bytes = ?, total_bytes = ?, output_artifact_id = ?, receipt_id = ?, reason_json = ?, updated_at = ?
    WHERE id = ? AND revision = ?`).run(
    state,
    patch.stage === undefined ? current.stage : patch.stage,
    patch.stopRequested || current.stopRequested ? 1 : 0,
    patch.processedBytes ?? current.processedBytes,
    patch.totalBytes === undefined ? current.totalBytes : patch.totalBytes,
    patch.outputArtifactId ?? current.outputArtifactId,
    patch.receiptId ?? current.receiptId,
    patch.reason === undefined ? (current.reason ? JSON.stringify(current.reason) : null) : patch.reason ? JSON.stringify(patch.reason) : null,
    now(), runId, expectedRevision,
  );
  if (written.changes !== 1) return null;
  if (state !== current.state || (patch.stage !== undefined && patch.stage !== current.stage)) {
    appendEvent(runId, state !== current.state ? `state.${state}` : "stage", { stage: patch.stage === undefined ? current.stage : patch.stage, message: patch.reason?.message ?? null });
  }
  return getRun(runId);
}

export interface AttemptRecord {
  readonly id: string; readonly runId: string;
  readonly launch: Record<string, unknown> | null; readonly child: Record<string, unknown> | null;
  readonly processState: "not-launched" | "launch-intended" | "running" | "exited" | "terminated" | "unresolved";
  readonly outcome: string | null;
}

export function getAttempt(attemptId: string): AttemptRecord | null {
  const row = cockpitDb().prepare("SELECT * FROM riemann_attempts WHERE id = ?").get(attemptId) as
    { id: string; run_id: string; launch_json: string | null; child_json: string | null; process_state: AttemptRecord["processState"]; outcome: string | null } | undefined;
  if (!row) return null;
  return {
    id: row.id, runId: row.run_id,
    launch: row.launch_json ? JSON.parse(row.launch_json) : null,
    child: row.child_json ? JSON.parse(row.child_json) : null,
    processState: row.process_state, outcome: row.outcome,
  };
}

export function updateAttempt(attemptId: string, patch: { launch?: Record<string, unknown>; child?: Record<string, unknown>; processState?: AttemptRecord["processState"]; outcome?: string }): void {
  const current = getAttempt(attemptId);
  if (!current) throw new RiemannContractError("NOT_FOUND", "Attempt not found.");
  cockpitDb().prepare("UPDATE riemann_attempts SET launch_json = ?, child_json = ?, process_state = ?, outcome = ?, updated_at = ? WHERE id = ?").run(
    patch.launch ? JSON.stringify(patch.launch) : current.launch ? JSON.stringify(current.launch) : null,
    patch.child ? JSON.stringify(patch.child) : current.child ? JSON.stringify(current.child) : null,
    patch.processState ?? current.processState,
    patch.outcome ?? current.outcome,
    now(), attemptId,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Events

export interface RunEvent { readonly sequence: number; readonly kind: string; readonly stage: Stage | null; readonly at: string; readonly message?: string }

export function appendEvent(runId: string, kind: string, payload: { stage: Stage | null; message?: string | null }): number {
  const db = cockpitDb();
  const row = db.prepare("SELECT COALESCE(MAX(sequence), 0) AS last FROM riemann_events WHERE run_id = ?").get(runId) as { last: number };
  const sequence = row.last + 1;
  const body: Record<string, unknown> = { stage: payload.stage };
  if (payload.message) body.message = payload.message.slice(0, 1000);
  db.prepare("INSERT INTO riemann_events (run_id, sequence, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(runId, sequence, kind, JSON.stringify(body), now());
  return sequence;
}

export function listEvents(runId: string, after: number, limit: number): { events: RunEvent[]; nextSequence: number } {
  const bounded = Math.max(1, Math.min(API_EVENT_PAGE_MAX, limit));
  const rows = cockpitDb().prepare("SELECT sequence, kind, payload_json, created_at FROM riemann_events WHERE run_id = ? AND sequence > ? ORDER BY sequence ASC LIMIT ?")
    .all(runId, after, bounded) as { sequence: number; kind: string; payload_json: string; created_at: string }[];
  const events: RunEvent[] = [];
  let bytes = 0;
  for (const row of rows) {
    const payload = JSON.parse(row.payload_json) as { stage?: Stage | null; message?: string };
    const event: RunEvent = { sequence: row.sequence, kind: row.kind, stage: payload.stage ?? null, at: row.created_at, ...(payload.message ? { message: payload.message } : {}) };
    bytes += Buffer.byteLength(JSON.stringify(event));
    if (bytes > API_EVENT_PAGE_BYTES_MAX && events.length > 0) break;
    events.push(event);
  }
  return { events, nextSequence: events.length ? events[events.length - 1].sequence : after };
}

// ---------------------------------------------------------------------------------------------------------------
// Artifacts and receipts

export interface ArtifactRecord extends ArtifactRef { readonly locator: string; readonly parents: string[]; readonly createdAt: string }

/**
 * One append-only artifact row. `owner` is "riemann" for every object in Riemann's private root; "forensics" only for
 * a forensic-export REFERENCE (lib/riemann/integrations/forensics-server.ts), whose locator names the Forensics export
 * ID and whose bytes stay with their owner.
 */
export function insertArtifact(input: { sha256: string; byteLength: bigint; kind: ArtifactKind; locator: string; parents?: string[]; owner?: ArtifactRef["owner"] }): ArtifactRecord {
  const id = randomUUID();
  const createdAt = now();
  const owner = input.owner ?? "riemann";
  cockpitDb().prepare("INSERT INTO riemann_artifacts (id, sha256, byte_length, kind, owner, locator, parents_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, input.sha256, input.byteLength, input.kind, owner, input.locator, JSON.stringify(input.parents ?? []), createdAt);
  return { artifactId: id, sha256: input.sha256, byteLength: input.byteLength.toString(10), kind: input.kind, owner, locator: input.locator, parents: input.parents ?? [], createdAt };
}

/** The first (oldest) artifact of a kind recorded at a locator, or null. */
export function findArtifactByLocator(kind: ArtifactKind, locator: string): ArtifactRecord | null {
  const row = cockpitDb().prepare("SELECT id FROM riemann_artifacts WHERE kind = ? AND locator = ? ORDER BY created_at, id LIMIT 1").get(kind, locator) as { id: string } | undefined;
  return row ? getArtifact(row.id) : null;
}

/** Every artifact of a kind and owner recorded at a locator, oldest first (a content-addressed object may have several). */
export function findArtifactsByLocator(kind: ArtifactKind, owner: ArtifactRef["owner"], locator: string): ArtifactRecord[] {
  const rows = cockpitDb().prepare("SELECT id FROM riemann_artifacts WHERE kind = ? AND owner = ? AND locator = ? ORDER BY created_at, id").all(kind, owner, locator) as { id: string }[];
  return rows.map((row) => getArtifact(row.id)!).filter(Boolean);
}

export function getArtifact(artifactId: string): ArtifactRecord | null {
  if (!isUuid(artifactId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_artifacts WHERE id = ?").get(artifactId) as
    { id: string; sha256: string; byte_length: number | bigint; kind: ArtifactKind; owner: ArtifactRef["owner"]; locator: string; parents_json: string; created_at: string } | undefined;
  if (!row) return null;
  return { artifactId: row.id, sha256: row.sha256, byteLength: BigInt(row.byte_length).toString(10), kind: row.kind, owner: row.owner, locator: row.locator, parents: JSON.parse(row.parents_json), createdAt: row.created_at };
}

export function artifactRef(record: ArtifactRecord): ArtifactRef {
  return { artifactId: record.artifactId, sha256: record.sha256, byteLength: record.byteLength, kind: record.kind, owner: record.owner };
}

export interface ReceiptRecord { readonly id: string; readonly runId: string; readonly attemptId: string; readonly sha256: string; readonly receipt: Record<string, unknown>; readonly createdAt: string }

export function insertReceipt(runId: string, attemptId: string, receipt: Record<string, unknown>): ReceiptRecord {
  const id = randomUUID();
  const body = { ...receipt, receiptId: id };
  const json = canonicalJson(body);
  const sha256 = canonicalSha256(body);
  const createdAt = now();
  cockpitDb().prepare("INSERT INTO riemann_receipts (id, run_id, attempt_id, schema, canonical_json, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, runId, attemptId, String(receipt.schema), json, sha256, createdAt);
  return { id, runId, attemptId, sha256, receipt: body, createdAt };
}

export function getReceipt(receiptId: string): ReceiptRecord | null {
  if (!isUuid(receiptId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_receipts WHERE id = ?").get(receiptId) as
    { id: string; run_id: string; attempt_id: string; sha256: string; canonical_json: string; created_at: string } | undefined;
  if (!row) return null;
  return { id: row.id, runId: row.run_id, attemptId: row.attempt_id, sha256: row.sha256, receipt: JSON.parse(row.canonical_json), createdAt: row.created_at };
}

export function receiptForAttempt(attemptId: string): ReceiptRecord | null {
  const row = cockpitDb().prepare("SELECT id FROM riemann_receipts WHERE attempt_id = ?").get(attemptId) as { id: string } | undefined;
  return row ? getReceipt(row.id) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Uploads

export type UploadState = "reserved" | "receiving" | "complete" | "failed" | "expired";
export type UploadPurpose = "input" | "archive";
export interface UploadRecord {
  readonly id: string; readonly state: UploadState; readonly purpose: UploadPurpose;
  readonly declaredBytes: bigint; readonly expectedSha256: string | null;
  readonly artifactId: string | null; readonly errorCode: string | null; readonly expiresAt: string;
  readonly createdAt: string; readonly writerToken: string | null;
}

/** A receiving writer touches its row at least this often; a quieter one is a lost writer. */
export const UPLOAD_WRITER_SILENCE_MS = 2 * 60 * 1000;

function rowToUpload(row: Record<string, unknown>): UploadRecord {
  const expired = (row.state === "reserved" && String(row.expires_at) <= now())
    || (row.state === "receiving" && Date.parse(String(row.updated_at)) < Date.now() - UPLOAD_WRITER_SILENCE_MS);
  return {
    id: String(row.id), state: expired ? "expired" : row.state as UploadState, purpose: row.purpose as UploadPurpose,
    declaredBytes: BigInt(row.declared_bytes as number | bigint), expectedSha256: (row.expected_sha256 as string | null) ?? null,
    artifactId: (row.artifact_id as string | null) ?? null, errorCode: (row.error_code as string | null) ?? null,
    expiresAt: String(row.expires_at), createdAt: String(row.created_at), writerToken: (row.writer_token as string | null) ?? null,
  };
}

export function getUpload(uploadId: string): UploadRecord | null {
  if (!isUuid(uploadId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_uploads WHERE id = ?").get(uploadId) as Record<string, unknown> | undefined;
  return row ? rowToUpload(row) : null;
}

export const UPLOAD_ACTIVE_MAX = 4;
export const UPLOAD_LIFETIME_MS = 60 * 60 * 1000;

/**
 * Reserve an upload, idempotently: the same key and request return the original reservation, a different request
 * under that key is IDEMPOTENCY_CONFLICT. Capacity is checked inside the same transaction as the insert.
 */
export function createUploadRecord(input: {
  purpose: UploadPurpose; declaredBytes: bigint; expectedSha256: string | null; idempotencyKey: string; requestSha256: string;
}): { upload: UploadRecord; replayed: boolean } {
  return riemannWrite(() => {
    const db = cockpitDb();
    const ts = now();
    const prior = db.prepare("SELECT id, request_sha256 FROM riemann_uploads WHERE idempotency_key = ?").get(input.idempotencyKey) as { id: string; request_sha256: string } | undefined;
    if (prior) {
      if (prior.request_sha256 !== input.requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already reserved a different upload.");
      return { upload: getUpload(prior.id)!, replayed: true };
    }
    const silentBefore = new Date(Date.now() - UPLOAD_WRITER_SILENCE_MS).toISOString();
    const active = db.prepare(`SELECT COUNT(*) AS n FROM riemann_uploads
      WHERE (state = 'reserved' AND expires_at > ?) OR (state = 'receiving' AND updated_at > ?)`).get(ts, silentBefore) as { n: number };
    if (active.n >= UPLOAD_ACTIVE_MAX) throw new RiemannContractError("UPLOAD_CAPACITY", `At most ${UPLOAD_ACTIVE_MAX} uploads may be open at once; finish one or let it expire.`);
    const id = randomUUID();
    const expires = new Date(Date.now() + UPLOAD_LIFETIME_MS).toISOString();
    db.prepare(`INSERT INTO riemann_uploads (id, state, purpose, declared_bytes, expected_sha256, idempotency_key, request_sha256, expires_at, created_at, updated_at)
      VALUES (?, 'reserved', ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, input.purpose, input.declaredBytes, input.expectedSha256, input.idempotencyKey, input.requestSha256, expires, ts, ts);
    return { upload: getUpload(id)!, replayed: false };
  });
}

/** The live writer's keep-alive. False when the row is no longer this writer's. */
export function touchUploadWriter(uploadId: string, token: string): boolean {
  return cockpitDb().prepare("UPDATE riemann_uploads SET updated_at = ? WHERE id = ? AND state = 'receiving' AND writer_token = ?")
    .run(now(), uploadId, token).changes === 1;
}

/** Uploads that read as expired and still hold the module-owned staging name: settle them so their files can go. */
export function expiredUploadIds(): string[] {
  const ts = now();
  const silentBefore = new Date(Date.now() - UPLOAD_WRITER_SILENCE_MS).toISOString();
  return (cockpitDb().prepare(`SELECT id FROM riemann_uploads
    WHERE (state = 'reserved' AND expires_at <= ?) OR (state = 'receiving' AND updated_at <= ?) LIMIT 50`).all(ts, silentBefore) as { id: string }[]).map((r) => r.id);
}

export function markUploadExpired(uploadId: string): boolean {
  const ts = now();
  const silentBefore = new Date(Date.now() - UPLOAD_WRITER_SILENCE_MS).toISOString();
  return cockpitDb().prepare(`UPDATE riemann_uploads SET state = 'expired', updated_at = ?
    WHERE id = ? AND ((state = 'reserved' AND expires_at <= ?) OR (state = 'receiving' AND updated_at <= ?))`).run(ts, uploadId, ts, silentBefore).changes === 1;
}

/** The single body writer: reserved → receiving with a fresh token, only before expiry. Null when already taken. */
export function claimUploadWriter(uploadId: string): string | null {
  const token = randomUUID();
  const ts = now();
  const written = cockpitDb().prepare("UPDATE riemann_uploads SET state = 'receiving', writer_token = ?, updated_at = ? WHERE id = ? AND state = 'reserved' AND expires_at > ?")
    .run(token, ts, uploadId, ts);
  return written.changes === 1 ? token : null;
}

export function failUpload(uploadId: string, token: string, code: string): void {
  try {
    cockpitDb().prepare("UPDATE riemann_uploads SET state = 'failed', error_code = ?, updated_at = ? WHERE id = ? AND state = 'receiving' AND writer_token = ?")
      .run(code, now(), uploadId, token);
  } catch { /* a terminal row stays as it is */ }
}

export function completeUpload(uploadId: string, token: string, observed: { sha256: string; byteLength: bigint }, artifactId: string): boolean {
  const written = cockpitDb().prepare(`UPDATE riemann_uploads SET state = 'complete', observed_bytes = ?, observed_sha256 = ?, artifact_id = ?, updated_at = ?
    WHERE id = ? AND state = 'receiving' AND writer_token = ?`).run(observed.byteLength, observed.sha256, artifactId, now(), uploadId, token);
  return written.changes === 1;
}

// ---------------------------------------------------------------------------------------------------------------
// Views

function evidenceOf(receipt: ReceiptRecord | null): { evidence?: VerificationEvidence; measurements?: Measurements; forensicWrapper?: Record<string, unknown>; forensicRestore?: Record<string, unknown>; envelopeProfileId?: string; receiptUnsupported?: { schema: string; supportedSchemas: string[] } } {
  if (!receipt) return {};
  const r = receipt.receipt as { schema?: unknown; evidence?: VerificationEvidence; measurements?: Measurements; forensicWrapper?: Record<string, unknown>; forensicRestore?: Record<string, unknown>; output?: { kind?: unknown }; envelope?: { profileId?: unknown } };
  // A receipt sealed under a schema this version does not read (a newer installation's) is not lifted into the view as
  // if it were v1: the view names its schema instead, and the receipt itself stays readable as stored (P15-T04).
  if (!isSupported("receipt", r.schema)) return { receiptUnsupported: { schema: displayIdentifier(r.schema), supportedSchemas: [...RECEIPT_SUPPORTED_SCHEMAS] } };
  // The envelope profile of a PUBLISHED result (a .zre.age or a file restored from one): the receipt's profile, which
  // the executor took from the ciphertext's own header. A failure is not lifted (nothing was published).
  const published = r.output?.kind === "zre-age" || r.output?.kind === "restored-file";
  const envelopeProfileId = published && r.envelope && isEnvelopeProfileId(r.envelope.profileId) ? r.envelope.profileId : null;
  return {
    ...(r.evidence ? { evidence: r.evidence } : {}), ...(r.measurements ? { measurements: r.measurements } : {}),
    ...(r.forensicWrapper ? { forensicWrapper: r.forensicWrapper } : {}), ...(r.forensicRestore ? { forensicRestore: r.forensicRestore } : {}),
    ...(envelopeProfileId ? { envelopeProfileId } : {}),
  };
}

/**
 * The run view: the contract RunView plus additive fields. `codec` and `input` are the frozen spec's (null where the
 * operation has none: a benchmark binds a dataset revision instead of one input); `experimentRevisionId` and
 * `datasetRevisionId` are the frozen spec's research bindings.
 */
export type RiemannRunView = RunView & {
  evidence?: VerificationEvidence; measurements?: Measurements; operation: Operation; executionClass: string | null;
  /** A pack of a Forensics export: the receipt's lineage (parent export, wrapper and envelope identities). */
  forensicWrapper?: Record<string, unknown>;
  /** A restore of a wrapped Forensics export: the receipt's three separate results and the bundle verdict. */
  forensicRestore?: Record<string, unknown>;
  /**
   * A completed encrypted export or restore of a .zre.age: the envelope profile its receipt records, taken from the
   * ciphertext's own header stanzas (additive, 2026-12-02). Absent for anything else.
   */
  envelopeProfileId?: string;
  codec: { codecId: string; level: number | null } | null;
  input: { artifactId: string; sha256: string; byteLength: string; kind: string } | null;
  experimentRevisionId: string | null;
  datasetRevisionId: string | null;
  /** The frozen envelope selection of an encrypted export (recipient record IDs), or null. */
  envelope: { profileId: string; recipientIds: string[] } | null;
  /** Nonsecret ID of the identity an encrypted export or restore uses; never an authorization. */
  decryptionIdentityId: string | null;
  /** What the active stage is doing, in words; null once the run is terminal (the UI reads that as finished). */
  stageLabel: string | null;
  /** What processedBytes/totalBytes count for this run. */
  progressUnit: ProgressUnit | null;
  /** The hypothesis an experiment run tests (dataset-arms or frozen-protocol); null for every other run. */
  hypothesisId: string | null;
  /** The computation a computation run performs ("zeta-zeros", "zeta-domain", "hardy-z", "prime-counting"); null for every other run. */
  computation: string | null;
  /** An export profile the run encodes or decodes under (docs/riemann/11) and the admission it names; null otherwise. Additive. */
  profile: { profileId: string; admissionId: string; mode: "encode" | "decode" } | null;
  /** Present only when the run's receipt has a schema this version does not read: that schema and the supported ones. Additive. */
  receiptUnsupported?: { schema: string; supportedSchemas: string[] };
};

/** "grid-rows", "samples" and "points" count the atlas computations' records (zeta-domain, hardy-z, prime-counting). */
export const PROGRESS_UNITS = ["source-bytes", "ciphertext-bytes", "container-bytes", "trials", "zeros", "grid-rows", "samples", "points", "checks", "levels", "keys"] as const;
export type ProgressUnit = (typeof PROGRESS_UNITS)[number];

/**
 * The research binding a governed P08/P09 run carries in its frozen spec (additive to riemann-run-spec/v1; absent on
 * every pack, verify, restore and dataset-arms benchmark spec, whose identities are therefore unchanged).
 */
export interface ResearchSpecBinding {
  kind: "protocol-experiment" | "computation";
  /** The hypothesis id (protocol experiment) or the computation kind ("zeta-zeros"). */
  lane: string;
  configSha256: string;
}
/**
 * The export-profile binding of a pack under an admitted profile, or of a verify/restore of an artifact made under one
 * (docs/riemann/11; additive to riemann-run-spec/v1 and absent on every other spec, whose identities are unchanged).
 */
export interface ProfileSpecBinding {
  profileId: string;
  formatVersion: number;
  contract: string;
  transformId: string;
  /** encode: the current admission at admission time; decode: the admission the artifact was made under (it may since be retired). */
  admissionId: string;
  mode: "encode" | "decode";
  /** decode only: the recorded source the restored bytes must equal (the profile file carries no digest of them). */
  restoresTo: { artifactId: string; sha256: string; byteLength: string } | null;
}
export type RiemannRunSpec = FrozenRunSpec & { research?: ResearchSpecBinding; profile?: ProfileSpecBinding };

/** The computation lanes' own words and progress units (zeta-zeros, and the atlas computations of atlas-server.ts). */
const COMPUTATION_STAGE_WORDS: Readonly<Record<string, string>> = {
  "zeta-zeros": "Computing zeta zeros", "zeta-domain": "Evaluating ζ on the grid", "hardy-z": "Sampling Hardy's Z(t)", "prime-counting": "Sieving primes and enclosing ψ(x)",
  "key-space-certificate": "Certifying a key space (exact integers)", "key-space-toy": "Placing toy keys on their classes",
  "lean-export-check": "Checking a Lean proof export",
};
const COMPUTATION_PROGRESS_UNITS: Readonly<Record<string, ProgressUnit>> = {
  "zeta-zeros": "zeros", "zeta-domain": "grid-rows", "hardy-z": "samples", "prime-counting": "points",
  "key-space-certificate": "levels", "key-space-toy": "keys",
  "lean-export-check": "checks",
};

const STAGE_WORDS: Readonly<Record<Stage, string>> = {
  preflight: "Checking inputs and resources",
  compressing: "Compressing",
  encrypting: "Encrypting and verifying the envelope",
  decrypting: "Decrypting",
  decoding: "Decoding and verifying",
  verifying: "Verifying the output",
  benchmarking: "Running matched arms",
  publishing: "Publishing the verified output",
};

function runHypothesis(run: RunRecord, spec: RiemannRunSpec | null): string | null {
  if (spec?.research) return spec.research.kind === "protocol-experiment" ? spec.research.lane : null;
  if (run.operation !== "benchmark") return null;
  const row = cockpitDb().prepare(`SELECT e.hypothesis_id AS h FROM riemann_experiment_runs r
    JOIN riemann_experiment_revisions e ON e.id = r.experiment_revision_id WHERE r.run_id = ?`).get(run.id) as { h: string } | undefined;
  return row?.h ?? null;
}

/** The stage in words for an active run; null for a terminal one. */
export function runStageLabel(run: Pick<RunRecord, "state" | "stage" | "stopRequested" | "operation">, research: ResearchSpecBinding | null): string | null {
  if (TERMINAL_RUN_STATES.has(run.state)) return null;
  if (run.stopRequested && (run.state === "claimed" || run.state === "running" || run.state === "finalizing")) return "Cancelling; waiting for the provider to stop";
  if (run.stage === null) return run.state === "claimed" ? "Claimed by the worker; waiting for the shared lane" : run.state === "running" ? "Starting" : "Waiting in the shared lane";
  if (run.stage === "benchmarking" && research) {
    // A custom research revision's lane is its operator's own U- hypothesis id (custom-research-server.ts).
    if (research.kind !== "computation") return /^U-/.test(research.lane) ? `Running the custom experiment ${research.lane}` : `Running the frozen ${research.lane} protocol`;
    return COMPUTATION_STAGE_WORDS[research.lane] ?? "Computing zeta zeros";
  }
  if (run.stage === "verifying" && (research || run.operation === "benchmark")) return "Verifying the report";
  if (run.stage === "publishing" && (research || run.operation === "benchmark")) return "Publishing the verified report";
  return STAGE_WORDS[run.stage];
}

/** What a run's progress counter counts. */
export function runProgressUnit(operation: Operation, spec: RiemannRunSpec | null): ProgressUnit | null {
  if (spec?.research) return spec.research.kind === "computation" ? COMPUTATION_PROGRESS_UNITS[spec.research.lane] ?? "zeros" : "trials";
  if (operation === "benchmark") return "source-bytes";
  if (operation === "pack") return "source-bytes";
  if (operation === "verify") return "container-bytes";
  if (operation === "restore") return spec?.input?.kind === "zre-age" ? "ciphertext-bytes" : "container-bytes";
  return null;
}

export function runView(run: RunRecord): RiemannRunView {
  const spec = getSpec(run.specId);
  const job = cockpitDb().prepare("SELECT stop_requested, status FROM cockpit_jobs WHERE id = ?").get(run.jobId) as { stop_requested: number; status: string } | undefined;
  const output = run.outputArtifactId ? getArtifact(run.outputArtifactId) : null;
  const receipt = run.receiptId ? getReceipt(run.receiptId) : null;
  const research = spec?.spec.research ?? null;
  return {
    schema: RIEMANN_RUN_VIEW_SCHEMA,
    runId: run.id, jobId: run.jobId, attemptId: run.attemptId,
    specSha256: spec?.sha256 ?? "",
    operation: run.operation,
    executionClass: spec?.spec.executionClass ?? null,
    state: run.state, stage: run.stage,
    stopRequested: ACTIVE_RUN_STATES.has(run.state) && (run.stopRequested || job?.stop_requested === 1),
    revision: run.revision,
    processedBytes: toCount(run.processedBytes),
    totalBytes: run.totalBytes === null ? null : toCount(run.totalBytes),
    output: output ? artifactRef(output) : null,
    receiptId: run.receiptId,
    reason: run.reason,
    createdAt: run.createdAt, updatedAt: run.updatedAt,
    codec: spec?.spec.codec ? { codecId: spec.spec.codec.codecId, level: spec.spec.codec.level } : null,
    input: spec?.spec.input ? { artifactId: spec.spec.input.artifactId, sha256: spec.spec.input.sha256, byteLength: spec.spec.input.byteLength, kind: spec.spec.input.kind } : null,
    experimentRevisionId: spec?.spec.experimentRevisionId ?? null,
    datasetRevisionId: spec?.spec.datasetRevisionId ?? null,
    envelope: spec?.spec.envelope ? { profileId: spec.spec.envelope.profileId, recipientIds: [...spec.spec.envelope.recipientIds] } : null,
    decryptionIdentityId: spec?.spec.decryptionIdentityId ?? null,
    stageLabel: runStageLabel(run, research),
    progressUnit: runProgressUnit(run.operation, spec?.spec ?? null),
    hypothesisId: runHypothesis(run, spec?.spec ?? null),
    computation: research?.kind === "computation" ? research.lane : null,
    profile: spec?.spec.profile ? { profileId: spec.spec.profile.profileId, admissionId: spec.spec.profile.admissionId, mode: spec.spec.profile.mode } : null,
    ...evidenceOf(receipt),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Keyset pagination: (created_at DESC, id DESC), opaque cursor bound to the filter and an asOf boundary.

/** `lane` (additive): only runs bound to that research lane (riemann_research_runs.lane, e.g. "lean-export-check"). */
export interface RunFilter { readonly operation?: Operation; readonly state?: RunState; readonly lane?: string }

function filterKey(filter: RunFilter): string {
  return sha256Hex(JSON.stringify({ operation: filter.operation ?? null, state: filter.state ?? null, ...(filter.lane ? { lane: filter.lane } : {}) })).slice(0, 16);
}

export function encodeCursor(value: { asOf: string; createdAt: string; id: string; filter: string }): string {
  return Buffer.from(JSON.stringify({ v: 1, ...value })).toString("base64url");
}

function decodeCursor(cursor: string, filter: RunFilter): { asOf: string; createdAt: string; id: string } {
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { parsed = null; }
  const c = parsed as { v?: unknown; asOf?: unknown; createdAt?: unknown; id?: unknown; filter?: unknown } | null;
  if (!c || c.v !== 1 || typeof c.asOf !== "string" || typeof c.createdAt !== "string" || !isUuid(c.id) || c.filter !== filterKey(filter)) {
    throw new RiemannContractError("SPEC_INVALID", "The cursor is malformed or belongs to a different filter.");
  }
  return { asOf: c.asOf, createdAt: c.createdAt, id: c.id };
}

export function listRuns(input: { cursor?: string | null; limit?: number; filter?: RunFilter }): { items: RiemannRunView[]; nextCursor: string | null } {
  const filter = input.filter ?? {};
  const limit = Math.max(1, Math.min(API_PAGE_MAX, input.limit ?? API_PAGE_DEFAULT));
  const position = input.cursor ? decodeCursor(input.cursor, filter) : null;
  const asOf = position?.asOf ?? now();
  const where: string[] = ["created_at <= ?"];
  const args: unknown[] = [asOf];
  if (filter.operation) { where.push("operation = ?"); args.push(filter.operation); }
  if (filter.state) { where.push("state = ?"); args.push(filter.state); }
  if (filter.lane) { where.push("id IN (SELECT run_id FROM riemann_research_runs WHERE lane = ?)"); args.push(filter.lane); }
  if (position) { where.push("(created_at < ? OR (created_at = ? AND id < ?))"); args.push(position.createdAt, position.createdAt, position.id); }
  const rows = cockpitDb().prepare(`SELECT * FROM riemann_runs WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(...args, limit + 1) as RunRow[];
  const page = rows.slice(0, limit).map(rowToRun);
  const last = page[page.length - 1];
  return {
    items: page.map(runView),
    nextCursor: rows.length > limit && last ? encodeCursor({ asOf, createdAt: last.createdAt, id: last.id, filter: filterKey(filter) }) : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Queue panel (lib/projects/queue-admin.ts)

function runForJob(job: Pick<JobRecord, "resourceId">): RunRecord | null {
  try { return job.resourceId ? getRun(job.resourceId) : null; } catch { return null; }
}

/** Truthful kind: what executes (the frozen executionClass), not the ledger lane. */
export function riemannQueueKind(job: Pick<JobRecord, "resourceId">): string {
  const run = runForJob(job);
  let executionClass: string | null = null;
  try { executionClass = run ? getSpec(run.specId)?.spec.executionClass ?? null : null; } catch { executionClass = null; }
  return executionClass === "cuda" ? "Riemann CUDA task" : executionClass === "cpu" ? "Riemann CPU task" : "Riemann task";
}

/** The run, and the consequence of its shared-lane row: while it is on the ledger the planner is not started. */
export function riemannQueueLabel(job: Pick<JobRecord, "resourceId" | "status">): string {
  const run = runForJob(job);
  const what = run ? `${run.operation} · run ${run.id.slice(0, 8)}` : `run ${job.resourceId?.slice(0, 8) ?? "unknown"}`;
  return job.status === "queued"
    ? `${what} · waits in the shared lane; the planner is not started while it is queued`
    : `${what} · holds the shared lane; the planner is not started until it settles`;
}

// ---------------------------------------------------------------------------------------------------------------
// Keyset pages for the other record lists: same (created_at DESC, id DESC) order, asOf boundary and filter binding.

function keysetFilter(tag: string, filter: Record<string, string | null>): string {
  return sha256Hex(JSON.stringify({ tag, ...filter })).slice(0, 16);
}

function decodeKeysetCursor(cursor: string, filter: string): { asOf: string; createdAt: string; id: string } {
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { parsed = null; }
  const c = parsed as { v?: unknown; asOf?: unknown; createdAt?: unknown; id?: unknown; filter?: unknown } | null;
  if (!c || c.v !== 1 || typeof c.asOf !== "string" || typeof c.createdAt !== "string" || !isUuid(c.id) || c.filter !== filter) {
    throw new RiemannContractError("SPEC_INVALID", "The cursor is malformed or belongs to a different filter.");
  }
  return { asOf: c.asOf, createdAt: c.createdAt, id: c.id };
}

function keysetPage<R extends { id: string; created_at: string }>(input: {
  table: string; tag: string; filter: Record<string, string | null>; where?: { sql: string; args: unknown[] }[];
  cursor?: string | null; limit?: number;
}): { rows: R[]; nextCursor: string | null } {
  const filter = keysetFilter(input.tag, input.filter);
  const limit = Math.max(1, Math.min(API_PAGE_MAX, input.limit ?? API_PAGE_DEFAULT));
  const position = input.cursor ? decodeKeysetCursor(input.cursor, filter) : null;
  const asOf = position?.asOf ?? now();
  const where: string[] = ["created_at <= ?"];
  const args: unknown[] = [asOf];
  for (const w of input.where ?? []) { where.push(w.sql); args.push(...w.args); }
  if (position) { where.push("(created_at < ? OR (created_at = ? AND id < ?))"); args.push(position.createdAt, position.createdAt, position.id); }
  const rows = cockpitDb().prepare(`SELECT * FROM ${input.table} WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(...args, limit + 1) as R[];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return { rows: page, nextCursor: rows.length > limit && last ? encodeCursor({ asOf, createdAt: last.created_at, id: last.id, filter }) : null };
}

// ---------------------------------------------------------------------------------------------------------------
// Artifact provenance and the artifact list

export interface ArtifactProvenanceRecord { readonly label: string | null; readonly provenance: Record<string, unknown> }

export function insertArtifactProvenance(artifactId: string, label: string | null, provenance: Record<string, unknown>): void {
  cockpitDb().prepare("INSERT INTO riemann_artifact_provenance (artifact_id, label, provenance_json, created_at) VALUES (?, ?, ?, ?)")
    .run(artifactId, label, canonicalJson(provenance), now());
}

export function getArtifactProvenance(artifactId: string): ArtifactProvenanceRecord | null {
  const row = cockpitDb().prepare("SELECT label, provenance_json FROM riemann_artifact_provenance WHERE artifact_id = ?").get(artifactId) as
    { label: string | null; provenance_json: string } | undefined;
  return row ? { label: row.label, provenance: JSON.parse(row.provenance_json) as Record<string, unknown> } : null;
}

export interface ArtifactListItem extends ArtifactRef { readonly createdAt: string; readonly label: string | null; readonly provenance: Record<string, unknown> | null }

export function artifactListItem(record: ArtifactRecord): ArtifactListItem {
  const provenance = getArtifactProvenance(record.artifactId);
  const label = provenance?.label ?? uploadLabelForArtifact(record.artifactId);
  return { ...artifactRef(record), createdAt: record.createdAt, label, provenance: provenance?.provenance ?? null };
}

/** An upload's display label, written once beside its reservation (never a path). */
export function insertUploadLabel(uploadId: string, label: string): void {
  cockpitDb().prepare("INSERT INTO riemann_upload_labels (upload_id, label, created_at) VALUES (?, ?, ?)").run(uploadId, label, now());
}

export function getUploadLabel(uploadId: string): string | null {
  const row = cockpitDb().prepare("SELECT label FROM riemann_upload_labels WHERE upload_id = ?").get(uploadId) as { label: string } | undefined;
  return row?.label ?? null;
}

/** The label of the completed upload that published this artifact, if it had one. */
export function uploadLabelForArtifact(artifactId: string): string | null {
  const row = cockpitDb().prepare(`SELECT l.label AS label FROM riemann_upload_labels l JOIN riemann_uploads u ON u.id = l.upload_id
    WHERE u.artifact_id = ? AND u.state = 'complete' LIMIT 1`).get(artifactId) as { label: string } | undefined;
  return row?.label ?? null;
}

export function listArtifacts(input: { kind?: ArtifactKind | null; cursor?: string | null; limit?: number }): { items: ArtifactListItem[]; nextCursor: string | null } {
  const page = keysetPage<{ id: string; created_at: string }>({
    table: "riemann_artifacts", tag: "artifacts", filter: { kind: input.kind ?? null },
    where: input.kind ? [{ sql: "kind = ?", args: [input.kind] }] : [], cursor: input.cursor, limit: input.limit,
  });
  return { items: page.rows.map((r) => artifactListItem(getArtifact(r.id)!)), nextCursor: page.nextCursor };
}

// ---------------------------------------------------------------------------------------------------------------
// Request keys (idempotency for record-creating mutations that admit no run)

export function findRequestKey(scope: string, key: string): { requestSha256: string; subjectId: string } | null {
  const row = cockpitDb().prepare("SELECT request_sha256, subject_id FROM riemann_request_keys WHERE scope = ? AND idempotency_key = ?").get(scope, key) as
    { request_sha256: string; subject_id: string } | undefined;
  return row ? { requestSha256: row.request_sha256, subjectId: row.subject_id } : null;
}

export function insertRequestKey(scope: string, key: string, requestSha256: string, subjectId: string): void {
  cockpitDb().prepare("INSERT INTO riemann_request_keys (scope, idempotency_key, request_sha256, subject_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(scope, key, requestSha256, subjectId, now());
}

// ---------------------------------------------------------------------------------------------------------------
// Datasets and their immutable revisions

export interface DatasetRecord { readonly datasetId: string; readonly label: string; readonly purpose: "benchmark"; readonly createdAt: string }

/** How a manifest entry is bound to the published artifact whose bytes it names. */
export interface DatasetBinding { readonly fileId: string; readonly artifactId: string }

export interface DatasetRevisionRecord {
  readonly revisionId: string;
  readonly datasetId: string;
  readonly parentRevisionId: string | null;
  readonly manifest: DatasetManifest;
  readonly manifestSha256: string;
  readonly bindings: DatasetBinding[];
  readonly createdAt: string;
}

export function insertDataset(label: string, purpose: "benchmark"): DatasetRecord {
  const id = randomUUID();
  const createdAt = now();
  cockpitDb().prepare("INSERT INTO riemann_datasets (id, label, purpose, created_at) VALUES (?, ?, ?, ?)").run(id, label, purpose, createdAt);
  return { datasetId: id, label, purpose, createdAt };
}

function rowToDataset(row: { id: string; label: string; purpose: "benchmark"; created_at: string }): DatasetRecord {
  return { datasetId: row.id, label: row.label, purpose: row.purpose, createdAt: row.created_at };
}

export function getDataset(datasetId: string): DatasetRecord | null {
  if (!isUuid(datasetId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_datasets WHERE id = ?").get(datasetId) as { id: string; label: string; purpose: "benchmark"; created_at: string } | undefined;
  return row ? rowToDataset(row) : null;
}

export function listDatasets(input: { cursor?: string | null; limit?: number }): { items: DatasetRecord[]; nextCursor: string | null } {
  const page = keysetPage<{ id: string; label: string; purpose: "benchmark"; created_at: string }>({
    table: "riemann_datasets", tag: "datasets", filter: {}, cursor: input.cursor, limit: input.limit,
  });
  return { items: page.rows.map(rowToDataset), nextCursor: page.nextCursor };
}

interface RevisionRow { id: string; dataset_id: string; parent_revision_id: string | null; manifest_json: string; manifest_sha256: string; bindings_json: string; created_at: string }

function rowToRevision(row: RevisionRow): DatasetRevisionRecord {
  const manifest = JSON.parse(row.manifest_json) as DatasetManifest;
  // The stored manifest must still hash to its recorded identity (canonical JCS bytes).
  if (manifestSha256(manifest) !== row.manifest_sha256) throw new RiemannContractError("INTEGRITY_FAILED", "A stored dataset manifest does not match its digest.");
  return {
    revisionId: row.id, datasetId: row.dataset_id, parentRevisionId: row.parent_revision_id, manifest, manifestSha256: row.manifest_sha256,
    bindings: JSON.parse(row.bindings_json) as DatasetBinding[], createdAt: row.created_at,
  };
}

export function getDatasetRevision(revisionId: string): DatasetRevisionRecord | null {
  if (!isUuid(revisionId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_dataset_revisions WHERE id = ?").get(revisionId) as RevisionRow | undefined;
  return row ? rowToRevision(row) : null;
}

/** The head of a dataset's linear history: the one revision no other revision names as its parent. */
export function latestDatasetRevision(datasetId: string): DatasetRevisionRecord | null {
  const row = cockpitDb().prepare(`SELECT * FROM riemann_dataset_revisions r WHERE dataset_id = ?
    AND NOT EXISTS (SELECT 1 FROM riemann_dataset_revisions c WHERE c.parent_revision_id = r.id) LIMIT 1`).get(datasetId) as RevisionRow | undefined;
  return row ? rowToRevision(row) : null;
}

export function findDatasetRevisionByManifest(datasetId: string, sha256: string): DatasetRevisionRecord | null {
  const row = cockpitDb().prepare("SELECT * FROM riemann_dataset_revisions WHERE dataset_id = ? AND manifest_sha256 = ?").get(datasetId, sha256) as RevisionRow | undefined;
  return row ? rowToRevision(row) : null;
}

export function listDatasetRevisions(datasetId: string, input: { cursor?: string | null; limit?: number }): { items: DatasetRevisionRecord[]; nextCursor: string | null } {
  const page = keysetPage<RevisionRow>({
    table: "riemann_dataset_revisions", tag: "dataset-revisions", filter: { datasetId },
    where: [{ sql: "dataset_id = ?", args: [datasetId] }], cursor: input.cursor, limit: input.limit,
  });
  return { items: page.rows.map(rowToRevision), nextCursor: page.nextCursor };
}

export function insertDatasetRevision(input: {
  datasetId: string; parentRevisionId: string | null; manifest: DatasetManifest; manifestSha256: string; bindings: DatasetBinding[];
}): DatasetRevisionRecord {
  const id = randomUUID();
  cockpitDb().prepare(`INSERT INTO riemann_dataset_revisions (id, dataset_id, parent_revision_id, schema, manifest_json, manifest_sha256, bindings_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, input.datasetId, input.parentRevisionId, input.manifest.schema, canonicalJson(input.manifest), input.manifestSha256,
    canonicalJson(input.bindings), now());
  return getDatasetRevision(id)!;
}

// ---------------------------------------------------------------------------------------------------------------
// Experiment revisions, experiment runs, trials, reports and held-out access

export interface ExperimentRevisionRecord {
  readonly experimentRevisionId: string;
  readonly experimentId: string;
  readonly hypothesisId: string;
  readonly datasetRevisionId: string;
  readonly purpose: "development" | "qualification";
  readonly config: Record<string, unknown>;
  readonly configSha256: string;
  readonly createdAt: string;
}

interface ExperimentRow { id: string; experiment_id: string; hypothesis_id: string; dataset_revision_id: string; purpose: "development" | "qualification"; config_json: string; config_sha256: string; created_at: string }

function rowToExperiment(row: ExperimentRow): ExperimentRevisionRecord {
  const config = JSON.parse(row.config_json) as Record<string, unknown>;
  if (canonicalSha256(config) !== row.config_sha256) throw new RiemannContractError("INTEGRITY_FAILED", "A stored experiment configuration does not match its digest.");
  return {
    experimentRevisionId: row.id, experimentId: row.experiment_id, hypothesisId: row.hypothesis_id, datasetRevisionId: row.dataset_revision_id,
    purpose: row.purpose, config, configSha256: row.config_sha256, createdAt: row.created_at,
  };
}

export function getExperimentRevision(id: string): ExperimentRevisionRecord | null {
  if (!isUuid(id)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_experiment_revisions WHERE id = ?").get(id) as ExperimentRow | undefined;
  return row ? rowToExperiment(row) : null;
}

export function findExperimentRevisionByConfig(configSha256: string): ExperimentRevisionRecord | null {
  const row = cockpitDb().prepare("SELECT * FROM riemann_experiment_revisions WHERE config_sha256 = ?").get(configSha256) as ExperimentRow | undefined;
  return row ? rowToExperiment(row) : null;
}

/**
 * Every experiment revision of either kind, newest first, in one keyset order: dataset-arms revisions
 * (riemann_experiment_revisions) and frozen-protocol revisions (riemann_protocol_experiments).
 */
export function listAllExperimentRevisions(input: { cursor?: string | null; limit?: number }): {
  items: ({ kind: "dataset-arms"; record: ExperimentRevisionRecord } | { kind: "frozen-protocol"; record: ProtocolExperimentRecord })[]; nextCursor: string | null;
} {
  const page = keysetPage<{ id: string; created_at: string; src: string }>({
    table: `(SELECT id, created_at, 'dataset-arms' AS src FROM riemann_experiment_revisions
      UNION ALL SELECT id, created_at, 'frozen-protocol' AS src FROM riemann_protocol_experiments)`,
    tag: "experiments", filter: {}, cursor: input.cursor, limit: input.limit,
  });
  return {
    items: page.rows.map((r) => r.src === "frozen-protocol"
      ? { kind: "frozen-protocol" as const, record: getProtocolExperiment(r.id)! }
      : { kind: "dataset-arms" as const, record: getExperimentRevision(r.id)! }),
    nextCursor: page.nextCursor,
  };
}

export function insertExperimentRevision(input: {
  hypothesisId: string; datasetRevisionId: string; purpose: "development" | "qualification"; config: Record<string, unknown>;
}): ExperimentRevisionRecord {
  const id = randomUUID();
  cockpitDb().prepare(`INSERT INTO riemann_experiment_revisions (id, experiment_id, hypothesis_id, dataset_revision_id, purpose, config_json, config_sha256, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, randomUUID(), input.hypothesisId, input.datasetRevisionId, input.purpose,
    canonicalJson(input.config), canonicalSha256(input.config), now());
  return getExperimentRevision(id)!;
}

export interface ExperimentRunRecord { readonly runId: string; readonly experimentRevisionId: string; readonly purpose: "development" | "qualification"; readonly splits: string[] }

export function insertExperimentRun(input: ExperimentRunRecord): void {
  cockpitDb().prepare("INSERT INTO riemann_experiment_runs (run_id, experiment_revision_id, purpose, splits_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(input.runId, input.experimentRevisionId, input.purpose, JSON.stringify(input.splits), now());
}

export function getExperimentRun(runId: string): ExperimentRunRecord | null {
  if (!isUuid(runId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_experiment_runs WHERE run_id = ?").get(runId) as
    { run_id: string; experiment_revision_id: string; purpose: "development" | "qualification"; splits_json: string } | undefined;
  return row ? { runId: row.run_id, experimentRevisionId: row.experiment_revision_id, purpose: row.purpose, splits: JSON.parse(row.splits_json) as string[] } : null;
}

export interface StoredTrial { readonly trialIndex: number; readonly armId: string; readonly fileId: string; readonly phase: string; readonly repetition: number; readonly outcome: string; readonly [key: string]: unknown }

/** Append every trial record of a run (inside the caller's transaction). */
export function insertTrials(runId: string, trials: readonly Record<string, unknown>[]): void {
  const statement = cockpitDb().prepare(`INSERT INTO riemann_trials (run_id, trial_index, arm_id, file_id, phase, repetition, outcome, canonical_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const t of trials) {
    statement.run(runId, t.trialIndex as number, t.armId as string, t.fileId as string, t.phase as string, t.repetition as number, t.outcome as string, canonicalJson(t));
  }
}

export function countTrials(runId: string): number {
  return (cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_trials WHERE run_id = ?").get(runId) as { n: number }).n;
}

/** Trials after the exclusive trial index `after` (-1 = from the start), in trial order. */
export function listTrials(runId: string, after: number, limit: number): Record<string, unknown>[] {
  return (cockpitDb().prepare("SELECT canonical_json FROM riemann_trials WHERE run_id = ? AND trial_index > ? ORDER BY trial_index ASC LIMIT ?")
    .all(runId, after, Math.max(1, Math.min(API_EVENT_PAGE_MAX, limit))) as { canonical_json: string }[]).map((r) => JSON.parse(r.canonical_json) as Record<string, unknown>);
}

export function allTrials(runId: string): Record<string, unknown>[] {
  return (cockpitDb().prepare("SELECT canonical_json FROM riemann_trials WHERE run_id = ? ORDER BY trial_index ASC").all(runId) as { canonical_json: string }[])
    .map((r) => JSON.parse(r.canonical_json) as Record<string, unknown>);
}

export interface BenchmarkReportRecord { readonly runId: string; readonly artifactId: string; readonly trialsSha256: string; readonly trialCount: number; readonly createdAt: string }

export function insertBenchmarkReport(input: Omit<BenchmarkReportRecord, "createdAt">): void {
  cockpitDb().prepare("INSERT INTO riemann_benchmark_reports (run_id, artifact_id, trials_sha256, trial_count, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(input.runId, input.artifactId, input.trialsSha256, input.trialCount, now());
}

export function getBenchmarkReport(runId: string): BenchmarkReportRecord | null {
  const row = cockpitDb().prepare("SELECT * FROM riemann_benchmark_reports WHERE run_id = ?").get(runId) as
    { run_id: string; artifact_id: string; trials_sha256: string; trial_count: number; created_at: string } | undefined;
  return row ? { runId: row.run_id, artifactId: row.artifact_id, trialsSha256: row.trials_sha256, trialCount: row.trial_count, createdAt: row.created_at } : null;
}

/** Earlier held-out ledger events of one manifest revision, in sequence (the child ledger's `prior`). */
export function splitAccessEvents(manifestSha: string): SplitAccessEvent[] {
  return (cockpitDb().prepare("SELECT * FROM riemann_split_access_events WHERE manifest_sha256 = ? ORDER BY sequence ASC").all(manifestSha) as {
    manifest_sha256: string; sequence: number; purpose: SplitAccessEvent["purpose"]; splits_json: string; held_out: number; outcome: SplitAccessEvent["outcome"]; label: string; created_at: string;
  }[]).map((r) => ({
    sequence: r.sequence, manifestSha256: r.manifest_sha256, label: r.label, purpose: r.purpose,
    splits: JSON.parse(r.splits_json) as SplitAccessEvent["splits"], heldOut: r.held_out === 1, outcome: r.outcome, at: r.created_at,
  }));
}

/** Durably record one held-out access request (granted or refused) on its manifest's ledger. */
export function appendSplitAccessEvent(input: {
  manifestSha256: string; runId: string | null; experimentRevisionId: string; purpose: SplitAccessEvent["purpose"];
  splits: string[]; heldOut: boolean; outcome: "granted" | "refused"; label: string;
}): SplitAccessEvent {
  const db = cockpitDb();
  const row = db.prepare("SELECT COALESCE(MAX(sequence), -1) AS last FROM riemann_split_access_events WHERE manifest_sha256 = ?").get(input.manifestSha256) as { last: number };
  const sequence = row.last + 1;
  const at = now();
  const splits = [...input.splits].sort();
  db.prepare(`INSERT INTO riemann_split_access_events (manifest_sha256, sequence, run_id, experiment_revision_id, purpose, splits_json, held_out, outcome, label, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(input.manifestSha256, sequence, input.runId, input.experimentRevisionId, input.purpose, JSON.stringify(splits),
    input.heldOut ? 1 : 0, input.outcome, input.label.slice(0, 200), at);
  return { sequence, manifestSha256: input.manifestSha256, label: input.label.slice(0, 200), purpose: input.purpose, splits: splits as SplitAccessEvent["splits"], heldOut: input.heldOut, outcome: input.outcome, at };
}

// ---------------------------------------------------------------------------------------------------------------
// Frozen-protocol experiments, research runs (protocol experiments and computations), their records and reports,
// and the frozen protocols' held-out ledger (P08/P09 governed lanes)

export interface ProtocolExperimentRecord {
  readonly experimentRevisionId: string;
  readonly experimentId: string;
  readonly hypothesisId: string;
  readonly hypothesisVersion: number;
  readonly protocolSha256: string;
  readonly purpose: "development" | "qualification";
  readonly config: Record<string, unknown>;
  readonly configSha256: string;
  readonly createdAt: string;
}

interface ProtocolExperimentRow {
  id: string; experiment_id: string; hypothesis_id: string; hypothesis_version: number; protocol_sha256: string;
  purpose: "development" | "qualification"; config_json: string; config_sha256: string; created_at: string;
}

function rowToProtocolExperiment(row: ProtocolExperimentRow): ProtocolExperimentRecord {
  const config = JSON.parse(row.config_json) as Record<string, unknown>;
  if (canonicalSha256(config) !== row.config_sha256) throw new RiemannContractError("INTEGRITY_FAILED", "A stored protocol experiment configuration does not match its digest.");
  return {
    experimentRevisionId: row.id, experimentId: row.experiment_id, hypothesisId: row.hypothesis_id, hypothesisVersion: row.hypothesis_version,
    protocolSha256: row.protocol_sha256, purpose: row.purpose, config, configSha256: row.config_sha256, createdAt: row.created_at,
  };
}

export function getProtocolExperiment(id: string): ProtocolExperimentRecord | null {
  if (!isUuid(id)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_protocol_experiments WHERE id = ?").get(id) as ProtocolExperimentRow | undefined;
  return row ? rowToProtocolExperiment(row) : null;
}

export function findProtocolExperimentByConfig(configSha256: string): ProtocolExperimentRecord | null {
  const row = cockpitDb().prepare("SELECT * FROM riemann_protocol_experiments WHERE config_sha256 = ?").get(configSha256) as ProtocolExperimentRow | undefined;
  return row ? rowToProtocolExperiment(row) : null;
}

export function insertProtocolExperiment(input: {
  hypothesisId: string; hypothesisVersion: number; protocolSha256: string; purpose: "development" | "qualification"; config: Record<string, unknown>;
}): ProtocolExperimentRecord {
  const id = randomUUID();
  cockpitDb().prepare(`INSERT INTO riemann_protocol_experiments (id, experiment_id, hypothesis_id, hypothesis_version, protocol_sha256, purpose, config_json, config_sha256, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, randomUUID(), input.hypothesisId, input.hypothesisVersion, input.protocolSha256, input.purpose,
    canonicalJson(input.config), canonicalSha256(input.config), now());
  return getProtocolExperiment(id)!;
}

export interface ResearchRunRecord {
  readonly runId: string;
  readonly kind: "protocol-experiment" | "computation";
  readonly lane: string;
  readonly protocolExperimentId: string | null;
  readonly purpose: "development" | "qualification" | "computation";
  readonly config: Record<string, unknown>;
  readonly configSha256: string;
  readonly createdAt: string;
}

interface ResearchRunRow {
  run_id: string; kind: ResearchRunRecord["kind"]; lane: string; protocol_experiment_id: string | null;
  purpose: ResearchRunRecord["purpose"]; config_json: string; config_sha256: string; created_at: string;
}

function rowToResearchRun(row: ResearchRunRow): ResearchRunRecord {
  const config = JSON.parse(row.config_json) as Record<string, unknown>;
  if (canonicalSha256(config) !== row.config_sha256) throw new RiemannContractError("INTEGRITY_FAILED", "A stored research run configuration does not match its digest.");
  return {
    runId: row.run_id, kind: row.kind, lane: row.lane, protocolExperimentId: row.protocol_experiment_id, purpose: row.purpose,
    config, configSha256: row.config_sha256, createdAt: row.created_at,
  };
}

/** Inside the admission's savepoint, beside the run it binds. */
export function insertResearchRun(input: Omit<ResearchRunRecord, "configSha256" | "createdAt">): void {
  cockpitDb().prepare(`INSERT INTO riemann_research_runs (run_id, kind, lane, protocol_experiment_id, purpose, config_json, config_sha256, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(input.runId, input.kind, input.lane, input.protocolExperimentId, input.purpose,
    canonicalJson(input.config), canonicalSha256(input.config), now());
}

export function getResearchRun(runId: string): ResearchRunRecord | null {
  if (!isUuid(runId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_research_runs WHERE run_id = ?").get(runId) as ResearchRunRow | undefined;
  return row ? rowToResearchRun(row) : null;
}

/** Completed research runs of one lane that have a recorded report, newest first. */
export function completedResearchRuns(lane: string, limit: number): { run: RunRecord; research: ResearchRunRecord }[] {
  const rows = cockpitDb().prepare(`SELECT rr.* FROM riemann_research_runs rr
    JOIN riemann_runs r ON r.id = rr.run_id
    JOIN riemann_research_reports rep ON rep.run_id = rr.run_id
    WHERE rr.lane = ? AND r.state = 'completed' ORDER BY r.updated_at DESC, r.id DESC LIMIT ?`).all(lane, Math.max(1, Math.min(API_PAGE_MAX, limit))) as ResearchRunRow[];
  return rows.map((row) => ({ run: getRun(row.run_id)!, research: rowToResearchRun(row) }));
}

/** Append every record (trial or zero) of a research run (inside the caller's transaction). */
export function insertResearchRecords(runId: string, records: readonly Record<string, unknown>[]): void {
  const statement = cockpitDb().prepare("INSERT INTO riemann_research_records (run_id, record_index, canonical_json) VALUES (?, ?, ?)");
  records.forEach((record, index) => { statement.run(runId, index, canonicalJson(record)); });
}

export function countResearchRecords(runId: string): number {
  return (cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_research_records WHERE run_id = ?").get(runId) as { n: number }).n;
}

/** Records after the exclusive index `after` (-1 = from the start), in order, with their index. */
export function listResearchRecords(runId: string, after: number, limit: number): { index: number; record: Record<string, unknown> }[] {
  return (cockpitDb().prepare("SELECT record_index, canonical_json FROM riemann_research_records WHERE run_id = ? AND record_index > ? ORDER BY record_index ASC LIMIT ?")
    .all(runId, after, Math.max(1, Math.min(API_EVENT_PAGE_MAX, limit))) as { record_index: number; canonical_json: string }[])
    .map((r) => ({ index: r.record_index, record: JSON.parse(r.canonical_json) as Record<string, unknown> }));
}

/** The stored canonical text of every record, in order (what the report's records digest covers). */
export function allResearchRecordTexts(runId: string): string[] {
  return (cockpitDb().prepare("SELECT canonical_json FROM riemann_research_records WHERE run_id = ? ORDER BY record_index ASC").all(runId) as { canonical_json: string }[])
    .map((r) => r.canonical_json);
}

export interface ResearchReportRecord {
  readonly runId: string; readonly artifactId: string; readonly reportSchema: string; readonly recordsSha256: string; readonly recordCount: number; readonly createdAt: string;
}

export function insertResearchReport(input: Omit<ResearchReportRecord, "createdAt">): void {
  cockpitDb().prepare("INSERT INTO riemann_research_reports (run_id, artifact_id, report_schema, records_sha256, record_count, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(input.runId, input.artifactId, input.reportSchema, input.recordsSha256, input.recordCount, now());
}

export function getResearchReport(runId: string): ResearchReportRecord | null {
  const row = cockpitDb().prepare("SELECT * FROM riemann_research_reports WHERE run_id = ?").get(runId) as
    { run_id: string; artifact_id: string; report_schema: string; records_sha256: string; record_count: number; created_at: string } | undefined;
  return row ? { runId: row.run_id, artifactId: row.artifact_id, reportSchema: row.report_schema, recordsSha256: row.records_sha256, recordCount: row.record_count, createdAt: row.created_at } : null;
}

export interface ProtocolAccessEvent {
  readonly protocolSha256: string; readonly sequence: number; readonly runId: string | null; readonly protocolExperimentId: string;
  readonly hypothesisId: string; readonly hypothesisVersion: number; readonly purpose: "development_evaluation" | "qualification";
  readonly heldOut: boolean; readonly outcome: "granted" | "refused"; readonly label: string; readonly at: string;
}

type ProtocolAccessRow = {
  protocol_sha256: string; sequence: number; run_id: string | null; protocol_experiment_id: string; hypothesis_id: string; hypothesis_version: number;
  purpose: ProtocolAccessEvent["purpose"]; held_out: number; outcome: ProtocolAccessEvent["outcome"]; label: string; created_at: string;
};

function rowToAccess(r: ProtocolAccessRow): ProtocolAccessEvent {
  return {
    protocolSha256: r.protocol_sha256, sequence: r.sequence, runId: r.run_id, protocolExperimentId: r.protocol_experiment_id, hypothesisId: r.hypothesis_id,
    hypothesisVersion: r.hypothesis_version, purpose: r.purpose, heldOut: r.held_out === 1, outcome: r.outcome, label: r.label, at: r.created_at,
  };
}

/** Durably record one held-out access request on a frozen protocol's ledger (inside the caller's transaction). */
export function appendProtocolAccessEvent(input: Omit<ProtocolAccessEvent, "sequence" | "at">): ProtocolAccessEvent {
  const db = cockpitDb();
  const row = db.prepare("SELECT COALESCE(MAX(sequence), -1) AS last FROM riemann_protocol_access_events WHERE protocol_sha256 = ?").get(input.protocolSha256) as { last: number };
  const sequence = row.last + 1;
  db.prepare(`INSERT INTO riemann_protocol_access_events (protocol_sha256, sequence, run_id, protocol_experiment_id, hypothesis_id, hypothesis_version, purpose, held_out, outcome, label, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(input.protocolSha256, sequence, input.runId, input.protocolExperimentId, input.hypothesisId, input.hypothesisVersion,
    input.purpose, input.heldOut ? 1 : 0, input.outcome, input.label.slice(0, 200), now());
  return rowToAccess(db.prepare("SELECT * FROM riemann_protocol_access_events WHERE protocol_sha256 = ? AND sequence = ?").get(input.protocolSha256, sequence) as ProtocolAccessRow);
}

/** Every held-out ledger event of one hypothesis version (all its protocols), in time order. */
export function protocolAccessEvents(hypothesisId: string, hypothesisVersion: number): ProtocolAccessEvent[] {
  return (cockpitDb().prepare("SELECT * FROM riemann_protocol_access_events WHERE hypothesis_id = ? AND hypothesis_version = ? ORDER BY created_at ASC, protocol_sha256 ASC, sequence ASC")
    .all(hypothesisId, hypothesisVersion) as ProtocolAccessRow[]).map(rowToAccess);
}

// ---------------------------------------------------------------------------------------------------------------
// Operator cleanup records of settled attempt directories (P15-T06; schema revision 2026120106)

/** The run that owns an attempt directory, or null (a directory with no record is never the cleanup's to touch). */
export function runForAttempt(attemptId: string): RunRecord | null {
  if (!isUuid(attemptId)) return null;
  const row = cockpitDb().prepare("SELECT * FROM riemann_runs WHERE attempt_id = ?").get(attemptId) as RunRow | undefined;
  return row ? rowToRun(row) : null;
}

/** One removed (or kept) name: its root-relative path, what it was, its size, and the SHA-256 of the bytes removed. */
export interface CleanupEntry {
  readonly path: string;
  readonly kind: "partial-output" | "staging";
  readonly byteLength: string;
  readonly sha256: string | null;
  /** Kept only: why the name was left in place. */
  readonly reason?: string;
}

export interface AttemptCleanupRecord {
  readonly cleanupId: string;
  readonly runId: string;
  readonly attemptId: string;
  readonly removed: CleanupEntry[];
  readonly kept: CleanupEntry[];
  readonly removedBytes: string;
  readonly recordSha256: string;
  readonly createdAt: string;
}

interface CleanupRow { id: string; run_id: string; attempt_id: string; removed_json: string; kept_json: string; removed_bytes: number; sha256: string; created_at: string }

function rowToCleanup(row: CleanupRow): AttemptCleanupRecord {
  return {
    cleanupId: row.id, runId: row.run_id, attemptId: row.attempt_id,
    removed: JSON.parse(row.removed_json) as CleanupEntry[], kept: JSON.parse(row.kept_json) as CleanupEntry[],
    removedBytes: String(row.removed_bytes), recordSha256: row.sha256, createdAt: row.created_at,
  };
}

/** Append one cleanup record and a run event naming it (inside the caller's transaction). Never edits a receipt. */
export function insertAttemptCleanup(input: { runId: string; attemptId: string; removed: readonly CleanupEntry[]; kept: readonly CleanupEntry[] }): AttemptCleanupRecord {
  const id = randomUUID();
  const createdAt = now();
  const removedBytes = input.removed.reduce((sum, entry) => sum + BigInt(entry.byteLength), BigInt(0));
  const body = { cleanupId: id, runId: input.runId, attemptId: input.attemptId, removed: input.removed, kept: input.kept, removedBytes: removedBytes.toString(10), createdAt };
  const sha256 = canonicalSha256(body);
  cockpitDb().prepare("INSERT INTO riemann_attempt_cleanups (id, run_id, attempt_id, removed_json, kept_json, removed_bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, input.runId, input.attemptId, canonicalJson(input.removed), canonicalJson(input.kept), Number(removedBytes), sha256, createdAt);
  appendEvent(input.runId, "cleanup.removed", {
    stage: null,
    message: `Operator cleanup ${id}: removed ${input.removed.length} retained ${input.removed.length === 1 ? "file" : "files"} (${removedBytes.toString(10)} bytes) from the settled attempt directory; kept ${input.kept.length}.`,
  });
  return { cleanupId: id, runId: input.runId, attemptId: input.attemptId, removed: [...input.removed], kept: [...input.kept], removedBytes: removedBytes.toString(10), recordSha256: sha256, createdAt };
}

/**
 * Recorded artifacts by kind and owner: record count, distinct stored objects, and the bytes of those objects (one
 * content-addressed object recorded twice is counted once per kind). A "forensics" reference holds no bytes here.
 */
export function artifactUsageByKind(): { kind: string; owner: string; records: number; objects: number; byteLength: string }[] {
  const rows = cockpitDb().prepare(`SELECT kind, owner, COUNT(*) AS records, COUNT(DISTINCT locator) AS objects,
      (SELECT COALESCE(SUM(b), 0) FROM (SELECT MAX(i.byte_length) AS b FROM riemann_artifacts i WHERE i.kind = a.kind AND i.owner = a.owner GROUP BY i.locator)) AS bytes
    FROM riemann_artifacts a GROUP BY kind, owner ORDER BY kind, owner`).all() as { kind: string; owner: string; records: number; objects: number; bytes: number | bigint }[];
  return rows.map((row) => ({ kind: row.kind, owner: row.owner, records: Number(row.records), objects: Number(row.objects), byteLength: BigInt(row.bytes).toString(10) }));
}

/** Every recorded object locator (for telling a recorded content-addressed object from an unrecorded one). */
export function recordedLocators(): Set<string> {
  return new Set((cockpitDb().prepare("SELECT DISTINCT locator FROM riemann_artifacts").all() as { locator: string }[]).map((row) => row.locator));
}

/** Every cleanup record of a run, oldest first. */
export function listAttemptCleanups(runId: string): AttemptCleanupRecord[] {
  return (cockpitDb().prepare("SELECT * FROM riemann_attempt_cleanups WHERE run_id = ? ORDER BY created_at ASC, id ASC").all(runId) as CleanupRow[]).map(rowToCleanup);
}
