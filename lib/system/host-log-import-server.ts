import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { COMFY_UNIT } from "@/lib/system/services";
import {
  HostLogImportRefusal,
  JOURNAL_PROVENANCE,
  MEMWATCH_PROVENANCE,
  parseJournalLines,
  parseMemwatchLog,
} from "@/lib/system/host-log-import";

/**
 * IMPORT THE SPARK'S OWN MEMORY RECORDS INTO THE COCKPIT DATABASE (Visualize
 * v2, "before anything" 1 and 2). The routes under /api/system/host-logs call
 * these with text the owner sends (see docs/RIG_DGX_SPARK.md for the exact
 * calls); nothing here reads a file, runs journalctl or reaches the Spark by
 * itself.
 *
 * An import is idempotent twice over: the same text for the same source is
 * recognised by its sha256 and writes nothing, and a row already held (the
 * same sample time for the same source, the same journal stamp, kind and
 * words) is skipped, so a longer copy of a file, or an overlapping journal
 * dump, adds only what is new. Every import row says how many rows it wrote,
 * how many it found already held, and how many lines it dropped (journal:
 * not a kept kind) or refused (memwatch: not the sampler's shape, or a local
 * time a DST change made ambiguous).
 *
 * These rows are about the owner's machine. They never enter an export: only
 * this module, the schema and the reset script may name their tables
 * (tests/host-log-import.test.mjs).
 */

export const MEMWATCH_SOURCE_NAME = /^[a-z0-9][a-z0-9._-]{0,63}\.log$/;
export const HOST_LOG_MAX_BYTES = 64 * 1024 * 1024;

export interface HostLogImportSummary {
  readonly importId: string;
  readonly kind: "memwatch" | "journal";
  readonly sourceName: string;
  readonly contentSha256: string;
  /** True when this exact text was imported before: nothing was written now. */
  readonly alreadyImported: boolean;
  readonly importedAt: string;
  readonly timeBasis: string;
  readonly firstAt: string | null;
  readonly lastAt: string | null;
  readonly linesTotal: number;
  readonly rowsWritten: number;
  readonly rowsAlreadyHeld: number;
  readonly linesDropped: number;
  readonly linesRefused: number;
  readonly provenance: string;
  /** Memwatch: the first refused lines and why (line numbers only; the lines are numbers anyway). */
  readonly refusedLines?: readonly { readonly line: number; readonly reason: string }[];
  /** Journal: how many of each kept kind. */
  readonly kinds?: Readonly<Record<string, number>>;
}

interface ImportRow {
  import_id: string;
  kind: "memwatch" | "journal";
  source_name: string;
  content_sha256: string;
  imported_at: string;
  time_basis: string;
  first_at: string | null;
  last_at: string | null;
  lines_total: number;
  rows_written: number;
  rows_already_held: number;
  lines_dropped: number;
  lines_refused: number;
  provenance: string;
}

function summaryOf(row: ImportRow, alreadyImported: boolean): HostLogImportSummary {
  return {
    importId: row.import_id,
    kind: row.kind,
    sourceName: row.source_name,
    contentSha256: row.content_sha256,
    alreadyImported,
    importedAt: row.imported_at,
    timeBasis: row.time_basis,
    firstAt: row.first_at,
    lastAt: row.last_at,
    linesTotal: Number(row.lines_total),
    rowsWritten: Number(row.rows_written),
    rowsAlreadyHeld: Number(row.rows_already_held),
    linesDropped: Number(row.lines_dropped),
    linesRefused: Number(row.lines_refused),
    provenance: row.provenance,
  };
}

function existingImport(kind: "memwatch" | "journal", sourceName: string, sha256: string): ImportRow | null {
  return (cockpitDb().prepare(
    "SELECT * FROM host_log_imports WHERE kind = ? AND source_name = ? AND content_sha256 = ?",
  ).get(kind, sourceName, sha256) as ImportRow | undefined) ?? null;
}

function sha256Of(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function inTransaction<T>(work: () => T): T {
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = work();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Import one memwatch log. `modifiedMs` is its mtime (epoch ms); `timeZone` the Spark's IANA zone. */
export function importMemwatchLog(input: {
  readonly sourceName: string;
  readonly text: string;
  readonly modifiedMs: number;
  readonly timeZone: string;
  readonly now?: () => Date;
}): HostLogImportSummary {
  if (!MEMWATCH_SOURCE_NAME.test(input.sourceName)) throw new HostLogImportRefusal("The source must be the log's own file name, such as lab-memwatch.log.");
  const sha256 = sha256Of(input.text);
  const held = existingImport("memwatch", input.sourceName, sha256);
  if (held) return summaryOf(held, true);
  const parse = parseMemwatchLog(input.text, { modifiedMs: input.modifiedMs, timeZone: input.timeZone });
  const importId = randomUUID();
  const importedAt = (input.now?.() ?? new Date()).toISOString();
  return inTransaction(() => {
    const db = cockpitDb();
    const insert = db.prepare(
      `INSERT INTO host_memwatch_samples (source_name, t_ms, import_id, local_time, mem_available_mb, swap_free_mb, comfy_pid, comfy_rss_mb, comfy_swap_mb, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    );
    let written = 0;
    for (const sample of parse.samples) {
      written += Number(insert.run(input.sourceName, sample.tMs, importId, sample.localTime, sample.memAvailableMb, sample.swapFreeMb, sample.comfyPid, sample.comfyRssMb, sample.comfySwapMb, sample.note).changes);
    }
    const row: ImportRow = {
      import_id: importId,
      kind: "memwatch",
      source_name: input.sourceName,
      content_sha256: sha256,
      imported_at: importedAt,
      time_basis: parse.basis,
      first_at: new Date(parse.samples[0].tMs).toISOString(),
      last_at: new Date(parse.samples[parse.samples.length - 1].tMs).toISOString(),
      lines_total: parse.linesTotal,
      rows_written: written,
      rows_already_held: parse.samples.length - written,
      lines_dropped: 0,
      lines_refused: parse.refused.length,
      provenance: MEMWATCH_PROVENANCE,
    };
    db.prepare(
      `INSERT INTO host_log_imports (import_id, kind, source_name, content_sha256, imported_at, time_basis, first_at, last_at, lines_total, rows_written, rows_already_held, lines_dropped, lines_refused, provenance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(row.import_id, row.kind, row.source_name, row.content_sha256, row.imported_at, row.time_basis, row.first_at, row.last_at, row.lines_total, row.rows_written, row.rows_already_held, row.lines_dropped, row.lines_refused, row.provenance);
    return { ...summaryOf(row, false), refusedLines: parse.refused.slice(0, 20) };
  });
}

/** Import the kept lines of a `journalctl -o short-iso-precise` dump; every other line is dropped unread. */
export function importJournalLines(input: { readonly sourceName?: string; readonly text: string; readonly now?: () => Date }): HostLogImportSummary {
  const sourceName = input.sourceName ?? "journal";
  if (!MEMWATCH_SOURCE_NAME.test(`${sourceName}.log`)) throw new HostLogImportRefusal("The source name must be a short plain name.");
  const sha256 = sha256Of(input.text);
  const held = existingImport("journal", sourceName, sha256);
  if (held) return summaryOf(held, true);
  const parse = parseJournalLines(input.text, { unit: COMFY_UNIT });
  const importId = randomUUID();
  const importedAt = (input.now?.() ?? new Date()).toISOString();
  return inTransaction(() => {
    const db = cockpitDb();
    const insert = db.prepare(
      `INSERT INTO host_journal_events (t_us, kind, message_sha256, import_id, stamp, identifier, pid, unit, message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    );
    let written = 0;
    const kinds: Record<string, number> = {};
    for (const event of parse.events) {
      kinds[event.kind] = (kinds[event.kind] ?? 0) + 1;
      written += Number(insert.run(event.tUs, event.kind, sha256Of(event.message), importId, event.stamp, event.identifier, event.pid, event.unit, event.message).changes);
    }
    const times = parse.events.map((event) => event.tUs).sort((a, b) => a - b);
    const row: ImportRow = {
      import_id: importId,
      kind: "journal",
      source_name: sourceName,
      content_sha256: sha256,
      imported_at: importedAt,
      time_basis: "each line's own ISO stamp with its UTC offset (journalctl -o short-iso-precise)",
      first_at: times.length > 0 ? new Date(Math.floor(times[0] / 1000)).toISOString() : null,
      last_at: times.length > 0 ? new Date(Math.floor(times[times.length - 1] / 1000)).toISOString() : null,
      lines_total: parse.linesTotal,
      rows_written: written,
      rows_already_held: parse.events.length - written,
      lines_dropped: parse.dropped,
      lines_refused: 0,
      provenance: JOURNAL_PROVENANCE,
    };
    db.prepare(
      `INSERT INTO host_log_imports (import_id, kind, source_name, content_sha256, imported_at, time_basis, first_at, last_at, lines_total, rows_written, rows_already_held, lines_dropped, lines_refused, provenance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(row.import_id, row.kind, row.source_name, row.content_sha256, row.imported_at, row.time_basis, row.first_at, row.last_at, row.lines_total, row.rows_written, row.rows_already_held, row.lines_dropped, row.lines_refused, row.provenance);
    return { ...summaryOf(row, false), kinds };
  });
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

/** Every import of a kind, newest first (a read: the database is opened read-only). */
export function listHostLogImports(kind: "memwatch" | "journal"): HostLogImportSummary[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      "SELECT * FROM host_log_imports WHERE kind = ? ORDER BY imported_at DESC, import_id",
    ).all(kind)) as ImportRow[] | null;
    return (rows ?? []).map((row) => summaryOf(row, true));
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

export interface MemwatchSampleRow {
  readonly tMs: number;
  readonly at: string;
  readonly localTime: string;
  readonly memAvailableMb: number;
  readonly swapFreeMb: number;
  readonly comfyPid: number | null;
  readonly comfyRssMb: number | null;
  readonly comfySwapMb: number | null;
  readonly note: string | null;
}

/** One source's samples, oldest first (a read). */
export function readMemwatchSamples(sourceName: string): MemwatchSampleRow[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT t_ms, local_time, mem_available_mb, swap_free_mb, comfy_pid, comfy_rss_mb, comfy_swap_mb, note
         FROM host_memwatch_samples WHERE source_name = ? ORDER BY t_ms`,
    ).all(sourceName)) as Record<string, number | string | null>[] | null;
    return (rows ?? []).map((row) => ({
      tMs: Number(row.t_ms),
      at: new Date(Number(row.t_ms)).toISOString(),
      localTime: String(row.local_time),
      memAvailableMb: Number(row.mem_available_mb),
      swapFreeMb: Number(row.swap_free_mb),
      comfyPid: row.comfy_pid === null ? null : Number(row.comfy_pid),
      comfyRssMb: row.comfy_rss_mb === null ? null : Number(row.comfy_rss_mb),
      comfySwapMb: row.comfy_swap_mb === null ? null : Number(row.comfy_swap_mb),
      note: row.note === null ? null : String(row.note),
    }));
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

export interface JournalEventRow {
  readonly at: string;
  readonly stamp: string;
  readonly identifier: string;
  readonly kind: string;
  readonly pid: number | null;
  readonly unit: string | null;
  readonly message: string;
}

/** Every kept journal line, oldest first (a read). */
export function readJournalEvents(): JournalEventRow[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      "SELECT t_us, stamp, identifier, kind, pid, unit, message FROM host_journal_events ORDER BY t_us, kind",
    ).all()) as Record<string, number | string | null>[] | null;
    return (rows ?? []).map((row) => ({
      at: new Date(Math.floor(Number(row.t_us) / 1000)).toISOString(),
      stamp: String(row.stamp),
      identifier: String(row.identifier),
      kind: String(row.kind),
      pid: row.pid === null ? null : Number(row.pid),
      unit: row.unit === null ? null : String(row.unit),
      message: String(row.message),
    }));
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}
