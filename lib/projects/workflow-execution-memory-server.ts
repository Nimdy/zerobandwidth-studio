import "server-only";

import {
  COMFY_URL, readComfyMemoryStatsSnapshot, registerComfyMemoryObserver,
  type ComfyMemoryObserver, type PromptStopObservation,
} from "@/lib/comfy/client";
import {
  createExecutionMemoryWatch, restoreExecutionMemoryWatch, normalizeExecutionMemoryObservation,
  type ExecutionMemoryWatch, type ExecutionMemoryWatchCheckpoint, type FinalizeExecutionMemoryInput,
} from "@/lib/comfy/execution-memory-watch";
import { comfyMemoryPolicyFromArgv } from "@/lib/lab/comfy-runtime-policy";
import { executionMemoryEventKey, type ExecutionMemoryPayload } from "@/lib/receipts/execution-memory";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { JsonValue } from "@/lib/receipts/types";
import type { WorkflowPackageCompilation } from "@/lib/comfy/workflow-package-server";
import type { WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";
import type { TemplateParityReceipt } from "@/lib/comfy/template-parity";

export interface WorkflowExecutionMemoryCheckpoint {
  readonly version: 1;
  readonly watch: ExecutionMemoryWatchCheckpoint;
  readonly terminal: FinalizeExecutionMemoryInput | null;
  /** Set only after the receipt writer has returned this exact semantic key. */
  readonly recordedEventKey: string | null;
  readonly appendError: string | null;
  /** Requested-prompt captures retained verbatim when Comfy accepts another ID; never attributed to that accepted execution. */
  readonly supersededPromptCaptures?: readonly ExecutionMemoryWatchCheckpoint[];
}
export interface ExecutionMemoryPreparedInput {
  readonly profileId: string;
  readonly promptId: string;
  readonly submittedGraphSha256: string;
  readonly workload: ExecutionMemoryPayload["workload"];
}
export interface WorkflowExecutionMemorySession {
  startPrepared(input: ExecutionMemoryPreparedInput): Promise<void>;
  acceptPrompt(promptId: string): Promise<void>;
  noteExecutedGraph(sha256: string): void;
  start(input: { profileId: string; payload: WorkflowPackageJobPayload; compilation: WorkflowPackageCompilation }): Promise<void>;
  noteHistory(history: unknown, executedGraphSha256?: string): void;
  seal(): Promise<void>;
  dispose(): void;
}
export interface WorkflowExecutionMemoryOwner {
  readonly runId: string;
  readonly evidenceEpoch: string;
  readonly checkpoint: unknown;
  readonly assertLive: () => void;
  readonly persist: (checkpoint: WorkflowExecutionMemoryCheckpoint) => void;
  readonly now: () => number;
}
export interface WorkflowExecutionMemoryDependencies {
  readStats: typeof readComfyMemoryStatsSnapshot;
  register: typeof registerComfyMemoryObserver;
  append: typeof appendGenerationReceiptEvidence;
  readReceipt: typeof readGenerationReceipt;
  clockAlignment: ExecutionMemoryPayload["coverage"]["clockAlignment"];
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function positive(value: unknown, integer = false): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && (!integer || Number.isSafeInteger(value)) ? value : null;
}
function words(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
function errorText(value: unknown): string {
  return (value instanceof Error ? value.message : String(value)).slice(0, 600);
}
export function executionMemoryClockAlignment(url = COMFY_URL, sameHost = process.env.COMFY_MEMORY_SAME_HOST): WorkflowExecutionMemoryDependencies["clockAlignment"] {
  // Deployment assertion, not PID proof: a loopback URL may itself be a tunnel.
  try { return sameHost === "1"
    && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname) ? "same-host" : "unknown"; }
  catch { return "unknown"; }
}

/** One matching pre-submit response; no guessed GPU capacity, driver, or swap facts. */
export function executionMemoryRig(snapshot: Awaited<ReturnType<typeof readComfyMemoryStatsSnapshot>>, profileId: string): ExecutionMemoryPayload["rig"] {
  const stats = record(snapshot?.stats);
  if (!snapshot || !stats) return {
    source: "unavailable", observedAtMs: null, profileId: null, memoryArchitecture: "unknown",
    gpuName: null, deviceTotalBytes: null, hostTotalBytes: null, swapTotalBytes: null,
    comfyArgs: null, memoryPolicy: null, comfyuiVersion: null, pythonVersion: null, pytorchVersion: null, driverVersion: null,
  };
  const system = record(stats.system);
  const device = Array.isArray(stats.devices) ? record(stats.devices[0]) : null;
  const gpuName = words(device?.name);
  const args = Array.isArray(system?.argv) && system.argv.every((value) => typeof value === "string") ? [...system.argv] as string[] : null;
  const policy = comfyMemoryPolicyFromArgv(args, new Date(snapshot.observedAtMs).toISOString());
  return {
    source: "sample", observedAtMs: snapshot.observedAtMs, profileId,
    memoryArchitecture: gpuName && /GB10|DGX Spark/i.test(gpuName) ? "unified" : "unknown",
    gpuName, deviceTotalBytes: count(device?.vram_total), hostTotalBytes: count(system?.ram_total),
    swapTotalBytes: null, comfyArgs: args, memoryPolicy: policy.id === "unknown" ? null : policy.id,
    comfyuiVersion: words(system?.comfyui_version), pythonVersion: words(system?.python_version),
    pytorchVersion: words(system?.pytorch_version), driverVersion: null,
  };
}

/** Requested values and submitted bindings are different facts. Missing frame counts stay missing. */
export function executionMemoryWorkload(payload: WorkflowPackageJobPayload, compilation: WorkflowPackageCompilation): ExecutionMemoryPayload["workload"] {
  const requestedSlots = record(payload.intent.slotValues);
  const requested = (key: string) => Object.hasOwn(payload.intent, key) ? payload.intent[key] : requestedSlots?.[key];
  const bindings = new Map(compilation.receipt.slots.map((slot) => [slot.name, slot.expected]));
  return {
    source: "receipt-bindings", packageId: compilation.artifactId, revisionId: compilation.revisionId,
    modelManifestSha256: compilation.modelManifest?.manifestSha256 ?? null,
    requested: { width: positive(requested("width"), true), height: positive(requested("height"), true),
      fps: positive(requested("fps")), durationSeconds: positive(requested("durationSeconds")) },
    bound: { width: positive(bindings.get("width"), true), height: positive(bindings.get("height"), true),
      fps: positive(bindings.get("fps")), durationSeconds: positive(bindings.get("durationSeconds")),
      frameCount: positive(bindings.get("frameCount"), true) },
  };
}

/** Reference shots retain their admitted canvas separately from the exact compiled slot values. */
export function referenceExecutionMemoryWorkload(input: {
  timeline: { width: number; height: number; fps: number; requestedDurationSeconds: number };
  receipt: TemplateParityReceipt;
  packageId: string;
  revisionId: string;
  modelManifestSha256: string | null;
}): ExecutionMemoryPayload["workload"] {
  const slots = new Map(input.receipt.slots.map((slot) => [slot.name, slot.expected]));
  return {
    source: "receipt-bindings", packageId: input.packageId, revisionId: input.revisionId,
    modelManifestSha256: input.modelManifestSha256,
    requested: { width: positive(input.timeline.width, true), height: positive(input.timeline.height, true),
      fps: positive(input.timeline.fps), durationSeconds: positive(input.timeline.requestedDurationSeconds) },
    bound: { width: positive(slots.get("width"), true), height: positive(slots.get("height"), true),
      fps: positive(slots.get("fps")), durationSeconds: positive(slots.get("durationSeconds")),
      frameCount: positive(slots.get("frameCount"), true) },
  };
}

/** Only terminal messages that explicitly name this prompt may set its engine outcome or clock bounds. */
export function executionMemoryTerminal(history: unknown, promptId: string, observedAtMs: number, executedGraphSha256: string | null = null): FinalizeExecutionMemoryInput {
  const entry = record(record(history)?.[promptId]);
  const status = record(entry?.status);
  const messages = Array.isArray(status?.messages) ? status.messages.flatMap((value) => {
    if (!Array.isArray(value) || typeof value[0] !== "string") return [];
    const data = record(value[1]);
    return data?.prompt_id === promptId ? [{ type: value[0], timestamp: count(data.timestamp) }] : [];
  }) : [];
  const starts = messages.filter((message) => message.type === "execution_start");
  const ends = messages.filter((message) => ["execution_success", "execution_error", "execution_interrupted"].includes(message.type));
  const terminal = ends.length === 1 ? ends[0] : null;
  const outcome = terminal?.type === "execution_success" ? "succeeded"
    : terminal?.type === "execution_error" ? "failed"
      : terminal?.type === "execution_interrupted" ? "interrupted" : "unknown";
  let startMs = starts.length === 1 ? starts[0].timestamp : null;
  let endMs = terminal?.timestamp ?? null;
  if (startMs !== null && endMs !== null && endMs < startMs) { startMs = null; endMs = null; }
  return {
    outcome, window: { source: startMs === null && endMs === null ? "unavailable" : "comfy-history", startMs, endMs },
    terminalObservedAtMs: observedAtMs, executedGraphSha256,
  };
}

function terminalFromCheckpoint(value: unknown, promptId: string): FinalizeExecutionMemoryInput | null {
  if (value === null) return null;
  const row = record(value), window = record(row?.window);
  if (!row || !window || !["succeeded", "failed", "interrupted", "unknown"].includes(String(row.outcome))
    || count(row.terminalObservedAtMs) === null || (row.executedGraphSha256 !== null && !digest(row.executedGraphSha256))
    || !["comfy-history", "unavailable"].includes(String(window.source))
    || (window.startMs !== null && count(window.startMs) === null) || (window.endMs !== null && count(window.endMs) === null)) {
    throw new Error("Execution memory terminal checkpoint is invalid for " + promptId + ".");
  }
  if ((window.source === "unavailable") !== (window.startMs === null && window.endMs === null)
    || (typeof window.startMs === "number" && typeof window.endMs === "number" && window.endMs < window.startMs)) throw new Error("Execution memory terminal bounds are invalid.");
  return structuredClone(row) as unknown as FinalizeExecutionMemoryInput;
}

/**
 * No checkpoint means no historical capture. Restore never probes or updates frozen rig facts.
 * Every durable write and receipt append remains behind the worker's exact lease fence.
 */
export function createWorkflowExecutionMemorySession(
  owner: WorkflowExecutionMemoryOwner,
  overrides: Partial<WorkflowExecutionMemoryDependencies> = {},
): WorkflowExecutionMemorySession {
  const dependencies: WorkflowExecutionMemoryDependencies = {
    readStats: readComfyMemoryStatsSnapshot, register: registerComfyMemoryObserver,
    append: appendGenerationReceiptEvidence, readReceipt: readGenerationReceipt,
    clockAlignment: executionMemoryClockAlignment(), ...overrides,
  };
  let watch: ExecutionMemoryWatch | null = null;
  let promptId = owner.runId;
  const supersededPromptCaptures: ExecutionMemoryWatchCheckpoint[] = [];
  let terminal: FinalizeExecutionMemoryInput | null = null;
  let recordedEventKey: string | null = null;
  let appendError: string | null = null;
  let registration: ReturnType<typeof registerComfyMemoryObserver> | null = null;
  let lastPersistedAtMs = 0;
  let disabled = false;
  let disposed = false;
  let finalized = false;
  let topologyMatches = true;
  const existed = owner.checkpoint !== undefined && owner.checkpoint !== null;

  function save(): boolean {
    if (!watch || disposed) return false;
    owner.assertLive();
    try {
      const atMs = owner.now();
      owner.persist({ version: 1, watch: watch.checkpoint(atMs), terminal, recordedEventKey, appendError,
        ...(supersededPromptCaptures.length ? { supersededPromptCaptures: [...supersededPromptCaptures] } : {}) });
      lastPersistedAtMs = atMs;
      return true;
    } catch (error) {
      owner.assertLive(); // Lease loss is never turned into advisory success.
      appendError = "Execution memory checkpoint was not saved: " + errorText(error);
      return false;
    }
  }
  function bind(): void {
    if (!watch || registration || disposed || !topologyMatches) return;
    const boundWatch = watch, boundPromptId = promptId;
    const observer: ComfyMemoryObserver = {
      onBaseline(sample) {
        if (disposed || watch !== boundWatch) return;
        owner.assertLive();
        if (watch?.recordBaseline({ ...sample, hostMemory: dependencies.clockAlignment === "same-host" ? sample.hostMemory : null })) save();
      },
      onSample(sample) {
        if (disposed || watch !== boundWatch) return;
        owner.assertLive();
        if (!watch || sample.promptId !== boundPromptId) return;
        const normalized = normalizeExecutionMemoryObservation(boundPromptId, { ...sample, hostMemory: dependencies.clockAlignment === "same-host" ? sample.hostMemory : null });
        if (!normalized || !watch.observe(normalized)) return;
        if (owner.now() - lastPersistedAtMs >= 15_000) save();
      },
    };
    registration = dependencies.register(boundPromptId, observer);
  }
  if (existed) {
    try {
      const checkpoint = record(owner.checkpoint), priorWatch = record(checkpoint?.watch);
      const provenance = record(priorWatch?.provenance);
      if (checkpoint?.version !== 1 || !digest(provenance?.submittedGraphSha256)
        || (checkpoint.recordedEventKey !== null && typeof checkpoint.recordedEventKey !== "string")
        || (checkpoint.appendError !== null && typeof checkpoint.appendError !== "string")) throw new Error("Invalid memory checkpoint.");
      if (typeof provenance?.promptId !== "string" || !provenance.promptId.trim()) throw new Error("Invalid memory prompt identity.");
      promptId = provenance.promptId;
      if (checkpoint.supersededPromptCaptures !== undefined) {
        if (!Array.isArray(checkpoint.supersededPromptCaptures) || checkpoint.supersededPromptCaptures.length > 1) throw new Error("Invalid superseded capture.");
        for (const prior of checkpoint.supersededPromptCaptures) {
          const captured = record(prior), identity = record(captured?.provenance);
          if (!captured || !identity || typeof identity.promptId !== "string" || identity.promptId === promptId
            || identity.submittedGraphSha256 !== provenance.submittedGraphSha256) throw new Error("Invalid superseded capture identity.");
          restoreExecutionMemoryWatch(prior, { runId: owner.runId, promptId: identity.promptId,
            submittedGraphSha256: provenance.submittedGraphSha256, resumedAtMs: owner.now() });
          supersededPromptCaptures.push(structuredClone(prior) as ExecutionMemoryWatchCheckpoint);
        }
      }
      terminal = terminalFromCheckpoint(checkpoint.terminal, promptId);
      recordedEventKey = checkpoint.recordedEventKey as string | null;
      appendError = checkpoint.appendError as string | null;
      watch = restoreExecutionMemoryWatch(priorWatch, {
        runId: owner.runId, promptId, submittedGraphSha256: provenance.submittedGraphSha256, resumedAtMs: owner.now(),
      });
      topologyMatches = provenance.clockAlignment === dependencies.clockAlignment;
      finalized = priorWatch?.finalized !== null;
      if (recordedEventKey !== null && (!priorWatch?.finalized
        || recordedEventKey !== executionMemoryEventKey(priorWatch.finalized as ExecutionMemoryPayload))) throw new Error("Invalid recorded memory identity.");
      lastPersistedAtMs = owner.now();
      owner.assertLive();
      // A topology change ends collection for this frozen rig; retain its samples and restart gap.
      if (priorWatch?.finalized === null) { save(); bind(); }
    } catch {
      owner.assertLive();
      // Preserve the invalid historical field for diagnosis. Never replace it with today's rig.
      watch = null;
      disabled = true;
    }
  }

  async function startPrepared(input: ExecutionMemoryPreparedInput): Promise<void> {
    owner.assertLive();
    if (watch || existed || disabled || disposed || input.profileId !== "dgx-spark") return;
    let snapshot: Awaited<ReturnType<typeof readComfyMemoryStatsSnapshot>> = null;
    try { snapshot = await dependencies.readStats(); } catch { /* unavailable is evidence, not a render refusal */ }
    owner.assertLive();
    try {
      promptId = input.promptId;
      watch = createExecutionMemoryWatch({
        createdAtMs: owner.now(),
        provenance: {
          runId: owner.runId, promptId, submittedGraphSha256: input.submittedGraphSha256,
          rig: executionMemoryRig(snapshot, input.profileId), workload: input.workload,
          clockAlignment: dependencies.clockAlignment, expectedIntervalMs: 1500,
        },
      });
      save();
      bind();
    } catch {
      owner.assertLive();
      disabled = true;
    }
  }
  return {
    startPrepared,
    async start(input) {
      await startPrepared({ profileId: input.profileId, promptId: owner.runId,
        submittedGraphSha256: input.compilation.receipt.submittedGraphSha256,
        workload: executionMemoryWorkload(input.payload, input.compilation) });
    },
    async acceptPrompt(acceptedPromptId) {
      if (!watch || disposed || disabled || finalized || acceptedPromptId === promptId) return;
      owner.assertLive();
      if (!acceptedPromptId.trim() || supersededPromptCaptures.length) {
        appendError = "Execution memory prompt identity changed more than once; no new capture was attributed.";
        registration?.dispose(); registration = null; disabled = true; save(); return;
      }
      try { await registration?.drain(); }
      catch (error) {
        owner.assertLive(); appendError = "Requested-prompt capture could not drain: " + errorText(error);
        registration?.dispose(); registration = null; disabled = true; save(); return;
      }
      owner.assertLive();
      registration?.dispose(); registration = null;
      const prior = watch.checkpoint(owner.now());
      supersededPromptCaptures.push(prior);
      // This is a new observation window, not a change to the old sample identities.
      // Its baseline stays unavailable: the requested-ID pre-submit reading is not copied.
      promptId = acceptedPromptId; terminal = null; recordedEventKey = null; appendError = null;
      watch = createExecutionMemoryWatch({ createdAtMs: owner.now(), provenance: { ...prior.provenance, promptId } });
      if (save()) bind(); else disabled = true;
    },
    noteExecutedGraph(sha256) {
      if (!watch || disposed || finalized || !digest(sha256)) return;
      owner.assertLive();
      terminal = { ...(terminal ?? { outcome: "unknown", window: { source: "unavailable", startMs: null, endMs: null },
        terminalObservedAtMs: owner.now() }), executedGraphSha256: sha256 };
      save();
    },
    noteHistory(history, executedGraphSha256) {
      if (!watch || disposed || finalized) return;
      owner.assertLive();
      const observed = executionMemoryTerminal(history, promptId,
        terminal && (terminal.outcome !== "unknown" || terminal.window.endMs !== null) ? terminal.terminalObservedAtMs : owner.now(),
        executedGraphSha256 ?? terminal?.executedGraphSha256 ?? null);
      // A new topology assertion cannot make new history timestamps comparable to
      // old samples. Retain any original terminal facts, otherwise leave its window unknown.
      const retained = terminal && observed.outcome === "unknown" && observed.window.source === "unavailable"
        ? { ...terminal, executedGraphSha256: observed.executedGraphSha256 } : observed;
      terminal = topologyMatches ? retained : terminal
        ? { ...terminal, executedGraphSha256: observed.executedGraphSha256 }
        : { ...observed, window: { source: "unavailable", startMs: null, endMs: null } };
      save();
    },
    async seal() {
      if (!watch || disposed) return;
      owner.assertLive();
      try { await registration?.drain(); }
      catch (error) {
        owner.assertLive();
        appendError = "Execution memory sampling did not drain: " + errorText(error);
        save();
        return;
      }
      owner.assertLive();
      let sealed: ExecutionMemoryPayload;
      try {
        sealed = watch.finalize(terminal ?? {
          window: { source: "unavailable", startMs: null, endMs: null }, outcome: "unknown",
          executedGraphSha256: null, terminalObservedAtMs: owner.now(),
        });
      } catch (error) {
        appendError = "Execution memory could not be finalized: " + errorText(error);
        save();
        return;
      }
      finalized = true;
      // Persist the exact finalized bytes before append. A crash retry keeps the semantic key.
      if (!save()) return;
      try {
        const receipt = dependencies.readReceipt(owner.runId);
        if (receipt.status !== "available" || receipt.evidenceEpoch !== owner.evidenceEpoch
          || (receipt.run?.promptId !== null && receipt.run?.promptId !== sealed.promptId)
          || !receipt.history.some((event) => {
            const value = record(event.payload);
            return event.link === "submitted-graph" && event.state === "present"
              && value?.promptId === sealed.promptId && value.graphSha256 === sealed.submittedGraphSha256;
          })) throw new Error("Matching accepted submitted-graph evidence is unavailable; no execution memory event was appended.");
        if (sealed.executedGraphSha256 !== null && !receipt.history.some((event) => {
          const value = record(event.payload);
          return event.link === "executed-graph" && event.state === "present"
            && value?.promptId === sealed.promptId && value.graphSha256 === sealed.executedGraphSha256;
        })) throw new Error("Matching executed-graph evidence is unavailable; no execution memory event was appended.");
        if (sealed.workload.source === "receipt-bindings" && !receipt.history.some((event) => {
          const value = record(event.payload);
          const manifest = record(value?.modelManifest);
          return event.link === "workflow-package" && event.state === "present"
            && value?.packageId === sealed.workload.packageId && value.revisionId === sealed.workload.revisionId
            && (sealed.workload.modelManifestSha256 === null || manifest?.manifestSha256 === sealed.workload.modelManifestSha256);
        })) throw new Error("Matching package and model-manifest evidence is unavailable; no execution memory event was appended.");
        const eventKey = executionMemoryEventKey(sealed);
        owner.assertLive();
        const appended = dependencies.append({
          runId: owner.runId, evidenceEpoch: owner.evidenceEpoch, eventKey,
          link: "measurements", state: "present", payload: sealed as unknown as JsonValue,
        });
        owner.assertLive();
        if (appended.event.eventKey !== eventKey) throw new Error("Receipt writer returned another execution memory event key.");
        recordedEventKey = eventKey;
        appendError = null;
        save();
      } catch (error) {
        owner.assertLive();
        // An already terminalized ledger row has no automatic retry owner. Retain this
        // exact sealed payload and the missing-receipt reason for explicit repair.
        appendError = "Execution memory was not recorded: " + errorText(error);
        save();
      }
    },
    dispose() {
      disposed = true;
      registration?.dispose();
    },
  };
}

/** Existing reference settlement owns when these hooks run: after shot release, before GPU free. */
export function referenceExecutionMemorySettlement(
  session: WorkflowExecutionMemorySession | null,
  dependencies: {
    assertLive(): void;
    readTerminalHistory(promptId: string): Promise<Record<string, unknown> | null>;
    observePrompt?: (promptId: string, onHistory?: (history: Record<string, unknown>) => void) => Promise<PromptStopObservation>;
    readExecutedGraphSha256(): string | null;
    freeIfHeavyResident(): Promise<void>;
    advisory(error: unknown): void;
  },
): {
  readTerminalHistory(promptId: string): Promise<Record<string, unknown> | null>;
  observePrompt?: (promptId: string) => Promise<PromptStopObservation>;
  freeIfHeavyResident(): Promise<void>;
} {
  if (!session) return { readTerminalHistory: dependencies.readTerminalHistory, freeIfHeavyResident: dependencies.freeIfHeavyResident };
  const advisory = (error: unknown) => {
    dependencies.assertLive();
    try { dependencies.advisory(error); } catch { /* Logging cannot become a render guard. */ }
  };
  return {
    ...(dependencies.observePrompt ? {
      observePrompt: async (promptId: string) => dependencies.observePrompt!(promptId, (history) => {
        dependencies.assertLive();
        try { session?.noteHistory(history); } catch (error) { advisory(error); }
      }),
    } : {}),
    async readTerminalHistory(promptId) {
      const history = await dependencies.readTerminalHistory(promptId);
      dependencies.assertLive();
      try { session?.noteHistory(history); } catch (error) { advisory(error); }
      return history;
    },
    async freeIfHeavyResident() {
      dependencies.assertLive();
      if (session) {
        try {
          const executed = dependencies.readExecutedGraphSha256();
          if (executed) session.noteExecutedGraph(executed);
        } catch (error) { advisory(error); }
        try { await session.seal(); } catch (error) { advisory(error); }
      }
      dependencies.assertLive();
      await dependencies.freeIfHeavyResident();
    },
  };
}
