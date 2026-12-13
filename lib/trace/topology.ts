/**
 * THE GLASS BOX'S MAP (2026-11-16): every part of the studio the trace graph
 * draws, where it sits, what it is in plain words, and how a recorded signal's
 * path is read onto it. Client-safe and pure: the Logs page draws from this and
 * the trace snapshot (lib/trace/snapshot.ts) builds from it, so the two cannot
 * disagree about which parts exist.
 *
 * WHY THE ALIASES. Emitters across the studio name the part a signal travelled
 * through ("trainer", "planner", "writers-room", "comfy-memory-policy", "vlm",
 * "host", ...). Until this map existed none of those were drawn, so the page
 * dropped every such hop: a training run, a planning pass, a memory-mode switch
 * and a guardian host-RAM wait never moved a dot. The stored path is the
 * emitter's own record and is never rewritten; `canonicalTracePath` only reads
 * it onto the parts below.
 */

export type TraceNodeKind = "control" | "render" | "compute" | "store" | "output" | "error";
export type TraceLevel = "info" | "good" | "warn" | "error";
/** Where a part sits in the flow of work, for the readable list beside the graph. */
export type TraceStage = "start" | "think" | "queue" | "run" | "results";

export interface TraceNodeSpec {
  readonly id: string;
  /** The short caption drawn under the dot. */
  readonly label: string;
  /** The part's name in plain words. */
  readonly title: string;
  /** What it is, in a sentence a newcomer can read. */
  readonly about: string;
  readonly kind: TraceNodeKind;
  readonly stage: TraceStage;
  /** 0..1 of the drawing's width. */
  readonly x: number;
  /** In units of TRACE_BASE_HEIGHT; a job lane below the map may pass 1. */
  readonly y: number;
}

export interface TraceEdgeSpec {
  readonly from: string;
  readonly to: string;
  readonly kind: TraceNodeKind;
}

/** CSS pixels of the drawing's base height; y coordinates are fractions of it. */
export const TRACE_BASE_HEIGHT = 420;

/* Ten columns and five rows. The layout is held by tests/trace-topology.test.mjs:
   no two parts' captions overlap and no line passes through a third part. */
const X = { a: 0.04, b: 0.13, c: 0.23, d: 0.33, e: 0.43, f: 0.53, g: 0.63, h: 0.73, i: 0.83, j: 0.95 } as const;
const Y = [0.08, 0.28, 0.48, 0.68, 0.88] as const;

export const TRACE_STAGES: readonly { readonly id: TraceStage; readonly title: string; readonly blurb: string }[] = Object.freeze([
  { id: "start", title: "Where work starts", blurb: "A page or the R&D Lab asks; the server's routes answer." },
  { id: "think", title: "Thinking", blurb: "The local brains that write and read words and pictures, and the checks on the words a render gets." },
  { id: "queue", title: "Queue and locks", blurb: "The job ledger and the locks that keep heavy work to one at a time." },
  { id: "run", title: "Running", blurb: "The workers and engines doing the heavy work, and the memory they share." },
  { id: "results", title: "Results", blurb: "Where finished pictures, clips, stems and adapters land." },
]);

export const TRACE_NODES: readonly TraceNodeSpec[] = Object.freeze([
  { id: "browser", label: "Browser", title: "Your browser", about: "The pages you have open. A click that starts work begins here.", kind: "control", stage: "start", x: X.a, y: Y[2] },
  { id: "lab", label: "R&D Lab", title: "R&D Lab", about: "Lab Runs, Ladders (a series of Runs, one at a time) and Upscale or Video to Video chains (windows rendered as Runs, then a CPU join and master). Surprise me and Suggest ask the local brains from here.", kind: "control", stage: "start", x: X.a, y: Y[3] },
  { id: "next-api", label: "Next API", title: "Studio server", about: "The studio's routes. Every request from a page, and every Lab chain's CPU join and master, runs here.", kind: "control", stage: "start", x: X.b, y: Y[2] },
  { id: "planning-runner", label: "Planning runner", title: "Planning runner", about: "Runs the Director's planning passes (song notes, pitches, design, shot plans) one at a time, in its own process outside the studio server.", kind: "control", stage: "think", x: X.b, y: Y[0] },
  { id: "planner", label: "Planner brain", title: "Planner brain (35B)", about: "The large local model that writes planning passes (llama-server on :8092). The guardian stops it before a still or a clip loads, and it starts only while nothing is rendering.", kind: "compute", stage: "think", x: X.c, y: Y[0] },
  { id: "brain", label: "Chat brain", title: "Chat brain (4B)", about: "The small local model for Director chat, suggestions, Surprise me and Suggest (llama-server on :8090).", kind: "compute", stage: "think", x: X.d, y: Y[0] },
  { id: "vlm", label: "Vision critic", title: "Vision critic (Qwen3-VL-8B)", about: "Reads pictures and clips: describes characters and scenes, reviews keyframes, and answers the Lab's picture and clip questions (llama-server on :8091, CPU).", kind: "compute", stage: "think", x: X.c, y: Y[3] },
  { id: "prompt-contract", label: "Prompt guard", title: "Prompt guard", about: "Binds the exact words and pictures a render gets, so nothing is added at queue time.", kind: "control", stage: "think", x: X.e, y: Y[0] },
  { id: "template", label: "Template", title: "Workflow template", about: "The versioned workflow graph a render is compiled from, checked against its pinned hash.", kind: "render", stage: "think", x: X.f, y: Y[0] },
  { id: "ledger", label: "Ledger", title: "Job ledger", about: "Every queued, running and finished job, kept in the studio database.", kind: "store", stage: "queue", x: X.c, y: Y[2] },
  { id: "batch-planner", label: "Batch plan", title: "Batch planner", about: "Orders a render batch: which shots get a still or a clip, one after another.", kind: "control", stage: "queue", x: X.d, y: Y[3] },
  { id: "worker-lease", label: "Lease", title: "Worker lease", about: "The GPU worker's hold on its current job, renewed while it works so a worker that died can be noticed.", kind: "store", stage: "queue", x: X.d, y: Y[2] },
  { id: "gpu-lock", label: "Heavy-work lock", title: "Heavy-work lock", about: "One heavy job on the GPU at a time. Shows who holds it and since when.", kind: "store", stage: "queue", x: X.e, y: Y[1] },
  { id: "gpu-worker", label: "GPU worker", title: "GPU worker", about: "The one worker that claims the next job from the ledger and runs it: stills, clips, Lab Runs, training and analyses take turns here.", kind: "render", stage: "run", x: X.e, y: Y[2] },
  { id: "model-residency", label: "Guardian", title: "Residency guardian", about: "Decides which model stays loaded, frees memory before heavy work, and holds the next job when there is not enough memory for it.", kind: "compute", stage: "run", x: X.g, y: Y[1] },
  { id: "comfy-memory-policy", label: "Memory mode", title: "ComfyUI memory mode", about: "How ComfyUI holds models in memory. Switching it restarts ComfyUI, which can take several minutes.", kind: "control", stage: "run", x: X.h, y: Y[0] },
  { id: "host", label: "Host memory", title: "Host memory", about: "The memory the guardian checks before loading a model. On a unified-memory machine (DGX Spark) the GPU uses this same pool.", kind: "store", stage: "run", x: X.j, y: Y[0] },
  { id: "comfy-queue", label: "Comfy queue", title: "ComfyUI queue", about: "Workflows waiting for ComfyUI to run them.", kind: "render", stage: "run", x: X.g, y: Y[2] },
  { id: "comfy-exec", label: "Comfy exec", title: "ComfyUI running", about: "ComfyUI running a workflow, node by node. The caption names the node running now.", kind: "compute", stage: "run", x: X.h, y: Y[2] },
  { id: "gpu", label: "GPU", title: "GPU", about: "The graphics processor doing the heavy work.", kind: "compute", stage: "run", x: X.j, y: Y[1] },
  { id: "trainer", label: "Trainer", title: "Trainer", about: "Trains LoRA adapters (ai-toolkit or ltx-trainer) in its own process under the training supervisor, outside ComfyUI.", kind: "compute", stage: "run", x: X.f, y: Y[3] },
  { id: "forensics", label: "Forensics", title: "Forensics analyzers", about: "The Forensics Lab's own analyzer service. Its CPU analyses take turns through the GPU worker because the machine's memory is shared.", kind: "compute", stage: "run", x: X.e, y: Y[3] },
  { id: "adapters", label: "Adapters", title: "Adapter registry", about: "The LoRA adapters you can Judge and Use. A render loads only a registered adapter.", kind: "store", stage: "results", x: X.g, y: Y[3] },
  { id: "continuity", label: "Continuity", title: "Continuity", about: "Carries one segment's last frame into the next, so a chained take stays continuous.", kind: "render", stage: "results", x: X.i, y: Y[3] },
  { id: "audio-analyzer", label: "Audio map", title: "Audio map", about: "Reads a song: its beats, sections and timing.", kind: "store", stage: "results", x: X.b, y: Y[3] },
  { id: "demucs", label: "Demucs", title: "Stem separation", about: "Splits a song into stems: vocals, drums, bass and the rest.", kind: "compute", stage: "results", x: X.b, y: Y[4] },
  { id: "store", label: "Store", title: "Project store", about: "Projects, shots, characters and their accepted media.", kind: "store", stage: "results", x: X.c, y: Y[4] },
  { id: "output", label: "Output", title: "Output files", about: "Finished stills, clips and exports on disk.", kind: "output", stage: "results", x: X.h, y: Y[4] },
  { id: "ffmpeg", label: "FFmpeg", title: "FFmpeg", about: "Joins, encodes and exports video.", kind: "output", stage: "results", x: X.j, y: Y[4] },
]);

export const TRACE_EDGES: readonly TraceEdgeSpec[] = Object.freeze([
  { from: "browser", to: "next-api", kind: "control" },
  { from: "lab", to: "next-api", kind: "control" },
  { from: "lab", to: "ledger", kind: "store" },
  { from: "next-api", to: "planning-runner", kind: "control" },
  { from: "planning-runner", to: "planner", kind: "compute" },
  { from: "next-api", to: "planner", kind: "compute" },
  { from: "next-api", to: "brain", kind: "control" },
  { from: "next-api", to: "vlm", kind: "compute" },
  { from: "brain", to: "prompt-contract", kind: "control" },
  { from: "prompt-contract", to: "template", kind: "render" },
  { from: "template", to: "model-residency", kind: "render" },
  { from: "next-api", to: "ledger", kind: "store" },
  { from: "ledger", to: "batch-planner", kind: "control" },
  { from: "ledger", to: "worker-lease", kind: "store" },
  { from: "ledger", to: "vlm", kind: "compute" },
  { from: "vlm", to: "store", kind: "store" },
  { from: "worker-lease", to: "gpu-worker", kind: "render" },
  { from: "gpu-worker", to: "gpu-lock", kind: "store" },
  { from: "gpu-worker", to: "model-residency", kind: "render" },
  { from: "model-residency", to: "comfy-queue", kind: "render" },
  { from: "model-residency", to: "comfy-memory-policy", kind: "control" },
  { from: "model-residency", to: "host", kind: "store" },
  { from: "model-residency", to: "gpu", kind: "compute" },
  { from: "comfy-queue", to: "comfy-exec", kind: "render" },
  { from: "comfy-exec", to: "gpu", kind: "compute" },
  { from: "comfy-exec", to: "output", kind: "output" },
  { from: "gpu-worker", to: "continuity", kind: "render" },
  { from: "continuity", to: "comfy-queue", kind: "render" },
  { from: "gpu-worker", to: "trainer", kind: "compute" },
  { from: "trainer", to: "adapters", kind: "store" },
  { from: "adapters", to: "comfy-queue", kind: "render" },
  { from: "gpu-worker", to: "forensics", kind: "compute" },
  { from: "ffmpeg", to: "output", kind: "output" },
  { from: "output", to: "store", kind: "store" },
  { from: "next-api", to: "audio-analyzer", kind: "store" },
  { from: "audio-analyzer", to: "demucs", kind: "compute" },
  { from: "demucs", to: "store", kind: "store" },
  { from: "next-api", to: "store", kind: "store" },
]);

export const TRACE_NODE_IDS: ReadonlySet<string> = new Set(TRACE_NODES.map((node) => node.id));

/**
 * Names emitters use for a part this map draws under another id. Each is a hop
 * a real emitter writes today (grep the id): the stored receipt keeps it as
 * written and the graph reads it here.
 */
export const TRACE_NODE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  /* lib/projects/planning/runner.ts, stage-kit.ts and lib/brain/room-pass.ts: a pass's room, then its stage. */
  "writers-room": "planning-runner",
  /* lib/projects/model-residency.ts: the pool emptied for a training run. */
  "external-trainer": "trainer",
  /* lib/lab/comfy-runtime-policy-server.ts and model-residency.ts: ComfyUI restarted in place, or told to load node packs at its next start. */
  "restart-in-place": "comfy-memory-policy",
  "comfy-node-packs": "comfy-memory-policy",
  /* lib/lab/comfy-runtime-policy-server.ts: the System page's start and stop of the Spark's ComfyUI unit (2026-11-23). */
  "start-unit": "comfy-memory-policy",
  "stop-unit": "comfy-memory-policy",
  /* app/api/system/service/route.ts and model-residency.ts: the System page's service controls are studio routes. */
  "system-service": "next-api",
  system: "next-api",
  /* lib/projects/heavy-library-watcher.ts: the guardian's watcher for a heavy library render. */
  "heavy-library-watcher": "model-residency",
  /* model-residency.ts: a heavy library render prepared by the GPU worker. */
  "library-render": "gpu-worker",
  /* lib/projects/render-stage-server.ts: the template's pinned-hash check. */
  "template-parity": "template",
  /* gpu-job-store.ts and scene-builder-shot-plan-reconcile.ts: records in the project store. */
  "character-store": "store",
  "scene-builder-store": "store",
});

/**
 * A recorded path, read onto the drawn parts. Aliases resolve; a hop after a
 * planning room that names a stage ("song-notes", "pitch") is the planner brain
 * the pass runs on; anything else this map does not draw is skipped rather than
 * guessed; repeated hops collapse. `known` adds the snapshot's job lanes.
 */
export function canonicalTracePath(path: readonly string[], known: ReadonlySet<string> = TRACE_NODE_IDS): string[] {
  const out: string[] = [];
  let inRoom = false;
  for (const raw of path) {
    let id = TRACE_NODE_ALIASES[raw] ?? raw;
    if (!TRACE_NODE_IDS.has(id) && !known.has(id)) {
      if (!inRoom) continue;
      id = "planner";
    }
    inRoom = raw === "writers-room" || (inRoom && id === "planner");
    if (out[out.length - 1] !== id) out.push(id);
  }
  return out;
}

/** The facts of one ledger job the graph needs to place and name it. */
export interface TraceJobFacts {
  readonly kind: string;
  readonly stage?: string | null;
  readonly resourceType?: string | null;
}

/** The part that does a ledger job's work. */
export function traceJobRunner(job: TraceJobFacts): string {
  switch (job.kind) {
    case "render-batch": return "batch-planner";
    case "audio-separation": return "demucs";
    case "character-description":
    case "scene-builder-analysis":
    case "scene-builder-shot-plan": return "vlm";
    case "training": return "trainer";
    case "forensic-analysis": return "forensics";
    default: return "gpu-worker";
  }
}

/** A ledger job's kind in plain words. */
export function traceJobTitle(job: TraceJobFacts): string {
  switch (job.kind) {
    case "render-stage": return job.stage === "keyframe" ? "Still" : job.stage === "clip" ? "Clip" : "Render";
    case "render-chain": return "Chained take";
    case "render-batch": return "Render batch";
    case "audio-separation": return "Stem separation";
    case "motion-polish": return "Motion polish";
    case "character-description": return "Character description";
    case "scene-builder-analysis": return "Scene analysis";
    case "scene-builder-shot-plan": return "Scene shot plan";
    case "workflow-package": return job.resourceType === "lab-run" ? "Lab Run" : "Package Run";
    case "training": return "Training";
    case "forensic-analysis": return job.resourceType === "research-scene-view" ? "Research scene view" : "Forensic analysis";
    case "riemann-task": return "Riemann Lab task";
    default: return job.kind;
  }
}

/** Is this ledger job one of the R&D Lab's? */
export function traceJobIsLab(job: TraceJobFacts): boolean {
  return job.kind === "workflow-package" && job.resourceType === "lab-run";
}

/**
 * A ledger receipt's path for the job it names. A job's status receipts are
 * written with a default path chosen before anyone knew the job's kind (a
 * training run's success was drawn to OUTPUT and STORE). The ledger row says
 * what the job is, so the graph draws the hop to the part that did the work and
 * starts a Lab Run's journey at the Lab. A path the emitter chose deliberately
 * (one naming a runner already) is left as it is.
 */
export function routeTracePathForJob(path: readonly string[], job: TraceJobFacts | null | undefined): string[] {
  if (!job) return [...path];
  const runner = traceJobRunner(job);
  let out = [...path];
  if (traceJobIsLab(job)) {
    if (out[0] === "browser") out[0] = "lab";
    else if (out[0] === "next-api") out = ["lab", ...out];
  }
  if (runner !== "gpu-worker" && runner !== "batch-planner" && !out.includes(runner)) {
    const at = out.indexOf("gpu-worker");
    /* The render-only hops after the worker (warmth, ComfyUI, output) are not where this job went; a
       failure's hop back to the ledger is. */
    if (at >= 0) out = [...out.slice(0, at + 1), runner, ...out.slice(at + 1).filter((id) => id === "ledger")];
  }
  return out;
}

/** The GPU node's name, from the GPU's own report, else the machine's hardware profile. */
export interface TraceGpuFacts {
  readonly available: boolean;
  readonly name?: string;
  readonly utilGpu?: number | null;
  readonly memUsedMB?: number | null;
  readonly memTotalMB?: number | null;
  readonly memoryKind?: "discrete" | "unified";
  readonly tempC?: number | null;
}

export function traceGpuNode(gpu: TraceGpuFacts, hostLabel: string): { label: string; title: string; sub: string; status: string; about: string } {
  const reported = gpu.name?.trim() ? gpu.name.trim() : null;
  const short = reported ? reported.replace(/^NVIDIA\s+/i, "").replace(/^GeForce\s+/i, "") : null;
  const label = (short ?? hostLabel).slice(0, 18);
  const unified = gpu.memoryKind === "unified";
  const memory = gpu.memUsedMB != null && gpu.memTotalMB
    ? `${(gpu.memUsedMB / 1024).toFixed(0)}/${(gpu.memTotalMB / 1024).toFixed(0)} GB`
    : null;
  const sub = gpu.available
    ? [gpu.utilGpu != null ? `${gpu.utilGpu}% busy` : null, memory, gpu.tempC != null ? `${gpu.tempC}°C` : null].filter(Boolean).join(" · ") || "reporting"
    : "not reporting";
  return {
    label,
    title: `${reported ?? `${hostLabel} GPU`}${reported && hostLabel && !reported.includes(hostLabel) ? ` · ${hostLabel}` : ""}`,
    sub,
    status: gpu.available ? "online" : "unavailable",
    about: unified
      ? "The graphics processor doing the heavy work. Its memory is the machine's own (unified): models, the brains and the system share one pool."
      : "The graphics processor doing the heavy work, with its own memory.",
  };
}

/** One line of what the studio is doing now, in plain words. */
export interface TraceNowLine {
  readonly id: string;
  readonly text: string;
  readonly nodeId: string;
  readonly tone: "accent" | "warm" | "good" | "danger";
}

/**
 * The page header's headline: "Idle", or the first piece of work in progress
 * the way a person says it ("1 clip rendering", "Training Bandwidth · step
 * 1,200 of 2,000"). The page lists the rest under it.
 */
export function traceNowSentence(lines: readonly TraceNowLine[]): string {
  return lines[0]?.text ?? "Idle";
}

const RENDER_WORDS: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  Still: ["still", "stills"],
  Clip: ["clip", "clips"],
  Render: ["render", "renders"],
  "Chained take": ["chained take", "chained takes"],
  "Lab Run": ["Lab Run", "Lab Runs"],
  "Package Run": ["package Run", "package Runs"],
  "Motion polish": ["motion polish", "motion polishes"],
});

/** A job as the header counts it. */
export interface TraceNowJob extends TraceJobFacts {
  readonly id: string;
  readonly status: string;
  /** "Training Bandwidth · step 1,200 of 2,000", when the ledger row carries it. */
  readonly detail?: string | null;
}

/**
 * Plain-words lines for the jobs on the ledger: renders of one kind are counted
 * together ("2 clips rendering"); everything else gets its own line; waiting
 * jobs are one count at the end.
 */
export function traceNowLinesForJobs(jobs: readonly TraceNowJob[]): TraceNowLine[] {
  const working = jobs.filter((job) => job.status === "running" || job.status === "claimed");
  const waiting = jobs.filter((job) => job.status === "queued" || job.status === "admitting");
  const lines: TraceNowLine[] = [];
  const counted = new Map<string, { n: number; nodeId: string }>();
  for (const job of working) {
    const title = traceJobTitle(job);
    if (RENDER_WORDS[title]) {
      const entry = counted.get(title) ?? { n: 0, nodeId: traceJobIsLab(job) ? "lab" : traceJobRunner(job) };
      entry.n += 1;
      counted.set(title, entry);
      continue;
    }
    lines.push({ id: `job:${job.id}`, text: job.detail?.trim() || `${title} running`, nodeId: traceJobRunner(job), tone: "accent" });
  }
  const renders: TraceNowLine[] = [...counted].map(([title, { n, nodeId }]) => {
    const [one, many] = RENDER_WORDS[title];
    return { id: `render:${title}`, text: `${n} ${n === 1 ? one : many} rendering`, nodeId, tone: "accent" };
  });
  lines.unshift(...renders);
  if (waiting.length) {
    lines.push({ id: "waiting", text: `${waiting.length} waiting in the queue`, nodeId: "ledger", tone: "warm" });
  }
  return lines;
}
