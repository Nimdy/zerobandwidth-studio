import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync, renameSync, statSync, writeSync } from "node:fs";
import path from "node:path";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { servedBuildIdentity } from "@/lib/system/build-identity";
import type { DirectorConversationMessage } from "./conversation-types";
import { DIRECTOR_TRACE_SINK_KEY, type DirectorTraceNote, type DirectorTraceSink } from "./turn-trace-hook";
import {
  DIRECTOR_TRACE_MAX_EVENTS, DIRECTOR_TURN_TRACE_SCHEMA, decodeDirectorTraceEvent, type DirectorTraceBuild, type DirectorTraceEvent, type DirectorTraceOrigin,
  type DirectorTraceState, type DirectorTraceSummary, type DirectorTraceSurface, type DirectorTurnTrace, type DirectorTurnTraceRow,
} from "./turn-trace";
import { directorTraceEventFrom, directorTurnProjection, type DirectorTraceDraftEvent } from "./turn-trace-projection";

/**
 * THE DIRECTOR TURN RECORDER (`director-turn-trace-v1`; docs/DIRECTOR_GLASS_BOX.md).
 *
 * A route opens a recorder for one Director turn and runs the turn inside it (`runDirectorTurnTrace`). While it runs:
 *   - owners note what they decided through `directorTraceNote` (`turn-trace-hook.ts`); the sink installed here files
 *     each note under the turn the call runs in (AsyncLocalStorage), and ignores notes made outside any turn;
 *   - the route notes its own boundaries (`note`), including the progress phases it already records.
 * When the route answers, `finish` appends the projection of what the turn stored (`turn-trace-projection.ts`) and
 * writes the trace once. The row was inserted at the start as "running", so a turn whose server died reads as
 * "abandoned", never as complete.
 *
 * OBSERVATION ONLY. Nothing here is read by a route, a check, a model context or a hash. Every write is in its own
 * try/catch and a failure is logged once and dropped: a trace that could not be written never fails a turn. The cost
 * is measured per turn (`capture.overheadMs`: the recorder's own time, hooks and writes included).
 *
 * BOUNDS. ≤ 200 events a turn (the rest counted), scalar data cut to 240 characters, ≤ 24 refs an event; a note repeated
 * with the same content is counted, not stored twice. Retention: 30 days and the newest 4,000 turns, pruned on the first
 * write of a process and every 25th write after it.
 *
 * ORIGIN. "production" unless the process says otherwise (`ZB_DIRECTOR_TRACE_ORIGIN=evaluation|experiment`, set by an
 * isolated evaluation or live-check instance) or the request does (`x-zb-trace-origin`). The page lists production
 * turns by default and labels the others.
 *
 * OFF SWITCH. `ZB_DIRECTOR_TURN_TRACE=off` records nothing: used to measure overhead against the same build.
 */

export const DIRECTOR_TRACE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const DIRECTOR_TRACE_RETENTION_ROWS = 4000;
/** A "running" row older than this, not held by this process, reads as abandoned. */
export const DIRECTOR_TRACE_ABANDONED_MS = 20 * 60 * 1000;
export const DIRECTOR_TRACE_ORIGIN_HEADER = "x-zb-trace-origin";

/* The table is created with the rest of the schema (`lib/server/sqlite.ts`). */
const db = () => cockpitDb();
let warned = false;
function swallow(error: unknown) {
  if (!warned) { warned = true; console.error("The Director turn trace could not be written (further failures are not logged)", error); }
}

export function directorTraceEnabled(): boolean {
  return process.env.ZB_DIRECTOR_TURN_TRACE !== "off";
}
export function directorTraceOrigin(header: string | null | undefined): DirectorTraceOrigin {
  const value = (header?.trim() || process.env.ZB_DIRECTOR_TRACE_ORIGIN || "").trim().toLowerCase();
  return value === "evaluation" || value === "experiment" ? value : "production";
}

/* ── the live bus: what the page's stream sends ────────────────────────────────────────────────────────────────── */

export type DirectorTraceBusMessage =
  | { readonly id: number; readonly type: "event"; readonly traceId: string; readonly projectId: string | null; readonly origin: DirectorTraceOrigin; readonly event: DirectorTraceEvent }
  | { readonly id: number; readonly type: "turn"; readonly traceId: string; readonly projectId: string | null; readonly origin: DirectorTraceOrigin; readonly row: DirectorTurnTraceRow };
type BusListener = (message: DirectorTraceBusMessage) => void;
interface Bus { seq: number; ring: DirectorTraceBusMessage[]; listeners: Set<BusListener>; active: Map<string, Recorder>; writeMs?: number[] }
const BUS_KEY = "__zerobandwidthDirectorTraceBus";
const BUS_RING = 600;
function bus(): Bus {
  const g = globalThis as typeof globalThis & { [BUS_KEY]?: Bus };
  if (!g[BUS_KEY]) g[BUS_KEY] = { seq: 0, ring: [], listeners: new Set(), active: new Map() };
  return g[BUS_KEY]!;
}
type BusInput = { type: "event"; traceId: string; projectId: string | null; origin: DirectorTraceOrigin; event: DirectorTraceEvent }
  | { type: "turn"; traceId: string; projectId: string | null; origin: DirectorTraceOrigin; row: DirectorTurnTraceRow };
function publish(message: BusInput) {
  const b = bus();
  const full = { ...message, id: ++b.seq } as DirectorTraceBusMessage;
  b.ring.push(full);
  if (b.ring.length > BUS_RING) b.ring.splice(0, b.ring.length - BUS_RING);
  for (const listener of b.listeners) { try { listener(full); } catch { /* a slow or closed viewer never affects the turn */ } }
}
/** Subscribe to live trace messages. `after` replays what the ring still holds after that id (a reconnect's Last-Event-ID). */
export function subscribeDirectorTrace(listener: BusListener, after: number | null): { readonly unsubscribe: () => void; readonly gap: boolean; readonly latest: number } {
  const b = bus();
  let gap = false;
  if (after !== null) {
    const oldest = b.ring[0]?.id ?? b.seq + 1;
    gap = after < oldest - 1;
    for (const message of b.ring) if (message.id > after) listener(message);
  }
  b.listeners.add(listener);
  return { unsubscribe: () => { b.listeners.delete(listener); }, gap, latest: b.seq };
}

/* ── the recorder ──────────────────────────────────────────────────────────────────────────────────────────────── */

export interface DirectorTraceBegin {
  readonly surface: DirectorTraceSurface;
  readonly projectId: string | null;
  readonly origin: DirectorTraceOrigin;
  readonly requestId?: string | null;
}
export interface DirectorTraceFinish {
  readonly httpStatus: number;
  /** The response body the route returns; its user and assistant messages are projected. */
  readonly value?: unknown;
  readonly userMessage?: DirectorConversationMessage | null;
  readonly assistantMessage?: DirectorConversationMessage | null;
  readonly error?: string | null;
}

const ROUTE_OWNER = "app/api/projects/[projectId]/director/route.ts";
class Recorder {
  readonly id = randomUUID();
  readonly startedAt = new Date().toISOString();
  readonly t0 = performance.now();
  readonly events: DirectorTraceEvent[] = [];
  readonly seen = new Map<string, number>();
  dropped = 0;
  deduped = 0;
  overhead = 0;
  finished = false;
  ledgerId: string | null = null;
  attempt: number | null = null;
  userMessageId: string | null = null;
  assistantMessageId: string | null = null;
  roomPassId: string | null = null;
  build: DirectorTraceBuild | null = null;
  requestId: string | null;
  surface: DirectorTraceSurface;
  /** The finished row, held in memory from the answer until its deferred write lands (reads use it meanwhile). */
  finalRow: DirectorTurnTraceRow | null = null;
  /** The two SQLite writes' time (ms), off the response path. */
  writeMs = 0;
  /** The private diagnostic notes (raw answers, removed sentences): never in the trace, only in the sink's file. */
  readonly diagnostics: Record<string, unknown>[] = [];
  readonly begin: DirectorTraceBegin;
  constructor(begin: DirectorTraceBegin) { this.begin = begin; this.requestId = begin.requestId ?? null; this.surface = begin.surface; }

  /** Append one event (observed unless the draft says otherwise). Returns nothing a caller could act on. */
  add(draft: DirectorTraceDraftEvent, at = new Date().toISOString(), t: number | null = performance.now() - this.t0): void {
    if (this.finished && draft.basis === "observed") return;
    const key = `${draft.node}|${draft.kind}|${draft.status}|${draft.label}|${JSON.stringify(draft.data ?? null)}`;
    const previous = this.seen.get(key);
    if (previous !== undefined) {
      const row = this.events[previous];
      this.events[previous] = { ...row, count: (row.count ?? 1) + 1 };
      this.deduped += 1;
      return;
    }
    if (this.events.length >= DIRECTOR_TRACE_MAX_EVENTS) { this.dropped += 1; return; }
    const event = directorTraceEventFrom(draft, this.events.length, at, t === null ? null : Math.round(t * 1000) / 1000);
    this.seen.set(key, this.events.length);
    this.events.push(event);
    if (draft.basis === "observed") publish({ type: "event", traceId: this.id, projectId: this.begin.projectId, origin: this.begin.origin, event });
  }
  row(state: DirectorTraceState, summary: DirectorTraceSummary, finishedAt: string | null): DirectorTurnTraceRow {
    return {
      schema: DIRECTOR_TURN_TRACE_SCHEMA, id: this.id, surface: this.surface, origin: this.begin.origin, projectId: this.begin.projectId,
      requestId: this.requestId, ledgerId: this.ledgerId, attempt: this.attempt, userMessageId: this.userMessageId, assistantMessageId: this.assistantMessageId,
      roomPassId: this.roomPassId, startedAt: this.startedAt, finishedAt, durationMs: finishedAt ? Math.round((performance.now() - this.t0) * 1000) / 1000 : null,
      state, build: this.build,
      capture: { version: 1, source: "live", events: this.events.length, dropped: this.dropped, deduped: this.deduped, overheadMs: Math.round(this.overhead * 1000) / 1000 },
      summary,
    };
  }
}
const EMPTY_SUMMARY: DirectorTraceSummary = { branch: "running", path: null, routeDecision: null, routeAnswer: null, answeredFrom: null, model: null, modelInvoked: null,
  delivered: null, withheldBy: [], removed: 0, changed: null, httpStatus: null, error: null };

/* On globalThis beside the bus: a second instance of this module (a duplicated bundle, a dev reload) must read the same store
   the sink reads, or hooks would record nothing without an error (review 2026-11-29). */
const STORE_KEY = "__zerobandwidthDirectorTraceStore";
const store: AsyncLocalStorage<Recorder> = ((globalThis as Record<string, unknown>)[STORE_KEY] ??= new AsyncLocalStorage<Recorder>()) as AsyncLocalStorage<Recorder>;
/* The sink the owners' notes reach. Installed once per process; outside a recorded turn it does nothing at all. */
const sink: DirectorTraceSink = (build) => {
  const recorder = store.getStore();
  if (!recorder || recorder.finished) return;
  const started = performance.now();
  try {
    const note: DirectorTraceNote = build();
    recorder.add({ ...note, basis: "observed" });
  } catch { /* a note that cannot be built is not recorded */ }
  recorder.overhead += performance.now() - started;
};
(globalThis as Record<string, unknown>)[DIRECTOR_TRACE_SINK_KEY] = sink;

/** The handle a route holds for its turn. Every method is safe to call when tracing is off (it does nothing). */
export interface DirectorTurnTraceHandle {
  readonly id: string | null;
  note(note: Omit<DirectorTraceDraftEvent, "basis"> & { readonly basis?: DirectorTraceDraftEvent["basis"] }): void;
  bindRequest(input: { readonly requestId?: string | null; readonly ledgerId?: string | null; readonly attempt?: number | null }): void;
  bindMessages(input: { readonly userMessageId?: string | null; readonly assistantMessageId?: string | null; readonly roomPassId?: string | null }): void;
  /** The turn turned out to be a different surface than it was opened as (the Start-page idea is a first reply). */
  bindSurface(surface: DirectorTraceSurface): void;
  finish(input: DirectorTraceFinish): void;
  finished(): boolean;
  /** The request was a replay of a recorded one (the ledger's own record): no work ran, and its messages stay the original turn's. */
  replayed(): boolean;
}
const OFF: DirectorTurnTraceHandle = { id: null, note() {}, bindRequest() {}, bindMessages() {}, bindSurface() {}, finish() {}, finished: () => true, replayed: () => false };

function persistStart(recorder: Recorder) {
  try {
    const row = recorder.row("running", EMPTY_SUMMARY, null);
    db().prepare(`INSERT INTO director_turn_traces (id, started_at, finished_at, project_id, surface, origin, state, request_id, user_message_id, assistant_message_id, row_json, events_json, bytes)
      VALUES (?, ?, NULL, ?, ?, ?, 'running', ?, NULL, NULL, ?, '[]', 0)`)
      .run(recorder.id, recorder.startedAt, recorder.begin.projectId, recorder.surface, recorder.begin.origin, recorder.requestId, JSON.stringify(row));
  } catch (error) { swallow(error); }
}
let writes = 0;
/** Prune at the next write (a test or a retention check that needs the bounds applied now). */
export function directorTracePruneNext(): void { writes = 0; }
function persistFinish(recorder: Recorder, row: DirectorTurnTraceRow) {
  try {
    const events = JSON.stringify(recorder.events), rowJson = JSON.stringify(row);
    const handle = db();
    handle.prepare(`UPDATE director_turn_traces SET finished_at = ?, state = ?, surface = ?, request_id = ?, user_message_id = ?, assistant_message_id = ?, row_json = ?, events_json = ?, bytes = ?
      WHERE id = ?`).run(row.finishedAt, row.state, row.surface, row.requestId, row.userMessageId, row.assistantMessageId, rowJson, events, events.length + rowJson.length, recorder.id);
    /* Pruned on the first write of the process and every 25th after: the bounds hold within 25 turns, at a fraction of the cost. */
    if (writes++ % 25 === 0) {
      handle.prepare("DELETE FROM director_turn_traces WHERE started_at < ?").run(new Date(Date.now() - DIRECTOR_TRACE_RETENTION_MS).toISOString());
      handle.prepare(`DELETE FROM director_turn_traces WHERE id IN (SELECT id FROM director_turn_traces ORDER BY started_at DESC LIMIT -1 OFFSET ?)`).run(DIRECTOR_TRACE_RETENTION_ROWS);
    }
  } catch (error) { swallow(error); }
}

const messageOf = (value: unknown, key: "userMessage" | "assistantMessage"): DirectorConversationMessage | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = (value as Record<string, unknown>)[key];
  return row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string" ? row as DirectorConversationMessage : null;
};

/** Open a recorder for one turn. With tracing off it returns a handle that does nothing. */
export function beginDirectorTurnTrace(begin: DirectorTraceBegin): { readonly handle: DirectorTurnTraceHandle; run<T>(fn: () => Promise<T>): Promise<T> } {
  if (!directorTraceEnabled()) return { handle: OFF, run: (fn) => fn() };
  const recorder = new Recorder(begin);
  const timed = (fn: () => void) => { const started = performance.now(); try { fn(); } catch { /* observation only */ } recorder.overhead += performance.now() - started; };
  /*
   * THE WRITES ARE OFF THE RESPONSE PATH (2026-11-29, measured: ≈ 5 ms each on the Spark). The start row and the finished row
   * are written by `setImmediate` (FIFO, so the start always lands first); until the final write lands the recorder stays in
   * the active map and reads use its in-memory row and events. A process that dies in between leaves a "running" row, read
   * as abandoned, never as complete.
   */
  timed(() => { bus().active.set(recorder.id, recorder); });
  setImmediate(() => { const started = performance.now(); persistStart(recorder); recorder.writeMs += performance.now() - started; });
  void servedBuildIdentity().then(identity => { recorder.build = identity; }).catch(() => { /* the build stays unknown */ });
  const handle: DirectorTurnTraceHandle = {
    id: recorder.id,
    note: (note) => timed(() => recorder.add({ ...note, basis: note.basis ?? "observed" })),
    bindRequest: (input) => timed(() => {
      if (input.requestId !== undefined) recorder.requestId = input.requestId;
      if (input.ledgerId !== undefined) recorder.ledgerId = input.ledgerId;
      if (input.attempt !== undefined) recorder.attempt = input.attempt;
    }),
    bindSurface: (surface) => timed(() => { recorder.surface = surface; }),
    finished: () => recorder.finished,
    replayed: () => recorder.events.some(event => event.kind === "ledger.replay"),
    bindMessages: (input) => timed(() => {
      if (input.userMessageId) recorder.userMessageId = input.userMessageId;
      if (input.assistantMessageId) recorder.assistantMessageId = input.assistantMessageId;
      if (input.roomPassId) recorder.roomPassId = input.roomPassId;
    }),
    finish: (input) => timed(() => {
      if (recorder.finished) return;
      /* A replay binds no message: the original turn that did the work stays the one its messages lead to (review 2026-11-29). */
      const replay = recorder.events.some(event => event.kind === "ledger.replay");
      const user = replay ? null : input.userMessage ?? messageOf(input.value, "userMessage"), assistant = replay ? null : input.assistantMessage ?? messageOf(input.value, "assistantMessage");
      if (user) recorder.userMessageId = user.id;
      if (assistant) { recorder.assistantMessageId = assistant.id; if (assistant.roomPassId) recorder.roomPassId = assistant.roomPassId; }
      /* A first-conversation reply is the first reply, however it was reached (the Start-page idea or a first typed message). */
      if (assistant?.conversation?.reading?.provenance?.path === "first-conversation" && recorder.surface === "project-conversation") recorder.surface = "first-reply";
      const projection = directorTurnProjection(user, assistant);
      const at = new Date().toISOString(), t = performance.now() - recorder.t0;
      for (const draft of projection.events) recorder.add(draft, at, t);
      const valueError = input.value && typeof input.value === "object" && typeof (input.value as { error?: unknown }).error === "string" ? (input.value as { error: string }).error : null;
      const error = input.error ?? valueError;
      const refused = input.httpStatus >= 400 && input.httpStatus < 500;
      if (refused && error) recorder.add({ node: "owner", kind: "owner.refused", status: "rejected", basis: "recorded", owner: ROUTE_OWNER, label: error.slice(0, 400), data: { httpStatus: input.httpStatus } }, at, t);
      if (input.httpStatus >= 500 || input.error) recorder.add({ node: "intake", kind: "turn.failed", status: "failed", basis: "observed", owner: ROUTE_OWNER,
        label: (error ?? "The turn failed.").slice(0, 400), data: { httpStatus: input.httpStatus } }, at, t);
      const summary: DirectorTraceSummary = { ...projection.summary, httpStatus: input.httpStatus, error: error ? error.slice(0, 400) : projection.summary.error,
        branch: replay ? "replay" : refused && !assistant ? "refused" : input.error && !assistant ? "error" : projection.summary.branch };
      flushDiagnostics(recorder, { httpStatus: input.httpStatus, userMessageId: recorder.userMessageId, assistantMessageId: recorder.assistantMessageId,
        delivered: assistant ? assistant.text : null, error });
      recorder.finished = true;
      const row = recorder.row(input.httpStatus >= 500 || (input.error && !assistant) ? "failed" : "complete", summary, at);
      const final = { ...row, capture: { ...row.capture, overheadMs: Math.round((recorder.overhead + (performance.now() - t - recorder.t0)) * 1000) / 1000 } };
      recorder.finalRow = final;
      publish({ type: "turn", traceId: recorder.id, projectId: recorder.begin.projectId, origin: recorder.begin.origin, row: final });
      setImmediate(() => {
        const started = performance.now();
        persistFinish(recorder, final);
        recorder.writeMs += performance.now() - started;
        const ring = bus().writeMs ??= [];
        ring.push(recorder.writeMs);
        if (ring.length > 200) ring.splice(0, ring.length - 200);
        bus().active.delete(recorder.id);
      });
    }),
  };
  return { handle, run: (fn) => store.run(recorder, fn) };
}

/* ── readers (read-only; nothing here starts work) ─────────────────────────────────────────────────────────────── */

interface TraceRowDb { id: string; started_at: string; state: string; row_json: string; events_json?: string }
function decodeRow(row: TraceRowDb, withEvents: boolean): DirectorTurnTrace | DirectorTurnTraceRow | null {
  try {
    const value = JSON.parse(row.row_json) as DirectorTurnTraceRow;
    if (value?.schema !== DIRECTOR_TURN_TRACE_SCHEMA || value.id !== row.id) return null;
    const live = bus().active.get(row.id);
    /* A finished turn whose deferred write has not landed yet reads from memory. */
    if (live?.finalRow) {
      const base: DirectorTurnTraceRow = live.finalRow;
      return withEvents ? { ...base, events: live.events.map(decodeDirectorTraceEvent).filter((event): event is DirectorTraceEvent => !!event) } : base;
    }
    const state: DirectorTraceState = row.state === "running" && !live && Date.now() - Date.parse(row.started_at) > DIRECTOR_TRACE_ABANDONED_MS ? "abandoned" : row.state as DirectorTraceState;
    const base: DirectorTurnTraceRow = { ...value, state };
    if (!withEvents) return base;
    const active = bus().active.get(row.id);
    const raw = active ? active.events : JSON.parse(row.events_json ?? "[]") as unknown[];
    const events = (Array.isArray(raw) ? raw : []).map(decodeDirectorTraceEvent).filter((event): event is DirectorTraceEvent => !!event);
    return { ...base, events };
  } catch { return null; }
}

export interface DirectorTraceListQuery {
  readonly projectId?: string | null;
  /** "machine": turns with no project (the header chat with none open). */
  readonly scope?: "project" | "machine" | "all";
  readonly surface?: DirectorTraceSurface | null;
  readonly origin?: DirectorTraceOrigin | "any" | null;
  readonly state?: DirectorTraceState | null;
  /** Cursor: turns that started strictly before this ISO time. */
  readonly before?: string | null;
  readonly limit?: number;
}
export const DIRECTOR_TRACE_LIST_MAX = 100;
/** Captured turns, newest first, filtered and bounded. */
export function listDirectorTurnTraces(query: DirectorTraceListQuery): { readonly rows: DirectorTurnTraceRow[]; readonly next: string | null } {
  const limit = Math.max(1, Math.min(DIRECTOR_TRACE_LIST_MAX, Math.floor(query.limit ?? 50)));
  const where: string[] = [], args: unknown[] = [];
  if (query.projectId) { where.push("project_id = ?"); args.push(query.projectId); }
  else if (query.scope === "machine") where.push("project_id IS NULL");
  if (query.surface) { where.push("surface = ?"); args.push(query.surface); }
  if (query.origin && query.origin !== "any") { where.push("origin = ?"); args.push(query.origin); }
  else if (!query.origin) { where.push("origin = 'production'"); }
  if (query.state && query.state !== "abandoned") { where.push("state = ?"); args.push(query.state); }
  if (query.state === "abandoned") { where.push("state = 'running'"); }
  if (query.before) { where.push("started_at < ?"); args.push(query.before); }
  const sql = `SELECT id, started_at, state, row_json FROM director_turn_traces ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY started_at DESC LIMIT ?`;
  const rows = readExistingCockpitDb(handle => {
    try { return handle.prepare(sql).all(...args, limit + 1) as TraceRowDb[]; } catch { return []; }
  }) ?? [];
  const decoded = rows.slice(0, limit).map(row => decodeRow(row, false)).filter((row): row is DirectorTurnTraceRow => !!row)
    .filter(row => !query.state || row.state === query.state);
  return { rows: decoded, next: rows.length > limit ? rows[limit - 1].started_at : null };
}
/** One captured turn with its events; null when there is none. */
export function readDirectorTurnTrace(id: string): DirectorTurnTrace | null {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  /* A turn this process still holds (running, or finished with its write pending) is read from memory. */
  const active = bus().active.get(id);
  if (active) {
    const events = active.events.map(decodeDirectorTraceEvent).filter((event): event is DirectorTraceEvent => !!event);
    return { ...(active.finalRow ?? active.row("running", EMPTY_SUMMARY, null)), events };
  }
  const row = readExistingCockpitDb(handle => {
    try { return handle.prepare("SELECT id, started_at, state, row_json, events_json FROM director_turn_traces WHERE id = ?").get(id) as TraceRowDb | undefined; } catch { return undefined; }
  });
  return row ? decodeRow(row, true) as DirectorTurnTrace | null : null;
}
/** The newest captured turn that wrote (or answered with) this message; null when none was captured. */
export function readDirectorTurnTraceByMessage(projectId: string, messageId: string): DirectorTurnTrace | null {
  const row = readExistingCockpitDb(handle => {
    try {
      return handle.prepare(`SELECT id, started_at, state, row_json, events_json FROM director_turn_traces
        WHERE project_id = ? AND (assistant_message_id = ? OR user_message_id = ?) ORDER BY started_at DESC LIMIT 1`).get(projectId, messageId, messageId) as TraceRowDb | undefined;
    } catch { return undefined; }
  });
  return row ? decodeRow(row, true) as DirectorTurnTrace | null : null;
}
/** Captured rows for these message ids, by message id (a project's history joins its turns to their captures). */
export function directorTraceRowsByMessages(projectId: string, messageIds: readonly string[]): Map<string, DirectorTurnTraceRow> {
  const out = new Map<string, DirectorTurnTraceRow>();
  /* In chunks of 400 ids (≤ 801 parameters a query), so every message in the history window is looked up (review 2026-11-29). */
  for (let at = 0; at < messageIds.length; at += 400) for (const [key, row] of rowsByMessages(projectId, messageIds.slice(at, at + 400))) out.set(key, row);
  return out;
}
/** Captured turns of a project that wrote no message (refused before the artist turn was saved, failed, replayed): the newest 400. */
export function directorTraceRowsWithoutMessages(projectId: string): DirectorTurnTraceRow[] {
  const rows = readExistingCockpitDb(handle => {
    try {
      return handle.prepare(`SELECT id, started_at, state, row_json FROM director_turn_traces WHERE project_id = ? AND user_message_id IS NULL AND assistant_message_id IS NULL
        ORDER BY started_at DESC LIMIT 400`).all(projectId) as TraceRowDb[];
    } catch { return []; }
  }) ?? [];
  return rows.map(row => decodeRow(row, false)).filter((row): row is DirectorTurnTraceRow => !!row);
}
function rowsByMessages(projectId: string, ids: readonly string[]): Map<string, DirectorTurnTraceRow> {
  const out = new Map<string, DirectorTurnTraceRow>();
  if (!ids.length) return out;
  const marks = ids.map(() => "?").join(",");
  const rows = readExistingCockpitDb(handle => {
    try {
      return handle.prepare(`SELECT id, started_at, state, row_json FROM director_turn_traces WHERE project_id = ? AND (assistant_message_id IN (${marks}) OR user_message_id IN (${marks}))
        ORDER BY started_at ASC`).all(projectId, ...ids, ...ids) as TraceRowDb[];
    } catch { return []; }
  }) ?? [];
  for (const row of rows) {
    const decoded = decodeRow(row, false) as DirectorTurnTraceRow | null;
    if (!decoded) continue;
    if (decoded.assistantMessageId) out.set(decoded.assistantMessageId, decoded);
    if (decoded.userMessageId) out.set(decoded.userMessageId, decoded);
  }
  return out;
}

/** Storage facts for the page's footer: rows, bytes and the bounds. */
export function directorTraceStorage(): { readonly rows: number; readonly bytes: number; readonly retentionDays: number; readonly retentionRows: number; readonly maxEvents: number; readonly enabled: boolean;
  /** The two SQLite writes per turn (ms), done after the answer is sent: the last 200 turns. */
  readonly finalWriteMs: { readonly n: number; readonly median: number | null; readonly p95: number | null }; readonly diagnosticSink: boolean } {
  const totals = readExistingCockpitDb(handle => {
    try { return handle.prepare("SELECT COUNT(*) AS rows, COALESCE(SUM(bytes), 0) AS bytes FROM director_turn_traces").get() as { rows: number; bytes: number }; } catch { return { rows: 0, bytes: 0 }; }
  }) ?? { rows: 0, bytes: 0 };
  const writes = [...(bus().writeMs ?? [])].sort((a, b) => a - b), at = (p: number) => writes.length ? Math.round(writes[Math.min(writes.length - 1, Math.floor(p * writes.length))] * 1000) / 1000 : null;
  return { rows: totals.rows, bytes: totals.bytes, retentionDays: DIRECTOR_TRACE_RETENTION_MS / 86_400_000, retentionRows: DIRECTOR_TRACE_RETENTION_ROWS, maxEvents: DIRECTOR_TRACE_MAX_EVENTS, enabled: directorTraceEnabled(),
    finalWriteMs: { n: writes.length, median: at(0.5), p95: at(0.95) }, diagnosticSink: directorDiagnosticSinkDir() !== null };
}

/** A turn with no live capture, from its stored messages alone. */
export function directorRecordedOnlyTrace(projectId: string, user: DirectorConversationMessage | null, assistant: DirectorConversationMessage | null): DirectorTurnTrace {
  const projection = directorTurnProjection(user, assistant);
  const at = assistant?.ts ?? user?.ts ?? new Date(0).toISOString();
  const events = projection.events.map((draft, seq) => directorTraceEventFrom(draft, seq, at, null));
  const surface: DirectorTraceSurface = assistant?.conversation?.reading?.provenance?.path === "first-conversation" || user?.conversation?.startingIdea ? "first-reply" : "project-conversation";
  return {
    schema: DIRECTOR_TURN_TRACE_SCHEMA, id: `msg:${assistant?.id ?? user?.id ?? "unknown"}`, surface, origin: "unknown", projectId, requestId: null, ledgerId: null, attempt: null,
    userMessageId: user?.id ?? null, assistantMessageId: assistant?.id ?? null, roomPassId: assistant?.roomPassId ?? null, startedAt: user?.ts ?? at, finishedAt: assistant?.ts ?? null,
    durationMs: user && assistant ? Math.max(0, Date.parse(assistant.ts) - Date.parse(user.ts)) : null, state: "recorded-only", build: null,
    capture: { version: 1, source: "message-projection", events: events.length, dropped: 0, deduped: 0, overheadMs: null }, summary: projection.summary, events,
  };
}

/* ── the private diagnostic sink (round 6's, bounded; docs/DIRECTOR_GLASS_BOX.md "Privacy") ─────────────────────── */

/**
 * RAW MATERIAL, OFF BY DEFAULT. When `ZB_DIRECTOR_DIAGNOSTIC_SINK` names a directory, each recorded turn that made a
 * diagnostic note (the model's raw answer, the sentences a check removed and why, the issues that withheld a reply)
 * appends ONE line to `<dir>/director-turns.jsonl` (file 0600, directory 0700) with the artist's words, those notes and
 * the delivered reply. Bounded: past 16 MiB the file is rotated once to `.1` (so at most 32 MiB is kept). The trace
 * itself never holds this material: it gets one event naming the line's sha-256 and size, so a turn can be matched to its
 * private record. No route serves the file and nothing in the app reads it back. Unset, notes are dropped as they arrive.
 */
export const DIRECTOR_DIAGNOSTIC_SINK_ENV = "ZB_DIRECTOR_DIAGNOSTIC_SINK";
export const DIRECTOR_DIAGNOSTIC_SINK_FILE = "director-turns.jsonl";
export const DIRECTOR_DIAGNOSTIC_SINK_MAX_BYTES = 16 * 1024 * 1024;
export function directorDiagnosticSinkDir(): string | null {
  const dir = process.env[DIRECTOR_DIAGNOSTIC_SINK_ENV]?.trim();
  return dir ? path.resolve(dir) : null;
}
/** One stage's private evidence for the turn this call runs in; nothing when the sink is off or no turn is recorded. */
export function directorDiagnosticNote(note: Record<string, unknown>): void {
  if (!directorDiagnosticSinkDir()) return;
  const recorder = store.getStore();
  if (!recorder || recorder.finished || recorder.diagnostics.length >= 16) return;
  recorder.diagnostics.push({ ...note, at: new Date().toISOString() });
}
function flushDiagnostics(recorder: Recorder, delivered: Record<string, unknown>): void {
  const dir = directorDiagnosticSinkDir();
  if (!dir || !recorder.diagnostics.length) return;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, DIRECTOR_DIAGNOSTIC_SINK_FILE);
    try { if (statSync(file).size > DIRECTOR_DIAGNOSTIC_SINK_MAX_BYTES) renameSync(file, `${file}.1`); } catch { /* no file yet */ }
    const line = JSON.stringify({ schema: "director-diagnostic-turn-v2", traceId: recorder.id, projectId: recorder.begin.projectId, requestId: recorder.requestId,
      startedAt: recorder.startedAt, notes: recorder.diagnostics, delivered });
    const fd = openSync(file, "a", 0o600);
    try { writeSync(fd, `${line}\n`); } finally { closeSync(fd); }
    chmodSync(file, 0o600);
    recorder.add({ node: "deliver", kind: "diagnostic.captured", status: "info", basis: "observed", owner: "lib/director/turn-trace-server.ts",
      label: "The raw material of this turn was written to the private diagnostic sink (not served by any route).",
      refs: [{ kind: "diagnostic-line", id: DIRECTOR_DIAGNOSTIC_SINK_FILE, sha: createHash("sha256").update(line).digest("hex") }],
      data: { bytes: line.length, notes: recorder.diagnostics.length, stages: recorder.diagnostics.map(row => String(row.stage ?? "")) } });
  } catch (error) { console.error("The Director diagnostic sink could not write this turn", error); }
  recorder.diagnostics.length = 0;
}
