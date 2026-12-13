import "server-only";

import { readLabRun } from "@/lib/lab/lab-store";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { GenerationReceiptProjection } from "@/lib/receipts/types";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { TRACE_EVENT_LIMIT, TRACE_EVENT_TTL_MS } from "@/lib/trace/retention";
import {
  LAB_FLIGHT_CLOCK,
  LAB_FLIGHT_END_RESERVE,
  LAB_FLIGHT_ROW_CAP,
  LAB_FLIGHT_TRACE_KINDS,
  flightEventFromTraceRow,
  type LabFlightEvent,
  type LabFlightSource,
} from "@/lib/lab/lab-flight-events";
import type { LabFlightSealHistoryMessage, LabFlightSealLogLine } from "@/lib/lab/lab-flight-seal";
import type { TorchAllocatorSeries } from "@/lib/comfy/torch-allocator-watch";
import { mergeLabFlightSources, type LabFlightMergedSource } from "@/lib/lab/viz/flight-events";
import {
  checkFlightAgainstReceipt,
  flightCoverage,
  flightGaps,
  projectLabFlightSpans,
  receiptComfyWindow,
  type LabFlightCoverage,
  type LabFlightGraphLike,
  type LabFlightProjection,
  type LabFlightSpan,
  type LabFlightWindowCheck,
  type LabReceiptComfyWindow,
} from "@/lib/lab/viz/flight-spans";

/**
 * READ ONE RUN'S FLIGHT RECORD (GET /api/lab/runs/[id]/flight).
 *
 * A Lab Run, or (since 2026-09-27) any Run with a receipt, a shot clip
 * included: the flight recorder keeps every prompt the cockpit submits, keyed
 * by the prompt id, and the Run names its prompt (`cockpit_jobs.prompt_id`;
 * a Lab Run's and a clip's prompt id is its Run id). The same states and the
 * same labels either way; `runKind` says which.
 *
 * A read: it opens the database read-only and writes nothing, not even the
 * backfill (that runs when the GPU worker starts). It returns, in order of
 * preference:
 *
 *   sealed      the frozen record (`lab_run_flight_events`) with the message
 *               that ended the prompt, its start, and every node the graph
 *               had to run (executed or cached);
 *   recording   the frozen record of a Run still executing;
 *   incomplete  a frozen record that is not whole: it stops before the prompt
 *               ended, it never heard `execution_start`, a node the graph had
 *               to run never appears in it, or it reached its row cap
 *               (`gaps` says which);
 *   provisional no frozen record yet: a projection from the trace table's rows,
 *               labelled with when the oldest of them is pruned;
 *   none        nothing recorded for this Run.
 *
 * Each span carries the class type the Run's own receipt names for its node.
 * The whole is checked two ways, and they answer different questions: the ENDS
 * check compares the span sum with the ComfyUI window the receipt brackets
 * (it sees the record's two ends and the latency between them, and cannot see
 * a lost node, whose time a neighbour's span absorbs); the COVERAGE check asks
 * whether every node the executed graph had to run is in the record.
 */

export type LabFlightRecordState = "sealed" | "recording" | "incomplete" | "provisional" | "none";

export interface LabFlightRecordSpan extends LabFlightSpan {
  /** The node's class type in the Run's executed (or submitted) graph; null for a node the graph does not list. */
  readonly classType: string | null;
  readonly title: string | null;
}

/** What ComfyUI itself said about the prompt, sealed when it settled (lib/lab/lab-flight-seal-server.ts). */
export interface LabFlightSealRecord {
  readonly outcome: "sealed" | "partial" | "unavailable";
  readonly sealedAt: string;
  readonly trigger: string;
  /** ComfyUI's status_str and its status messages, each with ComfyUI's OWN epoch-ms timestamp. */
  readonly historyStatus: string | null;
  readonly history: readonly LabFlightSealHistoryMessage[];
  /** The log ring's kept lines: `t` as ComfyUI wrote it (naive local), `tMs` as it was read. */
  readonly log: readonly LabFlightSealLogLine[];
  readonly logOffsetMinutes: number | null;
  readonly logBasis: string | null;
  /** The torch allocator series (reserved / active MiB), or null when no status poll sampled it. */
  readonly torch: (TorchAllocatorSeries & { readonly window?: string; readonly bucketsOutsideWindow?: number }) | null;
  readonly notes: readonly string[];
  readonly provenance: string;
}

export interface LabFlightRecord {
  readonly runId: string;
  /** A Lab Run, or a production Run (a shot clip, a still) read through its receipt. */
  readonly runKind: "lab" | "production";
  /** The ComfyUI prompt the record is keyed by. */
  readonly promptId: string;
  readonly runStatus: string;
  readonly record: LabFlightRecordState;
  readonly source: LabFlightMergedSource;
  /** One line a page can show beside the record: where it came from, and when it goes. */
  readonly label: string;
  readonly provenance: string;
  /** For a provisional record: when the trace table prunes its oldest row (sooner if the table fills). */
  readonly expiresAt: string | null;
  readonly clock: string;
  readonly t0: string | null;
  readonly events: number;
  /** The record reached its cap: later steps and node starts were not written (the prompt's end still was). */
  readonly capped: boolean;
  readonly projection: Omit<LabFlightProjection, "spans"> & { readonly spans: readonly LabFlightRecordSpan[] };
  readonly receiptWindow: LabReceiptComfyWindow | null;
  /** The ends check: span sum against the receipt's window (see flight-spans.ts). */
  readonly check: LabFlightWindowCheck | null;
  /** The coverage check: every node the graph had to run, executed or cached. */
  readonly coverage: LabFlightCoverage;
  /** Why this record is not whole; empty when nothing says so. */
  readonly gaps: readonly string[];
  /** The seal at settle, or null when this prompt was never sealed (before 2026-09-27, or still running). */
  readonly seal: LabFlightSealRecord | null;
}

interface FlightDbRow {
  seq: number;
  t_ms: number;
  clock: string;
  type: string;
  node_id: string | null;
  value: number | null;
  max: number | null;
  payload_json: string;
  source: string;
}

interface TraceDbRow {
  ts: string;
  kind: string;
  node_id: string | null;
  message: string;
  meta_json: string;
}

function parseObject(text: string | null | undefined): Record<string, unknown> {
  try {
    const value = JSON.parse(text ?? "{}") as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

function frozenRows(runId: string): LabFlightEvent[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT seq, t_ms, clock, type, node_id, value, max, payload_json, source
         FROM lab_run_flight_events WHERE run_id = ? ORDER BY seq`,
    ).all(runId)) as FlightDbRow[] | null;
    return (rows ?? []).map((row) => ({
      seq: Number(row.seq),
      tMs: Number(row.t_ms),
      clock: row.clock,
      type: row.type,
      nodeId: row.node_id,
      value: row.value === null ? null : Number(row.value),
      max: row.max === null ? null : Number(row.max),
      payload: parseObject(row.payload_json),
      source: row.source as LabFlightSource,
    }));
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

function traceRows(runId: string): { readonly events: LabFlightEvent[]; readonly oldest: string | null } {
  const kinds = Object.keys(LAB_FLIGHT_TRACE_KINDS);
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT ts, kind, node_id, message, meta_json FROM cockpit_trace_events
        WHERE prompt_id = ? AND kind IN (${kinds.map(() => "?").join(", ")})
        ORDER BY ts, rowid`,
    ).all(runId, ...kinds)) as TraceDbRow[] | null;
    const events: LabFlightEvent[] = [];
    for (const row of rows ?? []) {
      const event = flightEventFromTraceRow(
        { ts: row.ts, kind: row.kind, nodeId: row.node_id, message: row.message, meta: parseObject(row.meta_json) },
        "trace",
      );
      if (event) events.push({ ...event, seq: events.length });
    }
    return { events, oldest: rows?.[0]?.ts ?? null };
  } catch (error) {
    if (missingTable(error)) return { events: [], oldest: null };
    throw error;
  }
}

function receiptGraph(receipt: GenerationReceiptProjection): LabFlightGraphLike & Record<string, unknown> {
  const payloadOf = (link: "executed-graph" | "submitted-graph") => {
    const payload = receipt.links?.[link]?.latestEvent?.payload;
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : null;
  };
  for (const candidate of [payloadOf("executed-graph")?.graph, payloadOf("submitted-graph")?.graph, payloadOf("submitted-graph")?.candidateGraph]) {
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) return candidate as LabFlightGraphLike & Record<string, unknown>;
  }
  return {};
}

function describeNode(graph: Record<string, unknown>, nodeId: string): { classType: string | null; title: string | null } {
  const node = graph[nodeId] as { class_type?: unknown; _meta?: { title?: unknown } } | undefined;
  return {
    classType: typeof node?.class_type === "string" ? node.class_type : null,
    title: typeof node?._meta?.title === "string" ? node._meta.title : null,
  };
}

interface SealDbRow {
  outcome: string;
  sealed_at: string;
  trigger: string;
  history_status: string | null;
  history_json: string;
  log_json: string;
  log_offset_minutes: number | null;
  log_basis: string | null;
  torch_json: string | null;
  notes_json: string;
}

function parseArray<T>(text: string | null | undefined): T[] {
  try {
    const value = JSON.parse(text ?? "[]") as unknown;
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
}

export const LAB_FLIGHT_SEAL_PROVENANCE =
  "Read from ComfyUI when the prompt settled, before anything could restart it: /history's status messages on ComfyUI's own clock, the log ring's model-load, sampler-bar and \"Prompt executed in\" lines (every other line dropped unread), and the torch allocator series the status polls sampled.";

function sealRow(promptId: string): LabFlightSealRecord | null {
  try {
    const row = readExistingCockpitDb((db) => db.prepare(
      `SELECT outcome, sealed_at, trigger, history_status, history_json, log_json, log_offset_minutes, log_basis, torch_json, notes_json
         FROM lab_run_flight_seals WHERE prompt_id = ?`,
    ).get(promptId)) as SealDbRow | null | undefined;
    if (!row) return null;
    let torch: LabFlightSealRecord["torch"] = null;
    try { torch = row.torch_json ? JSON.parse(row.torch_json) as LabFlightSealRecord["torch"] : null; } catch { torch = null; }
    return {
      outcome: row.outcome as LabFlightSealRecord["outcome"],
      sealedAt: row.sealed_at,
      trigger: row.trigger,
      historyStatus: row.history_status,
      history: parseArray<LabFlightSealHistoryMessage>(row.history_json),
      log: parseArray<LabFlightSealLogLine>(row.log_json),
      logOffsetMinutes: row.log_offset_minutes === null ? null : Number(row.log_offset_minutes),
      logBasis: row.log_basis,
      torch,
      notes: parseArray<string>(row.notes_json),
      provenance: LAB_FLIGHT_SEAL_PROVENANCE,
    };
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/**
 * One prompt's seal alone (a read): what Machine mode's Pool reads for a
 * window, without the flight record, the receipt or the graph around it.
 */
export function readLabFlightSeal(promptId: string): LabFlightSealRecord | null {
  return sealRow(promptId);
}

export interface LabFlightTorchSpan {
  readonly promptId: string;
  readonly sealedAt: string;
  /** The first and last torch sample the seal kept (the cockpit's clock), from its first and last bucket. */
  readonly firstMs: number;
  readonly lastMs: number;
}

/**
 * Every seal that kept a torch allocator series, with the span it covers,
 * oldest first (a read). The span is taken by the database from the series'
 * first and last bucket, so listing never parses a series.
 */
export function listLabFlightTorchSpans(): LabFlightTorchSpan[] {
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      `SELECT prompt_id, sealed_at,
              json_extract(torch_json, '$.buckets[0].t0Ms') AS first_ms,
              json_extract(torch_json, '$.buckets[#-1].t1Ms') AS last_ms
         FROM lab_run_flight_seals
        WHERE torch_json IS NOT NULL
        ORDER BY sealed_at, prompt_id`,
    ).all()) as { prompt_id: string; sealed_at: string; first_ms: number | null; last_ms: number | null }[] | null;
    return (rows ?? []).flatMap((row) => (typeof row.first_ms === "number" && typeof row.last_ms === "number"
      ? [{ promptId: row.prompt_id, sealedAt: row.sealed_at, firstMs: Number(row.first_ms), lastMs: Number(row.last_ms) }]
      : []));
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

const ACTIVE_STATUSES = new Set(["admitting", "queued", "claimed", "running"]);

/** The Run a flight record is read for: a Lab Run, or any Run with a receipt. Null when there is neither. */
function flightRun(runId: string): { readonly kind: "lab" | "production"; readonly status: string; readonly promptId: string; readonly receipt: GenerationReceiptProjection } | null {
  const lab = readLabRun(runId);
  const receipt = readGenerationReceipt(runId);
  if (lab) return { kind: "lab", status: lab.status, promptId: receipt.run?.promptId ?? runId, receipt };
  if (!receipt.run) return null;
  return { kind: "production", status: receipt.run.status, promptId: receipt.run.promptId ?? runId, receipt };
}

export function readLabFlight(runId: string): LabFlightRecord | null {
  const run = flightRun(runId);
  if (!run) return null;
  const promptId = run.promptId;
  const frozen = frozenRows(promptId);
  let merged: { readonly events: readonly LabFlightEvent[]; readonly source: LabFlightMergedSource };
  let expiresAt: string | null = null;
  let projection: LabFlightProjection;
  let traced = false;
  if (frozen.length > 0) {
    merged = mergeLabFlightSources(frozen);
    projection = projectLabFlightSpans(merged.events);
  } else {
    const trace = traceRows(promptId);
    merged = mergeLabFlightSources(trace.events);
    projection = projectLabFlightSpans(merged.events);
    traced = trace.events.length > 0;
    if (trace.oldest) {
      const oldest = Date.parse(trace.oldest);
      if (Number.isFinite(oldest)) expiresAt = new Date(oldest + TRACE_EVENT_TTL_MS).toISOString();
    }
  }

  const receipt = run.receipt;
  const graph = receiptGraph(receipt);
  const receiptWindow = receiptComfyWindow(receipt.history ?? []);
  const capped = frozen.length >= LAB_FLIGHT_ROW_CAP - LAB_FLIGHT_END_RESERVE;
  const coverage = flightCoverage(projection, graph);
  const gaps = flightGaps(projection, coverage, capped);
  /* A Run still executing is recording, not incomplete: its end has not happened yet. */
  const stillRunning = projection.outcome === "open" && ACTIVE_STATUSES.has(run.status);
  const record: LabFlightRecordState = frozen.length > 0
    ? (stillRunning ? "recording" : gaps.length > 0 ? "incomplete" : "sealed")
    : traced ? "provisional" : "none";

  const label = record === "provisional"
    ? `provisional · expires ${expiresAt}${gaps.length > 0 ? " · incomplete" : ""}`
    : record === "none"
      ? "no timeline recorded"
      : `flight record · ${merged.source}${record === "incomplete" ? " · incomplete" : record === "recording" ? " · recording" : ""}`;
  const whole = gaps.length === 0 ? "" : ` Not whole: ${gaps.join("; ")}.`;
  const provenance = record === "provisional"
    ? `Projected from the trace table's rows for this prompt. Node spans only (the trace never stored a step). The trace table prunes rows older than ${TRACE_EVENT_TTL_MS / 3_600_000} hours, and sooner once it holds ${TRACE_EVENT_LIMIT} rows; this record freezes when the GPU worker next starts.${whole}`
    : record === "none"
      ? "Neither the flight recorder nor the trace table holds a message for this Run's prompt."
      : merged.source === "live"
        ? gaps.length === 0
          ? "Written by the flight recorder as each ComfyUI message reached the cockpit: its start, every node the graph had to run, and every sampler step ComfyUI reported."
          : `Written by the flight recorder as each ComfyUI message reached the cockpit.${whole}`
        : merged.source === "trace-backfill"
          ? `Copied from the trace table before its rows expired. Node spans only: the trace never stored a step.${whole}`
          : `The trace table's rows before the flight recorder joined, then the recorder's own.${whole}`;

  return {
    runId,
    runKind: run.kind,
    promptId,
    runStatus: run.status,
    record,
    source: merged.source,
    label,
    provenance,
    expiresAt,
    clock: LAB_FLIGHT_CLOCK,
    t0: projection.t0 === null ? null : new Date(projection.t0).toISOString(),
    events: merged.events.length,
    capped,
    projection: {
      ...projection,
      spans: projection.spans.map((span) => ({ ...span, ...describeNode(graph, span.nodeId) })),
    },
    receiptWindow,
    check: checkFlightAgainstReceipt(projection, receiptWindow),
    coverage,
    gaps,
    seal: sealRow(promptId),
  };
}
