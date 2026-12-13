/**
 * THE LAB FLIGHT RECORD: WHAT ONE EVENT IS (pure, client-safe).
 *
 * THIS MODULE IS PART OF THE GPU WORKER. The flight recorder
 * (lib/lab/lab-flight-recorder-server.ts) starts with the worker and imports
 * it, so it sits in the worker's built dependency closure, and in development
 * an edit here supersedes a running worker (lib/projects/gpu-worker-host.ts).
 * Keep it to what the recorder needs to WRITE a row. Anything a page needs to
 * READ a record (merging, projecting, drawing) lives under lib/lab/viz, which
 * tests/lab-flight-worker-closure.test.mjs keeps out of the worker.
 *
 * A prompt's flight record is the ComfyUI execution messages it produced,
 * frozen in `lab_run_flight_events` so they outlive the trace table (which
 * keeps 48 hours or 5,000 rows, lib/trace/retention.ts). The table is named
 * for where it began: since 2026-09-27 it holds EVERY prompt the cockpit
 * submits (a Lab Run, a shot clip, a still), keyed by the prompt id in its
 * `run_id` column (a Lab Run's and a shot clip's prompt id is its Run id).
 * Every row names its SOURCE and its CLOCK:
 *
 *   live            written through by the Lab flight recorder as each message
 *                   reached the cockpit, every `progress` included (the trace
 *                   bridge throttles progress to one per 180 ms and never
 *                   stores it; the recorder is its own subscriber and does
 *                   neither).
 *   trace-backfill  copied once from `cockpit_trace_events` for a Run the live
 *                   recorder did not see start. Node spans only: the trace
 *                   never stored a step.
 *   trace           read straight from the trace table by a GET, never
 *                   written; the provisional projection, which expires.
 *
 *   clock "cockpit" the cockpit host's wall clock (`Date.now()`) when the
 *                   message reached the cockpit. A trace row's `ts` is the
 *                   same clock, stamped in the same handler. ComfyUI's own
 *                   `timestamp`, where a message carries one, is kept beside
 *                   it in the payload as `comfyTimestamp`, never substituted.
 *
 * Nothing here composes, rewrites or adds a word to a render. It reads what
 * ComfyUI said and keeps it.
 */

export const LAB_FLIGHT_ROW_CAP = 5_000;
/**
 * THE ROW BUDGET FOR EVERY PROMPT THAT IS NOT A LAB RUN (2026-09-27). The
 * recorder keeps every ComfyUI prompt the cockpit submits now (a shot clip, a
 * still, a library view), each capped at LAB_FLIGHT_ROW_CAP like a Lab Run.
 * Measured 2026-09-27 on a synthetic record shaped like a two-stage LTX clip
 * (45 nodes, 8 + 3 steps, the recorder's own payloads, this table's indexes,
 * vacuumed): 162 rows a clip at 251 bytes a row, about 40 KB, near a clip
 * receipt's ~29 KB. So this budget is about 100 MB and 2,500 clips, two to
 * three months of rendering at the pace of 2026-09. Above it the OLDEST whole
 * records that are not a Lab Run's are removed, never part of one and never a
 * Lab Run's, down to 90% of it; each prompt's seal (lab_run_flight_seals: its
 * history timestamps, load lines and memory series, a few KB) is kept.
 */
export const LAB_FLIGHT_OTHER_ROW_BUDGET = 400_000;
export const LAB_FLIGHT_BUDGET_FLOOR = 0.9;
/** A prompt id the cockpit submits: a UUID, as the table's check requires. */
export const LAB_FLIGHT_PROMPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Rows held back from the cap for the messages that END a prompt (success,
 * error, interruption and ComfyUI's "nothing is executing"), so a record that
 * fills up still says how the prompt ended and when its last node stopped.
 */
export const LAB_FLIGHT_END_RESERVE = 4;
export const LAB_FLIGHT_CLOCK = "cockpit";

/** The row count an event may be written below: the whole cap for an ending, the cap less the reserve otherwise. */
export function labFlightRowLimit(event: { readonly type: string; readonly nodeId: string | null }): number {
  const ends = event.type === "execution_success" || event.type === "execution_error"
    || event.type === "execution_interrupted" || (event.type === "executing" && event.nodeId === null);
  return ends ? LAB_FLIGHT_ROW_CAP : LAB_FLIGHT_ROW_CAP - LAB_FLIGHT_END_RESERVE;
}

export type LabFlightSource = "live" | "trace-backfill" | "trace";

/** The ComfyUI message types the recorder keeps (every execution message; `status` has no prompt). */
export const LAB_FLIGHT_TYPES = Object.freeze([
  "execution_start",
  "execution_cached",
  "executing",
  "progress",
  "progress_state",
  "executed",
  "execution_success",
  "execution_error",
  "execution_interrupted",
] as const);

export type LabFlightType = (typeof LAB_FLIGHT_TYPES)[number];

export interface LabFlightEvent {
  /** Order of arrival within the Run's record (dense from 0). */
  readonly seq: number;
  /** Epoch milliseconds on `clock`. */
  readonly tMs: number;
  readonly clock: string;
  readonly type: string;
  readonly nodeId: string | null;
  readonly value: number | null;
  readonly max: number | null;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly source: LabFlightSource;
}

/** An event before the store numbers it. */
export type LabFlightEventDraft = Omit<LabFlightEvent, "seq">;

/**
 * The trace kinds that carry a Comfy execution message for a prompt, and the
 * message type each one recorded. `comfy.executing` rows are the trace's
 * de-duplicated node starts (lib/trace/runtime.ts `recordComfyMessage`).
 */
export const LAB_FLIGHT_TRACE_KINDS: Readonly<Record<string, LabFlightType>> = Object.freeze({
  "comfy.execution_start": "execution_start",
  "comfy.cached": "execution_cached",
  "comfy.executing": "executing",
  "comfy.executed": "executed",
  "comfy.success": "execution_success",
  "comfy.error": "execution_error",
  "comfy.interrupted": "execution_interrupted",
});

const RECORDED = new Set<string>(LAB_FLIGHT_TYPES);
const OUTPUT_JSON_MAX = 4_096;
const MESSAGE_MAX = 2_000;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function id(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clip(value: unknown, max: number): string | null {
  return typeof value === "string" ? value.slice(0, max) : null;
}

function nodeList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(id).filter((node): node is string => node !== null) : [];
}

/** The prompt id a Comfy WebSocket message is about, or null. */
export function comfyMessagePromptId(message: unknown): string | null {
  const data = object(object(message)?.data);
  return data ? id(data.prompt_id) : null;
}

/**
 * The per-prompt memory `progress_state` needs: ComfyUI sends EVERY non-pending
 * node's state on every start, step and finish, so a raw copy is ~9 KB a
 * message and hundreds of messages a Run. The recorder keeps what CHANGED
 * against the previous message for the same prompt; the first message a
 * recorder sees for a prompt is kept whole and marked `full`.
 */
export type LabFlightNodeStates = ReadonlyMap<string, string>;

export interface NormalizedComfyMessage {
  readonly promptId: string;
  readonly event: LabFlightEventDraft;
  /** Present for progress_state: the memory to keep for the next one. */
  readonly nodeStates?: Map<string, string>;
  /** True for the three messages after which ComfyUI sends nothing more for the prompt. */
  readonly terminal: boolean;
}

/**
 * One Comfy WebSocket message as a flight event, or null when it is not an
 * execution message about a prompt. `tMs` is when it reached the cockpit.
 */
export function normalizeComfyMessage(
  message: unknown,
  tMs: number,
  previousStates?: LabFlightNodeStates,
): NormalizedComfyMessage | null {
  const type = object(message)?.type;
  if (typeof type !== "string" || !RECORDED.has(type)) return null;
  const data = object(object(message)?.data);
  if (!data) return null;
  const promptId = id(data.prompt_id);
  if (!promptId) return null;
  const payload: Record<string, unknown> = {};
  const comfyTimestamp = finite(data.timestamp);
  if (comfyTimestamp !== null) payload.comfyTimestamp = comfyTimestamp;
  let nodeId: string | null = null;
  let value: number | null = null;
  let max: number | null = null;
  let nodeStates: Map<string, string> | undefined;

  switch (type) {
    case "executing":
    case "executed": {
      nodeId = id(data.node);
      const display = id(data.display_node);
      if (display && display !== nodeId) payload.displayNode = display;
      if (type === "executed") {
        let text = "null";
        try { text = JSON.stringify(data.output ?? null); } catch { /* not JSON: kept as its size only */ }
        if (text.length <= OUTPUT_JSON_MAX) payload.output = JSON.parse(text) as unknown;
        else { payload.outputTruncated = true; payload.outputBytes = text.length; }
      }
      break;
    }
    case "progress":
      nodeId = id(data.node);
      value = finite(data.value);
      max = finite(data.max);
      break;
    case "progress_state": {
      const nodes = object(data.nodes) ?? {};
      const changed: Record<string, unknown> = {};
      nodeStates = new Map(previousStates ?? []);
      for (const [key, raw] of Object.entries(nodes)) {
        const entry = object(raw);
        if (!entry) continue;
        const state = typeof entry.state === "string" ? entry.state : null;
        const v = finite(entry.value);
        const m = finite(entry.max);
        const signature = `${v}|${m}|${state}`;
        if (previousStates && previousStates.get(key) === signature) continue;
        nodeStates.set(key, signature);
        const record: Record<string, unknown> = { value: v, max: m, state };
        const display = id(entry.display_node_id);
        const parent = id(entry.parent_node_id);
        const real = id(entry.real_node_id);
        if (display && display !== key) record.displayNodeId = display;
        if (parent) record.parentNodeId = parent;
        if (real && real !== key) record.realNodeId = real;
        changed[key] = record;
      }
      payload.full = previousStates === undefined;
      payload.nodes = changed;
      break;
    }
    case "execution_cached":
      payload.nodes = nodeList(data.nodes);
      break;
    case "execution_error":
      nodeId = id(data.node_id);
      payload.nodeType = clip(data.node_type, 200);
      payload.exceptionType = clip(data.exception_type, 200);
      payload.exceptionMessage = clip(data.exception_message, MESSAGE_MAX);
      break;
    case "execution_interrupted":
      nodeId = id(data.node_id);
      payload.nodeType = clip(data.node_type, 200);
      break;
    default:
      break;
  }

  return {
    promptId,
    event: { tMs, clock: LAB_FLIGHT_CLOCK, type, nodeId, value, max, payload, source: "live" },
    ...(nodeStates ? { nodeStates } : {}),
    terminal: type === "execution_success" || type === "execution_error" || type === "execution_interrupted",
  };
}

export interface LabFlightTraceRow {
  readonly ts: string;
  readonly kind: string;
  readonly nodeId: string | null;
  readonly message: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

/** One trace row as a flight event (the trace kept no step, value or max). */
export function flightEventFromTraceRow(row: LabFlightTraceRow, source: "trace-backfill" | "trace"): LabFlightEventDraft | null {
  const type = LAB_FLIGHT_TRACE_KINDS[row.kind];
  const tMs = Date.parse(row.ts);
  if (!type || !Number.isFinite(tMs)) return null;
  const payload: Record<string, unknown> = {};
  if (type === "execution_cached") payload.nodes = nodeList(row.meta.nodes);
  if (type === "execution_error") {
    payload.nodeType = clip(row.meta.classType, 200);
    payload.exceptionMessage = clip(row.message, MESSAGE_MAX);
  }
  return {
    tMs,
    clock: LAB_FLIGHT_CLOCK,
    type,
    nodeId: type === "executing" && !row.nodeId ? null : row.nodeId,
    value: null,
    max: null,
    payload,
    source,
  };
}
