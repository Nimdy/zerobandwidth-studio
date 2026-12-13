import {parsePrismFaceStopCheckpoint,type PrismFaceStopCheckpoint} from "@/lib/receipts/prism-face-stop";
import {stableJsonSha256} from "@/lib/comfy/template-parity";
import "server-only";

import { cockpitDb, cockpitDbPath } from "@/lib/server/sqlite";
import { readExistingCockpitDb, type ReadOnlySqliteDatabase } from "@/lib/server/sqlite-read-only";
import { createRunRelationship } from "@/lib/receipts/run-relationship";
import {
  insertRunRelationshipWithinTransaction,
  type RunRelationshipWritableDatabase,
} from "@/lib/receipts/run-relationship-store";
import type { ComfyRef } from "@/lib/projects/types";
import type { LabRunRelation, LabRunSourceSnapshot } from "@/lib/lab/lab-run-contract";

/**
 * THE LAB'S CURATION STORE (`lab_runs`).
 *
 * What a Run WAS lives in its Generation Receipt and what it DID lives in its
 * ledger row; this table holds only what the artist adds on top (a star, tags,
 * a note), the knob a lineage edge is labelled with, and a copy of the bound
 * prompt so the gallery can be searched without opening every receipt. A
 * Reproduce comparison is measured when it is read
 * (lib/lab/lab-reproduction-server.ts), never cached by a read.
 *
 * The row is written in the SAME transaction that creates the Run and its
 * receipt (`insertLabRunInCurrentTransaction`, called from the admission's
 * `initialize` seam), so a Lab Run can never exist without its row or its row
 * without the Run. The lineage edge goes into the existing, content-addressed
 * `run_relationships` table in that transaction too: `variant-of` for "change
 * one thing", `retry-of` for Reproduce.
 *
 * Reads never create or migrate the database (AGENTS invariant 6).
 */

export interface LabRunRow {
  readonly runId: string;
  readonly mode: string;
  readonly packageId: string;
  readonly sourceSha256: string;
  readonly prompt: string;
  readonly seed: number;
  readonly parentRunId: string | null;
  readonly relation: LabRunRelation | null;
  readonly variedKnob: string | null;
  readonly starred: boolean;
  readonly tags: readonly string[];
  readonly note: string;
  readonly settledAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** In the Trash since (hidden from every listing, restorable); null when live. */
  readonly trashedAt: string | null;
  /** Deleted permanently at (its files and mutable rows are gone; this row is the tombstone); null otherwise. */
  readonly purgedAt: string | null;
}

/** A Reproduce measured against the Run it reproduces (computed on read, not stored). */
export interface LabReproduction {
  readonly of: string;
  readonly byteIdentical: boolean;
  /** Present when the two outputs decode to pixels of the same size. */
  readonly maxChannelDifference: number | null;
  readonly meanChannelDifference: number | null;
  /** Clips only: how many decoded frames were compared, and in how many any pixel moved. */
  readonly framesCompared?: number;
  readonly differingFrames?: number;
  /** Clips only: whether the decoded audio is identical (null when neither has audio). */
  readonly audioIdentical?: boolean | null;
  readonly note: string;
  readonly measuredAt: string;
}

/** A row joined to its ledger facts, which is what the gallery lists. */
export interface LabEarlyFaceObservationListing {
 readonly stop?:{decisionEventId:string;decisionSha256:string;request:PrismFaceStopCheckpoint["request"]}|null;
 readonly requested:true; readonly revision:number; readonly sealed:boolean; readonly error:string|null;
 readonly callbacks:readonly {callbackIndex:1|2;status:"waiting"|"running"|"sealed"|"appended"|"unknown"}[];
}
export interface LabRunListing extends LabRunRow {
  readonly status: string;
  readonly lastError: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly output: { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number; readonly mediaKind: string } | null;
  /** The ComfyUI memory policy the guardian read when this Run loaded (runtime evidence). */
  readonly memoryPolicy: Readonly<Record<string, unknown>> | null;
  readonly earlyFaceObservation?: LabEarlyFaceObservationListing;
}

export interface LabRunDbRow {
  run_id: string;
  mode: string;
  package_id: string;
  source_sha256: string;
  prompt: string;
  seed: number;
  parent_run_id: string | null;
  relation: LabRunRelation | null;
  varied_knob: string | null;
  starred: number;
  tags_json: string;
  note: string;
  settled_at: string | null;
  created_at: string;
  updated_at: string;
  /* Absent on a database the Trash migration has not reached yet (a read never migrates). */
  trashed_at?: string | null;
  purged_at?: string | null;
}

export interface LabRunListingDbRow extends LabRunDbRow {
  status: string;
  last_error: string | null;
  started_at: string | null;
  finished_at: string | null;
  result_json: string | null;
  source_version?: number;
}

function parseJson(text: string | null, fallback: unknown): unknown {
  if (text == null) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function rowToLabRun(row: LabRunDbRow): LabRunRow {
  const tags = parseJson(row.tags_json, []);
  return Object.freeze({
    runId: row.run_id,
    mode: row.mode,
    packageId: row.package_id,
    sourceSha256: row.source_sha256,
    prompt: row.prompt,
    seed: Number(row.seed),
    parentRunId: row.parent_run_id,
    relation: row.relation,
    variedKnob: row.varied_knob,
    starred: row.starred === 1,
    tags: Object.freeze(Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : []),
    note: row.note,
    settledAt: row.settled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    trashedAt: row.trashed_at ?? null,
    purgedAt: row.purged_at ?? null,
  });
}

export function labRunOutputOf(result: unknown): LabRunListing["output"] {
  const output = (result as { workflowPackageOutput?: Record<string, unknown> } | null)?.workflowPackageOutput;
  const ref = output?.ref as ComfyRef | undefined;
  if (
    !output || !ref || typeof ref.filename !== "string" || typeof ref.subfolder !== "string"
    || typeof output.sha256 !== "string" || typeof output.byteLength !== "number"
  ) return null;
  return {
    ref: { filename: ref.filename, subfolder: ref.subfolder, type: ref.type ?? "output" },
    sha256: output.sha256,
    byteLength: output.byteLength,
    mediaKind: typeof output.mediaKind === "string" ? output.mediaKind : "image",
  };
}

/** A listing row as the gallery reads it (exported for the take browser's search, which selects the same columns). */
export function labRunListingFromDbRow(row: LabRunListingDbRow): LabRunListing {
  return rowToListing(row);
}

function rowToListing(row: LabRunListingDbRow): LabRunListing {
  const result = parseJson(row.result_json, {});
  const policy = (result as { comfyMemoryPolicy?: unknown } | null)?.comfyMemoryPolicy;
  const observation = (result as {earlyFaceObservation?:unknown}|null)?.earlyFaceObservation as {revision?:unknown;sealed?:unknown;slots?:unknown}|undefined;
  const error = (result as {earlyFaceObservationError?:unknown}|null)?.earlyFaceObservationError;
  let stop:LabEarlyFaceObservationListing["stop"]=null;
  try{const raw=(result as {earlyFaceStop?:unknown}|null)?.earlyFaceStop;if(raw!==undefined){const c=parsePrismFaceStopCheckpoint(raw,row.run_id);stop={decisionEventId:c.eventId,decisionSha256:stableJsonSha256(c.decision),request:c.request};}}catch{/* A corrupt mutable cursor cannot claim a policy request. */}
  const earlyFaceObservation:LabEarlyFaceObservationListing|undefined = row.source_version===2 ? {
    stop,requested:true,revision:Number.isSafeInteger(observation?.revision)&&Number(observation?.revision)>=0?Number(observation?.revision):0,
    sealed:observation?.sealed===true,error:typeof error==="string"?error.slice(0,2000):null,
    callbacks:([1,2] as const).map(callbackIndex=>{const slot=Array.isArray(observation?.slots)?observation.slots[callbackIndex-1]:null;return {callbackIndex,status:slot?.callbackIndex===callbackIndex&&["waiting","running","sealed","appended"].includes(slot.state)?slot.state:"waiting"};}),
  }:undefined;
  return Object.freeze({
    ...rowToLabRun(row),
    ...(earlyFaceObservation ? {earlyFaceObservation} : {}),
    status: row.status,
    lastError: row.last_error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    /*
     * A PURGED take has no output, whatever its ledger row still says: its file is gone on purpose. Every
     * per-take reader (poster, playable, pixels, frames, prism, inputs fromRunId, send to shot, chain source,
     * reproduction) goes through here, so each refuses by itself instead of serving or re-deriving it.
     */
    output: row.purged_at ? null : labRunOutputOf(result),
    memoryPolicy: policy && typeof policy === "object" && !Array.isArray(policy)
      ? policy as Record<string, unknown>
      : null,
  });
}

/**
 * Write the curation row and the lineage edge inside the caller's open
 * transaction (the Run admission's `initialize` seam). Throws, rolling the
 * whole admission back, when the parent is not an existing Run.
 */
export function insertLabRunInCurrentTransaction(input: {
  readonly source: LabRunSourceSnapshot;
  readonly sourceSha256: string;
  readonly createdAt: string;
  /**
   * Curation tags the request carried (a script tagging its test renders "test" as it makes them). They land
   * here and ONLY here: never in the source snapshot, its SHA-256, the payload, the receipt or the graph
   * (tests/lab-delete-tags.test.mjs compares all four byte for byte with and without them).
   */
  readonly tags?: readonly string[];
}): void {
  const db = cockpitDb();
  const { source } = input;
  db.prepare(
    `INSERT INTO lab_runs (
       run_id, mode, package_id, source_sha256, prompt, seed,
       parent_run_id, relation, varied_knob, tags_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    source.runId,
    source.mode,
    source.packageId,
    input.sourceSha256,
    source.prompt,
    source.seed,
    source.parentRunId,
    source.relation,
    source.variedKnob,
    JSON.stringify(input.tags ?? []),
    input.createdAt,
    input.createdAt,
  );
  if (source.parentRunId && source.relation) {
    insertRunRelationshipWithinTransaction(
      db as unknown as RunRelationshipWritableDatabase,
      createRunRelationship({
        parentRunId: source.parentRunId,
        childRunId: source.runId,
        relation: source.relation,
      }),
    );
  }
}

/** The writable-connection read the worker's adapter uses (it runs where the schema exists). */
export function readLabRunForWorker(runId: string): LabRunRow | null {
  const row = cockpitDb().prepare("SELECT * FROM lab_runs WHERE run_id = ?").get(runId) as LabRunDbRow | undefined;
  return row ? rowToLabRun(row) : null;
}

/** Mark the Run's output as settled; idempotent. */
export function settleLabRun(runId: string, sourceSha256: string, at: string): "adopted" | "already-adopted" | "missing" | "diverged" {
  const row = readLabRunForWorker(runId);
  if (!row) return "missing";
  if (row.sourceSha256 !== sourceSha256) return "diverged";
  if (row.settledAt) return "already-adopted";
  cockpitDb().prepare("UPDATE lab_runs SET settled_at = ?, updated_at = ? WHERE run_id = ? AND settled_at IS NULL").run(at, at, runId);
  return "adopted";
}

export const LAB_LISTING_SELECT = `
  SELECT lab.*, run.status, run.last_error, run.started_at, run.finished_at, run.result_json, json_extract(run.payload_json, '$.resource.sourceSnapshot.version') AS source_version
    FROM lab_runs AS lab
    JOIN cockpit_jobs AS run ON run.id = lab.run_id`;
const LISTING_SELECT = LAB_LISTING_SELECT;

/**
 * THE RUNS A LAB CHAIN MADE AS ITS WINDOWS: every non-null `runId` in every
 * chain's `windows_json`. A window's `runId` is null until it is admitted
 * (lab-chain-contract.ts), and `x NOT IN (…a NULL…)` is never true, so the
 * `IS NOT NULL` is load-bearing: without it one pending window anywhere hides
 * every take (measured 2026-09-28: 0 rows where 49 were due). It replaces the
 * `instr(windows_json, '"runId":"<id>"')` scan of every chain for every row,
 * with the same answer (tests/lab-take-search.test.mjs).
 */
export const LAB_WINDOW_RUN_IDS_SQL = `SELECT json_extract(w.value, '$.runId') FROM lab_chains AS chain, json_each(chain.windows_json) AS w WHERE json_extract(w.value, '$.runId') IS NOT NULL`;

/**
 * THE WINDOWS A TAKE LIST HIDES (owner, 2026-12-09: an Upscale or Video → Video job "should be listed with all the
 * other files"): every window but each chain's FIRST. The first window's Run stands for its job in Runs, in its day,
 * under its tool, found by search, and opens with the job's card (`LabTakeRow.chainId`); the later windows are parts
 * of one clip and stay out of the list. A one-window job's first window IS its result.
 */
export const LAB_LATER_WINDOW_RUN_IDS_SQL = `${LAB_WINDOW_RUN_IDS_SQL} AND json_extract(w.value, '$.index') > 0`;

/** The chain a Run heads as its first window, for a take row (null for every other Run). */
export const LAB_HEADED_CHAIN_ID_SQL = `(SELECT chain.chain_id FROM lab_chains AS chain, json_each(chain.windows_json) AS w WHERE json_extract(w.value, '$.index') = 0 AND json_extract(w.value, '$.runId') = lab.run_id LIMIT 1)`;

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

/**
 * THE LIVE TAKES: neither in the Trash nor deleted. Every listing, picker,
 * count and facet ANDs this in (`lab` is the lab_runs alias). A read never
 * migrates, so on a database the Trash columns have not reached it is empty
 * (nothing can be trashed there yet): see `labTrashColumns`.
 */
export const LAB_LIVE_SQL = "(lab.trashed_at IS NULL AND lab.purged_at IS NULL)";
/** The Trash: deleted by the artist, not yet emptied. */
export const LAB_TRASHED_SQL = "(lab.trashed_at IS NOT NULL AND lab.purged_at IS NULL)";

const trashColumnsSeen = new Set<string>();
/** Whether this database has the Trash columns (checked once per file; a column never goes away). */
export function labTrashColumns(db: Pick<ReadOnlySqliteDatabase, "prepare">, key: string = cockpitDbPath()): boolean {
  if (trashColumnsSeen.has(key)) return true;
  const rows = db.prepare("SELECT name FROM pragma_table_info('lab_runs')").all() as { name: string }[];
  const has = rows.some((row) => row.name === "trashed_at") && rows.some((row) => row.name === "purged_at");
  if (has) trashColumnsSeen.add(key);
  return has;
}

export interface LabRunListQuery {
  readonly limit?: number;
  readonly mode?: string | null;
  readonly packageId?: string | null;
  readonly starred?: boolean;
  /** Matched against the bound prompt bytes, case-insensitively. */
  readonly q?: string | null;
  readonly status?: string | null;
  /**
   * Leave out the Runs a Lab chain made as its windows. Every Upscale and
   * Video → Video window is a Lab Run, and one film-length job is a hundred
   * of them, so a gallery or a picker that lists them buries every take the
   * artist made (2026-09-26).
   */
  readonly takesOnly?: boolean;
  /** Only Runs created strictly before this time: the next page after a listing's last row. */
  readonly before?: string | null;
}

export function listLabRuns(query: LabRunListQuery = {}): readonly LabRunListing[] {
  const limit = Math.max(1, Math.min(500, Math.floor(query.limit ?? 120)));
  const where: string[] = [];
  const values: unknown[] = [];
  if (query.mode) { where.push("lab.mode = ?"); values.push(query.mode); }
  if (query.packageId) { where.push("lab.package_id = ?"); values.push(query.packageId); }
  if (query.starred) where.push("lab.starred = 1");
  if (query.status) { where.push("run.status = ?"); values.push(query.status); }
  if (query.q && query.q.trim()) { where.push("instr(lower(lab.prompt), lower(?)) > 0"); values.push(query.q.trim()); }
  if (query.before) { where.push("lab.created_at < ?"); values.push(query.before); }
  if (query.takesOnly) where.push(`lab.run_id NOT IN (${LAB_LATER_WINDOW_RUN_IDS_SQL})`);
  try {
    const rows = readExistingCockpitDb((db) => {
      /* A take in the Trash, or deleted, is in no listing. */
      const clauses = labTrashColumns(db) ? [...where, LAB_LIVE_SQL] : where;
      /* run_id breaks a tie between two Runs admitted on one instant, so the order is total and a page is stable. */
      const sql = `${LISTING_SELECT}${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY lab.created_at DESC, lab.run_id DESC LIMIT ?`;
      return db.prepare(sql).all(...values, limit);
    }) ?? [];
    return Object.freeze((rows as LabRunListingDbRow[]).map(rowToListing));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

export function readLabRun(runId: string): LabRunListing | null {
  try {
    const row = readExistingCockpitDb((db) => db.prepare(`${LISTING_SELECT} WHERE lab.run_id = ?`).get(runId));
    return row ? rowToListing(row as LabRunListingDbRow) : null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** Children of a Run: its variants and its reproductions, oldest first (a child in the Trash, or deleted, is not listed). */
export function listLabRunChildren(runId: string): readonly LabRunListing[] {
  try {
    const rows = readExistingCockpitDb((db) =>
      db.prepare(`${LISTING_SELECT} WHERE lab.parent_run_id = ?${labTrashColumns(db) ? ` AND ${LAB_LIVE_SQL}` : ""} ORDER BY lab.created_at ASC LIMIT 200`).all(runId)) ?? [];
    return Object.freeze((rows as LabRunListingDbRow[]).map(rowToListing));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

/**
 * The closed intent a Lab Run was admitted with, read from its immutable
 * payload: what "Change one thing" starts from. Null for anything that is not
 * a Lab Run.
 */
export function readLabRunIntent(runId: string): Readonly<Record<string, unknown>> | null {
  try {
    const row = readExistingCockpitDb((db) => db.prepare(
      "SELECT json_extract(payload_json, '$.intent') AS intent FROM cockpit_jobs WHERE id = ? AND resource_type = 'lab-run'",
    ).get(runId)) as { intent?: string | null } | null | undefined;
    const intent = parseJson(row?.intent ?? null, null);
    return intent && typeof intent === "object" && !Array.isArray(intent) ? intent as Record<string, unknown> : null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

export const LAB_NOTE_MAX = 2_000;
export const LAB_TAG_MAX = 40;
export const LAB_TAGS_MAX = 12;

/**
 * A take's tags as the artist (PATCH) or a script (POST /api/lab/runs, beside the intent) gives them: up to
 * 12 words of up to 40 characters, trimmed, each once. Null when the value is not that.
 */
export function labCurationTags(value: unknown): readonly string[] | null {
  if (
    !Array.isArray(value) || value.length > LAB_TAGS_MAX
    || value.some((tag) => typeof tag !== "string" || tag.trim().length === 0 || tag.length > LAB_TAG_MAX)
  ) return null;
  return Object.freeze([...new Set((value as string[]).map((tag) => tag.trim()))]);
}
export const LAB_CURATION_TAGS_RULE = `tags must be up to ${LAB_TAGS_MAX} words of up to ${LAB_TAG_MAX} characters.`;

export interface LabCurationPatch {
  readonly starred?: boolean;
  readonly tags?: readonly string[];
  readonly note?: string;
}

/** Update only the artist's curation. Returns null when the Run is not a Lab Run. */
export function updateLabRunCuration(runId: string, patch: LabCurationPatch, now: () => Date = () => new Date()): LabRunRow | null {
  const current = readLabRunForWorker(runId);
  if (!current) return null;
  const starred = patch.starred ?? current.starred;
  const tags = patch.tags ?? current.tags;
  const note = patch.note ?? current.note;
  cockpitDb().prepare(
    "UPDATE lab_runs SET starred = ?, tags_json = ?, note = ?, updated_at = ? WHERE run_id = ?",
  ).run(starred ? 1 : 0, JSON.stringify(tags), note, now().toISOString(), runId);
  return readLabRunForWorker(runId);
}
