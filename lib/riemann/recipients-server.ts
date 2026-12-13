import "server-only";
import { randomUUID } from "node:crypto";

import { cockpitDb } from "@/lib/server/sqlite";
import { RiemannContractError, isUuid } from "./contracts";
import { normalizeAnyRecipient } from "./crypto/recipients";
import { canonicalSha256, findRequestKey, insertRequestKey, riemannWrite } from "./store-server";

/**
 * PUBLIC age RECIPIENT RECORDS (docs/riemann/04 §3 "Key creation and selection", 06 §3–4 `riemann_recipients`,
 * `riemann_pq_recipients`).
 *
 * A record is a PUBLIC recipient — native X25519 (`age1…`, table riemann_recipients) or, since 2026-12-02, upstream
 * age's hybrid post-quantum one (`age1pq1…`, table riemann_pq_recipients, schema revision 2026120201), each validated
 * and canonicalized by crypto/recipients.ts — its SHA-256 fingerprint, a display label and a retirement time. Both
 * tables share one UUID space and one view; which envelope profile a recipient can serve follows from its kind (the
 * export admission enforces that). There is no private material here and no route that accepts it: a pasted secret
 * key, SSH, plugin or passphrase "recipient" is refused with RECIPIENT_INVALID and the input is never echoed. A label
 * is display metadata only, never an identity guarantee.
 *
 * Retirement is the only mutation (expected-revision compare-and-set): a retired recipient cannot be selected for a
 * new encrypted export, and stays readable so historical receipts keep resolving it. Records are never deleted.
 */

export const RECIPIENTS_SCOPE = "POST /api/riemann/recipients";
export const RECIPIENT_FIELDS = ["label", "recipient"] as const;
export const RETIRE_FIELDS = ["expectedRevision"] as const;
const LABEL_PATTERN = /^[^\u0000-\u001f\u007f]{1,80}$/;
const LIST_MAX = 500;

export interface RecipientRecord {
  readonly recipientId: string;
  readonly recipient: string;
  readonly fingerprint: string;
  readonly label: string;
  readonly retiredAt: string | null;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface RecipientRow { id: string; recipient: string; fingerprint: string; label: string; retired_at: string | null; revision: number; created_at: string; updated_at: string }

function rowToRecord(row: RecipientRow): RecipientRecord {
  return {
    recipientId: row.id, recipient: row.recipient, fingerprint: row.fingerprint, label: row.label,
    retiredAt: row.retired_at, revision: Number(row.revision), createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

/** The API shape: the public recipient, its full and short fingerprint, label and retirement state. */
export function recipientView(record: RecipientRecord): Record<string, unknown> {
  return {
    recipientId: record.recipientId,
    recipient: record.recipient,
    fingerprint: record.fingerprint,
    shortFingerprint: `SHA256:${record.fingerprint.slice(0, 16)}`,
    label: record.label,
    retired: record.retiredAt !== null,
    retiredAt: record.retiredAt,
    revision: record.revision,
    createdAt: record.createdAt,
  };
}

/** The two recipient tables: native X25519 (the original) and hybrid post-quantum (additive, 2026-12-02). */
const RECIPIENT_TABLES = ["riemann_recipients", "riemann_pq_recipients"] as const;
type RecipientTable = (typeof RECIPIENT_TABLES)[number];

function tableFor(recipient: string): RecipientTable {
  return recipient.startsWith("age1pq1") ? "riemann_pq_recipients" : "riemann_recipients";
}

function rowIn(table: RecipientTable, column: "id" | "recipient", value: string): { table: RecipientTable; record: RecipientRecord } | null {
  const row = cockpitDb().prepare(`SELECT * FROM ${table} WHERE ${column} = ?`).get(value) as RecipientRow | undefined;
  return row ? { table, record: rowToRecord(row) } : null;
}

function locate(recipientId: string): { table: RecipientTable; record: RecipientRecord } | null {
  for (const table of RECIPIENT_TABLES) {
    const found = rowIn(table, "id", recipientId);
    if (found) return found;
  }
  return null;
}

export function getRecipient(recipientId: string): RecipientRecord | null {
  if (!isUuid(recipientId)) return null;
  return locate(recipientId)?.record ?? null;
}

function recipientByCanonical(recipient: string): RecipientRecord | null {
  return rowIn(tableFor(recipient), "recipient", recipient)?.record ?? null;
}

/** Every recipient of either kind, newest first (active and retired; bounded). */
export function listRecipients(): RecipientRecord[] {
  return (cockpitDb().prepare(
    `SELECT * FROM (SELECT * FROM riemann_recipients UNION ALL SELECT * FROM riemann_pq_recipients) ORDER BY created_at DESC, id DESC LIMIT ?`,
  ).all(LIST_MAX) as unknown as RecipientRow[]).map(rowToRecord);
}

function checkLabel(label: unknown): string {
  if (typeof label !== "string" || !LABEL_PATTERN.test(label) || label.trim() !== label) {
    throw new RiemannContractError("SPEC_INVALID", "A recipient label is 1–80 printable characters without surrounding spaces.", { reason: "label_invalid" });
  }
  // A label is stored beside a PUBLIC key: text shaped like a secret age key never reaches SQLite, even as a label
  // (2026-12-03). The refusal never quotes it.
  if (/AGE-SECRET-KEY-|AGE-PLUGIN-/i.test(label)) {
    throw new RiemannContractError("SPEC_INVALID", "A recipient label is display text and must not contain a secret key.", { reason: "label_secret_key" });
  }
  return label;
}

/**
 * Register one public recipient. Validation is the upstream-equivalent native X25519 parser (full Bech32 checksum);
 * the same key and request replay the original record, a different request under that key is 409, and a recipient
 * that is already registered (active or retired) is refused rather than duplicated.
 */
export function registerRecipient(body: Record<string, unknown>, idempotencyKey: string): { recipient: RecipientRecord; replayed: boolean } {
  const label = checkLabel(body.label);
  // A native X25519 recipient is validated exactly as before; an `age1pq1…` one as a hybrid post-quantum recipient.
  const normalized = normalizeAnyRecipient(body.recipient);
  const requestSha256 = canonicalSha256({ label, recipient: normalized.recipient });
  return riemannWrite(() => {
    const prior = findRequestKey(RECIPIENTS_SCOPE, idempotencyKey);
    if (prior) {
      if (prior.requestSha256 !== requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already registered a different recipient.");
      return { recipient: getRecipient(prior.subjectId)!, replayed: true };
    }
    const existing = recipientByCanonical(normalized.recipient);
    if (existing) {
      throw new RiemannContractError("RECIPIENT_INVALID", "That recipient is already registered.", { reason: "recipient_already_registered", recipientId: existing.recipientId });
    }
    const id = randomUUID();
    const at = new Date().toISOString();
    cockpitDb().prepare(`INSERT INTO ${tableFor(normalized.recipient)} (id, recipient, fingerprint, label, retired_at, revision, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, 0, ?, ?)`)
      .run(id, normalized.recipient, normalized.fingerprint, label, at, at);
    insertRequestKey(RECIPIENTS_SCOPE, idempotencyKey, requestSha256, id);
    return { recipient: getRecipient(id)!, replayed: false };
  });
}

/**
 * Retire a recipient under an expected-revision compare-and-set. Retiring an already retired recipient at its current
 * revision answers that record unchanged; a stale revision is 409 STALE_REVISION.
 */
export function retireRecipient(recipientId: string, body: Record<string, unknown>): RecipientRecord {
  if (!isUuid(recipientId)) throw new RiemannContractError("INVALID_ID", "Recipient ID must be a canonical UUID v4.");
  const expected = body.expectedRevision;
  if (typeof expected !== "number" || !Number.isSafeInteger(expected) || expected < 0) {
    throw new RiemannContractError("SPEC_INVALID", "expectedRevision must be the recipient's current revision (a nonnegative integer).");
  }
  return riemannWrite(() => {
    const located = locate(recipientId);
    if (!located) throw new RiemannContractError("NOT_FOUND", "No recipient has that ID.");
    const current = located.record;
    if (current.revision !== expected) throw new RiemannContractError("STALE_REVISION", "The recipient changed; read it again and retry with its current revision.", { revision: current.revision });
    if (current.retiredAt !== null) return current;
    const at = new Date().toISOString();
    const moved = cockpitDb().prepare(`UPDATE ${located.table} SET retired_at = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ? AND retired_at IS NULL`)
      .run(at, at, recipientId, expected);
    if (Number(moved.changes) !== 1) throw new RiemannContractError("STALE_REVISION", "The recipient changed while it was being retired.");
    return getRecipient(recipientId)!;
  });
}

/**
 * The active records for an export's selected recipient IDs, in the order given. Unknown → RECIPIENT_INVALID
 * (recipient_unknown); retired → RECIPIENT_INVALID (recipient_retired). Never substitutes or appends a recipient.
 */
export function activeRecipientsFor(recipientIds: readonly string[]): RecipientRecord[] {
  return recipientIds.map((id, index) => {
    const record = getRecipient(id);
    if (!record) throw new RiemannContractError("RECIPIENT_INVALID", "A selected recipient is not registered on this installation.", { reason: "recipient_unknown", index });
    if (record.retiredAt !== null) {
      throw new RiemannContractError("RECIPIENT_INVALID", "A selected recipient is retired and cannot be used for a new encrypted export.", { reason: "recipient_retired", recipientId: id });
    }
    return record;
  });
}
