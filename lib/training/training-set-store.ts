import "server-only";

import { randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  TRAINING_ROLES,
  lintTrainingCaption,
  type TrainingBrief,
  type TrainingItemLineage,
  type TrainingItemTags,
  type TrainingItemKind,
  type TrainingCharacterViewSource,
  type TrainingItemSource,
  type TrainingItemView,
  type TrainingManifestItem,
  type TrainingRole,
  type TrainingSetSnapshot,
  type TrainingSetSummary,
  type TrainingSetView,
} from "@/lib/training/training-contract";

/**
 * THE TRAINING SET RECORD (issue #181; `subject_training_sets`, `subject_training_set_items`).
 *
 * Written only by the Cockpit's own training routes (AGENTS.md: runtime data
 * is written through HTTP routes), which have already hash-bound each item to
 * a Lab take's bytes (lib/training/training-set-server.ts). This module is the
 * table and nothing else: it validates shapes, never reads a take.
 *
 * The DIGEST is the dataset hash: SHA-256 of the canonical JSON of the set's
 * snapshot (subject, trigger, every item in position order with its bytes'
 * SHA-256, caption and role). It is computed from the rows every time it is
 * read and never stored, so a stored digest can never disagree with the
 * items it names. A Training Run freezes the snapshot and its digest at
 * enqueue; a later edit to the set changes the set's digest, never the Run's.
 *
 * Reads never create or migrate the database (AGENTS invariant 6).
 */

export class TrainingSetError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "training-set-refused") {
    super(message);
    this.name = "TrainingSetError";
    this.status = status;
    this.code = code;
  }
}

interface SetRow {
  set_id: string;
  name: string;
  subject_kind: "character";
  subject_id: string;
  subject_name: string;
  trigger_word: string;
  brief_json?: string | null;
  created_at: string;
  updated_at: string;
}

interface ItemRow {
  item_id: string;
  set_id: string;
  position: number;
  kind: TrainingItemKind;
  source_json: string;
  bytes_sha256: string;
  byte_length: number;
  extension: string;
  caption: string;
  role: TrainingRole;
  dropped_reason: string | null;
  why?: string | null;
  tags_json?: string | null;
  lineage_json?: string | null;
  created_at: string;
  updated_at: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

function readRows<T>(read: (db: { prepare(sql: string): { get(...v: unknown[]): unknown; all(...v: unknown[]): unknown[] } }) => T, empty: T): T {
  try {
    return readExistingCockpitDb(read) ?? empty;
  } catch (error) {
    if (missingTable(error)) return empty;
    throw error;
  }
}

/** A row's source, typed by its kind (a character-view source has no Lab Run). */
function parseSource(text: string): TrainingItemSource & TrainingCharacterViewSource {
  const value = JSON.parse(text) as TrainingItemSource & TrainingCharacterViewSource;
  return Object.freeze({ ...value });
}

function parseObject<T>(text: string | null | undefined): T | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? Object.freeze(value as T) : null;
  } catch {
    return null;
  }
}

function itemView(row: ItemRow, trigger: string, castForm: string | null = null): TrainingItemView {
  return Object.freeze<TrainingItemView>({
    itemId: row.item_id,
    position: row.position,
    kind: row.kind,
    source: parseSource(row.source_json),
    bytesSha256: row.bytes_sha256,
    byteLength: row.byte_length,
    extension: row.extension,
    caption: row.caption,
    role: row.role,
    droppedReason: row.dropped_reason,
    lint: lintTrainingCaption(row.caption, trigger, { castForm }),
    why: row.why ?? null,
    tags: parseObject<TrainingItemTags>(row.tags_json) ?? Object.freeze({}),
    lineage: parseObject<TrainingItemLineage>(row.lineage_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function manifestItem(row: ItemRow): TrainingManifestItem {
  return Object.freeze<TrainingManifestItem>({
    position: row.position,
    kind: row.kind,
    bytesSha256: row.bytes_sha256,
    byteLength: row.byte_length,
    extension: row.extension,
    caption: row.caption,
    role: row.role,
    droppedReason: row.dropped_reason,
    source: parseSource(row.source_json),
  });
}

/** The set's canonical snapshot: what a Training Run freezes, and what the digest is taken over. */
export function snapshotOf(set: SetRow, items: readonly ItemRow[]): TrainingSetSnapshot {
  return Object.freeze({
    version: 1 as const,
    setId: set.set_id,
    subjectKind: set.subject_kind,
    subjectId: set.subject_id,
    subjectName: set.subject_name,
    trigger: set.trigger_word,
    items: Object.freeze([...items].sort((a, b) => a.position - b.position).map(manifestItem)),
  });
}

/** The dataset hash. */
export function trainingSetDigest(snapshot: TrainingSetSnapshot): string {
  return stableJsonSha256(snapshot);
}

function summaryOf(set: SetRow, items: readonly ItemRow[]): TrainingSetSummary {
  const counts: Record<TrainingRole, number> = { train: 0, "held-out": 0, dropped: 0 };
  for (const item of items) counts[item.role] += 1;
  return Object.freeze({
    setId: set.set_id,
    name: set.name,
    subjectKind: set.subject_kind,
    subjectId: set.subject_id,
    subjectName: set.subject_name,
    trigger: set.trigger_word,
    digest: trainingSetDigest(snapshotOf(set, items)),
    counts: Object.freeze(counts),
    createdAt: set.created_at,
    updatedAt: set.updated_at,
  });
}

/* ------------------------------------------------------------ reads */

export function listTrainingSets(limit = 100, subjectId: string | null = null): readonly TrainingSetSummary[] {
  const bounded = Math.max(1, Math.min(500, Math.floor(limit)));
  return readRows((db) => {
    const sets = (subjectId
      ? db.prepare("SELECT * FROM subject_training_sets WHERE subject_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT ?").all(subjectId, bounded)
      : db.prepare("SELECT * FROM subject_training_sets ORDER BY updated_at DESC, rowid DESC LIMIT ?").all(bounded)) as SetRow[];
    return Object.freeze(sets.map((set) => summaryOf(
      set,
      db.prepare("SELECT * FROM subject_training_set_items WHERE set_id = ? ORDER BY position").all(set.set_id) as ItemRow[],
    )));
  }, Object.freeze([]) as readonly TrainingSetSummary[]);
}

/**
 * One set with its items. `castForm` (the subject's "a woman") adds the lint's
 * castform-noun underline; the caller reads it from the character, since the
 * set does not hold it.
 */
export function readTrainingSet(setId: string, options: { readonly castForm?: string | null } = {}): TrainingSetView | null {
  if (typeof setId !== "string" || !UUID.test(setId)) return null;
  return readRows((db) => {
    const set = db.prepare("SELECT * FROM subject_training_sets WHERE set_id = ?").get(setId) as SetRow | undefined;
    if (!set) return null;
    const items = db.prepare("SELECT * FROM subject_training_set_items WHERE set_id = ? ORDER BY position").all(setId) as ItemRow[];
    return Object.freeze({
      ...summaryOf(set, items),
      items: Object.freeze(items.map((row) => itemView(row, set.trigger_word, options.castForm ?? null))),
      brief: parseObject<TrainingBrief>(set.brief_json),
    });
  }, null as TrainingSetView | null);
}

/** The set's snapshot and digest on the read-only connection: what a Start WOULD freeze (the dry compile), changing nothing. */
export function readTrainingSetSnapshot(setId: string): { readonly snapshot: TrainingSetSnapshot; readonly digest: string } | null {
  if (typeof setId !== "string" || !UUID.test(setId)) return null;
  return readRows((db) => {
    const set = db.prepare("SELECT * FROM subject_training_sets WHERE set_id = ?").get(setId) as SetRow | undefined;
    if (!set) return null;
    const items = db.prepare("SELECT * FROM subject_training_set_items WHERE set_id = ? ORDER BY position").all(setId) as ItemRow[];
    const snapshot = snapshotOf(set, items);
    return Object.freeze({ snapshot, digest: trainingSetDigest(snapshot) });
  }, null as { readonly snapshot: TrainingSetSnapshot; readonly digest: string } | null);
}

/** The set's snapshot and digest, read on the writable connection (a Training Run's enqueue freezes it in its own transaction). */
export function trainingSetSnapshotForWrite(setId: string): { readonly snapshot: TrainingSetSnapshot; readonly digest: string } | null {
  const db = cockpitDb();
  const set = db.prepare("SELECT * FROM subject_training_sets WHERE set_id = ?").get(setId) as SetRow | undefined;
  if (!set) return null;
  const items = db.prepare("SELECT * FROM subject_training_set_items WHERE set_id = ? ORDER BY position").all(setId) as ItemRow[];
  const snapshot = snapshotOf(set, items);
  return Object.freeze({ snapshot, digest: trainingSetDigest(snapshot) });
}

/* ------------------------------------------------------------ writes */

function transaction<T>(fn: () => T): T {
  const db = cockpitDb();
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

export interface NewTrainingSet {
  readonly name: string;
  readonly subjectId: string;
  readonly subjectName: string;
  /** Already validated by `trainingTriggerRefusal`; stored exactly as typed. */
  readonly trigger: string;
}

export function insertTrainingSet(input: NewTrainingSet, now: Date = new Date()): TrainingSetView {
  const setId = randomUUID();
  const at = now.toISOString();
  cockpitDb().prepare(
    `INSERT INTO subject_training_sets (set_id, name, subject_kind, subject_id, subject_name, trigger_word, created_at, updated_at)
     VALUES (?, ?, 'character', ?, ?, ?, ?, ?)`,
  ).run(setId, input.name, input.subjectId, input.subjectName, input.trigger, at, at);
  const view = readTrainingSet(setId);
  if (!view) throw new TrainingSetError("The set was not written.", 500, "training-set-write");
  return view;
}

export interface NewTrainingItem {
  readonly kind: TrainingItemKind;
  readonly source: TrainingItemSource | TrainingCharacterViewSource;
  readonly bytesSha256: string;
  readonly byteLength: number;
  readonly extension: string;
  readonly caption: string;
  readonly role: TrainingRole;
  readonly droppedReason: string | null;
  /** Derived once from the take's Lab lineage; never changed afterwards. */
  readonly lineage: TrainingItemLineage | null;
}

/** Append one item at the end of the set. The same bytes twice in one set is refused (409). */
export function insertTrainingItem(setId: string, input: NewTrainingItem, now: Date = new Date()): TrainingItemView {
  if (!TRAINING_ROLES.includes(input.role)) throw new TrainingSetError("A role is train, held-out or dropped.");
  const at = now.toISOString();
  const itemId = randomUUID();
  try {
    transaction(() => {
      const db = cockpitDb();
      const set = db.prepare("SELECT set_id FROM subject_training_sets WHERE set_id = ?").get(setId) as { set_id?: string } | undefined;
      if (!set) throw new TrainingSetError("No such training set.", 404, "training-set-missing");
      const dup = db.prepare("SELECT position FROM subject_training_set_items WHERE set_id = ? AND bytes_sha256 = ?").get(setId, input.bytesSha256) as { position?: number } | undefined;
      if (dup) {
        throw new TrainingSetError(`These exact bytes are already item ${dup.position} of this set.`, 409, "training-item-duplicate");
      }
      const next = (db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS next FROM subject_training_set_items WHERE set_id = ?").get(setId) as { next: number }).next;
      db.prepare(
        `INSERT INTO subject_training_set_items (
           item_id, set_id, position, kind, source_json, bytes_sha256, byte_length, extension,
           caption, role, dropped_reason, lineage_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        itemId, setId, next, input.kind, JSON.stringify(input.source), input.bytesSha256, input.byteLength,
        input.extension, input.caption, input.role, input.droppedReason, input.lineage ? JSON.stringify(input.lineage) : null, at, at,
      );
      db.prepare("UPDATE subject_training_sets SET updated_at = ? WHERE set_id = ?").run(at, setId);
    });
  } catch (error) {
    if (error instanceof TrainingSetError) throw error;
    if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) {
      throw new TrainingSetError("These exact bytes are already in this set.", 409, "training-item-duplicate");
    }
    throw error;
  }
  const view = readTrainingSet(setId)?.items.find((item) => item.itemId === itemId);
  if (!view) throw new TrainingSetError("The item was not written.", 500, "training-set-write");
  return view;
}

export interface TrainingItemPatch {
  readonly caption: string;
  readonly role: TrainingRole;
  readonly droppedReason: string | null;
  /** The artist's why and coverage tags (validated), replaced whole; neither is in the digest. */
  readonly why: string | null;
  readonly tags: TrainingItemTags;
}

/** Replace one item's caption, role, reason, why and tags (already validated together). Its bytes and lineage never change. */
export function updateTrainingItem(setId: string, itemId: string, patch: TrainingItemPatch, now: Date = new Date()): TrainingItemView {
  const at = now.toISOString();
  transaction(() => {
    const db = cockpitDb();
    const changed = db.prepare(
      `UPDATE subject_training_set_items SET caption = ?, role = ?, dropped_reason = ?, why = ?, tags_json = ?, updated_at = ?
       WHERE set_id = ? AND item_id = ?`,
    ).run(patch.caption, patch.role, patch.droppedReason, patch.why, Object.keys(patch.tags).length ? JSON.stringify(patch.tags) : null, at, setId, itemId);
    if (changed.changes !== 1) throw new TrainingSetError("No such item in this set.", 404, "training-item-missing");
    db.prepare("UPDATE subject_training_sets SET updated_at = ? WHERE set_id = ?").run(at, setId);
  });
  const view = readTrainingSet(setId)?.items.find((item) => item.itemId === itemId);
  if (!view) throw new TrainingSetError("The item was not written.", 500, "training-set-write");
  return view;
}

/** One item's stored row, read on the writable connection (for a patch that validates against the set's trigger). */
export function trainingItemForWrite(setId: string, itemId: string): { readonly trigger: string; readonly item: TrainingItemView } | null {
  const db = cockpitDb();
  const set = db.prepare("SELECT * FROM subject_training_sets WHERE set_id = ?").get(setId) as SetRow | undefined;
  if (!set) return null;
  const row = db.prepare("SELECT * FROM subject_training_set_items WHERE set_id = ? AND item_id = ?").get(setId, itemId) as ItemRow | undefined;
  return row ? { trigger: set.trigger_word, item: itemView(row, set.trigger_word) } : null;
}

/** Replace a set's Brief whole (already validated). The dataset digest does not move: the brief is not in the snapshot. */
export function updateTrainingSetBrief(setId: string, brief: TrainingBrief, now: Date = new Date()): TrainingSetView {
  const at = now.toISOString();
  const changed = cockpitDb().prepare("UPDATE subject_training_sets SET brief_json = ?, updated_at = ? WHERE set_id = ?").run(JSON.stringify(brief), at, setId);
  if (changed.changes !== 1) throw new TrainingSetError("No such training set.", 404, "training-set-missing");
  const view = readTrainingSet(setId);
  if (!view) throw new TrainingSetError("The set was not written.", 500, "training-set-write");
  return view;
}

export interface TrainingSetRetrigger {
  readonly trigger: string;
  readonly name: string;
  /** The caption each item will carry, from its current one (the trigger swapped as a word). */
  readonly caption: (current: string) => string;
  /** The brief with its judging words swapped the same way, or null to keep none. */
  readonly brief: TrainingBrief | null;
}

/** Swap the set's trigger in place: its name, every caption and its brief, in one transaction. The caller has refused a set any run trained on. */
export function retriggerTrainingSetInPlace(setId: string, change: TrainingSetRetrigger, now: Date = new Date()): TrainingSetView {
  const at = now.toISOString();
  transaction(() => {
    const db = cockpitDb();
    const updated = db.prepare("UPDATE subject_training_sets SET trigger_word = ?, name = ?, brief_json = ?, updated_at = ? WHERE set_id = ?")
      .run(change.trigger, change.name, change.brief ? JSON.stringify(change.brief) : null, at, setId);
    if (updated.changes !== 1) throw new TrainingSetError("No such training set.", 404, "training-set-missing");
    const rows = db.prepare("SELECT item_id, caption FROM subject_training_set_items WHERE set_id = ?").all(setId) as { item_id: string; caption: string }[];
    const write = db.prepare("UPDATE subject_training_set_items SET caption = ?, updated_at = ? WHERE set_id = ? AND item_id = ?");
    for (const row of rows) {
      const next = change.caption(row.caption);
      if (next !== row.caption) write.run(next, at, setId, row.item_id);
    }
  });
  const view = readTrainingSet(setId);
  if (!view) throw new TrainingSetError("The set was not written.", 500, "training-set-write");
  return view;
}

/**
 * A new set for the same subject with the same items (bytes, kinds, sources, positions, roles, reasons, whys, tags and
 * lineage) and the trigger swapped in its name, captions and brief, in one transaction. The source set is untouched.
 */
export function copyTrainingSetWithTrigger(setId: string, change: TrainingSetRetrigger, now: Date = new Date()): TrainingSetView {
  const at = now.toISOString();
  const copyId = randomUUID();
  transaction(() => {
    const db = cockpitDb();
    const source = db.prepare("SELECT * FROM subject_training_sets WHERE set_id = ?").get(setId) as SetRow | undefined;
    if (!source) throw new TrainingSetError("No such training set.", 404, "training-set-missing");
    db.prepare(
      `INSERT INTO subject_training_sets (set_id, name, subject_kind, subject_id, subject_name, trigger_word, brief_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(copyId, change.name, source.subject_kind, source.subject_id, source.subject_name, change.trigger, change.brief ? JSON.stringify(change.brief) : null, at, at);
    const rows = db.prepare("SELECT * FROM subject_training_set_items WHERE set_id = ? ORDER BY position").all(setId) as ItemRow[];
    const insert = db.prepare(
      `INSERT INTO subject_training_set_items (
         item_id, set_id, position, kind, source_json, bytes_sha256, byte_length, extension,
         caption, role, dropped_reason, why, tags_json, lineage_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      insert.run(randomUUID(), copyId, row.position, row.kind, row.source_json, row.bytes_sha256, row.byte_length, row.extension,
        change.caption(row.caption), row.role, row.dropped_reason, row.why ?? null, row.tags_json ?? null, row.lineage_json ?? null, at, at);
    }
  });
  const view = readTrainingSet(copyId);
  if (!view) throw new TrainingSetError("The copy was not written.", 500, "training-set-write");
  return view;
}

export function trainingSetForWrite(setId: string): { readonly setId: string; readonly trigger: string; readonly subjectName: string; readonly subjectId: string } | null {
  const set = cockpitDb().prepare("SELECT * FROM subject_training_sets WHERE set_id = ?").get(setId) as SetRow | undefined;
  return set ? { setId: set.set_id, trigger: set.trigger_word, subjectName: set.subject_name, subjectId: set.subject_id } : null;
}
