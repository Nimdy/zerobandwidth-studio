import "server-only";
import { COMFY_URL } from "@/lib/comfy/config";
import { ltxSlotSnapshot } from "@/lib/comfy/ltx-lock";
import { brainHealth } from "@/lib/brain/client";
import { forensicServiceHealthy } from "@/lib/forensics/service-client";
import { listAdapters } from "@/lib/adapters/adapter-store";
import { readComfyPolicySwitches, inFlightComfyPolicySwitches } from "@/lib/lab/comfy-runtime-policy-server";
import { labChainHasGpuWorkAhead, listRunningLabChains } from "@/lib/lab/lab-chain-store";
import { listActiveLabLadders } from "@/lib/lab/lab-ladder-store";
import { listLabTextRuns } from "@/lib/lab/lab-text-store";
import { hostRamIsShort, readHostMemoryPressure, readVramHold, type HostMemoryPressure } from "@/lib/projects/model-residency";
import { listActivePlanningJobs } from "@/lib/projects/planning/job-store";
import { listProjects } from "@/lib/projects/store";
import { cockpitDb } from "@/lib/server/sqlite";
import { readGpuStats, type GpuStats } from "@/lib/system/gpu";
import { currentRuntimePolicy, hostLabelForProfileId } from "@/lib/system/hardware/profiles";
import { trainingProgressLabel, type TrainingProgressView } from "@/lib/training/training-contract";
import {
  recentTraceReceipts,
  traceRuntimeView,
  traceSignalFor,
  type TraceReceipt,
  type TraceReceiptScope,
  type TraceSignal,
} from "@/lib/trace/runtime";
import {
  TRACE_EDGES,
  TRACE_NODES,
  canonicalTracePath,
  routeTracePathForJob,
  traceGpuNode,
  traceJobIsLab,
  traceJobRunner,
  traceJobTitle,
  traceNowLinesForJobs,
  type TraceJobFacts,
  type TraceLevel,
  type TraceNodeKind,
  type TraceNowJob,
  type TraceNowLine,
  type TraceStage,
} from "@/lib/trace/topology";

/**
 * THE GLASS BOX SNAPSHOT (moved out of lib/trace/runtime.ts 2026-11-16): the
 * map of lib/trace/topology.ts with each part's present state, the signals of
 * the last half minute read onto it, the jobs on the ledger as lanes, and what
 * the studio is doing now in plain words.
 *
 * A READ. Every fact comes from a store an owner already keeps: the job ledger,
 * the trace receipts, the Lab's ladders, chains and text runs, the planning
 * jobs, the adapter registry, the heavy-work lock and guardian hold rows, the
 * memory-mode journal, the GPU's own report and the services' health checks.
 * Nothing here emits a trace, starts a bridge or writes a row. It lives apart
 * from the runtime so the GPU worker, which imports the runtime to emit, never
 * imports the page's projection: an edit to the drawing does not supersede a
 * running render.
 */

export interface TraceNodeLast {
  readonly ts: string;
  readonly message: string;
  readonly level: TraceLevel;
  readonly kind: string;
}

export interface TraceNode {
  id: string;
  label: string;
  sub?: string;
  x: number;
  y: number;
  kind: TraceNodeKind;
  status?: string;
  /** Exact attempt joined by telemetry.job_id; Run IDs are not case IDs. */
  caseHref?: string;
  /** The part's name in plain words. */
  title?: string;
  /** What the part is, for a newcomer. */
  about?: string;
  stage?: TraceStage;
  /** A job lane or one of its segments, below the map. */
  lane?: "job" | "segment";
  /** The newest recorded signal that passed through this part. */
  last?: TraceNodeLast;
}

export interface TraceEdge {
  from: string;
  to: string;
  kind: TraceNodeKind;
  label?: string;
  active?: boolean;
}

export interface TraceSnapshot {
  ts: string;
  nodes: TraceNode[];
  edges: TraceEdge[];
  signals: TraceSignal[];
  receipts: TraceReceipt[];
  /** What the studio is doing now, in plain words; empty when idle. */
  now: TraceNowLine[];
  stats: {
    activeJobs: number;
    queuedJobs: number;
    runningJobs: number;
    traceReceipts: number;
  };
  bridge: {
    comfyOnline: boolean;
    url: string;
  };
}

/** Where the snapshot reads the machine. Tests replace these; the routes use the live ones. */
export interface TraceSnapshotSources {
  readGpu(): Promise<GpuStats>;
  chatBrainOnline(): Promise<boolean>;
  plannerOnline(): Promise<boolean>;
  criticOnline(): Promise<boolean>;
  forensicsOnline(): Promise<boolean>;
  /** The header-facing name of this machine's hardware profile ("DGX Spark", "RTX 5090"). */
  hostLabel(): string;
  hostMemory(): HostMemoryPressure;
  nowMs(): number;
}

interface JobRow {
  id: string;
  telemetry_case_id: string | null;
  kind: string;
  job_class: string;
  status: string;
  project_id: string;
  resource_type: string | null;
  resource_id: string | null;
  shot_id: string | null;
  stage: string | null;
  parent_id: string | null;
  payload_json: string;
  result_json: string;
  prompt_id: string | null;
  attempts: number;
  last_error: string | null;
  stop_requested: 0 | 1;
  lease_owner: string | null;
  worker_generation: number | null;
  created_at: string;
  updated_at: string;
}

const ACTIVE = new Set(["admitting", "queued", "claimed", "running"]);
const SIGNAL_WINDOW_MS = 30_000;
/** How recent a recorded hop must be to light its line. */
const LIT_WINDOW_MS = 10 * 60 * 1000;
const PROBE_TTL_MS = 5_000;
const LANE_TOP = 1.1;
const LANE_STEP = 0.1;

/* A service probe answered within the last few seconds is reused: the stream asks every 1.5 s per open page. */
const probes = new Map<string, { at: number; value: Promise<boolean> }>();
function cachedProbe(key: string, probe: () => Promise<boolean>): Promise<boolean> {
  const hit = probes.get(key);
  if (hit && Date.now() - hit.at < PROBE_TTL_MS) return hit.value;
  const value = probe().catch(() => false);
  probes.set(key, { at: Date.now(), value });
  return value;
}

const LIVE_SOURCES: TraceSnapshotSources = {
  readGpu: () => readGpuStats(1500),
  /* The header's probe (/api/brain/status): a boolean, at its default timeout, every snapshot. */
  chatBrainOnline: () => brainHealth(),
  plannerOnline: () => cachedProbe("planner", () => brainHealth(800, "planner")),
  criticOnline: () => cachedProbe("critic", () => brainHealth(800, "critic")),
  forensicsOnline: () => cachedProbe("forensics", forensicServiceHealthy),
  hostLabel: () => hostLabelForProfileId(currentRuntimePolicy().id),
  hostMemory: readHostMemoryPressure,
  nowMs: () => Date.now(),
};

function parseObject(value: string | null | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value || "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A reader that fails gives nothing, never a broken snapshot. */
function read<T>(reader: () => T, fallback: T): T {
  try {
    return reader();
  } catch {
    return fallback;
  }
}

function recentJobs(): JobRow[] {
  return read(() => cockpitDb()
    .prepare(
      `SELECT j.*, a.id AS telemetry_case_id
       FROM cockpit_jobs j
       LEFT JOIN telemetry_render_attempts a ON a.job_id = j.id
       ORDER BY j.updated_at DESC
       LIMIT 80`,
    )
    .all() as unknown as JobRow[], []);
}

function kvValue(key: string): string | null {
  return read(() => (cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(key) as { value?: string } | undefined)?.value ?? null, null);
}

const short = (id: string | null | undefined, n = 8) => (id ? id.slice(0, n) : "");
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function ago(fromIso: string, nowMs: number): string {
  const s = Math.max(0, Math.round((nowMs - Date.parse(fromIso)) / 1000));
  if (!Number.isFinite(s)) return "";
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

function jobFacts(row: JobRow): TraceJobFacts {
  return { kind: row.kind, stage: row.stage, resourceType: row.resource_type };
}

/** Thousands separators in a sentence's long numbers ("step 1200 of 2000" reads "step 1,200 of 2,000"). */
const readable = (text: string) => text.replace(/\b\d{4,}\b/g, (n) => Number(n).toLocaleString("en-US"));

function trainingProgress(row: JobRow): TrainingProgressView | null {
  const result = parseObject(row.result_json);
  return result.progress && typeof result.progress === "object" ? (result.progress as TrainingProgressView) : null;
}

function trainingSubject(row: JobRow): string {
  const payload = parseObject(row.payload_json);
  return typeof payload.subjectName === "string" ? payload.subjectName : "";
}

/** The training supervisor's own sentence for a run ("Training Bandwidth · step 1,200 of 2,000"). */
function trainingDetail(row: JobRow): string {
  return readable(trainingProgressLabel(trainingSubject(row), trainingProgress(row), row.status));
}

/** The same, short enough for a caption on the map ("Bandwidth · step 1,200/2,000"). */
function trainingCaption(row: JobRow): string {
  const progress = trainingProgress(row);
  const subject = trainingSubject(row) || "a subject";
  if (!progress) return `${subject} · ${row.status === "queued" ? "queued" : "starting"}`;
  if (progress.phase === "loading" || progress.phase === "starting") return `${subject} · loading the model`;
  return `${subject} · step ${readable(String(progress.step))}/${readable(String(progress.maxSteps))}`;
}

function batchProgress(row: JobRow): string {
  const payload = parseObject(row.payload_json);
  const result = parseObject(row.result_json);
  const done = typeof result.done === "number" ? result.done : 0;
  const total = typeof result.total === "number" ? result.total : Array.isArray(payload.targetIds) ? payload.targetIds.length : null;
  return total == null ? `${done} done` : `${done} of ${total}`;
}

function segmentCount(row: JobRow, result: Record<string, unknown>, payload: Record<string, unknown>): number {
  const raw = result.segments;
  const actual = Array.isArray(raw) ? raw.length : 0;
  if (row.kind !== "render-chain") return actual;
  const targetSec = Number(payload.targetSec) || 0;
  const fps = Number(payload.fps) || 24;
  const approxSec = payload.engine === "motion" ? 49 / fps : 4.38;
  return Math.max(actual, Math.min(8, Math.max(1, Math.ceil(targetSec / approxSec))));
}

function segmentState(result: Record<string, unknown>, index: number): Record<string, unknown> {
  const raw = result.segments;
  if (!Array.isArray(raw)) return {};
  const item = raw[index] as unknown;
  return item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : {};
}

/**
 * The jobs on the ledger as lanes below the map: one row per job (active, or
 * changed in the last ten minutes, at most eight), its plain name, its runner
 * and its state, and a chained take's segments along its own row.
 */
function addJobLanes(nodes: TraceNode[], edges: TraceEdge[], jobs: readonly JobRow[], shotLabels: Map<string, string>, nowMs: number): void {
  const visible = jobs.filter((job) => ACTIVE.has(job.status) || nowMs - Date.parse(job.updated_at) < LIT_WINDOW_MS).slice(0, 8);
  const titles = new Map(TRACE_NODES.map((node) => [node.id, node.title]));
  visible.forEach((job, index) => {
    const payload = parseObject(job.payload_json);
    const result = parseObject(job.result_json);
    const y = LANE_TOP + index * LANE_STEP;
    const id = `job:${job.id}`;
    const shotId = job.shot_id ?? (typeof payload.shotId === "string" ? payload.shotId : null);
    const shotLabel = shotId ? shotLabels.get(shotId) : null;
    const facts = jobFacts(job);
    const runner = traceJobRunner(facts);
    const failed = job.status === "failed";
    nodes.push({
      id,
      label: shotLabel ? `${traceJobTitle(facts)} · ${shotLabel}` : traceJobTitle(facts),
      sub: [
        short(job.id),
        job.stop_requested && ACTIVE.has(job.status) ? "stopping" : job.status,
        job.attempts > 1 ? `try ${job.attempts}` : null,
        job.kind === "render-batch" ? batchProgress(job) : job.kind === "training" && ACTIVE.has(job.status) ? trainingCaption(job).replace(/^[^·]*· /, "") : null,
        `on ${titles.get(runner) ?? runner}`,
      ].filter(Boolean).join(" · "),
      x: 0.04,
      y,
      kind: failed ? "error" : job.kind === "training" || job.kind === "forensic-analysis" || job.kind === "riemann-task" || job.kind === "audio-separation" ? "compute" : "render",
      status: job.status,
      title: `${traceJobTitle(facts)}${shotLabel ? ` for ${shotLabel}` : ""}`,
      about: failed && job.last_error ? job.last_error.slice(0, 400) : `Job ${job.id} on the ledger, run by the ${(titles.get(runner) ?? runner).toLowerCase()}.`,
      lane: "job",
      ...(job.telemetry_case_id ? { caseHref: `/telemetry?case=${encodeURIComponent(job.telemetry_case_id)}` } : {}),
    });
    if (job.kind !== "render-chain") return;
    const count = segmentCount(job, result, payload);
    let previous = id;
    for (let i = 0; i < count; i += 1) {
      const state = segmentState(result, i);
      const done = state.done === true;
      const promptId = typeof state.promptId === "string" ? state.promptId : null;
      const segmentId = `seg:${job.id}:${i}`;
      nodes.push({
        id: segmentId,
        label: `Segment ${i + 1}`,
        sub: done ? "done" : promptId ? short(promptId, 6) : "waiting",
        x: 0.36 + Math.min(0.42, i * 0.06),
        y,
        kind: done ? "output" : promptId ? "compute" : "render",
        status: done ? "done" : promptId ? "running" : "pending",
        title: `Segment ${i + 1} of ${count}`,
        lane: "segment",
      });
      edges.push({ from: previous, to: segmentId, kind: done ? "output" : "render", active: ACTIVE.has(job.status) });
      previous = segmentId;
    }
  });
}

function textRole(engineRole: string): string | null {
  if (engineRole === "chat") return "brain";
  if (engineRole === "planner") return "planner";
  if (engineRole === "vlm" || engineRole === "critic") return "vlm";
  return null;
}

export async function buildTraceSnapshot(scope: TraceReceiptScope = {}, overrides: Partial<TraceSnapshotSources> = {}): Promise<TraceSnapshot> {
  const sources: TraceSnapshotSources = { ...LIVE_SOURCES, ...overrides };
  const nowMs = sources.nowMs();
  const [projects, gpu, chatOnline, plannerOnline, criticOnline, forensicsOnline] = await Promise.all([
    listProjects().catch(() => []),
    sources.readGpu().catch((): GpuStats => ({ available: false })),
    sources.chatBrainOnline().catch(() => false),
    sources.plannerOnline().catch(() => false),
    sources.criticOnline().catch(() => false),
    sources.forensicsOnline().catch(() => false),
  ]);
  const jobs = recentJobs();
  const receipts = recentTraceReceipts(160, scope);
  const nodes: TraceNode[] = TRACE_NODES.map((spec) => ({ ...spec }));
  const edges: TraceEdge[] = TRACE_EDGES.map((spec) => ({ ...spec }));
  const shotLabels = new Map<string, string>();
  for (const project of projects) for (const shot of project.shots ?? []) shotLabels.set(shot.id, shot.label);
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  addJobLanes(nodes, edges, jobs, shotLabels, nowMs);
  const known = new Set(nodes.map((node) => node.id));
  const jobsById = new Map(jobs.map((job) => [job.id, job]));

  /* Every recorded path, read onto the drawn parts. */
  const pathOf = (receipt: Pick<TraceReceipt, "path" | "jobId">): string[] => {
    const job = receipt.jobId ? jobsById.get(receipt.jobId) : undefined;
    return canonicalTracePath(routeTracePathForJob(receipt.path, job ? jobFacts(job) : null), known);
  };
  const recorded = receipts.map((receipt) => ({ receipt, path: pathOf(receipt) }));

  /* The Lab's text runs (Surprise me, Suggest, the Prompt tab) are recorded in lab_text_runs, not as receipts. */
  const textRuns = read(() => listLabTextRuns(20), [] as ReturnType<typeof listLabTextRuns>)
    .filter((run) => nowMs - Date.parse(run.createdAt) < LIT_WINDOW_MS)
    .map((run) => {
      const role = textRole(run.engineRole);
      return role ? {
        id: `lab-text:${run.textRunId}`,
        ts: run.createdAt,
        path: ["lab", "next-api", role],
        level: (run.status === "failed" ? "error" : "good") as TraceLevel,
        source: "lab",
        kind: `text.${run.task}`,
        message: run.status === "failed"
          ? `Lab ${run.task} on the ${run.engineRole} brain failed${run.error ? `: ${run.error}` : ""}`
          : `Lab ${run.task} answered by the ${run.engineRole} brain${run.durationMs != null ? ` in ${(run.durationMs / 1000).toFixed(1)}s` : ""}`,
      } : null;
    })
    .filter((run): run is NonNullable<typeof run> => run !== null);

  const view = traceRuntimeView();
  /* A receipt's own signal is also held in memory under the same id with the path as emitted; the receipt's
     version comes first so the copy routed by its ledger row is the one kept. */
  const signals = [
    ...[...recorded.map(({ receipt, path }) => ({ ...receipt, path })), ...textRuns]
      .filter((entry) => nowMs - Date.parse(entry.ts) < SIGNAL_WINDOW_MS)
      .map((entry) => traceSignalFor(entry)),
    ...view.signals.map((signal) => ({ ...signal, path: canonicalTracePath(signal.path, known) })),
  ].filter((signal): signal is TraceSignal => Boolean(signal) && (signal as TraceSignal).path.length >= 2);
  const seen = new Set<string>();
  const uniqueSignals = signals
    .filter((signal) => (seen.has(signal.id) ? false : (seen.add(signal.id), true)))
    .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
    .slice(-160);

  /* Each part's newest recorded signal, and the hops recorded recently enough to light. */
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const litHops = new Set<string>();
  const hop = (from: string, to: string) => litHops.add(`${from}>${to}`);
  const history = [...recorded.map(({ receipt, path }) => ({ ts: receipt.ts, path, level: receipt.level, kind: `${receipt.source}.${receipt.kind}`, message: receipt.message })), ...textRuns.map((run) => ({ ts: run.ts, path: run.path, level: run.level, kind: `${run.source}.${run.kind}`, message: run.message }))]
    .sort((a, b) => (a.ts < b.ts ? 1 : -1));
  for (const entry of history) {
    for (const id of entry.path) {
      const node = byId.get(id);
      if (node && !node.last) node.last = { ts: entry.ts, message: entry.message, level: entry.level, kind: entry.kind };
    }
    if (nowMs - Date.parse(entry.ts) < LIT_WINDOW_MS) for (let i = 1; i < entry.path.length; i += 1) hop(entry.path[i - 1], entry.path[i]);
  }

  const patch = (id: string, value: Partial<TraceNode>) => {
    const node = byId.get(id);
    if (node) Object.assign(node, value);
  };
  const active = jobs.filter((job) => ACTIVE.has(job.status));
  const running = active.filter((job) => job.status === "running");
  const queued = active.filter((job) => job.status === "admitting" || job.status === "queued" || job.status === "claimed");
  const working = active.filter((job) => job.status === "running" || job.status === "claimed");
  const activeGpu = working.find((job) => traceJobRunner(jobFacts(job)) === "gpu-worker") ?? working[0];

  /* The brains and services, from their own health checks. */
  const service = (id: string, online: boolean, detail: string) => patch(id, { sub: `${detail} · ${online ? "online" : "offline"}`, status: online ? "online" : "offline" });
  patch("brain", { sub: chatOnline ? "online" : "offline", status: chatOnline ? "online" : "offline" });
  /* The planner is released outside planning by design (lib/projects/planner-residency.ts, owner decision D6): stopped
     there is its resting state, said in words and not drawn as a failure (UI review, 2026-12-12: the map lit it red
     beside a Director Brain that called the same state "installed, not running"). */
  patch("planner", plannerOnline ? { sub: "35B · online", status: "online" } : { sub: "35B · not running", status: "idle" });
  service("vlm", criticOnline, "VL-8B");

  /* The ledger and the worker. */
  patch("ledger", { sub: `${active.length} active · ${queued.length} waiting`, status: active.length ? "busy" : "idle" });
  patch("worker-lease", {
    sub: activeGpu?.lease_owner ? `${short(activeGpu.lease_owner, 6)} · gen ${activeGpu.worker_generation ?? "-"}` : "idle",
    status: activeGpu?.lease_owner ? "held" : "idle",
  });
  patch("gpu-worker", {
    sub: activeGpu ? `${traceJobTitle(jobFacts(activeGpu))}${activeGpu.stop_requested ? " · stopping" : ""}` : "idle",
    status: activeGpu ? "busy" : "idle",
  });
  const batch = working.find((job) => job.kind === "render-batch");
  patch("batch-planner", { sub: batch ? `batch · ${batchProgress(batch)}` : "idle", status: batch ? "busy" : "idle" });

  /* The heavy-work lock (cockpit_kv "ltx-slot"), read raw: this never expires a stale holder. */
  const slot = read(ltxSlotSnapshot, null);
  if (slot?.promptId) {
    const heartbeat = slot.heartbeatAt ?? slot.startedAt;
    const quiet = nowMs - heartbeat > 60_000 ? ` · no beat for ${ago(new Date(heartbeat).toISOString(), nowMs)}` : "";
    patch("gpu-lock", { sub: `held · ${slot.label || short(slot.promptId)}${quiet}`, status: "held" });
    hop("gpu-worker", "gpu-lock");
  } else {
    patch("gpu-lock", { sub: "free", status: "free" });
  }

  /* The guardian: what is warm, and whether it is holding the next claim. */
  const warm = kvValue("resident-engine");
  const hold = read(readVramHold, null);
  patch("model-residency", {
    sub: hold ? `holding the next job · ${hold.reason}` : warm ? `${warm} warm` : "nothing warm",
    status: hold ? "holding" : warm ? "warm" : "cold",
  });
  const host = read(sources.hostMemory, { availableGb: null, swapUsedGb: null } as HostMemoryPressure);
  patch("host", {
    sub: host.availableGb == null ? "not readable" : `${host.availableGb.toFixed(0)} GB free${gpu.memoryKind === "unified" ? " (shared)" : ""}`,
    status: host.availableGb == null ? "unknown" : hostRamIsShort(host) ? "short" : "ok",
  });

  /* ComfyUI's memory mode: a switch in flight, else the last one the journal settled. */
  const switching = read(() => inFlightComfyPolicySwitches(nowMs), []);
  const journal = read(readComfyPolicySwitches, []);
  const lastSwitch = journal[journal.length - 1];
  patch("comfy-memory-policy", switching.length
    ? { sub: `switching ${switching[0].from} to ${switching[0].to}`, status: "switching" }
    : { sub: lastSwitch ? `${lastSwitch.phase === "verified" ? lastSwitch.to : lastSwitch.from} · last switch ${ago(lastSwitch.closedAt ?? lastSwitch.issuedAt, nowMs)} ago` : "no switch recorded", status: "steady" });
  if (switching.length) { hop("model-residency", "comfy-memory-policy"); }

  /* ComfyUI is running a prompt when its newest recorded message is a start or a node, two minutes old at most.
     The trace bridge connects only while work is queued, so an unconnected bridge is quiet, not a fault. */
  const comfyLast = receipts.find((receipt) => receipt.source === "comfy");
  const comfyBusy = Boolean(comfyLast && ["comfy.executing", "comfy.execution_start", "comfy.cached"].includes(comfyLast.kind) && nowMs - Date.parse(comfyLast.ts) < 2 * 60 * 1000);
  patch("comfy-exec", {
    sub: comfyBusy && comfyLast
      ? String(comfyLast.meta.title ?? comfyLast.meta.classType ?? comfyLast.nodeId ?? "running").slice(0, 28)
      : view.comfyOnline ? "listening" : "trace not connected",
    status: comfyBusy ? "busy" : view.comfyOnline ? "online" : "idle",
  });
  const gpuNode = traceGpuNode(gpu, read(sources.hostLabel, "GPU"));
  patch("gpu", gpuNode);
  patch("store", { sub: projects.length ? plural(projects.length, "project") : "no projects", status: "ok" });
  patch("output", { sub: !activeGpu?.project_id ? "" : activeGpu.project_id === "__library__" ? "library" : projectNames.get(activeGpu.project_id) ?? short(activeGpu.project_id) });

  /* Training: the ledger row carries the supervisor's progress. */
  const training = active.find((job) => job.kind === "training");
  patch("trainer", training
    ? { sub: trainingCaption(training), status: training.status === "running" ? "busy" : "waiting" }
    : { sub: "idle", status: "idle" });
  if (training && training.status === "running") hop("gpu-worker", "trainer");

  /* Forensics: its own analyzer service, and its analyses on the shared worker. */
  const forensic = active.find((job) => job.kind === "forensic-analysis");
  patch("forensics", {
    sub: forensic ? `${traceJobTitle(jobFacts(forensic))} · ${forensic.status}` : forensicsOnline ? "online · idle" : "offline",
    status: forensic ? "busy" : forensicsOnline ? "online" : "offline",
  });
  if (forensic && (forensic.status === "running" || forensic.status === "claimed")) hop("gpu-worker", "forensics");

  /* Adapters: the registry, and whether a job on the ledger loads one now. */
  const adapters = read(() => listAdapters({ limit: 500 }), [] as ReturnType<typeof listAdapters>);
  const usable = adapters.filter((adapter) => adapter.state === "available" || adapter.state === "candidate").length;
  const loading = working.some((job) => /cockpit\/[a-f0-9]{64}\.safetensors/.test(job.payload_json));
  const imported = adapters.find((adapter) => nowMs - Date.parse(adapter.importedAt) < LIT_WINDOW_MS);
  patch("adapters", {
    sub: adapters.length ? `${plural(usable, "usable adapter")}${loading ? " · one loading now" : ""}` : "none registered",
    status: loading ? "busy" : adapters.length ? "ok" : "empty",
  });
  if (loading) hop("adapters", "comfy-queue");
  if (imported) hop("trainer", "adapters");

  /* The R&D Lab: its ladders and chains, and Runs on the ledger. */
  const ladders = read(listActiveLabLadders, [] as ReturnType<typeof listActiveLabLadders>);
  const chains = read(listRunningLabChains, [] as ReturnType<typeof listRunningLabChains>);
  const labRuns = working.filter((job) => traceJobIsLab(jobFacts(job)));
  const labParts = [
    ladders.length ? plural(ladders.length, "ladder") : null,
    chains.length ? plural(chains.length, "chain") : null,
    labRuns.length ? plural(labRuns.length, "Run") : null,
  ].filter(Boolean);
  patch("lab", { sub: labParts.length ? labParts.join(" · ") : "idle", status: labParts.length ? "busy" : "idle" });
  if (ladders.length || chains.some((chain) => labChainHasGpuWorkAhead(chain)) || labRuns.length) hop("lab", "ledger");
  if (chains.some((chain) => chain.step === "join" || chain.step === "master")) { hop("lab", "next-api"); }

  /* Director planning passes (planning_jobs), run by the planning runner on the planner brain. */
  const passes = read(listActivePlanningJobs, [] as ReturnType<typeof listActivePlanningJobs>);
  const passRunning = passes.filter((pass) => pass.status === "running");
  patch("planning-runner", {
    sub: passes.length ? [passRunning.length ? `${plural(passRunning.length, "pass", "passes")} running` : null, passes.length > passRunning.length ? `${passes.length - passRunning.length} waiting` : null].filter(Boolean).join(" · ") : "idle",
    status: passRunning.length ? "busy" : passes.length ? "waiting" : "idle",
  });
  if (passRunning.length) { hop("next-api", "planning-runner"); hop("planning-runner", "planner"); }

  for (const edge of edges) edge.active ||= litHops.has(`${edge.from}>${edge.to}`);

  /* What is happening now, in plain words. */
  const nowJobs: TraceNowJob[] = active.map((job) => ({
    ...jobFacts(job),
    id: job.id,
    status: job.status,
    detail: job.kind === "training" ? trainingDetail(job) : job.kind === "render-batch" ? `Render batch · ${batchProgress(job)}` : null,
  }));
  const now: TraceNowLine[] = traceNowLinesForJobs(nowJobs);
  for (const ladder of ladders) {
    now.push({ id: `ladder:${ladder.ladderId}`, text: `Lab ladder “${ladder.name}” · cell ${Math.min(ladder.cursor + 1, ladder.cellCount)} of ${ladder.cellCount}${ladder.state === "stopping" ? " · stopping" : ""}`, nodeId: "lab", tone: "accent" });
  }
  for (const chain of chains) {
    const done = chain.windows.filter((window) => window.status === "completed").length;
    const where = chain.step === "join" ? "joining its windows (CPU)" : chain.step === "master" ? "writing its master (CPU)" : chain.windows.length ? `window ${Math.min(done + 1, chain.windows.length)} of ${chain.windows.length}` : "preparing";
    now.push({ id: `chain:${chain.chainId}`, text: `Lab ${chain.tool === "upscale" ? "upscale" : "video to video"} · ${where}`, nodeId: "lab", tone: "accent" });
  }
  for (const pass of passRunning) {
    now.push({ id: `pass:${pass.id}`, text: `Planning ${pass.stage.replace(/[-_]/g, " ")} for ${projectNames.get(pass.projectId) ?? "a project"}`, nodeId: "planning-runner", tone: "accent" });
  }
  if (passes.length > passRunning.length) {
    now.push({ id: "passes-waiting", text: `${plural(passes.length - passRunning.length, "planning pass", "planning passes")} waiting`, nodeId: "planning-runner", tone: "warm" });
  }
  for (const entry of switching) {
    /* The System page's stop and start (2026-11-23) are not memory-mode switches; `stopped` is never a mode. */
    const text = entry.to === "stopped"
      ? "ComfyUI stopping (from the System page)"
      : entry.reason === "system-page-start"
        ? `ComfyUI starting under ${entry.to} (from the System page)`
        : `ComfyUI restarting to switch memory mode (${entry.from} to ${entry.to})`;
    now.push({ id: `switch:${entry.id}`, text, nodeId: "comfy-memory-policy", tone: "warm" });
  }
  if (hold) now.push({ id: "guardian-hold", text: `Guardian holding the next GPU job: ${hold.reason}`, nodeId: "model-residency", tone: "warm" });

  return {
    ts: new Date(nowMs).toISOString(),
    nodes,
    edges,
    signals: uniqueSignals,
    receipts: receipts.slice(0, 80),
    now,
    stats: {
      activeJobs: active.length,
      queuedJobs: queued.length,
      runningJobs: running.length,
      traceReceipts: receipts.length,
    },
    bridge: {
      comfyOnline: view.comfyOnline,
      url: COMFY_URL,
    },
  };
}
