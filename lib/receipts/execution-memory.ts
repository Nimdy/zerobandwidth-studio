import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { GenerationReceiptEvent, GenerationReceiptRun, JsonValue } from "@/lib/receipts/types";

/** Execution evidence is independent of output bytes: an OOM may produce none. */
export const EXECUTION_MEMORY_CONTRACT_VERSION = 2 as const;
export const EXECUTION_MEMORY_EVENT_PREFIX = "measurements:execution-memory:v1:";

export type MemoryMetric = {
  /** Bytes, never MiB; null is unavailable, and a measured zero remains zero. */
  valueBytes: number | null;
  rounding: "nearest-MiB" | "none" | "unknown";
  samples: number;
  firstSampleMs: number | null;
  lastSampleMs: number | null;
  /** Largest gap between observed samples; null if unknown or fewer than two. */
  maxGapMs: number | null;
  /** Required when no sample exists, so absence never impersonates zero. */
  reason: string | null;
};

export type ExecutionMemoryPayload = {
  contractVersion: typeof EXECUTION_MEMORY_CONTRACT_VERSION;
  scope: "execution";
  runId: string;
  promptId: string;
  submittedGraphSha256: string;
  executedGraphSha256: string | null;
  /** ComfyUI execution outcome, not the Run's later adoption/QA outcome. */
  outcome: "succeeded" | "failed" | "interrupted" | "unknown";
  window: {
    startMs: number | null;
    endMs: number | null;
    source: "comfy-history" | "unavailable";
  };
  rig: {
    source: "sample" | "admission" | "unavailable";
    observedAtMs: number | null;
    profileId: string | null;
    memoryArchitecture: "unified" | "dedicated-vram" | "unknown";
    gpuName: string | null;
    deviceTotalBytes: number | null;
    hostTotalBytes: number | null;
    swapTotalBytes: number | null;
    comfyArgs: string[] | null;
    memoryPolicy: string | null;
    comfyuiVersion: string | null;
    pythonVersion: string | null;
    pytorchVersion: string | null;
    driverVersion: string | null;
  };
  workload: {
    source: "receipt-bindings" | "unavailable";
    packageId: string | null;
    revisionId: string | null;
    modelManifestSha256: string | null;
    requested: { width: number | null; height: number | null; fps: number | null; durationSeconds: number | null };
    /** Submitted bindings, not observed output geometry. */
    bound: { width: number | null; height: number | null; fps: number | null; frameCount: number | null; durationSeconds: number | null };
  };
  /** Before submit, not the beginning of execution; no package cost is inferred from a delta. */
  baseline: {
    source: "proc-meminfo" | "unavailable";
    observedAtMs: number | null;
    hostMemAvailableBytes: number | null;
    hostMemFreeBytes: number | null;
    swapFreeBytes: number | null;
    rounding: "nearest-MiB" | "none" | "unknown";
  };
  coverage: {
    collectorId: string;
    collectorVersion: string;
    sampleClock: "cockpit";
    clockAlignment: "same-host" | "unknown";
    /** A prompt watch can include queue time and is not an execution peak. */
    attribution: "execution-window" | "prompt-watch";
    continuity: "uninterrupted" | "interrupted" | "unknown";
    expectedIntervalMs: number | null;
    attemptedSamples: number | null;
    failedSamples: number | null;
    /** Retained events included in the summary; per-metric counts may be smaller. */
    retainedSamples: number;
    /** Events evicted before a window could be applied: their extrema are unknown. */
    truncatedSamples: number;
    /** Retained events excluded by known boundaries; never folded into the extrema. */
    excludedSamples: number;
    restartGaps: number;
  };
  metrics: {
    deviceMemoryUsedPeak: MemoryMetric & { source: "comfy-system-stats"; scope: "device-wide" };
    hostMemoryUsedPeak: MemoryMetric & { source: "comfy-system-stats"; scope: "host-wide" };
    torchReservedPeak: MemoryMetric & { source: "comfy-system-stats"; scope: "comfy-process-allocator" };
    /** torch_vram_total - torch_vram_free reports active_bytes, not allocated_bytes. */
    torchActivePeak: MemoryMetric & { source: "comfy-system-stats"; scope: "comfy-process-allocator" };
    hostMemAvailableMin: MemoryMetric & { source: "proc-meminfo"; scope: "host-wide" };
    hostMemFreeMin: MemoryMetric & { source: "proc-meminfo"; scope: "host-wide" };
    swapFreeMin: MemoryMetric & { source: "proc-meminfo"; scope: "host-wide" };
  };
  /** These observations cannot by themselves establish a package requirement. */
  limits: {
    sampledExtrema: true;
    missedPeaksPossible: true;
    otherConsumersIncluded: true;
    allocationAttribution: "not-measured";
  };
};

function fail(message: string): never {
  throw new Error(`Generation Receipt execution memory contract v2: ${message}`);
}
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} must be an object.`);
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: readonly string[], label: string): void {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) fail(`${label} has unsupported or missing fields.`);
}
function text(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim()) fail(`${label} must be non-empty text without surrounding whitespace.`);
  return value;
}
function nullableText(value: unknown, label: string): string | null {
  return value === null ? null : text(value, label);
}
function number(value: unknown, label: string, minimum = 0, integer = true): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || (integer && !Number.isSafeInteger(value))) fail(`${label} must be a finite ${integer ? "safe integer" : "number"} >= ${minimum}.`);
  return value;
}
function nullableNumber(value: unknown, label: string, minimum = 0, integer = true): number | null {
  return value === null ? null : number(value, label, minimum, integer);
}
function sha(value: unknown, label: string): string {
  const digest = text(value, label);
  if (!/^[a-f0-9]{64}$/.test(digest)) fail(`${label} must be a lowercase full SHA-256.`);
  return digest;
}
function oneOf(value: unknown, allowed: readonly string[], label: string): string {
  if (typeof value !== "string" || !allowed.includes(value)) fail(`${label} is unsupported.`);
  return value;
}

/** Validate shape, per-metric coverage and attribution without consulting live hardware. */
export function assertExecutionMemoryPayload(value: unknown, runId: string): asserts value is ExecutionMemoryPayload {
  const row = object(value, "payload");
  keys(row, ["contractVersion", "scope", "runId", "promptId", "submittedGraphSha256", "executedGraphSha256", "outcome", "window", "rig", "workload", "baseline", "coverage", "metrics", "limits"], "payload");
  if (row.contractVersion !== EXECUTION_MEMORY_CONTRACT_VERSION || row.scope !== "execution") fail("unsupported version or scope.");
  if (text(row.runId, "runId") !== runId) fail("runId differs from its receipt.");
  text(row.promptId, "promptId");
  sha(row.submittedGraphSha256, "submittedGraphSha256");
  if (row.executedGraphSha256 !== null) sha(row.executedGraphSha256, "executedGraphSha256");
  oneOf(row.outcome, ["succeeded", "failed", "interrupted", "unknown"], "outcome");

  const window = object(row.window, "window");
  keys(window, ["startMs", "endMs", "source"], "window");
  const start = nullableNumber(window.startMs, "window.startMs");
  const end = nullableNumber(window.endMs, "window.endMs");
  oneOf(window.source, ["comfy-history", "unavailable"], "window.source");
  if ((window.source === "unavailable") !== (start === null && end === null)) fail("window source disagrees with its timestamps.");
  if (start !== null && end !== null && end < start) fail("execution ends before it starts.");

  const rig = object(row.rig, "rig");
  keys(rig, ["source", "observedAtMs", "profileId", "memoryArchitecture", "gpuName", "deviceTotalBytes", "hostTotalBytes", "swapTotalBytes", "comfyArgs", "memoryPolicy", "comfyuiVersion", "pythonVersion", "pytorchVersion", "driverVersion"], "rig");
  oneOf(rig.source, ["sample", "admission", "unavailable"], "rig.source");
  const rigAt = nullableNumber(rig.observedAtMs, "rig.observedAtMs");
  oneOf(rig.memoryArchitecture, ["unified", "dedicated-vram", "unknown"], "rig.memoryArchitecture");
  for (const key of ["profileId", "gpuName", "memoryPolicy", "comfyuiVersion", "pythonVersion", "pytorchVersion", "driverVersion"]) nullableText(rig[key], `rig.${key}`);
  for (const key of ["deviceTotalBytes", "hostTotalBytes", "swapTotalBytes"]) nullableNumber(rig[key], `rig.${key}`);
  if (rig.comfyArgs !== null && (!Array.isArray(rig.comfyArgs) || rig.comfyArgs.some((arg) => typeof arg !== "string"))) fail("rig.comfyArgs must be an exact argument array or null.");
  if (rig.source === "unavailable") {
    if (rigAt !== null || rig.memoryArchitecture !== "unknown" || ["profileId", "gpuName", "deviceTotalBytes", "hostTotalBytes", "swapTotalBytes", "comfyArgs", "memoryPolicy", "comfyuiVersion", "pythonVersion", "pytorchVersion", "driverVersion"].some((key) => rig[key] !== null)) fail("unavailable rig evidence cannot carry inferred hardware facts.");
  } else if (rigAt === null) fail("rig facts require their observation time.");

  const workload = object(row.workload, "workload");
  keys(workload, ["source", "packageId", "revisionId", "modelManifestSha256", "requested", "bound"], "workload");
  oneOf(workload.source, ["receipt-bindings", "unavailable"], "workload.source");
  for (const key of ["packageId", "revisionId"]) nullableText(workload[key], `workload.${key}`);
  if (workload.modelManifestSha256 !== null) sha(workload.modelManifestSha256, "workload.modelManifestSha256");
  for (const key of ["requested", "bound"]) {
    const geometry = object(workload[key], `workload.${key}`);
    keys(geometry, key === "bound" ? ["width", "height", "fps", "frameCount", "durationSeconds"] : ["width", "height", "fps", "durationSeconds"], `workload.${key}`);
    for (const dimension of ["width", "height", ...(key === "bound" ? ["frameCount"] : [])]) nullableNumber(geometry[dimension], `workload.${key}.${dimension}`, 1);
    const fps = nullableNumber(geometry.fps, `workload.${key}.fps`, 0, false);
    if (fps === 0) fail("known fps must be positive.");
    nullableNumber(geometry.durationSeconds, `workload.${key}.durationSeconds`, 0, false);
    if (workload.source === "unavailable" && Object.values(geometry).some((value) => value !== null)) fail("unavailable workload cannot carry inferred geometry.");
  }
  if (workload.source === "unavailable") {
    if (["packageId", "revisionId", "modelManifestSha256"].some((key) => workload[key] !== null)) fail("unavailable workload cannot carry inferred package facts.");
  } else {
    const packageId = text(workload.packageId, "workload.packageId");
    const revisionId = text(workload.revisionId, "workload.revisionId");
    if (!revisionId.startsWith(`${packageId}@sha256:`)) fail("workload revision differs from its package.");
    sha(revisionId.slice(packageId.length + 8), "workload revision SHA");
  }
  const baseline = object(row.baseline, "baseline");
  keys(baseline, ["source", "observedAtMs", "hostMemAvailableBytes", "hostMemFreeBytes", "swapFreeBytes", "rounding"], "baseline");
  oneOf(baseline.source, ["proc-meminfo", "unavailable"], "baseline.source");
  oneOf(baseline.rounding, ["nearest-MiB", "none", "unknown"], "baseline.rounding");
  const baselineAt = nullableNumber(baseline.observedAtMs, "baseline.observedAtMs");
  for (const key of ["hostMemAvailableBytes", "hostMemFreeBytes", "swapFreeBytes"]) nullableNumber(baseline[key], `baseline.${key}`);
  if (baseline.source === "unavailable") {
    if (baselineAt !== null || baseline.rounding !== "unknown" || ["hostMemAvailableBytes", "hostMemFreeBytes", "swapFreeBytes"].some((key) => baseline[key] !== null)) fail("unavailable baseline cannot carry inferred values.");
  } else if (baselineAt === null) fail("baseline requires its pre-submit observation time.");

  const coverage = object(row.coverage, "coverage");
  keys(coverage, ["collectorId", "collectorVersion", "sampleClock", "clockAlignment", "attribution", "continuity", "expectedIntervalMs", "attemptedSamples", "failedSamples", "retainedSamples", "truncatedSamples", "excludedSamples", "restartGaps"], "coverage");
  text(coverage.collectorId, "coverage.collectorId");
  text(coverage.collectorVersion, "coverage.collectorVersion");
  if (coverage.sampleClock !== "cockpit") fail("unsupported sample clock.");
  oneOf(coverage.clockAlignment, ["same-host", "unknown"], "coverage.clockAlignment");
  oneOf(coverage.attribution, ["execution-window", "prompt-watch"], "coverage.attribution");
  oneOf(coverage.continuity, ["uninterrupted", "interrupted", "unknown"], "coverage.continuity");
  nullableNumber(coverage.expectedIntervalMs, "coverage.expectedIntervalMs", 1);
  const attempted = nullableNumber(coverage.attemptedSamples, "coverage.attemptedSamples");
  const failed = nullableNumber(coverage.failedSamples, "coverage.failedSamples");
  const retained = number(coverage.retainedSamples, "coverage.retainedSamples");
  const truncated = number(coverage.truncatedSamples, "coverage.truncatedSamples");
  const excluded = number(coverage.excludedSamples, "coverage.excludedSamples");
  const restartGaps = number(coverage.restartGaps, "coverage.restartGaps");
  if ((restartGaps > 0 || truncated > 0 || (failed ?? 0) > 0) && coverage.continuity === "uninterrupted") fail("failed, truncated or recovered collection cannot claim uninterrupted continuity.");
  if (attempted !== null && retained + truncated + excluded > attempted) fail("retention counts exceed attempted samples.");
  if (baselineAt !== null && start !== null && coverage.clockAlignment === "same-host" && baselineAt > start) fail("pre-submit baseline is later than execution start.");
  if (attempted !== null && failed !== null && failed > attempted) fail("failed samples exceed attempted samples.");
  if (coverage.attribution === "execution-window" && (start === null || end === null || coverage.clockAlignment !== "same-host")) fail("execution attribution needs both boundaries and aligned clocks.");

  const metrics = object(row.metrics, "metrics");
  const sources = {
    deviceMemoryUsedPeak: ["comfy-system-stats", "device-wide"], hostMemoryUsedPeak: ["comfy-system-stats", "host-wide"],
    torchReservedPeak: ["comfy-system-stats", "comfy-process-allocator"], torchActivePeak: ["comfy-system-stats", "comfy-process-allocator"],
    hostMemAvailableMin: ["proc-meminfo", "host-wide"], hostMemFreeMin: ["proc-meminfo", "host-wide"], swapFreeMin: ["proc-meminfo", "host-wide"],
  } as const;
  keys(metrics, Object.keys(sources), "metrics");
  for (const [name, [source, scope]] of Object.entries(sources)) {
    const metric = object(metrics[name], name);
    keys(metric, ["source", "scope", "valueBytes", "rounding", "samples", "firstSampleMs", "lastSampleMs", "maxGapMs", "reason"], name);
    if (metric.source !== source || metric.scope !== scope) fail(`${name} has an unsupported source or scope.`);
    const valueBytes = nullableNumber(metric.valueBytes, `${name}.valueBytes`);
    oneOf(metric.rounding, ["nearest-MiB", "none", "unknown"], `${name}.rounding`);
    const count = number(metric.samples, `${name}.samples`);
    const first = nullableNumber(metric.firstSampleMs, `${name}.firstSampleMs`);
    const last = nullableNumber(metric.lastSampleMs, `${name}.lastSampleMs`);
    const gap = nullableNumber(metric.maxGapMs, `${name}.maxGapMs`);
    const reason = nullableText(metric.reason, `${name}.reason`);
    if (count === 0) {
      if (valueBytes !== null || first !== null || last !== null || gap !== null || reason === null) fail(`${name}: no samples requires null observations and a reason.`);
      continue;
    }
    if (valueBytes === null || first === null || last === null || last < first) fail(`${name}: sampled values need ordered sample timestamps.`);
    if (count > retained || (attempted !== null && count > attempted)) fail(`${name}: observed count exceeds retained or attempted count.`);
    if (count === 1 ? first !== last || gap !== null : gap !== null && (gap > last - first || gap * (count - 1) < last - first)) fail(`${name}: gap is inconsistent with sample timestamps/count.`);
    if (coverage.attribution === "execution-window" && (first < start! || last > end!)) fail(`${name}: samples extend outside execution boundaries.`);
  }
  const limits = object(row.limits, "limits");
  keys(limits, ["sampledExtrema", "missedPeaksPossible", "otherConsumersIncluded", "allocationAttribution"], "limits");
  if (limits.sampledExtrema !== true || limits.missedPeaksPossible !== true || limits.otherConsumersIncluded !== true || limits.allocationAttribution !== "not-measured") fail("sampled shared-memory observations cannot claim isolated allocation requirements.");
}

/**
 * Additive execution measurements never verify output bytes. Validate reserved
 * identities before a reader excludes them from an output-measurement lifecycle.
 * Cross-link authority is checked by foldExecutionMemoryObservations/the writer.
 */
export function isExecutionMemoryMeasurementEvent<T extends {
  readonly link: string; readonly state: string; readonly eventKey: string;
  readonly runId: string; readonly payload: unknown;
}>(event: T): event is T & { payload: ExecutionMemoryPayload } {
  if (event.link !== "measurements" || !event.eventKey.startsWith(EXECUTION_MEMORY_EVENT_PREFIX)) return false;
  assertExecutionMemoryPayload(event.payload, event.runId);
  if (event.state !== "present" || event.eventKey !== executionMemoryEventKey(event.payload)) fail("event identity disagrees with its observation.");
  return true;
}

/** A fuller or different observation appends a new fact; identical crash retries keep one identity. */
export function executionMemoryEventKey(payload: ExecutionMemoryPayload): string {
  return `${EXECUTION_MEMORY_EVENT_PREFIX}${stableJsonSha256(payload as JsonValue)}`;
}

/**
 * Read only verified events, cross-linked to this Run's accepted prompt/package.
 * No latest hardware, telemetry-time join, backfill, peak summation or inferred floor.
 */
export function foldExecutionMemoryObservations(
  history: readonly Pick<GenerationReceiptEvent, "link" | "state" | "eventKey" | "runId" | "payload">[],
  run: Pick<GenerationReceiptRun, "id" | "promptId">,
): ExecutionMemoryPayload[] {
  const observed: ExecutionMemoryPayload[] = [];
  for (const event of history) {
    if (event.link !== "measurements" || !event.eventKey.startsWith(EXECUTION_MEMORY_EVENT_PREFIX)) continue;
    assertExecutionMemoryPayload(event.payload, run.id);
    const payload = event.payload;
    if (event.state !== "present" || event.eventKey !== executionMemoryEventKey(payload)) fail("event identity disagrees with its observation.");
    const accepted = history.some((entry) => {
      if (entry.link !== "submitted-graph" || entry.state !== "present") return false;
      const graph = object(entry.payload, "submitted graph");
      return graph.promptId === payload.promptId && graph.graphSha256 === payload.submittedGraphSha256;
    });
    if (!accepted || (run.promptId !== null && run.promptId !== payload.promptId)) fail("memory observation is not bound to this Run's accepted prompt and submitted graph.");
    if (payload.executedGraphSha256 !== null && !history.some((entry) => {
      if (entry.link !== "executed-graph" || entry.state !== "present") return false;
      const graph = object(entry.payload, "executed graph");
      return graph.promptId === payload.promptId && graph.graphSha256 === payload.executedGraphSha256;
    })) fail("executed graph identity lacks receipt authority; submitted identity is not execution proof.");
    if (payload.workload.source === "receipt-bindings" && !history.some((entry) => {
      if (entry.link !== "workflow-package" || entry.state !== "present") return false;
      const pack = object(entry.payload, "workflow package");
      return pack.packageId === payload.workload.packageId && pack.revisionId === payload.workload.revisionId;
    })) fail("memory workload is not bound to this receipt's package revision.");
    if (payload.workload.modelManifestSha256 !== null && !history.some((entry) => {
      if (entry.link !== "workflow-package" || entry.state !== "present") return false;
      const pack = object(entry.payload, "workflow package");
      const manifest = pack.modelManifest;
      return pack.packageId === payload.workload.packageId && pack.revisionId === payload.workload.revisionId
        && manifest !== null && typeof manifest === "object" && !Array.isArray(manifest)
        && (manifest as Record<string, unknown>).manifestSha256 === payload.workload.modelManifestSha256;
    })) fail("memory model manifest lacks receipt authority.");
    // A field is "bound" only when the immutable Declared Bindings event says
    // so. All populated geometry must belong to one snapshot; never assemble
    // a fictional configuration from separate events or infer frames from time.
    const bound = Object.entries(payload.workload.bound).filter(([, value]) => value !== null);
    if (bound.length && !history.some((entry) => {
      if (entry.link !== "declared-bindings" || entry.state !== "present") return false;
      const bindings = object(entry.payload, "declared bindings");
      if (!Array.isArray(bindings.slots)) return false;
      const slots = bindings.slots;
      return bound.every(([name, value]) => {
        const matches = slots.filter((slot) => slot !== null && typeof slot === "object"
          && !Array.isArray(slot) && (slot as Record<string, unknown>).name === name);
        return matches.length === 1 && (matches[0] as Record<string, unknown>).expected === value;
      });
    })) fail("memory bound geometry lacks matching same-named declared slot authority.");
    observed.push(payload);
  }
  return observed;
}
