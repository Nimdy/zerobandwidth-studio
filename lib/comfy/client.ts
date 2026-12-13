import "server-only";
import { readFileSync } from "node:fs";
import { COCKPIT_CLIENT_ID, COMFY_URL } from "@/lib/comfy/config";
import {
  TemplateParityError,
  assertTemplateParity,
  stableJsonSha256,
  type GuardedTemplateCompilation,
} from "@/lib/comfy/template-parity";
import type { ComfyRef, RenderStatus } from "@/lib/projects/types";
import { emitTrace, rememberPromptWorkflow } from "@/lib/trace/runtime";
import { cancelPromptWithRequest } from "@/lib/comfy/cancel";
import {
  conservativeFreeVramBytes,
  HEADROOM_CONFIRM_READINGS,
  nextHeadroomStreak,
} from "@/lib/comfy/vram-headroom";
import { parseMeminfoBytes } from "@/lib/system/hardware/facts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  readHostMemorySampleBeforeSubmit,
  type HostMemoryBytes,
  recordHostMemorySubmitted,
  sampleHostMemory,
} from "@/lib/comfy/host-memory-watch";
import { recordTorchAllocatorSample } from "@/lib/comfy/torch-allocator-watch";

export { COCKPIT_CLIENT_ID, COMFY_URL } from "@/lib/comfy/config";

/**
 * Thin server-side client for a *local* ComfyUI instance.
 *
 * ComfyUI is never exposed to the browser — every call goes through here,
 * which runs only in Next.js server code. Keep it that way so the app stays
 * the single gatekeeper (auth / rate limits / storage can be added later).
 */
const VIDEO_EXTENSIONS = [".mp4", ".webm", ".mkv", ".mov", ".gif"];

/** Fetch with a timeout so a dead ComfyUI never hangs a request forever. */
async function comfyFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${COMFY_URL}${path}`, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new ComfyError(`ComfyUI did not respond within ${timeoutMs}ms`, 504);
    }
    throw new ComfyError(
      `Cannot reach ComfyUI at ${COMFY_URL}. Is it running?`,
      502,
    );
  } finally {
    clearTimeout(timer);
  }
}

export class ComfyError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "ComfyError";
    this.status = status;
  }
}

/**
 * The `/prompt` POST was attempted, but its response could not prove whether
 * ComfyUI accepted the request. Callers with a deterministic prompt UUID must
 * probe queue/history instead of retrying or terminalizing the render.
 */
export class ComfyPromptSubmissionAmbiguousError extends ComfyError {
  readonly expectedPromptId: string | null;
  readonly requestMayHaveBeenAccepted = true as const;

  constructor(message: string, expectedPromptId: string | null, status = 502) {
    super(message, status);
    this.name = "ComfyPromptSubmissionAmbiguousError";
    this.expectedPromptId = expectedPromptId;
  }
}

export function isComfyPromptSubmissionAmbiguousError(
  error: unknown,
): error is ComfyPromptSubmissionAmbiguousError {
  return error instanceof ComfyPromptSubmissionAmbiguousError;
}

/**
 * Ask ComfyUI to unload models and free VRAM. Called between pipeline stages so
 * the next stage's model loads into a clean GPU (the 2-stage swap Z-Image↔WAN
 * otherwise OOMs on a 32GB card during fp8 quantization).
 */
export async function freeComfyMemory(): Promise<void> {
  try {
    await comfyFetch(
      "/free",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unload_models: true, free_memory: true }),
      },
      10_000,
    );
  } catch {
    // best-effort — a failure here just means the next load might be tighter
  }
}

/**
 * Honest free VRAM (bytes) on the physical 32GB card, or null if unreadable.
 *
 * Do not read `vram_free` raw: on this WSL/WDDM box it can report enough for
 * LTX while ~20GB of Qwen is still resident (2026-09-06 freeze). The number
 * is `conservativeFreeVramBytes` in `vram-headroom.ts`.
 */
export async function comfyVramFree(): Promise<number | null> {
  const policy = currentRuntimePolicy();
  if (policy.vramHeadroom === "host-meminfo") {
    try {
      return parseMeminfoBytes(readFileSync("/proc/meminfo", "utf8")).hostMemAvailableBytes;
    } catch {
      return null;
    }
  }
  try {
    const res = await comfyFetch("/system_stats", {}, 3_000);
    if (!res.ok) return null;
    const stats = (await res.json()) as {
      devices?: { vram_total?: number; vram_free?: number }[];
    };
    return conservativeFreeVramBytes(
      stats.devices?.[0],
      policy.physicalVramBytes,
    );
  } catch {
    return null;
  }
}

/**
 * After a model unload, WAIT until VRAM is actually reclaimed before the caller
 * loads the next model — the guard against loading model B on top of a
 * still-resident model A (the VRAM-oversubscription WSL freeze). Adaptive: returns
 * once honest free VRAM stays at or above `minFreeBytes` for
 * `HEADROOM_CONFIRM_READINGS` consecutive polls (a single spike is how the
 * 24GB LTX floor believed WDDM on 2026-09-06), caps at `timeoutMs` so a
 * lazy/ineffective free never blocks forever, and returns null (→ caller
 * decides) when VRAM is unreadable. Returns the final free bytes.
 */
export async function waitForVramHeadroom(
  minFreeBytes: number,
  timeoutMs = 25_000,
  getFree: () => Promise<number | null> = comfyVramFree,
): Promise<number | null> {
  const deadline = Date.now() + timeoutMs;
  let streak = 0;
  for (;;) {
    const free = await getFree();
    if (free == null) return null; // can't read → don't block the render
    streak = nextHeadroomStreak(streak, free, minFreeBytes);
    if (streak >= HEADROOM_CONFIRM_READINGS) return free;
    if (Date.now() >= deadline) return free; // gave up waiting → caller refuses or warns
    await new Promise((r) => setTimeout(r, 1_000));
  }
}

/**
 * Best-effort cancel request for ONE exact ComfyUI prompt id. The installed
 * jobs API atomically interrupts that id if running or dequeues it if pending.
 * This intentionally returns no "cancelled" proof: guarded callers must still
 * observe queue/history before releasing shot ownership or model residency.
 */
export async function cancelPrompt(promptId: string): Promise<void> {
  await cancelPromptWithRequest(promptId, comfyFetch);
}

/** List installed models grouped by folder type (checkpoints, loras, ...). */
export async function listModels(): Promise<Record<string, string[]>> {
  return (await readModelInventory()).models;
}

/**
 * The model files ComfyUI reports, by folder, and whether ComfyUI answered at all.
 *
 * `online` is whether `/models` answered with its folder list. It is NOT whether any model came back: a ComfyUI that
 * is up with no models installed answers an empty list, and that is an empty inventory, not an offline one. Empty
 * folders are left out of `models`, as `listModels` always did.
 */
export async function readModelInventory(): Promise<{ online: boolean; models: Record<string, string[]> }> {
  try {
    const res = await comfyFetch("/models", {}, 8_000);
    if (!res.ok) return { online: false, models: {} };
    const folders = (await res.json().catch(() => null)) as string[] | null;
    if (!Array.isArray(folders)) return { online: false, models: {} };
    const out: Record<string, string[]> = {};
    await Promise.all(
      folders.map(async (folder) => {
        try {
          const r = await comfyFetch(`/models/${encodeURIComponent(folder)}`, {}, 8_000);
          if (!r.ok) return;
          const files = (await r.json().catch(() => [])) as string[];
          if (Array.isArray(files) && files.length) out[folder] = files;
        } catch {
          /* skip folder */
        }
      }),
    );
    return { online: true, models: out };
  } catch {
    return { online: false, models: {} };
  }
}

/** Fetch ComfyUI's /object_info (registered node types + their input specs). */
export async function getObjectInfo(): Promise<Record<string, unknown> | null> {
  try {
    const res = await comfyFetch("/object_info", {}, 10_000);
    if (!res.ok) return null;
    return (await res.json().catch(() => null)) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

/** Is ComfyUI reachable right now? */
export async function checkHealth(): Promise<{
  online: boolean;
  url: string;
  detail?: string;
}> {
  try {
    const res = await comfyFetch("/system_stats", {}, 3_000);
    if (!res.ok) {
      return { online: false, url: COMFY_URL, detail: `HTTP ${res.status}` };
    }
    return { online: true, url: COMFY_URL };
  } catch (error) {
    return {
      online: false,
      url: COMFY_URL,
      detail: error instanceof Error ? error.message : "unknown",
    };
  }
}

async function postPrompt(
  workflow: unknown,
  clientId: string = COCKPIT_CLIENT_ID,
  desiredPromptId?: string,
): Promise<{ promptId: string; number: number }> {
  // Serialize before entering the transport ambiguity boundary. A circular or
  // otherwise invalid graph has definitely not crossed the HTTP boundary.
  const requestBody = JSON.stringify({
    prompt: workflow,
    client_id: clientId,
    ...(desiredPromptId ? { prompt_id: desiredPromptId } : {}),
  });
  // The Spark's MemAvailable at the moment of submission: the baseline a Run's
  // minimum is read against. Null, and no read at all, on every other profile.
  const beforeSubmitAtMs = Date.now();
  const hostBeforeSubmit = readHostMemorySampleBeforeSubmit();
  const memoryBeforeSubmit = hostBeforeSubmit?.reading ?? null;
  // The worker registers before submission; its fenced checkpoint owns this baseline.
  if (desiredPromptId) {
    try { memoryObservers.get(desiredPromptId)?.observer.onBaseline({
      atMs: beforeSubmitAtMs, hostMemory: hostBeforeSubmit?.bytes ?? null,
    }); } catch { /* advisory instrumentation never refuses submission */ }
  }
  let res: Response;
  try {
    res = await comfyFetch("/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: requestBody,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown transport failure";
    throw new ComfyPromptSubmissionAmbiguousError(
      `ComfyUI /prompt submission outcome is unknown: ${detail}`,
      desiredPromptId ?? null,
      error instanceof ComfyError ? error.status : 502,
    );
  }

  const body = (await res.json().catch(() => null)) as
    | { prompt_id?: string; number?: number; node_errors?: Record<string, unknown> }
    | null;

  if (!res.ok) {
    // ComfyUI returns 400 with node_errors when the graph is invalid.
    const nodeErrors = body?.node_errors;
    const detail =
      nodeErrors && Object.keys(nodeErrors).length
        ? JSON.stringify(nodeErrors)
        : `HTTP ${res.status}`;
    emitTrace({
      source: "comfy",
      kind: "workflow.rejected",
      level: "error",
      message: `ComfyUI rejected workflow: ${detail}`,
      path: ["gpu-worker", "model-residency", "comfy-queue", "comfy-exec"],
      meta: { nodeErrors },
    });
    throw new ComfyError(`ComfyUI rejected the workflow: ${detail}`, 502);
  }

  if (!body?.prompt_id) {
    // A successful HTTP response without the acceptance token cannot prove
    // whether ComfyUI queued the graph. It is the same recovery class as a
    // response lost after POST, not an explicit workflow rejection.
    throw new ComfyPromptSubmissionAmbiguousError(
      `ComfyUI /prompt returned HTTP ${res.status} without a prompt id; submission outcome is unknown.`,
      desiredPromptId ?? null,
      502,
    );
  }

  rememberPromptWorkflow(body.prompt_id, workflow, { clientId });
  recordHostMemorySubmitted(body.prompt_id, memoryBeforeSubmit);
  return { promptId: body.prompt_id, number: body.number ?? 0 };
}

/** Queue an ordinary prompt graph. Returns the ComfyUI prompt id. */
export async function queuePrompt(
  workflow: unknown,
  clientId: string = COCKPIT_CLIENT_ID,
): Promise<{ promptId: string; number: number }> {
  return postPrompt(workflow, clientId);
}

/**
 * Queue an ordinary graph under a caller-chosen id. Heavy direct routes use
 * this so a lost HTTP response still leaves one exact prompt to observe while
 * retaining the GPU lease.
 */
export async function queuePromptWithId(
  workflow: unknown,
  promptId: string,
  clientId: string = COCKPIT_CLIENT_ID,
): Promise<{ promptId: string; number: number }> {
  return postPrompt(workflow, clientId, promptId);
}

/**
 * Queue a graph compiled from a sovereign template. The entire parsed source
 * and the exact graph about to cross the HTTP boundary are checked again here;
 * a mutation introduced after compilation therefore fails before ComfyUI sees
 * it. Raw-byte pinning happens in the compiler and is carried in the receipt.
 */
export async function queueTemplatePrompt<T>(
  sourceWorkflow: T,
  compilation: GuardedTemplateCompilation<T>,
  options: {
    clientId?: string;
    promptId?: string;
    /** Last ownership gate, executed after parity and immediately before POST. */
    beforeSubmit?: () => void | Promise<void>;
  } = {},
): Promise<{ promptId: string; number: number }> {
  const sourceGraphSha256 = stableJsonSha256(sourceWorkflow);
  if (sourceGraphSha256 !== compilation.receipt.sourceGraphSha256) {
    throw new TemplateParityError(
      `Template source graph changed after compilation: expected ${compilation.receipt.sourceGraphSha256}, received ${sourceGraphSha256}`,
    );
  }

  const submittedGraphSha256 = stableJsonSha256(compilation.workflow);
  if (submittedGraphSha256 !== compilation.receipt.submittedGraphSha256) {
    throw new TemplateParityError(
      `Submitted graph changed after compilation: expected ${compilation.receipt.submittedGraphSha256}, received ${submittedGraphSha256}`,
    );
  }

  assertTemplateParity(
    sourceWorkflow,
    compilation.workflow,
    compilation.receipt.slots,
  );
  await options.beforeSubmit?.();
  return postPrompt(
    compilation.workflow,
    options.clientId ?? COCKPIT_CLIENT_ID,
    options.promptId,
  );
}

interface QueueEntry {
  // ComfyUI queue entries are tuples: [number, promptId, prompt, extra, outputs]
  0: number;
  1: string;
}

/** Resolve the live render state for a prompt id via /queue then /history. */
/**
 * GPU/host memory peaks per prompt, sampled opportunistically on every status
 * poll (all render paths funnel through getRenderStatus). Engine-swap and
 * quantization decisions on a 32GB card need VRAM receipts — "did NVFP4
 * actually reduce host RAM?" is unanswerable without this.
 */
const gpuPeaks = new Map<string, { vramUsedMb: number; hostUsedMb: number; samples: number }>();
let lastGpuSampleAt = 0;

/** A sink belongs to the worker's exact prompt claim. No timer or second sampler. */
export interface ComfyMemoryObserver {
  onBaseline(sample: { readonly atMs: number; readonly hostMemory: HostMemoryBytes | null }): void;
  onSample(sample: {
    readonly promptId: string;
    readonly requestedAtMs: number;
    readonly observedAtMs: number;
    readonly hostMemory: HostMemoryBytes | null;
    readonly stats: unknown | null;
    readonly error: string | null;
  }): void;
}
interface RegisteredMemoryObserver { readonly observer: ComfyMemoryObserver; active: boolean; closed: boolean }
const memoryObservers = new Map<string, RegisteredMemoryObserver>();
const memorySamplesInFlight = new Map<string, Promise<void>>();

/** Only explicit worker registration enables execution sampling; queued prompts stay inactive. */
export function registerComfyMemoryObserver(promptId: string, observer: ComfyMemoryObserver): { drain(): Promise<void>; dispose(): void } {
  const entry: RegisteredMemoryObserver = { observer, active: false, closed: false };
  memoryObservers.set(promptId, entry);
  return {
    // The terminal observer has already made this prompt inactive. A late sample
    // is drained before the immutable receipt, and cannot recreate a cleared watch.
    async drain() { entry.closed = true; entry.active = false; await memorySamplesInFlight.get(promptId); },
    dispose() { if (memoryObservers.get(promptId) === entry) memoryObservers.delete(promptId); },
  };
}

/** One pre-submit identity snapshot, never a polling loop or an admission decision. */
export async function readComfyMemoryStatsSnapshot(): Promise<{ observedAtMs: number; stats: unknown } | null> {
  try {
    const res = await comfyFetch("/system_stats", {}, 2_000);
    if (!res.ok) return null;
    const stats: unknown = await res.json();
    if (!stats || typeof stats !== "object" || Array.isArray(stats)) return null;
    return { observedAtMs: Date.now(), stats };
  } catch { return null; }
}

function observedMemoryPhase(promptId: string, active: boolean): void {
  const entry = memoryObservers.get(promptId);
  if (!entry || entry.closed) return;
  entry.active = active;
  if (active) void trackGpuSample(promptId);
}

function trackGpuSample(promptId: string): Promise<void> {
  const registered = memoryObservers.get(promptId);
  if (registered && !registered.active) return Promise.resolve();
  const pending = memorySamplesInFlight.get(promptId);
  if (pending) return pending;
  const sampled = collectGpuSample(promptId, registered).finally(() => {
    if (memorySamplesInFlight.get(promptId) === sampled) memorySamplesInFlight.delete(promptId);
  });
  memorySamplesInFlight.set(promptId, sampled);
  return sampled;
}

async function collectGpuSample(promptId: string, registered?: RegisteredMemoryObserver): Promise<void> {
  const now = Date.now();
  if (now - lastGpuSampleAt < 1_500) return; // global throttle across pollers
  lastGpuSampleAt = now;
  // Spark only, and first: /proc/meminfo answers even when ComfyUI no longer
  // does, which is exactly the reading an OOM-killed Run needs. See
  // `host-memory-watch.ts`; a no-op on every other profile.
  const hostMemory = sampleHostMemory(promptId);
  let sampledStats: unknown = null;
  let sampleError: string | null = null;
  let observedAtMs = now;
  try {
    const res = await comfyFetch("/system_stats", {}, 2_000);
    if (!res.ok) { sampleError = `ComfyUI system stats returned HTTP ${res.status}.`; return; }
    const stats = (await res.json()) as {
      system?: {
        ram_total?: number;
        ram_free?: number;
        comfyui_version?: string;
        python_version?: string;
        pytorch_version?: string;
        argv?: string[];
      };
      devices?: { vram_total?: number; vram_free?: number; torch_vram_total?: number; torch_vram_free?: number; name?: string }[];
    };
    observedAtMs = Date.now();
    sampledStats = stats;
    const dev = stats.devices?.[0];
    rememberEngineIdentity(stats);
    // The torch allocator's reserved and active bytes, as a series for this
    // prompt (Visualize v2 T2-02): what one package holds, which the box-wide
    // peaks below cannot say. The flight seal takes it; nothing else changes.
    recordTorchAllocatorSample(promptId, dev, now);
    const vramUsedMb =
      dev?.vram_total != null && dev.vram_free != null
        ? Math.round((dev.vram_total - dev.vram_free) / 1_048_576)
        : null;
    const hostUsedMb =
      stats.system?.ram_total != null && stats.system.ram_free != null
        ? Math.round((stats.system.ram_total - stats.system.ram_free) / 1_048_576)
        : null;
    if (vramUsedMb == null && hostUsedMb == null) return;
    const entry = gpuPeaks.get(promptId) ?? { vramUsedMb: 0, hostUsedMb: 0, samples: 0 };
    entry.vramUsedMb = Math.max(entry.vramUsedMb, vramUsedMb ?? 0);
    entry.hostUsedMb = Math.max(entry.hostUsedMb, hostUsedMb ?? 0);
    entry.samples += 1;
    gpuPeaks.set(promptId, entry);
    // Bound the map: finished prompts that were never collected age out.
    if (gpuPeaks.size > 200) {
      const first = gpuPeaks.keys().next().value;
      if (first) gpuPeaks.delete(first);
    }
  } catch {
    sampleError = "ComfyUI system stats could not be read.";
  } finally {
    // A reclaimed worker installs another sink. Never deliver its predecessor's
    // pending response into the new claim or let advisory evidence break a poll.
    if (registered && memoryObservers.get(promptId) === registered) {
      try { registered.observer.onSample({ promptId, requestedAtMs: now,
        observedAtMs: sampleError ? Date.now() : observedAtMs, hostMemory, stats: sampledStats, error: sampleError }); }
      catch { /* the worker records unavailable evidence if its sink cannot persist */ }
    }
  }
}

/**
 * WHICH ENGINE EXECUTED THE RUN.
 *
 * The receipt chain pinned the model weights, the graph bytes and every declared
 * binding, but never recorded the thing that RAN them. Every node-internal fact
 * this repo relies on — `LTXVImgToVideoInplace`'s in-node centre crop, the
 * distilled sigma ladder, the 0.7 conditioning default — is a property of a
 * ComfyUI build and its custom nodes, and a `git pull` in `~/ComfyUI` invalidates
 * all of it with no signal anywhere in the evidence.
 *
 * The launch flags belong here for the same reason and are not cosmetic:
 * `--lowvram` is the real #4829 OOM fix and moves text encoders to CPU, and
 * `--reserve-vram` changes the allocator behaviour that dominates the VRAM peaks
 * recorded beside this. Two runs of the identical graph under different flags are
 * not the same experiment.
 *
 * Captured from the `/system_stats` response `trackGpuSample` already fetches and
 * parses, so this costs no extra request. Re-read on every sample rather than
 * cached once, so a ComfyUI restart under different flags is picked up rather
 * than inherited from the old process.
 */
export interface ComfyEngineIdentity {
  comfyuiVersion: string | null;
  pythonVersion: string | null;
  pytorchVersion: string | null;
  device: string | null;
  /** Launch flags only — `main.py` and the interpreter path carry no meaning. */
  argv: string | null;
}

let engineIdentity: ComfyEngineIdentity | null = null;

function rememberEngineIdentity(stats: {
  system?: {
    comfyui_version?: string;
    python_version?: string;
    pytorch_version?: string;
    argv?: string[];
  };
  devices?: { name?: string }[];
}): void {
  const system = stats.system;
  if (!system) return;
  /*
   * Keep flags WITH their values, and drop only the launcher preamble.
   *
   * A first attempt kept tokens starting with `--` and dropped everything else,
   * which recorded `--reserve-vram` with no number and `--port` with no port.
   * That is worse than recording nothing: it looks like a faithful argv while
   * erasing the difference between `--reserve-vram 3` and `--reserve-vram 6`,
   * which is precisely the allocator setting that moves the VRAM peaks stored
   * beside it. Slice from the first flag instead — the interpreter path and
   * `main.py` sort ahead of it — and redact absolute paths in values so a home
   * directory never lands in a stored receipt.
   */
  const raw = Array.isArray(system.argv)
    ? system.argv.filter((entry): entry is string => typeof entry === "string")
    : [];
  const firstFlag = raw.findIndex((entry) => entry.startsWith("--"));
  const argv = firstFlag < 0
    ? null
    : raw
      .slice(firstFlag)
      .map((entry) => (entry.startsWith("/") || /^[A-Za-z]:[\\/]/.test(entry) ? "<path>" : entry))
      .join(" ");
  engineIdentity = {
    comfyuiVersion: system.comfyui_version ?? null,
    pythonVersion: system.python_version?.split(" ")[0] ?? null,
    pytorchVersion: system.pytorch_version ?? null,
    device: stats.devices?.[0]?.name ?? null,
    argv: argv || null,
  };
}

/**
 * ComfyUI's own launch argv, asked fresh, or null when it cannot be read.
 *
 * `comfyEngineIdentity()` is the argv as last SAMPLED during a render, which is
 * right for evidence and wrong for a decision: a ComfyUI restarted under
 * different flags since the last render would be judged by the old process.
 * The guardian's BF16 precondition and the Engines tab ask here instead
 * (`lib/lab/comfy-runtime-policy.ts` parses the answer). Never throws.
 */
export async function readComfyLaunchArgv(timeoutMs = 3_000): Promise<string[] | null> {
  try {
    const res = await comfyFetch("/system_stats", {}, timeoutMs);
    if (!res.ok) return null;
    const stats = (await res.json()) as { system?: { argv?: unknown } };
    const argv = stats.system?.argv;
    if (!Array.isArray(argv)) return null;
    return argv.filter((entry): entry is string => typeof entry === "string");
  } catch {
    return null;
  }
}

/**
 * The last observed engine identity, or null before any sample has landed.
 *
 * Null is honest here: recording nothing is better than recording a guess about
 * which build ran, and an attempt that never sampled has no claim to make.
 */
export function comfyEngineIdentity(): ComfyEngineIdentity | null {
  return engineIdentity;
}

/** Collect (and clear) the observed memory peaks for a prompt. */
export function takeGpuPeak(
  promptId: string,
): { vramUsedMb: number; hostUsedMb: number; samples: number } | null {
  const entry = gpuPeaks.get(promptId) ?? null;
  gpuPeaks.delete(promptId);
  return entry;
}

/** Raw /history for a prompt id (training poller reads status_str + messages directly). */
export async function getRawHistory(
  promptId: string,
  timeoutMs = 15_000,
): Promise<Record<string, unknown> | null> {
  try {
    const res = await comfyFetch(`/history/${promptId}`, {}, timeoutMs);
    if (!res.ok) return null;
    return (await res.json().catch(() => null)) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

/**
 * ComfyUI's log ring (`GET /internal/logs/raw`): its last 300 writes to stdout
 * and stderr as `{t, m}`, `t` its naive local time. Read only by the flight
 * seal (lib/lab/lab-flight-seal-server.ts), which keeps a few named kinds of
 * line and drops the rest unread. Null when ComfyUI does not answer.
 */
export async function getComfyLogRing(timeoutMs = 5_000): Promise<{ t: string; m: string }[] | null> {
  try {
    const res = await comfyFetch("/internal/logs/raw", {}, timeoutMs);
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as { entries?: unknown } | null;
    if (!Array.isArray(body?.entries)) return null;
    return body.entries.filter((entry): entry is { t: string; m: string } =>
      Boolean(entry) && typeof (entry as { t?: unknown }).t === "string" && typeof (entry as { m?: unknown }).m === "string");
  } catch {
    return null;
  }
}

export type PromptStopObservation =
  | { state: "active"; phase: "queued" | "rendering" }
  | { state: "terminal"; status: RenderStatus }
  | { state: "absent" }
  | { state: "indeterminate"; error: string };

/**
 * Stronger than `getRenderStatus` for the guarded stop boundary. `unknown` can
 * mean either a genuinely absent prompt or failed queue/history transport; a
 * stop may release the shot and VRAM only after both endpoints positively show
 * that the prompt is absent, or after a terminal history entry is observed.
 */
export async function observePromptForSafeStop(
  promptId: string,
  /** Advisory owner sees the exact existing history read; this adds no request or polling loop. */
  onHistory?: (history: Record<string, unknown>) => void,
): Promise<PromptStopObservation> {
  /*
   * Sample the GPU here too, or every packaged Run has `gpu: null`.
   *
   * `getRenderStatus` samples on each poll, so the render-stage lane records a
   * VRAM peak — a 2026-08-19 LTX clip logged 24,885 MB across 49 samples. The
   * Workflow Package worker polls through `observePromptForTerminalSettlement`,
   * which lands here instead, so it never sampled at all. Every Qwen keyframe,
   * every packaged character reference and every project keyframe therefore
   * recorded no GPU telemetry whatsoever.
   *
   * That is how `HEAVY_LIBRARY_MIN_FREE = 29 * GB` came to rest on a
   * hand-watched `nvidia-smi` reading rather than an observed peak — the exact
   * method `docs/LTX_2_5_REFERENCE.md` forbids — while the instrument that
   * would have measured it sat one poller away. Observed by hand on 2026-08-19,
   * the Qwen keyframe actually peaked ~22.9 GB.
   *
   * `trackGpuSample` writes to an in-memory Map and is globally throttled to one
   * fetch per 1.5 s across all pollers, so this adds no durable write and cannot
   * trip read-purity. Every caller here is a background watcher or the worker.
   */
  void trackGpuSample(promptId);
  try {
    /*
     * 15 s, matching comfyFetch's own default, not 5.
     *
     * These two reads were the only 5 s calls in this file while everything else
     * uses 15-25 s, and nothing recorded why. Idle `/queue` answers in under
     * 1.4 ms, so the window was never tight for normal operation -- it closes
     * when ComfyUI's Python event loop blocks under a saturated GPU, which is
     * precisely when a render is healthiest and a watcher least needs to panic.
     *
     * A miss here is reported as `indeterminate`, and the settlement loop used
     * to turn the first one into a producer-visible hold. Measured 2026-08-24:
     * all six holds in the ledger cleared and all six Runs succeeded.
     *
     * Widening the window is the smaller half of the fix; the loop now tolerates
     * a short streak before saying anything. Both were needed -- a longer timeout
     * alone still reports the first genuine blip as a fault.
     */
    const queueRes = await comfyFetch("/queue", {}, 15_000);
    if (!queueRes.ok) {
      return {
        state: "indeterminate",
        error: `ComfyUI queue observation returned HTTP ${queueRes.status}.`,
      };
    }
    const queue = (await queueRes.json().catch(() => null)) as {
      queue_running?: unknown;
      queue_pending?: unknown;
    } | null;
    if (
      !queue
      || !Array.isArray(queue.queue_running)
      || !Array.isArray(queue.queue_pending)
    ) {
      return {
        state: "indeterminate",
        error: "ComfyUI queue observation was malformed.",
      };
    }
    const has = (entries: unknown[]) =>
      entries.some((entry) => Array.isArray(entry) && entry[1] === promptId);
    if (has(queue.queue_running)) {
      observedMemoryPhase(promptId, true);
      return { state: "active", phase: "rendering" };
    }
    observedMemoryPhase(promptId, false);
    if (has(queue.queue_pending)) return { state: "active", phase: "queued" };

    const historyRes = await comfyFetch(`/history/${promptId}`, {}, 15_000);
    if (!historyRes.ok) {
      return {
        state: "indeterminate",
        error: `ComfyUI history observation returned HTTP ${historyRes.status}.`,
      };
    }
    const history = (await historyRes.json().catch(() => null)) as Record<
      string,
      {
        status?: {
          status_str?: string;
          completed?: boolean;
          messages?: [string, Record<string, unknown>][];
        };
        outputs?: Record<string, unknown>;
      }
    > | null;
    if (!history || typeof history !== "object" || Array.isArray(history)) {
      return {
        state: "indeterminate",
        error: "ComfyUI history observation was malformed.",
      };
    }
    try { onHistory?.(history); } catch { /* Observation remains authoritative if advisory capture fails. */ }
    const entry = history[promptId];
    if (!entry) return { state: "absent" };

    if (entry.status?.status_str === "error") {
      return {
        state: "terminal",
        status: {
          phase: "failed",
          output: null,
          error: extractExecutionError(entry.status.messages),
          queuePosition: -1,
        },
      };
    }
    const output = extractVideoOutput(entry.outputs ?? {});
    if (output) {
      return {
        state: "terminal",
        status: {
          phase: "completed",
          output,
          error: null,
          queuePosition: -1,
        },
      };
    }
    if (entry.status?.completed) {
      return {
        state: "terminal",
        status: {
          phase: "failed",
          output: null,
          error: "Render finished but produced no video.",
          queuePosition: -1,
        },
      };
    }
    return {
      state: "indeterminate",
      error: "The prompt is absent from the queue but its history is not terminal.",
    };
  } catch (error) {
    return {
      state: "indeterminate",
      error: error instanceof Error
        ? error.message
        : "Could not observe ComfyUI queue/history for a safe stop.",
    };
  }
}

export async function getRenderStatus(promptId: string): Promise<RenderStatus> {
  void trackGpuSample(promptId);
  // 1. Is it still in the queue?
  const queueRes = await comfyFetch("/queue");
  if (queueRes.ok) {
    const queue = (await queueRes.json().catch(() => null)) as {
      queue_running?: QueueEntry[];
      queue_pending?: QueueEntry[];
    } | null;

    const running = queue?.queue_running ?? [];
    const pending = queue?.queue_pending ?? [];
    // Entry tuple is [number, promptId, ...]; index [1] holds the prompt id.
    const matches = (e: QueueEntry) => Array.isArray(e) && e[1] === promptId;

    if (running.some(matches)) {
      observedMemoryPhase(promptId, true);
      return { phase: "rendering", output: null, error: null, queuePosition: 0 };
    }
    observedMemoryPhase(promptId, false);
    const pendingIndex = pending.findIndex(matches);
    if (pendingIndex >= 0) {
      return {
        phase: "queued",
        output: null,
        error: null,
        queuePosition: pendingIndex + 1,
      };
    }
  }

  // 2. Not in queue — check history for a result.
  const histRes = await comfyFetch(`/history/${promptId}`);
  if (!histRes.ok) {
    return { phase: "unknown", output: null, error: null, queuePosition: -1 };
  }
  const history = (await histRes.json().catch(() => null)) as Record<
    string,
    {
      status?: {
        status_str?: string;
        completed?: boolean;
        messages?: [string, Record<string, unknown>][];
      };
      outputs?: Record<string, unknown>;
    }
  > | null;

  const entry = history?.[promptId];
  if (!entry) {
    // Not queued and not in history yet — it may be a stale/unknown id.
    return { phase: "unknown", output: null, error: null, queuePosition: -1 };
  }

  if (entry.status?.status_str === "error") {
    return {
      phase: "failed",
      output: null,
      error: extractExecutionError(entry.status?.messages),
      queuePosition: -1,
    };
  }

  const output = extractVideoOutput(entry.outputs ?? {});
  if (output) {
    return { phase: "completed", output, error: null, queuePosition: -1 };
  }

  // In history, no error, but no video output found.
  return {
    phase: entry.status?.completed ? "failed" : "unknown",
    output: null,
    error: entry.status?.completed ? "Render finished but produced no video." : null,
    queuePosition: -1,
  };
}

/**
 * Terminal engine evidence only; the job owner decides whether the artist asked to stop.
 * A real execution error is not relabelled if a malformed log also carries an interrupt.
 */
export function isComfyExecutionInterrupted(messages: unknown): boolean {
  if (!Array.isArray(messages)) return false;
  return messages.some((message) => Array.isArray(message) && message[0] === "execution_interrupted")
    && !messages.some((message) => Array.isArray(message) && message[0] === "execution_error");
}

/**
 * Build a human-readable error from a /history status.messages log.
 * ComfyUI records failures as an ["execution_error", {node_type, node_id,
 * exception_message, ...}] tuple — surface that instead of a generic message.
 */
function extractExecutionError(
  messages?: [string, Record<string, unknown>][],
): string {
  if (Array.isArray(messages)) {
    for (const msg of messages) {
      if (!Array.isArray(msg) || msg[0] !== "execution_error") continue;
      const d = msg[1] ?? {};
      const nodeType = typeof d.node_type === "string" ? d.node_type : "";
      const nodeId = d.node_id != null ? String(d.node_id) : "";
      const exc =
        typeof d.exception_message === "string" ? d.exception_message : "";
      const where = nodeType
        ? `${nodeType}${nodeId ? ` (#${nodeId})` : ""}`
        : "";
      if (exc || where) {
        const message = `${where ? where + ": " : ""}${exc || "execution error"}`.slice(
          0,
          600,
        );
        return appendOomRecovery(message);
      }
    }
  }
  if (isComfyExecutionInterrupted(messages)) return "ComfyUI execution was interrupted.";
  return "ComfyUI reported an execution error for this render.";
}

/**
 * Pull the rendered video out of a /history outputs blob.
 *
 * The output key name (videos / images / gifs) and the node that surfaces the
 * clip (SaveVideo vs the upstream CreateVideo) vary across ComfyUI versions and
 * across the Z-Image/WAN templates, so rather than hard-coding a node/key we
 * scan every node, collecting media refs and preferring entries with a video
 * file extension. This is robust to both node and key changes.
 */
export function extractVideoOutput(
  outputs: Record<string, unknown>,
): ComfyRef | null {
  let firstAnyMedia: ComfyRef | null = null;

  for (const nodeId of Object.keys(outputs)) {
    const nodeOutput = outputs[nodeId];
    if (!nodeOutput || typeof nodeOutput !== "object") continue;

    for (const value of Object.values(nodeOutput as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        if (!isComfyRef(item)) continue;
        const ref: ComfyRef = {
          filename: item.filename,
          subfolder: item.subfolder ?? "",
          type: item.type ?? "output",
        };
        const lower = ref.filename.toLowerCase();
        if (VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
          return ref;
        }
        firstAnyMedia ??= ref;
      }
    }
  }

  return firstAnyMedia;
}

function isComfyRef(
  item: unknown,
): item is { filename: string; subfolder?: string; type?: string } {
  return (
    typeof item === "object" &&
    item !== null &&
    typeof (item as { filename?: unknown }).filename === "string"
  );
}

/** Live queue depth (variations render outside the job ledger). */
export async function queueCounts(): Promise<{ running: number; pending: number }> {
  const res = await comfyFetch("/queue", {}, 5_000);
  if (!res.ok) return { running: 0, pending: 0 };
  const q = (await res.json().catch(() => ({}))) as {
    queue_running?: unknown[];
    queue_pending?: unknown[];
  };
  return {
    running: q.queue_running?.length ?? 0,
    pending: q.queue_pending?.length ?? 0,
  };
}

/**
 * Full queue entries with a best-effort kind guess (for the queue panel).
 *
 * Unlike `queueCounts`, failure is deliberately NOT represented as an empty
 * queue. Destructive recovery callers use this result as absence evidence, so
 * HTTP errors and malformed payloads must remain indeterminate (throw).
 */
export async function queueEntries(): Promise<
  { promptId: string; running: boolean; guess: string }[]
> {
  /*
   * 15 s, because this answer is ABSENCE EVIDENCE for a destructive decision.
   *
   * The doc above is right that a failure must throw rather than read as an
   * empty queue. But a 5 s window under a saturated GPU makes that throw
   * ROUTINE, and a recovery path that routinely fails is one somebody eventually
   * works around. Same patience as the settlement observation, for the same
   * reason: ComfyUI's event loop blocks while it is busy, which is exactly when
   * this question gets asked.
   *
   * `queueCounts` below deliberately keeps 5 s. It degrades to {0,0} for a
   * display, so a long timeout there would hang a UI read to no purpose.
   */
  const res = await comfyFetch("/queue", {}, 15_000);
  if (!res.ok) {
    throw new ComfyError(`Could not read ComfyUI queue (HTTP ${res.status}).`, res.status);
  }
  const q = (await res.json().catch(() => null)) as {
    queue_running?: unknown[][];
    queue_pending?: unknown[][];
  } | null;
  if (
    !q ||
    !Array.isArray(q.queue_running) ||
    !Array.isArray(q.queue_pending)
  ) {
    throw new ComfyError("ComfyUI returned a malformed queue payload.", 502);
  }
  const guessKind = (entry: unknown[]): string => {
    const nodes = (entry[2] ?? {}) as Record<string, { class_type?: string }>;
    const types = new Set(Object.values(nodes).map((n) => n?.class_type));
    /*
      * Only entries the job ledger does not own reach here, so this labels a
      * hand-queued graph in the Monitor.
      *
      * The LTX arm used to test `LTXVImgToVideoConditionOnly`, which is 2.3's
      * node id. All three 2.5 templates declare `LTXVImgToVideoInplace`, so the
      * one live clip lane fell through to "workflow" while two deleted WAN node
      * ids and the region-edit mask kept arms of their own.
      */
    if (types.has("LTXVImgToVideoInplace")) return "LTX take";
    if (types.has("SaveImage")) return "keyframe / image";
    return "workflow";
  };
  const map = (entries: unknown[][] | undefined, running: boolean) =>
    (entries ?? [])
      .filter((e): e is unknown[] => Array.isArray(e) && typeof e[1] === "string")
      .map((e) => ({ promptId: e[1] as string, running, guess: guessKind(e) }));
  return [...map(q.queue_running, true), ...map(q.queue_pending, false)];
}

/** Proxy a media file out of ComfyUI's /view endpoint. */
export async function fetchView(
  ref: ComfyRef,
  opts?: { range?: string | null; ifNoneMatch?: string | null },
): Promise<Response> {
  const params = new URLSearchParams({
    filename: ref.filename,
    subfolder: ref.subfolder ?? "",
    type: ref.type ?? "output",
  });
  return comfyFetch(
    `/view?${params.toString()}`,
    // Byte ranges make <video> seekable — without them the browser marks the
    // media unseekable and clamps every seek back to 0 on large masters.
    opts?.range || opts?.ifNoneMatch
      ? { headers: { ...(opts.range ? { Range: opts.range } : {}), ...(opts.ifNoneMatch ? { "If-None-Match": opts.ifNoneMatch } : {}) } }
      : {},
    30_000,
  );
}

/** Upload a reference image to ComfyUI (used for I2V). */
export async function uploadImage(
  file: File,
): Promise<ComfyRef> {
  const form = new FormData();
  form.append("image", file, file.name);
  form.append("overwrite", "true");

  const res = await comfyFetch("/upload/image", {
    method: "POST",
    body: form,
  });
  const body = (await res.json().catch(() => null)) as
    | { name?: string; subfolder?: string; type?: string }
    | null;

  if (!res.ok || !body?.name) {
    throw new ComfyError(`Image upload failed: HTTP ${res.status}`, 502);
  }
  return {
    filename: body.name,
    subfolder: body.subfolder ?? "",
    type: body.type ?? "input",
  };
}

/**
 * A CUDA OOM needs a RESTART, and the producer has no way to know that.
 *
 * ComfyUI's exception text arrives verbatim, so an out-of-memory failure reads
 * as something like "KSampler (#3): Allocation on device" -- which invites the
 * one response that cannot work. This project's own hard-won note:
 * "A CUDA OOM can corrupt ComfyUI's `expandable_segments` allocator → restart
 * ComfyUI to clear." Retrying without a restart hits the corrupted allocator
 * again.
 *
 * Appended rather than replacing, so the node and the engine's own words
 * survive for the receipt and for diagnosis. (CORRECTED 2026-11-23: this said
 * the sibling refusal in `model-residency.ts` tells a producer the same thing
 * when it declines to load; that refusal says the opposite, "do not restart
 * ComfyUI", because it is about VRAM a resident model holds, not a corrupted
 * allocator.)
 *
 * ON THE DGX SPARK THE RESTART IS THE GUARDIAN'S (2026-11-23). The sentence
 * named `./ComfyUI/comfyui-server.sh --restart`, a 5090 pidfile script that on
 * the Spark finds nothing of the zb-comfy unit to restart and says it did, and
 * a hand restart beside the orchestrator is what the owner forbade
 * (2026-11-20). There the sentence names the System page's ComfyUI Restart,
 * the guardian's restart in place, which runs only while nothing renders. The
 * 5090 and generic sentence is unchanged, byte for byte (the frozen lane).
 * Whether a CUDA OOM corrupts the allocator on GB10 is not established; the
 * claim is the 5090's, and the advice holds either way: a restart empties
 * ComfyUI before the retry.
 */
export function appendOomRecovery(message: string, profileId: string = currentRuntimePolicy().id): string {
  const oom = /out of memory|CUDA error: out of memory|Allocation on device|cuda(?:Malloc|OutOfMemory)/i;
  if (!oom.test(message)) return message;
  if (profileId === "dgx-spark") {
    return `${message}. This is a CUDA out-of-memory. An OOM can corrupt the allocator, so retry only after the guardian `
      + `restarts ComfyUI empty: System, ComfyUI, Restart, which runs only while nothing renders.`;
  }
  return `${message}. This is a CUDA out-of-memory: restart ComfyUI `
    + `(./ComfyUI/comfyui-server.sh --restart) before retrying: an OOM can corrupt the allocator, `
    + `so an immediate retry usually fails the same way.`;
}
