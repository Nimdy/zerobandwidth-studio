import "server-only";
import { types as utilTypes } from "node:util";
import { cockpitDb } from "@/lib/server/sqlite";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { assertGenerationReceiptPayloadContract } from "@/lib/receipts/contracts";
import {
  verifyGenerationReceiptEventRecord,
  type GenerationReceiptEventRecord,
} from "@/lib/receipts/integrity";
import {
  GENERATION_RECEIPT_INITIAL_STATES,
  GENERATION_RECEIPT_LINKS,
  GENERATION_RECEIPT_STATES,
  canonicalReceiptJson,
  generationReceiptEventContent,
  type GenerationReceiptEvent,
  type GenerationReceiptInitialEvidence,
  type GenerationReceiptLink,
  type GenerationReceiptState,
  type JsonValue,
} from "@/lib/receipts/types";

interface ReceiptStatement {
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
  run(...values: unknown[]): { changes: number; lastInsertRowid: number | bigint };
}

interface ReceiptDatabase {
  exec(sql: string): void;
  prepare(sql: string): ReceiptStatement;
}

export interface InitializeGenerationReceiptInput {
  runId: string;
  evidenceEpoch: string;
  /** Supplied links override the domain-correct initial missing/not-run state. */
  evidence?: GenerationReceiptInitialEvidence;
  recordedAt?: string;
}

export interface AppendGenerationReceiptEvidenceInput {
  runId: string;
  evidenceEpoch: string;
  /** Stable semantic identity supplied by the lifecycle phase for crash retries. */
  eventKey: string;
  link: GenerationReceiptLink;
  state: GenerationReceiptState;
  payload?: JsonValue;
  recordedAt?: string;
}

export interface AppendGenerationReceiptEvidenceResult {
  event: GenerationReceiptEvent;
  inserted: boolean;
}

export interface InitializeGenerationReceiptResult {
  events: GenerationReceiptEvent[];
  insertedCount: number;
}

const LINK_SET = new Set<string>(GENERATION_RECEIPT_LINKS);
const STATE_SET = new Set<string>(GENERATION_RECEIPT_STATES);

function requiredText(value: string, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return value;
}

function recordedAt(value?: string): string {
  if (value === undefined) return new Date().toISOString();
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new Error("recordedAt must be an ISO-compatible timestamp.");
  }
  return value;
}

function assertPlainDataProperties(value: unknown, seen = new Set<object>()): void {
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  if (utilTypes.isProxy(value)) {
    throw new Error("Generation Receipt inputs cannot contain Proxy objects.");
  }
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) continue;
    if (descriptor.get || descriptor.set) {
      throw new Error("Generation Receipt payloads must use plain JSON data properties.");
    }
    assertPlainDataProperties(descriptor.value, seen);
  }
}

function assertStableInput(value: object, label: string): void {
  try {
    assertPlainDataProperties(value);
  } catch (error) {
    throw new Error(`Generation Receipt ${label} must use stable plain JSON data.`, {
      cause: error,
    });
  }
}

interface NormalizedReceiptPayload {
  payload: JsonValue;
  payloadSha256: string;
  payloadJson: string;
}

function normalizedPayload(
  runId: string,
  eventKey: string,
  link: GenerationReceiptLink,
  state: GenerationReceiptState,
  value?: JsonValue,
): NormalizedReceiptPayload {
  const source = value ?? null;
  let payload: JsonValue;
  let payloadJson: string;
  try {
    // Accessors are not JSON, and proxies cannot be cloned. Snapshot once so
    // validation, hashing, canonical storage, and verification all observe the
    // exact same detached plain-data value.
    assertPlainDataProperties(source);
    const detached = structuredClone(source) as JsonValue;
    // Validate the clone, then make canonical text + a parsed plain object the
    // one authoritative snapshot used by every later operation.
    stableJsonSha256(detached);
    payloadJson = canonicalReceiptJson(detached);
    payload = JSON.parse(payloadJson) as JsonValue;
  } catch (error) {
    throw new Error("Generation Receipt payloads must be stable plain JSON data.", {
      cause: error,
    });
  }
  if ((state === "present" || state === "failed") && payload === null) {
    throw new Error(`${state} receipt evidence requires a non-null payload.`);
  }
  assertGenerationReceiptPayloadContract(link, state, payload, { runId, eventKey });
  return {
    payload,
    payloadSha256: stableJsonSha256(payload),
    payloadJson,
  };
}

function assertLink(value: GenerationReceiptLink): void {
  if (!LINK_SET.has(value)) throw new Error(`Unknown Generation Receipt link: ${String(value)}`);
}

function assertState(value: GenerationReceiptState): void {
  if (!STATE_SET.has(value)) throw new Error(`Unknown Generation Receipt state: ${String(value)}`);
}

function existingEpoch(db: ReceiptDatabase, runId: string): string | null {
  const row = db
    .prepare(
      `SELECT evidence_epoch FROM generation_receipt_events
       WHERE run_id = ? ORDER BY sequence ASC LIMIT 1`,
    )
    .get(runId) as { evidence_epoch?: string } | undefined;
  return row?.evidence_epoch ?? null;
}

function findEvent(
  db: ReceiptDatabase,
  runId: string,
  eventKey: string,
): GenerationReceiptEventRecord | undefined {
  return db
    .prepare(
      `SELECT sequence, schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
              payload_sha256, payload_json, recorded_at
       FROM generation_receipt_events WHERE run_id = ? AND event_key = ?`,
    )
    .get(runId, eventKey) as GenerationReceiptEventRecord | undefined;
}

function persistedResult(
  row: GenerationReceiptEventRecord,
  eventId: string,
  inserted: boolean,
): AppendGenerationReceiptEvidenceResult {
  const event = verifyGenerationReceiptEventRecord(row, row.run_id);
  if (row.event_id !== eventId) {
    throw new Error(
      `Generation Receipt idempotency conflict for ${row.run_id}/${row.event_key}; append a new eventKey for a new fact.`,
    );
  }
  return { event, inserted };
}

function insertEvidence(
  db: ReceiptDatabase,
  input: AppendGenerationReceiptEvidenceInput,
): AppendGenerationReceiptEvidenceResult {
  const runId = requiredText(input.runId, "runId");
  const evidenceEpoch = requiredText(input.evidenceEpoch, "evidenceEpoch");
  const eventKey = requiredText(input.eventKey, "eventKey");
  assertLink(input.link);
  assertState(input.state);

  const epoch = existingEpoch(db, runId);
  if (epoch !== null && epoch !== evidenceEpoch) {
    throw new Error(
      `Run ${runId} already belongs to evidence epoch ${epoch}; received ${evidenceEpoch}.`,
    );
  }

  const normalized = normalizedPayload(runId, eventKey, input.link, input.state, input.payload);
  const { payloadSha256 } = normalized;
  const content = generationReceiptEventContent({
    runId,
    evidenceEpoch,
    eventKey,
    link: input.link,
    state: input.state,
    payloadSha256,
  });
  const eventId = stableJsonSha256(content);
  const at = recordedAt(input.recordedAt);
  const existing = findEvent(db, runId, eventKey);
  if (existing) return persistedResult(existing, eventId, false);

  try {
    db.prepare(
      `INSERT INTO generation_receipt_events (
         schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
         payload_sha256, payload_json, recorded_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      content.schemaVersion,
      eventId,
      eventKey,
      runId,
      evidenceEpoch,
      input.link,
      input.state,
      payloadSha256,
      normalized.payloadJson,
      at,
    );
  } catch (error) {
    // Another process may have won the same semantic append after our read.
    // The collision trigger rejects the duplicate rather than replacing it;
    // an identical winner is the idempotent result, while a different fact is
    // still a hard conflict.
    const raced = findEvent(db, runId, eventKey);
    if (raced) return persistedResult(raced, eventId, false);
    throw error;
  }

  const row = findEvent(db, runId, eventKey);
  if (!row) {
    throw new Error(`Generation Receipt event ${eventKey} could not be persisted.`);
  }
  return persistedResult(row, eventId, true);
}

function assertRunExists(db: ReceiptDatabase, runId: string): void {
  const row = db.prepare("SELECT id FROM cockpit_jobs WHERE id = ?").get(runId) as
    | { id?: string }
    | undefined;
  if (row?.id !== runId) {
    throw new Error(`Cannot initialize a Generation Receipt for unknown Run ${runId}.`);
  }
}

function assertInitialized(
  db: ReceiptDatabase,
  runId: string,
  evidenceEpoch: string,
): void {
  const rows = db
    .prepare(
      `SELECT sequence, schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
              payload_sha256, payload_json, recorded_at
       FROM generation_receipt_events
       WHERE run_id = ? ORDER BY sequence ASC`,
    )
    .all(runId) as GenerationReceiptEventRecord[];
  const events = rows.map((row) => verifyGenerationReceiptEventRecord(row, runId));
  const initialEvents = events.filter((event) => event.eventKey.startsWith("initial:"));
  const pairs = new Set(
    initialEvents.map((event) => `${event.eventKey}\u0000${event.link}`),
  );
  const complete =
    initialEvents.length === GENERATION_RECEIPT_LINKS.length
    && events.every((event) => event.evidenceEpoch === evidenceEpoch)
    && events.slice(0, GENERATION_RECEIPT_LINKS.length)
      .every((event) => event.eventKey.startsWith("initial:"))
    && events.slice(GENERATION_RECEIPT_LINKS.length)
      .every((event) => !event.eventKey.startsWith("initial:"))
    && GENERATION_RECEIPT_LINKS.every((link) =>
      pairs.has(`initial:${link}\u0000${link}`),
    );
  if (!complete) {
    throw new Error(`Generation Receipt ${runId} must be initialized before evidence is appended.`);
  }
}

/**
 * Atomically establishes one explicit event for every fixed receipt link.
 * Replaying the same initialization is a no-op; changing an initialized fact
 * requires a later event with a new semantic eventKey.
 */
export function initializeGenerationReceipt(
  input: InitializeGenerationReceiptInput,
): InitializeGenerationReceiptResult {
  assertStableInput(input, "initialization input");
  const db = cockpitDb() as ReceiptDatabase;
  const runId = requiredText(input.runId, "runId");
  const evidenceEpoch = requiredText(input.evidenceEpoch, "evidenceEpoch");
  const at = recordedAt(input.recordedAt);
  const evidenceByLink = input.evidence;
  // SAVEPOINT works both at top level and inside a caller-owned transaction on
  // every supported Node 22 release. The zero-row UPDATE changes no evidence,
  // but starts a main-database write transaction before the first read. That
  // reserves writer order and prevents two processes from taking stale read
  // snapshots before initialization.
  db.exec("SAVEPOINT initialize_generation_receipt");
  try {
    db.exec("UPDATE generation_receipt_events SET sequence = sequence WHERE 0;");
    assertRunExists(db, runId);
    const results = GENERATION_RECEIPT_LINKS.map((link) => {
      const evidence = evidenceByLink?.[link];
      return insertEvidence(db, {
        runId,
        evidenceEpoch,
        eventKey: `initial:${link}`,
        link,
        state: evidence?.state ?? GENERATION_RECEIPT_INITIAL_STATES[link],
        payload: evidence?.payload,
        recordedAt: at,
      });
    });
    // Do not report a successful initialization if pre-existing direct/legacy
    // rows made the chain non-canonical. This runs before RELEASE so all nine
    // newly inserted events roll back together on failure.
    assertInitialized(db, runId, evidenceEpoch);
    db.exec("RELEASE SAVEPOINT initialize_generation_receipt");
    return {
      events: results.map((result) => result.event),
      insertedCount: results.filter((result) => result.inserted).length,
    };
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT initialize_generation_receipt");
    db.exec("RELEASE SAVEPOINT initialize_generation_receipt");
    throw error;
  }
}

/** Append one immutable link transition after the fixed chain exists. */
export function appendGenerationReceiptEvidence(
  input: AppendGenerationReceiptEvidenceInput,
): AppendGenerationReceiptEvidenceResult {
  assertStableInput(input, "append input");
  const db = cockpitDb() as ReceiptDatabase;
  const runId = requiredText(input.runId, "runId");
  const evidenceEpoch = requiredText(input.evidenceEpoch, "evidenceEpoch");
  const eventKey = requiredText(input.eventKey, "eventKey");
  const link = input.link;
  const state = input.state;
  const payload = input.payload;
  const at = input.recordedAt;
  assertLink(link);
  assertState(state);
  if (eventKey.startsWith("initial:")) {
    throw new Error("The initial: event-key namespace is reserved for receipt initialization.");
  }

  // Verification after INSERT is part of the same atomic unit. A malformed
  // input/client cannot leave an append-only corrupt row behind when the
  // post-insert integrity read rejects it.
  db.exec("SAVEPOINT append_generation_receipt");
  try {
    db.exec("UPDATE generation_receipt_events SET sequence = sequence WHERE 0;");
    assertRunExists(db, runId);
    assertInitialized(db, runId, evidenceEpoch);
    const result = insertEvidence(db, {
      runId,
      evidenceEpoch,
      eventKey,
      link,
      state,
      payload,
      recordedAt: at,
    });
    db.exec("RELEASE SAVEPOINT append_generation_receipt");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT append_generation_receipt");
    db.exec("RELEASE SAVEPOINT append_generation_receipt");
    throw error;
  }
}
