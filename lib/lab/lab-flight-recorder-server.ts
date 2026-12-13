import "server-only";

import { subscribeComfyEvents } from "@/lib/comfy/events";
import { cockpitDb } from "@/lib/server/sqlite";
import {
  LAB_FLIGHT_BUDGET_FLOOR,
  LAB_FLIGHT_OTHER_ROW_BUDGET,
  LAB_FLIGHT_PROMPT_ID,
  LAB_FLIGHT_TRACE_KINDS,
  comfyMessagePromptId,
  flightEventFromTraceRow,
  labFlightRowLimit,
  normalizeComfyMessage,
  type LabFlightEventDraft,
} from "@/lib/lab/lab-flight-events";
import { sealFlightPrompt, setLabFlightSealDeadLetter } from "@/lib/lab/lab-flight-seal-server";

/**
 * THE FLIGHT RECORDER (`lab_run_flight_events`).
 *
 * A second subscriber on the one ComfyUI socket (lib/comfy/events.ts), started
 * beside the trace bridge whenever the GPU worker starts. For EVERY prompt
 * the cockpit submits (since 2026-09-27; it began with Lab Runs only), it
 * writes every execution message through as it arrives, every `progress`
 * step included. The trace bridge keeps none of those steps and forgets its
 * node spans after 48 hours (a production clip's within 5-12 hours of a busy
 * night); this record keeps both. Each prompt is capped at LAB_FLIGHT_ROW_CAP
 * rows, the last few held back for the messages that end the prompt
 * (labFlightRowLimit); the records that are not a Lab Run's share a row
 * budget, and above it the oldest whole ones go (LAB_FLIGHT_OTHER_ROW_BUDGET).
 *
 * When a prompt ends (ComfyUI's `executing` with no node, sent after it
 * writes the prompt's history), the recorder starts its SEAL at once
 * (lib/lab/lab-flight-seal-server.ts): ComfyUI's own history timestamps and
 * its log ring's load lines, read before a restart can empty them. The GPU
 * worker also seals every job's prompt before it may go idle; that is the
 * ordering guarantee, this is only the earliest moment.
 *
 * It observes: it submits nothing, changes no Run, receipt or graph, and adds
 * no word to any render. Every failure is swallowed (and counted) so a flight
 * record can never break the render it watches. ComfyUI sends execution
 * messages only to the client that submitted the prompt, so every prompt
 * this hears is the cockpit's own.
 *
 * At the same start it backfills, once and idempotently, the trace rows of
 * every prompt the live recorder never saw begin, so the prompts made before
 * it landed keep their node spans past the trace table's 48 hours.
 */

type DeadLetter = (site: string, error: unknown) => void;

interface RecorderState {
  /** prompt id -> the last progress_state seen for it (see normalizeComfyMessage). */
  nodeStates: Map<string, Map<string, string>>;
  written: number;
  refused: number;
  failures: number;
  lastError: string | null;
  deadLetter: DeadLetter | null;
  lastBudgetCheckMs: number;
}

const STATE_KEY = "__zerobandwidthLabFlightRecorder";
const SUBSCRIBER_KEY = "lab-flight";
const PROMPT_CACHE_MAX = 512;
const BUDGET_CHECK_EVERY_MS = 10 * 60_000;

function recorderState(): RecorderState {
  const global = globalThis as typeof globalThis & { [STATE_KEY]?: RecorderState };
  const state = global[STATE_KEY] ??= {
    nodeStates: new Map(),
    written: 0,
    refused: 0,
    failures: 0,
    lastError: null,
    deadLetter: null,
    lastBudgetCheckMs: 0,
  };
  /* A hot reload keeps the old object: give it the fields this version added. */
  state.lastBudgetCheckMs ??= 0;
  return state;
}

function fail(site: string, error: unknown): void {
  const state = recorderState();
  state.failures += 1;
  state.lastError = error instanceof Error ? error.message : String(error);
  try { state.deadLetter?.(site, error); } catch { /* the dead letter cannot break a render either */ }
}

/**
 * Append one event as the prompt's next row. The sequence number and the cap
 * are one statement, so two writers cannot share a number and the cap cannot
 * be overrun. A backfilled row carries the trace row's id as `source_ref`,
 * and the unique index on (run_id, source, source_ref) makes a second copy of
 * it a no-op: that is what makes the backfill idempotent.
 */
function appendFlightRow(promptId: string, event: LabFlightEventDraft, sourceRef: string | null): boolean {
  const result = cockpitDb().prepare(
    `INSERT INTO lab_run_flight_events (
       run_id, seq, t_ms, clock, type, node_id, value, max, payload_json, source, source_ref
     )
     SELECT ?, COALESCE(MAX(seq), -1) + 1, ?, ?, ?, ?, ?, ?, ?, ?, ?
       FROM lab_run_flight_events WHERE run_id = ?
     HAVING COALESCE(MAX(seq), -1) + 1 < ?
     ON CONFLICT DO NOTHING`,
  ).run(
    promptId,
    Math.round(event.tMs),
    event.clock,
    event.type,
    event.nodeId,
    event.value,
    event.max,
    JSON.stringify(event.payload),
    event.source,
    sourceRef,
    promptId,
    labFlightRowLimit(event),
  );
  return result.changes === 1;
}

/**
 * Write one ComfyUI WebSocket message through, for any prompt the cockpit
 * submitted. Returns true when a row was written. `tMs` is when it reached
 * the cockpit. The prompt's end also starts its seal.
 */
export function recordLabFlightMessage(message: unknown, tMs: number = Date.now()): boolean {
  const state = recorderState();
  try {
    const promptId = comfyMessagePromptId(message);
    if (!promptId || !LAB_FLIGHT_PROMPT_ID.test(promptId)) return false;
    const normalized = normalizeComfyMessage(message, tMs, state.nodeStates.get(promptId));
    if (!normalized) return false;
    if (normalized.nodeStates) {
      state.nodeStates.delete(promptId);
      /* A prompt whose end the recorder never heard must not hold its memory forever. */
      if (state.nodeStates.size >= PROMPT_CACHE_MAX) {
        const oldest = state.nodeStates.keys().next().value;
        if (oldest !== undefined) state.nodeStates.delete(oldest);
      }
      state.nodeStates.set(promptId, normalized.nodeStates);
    }
    if (normalized.terminal) state.nodeStates.delete(promptId);
    const written = appendFlightRow(promptId, normalized.event, null);
    if (written) state.written += 1;
    else state.refused += 1;
    /* ComfyUI's "executing, no node" follows the prompt's history write: seal now, while the log ring still holds it. */
    if (normalized.event.type === "executing" && normalized.event.nodeId === null) {
      void sealFlightPrompt(promptId, "socket-end").then(() => pruneFlightRecordBudget(tMs));
    }
    return written;
  } catch (error) {
    fail("lab-flight.record", error);
    return false;
  }
}

interface TraceBackfillRow {
  id: string;
  ts: string;
  kind: string;
  prompt_id: string;
  node_id: string | null;
  message: string;
  meta_json: string;
}

function parseMeta(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/**
 * Copy the trace rows of every prompt whose live record never saw
 * `execution_start` into its flight record, marked `trace-backfill`. Node
 * spans only: the trace stored no step. Safe to run at every start: a row
 * already copied is skipped by its `source_ref`.
 */
export function backfillLabFlightFromTrace(): { readonly runs: number; readonly inserted: number } {
  const db = cockpitDb();
  const kinds = Object.keys(LAB_FLIGHT_TRACE_KINDS);
  const rows = db.prepare(
    `SELECT trace.id, trace.ts, trace.kind, trace.prompt_id, trace.node_id, trace.message, trace.meta_json
       FROM cockpit_trace_events AS trace
      WHERE trace.kind IN (${kinds.map(() => "?").join(", ")})
        AND trace.prompt_id IS NOT NULL AND length(trace.prompt_id) = 36
        AND NOT EXISTS (
          SELECT 1 FROM lab_run_flight_events AS flight
           WHERE flight.run_id = trace.prompt_id AND flight.source = 'live' AND flight.type = 'execution_start'
        )
      ORDER BY trace.prompt_id, trace.ts, trace.rowid`,
  ).all(...kinds) as TraceBackfillRow[];
  const runs = new Set<string>();
  let inserted = 0;
  db.exec("SAVEPOINT lab_flight_backfill");
  try {
    for (const row of rows) {
      if (!LAB_FLIGHT_PROMPT_ID.test(row.prompt_id)) continue;
      const event = flightEventFromTraceRow(
        { ts: row.ts, kind: row.kind, nodeId: row.node_id, message: row.message, meta: parseMeta(row.meta_json) },
        "trace-backfill",
      );
      if (!event) continue;
      if (appendFlightRow(row.prompt_id, event, row.id)) {
        inserted += 1;
        runs.add(row.prompt_id);
      }
    }
    db.exec("RELEASE SAVEPOINT lab_flight_backfill");
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT lab_flight_backfill");
    db.exec("RELEASE SAVEPOINT lab_flight_backfill");
    throw error;
  }
  return { runs: runs.size, inserted };
}

/**
 * Keep the records that are not a Lab Run's under their row budget: above
 * LAB_FLIGHT_OTHER_ROW_BUDGET, remove the OLDEST whole records (by their first
 * row's time) down to LAB_FLIGHT_BUDGET_FLOOR of it. A Lab Run's record is
 * never removed, a record is never cut in part, and a prompt's seal is kept.
 * Checked at most every ten minutes (and at every worker start), so the count
 * costs nothing per message. Never throws.
 */
export function pruneFlightRecordBudget(
  nowMs: number = Date.now(),
  options: { readonly force?: boolean; readonly budget?: number } = {},
): { readonly checked: boolean; readonly prompts: number; readonly rows: number } {
  const state = recorderState();
  if (!options.force && nowMs - state.lastBudgetCheckMs < BUDGET_CHECK_EVERY_MS) return { checked: false, prompts: 0, rows: 0 };
  state.lastBudgetCheckMs = nowMs;
  const budget = options.budget ?? LAB_FLIGHT_OTHER_ROW_BUDGET;
  try {
    const db = cockpitDb();
    const outside = `run_id NOT IN (SELECT run_id FROM lab_runs)`;
    let total = Number((db.prepare(`SELECT COUNT(*) AS n FROM lab_run_flight_events WHERE ${outside}`).get() as { n: number }).n);
    if (total <= budget) return { checked: true, prompts: 0, rows: 0 };
    const floor = Math.floor(budget * LAB_FLIGHT_BUDGET_FLOOR);
    const oldest = db.prepare(
      `SELECT run_id, COUNT(*) AS n FROM lab_run_flight_events WHERE ${outside}
        GROUP BY run_id ORDER BY MIN(t_ms), run_id`,
    ).all() as { run_id: string; n: number }[];
    const remove = db.prepare("DELETE FROM lab_run_flight_events WHERE run_id = ?");
    let prompts = 0;
    let rows = 0;
    db.exec("SAVEPOINT lab_flight_budget");
    try {
      for (const record of oldest) {
        if (total <= floor) break;
        const removed = Number(remove.run(record.run_id).changes);
        total -= removed;
        rows += removed;
        prompts += 1;
      }
      db.exec("RELEASE SAVEPOINT lab_flight_budget");
    } catch (error) {
      db.exec("ROLLBACK TO SAVEPOINT lab_flight_budget");
      db.exec("RELEASE SAVEPOINT lab_flight_budget");
      throw error;
    }
    return { checked: true, prompts, rows };
  } catch (error) {
    fail("lab-flight.budget", error);
    return { checked: true, prompts: 0, rows: 0 };
  }
}

function hasActiveGpuWork(): boolean {
  try {
    const row = cockpitDb().prepare(
      `SELECT 1 AS found FROM cockpit_jobs
        WHERE status IN ('admitting', 'queued', 'claimed', 'running')
        LIMIT 1`,
    ).get() as { found?: number } | undefined;
    return row?.found === 1;
  } catch {
    return false;
  }
}

/**
 * Start (or, after a hot reload, re-point) the recorder and run the backfill.
 * Called beside `ensureTraceComfyBridge` when the GPU worker starts; the
 * subscriber key is stable, so a reload replaces the callback rather than
 * adding a second one, and the socket reconnects for it only while any job
 * is active (the trace bridge's own rule).
 */
export function ensureLabFlightRecorder(options: { readonly deadLetter?: DeadLetter } = {}): void {
  const state = recorderState();
  if (options.deadLetter) {
    state.deadLetter = options.deadLetter;
    setLabFlightSealDeadLetter(options.deadLetter);
  }
  try {
    backfillLabFlightFromTrace();
  } catch (error) {
    fail("lab-flight.backfill", error);
  }
  pruneFlightRecordBudget(Date.now(), { force: true });
  subscribeComfyEvents({
    onMessage: (message) => { recordLabFlightMessage(message); },
    shouldReconnect: hasActiveGpuWork,
  }, SUBSCRIBER_KEY);
}
