import "server-only";

import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import type { ComfyRef } from "@/lib/projects/types";

/**
 * THE LAB TOOLS' DURABLE CURSOR (`lab_chains`): one row per Upscale or
 * Video → Video job.
 *
 * A clip longer than one pass is cut into windows, and each window is an
 * ordinary lab-run Run in the one GPU queue, with its own receipt and recipe.
 * This row is what strings them together: which window is next, which Run
 * holds it, what each produced, and the CPU steps around them (a silent track
 * derived for a clip with none, the join, the master and its proxy). It is
 * the cursor a restarted server resumes from; nothing here is a source record
 * (the source is copied in by its SHA-256 and never written).
 *
 * Every write is one read-modify-write under BEGIN IMMEDIATE, so two
 * processes (Next forks a dev server) cannot both advance the same window.
 * Reads never create or migrate the database.
 */

export type LabChainTool = "upscale" | "v2v";
export type LabChainStatus = "running" | "completed" | "failed" | "stopped";
/** Where a running chain is: what it does next when it is driven. */
export type LabChainStep = "prepare" | "windows" | "join" | "master" | "finish" | "done";

export type LabChainOrigin =
  | { readonly kind: "upload" }
  | { readonly kind: "lab-run"; readonly runId: string }
  | {
    readonly kind: "shot-clip";
    readonly projectId: string;
    readonly projectName: string;
    readonly shotId: string;
    readonly shotLabel: string;
    readonly clipRunId: string | null;
  }
  | { readonly kind: "export"; readonly projectId: string; readonly projectName: string };

export interface LabStoredFile {
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
}

export interface LabChainSource {
  readonly origin: LabChainOrigin;
  /** The source's own file, when it has one outside the Lab store: outputs are written beside it and it is re-hashed at the end. */
  readonly original: LabStoredFile | null;
  /** The Lab store's content-addressed copy every step reads. */
  readonly input: LabStoredFile & { readonly extension: string; readonly mediaKind: "image" | "video" };
  readonly width: number;
  readonly height: number;
  /** Video only: exact decoded frames and rate. */
  readonly frames: number | null;
  readonly fpsNumerator: number | null;
  readonly fpsDenominator: number | null;
  readonly audioCodec: string | null;
}

export interface LabChainWindow {
  readonly index: number;
  readonly startFrame: number;
  readonly frames: number;
  readonly status: "pending" | "rendering" | "completed" | "failed";
  readonly runId: string | null;
  /** The window's cut, in the Lab store, which its Run conditions on. */
  readonly inputSha256: string | null;
  readonly output: LabStoredFile | null;
  readonly error: string | null;
}

export interface LabChainRecord {
  readonly chainId: string;
  readonly tool: LabChainTool;
  readonly engine: string;
  readonly status: LabChainStatus;
  readonly step: LabChainStep;
  readonly stopRequested: boolean;
  readonly source: LabChainSource;
  /** Everything the chain was admitted with, frozen: the plan the artist saw. */
  readonly spec: Readonly<Record<string, unknown>>;
  readonly windows: readonly LabChainWindow[];
  /** What each finished step recorded: files by digest, argv, measured facts. */
  readonly result: object;
  readonly error: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface LabChainDbRow {
  chain_id: string;
  tool: LabChainTool;
  engine: string;
  status: LabChainStatus;
  step: LabChainStep;
  stop_requested: number;
  source_json: string;
  spec_json: string;
  windows_json: string;
  result_json: string;
  error: string | null;
  created_at: string;
  updated_at: string;
}

function rowToChain(row: LabChainDbRow): LabChainRecord {
  return Object.freeze({
    chainId: row.chain_id,
    tool: row.tool,
    engine: row.engine,
    status: row.status,
    step: row.step,
    stopRequested: row.stop_requested === 1,
    source: JSON.parse(row.source_json) as LabChainSource,
    spec: JSON.parse(row.spec_json) as Record<string, unknown>,
    windows: JSON.parse(row.windows_json) as LabChainWindow[],
    result: JSON.parse(row.result_json) as object,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

export function insertLabChain(record: Omit<LabChainRecord, "updatedAt" | "stopRequested" | "error" | "status"> & { readonly status?: LabChainStatus }): LabChainRecord {
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO lab_chains (chain_id, tool, engine, status, step, stop_requested, source_json, spec_json, windows_json, result_json, error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, NULL, ?, ?)`,
  ).run(
    record.chainId,
    record.tool,
    record.engine,
    record.status ?? "running",
    record.step,
    JSON.stringify(record.source),
    JSON.stringify(record.spec),
    JSON.stringify(record.windows),
    JSON.stringify(record.result),
    record.createdAt,
    record.createdAt,
  );
  return readLabChainForWorker(record.chainId)!;
}

/** The writable-connection read the orchestrator uses. */
export function readLabChainForWorker(chainId: string): LabChainRecord | null {
  const row = cockpitDb().prepare("SELECT * FROM lab_chains WHERE chain_id = ?").get(chainId) as LabChainDbRow | undefined;
  return row ? rowToChain(row) : null;
}

/** A pure read for routes: never opens the writable database. */
export function readLabChain(chainId: string): LabChainRecord | null {
  try {
    const row = readExistingCockpitDb((db) => db.prepare("SELECT * FROM lab_chains WHERE chain_id = ?").get(chainId));
    return row ? rowToChain(row as LabChainDbRow) : null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

export function listLabChains(query: { readonly tool?: LabChainTool | null; readonly limit?: number } = {}): readonly LabChainRecord[] {
  const limit = Math.max(1, Math.min(200, Math.floor(query.limit ?? 40)));
  try {
    const rows = readExistingCockpitDb((db) => query.tool
      ? db.prepare("SELECT * FROM lab_chains WHERE tool = ? ORDER BY created_at DESC LIMIT ?").all(query.tool, limit)
      : db.prepare("SELECT * FROM lab_chains ORDER BY created_at DESC LIMIT ?").all(limit)) ?? [];
    return Object.freeze((rows as LabChainDbRow[]).map(rowToChain));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

/**
 * Every running chain, oldest first, on the writable connection: what a
 * starting server resumes, what `/api/queue` lists (a chain between two
 * windows, or in its CPU join and master, holds no ledger row), and what the
 * planner's start rule counts.
 */
export function listRunningLabChains(): readonly LabChainRecord[] {
  try {
    const rows = cockpitDb().prepare("SELECT * FROM lab_chains WHERE status = 'running' ORDER BY created_at ASC").all() as LabChainDbRow[];
    return Object.freeze(rows.map(rowToChain));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

/** A running chain with GPU windows still ahead of it (its prepare or its windows step, on a model engine). */
export function labChainHasGpuWorkAhead(chain: Pick<LabChainRecord, "status" | "step" | "spec">): boolean {
  return chain.status === "running"
    && (chain.step === "prepare" || chain.step === "windows")
    && (chain.spec as { model?: unknown }).model != null;
}

/** The running chain a window Run belongs to, if any: what a settled or failed Run wakes. */
export function labChainIdForRun(runId: string): string | null {
  try {
    const row = cockpitDb().prepare(
      "SELECT chain_id FROM lab_chains WHERE status = 'running' AND instr(windows_json, ?) > 0 ORDER BY created_at DESC LIMIT 1",
    ).get(`"runId":"${runId}"`) as { chain_id?: string } | undefined;
    return row?.chain_id ?? null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

export type LabChainChange = {
  readonly status?: LabChainStatus;
  readonly step?: LabChainStep;
  readonly stopRequested?: boolean;
  readonly source?: LabChainSource;
  readonly windows?: readonly LabChainWindow[];
  readonly result?: object;
  readonly error?: string | null;
};

/**
 * Apply `change` to the current row under BEGIN IMMEDIATE. `change` sees the
 * row as it is now and returns what to write, or null to write nothing (a
 * stale or finished chain). Returns the row after, or null when it is gone.
 */
export function updateLabChain(
  chainId: string,
  change: (current: LabChainRecord) => LabChainChange | null,
  now: () => Date = () => new Date(),
): { readonly applied: boolean; readonly chain: LabChainRecord | null } {
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = readLabChainForWorker(chainId);
    if (!current) {
      db.exec("ROLLBACK");
      return { applied: false, chain: null };
    }
    const next = change(current);
    if (!next) {
      db.exec("ROLLBACK");
      return { applied: false, chain: current };
    }
    db.prepare(
      `UPDATE lab_chains SET status = ?, step = ?, stop_requested = ?, source_json = ?, windows_json = ?, result_json = ?, error = ?, updated_at = ?
       WHERE chain_id = ?`,
    ).run(
      next.status ?? current.status,
      next.step ?? current.step,
      (next.stopRequested ?? current.stopRequested) ? 1 : 0,
      JSON.stringify(next.source ?? current.source),
      JSON.stringify(next.windows ?? current.windows),
      JSON.stringify(next.result ?? current.result),
      next.error !== undefined ? next.error : current.error,
      now().toISOString(),
      chainId,
    );
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* already rolled back */ }
    throw error;
  }
  return { applied: true, chain: readLabChainForWorker(chainId) };
}
