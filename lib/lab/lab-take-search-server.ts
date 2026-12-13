import "server-only";
import { gzipSync } from "node:zlib";

import { readExistingCockpitDb, type ReadOnlySqliteDatabase } from "@/lib/server/sqlite-read-only";
import {
  LAB_LISTING_SELECT,
  LAB_LIVE_SQL,
  LAB_TRASHED_SQL,
  LAB_WINDOW_RUN_IDS_SQL,
  LAB_LATER_WINDOW_RUN_IDS_SQL,
  LAB_HEADED_CHAIN_ID_SQL,
  labRunListingFromDbRow,
  labTrashColumns,
  labRunOutputOf,
  type LabRunListing,
  type LabRunListingDbRow,
} from "@/lib/lab/lab-store";
import type { ComfyRef } from "@/lib/projects/types";
import {
  LAB_TAKE_ACTIVE_STATUSES,
  LAB_TAKE_SINCE_EVERYTHING,
  LAB_TAKE_STATUSES,
  expandStatuses,
  labTakeCanonical,
  labTakeFacetGroup,
  labTakeFirstHit,
  labTakeScope,
  labTakeSort,
  labTakeTermIsFacetable,
  labTakeTermMatches,
  labTakeTrash,
  parseLabTakeQuery,
  type LabTakeDiagnostic,
  type LabTakeFacetKey,
  type LabTakeFacetRow,
  type LabTakeParsed,
  type LabTakeScope,
  type LabTakeSort,
  type LabTakeTerm,
  type LabTakeTrash,
} from "@/lib/lab/lab-take-query";
import { labValidTimeZone, labZonedDay } from "@/lib/lab/lab-take-time";
import { decodeLabTakeCursor, encodeLabTakeCursor, labTakeQueryHash } from "@/lib/lab/lab-take-cursor";
import { LAB_TAKE_LANE_ORDER, labTakeLane, type LabTakeLaneId } from "@/lib/lab/lab-take-lanes";
import { LAB_MODE_IDS } from "@/lib/lab/lab-modes";

/**
 * THE RUNS BROWSER'S SEARCH (`GET /api/lab/runs`, `GET /api/lab/runs/facets`).
 *
 * Every read is a GET through `readExistingCockpitDb`, so it never creates or
 * migrates the database, and every value in a query is a bound parameter: the
 * compiled SQL text depends only on the SHAPE of the query, never on what was
 * typed (tests/lab-take-search.test.mjs feeds it a thousand hostile strings).
 *
 *  - `q` is the take query language (lib/lab/lab-take-query.ts), ANDed with the
 *    legacy parameters (`mode`, `package`, `starred`, `status`, `takes`,
 *    `before`), which keep their exact behaviour.
 *  - `lock` is a second query in the same grammar, parsed on its own and ANDed
 *    HERE. The grammar has no parentheses and a lock is never spliced into the
 *    text, so nothing typed can loosen it: `q=-is:succeeded&lock=is:succeeded`
 *    matches nothing.
 *  - Pages are a keyset cursor over (created_at, run_id), stable under equal
 *    timestamps in both orders, which names its query (a cursor from another
 *    search, section or order is refused as `cursor-mismatch`).
 *  - `since` returns the rows newer than the head row under the same query
 *    (`since=0`: every match, the poll of a search that held nothing when its
 *    facets were read and so has no head), and `ids` the current state of up
 *    to 120 rows whatever the filters (the in-flight refresh that replaces
 *    reloading the whole first page).
 *  - A bare whole number is also a seed (`424242` finds seed 424242 as well as
 *    the words), and a search that finds nothing says which of its terms
 *    emptied it and what would find takes (`zero` in the facets).
 *  - `fields=tile` is the slim row the grid draws; the full prompt, the note,
 *    the intent and the lineage stay in `GET /api/lab/runs/[id]`.
 *  - THE TRASH is a second axis beside the scope, compiled once: a search reads
 *    the live takes unless it says `is:trashed` (the Trash) and a lock's
 *    choice wins over q's, as its scope does; a deleted (purged) take is in no
 *    listing, count, facet or `since` at all. `ids` alone reads a row whatever
 *    its state, and says it (`trashedAt`, `purgedAt`).
 *
 * The facets are one SQL pass over the rows the non-facetable terms leave,
 * counted in JavaScript DISJUNCTIVELY: each facet applies every term except
 * those of its own group, so choosing i2v still shows how many t2v takes there
 * are under the rest of the search.
 */

export const LAB_TAKE_PAGE_DEFAULT = 120;
export const LAB_TAKE_PAGE_MAX = 500;
export const LAB_TAKE_SINCE_MAX = 200;
export const LAB_TAKE_IDS_MAX = 120;
const PROMPT_PREVIEW_CHARS = 280;
const LAST_ERROR_CHARS = 300;
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type LabTakeErrorCode = "query-invalid" | "cursor-invalid" | "cursor-mismatch" | "tz-invalid" | "range-invalid";

export class LabTakeQueryError extends Error {
  readonly status = 400;
  readonly code: LabTakeErrorCode;
  readonly at: { readonly start: number; readonly end: number; readonly in: "q" | "lock" } | null;
  readonly suggestion: string | null;
  constructor(
    code: LabTakeErrorCode,
    message: string,
    at: { readonly start: number; readonly end: number; readonly in: "q" | "lock" } | null = null,
    suggestion: string | null = null,
  ) {
    super(message);
    this.name = "LabTakeQueryError";
    this.code = code;
    this.at = at;
    this.suggestion = suggestion;
  }

  body(): Record<string, unknown> {
    return { error: this.message, code: this.code, ...(this.at ? { at: this.at } : {}), ...(this.suggestion ? { suggestion: this.suggestion } : {}) };
  }
}

export interface LabTakeLegacyFilters {
  readonly mode: string | null;
  readonly packageId: string | null;
  readonly starred: boolean;
  readonly status: string | null;
  readonly takesOnly: boolean;
  readonly before: string | null;
}

export interface LabTakeSearchInput {
  readonly q: string | null;
  readonly lock: string | null;
  readonly tz: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly cursor: string | null;
  readonly since: string | null;
  readonly ids: string | null;
  readonly tile: boolean;
  readonly count: boolean;
  readonly limit: number | null;
  readonly legacy: LabTakeLegacyFilters;
}

export function labTakeSearchInputFromParams(params: URLSearchParams): LabTakeSearchInput {
  const text = (name: string) => {
    const value = params.get(name);
    return value === null || value === "" ? null : value;
  };
  const limit = params.get("limit");
  return {
    q: text("q"),
    lock: text("lock"),
    tz: text("tz"),
    from: text("from"),
    to: text("to"),
    cursor: text("cursor"),
    since: text("since"),
    ids: text("ids"),
    tile: params.get("fields") === "tile",
    count: params.get("count") === "1",
    limit: limit === null ? null : Number(limit),
    legacy: {
      mode: text("mode"),
      packageId: text("package"),
      starred: params.get("starred") === "1",
      status: text("status"),
      takesOnly: params.get("takes") === "1",
      before: text("before"),
    },
  };
}

/** The slim row the grid, the pickers and the strips draw. */
export interface LabTakeRow {
  readonly runId: string;
  readonly mode: string;
  readonly packageId: string;
  readonly seed: number;
  readonly status: string;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly settledAt: string | null;
  readonly starred: boolean;
  readonly tags: readonly string[];
  readonly hasNote: boolean;
  /** ≤280 characters, cut on a code point, centred on the first match when the search has words. */
  readonly promptPreview: string;
  readonly promptCut: { readonly start: boolean; readonly end: boolean };
  readonly promptBytes: number;
  readonly parentRunId: string | null;
  readonly relation: string | null;
  readonly variedKnob: string | null;
  readonly output: { readonly ref: ComfyRef; readonly sha256: string; readonly mediaKind: string } | null;
  /** ≤300 characters. */
  readonly lastError: string | null;
  readonly children: number;
  readonly verdicts: number;
  /** In the Trash since; null when live. */
  readonly trashedAt: string | null;
  /** Deleted permanently at (only an `ids` read returns such a row, so a page can drop it); null otherwise. */
  readonly purgedAt: string | null;
  /** The Upscale or Video → Video job this Run is the first window of: the take stands for that job and opens its card. Null otherwise. */
  readonly chainId: string | null;
}

export interface LabTakeQueryEcho {
  readonly canonical: string;
  readonly lock: string;
  readonly scope: LabTakeScope;
  readonly sort: LabTakeSort;
  /** Which shelf: the live takes or the Trash. */
  readonly trash: LabTakeTrash;
  /** Warnings only: an error is a 400. */
  readonly diagnostics: readonly LabTakeDiagnostic[];
}

export interface LabTakeSearchResponse {
  readonly runs: readonly (LabTakeRow | LabRunListing)[];
  readonly nextCursor: string | null;
  /** The newest row's cursor under this query with no section: what `since` is asked with. */
  readonly head: string | null;
  readonly total?: number;
  readonly more?: boolean;
  readonly query: LabTakeQueryEcho;
}

// ── compiling ───────────────────────────────────────────────────────────────

interface Resolved {
  /** lineage:/same: prefixes resolved to one Run each, keyed by the typed prefix. */
  readonly lineage: ReadonlyMap<string, string>;
  readonly same: ReadonlyMap<string, { readonly mode: string; readonly packageId: string; readonly prompt: string; readonly inputs: string }>;
  /** The database has the Trash columns (a read never migrates; without them nothing is trashed). */
  readonly trashColumns?: boolean;
}

export interface LabTakeCompiled {
  readonly sql: string;
  readonly params: readonly unknown[];
}

const prefixRange = (prefix: string): [string, string] => [prefix, `${prefix}~`];
const HEX_WORD = /^[0-9a-f][0-9a-f-]{5,35}$/;
/** A bare whole number is also read as a seed: "424242" is what the owner types for seed 424242 (review, 2026-09-28). */
export const LAB_TAKE_SEED_WORD = /^\d{1,10}$/;

/** One term as SQL. Every value is a parameter; the text depends on the term's shape alone. */
function termSql(term: LabTakeTerm, resolved: Resolved): LabTakeCompiled | null {
  const params: unknown[] = [];
  const any = (pieces: string[]) => (pieces.length === 1 ? pieces[0] : `(${pieces.join(" OR ")})`);
  let sql: string | null = null;
  switch (term.key) {
    case "word":
    case "phrase": {
      const text = term.values[0];
      const pieces = ["instr(lower(lab.prompt), ?) > 0", "instr(lower(lab.note), ?) > 0", "instr(lower(lab.tags_json), ?) > 0"];
      params.push(text, text, text);
      if (term.key === "word" && HEX_WORD.test(text)) {
        pieces.push("(lab.run_id >= ? AND lab.run_id < ?)");
        params.push(...prefixRange(text));
      }
      if (term.key === "word" && LAB_TAKE_SEED_WORD.test(text)) {
        pieces.push("lab.seed = ?");
        params.push(Number(text));
      }
      sql = `(${pieces.join(" OR ")})`;
      break;
    }
    case "mode":
      sql = `lab.mode IN (${term.values.map(() => "?").join(", ")})`;
      params.push(...term.values);
      break;
    case "pkg":
      sql = any(term.values.map((value) => {
        if (value.startsWith("=")) {
          params.push(value.slice(1));
          return "lab.package_id = ?";
        }
        params.push(value);
        return "instr(lab.package_id, ?) > 0";
      }));
      break;
    case "status": {
      const statuses = expandStatuses(term.values);
      sql = `run.status IN (${statuses.map(() => "?").join(", ")})`;
      params.push(...statuses);
      break;
    }
    case "is": {
      const pieces: string[] = [];
      for (const value of term.values) {
        switch (value) {
          case "starred": pieces.push("lab.starred = 1"); break;
          case "succeeded":
          case "failed": pieces.push("run.status = ?"); params.push(value); break;
          case "active": pieces.push(`run.status IN (${LAB_TAKE_ACTIVE_STATUSES.map(() => "?").join(", ")})`); params.push(...LAB_TAKE_ACTIVE_STATUSES); break;
          case "reproduction": pieces.push("COALESCE(lab.relation, '') = ?"); params.push("retry-of"); break;
          case "variant": pieces.push("COALESCE(lab.relation, '') = ?"); params.push("variant-of"); break;
          case "original": pieces.push("lab.parent_run_id IS NULL"); break;
          case "video":
          case "image": pieces.push("COALESCE(json_extract(run.result_json, '$.workflowPackageOutput.mediaKind'), '') = ?"); params.push(value); break;
          default: break; /* take / window / any are the scope, compiled once for the whole query. */
        }
      }
      sql = pieces.length ? any(pieces) : null;
      break;
    }
    case "has":
      sql = any(term.values.map((value) => {
        switch (value) {
          case "note": return "lab.note <> ''";
          case "tags": return "lab.tags_json <> '[]'";
          case "verdict": return "(EXISTS (SELECT 1 FROM lab_verdicts AS v WHERE v.run_a = lab.run_id) OR EXISTS (SELECT 1 FROM lab_verdicts AS v WHERE v.run_b = lab.run_id))";
          /* A child in the Trash, or deleted, is not a child the browser shows. */
          default: return `EXISTS (SELECT 1 FROM lab_runs AS child WHERE child.parent_run_id = lab.run_id${resolved.trashColumns ? ` AND ${CHILD_LIVE_SQL}` : ""})`;
        }
      }));
      break;
    case "tag":
      sql = any(term.values.map((value) => {
        params.push(value);
        return "EXISTS (SELECT 1 FROM json_each(lab.tags_json) AS t WHERE lower(t.value) = ?)";
      }));
      break;
    case "seed": {
      const exact = term.values.filter((value) => !value.includes(".."));
      const pieces: string[] = [];
      if (exact.length) {
        pieces.push(`lab.seed IN (${exact.map(() => "?").join(", ")})`);
        params.push(...exact.map(Number));
      }
      for (const value of term.values.filter((entry) => entry.includes(".."))) {
        const [low, high] = value.split("..").map(Number);
        pieces.push("lab.seed BETWEEN ? AND ?");
        params.push(low, high);
      }
      sql = any(pieces);
      break;
    }
    case "id":
      sql = any(term.values.map((value) => {
        params.push(...prefixRange(value));
        return "(lab.run_id >= ? AND lab.run_id < ?)";
      }));
      break;
    case "of":
      sql = any(term.values.map((value) => {
        params.push(...prefixRange(value));
        return "(COALESCE(lab.parent_run_id, '') >= ? AND COALESCE(lab.parent_run_id, '') < ?)";
      }));
      break;
    case "lineage": {
      const runId = resolved.lineage.get(term.values[0])!;
      params.push(runId, runId);
      sql = `lab.run_id IN (WITH RECURSIVE up(id) AS (SELECT ? UNION SELECT p.parent_run_id FROM lab_runs AS p JOIN up ON p.run_id = up.id WHERE p.parent_run_id IS NOT NULL), down(id) AS (SELECT ? UNION SELECT k.run_id FROM lab_runs AS k JOIN down ON k.parent_run_id = down.id) SELECT id FROM up UNION SELECT id FROM down)`;
      break;
    }
    case "same": {
      const run = resolved.same.get(term.values[0])!;
      params.push(run.mode, run.packageId, run.prompt, run.inputs);
      sql = "(lab.mode = ? AND lab.package_id = ? AND lab.prompt = ? AND COALESCE(json_extract(run.payload_json, '$.intent.inputs'), '[]') = ?)";
      break;
    }
    case "input":
      sql = any(term.values.map((value) => {
        params.push(value.length, value);
        return "EXISTS (SELECT 1 FROM json_each(run.payload_json, '$.intent.inputs') AS i WHERE substr(i.value, 1, ?) = ?)";
      }));
      break;
    case "ladder":
      sql = any(term.values.map((value) => {
        params.push(...prefixRange(value));
        return "EXISTS (SELECT 1 FROM lab_ladder_cells AS cell WHERE cell.run_id = lab.run_id AND cell.ladder_id >= ? AND cell.ladder_id < ?)";
      }));
      break;
    case "on":
    case "after":
    case "before":
      sql = any((term.ranges ?? []).map((range) => {
        const bounds: string[] = [];
        if (range.from) { bounds.push("lab.created_at >= ?"); params.push(range.from); }
        if (range.to) { bounds.push("lab.created_at < ?"); params.push(range.to); }
        return bounds.length === 1 ? bounds[0] : `(${bounds.join(" AND ")})`;
      }));
      break;
    case "sort":
      sql = null;
      break;
  }
  if (!sql) return null;
  return { sql: term.negated ? `NOT ${sql}` : sql, params };
}

const CHILD_LIVE_SQL = LAB_LIVE_SQL.replace(/lab\./g, "child.");

/** The Trash axis as SQL: the live takes, or the Trash; a purged take is never in either. */
function trashSql(trash: LabTakeTrash, columns: boolean): string | null {
  if (!columns) return trash === "trashed" ? "0" : null;
  return trash === "trashed" ? LAB_TRASHED_SQL : LAB_LIVE_SQL;
}

function scopeSql(scope: LabTakeScope): string | null {
  /* A job's first window stands for it among the takes; its later windows are parts of one clip (`LAB_LATER_WINDOW_RUN_IDS_SQL`). */
  if (scope === "take") return `lab.run_id NOT IN (${LAB_LATER_WINDOW_RUN_IDS_SQL})`;
  if (scope === "window") return `lab.run_id IN (${LAB_WINDOW_RUN_IDS_SQL})`;
  return null;
}

function legacySql(legacy: LabTakeLegacyFilters): LabTakeCompiled[] {
  const out: LabTakeCompiled[] = [];
  if (legacy.mode) out.push({ sql: "lab.mode = ?", params: [legacy.mode] });
  if (legacy.packageId) out.push({ sql: "lab.package_id = ?", params: [legacy.packageId] });
  if (legacy.starred) out.push({ sql: "lab.starred = 1", params: [] });
  if (legacy.status) out.push({ sql: "run.status = ?", params: [legacy.status] });
  if (legacy.before) out.push({ sql: "lab.created_at < ?", params: [legacy.before] });
  return out;
}

/** AND together what a compiled query is made of. */
function joinWhere(parts: readonly (LabTakeCompiled | null)[]): LabTakeCompiled {
  const kept = parts.filter((part): part is LabTakeCompiled => part !== null);
  return { sql: kept.length ? ` WHERE ${kept.map((part) => part.sql).join(" AND ")}` : "", params: kept.flatMap((part) => part.params) };
}

/** Exported for the parameters-only test: the WHERE clause of a parsed query, as text and parameters. */
export function compileLabTakeWhere(terms: readonly LabTakeTerm[], scope: LabTakeScope, resolved: Resolved = { lineage: new Map(), same: new Map() }, trash: LabTakeTrash = "live"): LabTakeCompiled {
  const shelf = trashSql(trash, resolved.trashColumns ?? true);
  return joinWhere([...terms.map((term) => termSql(term, resolved)), scopeSql(scope) ? { sql: scopeSql(scope)!, params: [] } : null, shelf ? { sql: shelf, params: [] } : null]);
}

// ── planning a request ──────────────────────────────────────────────────────

interface Plan {
  readonly tz: string;
  readonly qParsed: LabTakeParsed;
  readonly lockParsed: LabTakeParsed;
  readonly scope: LabTakeScope;
  readonly sort: LabTakeSort;
  /** The shelf: the lock's choice, else q's, else the live takes. */
  readonly trash: LabTakeTrash;
  readonly from: string | null;
  readonly to: string | null;
  readonly resolved: Resolved;
  /** Every term that constrains rows: the lock's and q's. */
  readonly terms: readonly LabTakeTerm[];
  readonly hash: string;
  /** The hash of the same query with no section: what `head` and `since` carry. */
  readonly headHash: string;
}

function firstError(parsed: LabTakeParsed, where: "q" | "lock"): void {
  const error = parsed.diagnostics.find((entry) => entry.severity === "error");
  if (error) throw new LabTakeQueryError("query-invalid", where === "lock" ? `The picker's lock: ${error.message}` : error.message, { start: error.start, end: error.end, in: where }, error.suggestion ?? null);
}

function instant(text: string | null, name: string): string | null {
  if (text === null) return null;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms) || !/^\d{4}-\d{2}-\d{2}T/.test(text)) throw new LabTakeQueryError("range-invalid", `\`${name}\` must be an ISO instant (2026-09-27T04:00:00.000Z).`);
  return new Date(ms).toISOString();
}

/** lineage:/same: need exactly one Run behind their prefix; anything else is said, with the span. */
function resolvePrefixes(db: ReadOnlySqliteDatabase, parsed: LabTakeParsed, where: "q" | "lock", into: { lineage: Map<string, string>; same: Map<string, { mode: string; packageId: string; prompt: string; inputs: string }> }, trashColumns: boolean): void {
  for (const term of parsed.terms) {
    if (term.key !== "lineage" && term.key !== "same") continue;
    const prefix = term.values[0];
    /* A deleted take is no Run to search from. */
    const rows = db.prepare(`SELECT lab.run_id, lab.mode, lab.package_id, lab.prompt, COALESCE(json_extract(run.payload_json, '$.intent.inputs'), '[]') AS inputs
      FROM lab_runs AS lab JOIN cockpit_jobs AS run ON run.id = lab.run_id WHERE lab.run_id >= ? AND lab.run_id < ?${trashColumns ? " AND lab.purged_at IS NULL" : ""} ORDER BY lab.run_id LIMIT 3`).all(...prefixRange(prefix)) as { run_id: string; mode: string; package_id: string; prompt: string; inputs: string }[];
    const valueStart = term.end - prefix.length;
    if (rows.length !== 1) {
      throw new LabTakeQueryError("query-invalid", rows.length === 0
        ? `\`${term.key}:${prefix}\` matches no Run.`
        : `\`${term.key}:${prefix}\` matches ${rows.length === 3 ? "3 or more" : rows.length} Runs (${rows.map((row) => row.run_id.slice(0, 8)).join(", ")}); type more of its id.`,
      { start: valueStart, end: term.end, in: where });
    }
    if (term.key === "lineage") into.lineage.set(prefix, rows[0].run_id);
    else into.same.set(prefix, { mode: rows[0].mode, packageId: rows[0].package_id, prompt: rows[0].prompt, inputs: rows[0].inputs });
  }
}

function plan(db: ReadOnlySqliteDatabase | null, input: Pick<LabTakeSearchInput, "q" | "lock" | "tz" | "from" | "to" | "legacy">, now: Date): Plan {
  const tz = input.tz ?? "UTC";
  if (!labValidTimeZone(tz)) throw new LabTakeQueryError("tz-invalid", `\`${tz}\` is not a time zone this server knows (an IANA name, such as America/New_York).`);
  const ctx = { tz, now };
  const qParsed = parseLabTakeQuery(input.q ?? "", ctx);
  const lockParsed = parseLabTakeQuery(input.lock ?? "", ctx);
  firstError(lockParsed, "lock");
  firstError(qParsed, "q");
  const from = instant(input.from, "from");
  const to = instant(input.to, "to");
  if (from && to && from >= to) throw new LabTakeQueryError("range-invalid", "`from` must be before `to`.");
  const trashColumns = db ? labTrashColumns(db) : false;
  const resolved = { lineage: new Map<string, string>(), same: new Map<string, { mode: string; packageId: string; prompt: string; inputs: string }>(), trashColumns };
  if (db) {
    resolvePrefixes(db, lockParsed, "lock", resolved, trashColumns);
    resolvePrefixes(db, qParsed, "q", resolved, trashColumns);
  } else {
    for (const term of [...lockParsed.terms, ...qParsed.terms]) {
      if (term.key === "lineage" || term.key === "same") throw new LabTakeQueryError("query-invalid", `\`${term.key}:${term.values[0]}\` matches no Run.`, { start: term.end - term.values[0].length, end: term.end, in: lockParsed.terms.includes(term) ? "lock" : "q" });
    }
  }
  const grammar = Boolean(input.q || input.lock);
  const scope = labTakeScope(lockParsed.terms) ?? labTakeScope(qParsed.terms) ?? (input.legacy.takesOnly || grammar ? "take" : "any");
  const sort = lockParsed.terms.some((term) => term.key === "sort") ? labTakeSort(lockParsed.terms) : labTakeSort(qParsed.terms);
  /* A picker locks `-is:trashed`; like its scope, nothing typed in q can move it to the Trash. */
  const trash = labTakeTrash(lockParsed.terms) ?? labTakeTrash(qParsed.terms) ?? "live";
  const legacy = { mode: input.legacy.mode, package: input.legacy.packageId, starred: input.legacy.starred, status: input.legacy.status, before: input.legacy.before };
  const identity = { q: qParsed.canonical, lock: lockParsed.canonical, scope, legacy };
  return {
    tz, qParsed, lockParsed, scope, sort, trash, from, to, resolved,
    terms: [...lockParsed.terms, ...qParsed.terms],
    hash: labTakeQueryHash({ ...identity, from, to }),
    headHash: labTakeQueryHash({ ...identity, from: null, to: null }),
  };
}

function whereFor(planned: Plan, legacy: LabTakeLegacyFilters, options: { section: boolean; terms?: readonly LabTakeTerm[] } = { section: true }): LabTakeCompiled {
  const terms = options.terms ?? planned.terms;
  return joinWhere([
    ...legacySql(legacy),
    ...terms.map((term) => termSql(term, planned.resolved)),
    scopeSql(planned.scope) ? { sql: scopeSql(planned.scope)!, params: [] } : null,
    trashSql(planned.trash, planned.resolved.trashColumns ?? false) ? { sql: trashSql(planned.trash, planned.resolved.trashColumns ?? false)!, params: [] } : null,
    options.section && planned.from ? { sql: "lab.created_at >= ?", params: [planned.from] } : null,
    options.section && planned.to ? { sql: "lab.created_at < ?", params: [planned.to] } : null,
  ]);
}

function echo(planned: Plan): LabTakeQueryEcho {
  return {
    canonical: planned.qParsed.canonical,
    lock: planned.lockParsed.canonical,
    scope: planned.scope,
    sort: planned.sort,
    trash: planned.trash,
    diagnostics: [...planned.lockParsed.diagnostics, ...planned.qParsed.diagnostics].filter((entry) => entry.severity === "warning"),
  };
}

// ── rows ────────────────────────────────────────────────────────────────────

/* The slim row; its child count leaves out children in the Trash or deleted (without the Trash columns there are none). */
const tileSelect = (trashColumns: boolean) => `
  SELECT lab.run_id, lab.mode, lab.package_id, lab.seed, lab.prompt, lab.starred, lab.tags_json, (lab.note <> '') AS has_note,
         lab.parent_run_id, lab.relation, lab.varied_knob, lab.settled_at, lab.created_at,
         ${trashColumns ? "lab.trashed_at, lab.purged_at" : "NULL AS trashed_at, NULL AS purged_at"},
         run.status, run.started_at, run.finished_at, run.last_error,
         json_extract(run.result_json, '$.workflowPackageOutput') AS output_json,
         (SELECT COUNT(*) FROM lab_runs AS child WHERE child.parent_run_id = lab.run_id${trashColumns ? ` AND ${CHILD_LIVE_SQL}` : ""}) AS children,
         (SELECT COUNT(*) FROM lab_verdicts AS v WHERE v.run_a = lab.run_id) + (SELECT COUNT(*) FROM lab_verdicts AS v WHERE v.run_b = lab.run_id) AS verdicts,
         ${LAB_HEADED_CHAIN_ID_SQL} AS chain_id
    FROM lab_runs AS lab
    JOIN cockpit_jobs AS run ON run.id = lab.run_id`;

interface TileDbRow {
  run_id: string; mode: string; package_id: string; seed: number; prompt: string; starred: number; tags_json: string; has_note: number;
  parent_run_id: string | null; relation: string | null; varied_knob: string | null; settled_at: string | null; created_at: string;
  trashed_at: string | null; purged_at: string | null;
  status: string; started_at: string | null; finished_at: string | null; last_error: string | null; output_json: string | null; children: number; verdicts: number;
  chain_id: string | null;
}

function parseTags(text: string): string[] {
  if (text === "[]") return [];
  try {
    const value = JSON.parse(text) as unknown;
    return Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === "string") : [];
  } catch {
    return [];
  }
}

/** ≤280 characters of the prompt, cut on code points, around the first match when the search has words. */
export function labTakePromptPreview(prompt: string, terms: readonly LabTakeTerm[]): { text: string; cut: { start: boolean; end: boolean } } {
  const points = Array.from(prompt);
  if (points.length <= PROMPT_PREVIEW_CHARS) return { text: prompt, cut: { start: false, end: false } };
  const hit = labTakeFirstHit(prompt, terms);
  const hitPoint = hit > 0 ? Array.from(prompt.slice(0, hit)).length : 0;
  const start = hit > 0 ? Math.max(0, Math.min(hitPoint - 100, points.length - PROMPT_PREVIEW_CHARS)) : 0;
  const end = start + PROMPT_PREVIEW_CHARS;
  return { text: points.slice(start, end).join(""), cut: { start: start > 0, end: end < points.length } };
}

function tileOf(row: TileDbRow, terms: readonly LabTakeTerm[]): LabTakeRow {
  const preview = labTakePromptPreview(row.prompt, terms);
  let output: LabTakeRow["output"] = null;
  /* A deleted take has no output, whatever its ledger row says (lab-store rowToListing's rule). */
  if (row.output_json && !row.purged_at) {
    try {
      const listed = labRunOutputOf({ workflowPackageOutput: JSON.parse(row.output_json) });
      if (listed) output = { ref: listed.ref, sha256: listed.sha256, mediaKind: listed.mediaKind };
    } catch {
      output = null;
    }
  }
  return {
    runId: row.run_id,
    mode: row.mode,
    packageId: row.package_id,
    seed: Number(row.seed),
    status: row.status,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    settledAt: row.settled_at,
    starred: row.starred === 1,
    tags: parseTags(row.tags_json),
    hasNote: row.has_note === 1,
    promptPreview: preview.text,
    promptCut: preview.cut,
    promptBytes: Buffer.byteLength(row.prompt, "utf8"),
    parentRunId: row.parent_run_id,
    relation: row.relation,
    variedKnob: row.varied_knob,
    output,
    lastError: row.last_error === null ? null : Array.from(row.last_error).slice(0, LAST_ERROR_CHARS).join(""),
    children: Number(row.children),
    verdicts: Number(row.verdicts),
    trashedAt: row.trashed_at ?? null,
    purgedAt: row.purged_at ?? null,
    chainId: row.chain_id ?? null,
  };
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

/** Read the existing database; with no file (or no Lab tables yet) the answer is `empty()`, and nothing is created. */
function readDb<T>(read: (db: ReadOnlySqliteDatabase) => T, empty: () => T): T {
  let result: T | null;
  try {
    result = readExistingCockpitDb(read);
  } catch (error) {
    if (missingTable(error)) return empty();
    throw error;
  }
  return result ?? empty();
}

function parseIds(text: string): string[] {
  const ids = text.split(",").map((id) => id.trim().toLowerCase()).filter(Boolean);
  if (ids.length > LAB_TAKE_IDS_MAX) throw new LabTakeQueryError("query-invalid", `\`ids\` takes at most ${LAB_TAKE_IDS_MAX} Run ids.`);
  const bad = ids.find((id) => !RUN_ID.test(id));
  if (bad) throw new LabTakeQueryError("query-invalid", `\`${bad.slice(0, 40)}\` in \`ids\` is not a Run id.`);
  return [...new Set(ids)];
}

// ── the listing ─────────────────────────────────────────────────────────────

/** `GET /api/lab/runs`: a page, a `since`, an `ids` refresh or a legacy listing. Throws LabTakeQueryError for a 400. */
/**
 * The listing's JSON, gzipped when the request accepts it (spec §9: a 120-row
 * tile page within 80 KB). Next compresses its pages but not a route
 * handler's JSON, so a page of 120 tiles crossed the tunnel as 107 KB; gzip
 * brings it to about 15 KB. Only a caller that asks for gzip gets it: a
 * script's plain request is answered as before. Small bodies stay plain.
 */
export const LAB_TAKE_GZIP_MIN_BYTES = 2048;
/** True when an Accept-Encoding header names gzip with a weight above zero. */
export function labAcceptsGzip(header: string | null | undefined): boolean {
  for (const part of (header ?? "").split(",")) {
    const [name = "", ...params] = part.split(";").map((entry) => entry.trim().toLowerCase());
    if (name !== "gzip") continue;
    const weight = params.find((entry) => entry.startsWith("q="));
    return weight === undefined || Number(weight.slice(2)) > 0;
  }
  return false;
}
export function labTakeJson(acceptEncoding: string | null | undefined, body: unknown, status = 200): Response {
  const text = JSON.stringify(body);
  const headers = { "content-type": "application/json", "cache-control": "no-store", vary: "accept-encoding" };
  if (text.length >= LAB_TAKE_GZIP_MIN_BYTES && labAcceptsGzip(acceptEncoding)) {
    return new Response(new Uint8Array(gzipSync(text, { level: 6 })), { status, headers: { ...headers, "content-encoding": "gzip" } });
  }
  return new Response(text, { status, headers });
}

export function searchLabTakes(input: LabTakeSearchInput, now: Date = new Date()): LabTakeSearchResponse {
  /* The legacy rule, exactly: a missing, zero or unreadable limit is 120; anything else is floored into 1..500. */
  const limit = Math.max(1, Math.min(LAB_TAKE_PAGE_MAX, Math.floor(Number(input.limit ?? LAB_TAKE_PAGE_DEFAULT) || LAB_TAKE_PAGE_DEFAULT)));
  const selectFor = (db: ReadOnlySqliteDatabase) => (input.tile ? tileSelect(labTrashColumns(db)) : LAB_LISTING_SELECT);
  const shape = (rows: unknown[], terms: readonly LabTakeTerm[]) => (input.tile
    ? (rows as TileDbRow[]).map((row) => tileOf(row, terms))
    : (rows as LabRunListingDbRow[]).map(labRunListingFromDbRow));

  if (input.ids) {
    const ids = parseIds(input.ids);
    const emptyEcho: LabTakeQueryEcho = { canonical: "", lock: "", scope: "any", sort: "new", trash: "live", diagnostics: [] };
    if (!ids.length) return { runs: [], nextCursor: null, head: null, query: emptyEcho };
    /* Whatever the filters and whatever the row's state: each row says whether it is in the Trash or deleted. */
    const rows = readDb((db) => db.prepare(`${selectFor(db)} WHERE lab.run_id IN (${ids.map(() => "?").join(", ")})`).all(...ids), () => [] as unknown[]);
    const byId = new Map((shape(rows, []) as { runId: string }[]).map((row) => [row.runId, row]));
    return { runs: ids.map((id) => byId.get(id)).filter((row): row is LabTakeRow | LabRunListing => row !== undefined), nextCursor: null, head: null, query: emptyEcho };
  }

  return readDb<LabTakeSearchResponse>((db) => {
    const planned = plan(db, input, now);
    const query = echo(planned);
    const select = selectFor(db);
    const cursorFrom = (row: { created_at: string; run_id: string } | undefined, order: LabTakeSort, hash: string) => (row ? encodeLabTakeCursor({ o: order, c: row.created_at, r: row.run_id, h: hash }) : null);

    if (input.since) {
      /* `since=0` is the poll of a search that holds nothing yet (its facets have no head): every match is new. */
      const everything = input.since === LAB_TAKE_SINCE_EVERYTHING;
      const since = everything ? null : decodeLabTakeCursor(input.since);
      if (!everything && !since) throw new LabTakeQueryError("cursor-invalid", "That `since` is not a cursor this server made.");
      if (since && since.h !== planned.headHash) throw new LabTakeQueryError("cursor-mismatch", "That page belongs to another search; start again.");
      const where = whereFor(planned, input.legacy, { section: false });
      const keyset = since ? `${where.sql ? `${where.sql} AND` : " WHERE"} (lab.created_at, lab.run_id) > (?, ?)` : where.sql;
      const sql = `${select}${keyset} ORDER BY lab.created_at DESC, lab.run_id DESC LIMIT ?`;
      const rows = db.prepare(sql).all(...where.params, ...(since ? [since.c, since.r] : []), LAB_TAKE_SINCE_MAX + 1) as { created_at: string; run_id: string }[];
      const more = rows.length > LAB_TAKE_SINCE_MAX;
      const kept = rows.slice(0, LAB_TAKE_SINCE_MAX);
      return { runs: shape(kept, planned.qParsed.terms), nextCursor: null, head: cursorFrom(kept[0], "new", planned.headHash) ?? input.since, more, query };
    }

    const where = whereFor(planned, input.legacy);
    let keyset = "";
    const keysetParams: unknown[] = [];
    if (input.cursor) {
      const cursor = decodeLabTakeCursor(input.cursor);
      if (!cursor) throw new LabTakeQueryError("cursor-invalid", "That cursor is not one this server made.");
      if (cursor.h !== planned.hash || cursor.o !== planned.sort) throw new LabTakeQueryError("cursor-mismatch", "That page belongs to another search; start again.");
      keyset = `(lab.created_at, lab.run_id) ${planned.sort === "old" ? ">" : "<"} (?, ?)`;
      keysetParams.push(cursor.c, cursor.r);
    }
    const direction = planned.sort === "old" ? "ASC" : "DESC";
    const sql = `${select}${where.sql}${keyset ? `${where.sql ? " AND" : " WHERE"} ${keyset}` : ""} ORDER BY lab.created_at ${direction}, lab.run_id ${direction} LIMIT ?`;
    const rows = db.prepare(sql).all(...where.params, ...keysetParams, limit + 1) as { created_at: string; run_id: string }[];
    const page = rows.slice(0, limit);
    const nextCursor = rows.length > limit ? cursorFrom(page.at(-1), planned.sort, planned.hash) : null;
    const newest = planned.sort === "new" && !input.cursor && !planned.from && !planned.to ? page[0] : undefined;
    const response: LabTakeSearchResponse = {
      runs: shape(page, planned.qParsed.terms),
      nextCursor,
      head: cursorFrom(newest, "new", planned.headHash),
      query,
      ...(input.count ? { total: Number((db.prepare(`SELECT COUNT(*) AS n FROM lab_runs AS lab JOIN cockpit_jobs AS run ON run.id = lab.run_id${where.sql}`).get(...where.params) as { n: number }).n) } : {}),
    };
    return response;
  }, () => {
    /* No database file yet: an empty Lab, and nothing created. A malformed query is still a 400. */
    const planned = plan(null, input, now);
    return { runs: [], nextCursor: null, head: null, query: echo(planned), ...(input.count ? { total: 0 } : {}) };
  });
}

// ── the facets ──────────────────────────────────────────────────────────────

export interface LabTakeFacetCount {
  readonly value: string;
  readonly count: number;
}

export interface LabTakeFacetsResponse {
  readonly asOf: string;
  readonly total: number;
  /** The scope and the lock with no other term: what the search narrows. */
  readonly universe: number;
  readonly inFlight: number;
  /** Every local day (in tz) holding a match under the FULL query, newest first. */
  readonly days: readonly { readonly day: string; readonly count: number }[];
  readonly facets: {
    readonly mode: readonly LabTakeFacetCount[];
    readonly status: readonly LabTakeFacetCount[];
    readonly package: readonly LabTakeFacetCount[];
    readonly packageOther: number;
    readonly lane: readonly (LabTakeFacetCount & { readonly packages: readonly string[] })[];
    readonly starred: { readonly yes: number; readonly no: number };
    readonly tags: readonly LabTakeFacetCount[];
    readonly untagged: number;
    readonly relation: { readonly original: number; readonly variant: number; readonly reproduction: number };
    readonly noted: { readonly yes: number; readonly no: number };
  };
  /** The newest match's cursor: what the browser's `since` polls with. */
  readonly head: string | null;
  readonly query: LabTakeQueryEcho;
  /** Only when the search found nothing: which terms emptied it, and searches that would find takes. */
  readonly zero?: LabTakeZeroHelp;
}

/**
 * WHY A SEARCH FOUND NOTHING (review, 2026-09-28: "424242", "klein", "i2v" and
 * "flooded platform last week" each found 0 and said only "No take matches").
 * `absent` are the terms no take has even alone (a typed word's own span), and
 * each hint is a whole search, with its count, that would find takes: a bare
 * word read as a seed, a tool or an engine; the search without its absent
 * terms; or, when every term finds takes alone, the search without one of them.
 */
export interface LabTakeZeroHint {
  readonly kind: "seed" | "mode" | "pkg" | "without" | "trash";
  readonly label: string;
  readonly q: string;
  readonly count: number;
}

export interface LabTakeZeroHelp {
  readonly absent: readonly { readonly text: string; readonly start: number; readonly end: number }[];
  readonly hints: readonly LabTakeZeroHint[];
}

interface FacetDbRow {
  run_id: string; mode: string; package_id: string; status: string; starred: number; tags_json: string; noted: number; relation: string | null; parent_run_id: string | null; created_at: string;
}

const count = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
const sorted = (map: Map<string, number>) => [...map].map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1));

/** `GET /api/lab/runs/facets`: disjunctive counts, local-day buckets and the head cursor, in one pass. */
export function labTakeFacets(input: Pick<LabTakeSearchInput, "q" | "lock" | "tz" | "legacy">, now: Date = new Date()): LabTakeFacetsResponse {
  const empty = (planned: Plan): LabTakeFacetsResponse => ({
    asOf: now.toISOString(), total: 0, universe: 0, inFlight: 0, days: [],
    facets: {
      mode: LAB_MODE_IDS.map((value) => ({ value, count: 0 })), status: LAB_TAKE_STATUSES.map((value) => ({ value, count: 0 })), package: [], packageOther: 0, lane: [],
      starred: { yes: 0, no: 0 }, tags: [], untagged: 0, relation: { original: 0, variant: 0, reproduction: 0 }, noted: { yes: 0, no: 0 },
    },
    head: null, query: echo(planned),
  });
  const withSection = { ...input, from: null, to: null };
  return readDb((db) => {
    const planned = plan(db, withSection, now);
    const facetable = planned.qParsed.terms.filter(labTakeTermIsFacetable);
    const sqlTerms = [...planned.lockParsed.terms, ...planned.qParsed.terms.filter((term) => !labTakeTermIsFacetable(term))];
    const where = whereFor(planned, input.legacy, { section: false, terms: sqlTerms });
    const rows = db.prepare(`SELECT lab.run_id, lab.mode, lab.package_id, run.status, lab.starred, lab.tags_json, (lab.note <> '') AS noted, lab.relation, lab.parent_run_id, lab.created_at
      FROM lab_runs AS lab JOIN cockpit_jobs AS run ON run.id = lab.run_id${where.sql}`).all(...where.params) as FacetDbRow[];
    const universeWhere = whereFor(planned, input.legacy, { section: false, terms: planned.lockParsed.terms });
    /* The universe by engine: its total, and every engine and lane it holds, so the rail keeps them (at 0) when a search finds none of them. */
    const universePackages = db.prepare(`SELECT lab.mode AS mode, lab.package_id AS package_id, COUNT(*) AS n FROM lab_runs AS lab JOIN cockpit_jobs AS run ON run.id = lab.run_id${universeWhere.sql} GROUP BY lab.mode, lab.package_id`).all(...universeWhere.params) as { mode: string; package_id: string; n: number }[];
    const universe = universePackages.reduce((sum, entry) => sum + Number(entry.n), 0);

    const groups = facetable.map((term) => labTakeFacetGroup(term) ?? "none");
    const mode = new Map<string, number>(LAB_MODE_IDS.map((value) => [value, 0]));
    const status = new Map<string, number>(LAB_TAKE_STATUSES.map((value) => [value, 0]));
    const pkg = new Map<string, number>();
    const lanes = new Map<LabTakeLaneId, { count: number; packages: Set<string> }>();
    const tags = new Map<string, number>();
    const days = new Map<string, number>();
    const starred = { yes: 0, no: 0 };
    const noted = { yes: 0, no: 0 };
    const relation = { original: 0, variant: 0, reproduction: 0 };
    let untagged = 0;
    let total = 0;
    let inFlight = 0;
    let newest: FacetDbRow | null = null;
    const active = new Set<string>(LAB_TAKE_ACTIVE_STATUSES);
    for (const row of rows) {
      const tagList = parseTags(row.tags_json);
      const facetRow: LabTakeFacetRow = { mode: row.mode, packageId: row.package_id, status: row.status, starred: row.starred === 1, tags: tagList, noted: row.noted === 1, relation: row.relation, parentRunId: row.parent_run_id, createdAt: row.created_at };
      /* Which groups' terms this row fails: none (a full match), one (it counts in that facet alone), or more. */
      let failing: string | null = null;
      let failures = 0;
      for (let index = 0; index < facetable.length && failures < 2; index += 1) {
        if (!labTakeTermMatches(facetRow, facetable[index])) {
          if (failing !== groups[index]) failures += 1;
          failing = groups[index];
        }
      }
      if (failures > 1) continue;
      const full = failures === 0;
      const counts = (group: LabTakeFacetKey) => full || failing === group;
      if (counts("mode")) count(mode, row.mode);
      if (counts("status")) count(status, row.status);
      if (counts("package")) {
        count(pkg, row.package_id);
        const lane = labTakeLane(row.mode, row.package_id).lane;
        const entry = lanes.get(lane) ?? { count: 0, packages: new Set<string>() };
        entry.count += 1;
        entry.packages.add(row.package_id);
        lanes.set(lane, entry);
      }
      if (counts("starred")) starred[facetRow.starred ? "yes" : "no"] += 1;
      if (counts("noted")) noted[facetRow.noted ? "yes" : "no"] += 1;
      if (counts("relation")) {
        if (row.parent_run_id === null) relation.original += 1;
        if (row.relation === "variant-of") relation.variant += 1;
        if (row.relation === "retry-of") relation.reproduction += 1;
      }
      if (counts("tags")) {
        if (!tagList.length) untagged += 1;
        for (const tag of new Set(tagList.map((entry) => entry.toLowerCase()))) count(tags, tag);
      }
      if (!full) continue;
      total += 1;
      if (active.has(row.status)) inFlight += 1;
      count(days, labZonedDay(row.created_at, planned.tz));
      if (!newest || row.created_at > newest.created_at || (row.created_at === newest.created_at && row.run_id > newest.run_id)) newest = row;
    }
    /* An engine or lane the universe holds and this search does not stays listed, at 0 (after every counted one). */
    for (const entry of universePackages) {
      if (!pkg.has(entry.package_id)) pkg.set(entry.package_id, 0);
      const lane = labTakeLane(entry.mode, entry.package_id).lane;
      const held = lanes.get(lane) ?? { count: 0, packages: new Set<string>() };
      held.packages.add(entry.package_id);
      lanes.set(lane, held);
    }
    const packages = sorted(pkg);
    return {
      asOf: now.toISOString(),
      total,
      universe,
      inFlight,
      days: [...days].map(([day, n]) => ({ day, count: n })).sort((a, b) => (a.day < b.day ? 1 : -1)),
      facets: {
        mode: sorted(mode),
        status: [
          ...LAB_TAKE_STATUSES.map((value): LabTakeFacetCount => ({ value, count: status.get(value) ?? 0 })),
          ...[...status].filter(([value]) => !(LAB_TAKE_STATUSES as readonly string[]).includes(value)).map(([value, n]): LabTakeFacetCount => ({ value, count: n })),
        ],
        package: packages.slice(0, 20),
        packageOther: Math.max(0, packages.length - 20),
        lane: LAB_TAKE_LANE_ORDER.filter((lane) => lanes.has(lane)).map((lane) => ({ value: lane, count: lanes.get(lane)!.count, packages: [...lanes.get(lane)!.packages].sort() })),
        starred,
        tags: sorted(tags).slice(0, 30),
        untagged,
        relation,
        noted,
      },
      head: newest ? encodeLabTakeCursor({ o: "new", c: newest.created_at, r: newest.run_id, h: planned.headHash }) : null,
      query: echo(planned),
      ...(total === 0 && universe > 0 && planned.qParsed.terms.some((term) => term.key !== "sort") ? { zero: zeroHelp(db, planned, input, universePackages.map((entry) => entry.package_id), now) } : {}),
    };
  }, () => empty(plan(null, withSection, now)));
}

const ZERO_TERMS_MAX = 8;
const ZERO_HINTS_MAX = 5;

/** The zero result's help: at most 8 terms are tried, each a COUNT under the lock and the legacy filters. */
function zeroHelp(db: ReadOnlySqliteDatabase, planned: Plan, input: Pick<LabTakeSearchInput, "q" | "legacy">, packageIds: readonly string[], now: Date): LabTakeZeroHelp {
  const text = input.q ?? "";
  const ctx = { tz: planned.tz, now };
  const counts = new Map<string, number>();
  /* How many takes a set of q's terms finds with the lock: the scope follows the lock, else those terms, else takes. */
  const countOf = (terms: readonly LabTakeTerm[], trash: LabTakeTrash = planned.trash): number => {
    const key = `${trash}\u0000${labTakeCanonical(terms)}`;
    const known = counts.get(key);
    if (known !== undefined) return known;
    const scope = labTakeScope(planned.lockParsed.terms) ?? labTakeScope(terms) ?? "take";
    const where = whereFor({ ...planned, scope, trash }, input.legacy, { section: false, terms: [...planned.lockParsed.terms, ...terms] });
    const n = Number((db.prepare(`SELECT COUNT(*) AS n FROM lab_runs AS lab JOIN cockpit_jobs AS run ON run.id = lab.run_id${where.sql}`).get(...where.params) as { n: number }).n);
    counts.set(key, n);
    return n;
  };
  /* A rewrite of one term's span, counted by parsing the new text as a search is parsed. */
  const rewrite = (term: LabTakeTerm, replacement: string): { q: string; count: number } | null => {
    const q = `${text.slice(0, term.start)}${replacement}${text.slice(term.end)}`.replace(/\s{2,}/g, " ").trim();
    const parsed = parseLabTakeQuery(q, ctx);
    /* Only a word is rewritten, so every lineage: or same: in the new text was resolved with the search. */
    if (parsed.diagnostics.some((entry) => entry.severity === "error")) return null;
    return { q, count: countOf(parsed.terms) };
  };
  const terms = planned.qParsed.terms.filter((term) => term.key !== "sort").slice(0, ZERO_TERMS_MAX);
  const plain = (term: LabTakeTerm) => text.slice(term.start, term.end);
  /*
   * A search of the live takes that the Trash answers (the tests just moved there, say) says so first: "No take
   * has tag:test" would be untrue while three sit in the Trash. A term the Trash holds is not called absent.
   */
  const lockSetsShelf = labTakeTrash(planned.lockParsed.terms) !== null;
  const inTrash = planned.trash === "live" && !lockSetsShelf ? countOf(planned.qParsed.terms, "trashed") : 0;
  const absent = terms.filter((term) => !term.negated && term.key !== "lineage" && term.key !== "same" && countOf([term]) === 0 && !(inTrash > 0 && countOf([term], "trashed") > 0));
  const hints: LabTakeZeroHint[] = [];
  const offer = (hint: LabTakeZeroHint | null) => { if (hint && hint.count > 0 && !hints.some((entry) => entry.q === hint.q)) hints.push(hint); };
  if (inTrash > 0) offer({ kind: "trash", label: "in the Trash", q: `${text.trim()} is:trashed`, count: inTrash });
  for (const term of terms) {
    if (term.key !== "word" || term.negated) continue;
    const word = term.values[0];
    if (LAB_TAKE_SEED_WORD.test(word)) {
      const found = rewrite(term, `seed:${word}`);
      offer(found && { kind: "seed", label: `seed:${word}`, ...found });
    }
    const tool = (LAB_MODE_IDS as readonly string[]).includes(word);
    if (tool) {
      const found = rewrite(term, `mode:${word}`);
      offer(found && { kind: "mode", label: `mode:${word}`, ...found });
    }
    /* A tool's name is in most package ids ("i2v"): it is offered as the tool, not as every engine that names it. */
    if (!tool && word.length >= 3 && /^[a-z0-9][a-z0-9._-]*$/.test(word) && packageIds.some((id) => id.includes(word))) {
      const found = rewrite(term, `pkg:${word}`);
      offer(found && { kind: "pkg", label: `pkg:${word}`, ...found });
    }
  }
  /*
   * The search without the words no take has; when that still finds nothing (every other word finds takes
   * alone, but not together), without them and one more ("flooded platform last week": no take has "week",
   * and "last" with the rest finds none, so "flooded platform", 406).
   */
  const rest = (drop: readonly LabTakeTerm[]) => planned.qParsed.terms.filter((term) => !drop.includes(term));
  const without = (drop: readonly LabTakeTerm[]): LabTakeZeroHint | null => {
    const kept = rest(drop);
    if (!kept.some((term) => term.key !== "sort")) return null;
    return { kind: "without", label: `without ${drop.map((term) => `“${plain(term)}”`).join(", ")}`, q: labTakeWithoutSpans(text, drop), count: countOf(kept) };
  };
  const bare = absent.length ? without(absent) : null;
  if (bare && bare.count > 0) offer(bare);
  else {
    const drops = terms
      .filter((term) => !absent.includes(term))
      .map((term) => without([...absent, term]))
      .filter((hint): hint is LabTakeZeroHint => hint !== null && hint.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
    for (const hint of drops) offer(hint);
  }
  return { absent: absent.map((term) => ({ text: plain(term), start: term.start, end: term.end })), hints: hints.slice(0, ZERO_HINTS_MAX) };
}

/** The search text with some terms' spans taken out, everything else as typed. */
function labTakeWithoutSpans(text: string, drop: readonly LabTakeTerm[]): string {
  let result = text;
  for (const term of [...drop].sort((a, b) => b.start - a.start)) result = `${result.slice(0, term.start)}${result.slice(term.end)}`;
  return result.replace(/\s{2,}/g, " ").trim();
}
