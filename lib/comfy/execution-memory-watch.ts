import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  assertExecutionMemoryPayload,
  EXECUTION_MEMORY_CONTRACT_VERSION,
  type ExecutionMemoryPayload,
  type MemoryMetric,
} from "@/lib/receipts/execution-memory";

/** Pure prompt-scoped accumulator. The existing client owns polling; the worker owns fenced persistence. */
export const EXECUTION_MEMORY_MAX_OBSERVATIONS = 4096;
export const EXECUTION_MEMORY_MAX_GAP_RECORDS = 64;
export const EXECUTION_MEMORY_COLLECTOR_ID = "comfy-prompt-memory-watch";
export const EXECUTION_MEMORY_COLLECTOR_VERSION = "1";

export interface ExecutionHostMemoryBytes {
  readonly memAvailableBytes: number | null;
  readonly memFreeBytes: number | null;
  readonly swapFreeBytes: number | null;
}
export interface ExecutionMemoryTransportSample {
  readonly requestedAtMs: number;
  readonly observedAtMs: number;
  readonly stats: unknown | null;
  readonly hostMemory: ExecutionHostMemoryBytes | null;
  readonly error: string | null;
}
export interface ExecutionMemoryBaselineInput {
  readonly atMs: number;
  readonly hostMemory: ExecutionHostMemoryBytes | null;
}
export interface ExecutionMemoryObservation {
  readonly promptId: string;
  readonly requestedAtMs: number;
  readonly observedAtMs: number;
  readonly deviceMemoryUsedBytes: number | null;
  readonly hostMemoryUsedBytes: number | null;
  readonly torchReservedBytes: number | null;
  readonly torchActiveBytes: number | null;
  readonly hostMemAvailableBytes: number | null;
  readonly hostMemFreeBytes: number | null;
  readonly swapFreeBytes: number | null;
  /** Stats transport failure; a host reading may still be present. */
  readonly failed: boolean;
}
export type ExecutionMemoryWatchProvenance = Pick<ExecutionMemoryPayload,
  "runId" | "promptId" | "submittedGraphSha256" | "rig" | "workload"> & {
  readonly clockAlignment: ExecutionMemoryPayload["coverage"]["clockAlignment"];
  readonly expectedIntervalMs: number | null;
};
export interface ExecutionMemoryWatchCheckpoint {
  readonly version: 1;
  readonly provenance: ExecutionMemoryWatchProvenance;
  readonly createdAtMs: number;
  readonly checkpointAtMs: number;
  readonly baselineCaptured: boolean;
  readonly baseline: ExecutionMemoryPayload["baseline"];
  readonly observations: readonly ExecutionMemoryObservation[];
  readonly attemptedSamples: number;
  readonly failedSamples: number;
  readonly truncatedSamples: number;
  readonly restartGaps: number;
  /** Latest bounded gap records; restartGaps preserves the full count. No readings are interpolated. */
  readonly gaps: readonly { readonly fromMs: number; readonly toMs: number }[];
  /** Exact immutable settle arguments needed to verify restored evidence against its raw observations. */
  readonly finalization: FinalizeExecutionMemoryInput | null;
  readonly finalized: ExecutionMemoryPayload | null;
}
export interface FinalizeExecutionMemoryInput {
  readonly window: ExecutionMemoryPayload["window"];
  readonly terminalObservedAtMs: number;
  readonly outcome: ExecutionMemoryPayload["outcome"];
  readonly executedGraphSha256: string | null;
}
export interface ExecutionMemoryWatch {
  /** First submit callback only, including an unavailable first reading; never replaces a restored baseline. */
  recordBaseline(input: ExecutionMemoryBaselineInput): boolean;
  observe(sample: ExecutionMemoryObservation): boolean;
  checkpoint(checkpointAtMs: number): ExecutionMemoryWatchCheckpoint;
  /** Call after the owner drains pending samples. First finalization wins; later callbacks are ignored. */
  finalize(input: FinalizeExecutionMemoryInput): ExecutionMemoryPayload;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function nonnegative(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function requiredNumber(value: unknown, name: string): number {
  const result = nonnegative(value);
  if (result === null) throw new Error(`Execution memory ${name} must be a nonnegative integer.`);
  return result;
}
function difference(total: unknown, free: unknown): number | null {
  const t = nonnegative(total), f = nonnegative(free);
  return t === null || f === null || f > t ? null : t - f;
}
function snapshot<T>(value: T): T {
  return structuredClone(value);
}
function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function unavailableBaseline(): ExecutionMemoryPayload["baseline"] {
  return { source: "unavailable", observedAtMs: null, hostMemAvailableBytes: null, hostMemFreeBytes: null, swapFreeBytes: null, rounding: "unknown" };
}

/** Exact bytes from the existing sampler. Invalid/missing counters stay null, never inferred zero. */
export function normalizeExecutionMemoryObservation(promptId: string, input: ExecutionMemoryTransportSample): ExecutionMemoryObservation | null {
  const requested = nonnegative(input.requestedAtMs), observed = nonnegative(input.observedAtMs);
  if (!promptId.trim() || requested === null || observed === null || observed < requested) return null;
  const stats = record(input.stats);
  const system = record(stats?.system);
  const devices = stats?.devices;
  const device = Array.isArray(devices) ? record(devices[0]) : null;
  return freeze({
    promptId, requestedAtMs: requested, observedAtMs: observed,
    deviceMemoryUsedBytes: difference(device?.vram_total, device?.vram_free),
    hostMemoryUsedBytes: difference(system?.ram_total, system?.ram_free),
    torchReservedBytes: nonnegative(device?.torch_vram_total),
    torchActiveBytes: difference(device?.torch_vram_total, device?.torch_vram_free),
    hostMemAvailableBytes: nonnegative(input.hostMemory?.memAvailableBytes),
    hostMemFreeBytes: nonnegative(input.hostMemory?.memFreeBytes),
    swapFreeBytes: nonnegative(input.hostMemory?.swapFreeBytes),
    failed: input.error !== null || stats === null,
  });
}

function baselineOf(input: ExecutionMemoryBaselineInput): ExecutionMemoryPayload["baseline"] {
  const at = nonnegative(input.atMs);
  const available = nonnegative(input.hostMemory?.memAvailableBytes);
  const free = nonnegative(input.hostMemory?.memFreeBytes);
  const swap = nonnegative(input.hostMemory?.swapFreeBytes);
  if (at === null || (available === null && free === null && swap === null)) return unavailableBaseline();
  return { source: "proc-meminfo", observedAtMs: at, hostMemAvailableBytes: available, hostMemFreeBytes: free, swapFreeBytes: swap, rounding: "none" };
}

const COUNTERS = ["deviceMemoryUsedBytes", "hostMemoryUsedBytes", "torchReservedBytes", "torchActiveBytes", "hostMemAvailableBytes", "hostMemFreeBytes", "swapFreeBytes"] as const;
type Counter = typeof COUNTERS[number];
function validateObservation(value: unknown, promptId: string): ExecutionMemoryObservation {
  const sample = record(value);
  if (!sample || sample.promptId !== promptId) throw new Error("Execution memory observation belongs to another prompt.");
  const requested = requiredNumber(sample.requestedAtMs, "requestedAtMs");
  const observed = requiredNumber(sample.observedAtMs, "observedAtMs");
  if (observed < requested || typeof sample.failed !== "boolean") throw new Error("Execution memory observation timing/status is invalid.");
  for (const key of COUNTERS) if (sample[key] !== null && nonnegative(sample[key]) === null) throw new Error(`Execution memory counter ${key} is invalid.`);
  return { promptId, requestedAtMs: requested, observedAtMs: observed, failed: sample.failed,
    deviceMemoryUsedBytes: sample.deviceMemoryUsedBytes as number | null,
    hostMemoryUsedBytes: sample.hostMemoryUsedBytes as number | null,
    torchReservedBytes: sample.torchReservedBytes as number | null,
    torchActiveBytes: sample.torchActiveBytes as number | null,
    hostMemAvailableBytes: sample.hostMemAvailableBytes as number | null,
    hostMemFreeBytes: sample.hostMemFreeBytes as number | null,
    swapFreeBytes: sample.swapFreeBytes as number | null,
  };
}
function compare(left: ExecutionMemoryObservation, right: ExecutionMemoryObservation): number {
  return left.observedAtMs - right.observedAtMs || left.requestedAtMs - right.requestedAtMs;
}
function sampleKey(sample: ExecutionMemoryObservation): string {
  return `${sample.requestedAtMs}:${sample.observedAtMs}`;
}

/** Unusable/inverted history timestamps stay unavailable. Never invent a wall-clock execution interval. */
function historyWindow(input: ExecutionMemoryPayload["window"]): ExecutionMemoryPayload["window"] {
  if (input.source !== "comfy-history") return { source: "unavailable", startMs: null, endMs: null };
  const startMs = nonnegative(input.startMs), endMs = nonnegative(input.endMs);
  if ((startMs === null && endMs === null) || (startMs !== null && endMs !== null && endMs < startMs)) {
    return { source: "unavailable", startMs: null, endMs: null };
  }
  return { source: "comfy-history", startMs, endMs };
}
function metric(samples: readonly ExecutionMemoryObservation[], key: Counter, mode: "min" | "max", host: boolean): MemoryMetric {
  const points = samples.flatMap((sample) => sample[key] === null ? [] : [{ atMs: host ? sample.requestedAtMs : sample.observedAtMs, value: sample[key] as number }])
    .sort((a, b) => a.atMs - b.atMs);
  if (!points.length) return { valueBytes: null, rounding: "unknown", samples: 0, firstSampleMs: null, lastSampleMs: null, maxGapMs: null, reason: "No retained in-scope observation read this counter." };
  let value = points[0].value;
  let maxGap: number | null = null;
  for (let index = 1; index < points.length; index++) {
    value = mode === "min" ? Math.min(value, points[index].value) : Math.max(value, points[index].value);
    maxGap = Math.max(maxGap ?? 0, points[index].atMs - points[index - 1].atMs);
  }
  return { valueBytes: value, rounding: "none", samples: points.length, firstSampleMs: points[0].atMs, lastSampleMs: points.at(-1)!.atMs, maxGapMs: maxGap, reason: null };
}

function resultOf(state: ExecutionMemoryWatchCheckpoint, input: FinalizeExecutionMemoryInput): ExecutionMemoryPayload {
  const terminal = requiredNumber(input.terminalObservedAtMs, "terminalObservedAtMs");
  if (terminal < state.createdAtMs) throw new Error("Execution memory terminal clock predates this watcher.");
  const window = historyWindow(input.window);
  const aligned = state.provenance.clockAlignment === "same-host";
  const samples = state.observations.filter((sample) => {
    // A stats response can arrive after the prompt ended even though its request began during it.
    // Excluding the entire crossing event is conservative: its earlier host counter is lost too.
    if (sample.requestedAtMs < state.createdAtMs || sample.observedAtMs > terminal) return false;
    if (aligned && window.startMs !== null && sample.requestedAtMs < window.startMs) return false;
    if (aligned && window.endMs !== null && sample.observedAtMs > window.endMs) return false;
    return true;
  });
  const interrupted = state.restartGaps > 0 || state.truncatedSamples > 0 || state.failedSamples > 0;
  const result: ExecutionMemoryPayload = {
    contractVersion: EXECUTION_MEMORY_CONTRACT_VERSION, scope: "execution",
    runId: state.provenance.runId, promptId: state.provenance.promptId,
    submittedGraphSha256: state.provenance.submittedGraphSha256, executedGraphSha256: input.executedGraphSha256,
    outcome: input.outcome, window, rig: snapshot(state.provenance.rig), workload: snapshot(state.provenance.workload), baseline: snapshot(state.baseline),
    coverage: {
      collectorId: EXECUTION_MEMORY_COLLECTOR_ID, collectorVersion: EXECUTION_MEMORY_COLLECTOR_VERSION,
      sampleClock: "cockpit", clockAlignment: state.provenance.clockAlignment,
      attribution: aligned && window.startMs !== null && window.endMs !== null ? "execution-window" : "prompt-watch",
      continuity: interrupted ? "interrupted" : samples.length ? "uninterrupted" : "unknown",
      expectedIntervalMs: state.provenance.expectedIntervalMs,
      attemptedSamples: state.attemptedSamples, failedSamples: state.failedSamples,
      retainedSamples: samples.length, truncatedSamples: state.truncatedSamples,
      excludedSamples: state.observations.length - samples.length, restartGaps: state.restartGaps,
    },
    metrics: {
      deviceMemoryUsedPeak: { ...metric(samples, "deviceMemoryUsedBytes", "max", false), source: "comfy-system-stats", scope: "device-wide" },
      hostMemoryUsedPeak: { ...metric(samples, "hostMemoryUsedBytes", "max", false), source: "comfy-system-stats", scope: "host-wide" },
      torchReservedPeak: { ...metric(samples, "torchReservedBytes", "max", false), source: "comfy-system-stats", scope: "comfy-process-allocator" },
      torchActivePeak: { ...metric(samples, "torchActiveBytes", "max", false), source: "comfy-system-stats", scope: "comfy-process-allocator" },
      hostMemAvailableMin: { ...metric(samples, "hostMemAvailableBytes", "min", true), source: "proc-meminfo", scope: "host-wide" },
      hostMemFreeMin: { ...metric(samples, "hostMemFreeBytes", "min", true), source: "proc-meminfo", scope: "host-wide" },
      swapFreeMin: { ...metric(samples, "swapFreeBytes", "min", true), source: "proc-meminfo", scope: "host-wide" },
    },
    limits: { sampledExtrema: true, missedPeaksPossible: true, otherConsumersIncluded: true, allocationAttribution: "not-measured" },
  };
  assertExecutionMemoryPayload(result, state.provenance.runId);
  return freeze(result);
}

function watchFrom(initial: ExecutionMemoryWatchCheckpoint): ExecutionMemoryWatch {
  let state = snapshot(initial);
  return {
    recordBaseline(input) {
      if (state.finalized || state.baselineCaptured) return false;
      state = { ...state, baselineCaptured: true, baseline: baselineOf(input) };
      return true;
    },
    observe(value) {
      if (state.finalized || value.promptId !== state.provenance.promptId) return false;
      let sample: ExecutionMemoryObservation;
      try { sample = validateObservation(value, state.provenance.promptId); } catch { return false; }
      const same = state.observations.find((entry) => sampleKey(entry) === sampleKey(sample));
      if (same) return false; // Replay of an already checkpointed event never adds another sample.
      const observations = [...state.observations, sample].sort(compare);
      const evicted = Math.max(0, observations.length - EXECUTION_MEMORY_MAX_OBSERVATIONS);
      state = { ...state, observations: observations.slice(evicted), attemptedSamples: state.attemptedSamples + 1,
        failedSamples: state.failedSamples + (sample.failed ? 1 : 0), truncatedSamples: state.truncatedSamples + evicted };
      return true;
    },
    checkpoint(atMs) {
      const at = requiredNumber(atMs, "checkpointAtMs");
      if (at < state.checkpointAtMs || at < (state.observations.at(-1)?.observedAtMs ?? state.createdAtMs)
        || (state.finalization !== null && at < state.finalization.terminalObservedAtMs)) throw new Error("Execution memory checkpoint predates its observations or terminal boundary.");
      state = { ...state, checkpointAtMs: at };
      return freeze(snapshot(state));
    },
    finalize(input) {
      if (!state.finalized) {
        const finalization = snapshot(input);
        state = { ...state, finalization, finalized: resultOf(state, finalization) };
      }
      return freeze(snapshot(state.finalized!));
    },
  };
}

export function createExecutionMemoryWatch(input: {
  readonly provenance: ExecutionMemoryWatchProvenance;
  readonly createdAtMs: number;
}): ExecutionMemoryWatch {
  const createdAtMs = requiredNumber(input.createdAtMs, "createdAtMs");
  const initial: ExecutionMemoryWatchCheckpoint = {
    version: 1, provenance: snapshot(input.provenance), createdAtMs, checkpointAtMs: createdAtMs,
    baselineCaptured: false, baseline: unavailableBaseline(), observations: [],
    attemptedSamples: 0, failedSamples: 0, truncatedSamples: 0, restartGaps: 0, gaps: [], finalization: null, finalized: null,
  };
  // Validate the exact provenance using the same receipt contract, without finalizing the watcher.
  resultOf(initial, { window: { source: "unavailable", startMs: null, endMs: null }, terminalObservedAtMs: createdAtMs, outcome: "unknown", executedGraphSha256: null });
  return watchFrom(initial);
}

/** Restore only the original prompt/graph; never refresh its rig, workload or pre-submit baseline. */
export function restoreExecutionMemoryWatch(value: unknown, expected: {
  readonly runId: string; readonly promptId: string; readonly submittedGraphSha256: string; readonly resumedAtMs: number;
}): ExecutionMemoryWatch {
  const row = record(value);
  const provenance = record(row?.provenance) as ExecutionMemoryWatchProvenance | null;
  if (!row || row.version !== 1 || !provenance || provenance.runId !== expected.runId || provenance.promptId !== expected.promptId
    || provenance.submittedGraphSha256 !== expected.submittedGraphSha256) throw new Error("Execution memory checkpoint belongs to another Run, prompt or graph.");
  const createdAtMs = requiredNumber(row.createdAtMs, "createdAtMs");
  const checkpointAtMs = requiredNumber(row.checkpointAtMs, "checkpointAtMs");
  const resumedAtMs = requiredNumber(expected.resumedAtMs, "resumedAtMs");
  if (checkpointAtMs < createdAtMs || resumedAtMs < checkpointAtMs) throw new Error("Execution memory checkpoint/resume clocks are inverted.");
  if (!Array.isArray(row.observations) || row.observations.length > EXECUTION_MEMORY_MAX_OBSERVATIONS || !Array.isArray(row.gaps) || row.gaps.length > EXECUTION_MEMORY_MAX_GAP_RECORDS
    || typeof row.baselineCaptured !== "boolean") throw new Error("Execution memory checkpoint shape is invalid.");
  const observations = row.observations.map((sample) => validateObservation(sample, expected.promptId));
  if (new Set(observations.map(sampleKey)).size !== observations.length
    || observations.some((sample, index) => sample.observedAtMs > checkpointAtMs || (index > 0 && compare(observations[index - 1], sample) > 0))) {
    throw new Error("Execution memory checkpoint samples are duplicated, unsorted or from the future.");
  }
  const attemptedSamples = requiredNumber(row.attemptedSamples, "attemptedSamples");
  const failedSamples = requiredNumber(row.failedSamples, "failedSamples");
  const truncatedSamples = requiredNumber(row.truncatedSamples, "truncatedSamples");
  const restartGaps = requiredNumber(row.restartGaps, "restartGaps");
  const retainedFailures = observations.filter((sample) => sample.failed).length;
  if (attemptedSamples !== observations.length + truncatedSamples || failedSamples < retainedFailures
    || failedSamples > retainedFailures + truncatedSamples || row.gaps.length !== Math.min(restartGaps, EXECUTION_MEMORY_MAX_GAP_RECORDS)) {
    throw new Error("Execution memory checkpoint counts disagree.");
  }
  const gaps = row.gaps.map((value) => {
    const gap = record(value);
    const fromMs = requiredNumber(gap?.fromMs, "gap.fromMs"), toMs = requiredNumber(gap?.toMs, "gap.toMs");
    if (fromMs > toMs || toMs > checkpointAtMs) throw new Error("Execution memory checkpoint gap is invalid.");
    return { fromMs, toMs };
  });
  const baseline = row.baseline as ExecutionMemoryPayload["baseline"];
  if (!row.baselineCaptured && record(baseline)?.source !== "unavailable") throw new Error("Execution memory uncaptured baseline contains a reading.");
  if ((row.finalized === null) !== (row.finalization === null)) throw new Error("Execution memory finalized checkpoint is missing its settle arguments.");
  const original: ExecutionMemoryWatchCheckpoint = { version: 1, provenance: snapshot(provenance), createdAtMs, checkpointAtMs,
    baselineCaptured: true, baseline: snapshot(baseline), observations, attemptedSamples, failedSamples, truncatedSamples, restartGaps, gaps, finalization: null, finalized: null };
  resultOf(original, { window: { source: "unavailable", startMs: null, endMs: null }, terminalObservedAtMs: checkpointAtMs, outcome: "unknown", executedGraphSha256: null });
  if (row.finalized !== null) {
    assertExecutionMemoryPayload(row.finalized, expected.runId);
    const finalized = row.finalized as ExecutionMemoryPayload;
    const input = record(row.finalization);
    if (!input || !record(input.window)) throw new Error("Execution memory finalized checkpoint settle arguments are invalid.");
    const finalization = snapshot(input) as unknown as FinalizeExecutionMemoryInput;
    if (requiredNumber(finalization.terminalObservedAtMs, "terminalObservedAtMs") > checkpointAtMs) throw new Error("Execution memory terminal clock exceeds its checkpoint.");
    const recomputed = resultOf(original, finalization);
    if (stableJsonSha256(finalized) !== stableJsonSha256(recomputed)) throw new Error("Execution memory finalized checkpoint disagrees with its observations or provenance.");
    return watchFrom({ ...original, finalization, finalized: recomputed });
  }
  return watchFrom({ ...original, checkpointAtMs: resumedAtMs, restartGaps: restartGaps + 1,
    gaps: [...gaps, { fromMs: observations.at(-1)?.observedAtMs ?? checkpointAtMs, toMs: resumedAtMs }].slice(-EXECUTION_MEMORY_MAX_GAP_RECORDS) });
}
