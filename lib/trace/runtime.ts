import "server-only";
import { randomUUID } from "node:crypto";
import { cockpitDb } from "@/lib/server/sqlite";
import {
  readExistingCockpitDb,
  type ReadOnlySqliteDatabase,
} from "@/lib/server/sqlite-read-only";
import { parseWorkflow } from "@/lib/comfy/graph";
import { isComfyEventType, subscribeComfyEvents } from "@/lib/comfy/events";
import { TRACE_EVENT_LIMIT, TRACE_EVENT_TTL_MS } from "@/lib/trace/retention";
import { directorReadWithoutProvisionalText } from "@/lib/director/provisional-text";

export type { TraceLevel } from "@/lib/trace/topology";
import type { TraceLevel } from "@/lib/trace/topology";

export interface TraceSignal {
  id: string;
  ts: string;
  path: string[];
  color: string;
  speed: number;
  level: TraceLevel;
  kind: string;
  message: string;
}

export interface TraceReceipt {
  id: string;
  ts: string;
  source: string;
  kind: string;
  level: TraceLevel;
  message: string;
  projectId: string | null;
  shotId: string | null;
  jobId: string | null;
  parentId: string | null;
  promptId: string | null;
  segmentIndex: number | null;
  nodeId: string | null;
  path: string[];
  meta: Record<string, unknown>;
}

export interface EmitTraceInput {
  source: string;
  kind: string;
  message: string;
  level?: TraceLevel;
  projectId?: string | null;
  shotId?: string | null;
  jobId?: string | null;
  parentId?: string | null;
  promptId?: string | null;
  segmentIndex?: number | null;
  nodeId?: string | null;
  path?: string[];
  meta?: Record<string, unknown>;
}

interface TraceRow {
  id: string;
  ts: string;
  source: string;
  kind: string;
  level: TraceLevel;
  project_id: string | null;
  shot_id: string | null;
  job_id: string | null;
  parent_id: string | null;
  prompt_id: string | null;
  segment_index: number | null;
  node_id: string | null;
  message: string;
  path_json: string;
  meta_json: string;
}

interface PromptNodeRow {
  prompt_id: string;
  node_id: string;
  class_type: string;
  title: string;
  category: string;
  layer: number;
}

interface RuntimeState {
  signals: TraceSignal[];
  lastProgressAt: number;
  lastComfyNode: Map<string, string>;
  bridge: {
    /** Pre-fanout HMR state, retired on the next worker bridge start. */
    ws?: WebSocket | null;
    retry?: ReturnType<typeof setTimeout> | null;
    online: boolean;
  };
}

const STATE_KEY = "__zerobandwidthTraceRuntime";
const SIGNAL_TTL_MS = 12_000;

const COLORS: Record<TraceLevel | "control" | "render" | "store" | "output", string> = {
  info: "#00d5ff",
  good: "#2cefc7",
  warn: "#f7c778",
  error: "#ff4f8b",
  control: "#00d5ff",
  render: "#a855f7",
  store: "#7b5cff",
  output: "#2cefc7",
};

function runtimeState(): RuntimeState {
  const g = globalThis as typeof globalThis & { [STATE_KEY]?: RuntimeState };
  if (!g[STATE_KEY]) {
    g[STATE_KEY] = {
      signals: [],
      lastProgressAt: 0,
      lastComfyNode: new Map(),
      bridge: { online: false },
    };
  }
  return g[STATE_KEY];
}

function now(): string {
  return new Date().toISOString();
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return "{}";
  }
}

function parseObject(value: string | null | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value || "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parsePath(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function colorFor(input: { level: TraceLevel; source: string; kind: string }): string {
  if (input.level === "error") return COLORS.error;
  if (input.level === "warn") return COLORS.warn;
  if (input.level === "good") return COLORS.good;
  if (/export|ffmpeg|output|success|succeeded/.test(input.kind)) return COLORS.output;
  if (/audio|stem|demucs/.test(input.kind)) return COLORS.store;
  if (/render|job|comfy|model|chain|segment|workflow/.test(`${input.source}.${input.kind}`))
    return COLORS.render;
  return COLORS.control;
}

function defaultPath(input: EmitTraceInput): string[] {
  const k = `${input.source}.${input.kind}`.toLowerCase();
  if (k.includes("comfy") && k.includes("error")) return ["comfy-exec", "gpu"];
  if (k.includes("comfy") && k.includes("success")) return ["comfy-exec", "output", "store"];
  if (k.includes("comfy") || k.includes("workflow")) return ["comfy-queue", "comfy-exec", "gpu"];
  if (k.includes("model.free")) return ["gpu-worker", "model-residency", "gpu"];
  if (k.includes("model")) return ["gpu-worker", "model-residency", "comfy-queue"];
  if (k.includes("segment.done")) return ["comfy-exec", "output", "continuity"];
  if (k.includes("segment")) return ["gpu-worker", "model-residency", "comfy-queue"];
  if (k.includes("job.claim")) return ["ledger", "worker-lease", "gpu-worker"];
  if (k.includes("job.prompt")) return ["gpu-worker", "model-residency", "comfy-queue"];
  if (k.includes("job.succeeded")) return ["gpu-worker", "output", "store"];
  if (k.includes("job.failed") || k.includes("job.stopped")) return ["gpu-worker", "ledger"];
  if (k.includes("job")) return ["next-api", "ledger", "worker-lease"];
  if (k.includes("export") || k.includes("ffmpeg")) return ["next-api", "ffmpeg", "output", "store"];
  if (k.includes("audio") || k.includes("stem") || k.includes("demucs")) {
    return ["next-api", "audio-analyzer", "demucs", "store"];
  }
  if (k.includes("director") || k.includes("brain") || k.includes("storyboard")) {
    return ["browser", "next-api", "brain", "prompt-contract", "store"];
  }
  if (k.includes("render")) return ["browser", "next-api", "ledger", "gpu-worker"];
  return ["browser", "next-api", "store"];
}

/** A receipt's moving dot, along the path it carries (the snapshot passes the path read onto the drawn parts). */
export function traceSignalFor(receipt: Pick<TraceReceipt, "id" | "ts" | "path" | "level" | "source" | "kind" | "message">): TraceSignal | null {
  if (receipt.path.length < 2) return null;
  return {
    id: receipt.id,
    ts: receipt.ts,
    path: receipt.path,
    color: colorFor(receipt),
    speed: receipt.kind.includes("progress") ? 2.4 : receipt.kind.includes("comfy") ? 1.6 : 1,
    level: receipt.level,
    kind: receipt.kind,
    message: receipt.message,
  };
}

function pushSignal(signal: TraceSignal): void {
  const st = runtimeState();
  const cutoff = Date.now() - SIGNAL_TTL_MS;
  st.signals = st.signals.filter((s) => Date.parse(s.ts) >= cutoff);
  st.signals.push(signal);
  if (st.signals.length > 250) st.signals.splice(0, st.signals.length - 250);
}

function pruneReceipts(): void {
  const db = cockpitDb();
  const cutoff = new Date(Date.now() - TRACE_EVENT_TTL_MS).toISOString();
  db.prepare("DELETE FROM cockpit_trace_events WHERE ts < ?").run(cutoff);
  db.prepare(
    `DELETE FROM cockpit_trace_events
     WHERE id NOT IN (
       SELECT id FROM cockpit_trace_events ORDER BY ts DESC LIMIT ?
     )`,
  ).run(TRACE_EVENT_LIMIT);
}

export function emitTrace(input: EmitTraceInput): TraceReceipt | null {
  try {
    const ts = now();
    const level = input.level ?? "info";
    const receipt: TraceReceipt = {
      id: randomUUID(),
      ts,
      source: input.source,
      kind: input.kind,
      level,
      message: input.message.slice(0, 1000),
      projectId: input.projectId ?? null,
      shotId: input.shotId ?? null,
      jobId: input.jobId ?? null,
      parentId: input.parentId ?? null,
      promptId: input.promptId ?? null,
      segmentIndex: input.segmentIndex ?? null,
      nodeId: input.nodeId ?? null,
      path: input.path?.length ? input.path : defaultPath(input),
      meta: input.meta ?? {},
    };
    cockpitDb()
      .prepare(
        `INSERT INTO cockpit_trace_events (
          id, ts, source, kind, level, project_id, shot_id, job_id, parent_id,
          prompt_id, segment_index, node_id, message, path_json, meta_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        receipt.id,
        receipt.ts,
        receipt.source,
        receipt.kind,
        receipt.level,
        receipt.projectId,
        receipt.shotId,
        receipt.jobId,
        receipt.parentId,
        receipt.promptId,
        receipt.segmentIndex,
        receipt.nodeId,
        receipt.message,
        safeJson(receipt.path),
        safeJson(receipt.meta),
      );
    const signal = traceSignalFor(receipt);
    if (signal) pushSignal(signal);
    if (Math.random() < 0.02) pruneReceipts();
    return receipt;
  } catch {
    return null;
  }
}

function rowToReceipt(row: TraceRow): TraceReceipt {
  return {
    id: row.id,
    ts: row.ts,
    source: row.source,
    kind: row.kind,
    level: row.level,
    message: row.message,
    projectId: row.project_id,
    shotId: row.shot_id,
    jobId: row.job_id,
    parentId: row.parent_id,
    promptId: row.prompt_id,
    segmentIndex: row.segment_index,
    nodeId: row.node_id,
    path: parsePath(row.path_json),
    /* A Director conversation's progress event is read without provisional answer text (S1 delivery): an older one's cannot resurface. */
    meta: row.source === "director" && row.kind === "conversation.execution" ? directorReadWithoutProvisionalText(row.meta_json, parseObject(row.meta_json)) : parseObject(row.meta_json),
  };
}

/** One render's owning project/shot, as resolved from a promptId. */
interface PromptOwner {
  projectId: string | null;
  shotId: string | null;
}

/**
 * Map every in-flight/recent render promptId → its owning project + shot, from the job store.
 * Includes render-chain SEGMENT promptIds (result.segments[].promptId), not just job.prompt_id,
 * so a chain's per-segment comfy events correlate too. Bounded to recent jobs (debug/logs view).
 */
function promptOwnerMap(db: ReadOnlySqliteDatabase): Map<string, PromptOwner> {
  const map = new Map<string, PromptOwner>();
  try {
    const rows = db
      .prepare(
        "SELECT prompt_id, project_id, shot_id, result_json FROM cockpit_jobs ORDER BY updated_at DESC LIMIT 200",
      )
      .all() as { prompt_id: string | null; project_id: string | null; shot_id: string | null; result_json: string }[];
    for (const row of rows) {
      const owner: PromptOwner = { projectId: row.project_id ?? null, shotId: row.shot_id ?? null };
      if (row.prompt_id) map.set(row.prompt_id, owner);
      try {
        const segs = (JSON.parse(row.result_json) as { segments?: unknown }).segments;
        if (Array.isArray(segs)) {
          for (const s of segs) {
            const pid = (s as { promptId?: unknown })?.promptId;
            if (typeof pid === "string") map.set(pid, owner);
          }
        }
      } catch {
        /* result_json may be partial mid-render — skip */
      }
    }
  } catch {
    /* best effort — an unenriched receipt is still valid, just uncorrelated */
  }
  return map;
}

/**
 * Backfill a receipt's project/shot from its promptId when the event was emitted without them
 * (the comfy node + model-residency signals carry a promptId but no project/shot context). This
 * is what lets a per-shot trace view include the node-level execution + model signals for a
 * render, instead of dropping them. Pure: an already-correlated receipt (or one with no promptId
 * / no matching job) is returned unchanged.
 */
export function enrichReceiptOwner(receipt: TraceReceipt, owners: Map<string, PromptOwner>): TraceReceipt {
  if (!receipt.promptId || (receipt.projectId && receipt.shotId)) return receipt;
  const owner = owners.get(receipt.promptId);
  if (!owner) return receipt;
  return {
    ...receipt,
    projectId: receipt.projectId ?? owner.projectId,
    shotId: receipt.shotId ?? owner.shotId,
  };
}

export interface TraceReceiptScope {
  readonly projectId?: string;
  readonly jobId?: string;
}

export function recentTraceReceipts(limit = 120, scope: TraceReceiptScope = {}): TraceReceipt[] {
  try {
    return readExistingCockpitDb((db) => {
      const where: string[] = [];
      const values: (string | number)[] = [];
      if (scope.projectId) { where.push("project_id = ?"); values.push(scope.projectId); }
      if (scope.jobId) { where.push("job_id = ?"); values.push(scope.jobId); }
      const rows = db.prepare(`SELECT * FROM cockpit_trace_events${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY ts DESC, rowid DESC LIMIT ?`)
        .all(...values, limit) as TraceRow[];
      const owners = promptOwnerMap(db);
      return rows.map((row) => enrichReceiptOwner(rowToReceipt(row), owners));
    }) ?? [];
  } catch {
    return [];
  }
}

/**
 * A running planning job's newest execution meta (its page, page count, phase), by one indexed read: the planning table
 * shows "part 2 of 4" on the card without opening a trace stream per card (take 3, 2026-11-20: a 20-minute shot list
 * read "Writing the shot list · Scene 1… 9:45" and nothing else). Null when the job has published none.
 */
export function latestPlanningExecutionMeta(jobId: string): Record<string, unknown> | null {
  try {
    const row = readExistingCockpitDb((db) => db.prepare(
      "SELECT meta_json FROM cockpit_trace_events WHERE job_id = ? AND source = 'planning' AND kind = 'planning.execution' ORDER BY ts DESC, rowid DESC LIMIT 1",
    ).get(jobId) as { meta_json: string } | undefined);
    const meta = row ? JSON.parse(row.meta_json) as unknown : null;
    return meta && typeof meta === "object" && !Array.isArray(meta) ? meta as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** Fresh invalidation identities for a project conversation, without building the Glass Box. */
export function recentTraceChangeIdentities(
  scope: TraceReceiptScope & { readonly projectId: string },
): Pick<TraceReceipt, "id" | "ts" | "projectId">[] {
  try {
    return readExistingCockpitDb((db) => {
      const where = ["project_id = ?"];
      const values: string[] = [scope.projectId];
      if (scope.jobId) { where.push("job_id = ?"); values.push(scope.jobId); }
      const rows = db.prepare(
        `SELECT id, ts, project_id FROM cockpit_trace_events WHERE ${where.join(" AND ")} ORDER BY ts DESC, rowid DESC LIMIT 80`,
      ).all(...values) as { id: string; ts: string; project_id: string }[];
      return rows.map((row) => ({ id: row.id, ts: row.ts, projectId: row.project_id }));
    }) ?? [];
  } catch {
    return [];
  }
}

export function rememberPromptWorkflow(
  promptId: string,
  workflow: unknown,
  meta: Record<string, unknown> = {},
): void {
  try {
    const graph = parseWorkflow(workflow);
    const db = cockpitDb();
    const ts = now();
    db.prepare("DELETE FROM cockpit_trace_prompt_nodes WHERE prompt_id = ?").run(promptId);
    const insert = db.prepare(
      `INSERT INTO cockpit_trace_prompt_nodes (
        prompt_id, node_id, class_type, title, category, layer, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const node of graph.nodes.slice(0, 160)) {
      insert.run(promptId, node.id, node.classType, node.title, node.category, node.layer, ts);
    }
    emitTrace({
      source: "comfy",
      kind: "workflow.accepted",
      level: "good",
      promptId,
      message: `ComfyUI accepted workflow · ${graph.nodes.length} nodes`,
      path: ["gpu-worker", "model-residency", "comfy-queue"],
      meta: { ...meta, nodeCount: graph.nodes.length, edgeCount: graph.edges.length },
    });
  } catch {
    /* tracing must never break a render */
  }
}

function lookupPromptNode(promptId: string | null, nodeId: string | null): PromptNodeRow | null {
  if (!promptId || !nodeId) return null;
  try {
    return (
      (cockpitDb()
        .prepare(
          `SELECT prompt_id, node_id, class_type, title, category, layer
           FROM cockpit_trace_prompt_nodes
           WHERE prompt_id = ? AND node_id = ?`,
        )
        .get(promptId, nodeId) as PromptNodeRow | undefined) ?? null
    );
  } catch {
    return null;
  }
}

function str(value: unknown): string | null {
  if (typeof value === "string" && value) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function dataOf(msg: unknown): Record<string, unknown> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return {};
  const obj = msg as Record<string, unknown>;
  const data = obj.data;
  return data && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : obj;
}

export function recordComfyMessage(msg: unknown): TraceSignal | null {
  const obj = msg && typeof msg === "object" ? (msg as { type?: unknown }) : {};
  const type = typeof obj.type === "string" ? obj.type : "";
  if (!isComfyEventType(type)) return null;

  const data = dataOf(msg);
  const promptId = str(data.prompt_id ?? data.promptId);
  const nodeId = str(data.node ?? data.node_id ?? data.nodeId);
  const node = lookupPromptNode(promptId, nodeId);
  const st = runtimeState();

  if (type === "progress") {
    const n = Date.now();
    if (n - st.lastProgressAt < 180) return null;
    st.lastProgressAt = n;
    const signal: TraceSignal = {
      id: `progress-${n}`,
      ts: new Date(n).toISOString(),
      path: ["comfy-exec", "gpu"],
      color: COLORS.warn,
      speed: 2.5,
      level: "info",
      kind: "comfy.progress",
      message: "Sampler progress",
    };
    pushSignal(signal);
    return signal;
  }

  if (type === "executing" && nodeId) {
    const key = `${promptId ?? "unknown"}:${nodeId}`;
    if (st.lastComfyNode.get(promptId ?? "unknown") === key) {
      return null;
    }
    st.lastComfyNode.set(promptId ?? "unknown", key);
    const receipt = emitTrace({
      source: "comfy",
      kind: "comfy.executing",
      promptId,
      nodeId,
      message: node ? `Executing ${node.title}` : `Executing Comfy node #${nodeId}`,
      path: ["comfy-queue", "comfy-exec", "gpu"],
      meta: node
        ? {
            classType: node.class_type,
            title: node.title,
            category: node.category,
            layer: node.layer,
          }
        : {},
    });
    return receipt ? traceSignalFor(receipt) : null;
  }

  if (type === "executed") {
    const receipt = emitTrace({
      source: "comfy",
      kind: "comfy.executed",
      promptId,
      nodeId,
      message: node ? `Finished ${node.title}` : nodeId ? `Finished Comfy node #${nodeId}` : "Comfy node finished",
      path: ["comfy-exec", "output"],
      meta: node ? { classType: node.class_type, title: node.title, category: node.category } : {},
    });
    return receipt ? traceSignalFor(receipt) : null;
  }

  if (type === "execution_start") {
    const receipt = emitTrace({
      source: "comfy",
      kind: "comfy.execution_start",
      promptId,
      message: "ComfyUI started executing prompt",
      path: ["comfy-queue", "comfy-exec"],
    });
    return receipt ? traceSignalFor(receipt) : null;
  }

  if (type === "execution_cached") {
    const receipt = emitTrace({
      source: "comfy",
      kind: "comfy.cached",
      promptId,
      message: "ComfyUI reused cached nodes",
      path: ["comfy-queue", "comfy-exec", "output"],
      meta: { nodes: data.nodes },
    });
    return receipt ? traceSignalFor(receipt) : null;
  }

  if (type === "execution_success") {
    const receipt = emitTrace({
      source: "comfy",
      kind: "comfy.success",
      level: "good",
      promptId,
      message: "ComfyUI prompt completed",
      path: ["comfy-exec", "output", "store"],
    });
    return receipt ? traceSignalFor(receipt) : null;
  }

  if (type === "execution_error") {
    const message =
      str(data.exception_message) ??
      (node ? `ComfyUI failed in ${node.title}` : "ComfyUI execution error");
    const receipt = emitTrace({
      source: "comfy",
      kind: "comfy.error",
      level: "error",
      promptId,
      nodeId,
      message,
      path: ["comfy-exec", "gpu"],
      meta: {
        classType: str(data.node_type) ?? node?.class_type,
        title: node?.title,
        traceback: data.traceback,
      },
    });
    return receipt ? traceSignalFor(receipt) : null;
  }

  if (type === "execution_interrupted") {
    const receipt = emitTrace({
      source: "comfy",
      kind: "comfy.interrupted",
      level: "warn",
      promptId,
      message: "ComfyUI prompt interrupted",
      path: ["comfy-exec", "ledger"],
    });
    return receipt ? traceSignalFor(receipt) : null;
  }

  return null;
}

function hasActiveTraceWork(): boolean {
  try {
    const row = cockpitDb()
      .prepare(
        `SELECT id FROM cockpit_jobs
         WHERE status IN ('admitting', 'queued', 'claimed', 'running')
         LIMIT 1`,
      )
      .get() as { id?: string } | undefined;
    return Boolean(row?.id);
  } catch {
    return false;
  }
}

export function ensureTraceComfyBridge(): void {
  const st = runtimeState();
  // An idle deployment can inherit the former trace-only socket and retry.
  // Its id is retired; never let its close handler start another private WS.
  if (st.bridge.retry) clearTimeout(st.bridge.retry);
  st.bridge.retry = null;
  if (st.bridge.ws) {
    const legacy = st.bridge.ws;
    st.bridge.ws = null;
    st.bridge.online = false;
    legacy.onopen = legacy.onmessage = legacy.onerror = legacy.onclose = null;
    legacy.close();
  }
  subscribeComfyEvents({
    onOpen: () => {
      st.bridge.online = true;
      emitTrace({
        source: "trace",
        kind: "bridge.connected",
        level: "good",
        message: "Trace bridge connected to ComfyUI",
        path: ["comfy-queue", "comfy-exec"],
      });
    },
    onMessage: recordComfyMessage,
    onError: () => { st.bridge.online = false; },
    onClose: () => { st.bridge.online = false; },
    shouldReconnect: hasActiveTraceWork,
  }, "trace");
}

/**
 * What this process's trace bridge holds for the snapshot (lib/trace/snapshot.ts):
 * the transient signals no receipt keeps (sampler progress) and whether the
 * bridge is connected to ComfyUI. A read; nothing here connects or writes.
 */
export function traceRuntimeView(): { readonly signals: readonly TraceSignal[]; readonly comfyOnline: boolean } {
  const st = runtimeState();
  const cutoff = Date.now() - SIGNAL_TTL_MS;
  return { signals: st.signals.filter((s) => Date.parse(s.ts) >= cutoff), comfyOnline: st.bridge.online };
}
