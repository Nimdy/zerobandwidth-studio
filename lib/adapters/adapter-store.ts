import "server-only";

import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import {
  ADAPTER_STATE_TRANSITIONS,
  adapterLocator,
  isAdapterEngineFamily,
  isAdapterLicence,
  isAdapterState,
  type AdapterEngineFamily,
  type AdapterRecord,
  type AdapterState,
} from "@/lib/adapters/adapter-registry";

/**
 * THE ADAPTER REGISTRY'S STORE (`adapters`, 2026-09-28, #181 Phase 3).
 *
 * One row per registered LoRA file, keyed by its SHA-256. The row's columns
 * carry what a query filters on (state, engine family, subject, trigger);
 * `record_json` carries the whole record as the import wrote it, which the
 * table's own trigger keeps immutable (lib/server/sqlite.ts): only the state,
 * its reason and its time ever change, and revoked is terminal.
 *
 * Writes come from two routes only: `POST /api/adapters/import`
 * (lib/adapters/adapter-import-server.ts) and the state route
 * (`PATCH /api/adapters/<sha256>`). Reads never create or migrate the
 * database (AGENTS invariant 6).
 */

interface AdapterDbRow {
  sha256: string;
  byte_length: number;
  locator: string;
  subject: string;
  engine_family: string;
  base_sha256: string;
  trigger_word: string;
  licence: string;
  state: string;
  state_reason: string | null;
  state_changed_at: string;
  record_json: string;
  imported_at: string;
}

const SHA256 = /^[a-f0-9]{64}$/;

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

/** A stored row as a record; null when the row and its JSON disagree (a row the cockpit did not write). */
function rowToRecord(row: AdapterDbRow): AdapterRecord | null {
  let stored: AdapterRecord;
  try {
    stored = JSON.parse(row.record_json) as AdapterRecord;
  } catch {
    return null;
  }
  if (
    !stored || typeof stored !== "object"
    || stored.sha256 !== row.sha256
    || stored.byteLength !== row.byte_length
    || stored.locator !== row.locator
    || row.locator !== adapterLocator(row.sha256)
    || stored.subject !== row.subject
    || stored.engineFamily !== row.engine_family
    || stored.baseSha256 !== row.base_sha256
    || stored.trigger !== row.trigger_word
    || stored.licence !== row.licence
    || !isAdapterEngineFamily(row.engine_family)
    || !isAdapterLicence(row.licence)
    || !isAdapterState(row.state)
  ) return null;
  /* The state lives in its columns; the JSON keeps what the import wrote. */
  return Object.freeze({
    ...stored,
    state: row.state,
    stateReason: row.state_reason,
    stateChangedAt: row.state_changed_at,
  });
}

/** Register a new adapter. Throws when its SHA-256 is already registered. */
export function insertAdapter(record: AdapterRecord): AdapterRecord {
  if (!SHA256.test(record.sha256)) throw new Error("An adapter is keyed by its SHA-256.");
  cockpitDb().prepare(
    `INSERT INTO adapters (sha256, byte_length, locator, subject, engine_family, base_sha256, trigger_word,
       licence, state, state_reason, state_changed_at, record_json, imported_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    record.sha256,
    record.byteLength,
    record.locator,
    record.subject,
    record.engineFamily,
    record.baseSha256,
    record.trigger,
    record.licence,
    record.state,
    record.stateReason,
    record.stateChangedAt,
    JSON.stringify(record),
    record.importedAt,
  );
  return record;
}

/** One adapter by its SHA-256, or null. A read. */
export function readAdapter(sha256: string): AdapterRecord | null {
  if (!SHA256.test(sha256)) return null;
  try {
    const row = readExistingCockpitDb((db) => db.prepare("SELECT * FROM adapters WHERE sha256 = ?").get(sha256)) as AdapterDbRow | null | undefined;
    return row ? rowToRecord(row) : null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

export interface AdapterListFilter {
  readonly states?: readonly AdapterState[];
  readonly engineFamily?: AdapterEngineFamily;
  readonly limit?: number;
}

/** The registry, newest import first. A read. */
export function listAdapters(filter: AdapterListFilter = {}): readonly AdapterRecord[] {
  const limit = Math.max(1, Math.min(500, Math.floor(filter.limit ?? 200)));
  const where: string[] = [];
  const values: unknown[] = [];
  if (filter.states) {
    if (filter.states.length === 0) return Object.freeze([]);
    where.push(`state IN (${filter.states.map(() => "?").join(", ")})`);
    values.push(...filter.states);
  }
  if (filter.engineFamily) {
    where.push("engine_family = ?");
    values.push(filter.engineFamily);
  }
  try {
    const rows = (readExistingCockpitDb((db) => db.prepare(
      `SELECT * FROM adapters${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY imported_at DESC, rowid DESC LIMIT ?`,
    ).all(...values, limit)) ?? []) as AdapterDbRow[];
    return Object.freeze(rows
      .map(rowToRecord)
      .filter((record): record is AdapterRecord => record !== null));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

export class AdapterStateError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AdapterStateError";
    this.status = status;
  }
}

/**
 * Move an adapter to a new state, with the reason. Only the transitions
 * `ADAPTER_STATE_TRANSITIONS` names; revoked is terminal (and the table's
 * own trigger refuses leaving it even if this check were wrong).
 */
export function setAdapterState(sha256: string, next: AdapterState, reason: string, at: string = new Date().toISOString()): AdapterRecord {
  const current = readAdapter(sha256);
  if (!current) throw new AdapterStateError(`No adapter ${sha256.slice(0, 12)} is registered.`, 404);
  if (!ADAPTER_STATE_TRANSITIONS[current.state].includes(next)) {
    throw new AdapterStateError(
      `An adapter ${current.state === "revoked" ? "that is revoked stays revoked" : `in state ${current.state} cannot become ${next}`}; allowed: ${ADAPTER_STATE_TRANSITIONS[current.state].join(", ") || "none"}.`,
      409,
    );
  }
  const trimmed = reason.trim();
  if (trimmed.length === 0) throw new AdapterStateError("Say why the state changes; the reason is kept with the adapter.", 400);
  const changed = cockpitDb().prepare(
    "UPDATE adapters SET state = ?, state_reason = ?, state_changed_at = ? WHERE sha256 = ? AND state = ?",
  ).run(next, trimmed, at, sha256, current.state);
  if (changed.changes !== 1) throw new AdapterStateError("The adapter's state changed while this request was deciding; read it again.", 409);
  return readAdapter(sha256)!;
}
