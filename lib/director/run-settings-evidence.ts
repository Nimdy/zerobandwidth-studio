import "server-only";
import { directorProductionRequest } from "./production-intent";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type {
  GenerationReceiptEvent,
  GenerationReceiptProjection,
} from "@/lib/receipts/types";
import { parseWorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";
import { readJobByIdReadOnly } from "@/lib/projects/workflow-package-job-read-store";
import type {
  DirectorEvidenceJsonValue,
  DirectorRunSettingsEvidence,
  DirectorRunSettingsEvidenceState,
  Shot,
} from "@/lib/projects/types";

const SHA256 = /^[a-f0-9]{64}$/;

type Selection = DirectorRunSettingsEvidence["selection"];

export interface DirectorRunSettingsAnswer {
  readonly text: string;
  readonly evidence: DirectorRunSettingsEvidence;
}

export interface DirectorRunSettingsQuestionInput {
  readonly projectId: string;
  readonly shot: Pick<Shot, "id" | "keyframeRunId" | "clipRunId"> | null;
  readonly text: string;
  readonly selectedRunId?: string | null;
}

interface SelectedRun {
  readonly runId: string | null;
  readonly selection: Selection;
  readonly reason: string;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function sha256(value: unknown): string | null {
  return typeof value === "string" && SHA256.test(value) ? value : null;
}

function eventReference(event: GenerationReceiptEvent) {
  return {
    sequence: event.sequence,
    link: event.link,
    state: event.state,
    eventKey: event.eventKey,
    eventId: event.eventId,
    payloadSha256: event.payloadSha256,
  };
}

function receiptSources(receipt: GenerationReceiptProjection | null) {
  return {
    evidenceEpoch: receipt?.evidenceEpoch ?? null,
    events: receipt?.history.map(eventReference) ?? [],
  };
}

function receiptArtifacts(receipt: GenerationReceiptProjection | null) {
  if (!receipt) return [];
  return [...receipt.artifacts.inputs, ...receipt.artifacts.outputs]
    .filter((binding) => binding.identity !== null)
    .map((binding) => ({
      direction: binding.direction,
      bindingId: binding.bindingId,
      role: binding.role,
      artifactId: binding.identity!.artifactId,
      sha256: binding.identity!.sha256,
      byteLength: binding.identity!.byteLength,
      mediaKind: binding.identity!.mediaKind,
      eventId: binding.latestEvent.eventId,
      payloadSha256: binding.latestEvent.payloadSha256,
    }));
}

function runProjection(receipt: GenerationReceiptProjection | null) {
  if (!receipt?.run) return null;
  return {
    kind: receipt.run.kind,
    status: receipt.run.status,
    projectId: receipt.run.projectId,
    shotId: receipt.run.shotId,
    stage: receipt.run.stage,
    promptId: receipt.run.promptId,
    createdAt: receipt.run.createdAt,
    startedAt: receipt.run.startedAt,
    finishedAt: receipt.run.finishedAt,
  };
}

function evidenceBase(input: {
  state: DirectorRunSettingsEvidenceState;
  reason: string;
  runId: string | null;
  selection: Selection;
  receipt?: GenerationReceiptProjection | null;
}): DirectorRunSettingsEvidence {
  const receipt = input.receipt ?? null;
  return {
    schema: "director-run-settings-evidence-v1",
    state: input.state,
    reason: input.reason,
    runId: input.runId,
    receiptPath: input.runId ? `/runs/${encodeURIComponent(input.runId)}` : null,
    selection: input.selection,
    receiptStatus: receipt?.status ?? "not-read",
    receiptUnavailableReason: receipt?.unavailableReason ?? null,
    run: runProjection(receipt),
    workflowPackage: null,
    settings: [],
    graphs: {
      candidateSha256: null,
      submittedSha256: null,
      executedSha256: null,
    },
    artifacts: receiptArtifacts(receipt),
    sources: receiptSources(receipt),
  };
}

function withFailure(
  evidence: DirectorRunSettingsEvidence,
  state: DirectorRunSettingsEvidenceState,
  reason: string,
): DirectorRunSettingsEvidence {
  return { ...evidence, state, reason };
}

function selectedRun(input: DirectorRunSettingsQuestionInput): SelectedRun {
  const explicit = input.selectedRunId?.trim();
  if (explicit) {
    return {
      runId: explicit,
      selection: "explicit-run",
      reason: `Explicit Run ${explicit} was selected.`,
    };
  }
  if (!input.shot) {
    return {
      runId: null,
      selection: null,
      reason: "No Shot or exact Run was selected.",
    };
  }

  const asksKeyframe = /\b(?:keyframe|still|source image|generated image)\b/i.test(input.text);
  const asksClip = /\b(?:clip|video|motion|animation|animated)\b/i.test(input.text);
  if (asksKeyframe && asksClip) {
    return {
      runId: null,
      selection: null,
      reason: "The question names both keyframe and clip evidence; select one exact Run.",
    };
  }
  if (asksKeyframe) {
    return {
      runId: input.shot.keyframeRunId ?? null,
      selection: input.shot.keyframeRunId ? "shot-keyframe" : null,
      reason: input.shot.keyframeRunId
        ? "The Shot's exact keyframe Run link was selected."
        : "The Shot has no exact keyframe Run link.",
    };
  }
  if (asksClip) {
    return {
      runId: input.shot.clipRunId ?? null,
      selection: input.shot.clipRunId ? "shot-clip" : null,
      reason: input.shot.clipRunId
        ? "The Shot's exact clip Run link was selected."
        : "The Shot has no exact clip Run link.",
    };
  }
  if (input.shot.clipRunId) {
    return {
      runId: input.shot.clipRunId,
      selection: "shot-clip",
      reason: "The Shot's current clip Run link was selected.",
    };
  }
  if (input.shot.keyframeRunId) {
    return {
      runId: input.shot.keyframeRunId,
      selection: "shot-keyframe",
      reason: "The Shot's current keyframe Run link was selected.",
    };
  }
  return {
    runId: null,
    selection: null,
    reason: "The Shot has no exact receipted Run link.",
  };
}

export function isRunSettingsQuestion(text: string): boolean {
  if (directorProductionRequest(text)) return false;
  const question = /\?|\b(?:what|which|show|list|tell|explain)\b/i.test(text);
  /* Sampler steps, never a film's next "step": "What is my next step now, and will it use the GPU?" read as a Run question (A12, 2026-11-23). */
  const evidenceFact = /\b(?:settings?|parameters?|configuration|config|seed|prompt|engine|model|steps|step\s+count|cfg|dimensions?|width|height|workflow|recipe)\b/i.test(text);
  const useContext = /\b(?:use|used|using|render|rendered|generation|generated|run|ran|execute|executed)\b/i.test(text);
  /*
   * ADVICE IS NOT A RECEIPT (plain names, 2026-11-24). The receipt card names Run ids, package revisions and hashes, which
   * the artist sees only when they ask what a render used. "What model should I use for the jetty?" asks the Director for
   * advice. Advice is read by its phrasing, never by a bare modal (review of d1104688): "Could you tell me what seed Shot
   * 3 used?" and "Would you show me the settings Shot 2 rendered with?" ask for the receipt.
   */
  const advice = /\bshould\s+(?:i|we)\b|\bwhat\s+would\s+you\s+(?:recommend|suggest|use|pick|choose)\b|\b(?:which|what)\b[^?.!]{0,60}\b(?:is|are|would\s+be)\s+(?:the\s+)?best\b|\bsuggest(?:s|ed|ion|ions)?\b|\brecommend(?:s|ed|ation|ations)?\b|\bbetter\s+to\b/i.test(text);
  return question && evidenceFact && useContext && !advice;
}

function graphSha(event: GenerationReceiptEvent | null): string | null {
  return sha256(object(event?.payload)?.graphSha256);
}

function candidateGraphSha(receipt: GenerationReceiptProjection): string | null {
  const initial = receipt.history.find(
    (event) => event.eventKey === "initial:submitted-graph",
  );
  return sha256(object(initial?.payload)?.candidateGraphSha256);
}

function sameJson(left: unknown, right: unknown): boolean {
  try {
    return stableJsonSha256(left) === stableJsonSha256(right);
  } catch {
    return false;
  }
}

function valueAtPath(root: unknown, path: readonly (string | number)[]): unknown {
  let current = root;
  for (const segment of path) {
    if (Array.isArray(current) && typeof segment === "number") {
      current = current[segment];
      continue;
    }
    const row = object(current);
    if (!row || !Object.hasOwn(row, String(segment))) return undefined;
    current = row[String(segment)];
  }
  return current;
}

function readSettingsEvidence(input: {
  projectId: string;
  shotId: string | null;
  runId: string;
  selection: Exclude<Selection, null>;
}): DirectorRunSettingsEvidence {
  const receipt = readGenerationReceipt(input.runId);
  let evidence = evidenceBase({
    state: "run-evidence-unavailable",
    reason: receipt.message ?? "Run evidence is unavailable.",
    runId: input.runId,
    selection: input.selection,
    receipt,
  });

  if (receipt.status === "legacy-unreceipted") {
    return withFailure(
      evidence,
      "legacy-unreceipted",
      `Run ${input.runId} is legacy/unreceipted; no exact executed settings can be claimed.`,
    );
  }
  if (receipt.status === "unavailable") {
    const state = receipt.unavailableReason === "run-not-found"
      ? "run-not-found"
      : receipt.unavailableReason === "receipt-corrupt"
        ? "receipt-corrupt"
        : "run-evidence-unavailable";
    return withFailure(
      evidence,
      state,
      receipt.message ?? `Run ${input.runId} evidence is unavailable.`,
    );
  }
  if (!receipt.run) {
    return withFailure(
      evidence,
      "receipt-corrupt",
      `Run ${input.runId} has receipt events without a parent Run.`,
    );
  }

  const jobRead = readJobByIdReadOnly(input.runId);
  if (jobRead.error) {
    return withFailure(evidence, "run-evidence-unavailable", jobRead.error);
  }
  const job = jobRead.job;
  if (!job) {
    return withFailure(
      evidence,
      "receipt-corrupt",
      `Run ${input.runId} has a Generation Receipt but no readable Run row.`,
    );
  }
  if (
    job.id !== receipt.run.id
    || job.kind !== receipt.run.kind
    || job.projectId !== receipt.run.projectId
    || job.shotId !== receipt.run.shotId
    || job.stage !== receipt.run.stage
  ) {
    return withFailure(
      evidence,
      "receipt-corrupt",
      `Run ${input.runId} identity disagrees across the Run and Generation Receipt projections.`,
    );
  }
  if (job.status !== receipt.run.status) {
    return withFailure(
      evidence,
      "run-evidence-unavailable",
      `Run ${input.runId} changed lifecycle state while its evidence was read; retry the inspection.`,
    );
  }
  if (typeof job.payload.workflowPackageReadError === "string") {
    return withFailure(
      evidence,
      "run-evidence-unavailable",
      job.payload.workflowPackageReadError,
    );
  }
  if (
    receipt.run.projectId !== input.projectId
    || (input.shotId !== null && receipt.run.shotId !== input.shotId)
  ) {
    return withFailure(
      evidence,
      "run-scope-mismatch",
      `Run ${input.runId} does not belong to the selected Project and Shot.`,
    );
  }

  const packageEvent = receipt.links["workflow-package"].latestEvent;
  const bindingsEvent = receipt.links["declared-bindings"].latestEvent;
  const submittedEvent = receipt.links["submitted-graph"].latestEvent;
  const executedEvent = receipt.links["executed-graph"].latestEvent;
  const packagePayload = object(packageEvent?.payload);
  const bindingsPayload = object(bindingsEvent?.payload);
  const slotValues = bindingsPayload?.slots;
  if (
    receipt.run.status !== "succeeded"
    || receipt.links["workflow-package"].state !== "present"
    || receipt.links["declared-bindings"].state !== "present"
    || receipt.links["submitted-graph"].state !== "present"
    || receipt.links["executed-graph"].state !== "present"
    || !packageEvent
    || !bindingsEvent
    || !packagePayload
    || !Array.isArray(slotValues)
  ) {
    return withFailure(
      evidence,
      "receipt-incomplete",
      `Run ${input.runId} lacks a successful Run state or present package, bindings, submitted-graph, and executed-graph evidence.`,
    );
  }

  const settings: DirectorRunSettingsEvidence["settings"] = [];
  for (const candidate of slotValues) {
    const slot = object(candidate);
    if (
      !slot
      || typeof slot.name !== "string"
      || !Array.isArray(slot.path)
      || !Object.hasOwn(slot, "expected")
    ) {
      return withFailure(
        evidence,
        "receipt-corrupt",
        `Run ${input.runId} has malformed declared binding evidence.`,
      );
    }
    settings.push({
      name: slot.name,
      path: slot.path as (string | number)[],
      value: slot.expected as DirectorEvidenceJsonValue,
      sourceEventId: bindingsEvent.eventId,
      sourcePayloadSha256: bindingsEvent.payloadSha256,
    });
  }

  const submittedGraph = object(object(submittedEvent?.payload)?.graph);
  const executedGraph = object(object(executedEvent?.payload)?.graph);
  if (
    !submittedGraph
    || !executedGraph
    || settings.some((setting) =>
      !sameJson(valueAtPath(submittedGraph, setting.path), setting.value)
      || !sameJson(valueAtPath(executedGraph, setting.path), setting.value))
  ) {
    return withFailure(
      evidence,
      "receipt-corrupt",
      `Run ${input.runId} declared settings disagree with its submitted or executed graph snapshot.`,
    );
  }

  let recipeId: string | null = null;
  let recipeVersion: string | null = null;
  let engine: string | null = null;
  let resource: { type: string; id: string; sourceSha256: string } | null = null;

  if (job.kind === "workflow-package") {
    let payload;
    try {
      payload = parseWorkflowPackageJobPayload(job.payload);
    } catch (error) {
      return withFailure(
        evidence,
        "receipt-corrupt",
        error instanceof Error
          ? `Run ${input.runId} Workflow Package payload is invalid: ${error.message}`
          : `Run ${input.runId} Workflow Package payload is invalid.`,
      );
    }
    if (
      packagePayload.packageId !== payload.package.artifactId
      || packagePayload.revisionId !== payload.package.expectedRevisionId
      || receipt.evidenceEpoch !== payload.evidenceEpoch
      || payload.bindings.length !== settings.length
      || payload.bindings.some((binding, index) =>
        binding.slotId !== settings[index]?.name
        || !sameJson(binding.value, settings[index]?.value))
    ) {
      return withFailure(
        evidence,
        "receipt-corrupt",
        `Run ${input.runId} immutable Workflow Package payload disagrees with its Generation Receipt.`,
      );
    }
    recipeId = payload.recipe.id;
    recipeVersion = payload.recipe.version;
    engine = payload.engine;
    resource = {
      type: payload.resource.type,
      id: payload.resource.id,
      sourceSha256: payload.resource.sourceSha256,
    };
  } else {
    const receiptResource = object(packagePayload.resource);
    if (
      receiptResource
      && typeof receiptResource.type === "string"
      && typeof receiptResource.id === "string"
      && sha256(receiptResource.sourceSha256)
    ) {
      resource = {
        type: receiptResource.type,
        id: receiptResource.id,
        sourceSha256: receiptResource.sourceSha256 as string,
      };
    }
  }

  const packageId = typeof packagePayload.packageId === "string"
    ? packagePayload.packageId
    : null;
  const revisionId = typeof packagePayload.revisionId === "string"
    ? packagePayload.revisionId
    : null;
  const rawSourceSha256 = sha256(packagePayload.rawSourceSha256);
  const sourceGraphSha256 = sha256(packagePayload.sourceGraphSha256);
  const submittedSha256 = graphSha(submittedEvent);
  const executedSha256 = graphSha(executedEvent);
  if (
    !packageId
    || !revisionId
    || !rawSourceSha256
    || !sourceGraphSha256
    || !submittedSha256
    || !executedSha256
    || receipt.artifacts.outputs.every((artifact) => artifact.identity === null)
  ) {
    return withFailure(
      evidence,
      "receipt-incomplete",
      `Run ${input.runId} lacks exact package, graph, or output-artifact identity evidence.`,
    );
  }

  evidence = {
    ...evidence,
    state: "complete",
    reason: `Receipt-backed Declared Slot values and execution identity evidence are present for Run ${input.runId}.`,
    workflowPackage: {
      packageId,
      revisionId,
      rawSourceSha256,
      sourceGraphSha256,
      recipeId,
      recipeVersion,
      engine,
      resource,
    },
    settings,
    graphs: {
      candidateSha256: candidateGraphSha(receipt),
      submittedSha256,
      executedSha256,
    },
  };
  return evidence;
}

function displayValue(value: DirectorEvidenceJsonValue): string {
  return JSON.stringify(value);
}

export function directorRunSettingsEvidenceText(
  evidence: DirectorRunSettingsEvidence,
): string {
  if (evidence.state !== "complete") {
    return [
      `Unknown: ${evidence.reason}`,
      `Run: ${evidence.runId ?? "not linked"}`,
      "No current Shot prompt, seed, engine, duration, or other mutable setting was substituted.",
    ].join("\n");
  }

  const lines = [
    "Receipt-backed Declared Slot values (current Shot fields were not used):",
    `Run: ${evidence.runId}`,
    `Workflow Package: ${evidence.workflowPackage?.revisionId ?? "missing"}`,
    `Recipe: ${evidence.workflowPackage?.recipeId ?? "not recorded"}${
      evidence.workflowPackage?.recipeVersion
        ? `@${evidence.workflowPackage.recipeVersion}`
        : ""
    }`,
    `Engine: ${evidence.workflowPackage?.engine ?? "not recorded"}`,
    ...evidence.settings.map((setting) =>
      `${setting.name}: ${displayValue(setting.value)}`),
    "Unknown here: workflow-owned fixed parameters that are not Declared Slots, including sampler steps, CFG, and model, are not surfaced by this explainer.",
    `Submitted graph SHA-256: ${evidence.graphs.submittedSha256}`,
    `Executed graph SHA-256: ${evidence.graphs.executedSha256}`,
  ];
  for (const artifact of evidence.artifacts.filter((item) => item.direction === "output")) {
    lines.push(`Output artifact SHA-256: ${artifact.sha256}`);
  }
  const bindingsEvent = evidence.sources.events.find(
    (event) => event.link === "declared-bindings" && event.state === "present",
  );
  if (bindingsEvent) {
    lines.push(
      `Source event: ${bindingsEvent.eventKey} · ${bindingsEvent.eventId} · payload ${bindingsEvent.payloadSha256}`,
    );
  }
  return lines.join("\n");
}

export function answerDirectorRunSettingsQuestion(
  input: DirectorRunSettingsQuestionInput,
): DirectorRunSettingsAnswer {
  const selected = selectedRun(input);
  if (!selected.runId || !selected.selection) {
    const evidence = evidenceBase({
      state: "run-not-linked",
      reason: selected.reason,
      runId: null,
      selection: null,
    });
    return { evidence, text: directorRunSettingsEvidenceText(evidence) };
  }
  const evidence = readSettingsEvidence({
    projectId: input.projectId,
    shotId: input.shot?.id ?? null,
    runId: selected.runId,
    selection: selected.selection,
  });
  return { evidence, text: directorRunSettingsEvidenceText(evidence) };
}
