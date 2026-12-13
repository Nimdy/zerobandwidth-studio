import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { assertGenerationReceiptPayloadContract } from "@/lib/receipts/contracts";
import {
  GENERATION_RECEIPT_LINKS,
  GENERATION_RECEIPT_SCHEMA_VERSION,
  GENERATION_RECEIPT_STATES,
  generationReceiptEventContent,
  type GenerationReceiptEvent,
  type GenerationReceiptLink,
  type GenerationReceiptState,
  type JsonValue,
} from "@/lib/receipts/types";

/** SQLite record shape shared by the append path and read-only projection. */
export interface GenerationReceiptEventRecord {
  sequence: number;
  schema_version: number;
  event_id: string;
  event_key: string;
  run_id: string;
  evidence_epoch: string;
  link: string;
  state: string;
  payload_sha256: string;
  payload_json: string;
  recorded_at: string;
}

const LINK_SET = new Set<string>(GENERATION_RECEIPT_LINKS);
const STATE_SET = new Set<string>(GENERATION_RECEIPT_STATES);
const SHA256 = /^[a-f0-9]{64}$/;

/**
 * Verify a persisted event before either a retry or Glass Box reader trusts it.
 * The database constraints defend ordinary writes; this also detects prior
 * corruption, old buggy clients, and direct maintenance inserts.
 */
export function verifyGenerationReceiptEventRecord(
  row: GenerationReceiptEventRecord,
  expectedRunId: string,
): GenerationReceiptEvent {
  if (
    row.run_id !== expectedRunId
    || row.schema_version !== GENERATION_RECEIPT_SCHEMA_VERSION
    || !LINK_SET.has(row.link)
    || !STATE_SET.has(row.state)
    || typeof row.event_key !== "string"
    || row.event_key.trim().length === 0
    || typeof row.evidence_epoch !== "string"
    || row.evidence_epoch.trim().length === 0
    || !SHA256.test(row.event_id)
    || !SHA256.test(row.payload_sha256)
    || !Number.isSafeInteger(row.sequence)
    || row.sequence < 1
    || typeof row.recorded_at !== "string"
    || !Number.isFinite(Date.parse(row.recorded_at))
  ) {
    throw new Error(`Malformed Generation Receipt event at sequence ${String(row.sequence)}.`);
  }

  let payload: JsonValue;
  try {
    payload = JSON.parse(row.payload_json) as JsonValue;
  } catch {
    throw new Error(`Malformed Generation Receipt payload at sequence ${row.sequence}.`);
  }
  if ((row.state === "present" || row.state === "failed") && payload === null) {
    throw new Error(
      `Generation Receipt ${row.state} event has no evidence at sequence ${row.sequence}.`,
    );
  }
  assertGenerationReceiptPayloadContract(
    row.link as GenerationReceiptLink,
    row.state as GenerationReceiptState,
    payload,
    { runId: row.run_id, eventKey: row.event_key },
  );
  if (stableJsonSha256(payload) !== row.payload_sha256) {
    throw new Error(`Generation Receipt payload hash mismatch at sequence ${row.sequence}.`);
  }

  const content = generationReceiptEventContent({
    schemaVersion: row.schema_version,
    runId: row.run_id,
    evidenceEpoch: row.evidence_epoch,
    eventKey: row.event_key,
    link: row.link as GenerationReceiptLink,
    state: row.state as GenerationReceiptState,
    payloadSha256: row.payload_sha256,
  });
  if (stableJsonSha256(content) !== row.event_id) {
    throw new Error(`Generation Receipt event hash mismatch at sequence ${row.sequence}.`);
  }
  return {
    ...content,
    eventId: row.event_id,
    sequence: row.sequence,
    payload,
    recordedAt: row.recorded_at,
  };
}
